# MCP 全量创作命令

创作命令沿用 7 个顶层 MCP 工具与原有 stdio 配置。已有连接无需新增服务器配置；运行旧代码的桌面窗口需要先保存工程，再重启应用及客户端连接。用 `get_state.capabilities.commands` 确认加载的目录。当前工作中的旧窗口不自动重启，以保护未保存内容。

## 调用约定

剪辑随七巧安装包提供。首次打开剪辑前，MCP 客户端即可通过 `list_commands({domain:"cut"})` 离线发现命令。用户可在「设置 → 更新」更新剪辑模块，客户端再次查询即可获得当前能力。先列出当前项目的时间线，再按 ID 打开编辑目标。列出时间线无需启动剪辑器。

| 命令 | 输入与结果 |
| --- | --- |
| `cut.media.list` | 可按 `offset`、`limit` 分页，返回当前项目的素材 ID。0.1.9 起传 `folder: ""` 浏览真实项目根目录；返回的 `folders` 路径可用于浏览下一层，包括空目录。省略 `folder` 返回全部可用素材 |
| `cut.timeline.list` | 列出当前项目已保存的时间线及其 ID、名称、尺寸、帧率和修改时间 |
| `cut.timeline.create` | 传入 `name`、`width`、`height`、`fps`，在项目「剪辑」目录创建并打开时间线 |
| `cut.timeline.open` | 传入 `timelineId` 打开指定时间线，再用 `cut.timeline.get` 读取编辑版本 |
| `cut.timeline.get` | 返回帧率、轨道、片段及本次编辑所需的 `timelineRevision` |
| `cut.clip.append` | 传入 `mediaId` 和 `timelineRevision`，追加并保存，返回片段 ID |
| `cut.clip.trim` | 传入 `clipId`、`edge`（start/end）、正整数 `frames` 和 `timelineRevision`，返回实际裁掉的帧数 |
| `cut.export.start` | 传入 `requestId` 和 `timelineRevision`，立即返回渲染队列的 `jobId`。重试沿用原参数，已有队列记录会返回原任务 |
| `cut.export.status` | 传入 `jobId` 查询状态、进度、出错原因或导出后的项目相对路径 |
| `cut.media.inspect` / `cut.media.frame` | 查询素材大小、尺寸、编码和时长，或指定秒数取 PNG 原始画面 |
| `cut.timeline.preview` | 传入 1–9 个从零起算的帧号，返回与导出共用渲染器的单帧或分镜拼图，附帧序和网格尺寸 |
| `cut.timeline.edit` | 单批 1–64 步，0.1.17 起可用 `beauty.set` 指定视频、图片或动效合成片段 `clipId`、开关 `enabled`、磨皮 `smooth`、提亮 `brighten`、瘦脸 `slimFace`、单人瘦腰 `slimWaist`（各 0–100）。支持轨道创建、命名、静音和锁定，定点插入素材区间，分割、移动、复制、删除和波纹删除，文字或定时字幕及音轨增益与淡入淡出 |
| `cut.timeline.undo` | 撤销并保存最近一次 MCP 编辑批次；若最上方是手动编辑，返回提示 |

例如先用 `track.create` 创建视频轨道，再用 `text.add` 将字幕写到 `trackId: "$1"`。批次中的 ID 可以引用之前步骤的主结果。`from`、`durationInFrames`、素材入点 `sourceIn` 使用工程帧率，音量用 dB，淡入淡出用秒。参数可用 `list_commands` 查询。批次失败会恢复编辑前的时间线。语音识别另行接入。

追加、裁剪和提交导出通过 `run_command` 调用，外层传 `get_state` 的 `expectedRevision`，内层参数传剪辑时间线的版本。在用户手动编辑后需重读时间线。导出冻结提交时的内容，可以继续剪辑。同一次渲染结果重试写入「成片」时，宿主跨窗口复用仍然匹配的成片；目标文件已被手动修改时，会保留该文件并另存。工程重开后若队列处于暂停状态，可在工作台继续渲染。

1. `get_state` 获取实时 `revision`、工程和 `filesRoot`。
2. `list_commands({domain, schemas:true})` 查询目标命令参数；`query_objects` / `get_object` 取得真实对象 ID。
3. 可撤销文档编辑通过 `run_command` 或 `batch`，传入最新 `expectedRevision`。批次只允许文档编辑，整批一次撤销。
4. 耗时命令传入唯一 `requestId`，立即返回 `taskId`。同一工程、同一内容与同一 ID 重放返回原任务，不再次提交；改变内容需新 ID。
5. `task.wait({id,timeoutMs:1000})` 有界等待，或 `task.get` 查询阶段；`task.cancel` 取消本地处理。完成后 `task.result({id})` 返回图层、素材、结果节点或导出文件信息。

