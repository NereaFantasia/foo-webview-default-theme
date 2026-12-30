// 线上的每日构建清单，验过签才交出

import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import { downloadPublic } from './cnb.mjs';
import { NIGHTLY } from './targets.mjs';

/** 还没有发布过时为 null */
export async function liveNightly() {
  const bytes = await downloadPublic(NIGHTLY.rootUrl);
  if (!bytes) return null;
  const text = new TextDecoder().decode(bytes);
  const live = await acceptRoot(INITIAL_TRUST, text, NIGHTLY.keys);
  if (live.kind !== 'accepted') throw new Error(`线上的每日构建清单没有通过验签：${live.kind}`);
  return { text, payload: live.payload };
}
