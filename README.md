<p align="center">
  <img src="app/assets/brand/logo.png" width="112" alt="七巧·Tangram Studio Logo">
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="README.en.md">English</a>
</p>

<h1 align="center">七巧·Tangram Studio｜开源视频剪辑、3D 建模与 AI 创作工作台</h1>

<p align="center">
  An open-source multitrack video editor and 3D modeling app for Windows and macOS with a built-in MCP server.<br>
  <a href="README.en.md#video-editing">Edit your first video</a> · <a href="README.en.md#mcp-let-ai-use-tangram-studio">Connect an AI assistant</a>
</p>

七巧是一款运行在 Windows 和 macOS 上的开源桌面应用。用内置的**七巧剪辑**，你可以在多轨时间线上剪视频、配字幕、混音，导出 MP4。基础剪辑可以离线完成，无需配置模型。

你也可以在画布上生成图片和视频，把新镜头直接加入时间线，或用同一份素材做封面、PPT、Word 和 Excel 文件。工程与素材保存在本机。连接支持 MCP 的 AI 客户端后，可以让它先做粗剪，再由你逐帧调整。

[下载最新稳定版](https://github.com/Even1997/tangram-studio/releases/latest) · [七巧剪辑](#七巧剪辑) · [3D 建模](#3d-建模) · [MCP 接入](#mcp让-ai-使用七巧) · [更新日志](CHANGELOG.md) · [开发说明](app/README.md)

## 七巧剪辑

打开工程，进入「剪辑」新建时间线，把本地视频拖进来。也可以在「目录」里右键点击视频，把它加入已有时间线。剪辑随安装包提供，无需另装插件。

| 想做什么 | 操作 |
| --- | --- |
| 剪口播、访谈 | 在多轨时间线上裁剪片段，分开调整画面和声音。通过 MCP 可分析静音段、缩短停顿，在有人说话时自动压低背景音乐。 |
| 做短视频 | 调整速度、转场、关键帧和调色。用 MCP 把横屏视频转为竖屏时，可离线跟踪人物，自动调整取景。 |
| 加字幕和 AI 配音 | 连接语音模型，把录音转成带时间戳的逐字稿，校对后生成字幕，或将旁白文字合成为配音。 |
| 补镜头、导出成片 | 从时间线截帧，在画布上生成补充镜头，再放回时间线。通过 MCP 可导出 MP4、独立音频或 SRT / VTT 字幕，文件保存在工程的「成片」目录。 |

**试试 AI 粗剪。** 连接 MCP 后，可以这样告诉 AI 客户端：

> 把「访谈」文件夹里的视频按文件名顺序放到一条新时间线，保留原声。找出超过两秒的停顿，先列出时间码给我确认，再把选中的停顿缩短到半秒。

七巧提供 25 条剪辑命令，可用 `list_commands` 查询 `cut` 域。云端转写、配音和视频生成需要自行配置对应的模型服务。

## 3D 建模

在首页点击 **3D 建模**，每次都会打开一个独立页签。首次保存时才写入工程的「3D 建模」目录；若没有工程，此时才自动创建。放弃草稿不会留下空工程或画布节点。安装包已内置 [Sculta](https://github.com/wrong-nebula/sculta) 引擎，首次打开即可离线建模，无需配置 AI 模型。

![七巧 3D 编辑器：选择齿轮，调整齿数、模数、厚度和孔径](docs/studio-evidence/modeling-gear.png)

从 18 种造型中选择齿轮、曲面或文字，也可导入 GLB、OBJ、STL。用布尔运算打孔、给边缘倒角、按圆周排列部件，检查壁厚后导出 STEP、3MF、SVG 工程图或 PNG 四视图。导出 BLEND 需本机安装 Blender。

**试试让 AI 改模型。** 在外部 MCP 客户端中输入：

> 找到画布上的「双层展架」，把上层向上移 10 毫米。先给我看四视图，等我确认后再保存，底座保持原样。

用 `list_commands` 查询 `modeling` 域的 [14 条建模命令](docs/engineering/mcp-creative-commands.md)。模型独立保存，需要布置机位或录制时再导入导演台。

## 可以做什么

| 模块 | 主要功能 |
| --- | --- |
| 剪辑 | 多轨视频剪辑、字幕、配音、音频混合、调色、转场、关键帧和 MP4 导出 |
| 3D 建模 | 参数化建模、曲线与曲面、网格导入、几何检查和工程图导出 |
| 首页 | 查看工程与任务概览、继续最近创作、查看 MCP 连接引导 |
| 提示词 | 管理可复用的模块与配方，悬浮查看模块全文或配方组合内容，整理参考图、创作要求和视觉分析结果 |
| 画布 | 连接文字、参考图、生成台和图片工具台；结果在右侧生成独立图片节点，可继续串联或分支处理；选中多张图片可并排对比 |
| 图层 | 多画板排版，左侧工具栏与常驻图层列表；文字原位编辑与选区格式、直线绘制、分组、蒙版、调色、特效及基础 PSD 导入导出 |
| PPT | 顶部常用工具带，画布文字原位编辑与选区格式；支持多份文稿、大纲、讲稿、直线与形状、演示和可编辑 `.pptx` 导出 |
| 目录 | 浏览真实项目文件夹，创建和整理文件，预览作品，恢复回收站中的文件 |
| Word 与 Excel | 编辑富文本和工作表，设置局部格式，导入或导出 DOCX、XLSX |
| 工具 | 抠图、超分、缩放、裁剪、旋转、扩边、调色等图片处理，以及多图合成 GIF；支持的图片工具也可作为画布工具台连接使用 |
| 素材 | 导入、搜索、预览与复用图片和 GIF，查看来源、生成信息，管理未引用素材 |
| 字体 | 创建字体项目，导入字形图集、识别与复核字符映射、调整轮廓、导出 TTF / WOFF2，并在七巧中使用 |
| 设置 | 分别配置外观、画布交互、通知、文件存储、模型连接、MCP、快捷键和更新 |

各模块可以单独使用，图层与 PPT 共用字体库。工具用法可在应用内「帮助」搜索。

## 下载安装

打开[最新稳定版的附件列表](https://github.com/Even1997/tangram-studio/releases/latest)，按系统选择安装包。无需克隆源码或启动 Web、Go 服务。

| 平台 | 安装包 |
| --- | --- |
| Windows x64 | `tangram-studio-版本号-win-x64.exe` |
| macOS 13+ · Apple Silicon（M 系列） | `tangram-studio-版本号-mac-arm64.dmg` |
| macOS 13+ · Intel | `tangram-studio-版本号-mac-x64.dmg` |

v0.9.3 及更早版本的附件保留原文件名，请按平台和芯片选择。发布页还提供 SHA256 校验文件和对应的剪辑源码 `tangram-cut-版本号-source.zip`。如需 Mac ZIP，可在[历史版本](https://github.com/Even1997/tangram-studio/releases)查看各版附件。当前没有正式 Linux 安装包。

三个平台的安装包使用同一版本源码。Mac 包使用临时签名，尚未经过 Apple 公证。

- **Windows：**运行 EXE，按安装向导操作。当前安装包没有商业代码签名，系统可能提示未知发布者，请核对下载来源和校验值。
- **Mac：**打开对应芯片的 DMG，将 `Tangram Studio.app` 拖入 Applications 后运行。当前为 ad-hoc 签名，尚未完成 Apple 公证；首次打开若被拦截，请在确认来源后按系统「隐私与安全性」提示处理。
- **升级：**先保存工程。开启自动检查后，每次启动和运行中每 30 分钟检查新版，也可在「设置 → 更新」手动检查。发现新版会弹窗并保留更新入口；选择「跳过此版本」只屏蔽该版本，更高版本仍会提醒；安装由用户确认，Mac 需保存退出后手动替换应用。首次升级到新程序名后，请从设置重新复制 MCP 配置，替换客户端里的旧命令路径。

Mac v0.9.3 及更早版本只识别旧文件名。首次升级到新命名版本时，请保存工程并退出，从[正式发布页](https://github.com/Even1997/tangram-studio/releases)手动下载对应芯片的 DMG。新旧应用可能同时留在「应用程序」文件夹里，之后请只启动 `Tangram Studio.app`。

## 第一次使用

图片编辑、图层排版和 PPT 基础编辑不需要配置云端模型。需要 AI 生图、视觉分析或文本辅助时，再连接自己的模型服务：

1. 新建工程，打开「设置 → 模型连接 → 管理供应商与模型」。
2. 添加供应商，填写其提供的 API 地址和 API Key。同一供应商可保存多个命名 Key，不同 API 地址分别创建供应商。
3. 测试连接、获取或手动填写模型 ID，按用途设置图片生成、视觉分析和文本辅助的默认模型。
4. 在「画布」添加提示词、参考图片和生成台，连接输入后生成。结果会出现在右侧，任务面板可查看进度、取消或手动重试。
5. 将结果连接到超分、抠图等工具台继续处理，或在「图层」与「PPT」中使用，保存工程并导出。

图片节点支持用画笔、矩形或圆形标记局部修改区域，再交给生成台进行局部生图。是否支持图像编辑、具体模型、尺寸与质量取决于供应商；七巧不提供免费模型额度，取消本地任务也不保证供应商停止计费。

## PPT 怎么做

可以直接手动创建、编辑和演示，也可以让已连接 MCP 的 AI 客户端辅助制作：

1. **先写大纲。**按页整理标题与内容，在每页一个输入框中连续编辑，并由用户确认。
2. **选择下一步。**大纲确认后，由用户选择先做视觉设计或先写讲稿，AI 不默认同时执行两项。
3. **分别推进。**设计先确认视觉方案范围，展示方案板并等用户选择后再制作；讲稿单独保存在页面备注中，不改画面、不触发生图。已有讲稿在设计时保留。
4. **看图验收与交付。**设计后逐页检查实际截图，修正后重新截图，再保存或导出 `.pptx`；讲稿随文件进入备注，不显示在演示画面。

这是提供给外部 AI 客户端的制作规则，七巧没有内置自动完成整套流程的 Agent。详见 [PPT 设计标准](docs/engineering/ppt-design-standard.md)。

## MCP：让 AI 使用七巧

1. 启动七巧，在「设置 → MCP 与 AI 调用」启用服务。
2. 复制界面生成的通用 JSON、VS Code JSON 或 Codex TOML，加入对应客户端的 MCP 配置。
3. 保持七巧运行。AI 先调用 `get_state` 查看实时状态，再用 `list_commands` 发现命令；新建或打开工程后即可操作。

连接采用**本机 stdio**，不是远程 HTTP URL。支持标准 stdio 的 AI 客户端均可按其规范接入，不限 Codex；配置包含本机路径，请使用自己设备生成的内容。复制出的配置不包含供应商 API Key。

MCP 覆盖视频剪辑、工程、提示词、画布、图片工具、图层与蒙版、PPT 大纲和讲稿、字体、模型与任务。编辑与界面共用工程，支持实时版本检查、批次撤销和生成请求去重。`ppt.preview` 直接返回真实 PNG 图片，`ui.capture` 可截取可见应用界面；客户端需支持 MCP 图片，截图时七巧窗口需可见。大视频导入返回任务 ID 时，见[如何取回导入结果](docs/engineering/independent-mcp.md#导入大视频)。

连接后，可以把这样的请求交给 AI：

> 用七巧制作一份项目汇报 PPT。先整理大纲给我确认，再让我选择先做视觉设计还是先写讲稿。需要配图时使用七巧生图，设计完成后逐页截图检查。

MCP 提供工具和规则，实际规划、询问与执行由 AI 客户端负责，不代表所有界面功能都能自动操作。接口与截图用法见 [PPT 与 MCP](docs/engineering/presentations.md)、[界面截图与导航](docs/engineering/ui-mcp.md)。

## 数据、联网与功能边界

**本机数据。**工程、资源、字体项目和任务保存在本机。旧版升级沿用原数据目录。全新安装的默认工作区如下，也可在「设置 → 文件与存储」查看实际目录；开发预览使用独立数据目录。

```text
Windows  %APPDATA%\Tangram Studio\workspace
macOS    ~/Library/Application Support/Tangram Studio/workspace
```

备份前保存并退出七巧，复制整个用户数据目录，不要只复制工程 JSON。API Key 由桌面主进程通过系统加密接口保存；调用云端模型时，提示词与参考图会发送给配置的供应商。

**本地工具。**本地 AI 组件与字体按需下载，首次获取需联网，下载并安装完成后可离线使用相应能力；云端生图和分析仍需联网。可用字体与许可见 [字体目录](app/assets/fonts/CATALOG.md)。

使用前请了解这些边界：

- **GIF：**可由多张图片制作，也可导入画布、素材库和图层；图层可播放动画、用滑动器选帧，导出 GIF 或指定帧 PNG。
- **PPT：**当前支持创建、编辑、演示与导出，暂不支持导入 `.pptx`，不嵌入字体，GIF 加入 PPT 后使用首帧；七巧截图不能代替导出后在 Office / WPS 中的排版检查。
- **PSD：**提供基础导入导出，导入时展示转换报告，不保证复杂 Photoshop 特效和文字原样可编辑。
- **字体制作：**OCR、描图与字体编译需额外配置本地环境，见 [字体环境](app/README.md#字体环境)；导出仅包含实际导入并复核的字形，不会由少量设计字自动补齐完整中文字库。

## 从源码运行

当前桌面版入口在 `app/`，使用 Node.js 22 LTS 或兼容更新版本。仓库仍保留历史 Web / Go 代码及文档，它们不是桌面版的启动依赖。

```sh
git clone https://github.com/Even1997/tangram-studio.git
cd tangram-studio/app
npm ci
npm run dev
```

开发预览支持界面热更新；主进程、preload 或运行依赖变化仍需保存后重启。构建、测试、字体环境和发布方式见 [桌面开发说明](app/README.md)。

## 文档、许可与反馈

- [版本说明](https://github.com/Even1997/tangram-studio/releases/latest) · [更新日志](CHANGELOG.md)
- [PPT 设计与 MCP 流程](docs/engineering/ppt-design-standard.md) · [字体目录](app/assets/fonts/CATALOG.md)
- [开发文档](app/README.md) · [文档索引](docs/index.md) · [待测试事项](docs/progress/pending-test.md) · [后续计划](docs/progress/todo.md)

项目自有代码采用 [Apache-2.0](LICENSE)，Copyright © 2026 Even。第三方代码、字体、模型与运行时保留各自许可，见 [NOTICE](NOTICE)、[授权范围](app/LICENSING.md) 和 [第三方声明](THIRD-PARTY-NOTICES.md)；历史版本的许可不因当前 LICENSE 追溯改变。

问题反馈请到 [Issues](https://github.com/Even1997/tangram-studio/issues)，附版本、操作系统、复现步骤与脱敏截图，请勿上传 API Key 或未经授权的私人素材。
