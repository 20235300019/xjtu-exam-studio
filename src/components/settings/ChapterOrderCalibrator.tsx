import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDown,
  ArrowUp,
  BookMarked,
  CheckCircle2,
  ExternalLink,
  FileText,
  GripVertical,
  ImageIcon,
  RotateCcw,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  buildChapterCalibrationPrompt,
  isCustomChapterOrderActive,
  matchTocTextToChapterOrder,
  moveChapterInOrder,
  normalizeChapterOrder,
  parseAiChapterOrderResponse,
  reorderChapterList,
  sortChaptersByOrder,
  type TocMatchResult,
} from '@/core';
import { launchAiTarget, resolveAiLaunchTarget } from '@/services/ai-launcher';
import { copyTextPreservingGesture } from '@/services/gemini-collab';
import { loadAppSettings, updateCourseStudyPrefs } from '@/storage';
import { useAppStore } from '@/stores/useAppStore';
import { DEFAULT_APP_SETTINGS, type ChapterRecord } from '@/types';

export interface ChapterOrderCalibratorProps {
  courseId: string;
  courseName: string;
  chapters: ChapterRecord[];
  chapterOrder: number[];
  compact?: boolean;
}

interface AttachedTocFile {
  name: string;
  kind: 'image' | 'pdf' | 'other';
  previewUrl: string | null;
}

const TEXT_FILE_EXT_RE = /\.(txt|md|markdown|csv|json|tex|org)$/i;

