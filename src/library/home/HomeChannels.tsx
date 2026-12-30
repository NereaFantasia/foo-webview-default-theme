import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  MenuButton,
  MenuDivider,
  MenuItem,
  MenuList,
  MenuTrigger,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Bone } from '../../kit/Bone.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  Add20Regular,
  Delete16Regular,
  Edit16Regular,
  EyeOff16Regular,
  Library16Regular,
  Pin16Regular,
  PinOff16Regular,
  Play16Regular,
  Save16Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useMemo, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ContextMenu } from '../../kit/context-menu/ContextMenu.tsx';
import type { ContextMenuEntry } from '../../kit/context-menu/contextMenuItems.ts';
import { Dialog, Menu } from '../../motion/Surfaces.tsx';
import { MENU_SURFACE_MOTION } from '../../motion/MenuMotion.tsx';
import type { TablePoint } from '../../table/tableItems.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import { PageNotice } from '../../kit/PageNotice.tsx';
import { MenuSurface } from '../../theme/MenuSurface.tsx';
import {
  CHANNEL_LIMIT,
  canAddChannel,
  channelWithQuery,
  type HomeChannel,
} from './homeChannels.ts';
import { HomeChannelCard, type ChannelCard } from './HomeChannelCard.tsx';
import { HomeChannelDialog } from './HomeChannelDialog.tsx';
import {
  HOME_CHANNEL_TEMPLATES,
  hiddenTemplatesAtom,
  hideTemplate,
  templateChannel,
  type HomeChannelDraft,
} from './homeChannelTemplates.ts';
import { useHomeServices } from './homeContext.ts';
import { HOME_PIN_LIMIT } from './homePins.ts';
import { HomeRail } from './HomeRail.tsx';
import { HomeRow } from './HomeRow.tsx';
import { SkeletonRail } from './HomeSkeleton.tsx';
import { TALL_SHAPE } from './HomeTallCard.tsx';

const useStyles = makeStyles({ notice: { marginBottom: tokens.spacingVerticalM } });
const keyOf = (card: ChannelCard) => card.channel.id;

interface CardMenu {
  readonly card: ChannelCard;
  readonly at: TablePoint;
  /** 卡上的结果还没取到或为空时不给，菜单里的播放置灰 */
  readonly play?: () => void;
}

/**
 * 我的频道：已保存的频道在前，照保存的次序；模板在后，已有同一查询的频道或设为不在首页显示的模板不出。
 * 新建频道在行尾的菜单里，可从任一模板起草
 */
