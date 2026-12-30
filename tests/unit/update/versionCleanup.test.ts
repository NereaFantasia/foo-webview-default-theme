import { describe, expect, it } from 'vitest';
import { TEMPLATE_DIRECTORY, installTemplateHost } from '../../fixtures/templateHost.ts';
import { templateFiles } from '../../../src/update/templateFiles.ts';
import { cleanComponents, cleanVersions } from '../../../src/update/versionCleanup.ts';

const RUNNING = { v: '0.3.0', dir: '0.3.0_cccccc' };
const pointer = (frontend: Record<string, unknown>) => JSON.stringify({ schema: 1, frontend });

function version(dir: string): Record<string, string> {
  return { [`fe/${dir}/index.html`]: '<!doctype html>', [`fe/${dir}/installed.json`]: '{}' };
}
function setup(files: Record<string, string>) {
  const env = installTemplateHost({
    ...version('0.1.0'),
    ...version('0.2.0_aaaaaa'),
    ...version('0.2.0_bbbbbb'),
    ...version('0.3.0_cccccc'),
    ...version('0.4.0_dddddd'),
    'fe/0.5.0_eeeeee/index.html': '没写完的安装',
    'fe/notes/readme.txt': '用户自己放的',
    ...files,
  });
  return {
    env,
    clean: (extra: readonly string[] = []) =>
      cleanVersions(templateFiles(env.file, TEMPLATE_DIRECTORY), env.host.fb, RUNNING, extra),
  };
}

