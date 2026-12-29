import { describe, expect, it } from 'vitest';
import {
  downloadPath,
  FOLDER_PATTERNS,
  PATH_LIMIT,
  patternSegments,
  safeSegment,
} from '../../../../src/track/download/naming.ts';

const ROOT = 'E:\\Music\\下载';

describe('下载文件的命名', () => {
  it('文件夹模式按反斜杠分段，不建子文件夹时只剩文件名', () => {
    expect(patternSegments(FOLDER_PATTERNS.artistAlbum, '%title%')).toEqual([
      '%album artist%',
      '[%album%]',
      '%title%',
    ]);
    expect(patternSegments(FOLDER_PATTERNS.none, '%title%')).toEqual(['%title%']);
  });

  it('字段值里的斜杠、保留字符、结尾的点与设备名换成下划线', () => {
    expect(safeSegment('AC/DC')).toBe('AC_DC');
    expect(safeSegment(' What? "Yes": <1|2>*\t ')).toBe('What_ _Yes__ _1_2___');
    expect(safeSegment('Vol...')).toBe('Vol_');
    expect(safeSegment('..')).toBe('_');
    expect(safeSegment('CON')).toBe('_CON');
    expect(safeSegment('com1.live')).toBe('_com1.live');
    expect(safeSegment('Concert')).toBe('Concert');
  });

  it('空的文件夹段省掉，重名时文件名带序号', () => {
    expect(downloadPath(ROOT, ['AC/DC', '', '02 T.N.T.'], 'flac')).toBe(
      'E:\\Music\\下载\\AC_DC\\02 T.N.T_.flac',
    );
    expect(downloadPath('E:\\', ['Song'], 'mp3', 2)).toBe('E:\\Song (2).mp3');
    expect(downloadPath(ROOT, ['  '], 'mp3')).toBe('E:\\Music\\下载\\_.mp3');
  });

  it('超长时截最长的段，扩展名与序号保留，不拆代理对', () => {
    const path = downloadPath(ROOT, ['艺人', '专'.repeat(200), '🎵'.repeat(100)], 'flac', 3);
    expect(path?.length).toBeLessThanOrEqual(PATH_LIMIT);
    expect(path?.length).toBeGreaterThan(PATH_LIMIT - 3);
    expect(path).toMatch(/^E:\\Music\\下载\\艺人\\专+\\(🎵)+ \(3\)\.flac$/u);
  });

  it('根目录本身放不下时没有路径', () => {
    expect(downloadPath(`E:\\${'深'.repeat(260)}`, ['Song'], 'mp3')).toBeNull();
  });
});
