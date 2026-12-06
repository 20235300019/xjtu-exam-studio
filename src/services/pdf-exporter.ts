import { flushSync } from 'react-dom';
import katexCssText from 'katex/dist/katex.min.css?raw';
import type { ExportScope } from '@/core/study-scheduler';
import { renderRichTextToHtml } from '@/core/rich-text';
import { detectPlatform } from '@/storage/platform';
import { useAppStore } from '@/stores/useAppStore';
import type { InstalledCourseRecord, QuestionRecord, SectionTag } from '@/types';

const TYPE_LABELS: Record<string, string> = {
  tf: '判断题',
  choice: '选择题',
  multi_choice: '多选题',
  fill: '填空题',
  calc: '计算/解答题',
  proof: '证明题',
};

const SECTION_LABELS: Record<string, string> = {
  mistake_redo: '一、错题与卡顿题重做（清零必做）',
  variant: '二、同考点变式补强（举一反三）',
  blind_mix: '三、混合盲测区（隐去章节考点，检验真本事）',
  main: '练习试题',
  mock: '模拟试卷试题',
};

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface PrintableQuestionItem {
  question: QuestionRecord;
  sectionTag?: SectionTag;
  extraNote?: string;
  /** 原套卷中的 1-based 原始序号（过滤客观题后仍严格保留原题号，防止批改入库错位） */
  originalIndexNo?: number;
}

export interface PrintablePaperOptions {
  course?: InstalledCourseRecord | null;
  paperId: string;
  title: string;
  subtitle?: string;
  chaptersCovered?: string;
  targetMinutes?: number;
  notes?: string;
  mode: 'pure' | 'solution';
  exportScope?: ExportScope;
  totalCount?: number;
  blindHideMeta?: boolean;
  pitfallSummary?: Array<{ category: string; tags: Array<{ tag: string; count: number }> }>;
  items: PrintableQuestionItem[];
}

/** 生成规范化试卷文件名（不含扩展名），用于导出 PDF 的 document.title 与 HTML 下载命名 */
export function buildPaperFileName(opts: PrintablePaperOptions): string {
  const safeTitle = opts.title
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 48);
  const suffix = opts.mode === 'solution' ? '含解析卷' : '纯净练习卷';
  const scopeSuffix = opts.exportScope === 'handwrite_only' ? '_仅填空与大题' : '';
  return `${opts.paperId}_${safeTitle}_${suffix}${scopeSuffix}`;
}

/**
 * 构建试卷主体 HTML 片段（页头 + 避坑清单 + 逐题矢量 KaTeX 内容）
 * 供当前页原生打印容器与独立 HTML 下载共用，避免重复排版逻辑
 */
