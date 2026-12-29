import { Button, makeStyles, mergeClasses, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { Dismiss20Regular, Search20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { albumKeyOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { SEARCH_BASE_WIDTH } from '../../kit/commandBarSearch.ts';
import { NavKeyTray, useNavKeyStyles } from '../../kit/NavKeyTray.tsx';
import { useService } from '../../kit/useService.ts';
import { SEARCH_KEYS } from '../../nav/searchKeys.ts';
import { useCommand } from '../../nav/useCommand.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { albumEntryKey } from '../jewel-case/albumEntries.ts';
import { albumShelfKey, shelfQueryAtom, shelfSearchOpenAtom } from '../jewel-case/albumShelf.ts';
import { useControlSlots, useSceneActions } from '../scene/sceneContext.ts';
import { editOpenAtom } from './editSession.ts';
import styles from './ShelfSearch.module.css';

/** 停手这么久再筛，与专辑页曲目命中的去抖同值，毫秒 */
const FILTER_DELAY_MS = 300;

const useStyles = makeStyles({
  // 框从左上第三个键的位置起向右展开，前面两个键连边距到 120px；窄窗下随窗宽收窄，右端停在窗口正中线左侧
  box: {
    display: 'flex',
    alignItems: 'center',
    width: `${SEARCH_BASE_WIDTH}px`,
    maxWidth: 'max(160px, calc(50vw - 170px))',
    paddingInline: tokens.spacingHorizontalS,
  },
});

const stageOptions = () =>
  document.querySelector<HTMLElement>(
    '[data-stage="coverflow"] [data-scene-element="jewel-case"] [role="listbox"]',
  );

/**
 * Coverflow 专辑状态的搜索：左上 Coverflow 键右侧的搜索键，点开或按 Ctrl+F 原位展开成搜索框。
 * 停手片刻后把搜索词交给专辑架；框里没字时失焦即收回。`engaged` 是选中的那只正被看着（展开、翻面、拖着转），
 * 这时 Esc 先交给舞台合上它
 */
export function ShelfSearch({ engaged }: { readonly engaged: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const shelf = useService(albumShelfKey);
  const sceneActions = useSceneActions();
  const slots = useControlSlots();
  const controls = useViewControlStyles();
  const keys = useNavKeyStyles();
  const classes = useStyles();
  // 设置编辑开着时搜索键随左上的键让位，Ctrl+F 与 Esc 也不接
  const editing = useAtomValueRawSync(editOpenAtom);
  const [open, setOpen] = useState(false);
  // 收回的动画在走：走完才换回搜索键
  const [closing, setClosing] = useState(false);
  const [text, setText] = useState('');
  const [composing, setComposing] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (composing) return;
    if (text === '') {
      store.set(shelfQueryAtom, '');
      return;
    }
    const timer = setTimeout(() => store.set(shelfQueryAtom, text), FILTER_DELAY_MS);
    return () => clearTimeout(timer);
  }, [store, text, composing]);
  // 展开期间控制层不闲置藏起
  useEffect(() => {
    store.set(shelfSearchOpenAtom, open);
  }, [store, open]);
  useEffect(() => () => store.set(shelfSearchOpenAtom, false), [store]);

  const collapse = (toStage: boolean) => {
    setText('');
    setClosing(true);
    if (toStage) stageOptions()?.focus();
  };
  /** 选中筛出的第一张，焦点交给舞台；还在去抖的词先生效 */
  const pickFirst = () => {
    store.set(shelfQueryAtom, text);
    const first = store.get(shelf.albums).albums[0];
    if (!first) return;
    sceneActions.browse(
      albumKeyOf(first) === store.get(shelf.playing) ? null : albumEntryKey(first),
    );
    stageOptions()?.focus();
  };
  useCommand({
    id: 'immersive.coverflow.search',
    layer: 'widget',
    keys: SEARCH_KEYS,
    enabled: () => !editing,
    run: () => {
      setOpen(true);
      setClosing(false);
      input.current?.focus();
      input.current?.select();
    },
  });
  // 焦点在舞台上时 Esc 先清空并收起搜索框，再是回到正在播放的那张。与舞台的回位同层，
  // 这里登记在舞台之后，同层后登记的先接
  useCommand({
    id: 'immersive.coverflow.searchClose',
    layer: 'gesture',
    keys: [{ key: 'Escape' }],
    enabled: () => open && !closing && !engaged && !editing,
    run: () => collapse(true),
  });

  const content = open ? (
    <form
      role="search"
      className={mergeClasses(classes.box, styles.field)}
      data-shelf-search
      data-closing={closing || undefined}
      onSubmit={(event) => event.preventDefault()}
      onBlur={(event) => {
        if (text === '' && !event.currentTarget.contains(event.relatedTarget)) collapse(false);
      }}
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget || !closing) return;
        setClosing(false);
        setOpen(false);
      }}
    >
      <span className={styles.icon} aria-hidden>
        <Search20Regular />
      </span>
      <input
        ref={input}
        className={styles.input}
        type="text"
        autoFocus
        aria-label={t('album.filter')}
        placeholder={t('album.filter')}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            if (text === '') collapse(true);
            else setText('');
          } else if (event.key === 'Enter') {
            event.preventDefault();
            pickFirst();
          }
        }}
      />
      {text !== '' && (
        <Tooltip content={t('search.clear')} relationship="label">
          <Button
            appearance="transparent"
            shape="circular"
            size="small"
            icon={<Dismiss20Regular />}
            onClick={() => {
              setText('');
              input.current?.focus();
            }}
          />
        </Tooltip>
      )}
    </form>
  ) : (
    <Tooltip content={t('album.filter')} relationship="label">
      <Button
        appearance="subtle"
        shape="circular"
        className={mergeClasses(controls.icon, keys.round)}
        icon={<Search20Regular />}
        data-shelf-search-key
        onClick={() => setOpen(true)}
      />
    </Tooltip>
  );
  const tray = <NavKeyTray round={!open}>{content}</NavKeyTray>;
  if (!slots) return tray;
  return slots.views ? createPortal(tray, slots.views) : null;
}
