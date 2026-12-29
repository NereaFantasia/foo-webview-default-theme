import { describe, expect, it } from 'vitest';
import {
  glitterPaints,
  type GlitterPaints,
} from '../../../../../src/immersive/backdrop/glitter/glitterPalette.ts';
import { oklchOf, type Rgb } from '../../../../../src/immersive/backdrop/glitter/oklch.ts';
import { profileFromPixels } from '../../../../../src/theme/coverPalette.ts';

// 「流动亮片」的用色：主色是封面里占得最多的颜色，黑白灰也算，其余颜色成片落在主色里，看得见但不抢；没有彩色的封面不添彩色

type Color = readonly [number, number, number];
const WHITE: Color = [250, 248, 244];
const BLACK: Color = [15, 15, 15];
const GOLD: Color = [205, 160, 50];
const BLUE: Color = [43, 70, 158];
const RED: Color = [200, 35, 40];
const GREEN: Color = [30, 140, 80];
const PINK: Color = [177, 125, 162];
const TEAL: Color = [20, 37, 33];
const COPPER: Color = [118, 93, 72];
/** 几乎全黑，数值上偏紫，看不出颜色 */
const NIGHT: Color = [14, 3, 20];

/** 每种颜色各占 `count` 个像素的封面 */
function cover(...parts: readonly (readonly [Color, number])[]) {
  const data = parts.flatMap(([[r, g, b], count]) =>
    Array.from({ length: count }, () => [r, g, b, 255]).flat(),
  );
  return profileFromPixels(new Uint8ClampedArray(data));
}
const pack = ([r, g, b]: Color) => 0xff000000 + r * 65536 + g * 256 + b;
const byte = (value: number) =>
  Math.round(255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055));
const shown = ([r, g, b]: Rgb) => oklchOf(pack([byte(r), byte(g), byte(b)]));
const hueGap = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
const near = (one: Rgb, color: Color, gap = 12) =>
  shown(one).chroma > 0.03 && hueGap(shown(one).hue, oklchOf(pack(color)).hue) < gap;
/** 成片的颜色里接近 `color` 的那一种；没有时为 `undefined` */
const islandLike = ({ pigments, cuts }: GlitterPaints, color: Color) =>
  pigments.slice(2).find((one, index) => cuts[index]! < 1 && near(one, color));

