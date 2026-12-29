import { Button, mergeClasses, RatingDisplay } from '@fluentui/react-components';
import {
  ArrowLeft16Regular,
  ArrowRight16Regular,
  MoreHorizontal16Regular,
  MusicNote2Regular,
} from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';
import { trackOrigin } from '../../host/trackOrigin.ts';
import type { Translate } from '../../i18n/translate.ts';
import type { ContextMenuPoint } from '../../kit/context-menu/contextMenuGeometry.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { TruncatedText } from '../../kit/TruncatedText.tsx';
import { onlineInfoOf, onlineRefOf, onlineTracksAtom } from '../../playback/onlineTracks.ts';
import type { ObjectRef } from '../../nav/objectRef.ts';
import { useViewSwitch } from '../../motion/useViewSwitch.ts';
import { trackKeyOf } from '../../playback/playbackContract.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useFloatKeyStyles } from '../../theme/keyTray.ts';
import { playerBarDisplayAtom } from '../../theme/playerBarDisplay.ts';
import { ExplicitMark, MvKey, TitleMarks } from '../../track/TitleMarks.tsx';
import { TrackAlbum, TrackArtists } from '../../track/TrackCredits.tsx';
import { trackLinks } from '../../track/trackLinks.ts';
import { FavoriteGlyph } from '../../track/FavoriteGlyph.tsx';
import { favoriteLabelKey, useFavorite } from '../../track/useFavorite.ts';
import { usePlayTrackMv } from '../../track/usePlayTrackMv.ts';
import { InfoCopyContext } from '../../track/info/InfoCopy.tsx';
import { InfoFormat, InfoVideo } from '../../track/info/InfoFormat.tsx';
import { InfoPopularity, InfoSource } from '../../track/info/InfoOnline.tsx';
import { InfoSection, InfoSections, InfoTable } from '../../track/info/InfoParts.tsx';
import { InfoSound, parseKeyTag } from '../../track/info/InfoSound.tsx';
import { InfoStaff } from '../../track/info/InfoStaff.tsx';
import { listeningFacts } from '../../track/info/listening.ts';
import type { TrackInfoService } from '../../track/info/trackInfo.ts';
import {
  findInfoTag,
  infoIdentity,
  infoTags,
  infoTitle,
  type TrackInfoState,
} from '../../track/info/trackInfoModel.ts';
import type { TrackInfoTarget } from './trackInfoTarget.ts';
import styles from './TrackInfoPanel.module.css';
import { signed, type TrackSound } from '../../track/info/trackSound.ts';
import { trackStaff } from '../../track/info/trackStaff.ts';

export interface TrackInfoPanelProps {
  readonly service: TrackInfoService;
  readonly target: TrackInfoTarget;
  readonly sound: Atom<TrackSound>;
  readonly t: Translate;
  readonly locale: string;
  readonly renderCover?: (track: Track) => ReactNode;
  readonly onTrackMenu?: (track: Track, at: ContextMenuPoint) => void;
  /** 打开单曲页，没有单曲页的曲目不出入口（见 `TrackLinks.song`） */
  readonly onOpenSong?: (song: ObjectRef) => void;
}

/** CD 的位深 */
const CD_BITS = 16;

/**
 * 右侧卡的信息页：封面与署名，下面依次是声音、格式、收听记录与制作名单，没有内容的节与行不画。
 * 在线曲目把格式与收听记录换成来源与音质、热度。根元素的父元素是滚动容器
 * 换曲时署名与各节按页内换视图上移淡入，封面由 `renderCover` 的内容自己过渡，下缘的键不动
 */
