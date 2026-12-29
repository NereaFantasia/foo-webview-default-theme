import { atom, type Atom } from 'jotai/vanilla';
import type { Store } from '../../kit/store.ts';
import {
  createSnapshotSlot,
  mainHistoryAtom,
  readSnapshot,
  type HistoryEntry,
  type StackHistoryService,
} from '../../nav/navHistory.ts';
import type { OpenResult } from '../../nav/objectOpener.ts';
import { shownPageOf, type RightCardService } from './rightCard.ts';

const SLOT = createSnapshotSlot<{ readonly open: boolean }>({
  name: 'rightCard',
  codec: {
    encode: ({ open }) => open,
    decode: (value) => (typeof value === 'boolean' ? { open: value } : undefined),
  },
});

export interface CardRecall {
  /**
   * 从右侧卡打开一个页面，打开后收起右侧卡，把宽度让给它。后退、前进经过这两条记录时，右侧卡按离开时的
   * 开合还原；其余记录不受影响
   */
  openAside(open: () => Promise<OpenResult>): Promise<void>;
  /**
   * 主视图刚从那个页面退回来，右侧卡重新打开时可能正好在指针下面。为真时鼠标前进键交给主视图，
   * 否则右侧卡会接走它
   */
  readonly forwardsMain: Atom<boolean>;
  dispose(): void;
}

export function startCardRecall(
  store: Store,
  card: RightCardService,
  history: Pick<StackHistoryService, 'registerSnapshot'>,
): CardRecall {
  const boundAtom = atom<HistoryEntry | null>(null);
  let release = () => {};

  const shown = () => {
    const view = store.get(card.view);
    return shownPageOf(view) !== null && !view.peeking;
  };
  function unbind(): void {
    release();
    release = () => {};
    store.set(boundAtom, null);
  }
  function bind(entry: HistoryEntry): void {
    unbind();
    store.set(boundAtom, entry);
    release = history.registerSnapshot(entry, SLOT, {
      capture: () => ({ open: shown() }),
      restore({ open }) {
        if (open === shown()) return;
        if (open) card.toggle(store.get(card.view).prefs.page);
        else card.close();
      },
    });
  }
  function follow(): void {
    const { entry } = store.get(mainHistoryAtom);
    if (entry === store.get(boundAtom)) return;
    if (readSnapshot(SLOT, entry)) bind(entry);
    else unbind();
  }

  follow();
  const off = store.sub(mainHistoryAtom, follow);
  return {
    async openAside(open) {
      bind(store.get(mainHistoryAtom).entry);
      if ((await open()) !== 'done') {
        unbind();
        return;
      }
      bind(store.get(mainHistoryAtom).entry);
      card.close();
    },
    forwardsMain: atom(
      (get) =>
        get(boundAtom) !== null &&
        get(mainHistoryAtom).next !== null &&
        get(card.navigation).next === null,
    ),
    dispose() {
      off();
      unbind();
    },
  };
}
