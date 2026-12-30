import {
  Button,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Option,
  Spinner,
  makeStyles,
  tokens,
} from '@fluentui/react-components';
import { Dialog, useDialogExit } from '../../motion/Surfaces.tsx';
import { ReasonTooltip } from '../../kit/ReasonTooltip.tsx';
import { Tooltip } from '../../kit/Tooltip.tsx';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import { ArrowClockwise20Regular } from '@fluentui/react-icons';
import { translateAtom } from '../../i18n/locale.ts';
import { ScrollDropdown } from '../../kit/ScrollDropdown.tsx';
import { PresetChips } from '../../track/PresetChips.tsx';
import { QueryBox } from '../../track/QueryBox.tsx';
import type { QueryInput } from '../../track/queryInput.ts';
import {
  PLAYCOUNT_GROUP,
  presetOf,
  togglePreset,
  type PresetId,
} from '../../track/queryPresets.ts';
import { allOf, queryWords, wordsQuery, type QueryScope } from '../../track/trackQuery.ts';
import { durationText } from '../../table/cellText.ts';
import { useViewControlStyles } from '../../theme/controlStyles.ts';
import { DialogSurface } from '../../theme/DialogSurface.tsx';
import {
  CHANNEL_SORTS,
  channelWithQuery,
  type HomeChannel,
  type ChannelSort,
} from './homeChannels.ts';
import { HOME_CHANNEL_TEMPLATES, type HomeChannelDraft } from './homeChannelTemplates.ts';
import { useHomeServices } from './homeContext.ts';
import { useChannelQuery } from './useChannelQuery.ts';
import { CHANNEL_PREVIEW_LIMIT, type ChannelQueryService } from './channelQuery.ts';
import styles from './HomeChannelDialog.module.css';

const useStyles = makeStyles({
  content: {
    display: 'flex',
    flexDirection: 'column',
    rowGap: tokens.spacingVerticalM,
  },
});

interface HomeChannelDialogProps {
  readonly channel: HomeChannel | null;
  readonly draft?: HomeChannelDraft;
  readonly onClose: () => void;
}
export function HomeChannelDialog(props: HomeChannelDialogProps) {
  const query = useChannelQuery(CHANNEL_PREVIEW_LIMIT);
  return query ? <ChannelEditor {...props} query={query} /> : null;
}

