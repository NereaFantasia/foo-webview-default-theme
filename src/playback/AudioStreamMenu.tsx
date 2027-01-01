import { Button, MenuItem, MenuItemRadio, MenuList, MenuTrigger } from '@fluentui/react-components';
import { Tooltip } from '../kit/Tooltip.tsx';
import { HeadphonesSoundWave16Regular, HeadphonesSoundWave20Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useEffect, type ReactElement } from 'react';
import { trackAbilities } from '../host/trackOrigin.ts';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import type { Translate } from '../i18n/translate.ts';
import { MenuSurface } from '../theme/MenuSurface.tsx';
import { Menu } from '../motion/Surfaces.tsx';
import { useService } from '../kit/useService.ts';
import {
  audioStreamsKey,
  fileOf,
  type AudioStream,
  type AudioStreamEntry,
} from './audioStreams.ts';
import { FACT_GAP } from '../kit/factGap.ts';

const RADIO = 'audioStream';

export interface AudioStreamText {
  /** 主行：语言名，没有可用的语言时是「音频流 n」 */
  readonly name: string;
  /** 副行：编码、声道、采样率、码率，默认流末尾加「默认」；缺的项不写 */
  readonly detail: string;
}

/** 按界面语言显示语言代码。`und`、认不出的代码（`Intl.DisplayNames` 原样返回）与非法代码都算没有 */
export function languageName(code: string | undefined, locale: string): string | undefined {
  if (!code || code === 'und') return undefined;
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(code);
    return name && name !== code && name !== 'root' ? name : undefined;
  } catch {
    return undefined;
  }
}

/** 声道只按数量写，不推断 5.1 这类布局：宿主只给数量 */
function channelsText(channels: number | undefined, t: Translate): string | undefined {
  if (!channels || channels < 1) return undefined;
  if (channels === 1) return t('audioStream.mono');
  if (channels === 2) return t('audioStream.stereo');
  return t('audioStream.channels', { n: channels });
}

export function audioStreamText(
  stream: AudioStream,
  t: Translate,
  locale: string,
): AudioStreamText {
  const parts = [
    stream.codec,
    channelsText(stream.channels, t),
    stream.sampleRate ? `${stream.sampleRate / 1000} kHz` : undefined,
    stream.bitrate ? `${stream.bitrate} kbps` : undefined,
    stream.default ? t('audioStream.default') : undefined,
  ];
  return {
    name:
      languageName(stream.language, locale) ?? t('audioStream.numbered', { n: stream.index + 1 }),
    detail: parts.filter(Boolean).join(FACT_GAP),
  };
}

export interface AudioStreamChoice {
  readonly file: string;
  readonly entry: AudioStreamEntry;
}

/** 曲目所在文件的音频流；网络流、在线曲目与少于两路的文件为 null，入口不出现 */
export function useAudioStreams(track: Track | null): AudioStreamChoice | null {
  const service = useService(audioStreamsKey);
  const file =
    track && trackAbilities(track.path).opensLocally ? fileOf(track.handle || track.path) : null;
  useEffect(() => (file ? service.retain(file) : undefined), [service, file]);
  const entry = useAtomValueRawSync(service.entries).get(file ?? '');
  return file && entry && entry.streams.length > 1 ? { file, entry } : null;
}

/** 单选菜单，每路一行，勾选生效的那一路；`children` 是触发它的元素 */
export function AudioStreamMenu({
  choice,
  children,
}: {
  readonly choice: AudioStreamChoice;
  readonly children: ReactElement;
}) {
  const service = useService(audioStreamsKey);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const { file, entry } = choice;
  return (
    <Menu checkedValues={{ [RADIO]: entry.selected === null ? [] : [String(entry.selected)] }}>
      <MenuTrigger disableButtonEnhancement>{children}</MenuTrigger>
      <MenuSurface>
        <MenuList>
          {entry.streams.map((stream) => {
            const text = audioStreamText(stream, t, locale);
            return (
              <MenuItemRadio
                key={stream.index}
                name={RADIO}
                value={String(stream.index)}
                subText={text.detail || undefined}
                onClick={() => void service.select(file, stream)}
              >
                {text.name}
              </MenuItemRadio>
            );
          })}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 视频页控制条上的键 */
export function AudioStreamButton({ track }: { readonly track: Atom<Track | null> }) {
  const controls = useViewControlStyles();
  const choice = useAudioStreams(useAtomValueRawSync(track));
  const t = useAtomValueRawSync(translateAtom);
  if (!choice) return null;
  return (
    <AudioStreamMenu choice={choice}>
      <Tooltip content={t('audioStream.title')} relationship="label">
        <Button
          appearance="subtle"
          className={controls.icon}
          icon={<HeadphonesSoundWave20Regular />}
          aria-label={t('audioStream.title')}
        />
      </Tooltip>
    </AudioStreamMenu>
  );
}

/** 菜单里的「音频流」子菜单，用在视频页窄档的「视频选项」里 */
export function AudioStreamSubmenu({ track }: { readonly track: Atom<Track | null> }) {
  const choice = useAudioStreams(useAtomValueRawSync(track));
  const t = useAtomValueRawSync(translateAtom);
  if (!choice) return null;
  return (
    <AudioStreamMenu choice={choice}>
      <MenuItem icon={<HeadphonesSoundWave16Regular />}>{t('audioStream.title')}</MenuItem>
    </AudioStreamMenu>
  );
}
