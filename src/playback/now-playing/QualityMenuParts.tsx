import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { musicClientKey } from '../musicClient.ts';
import { platformName } from '../musicPlatforms.ts';
import { onlineRefOf } from '../onlineTracks.ts';
import { PlatformMark } from '../PlatformMark.tsx';
import type { MixChoice, QualityChoice, QualityMenu } from './qualityMenu.ts';
import styles from './QualityMenuParts.module.css';
import { EditionMark, SourceBadge, TierMark } from './SourceBadge.tsx';

/**
 * Apple Music 正在播放的版本带的标识：全景声的混音是 Dolby Atmos，立体声有母带标记时是 Apple Digital Master。
 * 母带标记只说明立体声，播放混音或版本未确认时不画
 */
function PlayingEdition({ menu }: { readonly menu: QualityMenu }) {
  const client = useService(musicClientKey);
  const { mix, switching, track } = menu;
  const stereo = !switching && !mix?.active && mix?.confirmed !== false;
  const id = stereo ? onlineRefOf(track.path)?.id : undefined;
  const [mastered, setMastered] = useState<string>();
  useEffect(() => {
    if (!id) return undefined;
    const request = new AbortController();
    const { signal } = request;
    void client.about({ platform: 'am', id }, { signal }).then(
      (about) => {
        if (!signal.aborted && about?.editions?.includes('Apple Digital Master')) setMastered(id);
      },
      () => {},
    );
    return () => request.abort();
  }, [client, id]);
  const name =
    !switching && mix?.active
      ? 'Dolby Atmos'
      : id && id === mastered
        ? 'Apple Digital Master'
        : null;
  return (
    name && (
      <span className={styles.edition}>
        <EditionMark platform="am" name={name}>
          {null}
        </EditionMark>
      </span>
    )
  );
}

/**
 * 音质菜单的头：正在播放的徽章、平台与实际规格。菜单从音质键长出来时，徽章与键上的一样大、压在原处；菜单向上展开时
 * 这一块排在最下面
 */
export function QualityHead({
  menu,
  size = 'medium',
  onClick,
}: {
  readonly menu: QualityMenu;
  readonly size?: 'small' | 'medium';
  readonly onClick?: () => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const spec = menu.choices.find((choice) => choice.quality === menu.current)?.spec;
  return (
    <div className={styles.head} onClick={onClick}>
      <SourceBadge
        track={menu.track}
        menu={menu}
        size={size}
        showDetail={false}
        label={menu.unblocked ? menu.badge : undefined}
      />
      <span className={styles.platform} data-tip={platformName(t, menu.platform)}>
        <PlatformMark logo={menu.logo} />
      </span>
      <span className={styles.facts}>
        {menu.facts.length
          ? menu.facts.map(([value, unit]) => (
              <span key={unit}>
                <b>{value}</b> {unit}
              </span>
            ))
          : menu.mix?.requested
            ? null
            : spec}
        {menu.platform === 'am' && <PlayingEdition menu={menu} />}
      </span>
      {menu.local && <span className={styles.notice}>{t('download.playingFile')}</span>}
      {menu.mix?.notice && <span className={styles.notice}>{menu.mix.notice}</span>}
      {menu.trackGain !== undefined && (
        <span className={styles.notice}>
          {menu.trackGain === null
            ? t('online.loudness.none')
            : t('online.loudness.gain', { gain: menu.trackGain })}
        </span>
      )}
    </div>
  );
}

export function MixOption({ choice }: { readonly choice: MixChoice }) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <span className={styles.tier}>
      {choice.name}
      {choice.preferred && <span className={styles.preferred}>{t('online.qualityDefault')}</span>}
    </span>
  );
}

/** 音质菜单里一档的名称，默认的那档另外标出 */
export function QualityTier({
  menu,
  choice,
}: {
  readonly menu: QualityMenu;
  readonly choice: QualityChoice;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <span className={styles.tier}>
      <TierMark platform={menu.platform} quality={choice.quality} label={choice.name} />
      {choice.preferred && <span className={styles.preferred}>{t('online.qualityDefault')}</span>}
    </span>
  );
}
