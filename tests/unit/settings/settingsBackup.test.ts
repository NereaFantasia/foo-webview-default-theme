import { describe, expect, it, onTestFinished } from 'vitest';
import { openPrefStorage } from '../../../src/kit/prefStorage.ts';
import { MusicClientError, type MusicClient } from '../../../src/playback/musicClient.ts';
import type { FavoriteEntry, FavoriteKind } from '../../../src/server/musicFavorites.ts';
import type { MusicPlatform } from '../../../src/server/musicObjects.ts';
import { createSettingsBackup, parseSettingsBackup } from '../../../src/settings/settingsBackup.ts';
import { createMemoryConfigWriter, createMemoryDataWriter } from '../../fixtures/dataWriter.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { musicStatusRead, musicStatusSources, musicTrack } from '../../fixtures/music.ts';
import { installFakeHost } from '../../fixtures/unitHost.ts';

const FILE = 'D:\\backup\\settings.json';
const TYPE = '设置备份';

function song(platform: MusicPlatform, id: string, addedAt: number): FavoriteEntry<'track'> {
  return { kind: 'track', item: musicTrack(id, { ref: { platform, id } }), addedAt };
}

/** 一台机器：页面偏好、宿主 config、磁盘上的一个文件与本地收藏 */
async function machine(
  options: {
    local?: Record<string, string>;
    config?: Record<string, string | number | boolean>;
    favorites?: readonly FavoriteEntry[] | 'unavailable';
    text?: string;
  } = {},
) {
  const host = installFakeHost();
  const config = new Map(Object.entries(options.config ?? {}));
  let text = options.text ?? '';
  host.answer('config.getAll', () => {
    const items = Object.fromEntries(config);
    return { success: true, items, configs: items, count: config.size };
  });
  host.answer('config.set', ({ key, value }) => {
    config.set(String(key), typeof value === 'number' ? value : String(value));
    return { success: true, key: String(key) };
  });
  host.answer('config.remove', ({ key }) => ({
    success: true,
    key: String(key),
    existed: config.delete(String(key)),
  }));
  host.answer('dialog.saveFile', { success: true, canceled: false, filePath: FILE });
  host.answer('dialog.openFile', {
    success: true,
    canceled: false,
    filePaths: [FILE],
  });
  host.answer('file.write', ({ content }) => {
    text = String(content);
    return { success: true, bytesWritten: text.length };
  });
  host.answer('file.read', () => ({ success: true, content: text, size: text.length }));

  const { writer } = createMemoryDataWriter();
  const prefs = await openPrefStorage(
    {
      readAll: async () => ({ success: true, value: new Map(Object.entries(options.local ?? {})) }),
      run: writer.run,
    },
    null,
  );
  onTestFinished(() => prefs.dispose());
  const added: string[][] = [];
  const music: Pick<MusicClient, 'status' | 'favoriteList' | 'addFavorites'> = {
    status: async () => {
      const read = musicStatusRead(musicStatusSources(['wy', 'kw']));
      if (read.status !== 'ready') throw new Error('状态替身没有就绪');
      return read.music;
    },
    async favoriteList<K extends FavoriteKind>({ kind }: { readonly kind: K }) {
      if (options.favorites === 'unavailable') throw new MusicClientError('backend-unavailable');
      const items = (options.favorites ?? []).filter(
        (entry): entry is FavoriteEntry<K> => entry.kind === kind,
      );
      return { items, nextCursor: null, total: items.length };
    },
    addFavorites: async ({ items }) => {
      added.push(items.map((item) => item.ref.id));
      return items.map(({ ref }) => ({ ref, addedAt: 0 }));
    },
  };
  const service = createSettingsBackup(
    { prefs, config: createMemoryConfigWriter(host.fb), music, now: () => new Date(2026, 0, 9) },
    host.fb,
  );
  return { host, config, prefs, service, added, text: () => text };
}

