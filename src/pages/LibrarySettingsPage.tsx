import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArchiveRestore,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Cloud,
  Download,
  FileJson,
  HardDrive,
  Link2,
  Loader2,
  Monitor,
  Moon,
  Package,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { sortChaptersByOrder, writeCachedThemeMode } from '@/core';
import { AboutUpdateCard } from '@/components/settings/AboutUpdateCard';
import { ChapterOrderCalibrator } from '@/components/settings/ChapterOrderCalibrator';
import { CourseCatalogCenter } from '@/components/settings/CourseCatalogCenter';
import { APP_VERSION, normalizeVersion } from '@/services/app-updater';
import {
  AI_NATIVE_PRESETS,
  AI_WEB_PRESETS,
  buildShortcutUrl,
  launchAiTarget,
  resolveAiLaunchTarget,
} from '@/services/ai-launcher';
import {
  exportSilentSnapshotToBlob,
  loadSilentLocalSnapshot,
  restoreFromSilentSnapshot,
} from '@/services/auto-backup';
import { exportPersonalBackupToBlob, importBackupFromFile } from '@/services/backup-io';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import {
  archiveQaFromText,
  hasQaArchiveBlock,
  importGeminiGradingJson,
} from '@/services/gemini-collab';
import {
  bumpPackVersion,
  exportCoursePackToBlob,
  importCoursePackFromFile,
  importCoursePackFromUrl,
} from '@/services/pack-io';
import { downloadBlobFile } from '@/services/pdf-exporter';
import { syncWithWebDav } from '@/services/webdav-sync';
import {
  db,
  detectPlatform,
  getCourseStudyPrefs,
  installCoursePack,
  loadAppSettings,
  loadScheduleProfile,
  loadV2Preferences,
  nowIso,
  requestPersistentStorage,
  saveAppSettings,
  uninstallCoursePack,
  updateCourseStudyPrefs,
  type StoragePersistenceStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_APP_SETTINGS,
  DEFAULT_V2_USER_PREFERENCES,
  type AppSettings,
  type ThemeMode,
} from '@/types';

const ScheduleEditorModal = lazy(() =>
  import('@/components/schedule/ScheduleEditorModal').then((m) => ({
    default: m.ScheduleEditorModal,
  })),
);

