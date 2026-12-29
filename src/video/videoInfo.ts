import { metadata } from 'foo-webview-sdk/bridge';
import { settle } from '../host/hostCall.ts';
import type { MusicRef } from '../server/musicObjects.ts';
import { findTimestamps, type MusicVideoInfo } from '../server/musicVideo.ts';

const NOTHING: MusicVideoInfo = {
  followers: null,
  publishedAt: null,
  description: null,
  plays: null,
  likes: null,
  coins: null,
  favorites: null,
  tags: [],
  original: null,
  series: null,
  song: null,
};

/** 本地视频的简介取这两个标签里先出现的第一个值 */
const LOCAL_DESCRIPTION = ['COMMENT', 'DESCRIPTION'];

export interface VideoInfoSource {
  /** 在线视频的信息；平台不支持时答 null */
  readonly online: (ref: MusicRef, signal: AbortSignal) => Promise<MusicVideoInfo | null>;
  /** 本地文件的标签，键是标签名；读不到时答 null */
  readonly tags?: (handle: string) => Promise<Readonly<Record<string, unknown>> | null>;
}

async function hostTags(handle: string): Promise<Readonly<Record<string, unknown>> | null> {
  const answer = await settle(() => metadata.read(handle));
  return answer && answer.success !== false ? answer.tags : null;
}

/**
 * 信息区里要另取的内容：在线视频向后端要，本地视频只有标签里的简介。
 * 取不到时答 null，信息区只显示曲目本身带的署名、日期与播放数
 */
export async function loadVideoInfo(
  target: { readonly online: MusicRef } | { readonly handle: string },
  source: VideoInfoSource,
  signal: AbortSignal,
): Promise<MusicVideoInfo | null> {
  if ('online' in target) return source.online(target.online, signal).catch(() => null);
  const tags = await (source.tags ?? hostTags)(target.handle);
  if (!tags) return null;
  for (const name of LOCAL_DESCRIPTION) {
    const value = Object.entries(tags).find(([key]) => key.toUpperCase() === name)?.[1];
    const text = Array.isArray(value) ? value[0] : value;
    if (typeof text === 'string' && text.trim()) return { ...NOTHING, description: text.trim() };
  }
  return null;
}

export interface DescriptionPart {
  readonly text: string;
  /** 时间点跳到的秒；普通文字没有 */
  readonly seconds?: number;
}

/** 简介按时间点切开；超过 `duration` 秒的时间点当普通文字 */
export function descriptionParts(text: string, duration: number): DescriptionPart[] {
  const parts: DescriptionPart[] = [];
  let cursor = 0;
  for (const stamp of findTimestamps(text)) {
    if (stamp.start > duration) continue;
    if (stamp.from > cursor) parts.push({ text: text.slice(cursor, stamp.from) });
    parts.push({ text: text.slice(stamp.from, stamp.to), seconds: stamp.start });
    cursor = stamp.to;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

/** 计数写成「16.4万」「164K」这类缩写 */
export function compactCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 }).format(
    value,
  );
}

const DAY_MS = 86_400_000;

/** 发布了多久：一周内按天，一个月内按周，一年内按月，再久按年；按本地日历日算 */
export function agoText(at: number, now: number, locale: string): string {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.max(0, Math.round((midnight(now) - midnight(at)) / DAY_MS));
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  if (days < 7) return format.format(-days, 'day');
  if (days < 30) return format.format(-Math.round(days / 7), 'week');
  if (days < 365) return format.format(-Math.round(days / 30), 'month');
  return format.format(-Math.floor(days / 365), 'year');
}
