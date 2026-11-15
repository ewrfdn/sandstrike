# SANDSTRIKE 地图配置（`src/config/maps/`）

本目录是关卡格式的唯一数据源：**一张地图 = 一个文件夹**，里面是一个清单（`map.json`）加若干可组合的
JSON 部件（terrain / environment / architecture / props / dressing / spawns / placements / edits）。游戏启动时由
`src/world/data/` 的加载器按 `map.json.format` 分派适配器，把 JSON 规范化成世界构建器消费的
`ctx.data`（旧的 `buildWorldData()` 返回值 + 新增的 terrain/environment/dressing）。

- 地图列表 / 默认地图：`index.js`（`MAP_SOURCES`、`DEFAULT_MAP_ID`）
- 加载与校验：`src/world/data/index.js`（`loadMap(id)`、`listMaps()`、`validateMapData()`）
- 格式适配器：`src/world/data/formats/v1.js`（`sandstrike/map@1`）
- 碰撞/出生点/警告推导：`src/world/data/collision.js`
- 可编辑对象注册表（地图编辑器 v2 / v2.1）：`src/world/data/editable.js`（类别/能力/覆盖层应用 + Y 抬升计划）

现有地图：

| id | 名称 | 说明 |
| --- | --- | --- |
| `outpost-07` | OUTPOST 07 / 沙暴前哨第七区 | 默认地图。完整沙暴前哨关卡（A/B 点、中门、A 大道、B 隧道、庭院、井），格式 `sandstrike/map@1`。 |
| `test-range` | TRAINING RANGE / 训练靶场第九区 | 第二张地图示例：44×44m 封闭靶场，复用同一套构建器与模型资产，用来验证"一张地图一个文件夹 + 独立 JSON 组合"的多地图能力，也是新地图的参考模板。 |
| `island-01` | ATOLL 09 / 碧潮环礁·第九区 | 热带海岛关卡（格式 `sandstrike/map@2`）：四面环水的封闭小岛，可玩陆地约 2× 沙漠图面积，雨林 + 草村 + 遗迹 + 海岸；15 波、每 5 波 Boss。设计/施工契约见根目录 `ISLAND_MAP_SPEC.md`。 |

运行时可用 `?map=<id>` 选择地图；未知 id 会打警告并回落到 `DEFAULT_MAP_ID`。

```
src/config/maps/
  index.js                # 注册表：静态 import 每张地图的 JSON + DEFAULT_MAP_ID
  README.md               # 本文件
  outpost-07/
    map.json              # 清单：format/id/name/bounds/playerSpawn/parts
    terrain.json          # 地面/石板/沙丘/远山/天际线/远景雾面
    environment.json      # 天空/太阳/雾/背景/灯光/环境反射/氛围
    architecture.json     # 建筑布局 + 显式结构碰撞体
    props.json            # 道具/英雄道具布局 + 显式道具碰撞体
    dressing.json         # 贴花/海报/灯笼/点光/烟雾/横幅请求
    spawns.json           # 玩家/敌人出生候选、地标、解析参数
    placements.json       # 地图编辑器布置（visual-only；由 dev tools 地图编辑器写回）
    edits.json            # 地图编辑器覆盖层：原有对象的移动/旋转/缩放/删除/复制（不改原 JSON）
  test-range/             # 第二张地图（同样的 9 个 JSON 部件，内容独立）
  island-01/              # 第三张地图：ATOLL 09 热带海岛（format sandstrike/map@2）
    map.json              # 清单：format/id/name/bounds/playerSpawn/parts
    terrain.json          # 岛形/沙滩/海底/环礁岩脊/海水
    environment.json      # 清晨天空/光照/雾/氛围
    architecture.json     # 村庄/遗迹/海岸结构摆放
    props.json            # 植被摆放 + 复用道具
    dressing.json         # 氛围覆盖
    spawns.json           # 玩家出生/敌人候选/地标/解析参数
    placements.json       # 地图编辑器布置（visual-only；由 dev tools 地图编辑器写回）
    edits.json            # 地图编辑器覆盖层：原有对象的移动/旋转/缩放/删除/复制（不改原 JSON）
```

## 通用约定

- 文件必须是 **UTF-8 无 BOM** 的 JSON；不要留注释、尾逗号。
- `map.json.id` **必须等于文件夹名**，加载器会校验不一致并报错。
- `format` 决定用哪个适配器：`"sandstrike/map@1"`（前哨/训练场）或 `"sandstrike/map@2"`（热带海岛）。
  新增格式时同时新增 `src/world/data/formats/<name>.js` 并在 `src/world/data/index.js` 的 `ADAPTERS` 里注册。
- 长度单位是米；坐标系与游戏一致（地面 y=0，出生点在南侧 +Z，北侧 -Z，东 +X，西 -X）。
- **颜色约定**：
  - 需要 `THREE.Color#setRGB` 的线性值 → `[r, g, b]` 数组（可大于 1，表示 HDR）；
  - 需要十六进制颜色的地方 → `"#rrggbb"` 字符串。
  - 数据层不 import three，原样透传给消费方，不做色彩空间转换。
- **区间数组统一 `[min, max]` 语义**，对应旧代码 `min + rng * (max - min)`。
- 数组/对象的顺序在部分位置有语义（见 dressing / arches 说明），改动前先读对应小节。
- 大多数字段都有缺省值，且**缺省值等于 `outpost-07` 的旧数值**（见
  `src/world/data/formats/v1.js` 的 `TERRAIN_DEFAULTS` / `ENVIRONMENT_DEFAULTS` /
  `DRESSING_DEFAULTS` / `SPAWN_RESOLVE_DEFAULTS`），新地图只需覆盖想改的字段。

