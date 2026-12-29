import { COLUMN_PREFS } from '../../table/columns/columnMigration.ts';
import { Button, Spinner, makeStyles, tokens } from '@fluentui/react-components';
import { Tooltip } from '../../kit/Tooltip.tsx';
import {
  ArrowClockwise20Regular,
  Edit20Regular,
  Play20Filled,
  Save20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync, useStore } from 'jotai/react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { PageProps } from '../../nav/places.ts';
import { createSnapshotSlot } from '../../nav/navHistory.ts';
import { trackNumberText } from '../../table/cellText.ts';
import { createColumnsModel } from '../../table/columns/columnsModel.ts';
import { createRowSelection } from '../../table/rowSelection.ts';
import type { TableArtwork } from '../../table/tableItems.ts';
import { TrackTable, type TrackTableHandle } from '../../table/TrackTable.tsx';
import { tableViewCodec, useTableSnapshot, type TableView } from '../../table/useTableSnapshot.ts';
import { PrimaryPlayButton } from '../../theme/PrimaryPlayButton.tsx';
import { libraryTracksAtom } from '../libraryTracks.ts';
import { SongArt } from '../SongArt.tsx';
import { buildSongsView } from '../songs/songsView.ts';
import { HomeChannelDialog } from './HomeChannelDialog.tsx';
import { CHANNEL_LIMIT, canAddChannel, channelWithQuery } from './homeChannels.ts';
import { templateChannel, templateOfChannel } from './homeChannelTemplates.ts';
import { HomeContext, useHomeServices } from './homeContext.ts';
import { useChannelQuery } from './useChannelQuery.ts';
import type { ChannelQueryService } from './channelQuery.ts';
import styles from './ChannelPage.module.css';
import { useService } from '../../kit/useService.ts';
import { rowsOf } from '../../table/rangeSelection.ts';
import { dragTracks } from '../trackDrag.ts';
import { albumListKey } from '../album-list/albumList.ts';
import { albumDetailKey } from '../album-detail/albumDetail.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { PageNotice } from '../../kit/PageNotice.tsx';

const useStyles = makeStyles({ notice: { marginInline: tokens.spacingHorizontalXL } });

const CHANNEL_SLOT = createSnapshotSlot<TableView<string>>({
  name: 'channel',
  codec: tableViewCodec({
    encode: (id: string) => id,
    decode: (value) => (typeof value === 'string' ? value : undefined),
  }),
});

export function ChannelPage({ place }: PageProps) {
  const home = useContext(HomeContext);
  return home ? <ChannelSession key={place.subject} id={place.subject ?? ''} /> : null;
}

