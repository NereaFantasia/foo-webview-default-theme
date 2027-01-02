import type { Track } from 'foo-webview-sdk';
import { useAtomValueRawSync } from 'jotai/react';
import type { CSSProperties, ReactNode } from 'react';
import { useService } from '../../kit/useService.ts';
import type { MusicPlatform, MusicQuality } from '../../server/musicObjects.ts';
import { statusSource, type MusicStatusSource } from '../../server/musicProtocol.ts';
import type { MusicSourceBrand } from '../../server/musicSource.ts';
import { FormatBadge, type FormatBadgeProps } from '../../track/FormatBadge.tsx';
import { formatBadge } from '../../track/trackFormat.ts';
import { lossyKbps, tierName } from '../musicPlatforms.ts';
import { musicStatusKey } from '../musicStatus.ts';
import { onlineRefOf } from '../onlineTracks.ts';
import type { QualityMenu } from './qualityMenu.ts';
import styles from './SourceBadge.module.css';

/** 窄处放不下 Hi-Res Lossless，写成 Hi-Res */
const shortAppleName = (name: string) => name.replace('Hi-Res Lossless', 'Hi-Res');

/** 各档从左往右亮几道斜条。标准档一道也不亮，名称写实际比特率 */
const LIT: Readonly<Record<MusicQuality, number>> = { '128k': 0, '320k': 1, flac: 2, flac24bit: 3 };

function StripeMark({
  stripes,
  tier,
  single,
  name,
}: {
  readonly stripes: readonly string[];
  readonly tier: MusicQuality;
  /** 平台只有一档音质：亮几道没有高低可比，全部点亮 */
  readonly single: boolean;
  readonly name: string;
}) {
  const lit = single ? stripes.length : LIT[tier];
  return (
    <span className={styles.mark} data-tier={tier}>
      <span className={styles.stripes}>
        {stripes.map((color, index) => (
          <span
            key={index}
            className={styles.stripe}
            data-lit={index < lit || undefined}
            style={{ '--stripe-color': color } as CSSProperties}
          />
        ))}
      </span>
      <span className={styles.name}>{name}</span>
    </span>
  );
}

interface AppleMarkProps {
  readonly tier: MusicQuality;
  readonly brand: MusicSourceBrand | undefined;
}

/** 无损与有损各一枚标识 */
function AppleGlyph({ tier, brand }: AppleMarkProps) {
  const glyph = lossyKbps('am', tier) === null ? brand?.lossless : brand?.lossy;
  return (
    glyph && (
      <svg className={styles.glyph} viewBox={glyph.viewBox} aria-hidden="true">
        <path d={glyph.path} />
      </svg>
    )
  );
}

function AppleMark({ tier, brand, label }: AppleMarkProps & { readonly label?: string | null }) {
  return (
    <span className={styles.apple}>
      <AppleGlyph tier={tier} brand={brand} />
      <span className={styles.appleName}>{label ?? tierName('am', tier)}</span>
    </span>
  );
}

/** 平台此刻在后端状态里的那一项；还没读到或没有时为 null */
function useSource(platform: MusicPlatform | undefined): MusicStatusSource | null {
  const read = useAtomValueRawSync(useService(musicStatusKey).state);
  return read.status === 'ready' && platform ? statusSource(read.music, platform) : null;
}

/** 平台给了斜条时的一档音质；没有给时为 null */
function stripeMark(source: MusicStatusSource | null, tier: MusicQuality, name: string): ReactNode {
  const stripes = source?.brand?.stripes;
  return stripes ? (
    <StripeMark
      stripes={stripes}
      tier={tier}
      single={source.capabilities.qualities.length === 1}
      name={name}
    />
  ) : null;
}

/**
 * 菜单、选项与列表里的一档音质：给了斜条的平台画徽章，与正在播放的那枚同一画法；Apple Music 在 `small` 尺寸或
 * `glyph` 为真时画标识与名称，否则只写名称。`label` 是无障碍名称，平台没有自己的徽章时直接写它。`small` 给
 * 列表与信息胶囊
 */
