import { useEffect, useState } from 'react';
import type { LibraryTrack } from 'foo-webview-sdk';
import { trackArtworkKey } from '../../covers/trackArtwork.ts';
import { settle } from '../../host/hostCall.ts';
import type { Translate } from '../../i18n/translate.ts';
import { useService } from '../../kit/useService.ts';
import { InfoAction, InfoSection, InfoTable } from '../../track/info/InfoParts.tsx';
import type { TrackInfoService } from '../../track/info/trackInfo.ts';
import { infoFilePath, type TrackInfoState } from '../../track/info/trackInfoModel.ts';
import { infoBytes } from '../../track/info/trackInfoRows.ts';
import { SongColors } from './SongColors.tsx';

/** 位置只显示最后几级，通常是艺人、专辑与文件名；完整路径在悬停提示里 */
const PATH_PARTS = 3;

/** 原图的宽高；没有封面或读不出时为 null */
function useCoverSize(handle: string): string | null {
  const artwork = useService(trackArtworkKey);
  const [found, setFound] = useState<{ handle: string; size: string } | null>(null);
  useEffect(() => {
    const image = new Image();
    let current = true;
    image.onload = () => {
      if (current) setFound({ handle, size: `${image.naturalWidth} × ${image.naturalHeight}` });
    };
    void settle(() => artwork.urlOf(handle, 'front')).then((answer) => {
      if (current && answer?.success && answer.available) image.src = answer.dataUrl;
    });
    return () => {
      current = false;
      image.src = '';
    };
  }, [artwork, handle]);
  return found?.handle === handle ? found.size : null;
}

/** 「文件」：封面的尺寸与取色、大小、修改时间与位置 */
export function SongFile({
  state,
  t,
  locale,
  service,
  track,
}: {
  readonly state: TrackInfoState;
  readonly t: Translate;
  readonly locale: string;
  readonly service: Pick<TrackInfoService, 'openFolder'>;
  readonly track: LibraryTrack;
}) {
  const coverSize = useCoverSize(track.handle);
  const path = track.absolutePath || track.path;
  const file = state.file.status === 'ready' && state.file.value.exists ? state.file.value : null;
  return (
    <InfoSection
      title={t('song.file')}
      name="file"
      action={
        file &&
        infoFilePath(track) && (
          <InfoAction onClick={() => void service.openFolder()}>
            {t('trackInfo.openFolder')}
          </InfoAction>
        )
      }
    >
      <InfoTable
        rows={[
          [t('song.coverSize'), coverSize],
          [
            t(track.subsong > 0 ? 'trackInfo.sourceSize' : 'trackInfo.size'),
            infoBytes(file?.size, locale),
          ],
          [
            t('trackInfo.modified'),
            file?.modified === undefined
              ? null
              : new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
                  file.modified,
                ),
          ],
          [t('trackInfo.path'), path.split(/[\\/]/).slice(-PATH_PARTS).join('\\'), path],
        ]}
      >
        <SongColors t={t} locale={locale} />
      </InfoTable>
    </InfoSection>
  );
}
