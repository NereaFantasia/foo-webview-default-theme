import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import type { Translate } from '../../i18n/translate.ts';
import type { MusicAnalysis, MusicKey } from '../../server/musicFacts.ts';
import type { ReactNode } from 'react';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  InfoFigures,
  InfoSection,
  NO_READING,
  waitingClass,
  type InfoFigure,
} from './InfoParts.tsx';
import styles from './InfoSound.module.css';
import { signed, type TrackSound } from './trackSound.ts';
import {
  nextWaveStyle,
  setWaveStyle,
  WAVE_HEIGHT,
  WAVE_WIDTH,
  wavePaths,
  waveStyleAtom,
} from './waveStyles.ts';

/** 调性拆成主音与调式，主音写大字，调式写成单位 */
export function keyParts({ tonic, mode }: MusicKey, t: Translate) {
  const note = tonic.charAt(0);
  const value = tonic.endsWith('b')
    ? t('song.flat', { note })
    : tonic.endsWith('#')
      ? t('song.sharp', { note })
      : note;
  return { value, unit: t(mode === 'major' ? 'song.major' : 'song.minor') };
}

/** 把 `INITIALKEY` 标签（如 `C`、`F#`、`Bm`）解析为调性；无法识别时答 null */
export function parseKeyTag(value: string | null | undefined): MusicKey | null {
  if (typeof value !== 'string') return null;
  const match = /^([A-G][b#]?)(m)?$/.exec(value.trim());
  const tonic = match?.[1];
  return tonic ? { tonic, mode: match[2] ? 'minor' : 'major' } : null;
}

/**
 * 速度、调性、动态范围、整体响度与整首的波形。都没有时整节不出。`taggedBpm` 是标签或平台写的速度，算不出时用；
 * 有平台分析 `analysis` 时，速度与响度固定用平台的值，本机算完后不换掉
 */
export function InfoSound({
  sound,
  taggedBpm,
  taggedKey = null,
  analysis,
  awaiting = false,
  t,
  children,
}: {
  readonly sound: Atom<TrackSound>;
  readonly taggedBpm: number | null;
  readonly taggedKey?: MusicKey | null;
  readonly analysis?: MusicAnalysis | null | undefined;
  /** 平台分析还在取：速度与响度先占位，不显示本机的读数 */
  readonly awaiting?: boolean;
  readonly t: Translate;
  /** 接在波形下面 */
  readonly children?: ReactNode;
}) {
  const { pending, wave, ...measured } = useAtomValueRawSync(sound);
  const tempo = analysis ? (taggedBpm ?? measured.bpm) : (measured.bpm ?? taggedBpm);
  const bpm = awaiting ? null : tempo;
  const { dynamicRange } = measured;
  const rawKey = awaiting ? null : (analysis?.key ?? taggedKey);
  const key = rawKey ? keyParts(rawKey, t) : null;
  const loudness = awaiting ? null : (analysis?.loudness ?? measured.loudness);
  const waiting = pending || awaiting;
  const none = [wave, bpm, key, dynamicRange, loudness].every((value) => value === null);
  if (!waiting && none) return null;
  const figure = (label: string, value: string | null, unit?: string): InfoFigure[] =>
    value !== null
      ? [{ label, value, ...(unit ? { unit } : {}) }]
      : waiting
        ? [{ label, value: NO_READING }]
        : [];
  const items = [
    ...figure(t('trackInfo.tempo'), bpm === null ? null : String(bpm), 'BPM'),
    ...(key ? [{ label: t('trackInfo.key'), ...key }] : []),
    ...figure(
      t('trackInfo.dynamicRange'),
      dynamicRange === null ? null : `DR ${Math.round(dynamicRange)}`,
    ),
    ...figure(
      t('trackInfo.loudness'),
      loudness === null ? null : signed(loudness.toFixed(1)),
      'LUFS',
    ),
  ];
  return (
    <InfoSection title={t('trackInfo.sound')} name="sound">
      <InfoFigures items={items} columns={Math.max(3, items.length)} />
      {(wave || pending) && <Wave wave={wave} t={t} />}
      {children}
    </InfoSection>
  );
}

/** 整首的波形，单击换一种画法。还没算完时是一条细线，不能点 */
function Wave({ wave, t }: { readonly wave: TrackSound['wave']; readonly t: Translate }) {
  const store = useStore();
  const style = useAtomValueRawSync(waveStyleAtom);
  const drawing = (
    <svg
      // 算完或换画法时重新挂载，播放波形展开的动画
      key={wave ? style : 'pending'}
      className={`${styles.wave} ${wave ? '' : waitingClass}`}
      viewBox={`0 0 ${WAVE_WIDTH} ${WAVE_HEIGHT}`}
      preserveAspectRatio="none"
      data-pending={!wave || undefined}
      aria-hidden
    >
      {wavePaths(wave, style).map(({ key, d, kind, opacity }) => (
        <path key={key} d={d} data-kind={kind} opacity={opacity} />
      ))}
    </svg>
  );
  return (
    <Tooltip
      content={t('trackInfo.waveStyle', { style: t(`trackInfo.wave.${style}`) })}
      relationship="label"
    >
      <button
        type="button"
        className={styles.switch}
        data-press="off"
        data-wave-style={style}
        disabled={!wave}
        onClick={() => setWaveStyle(store, nextWaveStyle(style))}
      >
        {drawing}
      </button>
    </Tooltip>
  );
}
