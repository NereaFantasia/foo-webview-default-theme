import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { useService } from '../kit/useService.ts';
import { musicComponentsKey } from '../playback/musicComponents.ts';

/** 各来源包的安装状态与安装。激活时重读一次；读不到时 `components` 为 null */
export function useMusicComponents(active: boolean) {
  const service = useService(musicComponentsKey);
  const state = useAtomValueRawSync(service.state);
  useEffect(() => {
    if (active) service.refresh();
  }, [active, service]);
  return {
    components: state.status === 'ready' ? state.components : null,
    install: (name: string) => void service.install(name),
    /** 再读一次，不安装：卸载之后用 */
    refresh: service.refresh,
  };
}
