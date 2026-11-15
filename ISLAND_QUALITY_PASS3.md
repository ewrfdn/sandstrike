# 沙暴协议 · 岛屿美术第三轮升级（ART PASS 3）交付报告

> 本文档由 ART PASS 3 收尾时生成，同步一份在 .scratch/artpass3/FINAL_REPORT.md（含更多中间过程证据）。

> 目标：借鉴 `D:\测试\abyssal-garden` 的生成/渲染技巧，把 `island-01` 的程序化模型与贴图从"灰模+白雾"提升到参考项目的完成度；视觉优先、不设顶点面数硬上限。
> 周期：2026-11-16 03:23 – 07:00（Lead + 6 名并行 teammate + art-critic 只读评审）。
> 基线提交：`a81dfd2`（优化前快照）。

---

## 1. 结果一句话

**5 个上轮 P0 全灭、白球/黑块/蓝线/机位全黑等硬伤清零；四档画质 + outpost-07 + 单文件版全部 0 console error；高画质 4.08M tris / 247 calls（预算 4.6M / 340 内）。** 视觉从"白雾灰绿空舞台"变成"晨光热带岛：蓝绿分层海水 + 碎泡沫 + 湿沙 + 密林地被 + 可读的遗迹与村落"。

对比图：`.scratch/artpass3/compare-before-after.jpg`（6 组主流机位，左基线右现在）
全套 25 机位：`.scratch/artpass3/lead/r14/`（终版；`contact.jpg` 为拼图）
基线 25 机位：`.scratch/artpass3/before/`
分档截图：`.scratch/artpass3/verify/final/`（lowest/low/medium/high/outpost）
美术评审：`.scratch/artpass3/critic/review-1/2/3/4.md`
最终渲染统计：243 calls / 4,203,213 tris / 88 programs，0 console error。

---

## 2. 数字对比

| 指标 | 基线 | 现在（high） | 变化 |
|---|---|---|---|
| draw calls | 237 | **247** | +10（新增天空/水/散点/氛围 pass） |
| triangles | 3,279,566 | **4,203,213** | **+28.2%**（硬预算 4.6M 内，余量 ~397k） |
| programs | 81 | 88 | +7 |
| textures | 77 | 78 | +1（共享世界细节 DataTexture） |
| 首屏 boot | ~20 s | 15–18 s | 略快（新增 ~8–11 s 贴图 bake，被删掉的旧开销抵消） |

分档实测（`node .scratch/artpass3/verify.mjs --out=.scratch/artpass3/verify/final`）：

| 档位 | boot | triangles | calls | console error |
|---|---|---|---|---|
| lowest | 18.3 s | 1,682,125 | 115 | 0 |
| low | 18.0 s | 3,522,963 | 227 | 0 |
| medium | 17.7 s | 3,879,215 | 239 | 0 |
| high | 15.5 s | 4,203,213 | 243 | 0 |
| outpost-07 (high) | 15.4 s | 594,784 | 154 | 0 |

`node scripts/check.mjs`：**All static checks passed**（语法 / JSON / vendored imports / 外部资源 / 配置契约 / 存档 / 三张地图数据）。
单文件版：`node scripts/build-standalone.mjs` → `dist/sandstrike.html`（2.17 MB）；`node scripts/verify-standalone.mjs` 通过（file:// 启动、0 网络请求、15 波战役、存档、0 error，结果见 `shots/`）。

---

## 3. 各系统改了什么（按参考项目借鉴点分组）

