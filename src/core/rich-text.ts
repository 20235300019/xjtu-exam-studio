import katex from 'katex';

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface RenderRichTextOptions {
  /** 开启轻量 Markdown 块级排版（标题、列表、引用、分隔线），默认 false 保持既有题干/解析渲染一致 */
  markdown?: boolean;
}

/** 将已转义并处理完公式占位符与 **bold** 的文本按 Markdown 行规则排版 */
function renderMarkdownLines(escapedText: string): string {
  const lines = escapedText.split(/\r?\n/);
  const out: string[] = [];
  let i = 0;

  const isBlockStart = (line: string): boolean => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    if (/^#{1,4}\s+/.test(trimmed)) return true;
    if (/^-{3,}$/.test(trimmed)) return true;
    if (/^&gt;\s?/.test(trimmed)) return true;
    if (/^[-*]\s+/.test(trimmed)) return true;
    if (/^\d+\.\s+/.test(trimmed)) return true;
    if (/^@@CB_\d+@@$/.test(trimmed)) return true;
    if (/^@@TB_\d+@@$/.test(trimmed)) return true;
    return false;
  };

  while (i < lines.length) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    if (/^@@(?:CB|TB)_\d+@@$/.test(trimmed)) {
      out.push(trimmed);
      i++;
      continue;
    }

    if (/^-{3,}$/.test(trimmed)) {
      out.push('<hr class="my-3 border-slate-200"/>');
      i++;
      continue;
    }

    const h4 = trimmed.match(/^####\s+(.+)$/);
    if (h4) {
      out.push(`<h5 class="mt-2.5 mb-1 text-xs font-bold text-slate-900">${h4[1]}</h5>`);
      i++;
      continue;
    }
    const h3 = trimmed.match(/^###\s+(.+)$/);
    if (h3) {
      out.push(`<h4 class="mt-3 mb-1 text-sm font-bold text-slate-900">${h3[1]}</h4>`);
      i++;
      continue;
    }
    const h2 = trimmed.match(/^##\s+(.+)$/);
    if (h2) {
      out.push(
        `<h3 class="mt-3.5 mb-1.5 border-b border-slate-100 pb-1 text-sm font-bold text-slate-900">${h2[1]}</h3>`,
      );
      i++;
      continue;
    }
    const h1 = trimmed.match(/^#\s+(.+)$/);
    if (h1) {
      out.push(`<h2 class="mt-3.5 mb-1.5 text-base font-bold text-slate-900">${h1[1]}</h2>`);
      i++;
      continue;
    }

    // 合并连续引用行
    if (/^&gt;\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^&gt;\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^&gt;\s?/, ''));
        i++;
      }
      out.push(
        `<blockquote class="my-1.5 border-l-2 border-blue-300 bg-blue-50/50 px-3 py-1.5 text-slate-700">${quoteLines.join('<br/>')}</blockquote>`,
      );
      continue;
    }

    // 合并连续无序列表
    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${lines[i].trim().replace(/^[-*]\s+/, '')}</li>`);
        i++;
      }
      out.push(`<ul class="my-1.5 list-disc space-y-1 pl-5">${items.join('')}</ul>`);
      continue;
    }

    // 合并连续有序列表
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${lines[i].trim().replace(/^\d+\.\s+/, '')}</li>`);
        i++;
      }
      out.push(`<ol class="my-1.5 list-decimal space-y-1 pl-5">${items.join('')}</ol>`);
      continue;
    }

    // 合并普通正文段落行
    const paraLines: string[] = [];
    while (i < lines.length && !isBlockStart(lines[i])) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      out.push(`<p class="my-1">${paraLines.join('<br/>')}</p>`);
    }
  }

  return out.join('');
}

function splitTableRowCells(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRowCells(trimmed);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{2,}:?$/.test(cell));
}

function parseTableAlignments(separatorLine: string): Array<'left' | 'center' | 'right'> {
  return splitTableRowCells(separatorLine).map((cell) => {
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) return 'center';
    if (endsColon) return 'right';
    return 'left';
  });
}

