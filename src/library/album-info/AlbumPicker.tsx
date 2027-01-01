import {
  Button,
  makeStyles,
  mergeClasses,
  PopoverTrigger,
  Spinner,
} from '@fluentui/react-components';
import { ChevronDown16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useRef, useState } from 'react';
import { albumArtistOf } from '../../host/libraryContract.ts';
import { translateAtom } from '../../i18n/locale.ts';
import { FindBox } from '../../kit/FindBox.tsx';
import { useService } from '../../kit/useService.ts';
import { Popover } from '../../motion/Surfaces.tsx';
import { useChangeFade } from '../../motion/useChangeFade.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { KeyPopoverSurface } from '../../theme/PopoverSurface.tsx';
import { Cover } from '../search/online/OnlineItems.tsx';
import { albumInfoKey, matchOf, type AlbumInfo } from './albumInfo.ts';
import styles from './AlbumPicker.module.css';
import {
  ALBUM_SOURCES,
  type AlbumCandidate,
  type AlbumSourceId,
  type FoundAlbum,
} from './albumSources.ts';
import { originName } from './originName.ts';
import { FACT_GAP } from '../../kit/factGap.ts';

const useStyles = makeStyles({ key: { marginLeft: 'auto', whiteSpace: 'nowrap' } });

/** 停止输入这么久之后才查，毫秒 */
const TYPING_MS = 500;
/** 每个来源自动比对曲目的结果数，其余的选中时再比 */
const COMPARED = 3;
const COVER = 40;

interface Result {
  readonly id: AlbumSourceId;
  readonly album: AlbumCandidate;
}

interface Results {
  readonly albums: readonly Result[];
  /** 连不上的来源 */
  readonly failed: readonly AlbumSourceId[];
}

const keyOf = ({ id, album }: Result) => `${id}\0${album.id}`;

/** 「选择其他专辑」：在能用的来源里一起搜索，选中的代替自动匹配的 */
export function AlbumPicker({
  infoKey,
  info,
  found,
  disabled,
}: {
  readonly infoKey: string;
  readonly info: AlbumInfo;
  /** 已有匹配的专辑 */
  readonly found: boolean;
  readonly disabled: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const controls = useViewControlStyles();
  const classes = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={(_, data) => setOpen(data.open)}
      positioning="below-end"
      trapFocus
    >
      <PopoverTrigger disableButtonEnhancement>
        <Button
          appearance="subtle"
          size="small"
          className={mergeClasses(classes.key, controls.icon)}
          icon={<ChevronDown16Regular />}
          iconPosition="after"
          disabled={disabled || info.job !== null}
          data-info-find
        >
          {t(found ? 'albumInfo.chooseOther' : 'albumInfo.find')}
        </Button>
      </PopoverTrigger>
      <KeyPopoverSurface aria-label={t(found ? 'albumInfo.chooseOther' : 'albumInfo.find')}>
        <Finder infoKey={infoKey} info={info} onDone={() => setOpen(false)} />
      </KeyPopoverSurface>
    </Popover>
  );
}

function Finder({
  infoKey,
  info,
  onDone,
}: {
  readonly infoKey: string;
  readonly info: AlbumInfo;
  onDone(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(albumInfoKey);
  // 打开期间装好或登录的来源，下次搜索时才算
  const [usable] = useState(() =>
    ALBUM_SOURCES.filter((id) => !['not-installed', 'sign-in'].includes(info.sources[id].phase)),
  );
  const [text, setText] = useState(() =>
    info.album ? `${info.album.name} ${albumArtistOf(info.album)}`.trim() : '',
  );
  const [asked, setAsked] = useState(text);
  const [results, setResults] = useState<Results | null>(null);
  /** 已比对过曲目的结果；取不到曲目的为 null */
  const [compared, setCompared] = useState<ReadonlyMap<string, FoundAlbum | null>>(new Map());

  useEffect(() => {
    const timer = setTimeout(() => setAsked(text), TYPING_MS);
    return () => clearTimeout(timer);
  }, [text]);

  useEffect(() => {
    const control = new AbortController();
    const { signal } = control;
    const compare = async (list: readonly Result[]) => {
      for (const item of list) {
        const found = await service.compare(infoKey, item.id, item.album, signal).catch(() => null);
        if (signal.aborted) return;
        setCompared((known) => new Map(known).set(keyOf(item), found));
      }
    };
    void (async () => {
      const query = asked.trim();
      setCompared(new Map());
      setResults(null);
      const lists = await Promise.all(
        usable.map(async (id) => ({
          id,
          albums: query ? await service.search(id, query, signal).catch(() => null) : [],
        })),
      );
      if (signal.aborted) return;
      // 各来源的第一个结果排在最前，再是各自的第二个
      const longest = Math.max(0, ...lists.map(({ albums }) => albums?.length ?? 0));
      setResults({
        albums: Array.from({ length: longest }, (_, rank) =>
          lists.flatMap(({ id, albums }) => (albums?.[rank] ? [{ id, album: albums[rank] }] : [])),
        ).flat(),
        failed: lists.flatMap(({ id, albums }) => (albums ? [] : [id])),
      });
      for (const { id, albums } of lists)
        void compare((albums ?? []).slice(0, COMPARED).map((album) => ({ id, album })));
    })();
    return () => control.abort();
  }, [service, infoKey, asked, usable]);

  async function pick(item: Result) {
    const found =
      compared.get(keyOf(item)) ??
      (await service
        .compare(infoKey, item.id, item.album, new AbortController().signal)
        .catch(() => null));
    if (!found) return setCompared((known) => new Map(known).set(keyOf(item), null));
    service.choose(infoKey, item.id, found);
    onDone();
  }

  const list = useRef<HTMLDivElement>(null);
  useChangeFade(list, results && asked);
  const match = matchOf(info);
  const current = match && `${match.id}\0${match.found.record.id}`;
  const verdict = (item: Result) => {
    const found = compared.get(keyOf(item));
    if (found === undefined) return null;
    if (found === null) return t('albumInfo.unreadable');
    return found.matched
      ? t('albumInfo.matchedOf', { count: found.matched, total: info.tracks.length })
      : t('albumInfo.mismatch');
  };
  return (
    <div className={styles.finder}>
      <FindBox className={styles.box} label={t('albumInfo.find')} value={text} onText={setText} />
      <div ref={list} className={styles.results} aria-busy={!results}>
        {!results ? (
          <Spinner size="tiny" label={t('albumInfo.searching')} />
        ) : (
          <>
            {results.albums.map((item) => (
              <button
                key={keyOf(item)}
                type="button"
                className={styles.result}
                aria-pressed={keyOf(item) === current}
                onClick={() => void pick(item)}
              >
                <Cover src={item.album.cover} size={COVER} />
                <span className={styles.names}>
                  <span data-tip={item.album.title}>{item.album.title}</span>
                  <small>
                    {[item.album.artist, item.album.date?.slice(0, 4), originName(t, item.id)]
                      .filter(Boolean)
                      .join(FACT_GAP)}
                  </small>
                </span>
                <small className={styles.verdict}>{verdict(item)}</small>
              </button>
            ))}
            {!results.albums.length && asked.trim() && results.failed.length < usable.length && (
              <p>{t('albumInfo.noResults')}</p>
            )}
            {results.failed.map((id) => (
              <p key={id}>{t('albumInfo.offline', { source: originName(t, id) })}</p>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