## 各文件职责与字段参考

### `map.json` — 清单

```json
{
  "format": "sandstrike/map@1",
  "id": "outpost-07",
  "name": "OUTPOST 07",
  "subtitle": "沙暴前哨 · 第七区",
  "description": "一句话关卡简介（loading / 文档用）",
  "bounds": { "minX": -33, "maxX": 33, "minZ": -33, "maxZ": 33 },
  "playerSpawn": { "x": 0, "y": 0, "z": 26, "yaw": 0 },
  "parts": { "terrain": "terrain.json", "environment": "environment.json",
             "architecture": "architecture.json", "props": "props.json",
             "dressing": "dressing.json", "spawns": "spawns.json",
             "placements": "placements.json", "edits": "edits.json" }
}
```

| 字段 | 说明 |
| --- | --- |
| `format` | 格式 id，分派适配器用；缺省 `sandstrike/map@1` |
| `id` | 地图 id，必须等于文件夹名（`?map=<id>` 用它） |
| `name` / `subtitle` / `description` | 展示用文案（菜单/加载界面/文档） |
| `bounds` | 地图逻辑边界（`world.mapBounds`） |
| `playerSpawn` | 玩家出生点（`x,y,z` + `yaw` 弧度） |
| `parts` | 部件文件名清单（文档性引用；实际 import 在 `index.js`）。`placements` / `edits` 是地图编辑器部件，见下 |

### `terrain.json` — 地形

```json
{
  "ground":  { "size": 69.5, "segments": 40, "uvTile": 2.7,
               "color": { "base": 0.82, "spread": 0.32, "min": 0.55, "max": 1.08,
                          "warmth": { "gBase": 0.98, "gAmp": 0.03, "gFreq": 0.9, "b": 0.95 } } },
  "paving":  { "color": [0.8, 0.72, 0.6], "worldScale": 3.2,
               "patches": [[x, z, w, d, y], "..."] },
  "dunes":   { "size": 430, "segments": 110, "uvTile": 9.5,
               "nearMask": [38, 82], "farMask": [75, 190],
               "baseHeight": -0.45, "farLift": 9.0, "heights": [2.2, 5.4, 3.1, 4.5],
               "color": { "base": 0.8, "perHeight": 0.045, "heightMid": 4, "farDarken": 0.08,
                          "min": 0.55, "max": 1.06, "rgb": [1, 0.97, 0.92] } },
  "mesas":   { "seed": 9182, "specs": [[x, z, h, r, sides], "..."] },
  "skyline": { "seed": 4455, "count": 34, "distance": [44, 78], "angleJitter": 0.11,
               "width": [4, 15], "depth": [4, 15], "height": [4.5, 13.5],
               "parapetEvery": 3, "minaretEvery": 6 },
  "haze":    { "radius": 900, "segments": 32, "color": [0.56, 0.36, 0.20], "y": -1.1 }
}
```

- 可玩的沙地是固定 `size=69.5`、`segments=40` 的平面，`uvTile` 控制贴图世界尺寸。
- `ground.color`：顶点色 = `clamp(base + (noise-0.5)*spread, min, max)`，`warmth` 控制 G/B 通道偏移。
- `paving.patches`：每项 `[x, z, 宽, 深, 抬高y]`，作为一块石板平面合并绘制。
- `dunes`：大范围沙丘的尺寸/分段/贴图密度/内外遮罩（`[min,max]` 米）、基准高度、远处抬升；
  `heights` 是程序噪声的 4 个振幅。沙丘顶点色由 `base/perHeight/heightMid/farDarken/min/max/rgb` 决定。
- `mesas.specs`：远景台地 `[x, z, 高, 半径, 边数]`，`seed` 固定随机。
- `skyline`：城墙外的土坯剪影环（数量/距离/角度抖动/宽深高区间/角楼与尖塔间隔）。
- `haze`：地平线外的远景沙雾圆盘（半径/分段/颜色/高度）。

### `environment.json` — 天空 / 光照 / 氛围

```json
{
  "sky": { "sunDirection": [-0.893, 0.305, 0.333], "zenith": [0.10, 0.235, 0.52],
           "horizon": [1.34, 0.78, 0.36], "dust": [0.52, 0.29, 0.14],
           "sunColor": [2.6, 1.7, 0.9], "cloudColor": [1.5, 1.16, 0.88],
           "groundColor": [0.26, 0.17, 0.10], "domeRadius": 340 },
  "fog": { "color": "#d7a06c", "density": 0.0104 },
  "background": "#d8a877",
  "lights": {
    "sun": { "color": "#ffd2a0", "intensity": 3.55, "distance": 130, "target": [0, 0, -2],
             "shadow": { "ortho": [-46, 46, 46, -46], "near": 30, "far": 290,
                         "bias": -0.00045, "normalBias": 0.055, "radius": 2.2 } },
    "hemisphere": { "skyColor": "#8fb2d8", "groundColor": "#cf9a60", "intensity": 0.82 },
    "ambient": { "color": "#5b4130", "intensity": 0.17 },
    "bounce": { "color": "#ffb27a", "intensity": 0.58, "position": [75, 18, -55], "target": [0, 0, 0] },
    "sunPulse": { "amplitude": 0.08, "speed": 0.05 }
  },
  "environmentMap": { "intensity": 0.55, "groundColor": [0.24, 0.16, 0.095],
                      "cardColor": [1.4, 0.9, 0.55], "cardDistance": 55,
                      "groundRadius": 120, "sphereRadius": 80, "blur": 0.03 },
  "ambience": { "lanternGlowScale": 620, "dustSpread": 64, "dustY": [0.2, 8.7] }
}
```

