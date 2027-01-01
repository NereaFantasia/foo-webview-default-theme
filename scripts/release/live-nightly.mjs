// 线上的根清单，验过签才交出

import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import { downloadPublic } from './cnb.mjs';
import { NIGHTLY } from './targets.mjs';

/** 这个渠道还没有发布过时为 null @param {import('./targets.mjs').ReleaseTarget} target */
export async function liveRoot(target) {
  const bytes = await downloadPublic(target.rootUrl);
  if (!bytes) return null;
  const text = new TextDecoder().decode(bytes);
  const live = await acceptRoot(INITIAL_TRUST, text, target.keys);
  const name = target.nightly ? '每日构建' : '正式版';
  if (live.kind !== 'accepted') throw new Error(`线上的${name}清单没有通过验签：${live.kind}`);
  return { text, payload: live.payload };
}

export const liveNightly = () => liveRoot(NIGHTLY);
