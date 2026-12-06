# 人像美颜、面部美型与全身美体技术设计方案

本文档定义七巧·Tangram Studio 图层编辑器与剪辑工作室共享的人像美颜、面部美型、全身美体及轻妆容方案，涵盖架构边界、参数矩阵、核心算法、GPU 渲染管线、模型与性能策略以及 MCP 协议扩展。

---

## 1. 架构现状与双端共享边界

| 端 | 宿主渲染后端 | 运行时模型来源 | 数据持久化与协议 |
| --- | --- | --- | --- |
| **七巧主程序（图片/图层编辑区）** | WebGL（与 `composite.js` 合成管线集成） | 复用安装包内置剪辑包中的离线 MediaPipe Vision WASM、`face_landmarker.task` 与 `pose_landmarker_lite.task`（按需解包至工作区 `beauty-runtime`） | 图层非破坏式 `layer.beauty` 字段；支持 `layer.beauty` 与 `layer.update` MCP 命令及批次撤销 |
| **剪辑工作室（视频/图片/合成片段）** | WebGPU（WGSL 多 Pass 管线） | 组件内置 `beauty/` 目录同款模型与运行时，叠加连续帧 One-Euro Filter 防抖 | 片段 `beauty` 特效参数；兼容并扩展 `cut.timeline.edit` 的 `beauty.set` |

核心参数校验、预设展开、多人权重计算、478 点五官/33 点全身控制点推导、One-Euro 时序防抖及 2D UV 位移场编译统一封装为纯 JavaScript 共享核心（`app/core/beauty.cjs`），双端共用同一套数学与参数定义。

---

## 2. 完整功能矩阵与参数规格

除预设外，单向参数范围为 `0..100`，双向参数范围为 `-100..100`；全局 `intensity`（`0..150`，默认 `100`）按比例缩放全部激活项。

### 2.1 一键预设

| 预设标识 | 名称 | 定位与默认组合 |
| --- | --- | --- |
| `none` | 自定义 / 原片 | 不主动覆盖单项滑杆；重置时全部归零 |
| `natural` | 自然原肤 | 磨皮 35、肤质保留 70、美白提亮 12、淡化黑眼圈 25、亮眼 15、瘦脸 12 |
| `radiant` | 通透上镜 | 磨皮 50、肤质保留 55、美白提亮 25、自然红润 15、淡化黑眼圈 40、淡化法令纹 30、立体修容 20、瘦脸 22、大眼 15、瘦鼻 12 |
| `sculpt` | 轻瘦塑形 | 在「自然原肤」基础上叠加：一键瘦身 25、长腿 20、瘦腰 25、小头 12 |

### 2.2 四大精调分组

| 分组 | 参数键 | 中文名 | 范围 | 默认值 | 依赖模型 |
| --- | --- | --- | --- | --- | --- |
| **美肤** | `smooth` | 磨皮 | 0..100 | 0 | Face |
| | `skinTexture` | 肤质保留 | 0..100 | 65 | Face |
| | `brighten` | 美白提亮 | 0..100 | 0 | Face (+Pose) |
| | `skinTone` | 肤色冷暖 | -100..100 | 0 | Face (+Pose) |
| | `rosy` | 自然红润 | 0..100 | 0 | Face |
| | `darkCircle` | 淡化黑眼圈 | 0..100 | 0 | Face |
| | `nasolabial` | 淡化法令纹 | 0..100 | 0 | Face |
| | `brightEye` | 亮眼 | 0..100 | 0 | Face (Iris) |
| | `whitenTeeth` | 牙齿美白 | 0..100 | 0 | Face (Blendshape) |
| | `contour` | 立体修容 | 0..100 | 0 | Face |
| **美型** | `slimFace` | 瘦脸 | 0..100 | 0 | Face |
| | `cheekbone` | 瘦颧骨 | 0..100 | 0 | Face |
| | `chinLength` | 下巴长短 | -100..100 | 0 | Face |
| | `chinShape` | 下巴收尖 | 0..100 | 0 | Face |
| | `forehead` | 额头 / 发际线 | -100..100 | 0 | Face |
| | `smallHead` | 小头 | 0..100 | 0 | Face (+Pose) |
| | `enlargeEye` | 大眼 | 0..100 | 0 | Face (Iris) |
| | `eyeDistance` | 眼距 | -100..100 | 0 | Face |
| | `slimNose` | 瘦鼻 | 0..100 | 0 | Face |
| | `mouthSize` | 嘴型大小 | -100..100 | 0 | Face |
| | `smile` | 微笑 | 0..100 | 0 | Face |
| **美体** | `slimBody` | 一键瘦身 | 0..100 | 0 | Pose |
| | `longLegs` | 长腿 / 增高 | 0..100 | 0 | Pose |
| | `slimWaist` | 瘦腰 | 0..100 | 0 | Pose |
| | `slimThigh` | 瘦大腿 | 0..100 | 0 | Pose |
| | `slimCalf` | 瘦小腿 | 0..100 | 0 | Pose |
| | `slimArm` | 瘦手臂 | 0..100 | 0 | Pose |
| | `shoulder` | 直角肩 / 瘦肩 | -100..100 | 0 | Pose |
| | `protectBackground` | 背景直线保护 | boolean | true | Pose |
| | `inpaintBackground` | 无痕修补瘦身背景（图片图层） | boolean | false | Pose / Multiclass |
| **轻妆** | `lipstick` | 自然口红 | 0..100 | 0 | Face |
| | `lipstickColor` | 口红色号 | Hex | `#c95863` | Face |
| | `blush` | 自然腮红 | 0..100 | 0 | Face |
| | `blushColor` | 腮红色号 | Hex | `#e07a7a` | Face |
| | `eyebrow` | 眉毛加深 | 0..100 | 0 | Face |

