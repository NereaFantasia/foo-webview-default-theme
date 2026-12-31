import { ChevronDown16Regular } from '@fluentui/react-icons';
import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { useFlowFold } from '../motion/useFlowFold.ts';
import { ExpanderRegistryContext, SettingsGroupContext } from './expanderMemory.ts';
import { ErrorAnnouncer, type SettingsCardIds } from './SettingsCard.tsx';
import styles from './SettingsExpander.module.css';
import { useSettingsLayout } from './useSettingsLayout.ts';

export interface SettingsExpanderProps {
  readonly icon: ReactElement;
  readonly title: string;
  /** 登记开合与查找设置时用的名称，缺省是标题。标题会换成别的文字（如昵称）时给出 */
  readonly name?: string;
  /**
   * 说明行，同设置卡：只写状态、禁用的原因或出错的原因。子行出错时写同一条错误，收起时也看得见。
   * 不是文字时（账号卡的徽章）不播报错误
   */
  readonly description?: ReactNode;
  /** 说明行写的是出错的原因：换成错误色，读屏播报一次 */
  readonly error?: boolean;
  /** 图标用强调色 */
  readonly accent?: boolean;
  /** 图标位 32 宽（头像），子行跟着对齐；缺省 20 */
  readonly largeIcon?: boolean;
  /** 附在说明下面的操作反馈 */
  readonly feedback?: ReactNode;
  /** 卡头的主控件，无障碍名按两个 id 挂。有它时卡头不是按钮，开合经右端的箭头或点卡头空白处 */
  readonly control?: (ids: SettingsCardIds) => ReactNode;
  /** 主控件要占宽度（下拉框）：卡窄时换到标题下面、占满一行 */
  readonly field?: boolean;
  /** 箭头前面的预览，不能操作，读屏不念。卡头有控件时，状态写在说明行，不放在这里 */
  readonly preview?: ReactNode;
  /** 展开区。没有（null 或 false）时没有箭头，这张卡就和设置卡一样 */
  readonly children?: ReactNode;
}

/**
 * 可展开卡：卡头与设置卡同版式，展开区在它下面。卡头没有控件时整条是开合的按钮；有控件时卡头是普通容器，
 * 控件照常操作，开合交给右端的箭头。没有展开区时不画箭头
 *
 * 进页面时收起。用户操作卡头的控件后多出展开区（换了一档，多出了可调的项）时随即展开；读到数据后才有的展开区
 * 仍收起
 *
 * 开合是流内折叠（`useFlowFold`）：展开区连同底色从卡头下面滑出、滑回，下面的卡同步让位、补位，
 * 收起播完才卸掉展开区
 */
