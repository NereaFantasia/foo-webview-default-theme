import { useAtomValueRawSync } from 'jotai/react';
import { capsuleIdleAtom } from '../../playback/controls/capsuleIdle.ts';
import { liveTransitionAtom } from '../../playback/song-transition/transitionCue.ts';
import type { PlayerBarLayout } from '../../theme/playerBarStyle.ts';
import { CapsuleClassic } from './CapsuleClassic.tsx';
import { CapsuleLcd } from './CapsuleLcd.tsx';
import { CapsuleRect } from './CapsuleRect.tsx';
import { useCapsulePresence } from './useCapsulePresence.ts';

interface PlayerCapsuleProps {
  readonly visible: boolean;
  /** 此刻实际呈现的版式（已按窗口与内容卡收过档，见 `resolvePlayerLayout`） */
  readonly layout: PlayerBarLayout;
}

/**
 * 浮于内容卡底部的胶囊。播放栏为胶囊形态时各档宽度都用它。播放栏放在标题栏时，窄窗（< 1008）改用它。
 * 没有当前曲目时淡出，淡出前将焦点转移到另一套播放控件，或标题栏的 ⋯（`useCapsulePresence`）。被遮挡的内容由页面按
 * `--player-inset` 预留空间，高度随版式（`capsuleHeightOf`）
 *
 * 内容卡够宽时是矩形版式：大档是封面加文字的经典样式（`CapsuleRect`），中、小档是显示屏加控制组与工具的 LCD 样式
 * （`CapsuleLcd`）。内容卡窄时各档都是药丸（`CapsuleClassic`）。各版式共用同一套出现与收起
 *
 * 视频页内嵌时胶囊盖在画面上，随画面上的控件闲置淡出（`capsuleIdleAtom`），不卸下、不交出焦点。智能过渡期间不淡出
 */
export function PlayerCapsule({ visible, layout }: PlayerCapsuleProps) {
  const { present, attach } = useCapsulePresence(visible);
  const lit = useAtomValueRawSync(liveTransitionAtom) !== null;
  const autoHidden = useAtomValueRawSync(capsuleIdleAtom) && !lit;
  if (!present) return null;
  if (layout.size === 'large')
    return <CapsuleRect visible={visible} autoHidden={autoHidden} attach={attach} />;
  if (layout.skin === 'lcd')
    return (
      <CapsuleLcd size={layout.size} visible={visible} autoHidden={autoHidden} attach={attach} />
    );
  return (
    <CapsuleClassic size={layout.size} visible={visible} autoHidden={autoHidden} attach={attach} />
  );
}
