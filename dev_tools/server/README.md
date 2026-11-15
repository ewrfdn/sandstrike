# SANDSTRIKE // MAP EDITOR SERVER

本地地图编辑 API（v1 布置模型 + v2 原有模型覆盖层）。浏览器里的编辑器 UI（`dev_tools/ui/`）不能写仓库文件，所以由这个 Node 模块提供最小写盘服务；它**只写两个文件**：

```
src/config/maps/<mapId>/placements.json   # v1：编辑器新摆放的模型
src/config/maps/<mapId>/edits.json        # v2：原有地图对象的覆盖层（移动/旋转/缩放/删除/复制）
```

```
浏览器 (Vite :5199)                          Node（同一 Vite 进程内的 /api/editor）
┌─────────────────────────────┐              ┌──────────────────────────────────┐
│ MapEditor ── SAVE ────────▶ │  fetch 同源  │ dev_tools/server/index.mjs       │
│                             │  ────────▶  │  GET  /api/editor/maps            │
│                             │             │  GET  /api/editor/maps/:id/…      │
└─────────────────────────────┘             │  PUT  /api/editor/maps/:id/…      │
                                            └──────────────────────────────────┘
```

设计/契约见 [`../MAP_EDITOR_SPEC.md`](../MAP_EDITOR_SPEC.md) §4、[`../MAP_EDITOR_V2_SPEC.md`](../MAP_EDITOR_V2_SPEC.md) §5 与 [`../MAP_EDITOR_V2_1_SPEC.md`](../MAP_EDITOR_V2_1_SPEC.md) §1；实现只依赖 Node 内置模块（`http` / `fs` / `path` / `crypto`），**没有任何新依赖**。

## 运行方式

### 1. 推荐：随 `dev:tools` 一起启动（同源，无 CORS）

```bash
npm run dev:tools        # Vite :5199，同一端口同时提供 UI 和 /api/editor
```

`dev_tools/ui/vite.config.mjs` 里的 Vite 插件把 `createEditorApi()` 挂到
`configureServer`（dev）和 `configurePreviewServer`（preview）上，因此：

- 浏览器请求 `/api/editor/...` 与页面同源 → 不需要 CORS、不需要 proxy、不需要第二个命令。
- `vite build` **完全不受影响**：插件标记为 `apply: 'serve'`，构建阶段不加载；
  `dev_tools/ui/dist/` 的产物与加入本功能前一致（`npm run build:tools` 可验证）。
- 原有配置（react 插件、`three`/`three/addons` alias、`server.fs.allow`、临时目录
  watch ignore、`DEV_TOOLS_QA` 关闭 HMR、`build.outDir/base`）全部保留。

### 2. 独立进程（脚本 / curl 调试用）

```bash
npm run editor:server    # = node dev_tools/server/index.mjs
# [map-editor-api] listening on http://127.0.0.1:5280/api/editor
# [map-editor-api] maps root: <repo>/src/config/maps
```

只监听 `127.0.0.1`。独立进程模式**不带 CORS 头**，浏览器页面跨端口直连会被浏览器拦截；
它面向脚本、`curl`、`Invoke-WebRequest`。需要在浏览器里用独立的 server 时，请在 Vite 里
自建 proxy，或直接用方式 1。

### 3. 测试

```bash
npm run qa:editor-api    # = node scripts/map-editor-api-test.mjs
```

纯 Node（无 Playwright、无浏览器），在 `.scratch/map-editor-api-test/<uuid>/` 建沙箱地图
（真实 `src/config/maps/outpost-07` + `island-01` 部件的拷贝，只读源目录）、用随机端口起
server，覆盖 routes / placements / edits 读写 / 校验失败 / 路径穿越 / 原子写文件内容 /
损坏文件，结束时清理沙箱并返回 0/1。**不会写入真实 `src/config/maps`**。

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MAP_EDITOR_MAPS_ROOT` | `<repo>/src/config/maps` | 覆盖 maps 根目录（测试 / QA 沙箱用）。Vite 挂载时相对路径按**仓库根**解析；独立进程按当前工作目录解析 —— 建议始终传绝对路径。 |

沙箱必须是「一个目录，里面每张地图一个子目录，子目录含 `map.json`」的结构，例如：

```
<MAP_EDITOR_MAPS_ROOT>/
  island-01/
    map.json            # 必须存在，否则不认为是地图
    props.json          # v2 edits 校验需要：原始地图部件（与 src/config/maps 一致）
    architecture.json
    terrain.json …
    placements.json     # 可选；不存在时 GET 返回 []，PUT 时创建
    edits.json          # 可选；不存在时 GET 返回空数组，PUT 时创建
