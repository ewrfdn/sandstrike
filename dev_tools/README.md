# SANDSTRIKE // DEV TOOLS

开发期工具集，与游戏源码 `src/` **平级**、彼此独立。游戏（`index.html` + `src/`）不 import 这里的任何文件，也不会把 React / 查看器代码打进发行包；本目录只服务开发与 QA。

```
dev_tools/
  README.md            ← 本文件
  MAP_EDITOR_SPEC.md   ← v1 地图编辑器设计/契约（放置物 placements.json）
  MAP_EDITOR_V2_SPEC.md ← v2 地图编辑器设计/契约（原有对象 edits.json 覆盖层）
  MAP_EDITOR_V2_1_SPEC.md ← v2.1 增量（Y 高度视觉抬升 / 包围盒拾取 / Ctrl+D）
  ui/                  ← Vite + React 应用（模型查看 / 地图查看 / 地图编辑）
    index.html
    vite.config.mjs    ← three/addons alias + 挂载 /api/editor 中间件
    src/
      main.jsx         ← React 入口
      App.jsx          ← 应用外壳：顶部标签 + 两个 viewer + 编辑器
      app.css          ← 共享设计 token / 布局
      api/
        editor-client.js ← 编辑器 server API 客户端（fetch/save placements + edits）
      components/
        ModelViewer.jsx / .css   ← 模型查看面板（搜索 / 分组 / 列表 / 视角 / 姿态）
        MapViewer.jsx   / .css   ← 地图查看面板（地图切换 / 自由摄像机 / HUD / EDIT 入口）
        MapEditor.jsx   / .css   ← 地图编辑器（模型库 / 原有对象 / 属性检查 / 保存）
      stage/
        model-stage.js           ← 隔离模型舞台（framework-free）
        map-stage.js             ← 真实地图 + 自由摄像机（framework-free）
        map-editor-stage.js      ← 编辑器舞台 v2（放置物 + 原有对象选中/拖拽/覆盖层）
        authored-layer.js        ← 原有对象逐实例重建（每实例一个 Group，供编辑器选中）
  server/              ← 本地编辑 server：读写 src/config/maps/<id>/placements.json + edits.json
```

> 原有对象的类别/能力注册表在游戏数据层 `src/world/data/editable.js`（纯数据、无 three），由编辑器与编辑 server 共用；v2.1 的 `supports.height`（Y 视觉抬升）也在这里定义。

## 运行

```bash
npm install            # 首次：安装 vite / react（已在 devDependencies）
npm run dev:tools      # Vite 开发服务器 → http://127.0.0.1:5199/（内含 /api/editor）
```

- 模型查看：`http://127.0.0.1:5199/`（或 `?tab=models&m=<modelId>` 直达某个模型）
- 地图查看：`http://127.0.0.1:5199/?tab=map&map=<mapId>`；点左侧 **EDIT LAYOUT / 编辑布置** 进入地图编辑器
- 地图编辑：`http://127.0.0.1:5199/?tab=editor&map=<mapId>`（v2.1：布置物 + 原有地图对象 + Y 高度）
- 渲染质量：URL 加 `?quality=medium|high|ultra`（默认 high）
- `npm run build:tools`：静态构建到 `dev_tools/ui/dist/`（gitignored），`npm run preview:tools` 预览。
- `npm run qa:devtools`：Playwright 冒烟测试（自动起 Vite、校验两个 viewer + 地图编辑器；覆盖放置物与原有对象的 SAVE/回读、原有对象 Y 抬升、Ctrl+D 快速复制，写入 `.scratch/` 沙箱，不动真实源码）。
- `npm run qa:editor-api`：纯 Node 的编辑 server API 测试（placements + edits（含 y）的路由 / 校验 / 原子写 / 路径穿越；136 项检查）。
- `npm run editor:server`：单独启动编辑 server（`:5280`；平时不需要，Vite 已内置同源挂载）。

### 模型查看 MODEL VIEWER

在隔离舞台上逐个预览 `src/models/` 里的所有模型（机器人 / 武器 / 世界道具）：

