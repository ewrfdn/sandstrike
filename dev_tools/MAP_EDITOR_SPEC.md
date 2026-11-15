# SANDSTRIKE // MAP EDITOR — v1 设计与契约

> 路线图 v1：**只做「布置模型」**（放置 / 选中 / 移动 / 旋转 / 缩放 / 删除 / 保存）。
> 暂不做：地形/建筑编辑、碰撞体编辑、撤销栈、多人协作、在线预览服务端渲染。
> 编辑入口：地图查看器（MAP VIEWER）→「EDIT LAYOUT / 编辑布置」。
> 所有修改默认**只在内存中**；点 **SAVE** 才由本地 server 写回源码 JSON。

## 1. 总体结构

```
浏览器 (Vite :5199)                          Node (同一 Vite 进程内的 /api/editor)
┌─────────────────────────────┐              ┌──────────────────────────────────┐
│ MapViewer  ──[EDIT]──▶ MapEditor │  fetch   │ dev_tools/server/index.mjs       │
│   (只读查看)                │  ────────▶  │  GET  .../maps                    │
│                             │             │  GET  .../maps/:id/placements     │
│ MapEditor                   │             │  PUT  .../maps/:id/placements     │
│  ├ 左：模型库 + 已放置列表   │             │  (原子写 src/config/maps/<id>/   │
│  ├ 中：3D 场景 + 选中框/拖拽 │             │   placements.json)               │
│  └ 右：选中对象属性面板      │             └──────────────────────────────────┘
└─────────────────────────────┘
          │ 读取
          ▼
  src/world/placements.js  ← 游戏与编辑器共用：按 placements 数据构建模型实例
  src/config/maps/<id>/placements.json  ← 唯一写入的源码文件
```

## 2. 数据契约（新地图部件 `placements.json`）

每张地图文件夹新增一个部件 `placements.json`（`map.json.parts.placements` 声明，注册表静态 import）：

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
| `model` | string | `MODEL_CATALOG` 的 id；只有 `kind === 'world'` 且带 `build()` 的模型可放置 |
| `x` / `y` / `z` | number | 世界坐标（米）；`y` 是模型底面高度，缺省 0 |
| `ry` | number | 绕 Y 轴旋转（弧度），缺省 0 |
| `s` | number | 均匀缩放，缺省 1，范围 0.05–10 |

- 服务端只写这个文件；写成可读格式：2 空格缩进、字段顺序 `model,x,y,z,ry,s`、结尾换行。
- 数据层规范化后是 `ctx.data.placements: Array<{model,x,y,z,ry,s}>`；坏条目（缺 model / 非数字坐标）在校验中报错，运行时跳过。
- **v1 放置物没有碰撞体**（visual-only）。后续版本再在 placements 里加 `collide`/footprint。

## 3. 运行时（游戏）支持

### 3.1 `src/world/placements.js`（新增，游戏与 dev tools 共用）

```js
export const PLACEMENT_DEFAULTS = Object.freeze({ y: 0, ry: 0, s: 1 });
export const PLACEMENT_LIMITS = Object.freeze({ min: -500, max: 500, minScale: 0.05, maxScale: 10 });

/** 可放置模型清单（MODEL_CATALOG 中 kind==='world' 且有 build 的条目）。 */
export function getPlaceableModels(); // -> [{ id, label, group, kind }]

/** 地面高度采样：island 用 world.groundHeight(x,z)；否则向下 raycast ctx.ground；兜底 0。 */
export function sampleGroundHeight(world, x, z); // -> number

/**
 * 用世界构建上下文把一个 placement 实例化成 THREE.Group（模型底面在 group.y=0，
 * 已按 ry / s 变换好）。编辑器与游戏共用同一份逻辑，保证所见即所得。
 * 实现方式同 dev 模型舞台：独立 ctx（共享 world 的 tex/materials/renderer，stage:true）
 * → entry.build(ctx) → 批处理 flush 到一个 Group → 摆放到 x/y/z + ry + s。
 */
export function buildPlacementGroup(worldCtx, placement); // -> THREE.Group | null

export function disposePlacementGroup(group);

/** createWorld 内调用：把 ctx.data.placements 全部构建进 ctx.scene。 */
export function buildPlacements(ctx); // -> { count, groups }
```

