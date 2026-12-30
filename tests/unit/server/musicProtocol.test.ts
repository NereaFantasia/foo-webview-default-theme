import { describe, expect, it } from 'vitest';
import {
  MUSIC_FAILURE_LIMIT,
  readMusicListResult,
  readMusicLoginCode,
  readMusicLxAuth,
  readMusicLoginState,
  readMusicReply,
  readMusicResource,
  readMusicSearchResult,
  readMusicStatus,
  readMusicStreamFailures,
  readMusicTracks,
} from '../../../src/server/musicProtocol.ts';
import {
  MUSIC_PLATFORMS,
  readMusicAlbum,
  readMusicPlaylist,
} from '../../../src/server/musicObjects.ts';
import { musicAlbum, musicPlaylist, musicStatusSources } from '../../fixtures/music.ts';

const REF = { platform: 'wy', id: '0012' };
const SIGNED_OUT = { unblock: false, lxHosted: false };
const SERVER = { url: 'http://127.0.0.1:9527/', username: null, hasToken: false };
/** 配置文件读得出来时才有 lxServer；各平台的一项照平台列表给 */
const withServer = <T extends { lx: string; platforms: readonly string[] }>(value: T) => ({
  ...SIGNED_OUT,
  lxServer: ['ready', 'catalog-unavailable'].includes(value.lx) ? SERVER : null,
  sources: musicStatusSources(MUSIC_PLATFORMS.filter((item) => value.platforms.includes(item))),
  ...value,
});
const TRACK = {
  ref: REF,
  title: '歌曲',
  subtitle: null,
  artists: [
    { ref: { platform: 'wy', id: '7' }, name: '艺人甲' },
    { ref: null, name: '艺人乙' },
  ],
  album: { ref: null, title: '专辑' },
  durationMs: 218277,
  artwork: null,
  qualities: ['128k', 'flac'],
  access: 'vip',
};
const PAGE = { items: [TRACK], nextCursor: null, total: null, discardedCount: 0 };
const ALBUM = {
  ref: { platform: 'wy', id: '2098348' },
  title: 'modal soul',
  artists: [{ ref: { platform: 'wy', id: '162138' }, name: 'Nujabes' }],
  artwork: 'https://p4.music.126.net/l3rg9NXB6l6IOKFwCTYCPw==/1.jpg',
  releaseDate: '2005-11-11',
  trackCount: 14,
  kind: 'album',
};
const ARTIST = {
  ref: { platform: 'wy', id: '162138' },
  name: 'Nujabes',
  avatar: null,
  albumCount: 51,
  trackCount: 381,
};
const PLAYLIST = {
  ref: { platform: 'wy', id: '98567044' },
  title: 'Nujabes - Luv (sic) Pt.1~Pt.6',
  cover: 'https://p1.music.126.net/FO-WAVfIfIdQmDwCG92IPw==/2.jpg',
  trackCount: 46,
  kind: 'playlist',
  description: 'Nujabes Luv(sic) Pt.1-Pt.6 全收录',
  playCount: 1597042,
  updateNote: null,
};
const ITEMS = { album: ALBUM, artist: ARTIST, playlist: PLAYLIST };
const RESOURCE = {
  ref: REF,
  url: 'https://audio.example.test/12?signature=temporary',
  requestedQuality: 'flac',
  actualQuality: null,
  expiresAt: null,
  unblocked: true,
};