- `sky.sumDirection` 是**未归一化**的方向，消费方负责 `normalize()`；`sky` 内其它 `[r,g,b]` 直接
  `Color#setRGB`。`domeRadius` 是天穹半径（比 `far` 略小即可）。
- `lights.sun.distance` 是太阳位置距离（方向 × distance）；`shadow.ortho` 顺序是
  `[left, right, top, bottom]`。`sunPulse` 是 `updateWorld()` 里的亮度呼吸：`intensity + sin(time*speed)*amplitude`。
- `environmentMap` 是 PMREM 环境反射的离线场景参数（强度/地面色/暖色补光球位置/半径/模糊）。
- `ambience.dustSpread` 是沙尘粒子水平散布（米），`dustY` 是高度区间；`lanternGlowScale` 是灯笼
  glow 点精灵的缩放。

### `architecture.json` — 建筑 + 结构碰撞

键与旧 `layout` 完全同名同结构（数值照抄），每项都是构建器直接消费的数组：

| 键 | 元素形状 | 说明 |
| --- | --- | --- |
| `walls` | `{x,z,w,d,h}` | 中门横墙 |
| `gatePiers` | `{x,z,w,d,h}` | 中门门柱 |
| `boundary` | `{x,z,w,d,h}` | 外墙 |
| `towers` | `{x,z,w,d,h,kind}` | 四角塔 |
| `buildings` | `{x,z,w,d,h,style,rows}` | 广场两侧商铺 |
| `blocks` | `{x,z,w,d,h,lane,door}` | 仓库块；`door` 可为 `null` 或 `{z,w,h}` |
| `lowWalls` | `{x,z,w,d,h,surface}` | 矮掩体墙（`surface` 进碰撞体材质） |
| `pillars` | `{x,z,w,d,h,style}` | 柱廊 |
| `tunnelPiers` | `{x,z,w,d,h}` | B 隧道拱腿 |
| `arches` | 见下 | **渲染顺序**的拱门全表（商铺过道 + 站点拱门 + 中门门洞） |
| `tunnelArches` | `{x,z,span,height,depth,pierW,rot,solidPiers,style}` | B 隧道拱 |
| `siteArches` | 同上 + `cell/label` | A/B 站点独立拱门（也会出现在 `arches` 中，两处需同步） |
| `stalls` | `{x,z,ry}` | 集市摊位 |
| `solids` | `{x,z,w,d,h,surface,y0?}` | 无推导规则的显式碰撞体（隧道木柱、中门门扇、B 点手推车等） |

`siteArches` 中 `solidPiers: true` 的拱门会按规则自动生成两根门柱碰撞体；其余碰撞由
`src/world/data/collision.js` 从上述布局推导，**不要手写 collisionBoxes**。

### `props.json` — 道具 / 英雄道具

```json
{
  "hero": { "well": {}, "truck": {}, "campfire": {}, "flagpoles": [], "windmill": {},
            "watchtower": {}, "radar": {}, "monument": {}, "aLongShade": {}, "aPlatform": {},
            "bWreck": {}, "cartPlaza": {}, "aLongCart": {} },
  "crates": [{ "x": -2.6, "z": 23.4, "s": 0.95, "ry": 0.2, "stack": 2 }],
  "barrels": [{ "x": -18.2, "z": 28.6 }],
  "sandbagRuns": [[-5.6, 21.6, 5.2, 1.15, 1.05]],
  "palms": [{ "x": 13.4, "z": 18.2, "s": 1.0 }],
  "lampPosts": [[-7.8, 20.6]],
  "looseCrates": [{ "x": -0.6, "z": 30.2, "ry": 0.3, "s": 0.62 }],
  "tireStacks": [[-12.4, 22.6, 3]],
  "sackPiles": [[-15.8, -23.2]],
  "solids": []
}
```

- `hero` 的 **13 个键全部必需**（碰撞规则会读 `hero.*` 的尺寸）；缺键时 `loadMap()` 会抛错。
  - `well {x,z,r}`、`truck {x,z,yaw}`、`campfire {x,z}`、`flagpoles [{x,z,h}]`、
    `windmill {x,z}`、`watchtower {x,z,w,d,h}`、`radar {x,z}`、`monument {x,z}`、
    `aLongShade {x,z,zs[]}`、`aPlatform {x,z,w,d,h}`、`bWreck {x,z}`、
    `cartPlaza {x,z,w,d}`、`aLongCart {x,z,w,d}`。
- `crates`：`{x,z,s,ry,stack}` —— 碰撞足迹 `s*1.02`、总高 `s*0.82*stack`。
- `barrels`：JSON 只存 `{x,z}`，**yaw 由代码公式推导** `(x*7.3 + z*3.1) % 2π`（不要写 yaw）。
- `palms`：JSON 只存 `{x,z,s}`，**ry 自动推导** `(x*13.7 + z*5.3) % 2π`。
- `sandbagRuns`：`[x, z, w, d, h]`，一条沙袋行一个碰撞体。
- `lampPosts`：`[x, z]`，每根自动生成 0.32×0.32×3.4 碰撞体。
- `looseCrates`：`{x,z,ry,s}`，视觉尺寸 `s`；碰撞用一个 `s*1.02` 的方盒、高 `s*0.82`。
- `tireStacks`：`[x, z, count]`，碰撞高 `0.31 + (count-1)*0.3`。
- `sackPiles`：`[x, z]`，碰撞 1.6×1.2×0.8。
- `solids`：显式道具碰撞体（两个木料堆、两个托盘堆、两个废料堆等），形状同 architecture.solids。

### `dressing.json` — 站点级装饰请求

