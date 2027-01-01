import { readFileSync } from 'node:fs';
import { atom, createStore } from 'jotai/vanilla';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { readThemeLink, startThemeLinks } from '../../../src/app/changelogLinks.ts';
import { startMusicStatus } from '../../../src/playback/musicStatus.ts';
import type { RightCardView } from '../../../src/shell/right-card/rightCard.ts';
import { logTargets } from '../../../src/update/changelogBlocks.ts';
import { parseChangelogSource } from '../../../src/update/changelogSource.ts';

function setup(view: Partial<RightCardView> = {}) {
  const store = createStore();
  const deps = {
    history: { navigate: vi.fn() },
    settingsNav: { open: vi.fn() },
    card: {
      toggle: vi.fn(),
      view: atom<RightCardView>({
        prefs: { open: true, page: 'queue', width: 320 },
        form: 'docked',
        peeking: false,
        lent: false,
        ...view,
      }),
    },
    mini: { enter: vi.fn(async () => true) },
  };
  return { store, deps, links: startThemeLinks(store, deps as never) };
}

describe('更新内容里的主题内目标', () => {
  it('打开页面、设置项、右侧卡与迷你播放器', () => {
    const { deps, links } = setup();
    links.open('theme:nowPlaying');
    expect(deps.history.navigate).toHaveBeenCalledWith({ id: 'nowPlaying' });
    links.open('theme:settings/general#settings.backup');
    expect(deps.settingsNav.open).toHaveBeenCalledWith('general', 'settings.backup');
    links.open('theme:card/lyrics');
    expect(deps.card.toggle).toHaveBeenCalledWith('lyrics');
    links.open('theme:mini');
    expect(deps.mini.enter).toHaveBeenCalledOnce();
  });

  it('设置项换过分区时，旧的目标打开它现在所在的分区', () => {
    const { deps, links } = setup();
    links.open('theme:settings/about#update.channelTitle');
    expect(deps.settingsNav.open).toHaveBeenLastCalledWith('update', 'update.channelTitle');
    links.open('theme:settings/about#online.components');
    expect(deps.settingsNav.open).toHaveBeenLastCalledWith('music', 'online.components');
  });

  it('右侧卡已经停在这一页时不收起，只是预览时停靠', () => {
    const docked = setup();
    docked.links.open('theme:card/queue');
    expect(docked.deps.card.toggle).not.toHaveBeenCalled();
    const peeking = setup({ form: 'overlay', peeking: true });
    peeking.links.open('theme:card/queue');
    expect(peeking.deps.card.toggle).toHaveBeenCalledWith('queue');
  });

  it('没有的目标与没有来源的在线页面打不开', async () => {
    const { store, deps, links } = setup();
    expect(links.available('theme:discover')).toBe(true);
    const none = { platforms: [], sources: [], ncm: 'missing', lx: 'unconfigured' };
    const client = { status: async () => none as never };
    const music = startMusicStatus(store, client, atom(1), async () => {}, null);
    onTestFinished(music.dispose);
    await vi.waitFor(() => expect(links.available('theme:discover')).toBe(false));
    for (const target of [
      'theme:nowhere',
      'theme:album',
      'theme:songs/x',
      'theme:settings/general#settings.gone',
      'theme:discover',
    ]) {
      expect(links.available(target), target).toBe(false);
      links.open(target);
    }
    expect(deps.history.navigate).not.toHaveBeenCalled();
    expect(deps.settingsNav.open).not.toHaveBeenCalled();
  });

  it('CHANGELOG.md 里的目标都存在', () => {
    const source = readFileSync(new URL('../../../CHANGELOG.md', import.meta.url), 'utf8');
    const picture = { url: 'https://a.b/', size: 1, sha256: 'a'.repeat(64), width: 1, height: 1 };
    const targets = parseChangelogSource(source, () => picture)
      .flatMap(({ notes }) => Object.values(notes))
      .flatMap(({ body }) => logTargets(body ?? []))
      .filter((target) => target.startsWith('theme:'));
    expect(targets.filter((target) => readThemeLink(target) === null)).toEqual([]);
  });
});
