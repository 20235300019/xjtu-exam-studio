import katexCssText from 'katex/dist/katex.min.css?raw';
import type { ExportScope } from '@/core/study-scheduler';
import { renderRichTextToHtml } from '@/core/rich-text';
import { isCourseAssetPath, normalizeCourseAssetPath, resolveCourseAssetDataUrl } from '@/services/course-assets';
import { useAppStore } from '@/stores/useAppStore';
import { getAndroidFileBridge, saveBlobLocally } from '@/services/local-file-saver';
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
  const scopeSuffix =
    opts.exportScope === 'handwrite_only'
      ? '_仅填空与大题'
      : opts.exportScope === 'custom'
        ? `_自选${opts.items.length}题`
        : '';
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

      const assetRefs = Array.from(
        new Set([...(q.images ?? []), ...(q.asset_refs ?? [])].map((x) => String(x || '').trim()).filter(Boolean)),
      );
      const assetsHtml =
        assetRefs.length > 0
          ? `<div class="q-assets">${assetRefs
              .map((ref, idx) =>
                isCourseAssetPath(ref)
                  ? `<img data-course-asset-src="${escapeHtml(normalizeCourseAssetPath(ref))}" alt="题目配图 ${idx + 1}" class="course-asset-img q-asset-img" style="display:none;" />`
                  : `<img src="${escapeHtml(ref)}" alt="题目配图 ${idx + 1}" class="course-asset-img q-asset-img" />`,
              )
              .join('')}</div>`
          : '';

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
          ${assetsHtml}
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
        <span>西域刷题 · ${escapeHtml(opts.course?.name || opts.subtitle || '离线试卷')}</span>
        <span class="mode-pill ${withSolutions ? 'mode-pill-sol' : 'mode-pill-pure'}">${modeBadge}</span>
      </div>
      <h1 class="paper-title">${escapeHtml(opts.title)}</h1>
      <div class="paper-meta">
        <span>编号：<strong>${escapeHtml(opts.paperId)}</strong></span>
        ${opts.chaptersCovered ? `<span>范围：${escapeHtml(opts.chaptersCovered)}</span>` : ''}
        ${
          opts.exportScope === 'handwrite_only'
            ? `<span>导出范围：<strong>仅含填空与大题（共 ${opts.items.length} 题 / 原卷共 ${opts.totalCount ?? opts.items.length} 题）</strong></span>`
            : opts.exportScope === 'custom'
              ? `<span>导出范围：<strong>自选 ${opts.items.length} 题 / 原卷共 ${opts.totalCount ?? opts.items.length} 题</strong></span>`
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
    .q-assets {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      margin: 6px 0 4px;
    }
    .course-asset-img, .q-asset-img {
      max-width: 100%;
      max-height: 240px;
      border-radius: 8px;
      border: 1px solid #e2e8f0;
      object-fit: contain;
      background: #ffffff;
    }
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

export interface PdfGenerationProgress {
  current: number;
  total: number;
  label: string;
}

export interface GeneratedPdfResult {
  fileName: string;
  blob: Blob;
  file: File | null;
  pageCount: number;
  sizeBytes: number;
}

/** 格式化 PDF 文件大小展示 */
export function formatPdfSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function inlineCourseAssetsInContainer(
  host: HTMLElement,
  courseId?: string,
): Promise<void> {
  const imgs = Array.from(
    host.querySelectorAll<HTMLImageElement>('img[data-course-asset-src]'),
  );
  if (imgs.length === 0) return;

  await Promise.all(
    imgs.map(async (img) => {
      const assetPath = img.getAttribute('data-course-asset-src') || '';
      if (!courseId || !assetPath) {
        img.remove();
        return;
      }
      const dataUrl = await resolveCourseAssetDataUrl(courseId, assetPath);
      if (!dataUrl) {
        img.remove();
        return;
      }
      await new Promise<void>((resolve) => {
        const timer = window.setTimeout(() => resolve(), 3000);
        img.onload = () => {
          window.clearTimeout(timer);
          resolve();
        };
        img.onerror = () => {
          window.clearTimeout(timer);
          img.remove();
          resolve();
        };
        img.src = dataUrl;
        img.style.display = 'block';
        if (img.complete) {
          window.clearTimeout(timer);
          resolve();
        }
      });
    }),
  );
}

/**
 * 纯前端离线生成多页 A4 真 .pdf 文件（无需打印弹窗，100% 保留中文与 KaTeX 数学公式）：
 * - 按页眉 / 避坑框 / 分区标题 / 单道题目逐块离屏渲染高 DPI Canvas（2x）再分页拼装，
 *   彻底避免 iPadOS Safari 单张超长画布内存上限崩溃，也避免把题目或公式拦腰截断。
 * - 动态按需加载 jspdf 与 html2canvas-pro（PWA Service Worker 自动预缓存，断网同样可用）。
 */
export async function generatePaperPdf(
  opts: PrintablePaperOptions,
  options?: {
    onProgress?: (progress: PdfGenerationProgress) => void;
    signal?: AbortSignal;
  },
): Promise<GeneratedPdfResult> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    throw new Error('当前环境不支持生成 PDF 文件');
  }

  const signal = options?.signal;
  const checkAborted = () => {
    if (signal?.aborted) {
      throw new DOMException('已取消 PDF 生成', 'AbortError');
    }
  };

  checkAborted();
  options?.onProgress?.({ current: 0, total: 1, label: '正在加载离线 PDF 引擎…' });

  const [{ jsPDF }, { default: html2canvas }] = await Promise.all([
    import('jspdf'),
    import('html2canvas-pro'),
  ]);
  checkAborted();

  // A4 纵向版面参数（单位：mm）
  const A4_W = 210;
  const A4_H = 297;
  const MARGIN_X = 12;
  const MARGIN_TOP = 12;
  const MARGIN_BOTTOM = 13;
  const CONTENT_W = A4_W - MARGIN_X * 2; // 186mm
  const CONTENT_H = A4_H - MARGIN_TOP - MARGIN_BOTTOM; // 272mm
  const BLOCK_GAP_MM = 1.6;
  const SANDBOX_WIDTH_PX = 720;
  const RENDER_SCALE = 2;

  const sandboxId = `pdf-render-sandbox-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const host = document.createElement('div');
  host.id = sandboxId;
  host.className = 'print-paper-root pdf-render-sandbox';
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    left: '-12000px',
    top: '0px',
    width: `${SANDBOX_WIDTH_PX}px`,
    backgroundColor: '#ffffff',
    color: '#0f172a',
    padding: '0',
    margin: '0',
    zIndex: '-1',
    pointerEvents: 'none',
    opacity: '1',
  });
  host.innerHTML = buildPrintablePaperContentHtml(opts);
  // 移除屏幕阅读器专用 MathML 节点，避免 Canvas 绘制出重叠公式文字
  host.querySelectorAll('.katex-mathml').forEach((node) => node.remove());

  document.body.appendChild(host);

  try {
    // 内联课程包本地图片为 DataURL，确保离屏 html2canvas 清晰渲染配图
    const effectiveCourseId = opts.course?.id ?? opts.items[0]?.question.course_id;
    await inlineCourseAssetsInContainer(host, effectiveCourseId);
    checkAborted();

    // 等待本地 KaTeX 字体与 DOM 排版稳定
    if (document.fonts && document.fonts.ready) {
      await document.fonts.ready;
    }
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    checkAborted();

    const blocks = Array.from(host.children).filter(
      (el): el is HTMLElement => el instanceof HTMLElement,
    );
    const totalBlocks = Math.max(blocks.length, 1);

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4',
      compress: true,
    });

    let cursorY = MARGIN_TOP;

    const releaseCanvas = (canvas: HTMLCanvasElement) => {
      canvas.width = 0;
      canvas.height = 0;
    };

    for (let i = 0; i < blocks.length; i++) {
      checkAborted();
      const block = blocks[i];
      const isSectionTitle = block.classList.contains('section-title');
      const blockLabel = block.classList.contains('paper-header')
        ? '正在渲染卷头信息…'
        : block.classList.contains('pitfall-box')
          ? '正在渲染避坑清单…'
          : isSectionTitle
            ? '正在渲染分区标题…'
            : `正在渲染题目排版（${i + 1}/${totalBlocks}）…`;

      options?.onProgress?.({
        current: i,
        total: totalBlocks,
        label: blockLabel,
      });

      // 分区标题绝不孤零零留在页尾：若剩余空间不足 46mm 直接换页
      if (isSectionTitle && cursorY > MARGIN_TOP && MARGIN_TOP + CONTENT_H - cursorY < 46) {
        doc.addPage();
        cursorY = MARGIN_TOP;
      }

      const canvas = await html2canvas(block, {
        backgroundColor: '#ffffff',
        scale: RENDER_SCALE,
        useCORS: true,
        logging: false,
        windowWidth: SANDBOX_WIDTH_PX,
        scrollX: 0,
        scrollY: 0,
        signal,
        // 跳过主应用 DOM，仅克隆样式表与离屏试卷容器，在 iPad 上提速 5~10 倍
        ignoreElements: (el) => el.id === 'root' || el.hasAttribute('data-pdf-ignore'),
        onclone: (clonedDoc) => {
          const clonedHost = clonedDoc.getElementById(sandboxId);
          if (clonedHost) {
            clonedHost.style.position = 'absolute';
            clonedHost.style.left = '0px';
            clonedHost.style.top = '0px';
          }
        },
      });
      checkAborted();

      if (canvas.width <= 0 || canvas.height <= 0) {
        releaseCanvas(canvas);
        continue;
      }

      const blockHeightMm = (canvas.height / canvas.width) * CONTENT_W;

      if (blockHeightMm <= CONTENT_H) {
        // 常规块：放不下就整块移到下一页，绝不把题目拦腰截断
        if (cursorY > MARGIN_TOP && cursorY + blockHeightMm > MARGIN_TOP + CONTENT_H) {
          doc.addPage();
          cursorY = MARGIN_TOP;
        }
        const imgData = canvas.toDataURL('image/png');
        doc.addImage(imgData, 'PNG', MARGIN_X, cursorY, CONTENT_W, blockHeightMm, undefined, 'FAST');
        cursorY += blockHeightMm + BLOCK_GAP_MM;
      } else {
        // 极少数超长含解析大题（单题超过整页 A4）：安全按整页高度切片，防止溢出裁切
        if (cursorY > MARGIN_TOP) {
          doc.addPage();
          cursorY = MARGIN_TOP;
        }
        const pxPerMm = canvas.width / CONTENT_W;
        const maxSliceHeightPx = Math.max(1, Math.floor(CONTENT_H * pxPerMm));
        let offsetPx = 0;

        while (offsetPx < canvas.height) {
          checkAborted();
          const sliceHeightPx = Math.min(maxSliceHeightPx, canvas.height - offsetPx);
          const sliceCanvas = document.createElement('canvas');
          sliceCanvas.width = canvas.width;
          sliceCanvas.height = sliceHeightPx;
          const ctx = sliceCanvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
            ctx.drawImage(
              canvas,
              0,
              offsetPx,
              canvas.width,
              sliceHeightPx,
              0,
              0,
              canvas.width,
              sliceHeightPx,
            );
            const sliceHeightMm = sliceHeightPx / pxPerMm;
            const sliceData = sliceCanvas.toDataURL('image/png');
            if (offsetPx > 0) {
              doc.addPage();
              cursorY = MARGIN_TOP;
            }
            doc.addImage(
              sliceData,
              'PNG',
              MARGIN_X,
              cursorY,
              CONTENT_W,
              sliceHeightMm,
              undefined,
              'FAST',
            );
            cursorY = MARGIN_TOP + sliceHeightMm + BLOCK_GAP_MM;
          }
          releaseCanvas(sliceCanvas);
          offsetPx += sliceHeightPx;
        }
      }

      releaseCanvas(canvas);
      // 让出主线程事件循环，保持进度条流畅渲染不卡顿
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }

    // 统一写入简洁页脚（仅 ASCII 编码，矢量清晰且零字体兼容风险）
    const totalPages = doc.getNumberOfPages();
    const safePaperCode = opts.paperId.replace(/[^\x20-\x7E]/g, '').trim() || 'XJTU-EXAM';
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(148, 163, 184);
      doc.text(`${safePaperCode} · Xiyu Shuati`, MARGIN_X, A4_H - 6);
      doc.text(`${p} / ${totalPages}`, A4_W - MARGIN_X, A4_H - 6, { align: 'right' });
    }

    options?.onProgress?.({
      current: totalBlocks,
      total: totalBlocks,
      label: '正在封装 .pdf 文件…',
    });

    const blob = doc.output('blob');
    const fileName = `${buildPaperFileName(opts)}.pdf`;
    const file =
      typeof File !== 'undefined'
        ? new File([blob], fileName, { type: 'application/pdf', lastModified: Date.now() })
        : null;

    return {
      fileName,
      blob,
      file,
      pageCount: totalPages,
      sizeBytes: blob.size,
    };
  } finally {
    host.remove();
  }
}

/** 直接下载任意二进制文件到本地（Android APK 自动落盘至 Download/西域刷题/，其余端走浏览器下载） */
export function downloadBlobFile(blob: Blob, fileName: string): void {
  const hasAndroidBridge = getAndroidFileBridge() !== null;
  void saveBlobLocally(blob, fileName, blob.type || undefined).then((res) => {
    if (!hasAndroidBridge) return;
    const { showToast } = useAppStore.getState();
    if (res.ok) {
      showToast(`已保存至手机本地：${res.displayPath}`, 'success');
    } else {
      showToast(`保存失败：${res.error || '请重试'}`, 'error');
    }
  });
}

/** 判断当前浏览器是否支持通过原生系统分享面板共享 .pdf 文件 */
export function canNativeSharePdf(pdf: GeneratedPdfResult): boolean {
  if (
    typeof navigator === 'undefined' ||
    typeof navigator.share !== 'function' ||
    !pdf.file
  ) {
    return false;
  }
  if (typeof navigator.canShare !== 'function') {
    return true;
  }
  try {
    return navigator.canShare({ files: [pdf.file] });
  } catch {
    return false;
  }
}

/**
 * 调起系统原生文件分享面板保存 .pdf（iPadOS 可一键选 Google Drive / 存储到“文件” / GoodNotes）
 * 仅传入 `{ files: [pdf.file] }`，避免 iPadOS 共享扩展因同时附带文本而隐藏 PDF 目标应用。
 */
export async function sharePdfFile(
  pdf: GeneratedPdfResult,
): Promise<'shared' | 'not_allowed' | 'unsupported' | 'cancelled'> {
  if (!canNativeSharePdf(pdf) || !pdf.file) {
    return 'unsupported';
  }
  try {
    await navigator.share({ files: [pdf.file] });
    return 'shared';
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') return 'cancelled';
      if (err.name === 'NotAllowedError') return 'not_allowed';
    }
    return 'unsupported';
  }
}

/**
 * 打开离线 PDF 直接导出弹窗（自动生成真 .pdf 文件并直接下载或保存到 Google Drive / 文件 / GoodNotes）
 * 保留 openOfflinePrintPaper 名称以兼容全项目调用入口，同时导出 exportPaperAsPdf 别名。
 */
export function openOfflinePrintPaper(opts: PrintablePaperOptions): boolean {
  const store = useAppStore.getState();
  store.setPrintBlockedHint(false);
  store.setPrintPaperOptions(opts);
  return true;
}

export const exportPaperAsPdf = openOfflinePrintPaper;

/** 导出独立离线 HTML 试卷文件（延迟释放 Blob URL，避免 iPadOS Safari/PWA 下载中断） */
export function downloadStandaloneHtmlPaper(opts: PrintablePaperOptions): void {
  const html = buildOfflinePrintableHtml(opts);
  const fileName = buildPaperFileName(opts);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  downloadBlobFile(blob, `${fileName}.html`);
}

/** 优先调起系统原生文件分享（适配 iPadOS Standalone PWA 存到文件 / Google Drive），不支持时降级下载 HTML */
export async function shareOrDownloadHtmlPaper(
  opts: PrintablePaperOptions,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const html = buildOfflinePrintableHtml(opts);
  const fileName = `${buildPaperFileName(opts)}.html`;

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File !== 'undefined') {
    try {
      const file = new File([html], fileName, { type: 'text/html;charset=utf-8' });
      const shareData: ShareData = {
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