```json
{
  "decals":  [{ "x": 17.6, "y": 0.045, "z": -25.3, "rx": -1.5708, "ry": 0.06,
                "cell": "siteA", "w": 5.4, "h": 5.4, "opacity": 1 }],
  "posters": [{ "x": -6.2, "y": 2.2, "z": 32.86, "ry": 3.1416,
                "cell": "water", "w": 1.1, "h": 2.0 }],
  "site": {
    "lanterns": [{ "x": 17.5, "y": 3.15, "z": -20.3, "kind": "warm", "size": 0.32, "hang": 4.9 }],
    "lights":   [{ "x": 17.5, "y": 3.2, "z": -21.0, "color": "#ffa050",
                   "intensity": 11, "distance": 12, "kind": "flicker" }],
    "decals":   [{ "x": 17.5, "y": 4.55, "z": -21.95, "rx": 0, "ry": 0,
                   "cell": "warn", "w": 1.4, "h": 1.4, "opacity": 0.7 }]
  },
  "smoke": [],
  "banners": [{ "key": "a", "x": 17.5, "y": 4.4, "z": -32.84, "ry": 0,
                "w": 3.2, "h": 5.6, "sway": 0.05, "anchor": "top" }]
}
```

分组对应旧函数，**push 顺序会影响合并后的几何顺序**，不要随意调整组内顺序：

| 组 | 旧函数 | 说明 |
| --- | --- | --- |
| `decals` | `buildSiteStencils()` | 地面/墙面贴花全部请求（`cell` 是贴图图集格子名；`rx=-π/2` 为地面贴花） |
| `posters` | `buildPosterRequests()` | 海报板请求（`cell` 同理） |
| `site.lanterns` | `buildSiteDressing()` | 站点灯笼（`hang` = 吊杆顶端高度，可省略） |
| `site.lights` | `buildSiteDressing()` | 站点点光（`kind: "flicker"` 会闪烁；`color` 可用 `"#rrggbb"`） |
| `site.decals` | `buildSiteDressing()` | 站点贴花（在 decals 组之前 push，因为该函数更早执行） |
| `smoke` | 地图级烟雾 | 旧代码为空；模型自带烟雾仍在模型代码里 |
| `banners` | `buildCloths()` 的 `siteBanners` | `ctx.stage`（模型预览）时为空的那些横幅 |

模型自带（门、井、棚、隧道、旗帜、橱窗等）的请求仍留在各模型 builder 代码里，**不要**搬进本文件。

### `spawns.json` — 出生点 / 地标 / 解析参数

```json
{
  "candidates": [[0, 15.5, "PLAZA SOUTH"], "..."],
  "landmarks": [{ "x": 0, "z": 26.0, "name": "STAGING" }],
  "resolve": { "clearance": 1.45, "playerMinDistance": 4.5, "searchRadius": 8.0,
               "step": 0.5, "angleSteps": 24, "validateClearance": 1.1,
               "playerClearance": 0.9, "minCount": 8 }
}
```

- `candidates`：`[x, z, 标签]`。候选点若被碰撞体挡住，会用螺旋搜索在周围找空位（半径从
  `step` 到 `searchRadius`、每圈 `angleSteps` 个方向，且离玩家出生点 > `playerMinDistance`）；
  找不到的候选会被丢弃。
- `landmarks`：AI/UI 用地标 `{x,z,name}`。
- `resolve`：`clearance` 出生点留空，`validateClearance` 校验警告留空，`playerClearance` 玩家出生点
  留空，`minCount` 少于多少会告警。缺省即上表数值（也是旧地图的硬编码值）。
- 警告（`data.warnings`）由碰撞体 + 解析结果自动生成，无需手填。

### `placements.json` — 地图编辑器布置（新增部件）

由 dev tools 的 **MAP EDITOR（地图编辑器，`dev_tools/ui/`）** 可视化摆放并写回；游戏与地图查看器读取后由
`src/world/placements.js` 实例化。**v1 只做视觉摆放：放置物没有碰撞体，也不影响通行/AI 寻路。**

```json
{
  "version": 1,
  "placements": [
    { "model": "crate", "x": -2.6, "y": 0, "z": 23.4, "ry": 0.2, "s": 1 }
  ]
}
```

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `version` | number | 格式版本，目前固定为 `1`（编辑器 SAVE 总是写 1） |
| `placements` | array | 布置条目数组（编辑 server 上限 2000 条） |
| `model` | string | `MODEL_CATALOG` 的模型 id（必须 `kind === 'world'` 且带 `build()`），≤ 64 字符 |
| `x` / `y` / `z` | number | 世界坐标（米）；`y` = 模型**底面**高度，缺省 0；范围 [-500, 500] |
| `ry` | number | 绕 Y 轴旋转（弧度），缺省 0，任意有限值 |
| `s` | number | 均匀缩放，缺省 1，范围 0.05–10 |

- `map.json.parts.placements` 声明本部件，注册表 `index.js` 静态 import；map@1（`v1.js`）/ map@2（`v2.js`）
  适配器把它规范化为 `ctx.data.placements`（纯数据，可 `structuredClone`）。文件缺失等价于空数组。
- 校验：`validateMapData()` 要求 `model` 为非空字符串、坐标/角度/缩放为有限数、`s` 在范围内，坏条目报错；
  `scripts/world-check.mjs` 的 `REQUIRED_PARTS` 已包含 `placements`（缺文件会失败）。运行时 `buildPlacements()`
  对未知 model id 打 `console.warn` 并跳过，不让整张地图崩掉。
- **由编辑器写盘**：本地编辑 server（`dev_tools/server/`）通过 `PUT /api/editor/maps/:id/placements` 原子写本文件，
  固定 2 空格缩进、字段顺序 `model,x,y,z,ry,s`、结尾换行。手工微调是允许的，但请保持这个 schema/顺序；
  编辑器以文件内容为唯一来源，之后任何一次 SAVE 都会整体重写本文件。
