import { Link } from '@fluentui/react-components';
import { Open16Regular } from '@fluentui/react-icons';
import { useObjectOpener } from '../../../nav/ObjectLink.tsx';
import type { ObjectRef } from '../../../nav/objectRef.ts';
import { ObjectTile } from '../../cover-tile/ObjectTile.tsx';
import { RailSection } from '../../home/RailSection.tsx';
import { OnlineArt } from '../../search/online/OnlineTiles.tsx';
import { appleArtistId } from '../apple/appleCatalog.ts';
import type { BiographyRelatedArtist } from '../details/biographyDetailsModel.ts';
import styles from './SimilarArtists.module.css';

/** 头像的目标边长，CSS 像素：六位在常用的窗宽里排得下一排 */
const AVATAR_SIZE = 144;

interface SimilarArtistsProps {
  readonly title: string;
  readonly artists: readonly BiographyRelatedArtist[];
  /** 媒体库里的头像，来源没给头像时用它 */
  readonly images: ReadonlyMap<string, string> | undefined;
  /** 媒体库里有的艺人，打开库里的艺人页 */
  readonly links: ReadonlyMap<string, () => void> | undefined;
  /** 来源的名字，接在外部链接的无障碍名称后面 */
  readonly note: string;
  onOpen(url: string): void;
}

/** 来源给的是 Apple Music 艺人页时，答应用里对应的在线艺人页 */
export const artistPage = ({
  artist,
  url,
}: Pick<BiographyRelatedArtist, 'artist' | 'url'>): ObjectRef | null => {
  const id = url.startsWith('https://music.apple.com/')
    ? appleArtistId(url.slice(url.lastIndexOf('/') + 1))
    : null;
  return id
    ? { kind: 'onlineList', list: { kind: 'artist', ref: { platform: 'am', id }, title: artist } }
    : null;
};

/**
 * 相似艺人：有头像时排成一排圆形头像，都没有时只列名字。
 * 单击依次尝试媒体库里的艺人页、Apple Music 的在线艺人页，两处都打不开时在浏览器中打开来源的页面
 */
export function SimilarArtists(props: SimilarArtistsProps) {
  const { artists, images, title } = props;
  if (!artists.length) return null;
  if (artists.some((item) => item.image || images?.has(item.artist))) return <Avatars {...props} />;
  return (
    <section className={styles.names} aria-label={title}>
      <h3>{title}</h3>
      <ul>
        {artists.map((item) => {
          const local = props.links?.get(item.artist);
          return (
            <li key={item.url}>
              <Link
                onClick={() => (local ? local() : props.onOpen(item.url))}
                aria-label={local ? item.artist : `${item.artist} · ${props.note}`}
              >
                {item.artist} {!local && <Open16Regular aria-hidden />}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Avatars({ title, artists, images, links, onOpen }: SimilarArtistsProps) {
  const opener = useObjectOpener();
  const open = (item: BiographyRelatedArtist) => {
    const local = links?.get(item.artist);
    const page = artistPage(item);
    if (local) local();
    else if (page && opener.availability(page) === 'ready') void opener.open(page);
    else onOpen(item.url);
  };
  return (
    <div className={styles.avatars}>
      <RailSection
        name="similar"
        title={title}
        items={artists}
        size={AVATAR_SIZE}
        keyOf={(item) => item.url}
        render={(item, side) => (
          <ObjectTile
            art={
              <OnlineArt cover={item.image ?? images?.get(item.artist) ?? null} size={side} round />
            }
            round
            title={item.artist}
            onOpen={() => open(item)}
          />
        )}
      />
    </div>
  );
}
