# MCP 功能覆盖对照

当前源码目录为 179 条命令、26 个领域、7 个顶层工具；本轮补齐覆盖表列出的创作缺口，系统安装、更新、剪贴板等仍保留用户控制。命令数量不是功能完成率。最新验收与边界见 [MCP 发布前复核](mcp-readiness-review.md)，新增能力调用见 [MCP 全量创作命令](mcp-creative-commands.md)；以下分节保留历史验收口径。

## 字体显式发布

字体工作台顶部新增发布/更新发布。无当前编译结果时自动编译再发布；已完成结果直接发布。仅已发布字体进入选择列表，预览或字形修改不替换已发布版本。发布按fontRevision检查、requestId去重、核对当前源版本和TTF摘要；失败保持旧发布。已有文字保留内容寻址资源版本，更新发布只影响后续选择。MCP新增font.publish，共135条命令，字体22条。

调用流程：font.build(mode:draft) → task.wait → font.project.get → font.publish({projectId,fontRevision,requestId,jobId}) → font.library → font.face → layer.update。draft编译允许部分字符；发布到图构不代表已审核字形身份或风格，不安装系统字体、不上传。仅当前已发布jobId可新取得face，已有文档继续加载固化资源。

## 字体搜索与实际应用

font.library 列出 Windows 系统字体（family/name/aliases）和图构字体项目（ready/jobId）；font.face({projectId,jobId}) 将已完成的TTF校验并缓存到受控资源目录，返回 {fontFamily,fontResource}。把结果传给 layer.update.patch 或 layer.create.properties 即可使用。字体无需安装到操作系统，保存重开与画板导出均加载相同资源。fontResource=null 可清除，直接修改 fontFamily 也会清除旧自定义引用。未生成、校验失败和越界路径拒绝。命令不会执行字体编译或付费请求。

