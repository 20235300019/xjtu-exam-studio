import { describe, expect, it } from 'vitest';
import {
  buildCourseAssetBlobKey,
  buildCourseAssetCandidatePaths,
  isCourseAssetPath,
  normalizeCourseAssetPath,
} from '@/services/course-assets';

describe('课程包本地图片资源路径解析单测', () => {
  it('正确规范化多种相对路径写法', () => {
    expect(normalizeCourseAssetPath('./assets/fig-1.png')).toBe('assets/fig-1.png');
    expect(normalizeCourseAssetPath('/assets\\sub\\img.jpg')).toBe('assets/sub/img.jpg');
    expect(normalizeCourseAssetPath('foo.png')).toBe('foo.png');
  });

  it('兼容 assets/foo.png 与 foo.png 两种候选路径', () => {
    expect(buildCourseAssetCandidatePaths('assets/foo.png')).toEqual([
      'assets/foo.png',
      'foo.png',
    ]);
    expect(buildCourseAssetCandidatePaths('foo.png')).toEqual([
      'foo.png',
      'assets/foo.png',
    ]);
  });

  it('正确生成 db.blobs 主键并区分本地资源与外链', () => {
    expect(buildCourseAssetBlobKey('calc-1', './assets/demo.png')).toBe(
      'asset::calc-1::assets/demo.png',
    );
    expect(isCourseAssetPath('assets/demo.png')).toBe(true);
    expect(isCourseAssetPath('demo.png')).toBe(true);
    expect(isCourseAssetPath('https://example.com/a.png')).toBe(false);
    expect(isCourseAssetPath('data:image/png;base64,AAA')).toBe(false);
  });
});
