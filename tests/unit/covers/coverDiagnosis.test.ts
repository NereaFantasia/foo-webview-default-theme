import { describe, expect, it } from 'vitest';
import { diagnoseArtwork, trackDiagnosis } from '../../../src/covers/coverDiagnosis.ts';
import { hostFailure } from '../../fixtures/hostAnswers.ts';
import { installFakeHost, type UnitHost } from '../../fixtures/unitHost.ts';

/** 封面地址的请求一律答给定的状态，记下请求过的地址 */
function answering(status: number) {
  const asked: string[] = [];
  const request = (url: string) => {
    asked.push(url);
    return Promise.resolve(new Response(null, { status }));
  };
  return { request, asked };
}

function urls(host: UnitHost): void {
  host.answer('artwork.getFb2kUrlByPath', (params) => ({
    success: true,
    available: true,
    type: 'front',
    path: String(params['path']),
    dataUrl: `fb2k://artwork/?path=${encodeURIComponent(String(params['path']))}`,
  }));
}

describe('diagnoseArtwork', () => {
  it('盘符路径的 WAV 专辑：两种路径各问一次 fb2k://，列出所在目录与上一级的图片，不常见的文件名隐去', async () => {
    const host = installFakeHost();
    urls(host);
    host.answer('artwork.getForTrack', {
      success: true,
      available: false,
      type: 'front',
      path: 'K:\\music\\A\\01.wav',
    });
    host.answer('artwork.getAvailableArtwork', {
      success: true,
      available: false,
      artworks: [],
      sources: [],
    });
    host.answer('artwork.getFolderImages', (params) => ({
      success: true,
      images:
        params['directory'] === 'K:\\music\\A'
          ? [
              { name: 'cover.jpg', path: 'K:\\music\\A\\cover.jpg', size: 1234 },
              { name: 'My Album.PNG', path: 'K:\\music\\A\\My Album.PNG', size: 99 },
            ]
          : [],
    }));
    const fetched = answering(404);
    const lines = await diagnoseArtwork(
      { path: 'file://K:\\music\\A\\01.wav', absolutePath: 'K:\\music\\A\\01.wav' },
      host.fb,
      fetched.request,
    );
    expect(lines).toEqual([
      'form: drive ext=.wav',
      'fb2k url (path): 404',
      'fb2k url (absolute): 404',
      'getForTrack: none',
      'embedded: none',
      'folder: cover.jpg 1234, <image>.png 99',
      'parent folder: none',
    ]);
    expect(fetched.asked).toHaveLength(2);
    expect(host.callsTo('artwork.getFolderImages')).toEqual([
      { directory: 'K:\\music\\A' },
      { directory: 'K:\\music' },
    ]);
  });

  it('便携版的相对路径：取得到的图写类型与字节数，宿主的失败写错误码', async () => {
    const host = installFakeHost();
    urls(host);
    host.answer('artwork.getForTrack', {
      success: true,
      available: true,
      type: 'front',
      path: 'E:\\OST\\B\\01.flac',
      mimeType: 'image/jpeg',
      size: 5000,
    });
    host.answer('artwork.getAvailableArtwork', {
      success: true,
      available: true,
      artworks: [
        { type: 'front', source: 'embedded' },
        { type: 'back', source: 'embedded' },
      ],
      sources: ['embedded'],
    });
    host.answer('artwork.getFolderImages', hostFailure('PERMISSION_DENIED'));
    const lines = await diagnoseArtwork(
      { path: 'file-relative://..\\OST\\B\\01.flac', absolutePath: 'E:\\OST\\B\\01.flac' },
      host.fb,
      answering(200).request,
    );
    expect(lines).toEqual([
      'form: portable ext=.flac',
      'fb2k url (path): 200',
      'fb2k url (absolute): 200',
      'getForTrack: image/jpeg 5000 bytes',
      'embedded: front, back',
      'folder: PERMISSION_DENIED',
      'parent folder: PERMISSION_DENIED',
    ]);
  });

  it('网络流不是本地文件：只问 fb2k://，不取原图、不列目录', async () => {
    const host = installFakeHost();
    urls(host);
    const lines = await diagnoseArtwork(
      { path: 'http://radio.example/stream', absolutePath: 'http://radio.example/stream' },
      host.fb,
      answering(404).request,
    );
    expect(lines).toEqual(['form: stream', 'fb2k url (path): 404']);
    expect(host.callsTo('artwork.getForTrack')).toEqual([]);
  });
});

describe('trackDiagnosis', () => {
  it('CUE 子曲目在头一行写出子曲目号', async () => {
    const host = installFakeHost();
    urls(host);
    const text = await trackDiagnosis(
      { path: 'http://radio.example/stream', absolutePath: '', subsong: 2 },
      host.fb,
      answering(200).request,
    );
    expect(text.split('\n')[0]).toBe('[track] subsong=2');
  });
});
