import type { MessageKey } from '../i18n/en.ts';
import { LYRICS_OPTIMIZATIONS } from '../lyrics/lyricsDisplay.ts';
import type { SettingsSection, SettingsSubpage } from './settingsNav.ts';
import { SHORTCUT_SECTIONS } from './shortcutList.ts';

/** 设置页能查找到的一项 */
export interface SettingsEntry {
  readonly title: MessageKey;
  /** 所在的分区或子页 */
  readonly page: SettingsSection | SettingsSubpage;
  /** 所在的卡，或快捷键所在的小节。自成一张卡的项没有 */
  readonly card?: MessageKey;
  /** 选项名一类也能查找到这一项的文字 */
  readonly words: readonly MessageKey[];
  /** 定位的先后：前面的此刻没有显示时，定位到后面的 */
  readonly spots: readonly MessageKey[];
}

interface IndexItem {
  readonly title: MessageKey;
  readonly words?: readonly MessageKey[];
  /** 这张卡里的各行 */
  readonly rows?: readonly (MessageKey | IndexItem)[];
  /** 此刻可能不显示的项：没有显示时定位到它。不写时行定位到所在的卡 */
  readonly instead?: MessageKey;
}

type Page = SettingsSection | SettingsSubpage;

/** 只在 `owner` 选了某一档时显示的几行 */
const under = (owner: MessageKey, titles: readonly MessageKey[]): readonly IndexItem[] =>
  titles.map((title) => ({ title, instead: owner }));

const LYRICS_MOTION: readonly (MessageKey | IndexItem)[] = [
  {
    title: 'lyrics.preset',
    words: ['lyrics.preset.amll', 'lyrics.preset.winui', 'lyrics.preset.custom'],
  },
  'lyrics.spring',
  ...under('lyrics.spring', ['lyrics.transitionMs', 'lyrics.transitionCurve']),
  'lyrics.blur',
  'lyrics.scale',
  ...under('lyrics.scale', ['lyrics.mass', 'lyrics.damping', 'lyrics.stiffness']),
  'lyrics.hidePassedLines',
  'lyrics.wordFadeWidth',
];

const LYRICS_ALIGN_WORDS: readonly MessageKey[] = [
  'lyrics.textAlign.left',
  'lyrics.textAlign.center',
  'lyrics.textAlign.right',
];

const SIGN_IN_OUT: readonly MessageKey[] = ['online.signIn', 'online.signOut'];

/** 各视图的歌词子页共有的文字项，字号与字体来源各自另列 */
const LYRICS_TEXT: readonly (MessageKey | IndexItem)[] = [
  { title: 'lyrics.textAlign', words: LYRICS_ALIGN_WORDS },
  'lyrics.translationSizeMode',
  'lyrics.restFade',
  'lyrics.translationFade',
  'lyrics.showTranslation',
  'lyrics.showRomanization',
  'lyrics.backgroundLast',
];

/**
 * 设置页的全部设置项，按页面上的先后排列。分区没有打开时不挂载，页面上读不到它的设置，因此另列在这里。
 * 新增、改名或移动设置时同步修改
 */
