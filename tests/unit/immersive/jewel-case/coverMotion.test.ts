// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCoverVideo } from '../../../../src/immersive/jewel-case/coverMotion.ts';

const GET_CONTEXT = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'getContext');

afterEach(() => {
  vi.restoreAllMocks();
  if (GET_CONTEXT) Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', GET_CONTEXT);
});

/** jsdom 不解码视频，也没有二维画布：就绪状态与播放时刻由用例给出 */
function setup() {
  const media = { video: null as HTMLMediaElement | null, ready: 0, time: 0, playing: false };
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async function (
    this: HTMLMediaElement,
  ) {
    media.video = this;
    media.playing = true;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {
    media.playing = false;
  });
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockImplementation(() => media.ready);
  vi.spyOn(HTMLMediaElement.prototype, 'currentTime', 'get').mockImplementation(() => media.time);
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: () => ({ drawImage: () => {} }),
  });
  return { media, player: createCoverVideo('https://mvod.itunes.apple.com/a.mp4', 512) };
}

describe('CD 盒封面上的短片', () => {
  it('按 CORS 取并静音循环，画面能做贴图', () => {
    const { media } = setup();
    expect(media.video?.crossOrigin).toBe('anonymous');
    expect([media.video?.muted, media.video?.loop]).toEqual([true, true]);
    expect(media.playing).toBe(true);
  });

  it('能解出画面后才给，同一时刻不重复给', () => {
    const { media, player } = setup();
    expect(player.tick(0)).toBe(false);
    media.ready = 2;
    expect(player.tick(0)).toBe(true);
    expect(player.tick(0)).toBe(false);
    media.time = 0.04;
    expect(player.tick(0)).toBe(true);
  });

  it('暂停时停在当前画面，画过一帧后舞台可以停画；恢复后接着放', () => {
    const { media, player } = setup();
    player.setPaused?.(true);
    expect(media.playing).toBe(false);
    expect(player.running?.()).toBe(true);
    media.ready = 2;
    player.tick(0);
    expect(player.running?.()).toBe(false);
    player.setPaused?.(false);
    expect(media.playing).toBe(true);
    expect(player.running?.()).toBe(true);
  });
});