- v1 非目标：碰撞 footprint、撤销/重做、多选、网格吸附、拖拽旋转手柄、地图切换；后续版本才加碰撞字段。详见
  `dev_tools/MAP_EDITOR_SPEC.md`。

### `edits.json` — 地图编辑器覆盖层（原有对象，新增部件）

地图编辑器 v2 允许直接编辑地图里**原有**的独立摆放对象（箱子/桶/棕榈/建筑/村落/遗迹/海岸模型…），
但**不改写**原始 `props.json` / `architecture.json`：所有修改只存进这个覆盖层，游戏/地图查看器加载时叠加到
layout 上。**只有 dev tools 的地图编辑器会写这个文件**（`PUT /api/editor/maps/:id/edits`）。

v2.1 增量：`edits[]` / `extras[]` 条目可选 **`y` 高度**（视觉抬升，碰撞/出生点仍留原地面 XZ，见下）。

```json
{
  "version": 1,
  "edits": [
    { "target": "props.crates:3", "x": 1.2, "y": 2.5, "z": 3.4, "ry": 0.5, "s": 1.0 },
    { "target": "props.looseCrates:7", "removed": true }
  ],
  "extras": [
    { "target": "props.crates", "from": 3, "x": 5.0, "y": 1.2, "z": 8.0, "ry": 0.0, "s": 1.0 }
  ]
}
```

顶层字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `version` | number | 格式版本，目前固定为 `1`（编辑器 SAVE 总是写 1） |
| `edits` | array | 对**已有实例**的覆盖条目（移动/旋转/缩放/删除），编辑 server 上限 5000 条 |
| `extras` | array | 复制条目：复制一个已有实例并追加到该类别数组末尾（仅 `supports.duplicate` 的类别），编辑 server 上限 500 条 |

`edits[]` 条目：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `target` | string | `<categoryId>:<index>`，index 基于**原始 layout 顺序**（应用任何覆盖之前） |
| `x` / `z` | number | 世界坐标（米），范围 [-500, 500]；所有类别可改 |
| `y` | number | **视觉抬升**高度（米，相对原地面摆放），范围 [-20, 200]；仅 `supports.height` 的数组类别（hero 不支持），不能与 `removed:true` 同用 |
| `ry` | number | 绕 Y 轴旋转（弧度）；仅 `supports.yaw` 的类别（油桶/卡车存为 `yaw`） |
| `s` | number | 均匀缩放；仅 `supports.scale` 的类别，范围 0.05–10 |
| `removed` | boolean | `true` = 从布局删除该实例；仅 `supports.remove` 的类别 |

`extras[]` 条目：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `target` | string | 裸类别 id（不能带 `:index`），且该类别 `supports.duplicate` |
| `from` | number | 复制源的原始索引（`0 <= from <` 该类别原始数量），复制的是**编辑前**快照 |
| `x` / `z` | number | 新实例坐标（必填），范围 [-500, 500] |
| `y` | number | 可选抬升高度（范围 [-20, 200]，仅 `supports.height` 的类别） |
| `ry` / `s` | number | 可选变换覆盖（同样受类别能力限制） |

- **类别注册表**：`src/world/data/editable.js` 的 `EDITABLE_CATEGORIES` 是唯一来源，共 48 行
  （v1 22 + v2 26；`hero.campfire` 在两个格式各有一行），每行含
  `id / label / format / part / sourcePath / dataPath / shape / builder / supports`。能力默认
  `yaw/scale=false`、`remove/duplicate=true`、`height=true`（数组类别可写 `y`）；hero 类别例外
  （`remove/duplicate=false`、`height=false`，仅移动），tuple 类别保留默认的删除/复制/高度。

| 类别族（format） | 示例 id | 支持 |
| --- | --- | --- |
| v1 props | `props.crates` / `props.looseCrates` / `props.palms` | move + yaw + scale + remove + dup + height |
| v1 props | `props.barrels` | move + yaw + remove + dup + height |
| v1 props（tuple） | `props.sandbagRuns` / `props.lampPosts` / `props.tireStacks` / `props.sackPiles` | move + remove + dup + height（无 yaw/scale） |
| v1 architecture | `architecture.buildings` / `blocks` / `lowWalls` / `siteArches` | move + remove + dup + height |
| v1 architecture | `architecture.stalls` | move + yaw + remove + dup + height |
| v1 hero | `hero.well/truck/campfire/windmill/radar/aLongShade/aPlatform/bWreck` + `hero.flagpoles` | move only（truck 另支持 yaw；不可删/复制、不支持 height） |
| v2 island | `island.flora.*`（5）/ `island.village.*`（6）/ `island.ruins.*`（5）/ `island.shore.*`（5） | move + yaw + scale + remove + dup + height |
| v2 reuse | `reuse.crates` | move + yaw + scale + remove + dup + height |
| v2 reuse | `reuse.barrels` / `reuse.lowWalls` / `reuse.stalls` | move + yaw + remove + dup + height |
| v2 hero | `hero.campfire` | move only（不可删/复制、不支持 height） |

> `height` 即 v2.1 的 Y：数组类别共 v1 13 个 / v2 25 个；hero 全部不支持。

- **校验**：`validateEditsShape()` 校验结构（target 语法、数值有限、字段集合、`y` 范围/能力、`removed+y` 冲突），
  `src/world/data/index.js` 再按地图 `format` 校验 target 的类别存在；编辑 server 写盘前还会拿**原始地图数据**校验：
  类别存在、index 在原始数量内、每类能力（不支持 `ry`/`s`/`removed`/`height`/`duplicate` 的类别会被拒绝）、
  同一 target 不可重复、`x/z ∈ [-500,500]`、`y ∈ [-20,200]`、`s ∈ [0.05,10]`、`y` 不能与 `removed:true` 同用、
  `edits ≤ 5000`、`extras ≤ 500`、`extras.target` 必须是可复制类别。
