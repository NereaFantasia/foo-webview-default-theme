import {
  Button,
  MenuDivider,
  MenuGroup,
  MenuGroupHeader,
  MenuItem,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
} from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ClosedCaption20Filled,
  ClosedCaption16Regular,
  ClosedCaption20Regular,
} from '@fluentui/react-icons';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import type { ReactElement } from 'react';
import type { MessageKey } from '../../i18n/en.ts';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import type { Translate } from '../../i18n/translate.ts';
import { Menu } from '../../motion/Surfaces.tsx';
import { languageName } from '../../playback/AudioStreamMenu.tsx';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import type { SubtitleFormat } from './subtitleParse.ts';
import {
  chooseSubtitleStyle,
  SUBTITLE_BACKGROUNDS,
  SUBTITLE_EFFECTS,
  SUBTITLE_POSITIONS,
  SUBTITLE_SIZES,
  subtitleStyleAtom,
  type SubtitleStyle,
} from './subtitleStyle.ts';
import type {
  SubtitleNotice,
  SubtitleOrigin,
  SubtitleSource,
  SubtitlesService,
} from './subtitles.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

const RADIO = 'subtitle';
/** 「字幕偏移」每次调整的秒数 */
const OFFSET_STEP = 0.1;

/** 加载失败时视频页给的提示 */
export const SUBTITLE_NOTICES: Readonly<Record<SubtitleNotice, MessageKey>> = {
  denied: 'subtitles.denied',
  failed: 'subtitles.failed',
  empty: 'subtitles.empty',
  trackUnsupported: 'subtitles.trackUnsupported',
  trackFailed: 'subtitles.trackFailed',
  trackEmpty: 'subtitles.trackEmpty',
};

const ORIGINS: Readonly<Record<SubtitleOrigin, MessageKey>> = {
  file: 'subtitles.external',
  embedded: 'subtitles.embedded',
  online: 'subtitles.online',
};

/** 位图字幕的编码名换成常用叫法，其余原样显示 */
const BITMAP_CODECS: Readonly<Record<string, string>> = {
  'S_HDMV/PGS': 'PGS',
  S_VOBSUB: 'VobSub',
  S_DVBSUB: 'DVB',
};

/**
 * 菜单主行与按键提示里的字幕名：语言名，认不出语言时是文件名。内嵌轨同一种语言常有几条（简体与繁体、全文与只译外语），
 * 所以语言名后面带上轨道名；两者都没有时写「字幕轨 n」
 */
export function subtitleName(
  source: Pick<SubtitleSource, 'name' | 'language' | 'track'>,
  locale: string,
  t: Translate,
): string {
  const language = languageName(source.language ?? undefined, locale);
  if (!source.track) return language ?? source.name;
  const name = source.name.trim();
  if (language && name && name.toLowerCase() !== language.toLowerCase())
    return t('subtitles.named', { language, name });
  return language ?? (name || t('subtitles.track', { n: source.track.number }));
}

function formatText(format: SubtitleFormat, t: Translate): string {
  if (format === 'ass') return t('subtitles.formatAss');
  return format === 'vtt' ? 'WebVTT' : 'SRT';
}

/** 副行：来源与格式，ASS 注明样式没有显示。在线字幕随详情以条目给出，没有文件格式，只写来源 */
function detailText(source: SubtitleSource, t: Translate): string {
  const origin = t(ORIGINS[source.origin]);
  return source.origin === 'online'
    ? origin
    : `${origin}${FACT_GAP}${formatText(source.format, t)}`;
}

function offsetText(seconds: number, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: 'second',
    signDisplay: 'exceptZero',
    maximumFractionDigits: 1,
  }).format(seconds);
}

/**
 * 「字幕样式」子菜单，与设置页共用一份偏好。选了不收起菜单，便于对照画面上的字幕。
 * 字体与颜色只在设置里调，`onMore` 去那里
 */
