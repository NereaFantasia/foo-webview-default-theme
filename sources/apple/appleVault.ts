import { spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import fs, { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRecord } from '../../src/server/musicObjects.ts';

const VAULT_KEY_FILE = '.vault-key';
const VAULT_ENTROPY = 'foo-webview-apple-music-vault-v1';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface DpapiBackend {
  protect(plaintext: Uint8Array): Uint8Array;
  unprotect(ciphertext: Uint8Array): Uint8Array;
}

export type VaultOpenResult =
  | { readonly ok: true; readonly data: Uint8Array }
  | { readonly ok: false; readonly kind: 'locked' | 'corrupt' };

export interface AppleVault {
  seal(purpose: string, plaintext: Uint8Array): Uint8Array;
  open(purpose: string, raw: Uint8Array): VaultOpenResult;
  dispose(): void;
}

function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

const DPAPI_PROTECT_CMD = encodePowerShell(`
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Security
$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$ent = [Text.Encoding]::UTF8.GetBytes('${VAULT_ENTROPY}')
$out = [Security.Cryptography.ProtectedData]::Protect($raw, $ent, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))
`);

const DPAPI_UNPROTECT_CMD = encodePowerShell(`
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Security
$raw = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())
$ent = [Text.Encoding]::UTF8.GetBytes('${VAULT_ENTROPY}')
$out = [Security.Cryptography.ProtectedData]::Unprotect($raw, $ent, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::Out.Write([Convert]::ToBase64String($out))
`);

/** 调用 Windows DPAPI（CurrentUser）加解密主密钥；原始字节只经标准输入输出传递，不出现在命令行或环境变量 */
function runDpapi(encodedCommand: string, input: Uint8Array): Uint8Array {
  if (process.platform !== 'win32') throw new Error('DPAPI 仅支持 Windows');
  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const exe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(
    existsSync(exe) ? exe : 'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand],
    {
      input: Buffer.from(input).toString('base64'),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15_000,
    },
  );
  if (result.status !== 0) throw new Error('DPAPI 调用失败');
  const text = (result.stdout ?? '').trim();
  if (!text) throw new Error('DPAPI 返回为空');
  return new Uint8Array(Buffer.from(text, 'base64'));
}

export function windowsDpapiBackend(): DpapiBackend {
  return {
    protect: (plaintext) => runDpapi(DPAPI_PROTECT_CMD, plaintext),
    unprotect: (ciphertext) => runDpapi(DPAPI_UNPROTECT_CMD, ciphertext),
  };
}

/**
 * 为 amcore 的 StorageCodec 提供加密封存：磁盘上只保存经 Windows DPAPI 包裹的 32 字节主密钥，
 * 账号与设备文件以 AES-256-GCM 加密并绑定 purpose 作为 AAD，外层带 `$amdl_enc` 标记供上游识别锁态
 */
export function createAppleVault(
  nativeRoot: string,
  dpapi: DpapiBackend = windowsDpapiBackend(),
): AppleVault {
  const keyPath = path.join(nativeRoot, VAULT_KEY_FILE);
  let masterKey: Buffer | null = null;
  let disposed = false;

  function loadKey(createIfMissing: boolean): Buffer | null {
    if (disposed) return null;
    if (masterKey) return masterKey;
    if (existsSync(keyPath)) {
      try {
        const wrapped = readFileSync(keyPath);
        const unwrapped = dpapi.unprotect(wrapped);
        if (unwrapped.byteLength !== KEY_BYTES) return null;
        masterKey = Buffer.from(unwrapped);
        return masterKey;
      } catch {
        return null;
      }
    }
    if (!createIfMissing) return null;
    mkdirSync(nativeRoot, { recursive: true });
    const fresh = randomBytes(KEY_BYTES);
    const wrapped = dpapi.protect(fresh);
    const tmp = `${keyPath}.tmp`;
    writeFileSync(tmp, wrapped, { mode: 0o600 });
    renameSync(tmp, keyPath);
    masterKey = fresh;
    return masterKey;
  }

  return {
    seal(purpose, plaintext) {
      const key = loadKey(true);
      if (!key) throw new Error('无法读取或创建凭据保护密钥');
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(purpose, 'utf8'));
      const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const tag = cipher.getAuthTag();
      return Buffer.from(
        JSON.stringify({
          $amdl_enc: 1,
          v: 1,
          iv: iv.toString('base64'),
          tag: tag.toString('base64'),
          data: encrypted.toString('base64'),
        }),
        'utf8',
      );
    },

    open(purpose, raw) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(Buffer.from(raw).toString('utf8'));
      } catch {
        return { ok: false, kind: 'corrupt' };
      }
      if (
        !isRecord(parsed) ||
        parsed.$amdl_enc !== 1 ||
        parsed.v !== 1 ||
        typeof parsed.iv !== 'string' ||
        typeof parsed.tag !== 'string' ||
        typeof parsed.data !== 'string'
      ) {
        return { ok: false, kind: 'corrupt' };
      }
      const key = loadKey(false);
      if (!key) return { ok: false, kind: 'locked' };
      const iv = Buffer.from(parsed.iv, 'base64');
      const tag = Buffer.from(parsed.tag, 'base64');
      const data = Buffer.from(parsed.data, 'base64');
      if (iv.byteLength !== IV_BYTES || tag.byteLength !== TAG_BYTES)
        return { ok: false, kind: 'corrupt' };
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.from(purpose, 'utf8'));
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(data), decipher.final()]);
        return { ok: true, data: new Uint8Array(plain) };
      } catch {
        return { ok: false, kind: 'corrupt' };
      }
    },

    dispose() {
      disposed = true;
      masterKey?.fill(0);
      masterKey = null;
    },
  };
}

