[English](./README.md) | 中文

<p align="center">
  <img src=".github/assets/readme-hero.jpg" alt="主窗口、沉浸视图与迷你播放器" width="100%" />
</p>

# foo-webview-default-theme

[![License](https://img.shields.io/badge/license-AGPL--3.0--only-blue)](LICENSE)
[![Release](https://img.shields.io/github/v/release/NereaFantasia/foo-webview-default-theme)](https://github.com/NereaFantasia/foo-webview-default-theme/releases)
[![foo_ui_webview2](https://img.shields.io/badge/foo__ui__webview2-2.4.0%2B-informational)](https://github.com/NereaFantasia/foo_ui_webview2)

Default Theme 是 [foo_ui_webview2](https://github.com/NereaFantasia/foo_ui_webview2) 的默认主题，为 foobar2000 提供 WinUI 3 风格的界面。使用 React 19 与 Fluent UI React v9 构建，经 [foo-webview-sdk](https://www.npmjs.com/package/foo-webview-sdk) 调用 foobar2000。

- 许可证: AGPL-3.0-only
- 界面语言: 简体中文、英文

---

## 特性

- 封面取色 - 配色随封面而变
- 首页 - 快捷入口、本地统计与推荐，以及在线平台的个人推荐与电台
- 发现 - 在线平台的新歌、新碟、榜单和歌单
- 艺人页 - 头图、热门曲目与专辑，简介来自 Apple Music 或 Last.fm
- [补全专辑信息](./GUIDE.zh-CN.md#补全专辑信息) - 核对发行版本，补写一张或多张本地专辑的标签，支持撤销
- 单曲页 - 歌词、波形、响度与声谱图
- 筛选 - 歌曲、专辑与播放列表的左侧筛选栏，各项取值联动
- 拖放 - 专辑、曲目与外部文件可拖入播放列表或队列
- 沉浸视图 - 图纸样式实时呈现频谱、声场与波形；歌词样式以歌词为主，可改用满幅封面；Coverflow 可翻看 CD 盒，取出歌词本；背景可选流动亮片
- 歌词 - 逐字高亮，双语对照，可显示在桌面
- 在线音乐 - 支持 Apple Music、网易云音乐、QQ 音乐、酷狗音乐和哔哩哔哩，各平台按需安装、单独更新。搜索和艺人页可列出[其他平台上的歌曲和专辑](./GUIDE.zh-CN.md#跨平台查找)
- 下载 - 将支持下载的曲目保存为本地文件，并写入标签与封面
- 视频 - 字幕、章节、多音频流与画质切换，支持播放哔哩哔哩视频和在线曲目的 MV
- 自动播放列表 - 按查询条件创建和编辑，查询框带语法着色与补全
- 播放栏 - 底栏、标题栏、悬浮栏与顶部悬浮栏四种位置，大小与显示内容可调
- 迷你播放器 - 紧凑、展开封面与封面铺满三种形态，可展开查看歌词、队列与播放历史
- 在线更新 - 在设置中检查并安装新版本，新版本无法启动时自动回退

---

## 展示

### 沉浸视图 · CD 盒

<img src=".github/assets/readme-jewel.webp" alt="翻看 CD 盒，打开后取出歌词本翻页" width="100%" />

<table>
  <tr>
    <td width="50%" valign="top">
      <b>封面取色</b><br />
      <img src=".github/assets/readme-colors.webp" alt="切歌时界面配色随封面变化" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>单曲页</b><br />
      <img src=".github/assets/readme-song.webp" alt="单曲页的标签、波形、响度与声谱图" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>沉浸视图 · 流动亮片</b><br />
      <img src=".github/assets/readme-immersive.webp" alt="从主窗口进入沉浸视图，切歌时亮片随封面换色" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>筛选</b><br />
      <img src=".github/assets/readme-filter.webp" alt="按流派与专辑艺人筛选专辑" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>专辑曲目</b><br />
      <img src=".github/assets/readme-dropdown.webp" alt="点开封面，曲目在封面墙中展开" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>拖放</b><br />
      <img src=".github/assets/readme-drag.webp" alt="将专辑拖入播放列表与队列" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>顶部悬浮栏</b><br />
      <img src=".github/assets/readme-overhead.webp" alt="长条随鼓点亮起，指针停留时展开为卡片，显示下一首" width="100%" />
    </td>
    <td width="50%" valign="top">
      <b>迷你播放器</b><br />
      <img src=".github/assets/readme-mini.webp" alt="迷你播放器在紧凑、展开封面与封面铺满之间切换" width="100%" />
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <b>艺人 · Michael Jackson</b><br />
      <video src="https://github.com/user-attachments/assets/e22903f1-e4b7-4522-bc5a-1a0c80e397d0" width="100%"></video>
    </td>
    <td width="50%" valign="top">
      <b>视频</b><br />
      <video src="https://github.com/user-attachments/assets/6b87fd69-5a04-46c3-9b26-49c7c2687de0" width="100%"></video>
    </td>
  </tr>
</table>

---

## 安装

需要 foo_ui_webview2 2.4.0 或更高版本，并以独立窗口运行（默认用户界面选择 `Webview2 UI`）。主题不支持在 DUI、CUI 面板中运行。

**使用安装器（推荐）**

1. 从 [Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) 或 [CNB 镜像](https://cnb.cool/foo-ui-webview2/default-theme/-/releases)下载 `foo-webview-default-theme-setup-<版本>.exe` 并运行，选择 foobar2000 所在的目录。安装器装入组件与主题，不改动 foobar2000 的配置。
2. 启动 foobar2000，出现询问用户界面模块的对话框时，选择 Webview2 UI。

安装器未签名，Windows SmartScreen 会请求确认，请点击「更多信息」，再选择「仍要运行」。安装器需要 x64 Windows 与 foobar2000 2.0 或更高版本，支持 32 位与 64 位的 foobar2000。

**手动安装**

1. 从 [Releases](https://github.com/NereaFantasia/foo-webview-default-theme/releases) 或 [CNB 镜像](https://cnb.cool/foo-ui-webview2/default-theme/-/releases)下载 `foo-webview-default-theme-<版本>.zip`。
2. 解压到 `<profile>\webview-ui\<模板名>\`，`index.html` 应直接位于该目录。
3. 在 foo_ui_webview2 的首选项页选择该模板并应用设置。

从旧版本升级时，请先更新组件，再更新主题。

初次设置与常用功能见[使用教程](./GUIDE.zh-CN.md)。

> [CNB 仓库](https://cnb.cool/foo-ui-webview2/default-theme)仅用于分发，存放发行包与在线更新读取的清单，不含源码。源码、问题反馈与合并请求均位于 GitHub 本仓库。

## 在线更新

在 **设置 > 关于** 中选择更新渠道和更新方式。默认使用**正式版**并**手动检查**。想提前试用新功能，可选择[每日构建](./GUIDE.zh-CN.md#切换更新渠道)。每日构建可能不稳定，可在同一处切回正式版。

| 方式 | 行为 |
|----|------|
| 手动检查 | 不自动检查 |
| 仅提醒 | 发现新版本时提醒，由用户决定是否安装 |
| 自动下载并安装 | 在后台下载并安装新版本 |

新版本在下次启动 foobar2000 时生效。若更新需要多次重启，首次确认后，主题会自动继续下载并重启 foobar2000。组件也可在 **设置 > 关于 > 组件更新** 中单独安装。主题不会更新 foobar2000 本体。

更新器校验清单签名和下载文件的哈希。若新版本连续三次未能确认启动，引导页会尝试回退到可用的旧版本。

在线音乐的各个模块单独更新，无需等待主题发布新版本。模块的新版本在重启 foobar2000 后生效。

所有版本都无法启动时，请在引导页点击 **重置启动计数并重试**；仍无法恢复时，请将完整安装包解压到新的目录，再在首选项中选择该目录。

## 反馈问题

在 **设置 > 关于** 中复制「运行日志」，并粘贴到问题报告中。步骤见[使用教程](GUIDE.zh-CN.md#反馈问题)。

---

## 从源码构建

> 本节仅面向主题的开发者。普通用户请直接安装发行包，见上方「安装」。

### 环境要求

- Node.js 24、npm 11
- Microsoft Edge（浏览器测试）

### 命令

```powershell
npm ci
npm run dev        # 开发服务器，端口 5190
npm run build      # 产物在 dist/
npm test           # 单元测试 (Vitest)
npm run test:e2e   # 浏览器测试 (Playwright)
```

使用 foobar2000 调试时，在 foo_ui_webview2 首选项的「开发者」页打开「使用开发服务器」，地址填 `http://127.0.0.1:5190`。

`vendor/applemusic-like-lyrics-core.tgz` 是按固定的上游提交构建的歌词核心包，提交、校验值与构建步骤记在 `vendor/applemusic-like-lyrics-core.json`。

Apple Music 模块的源码在 `sources/apple/`，只能在 Windows 上构建。首次构建会下载 Go 工具链与依赖，需要联网。以下命令把模块的 zip 与描述文件写到 `release/modules/`：

```powershell
node sources/build-package.mjs apple --out release/modules
```

### 技术栈

| 层 | 技术 |
|----|------|
| 界面 | React 19、Fluent UI React v9 |
| 状态 | Jotai |
| 构建 | Vite 8、TypeScript 5.9 |
| 歌词 | Apple Music-like Lyrics |
| 封面取色 | Material Color Utilities |
| 宿主桥接 | foo-webview-sdk |
| 测试 | Vitest、Playwright |

### 项目结构

```
foo-webview-default-theme/
├── src/
│   ├── boot/               # 引导页：选版、启动确认、回退
│   ├── app/                # 服务装配、页面表、Provider
│   ├── shell/              # 窗口外壳：标题栏、侧边栏、播放栏、右侧卡
│   ├── library/            # 媒体库各地点：首页、专辑、艺人、流派、歌曲、文件夹、收藏、在线音乐、搜索
│   ├── playlist/           # 播放列表
│   ├── immersive/          # 沉浸视图
│   ├── video/              # 视频播放
│   ├── settings/           # 设置页
│   ├── update/             # 在线更新器
│   ├── playback/ track/ table/ covers/ nav/ lyrics/                  # 共享领域模块
│   └── host/ server/ i18n/ theme/ motion/ styles/ kit/ diagnostics/  # 基础层
├── backend/                # 本地服务：在线音乐、媒体库与歌词缓存、更新
├── public/                 # 静态资源
├── tests/
│   ├── unit/               # 单元测试 (Vitest)，目录镜像 src/
│   ├── e2e/                # 浏览器测试 (Playwright)
│   └── fixtures/           # 宿主替身
├── scripts/release/        # 发行包、清单与签名
├── vendor/                 # 歌词核心包
├── vite.config.ts          # 应用构建
└── vite.boot.config.ts     # 引导页构建
```

---

## 许可证

本主题采用 **GNU Affero General Public License v3.0 only** (AGPL-3.0-only)，完整条款见 [LICENSE](LICENSE)。

第三方代码保留各自的许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

---

## 致谢

- [foobar2000](https://www.foobar2000.org/)
- [foo_ui_webview2](https://github.com/NereaFantasia/foo_ui_webview2)
- [Fluent UI React](https://github.com/microsoft/fluentui)
- [three.js](https://threejs.org/)
- [Apple Music-like Lyrics](https://github.com/amll-dev/applemusic-like-lyrics)
- [Material Color Utilities](https://github.com/material-foundation/material-color-utilities)
- [OpenCC](https://github.com/BYVoid/OpenCC)
- [Lyricify Lyrics Helper](https://github.com/WXRIW/Lyricify-Lyrics-Helper)
- [foobox](https://github.com/dream7180) —— 音量曲线

截图中出现的专辑封面、曲目信息与歌词归各自权利人所有。foobar2000 归其作者所有。
