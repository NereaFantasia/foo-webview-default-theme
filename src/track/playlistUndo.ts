import type { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import type { Store } from '../kit/store.ts';

/**
 * 刚写进某张播放列表、可以撤销的一步。宿主的撤销作用于这张列表最近的一步，不论是谁做的，所以列表内容停在
 * 写入后的版本时才算这一步：之后内容一变（不论来源）就撤下
 */
export interface UndoOffer {
  readonly id: number;
  /**
   * `removed` 是在播放列表页上移除了曲目，`sent` 是发送到了另一张列表，`added`、`queued` 是拖入的文件
   * 加进了播放列表、播放序列
   */
  readonly kind: 'removed' | 'sent' | 'added' | 'queued';
  readonly guid: string;
  /** 移除、发送或加入的首数 */
  readonly count: number;
  /** 核对内容版本后撤销并撤下；版本已变时只撤下，答 false */
  undo(): Promise<boolean>;
  dismiss(): void;
}

/** 可撤销的提示停留多久，毫秒 */
export const UNDO_OFFER_MS = 6000;

const offerAtom = atom<UndoOffer | null>(null);

/** 全应用同一时刻只挂一条，后登记的顶掉先前的 */
export const undoOfferAtom: Atom<UndoOffer | null> = atom((get) => get(offerAtom));

export interface PlaylistUndoFace {
  playlist: Pick<typeof fb.playlist, 'getSelection' | 'undo'>;
  on: typeof fb.on;
}

export interface UndoOffers {
  /**
   * 写入成功后调用：读下列表此刻的内容版本，挂出提示。`revert` 是撤销的做法，收到的是写入后的内容版本，
   * 缺省用宿主的撤销
   */
  offer(
    kind: UndoOffer['kind'],
    guid: string,
    count: number,
    revert?: (version: string) => Promise<{ readonly success: boolean }>,
  ): Promise<void>;
  dispose(): void;
}

const CONTENT_EVENTS = [
  'playlist:itemsAdded',
  'playlist:itemsRemoved',
  'playlist:itemsReordered',
  'playlist:itemsReplaced',
] as const;

let lastId = 0;

/**
 * 写入方各持一份：自己挂出的那一条由自己订阅宿主事件、自己释放。`onFailed` 在宿主没办成撤销时调用，
 * 由写入方按自己的方式提示
 */
export function createUndoOffers(
  store: Store,
  host: PlaylistUndoFace,
  onFailed: () => void,
): UndoOffers {
  let held: { readonly id: number; readonly off: () => void } | null = null;
  let disposed = false;

  const versionOf = async (guid: string) => {
    const answer = await settle(() => host.playlist.getSelection(guid));
    return answer && answer.success !== false ? answer.contentVersion : null;
  };

  function release(id: number): void {
    if (held?.id !== id) return;
    held.off();
    held = null;
    if (store.get(offerAtom)?.id === id) store.set(offerAtom, null);
  }

  const offer: UndoOffers['offer'] = async (
    kind,
    guid,
    count,
    revert = () => host.playlist.undo(guid),
  ) => {
    const version = await versionOf(guid);
    if (version === null || disposed || count <= 0) return;
    store.get(offerAtom)?.dismiss();
    const id = ++lastId;
    const offs = [
      ...CONTENT_EVENTS.map((event) =>
        host.on(event, (changed) => {
          if (changed.playlistGuid === guid && changed.contentVersion !== version) release(id);
        }),
      ),
      host.on('playlist:removed', ({ guids }) => {
        if (guids.includes(guid)) release(id);
      }),
    ];
    held = { id, off: () => offs.forEach((off) => off()) };
    store.set(offerAtom, {
      id,
      kind,
      guid,
      count,
      async undo() {
        if (held?.id !== id) return false;
        const now = await versionOf(guid);
        if (held?.id !== id) return false;
        release(id);
        if (now !== version) return false;
        const answer = await settle(() => revert(version));
        const ok = !!answer && answer.success !== false;
        if (!ok && !disposed) onFailed();
        return ok;
      },
      dismiss: () => release(id),
    });
  };

  return {
    offer,
    dispose() {
      disposed = true;
      if (held) release(held.id);
    },
  };
}
