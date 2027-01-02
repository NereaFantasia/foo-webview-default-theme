# 第三方声明

本主题的源码改写或收录了下面几个项目的代码与数据。随 npm 依赖打进产物的组件，其许可文本由构建生成，随前端包放在 `THIRD_PARTY_LICENSES.md`，这里不重复。

在线音乐用到的模块不在主题安装包里，由主题发行为单独的附件，用户在设置里确认后才下载，见下面的「网易云模块」、「QQ 音乐模块」、「酷狗音乐模块」、「哔哩哔哩模块」、「Apple Music 模块」与「lxserver 模块」。

## Lyricify Lyrics Helper

- 项目：https://github.com/WXRIW/Lyricify-Lyrics-Helper ，提交 53a2f81
- 版权：Copyright 2023 XY Wang, WXRIW
- 许可：Apache License 2.0，全文见文末
- 用在：
  - `src/lyrics/online/lyricsMatch.ts`：改写自 `Searchers/Helpers/CompareHelper.cs` 及 `MatchHelpers/` 下的曲名、艺人、时长比较。
  - `src/lyrics/online/kugou.ts`：KRC 解密改写自 `Decrypter/Krc/Decrypter.cs`。
- 改动：改写为 TypeScript；繁转简改用下面 OpenCC 的单字表；KRC 解压改用浏览器的 `DecompressionStream`；
  比较规则里两处永远不会命中的判断按本意改正，具体写在 `lyricsMatch.ts` 的文件头。

## OpenCC

- 项目：https://github.com/BYVoid/OpenCC ，提交 3ac34aa
- 版权：OpenCC 的作者与贡献者
- 许可：Apache License 2.0，全文见文末
- 用在：`src/kit/tsCharacters.ts`，由 `data/dictionary/TSCharacters.txt` 生成。
- 改动：只收一个字对一个字的条目，取第一个候选，去掉与原字相同的条目。

## foobox

- 项目：https://github.com/dream7180/foobox-cn ，作者 dreamawake
- 许可：GNU General Public License v3.0，见该仓库的 `LICENSE`
- 用在：
  - `src/playback/volumeScale.ts`：音量条的听感曲线。
  - `src/playlist/sortPatterns.ts`：排序用的标题格式化串，取自 `script/js_panels/jsplaylist.js`。该文件头署名 Br3tt（JSPlaylist 原作者）、dreamawake、always_beta(cn)。

## braccato

- 项目：https://github.com/better-lyrics/braccato ，`@braccato/core` 1.22.0
- 版权：Copyright (c) 2026 Boidushya Bhattacharya
- 许可：MIT License，全文见下
- 用在：`src/lyrics/focus/stageMotion.ts`：沉浸视图「聚焦歌词」里「舞台」动效的时序与取值，取自 `engine/stageMotion.js`、`engine/wordAnimations.js`、`engine/letterPlans.js` 与 `styles/variables.css`。
- 改动：按本主题一次只显示一句的结构重写为 TypeScript，曲线、位移与缩放沿用原值，换句的时长放慢到 1.5 倍。

