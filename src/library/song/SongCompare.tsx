import type { LibraryTrack } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Translate } from '../../i18n/translate.ts';
import { Bone } from '../../kit/Bone.tsx';
import { useElementWidth } from '../../kit/useElementWidth.ts';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { playingTrackKeyAtom } from '../../playback/playingTrack.ts';
import { NO_READING, waitingClass } from '../../track/info/InfoParts.tsx';
import type { Spectrogram } from '../../track/info/spectrogram.ts';
import { signed, type TrackReadings } from '../../track/info/trackSound.ts';
import { albumArtwork } from '../SongArt.tsx';
import { SongContext } from './songContext.ts';
import type { SongDeps } from './songSession.ts';
import { SongSheet } from './SongSheet.tsx';
import { Playhead } from './SongSpectrogram.tsx';
import { createSpectrogramPainter } from './spectrogramCanvas.ts';
import { loadSpectrogram, RECENT_LIMIT, useSpectrogramColors } from './useSpectrogram.ts';
import styles from './SongCompare.module.css';

/** 图上最高画到的频率，Hz。再高的部分裁掉，否则 CD 音质的几首会被压成窄窄一条 */
const MAX_HERTZ = 48000;
/** 不知道采样率时按 CD 音质算 */
const CD_RATE = 44100;

interface Result {
  /** 还没读到时为 undefined，读不出为 null */
  readonly readings?: TrackReadings | null;
  readonly data: Spectrogram | null;
  readonly failed: boolean;
}

const EMPTY: Result = { data: null, failed: false };

/** 逐首取读数与声谱图，前一首完成再取下一首；对话框关闭时中止 */
function useResults(tracks: readonly LibraryTrack[], deps: SongDeps | null) {
  const [results, setResults] = useState<Readonly<Record<string, Result>>>({});
  useEffect(() => {
    if (!deps) return;
    const controller = new AbortController();
    const { signal } = controller;
    const run = async () => {
      for (const track of tracks) {
        const patch = (part: Partial<Result>) => {
          if (!signal.aborted)
            setResults((all) => ({
              ...all,
              [track.handle]: { ...(all[track.handle] ?? EMPTY), ...part },
            }));
        };
        patch({ readings: await deps.readings(track, signal).catch(() => null) });
        if (signal.aborted) return;
        const complete = await loadSpectrogram(
          deps.spectrogram,
          track,
          signal,
          (data) => patch({ data }),
          deps.spectrogramCache,
        );
        if (signal.aborted) return;
        if (!complete) patch({ failed: true });
      }
    };
    void run();
    return () => controller.abort();
  }, [tracks, deps]);
  return results;
}

