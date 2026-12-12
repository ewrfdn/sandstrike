# SANDSTRIKE // 沙暴协议

一款完全自包含、使用 **Three.js** 制作的第一人称科幻射击 Demo。舞台是沙漠中的一座紧凑型沙漠二号风格前哨站，玩家孤身对抗 15 波机械军团；每 5 波降临一台 **SIEGE WARDEN 攻城督军**，击破后有概率掉落新武器。战役按关卡推进，每个关卡拥有独立存档与解锁标记。

> 游戏素材由项目代码生成。金属和墙面可直接读取本地预烘焙贴图，单文件版可完全离线运行。Three.js 通过 npm 安装（`three@0.187.0`，不 vendored 入库）。

## 运行

```bash
npm install        # 安装 three@0.187.0 与工具链依赖
node serve.mjs
```

然后用最新版 **Chrome / Edge** 打开：<http://127.0.0.1:8080>

> 如果 8080 已被其他程序占用（例如本机 Docker 应用），可换端口：
>
> ```powershell
> $env:PORT='8099'; node serve.mjs
> ```
>
> 然后打开 <http://127.0.0.1:8099>，并把同一地址传给 QA：`node scripts/qa.mjs http://127.0.0.1:8099`。

首次进入会短暂编译着色器。主菜单提供 **NEW GAME 新游戏 / CONTINUE 继续 / SELECT STAGE 选择关卡**；开始前在部署面板选择难度，进入关卡后浏览器会请求锁定鼠标；按 `Esc` 可随时暂停并释放鼠标。

### 操作

| 按键 | 功能 |
| --- | --- |
| `W A S D` | 移动 |
| 鼠标 | 观察 / 瞄准 |
| 鼠标左键 | 射击（当前武器：VXR-7 / RPG-7 / 加特林 / 霰弹枪） |
| 鼠标滚轮 | 循环切换武器 |
| `1` `2` `3` `4` | 直接切换武器槽（VXR-7 / RPG-7 / 加特林 / 霰弹枪） |
| 鼠标右键 | 机瞄（ADS，FOV 收窄与镜头呼吸） |
| `Shift` | 冲刺 |
| `Ctrl` / `C` | 下蹲 |
| `Space` | 跳跃 |
| `R` | 换弹 |
| `F3` | 帧数显示开关 |
| `Esc` | 暂停 / 释放鼠标 |

> 也完整支持**游戏手柄**（Xbox / PlayStation / Switch Pro / 标准映射手柄），并支持纯手柄游玩：见下节。

### 手柄（控制器）

支持 **Xbox / PlayStation / Switch Pro 以及大多数标准映射手柄**（USB 或蓝牙）。需要浏览器支持 Gamepad API（Chrome / Edge 均已支持），`node serve.mjs` 开发模式与双击即玩的单文件版都可使用。手柄插入后会被自动识别，无需任何设置；**从主菜单到战斗、暂停、结算都可以只用一只手柄完成**。游戏中拔掉手柄会自动暂停，避免角色停在原地挨打。

| 手柄按键 | 功能 |
| --- | --- |
| 左摇杆 | 移动（推满方向由 `LB` / `L3` 触发冲刺） |
| 右摇杆 | 观察 / 瞄准（有机瞄减速） |
| `RT` | 射击（扳机模拟量，按住持续开火） |
| `LT` | 机瞄 ADS（按住） |
| `A` | 跳跃；菜单 / 部署面板中为确认 |
| `B` | 蹲伏切换；菜单中为返回 |
| `X` | 换弹 |
| `RB` / 十字键左右 | 循环切换已携带武器（4 把武器槽） |
| `LB` / `L3` | 冲刺（按住） |
| `START` / `OPTIONS` | 战斗中暂停 / 继续；菜单 / 结算界面中为确认（等同 `A`） |
| `BACK` / `View` | 菜单返回 |
| `D-PAD` / 左右摇杆 | 菜单焦点移动（`A` 确认、`B` 返回、摇杆左右可调滑杆） |

- 手柄连接后：**SYSTEM CONFIG 二级菜单**里的 **CONTROLS** 图例自动切换为手柄按键，`START / RESUME / REDEPLOY` 等按钮与 HUD 换弹提示同步换成手柄提示；SYSTEM CONFIG 中新增 **CONTROLLER（手柄）** 状态行与 **VIBRATION（震动反馈）** 开关（默认开启，设置自动保存）。PlayStation 手柄会显示 `✕ / ○ / □ / △` 图例。
- 手柄开火 / 命中 / 击杀 / 受击带震动反馈，可在 SYSTEM CONFIG 中关闭。
- 手柄开始游戏时不需要鼠标点击，也不会弹出「鼠标锁定失败」提示；想切回鼠标时直接点击画面即可重新指针锁定，键鼠与手柄可随时混用。
- 多个手柄同时连接时使用第一个；中途断开会在下一帧自动暂停并提示 `CONTROLLER LOST // 手柄已断开`。
- 调试参数：`?gamepad=0` 禁用游戏手柄层（用于回归测试）；`?dev=1` 时可用 `__sandstrike.gamepad.getState()` 查看手柄状态。


### 移动端（手机 / 平板）

游戏支持触屏设备：在手机或平板上用浏览器打开同一地址即可，**无需安装、无需改地址**。触屏设备会自动启用虚拟摇杆与触摸按键，并默认以 MEDIUM 画质 + 自适应分辨率运行以保证帧率。

| 触屏操作 | 功能 |
| --- | --- |
| 左下虚拟摇杆 | 移动（推到边缘自动冲刺） |
| 右侧空白处拖动 | 观察 / 瞄准 |
| `FIRE`（右侧主开火键）按住 | 持续射击 |
| `FIRE`（左侧副开火键）按住 | 持续射击（左右手都能开火，可双键同时按） |
| `ADS` 点按 | 开镜切换 |
| `RELOAD` 点按 | 换弹 |
| `SWITCH` 点按 | 循环切换已携带武器 |
| `JUMP` 点按 | 跳跃 |
| `CROUCH` 点按 | 蹲伏切换 |
| 右上暂停键 | 暂停 / 设置 |

> 按键布局参考使命召唤手游（CODM）：主开火键位于屏幕右侧中部，JUMP / CROUCH 贴屏幕下边缘，RELOAD / ADS 在开火键右上方，左侧另有一颗镜像开火键，方便左手开火、右手瞄射。

> 建议**横屏**游玩：竖屏时主菜单仍可正常操作，进入战斗后会显示旋转提示。桌面端（键盘 + 鼠标 + 鼠标锁定）行为完全不变。

开发调试时可用 URL 参数强制开关触屏模式：`?touch=1` 在桌面上模拟触屏、`?touch=0` 强制桌面模式；`?quality=` 仍可覆盖移动端默认画质。移动端 HUD / 菜单采用独立紧凑布局，桌面分辨率下的外观保持不变。

## 战役：波次 / Boss / 难度 / 存档

一局游戏 = 一个**关卡（stage）**：完整打满该关的 15 波敌人。关卡、波次组合、Boss 规则、难度倍率、武器与敌人数值全部写在 `src/config/` 配置里（见下方「配置驱动」），代码只读取配置。

### 波次与 Boss（配置驱动）

- 波次组合来自 `src/config/waves.js` 的 `STAGE_WAVES`：每条 = `comp`（机型 → 数量）+ `label`（双语播报）。当前关卡共 **15 波**，规模逐波递增（4 → 20 台，总计约 190 台）。
- **每 5 波（第 5 / 10 / 15 波）出一只 Boss**：规则由 `WAVE_RULES` 配置——`bossEvery: 5`、`bossType: 'boss'`、`bossCount: 1`、`bossReplaces: ['warlord']`；运行时会先从该波组合移除监军，再在最后加入 1 台 **SIEGE WARDEN / 攻城督军**（5.35m 高的攻城机甲），并延迟 `bossSpawnDelay` 秒登场。
- Boss 登场 / 受伤 / 击破分别广播 `boss:spawn` / `boss:health`（≤10Hz）/ `boss:defeated`；HUD 底部中央显示带名称的 Boss 血条。Boss 血量按波次与难度缩放（STANDARD 第 5 波约 2166）。
- 击破 Boss 会固定掉落全套补给（弹药 / 生命 / 弹匣 / 威力 / 换弹），并**按概率掉落新武器**（见下）。
- 想改 Boss 波位置 / 数量 / 替换机型，只改 `WAVE_RULES`；想改某波敌人组合，只改 `STAGE_WAVES`，不需要动 `src/enemies.js`。

### 武器掉落与 4 把武器

玩家开局只有 **VXR-7 突击步枪**，其余 3 把只能从 Boss 掉落中获得：

| 武器 | 定位 | 获得方式 | 开火模式 |
| --- | --- | --- | --- |
| **VXR-7** 突击步枪 | 全能自动步枪 | 初始携带 | `auto` 全自动 hitscan |
| **RPG-7** 火箭筒 | 单发高爆 | Boss 掉落 | `rocket` 真实弹丸 + 范围爆炸（RPG 溅射走 `enemies.damageArea()`） |
| **M-77** 加特林机枪 | 持续压制 | Boss 掉落 | `spinup` 预转 0.55s 后 1150 RPM |
| **SG-12** 战术霰弹枪 | 近距爆发 | Boss 掉落 | `pump` 8 弹丸、距离衰减 |

- 掉落概率与数量在 `src/config/game.js`：`loot.bossWeaponDropChance: 0.05`（默认 5%）、`loot.bossWeaponDropCount: 1`；Boss 死亡只 roll 一次。
- 武器掉落以**地面悬浮模型 + 光柱**表现，玩家走近（<2m）自动拾取；HUD 右下出现 4 个武器槽，`1` / `2` / `3` / `4` 直接切换、鼠标滚轮循环、手柄 `RB` / 十字键左右循环、触屏 `SWITCH` 按钮循环。
- 最多携带 **4 把**（`MAX_WEAPON_SLOTS`）：槽满时拾取会替换当前武器槽，每把武器有独立弹匣 / 备弹 / 换弹 / 强化。数值全部在 `src/config/weapons.js` 的 `WEAPON_STATS`。

