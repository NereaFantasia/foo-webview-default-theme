// 将本地构建的发行分发物发布至 CNB 分发仓库
//
// 契约说明：
// 1. 发布管道：按顺序执行工件校验、旧版本升级路径推算、线上根清单版本对比、基础文件同步、创建 Release、
//    上传工件附件与更新内容的图片、匿名回读校验哈希，最后推送并轮询生效根清单
// 2. 失败停机：任一阶段校验异常立即中止，保持已有远端状态不可变，不执行破坏性覆盖
//
// 用法：node scripts/release/publish-cnb.mjs --dir <输出目录>/v<版本> --checkout <CNB 仓库的本地克隆目录>
//   [--dry-run] [--probe probe-<标识>] [--plugin] [--nightly]
// --plugin 时 --dir 指向 build-plugin 生成的 plugin-<版本>-win-<架构> 目录，按插件发行核对后发布
// --nightly 发布每日构建：标为预发布，清单推到 nightly 分支，不动 main 分支
// 令牌从环境变量 CNB_TOKEN 读，不写进命令行；--dry-run 只做核对与只读查询，不写入 CNB
// --probe 使用独立的预发布标签，匿名核对附件后结束，不推根清单，也不设为最新发行版

import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { verifyArtifacts } from './artifacts.mjs';
import { IMAGES_TAG } from './changelog-images.mjs';
import {
  AUTHOR,
  REMOTE,
  REPO,
  checkLiveSerial,
  cnbClient,
  cnbGit,
  confirmPublic,
  planAssets,
  pushRoot,
  syncCheckout,
} from './cnb.mjs';
import { DOWNLOAD_BASE } from './manifests.mjs';
import { NIGHTLY, STABLE } from './targets.mjs';
import { verifyPublishedRuntime } from './runtime-verify.mjs';
import { verifyPublishedComponent } from './component-artifacts.mjs';
import { verifyPluginArtifacts } from './plugin-artifacts.mjs';
import { checkUpgradePaths } from './upgrade-paths.mjs';

const README = readFileSync(new URL('./cnb-readme.md', import.meta.url), 'utf8');