- **运行时应用**：map@1（`v1.js`）/ map@2（`v2.js`）适配器在 layout 构造完成后调用
  `applyLayoutEdits(layout, edits, format)`（v2.1 返回 `{ layout, lifted }`），XZ/ry/s 覆盖发生在**碰撞盒与出生点推导之前**，
  所以移动/删除/复制的对象会带着碰撞盒一起变化（map@2 的 `islandCollisionBoxes()` 用的就是编辑后的 `x/z/ry/s`）。
  `y` 只是**视觉抬升**：`applyLayoutEdits()` 把 `{categoryId, entry, y}` 收集进 `lifted`（不写进 layout），适配器
  推导完碰撞/出生点后再用 `detachLiftedLayoutObjects()` 把这些条目从 layout 摘出、放入 `data.lifted`；运行时
  `src/world/lifted.js` 用单实例构建器把它们重建为独立 Group 并 `position.y = y`（`world.liftedCount / liftedGroups`），
  碰撞盒/敌人出生点仍留在原地面 XZ —— **不会出现悬空碰撞**。游戏/地图查看器始终加载静态 import 的 `edits.json`；
  `loadMap(id, { includeEdits: false })` 可加载**未应用覆盖层**的原始 layout（编辑器用）。
  运行时遇到未知类别/越界索引会跳过而不是崩溃（写盘校验在 server 端，脏文件不会拖垮整张地图）。
- **加载校验（v2.1）**：覆盖层是用户数据，`loadMap(id)` 不再用"编辑后"的 layout 校验 base 契约——它先把
  `edits` 剥掉 normalise 出 **pristine** 数据走 `validateMapData()`（数组/边界/出生点健康检查），覆盖层文档单独走
  `validateEditsForFormat()`（结构 / `y` / 每格式类别），归一化结果再走 `validateMapEdits()`（`data.edits` +
  `data.lifted`）。因此用户保存的覆盖层可以合法地把对象移到地图边界之外，不会让整张地图判为 invalid。
- **写盘格式**：编辑 server 原子写本文件，固定 2 空格缩进、`edits` 字段顺序 `target,x,y,z,ry,s,removed`、
  `extras` 顺序 `target,from,x,y,z,ry,s`、结尾换行。缺失文件等价于空覆盖层；损坏文件会报 500（不会被当成空文件覆盖）。
- **不要手改索引**：`target` 的 index 绑定原始 JSON 数组顺序，手工增删 `props.json` / `architecture.json` 条目会让
  旧索引漂移（server 会校验失败、游戏会忽略无效 target）。要真正删除原始数据请直接改原 JSON，而不是只写 `removed`。
- **只读**：地形/天空/贴花；v1 纯程序化结构（边界墙环、中门、B 隧道、柱廊+纪念碑、管线、watchtower、
  loose lumber 等）；岛屿地面散件（`grassTufts` / `fernClumps` / `vineDrapes` / `bushes` 烘焙背景）。
  完整列表与 roadmap 见 `dev_tools/MAP_EDITOR_V2_SPEC.md`。

### `sandstrike/map@2` — 热带海岛格式（`island-01`）

第二套关卡格式，专门服务"四面环水的封闭小岛"。文件夹仍然是 `map.json` + 上述 JSON 部件（外加每张地图都有的
`placements.json` 与 `edits.json`），但每个部件的语义不同（完整设计见仓库根目录 **`ISLAND_MAP_SPEC.md`**）：

| 部件 | map@2 语义 |
| --- | --- |
| `map.json` | 同 map@1，但 `format` 写 `"sandstrike/map@2"`，`bounds` 建议 ±70 |
| `terrain.json` | `island`（草地/沙滩/水线半径、seed、segments）+ `sea`（水位/海底/深浅水色）+ `boundary`（r=52 环礁岩脊：segments/height/thickness/gap）+ `colors` |
| `environment.json` | 与 map@1 同构（天空/太阳/雾/灯光），额外 `ambience`（pollen/mist/birds） |
| `architecture.json` | `village` / `ruins` / `shore` 三组摆放数组（房屋/遗迹/海岸结构），可选 `extraSolids` |
| `props.json` | `flora`（9 种植被摆放）+ `reuse`（crates/barrels/lowWalls/stalls/campfires） |
| `dressing.json` | 氛围覆盖（pollen/mist/birds 数量）；map@2 不建前哨贴花/横幅 |
| `spawns.json` | `playerSpawn` + `enemies: [{x,z,label}]` + `landmarks` + `resolve`（同 map@1 参数） |
| `placements.json` | 与 map@1 同构：`{version, placements:[{model,x,y,z,ry,s}]}`，由地图编辑器维护，visual-only |
| `edits.json` | 与 map@1 同构的原有对象覆盖层（`{version, edits, extras}`，条目可带 v2.1 `y` 抬升）；在 `islandCollisionBoxes()` 之前应用 XZ/ry/s，`y` 在碰撞派生后才摘出 |

关键约定（与 map@1 最大区别）：

- **只写摆放，不写碰撞**：`src/world/data/formats/v2.js` 按 `ISLAND_MAP_SPEC.md §3` 的 footprint 表
  自动派生碰撞盒（房屋/遗迹/栈桥/岸礁/独木舟…，以及巨冠乔木/椰子树/竹丛/倒木的树干、竹竿、倒木本体），
  并自动叠加 `terrain.boundary` 的环礁岩脊碰撞环（含码头缺口）。改摆放 = 碰撞自动跟着变，不会出现"碰撞和视觉不一致"。
