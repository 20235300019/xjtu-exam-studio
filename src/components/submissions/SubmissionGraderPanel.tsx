import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  CheckCircle2,
  Eye,
  FileUp,
  Loader2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { detectPlanFromFilename } from '@/core/plan-detector';
import {
  gradeHandwrittenPdfWithGemini,
  type PdfGradingRecord,
  type PdfGradingResponse,
} from '@/services/ai-client';
import {
  createUuid,
  db,
  loadAppSettings,
  nowIso,
  recordAttemptBatch,
  updatePlanStatus,
} from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import type { AttemptResult, InstalledCourseRecord, QuestionRecord, StudyPlanRecord, SubmissionRecord } from '@/types';

interface SubmissionGraderPanelProps {
  course: InstalledCourseRecord;
  plan: StudyPlanRecord;
  questions: QuestionRecord[];
}

export function SubmissionGraderPanel({ course, plan, questions }: SubmissionGraderPanelProps) {
  const { showToast, jumpToPlan } = useAppStore();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [gradingId, setGradingId] = useState<string | null>(null);
  const [reviewingSub, setReviewingSub] = useState<SubmissionRecord | null>(null);
  const [draftRecords, setDraftRecords] = useState<PdfGradingRecord[]>([]);
  const [draftSummary, setDraftSummary] = useState('');

  const submissions = useLiveQuery(
    async () => {
      const rows = await db.submissions.where('plan_id').equals(plan.id).toArray();
      return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    [plan.id],
    [],
  );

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

  const handleRunAiGrading = async (sub: SubmissionRecord) => {
    setGradingId(sub.id);
    try {
      const [settings, asset] = await Promise.all([loadAppSettings(), db.blobs.get(sub.blob_key)]);
      if (!asset) throw new Error('本地 PDF 文件不存在');
      const grading = await gradeHandwrittenPdfWithGemini({
        settings,
        courseName: course.name,
        plan,
        questions,
        pdfBlob: asset.blob,
      });

      await db.submissions.update(sub.id, {
        status: 'ai_graded',
        ai_grading: grading,
        updated_at: nowIso(),
      });
      setReviewingSub({ ...sub, status: 'ai_graded', ai_grading: grading });
      setDraftSummary(grading.summary);
      setDraftRecords(grading.records);
      showToast(`Gemini (${grading.model}) 逐题批改完成，请核对后一键入库！`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'AI 批改失败', 'error');
    } finally {
      setGradingId(null);
    }
  };

  const handleOpenSavedReview = (sub: SubmissionRecord) => {
    const grading = sub.ai_grading as PdfGradingResponse | null;
    if (!grading) return;
    setReviewingSub(sub);
    setDraftSummary(grading.summary || '');
    setDraftRecords(Array.isArray(grading.records) ? grading.records : []);
  };

  const handleConfirmImport = async () => {
    if (!reviewingSub) return;
    const validRecords = draftRecords.filter((r) => r.result !== 'unanswered');
    if (validRecords.length === 0) {
      showToast('没有可写入的有效批改题目', 'error');
      return;
    }
    await recordAttemptBatch(
      validRecords.map((r) => ({
        question_id: r.question_id,
        course_id: course.id,
        plan_id: plan.id,
        result: r.result as AttemptResult,
        score_ratio: r.score_ratio,
        error_tags: r.error_tags || [],
        feedback: r.feedback || '',
        user_answer_summary: r.user_answer_summary || '',
        pdf_ref: reviewingSub.filename,
      })),
      { planId: plan.id, courseId: course.id, markPlanGraded: true },
    );
    await db.submissions.update(reviewingSub.id, {
      status: 'confirmed',
      updated_at: nowIso(),
    });
    setReviewingSub(null);
    showToast(`✅ 已将 ${validRecords.length} 道题的 AI 批改结果写入错题库！`, 'success');
  };

  const handleDeleteSub = async (sub: SubmissionRecord) => {
    await db.transaction('rw', [db.submissions, db.blobs], async () => {
      await db.submissions.delete(sub.id);
      await db.blobs.delete(sub.blob_key);
    });
    if (reviewingSub?.id === sub.id) setReviewingSub(null);
    showToast('已删除该份本地手写答卷');
  };

  return (
    <section className="no-print rounded-3xl bg-gradient-to-br from-blue-50/85 via-indigo-50/55 to-violet-50/50 p-5 shadow-[0_2px_16px_rgba(37,99,235,0.06)] sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
            <FileUp className="h-4 w-4 text-blue-600" />
            GoodNotes 手写 PDF 交卷 &amp; Gemini 逐题批改
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">
            上传后离线存进本机 IndexedDB，联网点击「AI 一键批改」即可逐题核对写入错题本。
          </p>
        </div>

        <div>
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf"
            className="hidden"
            onChange={(e) => handleUploadPdf(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-2xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-sm shadow-blue-600/20 transition hover:bg-blue-700 disabled:opacity-50"
          >
            <FileUp className="h-3.5 w-3.5" />
            {uploading ? '保存中...' : '上传手写 PDF 交卷'}
          </button>
        </div>
      </div>

      {submissions.length > 0 && (
        <div className="mt-3.5 space-y-2">
          {submissions.map((sub) => (
            <div
              key={sub.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/85 px-4 py-3 text-xs shadow-[0_1px_6px_rgba(15,23,42,0.03)]"
            >
              <div>
                <div className="font-semibold text-slate-800">{sub.filename}</div>
                <div className="text-[11px] text-slate-500">
                  {(sub.file_size / 1024).toFixed(1)} KB · {sub.created_at.slice(0, 16).replace('T', ' ')} ·{' '}
                  {sub.status === 'confirmed'
                    ? '✓ 已入库'
                    : sub.status === 'ai_graded'
                      ? '🤖 待核对入库'
                      : '📄 已离线保存'}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handlePreviewPdf(sub)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Eye className="h-3.5 w-3.5" />
                  预览
                </button>
                {sub.ai_grading ? (
                  <button
                    type="button"
                    onClick={() => handleOpenSavedReview(sub)}
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 hover:bg-emerald-100"
                  >
                    查看批改结果
                  </button>
                ) : null}
                <button
                  type="button"
                  disabled={gradingId === sub.id}
                  onClick={() => handleRunAiGrading(sub)}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-2.5 py-1 font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
                >
                  {gradingId === sub.id ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      批改中...
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" />
                      AI 一键批改
                    </>
                  )}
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
          ))}
        </div>
      )}

      {/* AI 批改结果逐题人工核对面板 */}
      {reviewingSub && (
        <div className="mt-4 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/40 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-indigo-950">
                🤖 批改审核：{reviewingSub.filename}
              </div>
              {draftSummary && <p className="mt-0.5 text-slate-700">{draftSummary}</p>}
            </div>
            <button
              type="button"
              onClick={handleConfirmImport}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 font-semibold text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              确认写入本地错题库
            </button>
          </div>

          <div className="space-y-2">
            {draftRecords.map((rec, idx) => (
              <div
                key={`${rec.question_id}-${idx}`}
                className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-white p-3"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-blue-700">{rec.question_id}</span>
                    {rec.user_answer_summary && (
                      <span className="text-slate-500">作答：{rec.user_answer_summary}</span>
                    )}
                  </div>
                  {rec.feedback && <p className="mt-1 text-slate-700">{rec.feedback}</p>}
                  {rec.error_tags?.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {rec.error_tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                        >
                          #{t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <select
                  value={rec.result}
                  onChange={(e) => {
                    const nextVal = e.target.value as PdfGradingRecord['result'];
                    setDraftRecords((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, result: nextVal } : item)),
                    );
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-semibold"
                >
                  <option value="correct">✓ 已掌握</option>
                  <option value="careless">! 粗心</option>
                  <option value="partial">△ 卡顿</option>
                  <option value="wrong">✕ 不会</option>
                  <option value="unanswered">跳过(空白)</option>
                </select>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
