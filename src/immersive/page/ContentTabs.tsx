import { MusicNote2Play20Filled, MusicNote2Play20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { AlbumIcon20, AlbumIcon20Filled } from '../../kit/albumIcons.ts';
import { contentAtom, setContent, type CoverflowContent } from '../jewel-case/arrangement.ts';
import { KeyTray, type TrayKey } from '../scene/KeyTray.tsx';

/** Coverflow 右上角的「队列」「专辑」两颗键：架上放队列里的曲目还是媒体库的专辑，总有一颗亮着，本机记住 */
export function ContentTabs() {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const content = useAtomValueRawSync(contentAtom);
  const keys: readonly TrayKey<CoverflowContent>[] = [
    {
      value: 'queue',
      label: t('immersive.coverflow.content.queue'),
      regular: <MusicNote2Play20Regular />,
      filled: <MusicNote2Play20Filled />,
    },
    {
      value: 'albums',
      label: t('immersive.coverflow.content.albums'),
      regular: <AlbumIcon20 />,
      filled: <AlbumIcon20Filled />,
    },
  ];
  return (
    <KeyTray
      label={t('immersive.coverflow.content')}
      keys={keys}
      lit={content}
      mark="data-content"
      element="content-keys"
      onPress={(value) => setContent(store, value)}
    />
  );
}
