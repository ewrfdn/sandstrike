# SANDSTRIKE // MAP EDITOR v2 — 原有模型可编辑（设计/契约）

> 用户已确认范围 A：**地图里原有的独立摆放模型也要能选中、移动、旋转、缩放、复制、删除**，
> 保存后游戏/地图查看器生效；**不破坏原始 props.json / architecture.json**。
> 本版本用新增的 `edits.json` 覆盖层实现；地形/天空/贴花/纯程序化结构（见 §7）保持只读。

## 1. 目标 / 非目标

**目标**
- 编辑器里点击地图上原有的箱子/桶/棕榈/路灯/建筑/仓库/矮墙/摊位/岛屿植被村庄遗迹海岸等模型 → 选中、拖拽移动、YAW/SCALE、删除、复制。
- 新增 `edits.json` 地图部件，只存"覆盖"（移动/旋转/缩放/删除/复制），原始 JSON 不动；游戏运行时读取并应用，碰撞盒/出生点推导同样基于应用后的 layout（自动跟着变）。
- 保存只写 `edits.json`（继续只写 placements.json 的现有逻辑）；`REVERT` 重新从 server 读 edits/placements。
- 45° 俯视默认相机、模型库拖拽放置保留。

**非目标（本版不做）**
- 地形/天空/贴花/纯程序化结构（边界墙环、中门/隧道、柱廊+纪念碑、管线、watchtower、loose lumber、草丛/蕨/藤/灌木等地面散件）不可单独编辑——它们不是"独立摆放的模型实例"。
- 不做撤销/多选/复制粘贴跨地图/材质变体；放置物仍无碰撞。
- 不重算 navmesh；碰撞盒与出生点由数据层自动跟随（v1 的 collision.js 与 v2 的 islandCollisionBoxes 都从 layout 推导）。

## 2. 数据契约：新部件 `edits.json`

每张地图新增 `src/config/maps/<id>/edits.json`（`map.json.parts.edits` 声明，注册表静态 import）：

```json
{
  "version": 1,
  "edits": [
    { "target": "props.crates:3", "x": 1.2, "z": 3.4, "ry": 0.5, "s": 1.0 },
    { "target": "props.looseCrates:7", "removed": true }
  ],
  "extras": [
    { "target": "props.crates", "from": 3, "x": 5.0, "z": 8.0, "ry": 0.0, "s": 1.0 }
  ]
}
```

- `target`（edits）= `<categoryId>:<index>`；索引基于**原始 layout 顺序**（server 用原始部件枚举校验）。
- 支持字段：`x,z`（所有类别）、`ry`（类别 supports.yaw）、`s`（类别 supports.scale）、`removed`。
- `extras`：复制一个已有实例（`from` = 原始索引），追加到该类别数组末尾；只有 `supports.duplicate` 的类别允许。
- 类别 id 与能力见 §3；`edits.json` 由编辑器写，游戏静态 import（和 placements 一样进发行包）。
- 规范化后：`ctx.data.edits = { edits, extras }`；在 **layout 构造之后、碰撞/出生点推导之前** 应用。

## 3. 共享注册表 `src/world/data/editable.js`（纯数据层，无 three）

```js
export const EDITABLE_CATEGORIES = [{
  id: 'props.crates',        // 稳定 id（API/edits.json/UI 共用）
  label: '木箱堆', labelEn: 'CRATE STACK',
  format: 'v1' | 'v2' | 'both',
  part: 'props',             // 源部件（server 校验用）
  sourcePath: ['crates'],    // 源 JSON 路径（含索引的数组路径；hero 为对象路径 + index 可选）
  dataPath: ['crates'],      // 规范化后布局路径，或 ['hero','well'] / ['island','huts']
  shape: 'object' | 'tuple',
  builder: 'crate',          // createWorld skipBuilders 用的构建单元 id
  supports: { yaw: true, scale: true, remove: true, duplicate: true },
}, ...];

export function listEditableObjects(data); // -> [{ id:'props.crates:3', categoryId, index, entry, x,y,z,ry,s, supports, label }]
export function readEditableTransform(category, entry);      // {x,y,z,ry,s}
export function writeEditableTransform(category, entry, patch); // 返回 entry 副本（tuple: 改 [0][1] 等）
export function applyLayoutEdits(layout, edits, format);     // 原地：覆盖/删除/追加；碰撞推导前调用
export function validateEditsShape(edits);                   // 结构校验（供 validateMapData）
export function EDITABLE_BUILDERS;                           // Set<string> 所有 builder 单元
```

### v1 类别（outpost-07 / test-range）

