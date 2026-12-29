import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';

// 用例里的构建不装进宿主的模板目录：置空后 `vite.config.ts` 读不到安装目标，`.env.local` 里写的也不生效
process.env.THEME_INSTALL_DIR = '';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      include: ['tests/unit/**/*.test.{ts,tsx}', 'backend/tests/**/*.test.ts'],
      server: { deps: { inline: ['@material/material-color-utilities'] } },
    },
  }),
);
