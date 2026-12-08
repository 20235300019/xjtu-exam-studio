import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  applyCourseAccentToDocument,
  applyThemeToDocument,
  getSystemPrefersDark,
  readCachedThemeMode,
  writeCachedThemeMode,
} from '@/core';
import { AppShell } from '@/components/layout/AppShell';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { PwaInstallSheet } from '@/components/layout/PwaInstallGuideBanner';
import { PwaUpdatePrompt } from '@/components/layout/PwaUpdatePrompt';
import { AskAiModal } from '@/components/modals/AskAiModal';
import { SelectionPopover } from '@/components/modals/SelectionPopover';
import { PrintPaperOverlay } from '@/components/print/PrintPaperOverlay';
import { shouldRunDailyWebDavSync } from '@/services/auto-backup';
import { syncWithWebDav } from '@/services/webdav-sync';
import { db, loadAppSettings, requestPersistentStorage } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

const OverviewPage = lazy(() =>
  import('@/pages/OverviewPage').then((m) => ({ default: m.OverviewPage })),
);
const DailyPracticePage = lazy(() =>
  import('@/pages/DailyPracticePage').then((m) => ({ default: m.DailyPracticePage })),
);
const QuestionBankPage = lazy(() =>
  import('@/pages/QuestionBankPage').then((m) => ({ default: m.QuestionBankPage })),
);
const MistakesPage = lazy(() =>
  import('@/pages/MistakesPage').then((m) => ({ default: m.MistakesPage })),
);
const MaterialsPage = lazy(() =>
  import('@/pages/MaterialsPage').then((m) => ({ default: m.MaterialsPage })),
);
const LibrarySettingsPage = lazy(() =>
  import('@/pages/LibrarySettingsPage').then((m) => ({ default: m.LibrarySettingsPage })),
);

function PageLoadingFallback() {
  return (
    <div className="flex min-h-48 items-center justify-center rounded-3xl bg-white/70 p-8 text-xs font-medium text-slate-500 shadow-[0_2px_14px_rgba(15,23,42,0.03)] dark:bg-slate-900/70 dark:text-slate-400 dark:shadow-none">
      正在加载页面模块...
    </div>
  );
}

export function App() {
  const {
    activeView,
    activeCourseId,
    aiAskRequest,
    isOnline,
    setActiveCourseId,
    setOnline,
    openAskAi,
    closeAskAi,
    showToast,
  } = useAppStore();
  const courses = useLiveQuery(() => db.courses.toArray(), [], []);
  const settings = useLiveQuery(() => loadAppSettings(), [], null);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => getSystemPrefersDark());
  const autoSyncAttemptedRef = useRef(false);
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? courses[0] ?? null;
  const themeMode = settings?.theme_mode ?? readCachedThemeMode();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    setSystemPrefersDark(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  useEffect(() => {
    const effective = applyThemeToDocument(themeMode, systemPrefersDark);
    if (settings) {
      writeCachedThemeMode(settings.theme_mode);
    }
    applyCourseAccentToDocument(activeCourse?.color, effective === 'dark');
  }, [themeMode, systemPrefersDark, settings, activeCourse?.color]);

  useEffect(() => {
    if (courses.length > 0 && !courses.some((c) => c.id === activeCourseId)) {
      setActiveCourseId(courses[0].id);
    }
  }, [courses, activeCourseId, setActiveCourseId]);

  useEffect(() => {
    // 申请持久化存储权限，防止 iPad Safari 7 天未访问自动回收 IndexedDB
    requestPersistentStorage();
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [setOnline]);

  useEffect(() => {
    if (!settings || autoSyncAttemptedRef.current) return;
    if (!shouldRunDailyWebDavSync(settings, Date.now(), isOnline)) return;

    autoSyncAttemptedRef.current = true;
    const timer = setTimeout(() => {
      void syncWithWebDav(settings)
        .then((res) => {
          const mergedMsg =
            res.attemptsAddedFromRemote > 0
              ? `，合并 ${res.attemptsAddedFromRemote} 条新作答`
              : '';
          showToast(`☁️ 已完成每日自动云同步${mergedMsg}`, 'info');
        })
        .catch((err) => {
          console.warn('[auto-backup] 每日自动云同步失败（已静默忽略）:', err);
        });
    }, 4000);

    return () => clearTimeout(timer);
  }, [settings, isOnline, showToast]);

  const renderPage = () => {
    switch (activeView) {
      case 'overview':
        return <OverviewPage />;
      case 'daily':
        return <DailyPracticePage />;
      case 'bank':
        return <QuestionBankPage />;
      case 'builder':
        return <QuestionBankPage initialTab="builder" />;
      case 'mistakes':
        return <MistakesPage />;
      case 'knowledge':
        return <MaterialsPage initialSection="knowledge" />;
      case 'materials':
        return <MaterialsPage />;
      case 'library':
        return <LibrarySettingsPage />;
    }
  };

  return (
    <>
      <div className="print:hidden">
        <AppShell courses={courses}>
          <ErrorBoundary key={activeView}>
            <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>
          </ErrorBoundary>

          {/* 全局划词「✨ 问 AI」浮动快捷条 */}
          <SelectionPopover
            onAskAi={({ selectedText, question }) => openAskAi({ selectedText, question })}
          />

          {/* 全局 AI 助教问答弹窗（支持划词 / 整题追问与本机 Gemini 协同） */}
          <AskAiModal
            open={Boolean(aiAskRequest)}
            courseId={aiAskRequest?.question?.course_id || activeCourse?.id || 'general'}
            courseName={activeCourse?.name || '期末复习'}
            question={aiAskRequest?.question}
            selectedText={aiAskRequest?.selectedText}
            initialPrompt={aiAskRequest?.initialPrompt}
            autoOpenPaste={aiAskRequest?.autoOpenPaste}
            onClose={closeAskAi}
          />
        </AppShell>
      </div>

      {/* 当前页专用矢量打印容器（仅在 @media print 时显示） */}
      <PrintPaperOverlay />

      {/* PWA 新版本更新公告弹窗 */}
      <PwaUpdatePrompt />

      {/* 全端智能「保存到桌面」底部浮卡 */}
      <PwaInstallSheet />
    </>
  );
}
