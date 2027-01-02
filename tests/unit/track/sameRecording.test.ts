import { describe, expect, it } from 'vitest';
import { sameAlbum, sameRelease, sameSong, sameTrack } from '../../../src/track/sameRecording.ts';
import { trackRow } from '../../fixtures/libraryRows.ts';
import { musicAlbum, musicTrack } from '../../fixtures/music.ts';

describe('媒体库曲目与在线曲目是同一首', () => {
  const mine = trackRow('Modal Soul', 'Feather', {
    artist: 'Nujabes feat. Cise Starr',
    duration: 175,
  });
  const theirs = (patch: Parameters<typeof musicTrack>[1]) =>
    musicTrack('1', { title: 'feather', durationMs: 176_500, ...patch });

  it('曲名相同、艺人对上一位、时长差不到 2 秒算同一首', () => {
    expect(sameSong(mine, theirs({}))).toBe(true);
    expect(sameSong(mine, theirs({ artists: [{ ref: null, name: 'Cise Starr' }] }))).toBe(true);
  });

  it('曲名、艺人或时长有一项对不上就不算', () => {
    expect(sameSong(mine, theirs({ title: 'Feather (Remix)' }))).toBe(false);
    expect(sameSong(mine, theirs({ artists: [{ ref: null, name: 'Other' }] }))).toBe(false);
    expect(sameSong(mine, theirs({ durationMs: 177_000 }))).toBe(false);
    expect(sameSong(mine, theirs({ durationMs: null }))).toBe(false);
  });
});

describe('两个平台上的曲目是同一首', () => {
  const by = (name: string, aliases?: readonly string[]) => [
    { ref: null, name, ...(aliases ? { aliases } : {}) },
  ];
  const track = (title: string, artist: string, durationMs: number | null = 240_000) =>
    musicTrack('1', { title, artists: by(artist), durationMs });

  it.each([
    ['orion (猎户座)', 'orion'],
    ['Fortnight (feat. Post Malone)', 'Fortnight'],
    ['灰色と青 ( + 菅田将暉 )', '灰色と青'],
    ['Luv(sic)', 'Luv (Sic)'],
    ['地球儀 - Spinning Globe', '地球儀'],
    ['後來', '后来'],
    ['如烟 (Live)', '如烟-Live'],
    ['晴天 (现场版)', '晴天 (Live)'],
    ['拂晓 Proi Proi', '拂晓'],
    ['푸르던', '푸르던 The Shower'],
    ['Fire! (feat. YUQI ((G)I-DLE), JVKE)', 'Fire!'],
    ['Call your name <Gv>', 'Call your name (Gv)'],
    ['Entertainment -ゴブリンスレイヤー-', 'Entertainment -Goblin Slayer-'],
    ['Bauklötze', 'Bauklotze'],
    ['故梦（Cover 橙翼）', '故梦'],
    ['DDU-DU DDU-DU (Japanese Ver.)', 'DDU-DU DDU-DU -JP Ver.-'],
  ])('译名、客串、标点与繁简的写法不同仍是同一首：%s / %s', (left, right) => {
    expect(sameTrack(track(left, '米津玄師'), track(right, '米津玄師'))).toBe(true);
  });

  it.each([
    ['Luv(sic.), Pt. 3 (Instrumentals)', 'Luv (sic.) pt3'],
    ['晴天 (Live)', '晴天'],
    ["Style (Taylor's Version)", 'Style'],
    ['后来 (女声版)', '后来'],
    ['Moments_Inst', 'Moments'],
    ['Idol (TV Size)', 'Idol'],
    ['拂晓 Live', '拂晓'],
    ['DDU-DU DDU-DU (JP Ver.)', 'DDU-DU DDU-DU'],
  ])('版本不同不是同一首，时长相同也一样：%s / %s', (left, right) => {
    expect(sameTrack(track(left, 'Nujabes'), track(right, 'Nujabes'))).toBe(false);
  });

  it('附着的外文名：时长差得多，或两边的外文名不同时，不算同一首', () => {
    const proi = track('拂晓 Proi Proi', 'HOYO-MiX', 238_000);
    expect(sameTrack(proi, track('拂晓', 'HOYO-MiX', 240_500))).toBe(false);
    expect(sameTrack(proi, track('拂晓 Daybreak', 'HOYO-MiX', 238_000))).toBe(false);
  });

  it('翻唱的曲名与时长都相同，艺人不同，不是同一首', () => {
    expect(sameTrack(track('退后', '周杰伦', 261_000), track('退后', '发财榴莲', 260_728))).toBe(
      false,
    );
  });

  it('艺人的写法不同时按别名认；一边是外文名、一边是本名时要求时长几乎相同', () => {
    const chinese = musicTrack('1', {
      title: '晴天',
      artists: by('周杰伦', ['Jay Chou']),
      durationMs: 269_000,
    });
    expect(sameTrack(chinese, track('晴天', 'Jay Chou', 270_500))).toBe(true);
    expect(sameTrack(chinese, track('晴天', 'Jay Park', 269_000))).toBe(false);
    const native = track('燕尾蝶', '宋雨琦', 239_354);
    expect(sameTrack(native, track('燕尾蝶', 'YUQI', 239_000))).toBe(true);
    expect(sameTrack(native, track('燕尾蝶', 'YUQI', 241_000))).toBe(false);
  });

  it('一边的曲名是另一边的别名时算同一首；两边只有别名相同时不算，版本不同时也不算', () => {
    const named = (title: string, aliases: readonly string[]) =>
      musicTrack('1', { title, aliases, artists: by('米津玄師') });
    expect(
      sameTrack(named('打上花火', ['Uchiage Hanabi']), track('Uchiage Hanabi', '米津玄師')),
    ).toBe(true);
    expect(sameTrack(named('春雷', ['电影主题曲']), named('海の幽霊', ['电影主题曲']))).toBe(false);
    expect(
      sameTrack(named('打上花火 (Live)', ['Uchiage Hanabi']), track('Uchiage Hanabi', '米津玄師')),
    ).toBe(false);
  });

  it('真名后面缀了符号的是另一个账号', () => {
    expect(sameTrack(track('晴天', '周杰伦♚'), track('晴天', '周杰伦'))).toBe(false);
    expect(sameTrack(track('晴天', '周杰伦.'), track('晴天', '周杰伦'))).toBe(false);
    expect(sameTrack(track('化', 'COOL & CREATE'), track('化', 'COOL&CREATE'))).toBe(true);
  });

  it('QQ 音乐写在署名括号里的外文名不影响认人', () => {
    expect(sameTrack(track('化', '凋叶棕 (without leaf)'), track('化', '凋叶棕'))).toBe(true);
  });

  it('时长差 3 秒以上不算；有一边没给时长时不比', () => {
    const one = track('晴天', '周杰伦', 269_000);
    expect(sameTrack(one, track('晴天', '周杰伦', 271_900))).toBe(true);
    expect(sameTrack(one, track('晴天', '周杰伦', 272_000))).toBe(false);
    expect(sameTrack(one, track('晴天', '周杰伦', null))).toBe(true);
  });

  it('曲名全在括号里或只有标点时按原文比', () => {
    expect(sameTrack(track('(序)', '周杰伦'), track('(尾声)', '周杰伦'))).toBe(false);
    expect(sameTrack(track('???', '周杰伦'), track('!!!', '周杰伦'))).toBe(false);
    expect(sameTrack(track('△ (Live)', '周杰伦'), track('■ (Live)', '周杰伦'))).toBe(false);
  });
});

