import type { Translate } from '../../i18n/translate.ts';
import { AudioStreamRow } from './AudioStreamRow.tsx';
import {
  InfoFigures,
  InfoSection,
  InfoTable,
  type InfoFigure,
  type InfoRowText,
} from './InfoParts.tsx';
import type { TrackInfoState } from './trackInfoModel.ts';
import { trackInfoRows } from './trackInfoRows.ts';

export interface InfoFormatProps {
  readonly state: TrackInfoState;
  readonly t: Translate;
  readonly locale: string;
  /** 接在比特率后面 */
  readonly measured?: readonly InfoRowText[];
  /** 接在最后 */
  readonly rest?: readonly InfoRowText[];
  /** 声道的写法；缺省只在不是立体声时写声道数 */
  readonly channels?: (count: number) => string | null;
}

/** 「格式」一节：编码、位深（有损编码写比特率）与采样率用大字，其余各占一行。什么都读不到时整节不出 */
export function InfoFormat({
  state,
  t,
  locale,
  measured = [],
  rest = [],
  channels = (count) => (count === 2 ? null : String(count)),
}: InfoFormatProps) {
  const { track, metadata, audio } = state;
  if (!track) return null;
  const technical = metadata.status === 'ready' ? metadata.value.info : track;
  const { encoding, bitDepth, tool } = audio.status === 'ready' ? audio.value : {};
  const lossless = encoding === 'lossless';
  const bitrate = technical.bitrate > 0 ? String(Math.round(technical.bitrate)) : null;
  const figures: InfoFigure[] = [];
  if (technical.codec)
    figures.push({
      label: lossless
        ? t('trackInfo.lossless')
        : encoding === 'lossy'
          ? t('trackInfo.lossy')
          : t('trackInfo.codec'),
      value: technical.codec,
    });
  if (lossless && Number(bitDepth) > 0)
    figures.push({ label: t('trackInfo.bitDepth'), value: String(bitDepth), unit: 'bit' });
  if (!lossless && bitrate)
    figures.push({ label: t('trackInfo.bitrate'), value: bitrate, unit: 'kbps' });
  if (technical.sampleRate > 0)
    figures.push({
      label: t('trackInfo.sampleRate'),
      value: String(technical.sampleRate / 1000),
      unit: 'kHz',
    });
  if (!figures.length) return null;
  return (
    <InfoSection title={t('trackInfo.format')} name="format">
      <InfoFigures items={figures} />
      <InfoTable
        rows={[
          [t('trackInfo.bitrate'), lossless && bitrate ? `${bitrate} kbps` : null],
          ...measured,
          [t('trackInfo.channels'), technical.channels > 0 ? channels(technical.channels) : null],
          [t('trackInfo.encoder'), tool],
          ...rest,
        ]}
      >
        <AudioStreamRow track={track} t={t} locale={locale} />
      </InfoTable>
    </InfoSection>
  );
}

/** 「视频」一节：画面参数。没有画面或还没读到时整节不出 */
export function InfoVideo({ state, t, locale }: Pick<InfoFormatProps, 'state' | 't' | 'locale'>) {
  const rows = trackInfoRows(state, 'video', t, locale).filter((row) => row.values.length > 0);
  return rows.length ? (
    <InfoSection title={t('trackInfo.video')} name="video">
      <InfoTable rows={rows.map((row) => [t(row.label), row.values.join('\n')])} />
    </InfoSection>
  ) : null;
}