export function TrackInfoPanel({
  service,
  target,
  sound,
  t,
  locale,
  renderCover,
  onTrackMenu,
  onOpenSong,
}: TrackInfoPanelProps) {
  const state = useAtomValueRawSync(service.state);
  const source = useAtomValueRawSync(target.source);
  const playing = useAtomValueRawSync(target.playing);
  const root = useRef<HTMLElement>(null);
  const track = infoIdentity(state);
  const infos = useAtomValueRawSync(onlineTracksAtom);
  const song = track && onOpenSong ? trackLinks(track, infos, null).song?.ref : null;
  const key = track ? trackKeyOf(track) : '';
  const { rating: ratingShown } = useAtomValueRawSync(playerBarDisplayAtom);
  const isPlaying = track !== null && key === trackKeyOf(playing);
  // 换了一首从头看起；刚打开时不动，恢复离开时的位置由右侧卡做
  const shown = useRef(key);
  useLayoutEffect(() => {
    if (shown.current === key) return;
    shown.current = key;
    if (root.current?.parentElement) root.current.parentElement.scrollTop = 0;
  }, [key]);
  const sections = useRef<HTMLDivElement>(null);
  useViewSwitch(sections, key || null);
  const copy = useCallback((text: string) => void service.copy(text), [service]);
  const floating = useFloatKeyStyles();
  const online = track !== null && trackOrigin(track.path) === 'online';
  const tags = state.metadata.status === 'ready' ? infoTags(state.metadata.value.tags) : [];
  const bpm = Number(findInfoTag(tags, ['BPM'])[0]);
  const gain = state.replayGain.status === 'ready' ? state.replayGain.value.trackGain : undefined;
  const about = state.about.status === 'ready' ? state.about.value : null;
  const { effectiveBits, twin } = useAtomValueRawSync(sound);
  const { encoding, bitDepth } = state.audio.status === 'ready' ? state.audio.value : {};
  // 平时不写：由 16 位以内补零得来的高位深文件才提示实际位数
  const padded =
    encoding === 'lossless' &&
    Number(bitDepth) > CD_BITS &&
    effectiveBits !== null &&
    effectiveBits <= CD_BITS;
  const staff = online
    ? (state.facts.status === 'ready' && state.facts.value.staff) || []
    : trackStaff(tags, track?.artists ?? [], t);
  return (
    <section ref={root} className={styles.root} aria-label={t('trackInfo.title')} data-track-info>
      <TrackHead
        track={track}
        state={state}
        showRating={ratingShown && !isPlaying}
        t={t}
        renderCover={renderCover}
        onTrackMenu={onTrackMenu}
        onOpenSong={song ? () => onOpenSong?.(song) : undefined}
      />
      <div ref={sections}>
        {track && (
          // 换曲后制作名单等各节的展开状态从头来
          <InfoCopyContext value={copy}>
            <InfoSections key={key}>
              {online && (
                <InfoSource
                  track={track}
                  playing={isPlaying}
                  specs={about?.specs}
                  editions={about?.editions}
                />
              )}
              <InfoSound
                sound={sound}
                taggedBpm={bpm > 0 ? Math.round(bpm) : (about?.bpm ?? null)}
                taggedKey={parseKeyTag(findInfoTag(tags, ['INITIALKEY'])[0])}
                analysis={about?.analysis}
                awaiting={
                  state.about.status === 'loading' && onlineRefOf(track.path)?.platform === 'am'
                }
                t={t}
              />
              {!online && (
                <InfoFormat
                  state={state}
                  t={t}
                  locale={locale}
                  measured={[[t('song.effectiveBits'), padded ? `${effectiveBits} bit` : null]]}
                  channels={(count) =>
                    count === 2 ? (twin ? t('song.twinMono') : null) : String(count)
                  }
                  rest={[[t('trackInfo.trackGain'), gain && signed(gain)]]}
                />
              )}
              <InfoVideo state={state} t={t} locale={locale} />
              {online ? (
                <InfoPopularity state={state} />
              ) : (
                <Listening state={state} t={t} locale={locale} />
              )}
              <InfoStaff people={staff} online={online} />
            </InfoSections>
          </InfoCopyContext>
        )}
      </div>
      {(source === 'preview' || song) && (
        <div className={styles.pinned}>
          {source === 'preview' && (
            <Tooltip
              content={[t('trackInfo.return'), playing && infoTitle(playing)]
                .filter(Boolean)
                .join(' ')}
              relationship="label"
            >
              <button
                type="button"
                className={mergeClasses(styles.key, floating.key)}
                onClick={() => target.follow('playing')}
              >
                <ArrowLeft16Regular />
                <span className={styles.label}>{t('trackInfo.return')}</span>
              </button>
            </Tooltip>
          )}
          {song && (
            <button
              type="button"
              className={mergeClasses(styles.key, floating.key)}
              onClick={() => onOpenSong?.(song)}
            >
              <span className={styles.label}>{t('trackInfo.viewSong')}</span>
              <ArrowRight16Regular />
            </button>
          )}
        </div>
      )}
    </section>
  );
}

interface SectionProps {
  readonly state: TrackInfoState;
  readonly t: Translate;
  readonly locale: string;
}