export function ChapterOrderCalibrator({
  courseId,
  courseName,
  chapters,
  chapterOrder,
  compact = false,
}: ChapterOrderCalibratorProps) {
  const { showToast } = useAppStore();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [showAssistant, setShowAssistant] = useState(false);
  const [tocText, setTocText] = useState('');
  const [tocPreview, setTocPreview] = useState<TocMatchResult | null>(null);
  const [attachedFile, setAttachedFile] = useState<AttachedTocFile | null>(null);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);

  const appSettings = useLiveQuery(() => loadAppSettings(), [], DEFAULT_APP_SETTINGS);
  const aiTarget = useMemo(() => resolveAiLaunchTarget(appSettings), [appSettings]);

  // 释放本地上传图片预览 ObjectURL，避免内存泄漏
  useEffect(() => {
    return () => {
      if (attachedFile?.previewUrl) {
        URL.revokeObjectURL(attachedFile.previewUrl);
      }
    };
  }, [attachedFile]);

  const normalizedOrder = useMemo(
    () => normalizeChapterOrder(chapters, chapterOrder),
    [chapters, chapterOrder],
  );
  const orderedChapters = useMemo(
    () => sortChaptersByOrder(chapters, chapterOrder),
    [chapters, chapterOrder],
  );
  const hasCustomOrder = useMemo(
    () => isCustomChapterOrderActive(chapters, chapterOrder),
    [chapters, chapterOrder],
  );

  const persistOrder = async (nextOrder: number[], toastMessage?: string) => {
    if (!courseId) return;
    await updateCourseStudyPrefs(courseId, { chapter_order: nextOrder });
    if (toastMessage) showToast(toastMessage, 'success');
  };

  const handleMove = async (chapterNo: number, direction: 'up' | 'down') => {
    const next = moveChapterInOrder(normalizedOrder, chapterNo, direction);
    await persistOrder(next);
  };

  const handleDrop = async (fromIdx: number, toIdx: number) => {
    setDragIndex(null);
    setDragOverIndex(null);
    if (fromIdx === toIdx) return;
    const next = reorderChapterList(normalizedOrder, fromIdx, toIdx);
    await persistOrder(next);
  };

  const handleResetDefault = async () => {
    if (!courseId) return;
    await updateCourseStudyPrefs(courseId, { chapter_order: [] });
    setTocPreview(null);
    showToast('已恢复课程包默认章节顺序', 'success');
  };

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const lowerName = file.name.toLowerCase();
    const isTextFile =
      file.type.startsWith('text/') ||
      file.type === 'application/json' ||
      TEXT_FILE_EXT_RE.test(lowerName);

    if (isTextFile) {
      const content = await file.text();
      setTocText(content);
      if (attachedFile?.previewUrl) URL.revokeObjectURL(attachedFile.previewUrl);
      setAttachedFile(null);
      const result = matchTocTextToChapterOrder(content, chapters);
      setTocPreview(result);
      showToast(
        result.matchedCount > 0
          ? `已读取「${file.name}」并匹配到 ${result.matchedCount}/${result.totalChapters} 个章节`
          : `已读取「${file.name}」，可点「复制对齐词并跳转 ${aiTarget.label}」辅助校准`,
        result.matchedCount > 0 ? 'success' : 'info',
      );
      return;
    }

    const isImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|bmp)$/i.test(lowerName);
    const isPdf = file.type === 'application/pdf' || lowerName.endsWith('.pdf');
    if (attachedFile?.previewUrl) URL.revokeObjectURL(attachedFile.previewUrl);
    const previewUrl = isImage ? URL.createObjectURL(file) : null;
    setAttachedFile({
      name: file.name,
      kind: isImage ? 'image' : isPdf ? 'pdf' : 'other',
      previewUrl,
    });
    setTocPreview(null);
    showToast(
      `已选定教材目录${isImage ? '图片' : isPdf ? ' PDF' : '文件'}「${file.name}」，请点下方按钮跳转 ${aiTarget.label} 对齐后贴回结果`,
      'info',
    );
  };

  const handleLocalMatchText = () => {
    if (!tocText.trim()) {
      showToast('请先粘贴教材目录文本，或上传目录 txt / md 文件', 'error');
      return;
    }
    const result = matchTocTextToChapterOrder(tocText, chapters);
    setTocPreview(result);
    if (result.matchedCount === 0) {
      showToast('本地文本未能匹配到明确章名，建议使用下方「跳 AI 对齐」', 'info');
    } else {
      showToast(
        `本地匹配成功：命中 ${result.matchedCount}/${result.totalChapters} 章，确认无误后点击应用即可`,
        'success',
      );
    }
  };

  const handleCopyAndJumpAi = () => {
    const prompt = buildChapterCalibrationPrompt({
      courseName,
      chapters,
      extraTocText: tocText.trim() || undefined,
      attachedFileName: attachedFile?.name,
    });
    const copyRes = copyTextPreservingGesture(prompt);
    launchAiTarget(appSettings, {
      onFallbackHint: (msg) => showToast(msg, 'info'),
    });
    if (copyRes.syncCopied) {
      showToast(
        `已复制目录对齐提示词并打开 ${aiTarget.label}，发送目录图/PDF 后贴回回复即可一键应用！`,
        'success',
      );
    } else if (copyRes.asyncCopyPromise) {
      copyRes.asyncCopyPromise.then((ok) => {
        showToast(
          ok
            ? `已复制目录对齐提示词并打开 ${aiTarget.label}！`
            : '请手动复制后在外部 AI 对话中发送教材目录',
          ok ? 'success' : 'info',
        );
      });
    }
  };

  const handleApplyAiOrPastedResult = async () => {
    try {
      const res = parseAiChapterOrderResponse(tocText, chapters);
      await persistOrder(
        res.order,
        `已应用校准顺序（匹配 ${res.matchedCount} 章${res.note ? ` · ${res.note}` : ''}）`,
      );
      setTocPreview(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '解析章节顺序失败', 'error');
    }
  };

  if (chapters.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
        当前课程暂无章节目录数据。
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-slate-50/70 p-4">
      {/* 顶部标题与状态操作栏 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-900">章节顺序校准（适配不同版次教材）</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                hasCustomOrder
                  ? 'bg-indigo-100 text-indigo-700'
                  : 'bg-slate-200/80 text-slate-600'
              }`}
            >
              {hasCustomOrder ? '已自定义章节顺序' : '课程包默认顺序'}
            </span>
          </div>
          {!compact && (
            <p className="mt-0.5 text-[11px] text-slate-500">
              支持拖拽或上移/下移排序，校准后总览、题库、自由组卷与速查卡将全局同步按新顺序展示。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowAssistant((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition ${
              showAssistant
                ? 'border-indigo-500 bg-indigo-600 text-white'
                : 'border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50'
            }`}
          >
            <BookMarked className="h-3 w-3" />
            {showAssistant ? '收起目录辅助校准' : '上传教材目录校准'}
          </button>
          <button
            type="button"
            disabled={!hasCustomOrder}
            onClick={handleResetDefault}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3 w-3" />
            恢复默认顺序
          </button>
        </div>
      </div>

      {/* 上传教材目录辅助校准面板 */}
      {showAssistant && (
        <div className="space-y-3 rounded-2xl border border-indigo-200/80 bg-white p-3.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-indigo-950">
              📚 教材目录辅助校准（支持拍照 / PDF / 文本）
            </span>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                onChange={(e) => {
                  void handleFileUpload(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                <Upload className="h-3.5 w-3.5" />
                上传目录（图片 / PDF / 文本）
              </button>
            </div>
          </div>

          {attachedFile && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/75 px-3 py-2 text-[11px] text-amber-950">
              <div className="flex min-w-0 items-center gap-2">
                {attachedFile.previewUrl ? (
                  <img
                    src={attachedFile.previewUrl}
                    alt={attachedFile.name}
                    className="h-10 w-10 shrink-0 rounded-lg border border-amber-200 object-cover"
                  />
                ) : attachedFile.kind === 'image' ? (
                  <ImageIcon className="h-4 w-4 shrink-0 text-amber-700" />
                ) : (
                  <FileText className="h-4 w-4 shrink-0 text-amber-700" />
                )}
                <div className="min-w-0">
                  <div className="truncate font-semibold">{attachedFile.name}</div>
                  <div className="text-[10px] text-amber-800">
                    图片/PDF 目录无需 API Key：点下方「复制对齐词并跳转 {aiTarget.label}」，将文件发给 {aiTarget.label} 后贴回返回的 JSON / 编号列表即可一键应用。
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAttachedFile(null)}
                className="rounded-lg p-1 text-amber-700 hover:bg-amber-100"
                title="移除文件"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <textarea
            rows={4}
            value={tocText}
            onChange={(e) => {
              setTocText(e.target.value);
              if (tocPreview) setTocPreview(null);
            }}
            placeholder={
              '方式 A：直接粘贴教材目录纯文本（自动模糊匹配章节标题生成建议顺序）；\n方式 B：粘贴从 AI 复制回来的章节顺序 JSON（如 {"chapter_order":[2,1,3]}）或编号列表（如 2 -> 1 -> 3）一键应用...'
            }
            className="w-full rounded-xl border border-slate-200 bg-slate-50/80 p-2.5 font-mono text-[11px] leading-relaxed text-slate-800 focus:border-blue-500 focus:bg-white focus:outline-none"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!tocText.trim()}
                onClick={handleLocalMatchText}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
              >
                <Sparkles className="h-3 w-3 text-indigo-600" />
                本地匹配目录文本
              </button>
              <button
                type="button"
                onClick={handleCopyAndJumpAi}
                className="inline-flex items-center gap-1 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] font-semibold text-blue-700 hover:bg-blue-100"
              >
                <ExternalLink className="h-3 w-3" />
                复制对齐词并跳转 {aiTarget.label}
              </button>
            </div>

            <button
              type="button"
              disabled={!tocText.trim()}
              onClick={handleApplyAiOrPastedResult}
              className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              应用粘贴的顺序 / JSON
            </button>
          </div>

          {/* 本地模糊匹配结果预览 */}
          {tocPreview && (
            <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-emerald-950">
                  本地匹配预览（命中 {tocPreview.matchedCount} / {tocPreview.totalChapters} 章）
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await persistOrder(tocPreview.suggestedOrder, '已一键应用本地目录匹配顺序');
                    setTocPreview(null);
                  }}
                  className="rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700"
                >
                  一键应用建议顺序
                </button>
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto pr-1 text-[11px]">
                {tocPreview.details.map((item, idx) => (
                  <div
                    key={item.chapter_no}
                    className="flex items-center justify-between gap-2 rounded-lg bg-white/90 px-2.5 py-1"
                  >
                    <span className="truncate font-medium text-slate-800">
                      {idx + 1}. 第{item.chapter_no}章 · {item.title}
                    </span>
                    <span
                      className={`shrink-0 truncate text-[10px] ${
                        item.matchedLine ? 'max-w-[45%] text-emerald-700' : 'text-slate-400'
                      }`}
                    >
                      {item.matchedLine ? `← ${item.matchedLine}` : '未匹配（保留后置）'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 手动拖拽 + 上移/下移排序列表 */}
      <div className="space-y-1.5">
        {orderedChapters.map((ch, idx) => {
          const isDragging = dragIndex === idx;
          const isDragTarget = dragOverIndex === idx && dragIndex !== idx;
          return (
            <div
              key={ch.key}
              draggable
              onDragStart={() => setDragIndex(idx)}
              onDragOver={(e) => {
                e.preventDefault();
                if (dragOverIndex !== idx) setDragOverIndex(idx);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragIndex !== null) void handleDrop(dragIndex, idx);
              }}
              onDragEnd={() => {
                setDragIndex(null);
                setDragOverIndex(null);
              }}
              className={`flex items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2 text-xs transition ${
                isDragging
                  ? 'border-blue-400 opacity-60'
                  : isDragTarget
                    ? 'border-blue-500 bg-blue-50/50 ring-1 ring-blue-300'
                    : 'border-slate-200/80 hover:border-slate-300'
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <span
                  className="cursor-grab text-slate-400 active:cursor-grabbing"
                  title="按住拖拽排序"
                >
                  <GripVertical className="h-4 w-4" />
                </span>
                <span className="w-5 shrink-0 font-mono text-[11px] font-bold text-slate-400 tabular-nums">
                  {String(idx + 1).padStart(2, '0')}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold text-slate-800">
                    第 {ch.chapter_no} 章 · {ch.title}
                  </div>
                  {!compact && ch.subtitle && (
                    <div className="truncate text-[11px] text-slate-400">{ch.subtitle}</div>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={idx === 0}
                  onClick={() => void handleMove(ch.chapter_no, 'up')}
                  title="上移一位"
                  className="rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={idx === orderedChapters.length - 1}
                  onClick={() => void handleMove(ch.chapter_no, 'down')}
                  title="下移一位"
                  className="rounded-lg border border-slate-200 bg-slate-50 p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-35"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
