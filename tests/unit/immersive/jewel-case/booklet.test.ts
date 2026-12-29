import { describe, expect, it } from 'vitest';
import {
  FIT,
  clampView,
  collectPages,
  pageLabel,
  pageTotal,
  sheetsOf,
  visiblePart,
  zoomAt,
  type BookletPage,
} from '../../../../src/immersive/jewel-case/booklet.ts';
import { flightPath } from '../../../../src/immersive/jewel-case/bookletFlight.ts';
import {
  createBookletMotion,
  type BookletMotion,
} from '../../../../src/immersive/jewel-case/bookletMotion.ts';
import type { ImageSize } from '../../../../src/immersive/jewel-case/scanArt.ts';

const SINGLE = { width: 1000, height: 1000 };
const SPREAD = { width: 2000, height: 1000 };
const OBI = { width: 400, height: 1200 };
const TRAY = { width: 1180, height: 1000 };
const BACK = { width: 1270, height: 1000 };

const at = (name: string) => `E:\\Q\\Scan\\${name}`;

/** 按文件名返回图片尺寸，未列出的视为无法读取 */
function sizes(table: Record<string, ImageSize>) {
  return (path: string) => Promise.resolve(table[path] ?? null);
}

/** 碟片检查的替代实现，始终返回 false */
const noDisc = () => Promise.resolve(false);

const names = (pages: readonly BookletPage[]) =>
  pages.map((page) => page.path.slice(page.path.lastIndexOf('\\') + 1));

/** RD-Sounds《Q》的扫描件：封面、最后一页、六个跨页、侧标、内托、封底、碟片两面 */
const Q: Record<string, ImageSize> = {
  [at('folder.jpg')]: SINGLE,
  [at('Image01.jpg')]: SINGLE,
  [at('Image02.jpg')]: SINGLE,
  [at('Image03.jpg')]: SPREAD,
  [at('Image04.jpg')]: SPREAD,
  [at('Image05.jpg')]: SPREAD,
  [at('Image06.jpg')]: SPREAD,
  [at('Image07.jpg')]: SPREAD,
  [at('Image08.jpg')]: SPREAD,
  [at('Image09.jpg')]: OBI,
  [at('Image10.jpg')]: TRAY,
  [at('Image11.jpg')]: BACK,
  [at('Image12.jpg')]: SINGLE,
  [at('Image13.jpg')]: SINGLE,
};

const page = (path: string, size: ImageSize, shape: BookletPage['shape']): BookletPage => ({
  path,
  size,
  shape,
});
const single = (name: string) => page(name, SINGLE, 'single');
const spread = (name: string) => page(name, SPREAD, 'spread');

describe('认歌词本页', () => {
  it('编号扫描件从头取连续的一段页，遇到侧标就停：之后的封底与碟片两面不算页', async () => {
    const pages = await collectPages(Object.keys(Q), sizes(Q), noDisc);
    expect(names(pages)).toEqual([
      'Image01.jpg',
      'Image02.jpg',
      'Image03.jpg',
      'Image04.jpg',
      'Image05.jpg',
      'Image06.jpg',
      'Image07.jpg',
      'Image08.jpg',
    ]);
  });

  it('按名字排的在前：front、front_inner、booklet 按编号，back_inner 最后；封面、封底、碟面、侧标的名字不算页', async () => {
    const table = Object.fromEntries(
      [
        'Back.jpg',
        'Back_Inner.jpg',
        'Booklet 10.jpg',
        'Booklet 2.jpg',
        'Disc.jpg',
        'Front.jpg',
        'Front_Inner.jpg',
        'Obi.jpg',
        'cover.jpg',
      ].map((name) => [at(name), SINGLE]),
    );
    expect(names(await collectPages(Object.keys(table), sizes(table), noDisc))).toEqual([
      'Front.jpg',
      'Front_Inner.jpg',
      'Booklet 2.jpg',
      'Booklet 10.jpg',
      'Back_Inner.jpg',
    ]);
  });

  it('几个目录都有像页的图时取页最多的那个', async () => {
    const table = {
      'E:\\Q\\scan.jpg': SINGLE,
      'E:\\Q\\poster.jpg': SINGLE,
      [at('1.jpg')]: SPREAD,
      [at('2.jpg')]: SPREAD,
      [at('3.jpg')]: SPREAD,
    };
    expect(names(await collectPages(Object.keys(table), sizes(table), noDisc))).toEqual([
      '1.jpg',
      '2.jpg',
      '3.jpg',
    ]);
  });

  it('末尾近乎方形的单页是碟片时去掉，从末尾往前看到第一张不是碟片的为止', async () => {
    // Alstroemeria Records《Lovelight》：外封与内页为两个跨页，碟片紧随其后，两者之间没有封底
    const table = {
      [at('Lovelight_0000.JPG')]: SPREAD,
      [at('Lovelight_0001.JPG')]: SPREAD,
      [at('Lovelight_0002.JPG')]: { width: 1425, height: 1445 },
      [at('Lovelight_0003.JPG')]: SINGLE,
    };
    const asked: string[] = [];
    const isDisc = (page: BookletPage) => {
      asked.push(names([page])[0] ?? '');
      return Promise.resolve(page.path.endsWith('0002.JPG') || page.path.endsWith('0003.JPG'));
    };
    expect(names(await collectPages(Object.keys(table), sizes(table), isDisc))).toEqual([
      'Lovelight_0000.JPG',
      'Lovelight_0001.JPG',
    ]);
    // 跨页不需要解码
    expect(asked).toEqual(['Lovelight_0003.JPG', 'Lovelight_0002.JPG']);
  });

  it('只有一张单页时那是专辑封面，不算歌词本', async () => {
    const table = { [at('jacket.jpg')]: SINGLE };
    expect(await collectPages(Object.keys(table), sizes(table), noDisc)).toEqual([]);
  });
});

