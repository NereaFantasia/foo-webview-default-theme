import { describe, expect, it } from 'vitest';
import {
  backCandidates,
  discCandidates,
  discOfDir,
  imageSize,
  isBackShape,
  isScanDir,
} from '../../../../src/immersive/jewel-case/scanArt.ts';

const at = (...names: string[]) => names.map((name) => `E:\\Album\\Scans\\${name}`);

describe('封底候选', () => {
  it('文件名带 back 的排在最前，内托、侧标、小册子与卡片不算', () => {
    const paths = at(
      'Image0005.jpg',
      'Back_Inner.jpg',
      'Back.jpg',
      'Obi-back.jpg',
      'Booklet01.jpg',
      'Bonus Card Back.png',
    );
    expect(backCandidates(paths)).toEqual(at('Back.jpg', 'Image0005.jpg'));
  });

  it('其余按文件名自然顺序倒着排：编号扫描件里封底在内托之后', () => {
    const paths = at('Scan 2.png', 'Scan 10.png', 'Scan 9.png', 'wish_backg.png');
    expect(backCandidates(paths)).toEqual(
      at('wish_backg.png', 'Scan 10.png', 'Scan 9.png', 'Scan 2.png'),
    );
  });

  it('封面与碟面不参与按比例认封底', () => {
    expect(
      backCandidates(at('cover.jpg', 'folder.jpg', 'Front.png', 'Disc.png', 'CD.jpg')),
    ).toEqual([]);
  });
});

describe('碟面候选', () => {
  const paths = at(
    'Disc2.png',
    'Disc1.png',
    'CD.jpg',
    '49 CD.jpg',
    'Rebirth Story4 CD Jacket.jpg',
    'Label.jpg',
    'Back.jpg',
    'Image01.jpg',
  );

  it('只认文件名，碟号对得上的排在不带碟号的前面，带别的碟号的去掉', () => {
    expect(discCandidates(paths, 2)).toEqual(at('Disc2.png', '49 CD.jpg', 'CD.jpg', 'Label.jpg'));
  });

  it('不知道碟号时按自然顺序全留下', () => {
    expect(discCandidates(paths, null)).toEqual(
      at('49 CD.jpg', 'CD.jpg', 'Disc1.png', 'Disc2.png', 'Label.jpg'),
    );
  });
});

describe('目录', () => {
  it('一张碟一个的目录读出碟号，名字中间带碟号的不算', () => {
    expect(discOfDir('CD1')).toBe(1);
    expect(discOfDir('Disc 2 - Bonus')).toBe(2);
    expect(discOfDir('DVD-1')).toBe(1);
    expect(discOfDir('ARCD0050')).toBeNull();
    expect(discOfDir('Scans')).toBeNull();
  });

  it('像放扫描件的子目录才进去找', () => {
    for (const name of ['Scans', 'BK', 'Jacket', 'ジャケット', 'Images', 'Booklet'])
      expect(isScanDir(name)).toBe(true);
    for (const name of ['CD2', 'Bonus Tracks', 'Extras']) expect(isScanDir(name)).toBe(false);
  });
});

it('宽高比在 1.12 到 1.34 之间的才像封底', () => {
  expect(isBackShape({ width: 1300, height: 1000 })).toBe(true);
  expect(isBackShape({ width: 1150, height: 1000 })).toBe(true);
  expect(isBackShape({ width: 1000, height: 1000 })).toBe(false);
  expect(isBackShape({ width: 1400, height: 1000 })).toBe(false);
});

describe('从文件头读尺寸', () => {
  const segment = (marker: number, ...payload: number[]) => [
    0xff,
    marker,
    (payload.length + 2) >> 8,
    (payload.length + 2) & 0xff,
    ...payload,
  ];

  it('JPEG 跳过 Exif、哈夫曼表与填充字节，取帧头里的宽高', () => {
    const jpeg = Uint8Array.of(
      0xff,
      0xd8,
      ...segment(0xe1, 1, 2, 3, 4),
      ...segment(0xc4, 0, 0),
      0xff,
      ...segment(0xc2, 8, 0x03, 0x20, 0x04, 0xb0, 3),
    );
    expect(imageSize(jpeg)).toEqual({ width: 1200, height: 800 });
    expect(imageSize(jpeg.slice(0, 16))).toBeNull();
  });

  it('PNG 取 IHDR 里的宽高', () => {
    const png = new Uint8Array(24);
    const view = new DataView(png.buffer);
    view.setUint32(0, 0x89504e47);
    view.setUint32(4, 0x0d0a1a0a);
    view.setUint32(8, 13);
    view.setUint32(12, 0x49484452);
    view.setUint32(16, 1500);
    view.setUint32(20, 1200);
    expect(imageSize(png)).toEqual({ width: 1500, height: 1200 });
  });

  it('不认识的格式读不出来', () => {
    expect(imageSize(Uint8Array.of(0x49, 0x49, 0x2a, 0))).toBeNull();
  });
});
