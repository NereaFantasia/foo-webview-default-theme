// 把组件的两份 DLL 签成一个发行目录，并写出加入这个候选的根清单
//
// 用法：node scripts/release/build-plugin.mjs --input <DLL 所在目录> --metadata <兼容声明> --out <输出目录>
//   --previous <上一份根清单> --key <keyId>=<私钥路径> [--nightly]
// --nightly 用每日构建的钥签每日构建的组件，加入每日构建的根清单

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { PLUGIN_FILES } from '../../src/update/pluginRelease.ts';
import { INITIAL_TRUST, acceptRoot } from '../../src/update/rootTrust.ts';
import {
  pluginArtifacts,
  nextPluginRootPayload,
  verifyPluginArtifacts,
} from './plugin-artifacts.mjs';
import { checkVectors, readSigners, signEnvelope } from './signing.mjs';
import { NIGHTLY, STABLE } from './targets.mjs';

const { values } = parseArgs({
  options: {
    input: { type: 'string' },
    metadata: { type: 'string' },
    out: { type: 'string' },
    previous: { type: 'string' },
    key: { type: 'string', multiple: true },
    nightly: { type: 'boolean', default: false },
  },
});
if (!values.input || !values.metadata || !values.out || !values.previous || !values.key?.length)
  throw new Error('需要 --input、--metadata、--out、--previous 与至少一个 --key');
const target = values.nightly ? NIGHTLY : STABLE;
await checkVectors();
const signers = readSigners(values.key, target.keys);
const previous = await readFile(values.previous, 'utf8');
const decision = await acceptRoot(INITIAL_TRUST, previous, target.keys);
if (decision.kind !== 'accepted') throw new Error('上一份根清单没有通过验签');
/** @type {unknown} */
const metadata = JSON.parse(await readFile(values.metadata, 'utf8'));
const input = values.input;
const files = await Promise.all(
  PLUGIN_FILES.map(async (name) => ({
    name,
    bytes: new Uint8Array(await readFile(join(input, name))),
  })),
);
const result = await pluginArtifacts(metadata, files, signers, target);
const manifest = await signEnvelope(
  nextPluginRootPayload(JSON.parse(previous).payload, result.candidate, target),
  signers,
);
await mkdir(values.out, { recursive: true });
const out = join(values.out, result.tag);
// 同一标签的发行目录不能覆写，避免重新生成的附件与已上传的同名附件不一致。
await mkdir(out);
for (const file of result.assets) await writeFile(join(out, file.name), file.bytes, { flag: 'wx' });
await writeFile(join(out, 'manifest.json'), manifest, { flag: 'wx' });
const verified = await verifyPluginArtifacts(out, target);
console.log(JSON.stringify({ out, tag: verified.tag, serial: verified.serial }));
