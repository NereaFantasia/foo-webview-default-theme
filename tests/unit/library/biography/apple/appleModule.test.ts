import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, vi } from 'vitest';
import { readAppleSearch } from '../../../../../src/library/biography/apple/appleCatalog.ts';
import type {
  AppleApiResult,
  AppleClient,
} from '../../../../../src/library/biography/apple/appleClient.ts';
import { withAppleModule } from '../../../../../src/library/biography/apple/appleModule.ts';
import type { AppleAccount, AppleMusicService } from '../../../../../src/playback/appleMusic.ts';
import { searchAnswer } from '../../../../fixtures/appleCatalog.ts';

const PHOTO = 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/a/JJ.jpg';
const RINGO = { id: 74576999, name: 'Sheena Ringo' };
const item = (id: string, name: string) => ({
  kind: 'artists',
  id,
  name,
  url: `https://music.apple.com/cn/artist/x/${id}`,
  genres: ['J-Pop'],
});

function setup(
  found: AppleApiResult,
  answer: (operation: string, input: object) => unknown,
  installed = true,
  account: AppleAccount = { status: 'signed-out' },
) {
  const asked: [string, object][] = [];
  const ask: AppleMusicService['ask'] = async (operation, input, read) => {
    asked.push([operation, input]);
    const value = read(await answer(operation, input));
    if (value === null) throw new Error('读不出');
    return value;
  };
  const unused = () => Promise.reject(new Error('不该用到'));
  const client: AppleClient = {
    search: async () => found,
    lookup: unused,
    page: unused,
    prefetch: () => {},
  };
  const module = withAppleModule(client, createStore(), {
    installed: atom(installed),
    account: atom(account),
    ask,
  });
  return {
    asked,
    module,
    async names(term: string) {
      const result = await module.search(term);
      return result.kind === 'data'
        ? readAppleSearch(result.data).map(({ id, name }) => [id, name])
        : result.problem;
    },
  };
}

const data = (value: unknown): AppleApiResult => ({ kind: 'data', data: value });

