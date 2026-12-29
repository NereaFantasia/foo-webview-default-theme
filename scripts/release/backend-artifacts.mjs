import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readComponentPackage } from '../../backend/music/componentInstall.ts';
import { MUSIC_SOURCE_PROTOCOL } from '../../src/server/musicSource.ts';
import { readBackendManifest, readRuntimeManifest } from '../../src/update/backendManifest.ts';
import { buildBackend } from './build-backend.mjs';
import { sha256 } from './artifacts.mjs';
import { downloadUrl, DOWNLOAD_BASE } from './manifests.mjs';
import { zipForRelease } from './zip.mjs';

/**
 * @param {string} version
 * @param {string} runtimePath 已生成的 runtime.json
 * @param {string} buildDirectory
 * @param {readonly string[]} packages 来源包描述 `<包名>.json` 的路径，原名打进后端包，后端从那里读出可下载的包。
 *   要有 ncm 与 lxserver 两份：换包时后端按它们下载新包
 */
export async function backendArtifacts(version, runtimePath, buildDirectory, packages) {
  const runtimeBytes = new Uint8Array(readFileSync(runtimePath));
  const runtime = readRuntimeManifest(new TextDecoder().decode(runtimeBytes));
  if (!runtime) throw new Error('运行时清单无效');
  const descriptors = packages.map((path) => {
    const name = basename(path, '.json');
    const bytes = new Uint8Array(readFileSync(path));
    const component = readComponentPackage(new TextDecoder().decode(bytes), name);
    if (!component) throw new Error(`${name} 组件描述无效`);
    if (component.protocol !== MUSIC_SOURCE_PROTOCOL)
      throw new Error(`${name} 组件描述的协议版本不是 ${MUSIC_SOURCE_PROTOCOL}`);
    return { path: `${name}.json`, bytes };
  });
  const names = descriptors.map((item) => item.path);
  if (!names.includes('ncm.json') || !names.includes('lxserver.json'))
    throw new Error('带后端的发行要登记 ncm 与 lxserver 两份组件描述');
  if (new Set(names).size !== names.length) throw new Error('同一个包的组件描述给了两份');
  await buildBackend(version, buildDirectory);
  const files = [
    ...['server.cjs', 'updater.cjs'].map((path) => ({
      path,
      bytes: new Uint8Array(readFileSync(join(buildDirectory, path))),
    })),
    {
      path: 'LICENSE',
      bytes: new Uint8Array(readFileSync(fileURLToPath(new URL('../../LICENSE', import.meta.url)))),
    },
    ...descriptors,
  ];
  const bytes = await zipForRelease(files);
  const name = `be-${version}.zip`;
  const tag = `rt-node-${runtime.version}-win-${runtime.arch}`;
  const text =
    JSON.stringify(
      {
        format: 1,
        version,
        protocol: 1,
        backend: { url: downloadUrl(version, name), size: bytes.length, sha256: sha256(bytes) },
        runtime: {
          url: `${DOWNLOAD_BASE}/${tag}/runtime.json`,
          size: runtimeBytes.length,
          sha256: sha256(runtimeBytes),
        },
      },
      null,
      2,
    ) + '\n';
  const manifest = readBackendManifest(text, version);
  if (!manifest) throw new Error('后端发行描述无效');
  return { name, bytes, manifest, text };
}