/** 同一首的几个版本并排对比，第一行是页面上的这一首。各行的声谱图用同一套频率与时间刻度 */
export function SongCompare({
  track,
  versions,
  t,
  onPlayFrom,
  onClose,
}: {
  readonly track: LibraryTrack;
  readonly versions: readonly LibraryTrack[];
  readonly t: Translate;
  onPlayFrom(track: LibraryTrack, seconds: number): void;
  onClose(): void;
}) {
  // 打开期间媒体库刷新会换掉这几个对象，不为它重新计算
  const [tracks] = useState(() => [track, ...versions].slice(0, RECENT_LIMIT));
  const results = useResults(tracks, useContext(SongContext));
  const playingKey = useAtomValueRawSync(playingTrackKeyAtom);
  const { palette, shades } = useSpectrogramColors();
  const scope = useMemo(
    () => ({
      nyquist: Math.min(MAX_HERTZ, Math.max(...tracks.map((one) => one.sampleRate || CD_RATE)) / 2),
      duration: Math.max(1, ...tracks.map((one) => one.duration)),
    }),
    [tracks],
  );
  return (
    <SongSheet
      name="compare"
      title={t('song.compareOf', { title: track.title })}
      t={t}
      onClose={onClose}
    >
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">{t('song.version')}</th>
              <th scope="col" className={styles.plot}>
                {t('song.spectrogram')}
                <small>{`0–${Math.round(scope.nyquist / 1000)} kHz`}</small>
              </th>
              {COLUMNS.map(({ label, unit }) => (
                <th key={label} scope="col" className={styles.number}>
                  {t(label)}
                  <small>{unit}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {tracks.map((one, index) => (
              <CompareRow
                key={one.handle}
                track={one}
                current={index === 0}
                playing={trackKeyOf(one) === playingKey}
                result={results[one.handle] ?? EMPTY}
                scope={scope}
                shades={shades}
                byLightness={palette === 'cover'}
                t={t}
                onPlayFrom={onPlayFrom}
              />
            ))}
          </tbody>
        </table>
      </div>
      {versions.length >= RECENT_LIMIT && (
        <p className={styles.note}>{t('song.compareLimit', { count: RECENT_LIMIT })}</p>
      )}
    </SongSheet>
  );
}

const oneDecimal = (value: number) => signed(value.toFixed(1));

/** 各列读数，没有的项为 null；单位写在表头 */
const COLUMNS = [
  {
    label: 'song.ceiling',
    unit: 'kHz',
    text: ({ ceiling }: TrackReadings) => ceiling && Number((ceiling / 1000).toFixed(1)),
  },
  {
    label: 'song.effectiveBits',
    unit: 'bit',
    text: ({ effectiveBits }: TrackReadings) => effectiveBits,
  },
  {
    label: 'trackInfo.dynamicRange',
    unit: 'DR',
    text: ({ dynamicRange }: TrackReadings) => dynamicRange && Math.round(dynamicRange),
  },
  {
    label: 'trackInfo.loudness',
    unit: 'LUFS',
    text: ({ loudness }: TrackReadings) => loudness && oneDecimal(loudness),
  },
  {
    label: 'song.truePeak',
    unit: 'dBTP',
    text: ({ truePeak }: TrackReadings) => truePeak && oneDecimal(truePeak),
  },
  { label: 'song.clipping', unit: '', text: ({ clips }: TrackReadings) => clips },
] as const;

const CompareRow = memo(function CompareRow({
  track,
  current,
  playing,
  result,
  scope,
  shades,
  byLightness,
  t,
  onPlayFrom,
}: {
  readonly track: LibraryTrack;
  /** 页面上的这一首，曲名不可点 */
  readonly current: boolean;
  readonly playing: boolean;
  readonly result: Result;
  readonly scope: Pick<Spectrogram, 'nyquist' | 'duration'>;
  readonly shades: readonly string[];
  readonly byLightness: boolean;
  readonly t: Translate;
  onPlayFrom(track: LibraryTrack, seconds: number): void;
}) {
  const { readings, data, failed } = result;
  const painter = useMemo(
    () => createSpectrogramPainter(shades, byLightness),
    [shades, byLightness],
  );
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const frame = useElementWidth<HTMLDivElement>(setWidth);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (element && width)
      painter.preview(
        element,
        data,
        { width, height: element.clientHeight, scale: window.devicePixelRatio },
        scope,
      );
  }, [painter, data, width, scope]);
  const format = [
    /\d{4}/.exec(track.date)?.[0],
    track.codec,
    track.sampleRate > 0 && `${track.sampleRate / 1000} kHz`,
  ];
  return (
    <tr data-compare-row={track.handle}>
      <td>
        <div className={styles.version}>
          {albumArtwork(track, 40)}
          <div>
            <span className={styles.name} data-tip={track.title}>
              {current ? (
                track.title
              ) : (
                <ObjectLink to={{ kind: 'song', song: track }}>{track.title}</ObjectLink>
              )}
            </span>
            <span className={styles.detail} data-tip={track.album}>
              {track.album}
            </span>
            <span className={styles.detail}>{format.filter(Boolean).join('  ')}</span>
          </div>
        </div>
      </td>
      <td className={styles.plot}>
        <div
          ref={frame}
          className={styles.picture}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const seconds = ((event.clientX - box.left) / box.width) * scope.duration;
            if (seconds < track.duration) onPlayFrom(track, seconds);
          }}
        >
          {!data?.complete && !failed && (
            <Bone
              flat
              width="auto"
              height="auto"
              radius={0}
              style={{ position: 'absolute', inset: 0 }}
            />
          )}
          <canvas
            ref={canvas}
            role="img"
            aria-label={t('song.spectrogramOf', { title: `${track.title} ${track.album}` })}
          />
          {failed && <span className={styles.failed}>{t('song.spectrogramFailed')}</span>}
          {playing && <Playhead duration={scope.duration} />}
        </div>
      </td>
      {COLUMNS.map(({ label, text }) => (
        <td key={label} className={styles.number}>
          {readings === undefined ? (
            <span className={waitingClass}>{NO_READING}</span>
          ) : (
            ((readings && text(readings)) ?? NO_READING)
          )}
        </td>
      ))}
    </tr>
  );
});