- 左侧：搜索、分组筛选、模型列表；支持 URL `?m=<id>` 直达。
- 画布：拖动旋转、滚轮缩放、双击复位；`1`–`5` 预置视角（3/4 / FRONT / SIDE / BACK / TOP）。
- `POSE` 行：机器人 BASE / AIM / WALK，武器与手持道具 BARE / HELD；`P` 键循环。
- 底部信息条：模型尺寸 / 三角面数 / 包围盒 / 当前轨道角度与缩放。
- 自动化：`?automation=1&tab=models` 全屏只有画布，并暴露 `window.__stage`（`scripts/model-shots.mjs` 使用）。

### 地图查看 MAP VIEWER

用游戏**真实的**地图数据（`src/config/maps/` + `src/world/`）构建整张地图，并用一台可自由移动的摄像机查看：

- 左侧：地图列表（outpost-07 / test-range / island-01 …）、摄像机速度、RESET CAMERA、操作提示。
- 摄像机：鼠标拖动看四周，`WASD` 前后左右，`Q/E` 下降/上升，`Shift` 加速，滚轮调速度，`R` 回到出生点。
- HUD：地图名 / 风格、坐标 / 朝向 / FPS / draw calls / 三角形 / 速度；地图构建时显示进度。
- 自动化：`?automation=1&tab=map&map=<id>` 全屏只有画布，并暴露 `window.__mapStage`。

### 地图编辑 MAP EDITOR（v2.1：布置物 + 原有地图对象 + Y 高度）

从 MAP VIEWER 点 **EDIT LAYOUT / 编辑布置** 进入（或 `?tab=editor&map=<mapId>` 直达）。v2 在 v1 放置功能之上，允许**直接编辑地图原有的独立摆放对象**（箱子/桶/棕榈/建筑/摊位/村落/遗迹/海岸模型…），改动通过 `edits.json` 覆盖层保存，原始 `props.json` / `architecture.json` 不动。v2.1 增量：原有对象可调 **Y 高度**（纯视觉抬升，碰撞/出生点留原地）、稀疏/无碰撞体对象可用包围盒抓取、`Ctrl+D` 快速复制（详见 [`MAP_EDITOR_V2_1_SPEC.md`](MAP_EDITOR_V2_1_SPEC.md)）。

- **左栏**：MODEL LIBRARY（搜索 / 分组；点模型 = 放到相机注视的地面点并选中，或直接**拖拽进场景**放到落点）+ `PLACED` 已放置列表 + **ORIGINAL OBJECTS** 摘要：TOTAL / EDITED / REMOVED / EXTRAS 计数，列出已修改的原有对象（状态 EDITED / REMOVED / EXTRA；抬升过的对象行额外显示 y），点击选中、`×` 重置单个对象。地图就绪后约 190（outpost-07）/ 257（island-01）个原对象可编辑，随地图数据变化。
- **中栏**：真实地图 + 可自由移动的观察摄像机；默认（及 `R` 复位）是 **45° 俯视总览**，便于布置整张图；左键点选放置物**或原有对象**、按住已选对象拖动改位置（空白处拖动 = 转视角）。拾取在网格 raycast 未命中时会用候选 Group 的 `Box3` 沿射线求交兜底，所以稀疏/无碰撞体的对象（`hero.aLongShade` / `aPlatform`、树冠、旗帜等）在包围盒范围内也能点选拖动；真正空白处仍保持取消选择/转视角。`Delete` 删除、`[`/`]` 旋转 15°、`G` 落地（仅放置物）、`Ctrl+D` 快速复制当前选中对象到旁边（沿 X +0.8m，保留 y/ry/s 并自动选中副本）、`Esc` 取消选中、`Ctrl+S` 保存。
- **右栏 INSPECTOR**：
  - 放置物（v1 行为不变）：MODEL（只读）、X/Y/Z、YAW、SCALE、GROUND SNAP、DUPLICATE、DELETE。
  - **原有对象**：`ORIGINAL · <标签>` + 类别 id / 原始索引（extra 显示复制来源）；**X/Y/Z 网格**：X/Z 始终可改；Y 只在 `supports.height` 的数组类别启用（hero 禁用并提示「该类别不支持高度」），且下方固定注明「Y = 视觉抬升（碰撞仍在原地）/ visual lift only — collision stays at ground XZ」；YAW / SCALE 按类别能力启用（不支持时 disabled 并提示 move-only / unsupported）；DELETE 除 hero 外可用，DUPLICATE 仅数组类别；**RESET THIS OBJECT** 撤销该对象的内存覆盖。