```text
MIT License

Copyright (c) 2026 Boidushya Bhattacharya

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## AM++ 与 Project Carminium

- 项目：https://github.com/Zennmn/AM-plus-plus 的 `automix` 模块，以及把它移植成 JavaScript 的 https://github.com/Sayuri-Genzaka/Project-Carminium ，提交 ab36bb5
- 许可：AM++ 为 GNU Affero General Public License v3.0，全文在包里的 `LICENSE`；Project Carminium 为 GNU Lesser General Public License v3.0 或更新版本
- 用在：智能过渡里两首歌的对拍、滤波与混响，打成 `vendor/am-automix.tgz`，包里就是全部源码。
- 改动：见 `vendor/am-automix.patch` 与包里的 `README.md`。
- 其中 `automix/resources/TransitionStyles.json` 的风格参数来自 Apple Music。

## Archivo

- 项目：https://github.com/Omnibus-Type/Archivo ，取自 https://github.com/google/fonts 的 `ofl/archivo`，提交 56384eb
- 版权：Copyright 2020 The Archivo Project Authors
- 许可：SIL Open Font License 1.1，全文见下
- 用在：`src/track/archivo-wordmark.woff2`：本地曲目格式标记的编码名。
- 改动：从可变字体的斜体取宽度 125、字重 900 的一档，只留 ASCII 字符，转成 WOFF2。

```text
Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```

## 致谢里的项目图标

- 用在：设置「关于 › 致谢」里各项目的图标，放在 `src/settings/credit-logos/`。`amll.webp` 放在 `src/lyrics/`，另用作 AMLL TTML DB 歌词的来源标识。没有列在下表的项目用 Fluent 的通用图标。
- 改动：都转成 64×64 以内的 WebP，原图是 SVG 的按 64 px 栅格化。three.js 与 OpenCC 的图标是单色的，显示时当遮罩，颜色随主题的文字色。
- 这些图标是各项目的标识，只用来指认对应的项目。

| 文件 | 来源 | 版权 | 许可 |
|---|---|---|---|
| `react-light.webp`、`react-dark.webp` | https://github.com/reactjs/react.dev 的 `public/images/brand/logo_light.svg`、`logo_dark.svg`，提交 3d9862b | Meta Platforms, Inc. 及其关联方 | CC BY 4.0，https://creativecommons.org/licenses/by/4.0/ |
| `jotai.webp` | https://github.com/pmndrs/jotai 的 `img/jotai-mascot.png`，提交 cee5763 | Copyright (c) 2020 Poimandres | MIT License |
| `three.webp` | https://github.com/mrdoob/three.js 的 `files/icon.svg`，提交 3fd1b8c | Copyright © 2010-2026 three.js authors | MIT License |
| `amll.webp` | https://github.com/amll-dev/applemusic-like-lyrics 的 `packages/docs/public/favicon.ico`，提交 4d8e027 | Steve-xmh 与 AMLL 的贡献者 | GNU Affero General Public License v3.0 |
| `lyricify.webp` | https://github.com/WXRIW/Lyricify-Lyrics-Helper 的 `Lyricify.Lyrics.Helper/Resources/icon.png`，提交 3fc579b | Copyright 2023 XY Wang, WXRIW | Apache License 2.0，全文见文末 |
| `opencc.webp` | https://github.com/BYVoid/OpenCC 的 `data/icon/opencc.svg`，提交 d2d21fd | OpenCC 的作者与贡献者 | Apache License 2.0，全文见文末 |

jotai 与 three 同时是主题的 npm 依赖，两者的 MIT 许可全文随前端包的 `THIRD_PARTY_LICENSES.md` 分发，图标所在仓库的许可与之相同。

## 在线音乐平台的 LOGO

- 用在：在线音乐模块列表里各平台的名称前面，放在 `src/settings/module-logos/`。
- 这些图标是各平台的商标，权利归各平台所有，没有开放许可，不在本仓库的许可范围内。只用来指认模块对应的平台，不表示与这些平台有合作或得到其认可。
- 改动：横图只取左边的图形，转成 WebP；酷狗的图标镂空处垫了白底。

| 文件 | 来源 | 权利人 |
|---|---|---|
| `ncm.webp` | https://s1.music.126.net/style/favicon.ico | 网易云音乐 |
| `qq.webp` | https://y.qq.com/mediastyle/yqq/img/logo.png | QQ 音乐 |
| `kugou.webp` | https://staticssl.kugou.com/public/root/images/logo.png | 酷狗音乐 |
| `bilibili.webp` | https://www.bilibili.com/favicon.ico | 哔哩哔哩 |

## 字幕预览的风景照

- 来源：https://commons.wikimedia.org/wiki/File:Lake_Mountain_Landscape.jpg ，原载 https://isorepublic.com/photo/lake-mountain-landscape/
- 作者：Bonnie Moreland
- 许可：CC0 1.0 公有领域贡献
- 用在：`public/subtitle-preview.jpg`：设置里字幕样式的预览画面。
- 改动：裁成 21:9，缩到 1680×720，重新压缩。

## Draco

- 项目：https://github.com/google/draco
- 版权：Copyright 2016 The Draco Authors (Google Inc.)
- 许可：Apache License 2.0，全文见文末
- 用在：`public/jewel-case/draco/draco_decoder.wasm`、`public/jewel-case/draco/draco_wasm_wrapper.js`：CD 盒模式解压 Draco 压缩的 glb 模型。
- 说明：取自 `three` 0.187.0 发行包中的 `examples/jsm/libs/draco/gltf/`，文件原样保留，未作修改。

## 网易云模块

- 项目：https://github.com/MFC-Creations/NeteaseCloudMusicApi ，npm 包 `@mf-creations/neteasecloudmusicapi` 4.42.1
- 许可：MIT License，各依赖的许可原文随模块分发
- 用在：在线音乐的网易云搜索、登录、推荐与取地址。模块作为单独的依赖目录存放在后端旁，用户可以替换。
- 内容：该包及其依赖闭包的原始文件。其中：
  - `@unblockneteasemusic/server` 0.28.0（https://github.com/UnblockNeteaseMusic/server ），LGPL-3.0-only，随 `COPYING`、`COPYING.LESSER` 分发。它由「解灰」功能使用；该功能默认关闭，但模块下载时仍会包含它。
  - `node-forge`，双许可（BSD-3-Clause 或 GPL-2.0），按 BSD-3-Clause 使用。
- 改动：不改任何包的源码，只去掉 `.md`、`.d.ts`、`.map` 文件与 test、docs、example 目录，许可文件一律保留。

## QQ 音乐模块

- 项目：https://github.com/yakult-green-tea/qq-music-api ，npm 包 `@yakult-green-tea/qq-music-api` 3.3.9
- 许可：MIT License，各依赖的许可原文随模块分发
- 用在：在线音乐的 QQ 音乐搜索、扫码登录、发现与个人推荐、账号收藏与取地址。
- 改动：不改任何包的源码，只去掉 `.md`、`.d.ts`、`.map` 文件与 test、docs、example 目录，许可文件一律保留。

## 酷狗音乐模块

- 项目：https://github.com/MakcRe/KuGouMusicApi ，提交 795b67b，包名 `kugoumusicapi` 1.6.3
- 许可：MIT License，各依赖的许可原文随模块分发
- 用在：在线音乐的酷狗音乐扫码登录、搜索、发现与个人推荐、账号收藏与取地址。
- 内容：该包及其依赖闭包的原始文件。其中 `node-forge` 1.4.4 为双许可（BSD-3-Clause 或 GPL-2.0），按 BSD-3-Clause 使用。
- 改动：不改任何包的源码，只去掉 `.md`、`.d.ts`、`.map` 文件与 test、docs、example 目录，许可文件一律保留。

## 哔哩哔哩模块

- 项目：https://github.com/renmu123/biliAPI ，npm 包 `@renmu/bili-api` 2.15.5
- 许可：GNU General Public License v3.0，随模块附带完整许可原文
- 扫码登录使用 `qrcode` 1.5.4（https://github.com/soldair/node-qrcode ，MIT License），各依赖的许可原文随模块分发。
- 用在：在线音乐的哔哩哔哩视频搜索、扫码登录、多 P 视频与音频/视频流播放。
- 改动：不改任何包的源码，只去掉 `.md`、`.d.ts`、`.map` 文件与 test、docs、example 目录，许可文件一律保留。

## lxserver 模块

- 项目：https://github.com/XCQ0607/lxserver ，提交 d428806，包名 `lx-music-sync-server` 2.1.3
- 许可：Apache License 2.0，全文见文末；模块内附带 `LICENSE` 与各依赖的许可原文
- 用在：QQ 音乐、酷我、酷狗、咪咕的搜索与取地址，由主题启动为只监听 127.0.0.1 的本机子进程。主题不附带任何音源脚本，音源由用户自行导入。
- 改动：
  - 两处补丁：AES 算法名的兼容修复；监听地址改为读取 `BIND_IP`，缺省 127.0.0.1（上游写死 `0.0.0.0`）。
  - 只安装生产依赖；`music-tag-native` 换成用到时才报错的空壳，并去掉 `ws` 的两个可选原生包，包内没有原生文件。
  - 去掉 `.md`、`.d.ts`、`.map` 文件与 test、docs、example 目录和 `node_modules/.bin`。

## Apple Music 模块

- 项目：https://github.com/SyngUp/amcore-hiro-go ，版本 v1.41.0
- 模块源码：https://github.com/NereaFantasia/foo-webview-default-theme 的 `sources/apple/`，以 AGPL-3.0-only 发布；构建方法见 README 的「从源码构建」
- 许可：GNU Affero General Public License v3.0（AGPL-3.0-only）；模块 `app/` 目录内附带 Go 运行时与各已链接依赖的许可原文
- 用在：在线音乐的 Apple Music 目录与类别浏览、艺人资料补全、官方逐字歌词、云端媒体库与账号收藏读写、原生设备登录、ALAC 无损/Hi-Res 与杜比全景声双声道混音流式播放、MV 播放与识曲。模块将 Go 源码编译为 WebAssembly（`app/apple.wasm`），运行在后端隔离 Worker 中，不随主题自带账号凭据。
- 包含的第三方依赖：
  - `github.com/SyngUp/amcore-hiro-go` v1.41.0，AGPL-3.0-only，随 `app/LICENSE-amcore-hiro-go` 分发。
  - `github.com/Eyevinn/mp4ff` v0.64.0（https://github.com/Eyevinn/mp4ff ），MIT License，随 `app/LICENSE-mp4ff` 分发。
  - `golang.org/x/time` v0.16.0（https://cs.opensource.google/go/x/time ），BSD-3-Clause，随 `app/LICENSE-golang-x-time` 分发。
  - Go 1.27.5 标准库运行时与 `app/wasm_exec.js`（https://go.dev ），BSD-3-Clause，随 `app/LICENSE-go` 分发。

## Apache License 2.0

```text
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
