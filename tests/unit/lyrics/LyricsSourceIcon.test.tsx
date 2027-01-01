// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { bindService } from '../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../src/kit/useService.ts';
import type { LyricsSourceName } from '../../../src/lyrics/lyricsArchive.ts';
import { LyricsSourceIcon } from '../../../src/lyrics/LyricsSourceIcon.tsx';
import { musicStatusKey } from '../../../src/playback/musicStatus.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import { musicStatusRead, musicStatusSources } from '../../fixtures/music.ts';

const logoOf = (platform: MusicPlatform) => `https://cdn.example.test/${platform}.png`;

/** 装着这几个平台的来源包时，这个来源的 LOGO 地址；画的是图标时为 null */
function logoFor(source: LyricsSourceName, installed: readonly MusicPlatform[]) {
  const sources = musicStatusSources(installed).map((item) => ({
    ...item,
    brand: { color: '#00d26a', logo: logoOf(item.platform) },
  }));
  const status = bindService(musicStatusKey, {
    state: atom(musicStatusRead(sources)),
    refresh() {},
    apply() {},
    reconnect: () => Promise.resolve(),
    dispose() {},
  });
  const root = document.createElement('div');
  root.innerHTML = renderToStaticMarkup(
    <ServicesContext value={serviceMap([status])}>
      <LyricsSourceIcon source={source} />
    </ServicesContext>,
  );
  const logo = root.querySelector('img')?.getAttribute('src') ?? null;
  // 没有 LOGO 时也要有图标，不能空着
  expect(logo !== null || root.querySelector('svg') !== null).toBe(true);
  return logo;
}

describe('歌词来源的标识', () => {
  it('网易云、酷狗、QQ 音乐与 Apple Music 的歌词画各自平台的 LOGO，没装来源包时画图标', () => {
    const installed = ['wy', 'kg', 'tx', 'am'] as const;
    expect(logoFor('netease', installed)).toBe(logoOf('wy'));
    expect(logoFor('kugou', installed)).toBe(logoOf('kg'));
    expect(logoFor('qq', installed)).toBe(logoOf('tx'));
    expect(logoFor('apple', installed)).toBe(logoOf('am'));
    expect(logoFor('apple', ['wy'])).toBeNull();
  });

  it('AMLL TTML DB 不靠来源包也有 LOGO，其余歌词库与本地歌词画图标', () => {
    expect(logoFor('ttmlDb', [])).toContain('amll');
    for (const source of ['lrclib', 'lrcmux', 'embedded', 'file'] as const)
      expect(logoFor(source, ['wy', 'kg', 'am'])).toBeNull();
  });
});
