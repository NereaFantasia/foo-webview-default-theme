import { Button, Link } from '@fluentui/react-components';
import {
  ArrowRight16Regular,
  ArrowSync20Regular,
  BookOpen20Regular,
  Bug20Regular,
  ChevronDown16Regular,
  Info20Regular,
  Library20Regular,
  MusicNote220Regular,
  PaintBrush20Regular,
  Play20Regular,
  Search20Regular,
  Sparkle20Regular,
  Warning20Regular,
  Window20Regular,
} from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { createContext, use, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Bone } from '../kit/Bone.tsx';
import { FadeImage } from '../kit/FadeImage.tsx';
import { ReasonTooltip } from '../kit/ReasonTooltip.tsx';
import { colorSchemeAtom } from '../theme/colorScheme.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { CHANGELOG_ICONS, type ChangelogIcon, type ChangelogNotes } from './changelog.ts';
import type {
  LogBlock,
  LogButton,
  LogCard,
  LogImage,
  LogInline,
  LogPicture,
} from './changelogBlocks.ts';
import styles from './ChangelogBody.module.css';

const ICONS: Record<ChangelogIcon, ReactNode> = {
  sparkle: <Sparkle20Regular />,
  update: <ArrowSync20Regular />,
  log: <BookOpen20Regular />,
  player: <Play20Regular />,
  palette: <PaintBrush20Regular />,
  library: <Library20Regular />,
  lyrics: <MusicNote220Regular />,
  search: <Search20Regular />,
  window: <Window20Regular />,
  fix: <Bug20Regular />,
};

export interface LogTools {
  /** 取回一张图并核对哈希，答可以直接显示的地址；取不到时为 null */
  readonly picture: (file: LogPicture) => Promise<string | null>;
  /** 主题内的目标此刻打不开的原因；能打开时为 null */
  readonly blocked: (to: string) => string | null;
  readonly open: (to: string) => void;
}

const LogToolsContext = createContext<LogTools | null>(null);

function useTools(): LogTools {
  const tools = use(LogToolsContext);
  if (!tools) throw new Error('更新内容的图片与链接没有接上');
  return tools;
}

/** 到齐前是占位，取不到时不占位置 */
function Picture({ image, cover = false }: { readonly image: LogImage; readonly cover?: boolean }) {
  const { picture } = useTools();
  const dark = useAtomValueRawSync(colorSchemeAtom) === 'dark';
  const file = (dark && image.dark) || image.light;
  const [loaded, setLoaded] = useState<{ file: LogPicture; url: string | null } | null>(null);
  useEffect(() => {
    let current = true;
    void picture(file).then((url) => {
      if (current) setLoaded({ file, url });
    });
    return () => {
      current = false;
    };
  }, [file, picture]);
  const ready = loaded?.file === file ? loaded : null;
  if (ready && ready.url === null) return null;
  return (
    <span
      className={cover ? `${styles.picture} ${styles.cover}` : styles.picture}
      style={{ aspectRatio: cover ? '3 / 1' : `${file.width} / ${file.height}` }}
    >
      {ready?.url ? (
        <FadeImage src={ready.url} alt={image.alt} />
      ) : (
        <Bone flat height="100%" radius={0} />
      )}
    </span>
  );
}

function Inline({ nodes }: { readonly nodes: readonly LogInline[] }) {
  const { blocked, open } = useTools();
  return nodes.map((node, index) => {
    if (typeof node === 'string') return node;
    if ('br' in node) return <br key={index} />;
    const inner = <Inline nodes={node.children} />;
    if ('mark' in node) {
      const Mark = node.mark;
      return <Mark key={index}>{inner}</Mark>;
    }
    if (blocked(node.to) !== null) return <span key={index}>{inner}</span>;
    return (
      <Link key={index} inline as="button" onClick={() => open(node.to)}>
        {inner}
      </Link>
    );
  });
}

function Action({ button }: { readonly button: LogButton }) {
  const { blocked, open } = useTools();
  const controls = useViewControlStyles();
  const reason = blocked(button.to);
  return (
    <ReasonTooltip reason={reason ?? undefined}>
      <Button
        appearance={button.primary ? 'primary' : undefined}
        className={button.primary ? undefined : controls.field}
        icon={<ArrowRight16Regular />}
        iconPosition="after"
        disabledFocusable={reason !== null}
        onClick={() => open(button.to)}
      >
        {button.label}
      </Button>
    </ReasonTooltip>
  );
}

function Card({ card }: { readonly card: LogCard }) {
  const icon = CHANGELOG_ICONS.find((known) => known === card.icon);
  return (
    <div className={styles.card}>
      {card.image && <Picture image={card.image} />}
      <div className={`${styles.stack} ${styles.cardText}`}>
        <h3 className={styles.cardTitle}>
          {icon && <span aria-hidden="true">{ICONS[icon]}</span>}
          {card.title}
        </h3>
        <Blocks blocks={card.children} />
      </div>
    </div>
  );
}

