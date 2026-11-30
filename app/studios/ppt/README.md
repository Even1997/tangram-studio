# PPT 工作室

工作室目录会显示下载大小、发布者、已安装版本和可用更新。在支持组件接口 v1 的土狗中打开「工作室 → PPT 工作室」即可下载安装。编辑器和 PPTX 导出器随组件交付。工程和素材由土狗保存，卸载后重新安装即可继续编辑。

## 发布组件

1. 修改 `component.json` 中的组件版本。宿主通过 `apiVersion` 匹配接口。
2. 在 `app` 目录运行 `npm ci`。将 `TUGOU_STUDIO_SIGNING_KEY` 指向发布用的 Ed25519 PEM 私钥，运行 `npm run studio:ppt:pack -- <输出目录>`。私钥应保存在发布机或 CI 的密钥库中。
3. 为构建源码创建 `studio-ppt-v<版本>` 标签，在 Even1997/tugou 创建同名正式 Release，上传生成的 `tugou-ppt-api1-<版本>.zip`，创建时传入 `--latest=false`。安装器会读取 GitHub 的附件摘要，并用宿主内置公钥核验组件签名。
4. 在工作室点「检查更新」，核对版本，打开已有课件并导出 PPTX。公开发行的土狗 v0.8.27 早于该组件接口，独立安装功能需要支持此接口的宿主。