支持可选 `targets` 数组对画面中从左至右排序的多个人物（最多 4 人）独立设置 `enabled` 与 `intensity`（`0..150`）。

---

## 3. 核心算法与渲染管线

```mermaid
flowchart LR
    A["输入图像 / 视频帧"] --> B["Worker 降采样推理<br/>Face 478点 + Iris + Blendshape<br/>Pose 33点 + 分割掩码"]
    B --> C["置信度与防抖<br/>侧脸/遮挡平滑衰减 + One-Euro 滤波"]
    C --> D["几何与遮罩编译<br/>128×128 16-bit UV 位移贴图<br/>+ 双 RGBA8 语义遮罩"]
    D --> E["GPU Pass 1<br/>位移场逆向重采样"]
    E --> F["GPU Pass 2<br/>水平可分离保边双边滤波"]
    F --> G["GPU Pass 3<br/>垂直滤波 + 高低频纹理回填<br/>+ 黑眼圈/法令纹 + 肤色/修容/轻妆"]
    G --> H["非破坏式合成输出"]
```

### 3.1 统一 2D UV 位移贴图（替代固定 Handle 槽位）

所有美型与美体形变统一在网格上叠加为逆向采样偏移 `(du, dv)`，并经 Jacobian 安全钳制与 3×3 平滑后编码为 `RGBA8` 双字节 16-bit 定点纹理（无需依赖浮点纹理线性过滤扩展，跨平台 GPU 100% 兼容）：

1. **方向推拉（Push）**：用于瘦脸、瘦颧骨、下巴长短/收尖、额头、眼距、瘦鼻、微笑、瘦腰（上/中/下三段）、瘦大腿、瘦小腿、瘦手臂、直角肩。
2. **径向缩放（Radial Scale）**：用于大眼（以左右虹膜 468/473 为中心）、嘴型缩放、小头（以头颅质心为中心径向收缩并向颈肩平滑衰减）。
3. **纵向分段拉伸（Vertical Band Stretch）**：用于长腿/增高，在胯线至踝线区间采用单调 Hermite 平滑曲线重映射纵向采样坐标，保持头部与脚部比例不变。

### 3.2 双 Pass 保边磨皮与肤质回填

- **Pass 2 & Pass 3**：采用水平 + 垂直两趟可分离保边双边滤波提取低频净肤层，计算复杂度由 `O(r^2)` 降至 `O(2r)`。
- **高频纹理回填**：按 `skinTexture` 参数将受控幅度的局部高频细节叠回净肤层，消除斑点暗沉的同时保留自然皮肤质感，避免塑料假面感。
- **分区语义遮罩**：
  - 面部遮罩结合额头发际线自适应色度追踪，镂空眼、唇及深色眉丝；
  - 颈部与裸露身体皮肤结合姿态分割掩码与肤色色度概率联合加权，使美白与冷暖调色自然延伸至颈肩手臂；
  - 下眼睑弧带与鼻翼–嘴角窄带单独编码至瑕疵通道，用于针对性淡化黑眼圈与法令纹；
  - 牙齿美白结合 `jawOpen` Blendshape 与内唇轮廓，闭口状态零误伤；口红保留原始唇纹高光与明度层次。

### 3.3 防穿帮保护策略

- **大侧脸与遮挡衰减**：依据面部 3D 变换矩阵偏航角与姿态关键点 `visibility` 自动连续降权，遮挡侧手臂靠近腰侧时自动衰减对应侧腰部形变。
- **多人同屏保护**：放开单人限制，最多支持 4 人同时美颜与美体；相邻人物包围盒靠近时自动收敛内侧衰减半径，防止互相拉扯。
- **背景直线保护与前景分离无痕修补**：
  - 视频与图片通用：在人体轮廓外侧采样背景强边缘梯度，存在明显连续直线（如门框、墙角、栏杆）时自动收紧外侧形变衰减半径。
  - 图片图层高精度模式（`inpaintBackground: true`）：拖动滑杆期间走实时 WebGL 预览，松手静止与导出画板时自动分离人像前景，对瘦身向内收缩后新露出的背景窄条调用后台 `content-fill-worker.js`（仅从外侧干净背景取样纹理）修补背景，再叠回变形美颜后的前景，保持门框与墙砖笔直。
- **可选增强分割与姿态模型**：两端 Worker 自动探测可选的 `selfie_multiclass_256x256.tflite`（6 类语义分割，精准抠除刘海发丝并提取身体裸露皮肤）与 `pose_landmarker_full.task`（主程序置于 `workspace/beauty-models/` 或 `TUGOU_BEAUTY_MODELS_DIR`）；未放置时自动回退内置模型，保持离线零阻塞。

---

## 4. MCP 协议与非破坏式工作流

- **主程序图层编辑**：新增可撤销文档命令 `layer.beauty`（支持传入 `preset`、局部参数或 `reset: true` 清除），同时在 `layer.create` / `layer.update` 的属性中支持 `beauty`。所有美颜参数作为图片图层元数据保存，随时可改、可关、可撤销，导出画板、审稿拼图及合并图层共用同一 `Compositor` 渲染管线。
- **剪辑工作室联动**：保持 `cut.timeline.edit` 中 `beauty.set` 既有字段（`enabled`、`smooth`、`brighten`、`slimFace`、`slimWaist`）100% 向后兼容，后续升级剪辑包时直接复用同一参数结构扩展。
