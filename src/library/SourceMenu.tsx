import {
  MenuButton,
  MenuDivider,
  MenuItemRadio,
  MenuList,
  MenuTrigger,
  mergeClasses,
  Spinner,
} from '@fluentui/react-components';
import { useAtomValueRawSync } from 'jotai/react';
import { Fragment, type ReactElement, type ReactNode } from 'react';
import { localeAtom, translateAtom } from '../i18n/locale.ts';
import { ReasonTooltip } from '../kit/ReasonTooltip.tsx';
import { MENU_SURFACE_MOTION } from '../motion/MenuMotion.tsx';
import { Menu } from '../motion/Surfaces.tsx';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { MenuSurface } from '../theme/MenuSurface.tsx';

export interface SourceChoice<T extends string> {
  readonly value: T;
  readonly label: string;
  /** 键上与选项前的小标记，如平台 LOGO */
  readonly mark: ReactElement;
  /** 写在选项右端的个数；不知道时不给 */
  readonly count?: number | null;
  /** 选不上的原因，写在提示里；给了时这一项置灰 */
  readonly unavailable?: string | undefined;
}

/**
 * 来源单选菜单，键上写当前来源；首页、收藏页、搜索结果页与搜索下拉共用。`dividerBefore` 这一项上方隔一道分隔线，
 * `footer` 排在选项之后、同样隔一道，
 * `busy` 时键上的标记换成转圈。`attribute` 是键与选项上的 data 属性名：键带当前值，选项带各自的值
 */
export function SourceMenu<T extends string>({
  choices,
  selected,
  onChoose,
  busy = false,
  footer,
  dividerBefore,
  attribute,
  titleClass,
  menuData,
}: {
  readonly choices: readonly SourceChoice<T>[];
  readonly selected: T;
  onChoose(value: T): void;
  readonly busy?: boolean;
  readonly footer?: ReactNode;
  readonly dividerBefore?: T | undefined;
  readonly attribute: string;
  /** 给了时键当区标题用：小号、不画标记（标记由标题另画），样式按这个类 */
  readonly titleClass?: string;
  /** 菜单弹出层上另写的 data 属性。浮层里的来源菜单靠它让浮层认出焦点与按下没有离开自己 */
  readonly menuData?: Readonly<Record<`data-${string}`, string>> | undefined;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const { active: locale } = useAtomValueRawSync(localeAtom);
  const format = new Intl.NumberFormat(locale);
  const controls = useViewControlStyles();
  const current = choices.find((choice) => choice.value === selected);
  return (
    <Menu
      surfaceMotion={MENU_SURFACE_MOTION}
      checkedValues={{ source: [selected] }}
      onCheckedValueChange={(_, data) => {
        const next = choices.find((choice) => data.checkedItems.includes(choice.value));
        if (next && !next.unavailable) onChoose(next.value);
      }}
    >
      <MenuTrigger disableButtonEnhancement>
        <MenuButton
          appearance="subtle"
          size={titleClass ? 'small' : 'medium'}
          className={mergeClasses(controls.icon, titleClass)}
          aria-label={t('online.sourceButton', { source: current?.label ?? '' })}
          icon={busy ? <Spinner size="extra-tiny" /> : titleClass ? undefined : current?.mark}
          {...{ [`data-${attribute}`]: selected }}
        >
          {current?.label}
        </MenuButton>
      </MenuTrigger>
      <MenuSurface {...menuData}>
        <MenuList aria-label={t('online.source')}>
          {choices.map((choice) => (
            <Fragment key={choice.value}>
              {choice.value === dividerBefore && <MenuDivider />}
              <ReasonTooltip reason={choice.unavailable}>
                <MenuItemRadio
                  name="source"
                  value={choice.value}
                  icon={choice.mark}
                  disabled={choice.unavailable !== undefined}
                  secondaryContent={choice.count ? format.format(choice.count) : undefined}
                  {...{ [`data-${attribute}-option`]: choice.value }}
                >
                  {choice.label}
                </MenuItemRadio>
              </ReasonTooltip>
            </Fragment>
          ))}
          {footer && (
            <>
              <MenuDivider />
              {footer}
            </>
          )}
        </MenuList>
      </MenuSurface>
    </Menu>
  );
}
