import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../../i18n/locale.ts';
import { Bone, boneOrder } from '../../kit/Bone.tsx';
import styles from './LyricsCandidateSkeleton.module.css';

const PLACEHOLDERS = [0, 1, 2] as const;

/**
 * 歌词检索加载中骨架屏占位
 *
 * 渲染三张与候选卡片等高的骨架占位以撑开容器高度，避免结果载入时高度跳变；
 * 读屏呈现正在搜索无障碍状态描述，骨架节点对辅助技术隐藏
 */
export function LyricsCandidateSkeleton() {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <div className={styles.list} role="status" aria-label={t('lyrics.searching')}>
      {PLACEHOLDERS.map((index) => (
        <div
          key={index}
          className={styles.card}
          style={boneOrder(index)}
          aria-hidden
          data-lyrics-skeleton
        >
          <Bone
            width="56px"
            height="56px"
            radius="var(--borderRadiusMedium)"
            style={{ gridRow: '1 / 4' }}
          />
          <Bone width="62%" height="16px" />
          <Bone width="44%" height="12px" />
          <Bone width="30%" height="12px" />
        </div>
      ))}
    </div>
  );
}