function extractMarkdownTables(escapedText: string): {
  text: string;
  tableBlocks: string[];
} {
  const lines = escapedText.split(/\r?\n/);
  const outLines: string[] = [];
  const tableBlocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const headerLine = lines[i];
    const nextLine = i + 1 < lines.length ? lines[i + 1] : '';

    if (
      headerLine.includes('|') &&
      isMarkdownTableSeparator(nextLine)
    ) {
      const headers = splitTableRowCells(headerLine);
      const alignments = parseTableAlignments(nextLine);
      const bodyRows: string[][] = [];
      let j = i + 2;
      while (j < lines.length) {
        const rowLine = lines[j].trim();
        if (!rowLine || !rowLine.includes('|') || /^@@(?:CB|MB)_\d+@@$/.test(rowLine)) {
          break;
        }
        bodyRows.push(splitTableRowCells(rowLine));
        j++;
      }

      const colCount = Math.max(headers.length, alignments.length);
      const alignClass = (colIdx: number) => {
        const align = alignments[colIdx] ?? 'left';
        if (align === 'center') return 'text-center';
        if (align === 'right') return 'text-right';
        return 'text-left';
      };

      const thHtml = Array.from({ length: colCount }, (_, idx) => {
        const content = headers[idx] ?? '';
        return `<th class="border-b border-r border-slate-200 px-3 py-2 font-semibold last:border-r-0 dark:border-slate-700 ${alignClass(idx)}">${content}</th>`;
      }).join('');

      const tbodyHtml =
        bodyRows.length > 0
          ? bodyRows
              .map((row) => {
                const tds = Array.from({ length: colCount }, (_, idx) => {
                  const content = row[idx] ?? '';
                  return `<td class="border-r border-slate-200 px-3 py-2 last:border-r-0 dark:border-slate-700/80 ${alignClass(idx)}">${content}</td>`;
                }).join('');
                return `<tr class="even:bg-slate-50/50 dark:even:bg-slate-800/30">${tds}</tr>`;
              })
              .join('')
          : '';

      const tableHtml = [
        '<div class="my-2.5 max-w-full overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-700/80">',
        '<table class="min-w-full border-collapse text-xs sm:text-sm">',
        `<thead class="bg-slate-100/85 text-slate-800 dark:bg-slate-800/90 dark:text-slate-100"><tr>${thHtml}</tr></thead>`,
        tbodyHtml
          ? `<tbody class="divide-y divide-slate-200 bg-white text-slate-700 dark:divide-slate-700/80 dark:bg-slate-900/60 dark:text-slate-200">${tbodyHtml}</tbody>`
          : '',
        '</table>',
        '</div>',
      ].join('');

      const tbIdx = tableBlocks.length;
      tableBlocks.push(tableHtml);
      outLines.push(`@@TB_${tbIdx}@@`);
      i = j;
      continue;
    }

    outLines.push(headerLine);
    i++;
  }

  return { text: outLines.join('\n'), tableBlocks };
}

/**
 * 同步渲染 题目/解析 富文本：围栏代码块 + 行内代码 + KaTeX 块级/行内公式 + Markdown 表格 + 轻量加粗与换行（可选 Markdown 块级排版）
 * 纯函数实现，既可用于浏览器实时渲染，也可直接用于离线 A4 打印视图零闪烁渲染。
 */