function StyleSubmenu({ onMore }: { readonly onMore: (() => void) | null }) {
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  const store = useStore();
  const style = useAtomValueRawSync(subtitleStyleAtom);
  const percent = new Intl.NumberFormat(locale, { style: 'percent' });
  const radio = (
    name: keyof SubtitleStyle,
    value: string | number,
    label: string,
    patch: Partial<SubtitleStyle>,
  ) => (
    <MenuItemRadio
      key={value}
      name={name}
      value={String(value)}
      persistOnClick
      onClick={() => chooseSubtitleStyle(store, patch)}
    >
      {label}
    </MenuItemRadio>
  );
  return (
    <Menu
      checkedValues={{
        size: [String(style.size)],
        effect: [style.effect],
        background: [style.background],
        position: [style.position],
      }}
    >
      <MenuTrigger disableButtonEnhancement>
        <MenuItem>{t('subtitles.style')}</MenuItem>
      </MenuTrigger>
      <MenuSurface>
        <MenuList>
          <MenuGroup>
            <MenuGroupHeader>{t('subtitles.size')}</MenuGroupHeader>
            {SUBTITLE_SIZES.map((size) =>
              radio('size', size, percent.format(size / 100), { size }),
            )}
          </MenuGroup>
          <MenuDivider />
          <MenuGroup>
            <MenuGroupHeader>{t('subtitles.effect')}</MenuGroupHeader>
            {SUBTITLE_EFFECTS.map((effect) =>
              radio('effect', effect, t(`subtitles.effect.${effect}`), { effect }),
            )}
          </MenuGroup>
          <MenuDivider />
          <MenuGroup>
            <MenuGroupHeader>{t('subtitles.background')}</MenuGroupHeader>
            {SUBTITLE_BACKGROUNDS.map((background) =>
              radio('background', background, t(`subtitles.background.${background}`), {
                background,
              }),
            )}
          </MenuGroup>
          <MenuDivider />
          <MenuGroup>
            <MenuGroupHeader>{t('subtitles.position')}</MenuGroupHeader>
            {SUBTITLE_POSITIONS.map((position) =>
              radio('position', position, t(`subtitles.position.${position}`), { position }),
            )}
          </MenuGroup>
          {onMore && (
            <>
              <MenuDivider />
              <MenuItem onClick={onMore}>{t('subtitles.moreSettings')}</MenuItem>
            </>
          )}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 字幕菜单：关闭、各条字幕、加载字幕文件、字幕偏移与字幕样式；`children` 是触发它的元素 */
function SubtitleMenu({
  subtitles,
  children,
}: {
  readonly subtitles: SubtitlesService;
  readonly children: ReactElement;
}) {
  const state = useAtomValueRawSync(subtitles.state);
  const t = useAtomValueRawSync(translateAtom);
  const locale = useAtomValueRawSync(localeAtom).active;
  return (
    <Menu checkedValues={{ [RADIO]: [state.selected ?? ''] }}>
      <MenuTrigger disableButtonEnhancement>{children}</MenuTrigger>
      <MenuSurface>
        <MenuList>
          <MenuItemRadio name={RADIO} value="" onClick={() => void subtitles.select(null)}>
            {t('subtitles.off')}
          </MenuItemRadio>
          {state.sources.map((source) => (
            <MenuItemRadio
              key={source.path}
              name={RADIO}
              value={source.path}
              subText={detailText(source, t)}
              onClick={() => void subtitles.select(source.path)}
            >
              {subtitleName(source, locale, t)}
            </MenuItemRadio>
          ))}
          {state.unavailable.map((item) => (
            <MenuItemRadio
              key={item.track.id}
              name={RADIO}
              value={`unavailable:${item.track.id}`}
              disabled
              subText={[
                t('subtitles.embedded'),
                BITMAP_CODECS[item.track.codec] ?? item.track.codec,
                t('subtitles.unsupported'),
              ].join(FACT_GAP)}
            >
              {subtitleName(item, locale, t)}
            </MenuItemRadio>
          ))}
          {state.loginRequired && (
            <MenuItemRadio name={RADIO} value="login" disabled>
              {t('subtitles.loginRequired')}
            </MenuItemRadio>
          )}
          {state.denied && <MenuItem disabled>{t('subtitles.denied')}</MenuItem>}
          <MenuDivider />
          <MenuItem
            onClick={() => void subtitles.load(t('subtitles.loadTitle'), t('subtitles.fileType'))}
          >
            {t('subtitles.load')}
          </MenuItem>
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <MenuItem
                disabled={state.selected === null}
                secondaryContent={offsetText(state.offset, locale)}
              >
                {t('subtitles.offset')}
              </MenuItem>
            </MenuTrigger>
            <MenuSurface>
              <MenuList>
                <MenuItem persistOnClick onClick={() => subtitles.nudge(-OFFSET_STEP)}>
                  {t('subtitles.earlier', { seconds: OFFSET_STEP })}
                </MenuItem>
                <MenuItem persistOnClick onClick={() => subtitles.nudge(OFFSET_STEP)}>
                  {t('subtitles.later', { seconds: OFFSET_STEP })}
                </MenuItem>
                <MenuDivider />
                <MenuItem disabled={state.offset === 0} onClick={subtitles.resetOffset}>
                  {t('subtitles.reset')}
                </MenuItem>
              </MenuList>
            </MenuSurface>
          </Menu>
          <StyleSubmenu onMore={subtitles.openSettings} />
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}

/** 视频页控制条上的键：正在播本地视频时出现，字幕开着时图标是实心的 */
export function SubtitleButton({ subtitles }: { readonly subtitles: SubtitlesService }) {
  const state = useAtomValueRawSync(subtitles.state);
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  if (!state.video) return null;
  return (
    <SubtitleMenu subtitles={subtitles}>
      <Tooltip content={t('subtitles.label')} relationship="label">
        <Button
          appearance="subtle"
          className={controls.icon}
          icon={state.selected ? <ClosedCaption20Filled /> : <ClosedCaption20Regular />}
          aria-label={t('subtitles.label')}
        />
      </Tooltip>
    </SubtitleMenu>
  );
}

/** 菜单里的「字幕」子菜单，用在视频画面的右键菜单与「视频选项」里 */
export function SubtitleSubmenu({ subtitles }: { readonly subtitles: SubtitlesService }) {
  const state = useAtomValueRawSync(subtitles.state);
  const t = useAtomValueRawSync(translateAtom);
  if (!state.video) return null;
  return (
    <SubtitleMenu subtitles={subtitles}>
      <MenuItem icon={<ClosedCaption16Regular />}>{t('subtitles.label')}</MenuItem>
    </SubtitleMenu>
  );
}