- **编辑器覆盖层**：`edits.json` 在 layout 构造后、`islandCollisionBoxes()` 之前应用，footprint 使用编辑后的
  `x/z/ry/s` —— 移动/缩放/删除岛屿房屋、树木、岸礁时，碰撞盒随之变化；reuse 道具的 campfire 单例也回填给
  footprint pass。v2.1 的 `y` 不影响 footprint：碰撞仍按原地面 XZ 派生，推导完成后这些对象才被摘出、由
  `src/world/lifted.js` 抬高为独立 Group。
- **ry 保真（v2 修复）**：`stall` / `low-wall` 构建器现在遵循 layout 的 `ry`（island-01 的摊位/矮墙视觉与
  footprint 碰撞一致）；reuse 的 campfire 单例现在会实际构建（此前 island 地图只写了数据、不建模型）。
- 放置元素统一 `{x, z, ry, s}`；`layout.island.<数组名>` 是最终运行时结构，25 个岛图模型各自
  `buildWorld()` 读自己的数组（缺失/空数组 = 不生成）。
- 植被分级：**实体植被**（`jungleTrees` / `coconutPalms` / `bambooClumps` / `fallenLogs`）产生树干级碰撞盒
  （盒只包树干/竹竿/倒木本体，不包树冠）；**软植被**（`bushes` / `bananaPlants` / `fernClumps` /
  `grassTufts` / `vineDrapes`）是叶卡，仍可穿过（避免空气墙与割裂寻路）。`world-check` 会断言这条边界。
- 构建链不同：`createWorld()` 检测 `ctx.data.style === 'island'` 后走
  `island-terrain.js → island-props.js → island-water.js → island-ambience.js`，不建前哨建筑/贴花/沙尘。
- **环境音按 `style` 自动切换**：`world.style` 导出后由 `src/main.js` 调 `audio.setWorldStyle()`；
  `island` 用海洋/碎浪/树叶/鸟鸣音床，`outpost` 保持沙漠风床（实现见 `src/audio.js` 与
  `ISLAND_MAP_SPEC.md §11`）。新增 map@2 地图无需改音频代码。
- 检查工具：`node scripts/world-check.mjs`（同 map@1）+ `node .scratch/island-map/check-layout.mjs`
  （摆放数量/重叠/出界/堵门/ASCII 俯视图）+ `node .scratch/island-map/probe.mjs`（固定机位截图 + 单帧渲染统计）。

## 如何新增一张地图

1. 复制 `outpost-07/` 为 `src/config/maps/<new-id>/`。
2. 改 `map.json`：`id` 改成 `<new-id>`（**必须与文件夹名一致**），再改 `name` / `subtitle` /
   `description` / `bounds` / `playerSpawn`；按需要改各部件 JSON。
3. 在 `src/config/maps/index.js` 顶部为该地图每个部件加静态 import（带
   `with { type: 'json' }`），并在 `MAP_SOURCES` 里加一个条目：
   ```js
   import demoMap from './<new-id>/map.json' with { type: 'json' };
   import demoPlacements from './<new-id>/placements.json' with { type: 'json' };
   import demoEdits from './<new-id>/edits.json' with { type: 'json' };
   // ...其它部件同理
   export const MAP_SOURCES = Object.freeze({
     'outpost-07': Object.freeze({ manifest: outpostMap, parts: { /* ... */ } }),
     '<new-id>': Object.freeze({
       manifest: demoMap,
       parts: { terrain: demoTerrain, environment: demoEnvironment,
                architecture: demoArchitecture, props: demoProps,
                dressing: demoDressing, spawns: demoSpawns,
                placements: demoPlacements, edits: demoEdits },
     }),
   });
   ```
   新地图的 `placements.json` 先放 `{ "version": 1, "placements": [] }`，`edits.json` 先放
   `{ "version": 1, "edits": [], "extras": [] }`（复制 `outpost-07/` 时会一起带过来），之后用 dev tools 的地图编辑器
   摆好/改好再 SAVE 回写。
4. 需要默认切到新图就改 `DEFAULT_MAP_ID`；否则用 `?map=<new-id>` 进入。
5. 在 Node 里跑一次冒烟（无需浏览器）：
   ```bash
   node -e "import('./src/world/data/index.js').then(({loadMap})=>console.log(loadMap('<new-id>').warnings))"
   ```
   或直接用 `validateMapData(loadMap('<new-id>'))` 看 `errors`。

> 注意：碰撞体、敌人出生点、地标都不在 JSON 里手写——它们由 `layout` + `spawns` 推导。
> 新增/移动建筑时改 `architecture.json` / `props.json`，碰撞会跟着变。

## 数据层 API（`src/world/data/index.js`）

```js
import { loadMap, listMaps, DEFAULT_MAP_ID, MAP_FORMAT, validateMapData } from './data/index.js';

const data = loadMap('outpost-07');                    // 规范化数据（纯数据，可 structuredClone；含 edits 覆盖层）
const pristine = loadMap('outpost-07', { includeEdits: false }); // 原始 layout（不含 edits.json 覆盖）
const maps = listMaps();                              // [{ id, name, subtitle, description, format, parts }]
const { ok, errors } = validateMapData(data);
```

`loadMap(id)` 输出（`ctx.data`）：