### 3.2 `src/world/index.js` 改动

- `createWorld(scene, renderer, { quality, onProgress, mapId, skipPlacements = false })`
  - `ctx.options = { skipPlacements }`；
  - 两种风格分支之后、`flush` 之前：`report(0.9, 'PLACING EDITOR PROPS'); buildPlacements(ctx);`
  - 结果记录 `ctx.placementGroups`、`ctx.placementCount`；
  - `world.placementCount`；
  - `world.debug.ctx` getter（返回构建上下文；编辑器用它拿 tex/materials/renderer/quality）；
  - `world.groundHeight` 已存在（island 才有），保持。

### 3.3 数据层改动

- `src/config/maps/index.js`：三张地图各 import `./<id>/placements.json`，加入 `parts`。
- 三张地图：`map.json.parts.placements = "placements.json"`；新增 `placements.json`（初始 `{ "version": 1, "placements": [] }`）。
- `src/world/data/formats/v1.js` / `v2.js`：读取 `parts.placements`，规范化后放入 `ctx.data.placements`（共用 schema 里的 `normalizePlacements`）。
- `src/world/data/index.js` `validateMapData()`：校验 `data.placements` 结构（model 字符串、坐标/角度/缩放有限、s 范围）。
- `scripts/world-check.mjs`：`REQUIRED_PARTS` 加 `placements`；注册表 parts 一致性检查自动覆盖。
- `src/config/maps/README.md`：补 `placements.json` 文档（可交给文档任务）。

## 4. Server 契约（`dev_tools/server/`）

`dev_tools/server/index.mjs`（Node 内置 `http`/`fs`/`path`，无新依赖）：

```js
export function createEditorApi({ mapsRoot }); // -> connect 风格中间件 (req,res,next)
export async function startEditorServer({ port = 5280, mapsRoot }); // 独立进程模式
// node dev_tools/server/index.mjs 直接运行时启动 :5280
```

- 默认 `mapsRoot = <repo>/src/config/maps`；环境变量 `MAP_EDITOR_MAPS_ROOT` 可覆盖（测试沙箱用）。
- 路由（同源挂载于 Vite，无 CORS）：
  - `GET  /api/editor/health` → `{ ok:true, mapsRoot }`
  - `GET  /api/editor/maps` → `{ maps:[{id,name,subtitle,format}] }`（扫描含 map.json 的文件夹）
  - `GET  /api/editor/maps/:id/placements` → `{ ok:true, mapId, file, relativeFile, version, placements }`（文件缺失 → placements: []）
  - `PUT  /api/editor/maps/:id/placements`（body `{ version?, placements }`）→ 校验 + 原子写（临时文件 + rename）→ `{ ok:true, mapId, file, relativeFile, count, bytes }`
  - 其它方法 405；非法 JSON/校验失败 400 `{ ok:false, error, issues? }`。
- 校验：mapId 白名单（目录存在且有 map.json）；`placements` 数组 ≤ 2000；每项仅允许 `model,x,y,z,ry,s`；`model` 非空字符串 ≤ 64；数值有限且 x/y/z ∈ [-500,500]、s ∈ [0.05,10]；`ry` 任意有限值。路径解析后必须仍在 mapsRoot 内（防穿越）。
- `dev_tools/ui/vite.config.mjs`：加一个 Vite 插件，`configureServer` + `configurePreviewServer` 上挂 `createEditorApi(...)`；mapsRoot 读取 `MAP_EDITOR_MAPS_ROOT`。这样 `npm run dev:tools` 单进程即可用 API。
- `scripts/map-editor-api-test.mjs`：纯 Node 测试（临时沙箱、随机端口）覆盖 GET/PUT/校验失败/路径穿越/文件内容；`npm run qa:editor-api`。

## 5. 编辑器 UI 契约（dev tools）

### 5.1 入口与 App

- `MapViewer` 新 prop `onEdit(mapId)`：侧边栏 `EDIT LAYOUT / 编辑布置` 按钮（地图就绪后才可用）。
- `App.jsx`：`editor` state；进入后渲染 `MapEditor`（覆盖编辑器页面，带返回按钮）；`?tab=editor&map=<id>` 深链接；`automation` 模式下 `?tab=editor&automation=1` 只渲染画布。

