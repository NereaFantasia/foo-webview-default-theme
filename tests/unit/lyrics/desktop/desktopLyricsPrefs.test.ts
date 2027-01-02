import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DESKTOP_LYRICS,
  desktopLyricsConfig,
  parseDesktopLyricsBounds,
  parseDesktopLyricsPref,
} from '../../../../src/lyrics/desktop/desktopLyricsPrefs.ts';

describe('parseDesktopLyricsPref', () => {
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

  it('没存过时是单句透明；各项逐项校验，两种形态各记各的', () => {
    expect(parseDesktopLyricsPref({ open: true })).toMatchObject({
      mode: 'single',
      fontSizes: { single: 36, multi: 26 },
      backgrounds: { single: 'transparent', multi: 'plate' },
      singleMotion: 'depth',
    });
    expect(
      parseDesktopLyricsPref({
        mode: 'multi',
        fontSizes: { single: 48, multi: 500 },
        backgrounds: { single: 'glass', multi: 'transparent' },
        singleMotion: 'stage',
        multiMotion: { blur: true, scale: 'yes', alignPosition: 0.456 },
        multilineSize: { width: 800, height: 500 },
        singleWidth: 1200,
        translationSize: 200,
      }),
    ).toMatchObject({
      mode: 'multi',
      fontSizes: { single: 48, multi: 26 },
      backgrounds: { single: 'transparent', multi: 'transparent' },
      singleMotion: 'stage',
      multiMotion: { blur: true, scale: true, hidePassedLines: false, alignPosition: 0.46 },
      multilineSize: { width: 800, height: 500 },
      singleWidth: 1200,
      translationSize: null,
    });
  });

  it('旧版存档：形态照旧，改过的字号、透明背景与动效沿用，没改过的用新缺省', () => {
    const untouched = {
      mode: 'multi',
      size: 'medium',
      customSize: 40,
      background: 'plate',
      motionPreset: 'amll',
      motionCustom: null,
    };
    expect(parseDesktopLyricsPref(untouched)).toMatchObject({
      mode: 'multi',
      fontSizes: { single: 36, multi: 26 },
      backgrounds: { single: 'transparent', multi: 'plate' },
      multiMotion: DEFAULT_DESKTOP_LYRICS.multiMotion,
    });
    expect(parseDesktopLyricsPref({ ...untouched, size: 'large' }).fontSizes).toEqual({
      single: 42,
      multi: 42,
    });
    expect(
      parseDesktopLyricsPref({ ...untouched, motionPreset: 'winui' }).multiMotion,
    ).toMatchObject({ blur: false, scale: false });
    const motionCustom = { blur: true, scale: false, hidePassedLines: true, alignPosition: 0.3 };
    expect(
      parseDesktopLyricsPref({
        ...untouched,
        size: 'custom',
        customSize: 46,
        background: 'transparent',
        motionPreset: 'custom',
        motionCustom,
      }),
    ).toMatchObject({
      fontSizes: { single: 46, multi: 46 },
      backgrounds: { single: 'transparent', multi: 'transparent' },
      multiMotion: motionCustom,
    });
  });

  it('旧版的几项写回时原样留着，退回旧版本仍读得到；新值不被它们盖掉', () => {
    const old = {
      size: 'custom',
      customSize: 46,
      background: 'transparent',
      motionPreset: 'custom',
      motionCustom: { blur: false, scale: true, hidePassedLines: false, alignPosition: 0.5 },
    };
    const pref = parseDesktopLyricsPref(old);
    const saved = desktopLyricsConfig({
      ...pref,
      fontSizes: { single: 30, multi: 20 },
      backgrounds: { single: 'plate', multi: 'plate' },
    });
    expect(saved).toMatchObject(old);
    expect(parseDesktopLyricsPref(saved)).toMatchObject({
      fontSizes: { single: 30, multi: 20 },
      backgrounds: { single: 'plate', multi: 'plate' },
    });
  });

  it('不是对象时整份回到缺省', () => {
    expect(parseDesktopLyricsPref(null)).toEqual(DEFAULT_DESKTOP_LYRICS);
    expect(parseDesktopLyricsPref([1, 2])).toEqual(DEFAULT_DESKTOP_LYRICS);
  });

  it('逐项校验：不认识的取值回到缺省，其余照收', () => {
    const pref = parseDesktopLyricsPref({
      open: true,
      align: 'justify',
      palette: 'custom',
      sungColor: '#ABCDEF',
      unsungColor: 'red',
      glowColor: '#12345',
      showRomanization: 'yes',
    });
    expect(pref).toMatchObject({
      open: true,
      align: 'center',
      palette: 'custom',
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
