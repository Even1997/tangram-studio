# 云杉人物底模的来源

`figure.json.gz` 数据来自 [MakeHuman Community HM08](https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data)，上游标注为 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)。署名信息：Data Collection AB、Joel Palmius、Jonas Hauquier，早期形变由 Manuel Bastioni 创作。本包只使用数据。

- 3dobjs/base.obj：仅保留 body 的 13,380 个顶点与 13,378 个四边面，原始坐标以分米为单位，Y 轴向上。
- targets：两组成年基础体型（asian-female-young 与 caucasian-female-young 各半）；universal-female-young 的体重和肌肉、head-round/square、下巴高度和宽度、眼距、嘴宽、鼻梁与鼻宽。expression/units/caucasian 的左右闭眼、张嘴、微笑位移经过局部平滑，眼角衰减。足部局部平滑。
- rigs/default.mhskel 和 default_weights.mhw：关节取辅助点均值，合并小骨为 21 关节，每个身体顶点最多四个权重。辅助人体网格不随包分发。

材质分区、眼球、发型由七巧生成。原始人体数据不从网络动态加载。
