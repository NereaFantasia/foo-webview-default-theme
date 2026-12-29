import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import type { MatchSource } from './apple/AppleCandidateList.tsx';
import type { AppleIdentityService } from './apple/appleIdentity.ts';
import { IDLE_APPLE_IDENTITY } from './apple/appleIdentityRecord.ts';
import type { BiographyLanguage, BiographySource } from './biographyModel.ts';
import type { BiographyPrefsService } from './biographyPrefs.ts';
import type { BiographyService } from './biographyService.ts';
import type { BiographySourcePrefsService } from './biographySourcePrefs.ts';
import type { BiographyIdentityService } from './identity/biographyIdentity.ts';
import { IDLE_IDENTITY } from './identity/identityRecord.ts';

export interface BiographyViewProps {
  /** 身份的键：认定、手选与缓存按它存取。本地艺人是艺人名 */
  readonly artist: string | null;
  /** 艺人名：预填搜索框与 Last.fm 链接；键不是名字时（在线艺人）要给，缺省取 `artist` */
  readonly name?: string;
  readonly language: BiographyLanguage;
  readonly service: BiographyService;
  readonly prefs: BiographyPrefsService;
  readonly onRefresh?: () => void;
  readonly onOpenSettings?: () => void;
  /** 身份认定；不给时只能粘贴 Last.fm 链接确认 */
  readonly identity?: BiographyIdentityService;
  /** 正在用哪个来源，缺省按 Last.fm；是 Apple 时下面两项一起给，身份块换成 Apple 的 */
  readonly source?: BiographySource;
  readonly appleIdentity?: AppleIdentityService;
  readonly sourcePrefs?: BiographySourcePrefsService;
  /** Apple 候选里重合的专辑出自哪份名单：在线艺人比对的是平台给的专辑，缺省是本地媒体库 */
  readonly matchSource?: MatchSource;
}

const NO_IDENTITY = atom(IDLE_IDENTITY);
const NO_APPLE_IDENTITY = atom(IDLE_APPLE_IDENTITY);

/** 简介的正文、资料与身份认定走到哪一步，以及能对它做的操作。右侧卡与两个艺人页共用，版面各画各的 */
export function useBiographyView(props: BiographyViewProps) {
  const { artist, service, prefs } = props;
  const state = useAtomValueRawSync(service.state);
  const cache = useAtomValueRawSync(service.cacheState);
  const settings = useAtomValueRawSync(prefs.state);
  const identity = useAtomValueRawSync(props.identity?.state ?? NO_IDENTITY);
  const appleState = useAtomValueRawSync(props.appleIdentity?.state ?? NO_APPLE_IDENTITY);
  const apple =
    props.source === 'apple' && props.appleIdentity && props.sourcePrefs
      ? { identity: props.appleIdentity, prefs: props.sourcePrefs }
      : null;
  // 两个来源的身份状态都带着本地艺人名与状态；下面按正在用的来源取
  const found = apple ? appleState : identity;
  const identityService = apple ? apple.identity : props.identity;
  const ownIdentity = found.artist === artist;
  const unconfirmed = state.status === 'unconfirmed';
  const resolving = unconfirmed && ownIdentity && ['idle', 'resolving'].includes(found.status);
  const resolved =
    !apple && ownIdentity && identity.status === 'resolved' && identity.facts.length
      ? identity
      : null;
  const loading =
    resolving || state.status === 'loading' || state.refreshing || !!state.detailsLoading;
  const refresh = props.onRefresh ?? service.refresh;
  const reidentify = () => {
    if (!artist) return;
    if (apple) {
      void apple.prefs.forget(artist);
      apple.identity.reject();
      return;
    }
    prefs.forget(artist);
    props.identity?.reject();
  };
  // Last.fm 补的正文认错了人：只停用这位的 Last.fm 补全，回到 Apple 的「没有简介」
  const declineLastfm = () => {
    if (artist && apple) void apple.prefs.declineLastfm(artist);
  };
  return {
    state,
    cache,
    settings,
    apple,
    unconfirmed,
    resolving,
    /** 没认定身份时走到哪一步；状态属于上一位艺人时为 null */
    identityStatus: ownIdentity ? found.status : null,
    loading,
    /** 有 MusicBrainz 的资料就用它，否则用正文页上的 */
    facts: resolved?.facts ?? state.document?.facts ?? [],
    factsUrl: resolved?.mbid ? `https://musicbrainz.org/artist/${resolved.mbid}` : undefined,
    refresh,
    /** 失败后重试：哪一步失败就从哪一步重来 */
    retry() {
      if (unconfirmed) identityService?.refresh();
      else if (state.fallbackProblem) service.retryFallback?.();
      else refresh();
    },
    /** 重新匹配；没有认定服务或已选「不关联任何艺人」时没有 */
    rematch:
      unconfirmed && ownIdentity && identityService && found.status !== 'declined'
        ? () => identityService.refresh()
        : undefined,
    reidentify,
    /** 这份正文不是该艺人的：来自 Apple 时换认定的那位，来自 Last.fm 补全时停用这位的补全 */
    rejectDocument:
      apple && !unconfirmed && state.document
        ? state.document.source === 'lastfm'
          ? declineLastfm
          : reidentify
        : undefined,
  };
}

export type BiographyView = ReturnType<typeof useBiographyView>;