describe('主色', () => {
  it('大半是近黑的封面：主色、底色与镶边取看得见的蓝，不取近黑数值上的色相', () => {
    const { pigments, base, rim, glint } = glitterPaints(
      cover([NIGHT, 2800], [BLUE, 900], [[60, 95, 170], 300]),
    );
    for (const one of [pigments[0], pigments[1], base, rim, glint])
      expect(near(one, BLUE, 6)).toBe(true);
  });

  it('暗、亮两档明暗分明，色相相同', () => {
    const [dark, bright] = glitterPaints(cover([BLUE, 1000])).pigments.map(shown);
    expect(bright!.lightness - dark!.lightness).toBeGreaterThan(0.1);
    expect(hueGap(bright!.hue, dark!.hue)).toBeLessThan(4);
  });

  it('大半是白色的封面：主色是白，金色成片，零星几点蓝只占很小一片', () => {
    const paints = glitterPaints(cover([WHITE, 2800], [GOLD, 800], [BLACK, 350], [BLUE, 50]));
    for (const one of paints.pigments.slice(0, 2)) expect(shown(one).chroma).toBeLessThan(0.03);
    const [gold, blue] = [GOLD, BLUE].map((color) =>
      paints.pigments.slice(2).findIndex((one) => near(one, color)),
    );
    expect(gold).toBe(0);
    expect(blue).toBeGreaterThan(0);
    expect(paints.cuts[blue!]).toBeGreaterThan(paints.cuts[gold!]!);
  });

  it('白底占六成时，四成红色仍是辅色，反过来才以红色铺底', () => {
    const white = glitterPaints(cover([WHITE, 600], [RED, 400]));
    expect(shown(white.pigments[1]).chroma).toBeLessThan(0.03);
    expect(islandLike(white, RED)).toBeDefined();
    const red = glitterPaints(cover([WHITE, 400], [RED, 600]));
    expect(near(red.pigments[1], RED)).toBe(true);
  });

  it('白底上的深蓝图案只给局部着色，颜料间露出的底色仍接近中性', () => {
    const navy: Color = [28, 54, 107];
    const paints = glitterPaints(cover([WHITE, 800], [navy, 200]));
    expect(islandLike(paints, navy)).toBeDefined();
    expect(shown(paints.base).chroma).toBeLessThan(0.02);
  });

  it('面积较少的高彩度蓝色不盖过占多数的淡铜色', () => {
    const paints = glitterPaints(cover([COPPER, 620], [BLUE, 380]));
    expect(near(paints.pigments[1], COPPER)).toBe(true);
    expect(islandLike(paints, BLUE)).toBeDefined();
  });

  it('底色的明度跟随封面：浅色封面的底色比深色封面亮', () => {
    const [light, dark] = [cover([WHITE, 3000], [RED, 700]), cover([BLACK, 3000], [RED, 700])].map(
      (profile) => shown(glitterPaints(profile).base).lightness,
    );
    expect(light! - dark!).toBeGreaterThan(0.1);
  });

  it('红色跨过 0 度时平均还是红', () => {
    const { pigments } = glitterPaints(cover([[190, 40, 110], 500], [[205, 35, 70], 500]));
    expect(hueGap(shown(pigments[1]).hue, 6)).toBeLessThan(12);
  });

  it('压暗的黄色不发绿', () => {
    const { base, rim } = glitterPaints(cover([[205, 180, 40], 1000]));
    for (const one of [base, rim]) expect(shown(one).hue).toBeLessThan(82);
  });
});

describe('成片的颜色', () => {
  it('深青底上的淡铜色细环同时出现在色块与闪光中，主色仍是深青', () => {
    const paints = glitterPaints(cover([TEAL, 920], [COPPER, 80]));
    expect(near(paints.pigments[1], TEAL)).toBe(true);
    expect(near(paints.glint, TEAL)).toBe(true);
    expect(islandLike(paints, COPPER)).toBeDefined();
    expect(near(paints.ember, COPPER)).toBe(true);
  });

  it('同色相的几种铜色都排在前十六色以外，合计面积越大，铜色色块越大', () => {
    const grays = Array.from({ length: 16 }, (_, index) => {
      const value = 24 + 14 * index;
      return [[value, value, value], 60] as const;
    });
    const copper = (count: number) =>
      glitterPaints(cover(...grays, [COPPER, count], [[161, 124, 100], count]));
    const small = copper(12);
    const large = copper(52);
    for (const paints of [small, large]) expect(near(paints.pigments[2], COPPER)).toBe(true);
    expect(large.cuts[0]).toBeLessThan(small.cuts[0]);
  });

  it('已知面积的颜色选作强调色后，所占面积不变', () => {
    const profile = cover([BLUE, 900], [RED, 100]);
    const withoutAccent = glitterPaints({ ...profile, accent: null, secondary: [] });
    expect(glitterPaints(profile).cuts).toEqual(withoutAccent.cuts);
  });

  it('从小块点缀到两色接近等分，蓝色随封面中的占比增大', () => {
    const cuts = [20, 40, 100, 300, 370, 460].map((amount) => {
      const paints = glitterPaints(cover([RED, 1000 - amount], [BLUE, amount]));
      expect(near(paints.pigments[2], BLUE)).toBe(true);
      return paints.cuts[0];
    });
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]).toBeLessThan(cuts[i - 1]);
  });

  it('蓝底上的零星红点不染红成片的亮片或闪光', () => {
    const paints = glitterPaints(cover([BLUE, 998], [RED, 2]));
    expect(islandLike(paints, RED)).toBeUndefined();
    expect(near(paints.ember, BLUE)).toBe(true);
  });

  it('封面里的几种彩色都在，面积大的门槛低', () => {
    const paints = glitterPaints(cover([RED, 1500], [BLUE, 700], [GREEN, 250]));
    expect(near(paints.pigments[1], RED)).toBe(true);
    expect(near(paints.pigments[2], BLUE)).toBe(true);
    expect(near(paints.pigments[3], GREEN)).toBe(true);
    const more = glitterPaints(cover([RED, 1500], [BLUE, 250], [GREEN, 100]));
    expect(paints.cuts[0]).toBeLessThan(more.cuts[0]);
  });

  it('点缀不比封面里更浓', () => {
    const pink = islandLike(glitterPaints(cover([NIGHT, 2000], [BLUE, 1500], [PINK, 120])), PINK);
    expect(pink).toBeDefined();
    expect(shown(pink!).chroma).toBeLessThan(oklchOf(pack(PINK)).chroma + 0.01);
  });

  it('强调色小到不在面积表里时也有一席之地', () => {
    const { accent } = cover([PINK, 1000]);
    const paints = glitterPaints({ ...cover([BLUE, 1000]), secondary: accent ? [accent] : [] });
    expect(islandLike(paints, PINK)).toBeDefined();
  });

  it('白底红图以白为主、红成片；红底白图反过来', () => {
    const white = glitterPaints(cover([WHITE, 3000], [RED, 700]));
    expect(shown(white.pigments[1]).chroma).toBeLessThan(0.035);
    expect(islandLike(white, RED)).toBeDefined();
    const red = glitterPaints(cover([RED, 3000], [WHITE, 700]));
    expect(near(red.pigments[1], RED)).toBe(true);
    const pale = red.pigments.slice(2).filter((_, index) => red.cuts[index]! < 1);
    expect(pale.map(shown).some((one) => one.lightness > 0.65 && one.chroma < 0.035)).toBe(true);
  });

  it('封面没有的颜色不出现', () => {
    const { cuts, pigments } = glitterPaints(cover([BLUE, 1000]));
    expect(cuts.filter((cut) => cut < 1)).toHaveLength(1);
    expect(near(pigments[2], BLUE)).toBe(true);
  });
});

