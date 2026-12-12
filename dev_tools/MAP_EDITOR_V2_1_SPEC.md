# SANDSTRIKE // MAP EDITOR v2.1 — 高度（Y）、无碰撞物体抓取、Ctrl+D 快速复制

> 用户反馈（v2 之后）：
> 1. 物体的高度坐标可以在右边可调（新增：地图原有对象的 Y 高度；放置物原本已有 Y）。
> 2. 没有碰撞体积的物品无法移动（编辑器抓取只命中可见网格，稀疏/无碰撞体对象点不中 → 需要包围盒拾取兜底）。
> 3. 增加快速复制：`Ctrl+D` 在当前物体旁边复制出一个新物体。
>
> 本文是 v2 的功能增量，其余契约仍见 `dev_tools/MAP_EDITOR_V2_SPEC.md`。

## 1. 数据契约增量（`edits.json`）

`edits[]` / `extras[]` 增加可选字段 `y`（米，默认 0）：

```json
{ "version": 1,
  "edits": [
    { "target": "props.crates:3", "y": 2.5 },
    { "target": "props.crates:4", "x": 1, "y": 1.2, "z": 3, "ry": 0.4, "s": 1.1 }
  ],
  "extras": [
    { "target": "props.crates", "from": 3, "x": 2, "y": 2.5, "z": 5, "ry": 0, "s": 1 }
  ] }
```

- 范围：`-20 ≤ y ≤ 200`；只允许 `supports.height === true` 的类别。
- `supports.height`：所有数组类别（v1 props/architecture 的 8+5 类、v2 island 21 类 + reuse 4 类）为 true；
  `hero.*` 全部为 false（hero 构建器读单例配置，不支持抬升；仍只支持移动）。
- **语义：Y 是纯视觉抬升（relative to 原地面摆放）**。XZ 碰撞盒、出生点推导仍按原地面的水平位置生成
  （`applyLayoutEdits` → 碰撞推导 → 之后才把 lift 对象从 layout 摘出）；因此抬升后的物体不会产生悬空碰撞，
  也不会改变敌人出生点。
- 运行时：`data.lifted = [{ categoryId, entry, y }]`；构建器不再构建这些条目（从 layout 数组摘除），
  在 `createWorld` 结束时用“单实例构建器”按 `entry` 的 x/z/ry/s 重建为独立 Group，再整体 `position.y = y`。
- 编辑器：authored record 的 `base.y = 0`，`current.y` 来自 edits；wrapper Group 直接支持 y。
- server：`y` 参与数值校验与能力校验（同 x/z/ry/s），失败用例覆盖。

## 2. 编辑器拾取兜底（无碰撞体积物品可拖动）

`map-editor-stage.js` `pickTarget(event)`：
1. 先按现有逻辑对 placement/authored Group 做网格 raycast；有命中 → 原样返回。
2. 无命中时，对每个候选 Group 计算 `Box3`，用 `raycaster.ray.intersectBox(box)` 求最近交点，取沿射线最近的候选，
   返回同一个 `{kind,index/id,point}`。这样稀疏模型（长棚、平台、旗帜、树冠）在包围盒范围内也能点选并拖动。
3. 候选 Group 的 `Box3` 为**空**（构建器在该画质档没产出几何，或对象的实例由没人驱动的逐帧管理器生成）时，
   不再跳过，而是在组锚点上方 0.9 m 处生成 1.6 m 的**交互盒**参与同一求交：这样"没有碰撞体积"不会退化成
   "永远选不中"，至少能选中/检查/删除/重置该对象。选中框（`BoxHelper`）也用同一个显式盒绘制（three 的
   `BoxHelper.setFromObject()` 在空盒上会提前返回并留下上一个选中的旧框）。
4. 空白处（不含任何候选包围盒）仍保持原行为（取消选择/相机看向）。
5. **构建器契约**：`authored-layer.js` 的隔离 ctx 带 `isolated: true` + `isolatedIndex`。依赖逐帧 `world.update()`
   的构建器（如 `jungle-tree` 的 P2 `JungleTreeLod`）必须在该模式下改为**一次性静态构建**（单实例组不在世界
   update 循环里，逐帧管理器永远不会被更新 → 空组），并用 `isolatedIndex` 保持与地图一致的 `index % variants`。

## 3. 快捷键 Ctrl+D

