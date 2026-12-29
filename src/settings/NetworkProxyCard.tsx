import { Input, makeStyles, mergeClasses } from '@fluentui/react-components';
import { Globe20Regular } from '@fluentui/react-icons';
import { useAtomValueRawSync } from 'jotai/react';
import { useEffect, useState } from 'react';
import type { MessageKey } from '../i18n/en.ts';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { networkProxyKey } from '../server/networkProxy.ts';
import {
  parseProxyEndpoint,
  PROXY_MODES,
  type ProxyMode,
  type ProxySetting,
} from '../server/networkProxyProtocol.ts';
import { useViewControlStyles } from '../theme/controlStyles.ts';
import { SettingsExpander } from './SettingsExpander.tsx';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSelect } from './SettingsSelect.tsx';
import { useSettingsLayout } from './useSettingsLayout.ts';

const MODE_LABELS: Readonly<Record<ProxyMode, MessageKey>> = {
  system: 'online.proxySystem',
  direct: 'online.proxyDirect',
  custom: 'online.proxyCustom',
};

const useStyles = makeStyles({
  address: { width: '220px', minWidth: 0 },
  fill: { width: '100%' },
});

/** 在线音乐服务的网络代理。设置存在后端：连上后读一次，改动保存成功才算数 */
export function NetworkProxyCard() {
  const t = useAtomValueRawSync(translateAtom);
  const service = useService(networkProxyKey);
  const port = useAtomValueRawSync(service.backend.port);
  const lost = useAtomValueRawSync(service.backend.failed);
  const controls = useViewControlStyles();
  const classes = useStyles();
  const { compact } = useSettingsLayout();
  const [saved, setSaved] = useState<ProxySetting | null>(null);
  // 选了自定义、还没填地址时，与保存过的不同
  const [mode, setMode] = useState<ProxyMode>('system');
  const [address, setAddress] = useState('');
  const [error, setError] = useState<MessageKey | null>(null);

  useEffect(() => {
    if (port === null) return;
    let live = true;
    void service.read().then(
      (setting) => {
        if (!live) return;
        setSaved(setting);
        setMode(setting.mode);
        setAddress(setting.url);
        setError(null);
      },
      () => live && setError('online.unavailableDetail'),
    );
    return () => {
      live = false;
    };
  }, [service, port]);

  function save(next: ProxySetting): void {
    setError(null);
    void service.save(next).then(setSaved, () => {
      setError('online.changeFailed');
      if (saved) setMode(saved.mode);
    });
  }
  function choose(next: ProxyMode): void {
    if (!saved) return;
    setMode(next);
    setError(null);
    if (next !== 'custom' || saved.url) save({ mode: next, url: saved.url });
  }
  function commitAddress(): void {
    const url = address.trim();
    if (!url || (saved?.mode === 'custom' && saved.url === url)) return;
    if (parseProxyEndpoint(url)) save({ mode: 'custom', url });
    else setError('online.proxyInvalid');
  }

  const problem = error ?? (lost ? 'online.unavailableDetail' : null);
  return (
    <SettingsExpander
      icon={<Globe20Regular />}
      title={t('online.proxy')}
      description={t(problem ?? 'online.proxyDetail')}
      error={problem !== null}
      field
      control={(ids) => (
        <SettingsSelect
          {...ids}
          options={PROXY_MODES.map((value) => ({ value, label: t(MODE_LABELS[value]) }))}
          value={mode}
          disabled={!saved || lost}
          onChange={choose}
        />
      )}
    >
      {mode === 'custom' && (
        <SettingsRow title={t('online.proxyAddress')} description={t('online.proxyFormat')} field>
          {({ labelId, descriptionId }) => (
            <Input
              className={mergeClasses(classes.address, compact && classes.fill, controls.field)}
              aria-labelledby={labelId}
              aria-describedby={descriptionId}
              spellCheck={false}
              placeholder="127.0.0.1:7890"
              value={address}
              disabled={lost}
              onChange={(_, data) => {
                setAddress(data.value);
                setError(null);
              }}
              onBlur={commitAddress}
              onKeyDown={(event) => {
                if (event.key === 'Enter') commitAddress();
              }}
            />
          )}
        </SettingsRow>
      )}
    </SettingsExpander>
  );
}
