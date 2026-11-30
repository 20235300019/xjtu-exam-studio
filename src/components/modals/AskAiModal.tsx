import { useState } from 'react';
import { Check, ClipboardCopy, Loader2, Save, Send, Sparkles, X } from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { askAiQuestion, buildCopyableContextPrompt } from '@/services/ai-client';
import { createUuid, db, loadAppSettings, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { QuestionRecord } from '@/types';

const QUICK_PROMPTS = [
  '请一步步讲透我划选的这一步为什么成立？',
  '考场上看到这类题，第一步怎么想到这个切入点？',
  '请独立重新演算，核验原解析有没有笔误或更简便做法',
  '请帮我总结这道题的考场避坑口诀与常见变式',
];

async function copyToClipboardSafe(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // 降级
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

export interface AskAiModalProps {
  open: boolean;
  courseId: string;
  courseName: string;
  question?: QuestionRecord | null;
  selectedText?: string;
  scratchpadImageBase64?: string;
  onClose: () => void;
}

export function AskAiModal({
  open,
  courseId,
  courseName,
  question,
  selectedText = '',
  scratchpadImageBase64,
  onClose,
}: AskAiModalProps) {
  const { showToast, setActiveView } = useAppStore();
  const [prompt, setPrompt] = useState(
    scratchpadImageBase64
      ? '请看我手写的草稿演算过程，帮我指出哪一步写错了或者卡在了哪里，并给出正确后续推导。'
      : selectedText
        ? '请详细解释我划选的这一步为什么成立，以及考试时怎么想到这一步。'
        : '',
  );
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState('');
  const [usedModel, setUsedModel] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [savedId, setSavedId] = useState('');
  const [manualMode, setManualMode] = useState(false);
  const [manualAnswer, setManualAnswer] = useState('');

  if (!open) return null;

  const handleAsk = async () => {
    const qText = prompt.trim() || '请详细讲解本题核心思路与考场易错点。';
    setLoading(true);
    setErrorMsg('');
    try {
      const settings = await loadAppSettings();
      const res = await askAiQuestion({
        settings,
        courseName,
        question,
        selectedText,
        userPrompt: qText,
        scratchpadImageBase64,
      });
      setAnswer(res.answer);
      setUsedModel(res.model);

      // 自动归档进本机 IndexedDB qa_notes
      const ts = nowIso();
      const id = createUuid();
      await db.qa_notes.put({
        id,
        course_id: courseId,
        question_id: question?.id ?? null,
        selected_text: selectedText.trim(),
        user_question: qText,
        ai_answer: res.answer,
        model_used: res.model,
        created_at: ts,
        updated_at: ts,
        deleted_at: null,
      });
      setSavedId(id);
      showToast('AI 解答完成并已自动归档至「AI 疑难问答笔记」', 'success');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCopyPrompt = async () => {
    const text = buildCopyableContextPrompt({
      courseName,
      question,
      selectedText,
      userPrompt: prompt,
    });
    const ok = await copyToClipboardSafe(text);
    showToast(
      ok
        ? '已复制带完整题干与解析的提问词，直接粘贴给任意 AI 即可！'
        : '复制失败，请手动选中复制',
      ok ? 'success' : 'error',
    );
  };

  const handleSaveManual = async () => {
    const qText = prompt.trim() || '手动归档疑难笔记';
    if (!manualAnswer.trim()) {
      showToast('请先粘贴或输入解答内容', 'error');
      return;
    }
    const ts = nowIso();
    const id = createUuid();
    await db.qa_notes.put({
      id,
      course_id: courseId,
      question_id: question?.id ?? null,
      selected_text: selectedText.trim(),
      user_question: qText,
      ai_answer: manualAnswer.trim(),
      model_used: '手动归档',
      created_at: ts,
      updated_at: ts,
      deleted_at: null,
    });
    setAnswer(manualAnswer.trim());
    setUsedModel('手动归档');
    setSavedId(id);
    setManualMode(false);
    showToast('已手动归档至「AI 疑难问答笔记」', 'success');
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
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-blue-600" />
              {scratchpadImageBase64 ? 'AI 诊断手写草稿' : 'AI 课程助教 · 划词/单题追问'}
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              {question
                ? `关联题目：${question.id}（第${question.chapter_no}章 · ${question.knowledge_point}）`
                : `课程：${courseName}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {selectedText && (
            <div className="rounded-xl border-l-4 border-indigo-500 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-slate-700">
              <div className="mb-0.5 font-semibold text-indigo-900">划选片段：</div>
              <div className="line-clamp-4">{selectedText}</div>
            </div>
          )}

          {scratchpadImageBase64 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-2">
              <div className="mb-1 text-[11px] font-semibold text-slate-500">
                已附带你的 Apple Pencil 草稿截图（仅 Gemini 原生模式支持识图）：
              </div>
              <img
                src={scratchpadImageBase64}
                alt="手写草稿"
                className="max-h-40 rounded-lg border border-slate-200 bg-white object-contain"
              />
            </div>
          )}

          {/* 快捷追问胶囊 */}
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp}
                type="button"
                onClick={() => setPrompt(qp)}
                className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50"
              >
                {qp}
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="输入你的追问（例如：为什么这一步可以直接把特征值提出来？）..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm focus:border-blue-500 focus:bg-white focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyPrompt}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ClipboardCopy className="h-3.5 w-3.5" />
                复制上下文提问（零配置兜底）
              </button>
              <button
                type="button"
                onClick={() => setManualMode((v) => !v)}
                className="text-xs font-medium text-slate-500 hover:text-blue-600"
              >
                {manualMode ? '收起手动归档' : '手动粘贴回答归档'}
              </button>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleAsk}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-blue-700 disabled:opacity-60"
            >
              {loading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  AI 思考推导中...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5" />
                  发送给 AI 并自动归档
                </>
              )}
            </button>
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <div className="font-semibold">{errorMsg}</div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  setActiveView('library');
                }}
                className="mt-1.5 font-semibold text-blue-700 underline"
              >
                前往「课程包 &amp; 设置」配置 Gemini / DeepSeek API Key →
              </button>
            </div>
          )}

          {manualMode && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <textarea
                rows={4}
                value={manualAnswer}
                onChange={(e) => setManualAnswer(e.target.value)}
                placeholder="把你在外部 AI 得到的解答粘贴到这里，一键绑定本题归档进本地离线笔记（支持 LaTeX）..."
                className="w-full rounded-lg border border-slate-200 bg-white p-2.5 text-xs focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveManual}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
              >
                <Save className="h-3.5 w-3.5" />
                保存到疑难问答笔记
              </button>
            </div>
          )}

          {answer && (
            <div className="space-y-2 rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4">
              <div className="flex items-center justify-between text-xs text-emerald-800">
                <span className="inline-flex items-center gap-1 font-bold">
                  <Check className="h-3.5 w-3.5" />
                  AI 助教解答（{usedModel}）
                </span>
                {savedId && <span className="text-[11px] text-emerald-700">✓ 已归档至本地笔记</span>}
              </div>
              <RichText text={answer} className="text-sm text-slate-800" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
