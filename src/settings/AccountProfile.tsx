import {
  Avatar,
  Body1,
  Button,
  Caption1,
  makeStyles,
  Spinner,
  tokens,
} from '@fluentui/react-components';
import { Checkmark16Regular, Copy16Regular, Person20Regular } from '@fluentui/react-icons';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState, type CSSProperties } from 'react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { FadeImage, fadeImageSlot } from '../kit/FadeImage.tsx';
import { Tooltip } from '../kit/Tooltip.tsx';
import { useService } from '../kit/useService.ts';
import { accountProfilesKey, type AccountProfileState } from '../playback/accountProfiles.ts';
import { musicClientKey } from '../playback/musicClient.ts';
import type {
  MusicAccountBadge,
  MusicAccountLevel,
  MusicAccountLocale,
  MusicAccountProfile,
  MusicAccountTask,
} from '../server/musicAccount.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import type { MusicSourceBrand } from '../server/musicSource.ts';
import { SettingsRow } from './SettingsRow.tsx';
import { useCopyAction } from './useCopyAction.ts';
import styles from './AccountProfile.module.css';

// 账号卡的资料部分：卡头的头像与徽章、展开区。各部分有就画、没有不画，各家的叫法由来源包写好

/** 强调色经这个变量交给样式；没有平台标识时样式回退到主题的品牌色 */
const accentStyle = (brand: MusicSourceBrand | undefined): CSSProperties | undefined =>
  brand ? ({ '--account-accent': brand.color } as CSSProperties) : undefined;

const cssUrl = (url: string) => `url(${JSON.stringify(url)})`;

const useStyles = makeStyles({
  // 平台强调色的主按钮：只在非强制颜色模式下换底色，悬停与按下各混入一档前景色
  action: {
    minWidth: '96px',
    '@media (forced-colors: none)': {
      backgroundColor: 'var(--account-accent, var(--account-accent-fallback))',
      color: tokens.colorNeutralForegroundOnBrand,
      ':hover': {
        backgroundColor:
          'color-mix(in srgb, var(--account-accent, var(--account-accent-fallback)) 88%, var(--colorNeutralForeground1))',
        color: tokens.colorNeutralForegroundOnBrand,
      },
      ':hover:active': {
        backgroundColor:
          'color-mix(in srgb, var(--account-accent, var(--account-accent-fallback)) 78%, var(--colorNeutralForeground1))',
        color: tokens.colorNeutralForegroundOnBrand,
      },
    },
  },
});

/** 资料的文字语言：中文界面取简体中文，其余取英文 */
function accountLocale(tag: string): MusicAccountLocale {
  return tag.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en';
}

/**
 * 这个平台的账号资料：先出上次的，登录后打开账号卡与界面语言变了时后台重取。`active` 为假（没登录）时不取
 */
export function useAccountProfile(platform: MusicPlatform, active: boolean) {
  const profiles = useService(accountProfilesKey);
  const { active: tag } = useAtomValueRawSync(localeAtom);
  const locale = accountLocale(tag);
  const state = useAtomValueRawSync(profiles.profile(platform));
  useEffect(() => {
    if (active) profiles.refresh(platform, locale);
  }, [profiles, platform, locale, active]);
  return {
    state,
    locale,
    retry: () => profiles.refresh(platform, locale),
    replace: (profile: MusicAccountProfile) => profiles.apply(platform, profile),
  };
}

/** 卡头的图标位：登录后是头像加平台小 LOGO，没登录是平台 LOGO，没有平台标识时是人像图标 */
export function AccountIcon({
  brand,
  signedIn,
  avatar,
  name,
}: {
  readonly brand: MusicSourceBrand | undefined;
  readonly signedIn: boolean;
  readonly avatar: string | null;
  readonly name: string;
}) {
  if (signedIn)
    return (
      <span className={styles.avatar}>
        <Avatar
          size={32}
          name={name}
          image={avatar ? fadeImageSlot(avatar) : undefined}
          color="colorful"
        />
        {brand && (
          <span className={styles.mini}>
            <FadeImage className={styles.logoImage} src={brand.logo} alt="" />
          </span>
        )}
      </span>
    );
  if (!brand) return <Person20Regular />;
  return (
    <span className={styles.logo}>
      <FadeImage className={styles.logoImage} src={brand.logo} alt="" />
    </span>
  );
}

/** 字形徽章的字体按地址登记一次；React 按 `href` 去重同一份样式 */
function glyphFamily(font: string): string {
  let hash = 0;
  for (const char of font) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) | 0;
  return `account-glyph-${(hash >>> 0).toString(36)}`;
}

