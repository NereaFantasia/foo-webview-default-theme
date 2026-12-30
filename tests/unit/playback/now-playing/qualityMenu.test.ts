import type { Track } from 'foo-webview-sdk';
import { atom } from 'jotai/vanilla';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { en } from '../../../../src/i18n/en.ts';
import { createTranslate } from '../../../../src/i18n/translate.ts';
import { zhCN } from '../../../../src/i18n/zhCN.ts';
import { bindService } from '../../../../src/kit/serviceKey.ts';
import { ServicesContext, serviceMap } from '../../../../src/kit/useService.ts';
import { musicStatusKey } from '../../../../src/playback/musicStatus.ts';
import type { MusicQuality, MusicTrack } from '../../../../src/server/musicObjects.ts';
import { onlineAddress } from '../../../../src/server/onlineAddress.ts';
import {
  qualityBranch,
  qualityMenuModel,
  type QualityMenuInput,
} from '../../../../src/playback/now-playing/qualityMenu.ts';
import type { FormatReading } from '../../../../src/track/trackFormat.ts';
import { musicStatusRead, musicStatusSources } from '../../../fixtures/music.ts';

const t = createTranslate(en, zhCN);

function path(quality: MusicQuality, id = '7'): string {
  return onlineAddress(2, { platform: 'wy', id }, quality) ?? '';
}

function info(qualities: readonly MusicQuality[], sizes?: MusicTrack['sizes']): MusicTrack {
  return {
    ...(sizes ? { sizes } : {}),
    ref: { platform: 'wy', id: '7' },
    title: 'Feather',
    subtitle: null,
    artists: [],
    album: null,
    durationMs: null,
    artwork: null,
    qualities,
    access: 'free',
  };
}

function model(
  requested: MusicQuality,
  options: Partial<Omit<QualityMenuInput, 'track'>> & {
    readonly bitrate?: number;
    readonly sampleRate?: number;
    readonly codec?: string;
    readonly trackPath?: string;
  } = {},
) {
  const { bitrate = 0, sampleRate = 44100, codec, trackPath, ...rest } = options;
  return qualityMenuModel(
    {
      track: {
        path: trackPath ?? path(requested),
        bitrate,
        sampleRate,
        ...(codec ? { codec } : {}),
      },
      reading: 'pending',
      tracks: new Map(),
      preferred: '320k',
      unblocked: new Set(),
      switching: null,
      ...rest,
    },
    t,
  );
}

const lossy: FormatReading = { lossless: false, bits: null };
const details = (value: ReturnType<typeof model>) => value?.choices.map((choice) => choice.detail);

