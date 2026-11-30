import { exportPersonalBackupToBlob, mergeBackupBundle, parseBackupFile } from './backup-io';
import { nowIso, saveAppSettings } from '@/storage';
import type { AppSettings } from '@/types';

export interface WebDavSyncResult {
  pulledFromRemote: boolean;
  attemptsAddedFromRemote: number;
  pushedBytes: number;
  syncedAt: string;
}

function buildBasicAuthHeader(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return `Basic ${btoa(bin)}`;
}

function buildTargetUrl(settings: AppSettings): string {
  const base = settings.webdav_url.trim().replace(/\/+$/, '');
  const rel = settings.webdav_path.trim().replace(/^\/+/, '');
  const rawUrl = `${base}/${rel}`;
  const proxy = settings.materials_proxy_url.trim().replace(/\/+$/, '');
  if (proxy) {
    return `${proxy}/proxy?url=${encodeURIComponent(rawUrl)}`;
  }
  return rawUrl;
}

function buildParentDirUrl(settings: AppSettings): string | null {
  const rel = settings.webdav_path.trim().replace(/^\/+/, '');
  const parts = rel.split('/');
  if (parts.length < 2) return null;
  parts.pop();
  const dirUrl = `${settings.webdav_url.trim().replace(/\/+$/, '')}/${parts.join('/')}/`;
  const proxy = settings.materials_proxy_url.trim().replace(/\/+$/, '');
  return proxy ? `${proxy}/proxy?url=${encodeURIComponent(dirUrl)}` : dirUrl;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 坚果云 / 标准 WebDAV 一键双向无冲突云同步：
 * 1. 先 GET 拉取云端已有 .examhub-backup（404 视作首次同步）并与本地 UUID 无冲突合并
 * 2. 若远程目录不存在，自动尝试 MKCOL 创建目录
 * 3. 将合并后的完整最新进度包 PUT 写回云端，并记录 last_sync_at
 */
export async function syncWithWebDav(settings: AppSettings): Promise<WebDavSyncResult> {
  if (!settings.webdav_url.trim() || !settings.webdav_username.trim() || !settings.webdav_password.trim()) {
    throw new Error('请先在「课程包 & 设置」填写完整的 WebDAV 地址、账号与应用密码（坚果云请在网页端安全选项生成应用密码）。');
  }

  const targetUrl = buildTargetUrl(settings);
  const auth = buildBasicAuthHeader(settings.webdav_username.trim(), settings.webdav_password.trim());

  let pulledFromRemote = false;
  let attemptsAddedFromRemote = 0;

  // 1. 拉取并合并远端快照
  let getRes: Response;
  try {
    getRes = await fetchWithTimeout(targetUrl, {
      method: 'GET',
      headers: { Authorization: auth },
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        '连接云同步超时（15 秒）。国内网络直连 *.workers.dev 容易被阻断，请确认设备代理状态，或先用「导出进度包」手动备份。',
      );
    }
    throw new Error(
      `无法连接 WebDAV 服务器（请检查 CF Worker 代理地址是否填写正确）：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (getRes.ok) {
    const remoteBlob = await getRes.blob();
    if (remoteBlob.size > 20) {
      const remoteFile = new File([remoteBlob], 'remote.examhub-backup', {
        type: 'application/zip',
      });
      const parsed = await parseBackupFile(remoteFile);
      const mergeRes = await mergeBackupBundle(parsed);
      pulledFromRemote = true;
      attemptsAddedFromRemote = mergeRes.attemptsAdded;
    }
  } else if (getRes.status === 401 || getRes.status === 403) {
    throw new Error(`WebDAV 认证失败 (HTTP ${getRes.status})，请检查坚果云账号与「第三方应用密码」是否正确。`);
  } else if (getRes.status !== 404 && getRes.status !== 409) {
    throw new Error(`拉取云端进度失败 (HTTP ${getRes.status})`);
  }

  // 2. 尝试确保父目录存在（忽略 405 Method Not Allowed / 已经存在）
  const parentUrl = buildParentDirUrl(settings);
  if (parentUrl && !pulledFromRemote) {
    try {
      await fetchWithTimeout(
        parentUrl,
        {
          method: 'MKCOL',
          headers: { Authorization: auth },
        },
        10000,
      );
    } catch {
      // 忽略目录已存在或部分服务商不支持 MKCOL
    }
  }

  // 3. 打包合并后的完整本地进度并推送回云端
  const { blob } = await exportPersonalBackupToBlob();
  const putRes = await fetchWithTimeout(
    targetUrl,
    {
      method: 'PUT',
      headers: {
        Authorization: auth,
        'Content-Type': 'application/octet-stream',
      },
      body: blob,
    },
    20000,
  );

  if (!putRes.ok) {
    throw new Error(`推送云端同步包失败 (HTTP ${putRes.status})，请确认远程目录已创建且有写权限。`);
  }

  const syncedAt = nowIso();
  await saveAppSettings({ last_sync_at: syncedAt });

  return {
    pulledFromRemote,
    attemptsAddedFromRemote,
    pushedBytes: blob.size,
    syncedAt,
  };
}
