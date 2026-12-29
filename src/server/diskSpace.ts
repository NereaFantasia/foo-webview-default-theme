import { isRecord } from './musicObjects.ts';

export const DISK_SPACE_PATH = '/disk/space';

/** 一个磁盘的容量与剩余空间，字节 */
export interface DiskVolume {
  readonly total: number;
  readonly free: number;
}

/** 读不出的一项为 null */
export interface DiskSpace {
  /** 请求里那个文件夹所在的磁盘 */
  readonly target: DiskVolume | null;
  /** 后端存放临时文件的磁盘 */
  readonly temp: DiskVolume | null;
}

export const UNKNOWN_SPACE: DiskSpace = { target: null, temp: null };

const isBytes = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

const readVolume = (value: unknown): DiskVolume | null =>
  isRecord(value) && isBytes(value.total) && isBytes(value.free)
    ? { total: value.total, free: value.free }
    : null;

export function readDiskSpace(value: unknown): DiskSpace {
  return isRecord(value)
    ? { target: readVolume(value.target), temp: readVolume(value.temp) }
    : UNKNOWN_SPACE;
}
