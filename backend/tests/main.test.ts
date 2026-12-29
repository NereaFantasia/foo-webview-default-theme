import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { readBackendDescriptor, BACKEND_ORIGIN } from '../../src/server/backendProtocol.ts';
import { MUSIC_SOURCE_PROTOCOL } from '../../src/server/musicSource.ts';

const ENTRY = fileURLToPath(new URL('../main.ts', import.meta.url));
const VERSION = '9.9.9';

let directory = '';
let child: ChildProcess | undefined;
afterEach(async () => {
  const stopped = child && new Promise((resolve) => child?.once('exit', resolve));
  if (child?.kill()) await stopped;
  await rm(directory, { recursive: true, force: true, maxRetries: 5 });
});

it('来源包的定时器抛出异常时后端照常运行', async () => {
  directory = await realpath(await mkdtemp(join(tmpdir(), 'theme-main-')));
  const source = join(directory, 'qq');
  await mkdir(source);
  await writeFile(
    join(source, 'source.json'),
    JSON.stringify({ name: 'qq', version: '1.0.0', protocol: MUSIC_SOURCE_PROTOCOL }),
  );
  await writeFile(
    join(source, 'index.cjs'),
    `exports.start = async () => {
      setTimeout(() => { throw new Error('包里的定时器出错'); }, 1);
      return { platforms: () => [], search() {}, resolve() {}, async dispose() {} };
    };`,
  );
  const [installId, sessionId, launchId] = [randomUUID(), randomUUID(), randomUUID()];
  const define = `data:text/javascript,globalThis.__BACKEND_VERSION__='${VERSION}'`;
  const ids = ['--install-id', installId, '--session-id', sessionId, '--launch-id', launchId];
  child = spawn(
    process.execPath,
    [
      '--experimental-transform-types',
      '--import',
      define,
      ENTRY,
      '--directory',
      directory,
      ...ids,
      '--source-dir',
      source,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true },
  );
  let output = '';
  child.stderr?.setEncoding('utf8').on('data', (text) => (output += String(text)));

  const identity = { version: VERSION, installId, sessionId };
  const descriptor = await vi.waitFor(
    async () => {
      const path = join(directory, 'state', `backend-run-${launchId}.json`);
      const found = readBackendDescriptor(JSON.parse(await readFile(path, 'utf8')), identity);
      if (!found || !output.includes('包里的定时器出错')) throw new Error('还没出错');
      return found;
    },
    { timeout: 10_000, interval: 50 },
  );
  const health = await fetch(`http://127.0.0.1:${descriptor.port}/health`, {
    headers: { Origin: BACKEND_ORIGIN, Authorization: `Bearer ${descriptor.token}` },
  });
  expect(health.status).toBe(200);
  expect(child.exitCode).toBeNull();
});
