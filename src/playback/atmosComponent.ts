import type { Track } from 'foo-webview-sdk';
import { fb } from 'foo-webview-sdk/bridge';
import { atom, type Atom } from 'jotai/vanilla';
import { settle } from '../host/hostCall.ts';
import { hasComponent } from '../host/installedComponents.ts';
import { trackOrigin } from '../host/trackOrigin.ts';
import type { Store } from '../kit/store.ts';
import { hasJocMarker } from '../track/jocMarker.ts';
import { currentTrackAtom } from './playback.ts';

export interface AtmosComponentFace {
  config: Pick<typeof fb.config, 'getComponents'>;
  media: Pick<typeof fb.media, 'getStreamUrl'>;
}

/** 宿主的媒体地址一次最多答 2 MiB */
const HEAD_BYTES = 2 * 1024 * 1024;

const missingAtom = atom(false);
/** 本次运行播放过本地杜比全景声文件，且确认没有安装 foo_input_joc */
export const atmosComponentMissingAtom: Atom<boolean> = atom((get) => get(missingAtom));

/** foobar2000 按普通 E-AC3 解码的本地文件。foo_input_joc 接手的文件，编码名里带 JOC */
function playsAsPlainEac3(track: Track): boolean {
  return (
    trackOrigin(track.path) === 'file' && /E-?AC-?3/i.test(track.codec) && !/JOC/i.test(track.codec)
  );
}

/**
 * 正在播放的本地文件是杜比全景声、而能渲染它的组件没装时，供消息中心提醒。没有这类文件的用户不会看到，
 * 标记或组件清单读不出时不下结论
 */
export function startAtmosComponent(store: Store, host: AtmosComponentFace = fb) {
  const stop = new AbortController();
  let checked: string | null = null;

  async function readsAsAtmos(path: string): Promise<boolean> {
    const stream = await settle(() => host.media.getStreamUrl(path));
    if (!stream || stream.success === false || stream.size === 0 || stop.signal.aborted)
      return false;
    const last = Math.min(stream.size, HEAD_BYTES) - 1;
    const response = await fetch(stream.url, {
      headers: { Range: `bytes=0-${last}` },
      signal: stop.signal,
    });
    return response.ok && hasJocMarker(new Uint8Array(await response.arrayBuffer()));
  }

  async function check(track: Track): Promise<void> {
    const answer = await settle(() => host.config.getComponents());
    if (!answer || answer.success === false || stop.signal.aborted) return;
    if (hasComponent(answer.components, 'foo_input_joc')) return;
    if ((await readsAsAtmos(track.path)) && !stop.signal.aborted) store.set(missingAtom, true);
  }

  function follow(): void {
    const track = store.get(currentTrackAtom);
    if (!track || track.path === checked || store.get(missingAtom)) return;
    checked = track.path;
    // 文件读取失败时不提醒，换到下一首再查
    if (playsAsPlainEac3(track)) check(track).catch(() => {});
  }

  const off = store.sub(currentTrackAtom, follow);
  follow();
  return {
    dispose() {
      off();
      stop.abort();
    },
  };
}
