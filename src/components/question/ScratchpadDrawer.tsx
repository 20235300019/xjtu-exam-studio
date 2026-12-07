import { useEffect, useRef, useState } from 'react';
import { Download, Eraser, Grid3X3, PenTool, RotateCcw, Trash2 } from 'lucide-react';
import { downloadBlobFile } from '@/services/pdf-exporter';

interface StrokePoint {
  x: number;
  y: number;
  p: number;
}

interface Stroke {
  color: string;
  width: number;
  isEraser: boolean;
  points: StrokePoint[];
}

const PEN_COLORS = [
  { id: 'slate', value: '#0f172a', label: '深黑' },
  { id: 'blue', value: '#1d4ed8', label: '钢笔蓝' },
  { id: 'red', value: '#dc2626', label: '批注红' },
  { id: 'green', value: '#059669', label: '标记绿' },
];

/** 按题目 ID 暂存草稿笔画，收起再展开或切换后不丢失演算过程 */
const scratchpadCache = new Map<string, Stroke[]>();

function drawSegment(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  prev: StrokePoint,
  curr: StrokePoint,
) {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalCompositeOperation = stroke.isEraser ? 'destination-out' : 'source-over';
  ctx.strokeStyle = stroke.color;
  const pressure = Math.max(0.35, Math.min(1.6, curr.p * 1.4));
  ctx.lineWidth = stroke.isEraser ? stroke.width * 5 : stroke.width * pressure;
  ctx.beginPath();
  ctx.moveTo(prev.x, prev.y);
  ctx.lineTo(curr.x, curr.y);
  ctx.stroke();
  ctx.restore();
}

interface ScratchpadDrawerProps {
  questionId: string;
}

/**
 * 轻量 Apple Pencil / 触控笔 / 鼠标草稿板
 * - 增量绘制新线段（O(1) 渲染，写满整页依然跟手）
 * - 按 questionId 自动保留笔迹，收起草稿板不丢失
 * - 支持压感、「仅手写笔防掌压误触」模式与本地导出 PNG 图片
 */
export function ScratchpadDrawer({ questionId }: ScratchpadDrawerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<Stroke[]>(scratchpadCache.get(questionId) ?? []);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const activePointerIdRef = useRef<number | null>(null);

  const [color, setColor] = useState('#0f172a');
  const [isEraser, setIsEraser] = useState(false);
  const [penOnly, setPenOnly] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [strokeCount, setStrokeCount] = useState(() => (scratchpadCache.get(questionId) ?? []).length);

  const syncCache = () => {
    scratchpadCache.set(questionId, strokesRef.current);
    setStrokeCount(strokesRef.current.length);
  };

  const redrawAll = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);

    for (const stroke of strokesRef.current) {
      for (let i = 1; i < stroke.points.length; i++) {
        drawSegment(ctx, stroke, stroke.points[i - 1], stroke.points[i]);
      }
    }
  };

  useEffect(() => {
    strokesRef.current = scratchpadCache.get(questionId) ?? [];
    setStrokeCount(strokesRef.current.length);

    const canvas = canvasRef.current;
    if (!canvas) return;

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      redrawAll();
    };

    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [questionId]);

  const getLocalPoint = (e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      p: e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.65,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (penOnly && e.pointerType === 'touch') return;
    // 锁定首个活动触控/笔指针 ID，防止手掌搭屏第二触点打断或拉飞线
    if (activePointerIdRef.current !== null) return;
    activePointerIdRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getLocalPoint(e);
    const nextPt = { ...pt, x: pt.x + 0.1 };
    const stroke: Stroke = {
      color,
      width: 2.2,
      isEraser,
      points: [pt, nextPt],
    };
    activeStrokeRef.current = stroke;
    strokesRef.current = [...strokesRef.current, stroke];
    syncCache();

    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSegment(ctx, stroke, pt, nextPt);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const stroke = activeStrokeRef.current;
    if (!stroke) return;
    const prev = stroke.points[stroke.points.length - 1];
    const curr = getLocalPoint(e);
    stroke.points.push(curr);

    // 增量仅画最新一段线，大幅降低 iPad 手写延迟
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx && prev) {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawSegment(ctx, stroke, prev, curr);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    activeStrokeRef.current = null;
  };

  const handleUndo = () => {
    strokesRef.current = strokesRef.current.slice(0, -1);
    syncCache();
    redrawAll();
  };

  const handleClear = () => {
    strokesRef.current = [];
    syncCache();
    redrawAll();
  };

  const handleExportImage = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas, 0, 0);

    const fileName = `${questionId}-scratchpad.png`;
    if (typeof out.toBlob === 'function') {
      out.toBlob((blob) => {
        if (blob) {
          downloadBlobFile(blob, fileName);
          return;
        }
        const dataUrl = out.toDataURL('image/png');
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, 'image/png');
      return;
    }

    const dataUrl = out.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  return (
    <div className="no-print mt-3 overflow-hidden rounded-xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
            <PenTool className="h-3.5 w-3.5 text-blue-600" />
            演算草稿纸
          </span>
          <div className="flex items-center gap-1">
            {PEN_COLORS.map((c) => (
              <button
                key={c.id}
                type="button"
                title={c.label}
                onClick={() => {
                  setColor(c.value);
                  setIsEraser(false);
                }}
                className={`h-5 w-5 rounded-full border-2 transition ${
                  !isEraser && color === c.value ? 'scale-110 border-blue-500' : 'border-white'
                }`}
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setIsEraser((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium transition ${
              isEraser
                ? 'bg-blue-600 text-white'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-100'
            }`}
          >
            <Eraser className="h-3.5 w-3.5" />
            橡皮
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleExportImage}
            title="导出草稿为 PNG 图片"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            导出图片
          </button>
          <button
            type="button"
            onClick={() => setPenOnly((v) => !v)}
            title="开启后仅响应 Apple Pencil / 鼠标，防止手掌误触"
            className={`rounded-lg border px-2 py-1 font-medium transition ${
              penOnly
                ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-600'
            }`}
          >
            {penOnly ? '防误触：仅笔' : '触控 + 笔'}
          </button>
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title="切换方格背景"
            className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100"
          >
            <Grid3X3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleUndo}
            title="撤销上一笔"
            className="rounded-lg border border-slate-200 bg-white p-1 text-slate-600 hover:bg-slate-100 disabled:opacity-40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={strokeCount === 0}
            onClick={handleClear}
            title="清空草稿纸"
            className="rounded-lg border border-rose-200 bg-rose-50 p-1 text-rose-600 hover:bg-rose-100 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div
        className="relative h-56 w-full sm:h-64"
        style={
          showGrid
            ? {
                backgroundImage:
                  'linear-gradient(to right, rgba(148,163,184,0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.16) 1px, transparent 1px)',
                backgroundSize: '24px 24px',
              }
            : undefined
        }
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className="h-full w-full cursor-crosshair touch-none select-none [-webkit-touch-callout:none] [-webkit-user-select:none]"
        />
        {strokeCount === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
            在此直接用 Apple Pencil 或鼠标打草稿演算（收起不丢笔迹）
          </div>
        )}
      </div>
    </div>
  );
}
