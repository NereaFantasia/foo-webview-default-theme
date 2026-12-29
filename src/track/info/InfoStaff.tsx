import { useAtomValueRawSync } from 'jotai/react';
import { useMemo, useRef, useState, type ComponentProps } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { ObjectLink } from '../../nav/ObjectLink.tsx';
import { onlineCoverUrl } from '../../playback/onlineTracks.ts';
import { useArtistAvatar } from '../../playback/useArtistAvatar.ts';
import type { MusicRef } from '../../server/musicObjects.ts';
import type { MusicStaff } from '../../server/musicFacts.ts';
import { InfoMore, InfoSection } from './InfoParts.tsx';
import styles from './InfoStaff.module.css';
import { PERSON_AVATAR, PersonList, PersonRow } from './PersonRow.tsx';
import { mergeStaff, staffGroups } from './trackStaff.ts';

/** 分组显示时，每组收起后显示的人数 */
const GROUP_SHOWN = 6;

/** 制作名单：头像、姓名与角色。点姓名去艺人页；只有名字时的去处见 `personKind` */
export function InfoStaff({
  people,
  online,
  shown = 4,
  grouped = false,
}: {
  readonly people: readonly MusicStaff[];
  /** 名单来自在线曲目 */
  readonly online: boolean;
  /** 收起时显示的人数 */
  readonly shown?: number;
  /** 平台给了分组时按组显示，每组一个小标题 */
  readonly grouped?: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const [all, setAll] = useState(false);
  const merged = useMemo(() => mergeStaff(people), [people]);
  const groups = useMemo(() => (grouped ? staffGroups(people) : null), [grouped, people]);
  if (people.length === 0) return null;
  const folds = groups
    ? groups.some(([, members]) => members.length > GROUP_SHOWN)
    : merged.length > shown;
  return (
    <InfoSection title={t('trackInfo.staff')} name="staff">
      {groups ? (
        groups.map(([title, members]) => (
          <div key={title} className={styles.group}>
            <h4 className={styles.title}>{title}</h4>
            <Staff people={all ? members : members.slice(0, GROUP_SHOWN)} online={online} />
          </div>
        ))
      ) : (
        <Staff people={all ? merged : merged.slice(0, shown)} online={online} />
      )}
      {folds && (
        <InfoMore
          open={all}
          more={t('trackInfo.allStaff', { count: merged.length })}
          less={t('trackInfo.showLess')}
          onToggle={setAll}
        />
      )}
    </InfoSection>
  );
}

function Staff({
  people,
  online,
}: {
  readonly people: readonly MusicStaff[];
  readonly online: boolean;
}) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <PersonList>
      {people.map((person, index) => {
        const roles = person.roles.join(t('trackInfo.roleSeparator'));
        const row = {
          name: person.name,
          image: person.avatar && avatarUrl(person.avatar),
          note: roles,
          noteTip: roles,
          children: (
            <ObjectLink
              to={
                person.ref
                  ? {
                      kind: 'onlineList',
                      list: { kind: 'artist', ref: person.ref, title: person.name },
                    }
                  : { kind: 'person', name: person.name, online }
              }
            >
              {person.name}
            </ObjectLink>
          ),
        };
        const key = `${person.ref?.id ?? person.name}:${index}`;
        return person.ref && !person.avatar ? (
          <ArtistStaffRow key={key} artist={person.ref} {...row} />
        ) : (
          <PersonRow key={key} {...row} />
        );
      })}
    </PersonList>
  );
}

const avatarUrl = (avatar: string) =>
  onlineCoverUrl(avatar, PERSON_AVATAR * window.devicePixelRatio);

/** 名单没给头像、但有艺人页的人：用艺人页的头像，与页头同一张 */
function ArtistStaffRow({
  artist,
  ...row
}: ComponentProps<typeof PersonRow> & { readonly artist: MusicRef }) {
  const element = useRef<HTMLSpanElement>(null);
  const avatar = useArtistAvatar(artist, element);
  return <PersonRow {...row} avatarRef={element} image={avatar ? avatarUrl(avatar) : undefined} />;
}
