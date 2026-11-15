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
3. 空白处（不含任何候选包围盒）仍保持原行为（取消选择/相机看向）。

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
