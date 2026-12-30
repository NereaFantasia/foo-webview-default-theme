import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAppleVault, createNativeFs, type DpapiBackend } from '../appleVault.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'theme-apple-vault-'));
  dirs.push(dir);
  return dir;
}

function fakeDpapi(tag = 0x5a): DpapiBackend {
  return {
    protect(plain) {
      const out = Buffer.alloc(plain.byteLength + 1);
      out[0] = tag;
      for (let i = 0; i < plain.byteLength; i += 1) out[i + 1] = plain[i]! ^ tag;
      return out;
    },
    unprotect(cipher) {
      if (cipher.byteLength < 2 || cipher[0] !== tag) throw new Error('dpapi mismatch');
      const out = Buffer.alloc(cipher.byteLength - 1);
      for (let i = 0; i < out.byteLength; i += 1) out[i] = cipher[i + 1]! ^ tag;
      return out;
    },
  };
}

describe('Apple 凭据保护与沙盒文件系统', () => {
  it('以 AES-256-GCM 封存并带 $amdl_enc 标记，重启后经 DPAPI 解出主密钥正常回读', () => {
    const root = tempDir();
    const dpapi = fakeDpapi(0x42);
    const first = createAppleVault(root, dpapi);
    const plain = Buffer.from('{"dsid":"123","passwordToken":"secret"}', 'utf8');
    const sealed = first.seal('amcore:session', plain);
    expect(existsSync(join(root, '.vault-key'))).toBe(true);
    const json = JSON.parse(Buffer.from(sealed).toString('utf8')) as Record<string, unknown>;
    expect(json.$amdl_enc).toBe(1);
    expect(Buffer.from(sealed).toString('utf8')).not.toContain('secret');
    first.dispose();

    const second = createAppleVault(root, dpapi);
    expect(second.open('amcore:session', sealed)).toEqual({
      ok: true,
      data: new Uint8Array(plain),
    });
    // purpose 绑定为 AAD，错配时按损坏拒绝
    expect(second.open('amcore:device', sealed)).toEqual({ ok: false, kind: 'corrupt' });
    // 密文被篡改时拒绝
    const tampered = Buffer.from(
      JSON.stringify({ ...json, data: Buffer.from('tampered').toString('base64') }),
      'utf8',
    );
    expect(second.open('amcore:session', tampered)).toEqual({ ok: false, kind: 'corrupt' });
    second.dispose();
  });

  it('缺少或无法解开 DPAPI 主密钥时报告 locked，不覆盖原封存文件', () => {
    const root = tempDir();
    const sealed = createAppleVault(root, fakeDpapi(0x11)).seal(
      'amcore:device',
      Buffer.from('{"guid":"g1"}'),
    );
    const wrongUser = createAppleVault(root, fakeDpapi(0x22));
    expect(wrongUser.open('amcore:device', sealed)).toEqual({ ok: false, kind: 'locked' });
    wrongUser.dispose();

    rmSync(join(root, '.vault-key'));
    const missingKey = createAppleVault(root, fakeDpapi(0x11));
    expect(missingKey.open('amcore:device', sealed)).toEqual({ ok: false, kind: 'locked' });
    missingKey.dispose();
  });

  it('createNativeFs 将访问严格限制在 /native 沙盒目录内，越界路径一律返回 EACCES', async () => {
    const root = tempDir();
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'inside.txt'), 'ok');
    const vfs = createNativeFs(root) as {
      stat(path: string, cb: (err: NodeJS.ErrnoException | null, stat?: unknown) => void): void;
      rename(from: string, to: string, cb: (err: NodeJS.ErrnoException | null) => void): void;
    };

    const statOf = (target: string) =>
      new Promise<NodeJS.ErrnoException | null>((resolve) => {
        vfs.stat(target, (err) => resolve(err));
      });
    expect(await statOf('/native/inside.txt')).toBeNull();
    expect((await statOf('/etc/passwd'))?.code).toBe('EACCES');
    expect((await statOf('/native/../outside.txt'))?.code).toBe('EACCES');
    expect((await statOf('C:\\Windows\\win.ini'))?.code).toBe('EACCES');

    await new Promise<void>((resolve, reject) => {
      vfs.rename('/native/inside.txt', '/native/renamed.txt', (err) =>
        err ? reject(err) : resolve(),
      );
    });
    expect(readFileSync(join(root, 'renamed.txt'), 'utf8')).toBe('ok');
  });

  it('createNativeFs 提供 O_DIRECTORY 语义，允许打开目录并拒绝普通文件', async () => {
    const root = tempDir();
    mkdirSync(join(root, 'accounts'), { recursive: true });
    writeFileSync(join(root, 'plain.txt'), 'hi');
    const vfs = createNativeFs(root) as {
      constants: { O_RDONLY: number; O_DIRECTORY: number };
      open(
        path: string,
        flags: number,
        mode: number,
        cb: (err: NodeJS.ErrnoException | null, fd?: number) => void,
      ): void;
      close(fd: number, cb: (err: NodeJS.ErrnoException | null) => void): void;
    };
    expect(typeof vfs.constants.O_DIRECTORY).toBe('number');
    expect(vfs.constants.O_DIRECTORY).toBeGreaterThan(0);

    const openFlags = vfs.constants.O_RDONLY | vfs.constants.O_DIRECTORY;
    const fd = await new Promise<number>((resolve, reject) => {
      vfs.open('/native/accounts', openFlags, 0o666, (err, got) =>
        err || got === undefined ? reject(err ?? new Error('no fd')) : resolve(got),
      );
    });
    await new Promise<void>((resolve, reject) => {
      vfs.close(fd, (err) => (err ? reject(err) : resolve()));
    });

    const fileErr = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      vfs.open('/native/plain.txt', openFlags, 0o666, (err) => resolve(err));
    });
    expect(fileErr?.code).toBe('ENOTDIR');
  });
});
