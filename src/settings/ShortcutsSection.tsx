import { Button } from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { Dismiss16Regular, ErrorCircle16Filled } from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { Fragment, useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import {
  GLOBAL_HOTKEYS,
  globalHotkeysAtom,
  globalHotkeysKey,
  type GlobalHotkey,
} from '../host/globalHotkeys.ts';
import { hotkeyFromKeyboard, hotkeyRecordingAtom } from '../host/hotkeys.ts';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import type { Translate } from '../i18n/translate.ts';
import { useService } from '../kit/useService.ts';
import { desktopLyricsKey } from '../lyrics/desktop/desktopLyrics.ts';
import { captureAllKeys } from '../nav/reservedKeys.ts';
import {
  DESKTOP_LYRICS_HOTKEYS,
  type DesktopLyricsHotkey,
} from '../lyrics/desktop/desktopLyricsPrefs.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { chordKeys } from '../nav/commandRegistry.ts';
import { SHORTCUT_SECTIONS, type ShortcutInput } from './shortcutList.ts';
import styles from './ShortcutsSection.module.css';

/** 一个键帽：键盘上的一个键，或鼠标的一个键。按键名不翻译，鼠标键的名字由调用方给译好的 */
function KeyCap({ children }: { readonly children: ReactNode }) {
  return <kbd className={styles['key-cap']}>{children}</kbd>;
}

/** 一种按法画成的键帽：组合键一键一帽，鼠标键一帽写它的名字 */
function inputCaps(input: ShortcutInput, t: Translate) {
  if ('mouse' in input) return <KeyCap>{t(input.mouse)}</KeyCap>;
  return chordKeys(input.chord).map((key) => <KeyCap key={key}>{key}</KeyCap>);
}

const DESKTOP_LYRICS_LABELS: Readonly<Record<DesktopLyricsHotkey, MessageKey>> = {
  toggle: 'desktopLyrics.shortcutToggle',
  lock: 'desktopLyrics.shortcutLock',
};

const GLOBAL_LABELS: Readonly<Record<GlobalHotkey, MessageKey>> = {
  playPause: 'tray.playPause',
  previous: 'tray.previous',
  next: 'tray.next',
  volumeUp: 'settings.shortcutVolumeUp',
  volumeDown: 'settings.shortcutVolumeDown',
  mute: 'player.mute',
  window: 'settings.hotkeyWindow',
  miniPlayer: 'settings.hotkeyMiniPlayer',
};

/** 一项系统热键 */
interface HotkeyItem {
  readonly id: string;
  readonly label: MessageKey;
  /** 空串是没设 */
  readonly chord: string;
  /** 组合没能登记 */
  readonly taken: boolean;
  set(chord: string): Promise<boolean>;
}

/**
 * 一行系统热键：没设时只有「设置按键」，设了是键帽、「更改」与清除键。录键时那一块
 * 拿着焦点等一个带修饰键的组合，Esc 取消，焦点离开也取消；宿主拒收时在这一行下写出原因
 */
function HotkeyRow({
  item: { label, chord, taken, set },
  onRecord,
}: {
  readonly item: HotkeyItem;
  readonly onRecord: (chord: string) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const [recording, setRecording] = useState(false);
  const store = useStore();
  // 录键期间全部按键交给页面，否则录入 foobar2000 里绑定过的键（如 Ctrl+O）时，它会先执行对应命令
  useEffect(() => {
    if (!recording) return;
    const release = captureAllKeys(store);
    store.set(hotkeyRecordingAtom, true);
    return () => {
      release();
      store.set(hotkeyRecordingAtom, false);
    };
  }, [recording, store]);

  function record(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'Tab') return;
    event.preventDefault();
    if (event.key === 'Escape') {
      setRecording(false);
      return;
    }
    const next = hotkeyFromKeyboard(event);
    if (!next) return;
    setRecording(false);
    onRecord(next);
  }

  return (
    <li className={styles.entry} data-settings-shortcut data-settings-item={t(label)}>
      <div className={styles.row}>
        <span className={styles.label}>{t(label)}</span>
        <span className={styles.inputs}>
          {recording ? (
            <>
              <button
                type="button"
                className={styles.recorder}
                autoFocus
                onKeyDown={record}
                onBlur={() => setRecording(false)}
              >
                {t('desktopLyrics.hotkeyRecording')}
              </button>
              <KeyCap>Esc</KeyCap>
              <span className={styles.or}>{t('desktopLyrics.hotkeyCancel')}</span>
            </>
          ) : chord ? (
            <>
              {chord.split('+').map((key) => (
                <KeyCap key={key}>{key}</KeyCap>
              ))}
              <Button size="small" className={controls.field} onClick={() => setRecording(true)}>
                {t('desktopLyrics.hotkeyChange')}
              </Button>
              <Tooltip content={t('desktopLyrics.hotkeyClear')} relationship="label">
                <Button
                  size="small"
                  appearance="subtle"
                  className={controls.icon}
                  icon={<Dismiss16Regular />}
                  onClick={() => void set('')}
                />
              </Tooltip>
            </>
          ) : (
            <Button size="small" className={controls.field} onClick={() => setRecording(true)}>
              {t('desktopLyrics.hotkeySet')}
            </Button>
          )}
        </span>
      </div>
      {chord && taken && !recording && (
        <div className={styles.error} role="alert">
          <ErrorCircle16Filled />
          {t('desktopLyrics.hotkeyTaken', { keys: chord })}
        </div>
      )}
    </li>
  );
}

/** 可以录键的两节：播放与窗口的全局快捷键，桌面歌词的两项 */
function HotkeySections() {
  const t = useAtomValueRawSync(translateAtom);
  const global = useService(globalHotkeysKey);
  const lyrics = useService(desktopLyricsKey);
  const chords = useAtomValueRawSync(globalHotkeysAtom);
  const globalTaken = useAtomValueRawSync(global.taken);
  const { hotkeys } = useAtomValueRawSync(lyrics.pref);
  const { hotkeyTaken } = useAtomValueRawSync(lyrics.state);
  const sections: readonly { readonly title: MessageKey; readonly items: readonly HotkeyItem[] }[] =
    [
      {
        title: 'settings.hotkeys',
        items: GLOBAL_HOTKEYS.map((name) => ({
          id: name,
          label: GLOBAL_LABELS[name],
          chord: chords[name] ?? '',
          taken: globalTaken.has(name),
          set: (chord) => global.set(name, chord),
        })),
      },
      {
        title: 'desktopLyrics.shortcuts',
        items: DESKTOP_LYRICS_HOTKEYS.map((name) => ({
          id: name,
          label: DESKTOP_LYRICS_LABELS[name],
          chord: hotkeys[name],
          taken: hotkeyTaken.has(name),
          set: (chord) => lyrics.setHotkey(name, chord),
        })),
      },
    ];
  /** 同一个组合不能给两项：别的项正用着就让给这一项 */
  function record(item: HotkeyItem, chord: string): void {
    for (const other of sections.flatMap((section) => section.items))
      if (other.label !== item.label && other.chord === chord) void other.set('');
    void item.set(chord);
  }
  return sections.map((section) => (
    <section
      key={section.title}
      className={styles.section}
      aria-label={t(section.title)}
      data-settings-item={t(section.title)}
    >
      <div className={styles.heading} aria-hidden>
        {t(section.title)}
      </div>
      <ul className={styles.list}>
        {section.items.map((item) => (
          <HotkeyRow key={item.id} item={item} onRecord={(chord) => record(item, chord)} />
        ))}
      </ul>
    </section>
  ));
}

/**
 * 「快捷键」一组：整页一张卡，按起作用的地方分小节，几种按法之间写「或」。末尾两节是系统热键，
 * 可以录键；其余是只读的一览
 */
export function ShortcutsSection() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <div className={styles.card}>
      {SHORTCUT_SECTIONS.map((section) => (
        <section
          key={section.title}
          className={styles.section}
          aria-label={t(section.title)}
          data-settings-item={t(section.title)}
        >
          <div className={styles.heading} aria-hidden>
            {t(section.title)}
          </div>
          <ul className={styles.list}>
            {section.entries.map((entry) => (
              <li
                key={entry.label}
                className={styles.row}
                data-settings-shortcut
                data-settings-item={t(entry.label)}
              >
                <span className={styles.label}>{t(entry.label)}</span>
                <span className={styles.inputs}>
                  {entry.inputs.map((input, index) => (
                    // 清单是写死的，一条里的几种按法不增不减，按序号当键
                    <Fragment key={index}>
                      {index > 0 && <span className={styles.or}>{t('settings.shortcutOr')}</span>}
                      {inputCaps(input, t)}
                    </Fragment>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <HotkeySections />
    </div>
  );
}