export function SettingsExpander({
  icon,
  title,
  name = title,
  description,
  error = false,
  accent = false,
  largeIcon = false,
  feedback,
  control,
  field = false,
  preview,
  children,
}: SettingsExpanderProps) {
  const { compact } = useSettingsLayout();
  const expandable = children !== undefined && children !== null && children !== false;
  const [open, setOpen] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const instant = useRef(false);
  const wasExpandable = useRef(expandable);
  const operated = useRef(false);
  const head = useRef<HTMLDivElement>(null);
  const controlBox = useRef<HTMLDivElement>(null);
  const feedbackBox = useRef<HTMLDivElement>(null);
  const toggleButton = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  const panelId = useId();
  const described = description || feedback ? descriptionId : undefined;

  // 设置页把各卡的开合记进历史快照：登记处只在设置页里有，别处的展开卡不登记
  const registry = useContext(ExpanderRegistryContext);
  const group = useContext(SettingsGroupContext);
  const openNow = useRef(open);
  useLayoutEffect(() => {
    openNow.current = open;
  }, [open]);
  useLayoutEffect(() => {
    if (!registry || group === null || !expandable) return;
    return registry.register(`${group}/${name}`, {
      isOpen: () => openNow.current,
      setOpen(next) {
        // 还原直接到位，不播开合动画。
        // openNow 同步改写：StrictMode 挂载后立即清理并重新登记，那时重渲染还没提交，登记处要读到还原后的值
        if (next !== openNow.current) instant.current = true;
        openNow.current = next;
        setOpen(next);
      },
    });
  }, [registry, group, name, expandable]);

  useEffect(() => {
    if (expandable === wasExpandable.current) return;
    wasExpandable.current = expandable;
    // 展开区没了就记成收起，下次再有时从卡头下面滑出来
    setOpen(expandable && operated.current);
  }, [expandable]);

  const present = useFlowFold(open, body, toggleButton, instant);
  const attached = expandable && present;
  const toggle = () => setOpen(!open);

  const text = (
    <>
      <span id={titleId} className={styles.title}>
        {title}
      </span>
      {(description || feedback) && (
        <span id={descriptionId} className={styles.described}>
          {description && (
            <span
              className={error ? `${styles.description} ${styles.error}` : styles.description}
              aria-hidden={error || undefined}
            >
              {description}
            </span>
          )}
          {feedback && <span ref={feedbackBox}>{feedback}</span>}
        </span>
      )}
    </>
  );
  const chevron = (
    <ChevronDown16Regular
      className={open ? `${styles.chevron} ${styles.flipped}` : styles.chevron}
      aria-hidden
    />
  );
  const iconBox = (
    <span className={accent ? `${styles.icon} ${styles.accent}` : styles.icon} aria-hidden>
      {icon}
    </span>
  );
  const previewBox = preview && (
    <span className={styles.preview} aria-hidden>
      {preview}
    </span>
  );

  // 点卡头的空白处开合；点在控件、操作反馈或箭头上的不算，下拉列表经 Portal 冒上来的也不算
  const clickHead = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!expandable || !(target instanceof Node) || !head.current?.contains(target)) return;
    for (const box of [controlBox, feedbackBox, toggleButton]) {
      if (box.current?.contains(target)) return;
    }
    toggle();
  };

  const header =
    control || feedback || !expandable ? (
      <div
        ref={head}
        className={[
          styles.head,
          expandable && styles.interactive,
          attached && styles.attached,
          field && compact && styles.stacked,
        ]
          .filter(Boolean)
          .join(' ')}
        data-settings-item={name}
        onClick={clickHead}
      >
        {iconBox}
        <span className={styles.text}>{text}</span>
        {control && (
          <div
            ref={controlBox}
            className={styles.control}
            onPointerDownCapture={() => (operated.current = true)}
            onKeyDownCapture={() => (operated.current = true)}
          >
            {control({ labelId: titleId, descriptionId: described })}
          </div>
        )}
        {previewBox}
        {expandable && (
          <button
            ref={toggleButton}
            type="button"
            className={styles.toggle}
            data-settings-toggle
            aria-expanded={open}
            aria-controls={attached ? panelId : undefined}
            aria-labelledby={titleId}
            aria-describedby={described}
            onClick={toggle}
          >
            {chevron}
          </button>
        )}
      </div>
    ) : (
      <button
        ref={toggleButton}
        type="button"
        className={[styles.head, styles.interactive, attached && styles.attached]
          .filter(Boolean)
          .join(' ')}
        data-settings-item={name}
        data-settings-toggle
        aria-expanded={open}
        aria-controls={attached ? panelId : undefined}
        aria-labelledby={titleId}
        aria-describedby={described}
        onClick={toggle}
      >
        {iconBox}
        <span className={styles.text}>{text}</span>
        {previewBox}
        {chevron}
      </button>
    );

  return (
    <div
      className={largeIcon ? `${styles.root} ${styles.largeIcon}` : styles.root}
      data-settings-expander
    >
      {header}
      <ErrorAnnouncer text={error && typeof description === 'string' ? description : undefined} />
      {attached && (
        <div ref={body} className={styles.fold}>
          <div id={panelId} className={styles.panel} role="region" aria-labelledby={titleId}>
            {children}
          </div>
        </div>
      )}
    </div>
  );
}
