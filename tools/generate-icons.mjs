/**
 * 零依赖高清应用图标生成器（纯 Node.js zlib 生成真彩色 RGBA PNG + Windows ICO）
 * 生成路径：
 * - public/icons/pwa-192.png, pwa-512.png, apple-touch-icon.png（iPadOS/PWA 必须为纯色不透明底）
 * - src-tauri/icons/32x32.png, 128x128.png, 128x128@2x.png, icon.png, icon.ico
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function roundedRectSdf(px, py, cx, cy, hw, hh, r) {
  const qx = Math.abs(px - cx) - (hw - r);
  const qy = Math.abs(py - cy) - (hh - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

function blend(dst, idx, r, g, b, a) {
  const alpha = Math.max(0, Math.min(1, a));
  const inv = 1 - alpha;
  dst[idx] = Math.round(r * alpha + dst[idx] * inv);
  dst[idx + 1] = Math.round(g * alpha + dst[idx + 1] * inv);
  dst[idx + 2] = Math.round(b * alpha + dst[idx + 2] * inv);
  dst[idx + 3] = Math.round(Math.min(255, dst[idx + 3] + alpha * (255 - dst[idx + 3])));
}

/** 绘制与 icon.svg 一致的高清矢量抗锯齿图标；opaque=true 时铺满纯色不透明渐变底（适配 iPadOS 主屏幕） */
function renderIconPng(size, { opaque = false } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = size / 512;
  const aa = Math.max(1.2, 1.8 / scale);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / scale;
      const py = (y + 0.5) / scale;
      const idx = (y * size + x) * 4;

      // 1. 蓝紫渐变底板（PWA/iPadOS 采用全铺满不透明底，桌面图标采用圆角底）
      let bgCov = 1;
      if (!opaque) {
        const bgD = roundedRectSdf(px, py, 256, 256, 252, 252, 112);
        bgCov = Math.max(0, Math.min(1, 0.5 - bgD / aa));
        if (bgCov <= 0) continue;
      }

      const t = Math.max(0, Math.min(1, (px + py) / 1024));
      const bgR = 29 + (67 - 29) * t;
      const bgG = 78 + (56 - 78) * t;
      const bgB = 216 + (202 - 216) * t;
      rgba[idx] = Math.round(bgR);
      rgba[idx + 1] = Math.round(bgG);
      rgba[idx + 2] = Math.round(bgB);
      rgba[idx + 3] = opaque ? 255 : Math.round(bgCov * 255);

      // 2. 内层半透明试卷框 + 白描边
      const cardD = roundedRectSdf(px, py, 256, 256, 140, 156, 34);
      if (cardD < aa) {
        const fillCov = Math.max(0, Math.min(1, 0.5 - cardD / aa));
        blend(rgba, idx, 255, 255, 255, fillCov * 0.14);
      }
      const borderD = Math.abs(cardD) - 13;
      if (borderD < aa) {
        const strokeCov = Math.max(0, Math.min(1, 0.5 - borderD / aa));
        blend(rgba, idx, 255, 255, 255, strokeCov);
      }

      // 3. 三条试卷横线
      const lines = [
        [174, 186, 338, 186],
        [174, 252, 286, 252],
        [174, 318, 254, 318],
      ];
      for (const [x1, y1, x2, y2] of lines) {
        const d = distToSegment(px, py, x1, y1, x2, y2) - 13;
        if (d < aa) {
          blend(rgba, idx, 255, 255, 255, Math.max(0, Math.min(1, 0.5 - d / aa)));
        }
      }

      // 4. 右下角天蓝色对勾 ✓
      const d1 = distToSegment(px, py, 294, 314, 324, 344) - 15;
      const d2 = distToSegment(px, py, 324, 344, 384, 280) - 15;
      const checkD = Math.min(d1, d2);
      if (checkD < aa) {
        blend(rgba, idx, 147, 197, 253, Math.max(0, Math.min(1, 0.5 - checkD / aa)));
      }
    }
  }

  return encodePng(size, size, rgba);
}

/** 将多尺寸 PNG 封装为标准 Windows .ico 文件（Vista+ PNG-in-ICO 规范） */
function buildIcoFromPngs(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dirEntries = [];
  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // color planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirEntries.push(dir);
    offset += png.length;
  }
  return Buffer.concat([header, ...dirEntries, ...entries.map((e) => e.png)]);
}

const publicIconsDir = path.resolve(process.cwd(), 'public/icons');
const tauriIconsDir = path.resolve(process.cwd(), 'src-tauri/icons');
fs.mkdirSync(publicIconsDir, { recursive: true });
fs.mkdirSync(tauriIconsDir, { recursive: true });

const png32 = renderIconPng(32);
const png128 = renderIconPng(128);
const png256 = renderIconPng(256);
const png512 = renderIconPng(512);

const pwa180 = renderIconPng(180, { opaque: true });
const pwa192 = renderIconPng(192, { opaque: true });
const pwa512 = renderIconPng(512, { opaque: true });

fs.writeFileSync(path.join(publicIconsDir, 'apple-touch-icon.png'), pwa180);
fs.writeFileSync(path.join(publicIconsDir, 'pwa-192.png'), pwa192);
fs.writeFileSync(path.join(publicIconsDir, 'pwa-512.png'), pwa512);

fs.writeFileSync(path.join(tauriIconsDir, '32x32.png'), png32);
fs.writeFileSync(path.join(tauriIconsDir, '128x128.png'), png128);
fs.writeFileSync(path.join(tauriIconsDir, '128x128@2x.png'), png256);
fs.writeFileSync(path.join(tauriIconsDir, 'icon.png'), png512);
fs.writeFileSync(
  path.join(tauriIconsDir, 'icon.ico'),
  buildIcoFromPngs([
    { size: 32, png: png32 },
    { size: 128, png: png128 },
    { size: 256, png: png256 },
  ]),
);

console.log('✅ 已生成全部 PWA 与 Tauri 桌面端高清图标！');
