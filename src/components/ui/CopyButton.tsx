import { useEffect, useRef, useState, type MouseEventHandler } from 'react';

export interface CopyButtonProps {
  /** 待复制的文本，或返回文本的同步/异步函数 */
  text: string | (() => string | Promise<string>);
  /** 默认态按钮文案 */
  label?: string;
  /** 复制成功态按钮文案 */
  copiedLabel?: string;
  /** 附加样式类 */
  className?: string;
  /** 复制成功回调 */
  onCopied?: () => void;
  /** 复制彻底失败回调 */
  onError?: (err: unknown) => void;
  /** 可选禁用态 */
  disabled?: boolean;
  /** 可选原生 title 提示 */
  title?: string;
  /** 可选无障碍标签 */
  'aria-label'?: string;
  /** 可选按压前回调（如划词浮条保留选区） */
  onMouseDown?: MouseEventHandler<HTMLButtonElement>;
}

type CopyStatus = 'idle' | 'copied' | 'error';

const RESET_DELAY_MS = 1600;
const ERROR_RESET_DELAY_MS = 2000;

/** 隐藏 textarea + execCommand('copy') 兜底复制 */
function fallbackCopyWithTextarea(value: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false;
  const prevActive =
    document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const textarea = document.createElement('textarea');
  textarea.value = value;
  textarea.setAttribute('readonly', '');
  textarea.setAttribute('aria-hidden', 'true');
  textarea.style.cssText =
    'position:fixed;top:0;left:-9999px;width:2em;height:2em;padding:0;border:none;outline:none;box-shadow:none;background:transparent;opacity:0;';
  document.body.appendChild(textarea);

  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, value.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    textarea.remove();
    prevActive?.focus?.({ preventScroll: true });
  }
}

/**
 * 轻量微交互复制按钮（源自 UI Moments copy-morph）：
 * - 图标区与文字区使用 grid + col-start-1 row-start-1 叠放，避免状态切换抖动
 * - 优先使用 navigator.clipboard.writeText，失败时自动降级 textarea + execCommand('copy')
 */
export function CopyButton({
  text,
  label = '复制',
  copiedLabel = '已复制',
  className = '',
  onCopied,
  onError,
  disabled = false,
  title,
  'aria-label': ariaLabel,
  onMouseDown,
}: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const scheduleReset = (delay: number) => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      if (mountedRef.current) {
        setStatus('idle');
      }
      timerRef.current = null;
    }, delay);
  };

  const handleClick = async () => {
    if (disabled || busy) return;
    setBusy(true);

    try {
      const raw = typeof text === 'function' ? text() : text;
      const value = typeof raw === 'string' ? raw : await raw;

      let copiedOk = false;
      let lastError: unknown = null;

      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(value);
          copiedOk = true;
        } catch (err) {
          lastError = err;
        }
      }

      if (!copiedOk) {
        try {
          copiedOk = fallbackCopyWithTextarea(value);
          if (!copiedOk && !lastError) {
            lastError = new Error('剪贴板写入失败，请手动复制');
          }
        } catch (err) {
          lastError = err;
          copiedOk = false;
        }
      }

      if (!mountedRef.current) return;

      if (copiedOk) {
        setStatus('copied');
        onCopied?.();
        scheduleReset(RESET_DELAY_MS);
      } else {
        setStatus('error');
        onError?.(lastError ?? new Error('剪贴板写入失败'));
        scheduleReset(ERROR_RESET_DELAY_MS);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStatus('error');
      onError?.(err);
      scheduleReset(ERROR_RESET_DELAY_MS);
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const isCopied = status === 'copied';
  const isError = status === 'error';
  const hasLabel = Boolean(label || copiedLabel);

  const stateClasses = isCopied
    ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
    : isError
      ? 'border-rose-300 bg-rose-50 text-rose-700'
      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900';

  const resolvedAriaLabel =
    ariaLabel ?? (isCopied ? copiedLabel : isError ? '复制失败，请手动复制' : label || '复制');

  return (
    <button
      type="button"
      disabled={disabled || busy}
      onMouseDown={onMouseDown}
      onClick={handleClick}
      title={isError ? '复制失败，请尝试手动复制' : title}
      aria-label={resolvedAriaLabel}
      data-copied={isCopied ? 'true' : 'false'}
      data-status={status}
      className={`ui-motion-control inline-flex min-h-10 min-w-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${stateClasses} ${className}`}
    >
      {/* 图标叠放区：grid + col-start-1 row-start-1 */}
      <span className="grid shrink-0 place-items-center" aria-hidden="true">
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`copy-morph-clip col-start-1 row-start-1 h-4 w-4 ${
            isCopied ? 'scale-40 opacity-0' : 'scale-100 opacity-100'
          }`}
        >
          <rect x="6.5" y="6.5" width="10" height="10" rx="2.5" />
          <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
        </svg>

        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.9}
          strokeLinecap="round"
          strokeLinejoin="round"
          data-copied={isCopied ? 'true' : 'false'}
          className={`copy-morph-check col-start-1 row-start-1 h-4 w-4 ${
            isCopied ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <path d="M4.5 10.5l3.5 3.5 7.5-8" />
        </svg>
      </span>

      {/* 文字叠放区：grid + col-start-1 row-start-1 + overflow-hidden */}
      {hasLabel && (
        <span className="grid overflow-hidden text-left leading-tight">
          <span
            className={`copy-morph-text col-start-1 row-start-1 whitespace-nowrap ${
              isCopied ? 'translate-y-[-110%] opacity-0' : 'translate-y-0 opacity-100'
            }`}
          >
            {isError ? '复制失败' : label}
          </span>
          <span
            aria-hidden={!isCopied}
            className={`copy-morph-text col-start-1 row-start-1 whitespace-nowrap ${
              isCopied ? 'translate-y-0 opacity-100' : 'translate-y-[110%] opacity-0'
            }`}
          >
            {copiedLabel}
          </span>
        </span>
      )}

      {/* 无障碍实时状态播报 */}
      <span className="sr-only" aria-live="polite">
        {isCopied ? copiedLabel : isError ? '复制失败，请手动复制' : ''}
      </span>
    </button>
  );
}