### 5.2 `dev_tools/ui/src/stage/map-editor-stage.js`

`createMapEditorStage({ canvas, quality, mapId, onProgress, onError, onSelectionChange, onPlacementsChange, onStatus })`：

- 内部复用 `createMapStage`（新增 `worldOptions` 参数转发给 `createWorld`，编辑器传 `{ skipPlacements: true }`；新增 `interaction` 钩子，见下）。
- 启动：`loadMap(mapId)` → `fetchPlacements(mapId)` → 用 `buildPlacementGroup(worldCtx, p)` 建到编辑器 Group → 选中框 `THREE.BoxHelper`。
- 交互：左键点模型 = 选中；按住已选模型拖拽 = 沿水平面移动（相机不转）；空白处拖拽 = 相机环视（保留原自由摄像机）；`Delete` 删除、`[`/`]` 旋转 15°、`G` 落地、`Esc` 取消选中、`Ctrl+S` 保存。
- 状态：`state() -> { ready, mapId, mapName, placements, selectedIndex, dirty, saving, calls, triangles, fps, lastSave }`；
  方法：`addPlacement(modelId)`, `updatePlacement(index, patch)`, `removePlacement(index)`, `select(index|null)`, `getPlacements()`, `isDirty()`, `save()`, `revert()`, `setActive(bool)`, `resize()`, `setSpeed(n)`, `resetCamera()`, `dispose()`。
- 自动化句柄：`window.__mapEditor = controller`（dispose 时清理）。
- 地面吸附：`const world = stage.debug.world; sampleGroundHeight(world, x, z)`。
- 保存：`savePlacements(mapId, placements)` → 成功后 `dirty=false`，记录 `lastSave`（文件路径 + 字节数）；失败抛错给 UI。

### 5.3 `MapEditor.jsx` / `MapEditor.css`

- 顶栏：`← 返回查看器`、`MAP EDITOR`、地图名/id、dirty 标记、`REVERT`、`SAVE`（dirty 时可点）。
- 左栏：模型库（搜索 + 分组 chips + 可放置模型列表，点击 = 放到相机注视点并选中）+ 已放置列表（数量、点击选中、删除按钮）。
- 右栏：选中对象属性（model 只读、X/Y/Z 数字输入、YAW 滑杆+数字、SCALE 滑杆+数字、GROUND SNAP、DUPLICATE、DELETE）；未选中显示操作提示。
- 中栏：画布 + 选中框 + 底部状态（相机坐标/FPS/calls/tris/放置数/dirty）+ 加载进度遮罩 + 保存结果/错误提示。
- 一致性：沿用 dev tools 暗色 token；样式前缀 `.mpe-`。

### 5.4 `map-stage.js` 增量（向后兼容）

- 构造参数新增 `worldOptions`（对象，透传给 `createWorld`）与 `interaction`（`{ onPointerDown, onPointerMove, onPointerUp, onDeactivate }`）。
- 事件顺序：`onPointerDown` 返回 `true` 时吞掉本次指针（不启动相机拖拽）；move/up 始终先转给 `interaction`。
- 不改变现有 viewer 行为（不传 interaction 时完全等价）。

## 6. 验证（必须全部通过）

1. `npm run qa:editor-api`：server 路由/校验/写盘/沙箱路径全部通过。
2. `npm run qa:devtools`（扩展）：地图查看器 → 点 EDIT → 编辑器就绪；左栏点模型新增；拖拽/API 移动；属性修改；SAVE 写入沙箱 placements.json 并校验内容；REVERT 恢复；返回查看器后重新加载地图能看到保存的放置物（`window.__worldBuilt.placementGroups.length`）。
3. `npm run check`、`npm run build:html`、`npm run qa:standalone`、`npm run build:tools` 不回归。
4. 编辑器测试必须使用 `MAP_EDITOR_MAPS_ROOT` 沙箱副本，绝不改写真实 `src/config/maps`。

## 7. 非目标 / 后续

- v1：无碰撞体、无撤销/重做、不能改已有 authored 道具（`props.json` 的桶布局保持不变，编辑器只管理 `placements.json`）。
- v2 候选：碰撞 footprint、撤销栈、拖拽旋转手柄、多选、网格吸附、模型变体、地图切换、server 内校验模型 id（需要 Node 可用的模型清单）。
