import { describe, expect, it } from 'vitest';
import { captureConsole, recentLines } from '../diagnostics.ts';

describe('captureConsole', () => {
  it('警告与错误照常输出，同时按时刻与级别留一行，多行合成一行', () => {
    const printed: unknown[][] = [];
    const target = {
      warn: (...args: unknown[]) => printed.push(args),
      error: (...args: unknown[]) => printed.push(args),
    };
    captureConsole(target);
    target.warn('来源包 %s 的协议版本不符', 'qq');
    target.error('读取失败\n    at line 1');
    expect(printed).toEqual([['来源包 %s 的协议版本不符', 'qq'], ['读取失败\n    at line 1']]);
    expect(recentLines().slice(-2)).toEqual([
      expect.stringMatching(/^\d{2}:\d{2}:\d{2}\.\d{3} WARN 来源包 qq 的协议版本不符$/),
      expect.stringMatching(/ ERROR 读取失败 at line 1$/),
    ]);
  });

  it('只留最近 50 行，每行最多 300 个字符', () => {
    const target: Pick<Console, 'warn' | 'error'> = { warn: () => {}, error: () => {} };
    captureConsole(target);
    for (let at = 0; at < 60; at += 1) target.warn(`第 ${String(at)} 行 ${'x'.repeat(400)}`);
    const lines = recentLines();
    expect(lines).toHaveLength(50);
    expect(lines[0]).toContain('第 10 行');
    expect(lines.every((line) => line.length <= 300)).toBe(true);
  });
});
