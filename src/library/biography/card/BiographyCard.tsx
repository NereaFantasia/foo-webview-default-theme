import {
  Button,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  mergeClasses,
  Spinner,
} from '@fluentui/react-components';
import {
  ArrowClockwise16Regular,
  ArrowRight16Regular,
  ChevronDown16Regular,
  MoreHorizontal16Regular,
  PersonEdit16Regular,
  Settings16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../../../i18n/locale.ts';
import type { Translate } from '../../../i18n/translate.ts';
import { useExternalLinks } from '../../../kit/external-link/ExternalLinkProvider.tsx';
import { Tooltip } from '../../../kit/Tooltip.tsx';
import { MENU_SURFACE_MOTION } from '../../../motion/MenuMotion.tsx';
import { Menu } from '../../../motion/Surfaces.tsx';
import { useViewSwitch } from '../../../motion/useViewSwitch.ts';
import type { MusicArtist } from '../../../server/musicObjects.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { useFloatKeyStyles } from '../../../theme/keyTray.ts';
import { MenuSurface } from '../../../theme/MenuSurface.tsx';
import {
  InfoAction,
  InfoBars,
  InfoSection,
  InfoSections,
  InfoTable,
  type InfoRowText,
} from '../../../track/info/InfoParts.tsx';
import { FollowKey } from '../../detail/FavoriteObjectKeys.tsx';
import { BiographySource, BiographyText } from '../article/BiographyArticle.tsx';
import type { BiographyDetails } from '../details/biographyDetailsModel.ts';
import { IdentitySection } from '../identity/IdentitySection.tsx';
import {
  useBiographyView,
  type BiographyView,
  type BiographyViewProps,
} from '../useBiographyView.ts';
import styles from './BiographyCard.module.css';

export interface BiographyCardProps extends BiographyViewProps {
  /** 当前曲目里能看的艺人，多于一位时名字旁边显示切换键 */
  readonly artists?: readonly string[];
  onSelect?(name: string): void;
  /** 这位艺人在平台上的资料，给了时名字后面显示关注键 */
  readonly follow?: MusicArtist | null | undefined;
  /** 打开这位艺人的页面，不给时名字不可点，也不显示下缘的键 */
  readonly onOpenArtist?: (() => void) | undefined;
  readonly photos?: ReactNode;
  /** 艺人头像，写在简介全文上面 */
  readonly avatar?: string | undefined;
  /** 简介与资料之间的几节 */
  readonly children?: ReactNode;
}

/** Last.fm 的标签可能很多，名字下面只写前几个 */
const MAX_GENRES = 4;

/**
 * 右侧卡的艺人视图：照片、艺人名与曲风，下面依次是简介、调用方给的几节与资料，没有内容的节不显示。
 * 根元素的父元素是滚动容器。换艺人时名字与各节按页内换视图上移淡入，下缘的键不动
 */
export function BiographyCard(props: BiographyCardProps) {
  const { artist, artists = [], onOpenArtist, photos, children } = props;
  const t = useAtomValueRawSync(translateAtom);
  const view = useBiographyView(props);
  const floating = useFloatKeyStyles();
  const root = useRef<HTMLElement>(null);
  const names = useRef<HTMLDivElement>(null);
  const sections = useRef<HTMLDivElement>(null);
  useViewSwitch(names, artist);
  useViewSwitch(sections, artist);
  // 换艺人后滚回顶部；刚打开时不处理，离开时的位置由右侧卡恢复
  const shown = useRef(artist);
  useLayoutEffect(() => {
    if (shown.current === artist) return;
    shown.current = artist;
    if (root.current?.parentElement) root.current.parentElement.scrollTop = 0;
  }, [artist]);
  const { state } = view;
  const name = props.name ?? artist ?? '';
  const genres = state.details?.tags.slice(0, MAX_GENRES) ?? [];
  return (
    <section
      ref={root}
      className={styles.root}
      aria-label={t('biography.title')}
      data-biography
      data-biography-state={state.status}
    >
      {!artist && <p className={styles.empty}>{t('biography.idle')}</p>}
      {artist && (
        <>
          {photos}
          <div className={styles.head}>
            <div ref={names} className={styles.names}>
              <div className={styles.title}>
                <h2>
                  {onOpenArtist ? (
                    <button type="button" data-press="off" data-tip={name} onClick={onOpenArtist}>
                      {name}
                    </button>
                  ) : (
                    name
                  )}
                </h2>
                {props.follow && <FollowKey artist={props.follow} />}
                {artists.length > 1 && (
                  <ArtistSwitch artists={artists} selected={name} onSelect={props.onSelect} t={t} />
                )}
              </div>
              {genres.length > 0 ? (
                <div
                  className={styles.genres}
                  role="group"
                  aria-label={t(
                    state.details?.source === 'apple' ? 'biography.genres' : 'biography.tags',
                  )}
                >
                  {genres.map((genre) => (
                    <span key={genre}>{genre}</span>
                  ))}
                </div>
              ) : (
                view.loading &&
                !state.document && <InfoBars widths={[44]} className={styles['genres-waiting']} />
              )}
            </div>
            <MoreMenu view={view} onOpenSettings={props.onOpenSettings} t={t} />
          </div>
          <div ref={sections}>
            {/* 换艺人后正文的展开状态从头来 */}
            <InfoSections key={artist}>
              <Text {...props} view={view} t={t} avatar={props.avatar ?? ''} />
              {children}
              <Facts view={view} details={state.details} t={t} />
            </InfoSections>
          </div>
          {onOpenArtist && (
            <div className={styles.pinned}>
              <button
                type="button"
                className={mergeClasses(styles.key, floating.key)}
                onClick={onOpenArtist}
              >
                <span>{t('biography.viewArtist')}</span>
                <ArrowRight16Regular />
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function ArtistSwitch({
  artists,
  selected,
  onSelect,
  t,
}: {
  readonly artists: readonly string[];
  readonly selected: string;
  readonly onSelect: ((name: string) => void) | undefined;
  readonly t: Translate;
}) {
  const controls = useViewControlStyles();
  return (
    <Menu
      surfaceMotion={MENU_SURFACE_MOTION}
      checkedValues={{ artist: [selected] }}
      onCheckedValueChange={(_, { checkedItems: [name] }) => {
        if (name) onSelect?.(name);
      }}
    >
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('biography.switchArtist')} relationship="label">
          <Button
            className={mergeClasses(styles.switch, controls.icon)}
            appearance="subtle"
            icon={<ChevronDown16Regular />}
            data-biography-artists
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface>
        <MenuList aria-label={t('biography.artists')}>
          {artists.map((name) => (
            <MenuItemRadio key={name} name="artist" value={name}>
              {name}
            </MenuItemRadio>
          ))}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

function MoreMenu({
  view,
  onOpenSettings,
  t,
}: {
  readonly view: BiographyView;
  readonly onOpenSettings: (() => void) | undefined;
  readonly t: Translate;
}) {
  const controls = useViewControlStyles();
  const { state, settings, cache, unconfirmed } = view;
  const identified = settings.enabled && !unconfirmed;
  // Apple 来源在没认出人时另有候选与搜索；已认定但没有正文，也可能是认错了人
  const reject = !identified
    ? undefined
    : view.apple
      ? (view.rejectDocument ?? (state.status === 'missing' ? view.reidentify : undefined))
      : view.reidentify;
  if (!identified && !view.rematch && !onOpenSettings) return null;
  return (
    <Menu origin="trigger">
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={t('common.more')} relationship="label">
          <Button
            className={mergeClasses(styles.action, controls.icon)}
            appearance="subtle"
            icon={<MoreHorizontal16Regular />}
          />
        </Tooltip>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          {identified && (
            <MenuItem
              icon={<ArrowClockwise16Regular />}
              disabled={cache.clearing || view.loading}
              onClick={() => view.refresh()}
            >
              {t('biography.refresh')}
            </MenuItem>
          )}
          {view.rematch && (
            <MenuItem
              icon={<ArrowClockwise16Regular />}
              disabled={view.resolving || !settings.loaded || settings.busy || cache.clearing}
              onClick={view.rematch}
            >
              {t('biography.rematch')}
            </MenuItem>
          )}
          {reject && (
            <MenuItem
              icon={<PersonEdit16Regular />}
              disabled={settings.busy}
              onClick={() => reject()}
            >
              {/* 补全的正文认错了人时没有别的艺人可换，只是不再用它 */}
              {t(
                view.apple && state.document?.source === 'lastfm'
                  ? 'biography.appleNotThis'
                  : 'biography.notThisArtist',
              )}
            </MenuItem>
          )}
          {onOpenSettings && (
            <MenuItem icon={<Settings16Regular />} onClick={onOpenSettings}>
              {t('biography.openSettings')}
            </MenuItem>
          )}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 「简介」一节：正文、没有正文的原因，或认定身份的几块。同名待选时那几块自带标题 */
function Text({
  view,
  t,
  avatar,
  ...props
}: BiographyViewProps & {
  readonly view: BiographyView;
  readonly t: Translate;
  readonly avatar: string;
}) {
  const links = useExternalLinks();
  const { state, settings, unconfirmed, loading } = view;
  const { document } = state;
  if (unconfirmed && view.identityStatus === 'ambiguous')
    return (
      <div className={styles.choice} data-info-section="identity">
        <IdentitySection {...props} view={view} t={t} folded />
      </div>
    );
  const reason = state.problem
    ? t(`biography.${state.problem}`)
    : state.status === 'disabled' || state.status === 'missing' || state.status === 'cleared'
      ? t(`biography.${state.status}`)
      : null;
  // 失败写成「什么没读到」与「为什么」两行；来源答的原文接在原因后面
  const notes = [
    reason,
    state.problemDetail,
    state.fallbackProblem && t('biography.lastfmFallbackFailed'),
    state.fallbackProblem && t(`biography.${state.fallbackProblem}`),
    state.detailsProblem && t('biography.detailsFailed'),
    state.detailsProblem && t(`biography.${state.detailsProblem}`),
    state.detailsProblemDetail,
    settings.failed && t('biography.prefsFailed'),
  ].filter((note) => !!note);
  const failed =
    state.problem || state.detailsProblem || state.fallbackProblem || state.status === 'cleared';
  if (!document && !loading && !unconfirmed && !notes.length) return null;
  const source = document && (
    <BiographySource
      document={document}
      name={document.source === 'lastfm' ? t('biography.sourceByUsers') : document.attribution.name}
      onOpen={links.open}
    />
  );
  return (
    <InfoSection
      title={t('biography.title')}
      name="bio"
      action={
        document && (
          <span className={styles.sources} data-biography-sources>
            {loading && <Spinner size="tiny" aria-label={t('biography.loading')} />}
            <span>{source}</span>
          </span>
        )
      }
    >
      {document ? (
        <BiographyText
          document={document}
          name={props.name ?? props.artist ?? ''}
          credit={state.details?.tags.join(' · ') ?? ''}
          avatar={avatar}
          source={source}
          card
          onOpen={links.open}
        />
      ) : (
        loading && (
          <InfoBars
            widths={[100, 96, 100, 92, 98, 60]}
            className={styles['text-waiting']}
            label={t('biography.loading')}
          />
        )
      )}
      {notes.length > 0 && (
        <div className={styles.notes} role="status">
          <div>
            {notes.map((note, index) => (
              <div key={index}>{note}</div>
            ))}
          </div>
          {failed && !loading && !view.cache.clearing && (
            <InfoAction onClick={() => view.retry()}>{t('biography.retry')}</InfoAction>
          )}
          {state.status === 'disabled' && props.onOpenSettings && (
            <InfoAction onClick={props.onOpenSettings}>{t('biography.openSettings')}</InfoAction>
          )}
        </div>
      )}
      <div className={styles.identity}>
        <IdentitySection {...props} view={view} t={t} folded />
      </div>
    </InfoSection>
  );
}

/** 「资料」一节：生平与听众数，标题行右端是出处 */
function Facts({
  view,
  details,
  t,
}: {
  readonly view: BiographyView;
  readonly details: BiographyDetails | null | undefined;
  readonly t: Translate;
}) {
  const links = useExternalLinks();
  const locale = useAtomValueRawSync(localeAtom).active;
  const { facts, factsUrl } = view;
  const counters = details?.counters ?? [];
  if (!facts.length && !counters.length) return null;
  const exact = new Intl.NumberFormat(locale);
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const rows: InfoRowText[] = [
    // MusicBrainz 的日期与地点之间用间隔号，这里只留空白
    ...facts.map((fact): InfoRowText => [
      fact.kind ? t(`biography.${fact.kind}`) : fact.label,
      fact.value.replaceAll(' · ', '  '),
    ]),
    ...counters.map(({ kind, label, value }): InfoRowText => [
      kind ? `Last.fm ${t(`biography.${kind}`)}` : label,
      (value < 10_000 ? exact : compact).format(value),
      exact.format(value),
    ]),
  ];
  return (
    <InfoSection
      title={t('biography.facts')}
      name="facts"
      action={
        <span className={styles.sources}>
          {factsUrl && <InfoAction onClick={() => links.open(factsUrl)}>MusicBrainz</InfoAction>}
          {details?.source === 'lastfm' && (
            <InfoAction onClick={() => links.open(details.url)}>Last.fm</InfoAction>
          )}
        </span>
      }
    >
      <InfoTable rows={rows} />
    </InfoSection>
  );
}