describe('音乐传输协议读取', () => {
  it('重建公开字段，保留字符串身份、未知值和完整署名', () => {
    const result = readMusicSearchResult(
      {
        ...PAGE,
        items: [{ ...TRACK, songInfo: { secret: 'private' }, ref: { ...REF, songmid: 12 } }],
        upstream: { private: true },
      },
      'track',
    );
    expect(result).toEqual(PAGE);
    expect(result?.items[0].ref.id).toBe('0012');
    expect(readMusicResource({ ...RESOURCE, headers: { Cookie: 'private' } })).toEqual(RESOURCE);
    // 音源名可有可无；不是字符串或是空的就当没有
    expect(readMusicResource({ ...RESOURCE, sourceName: '野花' })).toEqual({
      ...RESOURCE,
      sourceName: '野花',
    });
    for (const sourceName of [7, ' ', null])
      expect(readMusicResource({ ...RESOURCE, sourceName })).toEqual(RESOURCE);
  });

  it.each([
    { platforms: ['wy', 'tx', 'kw'], ncm: 'loaded', lx: 'ready' },
    { platforms: ['wy'], ncm: 'installed', lx: 'unconfigured' },
    { platforms: ['wy'], ncm: 'failed', lx: 'invalid-config' },
    { platforms: ['tx'], ncm: 'missing', lx: 'ready' },
    { platforms: [], ncm: 'missing', lx: 'catalog-unavailable' },
  ])('读取一致的配置状态 $ncm $lx', (value) => {
    const full = withServer(value);
    expect(readMusicStatus({ ...full, token: 'private' })).toEqual(full);
  });

  it('账号只交出昵称与会员，凭据不进状态；两项都可以未知', () => {
    const base = withServer({ platforms: ['wy'], ncm: 'loaded', lx: 'unconfigured' });
    const [netease] = base.sources;
    const signed = (account: unknown) => ({ ...base, sources: [{ ...netease, account }] });
    expect(
      readMusicStatus(signed({ nickname: '听众', vip: true, cookie: 'MUSIC_U=private' })),
    ).toEqual(signed({ nickname: '听众', vip: true }));
    expect(readMusicStatus(signed({ nickname: null, vip: null }))).toEqual(
      signed({ nickname: null, vip: null }),
    );
    for (const account of ['x', { nickname: '', vip: null }, { nickname: '听众' }])
      expect(readMusicStatus(signed(account))).toBeNull();
    expect(readMusicStatus({ ...base, unblock: 'true' })).toBeNull();
    expect(readMusicStatus({ platforms: ['wy'], ncm: 'loaded', lx: 'unconfigured' })).toBeNull();
  });

  it('每个平台一项，标出提供它的模块；能力只收认得的种类', () => {
    const base = withServer({ platforms: ['wy', 'tx'], ncm: 'loaded', lx: 'unconfigured' });
    const [netease, other] = base.sources;
    const qq = { ...other, module: 'qq', capabilities: { ...other.capabilities, tracks: true } };
    expect(readMusicStatus({ ...base, sources: [netease, qq] })).toEqual({
      ...base,
      sources: [netease, qq],
    });
    const m4a = { ...qq, capabilities: { ...qq.capabilities, audioExtension: 'm4a' } };
    expect(readMusicStatus({ ...base, sources: [netease, m4a] })).toEqual({
      ...base,
      sources: [netease, m4a],
    });
    for (const sources of [
      [netease],
      [netease, netease],
      [netease, { ...qq, platform: 'kg' }],
      [netease, { ...qq, module: 'QQ 音乐' }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, search: ['track', 'video'] } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, tracks: 'yes' } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, audioExtension: 'ogg' } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, videos: false } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, download: false } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, favorites: ['track', 'radio'] } }],
      [netease, { ...qq, capabilities: { ...qq.capabilities, favoriteWrites: 'track' } }],
    ])
      expect(readMusicStatus({ ...base, sources })).toBeNull();
  });

  it('混音能力仅用于 Apple 歌曲，缺省时兼容未声明混音的模块', () => {
    const base = withServer({ platforms: ['am'], ncm: 'missing', lx: 'unconfigured' });
    const [source] = base.sources;
    const withMixes = (mixes: unknown, audioExtension = 'm4a') =>
      readMusicStatus({
        ...base,
        sources: [{ ...source, capabilities: { ...source.capabilities, audioExtension, mixes } }],
      });
    expect(withMixes(undefined)?.sources[0]?.capabilities.mixes).toBeUndefined();
    expect(withMixes(['downmix', 'binaural'])?.sources[0]?.capabilities.mixes).toEqual([
      'binaural',
      'downmix',
    ]);
    for (const invalid of ['binaural', ['downmix', 'downmix'], ['joc'], ['stereo']]) {
      expect(withMixes(invalid)).toBeNull();
    }
  });

  it('曲目是视频的平台在能力里标 videos，省略即不是', () => {
    const base = withServer({ platforms: ['wy', 'tx'], ncm: 'loaded', lx: 'unconfigured' });
    const [netease, other] = base.sources;
    const videos = {
      ...other,
      module: 'bilibili',
      capabilities: { ...other.capabilities, videos: true, download: true },
    };
    expect(readMusicStatus({ ...base, sources: [netease, videos] })).toEqual({
      ...base,
      sources: [netease, videos],
    });
  });

  it('能读账号收藏的平台在能力里列出种类，省略即没有', () => {
    const base = withServer({ platforms: ['wy', 'tx'], ncm: 'loaded', lx: 'unconfigured' });
    const [netease, other] = base.sources;
    const favorites = {
      ...netease,
      capabilities: {
        ...netease.capabilities,
        favorites: ['track', 'playlist'],
        favoriteWrites: ['track'],
      },
    };
    expect(readMusicStatus({ ...base, sources: [favorites, other] })).toEqual({
      ...base,
      sources: [favorites, other],
    });
  });

  it('lxServer 只给地址、用户名与有没有令牌，并与配置状态一致', () => {
    const ready = withServer({ platforms: ['tx'], ncm: 'missing', lx: 'ready' });
    const server = { url: 'http://nas.local:9527/', username: '听众', hasToken: true };
    expect(readMusicStatus({ ...ready, lxServer: { ...server, userToken: 'x' } })).toEqual({
      ...ready,
      lxServer: server,
    });
    for (const lxServer of [
      null,
      { ...server, url: 'ftp://nas.local/' },
      { ...server, hasToken: 'yes' },
      { ...server, username: '' },
    ])
      expect(readMusicStatus({ ...ready, lxServer })).toBeNull();
    const unconfigured = withServer({ platforms: [], ncm: 'missing', lx: 'unconfigured' });
    expect(readMusicStatus({ ...unconfigured, lxServer: server })).toBeNull();
    // 托管时没有自建连接；托管只在有记录可读或已就绪时成立。
    const hosted = { ...ready, lxServer: null, lxHosted: true };
    expect(readMusicStatus(hosted)).toEqual(hosted);
    expect(readMusicStatus({ ...hosted, lxServer: server })).toBeNull();
    expect(readMusicStatus({ ...unconfigured, lxHosted: true })).toBeNull();
    expect(readMusicStatus({ ...ready, lxHosted: undefined })).toBeNull();
    expect(readMusicLxAuth({ auth: 'valid' })).toBe('valid');
    expect(readMusicLxAuth({ auth: 'ok' })).toBeNull();
  });

  it('扫码登录只认 PNG 二维码与已知的扫码状态', () => {
    const code = { key: 'f2a1-unikey', image: 'data:image/png;base64,iVBORw0KGgo=' };
    expect(readMusicLoginCode({ ...code, url: 'https://music.163.com/login' })).toEqual(code);
    for (const patch of [
      { key: '' },
      { image: 'https://example.test/qr.png' },
      { image: 'data:image/svg+xml;base64,PHN2Zz4=' },
      { image: `data:image/png;base64,${'A'.repeat(65536)}` },
    ])
      expect(readMusicLoginCode({ ...code, ...patch })).toBeNull();
    expect(readMusicLoginState({ state: 'signed-in', cookie: 'MUSIC_U=private' })).toBe(
      'signed-in',
    );
    expect(readMusicLoginState({ state: 'other' })).toBeNull();
  });

  it.each([
    { platforms: ['wy'], ncm: 'missing', lx: 'unconfigured' },
    { platforms: [], ncm: 'installed', lx: 'unconfigured' },
    { platforms: ['wy', 'wy'], ncm: 'loaded', lx: 'unconfigured' },
    { platforms: ['unknown'], ncm: 'missing', lx: 'ready' },
    { platforms: [], ncm: 'missing', lx: 'ready' },
    { platforms: [], ncm: 'other', lx: 'unconfigured' },
    { platforms: [], ncm: 'missing', lx: 'other' },
  ])('拒绝矛盾或未知的配置状态 %#', (value) => {
    expect(readMusicStatus(withServer(value))).toBeNull();
  });

  it('lxserver 没配置时，来源包提供的平台照样列出', () => {
    expect(
      readMusicStatus(withServer({ platforms: ['tx'], ncm: 'missing', lx: 'unconfigured' })),
    ).toMatchObject({ platforms: ['tx'], lx: 'unconfigured' });
  });

  it('没就绪的 lxserver 照样列出平台并标原因，不算进能用的平台；标了的与能用的平台对不上时拒绝', () => {
    const [kw, kg] = musicStatusSources(['kw', 'kg']).map((source) => ({
      ...source,
      unavailable: 'invalid-config',
    }));
    const value = {
      ...withServer({ platforms: [], ncm: 'missing', lx: 'invalid-config' }),
      sources: [kw, kg],
    };
    expect(readMusicStatus(value)).toMatchObject({
      platforms: [],
      sources: [
        { platform: 'kw', unavailable: 'invalid-config' },
        { platform: 'kg', unavailable: 'invalid-config' },
      ],
    });
    expect(readMusicStatus({ ...value, platforms: ['kw'] })).toBeNull();
    expect(
      readMusicStatus({ ...value, sources: [{ ...kw, unavailable: 'broken' }, kg] }),
    ).toBeNull();
  });

  it.each([
    { title: 42 },
    { title: null },
    { subtitle: '' },
    { artists: null },
    { artists: [{ ref: null, name: '' }] },
    { artists: [{ ref: { platform: 'unknown', id: '7' }, name: '艺人' }] },
    { artists: Array.from({ length: 101 }, () => ({ ref: null, name: '艺人' })) },
    { album: { ref: null, title: '' } },
    { album: { ref: { platform: 'wy' }, title: '专辑' } },
    { durationMs: -1 },
    { durationMs: 1.5 },
    { durationMs: Number.POSITIVE_INFINITY },
    { artwork: 'file:///private' },
    { artwork: 'https://user:pass@example.test/a' },
    { access: 'free-trial' },
    { access: undefined },
    { qualities: ['flac', 'flac'] },
    { qualities: ['unknown'] },
    { ref: { ...REF, id: 12 } },
    { ref: { ...REF, platform: 'unknown' } },
    { ref: { ...REF, id: 'x'.repeat(257) } },
    { title: 'x'.repeat(2049) },
  ])('拒绝不合法曲目字段，不把坏数据变成空搜索结果 %#', (patch) => {
    expect(readMusicSearchResult({ ...PAGE, items: [{ ...TRACK, ...patch }] }, 'track')).toBeNull();
  });

  it.each([
    { nextCursor: 2 },
    { nextCursor: '' },
    { nextCursor: 'page 2' },
    { nextCursor: 'x'.repeat(257) },
    { total: -1 },
    { total: 1.5 },
    { discardedCount: -1 },
    { discardedCount: 20 },
    { items: [], discardedCount: 1 },
    { items: [TRACK, TRACK] },
    {
      items: Array.from({ length: 21 }, (_, i) => ({ ...TRACK, ref: { ...REF, id: String(i) } })),
    },
  ])('拒绝不合法分页、超量和重复身份 %#', (patch) => {
    expect(readMusicSearchResult({ ...PAGE, ...patch }, 'track')).toBeNull();
  });

  it.each(['album', 'artist', 'playlist'] as const)('按类别重建%s的公开字段', (kind) => {
    const page = { ...PAGE, items: [ITEMS[kind]] };
    const extra = { ...page, items: [{ ...ITEMS[kind], upstream: { private: true } }] };
    expect(readMusicSearchResult(extra, kind)).toEqual(page);
  });

  it('专辑的种类可以是合集，版本类别省略或在已知的五种里', () => {
    const compilation = { ...ALBUM, kind: 'compilation' };
    expect(readMusicSearchResult({ ...PAGE, items: [compilation] }, 'album')?.items).toEqual([
      compilation,
    ]);
    for (const subType of ['studio', 'live', 'remix', 'instrumental', 'demo']) {
      const items = [{ ...ALBUM, subType }];
      expect(readMusicSearchResult({ ...PAGE, items }, 'album')?.items).toEqual(items);
    }
    expect(
      readMusicSearchResult({ ...PAGE, items: [ALBUM] }, 'album')?.items[0],
    ).not.toHaveProperty('subType');
  });

  it('专辑与歌单可以带动态封面；首帧可以没有，读不出时只缺这一项', () => {
    const motion = { video: 'https://example.com/a.m3u8', frame: 'https://example.com/a.jpg' };
    expect(readMusicAlbum(musicAlbum('1', { motion }))?.motion).toEqual(motion);
    expect(
      readMusicPlaylist({ ...musicPlaylist('1'), motion: { ...motion, frame: 7 } })?.motion,
    ).toEqual({ ...motion, frame: null });
    // 上沿不播放的一截要在画面以内，超出时按整幅播放
    const cut = (skipTop: number) =>
      readMusicAlbum(musicAlbum('1', { motion: { ...motion, skipTop } }))?.motion;
    expect(cut(0.34)).toEqual({ ...motion, skipTop: 0.34 });
    expect(cut(1)).toEqual(motion);
    const broken = readMusicAlbum({ ...musicAlbum('1'), motion: { video: 'file:///a.m3u8' } });
    expect(broken).toEqual(musicAlbum('1'));
  });

  it('歌单可以带更新时间、一句话介绍与竖版海报，读不出时只缺那一项', () => {
    const poster = 'https://example.com/tall.jpg';
    const posterMotion = { video: 'https://example.com/tall.m3u8', frame: poster };
    const given = { updatedAt: 5, summary: '一句话', poster, posterMotion };
    expect(readMusicPlaylist(musicPlaylist('1', given))).toMatchObject(given);
    const broken = {
      ...musicPlaylist('1'),
      updatedAt: '昨天',
      summary: '',
      poster: 'tall.jpg',
      posterMotion: { video: '' },
    };
    expect(readMusicPlaylist(broken)).toEqual(musicPlaylist('1'));
  });

  it('专辑列表可以附带介绍、版权行与相关专辑；坏的那一项单独略过，别的列表不收', () => {
    const page = { items: [], nextCursor: null, total: 0, discardedCount: 0 };
    const about = {
      description: '第一段\n\n第二段',
      summary: '一句话',
      genre: 7,
      copyright: '℗ 2026',
      label: 'Hydeout',
      editions: ['Dolby Atmos', 7],
      versions: [musicAlbum('2'), { ref: null }],
      more: 'x',
      similar: [musicAlbum('3')],
      playlists: [musicPlaylist('4'), 7],
      videos: [TRACK, musicAlbum('5')],
    };
    expect(readMusicListResult({ ...page, owner: musicAlbum('1'), about }, 'album')?.about).toEqual(
      {
        description: '第一段\n\n第二段',
        summary: '一句话',
        genre: null,
        copyright: '℗ 2026',
        label: 'Hydeout',
        editions: ['Dolby Atmos'],
        versions: [musicAlbum('2')],
        more: [],
        similar: [musicAlbum('3')],
        playlists: [musicPlaylist('4')],
        videos: [TRACK],
      },
    );
    expect(readMusicListResult({ ...page, owner: musicAlbum('1') }, 'album')).not.toHaveProperty(
      'about',
    );
    expect(
      readMusicListResult({ ...page, owner: musicPlaylist('1'), about }, 'playlist'),
    ).not.toHaveProperty('about');
  });

  it('歌单可以带创建者与合集标记，省略时读出来也没有', () => {
    const series = {
      ...PLAYLIST,
      creator: { ref: null, name: '某 UP 主', avatar: 'https://i0.hdslb.com/face.jpg' },
      series: true,
    };
    expect(readMusicSearchResult({ ...PAGE, items: [series] }, 'playlist')?.items).toEqual([
      series,
    ]);
    const plain = readMusicSearchResult({ ...PAGE, items: [PLAYLIST] }, 'playlist')?.items[0];
    expect(plain).not.toHaveProperty('creator');
    expect(plain).not.toHaveProperty('series');
  });

  it('歌单的版本标记可省略；给了就原样交出，空串或过长时整项拒绝', () => {
    const read = (patch: object) =>
      readMusicSearchResult({ ...PAGE, items: [{ ...PLAYLIST, ...patch }] }, 'playlist');
    expect(read({ revision: '1.2.3' })?.items[0]).toMatchObject({ revision: '1.2.3' });
    expect(read({})?.items[0]).not.toHaveProperty('revision');
    expect(read({ revision: '' })).toBeNull();
    expect(read({ revision: 'x'.repeat(129) })).toBeNull();
  });

  it('按请求的类别读，别的类别的对象当格式错误', () => {
    expect(readMusicSearchResult({ ...PAGE, items: [ALBUM] }, 'track')).toBeNull();
    expect(readMusicSearchResult(PAGE, 'album')).toBeNull();
    expect(readMusicSearchResult({ ...PAGE, items: [PLAYLIST] }, 'artist')).toBeNull();
  });

  it.each([
    ['album', { releaseDate: '2005-11' }],
    ['album', { releaseDate: 20051111 }],
    ['album', { artists: [{ ref: null, name: '' }] }],
    ['album', { trackCount: -1 }],
    ['album', { kind: 'boxset' }],
    ['album', { subType: 'acoustic' }],
    ['album', { subType: null }],
    ['artist', { name: '' }],
    ['artist', { avatar: 'ftp://example.test/a.jpg' }],
    ['artist', { albumCount: 1.5 }],
    ['playlist', { cover: 'javascript:alert(1)' }],
    ['playlist', { title: ' ' }],
    ['playlist', { kind: 'radio' }],
    ['playlist', { playCount: -1 }],
    ['playlist', { description: 3 }],
    ['playlist', { creator: { ref: null, name: '' } }],
    ['playlist', { series: false }],
  ] as const)('拒绝不合法的%s字段 %#', (kind, patch) => {
    const items = [{ ...ITEMS[kind], ...patch }];
    expect(readMusicSearchResult({ ...PAGE, items }, kind)).toBeNull();
  });

  it('在线列表按请求的类别读列表本身，曲目一页最多 1000 条', () => {
    const many = Array.from({ length: 1000 }, (_, index) => ({
      ...TRACK,
      ref: { platform: 'wy', id: String(index + 1) },
    }));
    const page = { ...PAGE, items: many, owner: PLAYLIST };
    expect(readMusicListResult({ ...page, owner: { ...PLAYLIST, extra: 1 } }, 'playlist')).toEqual(
      page,
    );
    expect(readMusicListResult(page, 'album')).toBeNull();
    expect(readMusicListResult({ ...PAGE, owner: null }, 'artist')).toBeNull();
    expect(readMusicListResult({ ...page, discardedCount: 1 }, 'playlist')).toBeNull();
    expect(readMusicListResult({ ...PAGE, items: [ALBUM], owner: ALBUM }, 'album')).toBeNull();
  });

  it.each(['unsupported', 'not-found'])('读出「%s」的失败', (code) => {
    const failure = { code, message: '音源不支持这项操作' };
    expect(readMusicReply({ protocol: 1, success: false, error: failure }, () => null)).toEqual({
      protocol: 1,
      success: false,
      error: failure,
    });
  });

  it('游标原样交回，读取上游给出的总数和真正的空页', () => {
    const more = { ...PAGE, nextCursor: 'offset:20', total: 293, discardedCount: 19 };
    expect(readMusicSearchResult(more, 'track')).toEqual(more);
    const empty = { ...PAGE, items: [] };
    expect(readMusicSearchResult(empty, 'track')).toEqual(empty);
  });

  it.each([
    { url: 'javascript:alert(1)' },
    { url: 'https://user:pass@example.test/a' },
    { url: `https://example.test/${'x'.repeat(2048)}` },
    { requestedQuality: 'unknown' },
    { actualQuality: 'unknown' },
    { expiresAt: -1 },
    { expiresAt: Number.POSITIVE_INFINITY },
    { ref: { ...REF, id: '' } },
    { unblocked: 'true' },
    { unblocked: undefined },
  ])('拒绝不合法播放资源 %#', (patch) => {
    expect(readMusicResource({ ...RESOURCE, ...patch })).toBeNull();
  });

  it('失败信封保留已知错误码，拒绝未知协议和损坏信封', () => {
    const failure = {
      protocol: 1,
      success: false,
      error: { code: 'track-missing', message: '曲目记录缺失' },
    };
    expect(readMusicReply(failure, readMusicResource)).toEqual(failure);
    expect(readMusicReply({ ...failure, protocol: 2 }, readMusicResource)).toBeNull();
    expect(
      readMusicReply({ ...failure, error: { code: 'other', message: '未知' } }, readMusicResource),
    ).toBeNull();
    expect(readMusicReply({ ...failure, success: 'false' }, readMusicResource)).toBeNull();
    expect(readMusicReply({ protocol: 1, success: true, data: {} }, readMusicResource)).toBeNull();
  });

  it('按 ID 取到的曲目逐条重建，坏记录或超量时整批拒绝', () => {
    expect(readMusicTracks([{ ...TRACK, extra: 1 }])).toEqual([TRACK]);
    expect(readMusicTracks([])).toEqual([]);
    expect(readMusicTracks([TRACK, { ...TRACK, title: '' }])).toBeNull();
    expect(readMusicTracks(Array(101).fill(TRACK))).toBeNull();
    expect(readMusicTracks({ items: [TRACK] })).toBeNull();
  });

  it('账号能取到的最高档原样带上；认不出时只缺这一项', () => {
    expect(readMusicTracks([{ ...TRACK, playable: '320k' }])).toEqual([
      { ...TRACK, playable: '320k' },
    ]);
    expect(readMusicTracks([{ ...TRACK, playable: 'jymaster' }])).toEqual([TRACK]);
  });

  it('各档体积可省略；给了就只收档位键与正整数，空对象不留', () => {
    const sized = { ...TRACK, sizes: { '128k': 3493293, flac: 33974272 } };
    expect(readMusicTracks([sized])).toEqual([sized]);
    expect(readMusicTracks([{ ...TRACK, sizes: {} }])).toEqual([TRACK]);
    for (const sizes of [{ master: 1 }, { flac: 0 }, { flac: '32 MB' }, [1], null])
      expect(readMusicTracks([{ ...TRACK, sizes }])).toBeNull();
  });

  it('发行日期与关联 MV 可省略；日期为 null 同省略，MV 要与曲目同一平台', () => {
    const full = { ...TRACK, releaseDate: '2025-10-23', mv: { platform: 'wy', id: '14572641' } };
    expect(readMusicTracks([full])).toEqual([full]);
    expect(readMusicTracks([{ ...TRACK, releaseDate: null }])).toEqual([TRACK]);
    for (const releaseDate of ['2025-10', '20251023', 1761148800000])
      expect(readMusicTracks([{ ...TRACK, releaseDate }])).toBeNull();
    for (const mv of [null, { platform: 'tx', id: 'v0034' }, { platform: 'wy', id: '' }])
      expect(readMusicTracks([{ ...TRACK, mv }])).toBeNull();
  });

  it('翻唱标记可省略；读不出时只缺这一项，原唱里不合格的名字去掉', () => {
    const cover = { ...TRACK, coverOf: { artists: ['周杰伦'] } };
    expect(readMusicTracks([cover])).toEqual([cover]);
    expect(readMusicTracks([{ ...TRACK, coverOf: { artists: ['周杰伦', 7, ''] } }])).toEqual([
      cover,
    ]);
    for (const bad of [null, true, {}, { artists: '周杰伦' }])
      expect(readMusicTracks([{ ...TRACK, coverOf: bad }])).toEqual([TRACK]);
  });

  it('所属合集可省略；读不出或不是同一平台时只缺这一项，曲目照常收下', () => {
    const series = { ...TRACK, series: { platform: 'wy', id: 'season_7811769' } };
    expect(readMusicTracks([series])).toEqual([series]);
    for (const bad of [null, 'season_1', { platform: 'tx', id: 'season_1' }, { platform: 'wy' }])
      expect(readMusicTracks([{ ...TRACK, series: bad }])).toEqual([TRACK]);
  });

  it('同轨画面可省略；清晰度要按画面高度升序、不重复，1 到 16 项', () => {
    const video = { ...TRACK, video: { qualities: [360, 720, 1080] } };
    expect(readMusicTracks([video])).toEqual([video]);
    for (const qualities of [
      [],
      [720, 360],
      [720, 720],
      [0],
      [480.5],
      Array.from({ length: 17 }, (_, at) => at + 1),
    ])
      expect(readMusicTracks([{ ...TRACK, video: { qualities } }])).toBeNull();
    expect(readMusicTracks([{ ...TRACK, video: null }])).toBeNull();
  });

  it('播放次数与署名头像可省略；给了次数要是非负整数，头像要是 http(s) 地址', () => {
    const full = {
      ...TRACK,
      playCount: 17797242,
      artists: [{ ref: null, name: 'UP 主', avatar: 'https://i0.hdslb.com/bfs/face/a.jpg' }],
    };
    expect(readMusicTracks([full])).toEqual([full]);
    for (const playCount of [-1, 1.5, '3', null])
      expect(readMusicTracks([{ ...TRACK, playCount }])).toBeNull();
    for (const avatar of ['ftp://example.test/a.jpg', '', null])
      expect(
        readMusicTracks([{ ...TRACK, artists: [{ ref: null, name: 'UP 主', avatar }] }]),
      ).toBeNull();
  });

  it('多 P 视频的歌单带上传者、总时长与发布日期，三项都可为 null；坏值整项拒绝', () => {
    const video = {
      owner: { ref: null, name: 'UP 主', avatar: 'https://i0.hdslb.com/bfs/face/a.jpg' },
      durationMs: 47_470_000,
      releaseDate: '2026-09-14',
    };
    for (const shown of [video, { owner: null, durationMs: null, releaseDate: null }]) {
      const items = [{ ...PLAYLIST, video: shown }];
      expect(readMusicSearchResult({ ...PAGE, items }, 'playlist')).toEqual({ ...PAGE, items });
    }
    for (const patch of [
      { owner: { ref: null, name: '' } },
      { durationMs: -1 },
      { releaseDate: '2026-09' },
    ]) {
      const items = [{ ...PLAYLIST, video: { ...video, ...patch } }];
      expect(readMusicSearchResult({ ...PAGE, items }, 'playlist')).toBeNull();
    }
    expect(
      readMusicSearchResult({ ...PAGE, items: [{ ...PLAYLIST, video: null }] }, 'playlist'),
    ).toBeNull();
  });

  it.each([
    ['verification-required', '安全验证'],
    ['terms-required', '接受服务条款'],
  ])('能识别 %s 并保留平台要求的操作', (code, message) => {
    const failure = {
      protocol: 1,
      success: false,
      error: { code, message },
    };
    expect(readMusicReply(failure, () => null)).toEqual(failure);
  });

  it('一批 92 首失败记录可完整读回，供收听事件核对', () => {
    const items = Array.from({ length: 92 }, (_, i) => ({
      seq: i + 1,
      at: i + 1,
      code: 'authentication',
      ref: { platform: 'am', id: String(i + 1) },
    }));
    expect(readMusicStreamFailures({ latest: 92, items, sources: [] })?.items).toEqual(items);
  });

  it('失败记录按序号从旧到新重建，额外字段不进入结果', () => {
    const item = { seq: 5, ref: REF, code: 'unblock-missing', at: 4 };
    const unblocked = { seq: 4, ref: REF, unblocked: true, at: 4 };
    expect(
      readMusicStreamFailures({
        latest: 6,
        items: [item, { ...item, seq: 6, url: 'x' }],
        sources: [
          { ...unblocked, url: 'x' },
          { ...unblocked, seq: 6, unblocked: false, local: true },
        ],
      }),
    ).toEqual({
      latest: 6,
      items: [item, { ...item, seq: 6 }],
      sources: [unblocked, { ...unblocked, seq: 6, unblocked: false, local: true }],
    });
    expect(readMusicStreamFailures({ latest: 0, items: [], sources: [] })).toEqual({
      latest: 0,
      items: [],
      sources: [],
    });
  });

  it.each([
    { latest: 6, items: [{ seq: 6 }, { seq: 5 }] },
    { latest: 6, items: [{ seq: 5 }, { seq: 5 }] },
    { latest: 4, items: [{ seq: 5 }] },
    { latest: 6, items: [{ seq: 5, code: 'other' }] },
    { latest: 6, items: [{ seq: 5, ref: { platform: 'xx', id: '7' } }] },
    { latest: 6, items: [{ seq: 5, at: -1 }] },
    {
      latest: MUSIC_FAILURE_LIMIT + 1,
      items: Array.from({ length: MUSIC_FAILURE_LIMIT + 1 }, (_, index) => ({ seq: index + 1 })),
    },
    { latest: -1, items: [] },
  ])('拒绝乱序、超出最新序号、未知原因与超量的失败记录 %#', ({ latest, items }) => {
    const base = { seq: 1, ref: REF, code: 'unplayable', at: 1 };
    expect(
      readMusicStreamFailures({
        latest,
        items: items.map((patch) => ({ ...base, ...patch })),
        sources: [],
      }),
    ).toBeNull();
  });

  it.each([
    [{ seq: 5, unblocked: 'yes' }],
    [{ seq: 5, unblocked: false, local: false }],
    [{ seq: 7 }],
    [{ seq: 5 }, { seq: 5 }],
    [{ seq: 5, ref: { platform: 'xx', id: '7' } }],
  ])('拒绝来源记录里的非布尔值、乱序与超出最新序号 %#', (...sources) => {
    const base = { seq: 1, ref: REF, unblocked: true, at: 1 };
    expect(
      readMusicStreamFailures({
        latest: 6,
        items: [],
        sources: sources.map((patch) => ({ ...base, ...patch })),
      }),
    ).toBeNull();
    expect(readMusicStreamFailures({ latest: 6, items: [] })).toBeNull();
  });
});
