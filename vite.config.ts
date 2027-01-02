import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import metadata from './package.json' with { type: 'json' };
import { versionRef } from './src/boot/loader.ts';
import { changelogJson, parseChangelogSource } from './src/update/changelogSource.ts';
import { readPicture } from './scripts/release/changelog-images.mjs';

const VERSION = metadata.version;
if (!versionRef({ v: VERSION, dir: VERSION })) throw new Error('版本号必须为稳定版 SemVer');
const FRONTEND_DIR = `dist/fe/${VERSION}`;

const DEV_BACKEND_DIR = resolve('backend');
/** 后端直接引用的共享源码。修改这些文件后也须重启后端，否则以源码运行的后端仍使用旧协议 */
const DEV_BACKEND_SOURCES = [
  resolve('src/server/backendProtocol.ts'),
  resolve('src/server/libraryMirrorProtocol.ts'),
  resolve('src/server/libraryStatsProtocol.ts'),
  resolve('src/server/musicProtocol.ts'),
  resolve('src/server/ncmComponent.ts'),
  resolve('src/server/pluginProtocol.ts'),
  resolve('src/update/contract.ts'),
  resolve('src/update/loaderContract.ts'),
  resolve('src/update/pluginRelease.ts'),
  resolve('src/update/rootTrust.ts'),
  resolve('src/update/zipArchive.ts'),
];

/** 源码直跑的后端从这里加载构建好的来源包（`<包名>/index.cjs` 与包说明），包重建后也须重启后端 */
const DEV_BACKEND_PACKAGES = resolve('release/sources');
/** 只计入各包的入口与包说明；依赖目录体积大，不计入，只换依赖时要手动重启后端 */
const PACKAGE_FILES = ['index.cjs', 'source.json'];
/** 后端源码与构建好的来源包的哈希，页面据此判断已启动的进程是否对应当前源码与包 */
function devBackendHash(): string {
  const digest = createHash('sha256');
  function visit(directory: string, prefix = ''): void {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name),
    );
    for (const entry of entries) {
      // 后端测试不参与运行，修改后不必重启
      if (!prefix && entry.name === 'tests') continue;
      const path = join(directory, entry.name);
      const name = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(path, name);
      else if (entry.isFile()) {
        digest.update(name);
        digest.update(readFileSync(path));
      }
    }
  }
  visit(DEV_BACKEND_DIR);
  for (const source of DEV_BACKEND_SOURCES) {
    digest.update(source);
    digest.update(readFileSync(source));
  }
  if (existsSync(DEV_BACKEND_PACKAGES))
    for (const name of readdirSync(DEV_BACKEND_PACKAGES).sort())
      for (const file of PACKAGE_FILES) {
        const path = join(DEV_BACKEND_PACKAGES, name, file);
        if (!existsSync(path)) continue;
        digest.update(`${name}/${file}`);
        digest.update(readFileSync(path));
      }
  return digest.digest('hex').slice(0, 16);
}

/**
 * 开发服务器把仓库根目录与后端源码哈希写入页面，后端源码变化时通知页面重启后端。
 * 页面自行经宿主启动后端，这里不操作进程。生产构建不包含这两条 meta
 */
function devBackendWatch(): Plugin {
  let hash = devBackendHash();
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    name: 'theme-dev-backend',
    apply: 'serve',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { name: 'dev-backend-source', content: resolve('.') },
        injectTo: 'head',
      },
      {
        tag: 'meta',
        attrs: { name: 'dev-backend-build', content: hash },
        injectTo: 'head',
      },
    ],
    configureServer(server) {
      // 关闭 HMR 的运行方式不需要这些通知，也不应再向监听列表添加文件
      if (server.config.server.hmr === false) return;
      const inside = (file: string) => {
        const path = resolve(file);
        if (path === `${DEV_BACKEND_DIR}\\tests` || path.startsWith(`${DEV_BACKEND_DIR}\\tests\\`))
          return false;
        return (
          DEV_BACKEND_SOURCES.includes(path) ||
          path === DEV_BACKEND_DIR ||
          path.startsWith(`${DEV_BACKEND_DIR}\\`) ||
          (dirname(dirname(path)) === DEV_BACKEND_PACKAGES &&
            PACKAGE_FILES.includes(basename(path)))
        );
      };
      server.watcher.add([DEV_BACKEND_DIR, ...DEV_BACKEND_SOURCES, DEV_BACKEND_PACKAGES]);
      server.watcher.on('all', (_event, file) => {
        if (!inside(file)) return;
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          const next = devBackendHash();
          if (next === hash) return;
          hash = next;
          server.ws.send({ type: 'custom', event: 'dev-backend:changed', data: { hash: next } });
        }, 200);
      });
      server.httpServer?.once('close', () => {
        if (timer) clearTimeout(timer);
      });
    },
  };
}

// AMLL 未使用的背景层会保留 Pixi，Material 的顶层配色方案实例也会保留未使用的算法。
// 这几类模块没有需要单独执行的初始化，因此主线程与 Worker 都只保留实际使用的导出。CSS 仍视为有副作用
const TREE_SHAKE = {
  moduleSideEffects: (id: string) =>
    id.endsWith('.css') ||
    !/[\\/](@pixi|@applemusic-like-lyrics[\\/]core|@material[\\/]material-color-utilities)[\\/]/.test(
      id,
    ),
};

const DRACO_DEFAULT_URL =
  /new URL\(\s*'\.\.\/libs\/draco\/[^']+',\s*import\.meta\.url\s*\)\.toString\(\)/g;

