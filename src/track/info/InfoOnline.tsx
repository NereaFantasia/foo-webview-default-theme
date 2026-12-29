import { Checkmark16Regular } from '@fluentui/react-icons';
import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { SlantTag } from '../../kit/SlantTag.tsx';
import { useService } from '../../kit/useService.ts';
import { lossyKbps, platformName } from '../../playback/musicPlatforms.ts';
import { musicStatusKey } from '../../playback/musicStatus.ts';
import { megabytes, useQualityMenu } from '../../playback/now-playing/qualityMenu.ts';
import { EditionMark, TierMark } from '../../playback/now-playing/SourceBadge.tsx';
import { onlineInfoOf, onlineRefOf, onlineTracksAtom } from '../../playback/onlineTracks.ts';
import { PlatformMark } from '../../playback/PlatformMark.tsx';
import type { MusicAbout } from '../../server/musicFacts.ts';
import { statusSource } from '../../server/musicProtocol.ts';
import { InfoFigures, InfoSection, type InfoFigure } from './InfoParts.tsx';
import styles from './InfoOnline.module.css';
import type { TrackInfoState } from './trackInfoModel.ts';
import { kiloHertz } from '../trackFormat.ts';

/** 一档无损音质的规格，如 24 bit / 96 kHz */
const specText = ({ bitDepth, sampleRate }: { bitDepth: number; sampleRate: number }) =>
  `${bitDepth} bit / ${kiloHertz(sampleRate)} kHz`;

/** 在线曲目来自哪个平台，有哪几档音质。`playing` 为真时点另一档就从当前位置换过去接着播 */
export function InfoSource({
  track,
  playing,
  specs = null,
  editions = [],
}: {
  readonly track: Track;
  readonly playing: boolean;
  /** 各档无损音质的实际规格。给了时不在表里的无损档不列：平台的音质标记可能偏高 */
  readonly specs?: MusicAbout['specs'];
  /** 平台另有的版本或母带标记 */
  readonly editions?: readonly string[] | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const info = onlineInfoOf(track.path, useAtomValueRawSync(onlineTracksAtom));
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  const menu = useQualityMenu(track);
  const platform = onlineRefOf(track.path)?.platform;
  if (!platform || !menu) return null;
  const choices = menu.choices.filter(
    ({ quality, missing }) =>
      !missing && (!specs || lossyKbps(platform, quality) !== null || specs[quality]),
  );
  // 请求的那一档不在列出的几档里时，选中列出的最高一档
  const ordinary = !playing || menu.selected === menu.current;
  const current = !ordinary
    ? undefined
    : choices.some(({ quality }) => quality === menu.current)
      ? menu.current
      : choices.at(-1)?.quality;
  const logo =
    read.status === 'ready' ? (statusSource(read.music, platform)?.brand?.logo ?? null) : null;
  return (
    <InfoSection title={t('trackInfo.sourceQuality')} name="source">
      <div className={styles.platform}>
        <PlatformMark logo={logo} />
        <span>{platformName(t, platform)}</span>
        <span className={styles.tags}>
          {editions.map((edition) => (
            <EditionMark key={edition} platform={platform} name={edition}>
              <SlantTag size="small">{edition}</SlantTag>
            </EditionMark>
          ))}
          {menu.unblocked && (
            <SlantTag size="small" title={t('online.unblockedPlaying')}>
              {t('online.unblocked')}
            </SlantTag>
          )}
          {info?.access === 'vip' && <SlantTag size="small">{t('online.vip')}</SlantTag>}
        </span>
      </div>
      {playing && menu.mix?.requested && (
        <div className={styles.mix}>
          {menu.mix.active ? t(`online.mix.name.${menu.mix.active}`) : menu.mix.notice}
        </div>
      )}
      <div className={styles.choices} role="radiogroup" aria-label={t('online.quality')}>
        {choices.map((choice) => {
          const exact = specs?.[choice.quality];
          return (
            <button
              key={choice.quality}
              type="button"
              role="radio"
              className={styles.choice}
              aria-checked={choice.quality === current}
              disabled={!playing || menu.switching || choice.disabled}
              data-dimmed={choice.disabled || undefined}
              data-quality={choice.quality}
              data-exact={specs ? '' : undefined}
              onClick={() => menu.pick(choice.quality)}
            >
              <span className={styles.check}>
                {choice.quality === current && <Checkmark16Regular />}
              </span>
              <TierMark platform={platform} quality={choice.quality} label={choice.name} glyph />
              {specs ? (
                <>
                  <span className={styles.spec}>
                    {choice.disabled ? choice.detail : exact && specText(exact)}
                  </span>
                  <span className={styles.spec}>
                    {!choice.disabled && `${exact?.kbps ?? choice.kbps} kbps`}
                  </span>
                </>
              ) : (
                <>
                  <span className={styles.spec}>
                    {choice.disabled
                      ? choice.detail
                      : choice.kbps !== null
                        ? `${choice.kbps} kbps`
                        : choice.spec}
                  </span>
                  <span className={styles.spec}>
                    {choice.bytes !== null && `${megabytes(choice.bytes)} MB`}
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>
    </InfoSection>
  );
}

/** 大数缩成「126 万」「1.3M」，单位拆开写成小字 */
function compact(value: number, locale: string): Pick<InfoFigure, 'value' | 'unit'> {
  const parts = new Intl.NumberFormat(locale, {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).formatToParts(value);
  const unit = parts.find((part) => part.type === 'compact')?.value;
  const digits = parts.filter((part) => part.type !== 'compact').map((part) => part.value);
  return { value: digits.join('').trim(), ...(unit ? { unit } : {}) };
}

/** 平台上的人气与本机的播放次数；没有取到的数不显示，都没有时不渲染这一节 */
export function InfoPopularity({ state }: { readonly state: TrackInfoState }) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const infos = useAtomValueRawSync(onlineTracksAtom);
  const facts = state.facts.status === 'ready' ? state.facts.value : null;
  const total = state.track && onlineInfoOf(state.track.path, infos)?.playCount;
  const mine = state.plays.status === 'ready' ? state.plays.value : 0;
  const figure = (label: string, value: number | null | undefined): InfoFigure[] =>
    value === null || value === undefined
      ? []
      : [{ label, ...compact(value, locale), copy: String(value) }];
  const items = [
    ...figure(t('trackInfo.platformPlays'), total),
    ...figure(t('trackInfo.likes'), facts?.likes),
    ...figure(t('trackInfo.comments'), facts?.comments),
    ...(mine > 0
      ? [{ label: t('trackInfo.myPlays'), value: String(mine), unit: t('trackInfo.playsUnit') }]
      : []),
  ];
  return items.length ? (
    <InfoSection title={t('trackInfo.popularity')} name="popularity">
      <InfoFigures items={items} />
    </InfoSection>
  ) : null;
}