function Badge({ badge }: { readonly badge: MusicAccountBadge }) {
  if (badge.kind === 'image')
    return <FadeImage className={styles.badgeImage} src={badge.src} alt={badge.label} />;
  const family = glyphFamily(badge.font);
  return (
    <>
      <style href={family} precedence="default">
        {`@font-face{font-family:"${family}";src:${cssUrl(badge.font)};}`}
      </style>
      <i
        className={styles.glyph}
        style={{ fontFamily: `"${family}"` }}
        role="img"
        aria-label={badge.label}
      >
        {badge.glyph}
      </i>
    </>
  );
}

/** 卡头说明行：徽章与等级之类的短文字；资料没读到时没有 */
export function AccountBadges({ profile }: { readonly profile: MusicAccountProfile }) {
  if (!profile.badges.length && !profile.meta) return null;
  return (
    <span className={styles.badges}>
      {profile.badges.map((badge) => (
        <Badge key={`${badge.kind}:${badge.label}`} badge={badge} />
      ))}
      {profile.meta && <span>{profile.meta}</span>}
    </span>
  );
}

/** 展开区：读的时候转圈，失败写原因与重试，读到后按资料画各部分，最后是各行 */
export function AccountProfilePanel({
  platform,
  brand,
  state,
  locale,
  onRetry,
  onReplace,
}: {
  readonly platform: MusicPlatform;
  readonly brand: MusicSourceBrand | undefined;
  readonly state: AccountProfileState;
  readonly locale: MusicAccountLocale;
  readonly onRetry: () => void;
  readonly onReplace: (profile: MusicAccountProfile) => void;
}) {
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  if (state.status !== 'ready')
    return (
      <div className={styles.panel}>
        {state.status === 'loading' ? (
          <Spinner size="tiny" aria-label={t('album.loading')} />
        ) : (
          <div className={styles.status}>
            <Body1>{t('settings.account.loadFailed')}</Body1>
            <Button className={controls.field} onClick={onRetry}>
              {t('album.retry')}
            </Button>
          </div>
        )}
      </div>
    );
  const { profile } = state;
  const rewards = profile.tasks.filter((task) => task.progress.kind === 'reward');
  const cards = profile.tasks.filter((task) => task.progress.kind !== 'reward');
  const background = profile.background;
  return (
    <>
      <div className={styles.panel} style={accentStyle(brand)}>
        {background?.layout === 'hero' && (
          <>
            <span
              className={styles.backdropBlur}
              style={{ backgroundImage: cssUrl(background.src) }}
              aria-hidden
            />
            <span className={styles.backdropScrim} aria-hidden />
            <span
              className={styles.backdropHero}
              style={{ backgroundImage: cssUrl(background.src) }}
              aria-hidden
            />
            <span className={styles.heroSpacer} aria-hidden />
          </>
        )}
        {background?.layout === 'banner' && (
          <span
            className={styles.banner}
            style={{ backgroundImage: cssUrl(background.src) }}
            aria-hidden
          />
        )}
        {profile.stats.length > 0 && (
          <div className={styles.stats}>
            {profile.stats.map((stat) => (
              <div key={stat.label} className={styles.stat}>
                <span className={styles.statValue}>{stat.value}</span>
                <Caption1 className={styles.secondary}>{stat.label}</Caption1>
              </div>
            ))}
          </div>
        )}
        {profile.tags.length > 0 && (
          <div className={styles.tags}>
            {profile.tags.map((tag) => (
              <span
                key={tag.text}
                className={tag.accent ? `${styles.tag} ${styles.tagAccent}` : styles.tag}
              >
                {tag.text}
              </span>
            ))}
          </div>
        )}
        {profile.level && <Level level={profile.level} />}
        {profile.tasksTitle && profile.tasks.length > 0 && (
          <span className={styles.sectionTitle}>{profile.tasksTitle}</span>
        )}
        {rewards.length > 0 && (
          <div className={styles.rewards}>
            {rewards.map((task) => (
              <Reward key={task.id} task={task} />
            ))}
          </div>
        )}
        {cards.length > 0 && (
          <div className={styles.cards}>
            {cards.map((task) => (
              <TaskCard
                key={task.id}
                platform={platform}
                task={task}
                locale={locale}
                onReplace={onReplace}
              />
            ))}
          </div>
        )}
      </div>
      {profile.rows.map((row) => (
        <SettingsRow key={row.label} title={row.label} description={row.detail ?? undefined}>
          {() => (
            <span className={styles.value}>
              {row.badge && <Badge badge={row.badge} />}
              {row.value && <Body1>{row.value}</Body1>}
              {row.copy && row.value && <CopyButton text={row.value} label={row.label} />}
            </span>
          )}
        </SettingsRow>
      ))}
    </>
  );
}