export function LibrarySettingsPage() {
  const { activeCourseId, setActiveCourseId, showToast } = useAppStore();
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
  const [isStandalone, setIsStandalone] = useState(() => detectPlatform().isStandalonePWA);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [packUrl, setPackUrl] = useState('');
  const [batchJsonText, setBatchJsonText] = useState('');
  const [showJsonImport, setShowJsonImport] = useState(false);
  const [showSyncSettings, setShowSyncSettings] = useState(false);
  const [showV2Switches, setShowV2Switches] = useState(false);
  const [scheduleEditorOpen, setScheduleEditorOpen] = useState(false);
  const [v2CourseId, setV2CourseId] = useState('');
  const [exportModal, setExportModal] = useState<{
    courseId: string;
    courseName: string;
    currentVersion: string;
    nextVersion: string;
    syncLocalVersion: boolean;
  } | null>(null);

  const v2Preferences = useLiveQuery(
    () => loadV2Preferences(),
    [],
    DEFAULT_V2_USER_PREFERENCES,
  );
  const silentSnapshot = useLiveQuery(() => loadSilentLocalSnapshot(), [], null);
  const scheduleProfile = useLiveQuery(() => loadScheduleProfile(), [], null);
  const targetV2CourseId =
    v2CourseId && courses.some((c) => c.id === v2CourseId)
      ? v2CourseId
      : activeCourseId || courses[0]?.id || '';
  const targetCourseChapters = useLiveQuery(
    () =>
      targetV2CourseId
        ? db.chapters.where('course_id').equals(targetV2CourseId).sortBy('chapter_no')
        : [],
    [targetV2CourseId],
    [],
  );
  const targetCoursePrefs = getCourseStudyPrefs(v2Preferences, targetV2CourseId);
  const targetCourseName =
    courses.find((c) => c.id === targetV2CourseId)?.name ?? '当前课程';
  const orderedTargetChapters = sortChaptersByOrder(
    targetCourseChapters,
    targetCoursePrefs.chapter_order,
  );

  useEffect(() => {
    loadAppSettings().then(setSettings);
    requestPersistentStorage().then(setStorageStatus);

    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(display-mode: standalone)');
    const syncStandalone = () => setIsStandalone(detectPlatform().isStandalonePWA);
    syncStandalone();
    mq.addEventListener?.('change', syncStandalone);
    return () => mq.removeEventListener?.('change', syncStandalone);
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
      const knowledgeNotePart =
        res.knowledgeNotesMerged > 0 ? `、${res.knowledgeNotesMerged} 条知识点笔记` : '';
      showToast(
        `进度合并完成：新增 ${res.attemptsAdded} 条作答、${res.favoritesMerged} 收藏、${res.qaNotesAdded} 条 AI 笔记${knowledgeNotePart}、${res.planProgressMerged} 项计划${res.scheduleImported ? ' + 课表排班' : ''}`,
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
      downloadBlobFile(blob, filename);
      showToast(`已导出个人进度备份：${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出备份失败', 'error');
    }
  };

  const handleExportSilentSnapshot = async () => {
    try {
      const { filename, blob } = await exportSilentSnapshotToBlob();
      downloadBlobFile(blob, filename);
      showToast(`已导出最近静默快照：${filename}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出静默快照失败', 'error');
    }
  };

  const handleRestoreSilentSnapshot = async () => {
    if (!silentSnapshot) return;
    const ok = window.confirm(
      `确定从本地静默快照恢复吗？\n\n快照时间：${silentSnapshot.meta.saved_at.slice(0, 19).replace('T', ' ')}\n包含 ${silentSnapshot.meta.attempt_count} 条作答记录、${silentSnapshot.meta.qa_note_count} 条 AI 笔记。\n\n将采用无损合并策略，不会删除本地已有较新数据。`,
    );
    if (!ok) return;
    setBusy(true);
    try {
      const res = await restoreFromSilentSnapshot();
      showToast(
        `已从静默快照恢复：新增 ${res.attemptsAdded} 条作答、${res.favoritesMerged} 收藏、${res.qaNotesAdded} 条 AI 笔记`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '从静默快照恢复失败', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleOpenExportModal = (courseId: string, courseName: string, currentVersion: string) => {
    setExportModal({
      courseId,
      courseName,
      currentVersion,
      nextVersion: bumpPackVersion(currentVersion),
      syncLocalVersion: true,
    });
  };

  const handleConfirmExportPack = async () => {
    if (!exportModal) return;
    const cleanVersion = exportModal.nextVersion.trim();
    if (!cleanVersion) {
      showToast('请输入有效的导出版本号', 'error');
      return;
    }
    setBusy(true);
    try {
      const { filename, blob } = await exportCoursePackToBlob(exportModal.courseId, {
        versionOverride: cleanVersion,
      });
      if (exportModal.syncLocalVersion && cleanVersion !== exportModal.currentVersion) {
        await db.courses.update(exportModal.courseId, {
          version: cleanVersion,
          updated_at: nowIso(),
        });
      }
      downloadBlobFile(blob, filename);
      showToast(
        `已导出新版课程包：${filename}${exportModal.syncLocalVersion ? '（已同步本地版本号）' : ''}`,
        'success',
      );
      setExportModal(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导出失败', 'error');
    } finally {
      setBusy(false);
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
      if (hasQaArchiveBlock(batchJsonText)) {
        const aiTarget = resolveAiLaunchTarget(settings);
        const qaRes = await archiveQaFromText(batchJsonText, {
          courseId: activeCourseId || 'general',
          modelLabel: `${aiTarget.label} 协同`,
          syncPitfallTag: true,
        });
        setBatchJsonText('');
        const tagPart = qaRes.pitfallTag ? `（已提取避坑标签 #${qaRes.pitfallTag}）` : '';
        showToast(
          `已识别 [XJTU_QA_ARCHIVE] 并归档至「${qaRes.questionId || 'AI 疑难问答笔记'}」${tagPart}`,
          'success',
        );
        return;
      }

      const res = await importGeminiGradingJson(batchJsonText, { refreshWeekend: true });
      setBatchJsonText('');
      const refreshSuffix =
        res.refreshedWeeks.length > 0
          ? `（已同步刷新第 ${res.refreshedWeeks.join('、')} 周周末卷）`
          : '';
      showToast(`${res.message}${refreshSuffix}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '导入失败', 'error');
    }
  };

  const handleSaveAiSettings = async () => {
    const saved = await saveAppSettings({
      ai_launch_mode: settings.ai_launch_mode,
      ai_target_label: settings.ai_target_label,
      gemini_app_url: settings.gemini_app_url,
      ai_shortcut_name: settings.ai_shortcut_name,
      ai_native_uri: settings.ai_native_uri,
    });
    const target = resolveAiLaunchTarget(saved);
    showToast(`已保存 AI 跳转配置至本机（当前目标：${target.label}）`, 'success');
  };

  const handleThemeModeChange = async (mode: ThemeMode) => {
    writeCachedThemeMode(mode);
    const saved = await saveAppSettings({ theme_mode: mode });
    setSettings(saved);
  };

  const handleSaveSyncSettings = async () => {
    await saveAppSettings({
      materials_proxy_url: settings.materials_proxy_url,
      webdav_url: settings.webdav_url,
      webdav_path: settings.webdav_path,
      webdav_username: settings.webdav_username,
      webdav_password: settings.webdav_password,
      auto_daily_webdav_sync: settings.auto_daily_webdav_sync,
    });
    showToast('已保存代理与坚果云配置至本机', 'success');
  };

  const handleWebDavSyncNow = async () => {
    setSyncing(true);
    try {
      const saved = await saveAppSettings({
        materials_proxy_url: settings.materials_proxy_url,
        webdav_url: settings.webdav_url,
        webdav_path: settings.webdav_path,
        webdav_username: settings.webdav_username,
        webdav_password: settings.webdav_password,
        auto_daily_webdav_sync: settings.auto_daily_webdav_sync,
      });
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
      {/* 0. 应用版本、外观主题与架构说明 */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-white px-6 py-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-sm font-bold text-slate-900 dark:text-slate-100">XJTU Exam Studio</span>
          <span
            className="rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold"
            style={{
              backgroundColor: 'var(--course-accent-soft)',
              color: 'var(--course-accent-fg)',
            }}
          >
            v{normalizeVersion(APP_VERSION)}
          </span>
          <span className="hidden text-xs text-slate-500 dark:text-slate-400 sm:inline">
            离线优先 · 课程包分离 · AI 划词批改 · 多端 WebDAV 同步
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">外观：</span>
          <div className="inline-flex rounded-full bg-slate-100 p-1 dark:bg-slate-800">
            {(
              [
                { id: 'light', label: '浅色', icon: Sun },
                { id: 'dark', label: '深色', icon: Moon },
                { id: 'system', label: '跟随系统', icon: Monitor },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = settings.theme_mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => void handleThemeModeChange(opt.id)}
                  style={
                    active
                      ? {
                          backgroundColor: 'var(--course-accent)',
                          color: 'var(--course-accent-contrast)',
                        }
                      : undefined
                  }
                  className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-semibold transition ${
                    active
                      ? 'shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 0.2 刷题偏好设置 */}
      <section className="rounded-3xl bg-white px-6 py-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">刷题偏好</h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              「粗心」快速打卡时跳过错因胶囊弹窗，直接入库并弹出轻量提示（「卡顿」与「不会」仍弹窗记录错因）。
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.skip_careless_reason_modal}
            onClick={async () => {
              const next = !settings.skip_careless_reason_modal;
              const saved = await saveAppSettings({ skip_careless_reason_modal: next });
              setSettings(saved);
              showToast(
                next ? '已开启「粗心不弹错因框」' : '已关闭「粗心不弹错因框」',
                'info',
              );
            }}
            style={
              settings.skip_careless_reason_modal
                ? {
                    backgroundColor: 'var(--course-accent)',
                    color: 'var(--course-accent-contrast)',
                  }
                : undefined
            }
            className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition ${
              settings.skip_careless_reason_modal
                ? 'shadow-2xs'
                : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
            }`}
          >
            <span>粗心不弹错因框</span>
            <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] dark:bg-white/10">
              {settings.skip_careless_reason_modal ? '已开启' : '已关闭'}
            </span>
          </button>
        </div>
      </section>

      {/* 0.5 选课中心（在线课程包索引与批量安装/升级） */}
      <CourseCatalogCenter
        catalogUrl={settings.catalog_url}
        proxyUrl={settings.materials_proxy_url}
        installedCourses={courses}
        onSaveCatalogUrl={async (nextUrl) => {
          const saved = await saveAppSettings({ catalog_url: nextUrl });
          setSettings(saved);
        }}
        onBatchInstalled={(firstCourseId) => {
          if (firstCourseId && !activeCourseId) {
            setActiveCourseId(firstCourseId);
          }
        }}
        showToast={showToast}
      />

      {/* 0.6 周排班 & 导入课表（独立轻量快捷入口，主入口在复习总览首页） */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-white px-6 py-4 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="h-4 w-4 shrink-0" style={{ color: 'var(--course-accent-fg)' }} />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              周排班 &amp; 导入课表
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {scheduleProfile
                ? `当前方案：${scheduleProfile.name}（主入口位于「复习总览 & 排班」首页）`
                : '尚未设置周排班，可一键智能排班或导入高校 .ics / AI 截图课表。'}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setScheduleEditorOpen(true)}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <CalendarDays className="h-3.5 w-3.5" style={{ color: 'var(--course-accent-fg)' }} />
          {scheduleProfile ? '调整周排班' : '立即排班 / 导入课表'}
        </button>
      </section>

      {/* 0.7 学习进度与章节校准（已学门控 / 章节顺序 / 自定义题量） */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <SlidersHorizontal className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              学习进度与章节校准（已学门控 / 章节顺序 / 自定义题量）
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              默认全章节开放、开箱即刷；可按课程独立开启「已学进度门控」、校准教材章节顺序或设定「自定义档」默认题量。
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowV2Switches((v) => !v)}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {showV2Switches ? (
              <>
                收起 <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                展开配置 <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>

        {showV2Switches && (
          <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
            {courses.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                请先导入至少一个课程包，再配置课程级进度门控与题量偏好。
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>配置课程：</span>
                    <select
                      value={targetV2CourseId}
                      onChange={(e) => setV2CourseId(e.target.value)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span>自定义档默认题量：</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={targetCoursePrefs.custom_tier_count}
                      onChange={(e) => {
                        const val = Math.max(1, Math.min(60, Number(e.target.value) || 10));
                        void updateCourseStudyPrefs(targetV2CourseId, { custom_tier_count: val });
                      }}
                      className="w-16 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-center text-xs font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                    <span className="font-normal text-slate-500 dark:text-slate-400">题</span>
                  </label>
                </div>

                <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/50">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-slate-100">
                        已学进度门控（仅刷已学章节）
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        开启后，每日排班、分类题库与智能组卷将统一过滤未勾选章节。
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextEnabled = !targetCoursePrefs.progress_gate_enabled;
                        const hasLearned = targetCoursePrefs.learned_chapters.length > 0;
                        const defaultLearned =
                          nextEnabled && !hasLearned && orderedTargetChapters.length > 0
                            ? orderedTargetChapters
                                .slice(0, Math.max(1, Math.ceil(orderedTargetChapters.length / 2)))
                                .map((ch) => ch.chapter_no)
                            : targetCoursePrefs.learned_chapters;
                        void updateCourseStudyPrefs(targetV2CourseId, {
                          progress_gate_enabled: nextEnabled,
                          learned_chapters: defaultLearned,
                        });
                      }}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                        targetCoursePrefs.progress_gate_enabled
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {targetCoursePrefs.progress_gate_enabled ? '已开启（点击关闭）' : '已关闭（点击开启）'}
                    </button>
                  </div>

                  {targetCoursePrefs.progress_gate_enabled && (
                    <div className="space-y-2 border-t border-slate-200/70 pt-3 dark:border-slate-700">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                          已学章节（{targetCoursePrefs.learned_chapters.length} / {targetCourseChapters.length}）：
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              void updateCourseStudyPrefs(targetV2CourseId, {
                                learned_chapters: orderedTargetChapters.map((c) => c.chapter_no),
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            全选
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void updateCourseStudyPrefs(targetV2CourseId, {
                                learned_chapters: orderedTargetChapters
                                  .slice(0, Math.max(1, Math.ceil(orderedTargetChapters.length / 2)))
                                  .map((c) => c.chapter_no),
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            仅选前一半
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void updateCourseStudyPrefs(targetV2CourseId, {
                                learned_chapters: [],
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 font-medium text-rose-600 hover:bg-rose-50 dark:border-slate-700 dark:bg-slate-800 dark:text-rose-400 dark:hover:bg-rose-950/40"
                          >
                            清空
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {orderedTargetChapters.map((ch) => {
                          const checked = targetCoursePrefs.learned_chapters.includes(ch.chapter_no);
                          return (
                            <button
                              key={ch.key}
                              type="button"
                              onClick={() => {
                                const next = checked
                                  ? targetCoursePrefs.learned_chapters.filter(
                                      (n) => n !== ch.chapter_no,
                                    )
                                  : [...targetCoursePrefs.learned_chapters, ch.chapter_no].sort(
                                      (a, b) => a - b,
                                    );
                                void updateCourseStudyPrefs(targetV2CourseId, {
                                  learned_chapters: next,
                                });
                              }}
                              className={`rounded-xl border px-2.5 py-1 text-xs font-medium transition ${
                                checked
                                  ? 'border-blue-600 bg-blue-600 text-white'
                                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                              }`}
                            >
                              {checked ? '✓ ' : ''}第{ch.chapter_no}章 · {ch.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                <ChapterOrderCalibrator
                  courseId={targetV2CourseId}
                  courseName={targetCourseName}
                  chapters={targetCourseChapters}
                  chapterOrder={targetCoursePrefs.chapter_order}
                />
              </>
            )}
          </div>
        )}
      </section>

      {/* 1. 课程包管理（本地多选 + URL 订阅） */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-slate-900 dark:text-slate-100">
              <Package className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
              本地课程包管理（.examhub）
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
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
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition hover:opacity-90 disabled:opacity-50"
            >
              <Upload className="h-3.5 w-3.5" />
              导入 .examhub（可多选）
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleLoadDemo}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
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
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pr-3 pl-8 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
          </div>
          <button
            type="button"
            disabled={busy || !packUrl.trim()}
            onClick={() => handleImportFromUrl()}
            className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-900/50"
          >
            URL 订阅导入
          </button>
        </div>

        <div className="mt-4 space-y-3">
          {courses.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/60"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: c.color }}
                  />
                  <span className="text-sm font-bold text-slate-900 dark:text-slate-100">{c.name}</span>
                  <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                    {c.pack_id} · v{c.version}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  作者：{c.author} · 更新于 {c.updated_at.slice(0, 10)}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {c.source_url && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleImportFromUrl(c.source_url)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800/60 dark:bg-blue-950/50 dark:text-blue-300 dark:hover:bg-blue-900/50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    检查更新
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenExportModal(c.id, c.name, c.version)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出新版 .examhub
                </button>
                <button
                  type="button"
                  onClick={() => handleUninstall(c.id, c.name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-900/50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  卸载
                </button>
              </div>
            </div>
          ))}
          {courses.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              暂未安装任何课程包。点击上方按钮导入 .examhub 文件，或一键载入 5 题演示包。
            </div>
          )}
        </div>
      </section>

      {/* 2. 个人进度备份与多端合并 (.examhub-backup) */}
      <section className="rounded-3xl bg-gradient-to-br from-emerald-50/75 via-white to-teal-50/45 p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-emerald-900/40 dark:from-emerald-950/35 dark:via-slate-900 dark:to-teal-950/25 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <ArchiveRestore className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              个人进度备份与多端合并（.examhub-backup）
            </h3>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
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
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
            >
              <Download className="h-3.5 w-3.5" />
              导出当前设备进度包
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-3 text-center">
          <div className="rounded-xl bg-white p-3 shadow-2xs dark:bg-slate-800/80">
            <div className="text-lg font-bold text-slate-900 dark:text-slate-100">{totalQuestions}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">本地离线题目</div>
          </div>
          <div className="rounded-xl bg-white p-3 shadow-2xs dark:bg-slate-800/80">
            <div className="text-lg font-bold text-blue-700 dark:text-blue-400">{totalAttempts}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">作答记录 (UUID)</div>
          </div>
          <div className="rounded-xl bg-white p-3 shadow-2xs dark:bg-slate-800/80">
            <div className="text-lg font-bold text-indigo-700 dark:text-indigo-400">{totalQaNotes}</div>
            <div className="text-xs text-slate-500 dark:text-slate-400">AI 疑难问答笔记</div>
          </div>
        </div>

        {/* 本地自动静默快照卡片 */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200/80 bg-white/90 px-4 py-3 dark:border-emerald-900/50 dark:bg-slate-900/80">
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-800 dark:text-slate-100">
              本地自动静默快照
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
              {silentSnapshot ? (
                <>
                  最近保存：{silentSnapshot.meta.saved_at.slice(0, 19).replace('T', ' ')} ·{' '}
                  {silentSnapshot.meta.attempt_count} 条作答 · {silentSnapshot.meta.qa_note_count} 条 AI 笔记 ·{' '}
                  {(silentSnapshot.meta.size_bytes / 1024).toFixed(1)} KB
                </>
              ) : (
                '暂未生成静默快照（每次刷题打卡后将自动静默保存最近 1 份完整进度）'
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || !silentSnapshot}
              onClick={handleExportSilentSnapshot}
              className="inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-1.5 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
            >
              <Download className="h-3.5 w-3.5" />
              导出最近快照（.examhub-backup）
            </button>
            <button
              type="button"
              disabled={busy || !silentSnapshot}
              onClick={handleRestoreSilentSnapshot}
              className="inline-flex min-h-8 touch-manipulation items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <ArchiveRestore className="h-3.5 w-3.5" />
              从静默快照一键恢复
            </button>
          </div>
        </div>

        {storageStatus && (storageStatus.persisted || !isStandalone) && (
          <div
            className={`mt-3 rounded-xl border px-3.5 py-2 text-xs ${
              storageStatus.persisted
                ? 'border-emerald-200 bg-white text-emerald-800 dark:border-emerald-800/60 dark:bg-slate-900/80 dark:text-emerald-300'
                : 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200'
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

      {/* 3A. AI 助教跳转目标设置（纯本机生效，无需 API Key 与云同步） */}
      <section className="space-y-4 rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <Sparkles className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
            AI 助教跳转目标设置（纯本机生效 · 不强绑 API Key）
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            选择跳转到 Gemini、DeepSeek、ChatGPT、Kimi、豆包等网页版或本机 App，配置仅保存在当前设备。
          </p>
        </div>

        <div className="space-y-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/60">
          {/* 三态跳转模式选择器 */}
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: 'web', label: '🌐 网页 URL' },
                { id: 'ios_shortcut', label: '⚡ iOS / iPadOS 快捷指令' },
                { id: 'native_scheme', label: '📱 安卓 / 鸿蒙 App 唤起' },
              ] as const
            ).map((item) => {
              const active = settings.ai_launch_mode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    setSettings((prev) => ({
                      ...prev,
                      ai_launch_mode: item.id,
                      ai_target_label:
                        prev.ai_target_label ||
                        (item.id === 'ios_shortcut' ? '快捷指令' : 'Gemini'),
                    }))
                  }
                  className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'border-blue-600 bg-blue-600 text-white shadow-2xs'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>

          {/* 按钮显示名称 */}
          <label className="block space-y-1 text-xs font-medium text-slate-700">
            <span>AI 按钮显示名称（将同步显示在交卷批改、划词追问与目录校准入口）</span>
            <input
              type="text"
              value={settings.ai_target_label}
              onChange={(e) => setSettings({ ...settings, ai_target_label: e.target.value })}
              placeholder="例如：Gemini / DeepSeek / ChatGPT / Kimi / 豆包"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs sm:max-w-sm"
            />
          </label>

          {/* 模式 1：网页 URL */}
          {settings.ai_launch_mode === 'web' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500">常用网页快捷预设：</span>
                {AI_WEB_PRESETS.map((preset) => {
                  const isSelected = settings.gemini_app_url.trim() === preset.url;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() =>
                        setSettings((prev) => ({
                          ...prev,
                          gemini_app_url: preset.url,
                          ai_target_label: preset.label,
                        }))
                      }
                      className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                        isSelected
                          ? 'border-blue-500 bg-blue-50 text-blue-700'
                          : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>自定义网页跳转地址（https://...）</span>
                <input
                  type="text"
                  value={settings.gemini_app_url}
                  onChange={(e) => setSettings({ ...settings, gemini_app_url: e.target.value })}
                  placeholder="https://gemini.google.com/app"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
            </div>
          )}

          {/* 模式 2：iOS / iPadOS 快捷指令 */}
          {settings.ai_launch_mode === 'ios_shortcut' && (
            <div className="space-y-2">
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>iOS / iPadOS 快捷指令名称</span>
                <input
                  type="text"
                  value={settings.ai_shortcut_name}
                  onChange={(e) => setSettings({ ...settings, ai_shortcut_name: e.target.value })}
                  placeholder="例如：打开 Gemini（或你的快捷指令完整名称）"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                />
              </label>
              <div className="rounded-lg border border-slate-200/80 bg-white px-3 py-2 font-mono text-[11px] text-slate-600">
                拼接协议预览：{buildShortcutUrl(settings.ai_shortcut_name) || 'shortcuts://run-shortcut?name=你的指令名'}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-500">
                在 iPad「快捷指令」App 新建指令（如“打开 App → Gemini / 豆包 / DeepSeek”），在此填入指令名称即可自动编码唤起。
              </p>
            </div>
          )}

          {/* 模式 3：安卓 / 鸿蒙本机 App 唤起 */}
          {settings.ai_launch_mode === 'native_scheme' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500">参考模板：</span>
                {AI_NATIVE_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.hint}
                    onClick={() =>
                      setSettings((prev) => ({
                        ...prev,
                        ai_native_uri: preset.uri,
                        ai_target_label: preset.label.replace(/\s*\(.*\)$/, ''),
                      }))
                    }
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                      settings.ai_native_uri.trim() === preset.uri
                        ? 'border-blue-500 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              <label className="block space-y-1 text-xs font-medium text-slate-700">
                <span>自定义 URL Scheme 或 Android Intent URI</span>
                <input
                  type="text"
                  value={settings.ai_native_uri}
                  onChange={(e) => setSettings({ ...settings, ai_native_uri: e.target.value })}
                  placeholder="例如：deepseek:// 或 intent://...#Intent;scheme=https;package=...;end"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs"
                />
              </label>
              <p className="text-[11px] leading-relaxed text-slate-500">
                不同安卓 / 鸿蒙机型或浏览器对 Scheme / Intent 拦截策略不同；若唤起失败，系统会自动温和提示你手动切到目标 App 粘贴（剪贴板已保留完整提示词）。
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500">
            仅存本机 IndexedDB，随时切换其他 AI，无需配置坚果云
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const res = launchAiTarget(settings, {
                  onFallbackHint: (msg) => showToast(msg, 'info'),
                });
                if (res.launched) {
                  showToast(`正在测试跳转至「${res.target.label}」...`, 'info');
                }
              }}
              className="rounded-xl border border-blue-200 bg-white px-3.5 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50"
            >
              测试当前跳转
            </button>
            <button
              type="button"
              onClick={handleSaveAiSettings}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Save className="h-3.5 w-3.5" />
              保存 AI 跳转配置
            </button>
          </div>
        </div>
      </section>

      {/* 3B. 坚果云 WebDAV 云同步 & 双学辅跨域代理（进阶可选，默认收起） */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <HardDrive className="h-4 w-4 text-slate-600 dark:text-slate-400" />
              坚果云 WebDAV 云同步 &amp; 双学辅跨域代理（进阶可选）
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              仅需多端自动同步进度，或在网页/PWA 中启用双学辅在线代理时再填写；单设备离线使用可跳过本区，用上方 <code className="font-mono">.examhub-backup</code> 本地备份即可。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {settings.last_sync_at ? (
              <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                上次同步：{settings.last_sync_at.slice(0, 16).replace('T', ' ')}
              </span>
            ) : (
              <span
                className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${
                  settings.webdav_username.trim() || settings.materials_proxy_url.trim()
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                    : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                {settings.webdav_username.trim() || settings.materials_proxy_url.trim()
                  ? '已配置'
                  : '未配置'}
              </span>
            )}
            <button
              type="button"
              onClick={() => setShowSyncSettings((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {showSyncSettings ? (
                <>
                  收起 <ChevronUp className="h-3.5 w-3.5" />
                </>
              ) : (
                <>
                  展开配置 <ChevronDown className="h-3.5 w-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {showSyncSettings && (
          <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
            {/* 代理 + WebDAV 云同步配置 */}
            <div className="grid grid-cols-1 gap-3.5 rounded-xl border border-slate-100 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/60 sm:grid-cols-2">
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

          <div className="col-span-full flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/80 bg-white/80 px-3.5 py-2.5 dark:border-slate-700/80 dark:bg-slate-900/70">
            <div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                每日自动云同步（默认关闭）
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                开启后，仅在已填写 WebDAV 账密、设备在线且距上次同步超过 20 小时时，启动应用后静默同步一次。
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={settings.auto_daily_webdav_sync}
              onClick={async () => {
                const next = !settings.auto_daily_webdav_sync;
                const saved = await saveAppSettings({ auto_daily_webdav_sync: next });
                setSettings(saved);
                showToast(
                  next ? '已开启每日自动云同步' : '已关闭每日自动云同步',
                  'info',
                );
              }}
              style={
                settings.auto_daily_webdav_sync
                  ? {
                      backgroundColor: 'var(--course-accent)',
                      color: 'var(--course-accent-contrast)',
                    }
                  : undefined
              }
              className={`inline-flex min-h-8 shrink-0 touch-manipulation items-center gap-2 rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                settings.auto_daily_webdav_sync
                  ? 'shadow-2xs'
                  : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              <span>{settings.auto_daily_webdav_sync ? '已开启' : '已关闭'}</span>
            </button>
          </div>
        </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleSaveSyncSettings}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Save className="h-3.5 w-3.5" />
                仅保存代理 / 云同步配置
              </button>
              <button
                type="button"
                disabled={syncing}
                onClick={handleWebDavSyncNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                {syncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
                保存并立即双向云同步
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 4. 开发者工具：JSON 批量批改入库 */}
      <section className="rounded-3xl bg-white p-6 shadow-[0_2px_14px_rgba(15,23,42,0.04)] dark:border dark:border-slate-800/80 dark:bg-slate-900 dark:shadow-none">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <FileJson className="h-4 w-4 text-slate-600 dark:text-slate-400" />
            批改 JSON / AI 笔记归档快捷导入（兼容 AGY 批改与 [XJTU_QA_ARCHIVE]）
          </h3>
          <button
            type="button"
            onClick={() => setShowJsonImport((v) => !v)}
            className="text-xs font-semibold hover:underline"
            style={{ color: 'var(--course-accent-fg)' }}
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
              placeholder='粘贴批改 JSON（如 { "plan_id": "LA-W11-D1", "records": [...] }）或单题追问归档块 [XJTU_QA_ARCHIVE]...[/XJTU_QA_ARCHIVE]'
              className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />
            <button
              type="button"
              onClick={handleBatchJsonGrading}
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-slate-700 dark:hover:bg-slate-600"
            >
              解析并写入本地库
            </button>
          </div>
        )}
      </section>

      {/* 5. 关于与更新（版本号 / 更新日志 / 项目主页 / 桌面安装 / 检查更新） */}
      <AboutUpdateCard showToast={showToast} />

      {exportModal && (
        <div
          className="fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-slate-900/55 p-3 backdrop-blur-xs sm:p-5"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setExportModal(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
                  <Download className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
                  导出新版 .examhub 课程包
                </h3>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  {exportModal.courseName}（当前版本 v{exportModal.currentVersion}）
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModal(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4 px-5 py-4 text-xs">
              <label className="block space-y-1.5 font-medium text-slate-700 dark:text-slate-300">
                <span>导出版本号（已自动递增末位数字，可自行微调）</span>
                <input
                  type="text"
                  value={exportModal.nextVersion}
                  onChange={(e) =>
                    setExportModal((prev) =>
                      prev ? { ...prev, nextVersion: e.target.value } : null,
                    )
                  }
                  placeholder="例如：2026.12.3"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2.5 text-slate-700 dark:border-slate-800 dark:bg-slate-800/50 dark:text-slate-300">
                <input
                  type="checkbox"
                  checked={exportModal.syncLocalVersion}
                  onChange={(e) =>
                    setExportModal((prev) =>
                      prev ? { ...prev, syncLocalVersion: e.target.checked } : null,
                    )
                  }
                  className="rounded border-slate-300"
                />
                <span>导出同时更新本地课程版本号为 v{exportModal.nextVersion.trim() || exportModal.currentVersion}</span>
              </label>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
              <button
                type="button"
                onClick={() => setExportModal(null)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy || !exportModal.nextVersion.trim()}
                onClick={handleConfirmExportPack}
                style={{
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }}
                className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                {busy ? '打包中...' : '确认打包并下载'}
              </button>
            </div>
          </div>
        </div>
      )}
      {scheduleEditorOpen && (
        <Suspense fallback={null}>
          <ScheduleEditorModal
            open={scheduleEditorOpen}
            initialTab="free"
            initialProfile={scheduleProfile}
            courses={courses}
            onClose={() => setScheduleEditorOpen(false)}
            onSaved={() => {}}
            showToast={showToast}
          />
        </Suspense>
      )}
    </div>
  );
}