export function TierMark({
  platform,
  quality,
  label,
  size = 'default',
  glyph = false,
}: {
  readonly platform: MusicPlatform;
  readonly quality: MusicQuality;
  readonly label: string;
  readonly size?: 'default' | 'small';
  readonly glyph?: boolean;
}) {
  const source = useSource(platform);
  const name = tierName(platform, quality);
  const appleName = size === 'small' ? shortAppleName(name) : name;
  if (platform === 'am' && (glyph || size === 'small'))
    return (
      <span className={styles.tier} data-size={size} role="img" aria-label={label}>
        <AppleMark tier={quality} brand={source?.brand} label={appleName} />
      </span>
    );
  if (platform === 'am') return appleName;
  const mark = stripeMark(source, quality, name);
  if (!mark) return label;
  return (
    <span className={styles.tier} data-size={size} role="img" aria-label={label}>
      {mark}
    </span>
  );
}

/** Apple Music 一档音质的标识，给信息块作图标；平台的状态还没读到时不画 */
export function AppleTierIcon({ quality }: { readonly quality: MusicQuality }) {
  const source = useSource('am');
  return (
    source?.brand && (
      <span className={styles.icon}>
        <AppleGlyph tier={quality} brand={source.brand} />
      </span>
    )
  );
}

/** 版本与母带标记的图形，鼠标停留时显示名称；平台没有给这一项的图形时画 `children` */
export function EditionMark({
  platform,
  name,
  children,
}: {
  readonly platform: MusicPlatform;
  readonly name: string;
  readonly children: ReactNode;
}) {
  const glyph = useSource(platform)?.brand?.editions?.[name];
  if (!glyph) return children;
  return (
    <span className={styles.edition} role="img" aria-label={name} data-tip={name}>
      <svg viewBox={glyph.viewBox} aria-hidden="true">
        <path d={glyph.path} />
      </svg>
    </span>
  );
}

/** 徽章后面的规格：无损是位深与采样率，中间的斜杠画成与斜条同一斜度的细线；有损是比特率 */
function Spec({ text }: { readonly text: string }) {
  const [first, second] = text.split('/');
  return (
    <span className={styles.spec}>
      <span>{first}</span>
      {second && (
        <>
          <span className={styles.slash}>/</span>
          <span>{second}</span>
        </>
      )}
    </span>
  );
}

/**
 * 正在播放的在线曲目的音质徽章，看得出来自哪个平台：三道斜条的配色认平台，亮几道认音质，颜色由来源包的
 * `brand.stripes` 给；Apple Music 用它自己的标识（`brand.lossless`、`brand.lossy`）。补全的版本、已下载的文件与
 * 没有给斜条的平台（包括经 lxserver 的）用通用的格式标记
 */
export function SourceBadge({
  track,
  menu,
  showDetail = true,
  label,
  size,
  shortName = false,
}: Pick<FormatBadgeProps, 'size' | 'showDetail' | 'label'> & {
  readonly track: Track;
  readonly menu: QualityMenu;
  readonly shortName?: boolean;
}) {
  const platform = onlineRefOf(track.path)?.platform;
  const source = useSource(platform);
  const { tier } = menu;
  const apple = platform === 'am';
  // 标准档写读出来的实际比特率
  const mark =
    tier &&
    !menu.local &&
    (apple ? (
      <AppleMark
        tier={tier}
        brand={source?.brand}
        label={
          (menu.switching ? null : menu.mix?.badge) ??
          (shortName ? shortAppleName(tierName('am', tier)) : null)
        }
      />
    ) : (
      stripeMark(source, tier, tier === '128k' ? menu.badge : tierName(menu.platform, tier))
    ));
  if (!mark)
    return (
      <FormatBadge
        track={track}
        reading={menu.reading}
        size={size}
        showDetail={showDetail}
        label={label}
      />
    );
  // 斜条徽章的标准档，名称就是比特率，后面不再写一遍
  const spec =
    showDetail && label === undefined && (apple || tier !== '128k')
      ? formatBadge(track, menu.reading)?.detail
      : '';
  return (
    <span
      className={styles.badge}
      data-format-badge
      data-size={size}
      data-upright={apple || undefined}
    >
      <span className={styles.anchor} data-menu-anchor>
        {mark}
      </span>
      {spec && <Spec text={spec} />}
    </span>
  );
}
