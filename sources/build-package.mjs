// 把 sources/<包名>/ 构建成后端能直接加载的目录 release/sources/<包名>/：入口 index.cjs、包说明 source.json，
// 以及包自己的 node_modules。开发服务器从源码拉起后端时加载这里的包，不经下载与安装
//
// 用法：node sources/build-package.mjs <包名> [--app] [--version <版本>] [--out <目录>]
// 包的入口是 sources/<包名>/index.ts，具名导出 start；版本取 sources/<包名>/package.json 的 version，
// 带 --version 时用给的那个。
// 包目录里有 app.mjs 时，它的 `buildApp` 构建的程序放进包的 app/；构建要联网，结果留在 release/apps/<包名>，
// 之后复用，app.mjs 或它编译的源码比结果新、或带 --app 时重建。
// --out 另把包打成发布附件 <包名>-<版本>.zip 与包描述 <包名>.json，写到 <目录>/<包名>-<版本>/：
// 去掉文档、类型声明、源码映射与测试，留下许可

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import { verifyComponentArtifacts } from '../scripts/release/component-artifacts.mjs';
import { COMPONENT_PLATFORMS, packComponent } from '../scripts/release/component-package.mjs';
import { MUSIC_SOURCE_PROTOCOL } from '../src/server/musicSource.ts';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { app: { type: 'boolean' }, version: { type: 'string' }, out: { type: 'string' } },
});
const name = positionals[0] ?? '';
if (!/^[a-z]{2,16}$/.test(name))
  throw new Error(
    '用法：node sources/build-package.mjs <包名> [--app] [--version <版本>] [--out <目录>]',
  );
if (values.out && !COMPONENT_PLATFORMS[name])
  throw new Error(`scripts/release/component-package.mjs 的 COMPONENT_PLATFORMS 里没有 ${name}`);
const root = fileURLToPath(new URL('..', import.meta.url));
const source = join(root, 'sources', name);
const out = join(root, 'release', 'sources', name);
const version =
  values.version ?? JSON.parse(readFileSync(join(source, 'package.json'), 'utf8')).version;
if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version))
  throw new Error(`${name} 的版本要写成 x.y.z`);

/** app.mjs 与它编译的源码最近一次改动的时间，不含包的依赖与 tests/ */
function appChangedAt() {
  const directories = readdirSync(source, { withFileTypes: true }).filter(
    (entry) => entry.isDirectory() && !['node_modules', 'tests'].includes(entry.name),
  );
  const files = directories.flatMap(({ name: directory }) =>
    readdirSync(join(source, directory), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)),
  );
  return Math.max(...[join(source, 'app.mjs'), ...files].map((file) => statSync(file).mtimeMs));
}

/** 包自带程序时取 release/apps/<包名>，没有、过时或带 --app 时重建 @returns {Promise<string | null>} */
async function appOf() {
  const script = join(source, 'app.mjs');
  if (!existsSync(script)) return null;
  const cache = join(root, 'release', 'apps', name);
  if (existsSync(cache) && !values.app && statSync(cache).mtimeMs > appChangedAt()) return cache;
  const work = mkdtempSync(join(tmpdir(), `theme-${name}-app-`));
  try {
    const { buildApp } = await import(pathToFileURL(script).href);
    const built = buildApp(work);
    rmSync(cache, { recursive: true, force: true });
    cpSync(built, cache, { recursive: true });
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  }
  return cache;
}

rmSync(out, { recursive: true, force: true });
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: out,
    emptyOutDir: false,
    target: 'node24',
    minify: false,
    lib: { entry: join(source, 'index.ts'), formats: ['cjs'], fileName: () => 'index.cjs' },
    rolldownOptions: {
      // 内置模块与上游库在运行时从 Node 与包的 node_modules 取；包的源码与它引用的协议打进入口
      external: (id) => !id.startsWith('.') && !id.startsWith('\0') && !isAbsolute(id),
    },
  },
});
if (existsSync(join(source, 'node_modules')))
  cpSync(join(source, 'node_modules'), join(out, 'node_modules'), { recursive: true });
const app = await appOf();
if (app) cpSync(app, join(out, 'app'), { recursive: true });
writeFileSync(
  join(out, 'source.json'),
  `${JSON.stringify({ name, version, protocol: MUSIC_SOURCE_PROTOCOL })}\n`,
);
console.log(`已构建 ${name} ${version}：${out}`);

if (values.out) {
  const tag = `${name}-${version}`;
  const target = join(values.out, tag);
  if (existsSync(target)) throw new Error(`${target} 已存在，附件发出去就不能再改，换个目录`);
  const own = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'));
  const { file, bytes, files, descriptor } = await packComponent(out, name, version, own);
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, file), bytes);
  writeFileSync(join(target, `${name}.json`), `${JSON.stringify(descriptor, null, 2)}\n`);
  verifyComponentArtifacts(target, name);
  console.log(
    JSON.stringify({ tag, files: files.length, size: bytes.length, out: relative(root, target) }),
  );
}