describe('Apple Music 空间混音菜单', () => {
  const mixes = ['binaural', 'downmix'] as const;
  const base = 'http://127.0.0.1:5100/music/stream/am/7.m4a?q=flac24bit';
  const trackPath = base + '&mix=binaural';
  const input = {
    mixes,
    trackPath,
    preferredMix: 'binaural',
    codec: 'AAC',
    tiers: ['320k', 'flac', 'flac24bit'],
    bitrate: 258,
    reading: lossy,
  } as const;

  it('相同的 AAC 规格只在来源确认后标出双耳，保留原先的无损选择', () => {
    const pending = model('flac24bit', {
      ...input,
      report: { path: trackPath, generation: 1 },
    });
    expect(pending?.selected).toBeNull();
    expect(pending?.mix?.notice).toBe(t('online.mix.pending'));
    const confirmed = model('flac24bit', {
      ...input,
      report: { path: trackPath, generation: 1, actualMix: 'binaural' },
    });
    expect(confirmed?.selected).toBe('binaural');
    expect(confirmed?.badge).toBe(t('online.mix.badge.binaural'));
    expect(confirmed?.mix?.fallback).toBe('flac24bit');
    expect(confirmed?.choices.find((entry) => entry.quality === 'flac24bit')?.disabled).toBe(false);
    expect(confirmed?.nextDefault).toBeNull();
    const plain = model('flac24bit', { ...input, trackPath: base });
    expect(plain?.selected).toBe('320k');
    expect(plain?.mix?.active).toBeNull();
  });

  it('回退时选中实际立体声音质，只有已确认没有的混音显示原因', () => {
    const value = model('flac24bit', {
      ...input,
      reading: { lossless: true, bits: 24 },
      codec: 'ALAC',
      sampleRate: 48000,
      report: { path: trackPath, generation: 1, actualMix: 'stereo' },
    });
    expect(value?.selected).toBe('flac');
    expect(value?.mix?.notice).toContain('立体声');
    expect(value?.mix?.choices[0]?.reason).toContain('双耳混音');
    expect(value?.mix?.choices[1]?.reason).toBeUndefined();
    expect(value?.mix?.badge).toBeNull();
  });

  it('旧答复不点亮新混音，未声明能力的模块和 MV 不出现混音命令', () => {
    const old = { path: trackPath, generation: 1, actualMix: 'binaural' } as const;
    const other = model('flac24bit', { ...input, trackPath: base + '&mix=downmix', report: old });
    expect(other?.selected).toBeNull();
    expect(other?.mix?.notice).toBe(t('online.mix.unknown'));
    expect(model('flac24bit', { trackPath: base })?.mix).toBeNull();
    expect(model('flac', { ...input, trackPath: base.replace('/7.', '/mv_7.') })?.mix).toBeNull();
    expect(model('flac', { mixes })?.mix).toBeNull();
  });

  it('旧的 Apple 歌曲地址不提供无法执行的混音命令，仍能选普通音质', () => {
    for (const ext of ['mp3', 'flac']) {
      const menu = model('flac24bit', { ...input, trackPath: base.replace('.m4a', '.' + ext) });
      expect(menu?.mix).toBeNull();
      expect(menu?.choices.some((row) => !row.disabled)).toBe(true);
    }
  });

  it('混音尚未确认时只禁用会再次打开当前地址的选项', () => {
    const unknown = model('flac24bit', {
      ...input,
      report: { path: trackPath, generation: 2, actualMix: null },
    });
    expect(unknown?.mix?.choices.map((row) => row.reason)).toEqual([
      t('online.mix.unknown'),
      undefined,
    ]);
    expect(unknown?.selected).toBeNull();
  });

  it('立体声在播时按清单预先标明缺少的混音，只有一种时仍能选它', () => {
    const state = (availableMixes?: (typeof mixes)[number][]) =>
      model('flac24bit', {
        ...input,
        trackPath: base,
        report: {
          path: base,
          generation: 2,
          actualMix: 'stereo',
          ...(availableMixes && { availableMixes }),
        },
      });
    const empty = state([]);
    expect(empty?.mix?.choices.map((row) => row.detail)).toEqual([
      t('online.qualityNone'),
      t('online.qualityNone'),
    ]);
    expect(empty?.mix?.choices.every((row) => !!row.reason)).toBe(true);
    expect(empty?.mix?.requested).toBeUndefined();
    expect(empty?.mix?.active).toBeNull();
    const one = state(['downmix']);
    expect(one?.mix?.choices.map((row) => !!row.reason)).toEqual([true, false]);
    expect(state()?.mix?.choices.some((row) => !!row.reason)).toBe(false);
  });

  it('旧地址的空清单不能置灰当前歌曲，查询中不接受抢先切换', () => {
    const ordinary = { ...input, trackPath: base };
    const previous = model('flac24bit', {
      ...ordinary,
      report: { path: trackPath, generation: 1, actualMix: 'stereo', availableMixes: [] },
    });
    expect(previous?.mix?.choices.some((row) => !!row.reason)).toBe(false);
    const pending = model('flac24bit', {
      ...ordinary,
      report: { path: base, generation: 2 },
    });
    expect(pending?.mix?.choices.every((row) => row.reason === t('online.mix.pending'))).toBe(true);
  });

  it('右键菜单和音质按钮共用同一选中项，关闭命令保留原回退档位', () => {
    const state = model('flac24bit', {
      ...input,
      report: { path: trackPath, generation: 2, actualMix: 'binaural' },
    });
    if (!state) throw new Error('没有 Apple Music 音质菜单');
    const picks: string[] = [];
    const menu = qualityBranch(
      {
        ...state,
        track: { path: trackPath } as Track,
        reading: lossy,
        logo: null,
        local: false,
        facts: [],
        pick: (value) => picks.push(value),
        setDefault() {},
      },
      t,
    );
    expect(
      menu.items.filter((row) => row.kind === 'command' && row.checked).map((row) => row.id),
    ).toEqual(['mix-binaural']);
    const off = menu.items.find((row) => row.id === 'mix-stereo');
    if (off?.kind !== 'command') throw new Error('没有关闭空间音频的命令');
    expect(off.detail).toBe('Hi-Res Lossless');
    off.onSelect();
    expect(picks).toEqual(['stereo']);
  });
});