describe('设置的备份与还原', () => {
  it('导出后在另一台机器上导入：设置一致，多出来的设置回到默认，收藏按原来的先后加入', async () => {
    const source = await machine({
      local: { 'default-theme.motion.v1': 'reduce', 'default-theme.zoom.v1': '125' },
      config: { 'defaultTheme.locale': 'en' },
      favorites: [song('wy', 'new', 20), song('wy', 'old', 10)],
    });
    expect(await source.service.save(TYPE)).toBe('saved');
    expect(source.host.callsTo('dialog.saveFile')[0]).toMatchObject({
      defaultName: 'default-theme-settings-20260109.json',
    });

    const target = await machine({
      text: source.text(),
      local: { 'default-theme.motion.v1': 'system', 'default-theme.main-frame.v1': '{}' },
      config: { 'defaultTheme.locale': 'zh-CN', 'defaultTheme.music.quality': 'flac' },
    });
    const backup = await target.service.open(TYPE);
    if (typeof backup === 'string') throw new Error(backup);
    expect(await target.service.restore(backup)).toBe(0);
    expect(Object.fromEntries(target.prefs.entries())).toEqual({
      'default-theme.motion.v1': 'reduce',
      'default-theme.zoom.v1': '125',
    });
    expect(Object.fromEntries(target.config)).toEqual({ 'defaultTheme.locale': 'en' });
    expect(target.added).toEqual([['old', 'new']]);
  });

  it('密钥、令牌、更新渠道、收听与登录的状态不写进备份；手改的备份里带着也不写回', async () => {
    const secrets = {
      local: {
        'default-theme.manual-backend.v1': '5000:token',
        'default-theme.last-page.v1': '{}',
        'default-theme.favorites-view.v1': '{}',
        'default-theme.account-profiles.v1': '{}',
        'other-theme.motion': 'x',
      },
      config: {
        'defaultTheme.online.lastfmKey': 'secret',
        'defaultTheme.update.channel': 'nightly',
        'defaultTheme.searchHistory': 'q',
        'defaultTheme.lyrics.track.a': 'text',
        'otherTheme.locale': 'en',
      },
    };
    const { service, text, prefs, config } = await machine(secrets);
    expect(await service.save(TYPE)).toBe('saved');
    expect(JSON.parse(text())).toMatchObject({ local: {}, config: {} });
    const edited = parseSettingsBackup(JSON.stringify({ ...JSON.parse(text()), ...secrets }));
    expect(edited?.local.size).toBe(0);
    expect(edited?.config.size).toBe(0);
    // 导入与恢复默认都不动它们
    if (edited) await service.restore(edited);
    await service.reset();
    expect(Object.fromEntries(prefs.entries())).toEqual(secrets.local);
    expect(Object.fromEntries(config)).toEqual(secrets.config);
  });

  it('恢复全部默认：设置清掉，首页的固定入口与频道留着', async () => {
    const { service, prefs, config } = await machine({
      local: { 'default-theme.motion.v1': 'reduce', 'default-theme.home-pins.v1': '[]' },
      config: { 'defaultTheme.locale': 'en', 'defaultTheme.home.channels': 'mine' },
    });
    expect(await service.reset()).toBe(true);
    expect([...prefs.entries().keys()]).toEqual(['default-theme.home-pins.v1']);
    expect([...config.keys()]).toEqual(['defaultTheme.home.channels']);
  });

  it('收藏读不出时仍导出设置并说明；平台不可用与认不出的收藏计入没能加入的项数', async () => {
    const source = await machine({ favorites: 'unavailable' });
    expect(await source.service.save(TYPE)).toBe('partial');
    expect(JSON.parse(source.text())).not.toHaveProperty('favorites');

    const target = await machine({
      text: JSON.stringify({
        ...JSON.parse(source.text()),
        favorites: [song('wy', 'a', 1), song('kw', 'b', 2), { kind: 'track' }],
      }),
    });
    const backup = await target.service.open(TYPE);
    if (typeof backup === 'string') throw new Error(backup);
    expect(await target.service.restore(backup)).toBe(2);
    expect(target.added).toEqual([['a']]);
  });

  it('取消、读不出、内容不是备份时不改设置；宿主拒收时答没写成', async () => {
    const { host, service, config } = await machine({
      text: '{"format":"other"}',
      config: { 'defaultTheme.locale': 'en' },
    });
    expect(await service.open(TYPE)).toBe('invalid');
    host.answer('file.read', hostFailure('OPERATION_FAILED'));
    expect(await service.open(TYPE)).toBe('unreadable');
    host.answer('dialog.openFile', { success: true, canceled: true, filePaths: [] });
    expect(await service.open(TYPE)).toBe('canceled');
    expect(config.get('defaultTheme.locale')).toBe('en');
    host.answer('config.remove', hostFailure('OPERATION_FAILED'));
    expect(await service.reset()).toBe(false);
  });
});