前端使用现有 Ant Design Select 样式、分组与虚拟列表；API 对照 [官方 Select 文档](https://ant.design/components/select/)。

验证：58项相关Node、21项最终包字体桌面/SDK与96项原MCP回归通过；详见 app/test-results/font-picker。

## 启动重连与高频编辑补齐

- 普通预览和 MCP 启动入口均传入 `--mcp-enable`。显式启用后，数据目录记录 `mcp-enabled.json`；后续直接启动同一数据目录的应用也恢复 MCP。未启用的全新独立数据目录仍不默认开放。
- 每次 MCP 调用重新读取当前会话描述。读取请求遇到启动窗口期可在3秒内重新连接；写操作、生图及任务重试不自动重发，避免不确定结果造成重复写入或扣费。会话仍只绑定127.0.0.1并校验随机凭证。
- `image.fillSelection({id,mode:"fill"|"clear",color})`：编辑图片原始像素空间中与画板选区对应的部分，保留蒙版与原素材；填色必须明确颜色。
- `layer.replaceImage({id,assetId})`：清除该图层旧bitmap，替换素材，保留显示框尺寸、位置、旋转、蒙版、层级及特效。新图适配原显示框；这与界面按原图比例替换的策略不同，调用者需明确所需比例。
- `layer.merge({ids})`：同一画板内相邻顶层普通混合图层/分组合并；只给一个id即栅格化。返回新id，单次撤销恢复原可编辑对象。拒绝锁定后代、跨画板、不相邻、外部剪贴/蒙版依赖及未裁切画板；原图/蒙版与输出受1600万像素预算约束。
- `preview({artboardId,id,mode:"overlay"|"original"})`：分别查看红色蒙版叠加及忽略指定层蒙版的合成结果；不修改文档、蒙版开关和撤销历史。需指定同画板内已有蒙版的图层。

验证：37项Node检查、27项最终包新增SDK/桌面检查、96项最终包原有MCP回归通过，零渲染错误；8项包内摘要一致。同一个stdio客户端跨窗口关闭、无参数重启仍可读取新会话。当前用户旧窗口仅恢复连接，未重启或修改工程。

像素检查：选区填色/清除与蒙版预览按区域取样；单层栅格化逐像素一致；含半透明层合并最大RGB偏差1/255、Alpha一致，来自PNG的8位透明度取整，不宣称逐字节相同。所有新增写操作均验撤销/重做、失败不改文档和保存重开。

本机Codex仅更新图构MCP条目的版本路径，配置已备份。新桥接程序需要客户端重新加载配置；应用重启时旧stdio客户端仍按稳定会话路径重新连接。配置字段依据[官方MCP文档](https://learn.chatgpt.com/docs/extend/mcp?surface=cli)。

证据：`app/test-results/reconnect-editing/packaged.json`、`package-integrity.json` 与 `app/test-results/mcp-editing-regression/packaged.json`。仍待自由变换/精细修图、无窗口运行、Mac与小时级大工程压力；不是全功能完成。

## 审计范围与依据

- 实际项目为 `app/` 独立桌面版；历史 `web/`、供应商模型内部能力不计入桌面覆盖率。
- 逐一登记 `app/desktop-main.cjs` 的 **59 个业务 IPC 入口**，归为 16 组；另外对照 14 组主要前端编辑动作。原生媒体协议不是业务命令。
- 可机读清单：[mcp-coverage.json](mcp-coverage.json)。测试要求每个业务入口恰好登记一次，清单引用的 MCP 命令和源码必须存在。增加 IPC 后不更新清单会使检查失败。
- 前端动作对照是源码人工审计；这项自动检查不证明所有按钮、参数组合或平台行为已验收，不据此计算百分比。
- “已覆盖”表示提供了相应业务入口或等价调用路径；不表示每个真实模型、所有格式和参数组合都已测过。

## 本轮直接补齐

| 能力 | 新命令 | 行为 |
|---|---|---|
| 供应商 | `models.provider.create/update/delete` | 一个供应商只允许一个 URL；更改地址使所属 Key 模型及受影响用途失效 |
| 多 Key | `models.key.create/update/delete` | 独立命名和模型目录；密钥仅写入加密存储；修改 Key 只清空自己的目录及用途 |
| 测试与获取模型 | `models.test`、`models.fetch` | 使用指定已保存 Key；不生图，获取列表不自动保存、不猜测用途 |
| 模型和默认用途 | `models.set`、`models.assign` | 明确标注模型用途，分别选择图片、分析、文本、视频和音频默认项；可清空用途 |
| 素材 | `asset.details`、`asset.delete` | 查看真实生成提示词和来源；删除引用中的素材会整批拒绝，无引用移除可撤销，不删除磁盘原文件 |
| 任务重试 | `task.retry` | 复用工作流、本地图像、云处理原快照；拒绝其他工程的任务；新的 requestId 表示新的重试 |
| 云端批量 | `cloud.batch`、`cloud.cancelBatch` | 最多 64 张，返回批次和任务 ID；部分提交保留已提交回执，重复请求不再次提交 |
| 类别拆分 | `semantic.analyze/read/generate` | 识别类别、读取方案，允许修改方案后按类别拆分；返回各任务 ID |
| 多角度 | `generation.angle` | 调用原多角度服务和来源绑定检查，保存真实镜头提示词和来源关系 |
| 分析审阅 | `analysis.review` | 保存改写后的模块文本、启用及全局设置；`analysis.apply {useReview:true}` 应用保存的审阅 |

共新增 20 条。现有 `canvas.update` 另外补齐输入职责、镜头要求、不拼上游文本、首尾帧、视频声音/水印/扩展参数、音频指令和文本结果编辑。

## 配置调用顺序

1. `get_state` 取得当前文档 revision；`models.status` 取得连接配置的 revision。
2. `models.provider.create` 添加供应商名称与唯一 URL。
3. `models.key.create` 为同供应商添加一个或多个 Key；已有 Key 可留在界面录入，AI 只使用它的 ID。
4. 对每个 Key 分别调用 `models.test`、`models.fetch`。
5. `models.set` 保存确认过的模型及用途，再用 `models.assign` 指定各用途默认模型。

配置操作还需 `settingsRevision`，值来自 `models.status.revision`。修改立即持久化，返回新的 `settingsRevision`，不进入工程撤销栈。版本过期拒绝写入；探测期间配置变化则丢弃结果。修改成功通知既有界面更新；已打开但尚未保存的旧配置草稿仍受原配置版本检查保护。

返回值不包含 API Key，Key 也不进入 MCP 请求去重日志或工程文档。若通过 MCP 的 `apiKey` 参数写入，该值会经过调用方客户端，客户端自身是否保存工具参数不由图构控制；界面录入后仅按 ID 操作可避免在 AI 对话中传入密钥。不会修改客户端全局配置。

## 平台对照与剩余缺口

| 区域 | 当前覆盖 | 仍缺少或受限 |
|---|---|---|
| 工程 | 列表、新建、打开、保存、改名、未保存保护 | 旧工程和历史画布迁入仍需界面 |
| 提示词 | 模块增删改、全局设置、同步、放入画布 | 单项引用的本地覆盖与冲突保留/替换流程未完整接入 |
| 配方 | 增删改、模块选择、输出、生成 | 参考图与职责排序、局部绑定重置未接入 |
| 无限画布 | 创建、编辑、连接、删除、组合、整理、视口、搜索 | 节点复制、尺寸调整、选择某个生成结果作为下游引用未接入 |
| 生成台 | 图片/文本/视频/音频参数与任务、进度、取消、重试、多角度 | 各供应商协议能力仍需真实接口验收 |
| 素材 | 导入、导出、预览、名称、来源详情、安全移除 | 来源/比例/像素筛选排序；更丰富的素材筛选与排序 |
| 模型连接 | 供应商、唯一 URL、多 Key、模型拉取和用途分配 | 不读取私钥；第三方模型用途由调用者明确选择 |
| 本地工具 | 状态、图像处理、抠图/超分、任务重试 | 组件安装、安装重试、运行目录/执行提供方配置仍需界面 |
| 云端工具 | 单张、批量、审阅、原图保留、合成、重试、类别拆分 | 真实服务长任务、计费和部分失败需供应商实测 |
| 多画板 | 创建、复制、尺寸/背景、位置、删除、PNG 导出 | 导出进度和中途取消；MCP 整板导出限 1600 万像素 |
| 图层 | 基础属性、层级、组合、对齐、分布、锁定、调整和特效 | 裁切、透视/倾斜/自由变换、剪贴与外部蒙版来源、直线形状、完整混合模式 |
| 选区 | 矩形、椭圆、自由多边形、加减交、反选、固化、AI 主体 | 魔棒、颜色范围、扩缩/羽化/边缘优化；矩形与椭圆加减交目前需转多边形 |
| 蒙版 | 添加、删除、启停、反相、浓度、羽化、填充、载入选区、黑白预览 | 解除关联后的独立变换 |
| 绘画和修图 | 图片/蒙版笔画、橡皮效果、预算检查 | 新建空白绘画层、内容识别填充、仿制/修复/模糊/涂抹/液化、压感和平滑参数 |
| 排版辅助 | 对齐、分布、画板定位 | 网格、参考线、吸附及排版配置；标尺与尺寸提示本身属于界面反馈 |
| 3D 建模 | 独立 stdio 客户端发现 modeling 命令，用含 def 的模型验证 inspect、check 试改、edit 分组与移动、撤销重做、保存重开和 GLB 层级。分组步骤示例：`{"op":"group","part":"Gem","group":"服饰/胸针"}`，空字符串解除。容量见 get_state.limits.modeling 和 inspect/check/render 的 usage。 | 模板缩略图、中文部件搜索、折叠、批量分组表单、仅看此部件、放大视口、地面开关和定位指令为编辑器交互。MCP 按 ID 传 steps（最多 40 步），render 的 part 可单独出图。局部编辑支持单行 def、唯一命名赋值和以竖线开头的续行，分组使用表达式末尾的 group("路径")。 |
| 3D 建模步骤 | 独立客户端从 modeling.edit 发现 stage 与 copyEdit；从 modeling.inspect 的 parts[].stages 取 index，action 用 replace（单步 expression）、toggle、move（目标 to）、remove。实测停用挖槽、保存重开、核对体积与实例数。 | 原形 index=0 只能替换。视口拖点、步骤的临时预览与还原、UV 布局图和法线着色开关仅在界面。客户端可用 modeling.check 试改，按 modeling.spec 提供曲线、选区和 unwrap 表达式。 |
| 3D 原生测量与实例 | modeling.check 的 measure 指定 part，传 {z:0} 取 measurement.loops / area / perimeter 或 {target:"b"} 读取 status / distance（距离单位 mm）。modeling.edit 的 instance 指定原件 part 和 1–100 组 positions，选传 rotations、scale。copyEdit 用原件 part 和 inspect 的 copies 下标（从 0 开始），replace 传 xyz、rotation、size，detach 指定独立部件 target，remove 删除单件。已测单独变换及解除关联。 | 视口点选、截面描边与最近点标线为界面操作。实例共用原件，独立雕刻前先 detach。逐件修改适用于能识别坐标与变换的实例组。 |
| 3D 网格与捏形 | 独立客户端发现 modeling.edit 的 segments 和 bounds；用 modeling.check 试算 vertex（xyz、delta）、edge（xyz、end、delta 或 bevel；segments 为 1 斜切、2–32 圆角），可选 bounds: [min,max]，按原包围盒比例定位。点和边支持 extra: [[xyz],…] 或 [[xyz,end],…]。验证三棱同倒角、modeling.import 的 scene:true 拆分 GLB。face 传 xyz、normal、inset、depth；已测双孔面留边体积、单边 8 段圆角和挖槽保存重开。已测同部件平面留边槽（inset > 0、depth < 0）：modeling.check 对偏心暗腔上方 2 mm 薄壁拒绝挖 3 mm，允许 1 mm，原模型不变。sculpt 的 grab 用 delta，可选 mirrorX，位移乘力度不超过半径一半，不能带 trail。 | 槽底余厚指示、预亮、整毫米吸附、方向轴、视口重选、取消预览与五官控制点仅在界面。客户端用 stage 的 replace 回改原步骤，用 modeling.character 的 values 调整五官。环选手势仅在界面。多棱圆角适用于完整凸棱，单边可裁切凸体四路端点，窄颈留边可分槽，内孔交叠仍有限制。 |
| 3D 建模外观 | 独立客户端通过 modeling.presets 发现三股发辫和 finishes 材质，使用 modeling.preview 的 light 参数对照 soft 与 rim 保存版 PNG，另支持 even。材质参数与 color 传入 modeling.edit 的 material 步骤。 | 自由视角、当前草稿灯光和调参时的即时反馈留在界面；灯光不写入 GLB。modeling.render 和 PNG 导出使用原生固定视角。 |
| 3D 有机造型 | 独立客户端从 modeling.edit 发现步骤；modeling.check 试算 conform（target、thickness，保留目标）和 lattice（corners 为 8 个绝对毫米坐标，XYZ 顺序 000、100、010、110、001、101、011、111）；modeling.edit 验证 fuse（target、可选 voxel，0 自动）失败不落盘、成功移除目标。通过 modeling.presets 读取花芽人偶，调整 arm 后预览并导出 GLB。 | 界面提供顶面、底面和单角偏移。贴合只截取与目标外壳相交的部分，不会自动吸附远处部件；调整目标形状后如需更新贴面须重新应用。 |
| 3D 人物与雕刻 | 独立客户端从 16 个建模命令发现 modeling.character。空节点传 template: florist / doll / figure；landmarks 按画面从左到右给出双眼、左右脸颊、嘴角、下巴共 7 对像素坐标。已实测 figure、landmarks、正面肩髋腕踝八点 bodyMarks 与 values。inspect.handles 返回 limbs 和 locks；ik0 至 ik3 与 lock0 至 lock12 的 XYZ 参数可独立修改。已有角色传 pose、values 或花芽人偶 hand: {x,z}。modeling.check/edit 可先传 densify 加密部件；sculpt 传 part、xyz、radius、brush（inflate / smooth / flatten）、strength（0–1，不含 0；inflate 可为负）。trail 从 xyz 追加 1–127 个三维坐标，facing 为非零方向、只改朝向它的同部件可见点，可传 refine 做笔迹细分，非抓取可传 pressure 逐点力度，含起点；省略时双面。独立客户端验证笔迹试算、写入、保存重开和两次 GLB 字节一致。modeling.preview 支持 portrait、size 256–2048、reference 会话图片对照。完整角色通过 modeling.export 传 format: glb 或 blend、rig: true 导出蒙皮骨骼。 | 笔刷圈、Esc 取消、视口拾取、拖动角点与右手、主动调用视觉供应商分析两张图仅在界面。外部 Agent 通过对照图自行判断，再传 values 调整。姿态为静态；云杉为连续蒙皮，导入人形可选 A 姿估算，非任意姿态自动绑定。本机识别与鼠标标点为界面交互。 |
| 3D 重拓扑与分组 | 独立客户端验证 modeling.retopology（part、quadFaces 200–30000）替换已拆件的封闭网格、modeling.import 的 scene:true 保留命名父组、modeling.export 的 rig:true 导出 BLEND。 | QuadriFlow 和 BLEND 需要本机 Blender 4.3+。替换后为三角面，保留四边面用 modeling.export 的 format: blend、part、quadFaces。导入变换已烘焙。 |
| 3D 网格导入 | `modeling.import` 接收 GLB、OBJ、STL，可用 `scene:true` 拆分 GLB。独立客户端检查命令发现、拒绝未声明的参数、普通导入和导出。 | 图片不作为网格输入。人物参考图标点用于调整模板比例和姿势。 |
| 3D 导演台 | 物体、角色、机位、灯光、关键帧、模型导入、预览与截图 | 视频录制/取消、4/12 方位单次批量截图；MCP 预览上限 2048 长边 |
| 系统交互 | 工作区切换、撤销重做、自动脏状态 | 剪贴板、窗口关闭/最大化、输入框全选保留界面行为，不以任意系统控制替代业务命令 |
| 运行方式 | Windows 当前桌面会话、stdio、本地会话鉴权 | 独立无窗口服务、Mac 实机、用户常用 AI 客户端未充分验收 |

## 后续补齐顺序

1. 继续补齐裁切、透视/倾斜/自由变换与解除关联蒙版的独立变换。
2. 精细编辑：魔棒/颜色范围、选区边缘调整、仿制/修复等笔刷、参考线；配方绑定与节点操作剩余项。
3. 导演台视频与批量机位；本地运行组件管理和历史迁入。
4. 常用 AI 客户端、多客户端长时间运行、大型工程、复杂模型和真实供应商验证；独立无窗口运行单独评估。

这些是明确待办，不计作本轮已完成，也不承诺已与 FigCraft 全部能力等价。

## 验收与质量判断

证据目录：`app/test-results/coverage-mcp/`。273 项逻辑检查、源码和 Windows 包各 96 项真实 SDK 检查通过，零渲染错误、零依赖审计漏洞；21 个包内文件逐项一致，25 个用户工程及连接文件交付前后哈希一致。测试使用隔离工程和本地模拟供应商，没有使用真实 Key 或付费额度。入口更新至 `release/coverage-mcp`，当前用户窗口未重启。

| 维度 | 本轮自评 /10 | 依据与未达 9.5 的改进点 |
|---|---|---|
| 功能 | 9.4 | 新入口通过真实 SDK 链路；剩余编辑功能及真实供应商仍需补齐/验收 |
| 代码 | 9.4 | 复用服务与配置规则、覆盖入口检查；仍需随机组合和更长并发测试 |
| UI | 9.5 | 复用现有模型界面，配置事件、显示和截图检查通过 |
| UX | 9.4 | 独立配置版本、明确用途、部分提交回执；常用 AI 客户端接入体验未实测 |
| 性能 | 9.4 | 精简发现、连续 24 次 3D 快照和 100 节点批量通过；小时级大工程压力仍待 |
| 安全 | 9.5 | Key 不回传、不入去重日志，配置/工程归属/路径检查通过；客户端工具参数留存不属本应用控制范围 |
| 美术 | N/A | 未增加视觉素材或改变设计 |

整体 9.4/10，可交付；分数只评价本轮交付，不表示全平台功能覆盖率。