const PAGES: readonly (readonly [Page, readonly (MessageKey | IndexItem)[]])[] = [
  [
    'general',
    [
      'settings.language',
      { title: 'settings.startPlace', words: ['settings.startPlaceLast'] },
      {
        title: 'settings.tray',
        rows: [
          'settings.minimizeToTray',
          'settings.closeToTray',
          'settings.trayClick',
          'settings.trayDoubleClick',
          'settings.trayMiddleClick',
        ],
      },
      'settings.reminders',
      {
        title: 'libraryMirror.grouping',
        words: ['libraryMirror.groupingBuiltin', 'libraryMirror.groupingCustom'],
        rows: ['libraryMirror.groupingPattern'],
      },
      { title: 'libraryMirror.title', words: ['libraryMirror.rebuild'] },
      {
        title: 'lyrics.cache',
        words: ['lyrics.clearCache'],
        rows: ['lyrics.cacheLimit'],
      },
      'settings.musicCache',
      'settings.coverCache',
      'settings.analysisCache',
      'settings.spectrogramCache',
      'albumBatch.store',
      'settings.listenOnline',
      'settings.listenLocal',
      'settings.listenHistory',
      'settings.defaultLyrics',
      {
        title: 'settings.backup',
        rows: ['settings.backupExport', 'settings.backupImport', 'settings.resetAll'],
      },
      'settings.libraryFolders',
      'settings.preferences',
    ],
  ],
  [
    'appearance',
    [
      {
        title: 'settings.colorMode',
        words: ['settings.colorModeLight', 'settings.colorModeDark', 'settings.colorModeSystem'],
      },
      {
        title: 'settings.accent',
        rows: [
          'settings.followCoverAccent',
          {
            title: 'settings.baseAccent',
            words: ['settings.accentTeal', 'settings.accentWindows', 'settings.customAccent'],
          },
          {
            title: 'settings.playButtonStyle',
            words: [
              'settings.playButtonSoft',
              'settings.playButtonRaw',
              'settings.playButtonTonal',
              'settings.playButtonNeutral',
              'settings.playButtonInverse',
            ],
          },
          'settings.restoreDefaults',
        ],
      },
      {
        title: 'settings.backdrop',
        rows: [
          {
            title: 'settings.backdropSourceTitle',
            words: [
              'settings.backdropNone',
              'settings.backdropSourceMaterial',
              'settings.backgroundCover',
              'settings.backgroundPalette',
              'settings.backgroundImage',
            ],
          },
          {
            title: 'settings.backdropMaterialTitle',
            words: [
              'settings.backdropMica',
              'settings.backdropMicaAlt',
              'settings.backdropAcrylic',
            ],
            instead: 'settings.backdropSourceTitle',
          },
          ...under('settings.backdropSourceTitle', [
            'settings.backgroundImageFile',
            'settings.backgroundFlowSpeed',
            'settings.themeBackgroundTint',
            'settings.backgroundShade',
            'settings.backgroundBlur',
            'settings.backgroundSaturation',
            'settings.backgroundBrightness',
            'settings.backgroundInactive',
            'settings.backgroundContent',
            'settings.backgroundTint',
            'settings.backgroundSurfaceBlur',
            'settings.backgroundGrain',
          ]),
        ],
      },
      {
        title: 'settings.surfaceTint',
        rows: ['settings.menuTint', 'settings.panelTint'],
      },
      {
        title: 'settings.playerBarCard',
        words: [
          'settings.playerBar',
          'settings.playerBarBottom',
          'settings.playerBarTitlebar',
          'settings.playerBarCapsule',
          'settings.playerBarOverhead',
        ],
        rows: [
          'settings.playerBarSize',
          'settings.playerExpand',
          'player.lyricsBelow',
          'settings.playerProgress',
          {
            title: 'settings.playerDuration',
            words: ['settings.playerDurationTotal', 'settings.playerDurationRemaining'],
          },
          'settings.playerMarquee',
          'settings.playerSpectrum',
          'settings.playerTint',
          'settings.restoreDefaults',
        ],
      },
      'settings.showRating',
      'settings.capsuleBlur',
      {
        title: 'settings.mainFrame',
        rows: [
          'settings.mainFrameRadius',
          'settings.mainFrameStroke',
          'settings.mainFrameShadow',
          'settings.mainFrameGutter',
          'settings.restoreDefaults',
        ],
      },
      {
        title: 'settings.motion',
        words: ['settings.motionReduced'],
      },
      'settings.animatedCover',
      { title: 'settings.fonts', rows: ['settings.fontInterface', 'settings.fontCjk'] },
      'settings.zoom',
    ],
  ],
  [
    'playback',
    [
      'player.outputDevice',
      'settings.outputBuffer',
      { title: 'settings.dspPreset', words: ['settings.dspPresetNone'] },
      {
        title: 'songTransitions.title',
        words: ['songTransitions.keyword'],
        instead: 'settings.dspPreset',
      },
      {
        title: 'settings.replayGain',
        words: [
          'trackInfo.replayGain',
          'settings.replayGainKeyword',
          'settings.replayGainSourceTrack',
          'settings.replayGainSourceAlbum',
        ],
        rows: [
          'settings.replayGainSource',
          'settings.replayGainProcessing',
          'online.loudness.title',
          'settings.replayGainPreampWithRg',
          'settings.replayGainPreampWithoutRg',
        ],
      },
      {
        title: 'settings.volumeScale',
        words: ['settings.volumeScalePerceptual', 'settings.volumeScaleDb'],
      },
      { title: 'sleepTimer.title', rows: ['sleepTimer.finishTrack'] },
    ],
  ],
  [
    'immersive',
    [
      {
        title: 'settings.immersiveScene',
        words: ['settings.immersiveScenePaper', 'settings.immersiveScenePresets'],
      },
      'settings.immersiveFullscreen',
      'settings.immersiveKeepAwake',
      { title: 'settings.immersiveStartPage', instead: 'settings.immersiveScene' },
      { title: 'immersive.collapseWithoutLyrics', instead: 'settings.immersiveScene' },
      { title: 'settings.immersiveLyricsLook', instead: 'settings.immersiveScene' },
      {
        title: 'immersive.waveformMode',
        words: [
          'immersive.waveformRms',
          'immersive.waveformWeighted',
          'immersive.waveformMidHigh',
          'immersive.waveformLayers',
          'immersive.waveformLanes',
        ],
        instead: 'settings.immersiveScene',
      },
      {
        title: 'settings.immersiveBackground',
        words: [
          'settings.immersiveBackdropMesh',
          'settings.backgroundPalette',
          'settings.immersiveBackdropGlitter',
          'settings.immersiveBackdropTitanium',
          'settings.immersiveBackdropIsolation',
          'settings.immersiveBackdropOff',
        ],
        rows: under('settings.immersiveScene', [
          'settings.immersiveWash',
          'settings.immersiveTerrain',
        ]),
      },
      {
        title: 'settings.immersiveBackdropOptions',
        rows: [
          'settings.immersiveBackdropFlowSpeed',
          'settings.immersiveBackdropAudio',
          'settings.immersiveBackdropAudioStrength',
          'settings.immersiveBackdropTurnPerBeat',
          'settings.immersiveBackdropTurnDecay',
          'settings.immersiveBackdropBlur',
          'settings.immersiveBackdropGrain',
          'settings.immersiveBackdropSparkle',
          'settings.immersiveBackdropSheen',
          'settings.immersiveBackdropMetalness',
          'settings.immersiveBackdropRidgeShift',
          'settings.immersiveBackdropLightWave',
          'settings.immersiveBackdropDithering',
          'settings.immersiveBackdropPalette',
          'settings.immersiveBackdropHue',
          'settings.immersiveBackdropSaturation',
          'settings.immersiveBackdropBrightness',
        ],
        instead: 'settings.immersiveBackground',
      },
      'settings.immersiveOnlineAnalysis',
      {
        title: 'settings.immersivePerformance',
        rows: ['settings.immersiveFps', 'settings.immersivePerfOverlay'],
      },
    ],
  ],
  [
    'mini',
    [
      {
        title: 'settings.miniStart',
        words: [
          'settings.miniStartLast',
          'settings.miniStartCompact',
          'mini.openPanel',
          'settings.miniStartCover',
        ],
      },
      'settings.miniPin',
      'settings.playerSpectrum',
    ],
  ],
  [
    'lyrics',
    [
      {
        title: 'lyrics.priority',
        words: [
          'lyrics.localFirst',
          'lyrics.wordFirst',
          'lyrics.priority.local',
          'lyrics.priority.word',
          'lyrics.priority.line',
          'lyrics.priority.plain',
        ],
      },
      {
        title: 'lyrics.online',
        words: [
          'lyrics.source.qq',
          'lyrics.source.netease',
          'lyrics.source.kugou',
          'lyrics.source.lrclib',
          'lyrics.source.ttmlDb',
          'lyrics.source.lrcmux',
        ],
      },
      'lyrics.rememberOnUse',
      {
        title: 'lyrics.processing',
        rows: [
          'lyrics.hideCredits',
          ...LYRICS_OPTIMIZATIONS.map((name): MessageKey => `lyrics.optimize.${name}`),
          'lyrics.maskMode',
          { title: 'lyrics.maskChar', instead: 'lyrics.maskMode' },
        ],
      },
      { title: 'lyrics.rendering', rows: ['lyrics.autoSeek', 'lyrics.overscan'] },
    ],
  ],
  [
    'lyricsMain',
    [
      'lyrics.fontSize',
      'lyrics.fontFamily',
      { title: 'lyrics.fontWeight', instead: 'lyrics.fontFamily' },
      ...LYRICS_TEXT,
      ...LYRICS_MOTION,
      { title: 'lyrics.position', rows: ['lyrics.alignPosition'] },
      'lyrics.restoreDefaults',
    ],
  ],
  [
    'lyricsImmersive',
    [
      'lyrics.zoomPercent',
      'lyrics.fontSource',
      ...under('lyrics.fontSource', ['lyrics.fontFamily', 'lyrics.fontWeight']),
      ...LYRICS_TEXT,
      'lyrics.dimPercent',
      ...LYRICS_MOTION,
      'lyrics.positionMode',
      ...under('lyrics.positionMode', ['lyrics.position', 'lyrics.alignPosition']),
      'lyrics.restoreDefaults',
    ],
  ],
  [
    'lyricsMini',
    [
      'lyrics.fontSize',
      'lyrics.fontSource',
      ...under('lyrics.fontSource', ['lyrics.fontFamily', 'lyrics.fontWeight']),
      ...LYRICS_TEXT,
      ...LYRICS_MOTION,
      { title: 'lyrics.position', rows: ['lyrics.alignPosition'] },
      'lyrics.restoreDefaults',
    ],
  ],
  [
    'desktopLyrics',
    [
      {
        title: 'desktopLyrics.mode',
        words: ['desktopLyrics.mode.single', 'desktopLyrics.mode.multi'],
      },
      'desktopLyrics.font',
      { title: 'lyrics.fontWeight', instead: 'desktopLyrics.font' },
      'desktopLyrics.size',
      'lyrics.translationSizeMode',
      { title: 'desktopLyrics.align', words: LYRICS_ALIGN_WORDS },
      'desktopLyrics.showTranslation',
      'desktopLyrics.showRomanization',
      'desktopLyrics.palette',
      ...under('desktopLyrics.palette', ['desktopLyrics.sungColor', 'desktopLyrics.unsungColor']),
      {
        title: 'desktopLyrics.background',
        words: ['desktopLyrics.background.transparent', 'desktopLyrics.background.plate'],
      },
      ...under('desktopLyrics.background', [
        'desktopLyrics.plateOpacity',
        'desktopLyrics.plateTint',
        'desktopLyrics.glowColor',
      ]),
      ...under('desktopLyrics.mode', [
        'desktopLyrics.motion',
        'lyrics.blur',
        'lyrics.scale',
        'lyrics.hidePassedLines',
        'lyrics.position',
      ]),
      'desktopLyrics.autoHide',
      { title: 'desktopLyrics.position', words: ['desktopLyrics.recenter'] },
    ],
  ],
  [
    'video',
    [
      'settings.videoQuality',
      {
        title: 'subtitles.style',
        rows: [
          'subtitles.font',
          { title: 'lyrics.fontWeight', instead: 'subtitles.font' },
          'subtitles.size',
          'subtitles.color',
          {
            title: 'subtitles.effect',
            words: ['subtitles.effect.outline', 'subtitles.effect.shadow'],
          },
          'subtitles.background',
          'subtitles.position',
          'subtitles.restoreDefaults',
        ],
      },
    ],
  ],
  [
    'music',
    [
      {
        title: 'online.account',
        words: SIGN_IN_OUT,
        rows: ['favorite.placeSetting', 'settings.playReport'],
      },
      {
        title: 'online.qq.account',
        words: SIGN_IN_OUT,
        rows: ['favorite.placeSetting', 'settings.playReport'],
      },
      { title: 'online.kugou.account', words: SIGN_IN_OUT },
      { title: 'online.bilibili.account', words: SIGN_IN_OUT },
      {
        title: 'online.apple.account',
        words: [...SIGN_IN_OUT, 'online.apple.devices'],
        rows: ['favorite.placeSetting', 'settings.playReport'],
      },
      { title: 'online.preferredPlatform', instead: 'online.defaultQuality' },
      'online.defaultQuality',
      {
        title: 'download.title',
        rows: [
          'download.quality',
          'download.location',
          'download.fileName',
          'download.folders',
          { title: 'download.namesTitle', instead: 'download.fileName' },
          'download.fields',
          'download.unit',
          'download.tags',
        ],
      },
      {
        title: 'online.mix.title',
        words: [
          'online.mix.dolby',
          'online.mix.binaural',
          'online.mix.downmix',
          'online.mix.name.binaural',
          'online.mix.name.downmix',
        ],
        instead: 'online.defaultQuality',
      },
      'online.searchInclude',
      { title: 'online.elsewhereShow', instead: 'online.searchInclude' },
      'online.unblock',
      {
        title: 'online.proxy',
        words: ['online.proxySystem', 'online.proxyDirect', 'online.proxyCustom'],
        rows: ['online.proxyAddress'],
      },
      { title: 'online.otherPlatforms', rows: ['online.lxScripts'] },
      {
        title: 'online.components',
        words: [
          'online.componentNcm',
          'online.componentQq',
          'online.componentKugou',
          'online.componentBilibili',
          'online.componentApple',
          'online.componentLx',
          'online.serviceLx',
        ],
      },
    ],
  ],
  [
    'online',
    [
      {
        title: 'biography.online',
        rows: [
          'biography.sourceChoice',
          'biography.lastfmFallback',
          'biography.motion',
          'biography.language',
          'biography.lastfmKey',
          'biography.cache',
        ],
      },
      'settings.confirmExternal',
    ],
  ],
  [
    'shortcuts',
    [
      ...SHORTCUT_SECTIONS.map((section) => ({
        title: section.title,
        rows: section.entries.map((entry) => entry.label),
      })),
      {
        title: 'settings.hotkeys',
        rows: [
          'tray.playPause',
          'tray.previous',
          'tray.next',
          'settings.shortcutVolumeUp',
          'settings.shortcutVolumeDown',
          'player.mute',
          'settings.hotkeyWindow',
          'settings.hotkeyMiniPlayer',
        ],
      },
      {
        title: 'desktopLyrics.shortcuts',
        rows: ['desktopLyrics.shortcutToggle', 'desktopLyrics.shortcutLock'],
      },
    ],
  ],
  [
    'update',
    [
      {
        title: 'update.checkNow',
        words: ['update.statusTitle', 'update.pluginTitle', 'update.updateAll'],
      },
      'update.logTitle',
      {
        title: 'update.modeTitle',
        words: ['update.modeOff', 'update.modeNotify', 'update.modeAuto'],
      },
      {
        title: 'update.channelTitle',
        words: ['update.channelStable', 'update.channelNightly'],
      },
    ],
  ],
  [
    'about',
    [
      'settings.version',
      'settings.projectPage',
      'settings.guide',
      'settings.reportProblem',
      {
        title: 'settings.diagnostics',
        words: ['online.service', 'settings.copy'],
        rows: ['update.backendTitle', 'settings.runtimeLog'],
      },
      'settings.license',
      'settings.credits',
    ],
  ],
];

const itemOf = (item: MessageKey | IndexItem): IndexItem =>
  typeof item === 'string' ? { title: item } : item;

function entriesOf(page: Page, raw: MessageKey | IndexItem, card?: IndexItem): SettingsEntry[] {
  const item = itemOf(raw);
  const spots = [item.title, item.instead, card?.title, card?.instead];
  const entry: SettingsEntry = {
    title: item.title,
    page,
    ...(card && { card: card.title }),
    words: item.words ?? [],
    spots: spots.filter((spot) => spot !== undefined),
  };
  return [entry, ...(item.rows ?? []).flatMap((row) => entriesOf(page, row, item))];
}

/** 设置页能查找到的全部设置项，不含分区与子页本身 */
export const SETTINGS_INDEX: readonly SettingsEntry[] = PAGES.flatMap(([page, items]) =>
  items.flatMap((item) => entriesOf(page, item)),
);