export function buildPrintablePaperContentHtml(opts: PrintablePaperOptions): string {
  const withSolutions = opts.mode === 'solution';
  const blindHideMeta = opts.blindHideMeta ?? true;

  const grouped = new Map<string, PrintableQuestionItem[]>();
  for (const it of opts.items) {
    const tag = it.sectionTag || 'main';
    const arr = grouped.get(tag) ?? [];
    arr.push(it);
    grouped.set(tag, arr);
  }

  const sectionOrder = ['mistake_redo', 'variant', 'blind_mix', 'main', 'mock'];
  const hasMultipleSections = grouped.size > 1;
  let globalIdx = 1;
  let bodyHtml = '';

  // 可选：考前避坑清单汇总框（用于《考前复盘手册》）
  if (opts.pitfallSummary && opts.pitfallSummary.some((g) => g.tags.length > 0)) {
    const groupsHtml = opts.pitfallSummary
      .filter((g) => g.tags.length > 0)
      .map(
        (g) => `
          <div class="pitfall-row">
            <strong>${escapeHtml(g.category)}：</strong>
            ${g.tags
              .map((t) => `<span class="pitfall-chip">${escapeHtml(t.tag)} ×${t.count}</span>`)
              .join(' ')}
          </div>
        `,
      )
      .join('');
    bodyHtml += `
      <div class="pitfall-box">
        <div class="pitfall-title">⚠ 考前避坑清单（个人高频错因归档）</div>
        ${groupsHtml}
      </div>
    `;
  }

  for (const sec of sectionOrder) {
    const list = grouped.get(sec);
    if (!list || list.length === 0) continue;
    if (hasMultipleSections) {
      bodyHtml += `<div class="section-title">${escapeHtml(SECTION_LABELS[sec] || sec)}（共 ${list.length} 题）</div>`;
    }

    for (const { question: q, extraNote, originalIndexNo } of list) {
      const displayNo = originalIndexNo ?? globalIdx;
      globalIdx++;
      const hideMeta = Boolean(blindHideMeta);
      const optsArr = Array.isArray(q.options) ? q.options : [];
      let workspaceHtml = '';
      if (!withSolutions) {
        if (q.q_type === 'proof') {
          workspaceHtml = '<div class="workspace ws-proof"><span class="ws-hint">证明过程：</span></div>';
        } else if (q.q_type === 'calc') {
          workspaceHtml = '<div class="workspace ws-calc"><span class="ws-hint">解答过程：</span></div>';
        } else if (q.q_type === 'fill') {
          workspaceHtml = '<div class="workspace ws-fill"><span class="ws-hint">答：</span></div>';
        }
      }

      bodyHtml += `
        <div class="q-item">
          <div class="q-head">
            <span class="q-num">第 ${displayNo} 题</span>
            <span class="tag tag-type">${escapeHtml(TYPE_LABELS[q.q_type] || q.q_type)}</span>
            ${!hideMeta && q.source_detail ? `<span class="tag tag-src">${escapeHtml(q.source_detail)}</span>` : ''}
            ${
              !hideMeta
                ? `<span class="tag tag-kp">第${q.chapter_no}章 · ${escapeHtml(q.knowledge_point)}</span>`
                : `<span class="tag tag-blind">盲测隐藏考点</span>`
            }
            ${extraNote ? `<span class="tag tag-extra">${escapeHtml(extraNote)}</span>` : ''}
            <span class="q-id">${escapeHtml(q.id)}</span>
          </div>
          <div class="q-stem">${renderRichTextToHtml(q.stem)}</div>
          ${
            optsArr.length > 0
              ? `<div class="options-grid">${optsArr
                  .map((o) => `<div class="opt-item">${renderRichTextToHtml(o)}</div>`)
                  .join('')}</div>`
              : ''
          }
          ${workspaceHtml}
          ${
            withSolutions
              ? `
                <div class="solution-box">
                  <div class="sol-ans"><strong>【参考答案】</strong>${renderRichTextToHtml(q.answer)}</div>
                  ${
                    q.analysis
                      ? `<div class="sol-body"><strong>【详细解析】</strong><br/>${renderRichTextToHtml(q.analysis)}</div>`
                      : ''
                  }
                </div>
              `
              : ''
          }
        </div>
      `;
    }
  }

  const modeBadge = withSolutions ? '参考答案与解析卷' : '纯净手写练习卷';

  return `
    <div class="paper-header">
      <div class="paper-top">
        <span>XJTU Exam Studio · ${escapeHtml(opts.course?.name || opts.subtitle || '离线试卷')}</span>
        <span class="mode-pill ${withSolutions ? 'mode-pill-sol' : 'mode-pill-pure'}">${modeBadge}</span>
      </div>
      <h1 class="paper-title">${escapeHtml(opts.title)}</h1>
      <div class="paper-meta">
        <span>编号：<strong>${escapeHtml(opts.paperId)}</strong></span>
        ${opts.chaptersCovered ? `<span>范围：${escapeHtml(opts.chaptersCovered)}</span>` : ''}
        ${
          opts.exportScope === 'handwrite_only'
            ? `<span>导出范围：<strong>仅含填空与大题（共 ${opts.items.length} 题 / 原卷共 ${opts.totalCount ?? opts.items.length} 题）</strong></span>`
            : `<span>题量：<strong>${opts.items.length} 题</strong></span>`
        }
        ${opts.targetMinutes ? `<span>建议耗时：${opts.targetMinutes} 分钟</span>` : ''}
        <span>日期 / 得分：________________</span>
      </div>
      ${opts.notes ? `<div class="paper-note">${renderRichTextToHtml(opts.notes)}</div>` : ''}
    </div>
    ${bodyHtml}
  `;
}

