import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { useService } from '../kit/useService.ts';
import { onlineListsKey, type OnlineList } from './onlineLists.ts';

/**
 * 在线列表自己的封面，艺人为头像，只读页面内存与后端存档。undefined 表示还在读，null 表示没有或读不到。
 * `list` 换了对象就重读，调用方要让它保持稳定
 */
export function useListCover(list: OnlineList): string | null | undefined {
  const lists = useService(onlineListsKey);
  const connected = useAtomValueRawSync(lists.connected);
  const [read, setRead] = useState<{ readonly list: OnlineList; readonly url: string | null }>();
  useEffect(() => {
    let live = true;
    void lists.cover(list).then((url) => {
      if (live) setRead({ list, url });
    });
    return () => {
      live = false;
    };
  }, [lists, list, connected]);
  return read?.list === list ? read.url : lists.lastCover(list);
}
