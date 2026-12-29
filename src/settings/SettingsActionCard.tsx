import { Open16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useState, type ReactElement } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { SettingsCard } from './SettingsCard.tsx';
import { useHostAbsent } from './useHostAbsent.ts';

export interface SettingsActionCardProps {
  readonly icon: ReactElement;
  readonly title: string;
  readonly description?: string;
  /** 没做成时说明行写什么 */
  readonly failedText: MessageKey;
  /** 要宿主打开的位置，打开了答 true */
  run(): Promise<boolean>;
}

/**
 * 打开外部位置的设置卡：整张卡可点，右端是外链图标。确定没有宿主时卡点不了、说明行写明原因；没打开时说明行
 * 换成错误文案，下一次打开了再换回来
 */
export function SettingsActionCard({
  icon,
  title,
  description,
  failedText,
  run,
}: SettingsActionCardProps) {
  const t = useAtomValueRawSync(translateAtom);
  const absent = useHostAbsent();
  const [failed, setFailed] = useState(false);
  const shown = absent ? t('settings.needsHost') : failed ? t(failedText) : description;
  return (
    <SettingsCard
      icon={icon}
      title={title}
      description={shown}
      error={failed && !absent}
      disabled={absent}
      onClick={() => {
        void run().then((done) => setFailed(!done));
      }}
    >
      {() => <Open16Regular />}
    </SettingsCard>
  );
}
