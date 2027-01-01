import { createStore } from 'jotai/vanilla';
import { expect, onTestFinished, vi } from 'vitest';
import { zipEntries } from '../../scripts/release/zip.mjs';
import { NIGHTLY_ROOT_URL, ROOT_URL, sha256 } from '../../src/update/contract.ts';
import { confirmedStartupAtom } from '../../src/update/loaderConfirmation.ts';
import { json } from '../../src/update/loaderContract.ts';
import {
  AUTO_UPDATE,
  UPDATE_CHANNEL,
  UPDATE_MODE,
  type UpdateChannel,
  type UpdateMode,
} from '../../src/update/updatePrefs.ts';
import { startUpdater, type UpdaterOptions } from '../../src/update/updater.ts';
import { createMemoryConfigWriter } from './dataWriter.ts';
import { hostFailure } from './hostAnswers.ts';
import { publishedKey, rootPayload, rootSigner, signRoot, type RootSigner } from './rootSigning.ts';
import { TEMPLATE_DIRECTORY, installTemplateHost } from './templateHost.ts';

export const CURRENT = { v: '0.1.0', dir: '0.1.0' };
export const STARTUP = {
  directory: TEMPLATE_DIRECTORY,
  installId: '11111111-1111-4111-8111-111111111111',
  session: {
    schema: 1,
    sessionId: '22222222-2222-4222-8222-222222222222',
    version: CURRENT,
    loader: 1,
    skipped: [],
  },
  plugin: '2.0.0',
} as const;
export const text = (value: string) => new TextEncoder().encode(value);
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

export interface Published {
  readonly candidate: Record<string, unknown>;
  readonly routes: ReadonlyMap<string, Uint8Array>;
}
/** 一个可下载的主题版本：根清单里的候选与它的各个附件 */
export async function publishTheme(
  version: string,
  fields: Record<string, unknown> = {},
): Promise<Published> {
  const base = `https://cnb.cool/foo-ui-webview2/default-theme/-/releases/download/v${version}`;
  const zip = zipEntries([
    { path: 'index.html', bytes: text(`<!doctype html><title>${version}</title>`) },
    { path: 'assets/App.js', bytes: text('console.log(1)') },
  ]);
  const needs = {
    upgradeFrom: '>=0.1.0',
    requires: { foo_ui_webview2: '>=2.0.0' },
    requiresLoader: 1,
    ...fields,
  };
  const release = text(
    JSON.stringify({
      format: 1,
      version,
      ...needs,
      notes: { 'zh-CN': `${version} 的说明` },
      components: {
        frontend: { url: `${base}/fe-${version}.zip`, size: zip.length, sha256: await sha256(zip) },
      },
    }),
  );
  return {
    candidate: {
      version,
      ...needs,
      release: `${base}/release.json`,
      releaseSha256: await sha256(release),
    },
    routes: new Map([
      [`${base}/release.json`, release],
      [`${base}/fe-${version}.zip`, zip],
    ]),
  };
}

/** 真实的更新器接在宿主替身上，清单由测试用的钥签名 */
export async function setupUpdater(
  options: {
    readonly files?: Record<string, string>;
    readonly auto?: boolean;
    readonly mode?: UpdateMode;
    readonly storageAvailable?: boolean;
    readonly leaving?: UpdaterOptions['leaving'];
    readonly pause?: () => Promise<void>;
    readonly backend?: UpdaterOptions['backend'];
    readonly channel?: UpdateChannel;
    /** 宿主到这时才答各项设置 */
    readonly configRead?: Promise<void>;
    /** 正在运行的版本，缺省 0.1.0 */
    readonly current?: string;
    /** 组件版本，缺省 2.0.0 */
    readonly plugin?: string;
  } = {},
) {
  const running = options.current ? { v: options.current, dir: options.current } : CURRENT;
  const env = installTemplateHost({
    'current.json': JSON.stringify({ schema: 1, frontend: { version: running } }),
    [`fe/${running.dir}/installed.json`]: JSON.stringify({
      schema: 1,
      version: running.v,
      files: { 'index.html': 'f'.repeat(64) },
    }),
    ...options.files,
  });
  if (options.auto) env.host.config.set(AUTO_UPDATE.key, true);
  if (options.mode) env.host.config.set(UPDATE_MODE.key, options.mode);
  if (options.channel) env.host.config.set(UPDATE_CHANNEL.key, options.channel);
  const { configRead } = options;
  if (configRead)
    env.host.answer('config.get', async (params) => {
      await configRead;
      const key = String(params['key']);
      const { config } = env.host;
      return { success: true, key, found: config.has(key), value: config.get(key) ?? null };
    });
  const signer = await rootSigner('k1');
  const nightlySigner = await rootSigner('n1');
  const routes = new Map<string, Uint8Array | Error>();
  env.host.answer('http.get', (params) => {
    const body = routes.get(String(params['url']));
    if (body instanceof Error) return hostFailure('OPERATION_FAILED', body.message);
    if (!body) return { success: true, status: 404, headers: {}, body: '', responseType: 'base64' };
    return {
      success: true,
      status: 200,
      headers: {},
      body: toBase64(body),
      responseType: 'base64',
    };
  });
  env.host.answer('misc.restart', { success: true });
  const store = createStore();
  const suffixes = ['abc123', 'def456', 'ghi789'];
  const updater = startUpdater(store, {
    host: env.host.fb,
    writer: createMemoryConfigWriter(env.host.fb),
    storageAvailable: options.storageAvailable,
    keys: [publishedKey(signer)],
    nightlyKeys: [publishedKey(nightlySigner)],
    now: () => 1000,
    random: () => 0.5,
    suffix: () => suffixes.shift() ?? 'zzz999',
    pause: options.pause ?? (async () => {}),
    leaving: options.leaving,
    backend: options.backend,
  });
  onTestFinished(updater.dispose);
  const mode = options.mode;
  if (mode) await vi.waitFor(() => expect(store.get(updater.mode)).toBe(mode));
  async function serve(
    url: string,
    serial: number,
    stable: readonly Published[],
    fields: Record<string, unknown>,
    by: RootSigner,
  ) {
    for (const item of stable) for (const [at, body] of item.routes) routes.set(at, body);
    const payload = rootPayload(serial, {
      channels: { stable: stable.map((item) => item.candidate) },
      ...fields,
    });
    routes.set(url, text(await signRoot(payload, [by])));
  }
  const root = (serial: number, stable: readonly Published[], fields = {}, by = signer) =>
    serve(ROOT_URL, serial, stable, fields, by);
  const nightly = (serial: number, stable: readonly Published[], fields = {}, by = nightlySigner) =>
    serve(NIGHTLY_ROOT_URL, serial, stable, fields, by);
  return {
    env,
    store,
    updater,
    routes,
    root,
    nightly,
    signer,
    status: () => store.get(updater.status),
    pointer: () => json(env.text('current.json') ?? null),
    confirm: () =>
      store.set(confirmedStartupAtom, {
        ...STARTUP,
        plugin: options.plugin ?? STARTUP.plugin,
        session: { ...STARTUP.session, version: running },
      }),
    fetched: () => env.host.callsTo('http.get').map((params) => String(params['url'])),
  };
}
