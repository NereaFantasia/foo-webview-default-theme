import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import type { ReactNode } from 'react';
import type { Translate } from '../../i18n/translate.ts';
import type { LyricsState } from '../../lyrics/lyricsService.ts';
import { InfoCopy } from '../../track/info/InfoCopy.tsx';
import { InfoFormat } from '../../track/info/InfoFormat.tsx';
import { InfoTable } from '../../track/info/InfoParts.tsx';
import { InfoSound, parseKeyTag } from '../../track/info/InfoSound.tsx';
import { findInfoTag, type InfoTag, type TrackInfoState } from '../../track/info/trackInfoModel.ts';
import { kilohertz, signed, type TrackSound } from '../../track/info/trackSound.ts';
import type { MusicAnalysis } from '../../server/musicFacts.ts';
import { keyText, SoundTraits, VocalSpans } from './SongAnalysis.tsx';
import { lyricSpans } from './lyricSpans.ts';
import type { SongSession } from './songSession.ts';
import { TimeRuler } from './TimeRuler.tsx';
import styles from './SongTechnical.module.css';

interface SectionProps {
  readonly state: TrackInfoState;
  readonly t: Translate;
  readonly locale: string;
}

/** 短于它的静音不显示，秒 */
const SHORT_SILENCE = 0.1;

/** 「声音」：在信息页那几项之外加上有歌词的段落、响度范围、首尾静音与 ReplayGain。响度范围与真峰值同样先用平台的值 */
export function SongSound({
  state,
  t,
  session,
  tags,
  bpm: marked = null,
  analysis = null,
  awaiting = false,
  duration,
  children,
}: SectionProps & {
  readonly session: Pick<SongSession, 'sound' | 'lyrics'>;
  readonly tags: readonly InfoTag[];
  /** 平台标的速度，标签里没有时用 */
  readonly bpm?: number | null;
  readonly analysis?: MusicAnalysis | null | undefined;
  /** 平台分析还在取 */
  readonly awaiting?: boolean;
  /** 秒 */
  readonly duration: number;
  /** 接在波形与有歌词的段落下面 */
  readonly children?: ReactNode;
}) {
  const { clips, silence, ...measured } = useAtomValueRawSync(session.sound);
  const loudnessRange = awaiting ? null : (analysis?.loudnessRange ?? measured.loudnessRange);
  const truePeak = awaiting ? null : (analysis?.truePeak ?? measured.truePeak);
  const bpm = Number(findInfoTag(tags, ['BPM'])[0]);
  const seconds = (value: number | undefined) =>
    value !== undefined && value >= SHORT_SILENCE
      ? t('song.seconds', { value: value.toFixed(1) })
      : null;
  return (
    <InfoSound
      sound={session.sound}
      taggedBpm={bpm > 0 ? Math.round(bpm) : marked}
      taggedKey={parseKeyTag(findInfoTag(tags, ['INITIALKEY'])[0])}
      analysis={analysis}
      awaiting={awaiting}
      t={t}
    >
      {analysis?.vocals.length ? (
        <VocalSpans spans={analysis.vocals} duration={duration} caption={t('song.vocals')} />
      ) : (
        <LyricSpans lyrics={session.lyrics} duration={duration} t={t} />
      )}
      {children}
      {analysis && <SoundTraits traits={analysis.traits} t={t} />}
      <div className={styles.readings}>
        <InfoTable
          rows={[
            [t('song.endKey'), analysis?.endKey ? keyText(analysis.endKey, t) : null],
            [
              t('song.loudnessRange'),
              loudnessRange === null ? null : `${loudnessRange.toFixed(1)} LU`,
            ],
            [t('song.truePeak'), truePeak === null ? null : `${signed(truePeak.toFixed(1))} dBTP`],
            [t('song.clipping'), clips === null ? null : t('song.clipCount', { count: clips })],
            [t('song.leadSilence'), seconds(silence?.lead)],
            [t('song.tailSilence'), seconds(silence?.tail)],
          ]}
        />
      </div>
      <ReplayGain state={state} t={t} />
    </InfoSound>
  );
}

/** 波形下面的一条：有歌词的时段，带时间标尺。歌词没有逐行时间时不渲染 */
function LyricSpans({
  lyrics,
  duration,
  t,
}: {
  readonly lyrics: Atom<LyricsState>;
  readonly duration: number;
  readonly t: Translate;
}) {
  const state = useAtomValueRawSync(lyrics);
  const spans =
    state.status === 'ready' && state.content.kind === 'synced'
      ? lyricSpans(state.content.lines, duration)
      : [];
  if (!spans.length) return null;
  return (
    <div className={styles.spans}>
      <div className={styles.track} aria-hidden>
        {spans.map(({ start, end }) => (
          <span
            key={start}
            style={{
              insetInlineStart: `${(start / duration) * 100}%`,
              width: `${((end - start) / duration) * 100}%`,
            }}
          />
        ))}
      </div>
      <TimeRuler duration={duration} />
      <span className={styles.caption}>{t('song.lyricSpans')}</span>
    </div>
  );
}

function ReplayGain({ state, t }: Pick<SectionProps, 'state' | 't'>) {
  if (state.replayGain.status !== 'ready') return null;
  const { trackGain, trackPeak, albumGain, albumPeak } = state.replayGain.value;
  const rows = [
    [t('song.gainTrack'), trackGain, trackPeak],
    [t('song.gainAlbum'), albumGain, albumPeak],
  ].filter(([, gain, peak]) => gain || peak);
  if (!rows.length) return null;
  return (
    <table className={styles.gain}>
      <thead>
        <tr>
          <th scope="col">ReplayGain</th>
          <th scope="col">{t('song.gain')}</th>
          <th scope="col">{t('song.peak')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, gain, peak]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>
              <InfoCopy text={gain ?? ''}>{gain ? signed(gain) : ''}</InfoCopy>
            </td>
            <td>
              <InfoCopy text={peak ?? ''}>{peak ?? ''}</InfoCopy>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 「格式」：在信息页那几项之外加上压缩率、有效位深、频谱上限与音频 MD5 */
export function SongFormat({
  state,
  t,
  locale,
  sound,
}: SectionProps & { readonly sound: Atom<TrackSound> }) {
  const { effectiveBits, ceiling, twin } = useAtomValueRawSync(sound);
  const { encoding, bitDepth, md5 } = state.audio.status === 'ready' ? state.audio.value : {};
  const technical = state.metadata.status === 'ready' ? state.metadata.value.info : state.track;
  const bits = Number(bitDepth);
  const raw = technical ? (technical.sampleRate * technical.channels * bits) / 1000 : 0;
  const lossless = encoding === 'lossless';
  return (
    <InfoFormat
      state={state}
      t={t}
      locale={locale}
      measured={[
        [
          t('song.compression'),
          lossless && technical && raw > 0 && technical.bitrate > 0
            ? new Intl.NumberFormat(locale, { style: 'percent' }).format(technical.bitrate / raw)
            : null,
        ],
        [
          t('song.effectiveBits'),
          // 16 位文件用满 16 位是常态，不显示
          lossless && effectiveBits !== null && (bits > 16 || effectiveBits < bits)
            ? `${effectiveBits} bit`
            : null,
        ],
        [t('song.ceiling'), ceiling === null ? null : kilohertz(ceiling)],
      ]}
      channels={(count) =>
        count === 1
          ? t('song.mono')
          : count === 2
            ? t(twin ? 'song.twinMono' : 'song.stereo')
            : String(count)
      }
      rest={[[t('song.md5'), md5]]}
    />
  );
}
