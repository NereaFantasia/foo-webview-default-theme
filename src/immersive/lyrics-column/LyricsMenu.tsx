import {
  Button,
  PopoverTrigger,
  Slider,
  Switch,
  makeStyles,
  mergeClasses,
  tokens,
  useEventCallback,
} from '@fluentui/react-components';
import {
  Add16Regular,
  ArrowClockwise20Regular,
  ChevronRight12Regular,
  Search20Regular,
  Settings20Regular,
  Subtract16Regular,
  TextAlignCenter20Regular,
  TextAlignLeft20Regular,
  TextAlignRight20Regular,
  TextCaseLowercase20Regular,
  TextFontSize20Regular,
  Timer20Regular,
  Translate20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
  type WheelEvent,
} from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { SegmentedTabs } from '../../kit/SegmentedTabs.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useService } from '../../kit/useService.ts';
import {
  LYRICS_ALIGNS,
  LYRICS_SCALE_RANGE,
  lyricsDisplayKey,
  lyricsScaleFontSize,
  lyricsScalePercent,
  type LyricsAlign,
} from '../../lyrics/lyricsDisplay.ts';
import { formatOffset, stepOffset } from '../../lyrics/lyricsOffset.ts';
import { lyricsPrefsKey } from '../../lyrics/lyricsPrefs.ts';
import { lyricsKey } from '../../lyrics/lyricsService.ts';
import { lyricsSettingsKey } from '../../lyrics/lyricsSettings.ts';
import { Popover } from '../../motion/Surfaces.tsx';
import { useSurfaceFold } from '../../motion/useSurfaceFold.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { createWheelStepper } from '../../playback/volume/wheelSteps.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { MenuBackgroundContext, MenuThemeOverrideContext } from '../../theme/MenuSurface.tsx';
import { MenuPopoverSurface } from '../../theme/PopoverSurface.tsx';
import { setLyricsSearchOpen } from '../scene/lyricsSearch.ts';
import styles from './LyricsMenu.module.css';
import { LyricsToolbarSearch } from './LyricsToolbarSearch.tsx';
import { stepScale, toolbarSubjectsOf, type ScaleRange } from './lyricsToolbar.ts';
import { useToolsStyles } from './toolsStyles.ts';

/** 时间校正一步的秒数 */
const STEP = 0.1;
/** 按住加减键这么久后开始连续执行，之后每隔这么久一次（毫秒） */
const HOLD_MS = 400;
const REPEAT_MS = 90;

const ALIGN_ICONS: Readonly<
  Record<LyricsAlign, ComponentType<{ 'aria-label': string; className?: string | undefined }>>
> = {
  left: TextAlignLeft20Regular,
  center: TextAlignCenter20Regular,
  right: TextAlignRight20Regular,
};

const useStyles = makeStyles({
  surface: {
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    width: '352px',
    padding: `${tokens.spacingVerticalXS} 0`,
  },
  step: { minWidth: '26px', width: '26px', height: '26px', padding: '0' },
  offset: {
    minWidth: '0',
    height: '26px',
    padding: '0',
    fontWeight: tokens.fontWeightSemibold,
    fontVariantNumeric: 'tabular-nums',
  },
});

/** 单击与键盘各执行一次，按住不放时连续执行 */
function useHoldRepeat(run: () => void) {
  const action = useEventCallback(run);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const repeated = useRef(false);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    onPointerDown: (event: PointerEvent) => {
      repeated.current = false;
      if (event.button !== 0) return;
      const tick = () => {
        repeated.current = true;
        action();
        timer.current = setTimeout(tick, REPEAT_MS);
      };
      timer.current = setTimeout(tick, HOLD_MS);
    },
    onPointerUp: stop,
    onPointerLeave: stop,
    onPointerCancel: stop,
    onClick: () => {
      if (!repeated.current) action();
      repeated.current = false;
    },
  };
}

