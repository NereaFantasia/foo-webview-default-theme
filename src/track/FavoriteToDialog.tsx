import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Input,
  Spinner,
  makeStyles,
  useArrowNavigationGroup,
} from '@fluentui/react-components';
import {
  Add20Regular,
  Checkmark12Filled,
  Heart20Filled,
  MusicNote220Regular,
  Subtract12Filled,
} from '@fluentui/react-icons';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import { pluralAtom } from '../i18n/plural.ts';
import { FadeImage } from '../kit/FadeImage.tsx';
import { FindBox } from '../kit/FindBox.tsx';
import { useService } from '../kit/useService.ts';
import { Dialog } from '../motion/Surfaces.tsx';
import { accountFavoritesKey } from '../playback/accountFavorites.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import { favorablePlatformsAtom } from '../playback/musicStatus.ts';
import { onlineFavoritesKey } from '../playback/onlineFavorites.ts';
import { onlineListsKey } from '../playback/onlineLists.ts';
import { onlineCoverUrl } from '../playback/onlineTracks.ts';
import type { MusicPlatform, MusicTrack } from '../server/musicObjects.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { DialogSurface } from '../theme/DialogSurface.tsx';
import { addToPlaylists, type PlaylistTarget } from './playlistWrites.ts';
import styles from './FavoriteToDialog.module.css';

/** 要收藏的几首，属于同一个平台 */
interface FavoriteToRequest {
  readonly platform: MusicPlatform;
  readonly tracks: readonly MusicTrack[];
}

const requestAtom = atom<FavoriteToRequest | null>(null);

/** 打开「收藏到」对话框。等到下一轮事件循环再开，菜单先关掉、把焦点还给打开它的地方 */
export function useFavoriteTo(): (platform: MusicPlatform, tracks: readonly MusicTrack[]) => void {
  const store = useStore();
  return (platform, tracks) => {
    setTimeout(() => store.set(requestAtom, { platform, tracks }), 0);
  };
}

/** 对话框的挂载点，装配层挂一份 */
export function FavoriteToDialogHost() {
  const request = useAtomValueRawSync(requestAtom);
  const store = useStore();
  return request ? (
    <FavoriteToDialog request={request} onClose={() => store.set(requestAtom, null)} />
  ) : null;
}

const useStyles = makeStyles({
  surface: { maxWidth: '440px' },
  actions: { justifySelf: 'stretch', justifyContent: 'flex-end' },
});

/** 行高加行距、分节标题的高度，与 `FavoriteToDialog.module.css` 相同，按视口渲染时按它们排 */
const ROW_HEIGHT = 54;
const SECTION_HEIGHT = 36;
const COVER = 40;
const HEAD_COVER = 52;

/** 勾选状态；`mixed` 是选了几首而只收藏了一部分 */
type Checked = boolean | 'mixed';

const checkedOf = (states: readonly (boolean | null)[]): Checked =>
  states.every(Boolean) ? true : states.some(Boolean) ? 'mixed' : false;

function Art({ src, size, fallback }: { src: string | null; size: number; fallback: ReactNode }) {
  return (
    <span className={styles.art} style={{ width: size, height: size }}>
      {src ? (
        <FadeImage src={onlineCoverUrl(src, size * (globalThis.devicePixelRatio || 1))} alt="" />
      ) : (
        fallback
      )}
    </span>
  );
}

function PlaceRow(props: {
  readonly name: string;
  readonly note: string;
  readonly cover: ReactNode;
  readonly checked: Checked;
  onToggle(): void;
}) {
  const { name, note, cover, checked, onToggle } = props;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      className={styles.row}
      data-favorite-place={name}
      onClick={onToggle}
    >
      {cover}
      <span className={styles.names}>
        <span>{name}</span>
        {note && <small>{note}</small>}
      </span>
      <span className={styles.check} aria-hidden>
        {checked === 'mixed' ? <Subtract12Filled /> : checked && <Checkmark12Filled />}
      </span>
    </button>
  );
}

/**
 * 选几首歌收藏到哪里：平台账号的收藏、本地收藏与账号里自己建的歌单，可以选多个，按「完成」才写。
 * 前两项按此刻的状态勾上，取消勾选就是取消收藏；歌单不勾已经收着的，勾选表示这次加进去。
 * 新建的歌单先列为勾选的一行，按「完成」时才在账号里建
 */
