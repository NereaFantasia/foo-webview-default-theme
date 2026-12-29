import { globSync, readFileSync } from 'node:fs';
import { build } from 'vite';
import { describe, expect, it } from 'vitest';

// 跟随滚动的动画没有以时间计的时长。构建压缩拆开简写时会补上 `0s`，动画随即跳到终点，只在生产构建里出错

const timed = globSync('src/**/*.css').filter((file) =>
  readFileSync(file, 'utf8').includes('animation-timeline'),
);

/** 按生产构建压缩后的样式 */
async function minified(input: string): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    build: { write: false, rolldownOptions: { input } },
  });
  const outputs = [built].flat().flatMap((one) => ('output' in one ? one.output : []));
  return outputs
    .map((one) => (one.type === 'asset' && one.fileName.endsWith('.css') ? String(one.source) : ''))
    .join('');
}

describe('滚动时间线的样式', () => {
  it.each(timed)('%s 压缩后不出现 0s 的时长', async (file) => {
    const css = await minified(file);
    expect(css).toContain('animation-timeline');
    const rules = css.match(/[^{}]*\{[^{}]*animation-timeline[^{}]*\}/g) ?? [];
    expect(rules.filter((rule) => /animation-duration:[^;}]*\b0s/.test(rule))).toEqual([]);
  });
});
