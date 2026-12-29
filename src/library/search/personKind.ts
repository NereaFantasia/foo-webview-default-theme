import { fb } from 'foo-webview-sdk/bridge';
import { settle } from '../../host/hostCall.ts';
import type { NavHistoryService } from '../../nav/navHistory.ts';
import type { KindOpener, ObjectOpener } from '../../nav/objectOpener.ts';
import type { ObjectRef } from '../../nav/objectRef.ts';
import { searchSubject } from '../../nav/places.ts';
import { searchQuery } from './searchQuery.ts';

type PersonRef = Extract<ObjectRef, { kind: 'person' }>;

/** 按词查出的候选取这么多首，再逐个比对整个名字 */
const CANDIDATES = 50;

/**
 * 制作名单里只有名字的人：本地曲目的，媒体库里有这位艺人就去艺人页，否则在媒体库里搜这个名字，
 * 作曲、编曲等标签也在搜索范围内；在线曲目的，在在线音乐里搜
 */
export function personKind(
  deps: {
    readonly history: Pick<NavHistoryService, 'navigate'>;
    readonly open: ObjectOpener['open'];
  },
  host: { readonly library: Pick<typeof fb.library, 'query'> } = fb,
): KindOpener<PersonRef> {
  // 查询语句里放不了双引号，只能按词查，查到后再比对整个名字
  async function isArtist(name: string): Promise<boolean> {
    const compiled = searchQuery(name, 'artist');
    if (!compiled) return false;
    const answer = await settle(() => host.library.query(compiled.query, undefined, CANDIDATES));
    return (
      answer?.success === true &&
      answer.tracks.some(({ artists, albumArtists }) =>
        [...(artists ?? []), ...(albumArtists ?? [])].includes(name),
      )
    );
  }
  return {
    availability: ({ name }) => (searchQuery(name) ? 'ready' : 'missing'),
    async prepare({ name, online }) {
      const artist = !online && (await isArtist(name));
      return {
        ok: true,
        async settle() {
          if (artist)
            return (await deps.open({ kind: 'artist', name })) === 'done' ? 'done' : 'failed';
          const text = name.trim();
          const subject = searchSubject({
            text,
            category: 'all',
            scope: online ? 'online' : 'all',
          });
          deps.history.navigate({ id: 'search', subject }, 'drill');
          return 'done';
        },
      };
    },
  };
}
