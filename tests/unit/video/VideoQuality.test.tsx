import { FluentProvider, webLightTheme } from '@fluentui/react-components';
import { getDefaultStore } from 'jotai';
import { atom } from 'jotai/vanilla';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { translateAtom } from '../../../src/i18n/locale.ts';
import type { MusicVideoTier } from '../../../src/server/musicVideo.ts';
import { QualityButton } from '../../../src/video/VideoQuality.tsx';
import type { VideoService, VideoState } from '../../../src/video/videoService.ts';

const HD: MusicVideoTier = { id: 80, name: '1080P 高清', locked: null };
const LOW: MusicVideoTier = { id: 32, name: '480P 清晰', locked: null };
const VIP: MusicVideoTier = { id: 120, name: '4K 超高清', locked: 'vip' };
const t = getDefaultStore().get(translateAtom);

function service(
  tiers: readonly MusicVideoTier[],
  playingTier: Pick<MusicVideoTier, 'id' | 'name'> | null,
  online: VideoState['online'] = { platform: 'bl', id: 'BV1B1DKBCEbg_1' },
): VideoService {
  const state: VideoState = {
    status: 'ready',
    path: null,
    track: null,
    timelineOffset: 0,
    format: null,
    chapters: [],
    chapterAuthor: null,
    playingChapter: null,
    online,
    subtitles: [],
    subtitlesNeedLogin: false,
    subtitleTracks: [],
    tiers,
    tier: null,
    playingTier,
  };
  return {
    state: atom(state),
    seekFile: async () => true,
    retry() {},
    chooseTier: async () => true,
    renew: async () => '',
    dispose() {},
  };
}

/** 画出键，读出它的文字与无障碍名；没有键时答 null */
function key(video: VideoService, vertical = false) {
  const html = renderToStaticMarkup(
    <FluentProvider theme={webLightTheme}>
      <QualityButton service={video} disabled={false} vertical={vertical} />
    </FluentProvider>,
  );
  const button = /<button[^>]*aria-label="([^"]*)"[^>]*>(.*?)<\/button>/.exec(html);
  if (!button) return null;
  return {
    label: button[1],
    text: (button[2] ?? '').replace(/<svg.*?<\/svg>/g, '').replace(/<[^>]+>/g, ''),
  };
}

describe('工具条上的画质键', () => {
  it('两档以上（含放不了的档）才出，只有一档或不分档时不出', () => {
    expect(key(service([], null))).toBeNull();
    expect(key(service([HD], HD))).toBeNull();
    expect(key(service([VIP, HD], HD))).not.toBeNull();
  });

  it('横排时写正在放的档的短名，提示与无障碍名写全名；竖排只有图标', () => {
    const label = t('videoInfo.qualityAt', { tier: HD.name });
    expect(key(service([HD, LOW], HD))).toEqual({ label, text: '1080P' });
    expect(key(service([VIP, HD], { id: 120, name: '4K 超高清' }))?.text).toBe('4K');
    expect(key(service([HD, LOW], HD), true)).toEqual({ label, text: '' });
  });

  it('Apple 画质出错后，工具条仍能打开画质菜单降档', () => {
    const video = service([HD, LOW], HD, { platform: 'am', id: 'mv_1001' });
    const html = renderToStaticMarkup(
      <FluentProvider theme={webLightTheme}>
        <QualityButton service={video} disabled />
      </FluentProvider>,
    );
    const button = /<button[^>]*>/.exec(html)?.[0];
    expect(button).toContain(t('videoInfo.qualityAt', { tier: HD.name }));
    expect(button).not.toMatch(/\sdisabled|aria-disabled="true"/);
  });

  it('还不知道在放哪一档时只有图标，提示写「画质」', () => {
    expect(key(service([HD, LOW], null))).toEqual({ label: t('videoInfo.quality'), text: '' });
  });
});
