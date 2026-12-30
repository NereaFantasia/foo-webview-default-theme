// CNB 的发行版接口、公开下载与分发仓库的根清单推送。附件一律永久保留（ttl 为 0）、不覆盖同名附件：发出去的附件不再改，
// 正在下载或回滚的客户端还要用旧版本的附件。令牌只放在请求头里，不写进日志。

import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import { sha256 } from './artifacts.mjs';
import { STABLE } from './targets.mjs';

const API = 'https://api.cnb.cool';
export const REPO = 'foo-ui-webview2/default-theme';
export const REMOTE = `https://cnb.cool/${REPO}.git`;
/** 分发仓库提交的作者，放在 git 子命令前 */
export const AUTHOR = [
  '-c',
  'user.name=NereaFantasia',
  '-c',
  'user.email=52458173+NereaFantasia@users.noreply.github.com',
];

/**
 * @typedef {{ id: string, tag_name: string, prerelease?: boolean, assets?: { name: string, size: number }[] }} CnbRelease
 * @typedef {(input: string, init?: RequestInit) => Promise<Response>} Fetch
 */

/** @param {Response} response @param {string} what */
async function failure(response, what) {
  const text = await response.text().catch(() => '');
  return new Error(`${what}失败：HTTP ${response.status} ${text.slice(0, 300)}`);
}

/**
 * 接口文档只说确认地址取自 verify_url，没写它是完整网址、带仓库名的路径，还是仓库下的路径；三种都按
 * 接口域名补全。
 * @param {string} repo @param {string} verifyUrl
 */