describe('cleanVersions', () => {
  it('保留指针、last-good 与在用的目录，其余先删安装标记再整个删掉', async () => {
    const { env, clean } = setup({
      'current.json': pointer({ version: RUNNING, pending: { v: '0.4.0', dir: '0.4.0_dddddd' } }),
      'last-good.json': pointer({ version: { v: '0.2.0', dir: '0.2.0_aaaaaa' } }),
    });
    expect(await clean()).toEqual(['0.1.0', '0.2.0_bbbbbb', '0.5.0_eeeeee']);
    const deletes = env.host.callsTo('file.delete').map((params) => String(params['path']));
    expect(deletes).toContain(`${TEMPLATE_DIRECTORY}\\fe\\0.1.0\\installed.json`);
    expect(env.host.callsTo('file.delete').every((params) => params['moveToTrash'] === false)).toBe(
      true,
    );
    expect(env.host.callsTo('file.deleteAsync')).toEqual([
      {
        paths: ['0.1.0', '0.2.0_bbbbbb', '0.5.0_eeeeee'].map(
          (dir) => `${TEMPLATE_DIRECTORY}\\fe\\${dir}`,
        ),
        moveToTrash: false,
      },
    ]);
    expect(env.files.has('fe/0.2.0_aaaaaa/installed.json')).toBe(true);
    expect(env.files.has('fe/0.4.0_dddddd/installed.json')).toBe(true);
    expect(env.files.has('fe/notes/readme.txt')).toBe(true);
  });

  it('用每日构建时另留最新的一份完整的正式版', async () => {
    const nightly = { v: '0.4.2026123002', dir: '0.4.2026123002_nnnnnn' };
    const older = { v: '0.4.2026123001', dir: '0.4.2026123001_mmmmmm' };
    const complete = (v: string, identity = 'a') =>
      JSON.stringify({
        schema: 1,
        version: v,
        releaseSha256: identity.repeat(64),
        files: { 'index.html': 'f'.repeat(64) },
      });
    const { env } = setup({
      ...version(nightly.dir),
      ...version(older.dir),
      'fe/0.2.0_aaaaaa/installed.json': complete('0.2.0'),
      'fe/0.3.0_cccccc/installed.json': complete('0.3.0'),
      'current.json': pointer({ version: nightly, previous: older }),
    });
    const files = templateFiles(env.file, TEMPLATE_DIRECTORY);
    const doomed = await cleanVersions(files, env.host.fb, nightly);
    expect(doomed).toContain('0.2.0_aaaaaa');
    expect(doomed).not.toContain('0.3.0_cccccc');
    // 启动失败过的不留，改留下一份能用的
    env.write('fe/0.2.0_aaaaaa/installed.json', complete('0.2.0', 'a'));
    env.write('fe/0.3.0_cccccc/installed.json', complete('0.3.0', 'c'));
    const releases = [{ v: '0.3.0', releaseSha256: 'c'.repeat(64) }];
    env.write('state/failed-releases.json', JSON.stringify({ schema: 1, releases }));
    const again = await cleanVersions(files, env.host.fb, nightly);
    expect(again).toContain('0.3.0_cccccc');
    expect(again).not.toContain('0.2.0_aaaaaa');
    expect(await cleanVersions(files, env.host.fb, RUNNING)).toEqual(
      expect.not.arrayContaining([RUNNING.dir]),
    );
  });

  it('安装标记删不掉时整个目录跳过', async () => {
    const { env, clean } = setup({ 'current.json': pointer({ version: RUNNING }) });
    env.failDeletes.add('fe/0.1.0/installed.json');
    expect(await clean()).not.toContain('0.1.0');
    expect(env.files.has('fe/0.1.0/index.html')).toBe(true);
  });

  it('清理过程中停止时不再删除下一个标记，也不提交后台删除', async () => {
    const { env } = setup({ 'current.json': pointer({ version: RUNNING }) });
    await expect(
      cleanVersions(templateFiles(env.file, TEMPLATE_DIRECTORY), env.host.fb, RUNNING, [], () => {
        if (!env.files.has('fe/0.1.0/installed.json')) throw new Error('停止清理');
      }),
    ).rejects.toThrow('停止清理');
    expect(env.files.has('fe/0.1.0/index.html')).toBe(true);
    expect(env.files.has('fe/0.2.0_aaaaaa/installed.json')).toBe(true);
    expect(env.host.callsTo('file.deleteAsync')).toEqual([]);
  });

  it('两份指针都读不出时不删版本目录，临时文件与旧标记照删', async () => {
    const { env, clean } = setup({
      'current.json': '{坏的',
      '.~1234-1.tmp': 'x',
      'state/.~1234-2.tmp': 'x',
      'state/runtime-check-11111111-1111-4111-8111-111111111111.json': '{}',
      'state/sessions/old.json': '{}',
    });
    expect(await clean(['state/sessions/old.json'])).toEqual([]);
    expect(env.files.has('fe/0.1.0/installed.json')).toBe(true);
    expect(env.files.has('.~1234-1.tmp')).toBe(false);
    expect(env.files.has('state/.~1234-2.tmp')).toBe(false);
    expect([...env.files.keys()].some((path) => path.includes('runtime-check'))).toBe(false);
    expect(env.files.has('state/sessions/old.json')).toBe(false);
    expect(env.host.callsTo('file.deleteAsync')).toEqual([]);
  });
});

/** 前端目录连同它的后端描述；`id` 决定后端包的哈希 */
function frontend(dir: string, id: string): Record<string, string> {
  const v = dir.split('_')[0] ?? '';
  const file = (name: string, hash: string) => ({
    url: `https://example.com/${v}/${name}`,
    size: 1,
    sha256: hash.repeat(64),
  });
  return {
    [`fe/${dir}/backend.json`]: JSON.stringify({
      format: 1,
      version: v,
      protocol: 1,
      backend: file('be.zip', id),
      runtime: file('runtime.json', 'f'),
    }),
  };
}
function backend(dir: string, id: string, runtime: string): Record<string, string> {
  return {
    [`be/${dir}/server.cjs`]: '后端',
    [`be/${dir}/installed.json`]: JSON.stringify({
      bundleSha256: id.repeat(64),
      runtime: { directory: `rt/${runtime}` },
    }),
  };
}
function runtime(dir: string): Record<string, string> {
  return {
    [`rt/${dir}/node.exe`]: 'node',
    [`rt/${dir}/installed.json`]: '{}',
    [`rt/${dir}/.parts/part000`]: '分块',
  };
}
const OLD_NODE = 'node-24.22.1-x64_aaaaaa';
const NODE = 'node-24.24.0-x64_bbbbbb';
const PLUGIN = `plugin-${'1'.repeat(16)}`;
const OLD_PLUGIN = `plugin-${'2'.repeat(16)}`;

