// 发布前推算：每个旧版本照客户端自己的选版规则一步步更新，能否到达最新版、要重启几次
//
// 主题与组件互相限定版本，旧版本要靠过渡版本交替升级。清单里去掉一个过渡版本，或新组件的兼容名单漏写
// 一个主题，都会让一部分用户再也收不到更新。只查正式版，每日构建的用户可以换回正式版

import { createHash } from 'node:crypto';
import {
  PLUGIN_COMPONENT,
  compareVersions,
  readRootPayload,
  satisfies,
} from '../../src/update/contract.ts';
import { themeFits, verifyPluginRelease } from '../../src/update/pluginRelease.ts';
import { selectRelease } from '../../src/update/releaseSelection.ts';
import { downloadPublic } from './cnb.mjs';

/** @typedef {import('../../src/update/contract.ts').RootPayload} RootPayload */
/** @typedef {import('../../src/update/pluginRelease.ts').PluginRelease} PluginRelease */
/**
 * `steps` 是主题能装就先装主题时经过的各步，每步重启一次；`stuck` 是走不下去的那个组合，都走得到时为 null
 * @typedef {{ theme: string, plugin: string, steps: string[], stuck: string | null }} UpgradePath
 */

/** 引导页不能在线更换，最早的安装停在这一版 */
const LOADER = 1;
/** 没有组件更新器的主题版本 */
const WITHOUT_PLUGIN_UPDATER = ['0.1.0'];
/** 到这一版为止，主题只认组件兼容名单里写明的版本；之后的主题比名单都新时也认 */
const LAST_EXACT_THEME = '0.5.1';
/** 重启多于这个次数时提醒 */
const RESTARTS_TO_REPORT = 2;

/** @param {string} a @param {string} b */
const newer = (a, b) => (compareVersions(a, b) ?? 0) > 0;

/**
 * @param {Pick<RootPayload, 'stable' | 'revoked'>} payload
 * @param {readonly PluginRelease[]} releases 同一种架构的组件发行
 * @returns {UpgradePath[]}
 */
export function upgradePaths(payload, releases) {
  /** @param {string} theme @param {string} plugin */
  function nextPlugin(theme, plugin) {
    if (WITHOUT_PLUGIN_UPDATER.includes(theme)) return undefined;
    return releases
      .filter(
        (release) =>
          newer(release.version, plugin) &&
          release.previous.includes(plugin) &&
          (newer(theme, LAST_EXACT_THEME)
            ? themeFits(release, theme)
            : release.themes.includes(theme)),
      )
      .sort((a, b) => (newer(a.version, b.version) ? -1 : 1))[0]?.version;
  }
  /** @type {Map<string, Pick<UpgradePath, 'steps' | 'stuck'>>} */
  const known = new Map();
  /**
   * 两种更新都有时由用户决定先装哪个，两条路都要走得到
   * @param {string} theme @param {string} plugin
   * @returns {Pick<UpgradePath, 'steps' | 'stuck'>}
   */
  function walk(theme, plugin) {
    const key = `主题 ${theme}、组件 ${plugin}`;
    const held = known.get(key);
    if (held) return held;
    const choice = selectRelease(payload.stable, {
      current: theme,
      plugin,
      loader: LOADER,
      revoked: payload.revoked,
      failed: [],
    });
    /** @type {Pick<UpgradePath, 'steps' | 'stuck'>} */
    let result = { steps: [], stuck: null };
    if (choice.kind !== 'current') {
      const ways = [];
      if (choice.kind === 'install') {
        const { version } = choice.candidate;
        ways.push({ step: `主题 ${version}`, ...walk(version, plugin) });
      }
      const upgraded = nextPlugin(theme, plugin);
      if (upgraded) ways.push({ step: `组件 ${upgraded}`, ...walk(theme, upgraded) });
      const first = ways[0];
      result = first
        ? {
            steps: [first.step, ...first.steps],
            stuck: ways.find((way) => way.stuck !== null)?.stuck ?? null,
          }
        : { steps: [], stuck: key };
    }
    known.set(key, result);
    return result;
  }

  const required = (/** @type {RootPayload['stable'][number]} */ item) =>
    item.requires[PLUGIN_COMPONENT];
  const plugins = new Set([
    ...releases.flatMap((release) => [release.version, ...release.previous]),
    ...payload.stable.flatMap((item) => required(item)?.replace(/^>=/, '') ?? []),
  ]);
  return payload.stable.flatMap((item) => {
    const range = required(item);
    return [...plugins]
      .filter((plugin) => range === undefined || satisfies(plugin, range))
      .map((plugin) => ({ theme: item.version, plugin, ...walk(item.version, plugin) }));
  });
}

/**
 * 核对签好的正式版根清单。有旧版本到不了最新版时抛错，列出卡住的组合
 * @param {string} manifest
 * @param {readonly import('./artifacts.mjs').Asset[]} assets 还没上传的附件，其中的 plugin.json 不从线上取
 * @param {readonly import('../../src/update/contract.ts').PublishedKey[]} keys
 * @param {(message: string) => void} step
 */
export async function checkUpgradePaths(manifest, assets, keys, step) {
  const reading = readRootPayload(JSON.parse(manifest).payload);
  if (reading.kind !== 'ok') throw new Error('根清单读不懂');
  const { payload } = reading;
  const releases = await Promise.all(
    payload.plugins.map(async ({ url, version, sha256 }) => {
      const bytes =
        assets.find((item) => item.sha256 === sha256)?.bytes ?? (await downloadPublic(url));
      if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha256)
        throw new Error(`组件 ${version} 的发行清单取不到，或与根清单不符`);
      return verifyPluginRelease(new TextDecoder().decode(bytes), keys);
    }),
  );
  const arches = new Set(releases.map((release) => release.arch));
  /** @type {(string | null)[]} */
  const groups = arches.size ? [...arches] : [null];
  const paths = groups.flatMap((arch) =>
    upgradePaths(
      payload,
      releases.filter((release) => release.arch === arch),
    ).map((path) => ({ ...path, arch })),
  );
  const stuck = paths.filter((path) => path.stuck !== null);
  if (stuck.length) {
    const ends = [...new Set(stuck.map((path) => path.stuck))];
    const themes = [...new Set(stuck.map((path) => path.theme))];
    throw new Error(
      `有旧版本更新不到最新版：主题 ${themes.join('、')} 会停在（${ends.join('）或（')}）`,
    );
  }
  const longest = paths.reduce(
    (most, path) => (path.steps.length > most.steps.length ? path : most),
    { theme: '', plugin: '', steps: /** @type {string[]} */ ([]) },
  );
  step(`旧版本都能更新到最新版，最多重启 ${longest.steps.length} 次`);
  if (longest.steps.length > RESTARTS_TO_REPORT)
    step(
      `提醒：主题 ${longest.theme}、组件 ${longest.plugin} 要依次装 ${longest.steps.join('、')}。` +
        '新组件的兼容名单写上测过的全部旧主题，可以减少重启',
    );
}
