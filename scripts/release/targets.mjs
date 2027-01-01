// 正式版与每日构建两个发布渠道的差别。仓库、附件地址与清单格式相同

import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  NIGHTLY_ROOT_URL,
  ROOT_URL,
} from '../../src/update/contract.ts';

/**
 * @typedef {{ nightly: boolean, branch: string, rootUrl: string,
 *   keys: readonly import('../../src/update/contract.ts').PublishedKey[], keep: number,
 *   keepPlugins: number }} ReleaseTarget
 *   清单所在的分支与公开地址、验清单与组件的公钥、清单里最多留几个主题候选与组件候选
 */

/** @type {ReleaseTarget} */
export const STABLE = {
  nightly: false,
  branch: 'main',
  rootUrl: ROOT_URL,
  keys: BUILT_IN_KEYS,
  keep: Infinity,
  keepPlugins: Infinity,
};
/** @type {ReleaseTarget} */
export const NIGHTLY = {
  nightly: true,
  branch: 'nightly',
  rootUrl: NIGHTLY_ROOT_URL,
  keys: NIGHTLY_KEYS,
  keep: 15,
  keepPlugins: 5,
};
