import { useCallback, useContext } from 'react';
import { useService } from '../../kit/useService.ts';
import { historyKey } from '../../nav/navHistory.ts';
import { HomePageContext } from './homeContext.ts';

/** 首页上公共推荐的行点标题进发现页；已在发现页时没有去处 */
export function useOpenDiscover(): (() => void) | undefined {
  const history = useService(historyKey);
  const page = useContext(HomePageContext);
  const open = useCallback(() => history.navigate({ id: 'discover' }), [history]);
  return page === 'home' ? open : undefined;
}