### 难度选择（4 档）

难度在**新游戏 / 选择关卡**时通过部署面板选择（不放在 SYSTEM CONFIG 里），并写入该关卡的存档：

| 难度 | 敌人血量 | 敌人伤害 | 说明 |
| --- | --- | --- | --- |
| **RECRUIT 新兵** | ×0.5 | ×0.5 | 熟悉地图与流程 |
| **STANDARD 标准** | ×1.0 | ×0.75 | 推荐首次通关 |
| **VETERAN 老兵** | ×2.0 | ×1.0 | 需要善用掩体与强化 |
| **NIGHTMARE 噩梦** | ×4.0 | ×2.0 | 四倍血量、双倍伤害；Boss 战极其漫长 |

- 难度**只影响敌人血量与对玩家伤害**，不改变敌人速度 / 精度（速度与精度只随波次成长）；倍率定义在 `src/config/difficulty.js`。
- 部署面板文案、HUD 波次面板的难度标签都读同一份配置；`getDifficulty(id)` 对未知 id 回落到 STANDARD。

### 关卡与存档（多关卡）

- 战役由 `src/config/stages.js` 的 `STAGES` 定义；**每个关卡一份独立存档 + 一个解锁标记**，由 `src/save.js` 统一读写（localStorage key `sandstrike.progress.v2`）。当前版本 2 个关卡（OUTPOST 07 沙暴前哨 / ATOLL 09 碧潮环礁），往 `STAGES` 里加一条（+ 可选新地图 / 波次表）即可自动获得新存档槽、解锁与选关卡片。
- 主菜单：**NEW GAME 新游戏**（清档 → 第 1 关 → 选难度）、**CONTINUE 继续**（回到上次进度 / 下一个未通关关卡）、**SELECT STAGE 选择关卡**（未解锁关卡锁定；选关时继承上一关结束时的武器、武器强化、护甲 / 生命上限加成与减伤）。
- **只在两个时刻写盘**：进入关卡时（关卡起始快照）与关卡通关时（结束快照 + 解锁下一关）。死亡、暂停、返回菜单、中途退出都**不写存档**；死亡后的 **REDEPLOY 重新部署** 用本关起始快照重开，保证重开不会重复叠加强化。
- 结算界面区分 `STAGE CLEAR // 关卡通过` 与 `CAMPAIGN COMPLETE // 战役完成`，并显示 `NEXT STAGE UNLOCKED // 已解锁下一关`。

## 离线材质烘焙

`npm start`、`npm run dev:tools` 和构建命令会检查本地材质缓存，首次生成需要 Chrome 或 Edge，可通过 `CHROME_PATH` 指定浏览器。生成器或参数改动、贴图缺失时，只重烘受影响的材质。

```bash
npm run bake -- --if-missing         # 补齐或更新缓存
npm run bake -- --only=metal,stone   # 强制重烘涂漆钢板和砂岩墙
npm run bake:check                  # 只检查输入版本和产物完整性
```

缓存位于 `assets/baked/`，覆盖涂漆钢板、锈钢、波纹铁皮、砂岩墙、土坯墙、海岛岩石、苔石，以及椰子树的树干、羽叶和果皮。静态部署时将该目录连同清单一起复制到游戏目录。加载时优先解码本地贴图，某套贴图缺失或解码失败时才调用该材质的生成器。单文件版直接从 HTML 读取内嵌贴图。

## 单文件版（双击即玩）

不想启服务器时，可以生成一个完全自包含的单文件 HTML：CSS、游戏代码和 Three.js 全部内联，**双击用 Chrome / Edge 打开即可运行**（无需 Node、无需网络、可直接拷贝/发送给别人）。

```bash
npm run build:html                    # 更新材质缓存并内联到 HTML
```

产物是 **`dist/sandstrike.html`**，包含烘焙贴图、内置地图 JSON、4 把武器模型与 Boss。`dist/` 是构建产物目录、已 gitignore，不提交到仓库。验证它确实能像双击一样运行：

```bash
node scripts/verify-standalone.mjs    # 等价于 npm run qa:standalone；默认校验 dist/sandstrike.html，用 headless Chrome 以 file:// 打开并跑完 15 波
```

> 原理：浏览器禁止 `file://` 页面加载 ES Module（CORS），所以构建脚本用 esbuild 把 `src/main.js`（含 npm 安装的 Three.js 与 addons）打成 IIFE，再把 CSS/JS 内联进 `index.html`。源码与 `node serve.mjs` 的开发方式完全不受影响。构建脚本需要 `esbuild`（已列入 devDependencies）；静态服务与单文件产物本身都不需要它。

## 配置驱动（src/config/）

关卡、波次、Boss、难度、敌人属性、武器与战利品数值全部集中在 `src/config/`，改数值不需要动代码：

| 文件 | 内容 | 关键导出 |
| --- | --- | --- |
| `src/config/index.js` | 统一出口（运行时只从这里 import 配置） | `CONFIG` + `getDifficulty` / `resolveWave` / `WEAPON_STATS` / `STAGES` 等 re-export |
| `src/config/game.js` | 渲染 / 玩法调参、波次间隔、战利品与 Boss 武器掉落概率 | `CONFIG.waves`、`CONFIG.loot.bossWeaponDropChance` / `bossWeaponDropCount` |
| `src/config/difficulty.js` | 4 档难度倍率（只影响敌人血量与伤害） | `DIFFICULTIES`、`getDifficulty(id)`、`DEFAULT_DIFFICULTY_ID` |
| `src/config/waves.js` | 15 波组合 + Boss 波合成规则 | `WAVE_RULES`、`STAGE_WAVES`、`resolveWave(stageId, wave)`、`expandComposition` |
| `src/config/stages.js` | 关卡目录（每关一份存档 / 解锁 / 选关） | `STAGES`、`getStage(id)`、`nextStage(id)`、`stageWaves(stage)` |
| `src/config/weapons.js` | 4 把武器数值（含爆炸 / 霰弹 / 预转参数） | `WEAPON_ORDER`、`WEAPON_STATS`、`MAX_WEAPON_SLOTS`、`getWeaponStats(id)` |
| `src/config/enemies.js` | 5 种机体的血量 / 单发伤害（含 Boss 调参） | `ENEMY_STATS` |
| `src/config/maps/` | 地图数据：一张地图一个文件夹（下一节） | `MAP_SOURCES`、`DEFAULT_MAP_ID` |

> `node scripts/check.mjs` 会静态校验这些配置的契约（难度倍率表、`WAVE_RULES.total` 与波表长度、Boss 波合成、关卡链与地图 id、4 把武器的必需字段）以及 `src/save.js` 的纯 Node 存档往返 / 容错；配置写崩会直接让 CI 失败。

## 关卡数据（多地图）

关卡（地图）数据与构建代码分开存放：`src/config/` 放配置，`src/world/` 放"读数据并建世界"的代码。**一张地图 = `src/config/maps/` 下的一个文件夹**，内部由多个可组合 JSON 部件拼成，加载器按 `map.json` 的 `format` 字段分派格式适配器。

```
src/
  config/                     # 所有配置（原 src/config.js 也搬到了这里）
    index.js                  # CONFIG 统一出口
    game.js                   # 游戏 / 渲染调参
    maps/                     # 地图配置根目录：一张地图一个文件夹
      index.js                # 地图注册表（静态 import 每张地图的 JSON 部件）
      README.md               # 关卡 JSON 格式说明 + 新增地图步骤
      outpost-07/             # 地图 1：OUTPOST 07（沙暴前哨，默认地图，format sandstrike/map@1）
        map.json              # 清单：format / id / name / bounds / playerSpawn / parts
        terrain.json          # 地形：地面 / 石板 / 沙丘 / 远山 / 天际线 / 远景雾面
        environment.json      # 天空 / 太阳 / 雾 / 灯光 / 环境反射 / 氛围
        architecture.json     # 建筑布局 + 结构碰撞附加
        props.json            # 道具 / 英雄道具布局 + 道具碰撞附加
        dressing.json         # 站点级贴花 / 海报 / 灯笼 / 点光 / 横幅清单
        spawns.json           # 敌人生成候选点 / 地标 / 出生点解析参数
        placements.json       # 地图编辑器布置（visual-only，不带碰撞；由 dev tools 写回）
        edits.json            # 地图编辑器覆盖层：原有对象移动/旋转/缩放/删除/复制/可选 Y 抬升（原 JSON 不改）
      test-range/             # 地图 2：TRAINING RANGE（44×44m 训练靶场，格式示例/模板）
      island-01/              # 地图 3：ATOLL 09（碧潮环礁，format sandstrike/map@2）
        map.json              # 清单：format / id / name / bounds(±70) / playerSpawn / parts
        terrain.json          # 岛形：草地半径 / 沙滩环 / 海底坡 / 环礁岩脊边界 / 海水参数
        environment.json      # 清晨天空 / 低角度阳光 / 湿雾 / 半球光 / pollen+mist 氛围
        architecture.json     # 村庄 / 遗迹 / 海岸结构摆放（碰撞盒由格式适配器按 footprint 派生）
        props.json            # 植被 + 复用道具摆放（实体植被树干有碰撞，灌木/蕨/草/藤可穿过）
        dressing.json         # 氛围覆盖（pollen/mist/birds 数量）
        spawns.json           # 玩家出生 / 22 个敌人候选 / 9 个地标 / 解析参数
        placements.json       # 地图编辑器布置（visual-only，不带碰撞；由 dev tools 写回）
        edits.json            # 地图编辑器覆盖层：原有对象移动/旋转/缩放/删除/复制/可选 Y 抬升（原 JSON 不改）
  world/                      # 世界构建代码（布局/地形/环境数值来自 JSON）
    index.js                  # createWorld()：加载地图 → 按 style 走前哨或海岛构建链
    placements.js             # 地图编辑器放置物：buildPlacements / buildPlacementGroup（视觉，无碰撞）
    lifted.js                 # v2.1 被抬升（edits y）的原对象：单实例重建为独立 Group（视觉抬升，碰撞留原地）
    island-terrain.js         # 海岛地面：草地/沙滩/海底/环礁岩脊（视觉与碰撞同源）
    island-water.js           # 海面 shader + 岸边白浪
    island-ambience.js        # 花粉浮尘 / 低空薄雾 / 海鸟
    island-props.js           # 25 个岛图模型 + 复用道具的静态装配
    grass/                    # P1 实例化草地：grass-field（分块 LOD/密度）/ grass-material（专用着色+风）/ grass-geometry（折叠 tuft）
    island-shape.js           # 岛形数学（环礁边界分段 / 碰撞环），纯数据、无 three
    data/                     # 数据层：格式分派（map@1/map@2）、校验、碰撞推导、出生点解析
      editable.js             # 地图编辑器可编辑对象注册表（22×v1 / 26×v2 类别）+ 覆盖层/抬升计划
    terrain.js / architecture.js / props.js / dressing.js / ambience.js / update.js / ...
```

