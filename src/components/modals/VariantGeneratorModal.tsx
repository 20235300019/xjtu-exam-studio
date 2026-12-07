import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  ShoppingBasket,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { launchAiTarget, resolveAiLaunchTarget } from '@/services/ai-launcher';
import { copyTextPreservingGesture } from '@/services/gemini-collab';
import {
  buildVariantPrompt,
  parseVariantQuestionsJson,
  saveVariantQuestionsToCourse,
} from '@/services/variant-generator';
import { loadAppSettings } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { useBasketStore } from '@/stores/useBasketStore';
import {
  DEFAULT_APP_SETTINGS,
  type InstalledCourseRecord,
  type QuestionInput,
  type QuestionRecord,
} from '@/types';

export interface VariantGeneratorModalProps {
  open: boolean;
  course: InstalledCourseRecord | null | undefined;
  baseQuestion: QuestionRecord | null;
  existingIds: string[];
  errorTags?: string[];
  onClose: () => void;
}

export function VariantGeneratorModal({
  open,
  course,
  baseQuestion,
  existingIds,
  errorTags = [],
  onClose,
}: VariantGeneratorModalProps) {
  const { showToast } = useAppStore();
  const { addQuestions } = useBasketStore();
  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);
  const aiTarget = useMemo(() => resolveAiLaunchTarget(appSettings), [appSettings]);

  const [count, setCount] = useState<1 | 2 | 3>(2);
  const [extraInstruction, setExtraInstruction] = useState('');
  const [rawJson, setRawJson] = useState('');
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [launchHint, setLaunchHint] = useState('');
  const [saving, setSaving] = useState(false);
  const [addToBasketOnSave, setAddToBasketOnSave] = useState(true);
  const [savedSummary, setSavedSummary] = useState<{ ids: string[]; addedToBasket: boolean } | null>(
    null,
  );

  useEffect(() => {
    if (!open) return;
    setCount(2);
    setExtraInstruction('');
    setRawJson('');
    setCopiedPrompt(false);
    setLaunchHint('');
    setSaving(false);
    setAddToBasketOnSave(true);
    setSavedSummary(null);
  }, [open, baseQuestion?.id]);

  const promptText = useMemo(() => {
    if (!baseQuestion) return '';
    return buildVariantPrompt(
      { id: course?.id, name: course?.name ?? '当前课程' },
      baseQuestion,
      { count, errorTags, extraInstruction },
    );
  }, [course?.id, course?.name, baseQuestion, count, errorTags, extraInstruction]);

  const parsedPreview = useMemo<{
    questions: QuestionInput[];
    renamedIds: Array<{ original: string; resolved: string }>;
    error: string | null;
  }>(() => {
    if (!baseQuestion || !rawJson.trim()) {
      return { questions: [], renamedIds: [], error: null };
    }
    try {
      const res = parseVariantQuestionsJson(rawJson, baseQuestion, existingIds);
      return { questions: res.questions, renamedIds: res.renamedIds, error: null };
    } catch (err) {
      return {
        questions: [],
        renamedIds: [],
        error: err instanceof Error ? err.message : '解析失败',
      };
    }
  }, [rawJson, baseQuestion, existingIds]);

  if (!open || !baseQuestion) return null;

  const courseId = course?.id ?? baseQuestion.course_id;

  const handleCopyOnly = () => {
    const { syncCopied, asyncCopyPromise } = copyTextPreservingGesture(promptText);
    if (syncCopied) {
      setCopiedPrompt(true);
      showToast('已复制变式命题提示词！', 'success');
      window.setTimeout(() => setCopiedPrompt(false), 1800);
      return;
    }
    if (asyncCopyPromise) {
      void asyncCopyPromise.then((ok) => {
        if (ok) {
          setCopiedPrompt(true);
          showToast('已复制变式命题提示词！', 'success');
          window.setTimeout(() => setCopiedPrompt(false), 1800);
        } else {
          showToast('剪贴板写入受限，请手动复制或直接跳转', 'info');
        }
      });
    }
  };

  const handleCopyAndLaunch = () => {
    copyTextPreservingGesture(promptText);
    setCopiedPrompt(true);
    window.setTimeout(() => setCopiedPrompt(false), 1800);

    const res = launchAiTarget(appSettings, {
      onFallbackHint: (msg) => setLaunchHint(msg),
    });
    if (res.launched) {
      showToast(`已复制变式提示词并前往 ${res.target.label}`, 'success');
    } else if (res.error) {
      setLaunchHint(res.error);
    }
  };

  const handleSave = async () => {
    if (parsedPreview.questions.length === 0 || saving) return;
    setSaving(true);
    try {
      const res = await saveVariantQuestionsToCourse(courseId, parsedPreview.questions);
      if (addToBasketOnSave && res.ids.length > 0) {
        addQuestions(courseId, res.ids);
      }
      setSavedSummary({ ids: res.ids, addedToBasket: addToBasketOnSave });
      showToast(
        `已成功入库 ${res.savedCount} 道变式题${addToBasketOnSave ? '并加入试题篮' : ''}`,
        'success',
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '入库失败', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex h-[100dvh] items-center justify-center bg-slate-900/55 p-3 backdrop-blur-xs sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        className="flex max-h-[90dvh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
      >
        {/* 头部 */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Wand2 className="h-4 w-4 shrink-0" style={{ color: 'var(--course-accent-fg)' }} />
              AI 错题举一反三变式生成
            </h3>
            <p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">
              原题：{baseQuestion.id} · 第 {baseQuestion.chapter_no} 章 · {baseQuestion.knowledge_point}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 内容区 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* 原题摘要 & 错因标签 */}
          <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 text-xs dark:border-slate-800 dark:bg-slate-800/50">
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-slate-700 dark:text-slate-200">原题干摘要</span>
              {errorTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                >
                  #{tag}
                </span>
              ))}
            </div>
            <RichText
              text={baseQuestion.stem}
              className="line-clamp-3 text-xs text-slate-700 dark:text-slate-300"
            />
          </div>

          {/* 第一步：配置变式数量并跳转外部 AI */}
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 dark:border-slate-800 dark:bg-slate-900/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                1. 选择生成数量并复制提示词前往 {aiTarget.label}
              </span>
              <div className="inline-flex rounded-xl bg-slate-100 p-0.5 dark:bg-slate-800">
                {([1, 2, 3] as const).map((n) => {
                  const active = count === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setCount(n)}
                      style={
                        active
                          ? {
                              backgroundColor: 'var(--course-accent)',
                              color: 'var(--course-accent-contrast)',
                            }
                          : undefined
                      }
                      className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                        active
                          ? 'shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
                      }`}
                    >
                      {n} 题
                    </button>
                  );
                })}
              </div>
            </div>

            <input
              type="text"
              value={extraInstruction}
              onChange={(e) => setExtraInstruction(e.target.value)}
              placeholder="可选：补充要求（如「提高一点计算复杂度」「改为选择题形式」）..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyAndLaunch}
                style={{
                  backgroundColor: 'var(--course-accent)',
                  color: 'var(--course-accent-contrast)',
                }}
                className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90"
              >
                <Sparkles className="h-3.5 w-3.5" />
                一键复制并打开 {aiTarget.label}
                <ExternalLink className="h-3 w-3 opacity-80" />
              </button>
              <button
                type="button"
                onClick={handleCopyOnly}
                className="inline-flex min-h-9 touch-manipulation items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                {copiedPrompt ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedPrompt ? '已复制提示词' : '仅复制提示词'}
              </button>
            </div>

            {launchHint && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                {launchHint}
              </div>
            )}
          </div>

          {/* 第二步：粘贴 AI 返回 JSON 并实时预览 */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-bold text-slate-800 dark:text-slate-200">
                2. 粘贴 {aiTarget.label} 返回的 JSON（支持直接粘贴完整回复或 ```json 代码块）
              </label>
              {rawJson && (
                <button
                  type="button"
                  onClick={() => setRawJson('')}
                  className="text-xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  清空
                </button>
              )}
            </div>
            <textarea
              rows={5}
              value={rawJson}
              onChange={(e) => {
                setRawJson(e.target.value);
                setSavedSummary(null);
              }}
              placeholder='粘贴 AI 返回的 JSON 数组或 ```json ... ``` 代码块...'
              className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
            />

            {parsedPreview.error && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{parsedPreview.error}</span>
              </div>
            )}

            {parsedPreview.renamedIds.length > 0 && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs text-blue-800 dark:border-blue-800/60 dark:bg-blue-950/40 dark:text-blue-200">
                检测到题号冲突，已自动重命名：
                {parsedPreview.renamedIds.map((r) => `${r.original} → ${r.resolved}`).join('；')}
              </div>
            )}

            {/* 实时 RichText 预览列表 */}
            {parsedPreview.questions.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-emerald-700 dark:text-emerald-300">
                  <span className="inline-flex items-center gap-1.5">
                    <CheckCircle2 className="h-4 w-4" />
                    已校验 {parsedPreview.questions.length} 道变式题（KaTeX 实时预览）
                  </span>
                </div>

                {parsedPreview.questions.map((q, idx) => (
                  <div
                    key={q.id}
                    className="space-y-2 rounded-2xl border border-slate-200 bg-slate-50/60 p-4 text-xs dark:border-slate-700/80 dark:bg-slate-800/50"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded-full px-2.5 py-0.5 font-semibold"
                        style={{
                          backgroundColor: 'var(--course-accent-soft)',
                          color: 'var(--course-accent-fg)',
                        }}
                      >
                        变式 {idx + 1} · {q.id}
                      </span>
                      <span className="rounded-full bg-white px-2 py-0.5 text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                        第{q.chapter_no}章 · {q.knowledge_point}
                      </span>
                      {q.tags.map((tag) => (
                        <span
                          key={tag}
                          className="rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>

                    <RichText text={q.stem} className="text-sm text-slate-900 dark:text-slate-100" />

                    {Array.isArray(q.options) && q.options.length > 0 && (
                      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                        {q.options.map((opt, optIdx) => (
                          <div
                            key={optIdx}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                          >
                            <RichText text={opt} />
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="rounded-xl bg-emerald-50/80 p-3 dark:bg-emerald-950/35">
                      <div className="font-bold text-emerald-800 dark:text-emerald-300">
                        参考答案：<RichText text={q.answer || '（无）'} className="inline font-medium" />
                      </div>
                      {q.analysis && (
                        <div className="mt-1.5 border-t border-emerald-200/60 pt-1.5 text-slate-700 dark:border-emerald-800/50 dark:text-slate-300">
                          <RichText text={q.analysis} />
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {savedSummary && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-200">
                ✓ 已成功入库 {savedSummary.ids.length} 道变式题（{savedSummary.ids.join('、')}）
                {savedSummary.addedToBasket ? '，并已加入试题篮，可随时前往「自由组卷」打印练习！' : '！'}
              </div>
            )}
          </div>
        </div>

        {/* 底部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={addToBasketOnSave}
              onChange={(e) => setAddToBasketOnSave(e.target.checked)}
              className="rounded border-slate-300"
            />
            <ShoppingBasket className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400" />
            入库后直接加入试题篮
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              关闭
            </button>
            <button
              type="button"
              disabled={parsedPreview.questions.length === 0 || saving}
              onClick={handleSave}
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {saving ? '入库中...' : `一键入库 (${parsedPreview.questions.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
