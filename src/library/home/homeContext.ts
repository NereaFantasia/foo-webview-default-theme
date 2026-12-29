import { createContext, useContext } from 'react';
import type { Atom } from 'jotai/vanilla';
import type { LibraryTrack } from 'foo-webview-sdk';
import type { MessageKey } from '../../i18n/en.ts';
import type { Album } from '../../host/libraryContract.ts';
import type { ChannelQueryService } from './channelQuery.ts';
import type { HomeChannel, HomeChannelsService } from './homeChannels.ts';
import type { HomeFeedService } from './homeFeed.ts';
import type { HomeGemMode } from './homeModel.ts';
import type { HomeOnlineService, HomePageId } from './homeOnline.ts';
import type { HomeOverviewService } from './homeOverview.ts';
import type { HomeRecentService } from './homeRecent.ts';
import type { HomePin, HomePinsService } from './homePins.ts';

export interface HomeServices {
  readonly feed: HomeFeedService;
  readonly recent: HomeRecentService;
  readonly overview: HomeOverviewService;
  /** 在线的各行：首页的个人推荐与发现页的公共推荐 */
  readonly online: HomeOnlineService;
  readonly pins: HomePinsService;
  readonly pinChoices: Atom<readonly HomePin[]>;
  readonly channels: HomeChannelsService;
  readonly notice: Atom<MessageKey | null>;
  /** 在页头写一条提示，null 收起；在线行里起播、入队没成时用 */
  notify(message: MessageKey | null): void;
  readonly busy: Atom<boolean>;
  /** 编辑面板开着。它借右侧卡的位置，离开首页时关闭 */
  readonly editing: Atom<boolean>;
  /** 打开或关闭编辑面板 */
  edit(on: boolean): void;
  /** 按频道的查询与排序起播：`start` 是从哪一行的哪一首起，不给时打乱后从第一首起 */
  playChannel(
    channel: HomeChannel,
    start?: { readonly row: number; readonly handle: string },
  ): Promise<boolean>;
  /** `limit` 是最多取回的曲目数，不给时取全部 */
  createQuery(limit?: number): ChannelQueryService;
  playAlbum(album: Album): Promise<boolean>;
  playGem(track: LibraryTrack, mode: HomeGemMode): Promise<boolean>;
  /** 从最常播放的曲目榜里第 `index` 首起播这一榜 */
  playTop(tracks: readonly LibraryTrack[], index: number): Promise<boolean>;
  /** 按专辑顺序播放这位专辑艺人名下的曲目；整库曲目还没读到时不播 */
  playArtist(name: string): Promise<boolean>;
  shuffle(): Promise<boolean>;
  createAutoplaylist(channel: HomeChannel): Promise<boolean>;
  openGems(mode: HomeGemMode): void;
  /** 打开艺人墙，不选中哪一位 */
  openArtists(): void;
  /** 打开歌曲页，只留播放过的曲目，按播放次数从多到少排；歌曲页的排序偏好随之改掉 */
  openMostPlayed(): void;
  openChannel(channel: HomeChannel): void;
  openPin(pin: HomePin): void;
  dispose(): void;
}

export const HomeContext = createContext<HomeServices | null>(null);
/** 在线的行此刻画在哪一页；类别页借用首页的行，自己不属于首页的取数 */
export const HomePageContext = createContext<HomePageId | 'category'>('home');
export function useHomeServices(): HomeServices {
  const services = useContext(HomeContext);
  if (!services) throw new Error('首页服务未就绪');
  return services;
}
