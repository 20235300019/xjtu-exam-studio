import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  ExternalLink,
  Eye,
  FileUp,
  Loader2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  isHandwriteQuestion,
  type EnergyTier,
  type ExportScope,
} from '@/core/study-scheduler';
import { detectPlanFromFilename } from '@/core/plan-detector';
import { MascotSticker } from '@/components/mascot/MascotSticker';
import { getCourseMascot } from '@/components/mascot/mascot-config';
import { AiQuickSwitchBar } from '@/components/ui/AiQuickSwitchBar';
import { CopyButton } from '@/components/ui/CopyButton';
import { launchAiTarget, resolveAiLaunchTarget } from '@/services/ai-launcher';
import {
  buildGeminiCollabGradingPrompt,
  copyTextPreservingGesture,
  importGeminiGradingJson,
  submitManualGradingRecords,
} from '@/services/gemini-collab';
import {
  createUuid,
  db,
  loadAppSettings,
  nowIso,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  DEFAULT_APP_SETTINGS,
  type AttemptResult,
  type InstalledCourseRecord,
  type PlanStatus,
  type QuestionRecord,
  type StudyPlanRecord,
  type SubmissionRecord,
} from '@/types';

const FOUR_TIER_BUTTONS: Array<{
  result: AttemptResult;
  label: string;
  activeClass: string;
}> = [
  {
    result: 'correct',
    label: '已掌握',
    activeClass: 'border-emerald-600 bg-emerald-600 text-white',
  },
  {
    result: 'careless',
    label: '粗心',
    activeClass: 'border-amber-500 bg-amber-500 text-white',
  },
  {
    result: 'partial',
    label: '卡顿',
    activeClass: 'border-orange-500 bg-orange-500 text-white',
  },
  {
    result: 'wrong',
    label: '不会',
    activeClass: 'border-rose-600 bg-rose-600 text-white',
  },
];

interface SubmissionGraderPanelProps {
  course: InstalledCourseRecord;
  plan: StudyPlanRecord;
  questions: QuestionRecord[];
  energyTier?: EnergyTier;
  exportScope?: ExportScope;
  planStatus?: PlanStatus;
}

