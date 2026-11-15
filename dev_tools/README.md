# SANDSTRIKE // DEV TOOLS

开发期工具集，与游戏源码 `src/` **平级**、彼此独立。游戏（`index.html` + `src/`）不 import 这里的任何文件，也不会把 React / 查看器代码打进发行包；本目录只服务开发与 QA。

```
dev_tools/
  README.md            ← 本文件
  MAP_EDITOR_SPEC.md   ← v1 地图编辑器设计/契约（数据 + server + UI）
  ui/                  ← Vite + React 应用（模型查看 / 地图查看 / 地图编辑）
    index.html
    vite.config.mjs    ← three/addons alias + 挂载 /api/editor 中间件
    src/
      main.jsx         ← React 入口
      App.jsx          ← 应用外壳：顶部标签 + 两个 viewer + 编辑器
      app.css          ← 共享设计 token / 布局
      api/
        editor-client.js ← 编辑器 server API 客户端（fetch placements / save）
      components/
        ModelViewer.jsx / .css   ← 模型查看面板（搜索 / 分组 / 列表 / 视角 / 姿态）
        MapViewer.jsx   / .css   ← 地图查看面板（地图切换 / 自由摄像机 / HUD / EDIT 入口）
        MapEditor.jsx   / .css   ← 地图编辑器（模型库 / 选中属性 / 保存）
      stage/
        model-stage.js           ← 隔离模型舞台（framework-free）
        map-stage.js             ← 真实地图 + 自由摄像机（framework-free）
        map-editor-stage.js      ← 编辑器舞台（选中 / 拖拽 / 属性 / 保存）
  server/              ← 本地编辑 server：读写 src/config/maps/<id>/placements.json
```

## 运行

```bash
npm install            # 首次：安装 vite / react（已在 devDependencies）
npm run dev:tools      # Vite 开发服务器 → http://127.0.0.1:5199/（内含 /api/editor）
```

- 模型查看：`http://127.0.0.1:5199/`（或 `?tab=models&m=<modelId>` 直达某个模型）
- 地图查看：`http://127.0.0.1:5199/?tab=map&map=<mapId>`；点左侧 **EDIT LAYOUT / 编辑布置** 进入地图编辑器
- 地图编辑：`http://127.0.0.1:5199/?tab=editor&map=<mapId>`
- 渲染质量：URL 加 `?quality=medium|high|ultra`（默认 high）
- `npm run build:tools`：静态构建到 `dev_tools/ui/dist/`（gitignored），`npm run preview:tools` 预览。
- `npm run qa:devtools`：Playwright 冒烟测试（自动起 Vite、校验两个 viewer + 地图编辑器；编辑器的 SAVE 写入 `.scratch/` 沙箱，不动真实源码）。
- `npm run qa:editor-api`：纯 Node 的编辑 server API 测试（路由 / 校验 / 原子写 / 路径穿越）。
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

### 地图编辑 MAP EDITOR（v1：布置模型）

从 MAP VIEWER 点 **EDIT LAYOUT / 编辑布置** 进入（或 `?tab=editor&map=<mapId>` 直达）。v1 只做「模型布置」：

- **左栏**：可放置模型库（搜索 / 分组；点模型 = 放到相机注视的地面点并选中，或直接把模型**拖拽进场景**放到落点）+ 已放置对象列表。
- **中栏**：真实地图 + 可自由移动的观察摄像机；默认（及 `R` 复位）是 **45° 俯视总览**，便于布置整张图；左键点选模型、按住已选模型拖动改位置（空白处拖动 = 转视角）；`Delete` 删除、`[`/`]` 旋转 15°、`G` 落地、`Esc` 取消选中、`Ctrl+S` 保存。
- **右栏**：选中对象属性：模型（只读）、X/Y/Z、YAW、SCALE、GROUND SNAP、DUPLICATE、DELETE。
- **内存优先**：所有修改只在浏览器内存中，`SAVE` 才通过本地 server 写回 `src/config/maps/<id>/placements.json`；`REVERT` 丢弃未保存修改；离开编辑器时有未保存修改会提示。
- **数据文件**：每张地图新增一个 `placements.json` 部件（`{ version, placements:[{model,x,y,z,ry,s}] }`），游戏运行时由 `src/world/placements.js` 实例化，因此保存后的布置在正常地图查看/游戏里都能看到。v1 的放置物暂时没有碰撞体。
- 设计/接口细节见 [`MAP_EDITOR_SPEC.md`](MAP_EDITOR_SPEC.md)。

## 架构约定

- **stage 与 UI 分离**：`stage/*.js` 是纯 Three.js 模块（可被 Node 之外的浏览器脚本 / 未来 server 端复用），React 组件只负责状态、面板与 HUD。游戏源码里的模型/世界构建函数直接 import，不复制一份。
- **复用 vendored Three.js**：`vite.config.mjs` 把 `three` / `three/addons/*` alias 到仓库的 `vendor/three/`，与游戏 `index.html` 的 importmap 指向同一份文件。
- **不在游戏里挂链接**：开发工具通过 `npm run dev:tools` 单独启动，游戏 `?dev` 模式不再生成查看器入口。
- **编辑 server 同源挂载**：`dev_tools/server/index.mjs` 实现 `GET/PUT /api/editor/...`，由 Vite 插件在开发/预览时挂到同一端口（无 CORS）；也可 `node dev_tools/server/index.mjs` 独立跑。它只写 `src/config/maps/<id>/placements.json`，默认只监听 127.0.0.1，写盘用「临时文件 + rename」原子替换，并做 map id 白名单 + 路径穿越防护。`MAP_EDITOR_MAPS_ROOT` 可把写盘根指向沙箱（QA 用）。

## 新增一个 viewer

1. 在 `dev_tools/ui/src/stage/` 加一个 framework-free 的 stage 模块（返回 API，负责 renderer/场景/循环/焦点输入）。
2. 在 `dev_tools/ui/src/components/` 加一个 React 组件（canvas + 面板 + HUD），并在 `App.jsx` 的顶栏加一个标签。
3. 需要自动化就用 `?automation=1` 分支只渲染 canvas，并挂一个 `window.__<name>` 句柄。
4. 在 `dev_tools/README.md` 和根 `README.md` 里补一条说明。

## 与发行包的关系

单文件发行包（`npm run build:html`）只打包 `index.html` + `src/main.js` + `styles.css`，产物在 `dist/sandstrike.html`；**不含**本目录。不要把游戏逻辑写进 dev tools，也不要在 `src/` 里 import `dev_tools/`。