export function renderRichTextToHtml(text: string, options?: RenderRichTextOptions): string {
  if (!text) return '';
  let s = String(text);

  // 1. 提取围栏代码块 ```lang ... ```
  const codeBlocks: string[] = [];
  s = s.replace(/```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g, (_, lang: string, code: string) => {
    const idx = codeBlocks.length;
    const langTag = lang
      ? `<div class="px-3 py-1 text-[11px] font-mono font-semibold uppercase tracking-wider bg-slate-200/80 text-slate-600">${escapeHtml(lang)}</div>`
      : '';
    codeBlocks.push(
      `<div class="my-2 max-w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">${langTag}<pre class="max-w-full overflow-x-auto p-3 text-xs leading-relaxed font-mono text-slate-800"><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre></div>`,
    );
    return `@@CB_${idx}@@`;
  });

  // 2. 提取行内代码 `code`
  const inlineCodes: string[] = [];
  s = s.replace(/`([^`\n]+)`/g, (_, code: string) => {
    const idx = inlineCodes.length;
    inlineCodes.push(
      `<code class="rounded bg-slate-100 border border-slate-200 px-1.5 py-0.5 text-[0.88em] font-mono text-slate-800">${escapeHtml(code)}</code>`,
    );
    return `@@IC_${idx}@@`;
  });

  // 3. 同步渲染 KaTeX 公式（块级 $$...$$ 与 \[...\]，行内 $...$ 与 \(...\)）
  const mathBlocks: string[] = [];
  const renderMath = (expr: string, displayMode: boolean): string => {
    try {
      return katex.renderToString(expr.trim(), {
        displayMode,
        throwOnError: false,
        strict: false,
      });
    } catch {
      return escapeHtml(displayMode ? `$$${expr}$$` : `$${expr}$`);
    }
  };

  s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr: string) => {
    const idx = mathBlocks.length;
    mathBlocks.push(`<div class="my-2 max-w-full overflow-x-auto text-center">${renderMath(expr, true)}</div>`);
    return `@@MB_${idx}@@`;
  });

  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => {
    const idx = mathBlocks.length;
    mathBlocks.push(`<div class="my-2 max-w-full overflow-x-auto text-center">${renderMath(expr, true)}</div>`);
    return `@@MB_${idx}@@`;
  });

  s = s.replace(/\$([^\n$]+?)\$/g, (_, expr: string) => {
    const idx = mathBlocks.length;
    mathBlocks.push(renderMath(expr, false));
    return `@@MB_${idx}@@`;
  });

  s = s.replace(/\\\(([^\n]+?)\\\)/g, (_, expr: string) => {
    const idx = mathBlocks.length;
    mathBlocks.push(renderMath(expr, false));
    return `@@MB_${idx}@@`;
  });

  // 3.5 提取 Markdown 图片 ![alt](src)
  const imageBlocks: string[] = [];
  s = s.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_, alt: string, rawSrc: string) => {
    const trimmedSrc = rawSrc.trim().replace(/^<|>$/g, '');
    if (!trimmedSrc) return _;
    const idx = imageBlocks.length;
    const isExternal = /^(?:https?:|data:|blob:|\/\/)/i.test(trimmedSrc);
    if (isExternal) {
      imageBlocks.push(
        `<span class="course-asset-wrap my-2 block"><img src="${escapeHtml(trimmedSrc)}" alt="${escapeHtml(alt)}" class="course-asset-img max-h-80 max-w-full cursor-zoom-in rounded-xl border border-slate-200 bg-white object-contain shadow-xs dark:border-slate-700" loading="lazy" /></span>`,
      );
    } else {
      const normalized = trimmedSrc
        .replace(/\\/g, '/')
        .replace(/^(?:\.\/)+/, '')
        .replace(/^\/+/, '')
        .replace(/\/{2,}/g, '/');
      imageBlocks.push(
        `<span class="course-asset-wrap my-2 block"><img data-course-asset-src="${escapeHtml(normalized)}" alt="${escapeHtml(alt)}" class="course-asset-img max-h-80 max-w-full cursor-zoom-in rounded-xl border border-slate-200 bg-white object-contain shadow-xs dark:border-slate-700" style="display:none;" /></span>`,
      );
    }
    return `@@IMG_${idx}@@`;
  });

  // 4. 转义正文并处理加粗、Markdown 表格与换行（或 Markdown 块级排版）
  s = escapeHtml(s).replace(
    /\*\*([^*\n]+)\*\*/g,
    '<strong class="font-semibold text-slate-900 dark:text-slate-100">$1</strong>',
  );

  const { text: textWithTables, tableBlocks } = extractMarkdownTables(s);
  s = textWithTables;

  if (options?.markdown) {
    s = renderMarkdownLines(s);
  } else {
    s = s.replace(/\r?\n/g, '<br/>');
  }

  // 5. 还原占位符
  s = s.replace(/(?:<br\/>)?@@TB_(\d+)@@(?:<br\/>)?/g, (_, idx) => tableBlocks[Number(idx)] ?? '');
  s = s.replace(/@@IMG_(\d+)@@/g, (_, idx) => imageBlocks[Number(idx)] ?? '');
  s = s.replace(/@@MB_(\d+)@@/g, (_, idx) => mathBlocks[Number(idx)] ?? '');
  s = s.replace(/@@IC_(\d+)@@/g, (_, idx) => inlineCodes[Number(idx)] ?? '');
  s = s.replace(/(?:<br\/>)?@@CB_(\d+)@@(?:<br\/>)?/g, (_, idx) => codeBlocks[Number(idx)] ?? '');

  return s;
}

/**
 * 基础 KaTeX 语法防呆检查：
 * - 禁止未加载 mhchem 扩展的 \ce{...} 语法
 * - 检查 $$...$$ 与 $...$ 定界符是否成对闭合（忽略 \$ 转义）
 */
export function validateBasicKatexSyntax(text: string): string[] {
  const issues: string[] = [];
  if (!text) return issues;

  // 忽略代码块与行内代码中的符号
  const stripped = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/\\\$/g, ' ');

  if (/\\ce\s*\{/.test(stripped)) {
    issues.push('检测到 \\ce{} 语法（KaTeX 默认未启用 mhchem，请改用 \\mathrm{}、\\rightarrow 等标准 LaTeX）');
  }

  // 先成对剥离 $$...$$，再检查是否残留孤立的 $$ 或奇数个 $
  const withoutDisplay = stripped.replace(/\$\$[\s\S]*?\$\$/g, ' ');
  if (withoutDisplay.includes('$$')) {
    issues.push('检测到未闭合的 $$ 块级公式定界符');
    return issues;
  }

  const singleDollarCount = (withoutDisplay.match(/\$/g) ?? []).length;
  if (singleDollarCount % 2 !== 0) {
    issues.push('检测到未闭合的 $ 行内公式定界符');
  }

  return issues;
}