function StepButton({ delta, available }: { readonly delta: number; readonly available: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const classes = useStyles();
  const controls = useViewControlStyles();
  const service = useService(lyricsKey);
  const hold = useHoldRepeat(
    () => void service.setOffset(stepOffset(store.get(service.offset), delta)),
  );
  return (
    <Button
      appearance="subtle"
      shape="circular"
      size="small"
      className={mergeClasses(classes.step, controls.icon)}
      icon={delta < 0 ? <Subtract16Regular /> : <Add16Regular />}
      aria-label={t(delta < 0 ? 'lyrics.earlierBy' : 'lyrics.laterBy', {
        seconds: Math.abs(delta),
      })}
      disabled={!available}
      {...hold}
    />
  );
}

/** 时间校正：两边是加减，点中间的当前值恢复原时间 */
function TimingRow({ available }: { readonly available: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const service = useService(lyricsKey);
  const offset = useAtomValueRawSync(service.offset);
  return (
    <div className={styles.row} data-off={!available || undefined}>
      <Timer20Regular />
      <span>{t('lyrics.timing')}</span>
      <div
        className={mergeClasses(styles.control, styles.stepper)}
        role="group"
        aria-label={t('lyrics.timing')}
        data-lyrics-tool="timing"
      >
        <StepButton delta={-STEP} available={available} />
        <Tooltip content={t('lyrics.resetTime')} relationship="description">
          <Button
            appearance="transparent"
            size="small"
            className={mergeClasses(classes.offset, controls.icon)}
            disabled={!available}
            onClick={() => void service.setOffset(0)}
          >
            {formatOffset(offset)}
          </Button>
        </Tooltip>
        <StepButton delta={STEP} available={available} />
      </div>
    </div>
  );
}

/** 一行字号滑块，单位百分比。在这一行上滚动滚轮按步长调节 */
export function ScaleRow({
  label,
  value,
  range,
  available = true,
  onChange,
}: {
  readonly label: string;
  readonly value: number;
  readonly range: ScaleRange;
  readonly available?: boolean;
  onChange(value: number): void;
}) {
  const tools = useToolsStyles();
  const [stepper] = useState(createWheelStepper);
  const onWheel = (event: WheelEvent<HTMLElement>) => {
    const steps = stepper(event);
    if (available && steps !== 0) onChange(stepScale(value, steps, range));
  };
  return (
    <div className={styles.row} data-off={!available || undefined} onWheel={onWheel}>
      <TextFontSize20Regular />
      <span>{label}</span>
      <div className={styles.control}>
        <Slider
          className={mergeClasses(styles.slider, tools.slider)}
          size="small"
          min={range.min}
          max={range.max}
          step={range.step}
          value={value}
          disabled={!available}
          aria-label={label}
          onChange={(_, data) => onChange(data.value)}
        />
        <span className={styles.percent}>{value}%</span>
      </div>
    </div>
  );
}

/** 滚动歌词的缩放 */
function ZoomRow({ available }: { readonly available: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(lyricsDisplayKey);
  return (
    <ScaleRow
      label={t('lyrics.zoom')}
      value={lyricsScalePercent(useAtomValueRawSync(service.immersiveDisplay).fontSize)}
      range={LYRICS_SCALE_RANGE}
      available={available}
      onChange={(value) =>
        void service.update({ fontSize: lyricsScaleFontSize(value) }, 'immersive')
      }
    />
  );
}

function AlignRow({ available }: { readonly available: boolean }) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(lyricsDisplayKey);
  const { align } = useAtomValueRawSync(service.immersiveDisplay);
  return (
    <div className={styles.row} data-off={!available || undefined}>
      <TextAlignLeft20Regular />
      <span>{t('lyrics.textAlign')}</span>
      <fieldset className={styles.control} disabled={!available}>
        <SegmentedTabs
          label={t('lyrics.textAlign')}
          scheme="dark"
          value={align}
          options={LYRICS_ALIGNS.map((value) => {
            const Icon = ALIGN_ICONS[value];
            return {
              value,
              label: <Icon className={styles.glyph} aria-label={t(`lyrics.textAlign.${value}`)} />,
            };
          })}
          onChange={(next) => void service.update({ align: next }, 'immersive')}
        />
      </fieldset>
    </div>
  );
}

/** 译文或音译的开关。当前歌词没有这一项内容时不可用，也不显示为打开 */
function ToggleRow({
  field,
  available,
}: {
  readonly field: 'showTranslation' | 'showRomanization';
  readonly available: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(lyricsDisplayKey);
  const checked = useAtomValueRawSync(service.immersiveDisplay)[field];
  const translation = field === 'showTranslation';
  return (
    <label className={mergeClasses(styles.row, styles.toggle)} data-off={!available || undefined}>
      {translation ? <Translate20Regular /> : <TextCaseLowercase20Regular />}
      <span>{t(translation ? 'lyrics.translation' : 'lyrics.romanization')}</span>
      <Switch
        className={styles.switch}
        checked={checked && available}
        disabled={!available}
        data-lyrics-tool={translation ? 'translation' : 'romanization'}
        onChange={(_, data) => void service.update({ [field]: data.checked }, 'immersive')}
      />
    </label>
  );
}

function CommandRow({
  name,
  icon,
  label,
  leads = false,
  disabled = false,
  ref,
  onClick,
}: {
  readonly name: string;
  readonly icon: ReactElement;
  readonly label: string;
  /** 点了换到另一页，行尾带箭头 */
  readonly leads?: boolean;
  readonly disabled?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
  onClick(): void;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={mergeClasses(styles.row, styles.command)}
      disabled={disabled}
      data-off={disabled || undefined}
      data-lyrics-tool={name}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {leads && <ChevronRight12Regular className={styles.chevron} aria-hidden />}
    </button>
  );
}

function Items({
  sizing,
  searchRow,
  onSearch,
  onClose,
}: {
  readonly sizing: ReactNode;
  readonly searchRow: Ref<HTMLButtonElement>;
  onSearch(): void;
  onClose(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const lyrics = useService(lyricsKey);
  const settings = useService(lyricsSettingsKey);
  const state = useAtomValueRawSync(lyrics.state);
  const track = useAtomValueRawSync(currentTrackAtom);
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const subjects = useMemo(
    () => toolbarSubjectsOf(state.status === 'ready' ? state.content : null),
    [state],
  );
  return (
    <>
      <CommandRow
        ref={searchRow}
        name="search"
        icon={<Search20Regular />}
        label={t('lyrics.search')}
        leads
        onClick={onSearch}
      />
      <CommandRow
        name="reload"
        icon={<ArrowClockwise20Regular />}
        label={t('lyrics.refresh')}
        disabled={!connected || !track || state.status === 'loading'}
        onClick={() => {
          lyrics.refresh();
          onClose();
        }}
      />
      <div className={styles.divider} aria-hidden />
      <ToggleRow field="showTranslation" available={subjects.translation} />
      <ToggleRow field="showRomanization" available={subjects.romanization} />
      <div className={styles.divider} aria-hidden />
      <TimingRow available={subjects.timing} />
      {sizing ?? (
        <>
          <ZoomRow available={subjects.font} />
          <AlignRow available={subjects.align} />
        </>
      )}
      <div className={styles.divider} aria-hidden />
      <CommandRow
        name="settings"
        icon={<Settings20Regular />}
        label={t('lyrics.settings')}
        leads
        onClick={() => {
          onClose();
          settings.open();
        }}
      />
    </>
  );
}

function SearchView({
  active,
  onBack,
  onClose,
}: {
  readonly active: boolean;
  onBack(): void;
  onClose(): void;
}) {
  const store = useStore();
  const [resultsHost, setResultsHost] = useState<HTMLDivElement | null>(null);
  // 搜索开着期间，侧栏的开合不随有没有歌词改变
  useLayoutEffect(() => {
    setLyricsSearchOpen(store, true);
    return () => setLyricsSearchOpen(store, false);
  }, [store]);
  return (
    <>
      <div className={styles.head}>
        <LyricsToolbarSearch
          active={active}
          resultsHost={resultsHost}
          resultsClassName={styles.results ?? ''}
          onBack={onBack}
          onClose={onClose}
        />
      </div>
      <div ref={setResultsHost} className={styles.resultsHost} />
    </>
  );
}

/** 各项与搜索叠在一格里，点「搜索歌词」在原地展开，返回时收回到各项 */
function MenuBody({
  active,
  sizing,
  searching,
  onSearching,
  onClose,
}: {
  readonly active: boolean;
  readonly sizing: ReactNode;
  readonly searching: boolean;
  onSearching(searching: boolean): void;
  onClose(): void;
}) {
  const online = useAtomValueRawSync(useService(lyricsPrefsKey).pref).enabled;
  const items = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const searchRow = useRef<HTMLButtonElement>(null);
  // 收回时搜索框随之移除，焦点先交给「搜索歌词」
  useLayoutEffect(() => {
    if (!searching && frame.current?.contains(document.activeElement))
      searchRow.current?.focus({ preventScroll: true });
  }, [searching]);
  const present = useSurfaceFold(searching, frame, items);
  return (
    <div className={styles.cell}>
      <div
        ref={items}
        className={styles.items}
        inert={searching}
        data-away={searching || undefined}
      >
        <Items
          sizing={sizing}
          searchRow={searchRow}
          onSearch={() => onSearching(true)}
          onClose={onClose}
        />
      </div>
      {present && (
        <div ref={frame} className={styles.search} data-online={online || undefined}>
          <SearchView active={active} onBack={() => onSearching(false)} onClose={onClose} />
        </div>
      )}
    </div>
  );
}

export interface LyricsMenuProps {
  /** 场景看得见时为真；看不见时不联网搜索 */
  readonly active: boolean;
  /** 面板盖住的范围，缺省是键自己。键放在圆托盘里时给托盘，面板的边与托盘对齐 */
  readonly target?: HTMLElement | null;
  /** 字号一类的几行，缺省是滚动歌词的缩放与对齐。不用滚动歌词的版式换成自己的 */
  readonly sizing?: ReactNode;
  readonly open: boolean;
  onOpenChange(open: boolean): void;
  /** 打开面板的键 */
  readonly children: ReactElement;
}

/**
 * 沉浸视图的歌词面板，歌词页右下角的键、Coverflow 与聚焦歌词播放栏里的键共用，由键朝上长出：搜索歌词、重新读取、译文与音译、时间校正、缩放与对齐、歌词设置
 *
 * 当前歌词用不上的项留着位置并禁用，排布不随曲目变化。搜索在同一个面板里展开，按 Esc 先回到各项，再按才收起；
 * 用了一条候选后面板收起
 */
export function LyricsMenu({
  active,
  target,
  sizing,
  open,
  onOpenChange,
  children,
}: LyricsMenuProps) {
  const t = useAtomValueRawSync(translateAtom);
  const classes = useStyles();
  const [searching, setSearching] = useState(false);
  // 边看歌词边调，面板沿用场景固定的深色，不像菜单那样换回主窗口的主题。主窗口是浅色时场景不带菜单底色，取自己的
  const background = useContext(MenuBackgroundContext) ?? tokens.colorNeutralBackground1;
  return (
    <Popover
      open={open}
      onOpenChange={(event, data) => {
        if (!data.open && searching && event.type === 'keydown') {
          setSearching(false);
          return;
        }
        // 收起时不换回各项：退场期间画面不变
        if (data.open) setSearching(false);
        onOpenChange(data.open);
      }}
      positioning={{
        position: 'above',
        align: 'end',
        autoSize: 'height',
        ...(target && { target }),
      }}
      trapFocus
    >
      <PopoverTrigger disableButtonEnhancement>{children}</PopoverTrigger>
      <MenuBackgroundContext value={background}>
        <MenuThemeOverrideContext value={null}>
          <MenuPopoverSurface
            className={classes.surface}
            aria-label={t('lyrics.tools')}
            data-lyrics-menu
          >
            <MenuBody
              active={active}
              sizing={sizing}
              searching={searching}
              onSearching={setSearching}
              onClose={() => onOpenChange(false)}
            />
          </MenuPopoverSurface>
        </MenuThemeOverrideContext>
      </MenuBackgroundContext>
    </Popover>
  );
}