describe('排成版面', () => {
  it('《Q》：紧跟封面的单页是最后一页，与封面拼成外封排在最前，跨页各成一个版面；共 14 页', () => {
    const pages = [single('01'), single('02'), ...['03', '04', '05', '06', '07', '08'].map(spread)];
    const sheets = sheetsOf(pages);
    expect(sheets[0]).toMatchObject({
      kind: 'open',
      left: { page: 1, half: 'whole' },
      right: { page: 0, half: 'whole' },
    });
    expect(sheets[1]).toMatchObject({
      left: { page: 2, half: 'left' },
      right: { page: 2, half: 'right' },
    });
    expect(sheets.at(-1)).toMatchObject({
      left: { page: 7, half: 'left' },
      right: { page: 7, half: 'right' },
    });
    expect(pageTotal(pages)).toBe(14);
    expect(sheets.map((sheet) => pageLabel(sheet, 14))).toEqual([
      '1 / 14',
      '2–3 / 14',
      '4–5 / 14',
      '6–7 / 14',
      '8–9 / 14',
      '10–11 / 14',
      '12–13 / 14',
    ]);
  });

  it('连着的单页两两配成左右页，落单的单独放在左页；末尾落单的是封底，拼到封面左边', () => {
    const pages = [single('c'), single('a'), single('b'), single('d'), spread('s'), single('e')];
    const sheets = sheetsOf(pages);
    const leaves = sheets.map((sheet) =>
      sheet.kind === 'open' ? [sheet.left?.page ?? null, sheet.right?.page ?? null] : null,
    );
    expect(leaves).toEqual([
      [5, 0],
      [1, 2],
      [3, null],
      [4, 4],
    ]);
  });

  it('第一张是跨页时它就是外封，照原样排在最前：左半封底、右半封面', () => {
    const pages = [spread('outer'), spread('a'), spread('b')];
    const sheets = sheetsOf(pages);
    expect(sheets[0]).toMatchObject({
      left: { page: 0, half: 'left' },
      right: { page: 0, half: 'right' },
    });
    expect(sheets.map((sheet) => pageLabel(sheet, pageTotal(pages)))).toEqual([
      '1 / 6',
      '2–3 / 6',
      '4–5 / 6',
    ]);
  });

  it('只有一张跨页时照原样翻开，不拆成封面封底', () => {
    expect(sheetsOf([spread('lyrics')])).toEqual([
      {
        kind: 'open',
        left: { page: 0, half: 'left' },
        right: { page: 0, half: 'right' },
        first: 1,
        last: 2,
      },
    ]);
  });

  it('长折页按宽高比四舍五入算页数，与竖长页各自单独成一个版面', () => {
    const pages = [
      single('cover'),
      page('fold', { width: 2900, height: 1000 }, 'fold'),
      page('tall', { width: 700, height: 1000 }, 'tall'),
    ];
    const sheets = sheetsOf(pages);
    expect(sheets.map((sheet) => [sheet.kind, sheet.first, sheet.last])).toEqual([
      ['open', 1, 1],
      ['loose', 2, 4],
      ['loose', 5, 5],
    ]);
  });
});

describe('缩放与平移', () => {
  const stage = { width: 1280, height: 800 };
  const rect = { x: 100, y: 96, width: 1080, height: 540 };

  it('以指针为中心缩放：指针下的那一点留在原处', () => {
    expect(zoomAt(FIT, 2, 300, 200, rect, stage)).toEqual({ zoom: 2, x: 340, y: 166 });
  });

  it('放大后平移不露出舞台边；缩回 1 就是适应窗口，最大 400%', () => {
    expect(clampView({ zoom: 2, x: 1000, y: -1000 }, rect, stage)).toEqual({
      zoom: 2,
      x: 440,
      y: -106,
    });
    expect(zoomAt({ zoom: 2, x: 300, y: 50 }, 0.5, 0, 0, rect, stage)).toEqual(FIT);
    expect(zoomAt(FIT, 10, 640, 366, rect, stage).zoom).toBe(4);
  });

  it('小图里的框是此刻看得到的那一块', () => {
    const part = visiblePart({ zoom: 2, x: 0, y: 0 }, rect, stage);
    expect(part.x).toBeCloseTo(440 / 2160);
    expect(part.width).toBeCloseTo(1280 / 2160);
    expect(part.y).toBeCloseTo(174 / 1080);
    expect(part.height).toBeCloseTo(800 / 1080);
  });
});