```
id, name, subtitle, description, format,
collisionBoxes: [{minX,maxX,minZ,maxZ,minY,maxY,surface}],   // 顺序与旧代码一致
playerSpawn: {x,y,z,yaw},
enemySpawns: [{x,y,z,label}],                                // 顺序 = 解析后的候选顺序
mapBounds: {minX,maxX,minZ,maxZ},
landmarks: [{x,z,name}],
warnings: [string],
layout: { walls, boundary, towers, buildings, blocks, lowWalls, pillars, tunnelPiers,
          arches, tunnelArches, crates, barrels, sandbagRuns, palms, lampPosts,
          gatePiers, stalls, hero, siteArches, looseCrates, tireStacks, sackPiles },
placements: [{model,x,y,z,ry,s}],                            // 地图编辑器布置（visual-only，纯数据）
edits: { edits: [{target,x,y,z,ry,s,removed}], extras: [...] }, // 地图编辑器 v2/v2.1 覆盖层（已应用到 layout）
lifted: [{categoryId, entry, y}],                            // v2.1 视觉抬升计划（碰撞/出生点仍按原 XZ 派生）
terrain, environment, dressing                                // 构建器直接消费
```

约束：

- 数据层**不得 import three / DOM**，输出必须是纯数据（无函数、无 THREE 对象），
  因为 `dev_tools/ui/src/stage/model-stage.js` 会 `structuredClone(ctx.data)`；`validateMapData()` 会拒绝非常规对象。
- `edits` 覆盖层由适配器在内部应用：`loadMap()` 返回的 `layout` 与 `collisionBoxes` 已经是应用后的结果；
  `loadMap(id, { includeEdits: false })` 返回**未应用覆盖层**的原始 layout（地图编辑器用它 + 自己的内存编辑）。
- `layout` 的元素形状与旧 `buildWorldData()` 完全一致（模型构建器 `src/models/world/*` 直接读它）；
  `barrels.yaw`、`palms.ry` 由适配器按旧公式推导。
- 未注册的 `?map=<id>` 会抛错（错误信息带可用 id 列表）并回落到默认地图。

## 校验与自检

- 运行期：`loadMap()` 会做 manifest / format / 纯数据 / `validateMapData()` 校验，失败即抛错。
- 一键校验所有已注册地图：`npm run check:maps`（等价于 `node scripts/world-check.mjs`，`REQUIRED_PARTS` 含
  `placements` / `edits`），完整静态检查入口是 `node scripts/check.mjs`。
- 编辑 server 的独立验证：`npm run qa:editor-api`（纯 Node，136 项检查：placements + edits（含 `y`）路由 / 校验 /
  原子写 / 路径穿越 / 沙箱）；浏览器端编辑器冒烟在 `npm run qa:devtools`（放置物 + 原有对象的 SAVE/回读、Y 抬升、
  Ctrl+D，写到 `.scratch/` 沙箱，不动真实地图 JSON）。
- 视觉 / 数据 before-after：`node scripts/world-verify.mjs --tag=after` 再
  `node scripts/world-verify.mjs --compare=before,after`（固定相机截图 + 世界数据逐元素比较，输出在
  `.scratch/maps-refactor/verify/`，该目录 gitignored）。
- 本次重构的等价性证据（旧 `buildWorldData()` 基线 JSON、`check-parity.mjs` 一次性对比脚本）留在
  本机 `.scratch/maps-refactor/`（未入库，仅开发用）；入库的回归手段是上面的 `check.mjs` /
  `check:maps` / `world-verify`。

## 已知限制 / Roadmap

- `architecture.json` 的 `arches` 与 `siteArches` 有重叠（旧代码里 site arches 会同时出现在两处），
  改动其中一个要同步另一个，否则会重复或缺失门框；后续格式版本可合并。
- map@1（`outpost-07`）仍有少数“站点级”装饰由模型构建器代码按 outpost-07 的绝对坐标生成
  （boundary 的垛口/旗帜、B 隧道顶棚/灯/牌、pipeline、looseProps 木料/废料堆、siteBanners）。
  新地图只要把门楼/柱廊/方尖碑等对齐到这些硬编码坐标（`test-range` 的做法），或把这些坐标移到
  `dressing.json`，即可避免穿帮。**map@2（`island-01`）已彻底走独立构建链**，不再有这类硬编码。
- `test-range` 是格式示例/模板地图，不是正式关卡；默认地图仍是 `outpost-07`。
- 海岛地图（map@2）的碰撞由 footprint 表自动派生：结构/复用道具看 `FOOTPRINTS`，实体植被看
  `VEGETATION_FOOTPRINTS`（只包树干/竹竿/倒木本体，不包树冠）。如果新模型加入岛图，需要在对应表里补一条；
  叶卡类模型（灌木/芭蕉/蕨/草/藤）继续标记为无碰撞，`world-check` 的 island 植被断言会检查这条边界。
- 地图编辑器的 v1 布置（`placements.json`）只有视觉、没有碰撞/寻路，也不参与 `collisionBoxes` 派生；编辑器
  只管理这个文件，不改 `props.json` / `architecture.json` 里的 authored 布置。roadmap 见
  `dev_tools/MAP_EDITOR_SPEC.md §7`。
- 地图编辑器 v2 的覆盖层（`edits.json`）在 layout 构造后、碰撞/出生点推导前应用，因此碰撞盒跟随对象变化，
  但**不重建 navmesh**；v2.1 的 `y` 只是视觉抬升（碰撞盒/出生点仍在原地面 XZ，不会悬空）；只读类别（地形/天空/
  贴花、v1 纯程序化结构、岛屿地面散件）不可编辑；无撤销/多选。编辑器只写 `placements.json` / `edits.json` 两个文件，
  原始 props/architecture JSON 保持不变。详见 `dev_tools/MAP_EDITOR_V2_SPEC.md` 与 `dev_tools/MAP_EDITOR_V2_1_SPEC.md`。

