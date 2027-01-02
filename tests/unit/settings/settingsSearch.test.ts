import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MessageKey } from '../../../src/i18n/en.ts';
import { BUILTIN_MESSAGES, createTranslate } from '../../../src/i18n/translate.ts';
import { zhCN } from '../../../src/i18n/zhCN.ts';
import { NO_STORED_OPTIONS } from '../../../src/immersive/backdrop/backdropOptions.ts';
import { backdropRowsOf } from '../../../src/immersive/backdrop/backdropRows.ts';
import { SETTINGS_INDEX } from '../../../src/settings/settingsIndex.ts';
import { SETTINGS_SUBPAGE_LABELS } from '../../../src/settings/settingsNav.ts';
import { hasPinyin } from '../../../src/settings/settingsPinyin.ts';
import { searchSettings } from '../../../src/settings/settingsSearch.ts';

const SECTIONS = [
  { id: 'general', label: 'settings.groupGeneral' },
  { id: 'appearance', label: 'settings.groupAppearance' },
  { id: 'playback', label: 'settings.groupPlayback' },
  { id: 'immersive', label: 'settings.groupImmersive' },
  { id: 'lyrics', label: 'lyrics.region' },
  { id: 'music', label: 'place.online' },
  { id: 'update', label: 'settings.groupUpdate' },
  { id: 'about', label: 'settings.groupAbout' },
] as const;

const chinese = createTranslate(BUILTIN_MESSAGES['zh-CN'], {});
const english = createTranslate(BUILTIN_MESSAGES.en, {});

const find = (query: string, t = chinese) =>
  searchSettings(query, t, SECTIONS).map(({ title, path }) =>
    path ? `${path} › ${title}` : title,
  );

const GRAIN = '外观 › 窗口背景 › 磨砂颗粒';

describe('searchSettings', () => {
  it('按名称查找，写出所在的分区与卡', () => {
    expect(find('磨砂颗粒')).toEqual([GRAIN]);
    expect(find('译文字号')).toContain('歌词 › 主视图歌词 › 译文字号');
    expect(find('不存在的设置')).toEqual([]);
    expect(find('  ')).toEqual([]);
  });

  it('按选项名与英文名称也能查找到', () => {
    expect(find('acrylic')).toEqual(['外观 › 窗口背景 › 材质']);
    expect(find('zoom')).toContain('外观 › 界面缩放');
    expect(find('zoom', english)[0]).toBe('Appearance › Interface zoom');
  });

  it.each(['moshakeli', 'mosh', 'mskl', 'moskl', "mo'sha'ke'li", 'mo sha ke li', 'MoSha'])(
    '拼音 %s 查找到磨砂颗粒',
    (query) => {
      expect(find(query)).toContain(GRAIN);
    },
  );

  it('多音字的每个读音都能匹配，漏了字母的拼音不匹配', () => {
    expect(find('yinyuehuancun')).toEqual(find('yinlehuancun'));
    expect(find('yinyuehuancun')).toEqual(['常规 › 在线音乐缓存']);
    expect(find('mosakeli')).toEqual([]);
  });

  it('名称匹配排在拼音匹配前面，全拼排在首字母前面', () => {
    const hits = find('动效');
    expect(hits[0]).toBe('外观 › 动效');
    const letters = find('yanse');
    expect(letters[0]).toBe('外观 › 颜色模式');
  });

  it('几个词都要匹配，其中一个可以匹配所在的位置；只匹配位置的不算', () => {
    expect(find('沉浸 模糊')).toContain('沉浸视图 › 背景选项 › 模糊');
    expect(find('窗口背景')).toEqual(['外观 › 窗口背景']);
  });

  it('按设备、音轨名称或拼音能找到空间音频，默认音质仍单独列出', () => {
    for (const query of ['耳机', '扬声器', '双耳', '立体声下混', 'dubi', 'Dolby Atmos'])
      expect(find(query)).toContain('在线音乐 › Apple Music 空间音频');
    expect(find('默认音质')).toEqual(['在线音乐 › 默认音质']);
  });

  it('各平台的账号、收藏保存位置与模块按平台名和拼音能找到', () => {
    expect(find('QQ 音乐')).toEqual(
      expect.arrayContaining(['在线音乐 › QQ 音乐账号', '在线音乐 › 在线音乐模块']),
    );
    expect(find('哔哩哔哩')).toContain('在线音乐 › 哔哩哔哩账号');
    expect(find('kugou')).toContain('在线音乐 › 酷狗账号');
    expect(find('设备管理')).toEqual(['在线音乐 › Apple Music 账号']);
    expect(find('收藏')).toContain('在线音乐 › 网易云账号 › 收藏保存位置');
  });

  it('启动时打开的「上次的页面」与 Coverflow 的快捷键能找到', () => {
    expect(find('上次的页面')).toEqual(['常规 › 启动时打开']);
    const sections = [...SECTIONS, { id: 'shortcuts', label: 'settings.groupShortcuts' } as const];
    expect(searchSettings('coverflow', chinese, sections).map(({ title }) => title)).toContain(
      'Coverflow',
    );
  });

  it('响度均衡可按中英文名称、拼音和 ReplayGain 查找', () => {
    for (const term of [
      '响度均衡',
      '音量平衡',
      'xiangdujunheng',
      'ReplayGain',
      'loudness normalization',
    ])
      expect(find(term)).toContain('播放 › 响度均衡');
    expect(find('均衡 Apple')).toContain('播放 › 响度均衡 › 均衡 Apple Music 歌曲');
  });

  it('可用名称或拼音找到声谱图缓存', () => {
    for (const name of ['声谱图缓存', 'shengputu'])
      expect(find(name)).toContain('常规 › 声谱图缓存');
  });

  it('没有列在目录里的分区不出现在结果里', () => {
    const without = SECTIONS.filter(({ id }) => id !== 'music');
    expect(searchSettings('默认音质', chinese, SECTIONS)).toHaveLength(1);
    expect(searchSettings('默认音质', chinese, without)).toEqual([]);
  });
});

