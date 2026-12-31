import type { MessageKey } from '../i18n/en.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import type { TranslateParams } from '../i18n/translate.ts';
import { briefNoticeAtom, type BriefNotice } from '../kit/briefNotice.ts';
import type { Store } from '../kit/store.ts';
import type { AccountFavoritesService } from '../playback/accountFavorites.ts';
import type { OnlineListsService } from '../playback/onlineLists.ts';
import type { MusicPlatform, MusicRef } from '../server/musicObjects.ts';

export interface PlaylistWriteDeps {
  readonly store: Store;
  readonly accounts: Pick<AccountFavoritesService, 'writePlaylist'>;
  readonly lists: Pick<OnlineListsService, 'changed'>;
}

/** 要加进去的一张歌单；`id` 为 null 时先新建 */
export interface PlaylistTarget {
  readonly id: string | null;
  readonly title: string;
}

/** 名字写得下的歌单数，多于它时只写张数 */
const NAMED_LISTS = 2;

const listOf = (platform: MusicPlatform, id: string) =>
  ({ kind: 'playlist', ref: { platform, id } }) as const;

function notify(
  { store }: PlaylistWriteDeps,
  intent: BriefNotice['intent'],
  text: MessageKey,
  params?: TranslateParams,
  action?: BriefNotice['action'],
): void {
  store.set(briefNoticeAtom, {
    text,
    intent,
    ...(params ? { params } : {}),
    ...(action ? { action } : {}),
  });
}

function namesOf({ store }: PlaylistWriteDeps, targets: readonly PlaylistTarget[]): string {
  const t = store.get(translateAtom);
  if (targets.length > NAMED_LISTS) return t('favoriteTo.lists', { count: targets.length });
  const names = targets.map(({ title }) => t('favoriteTo.name', { name: title }));
  return new Intl.ListFormat(store.get(localeAtom).active).format(names);
}

/**
 * 把几首歌加进账号里自己建的歌单，逐张写，已有的歌跳过。写完出一条通知：加进了哪几张、哪几张里本来就有，可以撤销；
 * 有写失败的时只提供重试，重试只写失败的那几张
 */
export async function addToPlaylists(
  deps: PlaylistWriteDeps,
  platform: MusicPlatform,
  tracks: readonly string[],
  targets: readonly PlaylistTarget[],
): Promise<void> {
  const { store, accounts, lists } = deps;
  const added: PlaylistTarget[] = [];
  const held: PlaylistTarget[] = [];
  const failed: PlaylistTarget[] = [];
  const undo: (() => Promise<unknown>)[] = [];
  for (const target of targets) {
    let { id } = target;
    try {
      if (id === null) {
        const { created } = await accounts.writePlaylist(platform, {
          op: 'create',
          name: target.title,
        });
        if (!created) throw new Error('没有答新建的歌单');
        const fresh = created.ref.id;
        id = fresh;
        undo.push(() => accounts.writePlaylist(platform, { op: 'delete', id: fresh }));
        await accounts.writePlaylist(platform, { op: 'add', id: fresh, tracks });
        added.push(target);
        continue;
      }
      const list = listOf(platform, id);
      const { changed } = await accounts.writePlaylist(platform, { op: 'add', id, tracks });
      if (!changed.length) {
        held.push(target);
        continue;
      }
      lists.changed(list);
      added.push(target);
      undo.push(async () => {
        await accounts.writePlaylist(platform, { op: 'remove', id: list.ref.id, tracks: changed });
        lists.changed(list, new Set(changed));
      });
    } catch {
      // 已经建好、但歌没加进去的，重试时直接往里加
      failed.push({ ...target, id });
    }
  }
  if (failed.length)
    return notify(
      deps,
      'error',
      added.length ? 'favoriteTo.addedFailed' : 'favoriteTo.failed',
      { lists: namesOf(deps, added), others: namesOf(deps, failed) },
      {
        label: 'album.retry',
        run: () => void addToPlaylists(deps, platform, tracks, failed),
      },
    );
  const params = {
    lists: namesOf(deps, added),
    // 中文的张数前面带着空格，与前面的汉字隔开；这里放在句首，不要空格
    others: namesOf(deps, held).trim(),
    // 不按复数规则选：中文只有一种形式，选不到「这首」
    tracks: store.get(translateAtom)(
      tracks.length === 1 ? 'favoriteTo.thisTrack' : 'favoriteTo.theseTracks',
    ),
  };
  if (!added.length) return notify(deps, 'info', 'favoriteTo.held', params);
  notify(
    deps,
    'success',
    held.length ? 'favoriteTo.addedHeld' : 'favoriteTo.added',
    params,
    undoAction(deps, undo),
  );
}

/** 从自己建的歌单里移除几首：打开着的这张歌单随即去掉这几行，通知里可以撤销 */
export async function removeFromPlaylist(
  deps: PlaylistWriteDeps,
  { platform, id }: MusicRef,
  tracks: readonly string[],
): Promise<void> {
  const { store, accounts, lists } = deps;
  const list = listOf(platform, id);
  try {
    const { changed } = await accounts.writePlaylist(platform, { op: 'remove', id, tracks });
    lists.changed(list, new Set(tracks));
    if (!changed.length) return;
    const count = changed.length;
    notify(
      deps,
      'success',
      store.get(pluralAtom)(count, 'playlistPage.removedOne', 'playlistPage.removed'),
      { count },
      undoAction(deps, [
        async () => {
          await accounts.writePlaylist(platform, { op: 'add', id, tracks: changed });
          lists.changed(list);
        },
      ]),
    );
  } catch {
    notify(deps, 'error', 'favoriteTo.removeFailed');
  }
}

const undoAction = (
  deps: PlaylistWriteDeps,
  steps: readonly (() => Promise<unknown>)[],
): BriefNotice['action'] => ({
  label: 'album.undo',
  run: () =>
    void Promise.allSettled(steps.map((step) => step())).then((results) => {
      if (results.some((result) => result.status === 'rejected'))
        notify(deps, 'error', 'favoriteTo.undoFailed');
    }),
});