/** 一行最多三张，四张排成两行两列 */
const columnsOf = (count: number): CSSProperties & { '--columns': number } => ({
  '--columns': count === 4 ? 2 : Math.max(1, Math.min(count, 3)),
});

/** 折叠组标题右侧的条数：里面各个列表的项数之和 */
const itemCount = (blocks: readonly LogBlock[]) =>
  blocks.reduce((sum, block) => sum + (block.type === 'list' ? block.items.length : 0), 0);

function Block({ block }: { readonly block: LogBlock }) {
  switch (block.type) {
    case 'heading': {
      const Heading = block.level === 2 ? 'h2' : 'h3';
      return (
        <Heading className={styles.heading}>
          <Inline nodes={block.children} />
        </Heading>
      );
    }
    case 'paragraph':
      return (
        <p>
          <Inline nodes={block.children} />
        </p>
      );
    case 'list': {
      const items = block.items.map((item, index) => (
        <li key={index}>
          <Blocks blocks={item} />
        </li>
      ));
      return block.start === null ? <ul>{items}</ul> : <ol start={block.start}>{items}</ol>;
    }
    case 'quote':
      return (
        <blockquote className={styles.stack}>
          <Blocks blocks={block.children} />
        </blockquote>
      );
    case 'code':
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case 'divider':
      return <hr />;
    case 'table': {
      const [head = [], ...rows] = block.rows;
      const cells = (row: typeof head, Cell: 'th' | 'td') =>
        row.map((cell, index) => (
          <Cell key={index} style={{ textAlign: block.align[index] ?? undefined }}>
            <Inline nodes={cell} />
          </Cell>
        ));
      return (
        <div className={styles.scroll}>
          <table>
            <thead>
              <tr>{cells(head, 'th')}</tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>{cells(row, 'td')}</tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case 'image':
      return <Picture image={block.image} />;
    case 'note':
      return (
        <div className={styles.note} data-tone={block.tone}>
          {block.tone === 'warning' ? <Warning20Regular /> : <Info20Regular />}
          <div className={styles.stack}>
            <Blocks blocks={block.children} />
          </div>
        </div>
      );
    case 'split':
      return (
        <div className={styles.split} data-side={block.side}>
          <Picture image={block.image} />
          <div className={styles.stack}>
            <Blocks blocks={block.children} />
          </div>
        </div>
      );
    case 'cards':
      return (
        <div className={styles.cards} style={columnsOf(block.cards.length)}>
          {block.cards.map((card, index) => (
            <Card key={index} card={card} />
          ))}
        </div>
      );
    case 'details': {
      const count = itemCount(block.children);
      return (
        <details className={styles.details} open={block.open}>
          <summary>
            {block.title}
            {count > 0 && <span className={styles.count}>{count}</span>}
            <ChevronDown16Regular />
          </summary>
          <div className={`${styles.stack} ${styles.fold}`}>
            <Blocks blocks={block.children} />
          </div>
        </details>
      );
    }
    case 'actions':
      return (
        <div className={styles.actions}>
          {block.buttons.map((button, index) => (
            <Action key={index} button={button} />
          ))}
        </div>
      );
  }
}

function Blocks({ blocks }: { readonly blocks: readonly LogBlock[] }) {
  return blocks.map((block, index) => <Block key={index} block={block} />);
}

/** 没有自由排版的正文时，亮点排成卡片，修复收进一组 */
function blocksOf(notes: ChangelogNotes, fixesTitle: string): readonly LogBlock[] {
  if (notes.body) return notes.body;
  const cards = notes.items.map(({ icon, title, text }): LogCard => ({
    icon,
    title,
    children: text ? [{ type: 'paragraph', children: [text] }] : [],
  }));
  const fixes = notes.fixes.map((fix): readonly LogBlock[] => [
    { type: 'paragraph', children: [fix] },
  ]);
  return [
    ...(cards.length ? [{ type: 'cards', cards } as const] : []),
    ...(fixes.length
      ? [
          {
            type: 'details',
            title: notes.fixesTitle ?? fixesTitle,
            open: cards.length === 0,
            children: [{ type: 'list', start: null, items: fixes }],
          } as const,
        ]
      : []),
  ];
}

export function LogCover({ image, tools }: { readonly image: LogImage; readonly tools: LogTools }) {
  return (
    <LogToolsContext value={tools}>
      <Picture image={image} cover />
    </LogToolsContext>
  );
}

/** 一个版本的正文，标题与摘要由窗口显示 */
export function ChangelogBody({
  notes,
  fixesTitle,
  tools,
}: {
  readonly notes: ChangelogNotes;
  readonly fixesTitle: string;
  readonly tools: LogTools;
}) {
  const blocks = blocksOf(notes, fixesTitle);
  if (blocks.length === 0) return null;
  return (
    <LogToolsContext value={tools}>
      <div className={styles.body}>
        <Blocks blocks={blocks} />
      </div>
    </LogToolsContext>
  );
}
