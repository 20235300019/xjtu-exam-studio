import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  Check,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  Eye,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { AiQuickSwitchBar } from '@/components/ui/AiQuickSwitchBar';
import { CopyButton } from '@/components/ui/CopyButton';
import { launchAiTarget, resolveAiLaunchTarget } from '@/services/ai-launcher';
import {
  archiveQaFromText,
  buildGeminiQaArchivePrompt,
  copyTextPreservingGesture,
  resolveAiAskPrompt,
  savePendingAiAskDraft,
} from '@/services/gemini-collab';
import { loadAppSettings, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { DEFAULT_APP_SETTINGS, type QuestionRecord } from '@/types';

const QUICK_PROMPTS = [
  '请结合本题考点，分步讲透解题思路与易错点',
  '请一步步讲透我划选的这一步为什么成立？',
  '考场上看到这类题，第一步怎么想到这个切入点？',
  '请独立重新演算，核验原解析有没有笔误或更简便做法',
];

export interface AskAiModalProps {
  open: boolean;
  courseId: string;
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  initialPrompt?: string;
  autoOpenPaste?: boolean;
  onClose: () => void;
}

export function AskAiModal({
  open,
  courseId,
  courseName,
  question,
  selectedText = '',
  initialPrompt,
  autoOpenPaste = false,
  onClose,
}: AskAiModalProps) {
  const { showToast } = useAppStore();
  const manualTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fallbackTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [prompt, setPrompt] = useState('');
  const [readingClip, setReadingClip] = useState(false);
  const [answer, setAnswer] = useState('');
  const [answerSummary, setAnswerSummary] = useState('');
  const [answerPitfallTag, setAnswerPitfallTag] = useState('');
  const [usedModel, setUsedModel] = useState('');
  const [savedId, setSavedId] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [manualAnswer, setManualAnswer] = useState('');
  const [syncPitfallTag, setSyncPitfallTag] = useState(true);
  const [showPreview, setShowPreview] = useState(false);
  const [copyFallbackText, setCopyFallbackText] = useState('');

  // 提前同步保持配置在内存中，避免点击跳转时因 await 丢失 iPadOS Safari 手势
  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);
  const aiTarget = useMemo(() => resolveAiLaunchTarget(appSettings), [appSettings]);

  useEffect(() => {
    if (!open) return;
    setPrompt(initialPrompt ?? '');
    setManualMode(Boolean(autoOpenPaste));
    setManualAnswer('');
    setSyncPitfallTag(true);
    setShowPreview(false);
    setAnswer('');
    setAnswerSummary('');
    setAnswerPitfallTag('');
    setUsedModel('');
    setSavedId('');
    setCopyFallbackText('');
  }, [open, question?.id, selectedText, initialPrompt, autoOpenPaste]);

  const effectivePrompt = useMemo(
    () => resolveAiAskPrompt(prompt, { selectedText }),
    [prompt, selectedText],
  );

  const fullContextPrompt = useMemo(
    () =>
      buildGeminiQaArchivePrompt({
        courseName,
        question,
        selectedText,
        userPrompt: effectivePrompt,
      }),
    [courseName, question, selectedText, effectivePrompt],
  );

  if (!open) return null;

  const runArchiveFromText = async (rawText: string) => {
    try {
      const modelLabel = `${aiTarget.label} 协同`;
      const res = await archiveQaFromText(rawText, {
        courseId,
        fallbackQuestionId: question?.id ?? null,
        fallbackQuestionText: effectivePrompt,
        selectedText,
        modelLabel,
        syncPitfallTag,
      });
      setAnswer(res.aiAnswer);
      setAnswerSummary(res.summary);
      setAnswerPitfallTag(res.pitfallTag);
      setUsedModel(modelLabel);
      setSavedId(res.id);
      setManualMode(false);
      setShowPreview(false);

      const tagHint = res.pitfallTag ? `（已提取避坑标签 #${res.pitfallTag}）` : '';
      showToast(`已归档至本题笔记${tagHint}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '归档失败', 'error');
    }
  };

  /** 主按钮：同步复制完整上下文 + sessionStorage 暂存 + 展开粘贴归档视图 + 跳转所选 AI */
  const handleCopyAndJumpAi = () => {
    const copyRes = copyTextPreservingGesture(fullContextPrompt);
    savePendingAiAskDraft({
      courseId,
      courseName,
      questionId: question?.id ?? null,
      questionTitle: question
        ? question.knowledge_point
          ? `${question.id} · ${question.knowledge_point}`
          : question.id
        : courseName,
      selectedText: selectedText.trim(),
      promptText: effectivePrompt,
      createdAt: nowIso(),
    });
    setManualMode(true);
    launchAiTarget(appSettings, {
      onFallbackHint: (msg) => showToast(msg, 'info'),
    });

    if (copyRes.syncCopied) {
      showToast(`已复制完整上下文并跳转 ${aiTarget.label}，切回后直接粘贴即可归档！`, 'success');
    } else if (copyRes.asyncCopyPromise) {
      copyRes.asyncCopyPromise.then((ok) => {
        if (ok) {
          showToast(`已复制完整上下文并跳转 ${aiTarget.label}，切回后直接粘贴即可归档！`, 'success');
        } else {
          setCopyFallbackText(fullContextPrompt);
        }
      });
    } else {
      setCopyFallbackText(fullContextPrompt);
    }
  };

  /** 切回后一键从剪贴板读取并解析归档 */
  const handleReadClipboardAndArchive = async () => {
    if (!navigator.clipboard?.readText) {
      showToast('当前浏览器不支持直接读取剪贴板，请长按下方文本框「粘贴」后点击上传归档', 'info');
      manualTextareaRef.current?.focus();
      return;
    }
    setReadingClip(true);
    try {
      const clipText = await navigator.clipboard.readText();
      if (!clipText.trim()) {
        showToast(`剪贴板为空，请先在 ${aiTarget.label} 中复制回答或归档代码块`, 'error');
        manualTextareaRef.current?.focus();
        return;
      }
      setManualAnswer(clipText);
      await runArchiveFromText(clipText);
    } catch {
      showToast('剪贴板读取受限，请直接长按下方文本框「粘贴」后点击上传归档', 'info');
      manualTextareaRef.current?.focus();
    } finally {
      setReadingClip(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-[2px] sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 弹窗头部 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Sparkles className="h-4 w-4" style={{ color: 'var(--course-accent-fg)' }} />
              AI 课程助教 · 划词/单题追问
            </h3>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {question
                ? `关联题目：${question.id}（第${question.chapter_no}章 · ${question.knowledge_point}）`
                : `课程：${courseName}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {selectedText && (
            <div className="rounded-xl border-l-4 border-indigo-500 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-slate-700 dark:bg-indigo-950/40 dark:text-slate-200">
              <div className="mb-0.5 font-semibold text-indigo-900 dark:text-indigo-300">划选片段：</div>
              <div className="line-clamp-4">{selectedText}</div>
            </div>
          )}

          {/* 快捷追问胶囊 */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => setPrompt(qp)}
                className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                  prompt === qp
                    ? 'border-blue-400 bg-blue-50 font-semibold text-blue-700 dark:border-blue-500 dark:bg-blue-950/60 dark:text-blue-300'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                }`}
              >
                {qp}
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="输入你的追问（留空将自动按「请结合本题考点，分步讲透解题思路与易错点」提问）..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
          />

          {/* 1 秒快捷切换常用 AI 胶囊条 */}
          <AiQuickSwitchBar currentTarget={aiTarget} />

          {/* 操作按钮栏：左下轻量次级按钮，右下主推 AI 协同 */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <CopyButton
                text={fullContextPrompt}
                label="仅复制上下文"
                copiedLabel="已复制上下文"
                onCopied={() => showToast('已复制带完整题干与解析的上下文提问！', 'success')}
                onError={() => {
                  setCopyFallbackText(fullContextPrompt);
                  showToast('剪贴板写入受限，请手动全选复制', 'info');
                }}
              />
              <button
                type="button"
                onClick={() => setManualMode((v) => !v)}
                className="min-h-10 rounded-xl px-2 text-xs font-medium text-slate-500 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
              >
                {manualMode ? '收起粘贴归档' : '手动粘贴归档'}
              </button>
            </div>

            <button
              type="button"
              onClick={handleCopyAndJumpAi}
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-sm transition hover:opacity-90 active:scale-[0.98]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              📋 复制上下文并跳转 {aiTarget.label}
            </button>
          </div>

          {copyFallbackText && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs">
              <div className="font-semibold text-amber-900">
                剪贴板写入受限，请点击下方按钮手动复制上下文：
              </div>
              <textarea
                ref={fallbackTextareaRef}
                readOnly
                rows={4}
                value={copyFallbackText}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full rounded-lg border border-amber-200 bg-white p-2 font-mono text-[11px] text-slate-700"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCopyFallbackText('')}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-600"
                >
                  关闭
                </button>
                <CopyButton
                  text={copyFallbackText}
                  label="点我立即复制全部"
                  copiedLabel="已复制全部"
                  onMouseDown={() => {
                    if (fallbackTextareaRef.current) {
                      fallbackTextareaRef.current.focus();
                      fallbackTextareaRef.current.select();
                      fallbackTextareaRef.current.setSelectionRange(0, copyFallbackText.length);
                    }
                  }}
                  onCopied={() => {
                    setCopyFallbackText('');
                    showToast('已复制全部上下文！', 'success');
                  }}
                  onError={() => showToast('请长按上方文本框全选复制', 'info')}
                  className="data-[status=idle]:border-blue-600 data-[status=idle]:bg-blue-600 data-[status=idle]:text-white data-[status=idle]:hover:bg-blue-700 data-[status=idle]:hover:text-white"
                />
              </div>
            </div>
          )}

          {/* 切回一键粘贴归档区域 */}
          {manualMode && (
            <div className="space-y-2.5 rounded-2xl border border-indigo-200/80 bg-indigo-50/40 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-indigo-950">
                  📥 切回一键归档至本题 AI 笔记
                </span>
                <button
                  type="button"
                  disabled={readingClip}
                  onClick={handleReadClipboardAndArchive}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-60"
                >
                  {readingClip ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ClipboardCheck className="h-3.5 w-3.5" />
                  )}
                  📥 一键读取剪贴板并归档
                </button>
              </div>

              <textarea
                ref={manualTextareaRef}
                rows={5}
                value={manualAnswer}
                onChange={(e) => setManualAnswer(e.target.value)}
                placeholder={`支持直接粘贴 [XJTU_QA_ARCHIVE]...[/XJTU_QA_ARCHIVE] 归档块或整段 ${aiTarget.label} 回复；若无结构化标记则自动按纯文本普通笔记归档（保留 Markdown 与 LaTeX 公式）...`}
                className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-500 focus:outline-none"
              />

              {showPreview && manualAnswer.trim() && (
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <div className="mb-1 text-[11px] font-semibold text-slate-500">
                    Markdown + KaTeX 渲染预览：
                  </div>
                  <RichText text={manualAnswer} className="text-sm text-slate-800" />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={syncPitfallTag}
                      onChange={(e) => setSyncPitfallTag(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>同步提取的避坑标签（若有）</span>
                  </label>
                  {manualAnswer.trim() && (
                    <button
                      type="button"
                      onClick={() => setShowPreview((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Eye className="h-3 w-3" />
                      {showPreview ? '收起预览' : '预览 KaTeX 排版'}
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  disabled={!manualAnswer.trim()}
                  onClick={() => runArchiveFromText(manualAnswer)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  ✅ 上传归档
                </button>
              </div>
            </div>
          )}

          {answer && (
            <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800">
                <span className="inline-flex items-center gap-1 font-bold">
                  <Check className="h-3.5 w-3.5" />
                  AI 助教解答（{usedModel}）
                </span>
                <div className="flex items-center gap-2">
                  {answerPitfallTag && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                      #{answerPitfallTag}
                    </span>
                  )}
                  {savedId && <span className="text-[11px] text-emerald-700">✓ 已归档至本地笔记</span>}
                </div>
              </div>
              {answerSummary && (
                <div className="rounded-lg bg-white/90 px-3 py-1.5 text-xs font-bold text-indigo-950">
                  💡 {answerSummary}
                </div>
              )}
              <RichText text={answer} className="text-sm text-slate-800" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
