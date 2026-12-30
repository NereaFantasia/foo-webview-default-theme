import { describe, expect, it } from 'vitest';
import { openPreferences } from '../../../src/host/preferences.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

describe('openPreferences', () => {
  it('不给子页时打开首选项', async () => {
    const host = installFakeHost();
    host.answer('misc.showPreferences', { success: true });
    expect(await openPreferences(undefined, host.fb)).toBe(true);
    expect(host.callsTo('misc.showPreferences')).toHaveLength(1);
    expect(host.callsTo('menu.runMainMenuCommand')).toEqual([]);
  });

  it('给了子页时只执行那一页的菜单命令', async () => {
    const host = installFakeHost();
    expect(await openPreferences('dsp', host.fb)).toBe(true);
    expect(await openPreferences('output', host.fb)).toBe(true);
    expect(host.callsTo('menu.runMainMenuCommand')).toEqual([
      {
        command: '{2D527421-1DA6-4A3B-AE93-ED7847D314CD}',
        subGuid: '{EC9D5746-CEDE-454E-84C4-A7ADA1C77F9A}',
      },
      {
        command: '{5ECFCDC7-60CD-47D7-B544-531E60AB254F}',
        subGuid: '{05A4AFB8-8A35-4B28-9C3A-9ED410FECF2E}',
      },
    ]);
    expect(host.callsTo('misc.showPreferences')).toEqual([]);
  });

  it('子页打不开时改开首选项，两者都失败才为假', async () => {
    const host = installFakeHost();
    host.answer('menu.runMainMenuCommand', hostFailure('NOT_FOUND'));
    host.answer('misc.showPreferences', { success: true });
    expect(await openPreferences('dsp', host.fb)).toBe(true);
    host.answer('misc.showPreferences', hostFailure('OPERATION_FAILED'));
    expect(await openPreferences('dsp', host.fb)).toBe(false);
  });
});