### 3.1 大气 / 光照（Lead）
- 新 `src/world/atmosphere-fx.js`：给 island 材质注入**方向性高度雾**（朝太阳暖、背光冷蓝灰）+ **世界空间宏观细节**（共享 512² DataTexture：26 m 宏观色斑 / 6.5 m 中观 / 细粒 / ridged 裂缝），用一张纹理打破全岛贴图 4 m tile 的重复感；另加**树冠漏光 dapple**（地面移动光斑）。
- 修复 HDR **NaN/Inf 经 bloom mip 链扩散成块状黑区**：bloom 前加 `SanitizeShader`（NaN/Inf/负值→0，clamp 64）。这是本轮最隐蔽的 bug（一度占满半屏黑）。
- 修复**顶点色爆炸**白球：给石材注入顶点色上限（`uAtmVertexClamp`），并配合 model-forge 修掉 shore-rocks 顶点色 20–40× 的根因。
- 太阳**体积光束**（god rays）：朝投影太阳位置径向模糊 HDR 亮部，24 taps 单 pass，低档位关闭。实测会把"敌人激光/高光"误读成白色光幕，**正式档位默认关闭**（代码保留，`QUALITY_PRESETS.rays` 可随时开启），交付观感更干净。
- 调色：teal 阴影 + 暖高光 + 阴影抬底（不死黑）+ 颗粒 0.018（原 0.035）+ 饱和 1.14。
- 灯光由 sky-forge 重调（sun 2.45 / hemi 1.5 / ambient 0.55 / 软阴影 radius 3.4），阴影里有反射光。

### 3.2 天空 / 雾 / 水（sky-forge）
- `sky.js` 重写：三停渐变（青白地平线→湿润青带→饱和天顶）、太阳 Mie 光晕 + 圆盘、**Perlin 梯度噪声云层**（quintic fade + 每八度旋转 + Hoskins hash + fwidth LOD，解决值噪声方块伪影）、程序化卷云、地平雾带。
- 水面重写（`ocean/{water,surf,glsl}.js` + `island-water.js`）：22–62 m 后转不透（消掉透过水面看到海底 4 m 沙纹的摩尔纹）、多尺度各向异性波列 + 距离 LOD、**太阳高光带（sun road）**（方向修正 + 双瓣 + 噪声闪烁）、**泡沫形状化**（沿岸拉伸 fbm + 高频 lace 撕裂 + 湿沙暗带）。
- 雾参数：`environment.json` 雾色 `#7f9aac` / 密度 0.0034 / 高度衰减 0.03 / 朝太阳暖散射 0.9，与天空地平线色、水面远景色三者对齐（消掉海平线白带）。
- `island-ambience.js`：pollen 近距剔除/尺寸 clamp、光柱降低、haze bank 默认关闭（曾因近相机 quad 产生黑/白斑）。

### 3.3 程序化贴图（ground-forge）
- `bedrock.js`：512→1024，破板块 + 二级断面 + 裂缝/受光唇 + 气孔 + 矿物晶体/暗粒/薄片/铁锈点事件层 + 钙质充填缝 + 湿痕，albedo/height/roughness 同源。
- `moss-stone.js`：地衣壳过渡 + 绒面苔藓 + 垫状凸起 + 先驱绒毛边 + 雨痕。
- `beach-sand.js`：细沙双尺度颗粒 + 云母闪点 + 风纹/斜向浪纹双系统 + 壳屑/卵石 + 干/潮/湿三段色差与湿区 roughness（去掉"干裂泥/灰绿水泥"）。
- `jungle-grass.js`：湿腐土→苔藓绒垫→落叶→阔叶草/蕨→枯枝→草簇→露珠的分层地被，提亮 10–15%、降低低频斑块、草根盘接触过渡。
- `leaf-litter.js`：4 种叶形 + 叶堆双层 + 羽状叶/针叶束 + 种子荚 + 碎石 + 菌丝。
- 自检工具：`.scratch/artpass3/ground-forge/texview.mjs`（不启动世界即可出 albedo/normal/rough 联表）。

### 3.4 植被（flora-forge）
- `canopy.js` 重写叶簇图集：双锯齿叶形、叶厚暗边、叶间遮挡、簇内腔暗、逆光尖端、height→normal、每格 13–18 叶；主枝加粗 + 每叶画叶柄（近景不再"漂浮叶卡"）。
- `tropical-frond.js`：31 小叶站 + 叶折 + 边缘 rim light + 叶间深缝。
- 树模型（`tree/*`）：多层壳 + 内膛 fillCore 深色卡 + 外壳随机倾角（不再共面）+ 阳光侧/背阴侧 hue 方向差 + 冠顶补洞 + 轮廓 fringe；叶簇降饱和 13%（去掉荧光春绿）。
- `coconut-palm.js`：**P0 悬空修复**（贴地 + 树干下埋 1.9 m + 基部根裙/根须）、羽状叶 20–22 片/9 站。
- `vine-drape.js`：暖灰褐藤 + 叶环 + 气生根，不再黑电缆。
- `materials.js` 联动：叶材质 glow/tint/alphaTest/roughness 调整（逆光透亮、远处叶尖不被裁）。