function ChannelEditor({
  channel,
  draft,
  onClose,
  query,
}: HomeChannelDialogProps & {
  readonly query: ChannelQueryService;
}) {
  const home = useHomeServices();
  const classes = useStyles();
  const controls = useViewControlStyles();
  const t = useAtomValueRawSync(translateAtom);
  const preview = useAtomValueRawSync(query.state);
  const saved = useAtomValueRawSync(home.channels.state);
  const feed = useAtomValueRawSync(home.feed.state);
  const exit = useDialogExit(onClose);
  const initial = channel ?? draft;
  const [id] = useState(() => channel?.id ?? crypto.randomUUID());
  const [name, setName] = useState(initial?.name ?? '');
  const [input, setInput] = useState<QueryInput>({
    mode: initial ? 'advanced' : 'text',
    text: '',
    advancedText: initial?.query ?? '',
  });
  const [scope, setScope] = useState<QueryScope>('all');
  const [presets, setPresets] = useState<ReadonlySet<PresetId>>(new Set());
  const [menuOpen, setMenuOpen] = useState(false);
  const [templateId, setTemplateId] = useState(
    HOME_CHANNEL_TEMPLATES.find((item) => item.query === draft?.query)?.id ?? '',
  );
  const [sort, setSort] = useState<ChannelSort>(initial?.sort ?? 'album');
  const template = HOME_CHANNEL_TEMPLATES.find((item) => item.id === templateId);
  const sortLabel = t(
    sort === 'album' ? 'home.sortAlbum' : sort === 'title' ? 'home.sortTitle' : 'home.sortRandom',
  );
  const text = allOf([
    input.mode === 'advanced' ? input.advancedText : wordsQuery(queryWords(input.text), scope),
    ...[...presets].map((preset) => presetOf(preset).query),
  ]);
  const missingStatistics =
    feed.available === false &&
    [...presets].some((preset) => presetOf(preset).group === PLAYCOUNT_GROUP);
  const matchesPreview = preview.query === text && preview.sort === sort;
  const tooLong = text.length > 8000;
  // 新建或改了查询时，查询与别的频道相同就不能保存
  const duplicate =
    text.trim() !== channel?.query.trim() ? channelWithQuery(saved.items, text, id) : undefined;
  useEffect(() => {
    query.setQuery(tooLong ? '' : text, sort);
  }, [query, text, sort, tooLong]);
  const valid =
    name.trim() &&
    !tooLong &&
    !missingStatistics &&
    !duplicate &&
    preview.status === 'ready' &&
    matchesPreview &&
    !preview.dirty &&
    !saved.saving;
  const save = async () => {
    if (!valid) return;
    if (await home.channels.save({ id, name: name.trim(), query: text, sort }, !!channel))
      exit.close();
  };
  return (
    <Dialog
      open={exit.open}
      surfaceMotion={exit.surfaceMotion}
      onOpenChange={(_, data) => {
        if (!data.open && !saved.saving) exit.close();
      }}
    >
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{t(channel ? 'home.editChannel' : 'home.newChannel')}</DialogTitle>
          <DialogContent className={classes.content}>
            {!channel && (
              <Field label={t('home.template')}>
                <ScrollDropdown
                  inlinePopup
                  className={controls.field}
                  value={t(template?.label ?? 'home.templateCustom')}
                  selectedOptions={[templateId]}
                  disabled={saved.saving}
                  onOptionSelect={(_, data) => {
                    if (data.optionValue === undefined) return;
                    setTemplateId(data.optionValue);
                    const selected = HOME_CHANNEL_TEMPLATES.find(
                      (item) => item.id === data.optionValue,
                    );
                    if (!selected) return;
                    setName(t(selected.label));
                    setInput({ mode: 'advanced', text: '', advancedText: selected.query });
                    setPresets(new Set());
                    setSort('random');
                  }}
                >
                  <Option value="">{t('home.templateCustom')}</Option>
                  {HOME_CHANNEL_TEMPLATES.map((template) => {
                    const missing = template.statistics && feed.available !== true;
                    return (
                      <ReasonTooltip
                        key={template.id}
                        reason={missing ? t('query.needsPlaycount') : undefined}
                      >
                        <Option value={template.id} disabled={missing}>
                          {t(template.label)}
                        </Option>
                      </ReasonTooltip>
                    );
                  })}
                </ScrollDropdown>
              </Field>
            )}
            <Field label={t('home.name')} required>
              <Input
                className={controls.field}
                value={name}
                maxLength={120}
                disabled={saved.saving}
                onChange={(_, data) => setName(data.value)}
              />
            </Field>
            <Field
              label={t('home.query')}
              validationState={tooLong || missingStatistics || duplicate ? 'error' : 'none'}
              validationMessage={
                tooLong
                  ? t('home.queryTooLong')
                  : missingStatistics
                    ? t('query.needsPlaycount')
                    : duplicate
                      ? t('home.channelExists', { name: duplicate.name })
                      : undefined
              }
            >
              <QueryBox
                form
                input={input}
                scope={scope}
                invalid={tooLong}
                menuOpen={menuOpen && !saved.saving}
                placeholder={t('home.queryPlaceholder')}
                label={t('home.query')}
                onChange={(next) => {
                  if (!saved.saving) setInput(next);
                }}
                onEnter={() => {
                  if (!tooLong) query.setQuery(text, sort, true);
                }}
                onScope={setScope}
                onMenuOpenChange={setMenuOpen}
              />
            </Field>
            <PresetChips
              checked={presets}
              playcount={feed.available}
              onToggle={(preset) => {
                if (!saved.saving) setPresets((previous) => togglePreset(previous, preset));
              }}
            />
            <Field label={t('home.sort')}>
              <ScrollDropdown
                inlinePopup
                className={controls.field}
                value={sortLabel}
                selectedOptions={[sort]}
                disabled={saved.saving}
                onOptionSelect={(_, data) => {
                  const next = CHANNEL_SORTS.find((value) => value === data.optionValue);
                  if (!next) return;
                  setSort(next);
                }}
              >
                <Option value="album">{t('home.sortAlbum')}</Option>
                <Option value="title">{t('home.sortTitle')}</Option>
                <Option value="random">{t('home.sortRandom')}</Option>
              </ScrollDropdown>
            </Field>
            <section className={styles.preview} aria-label={t('home.preview')} aria-live="polite">
              <header className={styles['preview-header']}>
                <span>{t('home.preview')}</span>
                <Tooltip content={t('home.refreshPreview')} relationship="label">
                  <Button
                    className={controls.field}
                    icon={<ArrowClockwise20Regular />}
                    disabled={saved.saving || tooLong}
                    onClick={() => query.setQuery(text, sort, true)}
                  />
                </Tooltip>
              </header>
              {!tooLong && (!matchesPreview || preview.status === 'loading') && (
                <Spinner size="tiny" label={t('album.loading')} />
              )}
              {matchesPreview && preview.status === 'ready' && (
                <>
                  <p>
                    {t(preview.total ? 'home.previewCount' : 'home.previewEmpty', {
                      count: preview.total,
                    })}
                  </p>
                  {preview.tracks.map((track) => (
                    <div key={track.handle} className={styles['preview-row']}>
                      <div className={styles.metadata}>
                        <span data-tip={track.title}>{track.title || track.handle}</span>
                        <small>{track.artist}</small>
                      </div>
                      <span>{durationText(track.duration ?? 0)}</span>
                    </div>
                  ))}
                </>
              )}
              {matchesPreview && ['failed', 'unavailable', 'disabled'].includes(preview.status) && (
                <>
                  <p role="alert">{t('home.queryFailed')}</p>
                  <Button className={controls.field} onClick={() => query.retry()}>
                    {t('album.retry')}
                  </Button>
                </>
              )}
              {preview.dirty && (
                <Button className={controls.field} onClick={() => query.retry()}>
                  {t('home.refresh')}
                </Button>
              )}
              {saved.saveFailed && <p role="alert">{t('home.savedFailed')}</p>}
            </section>
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" disabled={!valid} onClick={() => void save()}>
              {t('home.save')}
            </Button>
            <Button className={controls.field} disabled={saved.saving} onClick={exit.close}>
              {t('common.cancel')}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
