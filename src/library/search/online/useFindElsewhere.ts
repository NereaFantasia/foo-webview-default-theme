import { Globe16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { createElement } from 'react';
import { translateAtom } from '../../../i18n/locale.ts';
import { briefNoticeAtom } from '../../../kit/briefNotice.ts';
import type { ContextMenuEntry } from '../../../kit/context-menu/contextMenuItems.ts';
import { useService } from '../../../kit/useService.ts';
import { historyAtom } from '../../../nav/navHistory.ts';
import { objectOpenerKey } from '../../../nav/objectOpener.ts';
import type { ObjectRef } from '../../../nav/objectRef.ts';
import { elsewhereKey } from '../../../playback/elsewhere.ts';
import { platformName } from '../../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../../playback/musicStatus.ts';
import { PlatformMark } from '../../../playback/PlatformMark.tsx';
import {
  isMvTrack,
  type MusicAlbum,
  type MusicArtist,
  type MusicPlatform,
  type MusicTrack,
} from '../../../server/musicObjects.ts';
import { statusSource } from '../../../server/musicProtocol.ts';
import { trackPlace } from './useElsewhere.ts';

type Findable = MusicTrack | MusicAlbum | MusicArtist;

const kindOf = (item: Findable) =>
  'durationMs' in item ? 'track' : 'releaseDate' in item && 'title' in item ? 'album' : 'artist';

/**
 * 「在其他平台查找」子菜单：列出能查的平台，点了到那里找同一首歌、同一张专辑或同一位艺人并打开它的页面，
 * 没找到与查找失败时提示。答一个按对象出菜单项的函数，没有可查的平台或对象是 MV 时为空
 */
export function useFindElsewhere(): (item: Findable | undefined) => readonly ContextMenuEntry[] {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const service = useService(elsewhereKey);
  const opener = useService(objectOpenerKey);
  const read = useAtomValueRawSync(useService(musicStatusKey).state);

  async function locate(item: Findable, platform: MusicPlatform): Promise<ObjectRef | null> {
    if ('durationMs' in item) {
      const track = await service.find(item, platform);
      return track && trackPlace(track);
    }
    if ('title' in item) {
      const album = await service.findAlbum(item, platform);
      return album
        ? { kind: 'onlineList', list: { kind: 'album', ref: album.ref, title: album.title } }
        : null;
    }
    for (const name of [item.name, ...(item.aliases ?? [])].slice(0, 3)) {
      const [artist] = await service.artists(name, platform);
      if (artist)
        return {
          kind: 'onlineList',
          list: { kind: 'artist', ref: artist.ref, title: artist.name },
        };
    }
    return null;
  }

  async function open(item: Findable, platform: MusicPlatform): Promise<void> {
    const { entry } = store.get(historyAtom);
    const name = platformName(t, platform);
    const place = await locate(item, platform).catch(() => undefined);
    // 查找期间用户已去了别的页面，不再把他带走
    if (store.get(historyAtom).entry !== entry) return;
    if (place) void opener.open(place);
    else if (place === null)
      store.set(briefNoticeAtom, {
        text: 'online.notFoundOn',
        params: { platform: name, title: 'title' in item ? item.title : item.name },
      });
    else store.set(briefNoticeAtom, { text: 'online.searchFailed', params: { platform: name } });
  }

  return (item) => {
    if (!item || read.status !== 'ready' || isMvTrack(item.ref)) return [];
    const platforms = service.platforms(item.ref.platform, kindOf(item));
    if (!platforms.length) return [];
    return [
      {
        kind: 'submenu',
        id: 'find-elsewhere',
        label: t('online.findElsewhere'),
        icon: createElement(Globe16Regular),
        items: platforms.map((platform) => ({
          kind: 'command',
          id: `find-on:${platform}`,
          label: platformName(t, platform),
          icon: createElement(PlatformMark, {
            logo: statusSource(read.music, platform)?.brand?.logo ?? null,
          }),
          onSelect: () => void open(item, platform),
        })),
      },
    ];
  };
}