describe('在线曲目的音质菜单', () => {
  it('本地曲目没有音质菜单', () => {
    expect(
      qualityMenuModel(
        {
          track: { path: 'file://E:/Music/a.flac', bitrate: 900, sampleRate: 44100 },
          reading: 'pending',
          tracks: new Map(),
          preferred: '320k',
          unblocked: new Set(),
          switching: null,
        },
        t,
      ),
    ).toBeNull();
  });

  it('还没读出格式时标记写请求的档位；四档写名称与规格，默认那档另外标出', () => {
    const value = model('flac');
    expect(value?.badge).toBe('无损');
    expect(value?.current).toBe('flac');
    expect(value?.choices.map((choice) => choice.name)).toEqual(['标准', '高', '无损', 'Hi-Res']);
    expect(details(value)).toEqual(['128k', '320k', 'FLAC', '24 bit FLAC']);
    expect(value?.choices.map((choice) => choice.preferred)).toEqual([false, true, false, false]);
    expect(value?.nextDefault).toEqual({ quality: 'flac', name: '无损' });
    expect(model('320k')?.nextDefault).toBeNull();
  });

  it('读出格式后标记写实际档位：无损按位深与采样率分档，有损写码率', () => {
    expect(model('flac', { reading: { lossless: true, bits: 16 } })?.badge).toBe('无损');
    // 与本地曲目的 Hi-Res 判定一致：16 位、高于 48 kHz 也算
    expect(model('flac', { reading: { lossless: true, bits: 16 }, sampleRate: 96000 })?.badge).toBe(
      'Hi-Res',
    );
    expect(model('flac24bit', { reading: { lossless: true, bits: 24 } })?.badge).toBe('Hi-Res');
    expect(model('320k', { reading: lossy, bitrate: 320 })?.badge).toBe('320k');
    expect(model('320k', { reading: { lossless: null, bits: null }, bitrate: 320 })?.badge).toBe(
      '320k',
    );
  });

  it('实际低于请求时选中实际在放的那档，请求的那档置灰写「暂无」', () => {
    const value = model('flac', { reading: lossy, bitrate: 320 });
    expect(value?.badge).toBe('320k');
    expect(value?.current).toBe('320k');
    expect(details(value)).toEqual(['128k', '320k', '暂无', '24 bit FLAC']);
    expect(value?.choices[2]).toMatchObject({ disabled: true, missing: false });
    const low = model('320k', { reading: lossy, bitrate: 192 });
    expect(low?.current).toBe('128k');
    expect(details(low)?.[1]).toBe('暂无');
    expect(low?.badge).toBe('192k');
    expect(model('128k', { reading: lossy, bitrate: 128 })?.current).toBe('128k');
    // Apple AAC 256（约 256–270k）属于高音质有损，请求 320k 时不误判成降级；请求无损时选中 AAC 这一档
    const am320 = onlineAddress(2, { platform: 'am', id: '535824738' }, '320k', 'm4a') ?? '';
    const amFlac = onlineAddress(2, { platform: 'am', id: '535824738' }, 'flac', 'm4a') ?? '';
    const aac = { reading: lossy, codec: 'AAC' };
    expect(details(model('320k', { ...aac, trackPath: am320, bitrate: 256 }))?.[1]).toBe('256k');
    const lowered = model('flac', { ...aac, trackPath: amFlac, bitrate: 270 });
    expect(lowered?.current).toBe('320k');
    expect(details(lowered)?.[2]).toBe('暂无');
  });

  it('默认音质或正在放的已是默认时不提供「设为默认」；否则给正在放的那档', () => {
    const hiRes = { preferred: 'flac24bit' as const, reading: { lossless: true, bits: 16 } };
    expect(model('flac24bit', hiRes)?.current).toBe('flac');
    expect(model('flac24bit', hiRes)?.nextDefault).toBeNull();
    expect(model('flac', { reading: lossy, bitrate: 320 })?.nextDefault).toBeNull();
    expect(model('flac24bit', { ...hiRes, preferred: '320k', branded: true })?.nextDefault).toEqual(
      {
        quality: 'flac',
        name: 'SQ',
      },
    );
  });

  it('曲目本身没有的档位置灰并写原因；请求的那档不置灰；还不知道有哪几档时都不置灰', () => {
    const tracks = new Map([['wy:7', info(['128k', '320k'])]]);
    const value = model('flac', { tracks });
    expect(value?.choices.map((choice) => choice.disabled)).toEqual([false, false, false, true]);
    expect(details(value)?.[3]).toBe('暂无');
    expect(value?.choices[3]?.missing).toBe(true);
    expect(details(model('128k', { tracks }))?.[2]).toBe('暂无');
    expect(model('flac')?.choices.some((choice) => choice.disabled)).toBe(false);
  });

  it('账号没有会员时，要会员的档位置灰写「需要会员」；正在放的那档及更低的不锁', () => {
    const tracks = new Map([
      ['wy:7', { ...info(['128k', '320k', 'flac']), memberQualities: ['320k', 'flac'] as const }],
    ]);
    const locked = model('320k', { tracks, member: false, reading: lossy, bitrate: 128 });
    expect(locked?.current).toBe('128k');
    expect(details(locked)?.slice(0, 3)).toEqual(['128k', '需要会员', '需要会员']);
    expect(locked?.choices.map((choice) => choice.disabled).slice(0, 3)).toEqual([
      false,
      true,
      true,
    ]);
    const playing = model('320k', { tracks, member: false, reading: lossy, bitrate: 320 });
    expect(details(playing)?.slice(1, 3)).toEqual(['320k', '需要会员']);
    for (const member of [true, null]) {
      const open = model('320k', { tracks, member });
      expect(open?.choices.slice(0, 3).some((choice) => choice.disabled)).toBe(false);
    }
  });

  it('右侧有体积写体积，没有写规格；规格与徽章上的字相同时不写', () => {
    const tracks = new Map([
      ['wy:7', info(['128k', '320k', 'flac'], { '320k': 8598323, flac: 33974272 })],
    ]);
    expect(details(model('flac', { tracks }))).toEqual(['128k', '8.2 MB', '32.4 MB', '暂无']);
    expect(details(model('flac', { tracks, branded: true }))?.[0]).toBe('');
  });

  it('规格按平台写：Apple 是 256k 与两种无损的采样率上限，B 站是 192k；平台没有的档位不列', () => {
    const am = onlineAddress(2, { platform: 'am', id: '1' }, 'flac', 'm4a') ?? '';
    const apple = model('flac', { trackPath: am, tiers: ['320k', 'flac', 'flac24bit'] });
    expect(details(apple)).toEqual(['256k', '最高 48 kHz', '最高 192 kHz']);
    expect(apple?.choices.map((choice) => choice.kbps)).toEqual([256, null, null]);
    const bl = onlineAddress(2, { platform: 'bl', id: '1' }, '128k', 'm4a') ?? '';
    expect(details(model('128k', { trackPath: bl, tiers: ['128k'] }))).toEqual(['192k']);
    // 请求的那档总在，平台后来不再提供它时也看得到勾选
    expect(model('flac', { tiers: ['128k', '320k'] })?.choices.map((item) => item.quality)).toEqual(
      ['128k', '320k', 'flac'],
    );
  });

  it('Apple 的两种无损以 48 kHz 为界，24 位、48 kHz 以内是 Lossless', () => {
    const am = onlineAddress(2, { platform: 'am', id: '1' }, 'flac24bit', 'm4a') ?? '';
    const reading: FormatReading = { lossless: true, bits: 24 };
    expect(model('flac24bit', { trackPath: am, reading, sampleRate: 48000 })?.tier).toBe('flac');
    expect(model('flac24bit', { trackPath: am, reading, sampleRate: 96000 })?.tier).toBe(
      'flac24bit',
    );
    expect(model('flac24bit', { reading, sampleRate: 48000 })?.tier).toBe('flac24bit');
  });

  it('补全的版本写「补全」，不按格式算实际档位', () => {
    const value = model('flac', {
      unblocked: new Set(['wy:7']),
      reading: lossy,
      bitrate: 128,
    });
    expect(value?.badge).toBe('补全');
    expect(value?.tier).toBeNull();
    expect(value?.unblocked).toBe(true);
    expect(details(value)?.[2]).toBe('FLAC');
  });

  it('正在换这一首时标记写目标档位；换的是别的地址时不算', () => {
    const value = model('320k', { switching: { from: path('320k'), quality: 'flac' } });
    expect(value?.switching).toBe(true);
    expect(value?.badge).toBe('无损');
    const other = model('320k', { switching: { from: path('320k', '8'), quality: 'flac' } });
    expect(other?.switching).toBe(false);
    expect(other?.badge).toBe('320k');
  });
});

