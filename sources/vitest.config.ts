import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// 来源包的测试在 sources/<包名>/tests/；工程根的 vitest.config.ts 不收这个目录
export default defineConfig({
  root: fileURLToPath(new URL('..', import.meta.url)),
  test: { include: ['sources/*/tests/**/*.test.ts'] },
});
