import { useState, type ReactNode, type Ref } from 'react';
import { FadeImage } from '../../kit/FadeImage.tsx';
import styles from './PersonRow.module.css';
import { initials } from './trackStaff.ts';

/** 头像的边长，CSS 像素，与样式一致；向网络取图时乘设备像素比 */
export const PERSON_AVATAR = 36;

/** 人物列表的外层。右侧卡里只排得下一栏，页面上按宽度分栏 */
export function PersonList({ children }: { readonly children: ReactNode }) {
  return <ul className={styles.people}>{children}</ul>;
}

/** 人物列表的一行：头像、姓名与一行说明。没有头像或加载失败时写姓名的首字母 */
export function PersonRow({
  name,
  image,
  note,
  noteTip,
  avatarRef,
  children,
}: {
  readonly name: string;
  readonly image?: string | undefined;
  readonly note: ReactNode;
  /** 说明写不下时的悬停提示 */
  readonly noteTip?: string;
  /** 头像所在的元素，供使用方判断这一行是否进了视口 */
  readonly avatarRef?: Ref<HTMLSpanElement>;
  /** 姓名的画法，通常是链接 */
  readonly children: ReactNode;
}) {
  return (
    <li className={styles.person}>
      <span ref={avatarRef} className={styles.avatar} aria-hidden>
        {/* 重新取图时地址会先清空，因此同一地址也重新加载 */}
        <Avatar key={image} name={name} image={image} />
      </span>
      <span className={styles.name} data-tip={name}>
        {children}
      </span>
      <span className={styles.note} data-tip={noteTip}>
        {note}
      </span>
    </li>
  );
}

/** 头像，没有或加载失败时写首字母 */
function Avatar({ name, image }: { readonly name: string; readonly image: string | undefined }) {
  const [failed, setFailed] = useState(false);
  if (!image || failed) return initials(name);
  return (
    <FadeImage
      src={image}
      alt=""
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}
