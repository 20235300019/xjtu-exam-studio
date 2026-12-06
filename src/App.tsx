import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { AppShell } from '@/components/layout/AppShell';
import { ErrorBoundary } from '@/components/layout/ErrorBoundary';
import { PwaUpdatePrompt } from '@/components/layout/PwaUpdatePrompt';
import { AskAiModal } from '@/components/modals/AskAiModal';
import { SelectionPopover } from '@/components/modals/SelectionPopover';
import { PrintPaperOverlay } from '@/components/print/PrintPaperOverlay';
import { OverviewPage } from '@/pages/OverviewPage';
import { DailyPracticePage } from '@/pages/DailyPracticePage';
import { QuestionBankPage } from '@/pages/QuestionBankPage';
import { MistakesPage } from '@/pages/MistakesPage';
import { MaterialsPage } from '@/pages/MaterialsPage';
import { LibrarySettingsPage } from '@/pages/LibrarySettingsPage';
import { db, requestPersistentStorage } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';

export function App() {
  const {
    activeView,
    activeCourseId,
    aiAskRequest,
    printPaperOptions,
    setActiveCourseId,
    setOnline,
    openAskAi,
    closeAskAi,
  } = useAppStore();
  const courses = useLiveQuery(() => db.courses.toArray(), [], []);
  const activeCourse = courses.find((c) => c.id === activeCourseId) ?? courses[0] ?? null;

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
      <div className={printPaperOptions ? 'hidden' : 'print:hidden'}>
        <AppShell courses={courses}>
          <ErrorBoundary>{renderPage()}</ErrorBoundary>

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

      {/* PWA 新版本轻量更新提示 */}
      <PwaUpdatePrompt />
    </>
  );
}