/** 画设置卡与设置行的组件。标题写成 `title={t('…')}` 或 `label={t('…')}` */
const TITLED =
  /<(?:Settings(?:Card|Row|Expander|ActionCard|SliderRow)|NumberSetting|CacheUsageCard|UserDataCard)\s(?:[\s\S]{0,240}?\s)??(?:title|label)=\{t\('([^']+)'\)\}/g;

/** 不列进清单的行：只显示状态或操作结果的，以及名称与上一行相同、只多写了单位的 */
const NOT_LISTED = new Set([
  'lyrics.translationFontSize',
  'online.lxVersion',
  'settings.fontPreview',
  'libraryMirror.cached',
  'lyrics.cachedLyrics',
  // 正式构建里没有
  'songTransitions.forced',
  // 打开智能过渡后才有
  'songTransitions.limits',
  // 只在引导里出现
  'update.statusTitle',
]);

describe('SETTINGS_INDEX', () => {
  const listed = new Set<string>(SETTINGS_INDEX.map((entry) => entry.title));

  it('源码里每个设置的标题都在清单里', () => {
    const found = ['src/settings', 'src/app'].flatMap((folder) =>
      readdirSync(folder)
        .filter((name) => name.endsWith('.tsx'))
        .flatMap((name) =>
          [...readFileSync(`${folder}/${name}`, 'utf8').matchAll(TITLED)].map(
            ([, key = '']) => key,
          ),
        ),
    );
    expect(found).toContain('settings.outputBuffer');
    expect(found).toContain('subtitles.effect');
    const subpages = new Set<string>(Object.values(SETTINGS_SUBPAGE_LABELS));
    const missing = found.filter(
      (key) => !listed.has(key) && !subpages.has(key) && !NOT_LISTED.has(key),
    );
    expect([...new Set(missing)]).toEqual([]);
  });

  it('沉浸视图各背景渲染器的选项都在清单里', () => {
    const audio = { ...NO_STORED_OPTIONS, mesh: { audio: true }, glitter: { audio: true } };
    const labels = (['mesh', 'flow', 'glitter', 'titanium', 'isolation'] as const).flatMap(
      (renderer) => backdropRowsOf(renderer, audio).map((row): MessageKey => row.label),
    );
    expect(labels.filter((label) => !listed.has(label))).toEqual([]);
  });

  it('名称与选项名用到的汉字都有拼音', () => {
    const keys = [
      ...SETTINGS_INDEX.flatMap((entry) => [entry.title, ...entry.words]),
      ...SECTIONS.map(({ label }) => label),
      ...Object.values(SETTINGS_SUBPAGE_LABELS),
    ];
    const characters =
      keys
        .map((key) => zhCN[key])
        .join('')
        .match(/\p{Script=Han}/gu) ?? [];
    expect([...new Set(characters)].filter((character) => !hasPinyin(character))).toEqual([]);
  });
});