export function HomeChannels({ rowWidth }: { readonly rowWidth: number }) {
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const home = useHomeServices();
  const store = useStore();
  const t = useAtomValueRawSync(translateAtom);
  const channels = useAtomValueRawSync(home.channels.state);
  const pins = useAtomValueRawSync(home.pins.state);
  const busy = useAtomValueRawSync(home.busy);
  const feed = useAtomValueRawSync(home.feed.state);
  const hidden = useAtomValueRawSync(hiddenTemplatesAtom);
  const [draft, setDraft] = useState<HomeChannelDraft | undefined>();
  const [editing, edit] = useState<HomeChannel | null | undefined>(undefined);
  const [deleting, remove] = useState<HomeChannel | null>(null);
  const [menu, setMenu] = useState<CardMenu | null>(null);
  // 开关菜单时沿用原来的卡片和渲染函数，避免重画整排拼图与倒影
  const { usable, saved, cards } = useMemo(() => {
    // 要播放统计的模板只在装了统计组件时出
    const usable = HOME_CHANNEL_TEMPLATES.filter(
      (template) => !template.statistics || feed.available === true,
    );
    const saved = channels.status === 'ready' ? channels.items : [];
    const cards: ChannelCard[] = [
      ...saved.map((channel) => ({ channel })),
      ...usable
        .filter(
          (template) => !hidden.includes(template.id) && !channelWithQuery(saved, template.query),
        )
        .map((template) => ({ channel: templateChannel(template, t(template.label)), template })),
    ];
    return { usable, saved, cards };
  }, [channels, feed.available, hidden, t]);
  const renderCard = useCallback(
    (card: ChannelCard) => (
      <HomeChannelCard card={card} onMenu={(at, play) => setMenu({ card, at, play })} />
    ),
    [],
  );
  const full = !canAddChannel(channels);
  const fullReason =
    saved.length >= CHANNEL_LIMIT ? t('home.channelsFull', { count: CHANNEL_LIMIT }) : undefined;
  const create = (next: HomeChannelDraft | undefined) => {
    setDraft(next);
    edit(null);
  };
  const target = menu?.card;
  const pinned =
    !!target &&
    pins.items.some((pin) => pin.kind === 'channel' && pin.subject === target.channel.id);
  const pinsFull = !pinned && pins.items.length >= HOME_PIN_LIMIT;
  const commands = (card: ChannelCard, play: (() => void) | undefined): ContextMenuEntry[] => {
    const { channel, template } = card;
    const playItem: ContextMenuEntry = {
      kind: 'command',
      id: 'play',
      label: t('album.play'),
      icon: <Play16Regular />,
      disabled: !play || busy,
      onSelect: () => play?.(),
    };
    if (template)
      return [
        playItem,
        {
          kind: 'command',
          id: 'save',
          label: t('home.saveAsChannel'),
          icon: <Save16Regular />,
          disabled: full,
          reason: fullReason,
          onSelect: () => create({ name: channel.name, query: channel.query, sort: channel.sort }),
        },
        {
          kind: 'command',
          id: 'hide',
          label: t('home.hideTemplate'),
          icon: <EyeOff16Regular />,
          onSelect: () => hideTemplate(store, template.id),
        },
      ];
    return [
      playItem,
      {
        kind: 'command',
        id: 'pin',
        label: t(pinned ? 'home.unpin' : 'home.pinToHome'),
        icon: pinned ? <PinOff16Regular /> : <Pin16Regular />,
        disabled: pins.readFailed || pinsFull,
        reason: pinsFull ? t('home.pinLimit', { count: HOME_PIN_LIMIT }) : undefined,
        onSelect: () =>
          void home.pins.toggle({ kind: 'channel', subject: channel.id, name: channel.name }),
      },
      {
        kind: 'command',
        id: 'edit',
        label: t('home.editChannel'),
        icon: <Edit16Regular />,
        disabled: channels.saving,
        onSelect: () => edit(channel),
      },
      {
        kind: 'command',
        id: 'delete',
        label: t('home.deleteChannel'),
        icon: <Delete16Regular />,
        disabled: channels.saving,
        onSelect: () => remove(channel),
      },
      {
        kind: 'command',
        id: 'autoplaylist',
        label: t('home.autoplaylist'),
        icon: <Library16Regular />,
        disabled: busy,
        onSelect: () => void home.createAutoplaylist(channel),
      },
    ];
  };
  const newChannel = (
    <MenuButton className={viewControls.field} icon={<Add20Regular />} disabledFocusable={full}>
      {t('home.newChannel')}
    </MenuButton>
  );
  const tail = (
    <Menu surfaceMotion={MENU_SURFACE_MOTION}>
      <MenuTrigger disableButtonEnhancement>
        {fullReason ? (
          <Tooltip content={fullReason} relationship="description">
            {newChannel}
          </Tooltip>
        ) : (
          newChannel
        )}
      </MenuTrigger>
      <MenuSurface>
        <MenuList aria-label={t('home.newChannel')}>
          {usable.map((template) => (
            <MenuItem
              key={template.id}
              onClick={() =>
                create({ name: t(template.label), query: template.query, sort: 'random' })
              }
            >
              {t(template.label)}
            </MenuItem>
          ))}
          <MenuDivider />
          <MenuItem onClick={() => create(undefined)}>{t('home.templateCustom')}</MenuItem>
        </MenuList>
      </MenuSurface>
    </Menu>
  );
  return (
    <HomeRow section="channels" title={t('home.channels')} tail={tail}>
      {channels.status === 'failed' && (
        <PageNotice
          className={classes.notice}
          intent="error"
          action={{ label: t('album.retry'), run: () => void home.channels.retry() }}
        >
          {t('home.channelsFailed')}
        </PageNotice>
      )}
      {channels.status === 'loading' ? (
        <SkeletonRail
          id="channels"
          label={t('home.channels')}
          rowWidth={rowWidth}
          shape={TALL_SHAPE}
          items={TALL_SHAPE.per + 1}
        >
          <Bone
            width="var(--rail-item)"
            height="calc(var(--rail-item) * 4 / 3)"
            radius="var(--radius-card)"
          />
        </SkeletonRail>
      ) : cards.length ? (
        <HomeRail
          id="channels"
          label={t('home.channels')}
          rowWidth={rowWidth}
          shape={TALL_SHAPE}
          items={cards}
          keyOf={keyOf}
          render={renderCard}
        />
      ) : (
        channels.status === 'ready' && <p>{t('home.noChannels')}</p>
      )}
      <ContextMenu
        modal
        at={menu?.at ?? null}
        title={target?.channel.name ?? ''}
        targetKey={target?.channel.id ?? ''}
        backLabel={t('context.back')}
        onClose={() => setMenu(null)}
        isCurrent={() => !!target && cards.some((card) => card.channel.id === target.channel.id)}
        items={menu ? commands(menu.card, menu.play) : []}
      />
      {editing !== undefined && (
        <HomeChannelDialog channel={editing} draft={draft} onClose={() => edit(undefined)} />
      )}
      <Dialog
        open={!!deleting}
        onOpenChange={(_, data) => {
          if (!data.open && !channels.saving) remove(null);
        }}
      >
        <DialogSurface>
          <DialogBody>
            <DialogTitle>{t('home.deleteChannel')}</DialogTitle>
            <DialogContent>
              {t('home.deleteQuestion', { name: deleting?.name ?? '' })}
              {channels.saveFailed && <p role="alert">{t('home.savedFailed')}</p>}
            </DialogContent>
            <DialogActions>
              <Button
                appearance="primary"
                disabled={channels.saving}
                onClick={() => {
                  if (deleting)
                    void home.channels.remove(deleting.id).then((ok) => {
                      if (ok) remove(null);
                    });
                }}
              >
                {t('home.deleteChannel')}
              </Button>
              <Button
                className={viewControls.field}
                data-dialog-focus
                disabled={channels.saving}
                onClick={() => remove(null)}
              >
                {t('common.cancel')}
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </HomeRow>
  );
}
