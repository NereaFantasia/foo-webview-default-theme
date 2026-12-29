import { useAtomValueRawSync } from 'jotai/react';
import { useEffect } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import { Bone, boneOrder } from '../../kit/Bone.tsx';
import { FadeImage } from '../../kit/FadeImage.tsx';
import { useService } from '../../kit/useService.ts';
import type { MusicCategory } from '../../server/musicCategory.ts';
import { musicCategoriesKey } from '../category/musicCategories.ts';
import styles from './CategoryTiles.module.css';

/** 读取中先占几块 */
const SKELETONS = 6;

/** 搜索框空着时，「最近搜索」下面的类别；搜索来源与首选平台都没有类别、取不到时整段不出 */
export function CategoryTiles({ onOpen }: { readonly onOpen: (category: MusicCategory) => void }) {
  const t = useAtomValueRawSync(translateAtom);
  const categories = useService(musicCategoriesKey);
  const read = useAtomValueRawSync(categories.list);
  const offered = read !== null;
  useEffect(() => {
    if (offered) categories.load();
  }, [categories, offered]);
  if (!read || read.status === 'failed') return null;
  const loading = read.status === 'loading';
  if (!loading && !read.items.length) return null;
  const title = t('search.categories');
  return (
    <section aria-label={title} aria-busy={loading || undefined}>
      <div className={styles.heading}>{title}</div>
      <div className={styles.grid}>
        {loading
          ? Array.from({ length: SKELETONS }, (_, at) => (
              <span key={at} className={styles.tile} style={boneOrder(at)}>
                <Bone height="100%" radius="var(--radius-card)" flat />
              </span>
            ))
          : read.items.map((category) => (
              <button
                key={category.ref.id}
                type="button"
                className={styles.tile}
                onClick={() => onOpen(category)}
              >
                {category.image && (
                  <FadeImage src={category.image} alt="" loading="lazy" draggable={false} />
                )}
                <span className={styles.name}>{category.title}</span>
              </button>
            ))}
      </div>
    </section>
  );
}