```

`edits.json` 的 target 校验不是白名单常量，而是用真实地图数据现算的（见下）：
maps 根下的 `map.json` + 声明的部件 JSON 会被对应 format adapter（`src/world/data/formats/v1.js|v2.js`）
重新 normalize，再交给 `src/world/data/editable.js` 的 `listEditableObjects()` 枚举，
得到每张地图**当前**的可编辑类别、原始索引范围与能力表。因此沙箱地图必须带
`props.json` / `architecture.json` 等部件（可以是真实地图的拷贝），否则 PUT 会返回
500 `BAD_MAP_DATA`。

## HTTP API

所有响应都是 JSON。成功响应 `{ ok: true, ... }`；失败响应
`{ ok: false, error, code, issues?, ... }`，并带 `Cache-Control: no-store` /
`X-Content-Type-Options: nosniff`。

### `GET /api/editor/health`

```json
{ "ok": true, "mapsRoot": "D:\\repo\\src\\config\\maps" }
```

用于确认插件已挂载、确认当前生效的 maps 根（错误提示 / QA 探针）。

### `GET /api/editor/maps`

扫描 maps 根下**含 `map.json` 的目录**（不递归、不列文件），按 id 排序：

```json
{
  "ok": true,
  "maps": [
    { "id": "island-01", "name": "ATOLL 09", "subtitle": "碧潮环礁 · 第九区", "format": "sandstrike/map@2" }
  ]
}
```

`map.json` 解析失败时该地图仍会列出（`name` 回退为 id，`subtitle`/`format` 为空串），
不会因为一张坏地图拖垮列表。

### `GET /api/editor/maps/:id/placements`

```json
{
  "ok": true,
  "mapId": "island-01",
  "file": "D:\\repo\\src\\config\\maps\\island-01\\placements.json",
  "relativeFile": "island-01/placements.json",
  "version": 1,
  "placements": [
    { "model": "crate", "x": -2.6, "y": 0, "z": 23.4, "ry": 0.2, "s": 1 }
  ]
}
```

- 文件不存在 → `placements: []`、`version: 1`，**不会创建文件**。
- `relativeFile` 相对 maps 根，统一使用 `/`。
- 已存在的文件会做规范化：`y` / `ry` / `s` 缺省分别补 `0` / `0` / `1`。
- 文件存在但损坏（非 JSON / 顶层不是对象 / `placements` 不是数组 / 条目校验失败 /
  条目数超过 2000）→ **500 `BAD_PLACEMENTS_FILE`**，不返回空数组，避免编辑器把损坏数据
  当空数据保存覆盖掉。

### `PUT /api/editor/maps/:id/placements`

请求体：

```json
{
  "version": 1,
  "placements": [
    { "model": "crate", "x": -2.6, "y": 0, "z": 23.4, "ry": 0.2, "s": 1 }
  ]
}
```

成功响应（`bytes` 是写入文件的 UTF-8 字节数）：

```json
{
  "ok": true,
  "mapId": "island-01",
  "file": "D:\\repo\\src\\config\\maps\\island-01\\placements.json",
  "relativeFile": "island-01/placements.json",
  "count": 1,
  "bytes": 267
}
```

- `version` 可选，必须是正整数；缺省为 `1`。
- 只有显式 PUT 才会写盘；一次请求只写 `placements.json` 一个文件。
- 写盘是**原子的**：同目录 `.placements.json.<pid>.<random>.tmp` → `fsync` → `rename`
  覆盖目标；失败时清理临时文件。临时文件名以 `.tmp` 结尾，正好命中 Vite watcher 的
  ignore 规则，不会触发 HMR / EBUSY。
- 序列化稳定：2 空格缩进、字段顺序 `model,x,y,z,ry,s`、结尾恰好一个换行 → 每次保存
  只有真实改动出现在 diff 里；数字原样写成 JSON number。

### `GET /api/editor/maps/:id/edits`

读取 v2 覆盖层 `edits.json`（原始 `props.json` / `architecture.json` 永远不改）：

```json
{
  "ok": true,
  "mapId": "island-01",
  "file": "D:\\repo\\src\\config\\maps\\island-01\\edits.json",
  "relativeFile": "island-01/edits.json",
  "version": 1,
  "edits": [
    { "target": "island.flora.jungleTrees:0", "x": 12.5, "y": 6.5, "z": -7.5, "ry": 1.25, "s": 2 },
    { "target": "island.shore.canoes:0", "removed": true }
  ],
  "extras": [
    { "target": "island.flora.bambooClumps", "from": 0, "x": -10, "y": 3.75, "z": 4, "ry": 0.5, "s": 1.25 }
  ]
}
```

- 文件不存在 → `edits: []`、`extras: []`、`version: 1`，**不会创建文件**。
- 文件损坏（非 JSON / 顶层不是对象 / `edits` 或 `extras` 不是数组 / 条目结构不合法 /
  超过 5000 / 500 条）→ **500 `BAD_EDITS_FILE`**（带 `issues`）。与 placements 一样，
  绝不把损坏文件当空数据返回，避免编辑器保存时覆盖掉原始覆盖层。
- 已有条目按原样规范化返回（只保留已知字段；`removed` 可为 `true`/`false`，`y` 原样返回）。

### `PUT /api/editor/maps/:id/edits`

请求体（字段都是可选的，缺省为 `1` / `[]` / `[]`）：

```json
{
  "version": 1,
  "edits": [
    { "target": "props.crates:3", "x": 1.25, "y": 2.5, "z": -3.5, "ry": 0.5, "s": 1.25 },
    { "target": "props.looseCrates:0", "removed": true }
  ],
  "extras": [
    { "target": "props.crates", "from": 3, "x": 5, "y": -2.25, "z": 8, "ry": 0.25, "s": 1.5 }
  ]
}
```

成功响应（`count` = edits 条数，`extras` = extras 条数，`bytes` = 文件 UTF-8 字节数）：

```json
{
  "ok": true,
  "mapId": "island-01",
  "file": "D:\\repo\\src\\config\\maps\\island-01\\edits.json",
  "relativeFile": "island-01/edits.json",
  "count": 2,
  "extras": 1,
  "bytes": 412
}
```

- 校验通过后**原子写** `<mapsRoot>/<id>/edits.json`：同目录 `.edits.json.<pid>.<random>.tmp`
  → `fsync` → `rename`；序列化 2 空格、顶层字段顺序 `version,edits,extras`、edit 条目
  `target,x,y,z,ry,s[,removed]`、extra 条目 `target,from,x,y,z,ry,s`、结尾恰好一个换行；
  `y` 只在请求提供时才写出。
- 语义校验使用**沙箱地图的原始数据**：读 `<mapsRoot>/<id>/map.json` 声明的地图部件（忽略
  `edits` / `placements` 部件），跑对应 format adapter 的 `normalize()`，再
  `listEditableObjects()` 得到合法的类别 / 索引范围 / 能力表。原始 JSON 与 `edits.json`
  都不需要存在于沙箱的其它位置。
- 校验失败**不会写盘**，失败响应带 `{ ok:false, error, code, issues:[{index,field,message}] }`。
- v2.1 `y` 是**纯视觉抬升**（相对原地面摆放的米数）：运行时把该实例从 layout 摘出、单独构建成
  一个 Group 后设 `position.y = y`，碰撞盒 / 敌人出生点仍按原地面的 XZ 生成；server 只负责
  字段范围与 `supports.height` 能力校验，不改变该语义。

### 校验规则（PUT 与 GET 读旧文件共用）

placements：

| 规则 | 失败 |
| --- | --- |
| 请求体必须是 JSON 对象，只允许 `version` / `placements` 两个字段 | 400 `BAD_BODY` |
| `version` 可选，必须正整数 | 400 `BAD_BODY` |
| `placements` 必须是数组，最多 2000 项 | 400 `BAD_PLACEMENTS` |
| 每项必须是对象，只允许 `model,x,y,z,ry,s`（未知字段直接 400） | 400 `INVALID_PLACEMENTS` |
| `model`：非空（非纯空白）字符串，长度 ≤ 64 | 400 `INVALID_PLACEMENTS` |
| `x` / `z`：必填，有限 number，范围 `[-500, 500]` | 400 `INVALID_PLACEMENTS` |
| `y`：可选（默认 0），有限 number，范围 `[-500, 500]` | 400 `INVALID_PLACEMENTS` |
| `ry`：可选（默认 0），任意有限 number（弧度） | 400 `INVALID_PLACEMENTS` |
| `s`：可选（默认 1），有限 number，范围 `[0.05, 10]` | 400 `INVALID_PLACEMENTS` |

edits（v2 / v2.1）：

| 规则 | 失败 |
| --- | --- |
| 请求体必须是 JSON 对象，只允许 `version` / `edits` / `extras` | 400 `BAD_BODY` |
| `version` 可选，必须正整数 | 400 `BAD_BODY` |
| `edits` / `extras` 可选，必须是数组（`edits` ≤ 5000，`extras` ≤ 500） | 400 `BAD_EDITS` / `BAD_EXTRAS` |
| edit 条目只允许 `target,x,y,z,ry,s,removed` 且至少含一个改动字段；extra 条目只允许 `target,from,x,y,z,ry,s`，`from` 与 `x`/`z` 必填 | 400 `INVALID_EDITS` / `INVALID_EXTRAS` |
| edit `target` = `<categoryId>:<index>`（索引非负整数、无前导零）；extra `target` = 裸 categoryId | 400 `INVALID_EDITS` / `INVALID_EXTRAS` |
| 同一 `target` 在 `edits` 中重复 | 400 `INVALID_EDITS` |
| `target` 的 category 不存在于该地图 / index 超出该类别原始对象数 | 400 `INVALID_EDITS` / `INVALID_EXTRAS` |
| 只接受类别支持的字段：`ry` 需 `supports.yaw`，`s` 需 `supports.scale`，`removed` 需 `supports.remove`，extras 需 `supports.duplicate`（能力表来自 `src/world/data/editable.js`；hero 只有移动，路灯/沙袋等 tuple 类别无 yaw/scale） | 400 `INVALID_EDITS` / `INVALID_EXTRAS` |
| v2.1 `y`（纯视觉抬升高度）：仅 `supports.height` 的类别允许（全部数组类别；`hero.*` 一律拒绝）；`removed: true` 的条目不能再带 `y`；`removed: false` 可与 `y` 共存 | 400 `INVALID_EDITS` / `INVALID_EXTRAS`（issue `y`） |
| `x` / `z` 有限且 `[-500, 500]`；`y` 有限且 `[-20, 200]`；`s` 有限且 `[0.05, 10]`；`ry` 任意有限；`removed` 必须是 boolean | 400 `INVALID_EDITS` / `INVALID_EXTRAS` |

通用：

| 规则 | 失败 |
| --- | --- |
| JSON 语法错误 | 400 `BAD_JSON` |
| 请求体 > 1 MiB | 413 `BODY_TOO_LARGE` |
| 地图目录不存在 / 没有 `map.json` | 404 `UNKNOWN_MAP` |
| 地图部件损坏 / format 不支持（edits 校验需要原始数据） | 500 `BAD_MAP_DATA` |
| map id 非法（编码错误、含 `/` `\` `..`、绝对路径等） | 400 `BAD_MAP_ID` |
| 路径存在但不匹配任何 /api/editor 路由 | 404 `NOT_FOUND` |
| 方法不支持（POST / DELETE / PATCH …） | 405 `METHOD_NOT_ALLOWED` + `Allow` 头 |

校验失败时 `issues` 是 `[{ index, field, message }]` 数组（最多回报 100 条，
超出时带 `issuesTruncated: true`），UI 可以直接展示字段级错误。校验失败**不会写盘**。

## 安全模型

这是一个**开发期、仅本机**的服务，没有鉴权；安全边界靠下面这些硬约束：

- **只监听回环地址**：独立进程固定 `127.0.0.1`；Vite 挂载时沿用 Vite 的
  `server.host: '127.0.0.1'`，且 Vite 的 Host 校验中间件先于本中间件执行。
  绝不要把 5280 / 5199 暴露到公网或容器外网卡。
- **可写面只有两个文件**：`<mapsRoot>/<mapId>/placements.json` 与
  `<mapsRoot>/<mapId>/edits.json`；不存在任何通用写文件、删除、重命名接口。
- **map id 白名单**：`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`，先 URL 解码再校验；
  含分隔符、`..`、盘符/绝对路径的输入直接 400。解析出的路径还会做一次
  「必须在 maps 根内」的检查。
- **符号链接防护**：地图目录 canonical path（`realpath`）必须仍在 canonical maps 根内，
  防止沙箱里的 symlink 把读写带到仓库外；`placements.json` / `edits.json` 必须是普通文件
  （拒绝 symlink / 目录），写入用 `rename` 替换目标本身，不会跟随链接写到他处。
- **edits target 不是白名单常量**：每次 PUT 都从 `<mapsRoot>/<id>/` 读回原始地图部件并
  重新 normalize 枚举，只有真实存在且类别能力允许的目标才能写入。
- **地图必须真实存在**：`map.json` 校验通过后才允许读写，不能凭空创建地图文件夹。
- **不泄露目录内容**：`GET /maps` 只返回含 `map.json` 的子目录的 id/name/subtitle/format，
  不返回任意文件/路径列表；错误信息不含堆栈（未知异常只回 500 通用文案，细节打服务端日志）。
- **请求体上限** 1 MiB，超出直接 413，避免本地进程被大 body 拖死。
- UI 侧约定：所有修改先在内存里，只有用户点 **SAVE** 才 PUT；`REVERT` 不写盘。
  QA/测试必须用 `MAP_EDITOR_MAPS_ROOT` 指向 `.scratch/` 沙箱，绝不能改写真实地图。

## 模块 API

```js
import { createEditorApi, startEditorServer } from './dev_tools/server/index.mjs';