it('两个平台上的专辑：繁简、标点、后缀不同与别名相同仍是同一张，版本不同不是', () => {
  const album = (title: string) =>
    musicAlbum('1', { title, artists: [{ ref: null, name: '孙燕姿' }] });
  expect(sameAlbum(album('風箏'), album('风筝'))).toBe(true);
  expect(sameAlbum(album('1989'), album("1989 (Taylor's Version)"))).toBe(false);

  const titled = (title: string, aliases?: readonly string[], name = 'RD-Sounds') =>
    musicAlbum('1', {
      title,
      artists: [{ ref: null, name }],
      ...(aliases ? { aliases } : {}),
    });
  // Apple 给单曲与 EP 的标题加后缀
  expect(sameAlbum(titled('On Seeking U - Single'), titled('On Seeking U'))).toBe(true);
  expect(sameAlbum(titled('Susume'), titled('薦', ['Susume']))).toBe(true);
  expect(sameAlbum(titled('■ (配信版)'), titled('△ (配信版)'))).toBe(false);
  expect(sameAlbum(titled('精选 (上)'), titled('精选 (下)'))).toBe(false);
});

it('黑胶版与原版曲目相同，算同一张；黑胶版的现场仍不是', () => {
  const album = (title: string) => musicAlbum('1', { title });
  expect(sameRelease(album('风筝（黑胶版）'), album('风筝'))).toBe(true);
  expect(sameRelease(album('风筝 (Live)（黑胶版）'), album('风筝'))).toBe(false);
});

it.each([
  ['夢 (梦)', '夢', true],
  ['原神 - 风的来信', '原神 - 悯宥慈怜之垠', false],
  ['行于命途 Vol.2', '行于命途2 Experience the Paths Vol.2', true],
  ['オリジナル・サウンドトラック2', 'オリジナル・サウンドトラック', false],
  ['Ghost II', 'Ghost', false],
  ['■ (配信版)', '△ (配信版)', false],
  ['如烟 - Live', '如烟', false],
  ['Nujabes 精选', '精选', true],
])('同一位艺人的专辑，标题只是写法不同：%s 与 %s', (a, b, same) => {
  const album = (title: string) =>
    musicAlbum('1', { title, artists: [{ ref: null, name: 'Nujabes' }] });
  expect(sameRelease(album(a), album(b))).toBe(same);
});
