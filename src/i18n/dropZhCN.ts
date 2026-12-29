import type { dropEn } from './dropEn.ts';

export const dropZhCN: Record<keyof typeof dropEn, string> = {
  'drop.toQueue': '加入队列',
  'drop.toPlaylist': '添加到「{name}」',
  'drop.toNew': '添加到新播放列表',
  'drop.queuedOne': '已将 {count} 首加入队列',
  'drop.queued': '已将 {count} 首加入队列',
  'drop.addedOne': '已添加 {count} 首到「{name}」',
  'drop.added': '已添加 {count} 首到「{name}」',
  'drop.nothingPlayable': '拖入的内容中没有可播放的文件',
  'drop.denied': '未添加：部分文件所在的位置不允许读取',
  'drop.failed': '文件添加失败',
};
