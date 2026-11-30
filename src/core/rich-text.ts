import katex from 'katex';

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * 同步渲染 题目/解析 富文本：围栏代码块 + 行内代码 + KaTeX 块级/行内公式 + 轻量加粗与换行
 * 纯函数实现，既可用于浏览器实时渲染，也可直接用于离线 A4 打印视图零闪烁渲染。
 */
export function renderRichTextToHtml(text: string): string {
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
      `<div class="my-2 overflow-hidden rounded-lg border border-slate-200 bg-slate-50">${langTag}<pre class="overflow-x-auto p-3 text-xs leading-relaxed font-mono text-slate-800"><code>${escapeHtml(code.replace(/\n$/, ''))}</code></pre></div>`,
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
    mathBlocks.push(`<div class="my-2 overflow-x-auto text-center">${renderMath(expr, true)}</div>`);
    return `@@MB_${idx}@@`;
  });

  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, expr: string) => {
    const idx = mathBlocks.length;
    mathBlocks.push(`<div class="my-2 overflow-x-auto text-center">${renderMath(expr, true)}</div>`);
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

  // 4. 转义正文并处理加粗与换行
  s = escapeHtml(s)
    .replace(/\*\*([^*\n]+)\*\*/g, '<strong class="font-semibold text-slate-900">$1</strong>')
    .replace(/\r?\n/g, '<br/>');

  // 5. 还原占位符
  s = s.replace(/@@MB_(\d+)@@/g, (_, idx) => mathBlocks[Number(idx)] ?? '');
  s = s.replace(/@@IC_(\d+)@@/g, (_, idx) => inlineCodes[Number(idx)] ?? '');
  s = s.replace(/(?:<br\/>)?@@CB_(\d+)@@(?:<br\/>)?/g, (_, idx) => codeBlocks[Number(idx)] ?? '');

  return s;
}