耗时操作使用提交时的文档版本。等待期间手动编辑或切换工程，写回将失败并保留现有工程；重新读取状态、检查任务后，用新 ID 重新提交。取消编码不保证立刻终止底层编解码，但取消后不会追加结果或导出文件。新处理任务不使用旧 `task.retry` 的供应商快照重试机制。

## 新增与扩展能力

### 项目目录、素材、Office 和视频

外部客户端先调用 `get_state` 查看宿主版本，再用 `list_commands` 查看当前宿主实际提供的命令和参数。目录文件 ID、编辑器作品 ID 和素材 ID 各有用途。

| 目的 | 调用方式 |
|---|---|
| 在磁盘建目录和文件 | `directory.createFolder({name:"交付"})` 返回文件夹 ID。将它作为 `directory.createFile` 的 `parentId` 即可在其中创建作品或文本。作品返回 `id` 和 `entityId`，后者供对应编辑器使用。省略父目录时沿用界面的自动归类。 |
| 查找和整理 | `directory.list` 支持父目录、搜索和分页。传 `parentId:"trash"` 可列出工程回收站。重命名、复制、移动、移入回收站和还原均返回操作后的 ID。清空使用明确的回收站 ID，返回系统回收站接收数量和失败项。 |
| 文本和大文件 | `directory.readText` 返回文本和 `stamp`，保存时将原标记传给 `directory.writeText`。通过 `directory.importFile`、`directory.exportFile` 在工程和 `filesRoot` 之间流式复制，返回字节数与 SHA-256。慢磁盘传输大文件时应相应增加 MCP 客户端的单次调用超时。 |
| 素材 | `asset.addFromDirectory` 按工程文件 ID 把图片加入素材库。重复加入返回同一素材。`asset.favorite` 显式设置收藏状态，`asset.search({favoritesOnly:true})` 列出收藏，`source:"generated"` 筛选生成产物。`asset.import`、`asset.export` 支持流式音视频文件。 |
| Word | `word.import` 和 `word.export` 读写受控文件目录中的 DOCX。`word.open` 打开指定编辑器，`word.get` 读取文稿，`word.setContent` 接受相同的正文结构，保留段落和局部文字格式。 |
| Excel | `excel.open` 打开指定工作簿。除单元格输入和公式外，可增删、重命名工作表、设置区域格式、合并与拆分单元格、插入和删除行列。`excel.import`、`excel.export` 支持 XLSX 往返。 |
| 画布音频节点 | 用 `asset.import({path:"录音.wav"})` 导入会话文件目录内的音频。取 `ids[0]` 作为 `sourceId`，调用 `canvas.create({type:"asset",sourceId,position:{x:80,y:80}})`。也可用 `type:"emptyAudio"` 创建空节点，再用 `canvas.setAudioAsset({id,assetId})` 绑定或替换音频。用 `get_object({kind:"canvasNode",id})` 核对 `data.assetId`。试听在画布中完成。 |
| 视频节点与视频生成台 | `canvas.create` 使用 `emptyVideo` 建立视频素材节点，`canvas.setVideoAsset` 绑定视频素材。使用 `video` 建立生成台。自动模式按图片连线数选择文生视频、首帧或多图参考。`videoMode:"frames"` 时用 `canvas.connect` 的 `frame:"first"` 和 `frame:"last"` 分别指定两帧。 |
| 官方 CLI 账号 | `models.officialAccounts({})` 返回 `accounts`。用 `provider` 可只查一家。先检查 `installed` 和 `loggedIn`，缺少安装或登录时请用户在「模型连接 → 官方 CLI」中操作。不要索取令牌。可用的节点 `model` 为 `libtv-cli`、`dreamina-cli`、`kling-cli`、`happywan-cli`。最后一项仅用于视频，单查登录也可用 `models.happywanStatus({})`。 |
| 官方 CLI 生图 | `models.imageCapabilities({model:"dreamina-cli"})` 查询比例、分辨率和参考图上限。用 `canvas.create({type:"config",position:{x:80,y:80},properties:{model:"dreamina-cli",prompt:"窗边一株薄荷",imageRatio:"3:4",imageResolution:"2K",count:1}})` 创建图片生成台。可用 `canvas.connect` 连入参考图。单次 1 张，质量为 `auto`，不传像素尺寸或蒙版。 |
| 官方 CLI 视频 | `models.videoCapabilities({model:"happywan-cli"})` 查询参数，按需传入 `videoMode`、`seconds`。用 `canvas.create({type:"video",position:{x:80,y:80},properties:{model:"happywan-cli",prompt:"清晨的云海缓慢流动",seconds:5,videoResolution:"720p",videoRatio:"16:9"}})` 创建视频生成台。修改 31–45 秒的时长时在 `canvas.update.properties` 中同时传该模型 ID。首帧及首尾帧模式由首帧决定比例。 |
| 提交和取回 | 先用 `canvas.compile({id})` 预览提示词和参考图。`generation.start({nodeId,requestId})` 返回本地 `taskId`，用户在七巧确认上传和计费。LibTV 会新建个人工作区和画布，写回完成前不支持取消。即梦会新建云画布并按报价确认积分上限，取消后已上传的草稿仍可能保留。用 `task.wait({id:taskId})` 和 `task.result({id:taskId})` 取回素材 ID。同一操作复用同一 `requestId`。有 `cliReceipt` 或 HappyWan 的 `remoteId` 时，用 `task.retry({id:taskId,requestId})` 和新的请求 ID 续取，保持原账号及站点。结果不确定时到官网核对，禁止自动重新生成。 |
| 原生视频模型 | 填好官方 API 地址和 Key 后，在「添加 / 管理」直接选择视频模型。七巧按官方地址或第三方模型 ID 匹配接口；第三方可使用带命名空间的模型别名，提交时保留原始 ID。能力查询返回原始 model 和匹配的 profileModel。方舟地址可用 `https://ark.cn-beijing.volces.com/api/v3`，MiniMax 国内地址为 `https://api.minimax.cn`。MCP 默认使用视频用途的实际连接；第三方网关明确拒绝原生提交路径或媒体类型时，可自动改用同一网关的 JSON 视频接口。超时、鉴权失败或已取得任务 ID 后不会自动重复提交；需要固定 JSON 时可选 `gateway-json`。`models.videoCapabilities` 返回已适配的模型 ID。传入 `videoMode` 和 `seconds` 可查询对应的 `ratios`、`resolutions` 和 `customSeconds`。在 `canvas.update.properties` 设置 `seconds`、`videoRatio` 和 `videoResolution`；海螺旧版只接收分辨率。 |
| 查询参数和提交 | `models.videoCapabilities` 返回协议支持的模式和时长、尺寸选项，通用模型的选项仅供参考。`canvas.compile` 可先核对参数及参考顺序。`generation.start` 使用唯一 `requestId` 提交，`task.wait` 查看状态，`task.result` 取回结果素材 ID。 |