function FavoriteToDialog({
  request: { platform, tracks },
  onClose,
}: {
  readonly request: FavoriteToRequest;
  readonly onClose: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const plural = useAtomValueRawSync(pluralAtom);
  const store = useStore();
  const classes = useStyles();
  const controls = useViewControlStyles();
  const accounts = useService(accountFavoritesKey);
  const local = useService(onlineFavoritesKey);
  const lists = useService(onlineListsKey);
  const own = useAtomValueRawSync(accounts.ownLists(platform));
  const liked = useAtomValueRawSync(accounts.liked(platform));
  const likedIds = useAtomValueRawSync(accounts.keys(platform, 'track'));
  const nameLimit = useAtomValueRawSync(accounts.playlistNames(platform));
  const localCount = useAtomValueRawSync(local.counts).track;
  const localOffered = useAtomValueRawSync(favorablePlatformsAtom).has(platform);
  useEffect(() => accounts.wantOwnLists(platform), [accounts, platform]);

  // 打开时的收藏状态：写入只看这两项有没有被改过
  const [before] = useState(() => ({
    account: checkedOf(tracks.map(({ ref }) => store.get(accounts.has(platform, 'track', ref.id)))),
    local: checkedOf(tracks.map(({ ref }) => local.isFavorite('track', ref))),
  }));
  const [account, setAccount] = useState(before.account);
  const [here, setHere] = useState(before.local);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [fresh, setFresh] = useState<readonly PlaylistTarget[]>([]);
  /** 正在输入的新歌单名称；没在新建时为 null */
  const [naming, setNaming] = useState<string | null>(null);
  const [text, setText] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const arrows = useArrowNavigationGroup({ axis: 'vertical' });
  // 没有触发键，Fluent 不交还焦点：记下打开时焦点在哪，关掉时还回去
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null,
  );
  useEffect(
    () => () => {
      if (opener?.isConnected) opener.focus();
    },
    [opener],
  );

  const songs = (count: number) =>
    t(plural(count, 'album.menuTracksOne', 'album.menuTracks'), { count });
  const typed = naming?.trim() ?? '';
  const created = typed ? [...fresh, { id: null, title: typed }] : fresh;
  const chosen = picked.size + created.length;
  const changed = account !== before.account || here !== before.local || chosen > 0;

  const addNamed = () => {
    if (typed) setFresh([...fresh, { id: null, title: typed }]);
    setNaming(null);
  };
  const submit = () => {
    if (!changed) return;
    if (account !== before.account)
      for (const track of tracks)
        if (store.get(accounts.has(platform, 'track', track.ref.id)) !== account)
          void accounts.set('track', track.ref, track, account === true);
    if (here !== before.local) {
      const others = tracks.filter(({ ref }) => local.isFavorite('track', ref) !== here);
      if (here) void local.add('track', others);
      else
        void local.remove(
          'track',
          others.map(({ ref }) => ref),
        );
    }
    const targets = [
      ...created,
      ...own.items.flatMap(({ ref, title }) => (picked.has(ref.id) ? [{ id: ref.id, title }] : [])),
    ];
    if (targets.length)
      void addToPlaylists(
        { store, accounts, lists },
        platform,
        tracks.map(({ ref }) => ref.id),
        targets,
      );
    onClose();
  };

  const words = text.trim().toLocaleLowerCase();
  const shown = words
    ? own.items.filter(({ title }) => title.toLocaleLowerCase().includes(words))
    : own.items;
  const placeholder = (
    <span className={styles.blank}>
      <MusicNote220Regular />
    </span>
  );
  // 查找只看歌单，上面的几行让开
  const fixed: { readonly key: string; readonly height: number; readonly row: ReactNode }[] = words
    ? []
    : [
        {
          key: 'account',
          height: ROW_HEIGHT,
          row: (
            <PlaceRow
              name={
                liked?.title ??
                (platform === 'am'
                  ? t('appleFavorite.add')
                  : t('favorite.account', { platform: platformName(t, platform) }))
              }
              note={likedIds ? songs(likedIds.size) : ''}
              cover={
                <Art
                  src={liked?.cover ?? null}
                  size={COVER}
                  fallback={
                    <span className={styles.heart}>
                      <Heart20Filled />
                    </span>
                  }
                />
              }
              checked={account}
              onToggle={() => setAccount(account !== true)}
            />
          ),
        },
        ...(localOffered
          ? [
              {
                key: 'local',
                height: ROW_HEIGHT,
                row: (
                  <PlaceRow
                    name={t('favorite.localPlace')}
                    note={songs(localCount)}
                    cover={
                      <span className={`${styles.art} ${styles.heart}`}>
                        <Heart20Filled />
                      </span>
                    }
                    checked={here}
                    onToggle={() => setHere(here !== true)}
                  />
                ),
              },
            ]
          : []),
        {
          key: 'section',
          height: SECTION_HEIGHT,
          row: (
            <h3 className={styles.section}>
              <span>{t('favoriteTo.section', { platform: platformName(t, platform) })}</span>
              {own.phase === 'ready' && <span>{own.items.length}</span>}
            </h3>
          ),
        },
        {
          key: 'new',
          height: ROW_HEIGHT,
          row:
            naming === null ? (
              <button
                type="button"
                className={styles.row}
                data-favorite-new
                onClick={() => setNaming('')}
              >
                <span className={styles.art}>
                  <Add20Regular />
                </span>
                <span className={styles.names}>{t('favoriteTo.new')}</span>
              </button>
            ) : (
              <div className={styles.row} data-naming>
                <span className={styles.art}>
                  <Add20Regular />
                </span>
                <Input
                  className={`${styles.input} ${controls.field}`}
                  autoFocus
                  value={naming}
                  maxLength={nameLimit ?? undefined}
                  placeholder={t('favoriteTo.newName')}
                  aria-label={t('favoriteTo.newName')}
                  onChange={(_, { value }) => setNaming(value)}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key !== 'Enter' && event.key !== 'Escape') return;
                    event.preventDefault();
                    event.stopPropagation();
                    if (event.key === 'Enter') addNamed();
                    else setNaming(null);
                  }}
                />
              </div>
            ),
        },
        ...fresh.map((target, index) => ({
          key: `fresh-${index}`,
          height: ROW_HEIGHT,
          row: (
            <PlaceRow
              name={target.title}
              note={t('favoriteTo.fresh')}
              cover={<Art src={null} size={COVER} fallback={placeholder} />}
              checked
              onToggle={() => setFresh(fresh.filter((item) => item !== target))}
            />
          ),
        })),
      ];
  const virtual = useVirtualizer({
    count: fixed.length + shown.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => fixed[index]?.height ?? ROW_HEIGHT,
    overscan: 6,
    getItemKey: (index) => fixed[index]?.key ?? shown[index - fixed.length]?.ref.id ?? index,
  });
  const layout = fixed.map(({ key }) => key).join('\0');
  useEffect(() => virtual.measure(), [virtual, layout]);

  const first = tracks[0];
  return (
    <Dialog open onOpenChange={(_, data) => !data.open && onClose()}>
      <DialogSurface className={classes.surface} data-favorite-to>
        <DialogBody>
          <DialogTitle>
            <span className={styles.head}>
              <Art src={first?.artwork ?? null} size={HEAD_COVER} fallback={placeholder} />
              <span className={styles.titles}>
                {t('favoriteTo.title')}
                <small>
                  {tracks.length === 1
                    ? first?.title
                    : t('album.dropdownSongs', { count: tracks.length })}
                </small>
              </span>
            </span>
          </DialogTitle>
          <DialogContent>
            <FindBox
              className={styles.find}
              label={t('favoriteTo.find')}
              value={text}
              onText={(value) => {
                setText(value);
                scroller.current?.scrollTo({ top: 0 });
              }}
            />
            <div
              ref={scroller}
              className={styles.list}
              {...arrows}
              onKeyDown={(event) => {
                // 空格勾选，回车直接完成
                if (event.key !== 'Enter' || !(event.target instanceof HTMLElement)) return;
                if (event.target.getAttribute('role') !== 'checkbox') return;
                event.preventDefault();
                submit();
              }}
            >
              <div className={styles.sizer} style={{ height: virtual.getTotalSize() }}>
                {virtual.getVirtualItems().map((item) => {
                  const list = shown[item.index - fixed.length];
                  return (
                    <div
                      key={item.key}
                      className={styles.slot}
                      style={{ transform: `translateY(${item.start}px)` }}
                    >
                      {list ? (
                        <PlaceRow
                          name={list.title}
                          note={list.trackCount === null ? '' : songs(list.trackCount)}
                          cover={<Art src={list.cover} size={COVER} fallback={placeholder} />}
                          checked={picked.has(list.ref.id)}
                          onToggle={() => {
                            const next = new Set(picked);
                            if (!next.delete(list.ref.id)) next.add(list.ref.id);
                            setPicked(next);
                          }}
                        />
                      ) : (
                        fixed[item.index]?.row
                      )}
                    </div>
                  );
                })}
              </div>
              {own.phase === 'loading' && !own.items.length && (
                <Spinner size="tiny" className={styles.status} aria-label={t('album.loading')} />
              )}
              {own.phase === 'failed' && (
                <div className={styles.status}>
                  {t('favoriteTo.loadFailed')}
                  <Button
                    size="small"
                    className={controls.field}
                    onClick={() => accounts.retryOwnLists(platform)}
                  >
                    {t('album.retry')}
                  </Button>
                </div>
              )}
              {words && own.phase === 'ready' && !shown.length && (
                <div className={styles.status}>{t('favoriteTo.noMatch')}</div>
              )}
            </div>
          </DialogContent>
          <DialogActions fluid className={classes.actions}>
            <span className={styles.chosen} role="status">
              {chosen > 0 &&
                t(plural(chosen, 'favoriteTo.selectedOne', 'favoriteTo.selected'), {
                  count: chosen,
                })}
            </span>
            <Button appearance="primary" disabled={!changed} onClick={submit}>
              {t('home.done')}
            </Button>
            <Button className={controls.field} onClick={onClose}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
