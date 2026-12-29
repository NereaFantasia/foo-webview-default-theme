import { Link } from '@fluentui/react-components';
import { Open16Regular } from '@fluentui/react-icons';
import { useExternalLinks } from '../../../kit/external-link/ExternalLinkProvider.tsx';
import { ObjectLink, useObjectLinkStyles, useObjectOpener } from '../../../nav/ObjectLink.tsx';
import { InfoSection } from '../../../track/info/InfoParts.tsx';
import { PersonList, PersonRow } from '../../../track/info/PersonRow.tsx';
import { artistPage } from '../article/SimilarArtists.tsx';
import styles from './PeopleSection.module.css';

export interface CardPerson {
  readonly name: string;
  readonly image?: string | undefined;
  /**
   * 媒体库里的艺人名，单击姓名打开其页面。不在媒体库里时不给，改为打开 `url`：
   * Apple Music 艺人页在应用内打开，其余在浏览器里打开
   */
  readonly local?: string | undefined;
  readonly url?: string;
  /** 姓名下面的一行 */
  readonly note: string;
}

/** 相似艺人与常合作艺人，名单为空时不显示 */
export function PeopleSection({
  title,
  name,
  people,
}: {
  readonly title: string;
  /** 见 `InfoSection` 的 `name` */
  readonly name: string;
  readonly people: readonly CardPerson[];
}) {
  const links = useExternalLinks();
  const opener = useObjectOpener();
  const { link } = useObjectLinkStyles();
  if (!people.length) return null;
  return (
    <InfoSection title={title} name={name}>
      <PersonList>
        {people.map(({ name: person, image, local, url, note }) => {
          const outside = local === undefined ? url : undefined;
          const page = outside ? artistPage({ artist: person, url: outside }) : null;
          const inApp = page && opener.availability(page) === 'ready' ? page : null;
          const external = inApp ? undefined : outside;
          return (
            <PersonRow
              key={person}
              name={person}
              image={image}
              note={
                external ? (
                  <>
                    {note} <Open16Regular className={styles.external} aria-hidden />
                  </>
                ) : (
                  note
                )
              }
            >
              {external ? (
                <Link
                  appearance="subtle"
                  className={link}
                  aria-label={`${person} ${note}`}
                  onClick={() => links.open(external)}
                >
                  {person}
                </Link>
              ) : (
                <ObjectLink to={inApp ?? { kind: 'artist', name: local ?? person }}>
                  {person}
                </ObjectLink>
              )}
            </PersonRow>
          );
        })}
      </PersonList>
    </InfoSection>
  );
}
