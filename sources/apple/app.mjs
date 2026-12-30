// 把 wasm/ 编译成 apple.wasm，与同版本 Go 附带的 wasm_exec.js 一起放进包的 app/。
// Go 工具链、模块与编译缓存都放在 release/toolchains/，不使用系统里安装的 Go。
// 只支持在 Windows 上构建；第一次要联网：go.dev 下载工具链，proxy.golang.org 取模块

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GO_VERSION = '1.27.5';
const GO_ARCHIVE = `https://go.dev/dl/go${GO_VERSION}.windows-amd64.zip`;
const GO_SHA256 = 'd32fac0b088b92c35df5c230fd5e8a71f3b68c5196c5c53dd349cbcb989e1847';

const TOOLCHAINS = fileURLToPath(new URL('../../release/toolchains', import.meta.url));
const WASM_SOURCE = fileURLToPath(new URL('wasm', import.meta.url));

/** 实际编进 apple.wasm 的第三方 Go 模块及其许可证；新增依赖时同步核对 */
const LINKED_MODULES = /** @type {const} */ ({
  'github.com/SyngUp/amcore-hiro-go': { file: 'LICENSE-amcore-hiro-go', license: 'AGPL-3.0-only' },
  'github.com/Eyevinn/mp4ff': { file: 'LICENSE-mp4ff', license: 'MIT' },
  'golang.org/x/time': { file: 'LICENSE-golang-x-time', license: 'BSD-3-Clause' },
});

/** @param {string} command @param {string[]} args @param {import('node:child_process').SpawnSyncOptions} [options] */
function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${command} ${args[0]} 失败`);
}

/** 答 Go 的安装目录；没有时下载，核对校验和之后才解压 */
function toolchain() {
  const home = join(TOOLCHAINS, `go${GO_VERSION}`);
  if (existsSync(home)) return join(home, 'go');
  const archive = `${home}.zip`;
  const partial = `${home}.partial`;
  // 用系统自带的 curl 与 tar：PATH 里可能先找到 Git 附带的 tar，它不能解 zip
  const system = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32');
  mkdirSync(TOOLCHAINS, { recursive: true });
  run(join(system, 'curl.exe'), ['-fsSL', '--retry', '2', '-o', archive, GO_ARCHIVE]);
  const actual = createHash('sha256').update(readFileSync(archive)).digest('hex');
  if (actual !== GO_SHA256) throw new Error(`Go ${GO_VERSION} 的校验和不符：${actual}`);
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial);
  run(join(system, 'tar.exe'), ['-xf', archive, '-C', partial]);
  renameSync(partial, home);
  rmSync(archive);
  return join(home, 'go');
}

/** @param {string} home @param {NodeJS.ProcessEnv} [env] */
function goEnv(home, env) {
  return {
    ...process.env,
    GOROOT: home,
    GOPATH: join(TOOLCHAINS, 'gopath'),
    GOCACHE: join(TOOLCHAINS, 'cache'),
    GOENV: 'off',
    GOFLAGS: '-mod=readonly -modcacherw',
    GOTOOLCHAIN: 'local',
    ...env,
  };
}

/** 在 wasm/ 里运行 go 命令，答 Go 的安装目录 @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function runGo(args, env) {
  const home = toolchain();
  run(join(home, 'bin', 'go.exe'), args, { cwd: WASM_SOURCE, env: goEnv(home, env) });
  return home;
}

/** 运行 go 命令并返回标准输出 @param {string} home @param {string[]} args @param {NodeJS.ProcessEnv} [env] */
function queryGo(home, args, env) {
  const result = spawnSync(join(home, 'bin', 'go.exe'), args, {
    cwd: WASM_SOURCE,
    env: goEnv(home, env),
    encoding: 'utf8',
  });
  if (result.status !== 0) throw new Error(`go ${args[0]} 失败：${result.stderr}`);
  return result.stdout;
}

/** 随编译产物写入 Go 运行时与已链接第三方模块的许可证原文及汇总清单 @param {string} home @param {string} app */
function bundleLicenses(home, app) {
  const wasmEnv = { GOOS: 'js', GOARCH: 'wasm' };
  const linked = new Set(
    queryGo(
      home,
      ['list', '-deps', '-f', '{{if .Module}}{{.Module.Path}}\t{{.Module.Dir}}{{end}}', '.'],
      wasmEnv,
    )
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('apple\t')),
  );
  const dirs = new Map(
    [...linked].map((line) => {
      const [modPath, dir] = line.split('\t');
      return [modPath, dir];
    }),
  );
  const unknown = [...dirs.keys()].filter((modPath) => !Object.hasOwn(LINKED_MODULES, modPath));
  if (unknown.length) throw new Error(`存在未登记许可的 Go 依赖：${unknown.join('、')}`);

  cpSync(join(home, 'LICENSE'), join(app, 'LICENSE-go'));
  const licenses = new Set(['AGPL-3.0-only', 'BSD-3-Clause']);
  for (const [modPath, meta] of Object.entries(LINKED_MODULES)) {
    const dir = dirs.get(modPath);
    if (!dir) continue;
    const licenseFile = join(dir, 'LICENSE');
    if (!existsSync(licenseFile)) throw new Error(`找不到 ${modPath} 的 LICENSE 文件：${dir}`);
    cpSync(licenseFile, join(app, meta.file));
    licenses.add(meta.license);
  }
  writeFileSync(
    join(app, 'package.json'),
    `${JSON.stringify({ name: 'apple-wasm', private: true, licenses: [...licenses].sort() }, null, 2)}\n`,
  );
}

/** 编译并答包的 app/ 目录（在 `work` 下） @param {string} work */
export function buildApp(work) {
  const app = join(work, 'app');
  mkdirSync(app);
  const home = runGo(
    // 不写入 Git 提交号：源码相同时产物逐字节相同，才认得出没有改动，也才能与公开的源码对上
    [
      ...['build', '-trimpath', '-buildvcs=false', '-ldflags', '-s -w'],
      ...['-o', join(app, 'apple.wasm'), '.'],
    ],
    { GOOS: 'js', GOARCH: 'wasm' },
  );
  cpSync(join(home, 'lib', 'wasm', 'wasm_exec.js'), join(app, 'wasm_exec.js'));
  bundleLicenses(home, app);
  return app;
}

// 直接运行时把参数交给 go，如 `node sources/apple/app.mjs test .`
if (process.argv[1] === fileURLToPath(import.meta.url)) runGo(process.argv.slice(2));
