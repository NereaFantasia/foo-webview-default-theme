import { useAtomValueRawSync } from 'jotai/react';
import { Fragment } from 'react';
import { translateAtom } from '../i18n/locale.ts';
import styles from './ModuleLicenses.module.css';

export interface ModuleLicensesProps {
  readonly modules: readonly { readonly name: string; readonly licenses: readonly string[] }[];
}

/** 在线音乐模块所含的许可，点开才列出。一个模块能有近十项许可，写进说明行会折成好几行 */
export function ModuleLicenses({ modules }: ModuleLicensesProps) {
  const t = useAtomValueRawSync(translateAtom);
  return (
    <details>
      <summary className={styles.reveal}>{t('online.componentsLicenses')}</summary>
      <dl className={styles.licenses}>
        {modules.map(({ name, licenses }) => (
          <Fragment key={name}>
            <dt>{name}</dt>
            <dd>{licenses.join(', ')}</dd>
          </Fragment>
        ))}
      </dl>
    </details>
  );
}