it('右键菜单里的「音质」一项画着当前音质的徽章，补全的写「补全」', () => {
  const badge = (trackPath: string, unblocked: readonly string[] = []) => {
    const found = model('flac', { trackPath, unblocked: new Set(unblocked) });
    if (!found) throw new Error('没有音质菜单');
    const track = { path: trackPath } as Track;
    const rest = {
      logo: null,
      local: false,
      facts: [],
      reading: 'pending',
      pick() {},
      setDefault() {},
    } as const;
    const { mark } = qualityBranch({ ...found, track, ...rest }, t);
    const brand = { color: '#00d26a', logo: '', stripes: ['#00d26a', '#ffd400', '#00a866'] };
    const status = bindService(musicStatusKey, {
      state: atom(
        musicStatusRead(musicStatusSources(['wy', 'am']).map((source) => ({ ...source, brand }))),
      ),
      refresh() {},
      apply() {},
      reconnect: () => Promise.resolve(),
      dispose() {},
    });
    return renderToStaticMarkup(
      createElement(ServicesContext, { value: serviceMap([status]) }, mark),
    ).replace(/<[^>]+>/g, '');
  };
  const apple = onlineAddress(2, { platform: 'am', id: '7' }, 'flac24bit') ?? '';
  expect(badge(apple)).toBe('Hi-Res Lossless');
  expect(badge(path('flac'))).toBe('SQ');
  expect(badge(path('flac'), ['wy:7'])).toBe('补全');
});
