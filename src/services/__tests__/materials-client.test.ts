import { describe, expect, it } from 'vitest';
import {
  browseStaticMaterials,
  resolveMaterialsIndexUrl,
  searchStaticMaterials,
  type StaticMaterialsIndex,
} from '@/services/materials-client';

const SAMPLE_INDEX: StaticMaterialsIndex = {
  generated_at: '2026-12-08T00:00:00.000Z',
  sources: {
    pkxdt: {
      site: 'https://v2.pkxdt.cn',
      status: 'ok',
      folder_count: 3,
      file_count: 3,
    },
    zyxf: {
      site: 'https://zyxf.top',
      status: 'blocked_cf_challenge',
      folder_count: 0,
      file_count: 0,
    },
  },
  folders: [
    {
      source: 'pkxdt',
      id: 'f-root-1',
      parent_id: null,
      name: '专业大类基础课程',
      description: '工科基础课合集',
      path: '专业大类基础课程',
      isFolder: true,
      fileCount: 2,
      sizeBytes: 2048,
      sizeText: '2.0 KB',
      dateLabel: '2026-12-01',
    },
    {
      source: 'pkxdt',
      id: 'f-root-2',
      parent_id: null,
      name: '其他',
      description: '',
      path: '其他',
      isFolder: true,
      fileCount: 1,
      sizeBytes: 512,
      sizeText: '512 B',
      dateLabel: '2026-12-01',
    },
    {
      source: 'pkxdt',
      id: 'f-sub-1',
      parent_id: 'f-root-1',
      name: '高等数学',
      description: '含微积分期中期末真题',
      path: '专业大类基础课程 / 高等数学',
      isFolder: true,
      fileCount: 2,
      sizeBytes: 2048,
      sizeText: '2.0 KB',
      dateLabel: '2026-12-02',
    },
  ],
  files: [
    {
      source: 'pkxdt',
      id: 'file-1',
      name: '2024高数上期中真题.pdf',
      description: '附详细解答',
      path: '专业大类基础课程 / 高等数学',
      isFolder: false,
      sizeBytes: 1024,
      sizeText: '1.0 KB',
      ext: 'PDF',
      dateLabel: '2026-12-02',
      webUrl: 'https://v2.pkxdt.cn/files/file-1',
      downloadUrl: 'https://v2.pkxdt.cn/api/v1/files/file-1/download',
    },
    {
      source: 'pkxdt',
      id: 'file-2',
      name: 'Linear_Algebra_Notes.PDF',
      description: '线代速成讲义',
      path: '专业大类基础课程 / 高等数学',
      isFolder: false,
      sizeBytes: 1024,
      sizeText: '1.0 KB',
      ext: 'PDF',
      dateLabel: '2026-12-02',
      webUrl: 'https://v2.pkxdt.cn/files/file-2',
      downloadUrl: 'https://v2.pkxdt.cn/api/v1/files/file-2/download',
    },
    {
      source: 'pkxdt',
      id: 'file-3',
      name: 'readme.md',
      description: '下载说明',
      path: '其他',
      isFolder: false,
      sizeBytes: 512,
      sizeText: '512 B',
      ext: 'MD',
      dateLabel: '2026-12-01',
      webUrl: 'https://v2.pkxdt.cn/files/file-3',
      downloadUrl: 'https://v2.pkxdt.cn/api/v1/files/file-3/download',
    },
  ],
};

describe('materials-client 静态索引服务单测', () => {
  it('resolveMaterialsIndexUrl 基于 catalog_url 同目录解析 materials-index.json', () => {
    expect(
      resolveMaterialsIndexUrl('https://20235300019.github.io/xjtu-exam-packs-site/catalog.json'),
    ).toBe('https://20235300019.github.io/xjtu-exam-packs-site/materials-index.json');

    expect(
      resolveMaterialsIndexUrl('https://example.com/packs/catalog.json?v=2#top'),
    ).toBe('https://example.com/packs/materials-index.json');

    expect(resolveMaterialsIndexUrl('https://example.com/packs/')).toBe(
      'https://example.com/packs/materials-index.json',
    );

    expect(resolveMaterialsIndexUrl('')).toBe(
      'https://20235300019.github.io/xjtu-exam-packs-site/materials-index.json',
    );
  });

  it('searchStaticMaterials 支持不区分大小写与多关键词空格分词匹配', () => {
    const res1 = searchStaticMaterials(SAMPLE_INDEX, '高等数学 期中');
    expect(res1.pkxdt.folders.map((f) => f.name)).toEqual(['高等数学']);
    expect(res1.pkxdt.files.map((f) => f.id)).toEqual(['file-1']);
    expect(res1.zyxf.folders).toEqual([]);
    expect(res1.zyxf.files).toEqual([]);

    const res2 = searchStaticMaterials(SAMPLE_INDEX, 'linear_algebra pdf');
    expect(res2.pkxdt.files.map((f) => f.id)).toEqual(['file-2']);

    const resDesc = searchStaticMaterials(SAMPLE_INDEX, '详细解答');
    expect(resDesc.pkxdt.files.map((f) => f.id)).toEqual(['file-1']);

    const resEmpty = searchStaticMaterials(SAMPLE_INDEX, '   ');
    expect(resEmpty.pkxdt.folders).toEqual([]);
    expect(resEmpty.pkxdt.files).toEqual([]);
  });

  it('browseStaticMaterials 支持按目录树逐级浏览与面包屑导航', () => {
    const root = browseStaticMaterials(SAMPLE_INDEX, 'pkxdt', '');
    expect(root.breadcrumbs).toEqual([]);
    expect(root.folders.map((f) => f.id)).toEqual(['f-root-1', 'f-root-2']);
    expect(root.files).toEqual([]);

    const level1 = browseStaticMaterials(SAMPLE_INDEX, 'pkxdt', '专业大类基础课程');
    expect(level1.breadcrumbs).toEqual([{ id: '专业大类基础课程', name: '专业大类基础课程' }]);
    expect(level1.folders.map((f) => f.id)).toEqual(['f-sub-1']);
    expect(level1.files).toEqual([]);

    // 同时支持通过 folder.id 浏览
    const level2ById = browseStaticMaterials(SAMPLE_INDEX, 'pkxdt', 'f-sub-1');
    expect(level2ById.breadcrumbs).toEqual([
      { id: '专业大类基础课程', name: '专业大类基础课程' },
      { id: '专业大类基础课程 / 高等数学', name: '高等数学' },
    ]);
    expect(level2ById.folders).toEqual([]);
    expect(level2ById.files.map((f) => f.id)).toEqual(['file-1', 'file-2']);

    const zyRoot = browseStaticMaterials(SAMPLE_INDEX, 'zyxf', '');
    expect(zyRoot.folders).toEqual([]);
    expect(zyRoot.files).toEqual([]);
  });
});
