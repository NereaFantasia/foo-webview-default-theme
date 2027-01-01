import { atom } from 'jotai/vanilla';
import { defineConfigPref, oneOf } from '../host/configPref.ts';

/** 兼容旧版布尔更新开关；未配置新版模式键时，布尔真回退为 auto，其余回退为 off */
export const AUTO_UPDATE = defineConfigPref('defaultTheme.update.auto', false, (value) =>
  typeof value === 'boolean' ? value : undefined,
);
export const UPDATE_MODES = ['off', 'notify', 'auto'] as const;
/** 更新策略模式：off 仅手动触发，notify 定时检查仅提示，auto 定时检查并就绪下载；均不执行自动重启 */
export type UpdateMode = (typeof UPDATE_MODES)[number];
/** 未显式持久化时为 null，根据旧版配置推算回退值 */
export const UPDATE_MODE = defineConfigPref<UpdateMode | null>(
  'defaultTheme.update.mode',
  null,
  oneOf(UPDATE_MODES),
);
/** 生效的更新模式：显式配置优先，没有时由旧版布尔开关推算 */
export const EFFECTIVE_UPDATE_MODE = atom<UpdateMode>(
  (get) => get(UPDATE_MODE.atom) ?? (get(AUTO_UPDATE.atom) ? 'auto' : 'off'),
);
export const UPDATE_CHANNELS = ['stable', 'nightly'] as const;
/** 更新渠道：nightly 在正式版之外另收每日构建 */
export type UpdateChannel = (typeof UPDATE_CHANNELS)[number];
export const UPDATE_CHANNEL = defineConfigPref<UpdateChannel>(
  'defaultTheme.update.channel',
  'stable',
  oneOf(UPDATE_CHANNELS),
);
