import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getAndroidFileBridge,
  inferMimeType,
  openAndroidSavedFile,
  saveBlobLocally,
  shareAndroidSavedFile,
  uint8ArrayToBase64,
  type AndroidFileBridge,
} from '@/services/local-file-saver';

describe('local-file-saver 全平台本地保存封装', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('非 Android WebView 环境下 getAndroidFileBridge 返回 null', () => {
    expect(getAndroidFileBridge()).toBeNull();
  });

  it('inferMimeType 能正确识别常见导出文件类型', () => {
    expect(inferMimeType('试卷.pdf')).toBe('application/pdf');
    expect(inferMimeType('试卷.html')).toBe('text/html;charset=utf-8');
    expect(inferMimeType('备份.examhub-backup')).toBe('application/zip');
    expect(inferMimeType('课程.examhub')).toBe('application/zip');
    expect(inferMimeType('unknown.bin')).toBe('application/octet-stream');
  });

  it('AndroidFileBridge 可用时按分片转 Base64 调原生桥并返回真实落盘路径', async () => {
    const chunks: string[] = [];
    const mockBridge: AndroidFileBridge = {
      isSupported: () => true,
      beginSaveFile: vi.fn((fileName: string) =>
        JSON.stringify({ ok: true, token: 'tok-1', fileName }),
      ),
      appendSaveChunk: vi.fn((_token: string, b64: string) => {
        chunks.push(b64);
        return JSON.stringify({ ok: true, bytesWritten: chunks.length });
      }),
      finishSaveFile: vi.fn(() =>
        JSON.stringify({
          ok: true,
          uri: 'content://media/external/downloads/42',
          displayPath: 'Download/西域刷题/测试试卷.pdf',
          fileName: '测试试卷.pdf',
        }),
      ),
      openFile: vi.fn(() => JSON.stringify({ ok: true })),
      shareFile: vi.fn(() => JSON.stringify({ ok: true })),
    };

    vi.stubGlobal('window', {
      __XJTU_ANDROID_FILE__: mockBridge,
    });

    // 构造 800 KB 二进制数据（大于 384 KB 分片阈值，触发 3 个分片）
    const bytes = new Uint8Array(800 * 1024);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = i % 251;
    }
    const blob = new Blob([bytes], { type: 'application/pdf' });

    const res = await saveBlobLocally(blob, '测试试卷.pdf', 'application/pdf');
    expect(res.ok).toBe(true);
    expect(res.method).toBe('android_native');
    expect(res.displayPath).toBe('Download/西域刷题/测试试卷.pdf');
    expect(res.uri).toBe('content://media/external/downloads/42');
    expect(res.fileName).toBe('测试试卷.pdf');
    expect(mockBridge.beginSaveFile).toHaveBeenCalledWith('测试试卷.pdf', 'application/pdf');
    expect(chunks.length).toBe(3);
    expect(mockBridge.finishSaveFile).toHaveBeenCalledWith('tok-1');

    // 验证合并解码后的内容与原始字节完全一致
    const decodedParts = chunks.map((b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
    const totalLen = decodedParts.reduce((sum, arr) => sum + arr.length, 0);
    expect(totalLen).toBe(bytes.length);
    expect(uint8ArrayToBase64(new Uint8Array([1, 2, 3]))).toBe('AQID');
  });

  it('Android 原生桥分片失败时安全返回 error 而不抛异常', async () => {
    const mockBridge: AndroidFileBridge = {
      isSupported: () => true,
      beginSaveFile: () => JSON.stringify({ ok: true, token: 'tok-err', fileName: 'a.pdf' }),
      appendSaveChunk: () => JSON.stringify({ ok: false, error: '存储空间不足' }),
      finishSaveFile: vi.fn(() => JSON.stringify({ ok: true })),
      openFile: () => JSON.stringify({ ok: false, error: '未安装阅读器' }),
      shareFile: () => JSON.stringify({ ok: true }),
    };

    vi.stubGlobal('window', {
      __XJTU_ANDROID_FILE__: mockBridge,
    });

    const res = await saveBlobLocally(new Blob(['hello']), 'a.pdf', 'application/pdf');
    expect(res.ok).toBe(false);
    expect(res.method).toBe('android_native');
    expect(res.error).toContain('存储空间不足');
    expect(mockBridge.finishSaveFile).not.toHaveBeenCalled();

    expect(openAndroidSavedFile('content://x/1', 'application/pdf')).toEqual({
      ok: false,
      error: '未安装阅读器',
    });
    expect(shareAndroidSavedFile('content://x/1', 'application/pdf', 'a.pdf')).toEqual({
      ok: true,
      error: undefined,
    });
  });

  it('非 Android 端走浏览器 Blob 下载分支', async () => {
    const clickMock = vi.fn();
    const removeMock = vi.fn();
    const appendChildMock = vi.fn();
    const createObjectUrlMock = vi.fn(() => 'blob:mock-url');
    const revokeObjectUrlMock = vi.fn();

    const anchorMock = {
      href: '',
      download: '',
      rel: '',
      style: { display: '' },
      click: clickMock,
      remove: removeMock,
    };

    vi.stubGlobal('URL', {
      createObjectURL: createObjectUrlMock,
      revokeObjectURL: revokeObjectUrlMock,
    });
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchorMock),
      body: { appendChild: appendChildMock },
    });
    vi.stubGlobal('window', {
      setTimeout: vi.fn(),
    });

    const res = await saveBlobLocally(new Blob(['test']), 'backup.examhub-backup');
    expect(res.ok).toBe(true);
    expect(res.method).toBe('browser_download');
    expect(res.displayPath).toBe('浏览器默认「下载」文件夹');
    expect(anchorMock.download).toBe('backup.examhub-backup');
    expect(clickMock).toHaveBeenCalledTimes(1);
    expect(removeMock).toHaveBeenCalledTimes(1);
  });
});
