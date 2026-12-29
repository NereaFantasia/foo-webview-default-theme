import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESKTOP_LYRICS,
  desktopFontSizeOf,
  parseDesktopLyricsBounds,
  parseDesktopLyricsPref,
} from '../../../../src/lyrics/desktop/desktopLyricsPrefs.ts';

describe('parseDesktopLyricsPref', () => {
  it('旧偏好缺少模式和预设时沿用多行与 AMLL，新偏好保留独立选择', () => {
    expect(parseDesktopLyricsPref({ open: true })).toMatchObject({
      motionPreset: 'amll',
      mode: 'multi',
      multilineSize: null,
    });
    expect(
      parseDesktopLyricsPref({
        motionPreset: 'winui',
        mode: 'single',
        multilineSize: { width: 800, height: 500 },
      }),
    ).toMatchObject({
      motionPreset: 'winui',
      mode: 'single',
      multilineSize: { width: 800, height: 500 },
    });
    expect(parseDesktopLyricsPref({ motionPreset: 'springy', mode: 'invalid' })).toMatchObject({
      motionPreset: 'amll',
      mode: 'multi',
    });
  });
  it('字体名与字重逐项校验：不合格的回到缺省', () => {
    expect(parseDesktopLyricsPref({ fontFamily: ' Georgia ', fontWeight: 450 })).toMatchObject({
      fontFamily: 'Georgia',
      fontWeight: 450,
    });
    expect(parseDesktopLyricsPref({ fontFamily: 'a\nb', fontWeight: 1000 })).toMatchObject({
      fontFamily: '',
      fontWeight: null,
    });
    expect(parseDesktopLyricsPref({})).toMatchObject({ fontFamily: '', fontWeight: null });
  });

  it('自定义字号与译文字号逐项校验；自定义动效没存过是 null，存了逐项校验', () => {
    expect(
      parseDesktopLyricsPref({ size: 'custom', customSize: 46, translationSize: 24 }),
    ).toMatchObject({
      size: 'custom',
      customSize: 46,
      translationSize: 24,
      motionCustom: null,
    });
    expect(parseDesktopLyricsPref({ customSize: 5, translationSize: 200 })).toMatchObject({
      customSize: 40,
      translationSize: null,
    });
    expect(
      parseDesktopLyricsPref({
        motionPreset: 'custom',
        motionCustom: { blur: false, hidePassedLines: 'yes', alignPosition: 0.456 },
      }),
    ).toMatchObject({
      motionPreset: 'custom',
      motionCustom: { blur: false, scale: true, hidePassedLines: false, alignPosition: 0.46 },
    });
  });

  it('当前行字号：前四档取定值，自定义取 customSize', () => {
    expect(desktopFontSizeOf({ size: 'medium', customSize: 99 })).toBe(34);
    expect(desktopFontSizeOf({ size: 'xlarge', customSize: 99 })).toBe(52);
    expect(desktopFontSizeOf({ size: 'custom', customSize: 46 })).toBe(46);
  });

  it('不是对象时整份回到缺省', () => {
    expect(parseDesktopLyricsPref(null)).toEqual(DEFAULT_DESKTOP_LYRICS);
    expect(parseDesktopLyricsPref([1, 2])).toEqual(DEFAULT_DESKTOP_LYRICS);
  });

  it('逐项校验：不认识的取值回到缺省，其余照收', () => {
    const pref = parseDesktopLyricsPref({
      open: true,
      align: 'justify',
      size: 'large',
      palette: 'custom',
      background: 'glass',
      sungColor: '#ABCDEF',
      unsungColor: 'red',
      glowColor: '#12345',
      showRomanization: 'yes',
    });
    expect(pref).toMatchObject({
      open: true,
      align: 'center',
      size: 'large',
      palette: 'custom',
      background: 'plate',
      sungColor: '#abcdef',
      unsungColor: '',
      glowColor: '',
      showRomanization: false,
    });
  });

  it('底板浓度夹到 0.1 到 1 之间，保留两位小数', () => {
    expect(parseDesktopLyricsPref({ plateOpacity: 0 }).plateOpacity).toBe(0.1);
    expect(parseDesktopLyricsPref({ plateOpacity: 3 }).plateOpacity).toBe(1);
    expect(parseDesktopLyricsPref({ plateOpacity: 0.456 }).plateOpacity).toBe(0.46);
    expect(parseDesktopLyricsPref({ plateOpacity: Number.NaN }).plateOpacity).toBe(0.7);
  });

  it('宿主不接受的热键当作没设', () => {
    const pref = parseDesktopLyricsPref({
      hotkeys: { toggle: 'Ctrl+Alt+L', lock: 'F9' },
    });
    expect(pref.hotkeys).toEqual({ toggle: 'Ctrl+Alt+L', lock: '' });
  });
});

describe('parseDesktopLyricsBounds', () => {
  it('收负坐标（主屏左边、上边的屏），取整', () => {
    expect(parseDesktopLyricsBounds({ x: -1920.6, y: -40, width: 640.2, height: 472 })).toEqual({
      x: -1920,
      y: -40,
      width: 640,
      height: 472,
    });
  });

  it('缺项或尺寸离谱时当没记过', () => {
    expect(parseDesktopLyricsBounds({ x: 0, y: 0, width: 640 })).toBeNull();
    expect(parseDesktopLyricsBounds({ x: 0, y: 0, width: 10, height: 472 })).toBeNull();
  });
});
