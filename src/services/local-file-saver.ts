/**
 * 全平台统一本地文件保存封装：
 * - Android / 鸿蒙 APK 内通过原生桥 `window.__XJTU_ANDROID_FILE__` 分片写入手机公共「Download/西域刷题/」目录
 * - 浏览器 / 桌面端沿用 Blob + `<a download>` 触发本地下载
 */

export interface AndroidFileBridge {
  isSupported(): boolean;
  beginSaveFile(fileName: string, mimeType: string): string;
  appendSaveChunk(token: string, base64Chunk: string): string;
  finishSaveFile(token: string): string;
  openFile(uriString: StringOrString, mimeType: string): string;
  shareFile(uriString: StringOrString, mimeType: string, title: string): string;
}

type StringOrString = string;

export interface SaveBlobResult {
  ok: boolean;
  method: 'android_native' | 'browser_download';
  displayPath: string;
  uri?: string;
  fileName: string;
  error?: string;
}

export interface BridgeActionResult {
  ok: boolean;
  error?: string;
}

const CHUNK_SIZE_BYTES = 384 * 1024; // 384 KB（3 的倍数，避免分片 Base64 出现中间 padding）

/** 获取 Android WebView 注入的原生文件落盘桥 */
export function getAndroidFileBridge(): AndroidFileBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { __XJTU_ANDROID_FILE__?: Partial<AndroidFileBridge> };
  const bridge = win.__XJTU_ANDROID_FILE__;
  if (
    !bridge ||
    typeof bridge.isSupported !== 'function' ||
    typeof bridge.beginSaveFile !== 'function' ||
    typeof bridge.appendSaveChunk !== 'function' ||
    typeof bridge.finishSaveFile !== 'function' ||
    typeof bridge.openFile !== 'function' ||
    typeof bridge.shareFile !== 'function'
  ) {
    return null;
  }
  try {
    return bridge.isSupported() ? (bridge as AndroidFileBridge) : null;
  } catch {
    return null;
  }
}

function parseBridgeJson<T extends { ok?: boolean; error?: string }>(raw: string): T {
  try {
    return JSON.parse(raw) as T;
  } catch {
    return { ok: false, error: '原生文件桥返回格式异常' } as T;
  }
}

/** 将 Uint8Array 转为 Base64（分段转换避免调用栈溢出） */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const sliceLen = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += sliceLen) {
    const sub = bytes.subarray(i, Math.min(i + sliceLen, bytes.length));
    parts.push(String.fromCharCode(...sub));
  }
  return btoa(parts.join(''));
}

/** 根据文件名推断默认 MIME 类型 */
export function inferMimeType(fileName: string, fallback = 'application/octet-stream'): string {
  const lower = fileName.trim().toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html;charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.md')) return 'text/markdown;charset=utf-8';
  if (lower.endsWith('.txt')) return 'text/plain;charset=utf-8';
  if (lower.endsWith('.examhub') || lower.endsWith('.examhub-backup')) return 'application/zip';
  return fallback;
}

/** 触发浏览器默认 Blob 下载 */
export function triggerBrowserBlobDownload(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 统一本地保存：
 * - Android / 鸿蒙 APK 内分片写入系统 Download/西域刷题/ 目录
 * - 其余端走浏览器 Blob 下载
 */
export async function saveBlobLocally(
  blob: Blob,
  fileName: string,
  mimeType?: string,
): Promise<SaveBlobResult> {
  const effectiveMime = (mimeType || blob.type || '').trim() || inferMimeType(fileName);
  const bridge = getAndroidFileBridge();

  if (!bridge) {
    triggerBrowserBlobDownload(blob, fileName);
    return {
      ok: true,
      method: 'browser_download',
      displayPath: '浏览器默认「下载」文件夹',
      fileName,
    };
  }

  try {
    const beginRes = parseBridgeJson<{ ok?: boolean; token?: string; fileName?: string; error?: string }>(
      bridge.beginSaveFile(fileName, effectiveMime),
    );
    if (!beginRes.ok || !beginRes.token) {
      return {
        ok: false,
        method: 'android_native',
        displayPath: '',
        fileName,
        error: beginRes.error || '无法初始化手机本地保存',
      };
    }

    const token = beginRes.token;
    const total = blob.size;
    for (let offset = 0; offset < total; offset += CHUNK_SIZE_BYTES) {
      const slice = blob.slice(offset, Math.min(offset + CHUNK_SIZE_BYTES, total));
      const buffer = await slice.arrayBuffer();
      const base64 = uint8ArrayToBase64(new Uint8Array(buffer));
      const chunkRes = parseBridgeJson<{ ok?: boolean; error?: string }>(
        bridge.appendSaveChunk(token, base64),
      );
      if (!chunkRes.ok) {
        return {
          ok: false,
          method: 'android_native',
          displayPath: '',
          fileName,
          error: chunkRes.error || '写入文件分片失败',
        };
      }
    }

    const finishRes = parseBridgeJson<{
      ok?: boolean;
      uri?: string;
      displayPath?: string;
      fileName?: string;
      error?: string;
    }>(bridge.finishSaveFile(token));

    if (!finishRes.ok) {
      return {
        ok: false,
        method: 'android_native',
        displayPath: '',
        fileName,
        error: finishRes.error || '完成文件保存失败',
      };
    }

    return {
      ok: true,
      method: 'android_native',
      displayPath: finishRes.displayPath || `Download/西域刷题/${finishRes.fileName || fileName}`,
      uri: finishRes.uri,
      fileName: finishRes.fileName || fileName,
    };
  } catch (err) {
    return {
      ok: false,
      method: 'android_native',
      displayPath: '',
      fileName,
      error: err instanceof Error ? err.message : '保存文件到本地失败',
    };
  }
}

/** 调起 Android 原生应用打开已保存文件 */
export function openAndroidSavedFile(uri: string, mimeType: string): BridgeActionResult {
  const bridge = getAndroidFileBridge();
  if (!bridge) {
    return { ok: false, error: '当前环境不支持原生打开' };
  }
  try {
    const res = parseBridgeJson<BridgeActionResult>(bridge.openFile(uri, mimeType));
    return { ok: Boolean(res.ok), error: res.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '打开文件失败' };
  }
}

/** 调起 Android 原生系统分享面板 */
export function shareAndroidSavedFile(
  uri: string,
  mimeType: string,
  title = '分享文件',
): BridgeActionResult {
  const bridge = getAndroidFileBridge();
  if (!bridge) {
    return { ok: false, error: '当前环境不支持原生分享' };
  }
  try {
    const res = parseBridgeJson<BridgeActionResult>(bridge.shareFile(uri, mimeType, title));
    return { ok: Boolean(res.ok), error: res.error };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '调起分享失败' };
  }
}