/** 供 Go WASM 的 `globalThis.fs` 使用：仅映射虚拟路径 `/native` 到宿主机 `hostRoot`，拦截越界访问 */
export function createNativeFs(hostRoot: string): Record<string, unknown> {
  const resolvedRoot = path.resolve(hostRoot);

  function mapPath(virtualPath: unknown): string {
    if (
      typeof virtualPath !== 'string' ||
      virtualPath.includes('\0') ||
      virtualPath.includes('\\')
    ) {
      const error = Object.assign(new Error(`EACCES: ${String(virtualPath)}`), { code: 'EACCES' });
      throw error;
    }
    const normalized = path.posix.normalize(virtualPath);
    if (normalized === '/native') return resolvedRoot;
    if (!normalized.startsWith('/native/')) {
      const error = Object.assign(new Error(`EACCES: ${virtualPath}`), { code: 'EACCES' });
      throw error;
    }
    const relativeParts = normalized.slice('/native/'.length).split('/').filter(Boolean);
    const target = path.resolve(resolvedRoot, ...relativeParts);
    const rel = path.relative(resolvedRoot, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      const error = Object.assign(new Error(`EACCES: ${virtualPath}`), { code: 'EACCES' });
      throw error;
    }
    return target;
  }

  const wrapPath1 =
    (fn: (...args: unknown[]) => void) =>
    (target: unknown, ...rest: unknown[]) => {
      const cb = rest.at(-1);
      try {
        fn(mapPath(target), ...rest);
      } catch (error) {
        if (typeof cb === 'function') cb(error);
      }
    };

  const wrapPath2 =
    (fn: (...args: unknown[]) => void) =>
    (from: unknown, to: unknown, ...rest: unknown[]) => {
      const cb = rest.at(-1);
      try {
        fn(mapPath(from), mapPath(to), ...rest);
      } catch (error) {
        if (typeof cb === 'function') cb(error);
      }
    };

  const okCallback = (...args: unknown[]) => {
    const cb = args.at(-1);
    if (typeof cb === 'function') cb(null);
  };

  // Go WASM 的 os.ReadDir 会传入 O_DIRECTORY；Windows 下 Node 未定义该常量，需合成并在打开后校验目录语义
  const syntheticDirectoryFlag = fs.constants.O_DIRECTORY === undefined ? 0x100000 : 0;
  const constants =
    syntheticDirectoryFlag !== 0
      ? { ...fs.constants, O_DIRECTORY: syntheticDirectoryFlag }
      : fs.constants;

  type OpenCallback = (err: NodeJS.ErrnoException | null, fd?: number) => void;

  const open = (target: unknown, flags: unknown, mode: unknown, cb?: OpenCallback) => {
    const callback: OpenCallback | undefined =
      typeof mode === 'function' ? (mode as OpenCallback) : cb;
    const perm = typeof mode === 'number' ? mode : 0o666;
    let hostPath: string;
    try {
      hostPath = mapPath(target);
    } catch (error) {
      callback?.(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    const rawFlags = typeof flags === 'number' ? flags : 0;
    const wantDir = syntheticDirectoryFlag !== 0 && (rawFlags & syntheticDirectoryFlag) !== 0;
    const hostFlags = wantDir ? rawFlags & ~syntheticDirectoryFlag : rawFlags;
    fs.open(hostPath, hostFlags, perm, (err, fd) => {
      if (err || !wantDir) {
        callback?.(err, fd);
        return;
      }
      fs.fstat(fd, (statErr, stats) => {
        if (statErr || !stats.isDirectory()) {
          const failure: NodeJS.ErrnoException =
            statErr ?? Object.assign(new Error(`ENOTDIR: ${String(target)}`), { code: 'ENOTDIR' });
          fs.close(fd, () => callback?.(failure));
          return;
        }
        callback?.(null, fd);
      });
    });
  };

  return {
    constants,
    open,
    close: fs.close.bind(fs),
    read: fs.read.bind(fs),
    write: fs.write.bind(fs),
    fstat: fs.fstat.bind(fs),
    ftruncate: fs.ftruncate.bind(fs),
    // Windows 下 POSIX 权限与目录 fsync 不可用，保持无副作用成功
    fsync: okCallback,
    fchmod: okCallback,
    fchown: okCallback,
    chmod: okCallback,
    chown: okCallback,
    lchown: okCallback,
    stat: wrapPath1(fs.stat.bind(fs) as (...args: unknown[]) => void),
    lstat: wrapPath1(fs.lstat.bind(fs) as (...args: unknown[]) => void),
    mkdir: wrapPath1(fs.mkdir.bind(fs) as (...args: unknown[]) => void),
    rmdir: wrapPath1(fs.rmdir.bind(fs) as (...args: unknown[]) => void),
    unlink: wrapPath1(fs.unlink.bind(fs) as (...args: unknown[]) => void),
    readdir: wrapPath1(fs.readdir.bind(fs) as (...args: unknown[]) => void),
    utimes: wrapPath1(fs.utimes.bind(fs) as (...args: unknown[]) => void),
    truncate: wrapPath1(fs.truncate.bind(fs) as (...args: unknown[]) => void),
    readlink: wrapPath1(fs.readlink.bind(fs) as (...args: unknown[]) => void),
    rename: wrapPath2(fs.rename.bind(fs) as (...args: unknown[]) => void),
    link: wrapPath2(fs.link.bind(fs) as (...args: unknown[]) => void),
    symlink: wrapPath2(fs.symlink.bind(fs) as (...args: unknown[]) => void),
  };
}