describe('没有彩色', () => {
  it('灰底上零星的彩点即使被选作强调色，也不染满背景', () => {
    const profile = cover([[128, 128, 128], 992], [RED, 4], [BLUE, 4]);
    expect(profile.accent).not.toBeNull();
    const { pigments, base, glint, ember } = glitterPaints(profile);
    for (const one of [...pigments, base, glint, ember])
      expect(shown(one).chroma).toBeLessThan(0.01);
  });

  it('灰度封面、近黑封面与没有封面：颜料、底色与闪光都不带彩色', () => {
    const gray = cover([BLACK, 400], [[120, 120, 120], 400], [[220, 220, 220], 400]);
    for (const profile of [gray, cover([NIGHT, 1000]), null]) {
      const { pigments, base, rim, glint, ember } = glitterPaints(profile);
      for (const one of [...pigments, base, rim, glint, ember])
        expect(shown(one).chroma).toBeLessThan(0.01);
    }
  });

  it('整体偏暖棕的近灰封面：颜料、底色与闪光带同样的色调，深浅与封面的饱和度相当', () => {
    const umber: Color = [32, 29, 24];
    const cream: Color = [219, 213, 193];
    const { pigments, base, rim, glint, ember } = glitterPaints(cover([umber, 950], [cream, 50]));
    const { hue } = oklchOf(pack(umber));
    for (const one of [...pigments, base, rim, glint, ember]) {
      const { lightness, chroma, hue: found } = shown(one);
      expect(hueGap(found, hue)).toBeLessThan(15);
      expect(chroma / lightness).toBeGreaterThan(0.035);
      expect(chroma / lightness).toBeLessThan(0.08);
    }
  });

  it('接近纯灰的封面不带色调', () => {
    const paper: Color = [226, 225, 223];
    for (const one of glitterPaints(cover([paper, 600], [[90, 90, 89], 400])).pigments)
      expect(shown(one).chroma).toBeLessThan(0.005);
  });
});