async function publish() {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      checkout: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      probe: { type: 'string' },
      plugin: { type: 'boolean', default: false },
      nightly: { type: 'boolean', default: false },
    },
  });
  if (!values.dir || !values.checkout) throw new Error('需要 --dir 与 --checkout');
  if (values.nightly && (values.plugin || values.probe !== undefined))
    throw new Error('--nightly 不能与 --plugin、--probe 同用');
  const target = values.nightly ? NIGHTLY : STABLE;
  const dryRun = values['dry-run'];
  const checkout = values.checkout;
  const token = process.env.CNB_TOKEN ?? '';
  if (values.probe !== undefined && !/^probe-[a-z0-9][a-z0-9-]{0,63}$/.test(values.probe))
    throw new Error('探测标签须为 probe- 开头的小写字母、数字和连字符');
  if (!dryRun && !token) throw new Error('缺少环境变量 CNB_TOKEN');

  const git = cnbGit(token);
  /** @param {string} message */
  function step(message) {
    console.log(`${dryRun ? '[干跑] ' : ''}${message}`);
  }

  const verified = await (values.plugin
    ? verifyPluginArtifacts(values.dir)
    : verifyArtifacts(values.dir, target.keys));
  const tag = values.probe ?? verified.tag;
  step(`分发物核对通过：${verified.tag}，根清单序号 ${verified.serial}`);
  if (verified.runtime) {
    await verifyPublishedRuntime(verified.runtime);
    step('公共运行时及全部附件匿名核对通过');
  }
  if ('components' in verified && verified.components) {
    for (const component of Object.values(verified.components))
      await verifyPublishedComponent(component);
    step(`组件附件匿名核对通过：${Object.keys(verified.components).join('、')}`);
  }

  if (values.probe) {
    step(`探测发行版 ${tag}：核对附件后结束，不更新根清单`);
  } else {
    if (!values.nightly)
      await checkUpgradePaths(verified.manifest, verified.assets, target.keys, step);
    step(
      (await checkLiveSerial(verified.serial, target))
        ? `线上根清单序号 ${verified.serial - 1}`
        : '线上还没有根清单，这是第一次发布',
    );
  }

  const published = git(['ls-remote', '--heads', REMOTE, target.branch]);
  const client = cnbClient({ token, repo: REPO });
  const existing = token ? await client.releaseByTag(tag) : null;
  if (values.probe && existing && !existing.prerelease)
    throw new Error('探测标签已被普通发行版占用，换一个探测标签');
  const plan = planAssets(existing?.assets ?? [], verified.assets);
  if (plan.conflicts.length)
    throw new Error(`发行版上已有同名但大小不同的附件：${plan.conflicts.join('、')}`);
  if (!values.nightly)
    step(
      published
        ? '仓库 main 已有提交，README 与 LICENSE 有变化时先同步'
        : '仓库还是空的，先推 README 与 LICENSE',
    );
  step(existing ? `发行版 ${tag} 已存在` : `新建发行版 ${tag}`);
  step(`要上传的附件：${plan.upload.map((item) => item.name).join('、') || '无'}`);
  const images = values.probe ? [] : (verified.images ?? []);
  const gallery = token && images.length ? await client.releaseByTag(IMAGES_TAG) : null;
  const imagePlan = planAssets(gallery?.assets ?? [], images);
  if (imagePlan.conflicts.length)
    throw new Error(`更新内容的图片同名但大小不同：${imagePlan.conflicts.join('、')}`);
  if (images.length)
    step(`更新内容的图片 ${images.length} 张，要上传 ${imagePlan.upload.length} 张`);
  if (dryRun) return;

  syncCheckout(git, checkout, Boolean(published), target.branch);
  if (!values.nightly) {
    writeFileSync(join(checkout, 'README.md'), README);
    copyFileSync(new URL('../../LICENSE', import.meta.url), join(checkout, 'LICENSE'));
    git(['add', 'README.md', 'LICENSE'], { cwd: checkout });
    if (!published || git(['status', '--porcelain'], { cwd: checkout })) {
      git([...AUTHOR, 'commit', '-m', '说明与许可'], { cwd: checkout });
      git(['push', 'origin', 'main'], { cwd: checkout, auth: true });
      step('已推送 README 与 LICENSE');
    }
  }

  const notes = values.probe
    ? `仅验证附件上传与匿名下载，未进入自动更新渠道。分发物版本：${verified.version}。`
    : Object.entries(verified.notes)
        .map(([locale, text]) => `## ${locale}\n\n${text}`)
        .join('\n\n');
  const release =
    existing ??
    (await client.createRelease({
      tag,
      body: notes,
      prerelease: values.nightly || Boolean(values.probe),
    }));
  for (const item of plan.upload) {
    await client.uploadAsset(release.id, item.name, item.bytes);
    step(`已上传 ${item.name}`);
  }
  if (imagePlan.upload.length) {
    const store =
      gallery ??
      (await client.createRelease({
        tag: IMAGES_TAG,
        body: '主题更新内容里用到的图片，由主题按需下载。',
        latest: false,
      }));
    for (const item of imagePlan.upload)
      await client.uploadAsset(store.id, item.name, item.bytes);
    step(`已上传更新内容的图片 ${imagePlan.upload.length} 张`);
  }
  for (const item of images)
    if (!(await confirmPublic(`${DOWNLOAD_BASE}/${IMAGES_TAG}/${item.name}`, item.sha256)))
      throw new Error(`匿名下载图片 ${item.name} 的内容与本地不符或取不到，根清单不推`);
  /** @type {typeof fetch} */
  const inspectDownload = async (url, options) => {
    const response = await fetch(url, options);
    step(
      JSON.stringify({
        status: response.status,
        redirected: response.redirected,
        origin: response.url ? new URL(response.url).origin : null,
        contentEncoding: response.headers.get('content-encoding'),
        contentType: response.headers.get('content-type'),
        cacheControl: response.headers.get('cache-control'),
      }),
    );
    return response;
  };
  for (const item of verified.assets) {
    const url = `https://cnb.cool/${REPO}/-/releases/download/${tag}/${item.name}`;
    if (!(await confirmPublic(url, item.sha256, values.probe ? { fetch: inspectDownload } : {})))
      throw new Error(`匿名下载 ${item.name} 的内容与本地不符或取不到，根清单不推`);
  }
  step('全部附件匿名下载核对通过');
  if (values.probe) {
    step(`探测发行版 ${tag} 已核对，根清单未修改`);
    return;
  }

  await pushRoot(
    git,
    checkout,
    verified.manifest,
    `根清单：${verified.tag}，序号 ${verified.serial}`,
    step,
    target,
  );
}

await publish();