function ChannelSession({ id }: { readonly id: string }) {
  const query = useChannelQuery();
  return query ? <ChannelContent id={id} query={query} /> : null;
}
function ChannelContent({
  id,
  query,
}: {
  readonly id: string;
  readonly query: ChannelQueryService;
}) {
  const viewControls = useViewControlStyles();
  const classes = useStyles();
  const home = useHomeServices();
  const t = useAtomValueRawSync(translateAtom);
  const store = useStore();
  const albumList = useService(albumListKey);
  const albumDetail = useService(albumDetailKey);
  const channels = useAtomValueRawSync(home.channels.state);
  // 模板不用先保存，按随机排序直接当频道打开；已经存成频道的模板显示存下的那一条
  const template = templateOfChannel(id);
  const saved = template
    ? channelWithQuery(channels.items, template.query)
    : channels.items.find((item) => item.id === id);
  const channel = saved ?? (template && templateChannel(template, t(template.label)));
  const result = useAtomValueRawSync(query.state);
  const library = useAtomValueRawSync(libraryTracksAtom);
  const [editing, edit] = useState(false);
  const handle = useRef<TrackTableHandle>(null);
  useEffect(() => albumList.tracks.want(), [albumList]);
  useEffect(() => {
    query.setQuery(channel?.query ?? '', channel?.sort ?? 'album', true);
  }, [query, channel?.query, channel?.sort]);
  const view = useMemo(
    () =>
      buildSongsView(
        result.tracks.flatMap((track) => track.handle ?? []),
        library.byHandle,
        null,
      ),
    [result.tracks, library.byHandle],
  );
  const [columns] = useState(() =>
    createColumnsModel(store, {
      ...COLUMN_PREFS.channel,
      offered: ['status', 'art', 'title', 'artist', 'album', 'duration', 'rating'],
    }),
  );
  const [selection] = useState(() => createRowSelection(store, { total: 0 }));
  useEffect(() => {
    selection.clear();
    selection.setTotal(view.items.length);
  }, [selection, view.items]);
  const artwork = useCallback<TableArtwork>(
    (track, size) => <SongArt album={albumDetail.findAlbum(track) ?? undefined} size={size} />,
    [albumDetail],
  );
  useTableSnapshot(CHANNEL_SLOT, {
    handle,
    items: view.items,
    keepSelection: true,
    ready: result.status === 'ready' && library.status === 'ready',
    extra: () => id,
  });
  const play = (row: number) => {
    const track = view.trackAt(row);
    if (channel && track) void home.playChannel(channel, { row, handle: track.handle });
  };
  if (!template && channels.status === 'loading')
    return <Spinner size="tiny" label={t('album.loading')} />;
  if (!template && channels.status === 'failed')
    return (
      <section className={styles.root}>
        <PageNotice
          className={classes.notice}
          intent="error"
          action={{ label: t('album.retry'), run: () => void home.channels.retry() }}
        >
          {t('home.channelsFailed')}
        </PageNotice>
      </section>
    );
  if (!channel) return <p>{t('home.channelMissing')}</p>;
  const failed =
    result.status === 'failed' || result.status === 'unavailable' || library.status === 'failed';
  const saveLabel = t(saved ? 'home.editChannel' : 'home.saveAsChannel');
  const blocked = !saved && !canAddChannel(channels);
  const blockedReason =
    blocked && channels.items.length >= CHANNEL_LIMIT
      ? t('home.channelsFull', { count: CHANNEL_LIMIT })
      : undefined;
  return (
    <section className={styles.root} data-page="channel" aria-label={channel.name}>
      <header className={styles.header}>
        <h1>{channel.name}</h1>
        <div className={styles.tools}>
          <PrimaryPlayButton
            raised
            shape="circular"
            icon={<Play20Filled />}
            disabled={!view.items.length}
            onClick={() => play(0)}
          >
            {t('album.play')}
          </PrimaryPlayButton>
          <Button
            appearance="subtle"
            className={viewControls.icon}
            icon={<ArrowClockwise20Regular />}
            onClick={() => {
              query.retry();
              if (library.status === 'failed') void albumList.tracks.retry();
            }}
          >
            {t('home.refresh')}
          </Button>
          <Tooltip
            content={blockedReason ?? saveLabel}
            relationship={blockedReason ? 'description' : 'label'}
          >
            <Button
              appearance="subtle"
              className={viewControls.icon}
              icon={saved ? <Edit20Regular /> : <Save20Regular />}
              aria-label={saveLabel}
              disabledFocusable={blocked}
              onClick={() => edit(true)}
            />
          </Tooltip>
        </div>
      </header>
      <div className={styles.status} aria-live="polite">
        {result.status === 'ready' && (
          <span>{t('home.previewCount', { count: result.total })}</span>
        )}
        {result.total > result.tracks.length && result.status === 'ready' && (
          <span>
            {t('home.channelLimit', { shown: result.tracks.length, total: result.total })}
          </span>
        )}
        {result.dirty && <span>{t('home.changed')}</span>}
        {result.status === 'disabled' && <span>{t('album.disabledTitle')}</span>}
      </div>
      {failed && (
        <PageNotice className={classes.notice} intent="error">
          {t('home.queryFailed')}
        </PageNotice>
      )}
      <div className={styles.table}>
        <TrackTable
          handle={handle}
          columns={columns}
          selection={selection}
          label={channel.name}
          items={view.items}
          rowHeight={44}
          ratingStamp={library.stamp}
          numberText={trackNumberText}
          artwork={artwork}
          loading={result.status === 'loading' || library.status === 'loading'}
          empty={result.status === 'ready' ? t('home.previewEmpty') : null}
          onPlay={play}
          onDrag={(target) =>
            target.kind === 'rows'
              ? dragTracks(
                  rowsOf(target.rows).flatMap((row) => view.trackAt(row) ?? []),
                  t,
                  view.trackAt(target.index),
                )
              : null
          }
        />
      </div>
      {editing && (
        <HomeChannelDialog
          channel={saved ?? null}
          draft={saved ? undefined : channel}
          onClose={() => edit(false)}
        />
      )}
    </section>
  );
}
