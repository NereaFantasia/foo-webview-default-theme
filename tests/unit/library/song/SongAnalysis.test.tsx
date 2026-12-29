// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { expect, it } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { keyText } from '../../../../src/library/song/SongAnalysis.tsx';
import { SongSound } from '../../../../src/library/song/SongTechnical.tsx';
import type { MusicAnalysis } from '../../../../src/server/musicFacts.ts';
import { emptyTrackInfo } from '../../../../src/track/info/trackInfoModel.ts';
import { NO_SOUND, type TrackSound } from '../../../../src/track/info/trackSound.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

const ANALYSIS: MusicAnalysis = {
  key: { tonic: 'Eb', mode: 'major' },
  endKey: { tonic: 'F#', mode: 'minor' },
  loudness: -10.5,
  loudnessRange: 3.8,
  truePeak: 0.2,
  traits: { energy: 0.4, acousticness: 1 },
  vocals: [{ start: 10, end: 20, level: 0.6 }],
};

async function render(sound: Partial<TrackSound>, analysis: MusicAnalysis | null) {
  const store = createStore();
  const env = await startSceneEnv();
  const host = env.mount(
    <Provider store={store}>
      <SongSound
        state={emptyTrackInfo(null)}
        t={store.get(translateAtom)}
        locale="zh-CN"
        session={{
          sound: atom({ ...NO_SOUND, ...sound }),
          lyrics: atom({ status: 'missing' as const, key: '', reason: 'local' as const }),
        }}
        tags={[]}
        analysis={analysis}
        duration={100}
      />
    </Provider>,
  );
  return host;
}

it('没播放过的曲目用平台的分析填满声音一节，没有的特征不画', async () => {
  const host = await render({}, ANALYSIS);
  const text = host.textContent;
  expect(text).toContain('−10.5');
  expect(text).toContain('3.8 LU');
  expect(host.querySelectorAll('[data-song-traits] dt')).toHaveLength(2);
  expect(host.querySelector('[data-song-vocals]')).not.toBeNull();
});

it('有平台分析时固定用平台的响度读数，本机算完也不换掉', async () => {
  const host = await render({ loudness: -8.1, loudnessRange: 5, truePeak: -1 }, ANALYSIS);
  const text = host.textContent;
  expect(text).toContain('−10.5');
  expect(text).not.toContain('−8.1');
  expect(text).toContain('3.8 LU');
  expect(text).toContain('0.2 dBTP');
});

it('既没有读数也没有分析时整节不出', async () => {
  expect((await render({}, null)).querySelector('[data-info-section]')).toBeNull();
});

it('调性按界面语言写升降号', () => {
  const t = createStore().get(translateAtom);
  expect(keyText({ tonic: 'Eb', mode: 'major' }, t)).toBe(
    `${t('song.flat', { note: 'E' })} ${t('song.major')}`,
  );
  expect(keyText({ tonic: 'G', mode: 'minor' }, t)).toBe(`G ${t('song.minor')}`);
});