- **类别能力**：唯一来源是 `src/world/data/editable.js` 的 `EDITABLE_CATEGORIES`（v1 22 类 / v2 26 类）。默认 `yaw/scale=false`、`remove/duplicate/height=true`；hero 类别例外（不可删/复制/不支持高度，仅移动，truck 可 yaw）；tuple 类别可删/复制但不可旋转/缩放；高度仅数组类别（v1 13 个数组类 / v2 25 个数组类；hero 全部不支持）。完整表见 [`MAP_EDITOR_V2_1_SPEC.md`](MAP_EDITOR_V2_1_SPEC.md) §1 与 [`MAP_EDITOR_V2_SPEC.md`](MAP_EDITOR_V2_SPEC.md) §3。
- **数据文件**：`placements.json`（放置物，visual-only 无碰撞）不变；`edits.json`（`{ version, edits:[{target,x,y,z,ry,s,removed?}], extras:[{target,from,x,y,z,ry,s}] }`，`y` 可选）只存覆盖，`target` 的索引基于**原始 layout 顺序**。数据层在 layout 构造后、碰撞盒/出生点推导前应用 XZ/ry/s 覆盖，所以移动/删除/复制的对象碰撞盒自动跟随；`y` 是**纯视觉抬升**：碰撞/出生点推导完成后对象才从 layout 摘出，由 `src/world/lifted.js` 重建为抬高的独立 Group（`world.liftedCount / liftedGroups`），碰撞盒/敌人出生点仍在原地面 XZ。编辑器以 `includeEdits:false` 加载原始 layout 再叠加内存编辑，authored 记录 `base.y = 0`、`current.y` 来自 edits。
- **保存语义**：内存优先；`SAVE` 先 PUT `edits.json`（若有改动）再 PUT `placements.json`（若有改动），toast 显示实际写入的文件与数量；`REVERT` 从 server 重读两者；dirty = 放置物改动 + 原有对象覆盖；离开编辑器带未保存修改会提示。
- **自动化**：`?automation=1&tab=editor` 全屏只有画布并暴露 `window.__mapEditor`；`state()` 增加 `selected` / `selectedAuthoredId` / `authored:{total,editable,edited,removed,extras}` / `authoredGroups` / `placementsDirty` / `editsDirty`，方法 `getAuthored()`、`selectAuthored(id)`、`updateAuthored(id,patch)`（patch 含 `y`）、`removeAuthored(id)`、`duplicateAuthored(id)`、`resetAuthored(id)`。`scripts/dev-tools-smoke.mjs` 覆盖选中/移动/旋转/缩放/删除/复制 + Y 抬升保存/重载 + 放置物与原有对象的 Ctrl+D + SAVE 回读（写 `.scratch/` 沙箱）。
- 设计/接口细节见 [`MAP_EDITOR_V2_1_SPEC.md`](MAP_EDITOR_V2_1_SPEC.md)、[`MAP_EDITOR_V2_SPEC.md`](MAP_EDITOR_V2_SPEC.md)（v1 放置物见 [`MAP_EDITOR_SPEC.md`](MAP_EDITOR_SPEC.md)）。

只读 / 限制（v2.1）：

| 项目 | 说明 |
| --- | --- |
| 地形 / 天空 / 贴花（dressing） | 不是独立模型实例，不可单独编辑 |
| v1 前哨程序化结构 | 边界墙/边界环、中门、B 隧道、柱廊+纪念碑、pipeline 管线、watchtower、散置木料/废料（looseProps）等仍不可编辑 |
| 岛屿地面散件 | `grassTufts` / `fernClumps` / `vineDrapes` / `bushes` 烘焙为背景 |
| 能力限制 | hero 仅移动（truck 可 yaw）、不支持高度；tuple 类别不可旋转/缩放；放置物仍无碰撞 |
| Y 高度（v2.1） | 纯视觉抬升：碰撞盒 / 敌人出生点仍留在原地面 XZ（不会悬空，也不改出生点）；hero 类别不支持 |
| 通用 | 无撤销/多选；edits 是布局/碰撞覆盖层，不重建 navmesh；要真正删除原始数据请直接改 JSON |

> v2 同时修复两处保真问题：`src/models/world/stall.js` / `low-wall.js` 现在遵循 layout 的 `ry`（island-01 视觉与碰撞一致），island-01 的 campfire 现在会实际构建。

