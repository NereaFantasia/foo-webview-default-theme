import type { ReactNode } from 'react';
import { useAtomValueRawSync } from 'jotai/react';
import { localeAtom } from '../../../i18n/locale.ts';
import { ReadableText } from '../../../kit/external-link/ReadableText.tsx';
import { InfoAction } from '../../../track/info/InfoParts.tsx';
import { DetailIntro } from '../../detail/DetailIntro.tsx';
import type { BiographyDocument } from '../biographyModel.ts';
import type { Translate } from '../../../i18n/translate.ts';
import {
  factText,
  type BiographyDetails,
  type BiographyFact,
} from '../details/biographyDetailsModel.ts';
import styles from './BiographyArticle.module.css';
import { SimilarArtists } from './SimilarArtists.tsx';
import { FACT_GAP } from '../../../kit/factGap.ts';

const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
/** 艺人页「关于」露出的正文行数 */
const PAGE_LINES = 5;
/** 右侧卡露出的正文行数 */
const CARD_LINES = 6;

/** 资料表里的一行 */
export interface AboutRow {
  readonly label: string;
  readonly value: ReactNode;
  /** 悬停时的说明，如完整的数字 */
  readonly tip?: string;
}

/** 正文的出处与许可，单击在浏览器中打开 */
export function BiographySource({
  document,
  name,
  onOpen,
}: {
  readonly document: BiographyDocument;
  /** 来源的写法 */
  readonly name: string;
  onOpen(url: string): void;
}) {
  const { license } = document.attribution;
  return (
    <>
      <InfoAction onClick={() => onOpen(document.url)}>{name}</InfoAction>
      {license && (
        <>
          {FACT_GAP}
          <InfoAction onClick={() => onOpen(license.url)}>{license.name}</InfoAction>
        </>
      )}
    </>
  );
}

/** 艺人简介的正文：露出前几行，全文在对话框里读。艺人页与右侧卡共用 */
export function BiographyText({
  document,
  name,
  credit,
  avatar,
  source,
  card = false,
  onOpen,
}: {
  readonly document: BiographyDocument;
  readonly name: string;
  /** 曲风，写在全文上面的名字下 */
  readonly credit: string;
  readonly avatar: string;
  readonly source: ReactNode;
  /** 在右侧卡里 */
  readonly card?: boolean;
  onOpen(url: string): void;
}) {
  return (
    <DetailIntro
      paragraphs={document.paragraphs.map((paragraph, index) => (
        <ReadableText
          key={index}
          text={paragraph}
          links={document.links?.filter((link) => link.paragraph === index)}
          onOpen={onOpen}
        />
      ))}
      name={name}
      credit={credit}
      cover={avatar}
      round
      lines={card ? CARD_LINES : PAGE_LINES}
      compact={card}
      foot={source}
      lang={document.textLanguage ?? document.language}
    />
  );
}

export interface BiographyArticleProps {
  /** 正文上面的内容，如读取状态与同名候选。给了它，没有正文时资料仍留在右栏 */
  readonly lead?: ReactNode;
  readonly name: string;
  readonly avatar?: string | undefined;
  readonly document: BiographyDocument | null;
  readonly details: BiographyDetails | null | undefined;
  readonly facts: readonly BiographyFact[];
  readonly factsUrl?: string;
  /** 调用方的统计，如专辑数与发行年份，排在曲风后面 */
  readonly rows?: readonly AboutRow[] | undefined;
  readonly artistImages?: ReadonlyMap<string, string> | undefined;
  readonly artistLinks?: ReadonlyMap<string, () => void> | undefined;
  readonly t: Translate;
  onOpen(url: string): void;
}

/** 艺人页「关于」的内容：左边是正文，右边是资料与出处，下面一排相似艺人。左边没有内容时资料铺满整行 */
export function BiographyArticle(props: BiographyArticleProps) {
  const { document, details, lead, t, onOpen } = props;
  const locale = useAtomValueRawSync(localeAtom).active;
  const exact = new Intl.NumberFormat(locale);
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 });
  const tags = details?.tags.join(t('album.nameSeparator')) ?? '';
  const similar = details?.similar ?? [];
  const lastfm = details?.source === 'lastfm' ? details : null;
  const rows: AboutRow[] = [
    ...(tags
      ? [
          {
            label: t(details?.source === 'apple' ? 'biography.genres' : 'biography.tags'),
            value: tags,
          },
        ]
      : []),
    ...props.facts.map((fact) => ({
      label: fact.kind ? t(`biography.${fact.kind}`) : fact.label,
      value: factText(fact),
    })),
    ...(props.rows ?? []),
    ...(details?.counters ?? []).map(({ kind, label, value }) => ({
      label: kind ? `Last.fm ${t(`biography.${kind}`)}` : label,
      value: (value < 10_000 ? exact : compact).format(value),
      tip: exact.format(value),
    })),
  ];
  if (!lead && !document && !rows.length && !similar.length) return null;
  const source = document && (
    <BiographySource
      document={document}
      name={document.source === 'lastfm' ? t('biography.source') : document.attribution.name}
      onOpen={onOpen}
    />
  );
  return (
    <div className={styles.root} data-biography-article>
      <div className={styles.columns}>
        {(lead || document) && (
          <div className={styles.main}>
            {lead}
            {document && (
              <BiographyText
                document={document}
                name={props.name}
                credit={tags}
                avatar={props.avatar ?? ''}
                source={source}
                onOpen={onOpen}
              />
            )}
          </div>
        )}
        <section className={styles.facts} aria-label={t('biography.facts')}>
          {rows.length > 0 && (
            <dl data-biography-details lang={details?.language}>
              {rows.map(({ label, value, tip }) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd data-tip={tip}>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {(source || props.factsUrl || lastfm) && (
            <dl data-biography-sources>
              {source && (
                <div>
                  <dt>{t('biography.sourceChoice')}</dt>
                  <dd>{source}</dd>
                </div>
              )}
              {(props.factsUrl || lastfm) && (
                <div>
                  <dt>{t('biography.factsSource')}</dt>
                  <dd>
                    {props.factsUrl && (
                      <>
                        <InfoAction onClick={() => onOpen(props.factsUrl ?? '')}>
                          MusicBrainz
                        </InfoAction>
                        {FACT_GAP}
                        <InfoAction onClick={() => onOpen(CC0)}>CC0</InfoAction>
                      </>
                    )}
                    {props.factsUrl && lastfm && FACT_GAP}
                    {lastfm && (
                      <span
                        data-tip={`${t('biography.cachedAt')} ${new Date(lastfm.fetchedAt).toLocaleDateString()}`}
                      >
                        <InfoAction onClick={() => onOpen(lastfm.url)}>Last.fm</InfoAction>
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </section>
      </div>
      <SimilarArtists
        title={t('biography.similar')}
        artists={similar}
        images={props.artistImages}
        links={props.artistLinks}
        note={details?.source === 'apple' ? 'Apple Music' : 'Last.fm'}
        onOpen={onOpen}
      />
    </div>
  );
}
