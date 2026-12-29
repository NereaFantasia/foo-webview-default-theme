import { format } from 'node:util';

/** 最多留几行，与页面运行日志的环同量级 */
const LINE_LIMIT = 50;
/** 每行最多多少字符 */
const LINE_CHARS = 300;

const lines: string[] = [];

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function clock(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/**
 * 留下控制台的警告与错误输出，供页面的运行日志取：后端由宿主隐藏启动，标准输出与错误输出没有接收方。
 * 输出照常进行；只在内存里留最近 `LINE_LIMIT` 行，时间用本地时间，多行合成一行
 */
export function captureConsole(target: Pick<Console, 'warn' | 'error'> = console): void {
  for (const level of ['warn', 'error'] as const) {
    const original = target[level].bind(target);
    target[level] = (...args: unknown[]) => {
      const text = format(...args).replace(/\s+/g, ' ');
      lines.push(`${clock(new Date())} ${level.toUpperCase()} ${text}`.slice(0, LINE_CHARS));
      if (lines.length > LINE_LIMIT) lines.shift();
      original(...args);
    };
  }
}

/** 留下的输出，旧的在前 */
export function recentLines(): string[] {
  return [...lines];
}
