import { Button, Field, Input } from '@fluentui/react-components';
import { ChevronRight16Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useRef, useState, type ReactNode } from 'react';
import { useFlowFold } from '../../../motion/useFlowFold.ts';
import { useViewControlStyles } from '../../../theme/controlStyles.ts';
import { AppleIdentityChoice } from '../apple/AppleIdentityChoice.tsx';
import { lastfmBiographyUrl } from '../biographyModel.ts';
import type { BiographyTranslate } from '../BiographyPanel.tsx';
import type { BiographyView, BiographyViewProps } from '../useBiographyView.ts';
import { BiographyIdentityChoice } from './BiographyIdentityChoice.tsx';
import styles from './IdentitySection.module.css';

export interface IdentitySectionProps extends BiographyViewProps {
  readonly view: BiographyView;
  readonly t: BiographyTranslate;
  /** 粘贴 Last.fm 链接的表单默认收起，用于窄的右侧卡 */
  readonly folded?: boolean;
}

/** 没认定身份时简介里的那几块：候选、搜索与粘贴链接，按正在用的来源取。认定了就不画 */
export function IdentitySection(props: IdentitySectionProps) {
  const { artist, name, view, prefs, identity, matchSource, t, folded } = props;
  if (!view.unconfirmed || !artist) return null;
  if (view.apple)
    return (
      <AppleIdentityChoice
        key={artist}
        artist={artist}
        {...(name ? { name } : {})}
        identity={view.apple.identity}
        prefs={view.apple.prefs}
        {...(matchSource ? { matchSource } : {})}
        t={t}
      />
    );
  const form = <LinkForm key={`${artist}|${props.language}`} {...props} />;
  return (
    <>
      {identity && (view.identityStatus === 'ambiguous' || view.identityStatus === 'failed') && (
        <BiographyIdentityChoice
          key={artist}
          artist={artist}
          identity={identity}
          prefs={prefs}
          t={t}
        />
      )}
      <div hidden={view.resolving}>
        {folded ? (
          <LinkFold
            key={artist}
            label={t('biography.linkArtist')}
            note={view.identityStatus === 'none' ? t('biography.identityNone') : undefined}
          >
            {form}
          </LinkFold>
        ) : (
          form
        )}
      </div>
    </>
  );
}

/** 粘贴 Last.fm 艺人链接确认身份 */
function LinkForm({ artist, name, language, prefs, t }: IdentitySectionProps) {
  const controls = useViewControlStyles();
  const settings = useAtomValueRawSync(prefs.state);
  const [url, setUrl] = useState(artist ? lastfmBiographyUrl(name ?? artist, language) : '');
  const [failed, setFailed] = useState(false);
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        setFailed(!artist || !prefs.confirm(artist, url));
      }}
    >
      <Field
        className={styles.field}
        label={t('biography.sourceUrl')}
        validationState={failed ? 'error' : 'none'}
        validationMessage={failed ? t('biography.invalidUrl') : undefined}
      >
        <Input
          className={controls.field}
          value={url}
          onChange={(_, data) => {
            setUrl(data.value);
            setFailed(false);
          }}
        />
      </Field>
      <div className={styles.actions}>
        <Button
          className={controls.field}
          type="submit"
          disabled={!settings.loaded || settings.busy}
        >
          {t('biography.confirm')}
        </Button>
      </div>
    </form>
  );
}

function LinkFold({
  label,
  note,
  children,
}: {
  readonly label: string;
  readonly note: string | undefined;
  readonly children: ReactNode;
}) {
  // summary 的点击不交给浏览器开合：`details` 的 open 等滑回播完才去掉，收起后表单仍留在文档里
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const present = useFlowFold(open, body, toggle);
  return (
    <details
      className={styles.fold}
      open={present}
      data-open={open || undefined}
      data-biography-link
    >
      <summary
        ref={toggle}
        className={styles.toggle}
        onClick={(event) => {
          event.preventDefault();
          setOpen(!open);
        }}
      >
        <ChevronRight16Regular aria-hidden />
        {label}
      </summary>
      <div ref={body} className={styles.body}>
        {note && <p className={styles.note}>{note}</p>}
        {children}
      </div>
    </details>
  );
}