| 场景 | 命令与用法 |
|---|---|
| GIF 制作 | `gif.create`：`frames:[{assetId,delay}]` 顺序即帧顺序，可重复引用同一图片；`delay` 单位毫秒，为 10 的倍数；`loop:0` 无限、`1` 一次 |
| 动画导出 | `artboard.timeline` 查询合成帧；`artboard.exportAnimation` 指定 `format:'png',frame` 或 `format:'gif',startFrame,endFrame`；帧号从 **1** 起，路径扩展名必须匹配格式 |
| 结果图选择 | `canvas.selectResult({id,assetId})` 选择该节点已有结果，后续连线引用随之变化；不会调用生成模型 |
| 节点编辑 | `canvas.duplicate` 复制组及内部连线、重映射内部引用；`canvas.resize` 统一显示尺寸，不改变素材像素 |
| 配方引用 | `recipe.references` 整体设置有序参考图与职责；`prompt.binding` 编辑单项覆盖、重置或冲突处理；`canvas.refreshBinding` 显式刷新模块/配方节点快照 |
| 图层属性 | `layer.create/update` 支持直线、完整混合模式、缩放、倾斜、透视四角、剪贴和外部蒙版来源；拒绝不可逆变换和循环依赖 |
| 选区与裁切 | `selection.color` 的 `contiguous:true/false` 分别为魔棒/颜色范围；`selection.grow` 正数扩展、负数收缩；`selection.feather` 羽化；`artboard.cropSelection` 按选区边界裁切 |
| 选区组合 | 矩形、椭圆、多边形均支持 `replace/add/subtract/intersect`。反选后继续矢量组合，先 `selection.rasterize` 固化 |
| 蒙版 | `mask.link({linked:false})` 固定世界坐标；`mask.transform` 的矩阵相对所属画板；`mask.relink` 固化当前外观并重新跟随图层 |
| 局部调整 | `layer.adjustmentFromSelection` 创建带当前选区蒙版的调整图层；参数与 `layer.adjustment` 一致 |
| 人像美颜与美体 | `layer.beauty` 设置、套用预设（`natural`/`radiant`/`sculpt`）或重置（`reset:true`）图片图层的非破坏式美肤、面部美型、全身美体、轻妆及 `targets` 多人独立强度；`layer.create/update` 亦支持 `beauty` 属性 |
| 绘画与修图 | `paint.create` 透明绘画层；`paint.stroke` 支持逐点压感和平滑；`paint.retouch` 支持 `clone/heal/blur/smudge/liquify`；`image.contentFill` 使用当前选区 |
| 笔刷坐标 | 笔画点为画板坐标；仿制来源 `source:{u,v}` 为原图归一化坐标 0–1；`pressure:true` 时每点 `pressure` 为 0–1 |
| 图层排版 | `layer.align` 支持六向对齐，`layer.distribute` 支持水平、垂直等距。两者的 `target` 均可选 `objects`、`selection` 或 `board` |
| 网格与参考线 | `layout.update` 设置网格、吸附和参考线，位置相对画板 |
| 文字字体 | `font.library` 列出本机、云端及已发布字体。把 `font.face` 的结果传给图层或 PPT 文字的 `properties` 或 `patch` |
| 素材筛选 | `asset.search` 按名称、来源、形状筛选，按名称、像素数或时间排序，并分页 |
| 找到模型 | `modeling.list({search:"top",limit:30})` 按模型名、节点名或部件 ID 搜已保存的独立文件和当前画布，返回 location（file / canvas）、nodeId、命中部件、编辑器状态及 revision。省略 search 可列出全部模型；用 nextOffset 继续查询。其他画布先 page.activate。 |
| 直接编辑 3D | 独立文件用 `directory.createFile({type:"model3d",name:"展台"})`，再从 `modeling.list` 获取 nodeId。首页临时页签只在用户保存后可查。如明确需要画布节点，用 `canvas.create({type:"model3d",position:{x:60,y:60}})`。用 `modeling.open({nodeId,part:"top"})` 打开编辑器并聚焦指定部件（part 可省略），`modeling.inspect({nodeId})` 查看编辑状态、选中部件、毫米包围盒及表达式。可在未打开界面时直接编辑。 |
| 局部操作 | `modeling.edit({nodeId,steps:[{op:"add",part:"base",expression:"box(160,100,20)"},{op:"add",part:"top",expression:"box(90,60,30) \\| move(0,0,25)"}]})`；再次调用时仅传变化，如 `steps:[{op:"move",part:"top",xyz:[0,0,10]},{op:"material",part:"top",color:"#3984de"}]`。每批最多 40 步，整体撤销。通过 `modeling.preview({nodeId})` 获取 PNG；有未保存草稿先由用户处理。 |
| 布尔与阵列 | steps 里可用 `{op:"subtract",part:"body",target:"hole"}`，也支持 union 和 intersect，结果保留在 part，移除 target。镜像 `{op:"mirror",part:"body",axis:"x"}`；直线阵列 `{op:"linear",part:"body",count:3,xyz:[100,0,0]}`；环形阵列 `{op:"radial",part:"body",count:6,radius:120,axis:"z"}`。数量 2–100，长度单位 mm。 |
| 先试改再提交 | `modeling.check({nodeId,steps})` 试算几何，`modeling.render({nodeId,steps,view:"iso"})` 看效果。二者可改传完整 recipe，不能同时传两项。试改基于已保存模型，不读取手工草稿、不写工程。PNG 后的文本含 revision、trial、hasDraft、模型尺寸和总面数。用这次 revision 作 expectedRevision，原样提交 steps 到 modeling.edit 或 recipe 到 modeling.build。若发生版本冲突，重新检查后再试。 |
| 3D 建模 | `canvas.create` 用 `type:model3d`；`modeling.presets` 获取参数示例，`modeling.build({nodeId,recipe})` 创建或更新。内置 Sculta 引擎，首次运行即可离线使用。读 `get_object(kind:canvasNode,id)` 的 `data.design.recipe` 改参后重新提交完整配方。 |
| 引擎语法 | `modeling.spec({topic:"pipe"})`，可选 curves、deform、uv、remesh、scene、gbnf。七巧固定毫米，使用 Sculta-Pipe。多行脚本可整体重建；逐部件编辑需每行一条命名定义。 |
| 网格导入 | `modeling.import({nodeId,path:"stand.glb"})` 将会话目录内 GLB、OBJ、STL 作为新部件写入工程。保留返回配方的 assets 和 load 引用，勿传本机路径。每模型最多 16 个来源、总计 32 MiB。引擎严格检查网格，非封闭模型可能需要先修复。 |
| 几何检查 | `modeling.check({nodeId,part:"stand"})` 获取拓扑、质量、接触、几何特征及壁厚；省略 part 检查整体。也可传完整 recipe 试算，追加 section(stand,0) 或 clearance(a,b) 后查看 report，不修改工程。 |
| 原生出图 | `modeling.render({nodeId,view:"quad",size:1024})` 返回四视图 PNG。可选 iso、front、back、left、right、top；size 为 128–2048。可指定 part。 |
| 检查点 | `modeling.tx({nodeId,action:"checkpoint",tag:"初稿"})` 保存配方；同名覆盖。list 列出名称，rollback 恢复，drop 删除。每个节点最多 12 个，随工程保存。撤销、重做使用 history.undo / history.redo。 |
| 模型输出 | `modeling.export({nodeId,format,path})` 支持 glb、obj、stl、3mf、step（stp）、svg 工程图、png 与 blend。可指定 part 单独导出，PNG 可指定 view 和 size。blend 调用本机 Blender（PATH、BLENDER_BIN 或 macOS 默认安装路径）。保存、编辑和重建只改模型。 |
| 可选：发送到场景 | `modeling.send({nodeId,directorId?})` 将已保存模型发送到同一画布的指定导演台，省略 directorId 会新建。再次指定同一导演台时，更新对应物体和关键帧中的模型，保留变换。用返回的 directorId 作为 `scene.preview`、`scene.record` 的 nodeId。 |
| 导演台 | `scene.captureAngles` 拍摄 4/12 方位，创建独立素材和连线结果；`scene.record` 录制 1–60 秒动画为视频素材，后台也能运行 |
| 迁入 | `project.importLegacy` 导入旧工程及相邻 `resources`；`project.migrateCanvas` 导入包含 `state`、`images` 的历史快照 JSON；保留归档，不切换当前工程 |

