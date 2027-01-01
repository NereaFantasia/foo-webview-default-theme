import { Button, makeStyles, mergeClasses, Option } from '@fluentui/react-components';
import { ArrowExpand20Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { canvasPng, savePng } from '../../host/saveImage.ts';
import type { Translate } from '../../i18n/translate.ts';
import { Bone } from '../../kit/Bone.tsx';
import { briefNoticeAtom } from '../../kit/briefNotice.ts';
import { ScrollDropdown } from '../../kit/ScrollDropdown.tsx';
import { SegmentedTabs } from '../../kit/SegmentedTabs.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useElementWidth } from '../../kit/useElementWidth.ts';
import { playbackAtom } from '../../playback/playback.ts';
import { clockText } from '../../playback/seekDraft.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { AUDIBLE_HERTZ, spectrogramAt, type Spectrogram } from '../../track/info/spectrogram.ts';
import { kilohertz, type TrackSound } from '../../track/info/trackSound.ts';
import { SongContext } from './songContext.ts';
import type { SongDeps } from './songSession.ts';
import { createSpectrogramPainter, decibelText, PLOT_INSET } from './spectrogramCanvas.ts';
import {
  FIXED_PALETTES,
  PALETTES,
  setSpectrogramPalette,
  spectrogramPaletteAtom,
} from './spectrogramPalettes.ts';
import { SongSheet } from './SongSheet.tsx';
import { useSpectrogram, useSpectrogramColors } from './useSpectrogram.ts';
import styles from './SongSpectrogram.module.css';

const useStyles = makeStyles({
  // 还没算到的部分，图从左到右盖住它
  // Fluent 的下拉框缺省最窄 250
  palette: { minWidth: 0, width: '152px' },
});

/** 频谱上限高过图的这个比例时，线上方放不下说明，写在线下方 */
const LABEL_BELOW = 0.9;

/** 存成图片的尺寸，像素 */
const EXPORT_SIZE = { width: 1280, height: 640, scale: 2 };

interface SpectrogramProps {
  readonly track: Track;
  readonly modified?: number | undefined;
  readonly title: string;
  /** 正在播放的就是这一首：对话框的图上画出播放位置 */
  readonly playing: boolean;
  readonly sound: Atom<TrackSound>;
  readonly t: Translate;
  /** 从这一刻起播放 */
  onPlayFrom(seconds: number): void;
}

/** 整首的声谱图，与波形同一条时间轴；单击打开带刻度的大图。算不出时不占位置 */
export function SongSpectrogram(props: SpectrogramProps) {
  const deps = useContext(SongContext);
  return deps && <SpectrogramPreview {...props} deps={deps} />;
}

function SpectrogramPreview({ deps, ...props }: SpectrogramProps & { readonly deps: SongDeps }) {
  const { t, title } = props;
  const [open, setOpen] = useState(false);
  const { data, failed } = useSpectrogram(props.track, props.sound, deps, props.modified);

  const { palette, cover, shades } = useSpectrogramColors();
  const painter = useMemo(
    () => createSpectrogramPainter(shades, palette === 'cover'),
    [shades, palette],
  );

  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const frame = useElementWidth<HTMLButtonElement>(setWidth);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (element && width)
      painter.preview(element, data, {
        width,
        height: element.clientHeight,
        scale: window.devicePixelRatio,
      });
  }, [painter, data, width]);

  return (
    <>
      {!failed && (
        <div className={styles.preview}>
          <Tooltip content={t('song.enlargeSpectrogram')} relationship="label">
            <button
              ref={frame}
              type="button"
              className={styles.picture}
              data-spectrogram-preview
              onClick={() => setOpen(true)}
            >
              {!data?.complete && (
                <Bone
                  flat
                  width="auto"
                  height="auto"
                  radius={0}
                  style={{ position: 'absolute', inset: 0 }}
                />
              )}
              <canvas ref={canvas} data-filled={data?.filled ?? 0} />
              <span className={styles.enlarge} aria-hidden>
                <ArrowExpand20Regular />
              </span>
            </button>
          </Tooltip>
          <div className={styles.caption}>
            <span>{t('song.spectrogram')}</span>
            {data && data.nyquist > 0 && <span>{`0–${Math.round(data.nyquist / 1000)} kHz`}</span>}
          </div>
        </div>
      )}
      {open && (
        <SpectrogramDialog
          {...props}
          title={title}
          data={data}
          failed={failed}
          painter={painter}
          cover={cover}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function SpectrogramDialog({
  track,
  title,
  playing,
  sound,
  t,
  onPlayFrom,
  data,
  failed,
  painter,
  cover,
  onClose,
}: SpectrogramProps & {
  readonly data: Spectrogram | null;
  readonly failed: boolean;
  readonly painter: ReturnType<typeof createSpectrogramPainter>;
  /** 「跟随封面」的各档颜色 */
  readonly cover: readonly string[];
  onClose(): void;
}) {
  const store = useStore();
  const classes = useStyles();
  const controls = useViewControlStyles();
  const palette = useAtomValueRawSync(spectrogramPaletteAtom);
  const shadesOf = (id: typeof palette) => (id === 'cover' ? cover : FIXED_PALETTES[id]);
  const { ceiling } = useAtomValueRawSync(sound);
  const nyquist = data?.nyquist || track.sampleRate / 2;
  const [audible, setAudible] = useState(false);
  const limit = audible ? AUDIBLE_HERTZ : nyquist;
  // 高过图上最高频率的频谱上限不画
  const reach = ceiling && ceiling <= limit ? ceiling / limit : null;
  const canvas = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const plot = useElementWidth<HTMLDivElement>(setWidth);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element || !width) return;
    const size = { width, height: element.clientHeight, scale: window.devicePixelRatio };
    painter.paint(element, data, getComputedStyle(element), size, limit);
  }, [painter, data, width, limit]);

  const [hover, setHover] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const pointAt = (event: MouseEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) / box.width,
      y: 1 - (event.clientY - box.top) / box.height,
    };
  };
  const reading = hover && data && spectrogramAt(data, hover.x, hover.y, limit);
  const save = async () => {
    const element = canvas.current;
    if (!element || !data) return;
    const image = document.createElement('canvas');
    const style = getComputedStyle(element);
    painter.paint(image, data, style, EXPORT_SIZE, limit, {
      heading: `${title} - ${track.artist}`,
      background: style.getPropertyValue('--colorNeutralBackground1'),
    });
    const saved = await savePng(canvasPng(image), {
      name: `${title} ${t('song.spectrogram')}`,
      title: t('song.saveSpectrogramTitle'),
      filter: t('video.pngFile'),
    });
    if (saved !== null)
      store.set(briefNoticeAtom, {
        text: saved ? 'song.spectrogramSaved' : 'song.spectrogramSaveFailed',
      });
  };

  return (
    <SongSheet
      name="spectrogram"
      title={t('song.spectrogramOf', { title })}
      t={t}
      onClose={onClose}
      tool={
        <div className={styles.tools}>
          {nyquist > AUDIBLE_HERTZ && (
            <SegmentedTabs
              label={t('song.range')}
              value={audible ? 'audible' : 'all'}
              options={[
                { value: 'all', label: t('song.rangeAll') },
                { value: 'audible', label: `0–${AUDIBLE_HERTZ / 1000} kHz` },
              ]}
              onChange={(range) => setAudible(range === 'audible')}
            />
          )}
          <ScrollDropdown
            className={mergeClasses(classes.palette, controls.field)}
            aria-label={t('song.palette')}
            value={t(`song.palette.${palette}`)}
            selectedOptions={[palette]}
            onOptionSelect={(_, { optionValue }) => {
              const next = PALETTES.find((id) => id === optionValue);
              if (next) setSpectrogramPalette(store, next);
            }}
          >
            {PALETTES.map((id) => (
              <Option key={id} value={id} text={t(`song.palette.${id}`)}>
                <span
                  className={styles.swatch}
                  style={{ backgroundImage: `linear-gradient(90deg, ${shadesOf(id).join()})` }}
                  aria-hidden
                />
                {t(`song.palette.${id}`)}
              </Option>
            ))}
          </ScrollDropdown>
        </div>
      }
      action={
        <Button
          className={controls.field}
          disabledFocusable={!data?.complete}
          onClick={() => void save()}
        >
          {t('song.saveSpectrogram')}
        </Button>
      }
    >
      <div ref={plot} className={styles.plot}>
        {!data?.complete && !failed && (
          <Bone
            flat
            width="auto"
            height="auto"
            radius={0}
            style={{ position: 'absolute', ...PLOT_INSET }}
          />
        )}
        <canvas
          ref={canvas}
          className={styles.canvas}
          role="img"
          aria-label={t('song.spectrogramOf', { title })}
          data-filled={data?.filled ?? 0}
        />
        <div
          className={styles.field}
          style={PLOT_INSET}
          data-spectrogram-field
          onPointerMove={(event) => setHover(pointAt(event))}
          onPointerLeave={() => setHover(null)}
          onClick={(event) => onPlayFrom(pointAt(event).x * track.duration)}
        >
          {playing && <Playhead duration={track.duration} />}
          {hover && (
            <>
              <span className={styles.across} style={{ top: `${(1 - hover.y) * 100}%` }} />
              <span className={styles.down} style={{ left: `${hover.x * 100}%` }} />
              {ceiling && reach && (
                <span
                  className={styles.ceiling}
                  style={{ top: `${(1 - reach) * 100}%` }}
                  data-spectrogram-ceiling={reach > LABEL_BELOW ? 'below' : 'above'}
                >
                  <span>{`${t('song.ceiling')} ${kilohertz(ceiling)}`}</span>
                </span>
              )}
            </>
          )}
          {failed && (
            <div className={styles.message} role="alert">
              {t('song.spectrogramFailed')}
            </div>
          )}
        </div>
      </div>
      <div className={styles.readings} data-spectrogram-readings>
        {reading && (
          <>
            <span>{clockText(reading.seconds)}</span>
            <span>{`${(reading.hertz / 1000).toFixed(1)} kHz`}</span>
            {reading.decibels !== null && <span>{`${decibelText(reading.decibels)} dB`}</span>}
          </>
        )}
      </div>
    </SongSheet>
  );
}

/** 播放位置，`duration` 是图的宽度对应的秒数 */
export function Playhead({ duration }: { readonly duration: number }) {
  const { position } = useAtomValueRawSync(playbackAtom);
  const ratio = duration > 0 ? Math.min(1, position / duration) : 0;
  return <span className={styles.down} style={{ left: `${ratio * 100}%` }} data-playhead />;
}