function TrackHead({
  track,
  state,
  showRating,
  t,
  renderCover,
  onTrackMenu,
  onOpenSong,
}: Pick<TrackInfoPanelProps, 't' | 'renderCover' | 'onTrackMenu'> & {
  readonly onOpenSong: (() => void) | undefined;
  readonly track: Track | null;
  readonly state: TrackInfoState;
  /** 正在播放的那一首，评分在播放栏上 */
  readonly showRating: boolean;
}) {
  const controls = useViewControlStyles();
  const infos = useAtomValueRawSync(onlineTracksAtom);
  const more = useRef<HTMLButtonElement>(null);
  const names = useRef<HTMLDivElement>(null);
  useViewSwitch(names, track && trackKeyOf(track));
  const playMv = usePlayTrackMv(track);
  if (!track)
    return (
      <div className={styles.head} data-info-head>
        <p className={styles.empty}>{t('trackInfo.noTrack')}</p>
      </div>
    );
  const { rating, metadata } = state;
  const online = onlineInfoOf(track.path, infos);
  const dates =
    metadata.status === 'ready' ? findInfoTag(infoTags(metadata.value.tags), ['DATE']) : [];
  const year = /\d{4}/.exec(dates[0] ?? online?.releaseDate ?? track.date)?.[0];
  const title = <TruncatedText lines={3} text={infoTitle(track)} />;
  return (
    <div
      className={styles.head}
      data-info-head
      onContextMenu={(event) => {
        if (!onTrackMenu) return;
        event.preventDefault();
        event.stopPropagation();
        more.current?.focus();
        onTrackMenu(track, { x: event.clientX, y: event.clientY });
      }}
    >
      <div className={styles.cover}>{renderCover ? renderCover(track) : <MusicNote2Regular />}</div>
      <div ref={names} className={styles.names}>
        <div className={styles.heading}>
          <div className={styles.title}>
            {onOpenSong ? (
              <button type="button" data-press="off" onClick={onOpenSong}>
                {title}
              </button>
            ) : (
              title
            )}
          </div>
          <TitleMarks>
            {online?.explicit && <ExplicitMark />}
            {playMv && <MvKey onPlay={playMv} />}
          </TitleMarks>
        </div>
        <div className={styles.artist}>
          <TrackArtists track={track} />
        </div>
        <div className={styles.album}>
          <TrackAlbum track={track} className={styles['album-name']} />
          {year && <span className={styles.year}>{year}</span>}
        </div>
        {showRating && rating.status === 'ready' && rating.value.rating > 0 && (
          <Tooltip
            content={t(
              rating.value.storage === 'stats' ? 'trackInfo.ratingStats' : 'trackInfo.ratingFile',
            )}
            relationship="description"
          >
            <RatingDisplay
              className={styles.rating}
              value={rating.value.rating}
              size="small"
              color="brand"
              aria-label={t('trackInfo.rating')}
            />
          </Tooltip>
        )}
      </div>
      <div className={styles.actions}>
        {trackOrigin(track.path) === 'online' && <FavoriteKey path={track.path} t={t} />}
        {onTrackMenu && (
          <Tooltip content={t('trackInfo.trackMenu')} relationship="label">
            <Button
              ref={more}
              className={mergeClasses(styles.action, controls.icon)}
              appearance="subtle"
              icon={<MoreHorizontal16Regular />}
              data-info-track-menu
              aria-haspopup="menu"
              onClick={(event) => {
                const bounds = event.currentTarget.getBoundingClientRect();
                onTrackMenu(track, { x: bounds.left, y: bounds.bottom });
              }}
            />
          </Tooltip>
        )}
      </div>
    </div>
  );
}

function FavoriteKey({ path, t }: { readonly path: string; readonly t: Translate }) {
  const controls = useViewControlStyles();
  const infos = useAtomValueRawSync(onlineTracksAtom);
  const favorite = useFavorite('track', onlineRefOf(path), onlineInfoOf(path, infos));
  if (!favorite.available) return null;
  return (
    <Tooltip content={t(favoriteLabelKey(favorite))} relationship="label">
      <Button
        className={mergeClasses(styles.action, controls.icon)}
        appearance="subtle"
        icon={
          <FavoriteGlyph
            favorite={favorite}
            size={16}
            className={favorite.on && !favorite.star ? styles.on : undefined}
          />
        }
        disabled={!favorite.enabled}
        onClick={favorite.toggle}
      />
    </Tooltip>
  );
}

function Listening({ state, t, locale }: SectionProps) {
  const facts = listeningFacts(state, locale);
  return facts ? (
    <InfoSection title={t('trackInfo.listening')} name="listening">
      <InfoTable
        rows={[
          [t('trackInfo.plays'), facts.plays],
          [t('trackInfo.lastPlayed'), facts.lastPlayed],
          [t('trackInfo.added'), facts.added],
        ]}
      />
    </InfoSection>
  ) : null;
}