/**
 * 构建时把 three 的 DRACOLoader 里 5 个缺省解码器地址换成空串，Vite 因此不再把这些文件复制进产物。
 * CD 盒经 `setDecoderPath` 从 `public/jewel-case/draco/` 取解码器（`immersive/jewel-case/caseModel.ts` 的
 * `loadCaseModel`），不读取缺省地址。DRACOLoader 改了写法、一处也找不到时构建失败，不会静默带回这些文件
 */
function dropDracoDefaults(): Plugin {
  return {
    name: 'theme-drop-draco-defaults',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      if (!/[\\/]three[\\/]examples[\\/]jsm[\\/]loaders[\\/]DRACOLoader\.js$/.test(id)) return;
      const stripped = code.replace(DRACO_DEFAULT_URL, "''");
      if (stripped === code)
        throw new Error('DRACOLoader 的缺省解码器地址改了写法，须同步修改 dropDracoDefaults');
      return stripped;
    },
  };
}

/** 最后生成安装标记。发行清单的哈希在打包发行物时提供，普通构建不伪造发行身份 */
function writeInstallation(): void {
  const root = resolve(FRONTEND_DIR);
  copyFileSync(resolve('dist/index.html'), join(root, 'loader.html'));
  // 源码改写自第三方项目的部分，其版权与许可声明随编译产物一并分发
  copyFileSync(resolve('THIRD_PARTY_NOTICES.md'), join(root, 'THIRD_PARTY_NOTICES.md'));
  // 更新日志也计入安装哈希，须先写出。只收录截至本版的条目
  const changelog = parseChangelogSource(
    readFileSync(resolve('CHANGELOG.md'), 'utf8'),
    (path) => readPicture(path).picture,
  );
  writeFileSync(join(root, 'changelog.json'), changelogJson(changelog, VERSION));
  const files: Record<string, string> = {};
  function visit(relative = ''): void {
    for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile())
        files[path] = createHash('sha256')
          .update(readFileSync(join(root, path)))
          .digest('hex');
    }
  }
  visit();
  const releaseSha256 = process.env.THEME_RELEASE_SHA256;
  if (releaseSha256 !== undefined && !/^[0-9a-f]{64}$/.test(releaseSha256))
    throw new Error('发行清单哈希无效');
  writeFileSync(
    join(root, 'installed.json'),
    JSON.stringify({
      schema: 1,
      version: VERSION,
      files,
      ...(releaseSha256 ? { releaseSha256 } : {}),
    }) + '\n',
  );
  writeFileSync(
    resolve('dist/current.json'),
    JSON.stringify({ schema: 1, frontend: { version: { v: VERSION, dir: VERSION } } }) + '\n',
  );
}

/**
 * 构建完成后把前端与后端安装到宿主的模板目录，布局与在线安装相同。目录取自环境变量或 .env.local 中的 THEME_INSTALL_DIR，
 * 未设置时不执行。安装失败只输出警告，构建不会因此失败。安装在子进程中运行，不与本次构建共用进程内的 Vite
 */
function installToTemplate(): Plugin {
  let target: string | undefined;
  return {
    name: 'theme-install-template',
    apply: 'build',
    configResolved(config) {
      target =
        process.env.THEME_INSTALL_DIR ||
        loadEnv(config.mode, config.root, 'THEME_').THEME_INSTALL_DIR ||
        undefined;
    },
    closeBundle() {
      if (!target) return;
      const run = spawnSync(
        process.execPath,
        [resolve('scripts/release/install-template.mjs'), target],
        { stdio: 'inherit' },
      );
      if (run.status !== 0) console.warn(`装进模板目录失败：${target}`);
    },
  };
}

export default defineConfig({
  // 宿主从本地目录加载页面，资源路径必须是相对路径
  base: './',
  plugins: [
    dropDracoDefaults(),
    react(),
    devBackendWatch(),
    { name: 'theme-installation', apply: 'build', writeBundle: writeInstallation },
    installToTemplate(),
  ],
  // Fluent 的 react-tabster 与它依赖的 tabster 各带一份 keyborg（2.x 与 3.x）。两份共用 window 上的
  // 同一张实例表，却各自从 k1 开始编号，编号冲突时会互相注销，键盘导航的焦点判断随之失效。因此只打包一份
  resolve: { dedupe: ['keyborg'] },
  // 只有后台线程引用，开发服务器启动时扫描不到；到用时才转换会让页面整页重载
  optimizeDeps: { include: ['am-automix'] },
  // 端口固定：宿主的开发服务器地址按此端口填写。strictPort 使端口被占用时直接失败，不静默更换端口
  server: {
    port: 5190,
    strictPort: true,
    // 来源包自带的程序不监听：重建时文件被占用，监听它会报 EBUSY，开发服务器随之退出
    watch: { ignored: ['**/release/{apps,toolchains}/**', '**/release/sources/*/app/**'] },
  },
  worker: { rolldownOptions: { treeshake: TREE_SHAKE } },
  build: {
    outDir: FRONTEND_DIR,
    // 打进产物的 npm 包，其版权与许可文本随产物一并分发
    license: { fileName: 'THIRD_PARTY_LICENSES.md' },
    // 桌面歌词弹窗是第二个页面，与主页面位于同一个版本目录，主窗口按自身地址定位它
    rolldownOptions: {
      input: { main: resolve('index.html'), desktopLyrics: resolve('desktop-lyrics.html') },
      treeshake: TREE_SHAKE,
    },
  },
});
