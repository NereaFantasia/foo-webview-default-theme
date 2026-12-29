import { useAtomValueRawSync } from 'jotai/react';
import { atom } from 'jotai/vanilla';
import { useEffect, useMemo } from 'react';
import { useService } from '../kit/useService.ts';
import { appleLibraryKindOf, type AppleLibraryKind } from '../playback/appleLibrary.ts';
import { appleMusicKey } from '../playback/appleMusic.ts';
import type { MusicTrack } from '../server/musicObjects.ts';

/** 能进 Apple 媒体库的一个对象 */
export interface AppleLibraryItem {
  readonly kind: AppleLibraryKind;
  readonly id: string;
}

/**
 * 一个 Apple 目录对象在不在账号的媒体库里；没登录、还没问到时 `on` 为 null，挂上时去问。
 * 只提供添加：移出放在右键菜单里，免得误点
 */
export function useAppleLibrary({ kind, id }: AppleLibraryItem): {
  readonly on: boolean | null;
  add(): void;
} {
  const apple = useService(appleMusicKey);
  const signedIn = useAtomValueRawSync(apple.account).status === 'signed-in';
  const on = useAtomValueRawSync(apple.library.has(kind, id));
  useEffect(() => {
    if (signedIn && on === null) apple.library.want(kind, id);
  }, [apple, signedIn, on, kind, id]);
  return { on, add: () => void apple.library.set(kind, id, true) };
}

/** 一张专辑有多少首收进了 Apple 账号的资料库 */
export interface PartlySaved {
  readonly saved: number;
  /** 没收进去的歌曲 ID */
  readonly missing: ReadonlySet<string>;
}

/**
 * 只收了一部分的 Apple 专辑，`tracks` 是整张的曲目。`wanted` 为假、还有没问到的、整张都收了或一首都没收时
 * 答 null
 */
export function usePartlySaved(tracks: readonly MusicTrack[], wanted: boolean): PartlySaved | null {
  const { account, library } = useService(appleMusicKey);
  const signedIn = useAtomValueRawSync(account).status === 'signed-in';
  const ids = useMemo(
    () =>
      wanted && signedIn
        ? tracks.flatMap(({ ref }) => (appleLibraryKindOf('track', ref) ? [ref.id] : []))
        : [],
    [tracks, wanted, signedIn],
  );
  const state = useAtomValueRawSync(
    useMemo(
      () =>
        atom((get) => {
          const states = ids.map((id) => get(library.has('songs', id)));
          if (states.includes(null)) return 'unknown';
          const missing = new Set(ids.filter((_, index) => !states[index]));
          const saved = ids.length - missing.size;
          return saved > 0 && missing.size > 0 ? { saved, missing } : null;
        }),
      [ids, library],
    ),
  );
  const unknown = state === 'unknown';
  useEffect(() => {
    if (unknown) for (const id of ids) library.want('songs', id);
  }, [unknown, ids, library]);
  return state === 'unknown' ? null : state;
}
