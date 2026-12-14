# 七巧授权范围

项目现名为七巧·Tangram Studio，曾用名为土狗、图构，历史来源署名继续保留。

项目自有代码采用 Apache License 2.0，版权署名为 Copyright (c) 2026 Even。正式条款见 LICENSE，来源声明见 NOTICE。

## 使用与分发

允许商业使用、修改及分发，包括符合条款的闭源分发；商业使用无需预先通知、审批或付款。欢迎自愿向维护者 Even 反馈商用情况，未通知不影响许可权利。此邀请不构成许可条件。

分发时应依 Apache-2.0 第 4 节保留适用的版权、署名和 NOTICE，附带许可证，标明修改。来源署名为“图构（Tugou）／Even”，不额外要求在产品首页展示标志。

## 内置 3D 建模组件

安装包内含 [Sculta 0.4.6](https://www.npmjs.com/package/sculta-3d/v/0.4.6)（wrong-nebula，GPL-3.0-or-later）。独立进程校验并运行 npm 发布的原版 WebAssembly 文件。该引擎不属于七巧自有代码的 Apache-2.0 授权范围。

安装目录的 `resources/app.asar.unpacked/runtime/sculta/`（macOS 为 `Contents/Resources/app.asar.unpacked/runtime/sculta/`）包含引擎、许可全文 LICENSE.txt 和对应源码 sculta-source.zip。源码取自 [npm 标注的提交](https://github.com/wrong-nebula/sculta/tree/c2d1aa94b5be42c4445678d0114efd30eaaed51a)，包含未修改的 Rust 工作区、语法、锁文件与构建脚本。参照其中 .github/workflows/npm-publish.yml，在 Linux 安装 Rust stable 和 wasm32-unknown-unknown 目标、Binaryen 与 Node.js 后，解压源码并执行 `npm run build:wasm`。再分发时请保留组件许可与对应源码。

## 第三方与历史内容

本授权仅适用于 Even 有权授权的项目自有部分，不覆盖依赖库、模型、运行时、第三方代码和素材的原有许可。依赖声明由构建生成于 dist/THIRD_PARTY_NOTICES.txt；可选组件许可位于 runtime/component-notices；随附 Electron 等组件的许可也须保留。

用户数据、API 密钥及私人参考图不因本文件获得公开或再分发授权。示例图片未授权作为公共模板分发。

随应用内置字体不适用本项目 Apache-2.0 许可。逐字体适用 OFL 1.1、IPA Font License、Arphic Public License、M+ 许可、CC-BY-4.0、851 作者条款或 Apache-2.0，详见 assets/fonts/CATALOG.md、各字体的 LICENSE.txt / OFL.txt 与 SOURCE.md。多数字体保持上游原始字节。三款 TTC 提取首个字面、两款旧文鼎字体修复 cmap 序列化，保留原文件并嵌入修改声明；经验证字形轮廓、字符映射及字宽不变，不裁剪字符。真实字重单独加载。原版权、完整许可证和必要署名一并包含于构建生成的 THIRD_PARTY_NOTICES.txt。851 字体允许商业嵌入，但禁止未经许可单卖字体；IPA、CC-BY 等附加条件仍适用。OSFCC 是索引，不是字体的统一许可方。未核清来源、再分发条件或对应源码，以及非商用和本轮无法取得可验证文件的项目没有纳入；逐项原因见目录审查表。

仓库根目录 THIRD-PARTY-NOTICES.md 及 docs/licenses/retired 保存历史第三方／AGPL 声明。历史版本、Git 历史和仍受其他许可约束的内容不因此改为 Apache-2.0。仅替换 LICENSE 不构成源码权属审核，逐模块来源及发行合规复核仍待完成；未核清部分不得据此声称已获重新授权。
