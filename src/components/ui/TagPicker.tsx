import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';

export interface TagPickerProps {
  /** 候选标签列表 */
  options: string[];
  /** 当前已选标签 */
  selected: string[];
  /** 标签变更回调 */
  onChange: (next: string[]) => void;
  /** 输入提示文案 */
  placeholder?: string;
  /** 是否允许回车新建自定义标签（默认 false） */
  allowCustom?: boolean;
  /** iPad 端支持折叠/展开单行紧凑模式 */
  collapsible?: boolean;
  /** 附加容器样式类 */
  className?: string;
}

/**
 * 轻量多选标签筛选器（Fluent TagPicker 交互形态 + 纯 CSS 胶囊弹性动效）：
 * - 已选胶囊新增时带 --spring 弹性弹出（@keyframes chip-in）
 * - 支持键盘 ArrowUp / ArrowDown / Enter / Escape / Backspace 与点击外部关闭
 * - 支持 iPad 触屏 >= 40px 点击热区与单行折叠态
 */
export function TagPicker({
  options,
  selected,
  onChange,
  placeholder = '筛选标签...',
  allowCustom = false,
  collapsible = false,
  className = '',
}: TagPickerProps) {
  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [collapsed, setCollapsed] = useState(Boolean(collapsible));

  useEffect(() => {
    if (!collapsible) {
      setCollapsed(false);
    }
  }, [collapsible]);

  // 点击外部关闭候选下拉
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [open]);

  const trimmedQuery = query.trim();

  const filteredOptions = useMemo(() => {
    const selectedSet = new Set(selected);
    const kw = trimmedQuery.toLowerCase();
    return options.filter((opt) => {
      if (selectedSet.has(opt)) return false;
      if (!kw) return true;
      return opt.toLowerCase().includes(kw);
    });
  }, [options, selected, trimmedQuery]);

  const canAddCustom = useMemo(() => {
    if (!allowCustom || !trimmedQuery) return false;
    if (selected.includes(trimmedQuery)) return false;
    return !filteredOptions.some((opt) => opt === trimmedQuery);
  }, [allowCustom, trimmedQuery, selected, filteredOptions]);

  const dropdownItems = useMemo(() => {
    const items: Array<{ type: 'option' | 'custom'; value: string; label: string }> =
      filteredOptions.map((value) => ({
        type: 'option',
        value,
        label: value,
      }));
    if (canAddCustom) {
      items.push({
        type: 'custom',
        value: trimmedQuery,
        label: `新建标签「${trimmedQuery}」`,
      });
    }
    return items;
  }, [filteredOptions, canAddCustom, trimmedQuery]);

  useEffect(() => {
    setActiveIndex(dropdownItems.length > 0 ? 0 : -1);
  }, [trimmedQuery, dropdownItems.length]);

  const addTag = (tag: string) => {
    const clean = tag.trim();
    if (!clean || selected.includes(clean)) return;
    onChange([...selected, clean]);
    setQuery('');
    setOpen(true);
    inputRef.current?.focus();
  };

  const removeTag = (tag: string) => {
    onChange(selected.filter((item) => item !== tag));
    inputRef.current?.focus();
  };

  const handleClear = () => {
    onChange([]);
    setQuery('');
    if (!collapsed) {
      inputRef.current?.focus();
    }
  };

  const handleExpand = () => {
    setCollapsed(false);
    setOpen(true);
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (dropdownItems.length > 0) {
        setActiveIndex((prev) => (prev + 1) % dropdownItems.length);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        return;
      }
      if (dropdownItems.length > 0) {
        setActiveIndex((prev) => (prev - 1 + dropdownItems.length) % dropdownItems.length);
      }
      return;
    }

    if (e.key === 'Enter') {
      if (open && activeIndex >= 0 && activeIndex < dropdownItems.length) {
        e.preventDefault();
        addTag(dropdownItems[activeIndex].value);
        return;
      }
      if (allowCustom && trimmedQuery && !selected.includes(trimmedQuery)) {
        e.preventDefault();
        addTag(trimmedQuery);
      }
      return;
    }

    if (e.key === 'Escape') {
      if (open) {
        e.preventDefault();
        setOpen(false);
      } else if (collapsible) {
        setCollapsed(true);
      }
      return;
    }

    if (e.key === 'Backspace' && query === '' && selected.length > 0) {
      e.preventDefault();
      onChange(selected.slice(0, -1));
    }
  };

  // 折叠态：单行紧凑栏（iPad 竖屏友好，不挤压下方阅读区）
  if (collapsible && collapsed) {
    return (
      <div
        ref={rootRef}
        className={`flex min-h-10 items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-3 py-1 shadow-2xs ${className}`}
      >
        <button
          type="button"
          onClick={handleExpand}
          aria-expanded="false"
          className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
        >
          <svg
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.7}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-slate-400"
          >
            <path d="M3.5 5h13l-5 6.2v4.3l-3 1.5v-5.8z" />
          </svg>
          {selected.length === 0 ? (
            <span className="truncate text-xs text-slate-500">{placeholder}</span>
          ) : (
            <span className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap">
              {selected.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex shrink-0 items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700"
                >
                  {tag}
                </span>
              ))}
            </span>
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          {selected.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              className="inline-flex min-h-10 cursor-pointer items-center rounded-xl px-2.5 text-xs font-semibold text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
            >
              清空
            </button>
          )}
          <button
            type="button"
            onClick={handleExpand}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-blue-600 transition hover:bg-blue-50"
          >
            <span>{selected.length > 0 ? `筛选 (${selected.length})` : '展开筛选'}</span>
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth={1.8}
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-3.5 w-3.5"
            >
              <path d="M5.5 7.5L10 12l4.5-4.5" />
            </svg>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      {/* 聚焦高亮圆角输入盒 */}
      <div
        onClick={() => {
          setOpen(true);
          inputRef.current?.focus();
        }}
        className={`ui-motion-control flex min-h-11 flex-wrap items-center gap-1.5 rounded-2xl border px-3 py-1.5 transition ${
          open
            ? 'border-blue-500 bg-white ring-2 ring-blue-500/20'
            : 'border-slate-200 bg-white hover:border-slate-300 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20'
        }`}
      >
        <svg
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.7}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-slate-400"
        >
          <path d="M3.5 5h13l-5 6.2v4.3l-3 1.5v-5.8z" />
        </svg>

        {selected.map((tag) => (
          <span
            key={tag}
            className="tag-chip-in inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 py-1 pr-1.5 pl-2.5 text-xs font-semibold text-blue-800"
          >
            <span className="max-w-44 truncate">{tag}</span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                removeTag(tag);
              }}
              aria-label={`移除标签 ${tag}`}
              title={`移除 ${tag}`}
              className="relative inline-flex h-5 w-5 cursor-pointer items-center justify-center rounded-full text-blue-600 transition hover:bg-blue-200/70 hover:text-blue-900 before:absolute before:-inset-2.5"
            >
              <span aria-hidden="true" className="text-sm leading-none">
                ×
              </span>
            </button>
          </span>
        ))}

        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={selected.length === 0 ? placeholder : '继续添加标签...'}
          className="min-h-8 min-w-28 flex-1 bg-transparent py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none"
        />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          {selected.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleClear();
              }}
              className="inline-flex min-h-10 cursor-pointer items-center rounded-xl px-2.5 text-xs font-semibold text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"
            >
              清空
            </button>
          )}
          {collapsible && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                setCollapsed(true);
              }}
              className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-xl px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
            >
              <span>收起</span>
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className="h-3.5 w-3.5 rotate-180"
              >
                <path d="M5.5 7.5L10 12l4.5-4.5" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* 候选下拉列表 */}
      {open && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-2xl border border-slate-200 bg-white p-1.5 shadow-lg shadow-slate-900/10"
        >
          {dropdownItems.length === 0 ? (
            <li
              role="option"
              aria-disabled="true"
              aria-selected="false"
              className="flex min-h-10 select-none items-center px-3 text-xs text-slate-400"
            >
              无匹配标签
            </li>
          ) : (
            dropdownItems.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <li key={`${item.type}-${item.value}`} role="none">
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onMouseDown={(e) => e.preventDefault()}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => addTag(item.value)}
                    className={`flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                      active
                        ? 'bg-blue-50 font-semibold text-blue-700'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="truncate">{item.label}</span>
                    {item.type === 'custom' && (
                      <span className="shrink-0 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-700">
                        回车创建
                      </span>
                    )}
                  </button>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