| category | 源 | 形状 | 支持 |
| --- | --- | --- | --- |
| props.crates / props.looseCrates | props.json `crates`/`looseCrates` | object | yaw+scale+remove+dup |
| props.barrels | `barrels` | object | yaw+remove+dup（适配器支持显式 `yaw`，缺省仍按位置派生） |
| props.palms | `palms` | object | yaw+scale+remove+dup（适配器支持显式 `ry`，缺省仍派生） |
| props.sandbagRuns / props.lampPosts / props.tireStacks / props.sackPiles | 同名数组 | tuple | move+remove+dup |
| architecture.buildings / architecture.blocks / architecture.lowWalls / architecture.siteArches / architecture.stalls | architecture.json | object | stalls: yaw；其余 move only；remove+dup |
| hero.well / hero.truck / hero.campfire / hero.windmill / hero.radar / hero.aLongShade / hero.aPlatform / hero.bWreck | props.json `hero.<key>` | object | move only（truck: yaw）；无 remove/dup |
| hero.flagpoles | `hero.flagpoles[]` | object | move only；无 remove/dup |

### v2 类别（island-01）

| category | 源 | 支持 |
| --- | --- | --- |
| island.flora.<jungleTrees,coconutPalms,bananaPlants,bambooClumps,fallenLogs> / island.village.<huts,hutRuins,fences,dryingRacks,walkways,totems> / island.ruins.<ruinWalls,ruinArches,ruinTowers,ruinIdols,ruinColumns> / island.shore.<shoreRocks,jetties,canoes,driftwood,wrecks> | props.flora / architecture.village/ruins/shore | x/z+ry+s+remove+dup |
| reuse.crates / reuse.barrels / reuse.lowWalls / reuse.stalls | props.reuse.* | 同 v1 对应类别（lowWalls 支持 yaw，v2 数据带 ry） |
| hero.campfire | props.reuse.campfires[0] → layout.hero.campfire | move only |

不可编辑（正常烘焙背景）：grassTufts/fernClumps/vineDrapes/bushes、边界墙环+塔楼+watchtower、中门/隧道/柱廊+纪念碑、管线、loose lumber/scrap、贴花/横幅/灯笼等 dressing。

## 4. 世界构建支持（`src/world/index.js` + 构建器）

- `createWorld(scene, renderer, { quality, onProgress, mapId, skipPlacements, skipEdits, skipBuilders })`
  - `skipEdits: true`：`loadMap(id, { includeEdits:false })` → 原始 layout（编辑器自己叠加内存 edits）。
  - `skipBuilders: Set<string>`：编辑器传需要自己按实例重建的 builder 单元；构建器据此跳过对应调用。
- `props.js`：`buildInstancedProps` / `lampPosts` / `flagpoles` / `aLongShade` / 各 hero / `stalls` 按 `ctx.options.skipBuilders` 逐个跳过；fixed（looseProps/pipeline 等）保留。
- `architecture.js`：`buildBazaarRows`(bazaar-shop) / `buildWarehouseBlocks`(warehouse) / `buildLowWalls`(low-wall) / `buildSiteArches`(site-arch) 按 skipBuilders 跳过；`buildBoundary` / `buildMidWall` / `buildColonnade` / `buildTunnel` 始终构建。
- `island-props.js`：`ISLAND_MODELS` 条目按 `island:<meta.id>` 单元跳过；reused props 按 `crate`/`barrel`/`low-wall`/`stall`/`campfire` 跳过。
- v1 适配器（v1.js）：`barrels` 已有显式 `yaw` 时用它，否则按位置派生；`palms` 同理支持显式 `ry`。
- 适配器应用 edits 的顺序：layout 构造 → `applyLayoutEdits` → `buildCollisionBoxes`/`islandCollisionBoxes` → 出生点/警告。这样移动/删除/复制的对象碰撞盒自动跟随（v2 的 ry/s 也参与 footprint）。
- `validateMapData()` 增加 `data.edits` 结构校验；`scripts/world-check.mjs` REQUIRED_PARTS + `edits`；`scripts/check.mjs` 必需文件补 `src/world/data/editable.js` 等。

## 5. Server 契约（`dev_tools/server/index.mjs`）

- 新路由（沿用同源 `/api/editor`，`MAP_EDITOR_MAPS_ROOT` 沙箱）：
  - `GET /api/editor/maps/:id/edits` → `{ ok, mapId, file, relativeFile, version, edits, extras }`（缺失 → 空）。
  - `PUT /api/editor/maps/:id/edits` body `{ version?, edits, extras }`：
    - 校验结构 + 每个 `target` 都能在原始 map 数据里枚举到（类别/索引/能力/字段范围）；
    - 原子写 `<mapsRoot>/<id>/edits.json`（2 空格、稳定字段顺序、结尾换行）；
    - 返回 `{ ok, mapId, file, relativeFile, count, extras, bytes }`。
  - 现有 placements 路由保持不变。
- 校验用 `src/world/data/editable.js` + 读取 mapsRoot 下的原始 parts 做 enumerate，不允许任意路径写入。
- `scripts/map-editor-api-test.mjs` 增加 edits 的读写/校验/失败用例。

## 6. 编辑器契约（dev_tools）

### 6.1 `dev_tools/ui/src/stage/authored-layer.js`（新）

- `listAuthoredRecords(worldCtx)`：用 `listEditableObjects(worldCtx.data)` + 当前 edits（server 读取）构造记录：
  `{ id, categoryId, index, label, entry, base:{x,y,z,ry,s}, current:{x,y,z,ry,s}, supports, removed, extra, group }`。
