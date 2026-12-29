// @vitest-environment jsdom
import { Provider } from 'jotai/react';
import { atom, createStore } from 'jotai/vanilla';
import { act } from 'react';
import { expect, it } from 'vitest';
import { translateAtom } from '../../../../src/i18n/locale.ts';
import { installPrefStorage } from '../../../../src/kit/localPref.ts';
import { InfoSound, parseKeyTag } from '../../../../src/track/info/InfoSound.tsx';
import { NO_SOUND, type TrackSound } from '../../../../src/track/info/trackSound.ts';
import {
  loadWaveStyle,
  WAVE_STYLES,
  waveStyleAtom,
} from '../../../../src/track/info/waveStyles.ts';
import { startSceneEnv } from '../../../fixtures/sceneEnv.ts';

it('单击波形依次换画法，转一圈回到开头，选中的画法下次启动仍在；没算完时不能点', async () => {
  const values = new Map<string, string>();
  installPrefStorage({
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  });
  const store = createStore();
  const sound = atom<TrackSound>({ ...NO_SOUND, pending: true });
  const env = await startSceneEnv();
  const host = env.mount(
    <Provider store={store}>
      <InfoSound sound={sound} taggedBpm={null} t={store.get(translateAtom)} />
    </Provider>,
  );
  const wave = () => host.querySelector<HTMLButtonElement>('[data-wave-style]');
  expect(wave()?.disabled).toBe(true);
  act(() => store.set(sound, { ...NO_SOUND, wave: { low: [1], mid: [0.5], high: [0.2] } }));
  const seen = WAVE_STYLES.map(() => {
    act(() => wave()?.click());
    return wave()?.dataset.waveStyle;
  });
  expect(seen).toEqual([...WAVE_STYLES.slice(1), WAVE_STYLES[0]]);
  act(() => wave()?.click());
  const next = createStore();
  loadWaveStyle(next);
  expect(next.get(waveStyleAtom)).toBe(WAVE_STYLES[1]);
  installPrefStorage(null);
});

it('有平台分析时固定显示平台的速度与响度；分析还在取时不先显示本机的读数', async () => {
  const store = createStore();
  const sound = atom<TrackSound>({ ...NO_SOUND, bpm: 126, loudness: -9 });
  const analysis = {
    key: null,
    endKey: null,
    loudness: -10.5,
    loudnessRange: null,
    truePeak: null,
    traits: {},
    vocals: [],
  };
  const env = await startSceneEnv();
  const show = (props: { analysis?: typeof analysis; awaiting?: boolean }) =>
    env.mount(
      <Provider store={store}>
        <InfoSound sound={sound} taggedBpm={63} {...props} t={store.get(translateAtom)} />
      </Provider>,
    ).textContent;
  expect(show({ analysis })).toMatch(/63.*10\.5/);
  expect(show({ analysis })).not.toContain('126');
  expect(show({ awaiting: true })).not.toContain('126');
  // 没有平台分析的曲目照旧：本机读数优先
  expect(show({})).toMatch(/126.*9\.0/);
});

it('没有平台分析时回退到 INITIALKEY 标签展示调性，等待平台分析期间不闪现', async () => {
  expect(parseKeyTag('C')).toEqual({ tonic: 'C', mode: 'major' });
  expect(parseKeyTag('F#m')).toEqual({ tonic: 'F#', mode: 'minor' });
  expect(parseKeyTag('Bb')).toEqual({ tonic: 'Bb', mode: 'major' });
  expect(parseKeyTag('invalid')).toBeNull();
  const store = createStore();
  const sound = atom<TrackSound>({ ...NO_SOUND, bpm: 120 });
  const env = await startSceneEnv();
  const t = store.get(translateAtom);
  const shown = env.mount(
    <Provider store={store}>
      <InfoSound sound={sound} taggedBpm={null} taggedKey={parseKeyTag('Bm')} t={t} />
    </Provider>,
  ).textContent;
  expect(shown).toContain(`B${t('song.minor')}`);
  const waiting = env.mount(
    <Provider store={store}>
      <InfoSound sound={sound} taggedBpm={null} taggedKey={parseKeyTag('Bm')} awaiting t={t} />
    </Provider>,
  ).textContent;
  expect(waiting).not.toContain(t('song.minor'));
});
