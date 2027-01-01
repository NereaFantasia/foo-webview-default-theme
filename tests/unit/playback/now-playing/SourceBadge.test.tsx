// @vitest-environment jsdom
import { atom } from 'jotai/vanilla';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../src/kit/useService.ts';
import type { PlayingMix } from '../../../../src/playback/audioMix.ts';
import { musicClientKey, startMusicClient } from '../../../../src/playback/musicClient.ts';
import { musicStatusKey } from '../../../../src/playback/musicStatus.ts';
import { qualityMenuModel } from '../../../../src/playback/now-playing/qualityMenu.ts';
import { QualityHead } from '../../../../src/playback/now-playing/QualityMenuParts.tsx';
import { SourceBadge, TierMark } from '../../../../src/playback/now-playing/SourceBadge.tsx';
import type { MusicPlatform, MusicQuality } from '../../../../src/server/musicObjects.ts';
import { musicStatusRead, musicStatusSources } from '../../../fixtures/music.ts';
import { makeTrack } from '../../../fixtures/tracks.ts';

const STRIPES = ['#00d26a', '#ffd400', '#00a866'];

function mark(
  platform: MusicPlatform,
  quality: MusicQuality,
  options: {
    readonly stripes?: boolean;
    readonly qualities?: readonly MusicQuality[];
    readonly size?: 'small';
    readonly glyph?: boolean;
  } = {},
) {
  const { stripes = true, qualities, size, glyph } = options;
  const sources = musicStatusSources([platform]).map((source) => ({
    ...source,
    ...(stripes
      ? {
          brand: {
            color: '#00d26a',
            logo: 'https://cdn.example.test/logo.png',
            stripes: STRIPES,
            lossless: { viewBox: '0 0 24 14', path: 'M0 0h24v14H0z' },
            lossy: { viewBox: '0 0 24 14', path: 'M0 0h12v14H0z' },
          },
        }
      : {}),
    capabilities: { ...source.capabilities, ...(qualities ? { qualities } : {}) },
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
      <TierMark
        platform={platform}
        quality={quality}
        label="档位名"
        {...(size ? { size } : {})}
        {...(glyph ? { glyph } : {})}
      />
    </ServicesContext>,
  );
  const img = root.querySelector('[role="img"]');
  return {
    text: root.textContent,
    lit: root.querySelectorAll('[data-lit]').length,
    name: img?.getAttribute('aria-label') ?? null,
    size: img?.getAttribute('data-size') ?? null,
    hasGlyph: root.querySelector('svg') !== null,
  };
}

describe('音质徽章', () => {
  it('斜条亮几道跟着档位走，标准档一道不亮、写比特率；档位名留给读屏', () => {
    expect(mark('tx', '128k')).toMatchObject({ text: '128k', lit: 0, name: '档位名' });
    expect(mark('tx', '320k')).toMatchObject({ text: 'HQ', lit: 1 });
    expect(mark('tx', 'flac')).toMatchObject({ text: 'SQ', lit: 2 });
    expect(mark('tx', 'flac24bit')).toMatchObject({ text: 'Hi-Res', lit: 3 });
  });

  it('只有一档音质的平台全部点亮，写它自己的比特率', () => {
    expect(mark('bl', '128k', { qualities: ['128k'] })).toMatchObject({ text: '192k', lit: 3 });
  });

  it('Apple Music 缺省只写名称，开启 glyph 时画波形标识并在窄列里省掉 Hi-Res 后面的 Lossless', () => {
    expect(mark('am', '320k').text).toBe('AAC');
    expect(mark('am', 'flac').text).toBe('Lossless');
    expect(mark('am', 'flac24bit').text).toBe('Hi-Res Lossless');
    expect(mark('am', 'flac24bit', { size: 'small' }).text).toBe('Hi-Res');
    expect(mark('am', 'flac', { size: 'small', glyph: true })).toMatchObject({
      text: 'Lossless',
      name: '档位名',
      size: 'small',
      hasGlyph: true,
    });
    expect(mark('am', 'flac24bit', { size: 'small', glyph: true })).toMatchObject({
      text: 'Hi-Res',
      name: '档位名',
      size: 'small',
      hasGlyph: true,
    });
  });

  it('来源没有给斜条的平台写档位名，不画徽章', () => {
    expect(mark('tx', 'flac', { stripes: false })).toMatchObject({
      text: '档位名',
      lit: 0,
      name: null,
    });
  });
});

it('放的是已下载的文件时写文件自己的格式，不画平台的徽章', () => {
  const track = {
    ...makeTrack(),
    path: 'http://127.0.0.1:5100/music/stream/tx/7.flac?q=flac',
    codec: 'ALAC',
    sampleRate: 48_000,
  };
  const reading = { lossless: true, bits: 24 };
  const model = qualityMenuModel(
    {
      track,
      reading,
      tracks: new Map(),
      preferred: 'flac',
      unblocked: new Set(),
      switching: null,
      branded: true,
    },
    createTranslate(zhCN, {}),
  );
  if (!model) throw new Error('不是在线曲目');
  const sources = musicStatusSources(['tx']).map((source) => ({
    ...source,
    brand: { color: '#00d26a', logo: 'https://cdn.example.test/logo.png', stripes: STRIPES },
  }));
  const status = bindService(musicStatusKey, {
    state: atom(musicStatusRead(sources)),
    refresh() {},
    apply() {},
    reconnect: () => Promise.resolve(),
    dispose() {},
  });
  const badge = (local: boolean) => {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(
      <ServicesContext value={serviceMap([status])}>
        <SourceBadge
          size="small"
          track={track}
          menu={{
            ...model,
            track,
            logo: null,
            local,
            facts: [],
            reading,
            pick() {},
            setDefault() {},
          }}
        />
      </ServicesContext>,
    );
    return { platform: root.querySelector('[data-tier]') !== null, text: root.textContent };
  };
  expect(badge(false).platform).toBe(true);
  expect(badge(true).platform).toBe(false);
  expect(badge(true).text).toContain('ALAC');
  expect(badge(true).text).toContain('24 bit / 48 kHz');
});

describe('音质菜单顶部的版本标识', () => {
  const GLYPH = { viewBox: '0 0 24 14', path: 'M0 0h24v14H0z' };

  /** 打开一次菜单顶部，答出画了哪枚标识，以及有没有为母带标记读歌曲资料 */
  async function edition(
    mix: 'binaural' | null,
    actualMix: PlayingMix['actualMix'],
    editions: readonly string[],
  ) {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const path = `http://127.0.0.1:5100/music/stream/am/7.m4a?q=flac${mix ? `&mix=${mix}` : ''}`;
    const track = { ...makeTrack(), path };
    const model = qualityMenuModel(
      {
        track,
        reading: 'pending',
        tracks: new Map(),
        preferred: 'flac',
        mixes: ['binaural', 'downmix'],
        report: { path, generation: 1, ...(actualMix === undefined ? {} : { actualMix }) },
        unblocked: new Set(),
        switching: null,
      },
      createTranslate(zhCN, {}),
    );
    if (!model) throw new Error('不是在线曲目');
    const sources = musicStatusSources(['am']).map((source) => ({
      ...source,
      brand: {
        color: '#fa2d48',
        logo: 'https://cdn.example.test/logo.png',
        editions: { 'Dolby Atmos': GLYPH, 'Apple Digital Master': GLYPH },
      },
    }));
    const request = vi.fn(async () => ({ protocol: 1, success: true, data: { editions } }));
    const client = startMusicClient({ request });
    const container = document.createElement('div');
    const mounted = createRoot(container);
    onTestFinished(() => {
      act(() => mounted.unmount());
      client.dispose();
      vi.unstubAllGlobals();
    });
    const services = serviceMap([
      bindService(musicClientKey, client),
      bindService(musicStatusKey, {
        state: atom(musicStatusRead(sources)),
        refresh() {},
        apply() {},
        reconnect: () => Promise.resolve(),
        dispose() {},
      }),
    ]);
    await act(async () =>
      mounted.render(
        <ServicesContext value={services}>
          <QualityHead
            menu={{
              ...model,
              track,
              logo: null,
              local: false,
              facts: [],
              reading: 'pending',
              pick() {},
              setDefault() {},
            }}
          />
        </ServicesContext>,
      ),
    );
    // 歌曲资料经几层 Promise 才到，等这一轮任务走完
    await act(() => new Promise<void>((resolve) => void setTimeout(resolve)));
    const names = ['Dolby Atmos', 'Apple Digital Master'].filter((name) =>
      container.querySelector(`[aria-label="${name}"]`),
    );
    return { names, asked: request.mock.calls.length > 0 };
  }

  const BOTH = ['Dolby Atmos', 'Apple Digital Master'];

  it('播放全景声混音时只画 Dolby Atmos，立体声有母带标记时只画 Apple Digital Master', async () => {
    expect(await edition('binaural', 'binaural', BOTH)).toEqual({
      names: ['Dolby Atmos'],
      asked: false,
    });
    expect(await edition(null, 'stereo', BOTH)).toEqual({
      names: ['Apple Digital Master'],
      asked: true,
    });
  });

  it('请求了混音却播放立体声时按立体声画；没有母带标记或版本未确认时不画', async () => {
    expect((await edition('binaural', 'stereo', BOTH)).names).toEqual(['Apple Digital Master']);
    expect((await edition(null, 'stereo', ['Dolby Atmos'])).names).toEqual([]);
    expect(await edition('binaural', undefined, BOTH)).toEqual({ names: [], asked: false });
  });
});