describe('取出的飞行', () => {
  /** 关键帧中 matrix3d 的 16 个数值 */
  const numbers = (frame: string) =>
    (/matrix3d\(([^)]*)\)/.exec(frame)?.[1] ?? '').split(',').map(Number);

  it('从盒盖内页的变换出发，落在版面 1 的位置，封面一面朝前', () => {
    const stage = { width: 1280, height: 800 };
    const start = [2, 0, 0, 0, 0, 2, 0, 0, 0, 0, 2, 0, -300, 50, -200, 1];
    const path = flightPath(start, { x: 640, y: 96, width: 540, height: 540 }, stage, 5);
    const close = (actual: readonly number[], expected: readonly number[]) =>
      expected.forEach((value, k) => expect(actual[k]).toBeCloseTo(value));
    close(numbers(path(0)), start);
    // 落在右页：中心相对舞台中心为 (270, -34)，边长 540 像素，即 120 毫米乘以 4.5。
    // 绕竖轴转动半圈，因此 x、z 两轴反向，元素的背面（封面）朝向镜头
    const end = numbers(path(1));
    close([end[0] ?? NaN, end[10] ?? NaN], [-4.5, -1]);
    close(end.slice(12, 15), [270, -34, 0]);
  });
});

describe('歌词本的编排', () => {
  /** 一帧的状态：取出的进度、封底展开的程度与正在翻动的纸张 */
  interface Frame {
    readonly out: number;
    readonly unfold: number;
    readonly lo: number;
    readonly hi: number;
    readonly progress: number;
  }

  /** 以每秒 60 帧推进到停止，记录每一帧 */
  function run(motion: BookletMotion): Frame[] {
    const frames: Frame[] = [];
    for (let k = 0; k < 600 && motion.step(1 / 60); k++) {
      frames.push({ out: motion.out, unfold: motion.unfold, ...motion.turn });
    }
    return frames;
  }

  /** 取出歌词本，并等待其在第一个版面落定 */
  function landed(count: number): BookletMotion {
    const motion = createBookletMotion(count);
    motion.launch();
    run(motion);
    return motion;
  }

  it('外封有封底时，合着飞到落点才展开封底，展开完才能翻页；放回时封底跟着飞行一起收', () => {
    const motion = createBookletMotion(4, true);
    motion.launch();
    const frames = run(motion);
    const opening = frames.findIndex((frame) => frame.unfold > 0.001);
    expect(frames[opening]?.out).toBeGreaterThan(0.95);
    expect(frames.every((frame) => frame.unfold === 0 || frame.out > 0.95)).toBe(true);
    expect(motion.landed).toBe(true);
    expect(motion.unfold).toBe(1);
    motion.close();
    for (const frame of run(motion))
      expect(frame.unfold).toBeLessThanOrEqual(Math.max(frame.out, 0));
  });

  it('跨几个版面都只翻一张纸，背面直接是目标版面，中间的版面不画', () => {
    const motion = landed(8);
    motion.go(5);
    for (const frame of run(motion)) expect([frame.lo, frame.hi]).toEqual([0, 5]);
    expect(motion.turn).toEqual({ lo: 5, hi: 5, progress: 0 });
  });

  it('连按时正在翻的那张先落下，再从落下的版面起翻到目标', () => {
    const motion = landed(8);
    motion.go(1);
    motion.step(0.1);
    motion.go(3);
    const pairs = new Set(run(motion).map((frame) => `${frame.lo}-${frame.hi}`));
    expect([...pairs]).toEqual(['0-1', '1-3']);
    expect(motion.target).toBe(3);
  });

  it('翻到一半往回翻，纸原路落回，不另翻一张', () => {
    const motion = landed(8);
    motion.go(1);
    motion.step(0.1);
    motion.go(0);
    for (const frame of run(motion)) expect([frame.lo, frame.hi]).toEqual([0, 1]);
    expect(motion.turn).toEqual({ lo: 0, hi: 0, progress: 0 });
  });

  it('放回时一张纸直接翻回第一个版面，与飞回同时走、同样快；离盒盖只剩零头时就算放回', () => {
    const motion = landed(8);
    motion.go(4);
    run(motion);
    motion.close();
    const frames = run(motion);
    for (const frame of frames.slice(0, -1)) {
      expect([frame.lo, frame.hi]).toEqual([0, 4]);
      expect(frame.progress).toBeCloseTo(frame.out, 6);
    }
    // 与盒盖的差小于 1% 的一帧即为最后一帧，不等待弹簧的末段
    expect(frames.findIndex((frame) => frame.out < 0.01)).toBe(frames.length - 1);
    expect(frames.at(-1)?.out).toBe(0);
  });
});
