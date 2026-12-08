import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  comparePackVersions,
  diffCatalogWithInstalled,
  fetchCourseCatalog,
  installCatalogPacks,
  resolvePackDownloadUrl,
} from '@/services/catalog-client';
import { DEMO_COURSE_PACK } from '@/services/demo-pack';
import * as storage from '@/storage';
import {
  CourseCatalogSchema,
  DEFAULT_APP_SETTINGS,
  DEFAULT_CATALOG_URL,
  type CatalogPackEntry,
  type InstalledCourseRecord,
} from '@/types';

function makeMinimalExamhubZip(version = '2026.12.2'): Uint8Array {
  const manifest = {
    schema_version: '1.0',
    pack_id: 'xjtu-demo-test',
    version,
    author: 'Test',
    description: 'Test pack',
    course: {
      ...DEMO_COURSE_PACK.manifest.course,
      id: 'demo-test',
      name: '测试课程',
      short_name: '测试',
    },
  };
  return zipSync({
    'manifest.json': strToU8(JSON.stringify(manifest)),
    'chapters.json': strToU8(JSON.stringify(DEMO_COURSE_PACK.chapters)),
    'questions.json': strToU8(JSON.stringify(DEMO_COURSE_PACK.questions)),
  });
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = new Uint8Array(data.byteLength);
  buf.set(data);
  const digest = await crypto.subtle.digest('SHA-256', buf.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('选课中心 catalog-client 服务单测', () => {
  it('解析 catalog v1.1 与 v1.0 结构，缺失 category 时默认归为「其他课程」', () => {
    const rawCatalog = {
      schema_version: '1.1',
      generated_at: '2026-12-07T15:22:04.310Z',
      total_packs: 2,
      categories: [
        { name: '公共基础课', pack_count: 1, total_questions: 321 },
      ],
      packs: [
        {
          pack_id: 'xjtu-calc',
          version: '2026.12.2',
          filename: 'xjtu-calc-v2026.12.2.examhub',
          category: '公共基础课',
          size_bytes: 96658,
          sha256: 'abc123',
          course: {
            id: 'calc',
            name: '高等数学 III（上）',
            short_name: '高数III',
          },
          stats: { chapters: 7, questions: 321, knowledge_cards: 14 },
        },
        {
          pack_id: 'xjtu-misc',
          version: '1.0.0',
          filename: 'xjtu-misc-v1.0.0.examhub',
          course: {
            id: 'misc',
            name: '未分类课程',
            short_name: '未分类',
          },
        },
      ],
    };

    const parsed = CourseCatalogSchema.parse(rawCatalog);
    expect(parsed.schema_version).toBe('1.1');
    expect(parsed.packs).toHaveLength(2);
    expect(parsed.packs[0].category).toBe('公共基础课');
    expect(parsed.packs[1].category).toBe('其他课程');

    // v1.0 字符串分类兼容
    const v1Catalog = CourseCatalogSchema.parse({
      schema_version: '1.0',
      categories: ['公共基础课'],
      packs: [],
    });
    expect(v1Catalog.categories[0].name).toBe('公共基础课');
  });

  it('fetchCourseCatalog 支持正常拉取校验与 HTTP/格式错误提示', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          schema_version: '1.1',
          categories: [{ name: '公共基础课' }],
          packs: [],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const catalog = await fetchCourseCatalog('https://example.com/catalog.json', 5000, {
      fetchFn: mockFetch,
    });
    expect(catalog.schema_version).toBe('1.1');
    expect(mockFetch).toHaveBeenCalledTimes(1);

    const failFetch = vi.fn().mockResolvedValue(new Response('Not Found', { status: 404 }));
    await expect(
      fetchCourseCatalog('https://example.com/catalog.json', 5000, { fetchFn: failFetch }),
    ).rejects.toThrow('HTTP 404');
  });

  it('comparePackVersions 正确进行语义化数字分段比较', () => {
    expect(comparePackVersions('2026.12.3', '2026.12.2')).toBe(1);
    expect(comparePackVersions('2026.12.2', '2026.12.3')).toBe(-1);
    expect(comparePackVersions('2026.12.2', '2026.12.2')).toBe(0);
    expect(comparePackVersions('v2026.12.10', '2026.12.9')).toBe(1);
    expect(comparePackVersions('2026.12', '2026.12.0')).toBe(0);
  });

  it('resolvePackDownloadUrl 正确拼接相对路径与绝对 URL', () => {
    expect(
      resolvePackDownloadUrl('https://example.github.io/xjtu/catalog.json', {
        filename: 'xjtu-calc-v2026.12.2.examhub',
      }),
    ).toBe('https://example.github.io/xjtu/packs/xjtu-calc-v2026.12.2.examhub');

    expect(
      resolvePackDownloadUrl('https://example.github.io/catalog.json', {
        filename: 'packs/custom.examhub',
      }),
    ).toBe('https://example.github.io/packs/custom.examhub');

    expect(
      resolvePackDownloadUrl('https://example.github.io/catalog.json', {
        filename: 'ignored.examhub',
        download_url: 'https://cdn.example.com/packs/direct.examhub',
      }),
    ).toBe('https://cdn.example.com/packs/direct.examhub');
  });

  it('diffCatalogWithInstalled 正确计算未安装、已安装与可升级状态', () => {
    const catalog = CourseCatalogSchema.parse({
      schema_version: '1.1',
      packs: [
        {
          pack_id: 'xjtu-calc',
          version: '2026.12.3',
          filename: 'xjtu-calc-v2026.12.3.examhub',
          category: '公共基础课',
          course: { id: 'calc', name: '高数', short_name: '高数' },
        },
        {
          pack_id: 'xjtu-chem',
          version: '2026.12.2',
          filename: 'xjtu-chem-v2026.12.2.examhub',
          category: '公共基础课',
          course: { id: 'chem', name: '大化', short_name: '大化' },
        },
        {
          pack_id: 'xjtu-prob',
          version: '2026.12.1',
          filename: 'xjtu-prob-v2026.12.1.examhub',
          category: '公共基础课',
          course: { id: 'prob', name: '概率论', short_name: '概率论' },
        },
      ],
    });

    const installed: InstalledCourseRecord[] = [
      {
        ...catalog.packs[0].course,
        pack_id: 'xjtu-calc',
        version: '2026.12.2',
        author: 'Pipeline',
        description: '',
        installed_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
      {
        ...catalog.packs[1].course,
        pack_id: 'xjtu-chem',
        version: '2026.12.2',
        author: 'Pipeline',
        description: '',
        installed_at: '2026-12-01T00:00:00.000Z',
        updated_at: '2026-12-01T00:00:00.000Z',
      },
    ];

    const diff = diffCatalogWithInstalled(catalog, installed);
    expect(diff[0].status).toBe('upgradable');
    expect(diff[0].localVersion).toBe('2026.12.2');
    expect(diff[1].status).toBe('installed');
    expect(diff[2].status).toBe('not_installed');
  });

  it('installCatalogPacks 支持 SHA-256 校验与单包失败不影响其余包', async () => {
    const zipBytes = makeMinimalExamhubZip('2026.12.2');
    const validSha = await sha256Hex(zipBytes);

    const installSpy = vi.spyOn(storage, 'installCoursePack').mockResolvedValue({
      courseId: 'demo-test',
      isUpgrade: false,
      version: '2026.12.2',
      counts: {
        chapters: DEMO_COURSE_PACK.chapters.length,
        questions: DEMO_COURSE_PACK.questions.length,
        knowledgeCards: 0,
        plans: 0,
        dailyGuides: 0,
        assets: 0,
      },
    });

    const packs: CatalogPackEntry[] = [
      {
        pack_id: 'xjtu-demo-test',
        version: '2026.12.2',
        filename: 'xjtu-demo-test.examhub',
        category: '公共基础课',
        size_bytes: zipBytes.byteLength,
        sha256: validSha,
        author: 'Test',
        description: '',
        course: {
          ...DEMO_COURSE_PACK.manifest.course,
          id: 'demo-test',
          name: '测试课程',
          short_name: '测试',
        },
      },
      {
        pack_id: 'xjtu-broken-pack',
        version: '2026.12.1',
        filename: 'xjtu-broken.examhub',
        category: '公共基础课',
        size_bytes: 1234,
        author: 'Test',
        description: '',
        course: {
          ...DEMO_COURSE_PACK.manifest.course,
          id: 'broken-test',
          name: '损坏课程',
          short_name: '损坏',
        },
      },
    ];

    const mockFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('xjtu-demo-test.examhub')) {
        const body = new Uint8Array(zipBytes.byteLength);
        body.set(zipBytes);
        return new Response(body.buffer, { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    });

    const phases: string[] = [];
    const result = await installCatalogPacks(
      'https://example.com/catalog.json',
      packs,
      (p) => phases.push(`${p.current}/${p.total}:${p.phase}`),
      { fetchFn: mockFetch },
    );

    expect(result.total).toBe(2);
    expect(result.succeeded).toHaveLength(1);
    expect(result.succeeded[0].pack.pack_id).toBe('xjtu-demo-test');
    expect(result.failed).toHaveLength(1);
    expect(result.failed[0].pack.pack_id).toBe('xjtu-broken-pack');
    expect(result.failed[0].error).toContain('404');
    expect(installSpy).toHaveBeenCalledTimes(1);
    expect(phases).toContain('1/2:done');
    expect(phases).toContain('2/2:error');

    installSpy.mockRestore();
  });

  it('预置默认 DEFAULT_CATALOG_URL 并在历史设置缺失或为空时自动回填', async () => {
    expect(DEFAULT_CATALOG_URL).toMatch(/^https?:\/\//);
    expect(DEFAULT_APP_SETTINGS.catalog_url).toBe(DEFAULT_CATALOG_URL);

    const getSpy = vi.spyOn(storage.db.kv_settings, 'get');

    // 1. 全新设备无历史记录
    getSpy.mockResolvedValueOnce(undefined);
    const fresh = await storage.loadAppSettings();
    expect(fresh.catalog_url).toBe(DEFAULT_CATALOG_URL);

    // 2. 老设备升级：旧记录中 catalog_url 为空字符串或缺失
    getSpy.mockResolvedValueOnce({
      key: 'app_settings',
      value: { theme_mode: 'dark', catalog_url: '' },
      updated_at: '2026-11-01T00:00:00.000Z',
    });
    const legacyEmpty = await storage.loadAppSettings();
    expect(legacyEmpty.catalog_url).toBe(DEFAULT_CATALOG_URL);
    expect(legacyEmpty.theme_mode).toBe('dark');

    getSpy.mockResolvedValueOnce({
      key: 'app_settings',
      value: { theme_mode: 'light' },
      updated_at: '2026-11-01T00:00:00.000Z',
    });
    const legacyMissing = await storage.loadAppSettings();
    expect(legacyMissing.catalog_url).toBe(DEFAULT_CATALOG_URL);

    // 3. 已配置自定义源时保留自定义地址
    const customUrl = 'https://mirror.example.edu.cn/catalog.json';
    getSpy.mockResolvedValueOnce({
      key: 'app_settings',
      value: { theme_mode: 'system', catalog_url: customUrl },
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    const customized = await storage.loadAppSettings();
    expect(customized.catalog_url).toBe(customUrl);

    getSpy.mockRestore();
  });
});