## 架构约定

- **stage 与 UI 分离**：`stage/*.js` 是纯 Three.js 模块（可被 Node 之外的浏览器脚本 / 未来 server 端复用），React 组件只负责状态、面板与 HUD。游戏源码里的模型/世界构建函数直接 import，不复制一份。
- **复用 vendored Three.js**：`vite.config.mjs` 把 `three` / `three/addons/*` alias 到仓库的 `vendor/three/`，与游戏 `index.html` 的 importmap 指向同一份文件。
- **不在游戏里挂链接**：开发工具通过 `npm run dev:tools` 单独启动，游戏 `?dev` 模式不再生成查看器入口。
- **编辑 server 同源挂载**：`dev_tools/server/index.mjs` 实现 `GET/PUT /api/editor/maps/:id/placements` 与 `.../edits` 等路由，由 Vite 插件在开发/预览时挂到同一端口（无 CORS）；也可 `node dev_tools/server/index.mjs` 独立跑（:5280）。它只写 `src/config/maps/<id>/placements.json` 与 `edits.json` 两个文件，默认只监听 127.0.0.1，写盘用「临时文件 + rename」原子替换，并做 map id 白名单 + 路径穿越防护；`edits` 的 PUT 会先拿**原始地图数据**校验 target/类别/索引/能力（v2.1 的 `y`：范围 [-20, 200]、仅 `supports.height` 类别、不能与 `removed:true` 同用）。`MAP_EDITOR_MAPS_ROOT` 可把写盘根指向沙箱（QA 用）。
- **原有对象覆盖层**：可编辑类别注册在游戏数据层 `src/world/data/editable.js`（纯数据，无 three）；数据适配器在 layout 构造后、碰撞/出生点推导前应用 `edits.json` 的 XZ/ry/s 覆盖，因此碰撞盒跟着对象走。编辑器用 `createWorld({ skipPlacements:true, skipEdits:true, skipBuilders })` 跳过这些构建单元，再由 `stage/authored-layer.js` 逐实例重建（每实例一个 `THREE.Group`，`current.y` 直接写到 wrapper）以便点选/拖拽，保证编辑器画面与游戏一致。
- **v2.1 视觉抬升（运行时）**：`applyLayoutEdits()` 返回 `{ layout, lifted }`（`lifted = [{categoryId, entry, y}]`，`y` 不写进 layout）。适配器顺序是 **apply XZ 覆盖 → 推导碰撞盒/敌人出生点 → `detachLiftedLayoutObjects()` 摘出被抬升对象 → `data.lifted`**，所以碰撞/出生点留在原地面 XZ；`createWorld()` 在构建结束时由 `src/world/lifted.js` 用单实例构建器把每个 lifted 对象重建为独立 Group 并 `position.y = y`（`world.liftedCount / liftedGroups`，空覆盖层零开销）。编辑器不跑这条链路——`authored-layer.js` 自己处理 y。
- **加载校验（v2.1）**：覆盖层是**用户数据**，`loadMap()` 分别校验——base layout 用 **pristine**（剥掉 edits）normalise 后走 `validateMapData()`，覆盖层文档单独走 `validateEditsForFormat()`（shape / `y` / 每格式类别），normalised 结果再走 `validateMapEdits()`（`data.edits` + `data.lifted` 计划）。因此保存的覆盖层可把对象移到地图边界之外，不会把整张地图判为 invalid。

## 新增一个 viewer

1. 在 `dev_tools/ui/src/stage/` 加一个 framework-free 的 stage 模块（返回 API，负责 renderer/场景/循环/焦点输入）。
2. 在 `dev_tools/ui/src/components/` 加一个 React 组件（canvas + 面板 + HUD），并在 `App.jsx` 的顶栏加一个标签。
3. 需要自动化就用 `?automation=1` 分支只渲染 canvas，并挂一个 `window.__<name>` 句柄。
4. 在 `dev_tools/README.md` 和根 `README.md` 里补一条说明。

## 与发行包的关系

单文件发行包（`npm run build:html`）只打包 `index.html` + `src/main.js` + `styles.css`，产物在 `dist/sandstrike.html`；**不含**本目录。不要把游戏逻辑写进 dev tools，也不要在 `src/` 里 import `dev_tools/`。