/**
 * 构建完全自包含的离线 A4 独立 HTML 文件（供单独「HTML」导出按钮使用）
 */
export function buildOfflinePrintableHtml(opts: PrintablePaperOptions): string {
  const withSolutions = opts.mode === 'solution';
  const modeBadge = withSolutions ? '参考答案与解析卷' : '纯净手写练习卷';
  const contentHtml = buildPrintablePaperContentHtml(opts);

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(opts.paperId)} ${escapeHtml(opts.title)} - ${modeBadge}</title>
  <style>${katexCssText}</style>
  <style>
    @page { size: A4 portrait; margin: 12mm; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
      color: #0f172a;
      font-size: 10.5pt;
      line-height: 1.65;
      background: #fff;
    }
    @media print {
      body { padding: 0; }
      .toolbar { display: none !important; }
    }
    .toolbar {
      position: sticky;
      top: 0;
      z-index: 20;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 10px 14px;
      margin: -16px -16px 16px;
      background: #0f172a;
      color: #fff;
      font-size: 13px;
    }
    .toolbar button {
      background: #2563eb;
      color: #fff;
      border: none;
      border-radius: 8px;
      padding: 6px 14px;
      font-weight: 600;
      cursor: pointer;
    }
    .paper-header {
      border-bottom: 2px solid #1e3a8a;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .paper-top {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 9pt;
      color: #475569;
    }
    .mode-pill {
      padding: 2px 9px;
      border-radius: 999px;
      font-weight: 700;
      font-size: 8.5pt;
    }
    .mode-pill-pure { background: #dbeafe; color: #1d4ed8; }
    .mode-pill-sol { background: #dcfce7; color: #166534; }
    .paper-title {
      margin: 6px 0 8px;
      font-size: 15pt;
      text-align: center;
    }
    .paper-meta {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 14px;
      font-size: 9pt;
      color: #334155;
    }
    .paper-note {
      margin-top: 8px;
      padding: 6px 10px;
      background: #f8fafc;
      border-left: 3px solid #2563eb;
      font-size: 9pt;
      color: #334155;
    }
    .pitfall-box {
      margin: 12px 0 14px;
      padding: 10px 12px;
      border: 1px solid #fde68a;
      background: #fffbeb;
      border-radius: 8px;
      font-size: 9pt;
      break-inside: avoid;
    }
    .pitfall-title { font-weight: 700; color: #92400e; margin-bottom: 6px; }
    .pitfall-row { margin: 4px 0; }
    .pitfall-chip {
      display: inline-block;
      padding: 1px 7px;
      margin: 2px 3px 2px 0;
      border-radius: 999px;
      background: #fef3c7;
      color: #92400e;
      font-size: 8.5pt;
    }
    .section-title {
      margin: 14px 0 8px;
      padding: 4px 10px;
      background: #f1f5f9;
      border-left: 4px solid #1d4ed8;
      font-weight: 700;
      font-size: 10.5pt;
      break-after: avoid;
    }
    .q-item {
      padding: 10px 0 12px;
      border-bottom: 1px dashed #cbd5e1;
      break-inside: avoid;
    }
    .q-item:last-child { border-bottom: none; }
    .q-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 6px;
      margin-bottom: 6px;
      font-size: 8.5pt;
    }
    .q-num { font-weight: 700; font-size: 10pt; color: #1d4ed8; }
    .tag { padding: 1px 6px; border-radius: 4px; font-weight: 600; }
    .tag-type { background: #eff6ff; color: #1d4ed8; }
    .tag-src { background: #f5f3ff; color: #6d28d9; }
    .tag-kp { background: #f3f4f6; color: #374151; }
    .tag-blind { background: #fef3c7; color: #92400e; }
    .tag-extra { background: #fee2e2; color: #b91c1c; }
    .q-id { margin-left: auto; font-family: Consolas, monospace; color: #94a3b8; font-size: 8pt; }
    .options-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px 12px;
      margin-top: 8px;
    }
    .opt-item {
      padding: 4px 8px;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
      font-size: 9.8pt;
    }
    .workspace {
      margin-top: 8px;
      border: 1px dashed #cbd5e1;
      border-radius: 6px;
      padding: 6px 10px;
    }
    .ws-hint { font-size: 8.5pt; color: #94a3b8; }
    .ws-fill { min-height: 36px; }
    .ws-calc { min-height: 170px; }
    .ws-proof { min-height: 195px; }
    .solution-box {
      margin-top: 8px;
      padding: 8px 12px;
      background: #f0fdf4;
      border: 1px solid #bbf7d0;
      border-radius: 6px;
      font-size: 9.5pt;
    }
    .sol-ans { color: #166534; margin-bottom: 4px; }
    .sol-body { color: #1f2937; }
    pre {
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 10px;
      font-family: Consolas, monospace;
      font-size: 9pt;
      white-space: pre-wrap;
    }
    .katex { font-size: 1.02em; }
  </style>
</head>
<body>
  <div class="toolbar">
    <span>📄 离线高清矢量打印视图（iPad 点打印后双指放大预览图 → 共享到 GoodNotes）</span>
    <button onclick="window.print()">🖨️ 打印 / 保存为 PDF</button>
  </div>
  ${contentHtml}
</body>
</html>`;
}

/**
 * 唤起当前页 A4 矢量打印预览并同步触发 window.print()：
 * - 通过 flushSync 在用户点击手势同一同步栈内挂载打印 DOM，避免 iPadOS Safari 丢失用户手势拦截打印
 * - 若在 iPadOS 主屏幕独立 App 中系统仍静默拦截 window.print()，页面直接停留在可整页截屏/分享的清晰 A4 预览页，绝不出现“点了没反应”
 */
export function openOfflinePrintPaper(opts: PrintablePaperOptions): boolean {
  const store = useAppStore.getState();
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    store.setPrintPaperOptions(opts);
    return true;
  }

  const prevTitle = document.title;
  document.title = buildPaperFileName(opts);

  try {
    flushSync(() => {
      store.setPrintBlockedHint(false);
      store.setPrintPaperOptions(opts);
    });
  } catch {
    store.setPrintBlockedHint(false);
    store.setPrintPaperOptions(opts);
  }

  const { isIOS, isStandalonePWA } = detectPlatform();
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  try {
    window.print();
  } catch {
    document.title = prevTitle;
    store.setPrintBlockedHint(true);
    return false;
  }
  const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0;

  // iPadOS 主屏幕独立 PWA 下系统常静默吞掉 window.print()（耗时 < 80ms 且无弹窗），自动展示清晰指引条
  if (isIOS && isStandalonePWA && elapsed < 80) {
    store.setPrintBlockedHint(true);
  }

  return true;
}

/** 导出独立离线 HTML 试卷文件（延迟释放 Blob URL，避免 iPadOS Safari/PWA 下载中断） */
export function downloadStandaloneHtmlPaper(opts: PrintablePaperOptions): void {
  const html = buildOfflinePrintableHtml(opts);
  const fileName = buildPaperFileName(opts);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${fileName}.html`;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** 优先调起系统原生文件分享（适配 iPadOS Standalone PWA 存到文件 / 用 Safari 打开），不支持时降级下载 HTML */
export async function shareOrDownloadHtmlPaper(
  opts: PrintablePaperOptions,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const html = buildOfflinePrintableHtml(opts);
  const fileName = `${buildPaperFileName(opts)}.html`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([html], fileName, { type: 'text/html;charset=utf-8' });
      const shareData: ShareData = {
        title: opts.title,
        files: [file],
      };
      if (!navigator.canShare || navigator.canShare(shareData)) {
        await navigator.share(shareData);
        return 'shared';
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return 'cancelled';
      }
    }
  }

  downloadStandaloneHtmlPaper(opts);
  return 'downloaded';
}