- `buildAuthoredGroup(worldCtx, record)`：按类别隔离构建一个实例（见 §6.2），返回带 `userData.mapEditorAuthoredId` 的包装 Group；组变换 = 目标变换 ∘ 基础变换的逆（delta）。
- `listAuthoredBuilders` / 类别 → 隔离构建器表（dev-only，import 游戏模块 + 构造只含单实例的 data 克隆）。
- 单实例 data 克隆规则：所有可编辑 dataPath 清空 → 只放目标记录；hero 用零值基线；v2 的 layout.island 其它键清空。构建 ctx 同 placements（共享 materials/tex/renderer/quality，fresh StaticBatcher，stage:true 不需要），builder 后 materialize cloth/decal/lantern/practical 请求并 `batcher.flush(group, worldCtx.materials, [])`。
- 性能：一个 Group/实例（不做世界批处理），编辑器里可选中；不做阴影优化。

### 6.2 `dev_tools/ui/src/stage/map-editor-stage.js`

- world 构建：`createWorld({ skipPlacements:true, skipEdits:true, skipBuilders: new Set(EDITABLE_BUILDERS 中本图类别对应的 builder) })`；随后 `listAuthoredRecords` 构建权威组；placement 组逻辑保留。
- 选择：射线命中 placement 或 authored 组 → `selected = { kind:'placement', index } | { kind:'authored', id }`；BoxHelper 跟随。
- 编辑：拖拽移动 X/Z；`updateAuthored(id, patch)` 支持 x/z/ry/s（按 supports 限制）；`removeAuthored`（supports.remove，hero 不允许）；`duplicateAuthored`（supports.duplicate，生成 extra 记录并建组）。
- 内存 edits 状态：`edits: Map<targetId, patch>`、`removed: Set`、`extras: []`；dirty 包含 placements + edits。
- 保存：`save()` 先 PUT edits（若有变化）再 PUT placements（若有变化）；返回 `{ edits:{...}|null, placements:{...}|null }`；失败抛错、UI toast。
- `revert()`：重新 GET edits+placements，重建 groups，清 dirty。
- `state()` 扩展：`selected`, `authored: { total, editable, edited, removed, extras }`, `getAuthored()` 返回记录摘要，`selectAuthored(id)`, `updateAuthored`, `removeAuthored`, `duplicateAuthored`。
- `window.__mapEditor` 暴露上述方法；不可变 API 保持兼容。

### 6.3 `MapEditor.jsx`

- 左栏"PLACED" 保持；新增 "ORIGINAL MAP OBJECTS" 摘要（可编辑 N 个 / 已改 M 个 / 已删 K 个），列出已修改的原有对象（点击选中、可重置该对象）。
- 右栏 INSPECTOR：选中 authored 时显示 `ORIGINAL · <label>` + 类别/索引，X/Z、YAW/SCALE（按 supports 禁用）、DELETE / DUPLICATE（按 supports 禁用/隐藏）、"RESET THIS OBJECT"；放置物面板不变。
- 顶栏 SAVE 同时保存两种修改；dirty 指示合并；保存 toast 显示两个文件/数量；REVERT 合并。
- 快捷键不变；给 authored 拖拽/选中加提示文案。

## 7. 验证要求

1. `node scripts/check.mjs`、`npm run check:maps` 绿。
2. `npm run qa:editor-api` 扩展后全绿（含 edits 路由/校验/原子写/沙箱）。
3. `npm run build:html`（游戏 bundle 含空 edits 部件）、`npm run build:tools` 通过。
4. 浏览器（GPU）：编辑器启动后 authored 记录数 = 期望（v1≈189 / v2≈276）；编辑器场景（skip+逐实例重建）与正常地图场景在相同相机下视觉一致（截图对比）；可选中/移动/旋转/缩放/删除/复制至少每类一个样本；保存写沙箱 edits.json 内容正确；重载编辑器后从 server edits 恢复变换。
5. Live E2E（真实源码，备份→修改→验证→逐字节还原）：把 outpost-07 一个 crate 移动 + 删除一个 barrel 写入真实 edits.json → 地图查看器 automation 加载世界，断言 `window.__worldBuilt.data.layout.crates[i]` 变换、碰撞盒随动、`data.layout` 数量减少；截图；还原 edits.json 验证字节一致。
6. `npm run qa:devtools` 全绿（新增编辑器 authored 流程）；`npm run qa:standalone` 不回归。

## 8. 已知限制

- v1 地图（outpost/test-range）的边界/中门/隧道/柱廊等程序化结构仍不可编辑；岛屿地面草/蕨/藤/灌木为烘焙背景。
- 原生作者模型旋转/缩放仅限类别支持（表格）；hero 与 tuple 类别只支持移动。
- 无撤销/多选；`edits.json` 为覆盖层，不直接改写原始 props/architecture（删除原始数据请手动改 JSON）。
- 编辑器逐实例组较多（岛屿 >400 组），draw calls 高属预期（dev-only）。