function Level({ level }: { readonly level: MusicAccountLevel }) {
  const head = (
    <div className={styles.levelHead}>
      {level.badge && <Badge badge={level.badge} />}
      {level.title && <Body1 className={styles.strong}>{level.title}</Body1>}
      {level.detail &&
        (level.progress ? (
          <Caption1 className={styles.secondary}>{level.detail}</Caption1>
        ) : (
          <Body1>{level.detail}</Body1>
        ))}
    </div>
  );
  if (!level.progress) return head;
  return (
    <div className={`${styles.level} ${styles.levelCard}`}>
      {head}
      <div className={styles.progress}>
        <Caption1>{level.progress.from}</Caption1>
        <span className={styles.bar}>
          <span className={styles.barFill} style={{ width: `${level.progress.ratio * 100}%` }} />
        </span>
        <Caption1>{level.progress.to}</Caption1>
      </div>
      {level.note && <Caption1 className={styles.secondary}>{level.note}</Caption1>}
    </div>
  );
}

function Reward({ task }: { readonly task: MusicAccountTask }) {
  if (task.progress.kind !== 'reward') return null;
  const { value, done, caption, color } = task.progress;
  return (
    <div className={styles.reward}>
      <span className={styles.rewardDot} style={{ backgroundColor: color }}>
        {done ? <Checkmark16Regular /> : value}
      </span>
      <Body1>{task.title}</Body1>
      {done ? (
        <span className={styles.rewardChip}>{caption}</span>
      ) : (
        <Caption1 className={styles.secondary}>{caption}</Caption1>
      )}
    </div>
  );
}

function TaskCard({
  platform,
  task,
  locale,
  onReplace,
}: {
  readonly platform: MusicPlatform;
  readonly task: MusicAccountTask;
  readonly locale: MusicAccountLocale;
  readonly onReplace: (profile: MusicAccountProfile) => void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const client = useService(musicClientKey);
  const classes = useStyles();
  const controls = useViewControlStyles();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const { progress, action } = task;
  const run = () => {
    setPending(true);
    setFailed(false);
    void client
      .checkIn(platform, task.id, locale)
      .then(onReplace, () => setFailed(true))
      .finally(() => setPending(false));
  };
  return (
    <div className={styles.card}>
      <div className={styles.cardHead}>
        <Body1 className={styles.strong}>{task.title}</Body1>
        <Caption1 className={styles.secondary}>
          {task.detail.map((part, index) => (
            <span key={index} className={part.accent ? styles.accentText : undefined}>
              {part.text}
            </span>
          ))}
        </Caption1>
      </div>
      {progress.kind === 'streak' && (
        <div className={styles.track}>
          <span className={styles.trackLine} />
          <span
            className={styles.trackFill}
            style={{ width: `calc((100% - 32px) * ${progress.fill})` }}
          />
          {progress.nodes.map((node, index) => (
            <span
              key={node.label}
              className={
                index < progress.reached ? `${styles.node} ${styles.reached}` : styles.node
              }
            >
              {node.label}
              {node.tag && <span className={styles.nodeTag}>{node.tag}</span>}
            </span>
          ))}
        </div>
      )}
      {progress.kind === 'days' && (
        <div className={styles.days}>
          {progress.days.map((day) =>
            day.today ? (
              <span
                key={day.label}
                className={
                  day.done ? `${styles.day} ${styles.todayDone}` : `${styles.day} ${styles.today}`
                }
              >
                {day.done ? <Checkmark16Regular aria-label={day.label} /> : day.label}
              </span>
            ) : (
              <span
                key={day.label}
                className={day.done ? `${styles.day} ${styles.dayDone}` : styles.day}
              >
                {day.label}
              </span>
            ),
          )}
        </div>
      )}
      {action && (
        <div className={styles.action}>
          {action.done ? (
            <Button
              shape="circular"
              className={controls.field}
              disabled
              icon={<Checkmark16Regular />}
            >
              {action.doneLabel}
            </Button>
          ) : (
            <Button
              shape="circular"
              appearance="primary"
              className={classes.action}
              disabledFocusable={pending}
              icon={pending ? <Spinner size="tiny" /> : undefined}
              onClick={run}
            >
              {action.label}
            </Button>
          )}
          {failed && (
            <span className={styles.error} role="alert">
              {t('settings.account.actionFailed', { action: action.label })}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function CopyButton({ text, label }: { readonly text: string; readonly label: string }) {
  const t = useAtomValueRawSync(translateAtom);
  const { outcome, copy } = useCopyAction();
  const controls = useViewControlStyles();
  return (
    <Tooltip
      content={`${t(outcome === 'copied' ? 'settings.copied' : 'settings.copy')} ${label}`}
      relationship="label"
    >
      <Button
        appearance="subtle"
        className={controls.icon}
        icon={outcome === 'copied' ? <Checkmark16Regular /> : <Copy16Regular />}
        onClick={() => void copy(text)}
      />
    </Tooltip>
  );
}
