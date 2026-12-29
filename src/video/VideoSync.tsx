import { MenuDivider, MenuItem, MenuList, MenuTrigger } from '@fluentui/react-components';
import { ArrowSync16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import type { Translate } from '../i18n/translate.ts';
import { defineLocalPref } from '../kit/localPref.ts';
import { Menu } from '../motion/Surfaces.tsx';
import { MenuSurface } from '../theme/MenuSurface.tsx';

/** 每点一下调整的毫秒数 */
const STEP_MS = 50;
/** 偏移的绝对值不超过这么多毫秒 */
const LIMIT_MS = 5000;

/** 画面相对声音的偏移，毫秒，正值是画面提前。延迟多跟着输出设备走（如蓝牙耳机），所有视频共用一份 */
const syncPref = defineLocalPref<number>({
  key: 'default-theme.video.avSync.v1',
  fallback: 0,
  parse: (raw) => {
    const value = Number(raw);
    return Number.isInteger(value) && Math.abs(value) <= LIMIT_MS ? value : undefined;
  },
  format: String,
});

export interface AvSync {
  /** 毫秒，正值是画面提前 */
  readonly ms: number;
  nudge(direction: -1 | 1): void;
  reset(): void;
}

/** 音画同步的偏移；改了立即生效并记住 */
export function useAvSync(): AvSync {
  const [ms, setMs] = useState(() => syncPref.read());
  const choose = (value: number) => {
    setMs(value);
    syncPref.write(value);
  };
  return {
    ms,
    nudge: (direction) => choose(Math.max(-LIMIT_MS, Math.min(LIMIT_MS, ms + direction * STEP_MS))),
    reset: () => choose(0),
  };
}

function syncText(ms: number, t: Translate): string {
  if (ms > 0) return t('video.syncEarlier', { ms });
  return ms < 0 ? t('video.syncLater', { ms: -ms }) : t('video.syncZero');
}

/** 「音画同步」子菜单，「视频选项」与画面右键菜单共用；点调整项时菜单不关，旁边写着当前的偏移 */
export function SyncSubmenu({
  sync,
  disabled,
}: {
  readonly sync: AvSync;
  readonly disabled: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <MenuItem
          icon={<ArrowSync16Regular />}
          disabled={disabled}
          secondaryContent={syncText(sync.ms, t)}
        >
          {t('video.sync')}
        </MenuItem>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          <MenuItem persistOnClick onClick={() => sync.nudge(1)}>
            {t('video.syncEarlier', { ms: STEP_MS })}
          </MenuItem>
          <MenuItem persistOnClick onClick={() => sync.nudge(-1)}>
            {t('video.syncLater', { ms: STEP_MS })}
          </MenuItem>
          <MenuDivider />
          <MenuItem disabled={sync.ms === 0} onClick={sync.reset}>
            {t('video.syncReset')}
          </MenuItem>
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}