## 多图缩放与液化

多选缩放会检查整组的累计倍率，包括嵌套分组内的图层。越界时整次操作取消。液化沿笔画长度均匀采样，直线可只传两端。多帧 GIF 请先导出所需的静态帧，导入 PNG 图层后再液化。
- `layer.scaleSelection` 接受同一画板的多个图层 ID。例如 `{"ids":["照片A","照片B"],"factor":1.5,"anchor":"nw"}` 固定左上角，图片及间距一并放大到 150%。固定点可选 `nw/ne/se/sw/center`，默认中心。全部图层一次撤销。
- `paint.retouch` 选择 `tool:"liquify"`。默认 `liquifyMode:"push"`，传起点和终点推移。单点膨胀示例为 `{"id":"照片A","tool":"liquify","liquifyMode":"bloat","points":[{"x":80,"y":60}],"size":64,"opacity":50,"requestId":"liquify-1"}`。收缩使用 `pucker`。笔刷直径使用原图像素，落点使用所属画板坐标。写入前取得最新 revision，提交后用 task.wait 查询完成状态。

## MCP 图层排版

两个命令都接受图层 `ids` 和方向 `axis`（`x` 或 `y`）。`layer.align` 另需 `mode`（`start`、`center` 或 `end`）。例如把标题和图标一起水平居中，可以调用 `layer.align`，参数为 `{"ids":["标题ID","图标ID"],"axis":"x","mode":"center","target":"board"}`。将 ID 替换为实际图层 ID，并在 `run_command` 外层传入实时 `expectedRevision`。

