import type { ConfigComponentInfo } from 'foo-webview-sdk';

/** 按模块文件名（不带 `.dll`，不分大小写）查组件是否已安装，不看显示名称 */
export function hasComponent(components: readonly ConfigComponentInfo[], module: string): boolean {
  return components.some((component) => {
    const file = (component.filename || component.fileName || '').split(/[\\/]/).at(-1) ?? '';
    return file.replace(/\.dll$/i, '').toLowerCase() === module;
  });
}

export const hasPlaycountComponent = (components: readonly ConfigComponentInfo[]): boolean =>
  hasComponent(components, 'foo_playcount');