// connect 风格中间件：只处理 /api/editor/*，其它路径调用 next()
const api = createEditorApi({ mapsRoot: '/abs/path/to/maps' });
http.createServer((req, res) => api(req, res, () => { /* fall through */ }));

// 独立进程；port 0 = 随机端口（测试用）
const { server, port } = await startEditorServer({ port: 5280, mapsRoot });
```

另有 `defaultMapsRoot()` / `resolveMapsRoot(mapsRoot?)` 两个小工具（后者实现
「参数 > 环境变量 > 默认值」的优先级）。

## 故障排查

| 现象 | 原因 / 处理 |
| --- | --- |
| `GET /health` 404 或 UI 保存报 “editor API unreachable” | Vite 没加载到本插件：确认 `dev_tools/ui/vite.config.mjs` 的 `plugins` 里有它，重启 `npm run dev:tools`。 |
| 405 | 用了 `POST` / `DELETE`；只有 GET 和 PUT。 |
| 400 `BAD_MAP_ID` | map id 里带了路径分隔符 / `..` / 非 ASCII；只允许字母数字与 `._-`。 |
| 404 `UNKNOWN_MAP` | maps 根下没有该目录，或目录里缺 `map.json`；`MAP_EDITOR_MAPS_ROOT` 指错也会这样。 |
| 500 `BAD_PLACEMENTS_FILE` | 磁盘上的 `placements.json` 被手工改坏；按错误里的 `issues` 修文件，或从 git 恢复。 |
| 500 `BAD_EDITS_FILE` | 磁盘上的 `edits.json` 被手工改坏（非 JSON / 结构不合法）；按 `issues` 修文件，或恢复为空覆盖层 `{"version":1,"edits":[],"extras":[]}`。 |
| 500 `BAD_MAP_DATA` | edits 校验需要读沙箱地图的原始部件，但 `map.json` 声明的地图部件缺失/损坏；把 `src/config/maps/<id>/` 的部件拷进沙箱。 |
| edits PUT 全部 400 `INVALID_EDITS` | target 的类别/索引不在**原始**地图数据里：索引按原始数组顺序，且类别能力表见 `src/config/maps` 当前数据；不要用已被 edits 应用过的索引。 |
| `EADDRINUSE`（独立进程） | 5280 被占用；Vite 模式不占 5280，用 `npm run dev:tools` 即可。 |
| 保存成功但真实游戏地图没变 | 检查 `GET /health` 的 `mapsRoot`：可能连的是 QA 沙箱（`.scratch/...`）而不是 `src/config/maps`。 |

## 非目标

- 不做鉴权、不做多人协作、不做远端部署。
- 不写 `map.json` / `terrain.json` / `props.json` 等其它地图部件，也不改已有 `props.json` /
  `architecture.json` 布局：v2 的修改只写覆盖层 `edits.json`。
- 不做模型 id 白名单校验（Node 侧没有模型清单；UI 只展示可放置模型）。
- v2 不可编辑的对象（程序化结构 / 地面散件 / 贴花等）在 `edits.json` 里也没有 target：
  写入会被 400 拒绝，游戏侧也会安全忽略（见 `MAP_EDITOR_V2_SPEC.md` §7）。
- 不做撤销栈 / 自动保存：只有显式 SAVE 一次 PUT。
