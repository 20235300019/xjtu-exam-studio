import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArchiveRestore,
  Cloud,
  Download,
  FileJson,
  HardDrive,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { exportPersonalBackupToBlob, importBackupFromFile } from '@/services/backup-io';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import {
  exportCoursePackToBlob,
  importCoursePackFromFile,
  importCoursePackFromUrl,
} from '@/services/pack-io';
import { syncWithWebDav } from '@/services/webdav-sync';
import {
  db,
  installCoursePack,
  loadAppSettings,
  recordAttemptBatch,
  requestPersistentStorage,
  saveAppSettings,
  uninstallCoursePack,
  type StoragePersistenceStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { DEFAULT_APP_SETTINGS, type AppSettings, type AttemptResult } from '@/types';

export function LibrarySettingsPage() {
  const { setActiveCourseId, showToast } = useAppStore();
  const packInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const courses = useLiveQuery(() => db.courses.toArray(), [], []);
  const totalQuestions = useLiveQuery(() => db.questions.count(), [], 0);
  const totalAttempts = useLiveQuery(() => db.attempts.count(), [], 0);
  const totalQaNotes = useLiveQuery(
    async () => (await db.qa_notes.toArray()).filter((n) => !n.deleted_at).length,
    [],
    0,
  );

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [storageStatus, setStorageStatus] = useState<StoragePersistenceStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [packUrl, setPackUrl] = useState('');
  const [batchJsonText, setBatchJsonText] = useState('');
  const [showJsonImport, setShowJsonImport] = useState(false);

  useEffect(() => {
    loadAppSettings().then(setSettings);
    requestPersistentStorage().then(setStorageStatus);
  }, []);

  const handleLoadDemo = async () => {
    setBusy(true);
    try {
      const res = await installCoursePack(DEMO_COURSE_PACK);
      setActiveCourseId(res.courseId);
      showToast(
        `${res.isUpgrade ? '已升级' : '已安装'}演示包 v${res.version}（${res.counts.questions} 题）`,
        'success',
      );
    } finally {
      setBusy(false);
    }
  };

  const handlePackFilesChange = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    try {
      let lastCourseId = '';
      let totalQ = 0;
      let count = 0;
      for (const file of Array.from(files)) {
        const res = await importCoursePackFromFile(file);
        lastCourseId = res.courseId;
        totalQ += res.counts.questions;
        count++;
      }
      if (lastCourseId) setActiveCourseId(lastCourseId);
      showToast(`已成功导入 ${count} 个课程包（共 ${totalQ} 题）`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入课程包失败', 'error');
    } finally {
      setBusy(false);
      if (packInputRef.current) packInputRef.current.value = '';
    }
  };

  const handleImportFromUrl = async (targetUrl?: string) => {
    const urlToFetch = (targetUrl ?? packUrl).trim();
    if (!urlToFetch) {
      showToast('请输入 .examhub 课程包直链 URL', 'error');
      return;
    }
    setBusy(true);
    try {
      const res = await importCoursePackFromUrl(urlToFetch, settings.materials_proxy_url);
      setActiveCourseId(res.courseId);
      if (!targetUrl) setPackUrl('');
      showToast(
        `${res.isUpgrade ? '课程包已更新' : '订阅导入成功'}：${res.courseId} v${res.version}（${res.counts.questions} 题）`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'URL 导入失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBackupImport = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    try {
      const res = await importBackupFromFile(file);
      showToast(
        `进度合并完成：新增 ${res.attemptsAdded} 条作答、${res.favoritesMerged} 收藏、${res.qaNotesAdded} 条 AI 笔记、${res.planProgressMerged} 项计划${res.scheduleImported ? ' + 课表排班' : ''}`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入备份包失败', 'error');
    } finally {
      setBusy(false);
      if (backupInputRef.current) backupInputRef.current.value = '';
    }
  };

  const handleBackupExport = async () => {
    try {
      const { filename, blob } = await exportPersonalBackupToBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已导出个人进度备份：${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败', 'error');
    }
  };

  const handleExportPack = async (courseId: string) => {
    try {
      const { filename, blob } = await exportCoursePackToBlob(courseId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      showToast(`已导出课程包：${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败', 'error');
    }
  };

  const handleUninstall = async (courseId: string, name: string) => {
    const ok = window.confirm(
      `确定卸载课程包《${name}》吗？\n\n默认会保留你的个人刷题记录与错题历史，重新导入即可无缝恢复。`,
    );
    if (!ok) return;
    await uninstallCoursePack(courseId, false);
    showToast(`已卸载《${name}》（个人作答记录已安全保留）`);
  };

  const handleBatchJsonGrading = async () => {
    try {
      const parsed = JSON.parse(batchJsonText);
      const records = Array.isArray(parsed.records) ? parsed.records : [];
      if (records.length === 0) throw new Error('JSON 中缺少非空的 records 数组');
      const allQs = await db.questions.toArray();
      const qCourseMap = new Map(allQs.map((q) => [q.id, q.course_id]));

      const inputs = records
        .map((r: Record<string, unknown>) => {
          const qid = String(r.question_id || '');
          const cid = qCourseMap.get(qid) || String(parsed.subject_id || parsed.course_id || '');
          if (!qid || !cid) return null;
          const res = String(r.result || 'wrong') as AttemptResult;
          return {
            question_id: qid,
            course_id: cid,
            plan_id: (r.plan_id as string) || (parsed.plan_id as string) || null,
            result: ['correct', 'partial', 'careless', 'wrong'].includes(res) ? res : 'wrong',
            score_ratio: typeof r.score_ratio === 'number' ? r.score_ratio : undefined,
            error_tags: Array.isArray(r.error_tags) ? r.error_tags.map(String) : [],
            feedback: String(r.feedback || ''),
            user_answer_summary: String(r.user_answer_summary || ''),
            pdf_ref: String(r.pdf_ref || parsed.pdf_ref || ''),
          };
        })
        .filter((x: unknown): x is NonNullable<typeof x> => Boolean(x));

      if (inputs.length === 0) throw new Error('未能匹配到本地题库中的题目 ID');

      await recordAttemptBatch(inputs, {
        planId: parsed.plan_id || undefined,
        courseId: inputs[0].course_id,
        markPlanGraded: parsed.mark_plan_graded !== false,
      });
      setBatchJsonText('');
      showToast(`已成功批量导入 ${inputs.length} 条批改记录！`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'JSON 批改导入失败', 'error');
    }
  };

  const handleSaveSettings = async () => {
    await saveAppSettings(settings);
    showToast('本机配置已保存至 IndexedDB（绝不上传第三方服务器）', 'success');
  };

  const handleWebDavSyncNow = async () => {
    setSyncing(true);
    try {
      const saved = await saveAppSettings(settings);
      const res = await syncWithWebDav(saved);
      setSettings((prev) => ({ ...prev, last_sync_at: res.syncedAt }));
      showToast(
        `☁️ 双向同步完成！从云端合并 ${res.attemptsAddedFromRemote} 条新作答，推送 ${(res.pushedBytes / 1024).toFixed(1)} KB`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'WebDAV 同步失败', 'error');
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 0. 应用版本与架构说明（自顶部栏下沉，释放顶部空间） */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-white px-6 py-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm font-bold text-slate-900">XJTU Exam Studio</span>
          <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-700">
            v1.0.2
          </span>
        </div>
        <p className="text-xs text-slate-500">
          离线优先 · 课程包分离 · AI 划词批改 · 多端 WebDAV 同步
        </p>
      </section>

      {/* 1. 课程包管理（本地多选 + URL 订阅） */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Package className="h-4 w-4 text-blue-600" />
              本地课程包管理（.examhub）
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              支持本地多选导入与 URL 订阅更新；升级同 ID 课程包绝不覆盖个人刷题记录。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {/* iPadOS Safari 对未注册的自定义后缀使用 accept 会把文件置灰，故不限制 accept，交由前端解析器校验 */}
            <input
              ref={packInputRef}
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handlePackFilesChange(e.target.files)}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => packInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              导入 .examhub（可多选）
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleLoadDemo}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <Sparkles className="h-3.5 w-3.5 text-amber-500" />
              载入 5 题演示包
            </button>
          </div>
        </div>

        {/* URL 一键订阅导入栏 */}
        <div className="mt-3 flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-52">
            <Link2 className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="url"
              value={packUrl}
              onChange={(e) => setPackUrl(e.target.value)}
              placeholder="可选：粘贴 .examhub 课程包直链 URL（如 GitHub Releases / 班级分享直链）一键订阅导入..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-8 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
          <button
            type="button"
            disabled={busy || !packUrl.trim()}
            onClick={() => handleImportFromUrl()}
            className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
          >
            URL 订阅导入
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {courses.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: c.color }}
                  />
                  <span className="text-sm font-bold text-slate-900">{c.name}</span>
                  <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-600">
                    {c.pack_id} · v{c.version}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  作者：{c.author} · 更新于 {c.updated_at.slice(0, 10)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {c.source_url && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleImportFromUrl(c.source_url)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    检查更新
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleExportPack(c.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出 .examhub
                </button>
                <button
                  type="button"
                  onClick={() => handleUninstall(c.id, c.name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  卸载
                </button>
              </div>
            </div>
          ))}
          {courses.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500">
              暂未安装任何课程包。点击上方按钮导入 .examhub 文件，或一键载入 5 题演示包。
            </div>
          )}
        </div>
      </section>

      {/* 2. 个人进度备份与多端合并 (.examhub-backup) */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-50/75 via-white to-teal-50/45 p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ArchiveRestore className="h-4 w-4 text-emerald-600" />
              个人进度备份与多端合并（.examhub-backup）
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              包含作答历史、错因标签、收藏、AI 笔记、自组卷、计划打卡与单双周排班（不含 API Key），导入按 UUID 智能合并。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={backupInputRef}
              type="file"
              className="hidden"
              onChange={(e) => handleBackupImport(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => backupInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              导入 / 合并 .examhub-backup
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleBackupExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50"
            >
              <Download className="h-3.5 w-3.5" />
              导出当前设备进度包
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-white p-3 shadow-2xs">
            <div className="text-lg font-bold text-slate-900">{totalQuestions}</div>
            <div className="text-xs text-slate-500">本地离线题目</div>
          </div>
          <div className="rounded-xl bg-white p-3 shadow-2xs">
            <div className="text-lg font-bold text-blue-700">{totalAttempts}</div>
            <div className="text-xs text-slate-500">作答记录 (UUID)</div>
          </div>
          <div className="rounded-xl bg-white p-3 shadow-2xs">
            <div className="text-lg font-bold text-indigo-700">{totalQaNotes}</div>
            <div className="text-xs text-slate-500">AI 疑难问答笔记</div>
          </div>
        </div>

        {storageStatus && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2 text-xs ${
              storageStatus.persisted
                ? 'border-emerald-200 bg-white text-emerald-800'
                : 'border-amber-200 bg-amber-50 text-amber-900'
            }`}
          >
            {storageStatus.persisted ? (
              <span>
                🛡️ 本机离线存储已获浏览器<strong>持久化保护</strong>（不会被系统自动回收）。
              </span>
            ) : (
              <span>
                ⚠️ 当前处于普通浏览器标签模式（iPad Safari 7 天未访问可能回收缓存）。建议点右上角「共享 → 添加到主屏幕」并定期导出备份或开启坚果云同步。
              </span>
            )}
          </div>
        )}
      </section>

      {/* 3. AI 助手、CF Worker 代理与坚果云 WebDAV 云同步配置 */}
      <section className="space-y-5 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <HardDrive className="h-4 w-4 text-blue-600" />
            AI 助教、双学辅代理与坚果云 WebDAV 云同步（全部仅存本机）
          </h3>
          <p className="mt-1 text-xs text-slate-500">
            所有密钥仅保存在本设备 IndexedDB。iPad 与电脑配置同一套坚果云 WebDAV 账号即可一键互通进度！
          </p>
        </div>

        {/* AI 配置 */}
        <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:grid-cols-2">
          <div className="col-span-full text-xs font-bold text-slate-700">✨ AI 助教设置</div>
          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>AI 服务提供方</span>
            <select
              value={settings.ai_provider}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  ai_provider: e.target.value as AppSettings['ai_provider'],
                })
              }
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            >
              <option value="gemini">Google Gemini 原生（支持手写 PDF 批改与草稿识图）</option>
              <option value="openai_compat">OpenAI 兼容接口（DeepSeek / 通义千问等，国内直连）</option>
            </select>
          </label>

          {settings.ai_provider === 'gemini' ? (
            <>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Gemini API Key</span>
                <input
                  type="password"
                  value={settings.gemini_api_key}
                  onChange={(e) => setSettings({ ...settings, gemini_api_key: e.target.value })}
                  placeholder="AIza..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Gemini 模型名称</span>
                <input
                  type="text"
                  list="gemini-model-presets"
                  value={settings.gemini_model}
                  onChange={(e) => setSettings({ ...settings, gemini_model: e.target.value })}
                  placeholder="gemini-3.8-flash"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
                <datalist id="gemini-model-presets">
                  <option value="gemini-3.8-flash" />
                  <option value="gemini-3.6-flash" />
                  <option value="gemini-flash-latest" />
                  <option value="gemini-3-flash-preview" />
                </datalist>
              </label>
            </>
          ) : (
            <>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>OpenAI 兼容 API Key</span>
                <input
                  type="password"
                  value={settings.openai_api_key}
                  onChange={(e) => setSettings({ ...settings, openai_api_key: e.target.value })}
                  placeholder="sk-..."
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>接口 Base URL</span>
                <input
                  type="url"
                  value={settings.openai_base_url}
                  onChange={(e) => setSettings({ ...settings, openai_base_url: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>模型名称</span>
                <input
                  type="text"
                  value={settings.openai_model}
                  onChange={(e) => setSettings({ ...settings, openai_model: e.target.value })}
                  placeholder="deepseek-chat"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
            </>
          )}
        </div>

        {/* 代理 + WebDAV 云同步配置 */}
        <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4 sm:grid-cols-2">
          <div className="col-span-full flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-slate-700">☁️ 坚果云 WebDAV 云同步 &amp; 跨域代理</span>
            {settings.last_sync_at && (
              <span className="text-[11px] text-emerald-700">
                上次同步：{settings.last_sync_at.slice(0, 16).replace('T', ' ')}
              </span>
            )}
          </div>

          <label className="col-span-full space-y-1 text-xs font-medium text-slate-700">
            <span>Cloudflare Worker 代理地址（用于解决浏览器访问双学辅资料库与坚果云 CORS）</span>
            <input
              type="url"
              value={settings.materials_proxy_url}
              onChange={(e) => setSettings({ ...settings, materials_proxy_url: e.target.value })}
              placeholder="https://xjtu-exam-studio-proxy.xxx.workers.dev"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>WebDAV 服务器地址</span>
            <input
              type="url"
              value={settings.webdav_url}
              onChange={(e) => setSettings({ ...settings, webdav_url: e.target.value })}
              placeholder="https://dav.jianguoyun.com/dav/"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>远程同步文件路径</span>
            <input
              type="text"
              value={settings.webdav_path}
              onChange={(e) => setSettings({ ...settings, webdav_path: e.target.value })}
              placeholder="/xjtu-exam-studio/sync-backup.examhub-backup"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>WebDAV 账号（如坚果云注册邮箱）</span>
            <input
              type="text"
              value={settings.webdav_username}
              onChange={(e) => setSettings({ ...settings, webdav_username: e.target.value })}
              placeholder="your-email@example.com"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-700">
            <span>WebDAV 应用密码（非登录密码）</span>
            <input
              type="password"
              value={settings.webdav_password}
              onChange={(e) => setSettings({ ...settings, webdav_password: e.target.value })}
              placeholder="坚果云「安全选项 → 第三方应用管理」生成"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={syncing}
            onClick={handleWebDavSyncNow}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
            保存并立即双向云同步
          </button>
          <button
            type="button"
            onClick={handleSaveSettings}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <Save className="h-3.5 w-3.5" />
            仅保存配置到本机
          </button>
        </div>
      </section>

      {/* 4. 开发者工具：JSON 批量批改入库 */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)]">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <FileJson className="h-4 w-4 text-slate-600" />
            批改 JSON 快捷导入（兼容 AGY 批改输出）
          </h3>
          <button
            type="button"
            onClick={() => setShowJsonImport((v) => !v)}
            className="text-xs font-semibold text-blue-600 hover:underline"
          >
            {showJsonImport ? '收起' : '展开粘贴框'}
          </button>
        </div>
        {showJsonImport && (
          <div className="mt-3 space-y-2.5">
            <textarea
              rows={5}
              value={batchJsonText}
              onChange={(e) => setBatchJsonText(e.target.value)}
              placeholder='粘贴 { "plan_id": "LA-W11-D1", "records": [ { "question_id": "LA-C1-C01", "result": "wrong", "error_tags": ["符号漏写"] } ] }'
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
            />
            <button
              type="button"
              onClick={handleBatchJsonGrading}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              解析并写入本地库
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
