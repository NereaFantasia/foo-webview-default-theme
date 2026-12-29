import { Skeleton } from '@fluentui/react-components';
import { ChevronDown16Regular } from '@fluentui/react-icons';
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { Bone, boneOrder } from '../../kit/Bone.tsx';
import { useArrivalMotion } from '../../motion/useArrivalMotion.ts';
import { useFlowFold } from '../../motion/useFlowFold.ts';
import { InfoCopy, plainNumber } from './InfoCopy.tsx';
import styles from './InfoParts.module.css';

/** 各节的外层。各节的内容陆续取得，后到的一节出现时，已有的各节平移让位 */
export function InfoSections(props: Omit<ComponentProps<'div'>, 'ref'>) {
  const root = useRef<HTMLDivElement>(null);
  useArrivalMotion(root, '[data-info-section]');
  return <div {...props} ref={root} />;
}

/** 信息页与单曲页的一节 */
export function InfoSection({
  title,
  name,
  action,
  children,
}: {
  readonly title: string;
  /** 写进 `data-info-section`，认这一节用 */
  readonly name: string;
  /** 与标题同一行，靠右 */
  readonly action?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <section className={styles.section} data-info-section={name}>
      <div className={styles.top}>
        <h3 className={styles.heading}>{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** 默认收起的一节，标题行整行是开合键；`note` 显示在标题后面 */
export function InfoFold({
  title,
  name,
  note,
  startOpen = false,
  children,
}: {
  readonly title: string;
  readonly name: string;
  readonly note: string;
  /** 挂载时就展开 */
  readonly startOpen?: boolean;
  readonly children: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const present = useFlowFold(open, body, toggle);
  return (
    <section className={styles.section} data-info-section={name}>
      <h3 className={styles.fold}>
        <button
          ref={toggle}
          type="button"
          className={styles.toggle}
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen(!open)}
        >
          <span className={styles.heading}>{title}</span>
          <span className={styles.note}>{note}</span>
          <ChevronDown16Regular className={styles.chevron} />
        </button>
      </h3>
      {present && (
        <div ref={body} id={id} className={styles.folded}>
          {children}
        </div>
      )}
    </section>
  );
}

/** 节里的文字键：显示全部、前往专辑一类 */
export function InfoAction({
  children,
  onClick,
  expanded,
}: {
  readonly children: ReactNode;
  readonly onClick: () => void;
  readonly expanded?: boolean;
}) {
  return (
    <button
      type="button"
      className={styles.action}
      data-press="off"
      aria-expanded={expanded}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** 只露开头几项的一节里的开合键：收起时写 `more`，展开后写「收起」。收起后这一节的标题仍在可见范围内 */
export function InfoMore({
  open,
  more,
  less,
  onToggle,
}: {
  readonly open: boolean;
  readonly more: string;
  readonly less: string;
  readonly onToggle: (open: boolean) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const before = useRef(open);
  useLayoutEffect(() => {
    if (before.current && !open)
      button.current?.closest('[data-info-section]')?.scrollIntoView({ block: 'nearest' });
    before.current = open;
  }, [open]);
  return (
    <button
      ref={button}
      type="button"
      className={styles.action}
      data-press="off"
      aria-expanded={open}
      onClick={() => onToggle(!open)}
    >
      {open ? less : more}
    </button>
  );
}

export interface InfoFigure {
  readonly label: string;
  readonly value: ReactNode;
  readonly unit?: string;
  /** 单击时复制的内容，缺省是数值加单位。数值不是文字、又没有给它时不能复制 */
  readonly copy?: string;
}

/** 还没有读数时的占位 */
export const NO_READING = '—';

/** 不是块状的占位（一条线、一个「—」）加上它就一明一暗地呼吸，表示还在算。块状的用 `Bone` */
export const waitingClass = styles.waiting ?? '';

/** 几行文字还没到时的骨架，`widths` 是各行的宽度，百分比 */
export function InfoBars({
  widths,
  label,
  className,
}: {
  readonly widths: readonly number[];
  /** 读屏念的名称；旁边另有一块在念时不给 */
  readonly label?: string;
  readonly className?: string | undefined;
}) {
  return (
    <Skeleton
      className={`${styles.bars} ${className ?? ''}`}
      {...(label === undefined ? { 'aria-hidden': true } : { 'aria-label': label })}
    >
      {widths.map((width, index) => (
        <Bone key={index} width={`${width}%`} height="12px" style={boneOrder(index)} />
      ))}
    </Skeleton>
  );
}

const copyOf = ({ value, unit, copy }: InfoFigure): string => {
  if (copy !== undefined) return copy;
  if (typeof value !== 'string' || value === NO_READING) return '';
  return plainNumber(unit ? `${value} ${unit}` : value);
};

/** 并排的大字数值，缺省一行三个 */
export function InfoFigures({
  items,
  columns = 3,
}: {
  readonly items: readonly InfoFigure[];
  readonly columns?: number;
}) {
  return (
    <dl className={styles.figures} style={{ '--figure-columns': columns } as CSSProperties}>
      {items.map((item) => (
        <div key={item.label}>
          <dt>{item.label}</dt>
          <dd>
            <InfoCopy text={copyOf(item)}>
              {/* 占位换成读数时重新挂上，读数因此淡入 */}
              <span
                key={item.unit}
                className={styles.reading}
                data-waiting={item.value === NO_READING || undefined}
              >
                {item.value}
              </span>
              {item.unit && <small>{item.unit}</small>}
            </InfoCopy>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** `tip` 是悬停与复制时的写法，缺省与值相同 */
export type InfoRowText = readonly [label: string, value: string | null | undefined, tip?: string];

/** 名称在左、值在右的小表；没有值的行不画。值不是纯文字的行作为 `children` 接在后面 */
export function InfoTable({
  rows,
  children,
}: {
  readonly rows: readonly InfoRowText[];
  readonly children?: ReactNode;
}) {
  return (
    <dl className={styles.table}>
      {rows.map(([label, value, tip]) =>
        value ? (
          <div className={styles.row} key={label}>
            <dt>{label}</dt>
            <dd data-tip={tip ?? value}>
              <InfoCopy text={plainNumber(tip ?? value)}>{value}</InfoCopy>
            </dd>
          </div>
        ) : null,
      )}
      {children}
    </dl>
  );
}