| target | 对齐 | 等距分布 |
| --- | --- | --- |
| `objects` | 至少两个独立对象分别对齐到它们的共同外接框 | 保留首尾边缘，均分对象之间的净距 |
| `selection` | 全部对象一起移到所属画板有效选区的外接框 | 首尾贴选区边缘，中间净距相等 |
| `board` | 全部对象一起移到所属画板的边缘或中心 | 首尾贴画板边缘，中间净距相等 |

显式指定参照时，所有对象须在同一画板内。选中组及其子层只计一个对象，等距分布至少需要三个独立对象。省略 `target` 会沿用旧调用规则。选区支持加减、相交、反选、羽化和位图，MCP 单次选区扫描及源位图各限 1600 万像素。可以在一个 `batch` 中创建或修改选区再排版。失败时整批回滚，单独重复已完成的排版会返回 `changed: false` 并保留当前撤销记录。

## MCP 字体示例

- 本机字体用 `font.face` 传 `{source:'system',family:'Arial',fontWeight:700}`。如果云端目录也有同名字体，仍使用本机字体。
- 云字体用 `font.download` 传 `{family:'霞鹜文楷',fontWeight:500}`。下载后把结果中的 `font` 传给 `layer.create`、`layer.update`、`ppt.element.create` 或 `ppt.element.update`。也可传目录里的 `{id:'lxgw-wenkai-500'}` 下载，并用 `font.face` 取得字体属性。
- 已发布自定义字体用 `font.face` 传 `{projectId,jobId}`，将结果作为字体属性使用。

