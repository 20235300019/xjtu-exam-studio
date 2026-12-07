import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Pencil,
  Plus,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import { RichText } from '@/components/math/RichText';
import { validateBasicKatexSyntax } from '@/core/rich-text';
import { db, nowIso } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import {
  QuestionInputSchema,
  type ChapterRecord,
  type QuestionRecord,
  type QuestionType,
} from '@/types';

export interface QuestionEditorModalProps {
  open: boolean;
  courseId: string;
  chapters: ChapterRecord[];
  /** 传入现有题目则为编辑模式；传入 null 则为新建题目模式 */
  question: QuestionRecord | null;
  existingIds: string[];
  onClose: () => void;
}

const Q_TYPE_OPTIONS: Array<{ value: QuestionType; label: string }> = [
  { value: 'choice', label: '选择题' },
  { value: 'multi_choice', label: '多选题' },
  { value: 'tf', label: '判断题' },
  { value: 'fill', label: '填空题' },
  { value: 'calc', label: '计算/解答题' },
  { value: 'proof', label: '证明题' },
];

const OPTION_TYPES = new Set<QuestionType>(['choice', 'multi_choice', 'tf']);

function suggestNewQuestionId(courseId: string, existingIds: string[]): string {
  const used = new Set(existingIds);
  const prefix = (courseId || 'Q').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  let seq = existingIds.length + 1;
  while (used.has(`${prefix}-CUSTOM-${seq}`)) {
    seq++;
  }
  return `${prefix}-CUSTOM-${seq}`;
}

