import { Button, Switch, mergeClasses } from '@fluentui/react-components';
import { useLyricsPrivacy } from '../../lyrics/useLyricsPrivacy.ts';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { ArrowLeft20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { localeAtom, translateAtom } from '../../i18n/locale.ts';
import { useService } from '../../kit/useService.ts';
import { LyricsCandidateResults } from '../../lyrics/candidates/LyricsCandidateResults.tsx';
import { LyricsCandidateSkeleton } from '../../lyrics/candidates/LyricsCandidateSkeleton.tsx';
import { lyricsPrefsKey } from '../../lyrics/lyricsPrefs.ts';
import { useLyricsSearchQuery } from '../../lyrics/useLyricsSearchQuery.ts';
import { currentTrackAtom } from '../../playback/playback.ts';
import { playbackConnectedAtom } from '../../playback/playerAtoms.ts';
import { FindBox } from '../../kit/FindBox.tsx';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import styles from './LyricsToolbarSearch.module.css';
import { useToolsStyles } from './toolsStyles.ts';

/**
 * 歌词搜索：一行输入与候选列表。输入预填曲名与艺人，候选列表经 Portal 放进 `resultsHost`
 *
 * 联网关着时列表的位置给出开关与隐私说明。使用一条候选后调 `onClose`
 */
export function LyricsToolbarSearch({
  active,
  resultsHost,
  resultsClassName,
  onBack,
  onClose,
}: {
  readonly active: boolean;
  readonly resultsHost: HTMLElement | null;
  readonly resultsClassName: string;
  /** 输入行前面的返回键 */
  onBack(): void;
  onClose(): void;
}) {
  const t = useAtomValueRawSync(translateAtom);
  const privacy = useLyricsPrivacy();
  const classes = useToolsStyles();
  const controls = useViewControlStyles();
  const locale = useAtomValueRawSync(localeAtom).active;
  const track = useAtomValueRawSync(currentTrackAtom);
  const prefs = useService(lyricsPrefsKey);
  const online = useAtomValueRawSync(prefs.pref).enabled;
  const connected = useAtomValueRawSync(playbackConnectedAtom);
  const enabled = active && online && connected;
  const query = useLyricsSearchQuery({
    enabled,
    fallbackKeywords: [track?.title, track?.artist].filter(Boolean).join(' '),
    onUsed: onClose,
  });
  const results = useRef<HTMLDivElement>(null);
  const privacyId = useId();
  const { status, candidates } = query.result;
  // 关键词已输入且防抖等待期间展示骨架屏。无关键词且无结果时不渲染面板以避免呈现空边框
  const searchPending = enabled && status === 'idle' && query.keywords.trim() !== '';
  const showResults = !enabled || status !== 'idle' || candidates.length > 0 || searchPending;
  return (
    <>
      <form
        className={styles.search}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          query.submit();
        }}
      >
        <Tooltip content={t('lyrics.closeSearch')} relationship="label">
          <Button
            appearance="subtle"
            shape="rounded"
            className={mergeClasses(classes.key, controls.icon)}
            icon={<ArrowLeft20Regular />}
            onClick={onBack}
          />
        </Tooltip>
        <FindBox
          className={classes.query}
          autoFocus
          label={t('lyrics.keywords')}
          value={query.keywords}
          onText={(text) => query.change(text)}
          onCompositionStart={() => query.setComposing(true)}
          onCompositionEnd={() => query.setComposing(false)}
        />
      </form>
      {resultsHost &&
        showResults &&
        createPortal(
          <div
            ref={results}
            className={mergeClasses(styles.results, resultsClassName)}
            role="region"
            aria-label={t('lyrics.search')}
            data-lyrics-toolbar-results
          >
            {enabled ? (
              <>
                {searchPending && <LyricsCandidateSkeleton />}
                <LyricsCandidateResults
                  result={query.result}
                  enabled
                  viewport={results}
                  using={query.using}
                  onUse={query.use}
                />
              </>
            ) : (
              <div className={styles.online}>
                <Switch
                  label={t('lyrics.online')}
                  checked={online}
                  disabled={!connected}
                  aria-describedby={!online ? privacyId : undefined}
                  onChange={(_, data) => void prefs.setEnabled(data.checked, locale)}
                />
                {!online && <p role="status">{t('lyrics.onlineOff')}</p>}
                {!online && <p id={privacyId}>{privacy}</p>}
              </div>
            )}
          </div>,
          resultsHost,
        )}
    </>
  );
}