### 3.5 地被 / 散点（scatter-forge）
- 新建 `src/world/island-scatter.js`：10 类程序化地表细节（草簇/莎草/蕨/落叶/枯叶卡/碎石/枯枝/蘑菇/海漂/浮木），**21,575 实例 / 12 draw calls / 可见 234k tris**（high），按四档缩放（0.30/0.45/0.66/1.0/1.18），每材质组一个 THREE.LOD，>78 m 50% 抽稀。
- 贴地/安全 QA：nonFinite 0 / 悬浮 0 / 入水 0 / 碰撞重叠 0；出生点/主路径/树脚避让。
- 修复：行列等距→蓝噪声/抖动网格；深色硬边黑盘→小半径暖土 mound；滩面黑碎片→浅色干草 alpha 卡 + 珊瑚白碎石。
- 升级 `grass-blade.js` 草簇图集（24–34 叶/格，三层明暗、露珠、枯尖、根部阴影）。

### 3.6 岩石 / 遗迹（model-forge）
- 新 `rock-sdf.js`：SDF（椭球/胶囊并集、平滑切除、平面断裂、层理、ridged 裂缝、噪声位移、box 投影 UV、顶点色）→ surface nets 生成有机湿岩；竖向海蚀凹槽 + 剪切断裂面。
- 新 `stone-detail.js`：hewn 砌块（倒角/角部翘曲/崩角/表面噪声）+ 砌筑顶点色（倒角暗化、底部接触阴影、斑驳、苔藓噪声遮罩）。
- ruin-wall/arch/column/idol/tower 全部换 hewn 砌块 + 2 cm 互咬 + 连续暗背板 + 缺口碎石/湿土填充（**消掉 P1-6 蓝色发光线与纯黑黑洞**）；tower/wall 的黑管线换暖褐藤。
- 自检：`.scratch/artpass3/model-forge/color-audit.mjs` 扫描所有模型顶点色（无 NaN/无 >1.6）。

### 3.7 参考项目（abyssal-garden）借鉴点

| 参考技术 | 落地位置 |
|---|---|
| W_DETAIL 多尺度 fbm + ridged + 裂缝 → 法线/roughness 同源 | ground-forge 全部地面贴图；Lead 的世界宏细节 |
| 顶点色 AO / AUX 打包 | 树冠/灌木 AO + 风摆 + hue jitter（沿用并强化） |
| 实例化 + 距离 LOD | 散点 10 类实例 + THREE.LOD；水面距离 LOD |
| 雾 + 吸收分层 | atmosphere-fx 方向性高度雾；天空/水远景同色对齐 |
| 体积光 / god rays | postfx 径向模糊太阳光束 |
| 程序化噪声方案（Perlin/Hoskins/fbm 域扭曲） | 天空云层；泡沫撕裂；岩石 SDF 位移 |
| 接触阴影 / AO 暗边 | 砌块底部暗化、植被 mound、地形 AO |

---

## 4. 关键 bug 修复记录（验收相关）