export function QuestionEditorModal({
  open,
  courseId,
  chapters,
  question,
  existingIds,
  onClose,
}: QuestionEditorModalProps) {
  const { showToast } = useAppStore();
  const isEditMode = Boolean(question);

  const [id, setId] = useState('');
  const [chapterNo, setChapterNo] = useState<number>(1);
  const [knowledgePoint, setKnowledgePoint] = useState('');
  const [qType, setQType] = useState<QuestionType>('calc');
  const [difficulty, setDifficulty] = useState<number>(2);
  const [stem, setStem] = useState('');
  const [options, setOptions] = useState<string[]>([]);
  const [answer, setAnswer] = useState('');
  const [analysis, setAnalysis] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [previewMode, setPreviewMode] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setPreviewMode(false);
    setConfirmDelete(false);
    setSaving(false);
    setErrorMsg('');

    if (question) {
      setId(question.id);
      setChapterNo(question.chapter_no);
      setKnowledgePoint(question.knowledge_point);
      setQType(question.q_type);
      setDifficulty(question.difficulty);
      setStem(question.stem);
      setOptions(Array.isArray(question.options) ? [...question.options] : []);
      setAnswer(question.answer ?? '');
      setAnalysis(question.analysis ?? '');
      setTagsText((question.tags ?? []).join(', '));
    } else {
      setId(suggestNewQuestionId(courseId, existingIds));
      setChapterNo(chapters[0]?.chapter_no ?? 1);
      setKnowledgePoint('');
      setQType('calc');
      setDifficulty(2);
      setStem('');
      setOptions([]);
      setAnswer('');
      setAnalysis('');
      setTagsText('自建题目');
    }
  }, [open, question, courseId, chapters, existingIds]);

  const supportsOptions = OPTION_TYPES.has(qType);

  const katexWarnings = useMemo(() => {
    const warnings: string[] = [];
    const checkField = (label: string, val: string) => {
      for (const issue of validateBasicKatexSyntax(val)) {
        warnings.push(`${label}：${issue}`);
      }
    };
    checkField('题干', stem);
    checkField('参考答案', answer);
    checkField('详细解析', analysis);
    if (supportsOptions) {
      options.forEach((opt, idx) => checkField(`选项 ${idx + 1}`, opt));
    }
    return warnings;
  }, [stem, answer, analysis, options, supportsOptions]);

  if (!open) return null;

  const handleTypeChange = (nextType: QuestionType) => {
    setQType(nextType);
    if (OPTION_TYPES.has(nextType) && options.length === 0) {
      if (nextType === 'tf') {
        setOptions(['A. 正确', 'B. 错误']);
      } else {
        setOptions(['A. ', 'B. ', 'C. ', 'D. ']);
      }
    }
  };

  const handleSave = async () => {
    if (saving) return;
    setErrorMsg('');

    const cleanId = id.trim();
    if (!isEditMode && existingIds.includes(cleanId)) {
      setErrorMsg(`题目 ID「${cleanId}」已存在，请更换其他编号`);
      return;
    }

    if (katexWarnings.length > 0) {
      setErrorMsg(`KaTeX 语法检查未通过：${katexWarnings[0]}`);
      return;
    }

    const parsedTags = Array.from(
      new Set(
        tagsText
          .split(/[,，\s]+/)
          .map((t) => t.trim())
          .filter(Boolean),
      ),
    );

    const cleanedOptions = supportsOptions
      ? options.map((o) => o.trim()).filter(Boolean)
      : null;

    const candidate = {
      id: cleanId,
      chapter_no: Number(chapterNo),
      knowledge_point: knowledgePoint.trim(),
      q_type: qType,
      source_year: question?.source_year ?? '',
      source_detail: question?.source_detail ?? (isEditMode ? '' : '软件内自建'),
      exam_type: question?.exam_type ?? 'final',
      frequency: question?.frequency ?? 2,
      similar_sources: question?.similar_sources ?? '',
      difficulty: Number(difficulty),
      estimated_minutes: question?.estimated_minutes ?? 5,
      stem: stem.trim(),
      options: cleanedOptions && cleanedOptions.length > 0 ? cleanedOptions : null,
      answer: answer.trim(),
      analysis: analysis.trim(),
      is_mock_reserved: question?.is_mock_reserved ?? false,
      tags: parsedTags,
    };

    const validated = QuestionInputSchema.safeParse(candidate);
    if (!validated.success) {
      const first = validated.error.issues[0];
      setErrorMsg(`字段校验失败（${first?.path.join('.') || '未知字段'}）：${first?.message}`);
      return;
    }

    setSaving(true);
    try {
      const ts = nowIso();
      await db.transaction('rw', db.questions, db.courses, async () => {
        await db.questions.put({
          ...validated.data,
          course_id: courseId,
        });
        await db.courses.update(courseId, { updated_at: ts });
      });
      showToast(
        isEditMode ? `已保存题目 ${validated.data.id} 的修改` : `已新建题目 ${validated.data.id}`,
        'success',
      );
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!question || saving) return;
    setSaving(true);
    try {
      const ts = nowIso();
      await db.transaction('rw', db.questions, db.courses, async () => {
        await db.questions.delete(question.id);
        await db.courses.update(courseId, { updated_at: ts });
      });
      showToast(`已删除题目 ${question.id}`, 'success');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '删除失败');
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
        <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
              <Pencil className="h-4 w-4 shrink-0" style={{ color: 'var(--course-accent-fg)' }} />
              {isEditMode ? `编辑题目 · ${question?.id}` : '新建课程题目'}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              修改仅保存在本地课程库，可随时在设置页导出递增版本 .examhub
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewMode((v) => !v)}
              style={
                previewMode
                  ? {
                      backgroundColor: 'var(--course-accent-soft)',
                      color: 'var(--course-accent-fg)',
                    }
                  : undefined
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                previewMode
                  ? 'border-transparent'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
              }`}
            >
              {previewMode ? <Pencil className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {previewMode ? '返回编辑' : 'KaTeX 实时预览'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 内容区 */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* KaTeX 防呆警示条 */}
          {katexWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                KaTeX 公式防呆提醒（保存前请修正）：
              </div>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {katexWarnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
              {errorMsg}
            </div>
          )}

          {previewMode ? (
            <div className="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-800/50">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="rounded-full px-2.5 py-0.5 font-semibold"
                  style={{
                    backgroundColor: 'var(--course-accent-soft)',
                    color: 'var(--course-accent-fg)',
                  }}
                >
                  {Q_TYPE_OPTIONS.find((t) => t.value === qType)?.label ?? qType}
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-slate-700 dark:bg-slate-900 dark:text-slate-300">
                  第 {chapterNo} 章 · {knowledgePoint || '未填考点'}
                </span>
                <span className="font-mono text-[11px] text-slate-400">#{id}</span>
              </div>

              <RichText
                text={stem || '（题干为空）'}
                className="text-sm text-slate-900 dark:text-slate-100"
              />

              {supportsOptions && options.some((o) => o.trim()) && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {options
                    .filter((o) => o.trim())
                    .map((opt, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                      >
                        <RichText text={opt} />
                      </div>
                    ))}
                </div>
              )}

              <div className="rounded-xl bg-emerald-50/80 p-3.5 text-xs dark:bg-emerald-950/35">
                <div className="font-bold text-emerald-800 dark:text-emerald-300">
                  【参考答案】
                  <RichText
                    text={answer || '（未填写）'}
                    className="mt-1 font-medium text-emerald-950 dark:text-emerald-100"
                  />
                </div>
                {analysis && (
                  <div className="mt-2 border-t border-emerald-200/70 pt-2 dark:border-emerald-800/60">
                    <div className="mb-1 font-bold text-emerald-800 dark:text-emerald-300">
                      【详细解析】
                    </div>
                    <RichText text={analysis} className="text-slate-800 dark:text-slate-200" />
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3.5 text-xs">
              {/* 元信息行 */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>题目 ID</span>
                  <input
                    type="text"
                    value={id}
                    disabled={isEditMode}
                    onChange={(e) => setId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-900 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                </label>

                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>题型</span>
                  <select
                    value={qType}
                    onChange={(e) => handleTypeChange(e.target.value as QuestionType)}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {Q_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>所属章节</span>
                  {chapters.length > 0 ? (
                    <select
                      value={chapterNo}
                      onChange={(e) => setChapterNo(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    >
                      {chapters.map((ch) => (
                        <option key={ch.key} value={ch.chapter_no}>
                          第{ch.chapter_no}章 · {ch.title}
                        </option>
                      ))}
                      {!chapters.some((c) => c.chapter_no === chapterNo) && (
                        <option value={chapterNo}>第{chapterNo}章</option>
                      )}
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={0}
                      value={chapterNo}
                      onChange={(e) => setChapterNo(Number(e.target.value))}
                      className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                    />
                  )}
                </label>

                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>难度 (1~4)</span>
                  <select
                    value={difficulty}
                    onChange={(e) => setDifficulty(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value={1}>1 · 基础</option>
                    <option value={2}>2 · 中等</option>
                    <option value={3}>3 · 提高</option>
                    <option value={4}>4 · 压轴</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>核心考点 *</span>
                  <input
                    type="text"
                    value={knowledgePoint}
                    onChange={(e) => setKnowledgePoint(e.target.value)}
                    placeholder="如：洛必达法则、特征值与特征向量"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                  />
                </label>
                <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                  <span>标签（逗号或空格分隔）</span>
                  <input
                    type="text"
                    value={tagsText}
                    onChange={(e) => setTagsText(e.target.value)}
                    placeholder="如：高频, 易错, 期末真题"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                  />
                </label>
              </div>

              {/* 题干 */}
              <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                <span>题干 *（支持 `$...$` 行内与 `$$...$$` 块级 KaTeX 公式）</span>
                <textarea
                  rows={4}
                  value={stem}
                  onChange={(e) => setStem(e.target.value)}
                  placeholder="输入题目正文..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                />
              </label>

              {/* 选项列表（选择/多选/判断） */}
              {supportsOptions && (
                <div className="space-y-2 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-700 dark:text-slate-200">选项列表</span>
                    <button
                      type="button"
                      onClick={() => {
                        const letter = String.fromCharCode(65 + options.length);
                        setOptions([...options, `${letter}. `]);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <Plus className="h-3 w-3" />
                      添加选项
                    </button>
                  </div>
                  <div className="space-y-2">
                    {options.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-2">
                        <input
                          type="text"
                          value={opt}
                          onChange={(e) => {
                            const next = [...options];
                            next[idx] = e.target.value;
                            setOptions(next);
                          }}
                          placeholder={`选项 ${idx + 1}（如 A. ...）`}
                          className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => setOptions(options.filter((_, i) => i !== idx))}
                          title="删除该选项"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                    {options.length === 0 && (
                      <p className="text-[11px] text-slate-400">暂无选项，点击「添加选项」录入</p>
                    )}
                  </div>
                </div>
              )}

              {/* 参考答案 & 解析 */}
              <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                <span>参考答案</span>
                <textarea
                  rows={2}
                  value={answer}
                  onChange={(e) => setAnswer(e.target.value)}
                  placeholder="选择/判断题填 A/B/C/D，主观题填最终结论..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                />
              </label>

              <label className="block space-y-1 font-medium text-slate-700 dark:text-slate-300">
                <span>详细解析</span>
                <textarea
                  rows={4}
                  value={analysis}
                  onChange={(e) => setAnalysis(e.target.value)}
                  placeholder="分步推导、公式说明与易错点提醒..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-blue-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-900"
                />
              </label>
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
          <div>
            {isEditMode &&
              (confirmDelete ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">
                    确认永久删除此题？
                  </span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDelete}
                    className="rounded-lg bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                  >
                    确认删除
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                  >
                    取消
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  删除题目
                </button>
              ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              style={{
                backgroundColor: 'var(--course-accent)',
                color: 'var(--course-accent-contrast)',
              }}
              className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold shadow-2xs transition hover:opacity-90 disabled:opacity-45"
            >
              {saving ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saving ? '保存中...' : '保存题目'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
