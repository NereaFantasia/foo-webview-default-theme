import { historyDayLabel } from '../../playback/queue/review/historyItems.ts';
import type { TrackInfoState } from './trackInfoModel.ts';

export interface ListeningFacts {
  readonly plays: string | null;
  readonly lastPlayed: string | null;
  readonly added: string | null;
}

/** 播放次数与两个日期的写法；没装播放统计组件、一项都没有时为 null */
export function listeningFacts(state: TrackInfoState, locale: string): ListeningFacts | null {
  if (state.statistics.status !== 'ready') return null;
  const { playCount, lastPlayed, added } = state.statistics.value;
  // 宿主给本地时间的「年-月-日 时:分:秒」；没有记录时不是这个样子
  const moment = (text: string | undefined, withTime: boolean) => {
    const at = text ? new Date(text.replace(' ', 'T')) : null;
    if (!at || Number.isNaN(at.getTime())) return null;
    const day = historyDayLabel(at.getTime(), Date.now(), locale);
    const time = { hour: '2-digit', minute: '2-digit' } as const;
    return withTime ? `${day} ${new Intl.DateTimeFormat(locale, time).format(at)}` : day;
  };
  const facts = {
    plays: playCount ? String(playCount) : null,
    lastPlayed: moment(lastPlayed, true),
    added: moment(added, false),
  };
  return Object.values(facts).some(Boolean) ? facts : null;
}
