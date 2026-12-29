import { createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import {
  atmosComponentMissingAtom,
  startAtmosComponent,
} from '../../../src/playback/atmosComponent.ts';
import { startPlayback } from '../../../src/playback/playback.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { makeTrack } from '../../fixtures/tracks.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const ATMOS = Uint8Array.from(Buffer.from('0000000f646563330e00200f000110', 'hex'));
const PLAIN = Uint8Array.from(Buffer.from('0000000d646563330e00200f00', 'hex'));
const URL_BASE = 'https://media.test/';

const local = (name: string, codec = 'E-AC3') =>
  makeTrack({ path: `file://E:/Music/${name}`, codec, channels: 6 });

async function start(components: readonly string[] = []) {
  const host = installFakeHost();
  const files = new Map([
    ['atmos.m4a', ATMOS],
    ['other-atmos.m4a', ATMOS],
    ['plain.m4a', PLAIN],
  ]);
  host.answer('config.getComponents', {
    success: true,
    count: components.length,
    components: components.map((filename) => ({ filename, name: filename, version: '1.0' })),
  });
  host.answer('media.getStreamUrl', (params) => {
    const name = String(params['path']).split('/').at(-1) ?? '';
    const file = files.get(name);
    return file
      ? { success: true, url: URL_BASE + name, size: file.length, mimeType: 'audio/mp4' }
      : hostFailure('NOT_FOUND');
  });
  vi.stubGlobal('fetch', async (url: string) => {
    const file = files.get(url.slice(URL_BASE.length));
    return file ? new Response(file) : new Response(null, { status: 404 });
  });
  const store = createStore();
  const playback = startPlayback(store, host.fb);
  await playback.ready;
  const service = startAtmosComponent(store, host.fb);
  onTestFinished(() => {
    service.dispose();
    playback.dispose();
    vi.unstubAllGlobals();
  });
  return {
    host,
    missing: () => store.get(atmosComponentMissingAtom),
    play: async (track: ReturnType<typeof makeTrack>) => {
      host.emit('playback:trackChanged', track);
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}

describe('startAtmosComponent', () => {
  it('播放本地全景声文件且没装组件时提醒，换到别的歌后仍保留', async () => {
    const { play, missing } = await start(['foo_playcount']);
    expect(missing()).toBe(false);
    await play(local('atmos.m4a'));
    expect(missing()).toBe(true);
    await play(local('song.flac', 'FLAC'));
    expect(missing()).toBe(true);
  });

  it('装了组件时不提醒，文件名带不带 .dll 都认', async () => {
    for (const filename of ['foo_input_joc', 'C:\\fb2k\\foo_input_joc.dll']) {
      const { play, missing } = await start([filename]);
      await play(local('atmos.m4a'));
      expect(missing()).toBe(false);
    }
  });

  it('普通 E-AC-3、其他编码与在线曲目不提醒', async () => {
    const { host, play, missing } = await start();
    await play(local('plain.m4a'));
    await play(local('atmos.m4a', 'AAC'));
    await play(makeTrack({ path: 'http://radio.test/atmos.m4a', codec: 'E-AC3' }));
    expect(missing()).toBe(false);
    expect(host.callsTo('media.getStreamUrl')).toHaveLength(1);
  });

  it('组件清单或文件读取失败时不下结论，下一首再查', async () => {
    const { host, play, missing } = await start();
    await play(local('gone.m4a'));
    expect(missing()).toBe(false);
    host.answer('config.getComponents', hostFailure('OPERATION_FAILED'));
    await play(local('atmos.m4a'));
    expect(missing()).toBe(false);
    host.answer('config.getComponents', { success: true, count: 0, components: [] });
    await play(local('other-atmos.m4a'));
    expect(missing()).toBe(true);
  });
});