export function confirmationUrl(repo, verifyUrl) {
  if (/^https?:\/\//.test(verifyUrl)) return verifyUrl;
  const path = verifyUrl.startsWith('/') ? verifyUrl : `/${verifyUrl}`;
  return path.startsWith(`/${repo}/`) ? `${API}${path}` : `${API}/${repo}${path}`;
}

/** @param {{ token: string, repo: string, fetch?: Fetch }} options */
export function cnbClient({ token, repo, fetch = globalThis.fetch }) {
  /** @param {string} method @param {string} path @param {unknown} [body] */
  function api(method, path, body) {
    return fetch(path.startsWith('http') ? path : `${API}/${repo}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  return {
    /** 没有这个标签的发行版时答 null。 @param {string} tag @returns {Promise<CnbRelease | null>} */
    async releaseByTag(tag) {
      const response = await api('GET', `/-/releases/tags/${encodeURIComponent(tag)}`);
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response, '查询发行版');
      return response.json();
    },
    /**
     * 标签不存在时由 CNB 按 main 的最新提交创建。
     * @param {{ tag: string, body: string, prerelease?: boolean, latest?: boolean }} input
     * @returns {Promise<CnbRelease>}
     */
    async createRelease({ tag, body, prerelease = false, latest = !prerelease }) {
      const response = await api('POST', '/-/releases', {
        tag_name: tag,
        name: tag,
        body,
        target_commitish: 'main',
        draft: false,
        prerelease,
        make_latest: latest ? 'true' : 'false',
      });
      if (response.status !== 201) throw await failure(response, '创建发行版');
      return response.json();
    },
    /**
     * 先取预签名的上传地址，把文件 PUT 上去，再确认；确认之后附件才挂到发行版上。
     * @param {string} releaseId @param {string} name @param {Uint8Array} bytes
     */
    async uploadAsset(releaseId, name, bytes) {
      const target = await api(
        'POST',
        `/-/releases/${encodeURIComponent(releaseId)}/asset-upload-url`,
        {
          asset_name: name,
          size: bytes.length,
          overwrite: false,
          ttl: 0,
        },
      );
      if (target.status !== 201) throw await failure(target, `申请上传 ${name} `);
      /** @type {{ upload_url: string, verify_url: string }} */
      const { upload_url: uploadUrl, verify_url: verifyUrl } = await target.json();
      const put = await fetch(uploadUrl, { method: 'PUT', body: new Uint8Array(bytes) });
      if (!put.ok) throw await failure(put, `上传 ${name} `);
      const verify = new URL(confirmationUrl(repo, verifyUrl));
      verify.searchParams.set('ttl', '0');
      const confirmed = await api('POST', verify.href);
      if (!confirmed.ok) throw await failure(confirmed, `确认 ${name} `);
    },
  };
}

/** 匿名下载并跟随跳转；只有 404 答 null，其余非 200 应答中止发布。 @param {string} url @param {Fetch} [fetch] */
export async function downloadPublic(url, fetch = globalThis.fetch) {
  const response = await fetch(url, {
    redirect: 'follow',
    headers: { 'Cache-Control': 'no-cache' },
  });
  if (response.status === 404) return null;
  if (response.status !== 200) throw await failure(response, '匿名下载');
  return new Uint8Array(await response.arrayBuffer());
}

/**
 * 比对发行版上已有的附件与本地的分发物：同名同大小的算已上传（之后再按公开下载的哈希核对），
 * 同名而大小不同的是冲突，附件发出去就不能改，整个发布停下。
 * @param {readonly { name: string, size: number }[]} existing
 * @param {readonly import('./artifacts.mjs').Asset[]} local
 */
export function planAssets(existing, local) {
  const upload = [];
  const conflicts = [];
  for (const item of local) {
    const found = existing.find((asset) => asset.name === item.name);
    if (!found) upload.push(item);
    else if (found.size !== item.bytes.length) conflicts.push(item.name);
  }
  return { upload, conflicts };
}

/**
 * 公开下载回来的字节与本地一致才算发布成功；CDN 刚上传时可能短暂取不到，按间隔重试几次。
 * @param {string} url @param {string} expected @param {{ fetch?: Fetch, attempts?: number, delay?: number }} [options]
 */
export async function confirmPublic(url, expected, { fetch, attempts = 6, delay = 5000 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const bytes = await downloadPublic(url, fetch);
    if (bytes && sha256(bytes) === expected) return true;
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, delay));
  }
  return false;
}

/**
 * 分发仓库本地克隆上的 git。auth 时令牌经环境变量放进请求头，不出现在命令行里
 * @param {string} token
 */
export function cnbGit(token) {
  /** @param {string[]} args @param {{ cwd?: string, auth?: boolean }} [options] */
  return function git(args, { cwd, auth = false } = {}) {
    const env = { ...process.env };
    if (auth)
      Object.assign(env, {
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: 'http.extraHeader',
        GIT_CONFIG_VALUE_0: `Authorization: Basic ${Buffer.from(`cnb:${token}`).toString('base64')}`,
      });
    const result = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 120_000 });
    if (result.status !== 0)
      throw new Error(
        `git ${args[0]} 失败：${(result.stderr || result.stdout).trim().slice(0, 400)}`,
      );
    return result.stdout.trim();
  };
}

/**
 * 把本地克隆对齐到线上的分支，克隆不存在时先克隆。远端不是分发仓库或有未提交的改动时停下
 * @param {ReturnType<typeof cnbGit>} git @param {string} checkout
 * @param {boolean} published 线上是否已有这个分支。没有时，main 以外的分支从空目录开始
 */
export function syncCheckout(git, checkout, published, branch = STABLE.branch) {
  if (!existsSync(join(checkout, '.git'))) git(['clone', REMOTE, checkout]);
  if (git(['remote', 'get-url', 'origin'], { cwd: checkout }) !== REMOTE)
    throw new Error('--checkout 指向的不是 CNB 分发仓库');
  if (git(['status', '--porcelain'], { cwd: checkout }))
    throw new Error('CNB 仓库的本地克隆有未提交的改动');
  if (published) {
    git(['fetch', 'origin', branch], { cwd: checkout });
    git(['checkout', '-B', branch, `origin/${branch}`], { cwd: checkout });
  } else if (branch === STABLE.branch) {
    git(['checkout', '-B', branch], { cwd: checkout });
  } else {
    git(['switch', '--orphan', branch], { cwd: checkout });
  }
}

/**
 * 推送前核对线上根清单：线上清单须通过这个渠道的公钥验签，新序号须正好比它大 1。
 * 线上还没有根清单时，新序号须为 1
 * @param {number} serial 要推送的根清单序号
 * @returns {Promise<Uint8Array | null>} 线上根清单的字节，线上还没有时为 null
 */
export async function checkLiveSerial(serial, target = STABLE) {
  const bytes = await downloadPublic(target.rootUrl);
  if (!bytes) {
    if (serial !== 1) throw new Error('线上还没有根清单，第一份的序号应为 1');
    return null;
  }
  const live = await acceptRoot(INITIAL_TRUST, new TextDecoder().decode(bytes), target.keys);
  if (live.kind !== 'accepted') throw new Error(`线上根清单没有通过验签：${live.kind}`);
  if (serial !== live.payload.serial + 1)
    throw new Error(
      `新根清单的序号应为线上 ${live.payload.serial} 加一，要以线上的根清单为底稿重新生成`,
    );
  return bytes;
}

/**
 * 提交并推送根清单，再匿名轮询公开地址，读到同样的字节才算生效
 * @param {ReturnType<typeof cnbGit>} git @param {string} checkout 已对齐线上分支的本地克隆
 * @param {string} manifest @param {string} message 提交说明
 * @param {(message: string) => void} step
 */
export async function pushRoot(git, checkout, manifest, message, step, target = STABLE) {
  writeFileSync(join(checkout, 'manifest.json'), manifest);
  git(['add', 'manifest.json'], { cwd: checkout });
  git([...AUTHOR, 'commit', '-m', message], { cwd: checkout });
  git(['push', 'origin', target.branch], { cwd: checkout, auth: true });
  step('已推送根清单');
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const live = await downloadPublic(target.rootUrl);
    if (live && sha256(live) === sha256(Buffer.from(manifest, 'utf8'))) {
      step('线上根清单已更新');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
  throw new Error('根清单已推送，但一分钟内线上还读不到新内容；稍后用浏览器打开根清单地址再确认');
}
