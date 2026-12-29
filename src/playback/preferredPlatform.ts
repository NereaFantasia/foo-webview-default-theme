import { choiceCodec, defineLocalPref } from '../kit/localPref.ts';
import { MUSIC_PLATFORMS, type MusicPlatform } from '../server/musicObjects.ts';

/** 首选平台，为 null 时是「自动」。只在没有指定平台时使用，不改变各页面记住的来源 */
export const PREFERRED_PLATFORM = defineLocalPref<MusicPlatform | null>({
  key: 'default-theme.preferred-platform.v1',
  fallback: null,
  parse: choiceCodec(MUSIC_PLATFORMS).parse,
  format: (value) => value ?? '',
});

/** 将 `preferred` 的各项移到最前，其余保持原来的次序 */
export function preferredFirst<T>(
  items: readonly T[],
  preferred: MusicPlatform | null,
  platformOf: (item: T) => MusicPlatform,
): readonly T[] {
  const first = items.filter((item) => platformOf(item) === preferred);
  return first.length
    ? [...first, ...items.filter((item) => platformOf(item) !== preferred)]
    : items;
}
