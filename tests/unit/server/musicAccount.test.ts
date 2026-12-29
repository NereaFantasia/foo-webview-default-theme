import { describe, expect, it } from 'vitest';
import { readMusicAccountProfile } from '../../../src/server/musicAccount.ts';
import { readMusicStatus } from '../../../src/server/musicProtocol.ts';
import { ACCOUNT_PROFILE } from '../../fixtures/accountProfile.ts';

/** 把资料里一处换成别的值，看读法收不收 */
const altered = (path: readonly (string | number)[], value: unknown): unknown => {
  const copy: unknown = structuredClone(ACCOUNT_PROFILE);
  let target = copy as Record<string | number, unknown>;
  for (const key of path.slice(0, -1)) target = target[key] as Record<string | number, unknown>;
  target[path[path.length - 1] as string | number] = value;
  return copy;
};

describe('账号资料', () => {
  it('合协议的资料原样读出', () => {
    expect(readMusicAccountProfile(structuredClone(ACCOUNT_PROFILE))).toEqual(ACCOUNT_PROFILE);
  });

  it('只加载 https 的图与字体：头像、徽章、背景、字体是 http 时整份不收', () => {
    expect(
      readMusicAccountProfile(altered(['avatar'], 'http://cdn.example.test/a.jpg')),
    ).toBeNull();
    expect(
      readMusicAccountProfile(altered(['badges', 0, 'font'], 'http://cdn.example.test/f.woff2')),
    ).toBeNull();
    expect(
      readMusicAccountProfile(altered(['background', 'src'], 'http://cdn.example.test/b.jpg')),
    ).toBeNull();
  });

  it('字形徽章只收一个字符，进度比例与点亮的节点数不越界', () => {
    expect(readMusicAccountProfile(altered(['badges', 0, 'glyph'], 'LV'))).toBeNull();
    expect(readMusicAccountProfile(altered(['level', 'progress', 'ratio'], 1.5))).toBeNull();
    expect(readMusicAccountProfile(altered(['tasks', 0, 'progress', 'reached'], 5))).toBeNull();
    expect(readMusicAccountProfile(altered(['tasks', 2, 'progress', 'color'], 'red'))).toBeNull();
  });

  it('统计条最多四项', () => {
    const stat = { label: '硬币', value: '365' };
    expect(readMusicAccountProfile(altered(['stats'], Array(5).fill(stat)))).toBeNull();
  });
});

describe('状态里的平台标识', () => {
  const status = (brand: unknown) => ({
    platforms: ['tx'],
    ncm: 'missing',
    lx: 'unconfigured',
    lxServer: null,
    lxHosted: false,
    unblock: false,
    sources: [
      {
        platform: 'tx',
        module: 'qq',
        capabilities: {
          search: ['track'],
          tracks: true,
          lists: [],
          artistAlbums: false,
          discover: [],
          discoverAreas: [],
          login: true,
          qualities: ['128k'],
        },
        account: null,
        ...(brand === undefined ? {} : { brand }),
      },
    ],
  });

  it('强调色与 https 的 LOGO 读进平台项；没有标识的平台照常读出', () => {
    const brand = { color: '#00d26a', logo: 'https://cdn.example.test/logo.png' };
    expect(readMusicStatus(status(brand))?.sources[0]?.brand).toEqual(brand);
    expect(readMusicStatus(status(undefined))?.sources[0]).not.toHaveProperty('brand');
  });

  it('音质徽章的斜条要正好三种颜色，没给时省略', () => {
    const brand = { color: '#00d26a', logo: 'https://cdn.example.test/logo.png' };
    const stripes = ['#00d26a', '#ffd400', '#00a866'];
    const read = (value: unknown) => readMusicStatus(status({ ...brand, stripes: value }));
    expect(read(stripes)?.sources[0]?.brand).toEqual({ ...brand, stripes });
    expect(readMusicStatus(status(brand))?.sources[0]?.brand).not.toHaveProperty('stripes');
    expect(read(stripes.slice(1))).toBeNull();
    expect(read(['red', ...stripes.slice(1)])).toBeNull();
  });

  it('无损标识只收视框与绘制命令', () => {
    const brand = { color: '#fa233b', logo: 'https://cdn.example.test/logo.png' };
    const lossless = { viewBox: '0 4 67.5 36', path: 'M36.8,4 C42.3,4 45.7,1e-4 48.2,17.4 Z' };
    const read = (value: unknown) => readMusicStatus(status({ ...brand, lossless: value }));
    expect(read(lossless)?.sources[0]?.brand).toEqual({ ...brand, lossless });
    expect(read({ ...lossless, path: 'url(https://example.test)' })).toBeNull();
    expect(read({ ...lossless, path: '' })).toBeNull();
    expect(read({ ...lossless, viewBox: '0 0 auto' })).toBeNull();
  });

  it('版本标记的图形按名称收，有一项不合格式时不收', () => {
    const brand = { color: '#fa233b', logo: 'https://cdn.example.test/logo.png' };
    const glyph = { viewBox: '0 0 325 34', path: 'M0 0L10 10Z' };
    const read = (value: unknown) => readMusicStatus(status({ ...brand, editions: value }));
    const editions = { 'Dolby Atmos': glyph };
    expect(read(editions)?.sources[0]?.brand).toEqual({ ...brand, editions });
    expect(read({ ...editions, Other: { ...glyph, path: '<script>' } })).toBeNull();
  });

  it('标识不合格式时整份状态不收', () => {
    expect(
      readMusicStatus(status({ color: 'green', logo: 'https://cdn.example.test/l.png' })),
    ).toBeNull();
  });
});