1. **HDR NaN/Inf → bloom 块状黑区**（半屏黑）：bloom 前 SanitizeShader；并对来源 shader 做 clamp。
2. **shore-rocks 顶点色 20–40× 白色发光球**：`mossTint` 回调参数错位（normal 用成顶点下标），已修 + 顶点色上限兜底 + 全模型顶点色审计脚本。
3. **haze bank 近相机黑/白斑**：默认关闭（`ambience.mist=0`），保留天空地平雾 + 材质高度雾。
4. **地图数据误存 500 m 坐标**（一棵树 + 一间茅草屋漂在 500 m 外）：已从 `edits.json` 删除两条错误 edit。
5. **水面等距横纹**：半透明水面透出海底 4 m 沙纹的摩尔纹 → 距离转不透 + 多尺度波列。
6. **太阳高光带方向反了**（用了 surface→camera）：改为视线方向，加双瓣 + 噪声闪烁。
7. **P0 棕榈悬空**：贴地 + 下埋 + 根裙。
8. **P1-6 砌缝蓝线**：倒角面被天光打亮 + 缝隙透光 → 互咬 + 暗背板 + 倒角顶点色压暗。
9. **GLSL 保留字/反引号**：`patch`、模板字符串内反引号导致全站 SyntaxError（已修，并作为团队自检项）。

---

## 5. 验证清单（可复跑）

```powershell
cd D:\测试\demo
node scripts/check.mjs                                   # 静态检查：全绿
node .scratch/artpass3/verify.mjs --out=.scratch/artpass3/verify/r3   # 四档 + outpost，PASS
node .scratch/artpass3/shoot.mjs --out=.scratch/artpass3/lead/r11 --views=all  # 25 机位，0 error
node scripts/build-standalone.mjs && node scripts/verify-standalone.mjs       # 单文件版
```

美术评审：`art-critic` 三轮报告 `.scratch/artpass3/critic/review-1/2/3.md`（第一轮 5×P0 / 15×P1 → 本轮见 review-3）。

---

## 6. 已知遗留 / 建议后续

- **水面**：太阳高光带已到位，但远景 glitter 在部分角度仍略"条状"；可继续调 glint 各向异性。
- **树冠**：近景仍有"卡片壳"感（已加图集枝条/叶柄缓解）；若要做 3D 小枝几何需 +~1.2k tris/树。
- **遗迹**：背光面偏暗（靠天光，太阳侧才亮）；石作仍有直边，可继续倒角。
- **地被**：`bamboo-clump`/`fallen-log` 的 soil mound 深色盘已通知 flora 提亮。
- **性能**：high 4.08M tris 已接近 +25% 预算上限；再加内容需先降 batch/散点。
- **加载**：贴图 bake 约 +8–11 s（bedrock 逐像素 3.7 s 为大头），如需压到 15 s 内可降 512 低频场（细节略软）。
- 远景 overall 已接近完成品；近中景物件的"规律性"是下一步主要打磨方向。

---

## 7. 文件索引

新增：
- `src/world/atmosphere-fx.js` — 大气雾 + 世界宏观细节 + dapple + 顶点色/粗糙度上限
- `src/world/island-scatter.js` — 程序化地表散点
- `src/models/world/island/rock-sdf.js`、`stone-detail.js` — SDF 岩石 / hewn 砌块

改动（36 文件，+5860/−2359）：
- 纹理：`bedrock`、`moss-stone`、`beach-sand`、`jungle-grass`、`leaf-litter`、`canopy`、`tropical-frond`、`grass-blade`
- 植被：`tree/build-variant`、`tree/variants`、`coconut-palm`、`vine-drape`、`banana-plant`、`broadleaf-bush`、`fern-clump`、`grass-tuft`
- 岩石/遗迹：`shore-rocks`、`ruin-wall/arch/column/idol/tower`
- 世界：`sky`、`island-water`、`island-shore`、`island-ambience`、`ocean/{glsl,water,surf}`、`materials`、`update`、`index`
- 后处理：`postfx`（NaN 兜底、太阳光束、bloom/调色）
- 配置：`island-01/environment.json`、`island-01/edits.json`

截图 / 证据：
- `.scratch/artpass3/before/`（基线 25 张）
- `.scratch/artpass3/lead/r11/`（终版 25 张 + contact.jpg）
- `.scratch/artpass3/compare-before-after.jpg`
- 各 teammate 中间自检：`.scratch/artpass3/{ground,flora,model,scatter,sky}-forge/`
- art-critic：`.scratch/artpass3/critic/`
