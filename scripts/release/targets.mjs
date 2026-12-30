// 正式版与每日构建两个发布渠道的差别。仓库、附件地址与清单格式相同

import {
  BUILT_IN_KEYS,
  NIGHTLY_KEYS,
  NIGHTLY_ROOT_URL,
  ROOT_URL,
} from '../../src/update/contract.ts';

/**
 * @typedef {{ branch: string, rootUrl: string,
 *   keys: readonly import('../../src/update/contract.ts').PublishedKey[], keep: number }} ReleaseTarget
 *   清单所在的分支与公开地址、验清单的公钥、清单里最多留几个候选
 */

/** @type {ReleaseTarget} */
export const STABLE = { branch: 'main', rootUrl: ROOT_URL, keys: BUILT_IN_KEYS, keep: Infinity };
/** @type {ReleaseTarget} */
export const NIGHTLY = {
  branch: 'nightly',
  rootUrl: NIGHTLY_ROOT_URL,
  keys: NIGHTLY_KEYS,
  keep: 15,
};
