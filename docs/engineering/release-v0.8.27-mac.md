# v0.8.27 Mac 修订包验收

Windows x64 对应原标签 `v0.8.27`（`9c52323`）。Apple 芯片和 Intel 的 Mac 包在应用中也显示为 0.8.27，源码单独标记为 `v0.8.27-mac.1`。[发布页](https://github.com/Even1997/tugou/releases/tag/v0.8.27) · [Mac 源码](https://github.com/Even1997/tugou/tree/v0.8.27-mac.1)

## 故障与复测

原版开启「减少动态效果」后，会给所有元素设置 0.01 毫秒的过渡。菜单测量位置和 PPT 居中计算会读到前一帧的坐标。修订包在该模式下关闭 CSS 过渡，让浏览器直接使用新坐标。

在 Apple 芯片 Mac 的 798 × 548 像素编辑区内，原版首次打开 PPT 时，幻灯片右侧超出约 112 像素，底部超出约 105 像素。修复后同一页宽 739 像素、高约 416 像素，四边都在编辑区内。素材右键菜单、长提示词预览、缩放与平移、更新提示框及语言切换也完成了复测。[原版验收](https://github.com/Even1997/tugou/actions/runs/46342540363) · [修复后专项验收](https://github.com/Even1997/tugou/actions/runs/46347023203)

## 安装包核对

两种芯片各提供一份 DMG、一份 ZIP 和一份 SHA256 清单。Mac 包使用 ad-hoc 签名，未经 Apple 公证。


从两份待发布 ZIP 解包后，分别在 Apple 芯片和 Intel Mac 上校验签名，并在常规、减少动态效果两种模式下运行交互测试。每种组合均通过 PPT 缩放和平移 27 项、素材菜单 17 项、提示词预览 22 项、更新提示 60 项，四种组合共 504 次断言。[归档包交互验收](https://github.com/Even1997/tugou/actions/runs/46350882625)

| 安装包 | SHA256 |
| --- | --- |
| Apple 芯片 DMG | `9be26dde254474f8344e40321c40e6f2d9ff8e0864062377e57340e2bfecd4f1` |
| Intel DMG | `9c9a46dc7ecbd9556908473c4f342a7df8a65292c251061a988f6b18dd038dff` |

图像工具的原图、并排和滑动对比也在同一批归档上复测。两种架构、两种动态效果设置分别通过 32 项检查，其中包括切换模式后保留同一张图的缩放比例和查看位置。[图像对比复测](https://github.com/Even1997/tugou/actions/runs/46352656712)

完整回归直接从两种芯片的签名 ZIP 解包，覆盖编辑器、工作区、桌面集成、MCP、原生启动、DMG 下载与挂载。两种架构各三组，六组全部通过。[完整归档验收](https://github.com/Even1997/tugou/actions/runs/46353135821)

发布后核对了四个 Mac 归档的公开下载、大小和 SHA256，以及两份公开校验清单。v0.8.27 发布页共有 10 个附件；原有四个 Windows 附件的文件 ID、下载地址、大小和摘要均与补发前一致。[发布记录](https://github.com/Even1997/tugou/actions/runs/46354409215)