`map-editor-stage.js` `onKeyDown`：`Ctrl/Cmd+D`：
- 选中 placement → `duplicatePlacement(selectedIndex)`；
- 选中 authored 且 `supports.duplicate` → `duplicateAuthored(id)`；
- `preventDefault()`；无选中或类别不支持时忽略。
- 复制体沿用现有复制偏移（相邻位置，X+0.8 / +0.8m），保留 y/ry/s；复制后自动选中新对象。
- UI 快捷键提示增加 `Ctrl+D`（放置物 & 原有对象通用）。

## 4. 涉及文件 / 责任

| 区域 | 文件 |
| --- | --- |
| 数据层 | `src/world/data/editable.js`（supports.height、y schema、`detachLiftedLayoutObjects`）、`formats/v1.js`/`v2.js`（顺序：apply → collision → detach → data.lifted）、`data/index.js`（validateMapData y） |
| 运行时 | `src/world/lifted.js`（新：单实例构建器，复用模块 `buildWorld` + 窄数据 + fresh batcher，仅 lift 的对象）、`src/world/index.js`（构建/释放 lifted groups，`world.liftedCount/liftedGroups`） |
| 服务端 | `dev_tools/server/index.mjs`（y 校验）、`scripts/map-editor-api-test.mjs` |
| 编辑器 stage | `map-editor-stage.js`（y 支持、Ctrl+D、Box3 拾取兜底）、`authored-layer.js`（current.y、serialise y） |
| 编辑器 UI | `MapEditor.jsx`/`.css`（authored inspector Y 字段、能力禁用提示、快捷键文案） |
| 客户端 | `dev_tools/ui/src/api/editor-client.js`（y 序列化） |
| 文档/QA | `dev_tools/MAP_EDITOR_V2_1_SPEC.md`、README/dev_tools/README/maps README 的增量说明；smoke/live probe |

## 5. 验收

- `npm run check` / `qa:editor-api`（含 y 合法/非法用例）/ `build:html` / `build:tools` 通过。
- `qa:devtools`：authored Y 修改 → 保存 edits.json 含 y → 重载编辑器恢复 y；Ctrl+D 对放置物和原有对象各复制一个；0 console error。
- 浏览器数据验证：真实源码写入 `y: 2.5` 的 edits → 地图查看器 `data.lifted` 有该实例、`world.liftedCount >= 1`、场景中对应 Group 的 y≈2.5，而 `collisionBoxes` 仍在该对象原 XZ（碰撞不悬空）；截图；逐字节还原。
- 拾取兜底：对 `hero.aLongShade`（稀疏、无独立碰撞）用鼠标在其包围盒范围内拖动可移动。
- 性能：仅 lift 的对象使用独立 Group；未抬升对象保持批处理；默认（空 edits）零差异。

## 6. UI 增量：ORIGINAL OBJECTS 列表只显示「合并后仍存在」的对象（2026-11-17）

产品反馈："侧边栏只显示 merge 的 object" —— 左侧 ORIGINAL OBJECTS 列表要镜像**当前地图实际展示的**
对象，而不是把覆盖层历史上删掉的对象也一直混列在列表里。

- 列表主体只渲染 **EDITED / EXTRA**（仍在地图中、只是被覆盖层改过 / 复制出来的原有对象）；
  REMOVED（已从地图移除）不再混在列表里。
- 存在被移除对象时，列表下方出现一个默认收起的 **REMOVED 文件夹**按钮：
  `▸ 已移除对象 N（展开 / 可恢复）`；展开后列出这些对象（行样式沿用 `is-removed`），
  仍可逐个点 `×` 丢弃该条移除、恢复原对象。计数条不变（TOTAL / EDITED / REMOVED / EXTRAS 全部保留）。
- 选择 / 检查器 / 快捷键行为不变：选中被移除对象仍会在右栏显示 REMOVED 面板（用于恢复 / 查看原位置）。
- 选择器（自动化用）：`editor-authored-list`（主体列表）、`editor-authored-empty`（无已改对象时）、
  `editor-authored-removed-toggle`（REMOVED 文件夹按钮）、`editor-authored-removed-list`（展开后的列表）；
  行仍是 `[data-authored-id]` + `[data-authored-status]`。

验收：island-01 编辑器（真实 edits.json：51 EDITED / 17 REMOVED）主体列表 51 行且全部 EDITED、
列表内 REMOVED 行 0 条；点开文件夹后出现 17 行且全部 REMOVED；0 console error。
