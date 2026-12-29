import type { DataWriter, DataWriteResult } from '../../kit/dataWrite.ts';
import { defineLocalPref, recordOf, storedRecord, type PrefStorage } from '../../kit/localPref.ts';
import {
  DEFAULT_GROUP_MODE,
  GROUP_MODES,
  isGroupModeId,
  type CustomGroupPatterns,
  type GroupChoice,
} from '../sortPatterns.ts';

export interface GroupsPrefs {
  /** 用户开没开分组；开着也可能因为取不到游程而显示扁平 */
  readonly enabled: boolean;
  readonly mode: GroupChoice;
  /** 「自定义字符串」一档的两个串；选别的档时也留着 */
  readonly custom: CustomGroupPatterns;
}

const GROUPS_KEY = 'default-theme.playlist-groups.v2';
/** 旧格式：`mode` 是内置档在 `GROUP_MODES` 里的下标，没有自定义串。留给回滚的旧版本读写 */
const GROUPS_V1_KEY = 'default-theme.playlist-groups.v1';

const FALLBACK: GroupsPrefs = {
  enabled: true,
  mode: DEFAULT_GROUP_MODE,
  custom: { primary: '', secondary: '' },
};

/** 校验一份 v2 存档，形状不对的项按缺省。「自定义字符串」一档要有一级串，没有时按缺省档 */
function parseGroupsPrefs(raw: string): GroupsPrefs {
  const { enabled, mode, custom } = storedRecord(raw);
  const { primary, secondary } = recordOf(custom);
  const strings = {
    primary: typeof primary === 'string' ? primary : '',
    secondary: typeof secondary === 'string' ? secondary : '',
  };
  const usable = isGroupModeId(mode) || (mode === 'custom' && strings.primary.trim() !== '');
  return {
    enabled: typeof enabled === 'boolean' ? enabled : FALLBACK.enabled,
    mode: usable ? mode : FALLBACK.mode,
    custom: strings,
  };
}

/** 分组开关、依据与自定义串的存档，整个主题一份 */
const PREF = defineLocalPref<GroupsPrefs>({
  key: GROUPS_KEY,
  fallback: FALLBACK,
  parse: parseGroupsPrefs,
  format: JSON.stringify,
});

/** 读存档：形状不对的项按缺省，读不到整份按缺省 */
export function readGroupsPrefs(storage: PrefStorage | null): GroupsPrefs {
  return PREF.read(storage);
}

export function writeGroupsPrefs(storage: PrefStorage | null, prefs: GroupsPrefs): void {
  PREF.write(prefs, storage);
}

/** v1 存档换成 v2：下标换成档位的 id；v1 表达不了的自定义串取 v2 的现值 */
function migrateV1(previous: string, current: string | null): string {
  const { enabled, mode } = storedRecord(previous);
  const id = typeof mode === 'number' ? GROUP_MODES[mode]?.id : undefined;
  const kept = current === null ? FALLBACK : parseGroupsPrefs(current);
  return JSON.stringify({
    enabled: typeof enabled === 'boolean' ? enabled : FALLBACK.enabled,
    mode: id ?? FALLBACK.mode,
    custom: kept.custom,
  });
}

/** 在服务启动前选源：v1 是最近写过的格式时迁到 v2，v1 被清掉时 v2 也清掉 */
export function migratePlaylistGroupsPrefs(writer: DataWriter): Promise<DataWriteResult<void>> {
  return writer.run(async (scope) => {
    const current = await scope.readLocal(GROUPS_KEY);
    const previous = await scope.readLocal(GROUPS_V1_KEY);
    const latest = await scope.latestFormat(
      { id: GROUPS_KEY, keys: [GROUPS_KEY], hasValue: current !== null },
      [{ id: GROUPS_V1_KEY, keys: [GROUPS_V1_KEY], hasValue: previous !== null }],
    );
    if (latest.id === GROUPS_KEY) return;
    await scope.setLocal(GROUPS_KEY, previous === null ? null : migrateV1(previous, current));
  });
}