export function SubmissionGraderPanel({
  course,
  plan,
  questions,
  energyTier = 'standard',
  exportScope = 'all',
  planStatus = 'todo',
}: SubmissionGraderPanelProps) {
  const { showToast, jumpToPlan } = useAppStore();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const pasteTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [uploading, setUploading] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [pastePanelOpen, setPastePanelOpen] = useState(true);
  const [pasteText, setPasteText] = useState('');
  const [autoRefreshWeekend, setAutoRefreshWeekend] = useState(true);
  const [importingPaste, setImportingPaste] = useState(false);
  const [pasteError, setPasteError] = useState('');
  const [lastImportSummary, setLastImportSummary] = useState('');
  const [copyFallbackOpen, setCopyFallbackOpen] = useState(false);
  const [showAllCorrectCheer, setShowAllCorrectCheer] = useState(false);
  const [manualPanelOpen, setManualPanelOpen] = useState(false);
  const [manualRatings, setManualRatings] = useState<Record<string, AttemptResult>>({});
  const [submittingManual, setSubmittingManual] = useState(false);

  useEffect(() => {
    setPastePanelOpen(true);
    setPasteText('');
    setPasteError('');
    setLastImportSummary('');
    setManualPanelOpen(false);
    setManualRatings({});
  }, [plan.id]);

  const appSettings = useLiveQuery(
    () => loadAppSettings(),
    [],
    DEFAULT_APP_SETTINGS,
  );
  const aiTarget = useMemo(() => resolveAiLaunchTarget(appSettings), [appSettings]);

  const submissions = useLiveQuery(
    async () => {
      const rows = await db.submissions.where('plan_id').equals(plan.id).toArray();
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [plan.id],
    [],
  );

  // 切换卷子、「标准档/保底档」或导出范围时，提前在内存中同步拼好当前试卷完整批改指令
  const prebuiltPrompt = useMemo(
    () =>
      buildGeminiCollabGradingPrompt({
        courseId: course.id,
        courseName: course.name,
        plan,
        questions,
        energyTier,
        exportScope,
      }),
    [course.id, course.name, plan, questions, energyTier, exportScope],
  );

  const triggerSyncCopyFeedback = (
    result: { syncCopied: boolean; asyncCopyPromise: Promise<boolean> | null },
    successMessage: string,
  ) => {
    if (result.syncCopied) {
      showToast(successMessage, 'success');
      return;
    }
    if (result.asyncCopyPromise) {
      result.asyncCopyPromise.then((asyncOk) => {
        if (asyncOk) {
          showToast(successMessage, 'success');
        } else {
          setCopyFallbackOpen(true);
        }
      });
      return;
    }
    setCopyFallbackOpen(true);
  };

  /** 主按钮：同步复制预生成指令 + 自动展开粘贴入库面板 + 同步跳转所选 AI（全程无 await 防 Safari 拦截） */
  const handleCopyAndJumpAi = () => {
    if (questions.length === 0) {
      showToast('当前筛选下暂无题目，请先切回「标准档」再批改', 'error');
      return;
    }
    const handwriteCount = questions.filter((q) => isHandwriteQuestion(q)).length;
    const copyRes = copyTextPreservingGesture(prebuiltPrompt);
    setPastePanelOpen(true);
    setPasteError('');
    launchAiTarget(appSettings, {
      onFallbackHint: (msg) => showToast(msg, 'info'),
    });
    triggerSyncCopyFeedback(
      copyRes,
      exportScope === 'handwrite_only' && handwriteCount > 0
        ? `已复制全部 ${questions.length} 题批改指令（含 ${handwriteCount} 道填空/大题及客观题）并打开 ${aiTarget.label}，切回后直接粘贴即可入库！`
        : `已复制 ${questions.length} 题批改指令并打开 ${aiTarget.label}，切回后直接粘贴即可入库！`,
    );
  };

  /** 执行粘贴文本解析与 Dexie 批量入库 */
  const runImportGrading = async (rawText: string) => {
    if (!rawText.trim()) {
      setPasteError(`请先粘贴 ${aiTarget.label} 的批改回复内容`);
      return;
    }
    setImportingPaste(true);
    setPasteError('');
    try {
      const res = await importGeminiGradingJson(rawText, {
        defaultCourseId: course.id,
        defaultPlanId: plan.id,
        refreshWeekend: autoRefreshWeekend,
        markPlanGraded: true,
      });

      const refreshSuffix =
        res.refreshedWeeks.length > 0
          ? `（已同步刷新第 ${res.refreshedWeeks.join('、')} 周周末卷）`
          : '';
      const fullSummary = `${res.message}${refreshSuffix}`;
      setLastImportSummary(fullSummary);
      setPasteText('');

      if (
        res.totalImported > 0 &&
        res.counts.careless === 0 &&
        res.counts.partial === 0 &&
        res.counts.wrong === 0
      ) {
        setShowAllCorrectCheer(true);
      }
      showToast(fullSummary, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '解析批改回复失败';
      setPasteError(msg);
      showToast(msg, 'error');
    } finally {
      setImportingPaste(false);
    }
  };

  /** 一键读取剪贴板并自动解析入库 */
  const handleReadClipboardAndImport = async () => {
    if (!navigator.clipboard?.readText) {
      const msg = '当前浏览器不支持直接读取剪贴板，请长按下方文本框「粘贴」后点击写入';
      setPasteError(msg);
      showToast(msg, 'info');
      pasteTextareaRef.current?.focus();
      return;
    }

    setImportingPaste(true);
    setPasteError('');
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        setPasteError(`剪贴板内容为空，请先在 ${aiTarget.label} 中复制完整批改回复`);
        showToast(`剪贴板为空，请先复制 ${aiTarget.label} 的回复`, 'error');
        return;
      }
      setPasteText(clipText);
      await runImportGrading(clipText);
    } catch {
      const msg = '剪贴板读取权限被浏览器拦截，请直接长按下方文本框「粘贴」后点击写入';
      setPasteError(msg);
      showToast(msg, 'info');
      pasteTextareaRef.current?.focus();
    } finally {
      setImportingPaste(false);
    }
  };

  const handleUploadPdf = async (file: File | undefined) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      showToast('请上传手写答卷 PDF 文件', 'error');
      return;
    }
    setUploading(true);
    try {
      // 智能防呆检测：文件名若明确指向另一个计划，提示用户确认
      const [allCourses, allPlans] = await Promise.all([
        db.courses.toArray(),
        db.study_plans.toArray(),
      ]);
      const detected = detectPlanFromFilename(file.name, allCourses, allPlans);
      let targetPlan = plan;
      if (detected.matched && detected.plan && detected.plan.id !== plan.id) {
        const switchOk = window.confirm(
          `智能识别到文件名「${file.name}」更像是任务 ${detected.plan.id}（${detected.plan.title}）。\n\n点击「确定」自动归档并跳转到 ${detected.plan.id}；点击「取消」则仍绑定当前任务 ${plan.id}。`,
        );
        if (switchOk) targetPlan = detected.plan;
      }

      const id = createUuid();
      const ts = nowIso();
      const blobKey = `submission::${id}`;
      await db.transaction('rw', [db.blobs, db.submissions], async () => {
        await db.blobs.put({
          key: blobKey,
          kind: 'submission_pdf',
          course_id: targetPlan.course_id,
          filename: file.name,
          mime_type: 'application/pdf',
          size: file.size,
          blob: file,
          created_at: ts,
        });
        await db.submissions.put({
          id,
          plan_id: targetPlan.id,
          course_id: targetPlan.course_id,
          filename: file.name,
          blob_key: blobKey,
          file_size: file.size,
          status: 'uploaded',
          ai_grading: null,
          created_at: ts,
          updated_at: ts,
        });
      });

      const curProgress = await db.plan_progress.get(targetPlan.id);
      if (!curProgress || curProgress.status === 'todo') {
        await updatePlanStatus(targetPlan.id, targetPlan.course_id, 'submitted');
      }

      setPanelOpen(true);
      setExpanded(true);
      showToast(`已将手写 PDF 离线保存至本机：${file.name}`, 'success');
      if (targetPlan.id !== plan.id) {
        jumpToPlan(targetPlan.course_id, targetPlan.id);
      }
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handlePreviewPdf = async (sub: SubmissionRecord) => {
    const asset = await db.blobs.get(sub.blob_key);
    if (!asset) {
      showToast('本地 PDF 缓存不存在', 'error');
      return;
    }
    const url = URL.createObjectURL(asset.blob);
    window.open(url, '_blank');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };

  const handleDeleteSub = async (sub: SubmissionRecord) => {
    await db.transaction('rw', [db.submissions, db.blobs], async () => {
      await db.submissions.delete(sub.id);
      await db.blobs.delete(sub.blob_key);
    });
    showToast('已删除该份本地手写答卷');
  };

  const manualRatedCount = useMemo(
    () => questions.filter((q) => Boolean(manualRatings[q.id])).length,
    [questions, manualRatings],
  );

  /** 提交快速手动四档自评 */
  const handleSubmitManualGrading = async () => {
    const entries = questions
      .filter((q) => Boolean(manualRatings[q.id]))
      .map((q) => ({
        questionId: q.id,
        result: manualRatings[q.id],
      }));
    if (entries.length === 0) {
      showToast('请至少为 1 道题目选择四档自评', 'error');
      return;
    }
    setSubmittingManual(true);
    try {
      const res = await submitManualGradingRecords({
        courseId: course.id,
        planId: plan.id,
        entries,
        refreshWeekend: autoRefreshWeekend,
        markPlanGraded: true,
      });
      const refreshSuffix =
        res.refreshedWeeks.length > 0
          ? `（已同步刷新第 ${res.refreshedWeeks.join('、')} 周周末卷）`
          : '';
      const fullSummary = `${res.message}${refreshSuffix}`;
      setLastImportSummary(fullSummary);
      setManualRatings({});
      setManualPanelOpen(false);
      setPasteError('');
      if (
        res.totalImported > 0 &&
        res.counts.careless === 0 &&
        res.counts.partial === 0 &&
        res.counts.wrong === 0
      ) {
        setShowAllCorrectCheer(true);
      }
      showToast(fullSummary, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '手动自评写入失败', 'error');
    } finally {
      setSubmittingManual(false);
    }
  };

  const latestSub = submissions[0];
  const statusBadge =
    planStatus === 'graded' || latestSub?.status === 'confirmed'
      ? submissions.length > 0
        ? `✓ 已批改入库 (${submissions.length})`
        : '✓ 已批改入库'
      : submissions.length === 0
        ? `${aiTarget.label} 批改`
        : `📄 已存 ${submissions.length} 份`;

  return (
    <section
      className={`no-print border border-blue-100/80 bg-gradient-to-br from-blue-50/85 to-indigo-50/55 shadow-[0_2px_14px_rgba(37,99,235,0.06)] transition dark:border-blue-900/50 dark:from-blue-950/35 dark:to-indigo-950/30 dark:shadow-none ${
        panelOpen ? 'rounded-3xl px-4 py-3.5 sm:px-5 sm:py-4' : 'rounded-full px-4 py-2'
      }`}
    >
      <input
        ref={fileRef}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => handleUploadPdf(e.target.files?.[0])}
      />

      {!panelOpen ? (
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="flex min-h-[28px] w-full items-center justify-between gap-2 text-left"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Sparkles className="h-4 w-4 shrink-0 text-blue-600 dark:text-blue-400" />
            <span className="truncate text-xs font-bold text-slate-800 dark:text-slate-100 sm:text-sm">
              写完手写卷了？点此 AI 批改入库
            </span>
            <span className="shrink-0 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-slate-800/90 dark:text-indigo-300">
              {statusBadge}
            </span>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-slate-400 dark:text-slate-500" />
        </button>
      ) : (
        <>
          {/* 展开态顶部标题与收起按钮 */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-2xl bg-blue-600/10 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900 dark:text-slate-100 sm:text-sm">
                  <span className="truncate">手写答卷交卷 &amp; AI 批改</span>
                  <span className="shrink-0 rounded-full bg-white/90 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-slate-800/90 dark:text-indigo-300">
                    {statusBadge}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              aria-label="收起手写答卷交卷面板"
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-semibold text-slate-600 transition hover:bg-white dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <span>收起</span>
              <ChevronDown className="h-3.5 w-3.5 rotate-180" />
            </button>
          </div>

          {/* 1 秒快捷切换常用 AI 胶囊条 */}
          <AiQuickSwitchBar currentTarget={aiTarget} className="mt-2.5" />

          {/* Step 1：复制指令并跳转 AI 批改 */}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyAndJumpAi}
              className="inline-flex items-center gap-1.5 rounded-2xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 active:scale-[0.98]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Step 1：复制指令并跳转 {aiTarget.label} 批改
            </button>

            <CopyButton
              text={() => {
                if (questions.length === 0) {
                  throw new Error('当前筛选下暂无题目，请先切回「全量」');
                }
                return prebuiltPrompt;
              }}
              label="仅复制指令"
              copiedLabel="已复制"
              title="仅复制批改提示词"
              aria-label="仅复制批改提示词"
              onCopied={() =>
                showToast(`已复制当前试卷完整批改指令（${questions.length} 题）`, 'success')
              }
              onError={(err) => {
                if (questions.length === 0) {
                  showToast(
                    err instanceof Error ? err.message : '当前筛选下暂无题目，请先切回「全量」',
                    'error',
                  );
                } else {
                  setCopyFallbackOpen(true);
                }
              }}
              className="rounded-xl px-2.5 py-1.5 text-[11px] data-[status=idle]:border-transparent data-[status=idle]:bg-white/70 data-[status=idle]:text-slate-500 data-[status=idle]:hover:bg-white data-[status=idle]:hover:text-blue-700 dark:data-[status=idle]:bg-slate-800/70 dark:data-[status=idle]:text-slate-300"
            />
          </div>

          {/* Step 2：粘贴 AI 回复一键入库 */}
          <div className="mt-3 rounded-2xl border border-indigo-100/90 bg-white/85 px-3.5 py-2.5 shadow-[0_1px_6px_rgba(15,23,42,0.03)] dark:border-slate-700/80 dark:bg-slate-900/75">
            <button
              type="button"
              onClick={() => setPastePanelOpen((v) => !v)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="font-bold text-slate-800 dark:text-slate-100">
                  Step 2：粘贴 {aiTarget.label} 回复一键入库
                </span>
                {lastImportSummary && (
                  <span className="truncate rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    ✓ {lastImportSummary}
                  </span>
                )}
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400">
                {pastePanelOpen ? '收起' : '展开'}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-200 ${pastePanelOpen ? 'rotate-180' : ''}`}
                />
              </span>
            </button>

        {pastePanelOpen && (
          <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                disabled={importingPaste}
                onClick={handleReadClipboardAndImport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
              >
                {importingPaste ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ClipboardCheck className="h-3.5 w-3.5" />
                )}
                📋 从剪贴板一键读取并入库
              </button>

              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <input
                  type="checkbox"
                  checked={autoRefreshWeekend}
                  onChange={(e) => setAutoRefreshWeekend(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>入库后同步智能刷新对应周次的周末查漏补缺卷</span>
              </label>
            </div>

            <textarea
              ref={pasteTextareaRef}
              rows={4}
              value={pasteText}
              onChange={(e) => {
                setPasteText(e.target.value);
                if (pasteError) setPasteError('');
              }}
              placeholder={`整段粘贴 ${aiTarget.label} 的回复即可（自动容错提取 \`\`\`json ... \`\`\` 代码块或最外层 JSON 对象/数组，无需手动删减前后讲评文字）...`}
              className="w-full rounded-xl border border-slate-200 bg-slate-50/80 p-3 font-mono text-[11px] leading-relaxed text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
            />

            {pasteError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-700">
                <span>{pasteError}</span>
                <button
                  type="button"
                  onClick={() => setManualPanelOpen(true)}
                  className="shrink-0 rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-700 hover:bg-rose-100"
                >
                  👉 解析失败？一键展开快速手动四档自评
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-slate-500">
                  自动写入作答状态、错因标签与 AI 讲评，并将「{plan.id}」标记为已批改
                </span>
                <button
                  type="button"
                  onClick={() => setManualPanelOpen((v) => !v)}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-50"
                >
                  {manualPanelOpen ? '收起手动四档自评' : '不想贴 JSON？改用快速手动四档自评'}
                </button>
              </div>
              <button
                type="button"
                disabled={importingPaste || !pasteText.trim()}
                onClick={() => runImportGrading(pasteText)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
              >
                {importingPaste ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                ✅ 写入本地数据库
              </button>
            </div>

            {/* 批改解析失败 / 免贴 JSON 时的快速手动四档自评兜底面板 */}
            {manualPanelOpen && (
              <div className="mt-2 space-y-3 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-indigo-950">
                      ✋ 快速手动四档自评兜底（已选 {manualRatedCount} / {questions.length} 题）
                    </div>
                    <div className="text-[11px] text-slate-600">
                      逐题点选四档掌握度，批量写入本地记录并同步刷新遗忘曲线与周末补缺卷。
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setManualRatings((prev) => {
                          const next = { ...prev };
                          for (const q of questions) {
                            if (!next[q.id]) next[q.id] = 'correct';
                          }
                          return next;
                        });
                      }}
                      className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50"
                    >
                      未评题全标已掌握
                    </button>
                    <button
                      type="button"
                      onClick={() => setManualRatings({})}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100"
                    >
                      清空选择
                    </button>
                  </div>
                </div>

                <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
                  {questions.map((q, idx) => {
                    const picked = manualRatings[q.id];
                    return (
                      <div
                        key={q.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            <span className="font-bold text-slate-800">第 {idx + 1} 题</span>
                            <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                              {q.id}
                            </span>
                            <span className="truncate text-slate-500">{q.knowledge_point}</span>
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-500">{q.stem}</div>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1">
                          {FOUR_TIER_BUTTONS.map((tier) => {
                            const active = picked === tier.result;
                            return (
                              <button
                                key={tier.result}
                                type="button"
                                onClick={() =>
                                  setManualRatings((prev) => {
                                    const next = { ...prev };
                                    if (active) delete next[q.id];
                                    else next[q.id] = tier.result;
                                    return next;
                                  })
                                }
                                className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                                  active
                                    ? tier.activeClass
                                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                                }`}
                              >
                                {tier.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-indigo-100 pt-2.5">
                  <span className="text-[11px] text-slate-500">
                    未选择的题目本次将跳过不写入，不会覆盖历史记录
                  </span>
                  <button
                    type="button"
                    disabled={submittingManual || manualRatedCount === 0}
                    onClick={handleSubmitManualGrading}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
                  >
                    {submittingManual ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    )}
                    ✅ 批量写入自评结果（{manualRatedCount} 题）
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
          </div>

          {/* 次要辅助操作：上传 PDF 存档 & 本地存档列表 */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-xl border border-blue-200/90 bg-white/90 px-2.5 py-1.5 font-semibold text-blue-700 transition hover:bg-blue-50 disabled:opacity-50 dark:border-blue-800/60 dark:bg-slate-800/80 dark:text-blue-300"
              >
                <FileUp className="h-3.5 w-3.5" />
                {uploading ? '保存中...' : '上传 PDF 存档'}
              </button>
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200/80 bg-white/75 px-2.5 py-1.5 font-medium text-slate-600 transition hover:bg-white dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300"
              >
                <span>本地存档 ({submissions.length})</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
            {!pastePanelOpen && (
              <button
                type="button"
                onClick={() => {
                  setPastePanelOpen(true);
                  setManualPanelOpen(true);
                }}
                className="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                手动四档自评
              </button>
            )}
          </div>

          {/* 已上传本地 PDF 列表（纯本地离线存档、预览与删除） */}
          {expanded && (
            <div className="mt-2.5 space-y-2 border-t border-indigo-100/70 pt-2.5 dark:border-slate-800">
              {submissions.length === 0 ? (
                <div className="rounded-2xl bg-white/75 px-4 py-3 text-[11px] text-slate-500 dark:bg-slate-900/60 dark:text-slate-400">
                  暂无本地 PDF 存档。你可直接点「Step 1」并在 {aiTarget.label} 中发送手写导出的 PDF/截图；如需将手写 PDF 离线归档到本机，点击「上传 PDF 存档」即可。
                </div>
              ) : (
                submissions.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/85 px-4 py-3 text-xs shadow-[0_1px_6px_rgba(15,23,42,0.03)] dark:bg-slate-900/75"
                  >
                    <div>
                      <div className="font-semibold text-slate-800 dark:text-slate-100">{sub.filename}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {(sub.file_size / 1024).toFixed(1)} KB · {sub.created_at.slice(0, 16).replace('T', ' ')} ·{' '}
                        {sub.status === 'confirmed' ? '✓ 已批改入库' : '📄 已离线保存'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handlePreviewPdf(sub)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        预览
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSub(sub)}
                        className="rounded-lg p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </>
      )}

      {/* 极端剪贴板权限受限时的「点我立即复制全部」快捷弹窗兜底 */}
      {copyFallbackOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCopyFallbackOpen(false);
          }}
        >
          <div className="w-full max-w-lg rounded-3xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-slate-900">
                📋 剪贴板权限受限，请一键复制完整批改指令
              </h4>
              <button
                type="button"
                onClick={() => setCopyFallbackOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              当前环境限制了自动写入剪贴板，点击下方按钮即可手动触发复制（或长按文本框全选复制）：
            </p>
            <textarea
              ref={fallbackTextareaRef}
              readOnly
              rows={8}
              value={prebuiltPrompt}
              onFocus={(e) => e.currentTarget.select()}
              className="mt-3 w-full rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-700 focus:border-blue-500 focus:outline-none"
            />
            <div className="mt-3 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setCopyFallbackOpen(false)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                关闭
              </button>
              <CopyButton
                text={prebuiltPrompt}
                label="点我立即复制全部"
                copiedLabel="已复制全部"
                onMouseDown={() => {
                  if (fallbackTextareaRef.current) {
                    fallbackTextareaRef.current.focus();
                    fallbackTextareaRef.current.select();
                    fallbackTextareaRef.current.setSelectionRange(0, prebuiltPrompt.length);
                  }
                }}
                onCopied={() => {
                  setCopyFallbackOpen(false);
                  showToast('已成功复制全部批改指令！', 'success');
                }}
                onError={() => showToast('请长按上方文本框全选并手动复制', 'info')}
                className="shadow-sm data-[status=idle]:border-blue-600 data-[status=idle]:bg-blue-600 data-[status=idle]:text-white data-[status=idle]:hover:bg-blue-700 data-[status=idle]:hover:text-white"
              />
            </div>
          </div>
        </div>
      )}

      {/* AI 批改全对鼓励弹窗 */}
      {showAllCorrectCheer && (() => {
        const mascot = getCourseMascot(course);
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl">
              <MascotSticker
                src={mascot.src.cheer}
                alt={`${mascot.name} AI 批改全对鼓励`}
                className="mx-auto mb-3 h-28 w-auto object-contain"
              />
              <h4 className="text-base font-bold text-slate-900">
                {mascot.lines.graderAllCorrectTitle}
              </h4>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {mascot.lines.graderAllCorrectBody}
              </p>
              <button
                type="button"
                onClick={() => setShowAllCorrectCheer(false)}
                className="mt-4 w-full rounded-2xl bg-blue-600 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-blue-700"
              >
                继续查看题目
              </button>
            </div>
          </div>
        );
      })()}
    </section>
  );
}
