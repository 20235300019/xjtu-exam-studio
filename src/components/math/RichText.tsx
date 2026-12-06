import { useMemo } from 'react';
import { renderRichTextToHtml } from '@/core/rich-text';

interface RichTextProps {
  text: string;
  className?: string;
  markdown?: boolean;
}

/** 同步渲染 Markdown 代码块 + 本地 KaTeX 数学公式，支持离线零闪烁渲染 */
export function RichText({ text, className = '', markdown = false }: RichTextProps) {
  const html = useMemo(() => renderRichTextToHtml(text, { markdown }), [text, markdown]);
  return (
    <div
      className={`leading-relaxed break-words ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