- **换地图**：`?map=<id>`，例如 <http://127.0.0.1:8080/?map=outpost-07>、<http://127.0.0.1:8080/?map=island-01>；未知 id 会 `console.warn` 并回落到默认地图。默认地图是 `outpost-07`（`src/config/maps/index.js` 的 `DEFAULT_MAP_ID`）。**直接进某个关卡**用 `?stage=<id>`（自动切到该关卡的地图），例如 <http://127.0.0.1:8080/?dev=1&stage=island-01>。
- **加一张地图**：复制 `src/config/maps/outpost-07/` 为 `<new-id>/` → 改 `map.json`（`id` 必须等于文件夹名）和各 JSON 部件 → 在 `src/config/maps/index.js` 里静态 import 并在 `MAP_SOURCES` 注册一行。字段含义、派生规则（如木箱/油桶碰撞尺寸）与格式约定见 **`src/config/maps/README.md`**。
- **编辑器布置**：每张图的 `placements.json`（`{ version:1, placements:[{model,x,y,z,ry,s}] }`）由 dev tools 的**地图编辑器**可视化摆放并写回（见 **DEV TOOLS**）；游戏 / 地图查看器读取后由 `src/world/placements.js` 实例化。放置物只有视觉、不带碰撞。
- **编辑器覆盖层**：`edits.json`（`{ version:1, edits:[...], extras:[...] }`）由地图编辑器 v2.1 写回，记录对地图**原有** props/architecture 对象的移动/旋转/缩放/删除/复制/可选 Y 高度；数据层在 layout 构造后、碰撞盒与出生点推导前应用 XZ/ry/s 覆盖，所以碰撞随对象移动；`y` 是**纯视觉抬升**——推导完碰撞/出生点后再把对象摘出 layout，由 `src/world/lifted.js` 重建为抬高的独立 Group，碰撞盒与敌人出生点仍留在原地面 XZ（不会悬空）。原始 `props.json` / `architecture.json` 不改。可编辑类别注册在 `src/world/data/editable.js`（v1 22 / v2 26 类；高度仅数组类别，hero 不支持），地形/天空/贴花与 v1 纯程序化结构等保持只读。
- **格式与扩展**：`sandstrike/map@1`（沙漠前哨，`src/world/data/formats/v1.js`）与 `sandstrike/map@2`（热带海岛，`src/world/data/formats/v2.js`）。数据层按 `format` 分派适配器；map@2 的岛屿地图只写"摆放"，碰撞盒按 `ISLAND_MAP_SPEC.md §3` 的 footprint 表自动派生（含结构/复用掩体/**实体植被树干**碰撞与 r=52 的环礁岩脊边界环）。新增格式只需加一个适配器 + 在 `ADAPTERS` 注册。
- **校验**：
  - `node scripts/world-verify.mjs --tag=<name>` 抓取世界数据 + 固定相机截图（`?dev=1`、raw render），`--compare=<a>,<b>` 对两份抓取做数据逐元素比较与截图像素差比较；输出在 `.scratch/maps-refactor/verify/<tag>/`（gitignored）。
  - `npm run check:maps` 校验所有地图 JSON（格式 / id / parts（含 `placements` / `edits`）/ 碰撞体 / 出生点 / 注册表完整性），并回归 island 植被碰撞边界（实体植被必须有树干碰撞盒、软植被必须无碰撞盒、盒宽不得失控）；
  - `node scripts/check.mjs` 做静态语法/引用检查，并校验 `src/config/` 的配置契约（难度 / 波次 / 关卡 / 武器）与 `src/save.js` 的纯 Node 存档往返 / 容错。
- **等价性**：本次拆分用固定相机 + 数据指纹验证——`collisionBoxes` / 出生点 / 地标 / `layout` 逐元素与拆分前一致，6 张固定视角截图平均像素差 **0.0002% ~ 0.18%**（仅布幔/沙尘动画相位差异）。
- **已知限制 / Roadmap**：`outpost-07`（map@1）仍有少数"站点级"装饰由模型构建器代码按绝对坐标生成（boundary 的垛口/旗帜、B 隧道顶棚/灯/牌、pipeline、looseProps、siteBanners）；新地图把门楼/柱廊/方尖碑对齐到这些坐标即可规避（`test-range` 的做法）。**`sandstrike/map@2` 已落地**：热带岛屿地图 `island-01` 用独立的岛图构建链（地形/海水/氛围/25 个岛图模型），不再依赖前哨代码里的硬编码坐标；前哨的老装饰数据化留待后续把 map@1 也升级。细节见 `src/config/maps/README.md` 与 `ISLAND_MAP_SPEC.md`。

## UI 结构（按功能区域拆分）

UI 不再是一个巨型 `src/ui.js`，而是按功能区域拆到 `src/ui/` 下，主入口为 `src/ui/index.js`：

```
src/ui/
  index.js      # UI 核心：状态机/屏幕切换、settings 存储与 setter、动作、键盘+手柄、rAF 循环
  shared.js     # 常量、数据表（操作说明/提示/统计行）与纯函数、bus 订阅助手
  hud.js        # 战斗 HUD：生命/护甲、弹药、波次、雷达、准星、击杀播报、横幅/提示
  home.js       # 加载界面 + 首页（标题、START、最佳分数、时钟）
  settings.js   # 二级菜单 SYSTEM CONFIG：设置面板 + CONTROLS 操作说明 + 打开/关闭
  overlays.js   # 暂停 / 死亡 / 胜利结算 / 部署难度弹窗
  perf.js       # 帧数计（HUD 右上角面板 + 首页顶栏读数）
```

- **首页只保留主操作**：设置与操作说明不再直接铺在首页（原来的右侧边栏），而是收进 **SYSTEM CONFIG 二级菜单**——首页点 `SYSTEM CONFIG 系统设置` 打开，`ESC` / 右上角 ✕ / 点遮罩关闭；暂停界面同样从这里打开。开关状态照旧自动保存到 `localStorage`。
- 面板只负责自己的 DOM/渲染与局部 bus 订阅；全局点击/输入委托、屏幕切换、设置持久化和 `ui:*` 事件都在 `index.js`。`src/gamepad.js` 的菜单焦点导航把二级菜单当作与部署弹窗同级的焦点区（打开时焦点自动落到关闭按钮，`B`/`ESC` 优先关闭二级菜单）。
- `npm run check` 会校验 `src/ui/` 各功能模块都存在且旧 `src/ui.js` 已被移除。

## 画面与技术

- **热带孤岛关卡（map@2，`island-01` ATOLL 09）**：四面环水的封闭小岛（可玩陆地 ≈ 2× 沙漠图，总占地 140×140m），环形草地高原 → 沙滩环 → 环礁岩脊边界 → 浅海/深海；**雨林树 63 株成丛 + 椰林/竹丛/芭蕉/蕨类/垂藤/灌木/草簇密布**，草原不再空旷（**P1 地面草已改为实例化折叠叶片草场**：`src/world/grass/` 按相机距离分块显隐 + 3 种 tuft 变体 + 逐叶风动 + 树荫/小径密度 mask，质量档决定密度，详见 `GRASS_TREE_LOOKDEV_PLAN.md §14`；**沙滩环保持纯沙**——2026-11-17 起 `props.json` 草簇只保留在草地边界内、程序化干莎草不再上沙，见 `GRASS_TREE_LOOKDEV_PLAN.md §18`）；**1.25m 石垒矮墙 + 货箱/木桶/摊位等真实碰撞掩体**沿动线布置；茅草干栏村（4 茅屋+3 破屋）、**多房间神殿遗迹群**（南门拱→六柱柱廊→外庭石像→内门拱→内殿石像→后殿围合，东西侧室 + 石塔 + 16 石柱 + 倒柱掩体）、木栈桥/独木舟/沉船残骸；**清晨蓝调天空 + 大量湿雾与空气散射**（天顶蓝、地平湿雾密度 0.0076、5 条低空雾带、花粉 460、海鸟 6）、海面菲涅尔/日光碎金/岸边白浪；15 波、每 5 波 Boss。碰撞盒由地图摆放自动派生（含环礁边界环），共 251 盒。
- **沙漠二号风格 mini 关卡**：68×68m 紧凑环形前哨，包含 A 点、A 大道、中门、B 通道、中央庭院、出生区与沙丘远景；一处关卡内可完成全部 15 波战斗
- **程序化 PBR 材质**：沙地风纹、土坯裂缝、石板、金属划痕、木箱、织物、双语涂装、墙面海报与地面贴花；天空、云、太阳与沙尘也由 shader 实时生成
- **HDR 渲染管线**：MSAA 半浮点目标 → SSAO 环境光遮蔽 → UnrealBloom → 自定义电影级调色（ACES 色调映射、颗粒、暗角、色差、受击/低血量滤色）→ OutputPass；调色按地图白平衡（OUTPOST 07 金黄色沙漠 / ATOLL 09 克制的轻蓝）切换，整条显示链（renderer 参数 / 曝光 / 阴影 / 分辨率上限 / 后期）集中在 `src/render/look.js`，地图查看器与地图编辑器复用同一份代码，所以预览光影与游戏一致（`npm run qa:look` 校验）
- **黄金时刻光照**：低角度西晒太阳、软阴影、PMREM 环境反射、灯笼与火焰的实际光源、体积感沙尘/热浪/风动布幔
- **程序化第一人称 VXR-7 视模**：分件式枪身、开放式红点镜、枪管/护木/弹匣/枪机、双手、枪带、枪口焰、抛壳、换弹与后坐动画
- **4 把可携带武器**：VXR-7 全自动、RPG-7 火箭筒（真实弹丸 + 范围爆炸溅射）、M-77 加特林（预转后 1150 RPM）、SG-12 霰弹枪（8 弹丸 / 距离衰减）；每把独立弹匣、备弹、换弹与强化，`1-4` / 滚轮 / 手柄 / 触屏切换，HUD 右下角显示 4 个武器槽
- **机器人军团**：SCATTER-9 侦察机、VULTURE-3 步枪机、BULWARK-7 重装机、KHARON-Ω 监军与 **SIEGE WARDEN 攻城督军**（5.35m 攻城 Boss，每 5 波登场、替换监军）；A* 网格寻路、视线检测、掩体走位、命中分区（头部/躯干/核心）与材质化登场
- **Boss 战（SIEGE WARDEN / 攻城督军）**：第 5 / 10 / 15 波各 1 台，底部中央 Boss 血条实时显示，登场有震屏 + 公告，击破带连锁爆炸、大范围闪光与升级掉落
- **高密度反馈**：命中标记、击杀播报、弹着贴花、火花、沙尘、爆燃、冲击波、震屏、弹药与护甲拾取
- **战利品升级**：击毁机器人有概率掉落 **弹匣扩容（+5 发/个）**、**子弹威力（×1.05/个）**、**换弹加速（−12%/个）**；每 5 波的 Boss 必定掉落全套补给，并额外按 5% 概率掉落 4 把武器之一（`CONFIG.loot.bossWeaponDropChance` 可配置）。HUD 弹药面板会实时显示 `MAG +N // DMG +X% // RLD -Y%`，弹匣刻度条也会随容量增长
- **4 档难度（只缩放敌人血量 / 伤害）**：RECRUIT / STANDARD / VETERAN / NIGHTMARE，敌人血量 ×0.5 / ×1 / ×2 / ×4、对玩家伤害 ×0.5 / ×0.75 / ×1 / ×2，在新游戏 / 选关时选择并写入该关存档
- **战役与存档（每关独立）**：主菜单 NEW GAME / CONTINUE / SELECT STAGE，未通关关卡锁定；每个关卡一份存档 + 解锁标记，**只在进入关卡与通关时写盘**，选关继承上一关的武器 / 强化 / 生命护甲加成 / 减伤
- **稀有装备（1% 掉落）**：金色圣物，拾取后 **生命与护甲一起回满**，并永久 **+50 护甲上限**（作为关卡存档的一部分继承到下一关）
- **护盾模块（10% 掉落）**：青色六边形护盾，每次拾取 **受到的伤害 −5%**（可叠加，上限 −60%）；HUD 生命面板显示 `DR -X%`
- **生命核心（5% 掉落）**：绿色十字核心，拾取后 **生命上限 +10%**（提升上限的同时补满新增部分）；HUD 生命读数显示 `当前/上限` 与 `HP +N`
- **完全代码合成的 Web Audio**：沙漠风声、自适应战斗脉冲、枪声、机械脚步、换弹 foley、命中金属声、爆炸、UI 提示与胜利/死亡音乐，支持立体声声像与动态压缩
- **按地图切换的环境音床**：沙漠前哨 = 低频风床 + 高频气流 + 远处金属吱呀/无线电杂音/阵风事件；**热带海岛 = 深海涌浪 + 碎浪拍岸 + 浅滩拉回 + 树叶沙沙 + 程序化鸟鸣（啁啾/颤音/双音呼唤，含远处鸟群）+ 湿热虫鸣 + 随机浪涌**；由 `world.style`（map@2 的 `style: 'island'`）自动选择，`audio.setWorldStyle()` 可在不重载音频图的情况下热切换；所有声音（含卷积混响 IR、噪声、鸟鸣合成）仍为运行时生成，无外部音频文件
- **完整手柄支持**：Gamepad API 标准映射（Xbox / PlayStation / Switch Pro），左摇杆移动 + 右摇杆视角 + 模拟扳机射击 / 机瞄，带菜单焦点导航、震动反馈、热插拔自动暂停；键鼠与触屏行为完全不受影响
- **战术 HUD**：动态雷达（12Hz）、波次 / 关卡追踪（`STAGE 01/01 · OUTPOST 07` + 难度标签）、底部 Boss 血条、血量/护甲（含上限与掉落增益读数）、弹药、4 格武器槽、准星状态、方向受击指示、计分/连杀倍率、双语菜单与设置（灵敏度/音量/画质持久化、帧数显示、全屏切换）
- **帧数显示（FRAME COUNTER）**：HUD 右上（雷达下方）常驻帧率面板——FPS、平均帧时间（ms）、GOOD/FAIR/LOW 状态与最近 72 帧的帧时间柱状图；主菜单顶栏也有一行精简读数和颜色状态。默认开启，按 `F3` 或菜单/暂停 → SYSTEM CONFIG → `FRAME COUNTER` 开关，状态随设置自动保存

## 画质与分辨率

设置可以分别调节渲染分辨率、画质档、抗锯齿模式和各项特效。

- **RENDER RESOLUTION（渲染分辨率）**：`50% / 75% / 100% / 125% / 150% / 200%`，直接决定内部像素比例（相对窗口 CSS 尺寸）。切换画质档不会改变它，手动改分辨率也不会重置画质或任何特效开关。
- **RENDER QUALITY（画质）**：5 档 `LOWEST / LOW / MED / HIGH / ULTRA`，只决定**特效预算**（阴影贴图尺寸、MSAA、AO 采样、泛光强度、光柱强度、SSR/SSGI 步进、粒子/贴花密度）。低档位不再强制关闭任何特效。
- **ANTI-ALIASING（抗锯齿）**：下拉选择 `关闭 / MSAA / TAA`，即时生效并自动保存。「关闭」禁用抗锯齿。「MSAA」按画质使用 2× 或 4× 采样。「TAA」使用时间抗锯齿，MSAA 采样为 0。
- **EFFECTS（特效开关）**：`SHADOWS / BLOOM / SUN SHAFTS / AO / REFLECTIONS / GLOBAL GI / FILM GRAIN / VIGNETTE / CHROMATIC AB` 各有一个独立开关，自动保存。

| 档位 | 阴影贴图 | MSAA | AO 预算 | 泛光 | 光柱 | SSR / SSGI | 粒子/贴花预算 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **LOWEST 最低** | 512 | 2×（选择 MSAA 时） | 4 采样 | 0.12 | 0.30 | 低步进 | ~28% |
| **LOW 低** | 1024 | 2× | 6 采样 | 0.18 | 0.36 | 低步进 | ~45% |
| **MEDIUM 中** | 2048 | 2× | 8 采样 | 0.16 | 0.42 | 中步进 | ~62% |
| **HIGH 高** | 4096 | 4× | 12 采样 | 0.19 | 0.55 | 完整步进 | 100% |
| **ULTRA 极高** | 4096 | 4× | 16 采样 | 0.21 | 0.65 | 完整步进 | ~134% |

> 首次启动 / 旧存档没有独立设置时，会按旧档位继承一次特效组合（例如旧 `LOWEST` 仍默认关阴影 / 泛光 / AO，旧 `MEDIUM` 默认使用 MSAA，关闭 SSR / SSGI），并把当时的有效像素比四舍五入到新的分辨率档位。从下一次设置变更开始，所有开关都由玩家独立控制，切换画质不再改写它们。触屏设备仍默认 `MEDIUM`，并在所选分辨率之上叠加动态分辨率（0.72×–1.0×）。

### 环境光遮蔽（SSAO）

场景里的接触阴影（箱子底下、墙角、棚架/柱脚周围、踩在沙地上的物体根部）由 `src/postfx.js` 里的屏幕空间环境光遮蔽负责：`RenderPass` 之后先跑 **SSAO**（半分辨率半球采样）和 **AO Composite**（带深度感知的 3×3 上采样混合），再进入 bloom / 调色，因此泛光看到的是已经压暗过的暗部。

- **只用深度缓冲**：不依赖任何材质或 AO 贴图，`MeshStandardMaterial`、自发光、实例化植被、合批建筑和手写 shader 一律生效；法线由深度重建（中心差分），天空/远平面永远不压暗。
- **按档位缩放**：LOWEST / LOW / MED / HIGH / ULTRA 分别为 4 / 6 / 8 / 12 / 16 采样、半分辨率 AO 缓冲，半径 0.9–1.3m、强度 0.65–1.0，参数集中在 `src/postfx.js` 的 `QUALITY_PRESETS[tier].ao`。关闭时两个 pass 直接 `enabled = false`，**零开销、画面与未实现前逐像素一致**。
- **开关**：菜单 / 暂停 → **SYSTEM CONFIG → EFFECTS → AO（环境光遮蔽）** 独立开关并自动保存，默认值继承旧画质档（`LOWEST` 默认关、其余默认开）。`?ao=0` / `?ao=1` 可在启动时覆盖本次会话；`__sandstrike.setAmbientOcclusion()` 仍然直接生效。
- **设备差异**：AO 需要可读的深度纹理。桌面 Chrome/Edge（以及 SwiftShader）走 MSAA 深度 resolve 路径；少数暴露 `WEBGL_multisampled_render_to_texture` 的移动 GPU 无法解析深度，此时保留 MSAA、仅跳过 AO（控制台输出一条说明）。
- **已知边界**：这是"后处理式" AO——它乘在最终颜色上，所以**透明表面（海岛浅水）会带上其背后不透明海床的遮蔽**：开阔水面完全不受影响（实测 0/255），只有岸边岩石附近透过浅水看到的海床暗部会让水色略暗（实测均值约 20/255，且 `ao = max(ao, 0.4)` 保证不会被压死成黑块）。需要逐物体 AO 时再考虑基于深度分类的材质 mask。
- **QA / 调试钩子**：`__sandstrike.postfx.aoConfig` 返回 `{ enabled, supported, active, samples, resolution, radius, strength }`；`postfx.setAmbientOcclusion(bool)` 返回实际生效状态；`__sandstrike.setAmbientOcclusion(bool)` 同时同步设置面板与 `localStorage`；`postfx.grainOverride = 0` 可冻结时间动画的胶片颗粒，用于逐像素可复现的 A/B 截图。

### 胶片颗粒（FILM GRAIN）

全屏调色 pass 里时间动画的胶片颗粒在 **SYSTEM CONFIG → EFFECTS → FILM GRAIN** 有独立开关，下面另有 **FILM GRAIN LEVEL** 强度滑杆（0–200%，默认 100% = 当前画质档的默认颗粒量，200% 加倍）。开关关闭时滑杆自动禁用但保留数值；重新打开后恢复原强度。设置自动保存并刷新后保持。

- **开关与强度分离**：`grainOn` 控制是否写入颗粒，`grain` 只保存 0..2 的玩家系数。`src/postfx.js` 的 `SandGrade` 调色 pass 用 `uGrain = 档位默认 × 玩家系数 × (grainOn ? 1 : 0)`；切画质档时系数不变、有效量随档位默认量自动缩放（实际生效的 `uGrain` 由 `update()` 每帧写入）。
- **QA / 调试钩子**：`__sandstrike.effects.grainOn` / `postfx.effectsConfig.grainOn` 读取开关，`postfx.grainLevel` / `grainAmount` 读取系数与有效量；`postfx.setGrain(level)` 夹紧 0..2 并返回有效量，`postfx.setFilmGrainEnabled(bool)` 切换开关；`__sandstrike.setEffect('grainOn', bool)` / `setFilmGrainEnabled(bool)` 同步设置面板与 `localStorage`；`postfx.grainOverride`（null = 跟随档位，优先级最高）仍可冻结颗粒，`= 0` 适合逐像素 A/B 截图。
- **注意**：打开 SYSTEM CONFIG 时主循环会 hold canvas（暂停重绘），因此 `uGrain` uniform 要到关闭面板后的下一帧才刷新；面板内实时值以 `postfx.grainAmount` 为准——这是有意的省电 / 防卡顿行为。

### 帧数显示

HUD 右上方（侦察雷达下方）常驻 **FRAME / 帧率** 面板：整数 FPS、平均帧时间（ms）、`GOOD / FAIR / LOW` 状态灯，以及最近 72 帧的帧时间柱状图（含 16.7ms 60FPS 参考线），打开画质设置或排查掉帧时一眼可见；主菜单顶栏也有一行更精简的同源读数，方便直接对比 `LOWEST / LOW / MED / HIGH / ULTRA` 各档画质的帧率差异。

面板默认开启。按 `F3`，或在菜单和暂停界面的 **SYSTEM CONFIG → FRAME COUNTER（帧率显示）** 中切换。计数器采样实际渲染帧，统计使用约 500ms 滚动窗口。长时间中断后会重新采样。

**SYSTEM CONFIG → FRAME RATE LIMIT（帧率上限）** 支持不限及 30、60、90、120、144、165、240 FPS。默认不限，游戏按浏览器提供的显示帧运行。帧率上限实时生效，和帧率显示开关一起保存在本地。

### 全屏

菜单 / 暂停 → **SYSTEM CONFIG → FULLSCREEN（全屏）** 可一键进入 / 退出浏览器全屏，按钮实时反映当前状态：`ON` 为绿色高亮、`OFF` 为中性沙色。全屏由浏览器原生 API 驱动，若通过浏览器自己的全屏快捷键或 `Esc` 退出全屏，开关会随 `fullscreenchange` 自动同步，不会出现"显示 ON 实际不是全屏"的错位；触屏设备（手机 / 平板）同样可用，可以隐藏浏览器地址栏获得更大视野。

全屏属于**浏览器会话状态**：`requestFullscreen()` 必须由用户手势触发，因此该开关不会写入本地设置，刷新后回到窗口模式，需要时再点一次即可（其余设置仍会自动保存）。

## 截图

| | |
| --- | --- |
| ![主菜单](shots/01-menu.png) | ![第一波接敌](shots/02-gameplay.png) |
| 主菜单 / 行动简报 | 第一波接敌 |
| ![开火反馈](shots/03-action.png) | ![胜利结算](shots/04-victory.png) |
| VXR-7 开火 / 命中闪白 | 15 波完成 / SECTOR SECURED |
| ![阵亡结算](shots/05-death.png) | ![720p 菜单](shots/06-menu-720.png) |
| 阵亡 / SIGNAL LOST | 1280×720 紧凑布局 |
| ![720p 游戏画面](shots/07-gameplay-720.png) | |
| 1280×720 游戏画面 | |
| ![帧数显示](shots/fps-game-1600x900.png) | |
| 帧数显示 / FRAME COUNTER：FPS · 帧时间 · GOOD/FAIR/LOW · 72 帧柱状图 | |
| ![环境光遮蔽关闭](shots/ao-gameplay-off-1.png) | ![环境光遮蔽开启](shots/ao-gameplay-on.png) |
| SSAO 关闭：箱堆 / 沙袋 / 墙根偏平 | SSAO 开启：接触阴影压暗缝隙，天空不受影响 |
| ![胶片颗粒设置](shots/grain-pause-24.png) | |
| 胶片颗粒 / FILM GRAIN：0–200%，默认 100% = 当前画质档默认颗粒量 | |

## 验证

```bash
node scripts/check.mjs             # 语法 / 引用 / 配置契约 / 存档冒烟 / 地图 JSON 静态检查
npm run check:maps                 # 所有地图的关卡数据校验（格式/碰撞/出生点/注册表）
node scripts/qa.mjs                # 无头 Playwright 战役 QA（新游戏→难度→15 波→Boss→胜利/死亡；需先启动服务）
node scripts/save-probe.mjs        # 关卡存档 / 难度 / 继续 / 选关 / 继承 / 死亡不写盘
node scripts/weapons-probe.mjs     # 4 把武器 / Boss 掉落拾取 / 切换 / 各开火模式
node scripts/boss-probe.mjs        # 每 5 波 SIEGE WARDEN：组合 / 血量 / 血条 / 掉落
node scripts/boss-balance-probe.mjs # Boss TTK 平衡矩阵（4 难度 × 3 个 Boss 波）
node scripts/fps-probe.mjs         # 帧数显示黑盒验证（准确性/开关/持久化/布局）
node scripts/quality-probe.mjs     # 5 档画质黑盒验证（参数生效/持久化/布局/回归）
node scripts/ao-probe.mjs          # 环境光遮蔽黑盒验证（AO 开/关像素差、档位、天空、设置开关、持久化）
node scripts/film-grain-probe.mjs  # 胶片颗粒黑盒验证（滑杆/持久化/档位系数/QA 钩子）
npm run qa:grain                   # 同上（胶片颗粒探针）
node scripts/fullscreen-probe.mjs  # 全屏开关黑盒验证（进入/退出/状态同步/布局）
node scripts/mobile-qa.mjs         # 移动端触屏 / 响应式 QA（需先启动服务）
node scripts/gamepad-probe.mjs     # 手柄黑盒验证（注入虚拟手柄：检测/菜单/移动/瞄准/开火/震动/热插拔）
node scripts/gpu-band-check.mjs    # 真实 GPU 上的黑块回归（需硬件加速）
node scripts/world-verify.mjs      # 世界数据 + 固定相机截图；--compare=a,b 做像素/数据等价对比
node scripts/verify-standalone.mjs # 单文件 HTML 验证（默认 dist/sandstrike.html，file:// 直接打开）
npm run qa:devtools               # dev tools 冒烟（自动启动 Vite；两个 viewer + 编辑器：放置物 + 原有对象 SAVE/回读、Y 抬升、Ctrl+D，写 .scratch 沙箱）
npm run qa:editor-api             # 编辑 server API（Node，136 项）：placements + edits（含 y）路由 / 校验 / 原子写 / 路径穿越
npm run qa:look                   # 光影一致性：游戏 vs dev tools 的 tone mapping / 曝光 / 阴影 / 分辨率上限 / 后期 pass 顺序（含 LOWEST 档与 RAW 切换）
$env:GPU='1'; node .scratch/audio/audio-check.mjs  # 环境音床对比（岛图 vs 沙漠：频谱/事件计数/热切换）
```

> `qa.mjs` 默认用 SwiftShader 保证可复现；在这台机器上可用 `$env:QA_GPU='1'` 切到真实 D3D11 显卡（更快，截图里的帧数面板读数也更接近真机）。`save-probe` / `weapons-probe` / `boss-probe` 用 `$env:PROBE_GPU='1'` 打开硬件 GPU；`fps-probe.mjs` 始终使用硬件 GPU（软件渲染的帧率噪声会淹没准确性断言）。新探针都支持 `BASE_URL` 指定地址。

QA 会自动完成：真实点击 **NEW GAME** → 4 档难度面板选 STANDARD → 进入 OUTPOST 07（第 1 关）→ 锁定鼠标 → 波次 1 生成 → 瞄准射击/命中/击杀 → 依次清除 15 波（第 5/10/15 波为 SIEGE WARDEN Boss 战）→ CAMPAIGN COMPLETE 结算 → 重开 → 阵亡结算，并验证关卡起始存档、难度倍率、Boss 组合/血量、死亡不写盘、结算结束存档 + `cleared` 解锁，输出上方截图与 `shots/qa.json`。最终一次完整跑通为 **0 控制台错误**，64/64 断言通过、15 波、3 只 Boss、胜利与阵亡界面均正常显示。

`save-probe.mjs` 专门验证重构后的存档系统：无存档时 CONTINUE/选关锁定；NEW GAME 选难度后**进入关卡即写起始快照**（`sandstrike.progress.v2`，`run.weapons.owned=['vxr7']`、难度写入）；通关写结束快照 + `cleared=true` + 解锁下一关；刷新后 CONTINUE 可继续；**死亡 / 暂停 / 返回菜单不写盘**（localStorage 逐字节一致）且 REDEPLOY 用起始快照重开；选关继承上一关武器/强化/护甲生命上限/减伤（注入结束快照后真实进入游戏验证 HUD 与数值）；锁定关卡选关被拒绝；每档难度的敌人血量/伤害倍率生效。

`weapons-probe.mjs` 验证 4 武器系统：开局只有 1 把 VXR-7（4 个 HUD 槽位、其余空）；Boss 掉落→走近拾取→`pickup:weapon`→装备并进 HUD；API / 循环 / 真实 `Digit1-4` 切换；每把独立弹匣/备弹/模式；自动步枪 1 发/次、霰弹 1 壳多弹丸、加特林预转后 >1 发/0.5s、RPG 弹丸飞行+爆炸伤害；满 4 把后的替换分支；`exportProgression`/`importProgression` 往返。

`boss-probe.mjs` 验证每第 5 波 Boss 规则：wave 5/10/15 组合恰含 1 台 `boss`、0 台 `warlord`；Boss HP = `ENEMY_STATS.boss.hp × waveMods × 难度 hpMul`（STANDARD 2166/2499/2831，NIGHTMARE ×4）；`boss:spawn/health/defeated` 事件与底部血条（受击跟踪、死亡 1.2s 后隐藏）；Boss care package + 5% 武器掉落拾取；Boss 死后后续波次继续、第 15 波通关存档。

`boss-balance-probe.mjs` 用真实游戏循环 + 真实 VXR-7 打完整 4 难度 × 3 个 Boss 波的 TTK 矩阵（STANDARD 第 5 波 Boss 单体约 26s、含护卫整波约 37s，难度倍率比例在标定范围内），并用真实掉落的 40 次击杀统计 5% 武器掉率。

`fps-probe.mjs` 用黑盒断言验证帧数显示：HUD 与菜单读数与实际帧率（独立 `requestAnimationFrame` 计数）偏差 ≤15%、`fps × 帧时间 ≈ 1000`、默认可见且实时刷新、`F3` / 两处 SYSTEM CONFIG 开关 / `localStorage` 持久化、两处读数同步隐藏、1600×900 与 1280×720 下面板在视口内且不与雷达/准星重叠、15 秒战斗（含暂停恢复、`fastForward`、`freeze`）无 console error 且不逐帧写 DOM。结果写入 `shots/fps-probe.json` 与 `shots/fps-*.png`。

`fullscreen-probe.mjs` 用真实用户手势验证全屏开关：菜单与暂停两份 SYSTEM CONFIG 面板都有 FULLSCREEN 行、初始 `OFF`；点击后 `document.fullscreenElement` 就位且两面板 `ON` / `aria-pressed` / 高亮态同步，再次点击退出；外部（脚本或浏览器）退出全屏时开关自动跟随 `fullscreenchange` 复位；刷新后恢复窗口模式；1600×900 与 1280×720 设置面板不溢出、不遮挡 START/RESUME；移动端 844×390 触摸模拟可真实进入全屏；全程 0 console error 且不破坏游戏循环。结果写入 `shots/fullscreen-probe.json` 与 `shots/fullscreen-*.png`。

`quality-probe.mjs` 用真实点击验证 5 档画质：菜单 / 暂停各 5 个按钮（LOWEST→ULTRA）、默认 HIGH、双面板 active 与 `localStorage` 同步；逐档断言 `game/postfx/effects/enemies.quality`、`renderer.getPixelRatio()`（DPR1 下 0.55/0.75/1.0/1.0/1.0，DPR2 下 0.55/0.75/1.0/1.65/2.0）、阴影贴图 512/1024/2048/4096/4096 与 LOWEST 关阴影、泛光 null/0.18/0.28/0.40/0.50、MSAA 0/2/2/4/4；并覆盖 reload 持久化、`?quality=` 启动、游戏内实时切换、触屏 844×390、1600×900/1280×720 布局与 FPS/全屏回归。结果写入 `shots/quality-probe.json` 与 `shots/quality-*.png`。

`ao-probe.mjs` 用固定相机 + 冻结模拟验证 SSAO：`postfx.aoConfig` 逐档断言（HIGH 12 / ULTRA 16 采样，LOWEST 不支持、samples 0）；AO 开/关在 HIGH 下平均像素差 ≥ 0.5/255 且整体偏暗（AO 开启后亮度下降），天空区域差值为 0（天空不参与遮蔽）；AO 关闭时两帧逐像素一致（配合 `postfx.grainOverride = 0` 冻结胶片颗粒），开启后也保持稳定；菜单与暂停两份 SYSTEM CONFIG 的 AMBIENT OCCLUSION 开关真实点击、双面板同步、`localStorage` 持久化 + 刷新保持、重新开启后渲染恢复；HIGH→LOW→MEDIUM→LOWEST→ULTRA 实时切换无 console error；另外覆盖海岛地图水面/植被场景（开阔水面 0 差异、无压黑、无高亮光晕；浅水覆盖被遮蔽海床时的有界变暗见上文「已知边界」）。结果写入 `shots/ao-probe.json` 与 `shots/ao-*.png`（HIGH 档 A/B 截图 + 天空 + 海岛 + 设置面板共 12 张）。

`film-grain-probe.mjs` 用真实滑杆 `input` 事件验证可调胶片颗粒：菜单与暂停两份 SYSTEM CONFIG 都有 FILM GRAIN 行（range 0–200、默认 100、`[data-value="grain"]` 读数）；拖动菜单滑杆后 `ui.settings.grain` / `localStorage` / `postfx.grainAmount` 实时更新并镜像到暂停面板读数；0% 时有效 `uGrain` 为 0，200% 为当前档位默认量的 2 倍；reload 保持设置；HIGH→LOWEST→HIGH 切档保留玩家系数（有效量从 0.027 变 0.03 再回到 0.027）；`__sandstrike.setFilmGrain(0.5)` 同步 UI / 存储 / 渲染器、`postfx.setGrain` 夹紧 0..2、`postfx.grainOverride` 仍优先（0.123 / 0 / 清除）；全程 0 console error。结果写入 `shots/film-grain-probe.json` 与 `shots/grain-*.png`（菜单 / 暂停设置面板截图）。面板打开时主循环 hold canvas，探针在面板内断言 `grainAmount`、关闭面板后再断言真实 `uGrain` uniform。

`gpu-band-check.mjs` 用真实 GPU（ANGLE/D3D11）在 2476×1208 下连续射击 60 帧并逐列采样 framebuffer，断言不出现"整屏黑条"。这个问题只在硬件渲染下出现：曳光弹 shader 对可能略小于 0 的插值变量做 `pow()` 会产生 NaN，单个 NaN 像素被 bloom 的 mip 链扩散成大块黑区（SwiftShader 上不会复现）。修复方式是所有 `pow()` 前先 `clamp` 基值、整数次幂改为乘法，并在调色 pass 增加 NaN/Inf 兜底。

`verify-standalone.mjs` 则用 `file://` 打开单文件版，断言：无 module/CORS 报错、无任何网络请求、START 可点击进入游戏、渲染循环运行、15 波可通关，并把截图输出为 `shots/standalone-*.png`、结果写入 `shots/standalone-qa.json`。

`mobile-qa.mjs` 用 Playwright 的移动设备模拟（844×390 横屏 + 390×844 竖屏，DPR 3，`isMobile`/`hasTouch`）真实派发 CDP 触摸事件，断言：加载零控制台错误、主菜单开始按钮可点、虚拟摇杆能移动、右侧拖动可转向、FIRE 消耗弹药并在松手后停火、ADS / 换弹 / 跳跃 / 蹲伏 / 暂停全部生效、竖屏旋转提示、HUD 不溢出视口，并输出 `shots/mobile-*.png` 与 `shots/mobile-qa.json`。

`gamepad-probe.mjs` 用页面初始化脚本注入一个标准映射的虚拟手柄（含 `vibrationActuator`，可模拟按下 / 扳机模拟量 / 断开），黑盒断言 13 组：手柄检测与 SYSTEM CONFIG 状态行、图例自动切换、D-PAD 菜单焦点与部署难度卡片默认焦点、**纯手柄**从主菜单进入战斗、左摇杆移动方向与死区、`LB`/`L3` 冲刺与跳跃 / 蹲伏、右摇杆视角方向与俯仰夹紧、`LT` 机瞄与机瞄视角减速、`RT` 单发 / 持续射击 / 换弹、`START` 暂停恢复、拔插自动暂停与重连、震动触发与开关的 `localStorage` 持久化、PlayStation 图例切换与断开后键鼠回退、`?touch=1` 下触屏布局不受影响与零 console error；并输出 `shots/gamepad-01..07` 与 `shots/gamepad-probe.json`。注入方式不依赖真实硬件，所以 CI/无手柄机器也能复现。

`.scratch/audio/audio-check.mjs` 用真实 AudioContext + AnalyserNode 对比两套环境音床：断言岛图选中 `island` 音床（海洋/碎浪/树叶/鸟鸣层）、前哨选中 `outpost` 风床、互不泄漏；采样 16 s 统计岛图鸟鸣/浪涌/叶浪事件计数与 RMS/频谱重心（岛图约 1.7 kHz vs 沙漠约 190 Hz，频谱重心明显不同），并验证 `setWorldStyle()` 热切换两个方向都能正确重建/拆除音床；结果写入 `.scratch/audio/audio-report.json`、截图 `shots/audio/`。

## 移动端实现要点

- **触屏输入** `src/touch.js`：Pointer Events 多指手势（摇杆 + 转向 + 开火可同时进行）、自动冲刺、指针捕获、失焦/切后台自动松开所有按键；`?touch=1` 可在桌面模拟。
- **不锁鼠标**：触屏模式跳过了 Pointer Lock；桌面仍保留原有鼠标锁定逻辑。
- **性能策略**：触屏默认 MEDIUM 画质，渲染像素比按设备 DPR 收紧（LOWEST 0.6 / LOW 0.8 / MEDIUM 1.0 / HIGH 1.25 / ULTRA 1.5），并在运行中根据帧率动态调整内部渲染分辨率（0.72×～1.0×），画质设置里可手动覆盖。
- **响应式 UI**：`styles.css` 增加触屏层、安全区（刘海/home indicator）内边距、手机横/竖屏与平板媒体查询；HUD 采用紧凑布局，暂停键避开雷达，竖屏战斗显示旋转提示。

## 手柄实现要点

- **输入层** `src/gamepad.js`：每帧轮询 Gamepad API（标准映射索引，兼容 Xbox / PlayStation / Switch Pro），左右摇杆径向死区 + 响应曲线平滑，扳机模拟量驱动射击 / 机瞄；所有动作走与触屏相同的虚拟输入 API（`player.setPadMoveInput / setPadCrouchHeld / setPadSprintHeld / addLook`、`weapon.setTrigger / setAiming / startReload`），**不与键鼠共享触发状态**（只在按键边沿调用），因此键鼠、触屏、手柄可以随时混用。
- **菜单焦点**：手柄层自己维护 `.gp-focus` 焦点环与空间导航（D-PAD / 摇杆），按可见界面（部署面板 / 当前屏幕）收集按钮与滑杆；纯手柄即可完成「主菜单 → 难度选择 → 战斗 → 暂停 → 结算 → 再来一局」。
- **热插拔 / 震动**：连接状态通过 `gamepad:state` 广播给 UI（图例、状态行、提示同步），断开时由 `main.js` 自动暂停；震动通过 `vibrationActuator` 在开火 / 命中 / 击杀 / 受击时触发，可开关并持久化。
- **不抢指针锁定**：手柄开局的按钮事件不是浏览器用户手势，因此手柄活跃时不请求 Pointer Lock；之后点击画面仍可正常锁定鼠标。

## DEV TOOLS（开发工具）

调试 / 预览 / 编辑用的工具已从游戏本体拆出，独立成 `dev_tools/`（与 `src/` 平级）的 **Vite + React** 应用。游戏运行时不再链接或内嵌任何查看器，`?dev=1` 只保留游戏内调试钩子；工具单独启动。

```
dev_tools/
  MAP_EDITOR_SPEC.md      # 地图编辑器 v1（布置模型）设计与契约
  MAP_EDITOR_V2_SPEC.md   # 地图编辑器 v2（原有对象 / edits.json 覆盖层）设计与契约
  MAP_EDITOR_V2_1_SPEC.md # 地图编辑器 v2.1（Y 高度视觉抬升 / Ctrl+D / 包围盒抓取）设计与契约
  ui/                     # Vite + React 应用：MODEL VIEWER / MAP VIEWER / MAP EDITOR
  server/                 # 本地编辑 server（/api/editor）：写 placements.json + edits.json
```

```bash
npm run dev:tools      # 启动查看器 + 编辑 API → http://127.0.0.1:5199/
npm run build:tools    # 静态产物 → dev_tools/ui/dist/（gitignored）
npm run preview:tools  # 本地预览 build:tools 的产物
npm run qa:devtools    # Playwright 冒烟（自动起 Vite；覆盖两个 viewer + 地图编辑器，SAVE 写入 .scratch/ 沙箱）
npm run qa:editor-api  # 纯 Node：编辑 server 的路由 / 校验 / 原子写 / 路径穿越（136 项，含 y）
npm run qa:look        # 光影一致性探针：游戏与 dev tools 的显示链（曝光 / tone mapping / 阴影 / 分辨率上限 / 后期 pass）逐项比对
npm run editor:server  # 单独启动编辑 server（:5280；平时不需要，Vite 已同源挂载 /api/editor）
```

URL 参数：`?tab=models|map` 选查看器标签页、`?tab=editor&map=<id>` 直接进入地图编辑器画面、`?quality=medium|high|ultra`（默认 high）、`?look=game|raw` 切换预览的光影管线（默认 `game` = 与游戏运行同一条渲染链，`raw` = 无后期直出）、`?m=<modelId>` / `?map=<mapId>` 深链接、`?automation=1` 供自动化脚本使用。

> **光影一致**：地图查看器 / 地图编辑器的画面由 `src/render/look.js` 统一驱动 —— renderer 参数、ACES + sRGB + 曝光、阴影类型与画质档分辨率上限、`src/postfx.js` 后期链（HDR MSAA → SSAO → bloom → 太阳光柱 → SandGrade 调色 → ACES 输出）以及建图后的沙地法线打磨，和 `src/main.js` 是同一份代码，因此编辑器里看到的光影就是游戏运行时的光影。左栏 / 顶栏的 **LOOK GAME / RAW** 按钮可临时直出对比；`npm run qa:look` 会逐项断言两边的显示链相同（早期 dev tools 只建世界不做后期，画面偏平、饱和度偏高）。唯一例外：编辑器 45° 俯视（`island-01` ≈70 m）时 bloom 会按离地高度淡出（45–68 m），否则草地上成千上万的亚像素高光会糊成一片白遮住布置 —— 视线高度与游戏逐位一致。

- **MODEL VIEWER**（默认，`http://127.0.0.1:5199/`）：替代旧的 `models.html?dev` / `stage.html`。左侧按组列出全部模型（杂物 / 主道具 / 植被 / 草村 / 遗迹 / 海岸 / 掉落物 / 建筑 / 布料灯具 / 机器人 / 武器），支持搜索、`1-5` 切视角、`P` 切姿态与自由旋转；`?tab=models&m=<id>` 直达单个模型，加 `&view=front&pose=held` 可固定视角 / 姿态。单模型舞台 API `window.__stage` 保留，自动化脚本走 `?automation=1`。
- **MAP VIEWER**（`?tab=map`）：用 `src/config/maps/` 的真实地图数据经 `createWorld()` 渲染，可切换地图；自由飞行相机 **WASD** 移动、拖拽鼠标 / 指针环视、**Q/E** 升降、**Shift** 加速、**R** 回到出生点、滚轮调速，状态栏实时显示坐标 / 朝向 / FPS / LOOK / draw calls / 三角面数。`?tab=map&map=<id>` 指定初始地图；地图就绪后点侧边栏 **EDIT LAYOUT / 编辑布置** 进入地图编辑器。
- **MAP EDITOR（v2.1：放置物 + 原有对象 + Y 高度）**（`?tab=editor&map=<id>`）：用真实地图可视化布置模型、编辑地图原有对象。左栏 = 可放置模型库（搜索 / 分组；点击放到相机注视的地面点，或直接**拖拽进场景落点**）+ `PLACED` 已放置列表 + **ORIGINAL OBJECTS** 摘要（TOTAL / EDITED / REMOVED / EXTRAS 计数，已改对象可点击选中 / 重置；抬升过的对象行显示 y）；中栏 = 真实地图 + 自由摄像机（默认及 `R` 复位 = **45° 俯视总览**），左键点选放置物**或原有模型**（稀疏/无碰撞体的对象如长棚/平台/树冠/旗帜用 `Box3` 包围盒拾取兜底，包围盒内即可点选拖动）、按住拖动改位置、空白处拖动转视角；右栏 = 放置物属性（X/Y/Z、YAW、SCALE、GROUND SNAP、DUPLICATE、DELETE）或**原有对象检查器**（ORIGINAL 标签 + 类别/原始索引；X/Y/Z 网格，Y 仅 `<category>.supports.height` 的数组类别可调、hero 禁用并提示，X/Y/Z 下方注明「Y = 视觉抬升（碰撞仍在原地）」；YAW / SCALE 仅类别支持时启用，DELETE 除 hero 外可用，DUPLICATE 仅数组类别，RESET THIS OBJECT 撤销单个对象覆盖）。快捷键：`Delete` 删除、`[` / `]` 旋转 15°、`G` 放置物落地、`Ctrl+D` 快速复制当前选中的放置物或原有对象到旁边（保留 y/ry/s 并自动选中副本）、`Esc` 取消选中、`Ctrl+S` 保存。自动化：`?automation=1&tab=editor` 只渲染画布并暴露 `window.__mapEditor`（`state().authored`、`state().look`、`getAuthored()`、`selectAuthored / updateAuthored / removeAuthored / duplicateAuthored / resetAuthored`、`setLookMode('game'|'raw')`）。
- **保存语义（内存优先）**：编辑只在浏览器内存中进行；`SAVE` 才通过本地编辑 server 写回——放置物 → `src/config/maps/<id>/placements.json`，原有对象覆盖 → `src/config/maps/<id>/edits.json`（各自原子写，只写有改动的文件，SAVE toast 显示实际写入的文件与数量）；`REVERT` 丢弃未保存修改并从 server 重读，带未保存修改离开会提示。运行时：`placements.json` 由 `src/world/placements.js` 实例化；`edits.json` 由数据层适配器在 layout 构造后、碰撞/出生点推导前应用 XZ/ry/s 覆盖（移动/删除/复制对象的碰撞盒自动跟随），`y` 抬升对象则在推导后被摘出、由 `src/world/lifted.js` 重建为独立 Group（`world.liftedCount / liftedGroups`；碰撞盒/出生点仍在原地面 XZ）。编辑器以 `includeEdits:false` 加载原始 layout 再叠加内存编辑。加载校验分两层：base layout 用**原始数据（pristine）**校验，覆盖层单独走 `validateEditsForFormat` / `validateMapEdits`（因此用户保存的覆盖层可把对象移到地图边界之外，不会让整张图加载失败）。**原始 `props.json` / `architecture.json` 永不被编辑器改写**；放置物仍无碰撞；`edits` 是布局/碰撞覆盖层，不重建 navmesh。
- **只读 / 限制**：地形、天空、贴花不可编辑；v1 前哨的边界墙、中门、B 隧道、柱廊+纪念碑、管线、watchtower、散置木料等纯程序化结构不可单独编辑；岛屿地面草/蕨/藤/灌木为烘焙背景；hero 类别仅移动（truck 可旋转）、不支持高度，tuple 类别不支持旋转/缩放；Y 是视觉抬升（碰撞/出生点仍在原地面 XZ）；无撤销/多选。完整列表见 `dev_tools/MAP_EDITOR_V2_SPEC.md §8` 与 `dev_tools/MAP_EDITOR_V2_1_SPEC.md §5`。
- **编辑 server**：`dev_tools/server/index.mjs` 提供 `GET /api/editor/health`、`GET /api/editor/maps`、`GET|PUT /api/editor/maps/:id/placements`、`GET|PUT /api/editor/maps/:id/edits`；`edits` PUT 会拿**原始地图数据**校验 target / 类别 / 索引 / 能力（不支持旋转的类别传 `ry` 会被拒；`y` 仅 `supports.height` 类别可用、范围 [-20, 200]、且不能与 `removed:true` 同用），由 Vite 插件同源挂载到 5199（无 CORS）；默认只监听 `127.0.0.1`，map id 白名单 + 路径穿越防护，`MAP_EDITOR_MAPS_ROOT` 可把写盘根指向沙箱（QA 用）。
- 目录与用法见 **`dev_tools/README.md`**；编辑器设计与数据契约见 **`dev_tools/MAP_EDITOR_SPEC.md`**、**`dev_tools/MAP_EDITOR_V2_SPEC.md`**、**`dev_tools/MAP_EDITOR_V2_1_SPEC.md`** 与 **`src/config/maps/README.md`**。

## 开发

- 静态服务：`node serve.mjs`
- 开发工具（模型 / 地图查看器 / 地图编辑器）：`npm run dev:tools`（<http://127.0.0.1:5199>）、`npm run build:tools`、`npm run preview:tools`、`npm run qa:devtools`、`npm run qa:editor-api`、`npm run editor:server`（详见上节）
- 单文件构建：`npm run build:html`（更新材质缓存并生成 `dist/sandstrike.html`）
- 语法 / 引用 / 配置契约 / 存档冒烟 / 地图 JSON 检查：`node scripts/check.mjs`、`npm run check:maps`
- 世界数据 / 视觉等价验证：`node scripts/world-verify.mjs --tag=<name>`、`--compare=<a>,<b>`
- 无头 QA / 截图：`node scripts/qa.mjs`（需先启动服务）
- 战役存档验证：`node scripts/save-probe.mjs`（需先启动服务）
- 4 武器 / 掉落验证：`node scripts/weapons-probe.mjs`（需先启动服务）
- Boss 波次 / 掉落验证：`node scripts/boss-probe.mjs`（需先启动服务）
- Boss 平衡矩阵：`node scripts/boss-balance-probe.mjs`（需先启动服务，约 7 分钟）
- 移动端触屏 / 响应式验证：`node scripts/mobile-qa.mjs`（需先启动服务）
- 手柄黑盒验证：`node scripts/gamepad-probe.mjs`（需先启动服务；注入虚拟手柄，无需真实硬件）
- 真实 GPU 黑块回归：`node scripts/gpu-band-check.mjs`（需先启动服务）
- 帧数显示验证：`node scripts/fps-probe.mjs`（需先启动服务，硬件 GPU）
- 单文件验证：`node scripts/verify-standalone.mjs`（等价 `npm run qa:standalone`，默认校验 `dist/sandstrike.html`）
- 调试参数：`?dev=1` 暴露 `window.__sandstrike`；`?map=<id>` 选择地图；`?quality=lowest|low|medium|high|ultra` 强制画质；`?resolution=0.75`（或 `75`）强制本次启动的渲染分辨率；`?ao=0|1` 覆盖环境光遮蔽开关（仅本次会话，不写盘）；`?gamepad=0` 禁用手柄层；`?touch=1` 在桌面模拟触屏；`?world=dev` 使用灰盒调试世界
- 帧数统计（`?dev=1`）：`__devUI.perf` 读取 `{fps, frameMs, worstMs, samples, level}`，`__devUI.setShowFps(bool)` 切换面板；游戏内 `F3` 等同 SYSTEM CONFIG 开关
- 战役 / 存档（`?dev=1`）：`__sandstrike.save` = `src/save.js` 全部导出；`newCampaign(difficulty)`、`continueCampaign()`、`selectStage(stageId, difficulty)`、`startStage(stageId, difficulty)`；只读 `progress` / `stage` / `difficulty`
- 敌人 / 难度 / Boss（`?dev=1`）：`__sandstrike.forceWeapon(type)`、`__sandstrike.forceWeaponDrop(type)`、`__sandstrike.spawnBoss()`；`__devEnemies` 提供 `spawnBoss()`、`bossInfo()`、`killAll()`、`jumpToWave(n)`、`setStage(id)`、`setDifficulty(id)`、`damageArea(center, radius, amount, opts)`、`dropWeapon(type[, x, z])`、`weaponDrops()`、`state()`、`robots()`
- 开发调试：`__sandstrike.fastForward(sec)`、`killAll()`、`jumpToWave(n)`、`freeze(true)`、`renderOnce()`
- 运行时依赖 `three@0.187.0`（npm 安装，`node_modules/` 已 gitignore）与 Node 静态服务器，**首次运行前需要 `npm install`**；构建单文件版还需要 devDependencies 中的 `esbuild`，dev tools（Vite + React）需要 `vite` / `react` / `@vitejs/plugin-react`

## 贴图与材质模块

所有贴图都在加载时由 Canvas2D 程序化生成，并按**材质类型拆分为独立模块**，方便单独打磨某一种材质而不影响其它：

| 文件 | 贴图集 | 使用该贴图的材质（`src/world/materials.js` 的 `M.*`） |
| --- | --- | --- |
| `src/textures/core.js` | 共享工具：canvas / 可平铺噪声 / 法线转换 / ORM 打包 | — |
| `src/textures/cloth-common.js` | 布料共用：褶皱阴影、撕边、磨损字章 | cloth / banners 共用 |
| `src/textures/atlas.js` | 图集格子与做旧 | posters / decals 共用 |
| `src/textures/sand.js` | `lib.sand` | sand / sandDune / sandDark |
| `src/textures/adobe.js` | `lib.adobe` | adobe / adobeLight / adobeDark |
| `src/textures/stone.js` | `lib.stone`（含 `drawMasonryBlocks`） | stone / stoneDark / rock |
| `src/textures/paving.js` | `lib.paving` | paving |
| `src/textures/wood.js` | `lib.wood` | wood / woodDark / bark |
| `src/textures/crate.js` | `lib.crate` | crate |
| `src/textures/metal.js` | `lib.metal`（ORM 打包） | metal / metalDark |
| `src/textures/rust.js` | `lib.rust`（ORM 打包） | rust |
| `src/textures/sheet-metal.js` | `lib.sheet`（ORM 打包） | sheet |
| `src/textures/sandbag.js` | `lib.sandbag` | sandbag |
| `src/textures/cloth.js` | `lib.cloth` = awning / tarp / shade | cloth / awning / tarp |
| `src/textures/banners.js` | `lib.banners` = a / b / title / warn | bannerA / bannerB / bannerTitle / bannerWarn |
| `src/textures/posters.js` | `lib.posterAtlas`（8 格图集） | poster |
| `src/textures/decals.js` | `lib.decalAtlas`（16 格图集） | decal |
| `src/textures/rubber.js` | `lib.rubber` | rubber |
| `src/textures/palm.js` | `lib.frond` | frond |
| `src/textures/palm-trunk.js` | `lib.palmTrunk`（叶基"靴片"排列 + 纤维须边，绕树干无缝平铺） | palmTrunk（棕榈树干） |
| `src/textures/island-flora.js` | 热带植被聚合 = `jungle-grass` / `leaf-litter` / `broadleaf`（2×2 alpha 叶卡图集）/ `tropical-frond` / `beach-sand` | jungleGrass / leafLitter / broadleaf / broadleafDark / frondLush / beachSand / mud |
| `src/textures/island-structure.js` | 热带结构聚合 = `thatch` / `tropical-bark` / `bamboo` / `moss-stone` / `woven-wall` | thatch / thatchDark / barkTrop / barkMoss / bamboo / mossStone / ruinStone / shoreRock / woven / rope |
| `src/textures/index.js` | `createTextureLibrary()` 组装：加载阶段、进度文案、`dispose()` | — |

> 热带孤岛地图的模型/纹理规划、面数预算、材质与图集契约、下一步地图 layout 字段见
> **`ISLAND_ASSETS.md`**；岛图模型在 `src/models/world/island/`，查看器新增
> FLORA / VILLAGE / RUIN / SHORE 分组。

`src/textures.js` 只是统一导出入口（`export { createTextureLibrary } from './textures/index.js'`），其它模块的 import 无需改动。

打磨流程：

1. 只改对应的那个 `src/textures/<material>.js`（贴图绘制 + 尺寸/种子/配色常量都在这一个文件里）；
2. 用 `node serve.mjs` 开发时刷新页面即可生效（ES Module 按文件加载，无需构建）；
3. 如果发布单文件版，再跑一次 `npm run build:html`。

PBR 参数（`metalness` / `roughness` / `envMapIntensity` / `normalScale` / `vertexColors`）目前集中定义在 `src/world/materials.js` 的 `createMaterials()` 中（贴图生成本身管不到这些）；如需连参数也按材质拆分，可再把它拆到 `src/materials/` 目录。

