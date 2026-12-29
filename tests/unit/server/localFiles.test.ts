import { describe, expect, it } from 'vitest';
import { LOCAL_FILES_LIMIT, readLocalFiles } from '../../../src/server/localFiles.ts';

const FILE = { ref: { platform: 'wy', id: '1' }, path: 'E:\\Music\\晴天.flac', quality: 'flac' };

describe('已下载文件的清单', () => {
  it('读回合格的清单，网络共享的路径也收', () => {
    const share = { ...FILE, path: '\\\\nas\\music\\a.M4A', gain: true };
    expect(readLocalFiles([FILE, share])).toEqual([FILE, share]);
  });

  it.each([
    ['不是数组', FILE],
    ['相对路径', [{ ...FILE, path: 'a.flac' }]],
    ['网址', [{ ...FILE, path: 'http://127.0.0.1/a.flac' }]],
    ['不是音频', [{ ...FILE, path: 'C:\\Windows\\win.ini' }]],
    ['音质无效', [{ ...FILE, quality: 'lossless' }]],
    ['平台无效', [{ ...FILE, ref: { platform: 'xx', id: '1' } }]],
    ['超过上限', Array.from({ length: LOCAL_FILES_LIMIT + 1 }, () => FILE)],
  ])('%s 时整份不收', (_name, value) => {
    expect(readLocalFiles(value)).toBeNull();
  });
});