## GIF 调用示例

以下 ID 和 revision 必须替换为当前查询结果，不应直接照抄：

```json
{
  "command": "gif.create",
  "expectedRevision": "当前 revision",
  "args": {
    "requestId": "本次制作唯一 ID",
    "name": "演示动图",
    "frames": [{"assetId":"图片 A 的 ID","delay":100},{"assetId":"图片 B 的 ID","delay":200}],
    "width":512,
    "height":512,
    "loop":0
  }
}
```

完成后由 `task.result.result.assetId` 取得 GIF 素材；用已有 `layer.create` 加入画板，或 `canvas.create(type:'asset')` 加入画布。导出至 `filesRoot` 下相对路径，拒绝越界、符号链接逃逸与覆盖已有文件。

## 边界

- MCP 像素编辑仍限 1600 万像素；GIF 最多 240 帧、单边 4096，帧像素总量不超过 64 × 1024 × 1024。
- 导演台输出长边上限 2048、场景最多 200 个物体、模型共 100 万顶点。录制最长 60 秒、媒体上限 256 MiB。
- 本地组件必须已安装；API 生图/分析仍可能收费，保持既有模型配置与请求去重规则。
- 安装更新、更新源、组件安装、原生系统窗口、剪贴板和工程删除确认仍由用户操作。未开放 shell、脚本执行或任意文件读写。
- 这些是本轮源码和 Windows 隔离验收结果，不代表新版本已发布；Mac 原生及真实大工程仍需补验。

## 画板单位与矢量路径

- `artboard.create` 接受 `width`、`height`、`unit`（px/mm/cm/in）及 `ppi`。例如 `{"name":"请柬","width":14,"height":20,"unit":"cm","ppi":300}`。读取画板时 width/height 是像素，printSize 保存输入尺寸。`artboard.update` 单改 PPI 时保留已有物理宽高。
- `layer.create` 传 `kind:"shape"`、`properties.shape:"path"`。例如 `paths:[{closed:false,nodes:[{x:0,y:1,out:[0.2,0.1]},{x:1,y:0,in:[0.8,0.7]}]}]`。坐标与绝对控制点相对于图层宽高归一化，多轮廓使用奇偶填充。使用 `get_object` 读取，`layer.update` 修改外观或整条路径。`layer.pathAnchor` 按 id、contour、index、handle（anchor/in/out）、x、y 修改单点，索引从 0 起。
- `layer.pathInsertAnchor` 和 `layer.pathDeleteAnchor` 接受 `id`、`contour`、`index`。插入会对锚点之后的曲段做中点细分并返回新索引；闭合轮廓可细分末点到首点的曲段。删除后返回当前可用索引。每个轮廓至少保留两点，一个图层所有轮廓合计最多 12000 点。两项均可放入可撤销的文档批次。
- `image.vectorize` 接受图片图层 id、requestId 和可选的黑白阈值 threshold（1–254，默认 128）。使用 task.wait、task.result 取得新路径图层 id，原图保留。`layer.exportSvg` 接受路径或纯路径分组 id 与会话文件根目录内的 .svg 路径，沿用独占输出。
