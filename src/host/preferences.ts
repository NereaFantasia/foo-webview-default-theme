import { fb } from 'foo-webview-sdk/bridge';
import { hostCommand } from './hostCall.ts';

/** 能直接打开的首选项子页：DSP 管理器与输出 */
export type PreferencesPage = 'dsp' | 'output';

/**
 * 打开子页的菜单命令。宿主的 `misc.showPreferences` 不能指定子页，借用 fb2k 自带的
 * 「播放 > DSP 设置」与「播放 > 设备」两组菜单末尾的「参数选项」
 */
const PAGE_COMMANDS: Readonly<
  Record<PreferencesPage, { readonly command: string; readonly subGuid: string }>
> = {
  dsp: {
    command: '{2D527421-1DA6-4A3B-AE93-ED7847D314CD}',
    subGuid: '{EC9D5746-CEDE-454E-84C4-A7ADA1C77F9A}',
  },
  output: {
    command: '{5ECFCDC7-60CD-47D7-B544-531E60AB254F}',
    subGuid: '{05A4AFB8-8A35-4B28-9C3A-9ED410FECF2E}',
  },
};

export interface PreferencesFace {
  misc: Pick<typeof fb.misc, 'showPreferences'>;
  menu: Pick<typeof fb.menu, 'runMainMenuCommand'>;
}

/**
 * 打开 foobar2000 的首选项对话框，给了 `page` 时停在那一页；子页打不开时改开首选项。
 * 宿主拒绝、出错或没连上时为假
 */
export async function openPreferences(
  page?: PreferencesPage,
  host: PreferencesFace = fb,
): Promise<boolean> {
  if (page) {
    const { command, subGuid } = PAGE_COMMANDS[page];
    if (await hostCommand(() => host.menu.runMainMenuCommand(command, { subGuid }))) return true;
  }
  return hostCommand(() => host.misc.showPreferences());
}
