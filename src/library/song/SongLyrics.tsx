import { useAtomValueRawSync } from 'jotai/react';
import type { Atom } from 'jotai/vanilla';
import { useState } from 'react';
import { translateAtom } from '../../i18n/locale.ts';
import type { LyricsState } from '../../lyrics/lyricsService.ts';
import type { LyricsContent } from '../../lyrics/lyricsText.ts';
import { InfoBars, InfoMore, InfoSection } from '../../track/info/InfoParts.tsx';
import styles from './SongLyrics.module.css';

/** 收起时显示的行数 */
const SHOWN = 8;

/** 取词期间各行占位的宽度，百分比 */
const WAITING = [58, 42, 66, 50, 38, 62, 46, 54];

interface Line {
  readonly text: string;
  readonly translation?: string;
}

/** 有字的各行；译文跟在正文后面 */
function linesOf(content: LyricsContent): readonly Line[] {
  if (content.kind === 'plain') return content.lines.map((text) => ({ text }));
  return content.lines.flatMap((line) => {
    const text = line.words
      .map((word) => word.word)
      .join('')
      .trim();
    if (!text) return [];
    return [{ text, ...(line.translatedLyric ? { translation: line.translatedLyric } : {}) }];
  });
}

/** 歌词，默认只显示开头几行。没有歌词时不渲染这一节；联网取词期间保留位置，取到后下方内容不移位 */
export function SongLyrics({ lyrics }: { readonly lyrics: Atom<LyricsState> }) {
  const t = useAtomValueRawSync(translateAtom);
  const state = useAtomValueRawSync(lyrics);
  const [all, setAll] = useState(false);
  if (state.status === 'loading' && state.stage === 'online')
    return (
      <InfoSection title={t('song.lyrics')} name="lyrics">
        <InfoBars className={styles.waiting} widths={WAITING} label={t('lyrics.loading')} />
      </InfoSection>
    );
  if (state.status !== 'ready') return null;
  const lines = linesOf(state.content);
  const long = lines.length > SHOWN;
  const folded = !all && long;
  const toggle = long && (
    <InfoMore
      open={all}
      more={t('song.allLyrics')}
      less={t('trackInfo.showLess')}
      onToggle={setAll}
    />
  );
  return (
    // 展开后歌词很长，标题行也放一个收起键，不必滚到末尾
    <InfoSection title={t('song.lyrics')} name="lyrics" action={all && toggle}>
      <div className={styles.lines} data-folded={folded || undefined}>
        {(folded ? lines.slice(0, SHOWN) : lines).map(({ text, translation }, index) => (
          <p key={index}>
            {text}
            {translation && <small>{translation}</small>}
          </p>
        ))}
      </div>
      {toggle}
    </InfoSection>
  );
}