describe('用 Apple Music 模块补艺人资料', () => {
  it('对得上关键词的换成模块给的名字，对不上的保留原名；iTunes 没有的接在后面', async () => {
    const env = setup(data(searchAnswer(RINGO, { id: 5, name: 'Tokyo Jihen' })), () => ({
      items: [item('74576999', '椎名林檎'), item('5', '东京事变'), item('9', '林檎'), { id: '10' }],
    }));
    expect(await env.names('椎名林檎')).toEqual([
      ['74576999', '椎名林檎'],
      ['5', 'Tokyo Jihen'],
      ['9', '林檎'],
    ]);
    expect(env.asked).toEqual([
      ['search', { storefront: 'cn', kind: 'artists', term: '椎名林檎' }],
    ]);
  });

  it('iTunes 已有同名的艺人时不问模块', async () => {
    const env = setup(data(searchAnswer(RINGO)), () => ({ items: [item('9', 'Sheena Ringo')] }));
    expect(await env.names('sheena ringo')).toEqual([['74576999', 'Sheena Ringo']]);
    expect(env.asked).toEqual([]);
  });

  it('两边都没有找到才算没有；模块没答上时算失败，免得长期记成没有', async () => {
    const none = data(searchAnswer());
    expect(await setup(none, () => ({ items: [] })).names('林檎')).toEqual([]);
    expect(await setup(none, () => Promise.reject(new Error('断网'))).names('林檎')).toBe(
      'network',
    );
  });

  it('没装模块时不问它；模块失败时照用 iTunes 的结果，iTunes 失败仍算失败', async () => {
    const found = data(searchAnswer(RINGO));
    const without = setup(found, () => ({ items: [] }), false);
    expect(await without.names('椎名林檎')).toEqual([['74576999', 'Sheena Ringo']]);
    expect(await without.module.introduction?.('1', 'zh')).toBeNull();
    expect(without.asked).toEqual([]);
    const broken = setup(found, () => Promise.reject(new Error('断网')));
    expect(await broken.names('椎名林檎')).toEqual([['74576999', 'Sheena Ringo']]);
    const offline = setup({ kind: 'failed', problem: 'network', retryAt: 0 }, () => ({
      items: [item('9', '林檎')],
    }));
    expect(await offline.names('林檎')).toBe('network');
  });

  it('模块迟迟不答时不耽误 iTunes 的结果', async () => {
    vi.useFakeTimers();
    try {
      const env = setup(data(searchAnswer(RINGO)), () => new Promise(() => {}));
      const names = env.names('椎名林檎');
      await vi.advanceTimersByTimeAsync(6000);
      expect(await names).toEqual([['74576999', 'Sheena Ringo']]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('介绍：没有写时答 null，读不出时拒绝，英文界面取英文', async () => {
    let answer: unknown = { biography: { text: '介绍', source: 'editorial' } };
    const env = setup(data({}), () => answer);
    expect(await env.module.introduction?.('9', 'en')).toBe('介绍');
    expect(env.asked).toEqual([
      ['details', { storefront: 'cn', kind: 'artists', id: '9', language: 'en' }],
    ]);
    answer = { biography: null };
    expect(await env.module.introduction?.('9', 'zh')).toBeNull();
    answer = '别的';
    await expect(env.module.introduction?.('9', 'zh')).rejects.toThrow();
  });

  it('国区没有的艺人按账号地区取资料与头图；账号在国区或没登录时不问，状态未知时拒绝', async () => {
    const signedIn = (storefront: string): AppleAccount => ({
      status: 'signed-in',
      profile: { storefront, name: null, avatar: null, subscribed: true },
    });
    const answer = {
      name: '何韻詩',
      url: 'https://music.apple.com/hk/artist/x/156481011',
      genres: ['廣東歌'],
      image: { url: `${PHOTO}/{w}x{h}{c}.{f}`, width: 3000, height: 3000 },
      biography: { text: '香港唱作歌手', source: 'biography' },
      artworks: {},
    };
    const hk = setup(data({}), () => answer, true, signedIn('hk'));
    expect(await hk.module.regional?.('156481011', 'en')).toMatchObject({
      name: '何韻詩',
      url: answer.url,
      paragraphs: ['香港唱作歌手'],
      genres: ['廣東歌'],
      image: PHOTO,
      wide: { url: PHOTO, crop: 'vf' },
    });
    expect(hk.asked).toEqual([
      ['details', { storefront: 'hk', kind: 'artists', id: '156481011', language: 'en-GB' }],
    ]);

    const banner = { ...answer, artworks: { centeredFullscreenBackground: answer.image } };
    const wide = setup(data({}), () => banner, true, signedIn('us'));
    expect(await wide.module.regional?.('156481011', 'zh')).toMatchObject({
      wide: { url: PHOTO, crop: 'sr' },
    });

    for (const account of [signedIn('cn'), { status: 'signed-out' } as const]) {
      const env = setup(data({}), () => answer, true, account);
      expect(await env.module.regional?.('156481011', 'zh')).toBeNull();
      expect(env.asked).toEqual([]);
    }
    const unknown = setup(data({}), () => answer, true, { status: 'unknown' });
    await expect(unknown.module.regional?.('156481011', 'zh')).rejects.toThrow();
  });

  it('跨地区补查相似艺人：优先港区、缺失或失败时回落美区，并按最多 6 位去重；有头像的带上头像', async () => {
    const hkEnv = setup(data({}), (_op, input) => {
      const store = (input as { storefront?: string }).storefront;
      if (store === 'hk') {
        return {
          shelves: {
            'similar-artists': {
              items: [
                { ...item('216635866', '林俊杰'), image: { url: `${PHOTO}/{w}x{h}{c}.{f}` } },
                item('216635866', '林俊杰'),
                item('64352052', '王力宏'),
              ],
            },
          },
        };
      }
      return { shelves: {} };
    });
    expect(await hkEnv.module.similar?.('300117743', 'zh')).toEqual([
      {
        artist: '林俊杰',
        url: 'https://music.apple.com/cn/artist/x/216635866',
        image: `${PHOTO}/600x600cc.jpg`,
      },
      { artist: '王力宏', url: 'https://music.apple.com/cn/artist/x/64352052' },
    ]);
    expect(hkEnv.asked).toEqual([
      ['details', { storefront: 'hk', kind: 'artists', id: '300117743' }],
    ]);

    const fallbackEnv = setup(data({}), (_op, input) => {
      const store = (input as { storefront?: string }).storefront;
      if (store === 'hk') throw new Error('404');
      return {
        shelves: {
          'similar-artists': {
            items: [item('64352052', 'Leehom Wang')],
          },
        },
      };
    });
    expect(await fallbackEnv.module.similar?.('300117743', 'en')).toEqual([
      { artist: 'Leehom Wang', url: 'https://music.apple.com/cn/artist/x/64352052' },
    ]);
    expect(fallbackEnv.asked).toEqual([
      ['details', { storefront: 'hk', kind: 'artists', id: '300117743', language: 'en-GB' }],
      ['details', { storefront: 'us', kind: 'artists', id: '300117743', language: 'en-GB' }],
    ]);

    const without = setup(data({}), () => ({ shelves: {} }), false);
    expect(await without.module.similar?.('300117743', 'zh')).toEqual([]);
    expect(without.asked).toEqual([]);
  });
});