describe('cleanComponents', () => {
  const FILES = {
    ...frontend('0.3.0_cccccc', '3'),
    ...frontend('0.2.0_aaaaaa', '2'),
    ...backend('0.3.0_333333', '3', NODE),
    ...backend('0.2.0_222222', '2', NODE),
    ...backend('0.1.0_111111', '1', OLD_NODE),
    'be/0.3.0_444444/server.cjs': '没写完的安装',
    'be/notes/readme.txt': '用户自己放的',
    ...runtime(OLD_NODE),
    ...runtime(NODE),
    [`state/${PLUGIN}/foo_ui_webview2.dll`]: '新组件',
    [`state/${OLD_PLUGIN}/foo_ui_webview2.dll`]: '旧组件',
    'state/ncm/login.json': '{}',
    'current.json': pointer({ version: RUNNING, previous: { v: '0.2.0', dir: '0.2.0_aaaaaa' } }),
  };
  function components(files: Record<string, string>) {
    const env = installTemplateHost(files);
    return {
      env,
      clean: () =>
        cleanComponents(templateFiles(env.file, TEMPLATE_DIRECTORY), env.host.fb, RUNNING, [
          PLUGIN,
        ]),
      has: (path: string) => [...env.files.keys()].some((key) => key.startsWith(`${path}/`)),
    };
  }

  it('留下各前端对应的后端与所用运行时，删掉其余的与装好后不用的分块', async () => {
    const { env, clean, has } = components(FILES);
    await clean();
    expect(env.removedAsync).toEqual([
      `state/${OLD_PLUGIN}`,
      'be/0.1.0_111111',
      'be/0.3.0_444444',
      `rt/${OLD_NODE}`,
      `rt/${NODE}/.parts`,
    ]);
    for (const path of ['be/0.3.0_333333', 'be/0.2.0_222222', 'be/notes', `state/${PLUGIN}`])
      expect(has(path)).toBe(true);
    expect(env.files.has(`rt/${NODE}/node.exe`)).toBe(true);
    expect(env.files.has('state/ncm/login.json')).toBe(true);
  });

  it('上一版还用旧运行时的时候留着旧运行时', async () => {
    const { clean, has } = components({ ...FILES, ...backend('0.2.0_222222', '2', OLD_NODE) });
    await clean();
    expect(has(`rt/${OLD_NODE}`)).toBe(true);
    expect(has('be/0.1.0_111111')).toBe(false);
  });

  it.each([
    ['待生效版本的后端还没装好', { pending: { v: '0.4.0', dir: '0.4.0_dddddd' } }],
    ['正在用的版本找不到后端', {}],
  ])('%s时不删后端与运行时，安装包照删', async (_, extra) => {
    const files: Record<string, string> = {
      ...FILES,
      ...frontend('0.4.0_dddddd', '4'),
      'current.json': pointer({ version: RUNNING, ...extra }),
    };
    if (!('pending' in extra)) delete files['be/0.3.0_333333/installed.json'];
    const { env, clean } = components(files);
    await clean();
    expect(env.removedAsync).toEqual([`state/${OLD_PLUGIN}`]);
    expect(env.files.has(`rt/${OLD_NODE}/installed.json`)).toBe(true);
  });

  it.each(['current.json', 'be/0.3.0_333333/installed.json'])(
    '%s 读不出时停下，不当作没有',
    async (path) => {
      const { env, clean } = components(FILES);
      env.failReads.add(path);
      await expect(clean()).rejects.toThrow();
      expect(env.host.callsTo('file.delete')).toEqual([]);
      expect(env.removedAsync).toEqual([]);
    },
  );
});
