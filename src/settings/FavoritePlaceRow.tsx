import { useAtomValueRawSync } from 'jotai/react';
import { translateAtom } from '../i18n/locale.ts';
import { useService } from '../kit/useService.ts';
import { accountFavoritesKey } from '../playback/accountFavorites.ts';
import { platformName } from '../playback/musicPlatforms.ts';
import type { MusicPlatform } from '../server/musicObjects.ts';
import { SettingsRow } from './SettingsRow.tsx';
import { SettingsSegmented } from './SettingsSegmented.tsx';

/** 账号卡里的收藏保存位置，平台能写回收藏时放在登录后的展开区里 */
export function FavoritePlaceRow({ platform }: { readonly platform: MusicPlatform }) {
  const t = useAtomValueRawSync(translateAtom);
  const account = useService(accountFavoritesKey);
  const place = useAtomValueRawSync(account.place(platform));
  const title = t('favorite.placeSetting');
  return (
    <SettingsRow title={title} field>
      {() => (
        <SettingsSegmented
          label={title}
          value={place}
          options={[
            {
              value: 'account',
              label: t('favorite.account', { platform: platformName(t, platform) }),
            },
            { value: 'local', label: t('favorite.localPlace') },
          ]}
          onChange={(value) => account.setPlace(platform, value)}
        />
      )}
    </SettingsRow>
  );
}
