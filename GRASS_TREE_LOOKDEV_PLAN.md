# 草地 / 树木 着色与性能方案（对标 Crysis 3 参考图）

> 状态：**P0 已实施（r187 升级 + 离线烘焙管线，2026-11-16）；P1 已实施（实例化草地系统，2026-11-17）；P2 已实施（树冠着色 + LOD/impostor，2026-11-17）；P3 已实施（光照/后期，2026-11-17）；全局调色已改为科幻青绿（§17，2026-11-17）** · P4 待开工
> 对象：`island-01` 地图的草地、树冠、光照与后处理
> 前提：Three.js **0.187.0（P0 直接升级；当前 vendored r170）** / WebGL2 / 全程序化纹理（`NO EXTERNAL ASSETS`，允许代码离线烘焙，构建时生成不入库）/ 目标：本机 iGPU 60 fps，桌面为主、移动端降档
> 结论一句话：**观感差距主要不在"某个 shader 参数"，而在"密度分层 + 透光着色 + 低角度逆光 + 雾/体积光"四件事；性能上必须先把 525 draw calls / 4.2M tris 降下来，才付得起密度。**

## 0. 结论先行（按优先级）

1. **草要换架构，不是调参。** 现在 = 约 1.1 万个"整丛卡片实例"、每实例约 26 个三角形、alpha-test 贴图；参考图 = 单根叶片级别的实心几何 + 近密远疏。做法：**分块烘焙的高密度实心刀片田 + 距离 LOD + 远景退卡片/地面色**，近景 8 m 内密度提升 3–5 倍，三角面只增加约 2–3 倍（靠 LOD 与剔除付账）。
2. **草和叶用专门的轻量着色模型**，不要走 `MeshStandardMaterial` 的完整 PBR/灯光循环：几何法线 + 顶点色高度梯度 + wrap 漫反射 + 双叶高光（Kajiya-Kay）+ 背光透射 + 世界空间低频色斑 + 烘焙 AO。树冠在此基础上加"厚度/弯曲法线/双向法线"，把叶簇卡片从"纸片"变成"有体积的叶片团"。
3. **参考图的灵魂是低角度逆光。** 本工程 `island-01` 太阳仰角本来就只有 ≈15°（方向 `[0.8, 0.26, 0.52]`），方向已经对了；缺的是"面向太阳的构图 + 足够强的透射 + 雾内散射 + 体积光 + 高对比调色"。这一项性价比最高，P3 之前就能把观感拉近一半。
4. **优化主线**：draw call 525 → ≤220；整帧三角 4.2M → ≤1.3M；草只让近景投影；实例属性压到 ~12–16 B/株；纹理走程序化图集 + 压缩；后处理维持半分辨率。用"分块视锥剔除 + 距离分级硬截止（§4.1）+ 三级 LOD + 雾遮远景"换来的预算去支付密度。
5. **预期要管理**：参考图是 2013 年 AAA 写实资产 + CryEngine 的成品；本工程是程序化低模、无外部贴图。目标是"**同类着色语言与氛围**"，不是像素级复刻。建议定位为"风格化写实"（stylized-realistic），保留现有造型语言，只升级草地/树冠的密度与光感。

## 0.1 已确认的决策（v3）

| # | 决策 | 对方案的影响 |
|---|---|---|
| 1 | **坚持 `NO EXTERNAL ASSETS`**，但允许**由代码离线预烘焙**派生产物（impostor 图集、mask、实例缓冲等） | 新增 §11 烘焙管线；产物由仓库内脚本 + 固定 seed 生成，可重建、可校验，不是手作美术 |
| 2 | **风格化写实**（不是照片级复刻） | 保留现有造型语言，只升级草的密度/透光/风与树冠体积感；不追求叶片级写实贴图 |
| 3 | **草高限制在腰高以下**（≈0.55–1.0 m，极限 1.0 m） | 降低遮挡与 gameplay 风险；取消"高草挡视线"的透明/描边方案；密度预算可略降（§5.1） |
| 4 | **Three.js 改为 npm 外部依赖 + 构建，不再 vendored 入库**；升级到 **0.187.0**（r187，当前 latest） | 新增 §12；P0 增加 1 天升级 spike；CSM 等 addon 随 npm 包提供，无需再 vendor |
| 5 | **烘焙产物构建时生成、不提交仓库**；**单文件离线版把产物内联为 data URI** | §11 增加生成/缓存与内联策略；产物目录 gitignore；`build:html` 前自动 bake |
| 6 | **目标帧率：本机 iGPU 60 fps**；**远处降质 + 收窄加载/绘制范围**；CI 允许装 Chrome 跑 bake | 新增 §4.1 距离分级预算；§8 预算表按 60 fps 收紧；P1 验收 ≥55 fps、P4 收口 60 fps |

---

## 1. 参考图拆解：它为什么"贵"

| # | 画面特征 | 技术原因 | 本工程可对应的手段 |
|---|---|---|---|
| 1 | 低角度暖阳，长投影，天空过曝 | 太阳仰角 ~15–25°、色温 ~4800K、HDR + Bloom | 已有 15° 太阳，强化强度/色温/曝光与 Bloom |
| 2 | 草是"看得见叶宽和弯曲"的实心叶片 | 近景逐叶片几何（blade mesh），远景才退化为面片 | 近景实心刀片 + 中景卡片 + 远景地面色 |
| 3 | 根部暗、叶尖亮，丛内部发黑 | 垂直 AO 梯度 + 丛内遮蔽（baked AO） | 顶点色烘焙 AO + 高度颜色梯度 |
| 4 | 一片草里有黄绿、深绿、枯黄、被踩踏的斑块 | 逐株明度/色相抖动 + 世界空间低频噪声 + 踩踏 mask | instance tint + 2 octave 世界噪声 + trail mask |
| 5 | 逆光时叶尖发黄绿光，叶片间透光叠加 | 透射（translucency）：背光 + 薄叶片 + 厚度 | wrap + back transmission + 厚度通道 |
| 6 | 叶片上有 1–2 条沿叶脉拉长的高光 | 各向异性/双叶高光（Kajiya-Kay），不是 PBR 各向同性 | 两 lobe 的 Kajiya-Kay，低成本 |
| 7 | 整片草有"风浪"波前，单株还有抖动 | 低频阵风场 + 逐株相位 + 高频颤动 | 3 层风：gust 噪声 / instance phase / flutter |
| 8 | 树冠分层、成簇、暗部深、边缘逆光；地面有斑驳树影 | 叶簇卡片 + 弯曲法线 + 透光 + 阴影 | 叶簇法线偏置 + 透射 + 边缘光 + 阴影 proxy |
| 9 | 远景城市剪影被雾/空气透视分层 | 高度雾 + 太阳方向散射（inscattering） | 已有 `FogExp2 + sunScatter`，调参 + 高度雾 |
| 10 | 天空/日光 Bloom、光柱、暖高光冷暗部、颗粒 | HDR + Bloom + 体积光 + LUT 调色 + 胶片颗粒 | 已有 Bloom/Grade/Grain，补体积光与 LUT |

> 参考图里"草占画面 2/3、前景草叶遮住巴士底部"是**构图与密度**贡献的，不是 shader 能单独补的。方案里必须包含"相机高度 1.5–1.7 m + 草高 0.55–1.0 m（腰高以下）+ 出生点面向逆光"的关卡级配合。

---

## 2. 当前工程基线（实测，`island-01` / quality=high）

> 下表是 **P0 升级前（r170）** 的基线；升级到 r187 后的实测数据见 §13.4。

测量方式：headless Chrome（ANGLE D3D11，**Intel Arc B390 iGPU**，1280×720）启动游戏 → `island-01` → `__sandstrike.renderOnce()` + 场景遍历统计。

| 指标 | 数值 | 备注 |
|---|---|---|
| 整帧 draw calls | **525** | 含 4096 阴影 pass 与后处理全屏 pass |
| 整帧三角形 | **4.23 M** | 含阴影 pass 重复绘制；场景唯一几何 2.35 M |
| InstancedMesh | 90 个 / 23,985 实例 | 大量小批次，剔除粒度粗 |
| 纹理 / 几何 | 85 / 405 | 程序化生成 |
| 草地（`grassBlade`） | 5 draws / **10,984 实例** / 289,458 tris | ≈26 tris/实例，即"3 张交叉卡片式整丛" |
| 树（`barkTrop` + `vegLeaf`） | 378k + 345k tris | ≈2.1k 树皮 + 3.7k 叶冠 tris/棵 |
| 阴影 | 单张 **4096²**，ortho ±82 m → **≈4.0 cm/texel** | 草不投影；树冠阴影靠 alpha-test |
| 光照 | 太阳 **15.2°** 仰角，强度 2.45，色 `#ffe2c0`；hemi 1.5 | 方向已接近参考图 |
| 雾 | `FogExp2` 0.0034 + 大气高度雾 + sunScatter 0.9 | 基础已有，偏淡 |
| 后处理 | MSAA 4x → SSAO(半分辨率) → Bloom → Grade → 颗粒；`rays=0` | **体积光当前关闭** |
| 帧时间 | 720p 下 HUD 54 fps / **18.4 ms** | iGPU 上已接近预算上限 |

**结论：性能余量几乎为零。** 新观感不能靠"直接加东西"，必须同时做减法和结构替换（见 §7）。

---

## 3. 差距清单

| 维度 | 参考图 | 当前 | 差距量级 |
|---|---|---|---|
| 近景密度 | 每平方米数百根可见叶片 | ≈2 丛/m²，每丛 3 张卡片 | **低 1–2 个数量级** |
| 几何形态 | 实心、有厚度/弯曲的叶片 | alpha-test 平面卡片 | 结构性差距 |
| 明暗梯度 | 根暗→尖亮，丛内 AO 深 | 卡片整体均匀，弱 AO | 明显 |
| 透光 | 强逆光透射、叶尖发光 | 有弱 backlight 项，强度不足 | 中 |
| 高光 | 拉长的双叶高光 | 无/各向同性 | 中 |
| 色彩 | 斑块、枯黄、踩踏、湿度 | 近乎单一绿 | 明显 |
| 风 | 风浪 + 单株 + 互动 | 单株正弦摆动 | 中 |
| 树冠 | 簇状、有体积、边缘透光 | 卡片、偏平、透光弱 | 中 |
| 阴影 | 草/树近景细腻斑驳 | 草无影；4 cm/texel 树影 | 明显 |
| 大气 | 强雾、体积光、层次 | 雾淡、体积光关闭 | 明显 |
| 性能 | — | 4.2M tris / 525 calls @720p 18ms | **无余量，先优化** |

---

## 4. 总体架构

```
主相机
 ├─ 草 R0 (0–8 m)    实心刀片，高密度，投影（cascade 0）        ┐
 ├─ 草 R1 (8–20 m)   实心刀片，中密度，不投影                   ├ 分块 InstancedMesh
 ├─ 草 R2 (20–32 m)  卡片/简化刀片，低密度，不投影              ┘ 视锥剔除 + LOD
 ├─ 草 R3 (>32 m)    不渲染；地面 albedo/色斑 + 雾替代
 │
 ├─ 树 L0 (0–20 m)   现有卡片树（4 变体，全密度），alpha-test 阴影
 ├─ 树 L1 (20–40 m)  卡片数 1/3 + 大簇卡片，阴影降级
 ├─ 树 L2 (40–110 m) impostor billboard（8 方位 × 2 仰角，烘焙）
 ├─ 树 L3 (>110 m)   不渲染（远景天际线由 skyline 几何负责）
 │
 ├─ 灌木/落叶/小道具：按类别 35–50 m 截止，远处只留地面色
 ├─ 地面：草色斑 + 土壤/落叶过渡贴花 + 近景草根 AO
 └─ 灯光：太阳 + hemi + 环境贴图 + 雾/体积光

阴影 pass：cascade 0（≤20 m）R0 草 + 英雄物体；cascade 1（≤45 m）树/建筑
后处理：SSAO → (可选 半分辨率植被 SSS) → Bloom → 雾/光柱 → LUT Grade → 颗粒
```

### 4.1 距离分级与预算（iGPU 60 fps 目标）

目标：**本机 Intel Arc B390 iGPU、1080p 窗口、60 fps**（16.6 ms）。手段不是"等比缩所有东西"，而是**收窄远处**：

| 类别 | 全质量范围 | 降级范围 | 完全截止 | 备注 |
|---|---|---|---|---|
| 草 | 0–8 m 实心 4 段 | 8–20 m 实心 2 段；20–32 m 卡片 | **32 m** | 32 m 外地面色 + 雾；这是最大的三角形来源 |
| 树 | 0–20 m 全卡片 | 20–40 m 卡片 1/3 + 大簇 | 40 m 起 impostor；110 m 截止 | L2 每棵 2 tris |
| 灌木/落叶 | 0–20 m | 20–35 m 减卡片 | 35–45 m | 小物件不参与远景 |
| 小道具（石子/蘑菇/枝） | 0–20 m | 20–35 m | 35 m | 构建时仍生成，绘制时整块剔除 |
| 建筑/废墟 | 全距离 | — | 100 m（雾遮） | 三角形少，保留 |
| 海洋/天际线 | 全距离 | — | 相机 far（340） | 便宜，保留 |
| 动态阴影 | cascade 0 ≤20 m | cascade 1 ≤45 m | >45 m 无动态影 | 远处靠烘焙 AO + 雾 |
| 后处理 | SSAO 半分辨率 | Bloom 正常 | — | 体积光半分辨率 |

- **内部渲染分辨率**：1080p 窗口按 **0.75–0.9×** 动态缩放（沿用现有 adaptive scale 机制，扩展到桌面），目标始终 60 fps；HUD 显示实际 scale。
- **加载范围**：本岛小，构建期仍全岛生成；但"绘制范围"按上表硬截止，避免远处几何进入 draw list。未来开放世界时再引入按玩家位置流式加载。
- 预期收益：草可见三角形从"全岛 10 万株"降到约 **8–9 万株 / 0.55–0.6 M tris**；树远距离从 ~4k tris/棵降到 2 tris/棵；阴影 pass 顶点再降 30–40%。

---

## 5. 草地方案

### 5.1 几何与密度（核心）

- **单根叶片几何**：3–4 段、6–8 个三角形（顶端收窄、中段弯曲）。近景用 4 段，中景 2 段。单面几何 + `DoubleSide`，在片元里按 `gl_FrontFacing` 翻法线即可（薄叶片不需要背面剔除）。
- **分块烘焙**：岛屿草区半径 ~44 m → 按 **8–12 m 分块**（约 64–120 块），逐块用现有确定性噪声 + `occupancy`（trail / shade / blocked）生成实例，写入 `InstancedBufferAttribute`。共享同一份叶片几何，实例属性压到 **12–16 B/株**：
  - `pos`（半精度 3×2 B）+ `scale/height`（1 B×2）+ `yaw/lean`（1 B×2）+ `phase`（1 B）+ `tint`（RGB 3 B）
  - 也可用 2×`vec4`（量化）统一打包，避免 4×4 矩阵（64 B/株）。
- **为什么不走 GPU 放置**：WebGL2 没有 compute / indirect draw，无法优雅地"按密度贴图实时生成并压缩实例列表"；本岛尺寸固定，烘焙方案确定性更好、内存可控、无每帧 CPU 成本。若未来做开放大世界，再升级为"相机跟随 clipmap + 顶点着色器放置"。
- **高度约束（v2）**：草高 **0.55–1.0 m**（腰部以下），种子穗最高 1.05 m；玩家眼高 ~1.6 m，保证越过草顶的可读性。相机高度维持 1.55–1.7 m，靠"近景叶片放大 + 密度"而不是"高过视线"制造包围感。
- **密度预算**（每档按 `high` 归一）：

| 档位 | R0（0–8 m） | R1（8–20 m） | R2（20–32 m） | 可见刀片 ≈ | 草 tris ≈ |
|---|---|---|---|---|---|
| ultra | 220 根/m² | 70 根/m² | 卡片 | 12 万 | 0.70 M |
| **high** | **160 根/m²** | **50 根/m²** | 卡片 | **10 万** | **0.50 M** |
| medium | 80 根/m² | 25 根/m² | 卡片 | 4.5 万 | 0.22 M |
| low | 40 根/m² | 卡片 | 无 | 2 万 | 0.10 M |
| lowest | 15 根/m² | 无 | 无 | 0.8 万 | 0.05 M |

> 草区约 6,000 m²，high 全量烘焙约 **50–70 万株**（含 trail/shade 稀疏区），实例内存 ~8–10 MB、构建耗时约 0.3–0.8 s（可异步/进度条）。可见量由 §4.1 的 32 m 截止 + 视锥剔除决定。

### 5.2 着色模型（片元 ≤ ~40 ALU，1–2 次采样）

```text
N  = normalize(normal + up * 0.45);            // 叶片法线向上偏置，避免侧看发黑
N  = faceForward(N, V);                        // 双面
wrap   = saturate((dot(N, L) + 0.35) / 1.35);  // 包裹漫反射
back   = pow(saturate(dot(-V, L)), 3.0)
         * saturate(1.0 - abs(dot(N, L)))      // 背光透射：视线与太阳反向时最强
trans  = thickness * back * tipMask * sunColor
spec   = kajiyaKay(T, N, L, V, 0.18) * 0.35
       + kajiyaKay(T, N, L, V, -0.10) * 0.15   // 双叶高光，沿叶脉拉长
color  = (wrap * sunColor * shadow + hemi(N) + SH)
         * baseColor + trans * transColor + spec * sunColor
color *= ao;                                   // 顶点 AO × 高度梯度
```

- `baseColor`：根部深绿（`#1c3a1a` 附近）→ 叶尖黄绿（`#9fbe52` 附近）按 `height^1.5` 插值，再乘世界空间 2 octave 噪声色斑（黄绿/深绿/枯黄）与逐株 tint。
- **不做**：normal map、PBR 金属度/粗糙度、IBL/环境贴图逐像素采样、灯光数组循环、SSAO 逐像素——这些对草叶没有收益、全是成本。
- **阴影**：只采样 cascade 0 一张图的 1 次 PCF（3×3 或 4-tap）；远处草不采样阴影，用烘焙 AO + 雾。
- **颜色图集**：如果坚持用贴图，2K 程序化图集（4–6 个物种、含 alpha 外扩、mip 链），否则可以直接顶点色 + 程序化噪声，**零贴图采样**更省。

### 5.3 风与交互

- **阵风场**：世界空间滚动 fbm（128² 程序化噪声），风速沿 `windDir` 平移；`gust = fbm(xz*0.02 - t*0.05)`，低频大尺度波前。
- **逐株相位**：`hash(cell)` 产生 0–2π 相位与 0.7–1.3 频率；幅度按高度 `t²` 增长，根部不动。
- **高频颤动**：叶尖附加 0.8–2 Hz 小幅抖动，幅度随 `t³`。
- **玩家互动**：角色 capsule 距离场（半径 ~1.2 m），把草向下/向外推并回弹；脚下可写一张 512² R8 “踩踏 mask”贴图（运行时更新，低频），同时影响草的弯曲与颜色（被踩过的草偏黄/倒伏）。
- **阴影同步**：深度材质复用同一段顶点位移（参考现有 `getFoliageDepthMaterial` 的做法，扩展为支持实例属性）。

### 5.4 阴影策略（关键优化）

- 当前单张 4096² 覆盖 ±82 m = **4 cm/texel**，草叶投影必然糊成一片；且草目前完全不投影，所以"草有阴影感"只能靠 AO。
- 推荐：**cascade 0（玩家周围 24 m，2048²，≈1.2 cm/texel）** 单独给草和英雄物体投影；cascade 1/2 覆盖中远景（树、建筑）。Three.js 需 vendor `CSM` addon（r170 示例里可直接取），或退而求其次：**4096² 跟随玩家、ortho ±30 m**（≈1.5 cm/texel），远树影用烘焙 AO/假影替代。
- 阴影 pass 中草**按 1/2 或 1/4 密度抽样**（每 2/4 株投一次），避免 shadow pass 顶点数翻倍；草阴影可以不开启 alpha（实心几何直接写深度）。
- 树影保留 alpha-test 投影；60 m 外树改用 shadow proxy（2–3 个椭球/半球），或干脆关闭阴影只留 AO。

### 5.5 抗锯齿与透明

- 近景实心几何：**没有 discard**，MSAA 4x 处理边缘即可（tile GPU / 移动端的最大收益点）。
- 远景卡片：`alphaTest + alphaToCoverage`（r170 支持，需 MSAA）或 `alphaHash` 抖动 + TAA；**禁止 blend 透明**（排序与 overdraw 灾难）。
- 图集预留 4–8 px padding、颜色外扩，避免 mip 后黑边。

### 5.6 地面衔接

- 草根处用地形顶点色渐变 + 土壤/落叶环贴花，避免"插在绿色地毯上"的漂浮感。
- 远景 (>50 m) 不画草，地面 albedo 用草色斑 + 海拔/噪声染色，雾里不可辨；这正是参考图远处草地的处理方式。

---

## 6. 树木方案

### 6.1 LOD 结构

> P2 已实施：L0 <28 m 全密度 / L1 <60 m（0.48 密度 + 1.3× 卡片）/ L2 <150 m 加载时 GPU 烘焙 impostor（2 tris/棵，8 方位 × 2 视高）。实际数值、偏差与验收见 §16。

| 级别 | 距离 | 内容 | 成本 |
|---|---|---|---|
| L0 | 0–25 m | 现有 4 变体卡片树，全密度（≈2.7k 卡片/棵） | 3.5–4 k tris/棵 |
| L1 | 25–60 m | 卡片数 1/3，大簇卡片（1.5–2 m） | ≈1.2 k tris/棵 |
| L2 | 60 m+ | impostor billboard（8 方位 × 2 仰角 × 4 变体，构建时渲染烘焙成 2K 图集） | 2 tris/棵 |

- 过渡用 **dithered fade**（alpha hash 交叉淡入）避免跳变；impostor 法线朝相机、随距离加雾。
- 树的数量可以从当前 63 棵适度增加（层次感主要靠 L0 近景与中景排布，不是数量）。
- **注意工程约束**：项目是 `NO EXTERNAL ASSETS`，impostor 必须在构建/加载时用离屏渲染烘焙（4 变体 × 8 角度 × 128 px，约几十毫秒），或允许引入预烘焙 PNG（需你确认，见 §10）。

### 6.2 树冠着色

- **弯曲法线**：`N' = normalize(N + up*0.25 + outward*0.35)`，让叶簇卡片有"体积感"，减少"纸片"读感。
- **双向法线**：`DoubleSide` + `faceForward`；背光面不要直接变黑。
- **漫反射**：wrap 0.4。
- **三项透射**（这是参考图树冠"发光"的关键）：
  1. back：`pow(sat(dot(-L, V)), 4) * sat(1 - |N·L|) * thickness` —— 逆光边缘透光；
  2. forward scatter：`sat(dot(N, L)) * thickness * 0.3` —— 顺光时叶片内部散射；
  3. ambient transmission：`hemi(N) * thickness * 0.2` —— 天光穿透。
- **高光**：两个低能量 GGX lobe（rough 0.35 / 0.65），只对太阳。
- **边缘光**：`fresnel * sunColor * rim`，逆光树冠轮廓。
- **颜色**：逐簇 hue/value 抖动；顶部偏黄绿、内部/底部偏冷暗；`color.r` 继续做 AO（现有 vertex-packed 合约可复用）。
- **厚度**：新增自定义顶点属性或打包进现有通道（`uv` 第二套/顶点色第 4 分量），由树生成器按"叶簇中心→边缘"预计算。
- **可选**：半分辨率 screen-space SSS（对透光 mask 做 2-pass blur），成本 0.5–1 ms，优先级低于逐像素透射。

### 6.3 风与阴影

- 分层：树干低频小幅 / 枝条中频 / 叶片高频颤动；阵风场与草地共用同一张噪声，保证风"同向"。
- 阴影深度材质同步位移（现有机制扩展）。
- 远树 shadow proxy；L0 树叶 alpha-test 投影保留；树冠地面 dapple 可由 shadow map 自然产生。

---

## 7. 光照与后期（把效果"卖"出去）

| 项 | 现状 | 建议 |
|---|---|---|
| 太阳 | 15°、强度 2.45、`#ffe2c0` | 保持角度；强度 → 3.0–3.4，色温略暖；hemi 1.5 → 1.1 提高对比 |
| 构图 | 出生点朝向未针对逆光 | 关卡动线设计成"侧逆光/逆光"，参考图就是逆光 |
| 雾 | `FogExp2` 0.0034 + sunScatter 0.9 | 密度 → 0.005 左右；保留并加强高度雾与太阳方向散射 |
| 体积光 | `rays = 0`（关闭） | 开启 2–3 个半分辨率径向光柱（深度/天空 mask），成本 ~0.3–0.6 ms；或树冠间隙放 billboard 光柱 |
| Bloom | 有 | 阈值略降，让天空与叶尖透光溢出 |
| 调色 | SandGrade | 加 per-map LUT：暖高光、冷暗部、绿色饱和/明度分离 |
| AO | SSAO 半分辨率 | 草根/树冠接触处用烘焙 AO 替代；SSAO 保持现状 |
| DOF | 无 | 可选：近景草叶轻微失焦（半分辨率），参考图前景略虚 |
| 颗粒/暗角 | 有 grain | 轻加 vignette，与 grain 一起做"胶片感" |

> P3 已实施：实际数值（太阳 3.1 / hemi 1.12 / 雾 0.0046 / Bloom threshold 1.85 / god rays 半分辨率 +0.17 ms）与取舍见 §15；表中建议值与最终值略有出入。
> 这一节不增加几何，主要是 uniform/参数与小 pass，**观感提升/成本比最高**，建议 P1 之后立刻做一轮。

---

## 8. 优化清单（按 ROI 排序）

| # | 优化项 | 现状 / 问题 | 做法 | 预期收益 |
|---|---|---|---|---|
| 1 | **分块视锥剔除** | 90 个 InstancedMesh 粒度粗，525 calls | 草/灌木/树按 8–12 m 分块，每块独立包围盒 | calls 525 → ≤220 |
| 2 | **草三级 LOD** | 全岛同精度；远处草仍画 26 tris/丛 | R0/R1 刀片、R2 卡片、R3 不画 | 草 tris 只增 2–3 倍却换来 3–5 倍密度 |
| 3 | **阴影 LOD** | 4096 全岛、草不投影 | 草只进 cascade 0 且 1/2 抽样；远树 proxy | shadow pass 顶点 -50~70% |
| 4 | **轻量着色器** | `MeshStandardMaterial` 灯光循环 + PBR | 草/叶自定义 ShaderMaterial（无 IBL/法线贴图） | 草片元 ALU -50%+ |
| 5 | **去掉 alpha discard** | 卡片 discard 伤 tile GPU、overdraw 高 | 近景实心几何；远景 A2C/alphaHash | overdraw / 移动端收益大 |
| 6 | **实例属性压缩** | 4×4 矩阵 64 B/实例 | 12–16 B/株（位置 half + 打包） | 顶点带宽 -70%，内存 -75% |
| 7 | **纹理图集 + 压缩** | 85 张程序化纹理，无压缩 | 2–3 本 2K 图集；KTX2/Basis（ASTC/ETC2/S3TC） | VRAM/带宽 -50~70% |
| 8 | **后处理分辨率** | SSAO 已半分辨率；Bloom/shafts 全分辨率 mip | shafts/SSS 半分辨率；合并 pass | 后处理 -0.5~1.5 ms |
| 9 | **Shader 变体收敛** | 多材质变体，首帧可能卡 | `customProgramCacheKey` 共享 + 加载期预热 | 消除卡顿 |
| 10 | **雾替代远景几何** | 远处仍画草/树 | 草 >32 m 不画；树 >40 m 用 impostor、>110 m 不画；小道具 35–45 m 截止 | 直接砍 tris |
| 11 | **MSAA vs TAA 决策** | MSAA 4x 已开 | 保持 MSAA + A2C（不引入 TAA 重投影/ghosting） | 避免复杂化 |
| 12 | **遮挡剔除（可选）** | — | WebGL2 无原生 Hi-Z，回读有延迟；岛屿小，收益低 | 最后考虑，可能不做 |
| 13 | **CPU/GC** | 每帧 ~0 草更新（烘焙后） | 保持零逐帧分配；LOD 切换在 `update()` 里做 | 稳定帧时间 |
| 14 | **移动端档位** | 5 档已有 | lowest：草卡片化、无草影、半分辨率、15 根/m² | 保住移动端 |
| 15 | **距离分级硬截止（60 fps 关键）** | 全岛同精度、无按类别截止 | §4.1：草 32 m、小道具 35–45 m、树 impostor 40 m 起 | 整帧 -30–40% |
| 16 | **内部渲染分辨率动态缩放** | 仅触屏 adaptive | 桌面也启用 0.7–0.9×，锁 60 fps；HUD 显示 scale | 帧时间 -20–30% |

### 预算表（iGPU 60 fps 目标）

| 指标 | 当前（720p high） | 目标（1080p 窗口 / 内部 0.8×，本机 iGPU） |
|---|---|---|
| draw calls | 525 | ≤ 220 |
| 整帧三角形 | 4.2 M | ≤ 1.3 M |
| 草三角形 | 289 k | 0.5–0.6 M（32 m 内可见） |
| 树三角形 | 723 k（树皮 + 叶冠） | ≤ 350 k（L2 impostor 后） |
| 阴影 pass 顶点 | 未单独统计 | -60% |
| 纹理显存 | 85 张未压缩 | ≤ 150 MB（压缩后） |
| 内部渲染比例 | 1.0 @720p | 0.8× @1080p，动态 0.7–0.9 |
| 帧时间 | 18.4 ms @720p | **≤ 16.6 ms（60 fps）**，其中 GPU ≤ 13 ms |

> 注：当前 525 calls / 4.2M tris 在 iGPU 720p 已 18.4 ms；1080p 原生是 720p 的 2.25× 像素，0.8× 内部分辨率仍有 1.44× 像素。因此"减 draw call / 减阴影重复 / 收窄远处"三件事是 60 fps 的前置条件，不是可选项。

---

## 9. 分阶段路线图（每阶段可独立验收）

### P0 — 基线、依赖升级与目标冻结（1–2 天）✅ 已完成
- 固化本方案 §2 的测量脚本（draw calls / tris / 帧时间 / 截图基线）。
- 锁定参考图裁切与 3 个验收镜头（出生点、草地近景、树冠逆光）。
- 打开 `EXT_disjoint_timer_query_webgl2`（若有）做 GPU 计时；没有就用 CPU 帧时间 + `renderer.info`。
- **Three.js 升级（§12）**：直接升 r187（npm 依赖 + 删 vendor），跑通 `check` / `qa` / 视觉回归并重定基线。
- 搭 `tools/bake` 骨架，产物写入 gitignored 的 `assets/baked/`；CI 装 Chrome，接好 `build:html` 的自动 bake + data URI 内联（§11.5）。
- **验收**：基线 JSON + 截图入库；r187 合入且观感可接受；`dist/sandstrike.html` 双击可玩且 baked 资源为 `data:`；后续每阶段对比。

### P1 — 草地新系统（3–5 天）✅ 已完成（见 §14）
- 新模块 `src/world/grass/`：`grass-field.js`（分块 + 烘焙 + LOD）、`grass-material.js`（§5.2 着色 + 风）、`grass-mask.js`（密度/AO/踩踏贴图）。
- 烘焙 mask 产物（§11.3）接入；按 §4.1 的 8/20/32 m 分级绘制；替换 `island-scatter.js` 里的草 family（保留灌木/落叶/石头）。
- 阴影：先接现有单图（仅近块投影），CSM 留到 P4。
- **验收**：0–8 m 密度 ≥160 根/m²；可见草 tris ≤0.6 M；calls 不增；截图与参考图并排评审；iGPU 1080p / 内部 0.8× **≥55 fps**（P4 收口到 60）。

### P2 — 树冠升级（2–3 天）✅ 已完成（见 §16）
- 叶簇弯曲法线 + 三项透射 + 边缘光 + 双叶高光；厚度属性接入树生成器。
- L1 大簇卡片（20–40 m）；L2 impostor 离线烘焙（40 m 起，§11.3）+ dithered 过渡。
- **验收**：树冠逆光截图；L2 单棵 ≤2 tris；树三角形 ≤350 k；远树 draw call 合并；tris 下降 ≥40%。

### P3 — 光照/后期（2–3 天）✅ 已完成（见 §15）
- 太阳/雾/体积光/Bloom/LUT/DOF（§7）。
- **验收**：三个验收镜头观感评审；后处理 ≤ +1.5 ms。

### P4 — 优化收口与档位（2–3 天）
- 分块剔除、实例压缩、图集压缩、CSM 或降到单图跟随、阴影 LOD、shader 预热。
- 更新 5 档 quality 预算；移动端 QA。
- **验收**：§8 预算表全部达标；`npm run qa` / 移动端 / 视觉回归通过。

> 合计约 **12–18 个工作日**（单人，含 Three.js 升级 spike 与烘焙管线搭建）。**P1 是最大工程量，也是观感差距的主要来源；P3 性价比最高，可与 P1 并行。**

---

## 10. 风险与需要你确认的决策

### 风险
1. **程序化资产上限**：无外部贴图/模型时，写实度有天花板；草的"物种多样/枯黄斑块/叶片细节"最终取决于程序化图集质量，可能需要专门打磨 `textures/island-flora.js`。
2. **单张阴影图限制**：Three.js 每个 DirectionalLight 只有一张 shadow map；cascade 需用 `three/addons/csm`（npm 包自带，不再是 vendor 问题），且自定义草 shader 要手动采样对应 cascade。
3. **移动端**：discard、高密度顶点、后处理都敏感；lowest 档必须允许草"卡片化"。
4. **玩法可读性（已降级）**：草高已限定腰高以下（≤1.0 m），遮挡风险可接受；踩踏/倒伏只作为观感细节，不再承担"高草挡视线"的补偿逻辑。
5. **构建时间/内存**：60–70 万株烘焙 + impostor 烘焙会拉长加载；需要进度条与异步分帧；离线烘焙产物可消除大部分首屏成本。
6. **美术一致性**：写实草 + 低模建筑可能割裂；建议统一"风格化写实"（保留色块与轮廓，提升密度/光感），不要单独把草做成照片级。

### 已关闭的决策（v3）
1. **目标帧率**：本机 iGPU 60 fps；远处降质 + 收窄绘制/加载范围（§4.1）。
2. **升级节奏**：P0 直接升 r187。
3. **CI**：允许装 Chrome，bake 在构建机/CI 跑。
4. **烘焙产物**：构建时生成，不提交；单文件版内联 data URI。

### 仍需注意的假设
- **分辨率**：60 fps 目标按 **1080p 窗口 + 内部动态 0.7–0.9×** 估计；如果要求"1080p 原生像素、不缩放"，预算会更紧，需要把草降到 80 根/m²、树 impostor 提前到 30 m，或把 60 fps 目标改为 720p 原生。
- **观感漂移**：r181/r187 的 PBR/PMREM 变化会让现有调色整体偏移，P0 重定基线时以新截图为准，旧参数只作参考。

---

## 11. 离线预烘焙管线（代码生成，兼容 `NO EXTERNAL ASSETS`）

### 11.1 定位

- **不是外部资产**：所有烘焙产物都由仓库内 JS 生成器 + 固定 seed 产出，源码是唯一 source of truth；仓库里不出现任何手工绘制/下载的贴图或模型。
- **离线而非运行时**：impostor 需要离屏渲染、ground dapple 需要遮挡计算，放在首屏会拖慢加载（移动端尤其明显）；离线一次，运行时只 `fetch` 结果。
- **确定性**：`参数 hash + seed` 决定产物 bytes；`--check` 可验证"代码改了但产物没更新"。

### 11.2 管线结构

```text
tools/bake/
  bake.mjs              # CLI: node tools/bake/bake.mjs [--check] [--only=impostors,masks]
  bake.html             # headless Chrome 里加载，import 现有 src/ 生成器（同 QA harness）
  targets/impostors.js  # 树 impostor 图集
  targets/masks.js      # 草田 height/density/shade/dryness mask
  targets/atlases.js    # 可选：树冠 AO/thickness、地面 dapple
assets/baked/
  <target>/<hash>.png|.bin|.json
  manifest.json         # 版本、seed、参数 hash、生成时间、尺寸
```

- 复用已有依赖 `playwright-core` + 本机 Chrome（与 `scripts/qa.mjs` 同一套），**不新增依赖**。
- 生成器直接 import `src/` 里的 `groundHeight`、`occupancy`、树生成器，保证烘焙结果与运行时布局一致。
- `npm run bake` 写产物到 gitignored 的 `assets/baked/`；`npm run bake -- --check` 只校验**输入参数 hash** 是否与 manifest 一致（不比对输出 bytes——GPU 渲染的 impostor 在不同驱动上不可能逐字节一致）。
- 产物按参数 hash 命名，输入变更自然产生新文件；旧文件由 `--gc` 清理。

### 11.3 烘焙清单（按收益排序）

| 产物 | 内容 | 预估体积 | 用途 | 阶段 |
|---|---|---|---|---|
| **树 impostor 图集** | 4 变体 × 8 yaw × 2 pitch，2K 图集（+ 深度/法线） | 2–4 MB PNG | 树 L2，远树 **2 tris/棵** | P2 |
| **草田 mask** | `R16 height` + `R8 density` + `R8 shade/AO` + `R8 dryness`，1024² | ~2 MB | 草田放置/着色；未来 GPU 放置升级也用 | P1 |
| 树冠 AO / thickness | 卡片/顶点级 AO、厚度、法线偏置 | < 0.5 MB | 树冠体积感与透光 | P2 |
| 地面 dapple | 树冠太阳可见度烘到 1024²（软阴影） | ~1 MB | 远景地面斑驳，替代远处树影 | P3 可选 |
| 草实例缓冲 | 分块实例属性二进制（可选） | ~8 MB | 跳过运行时 0.3–0.8 s 构建 | P1 可选 |

- **格式**：优先 PNG（浏览器零依赖解码）+ 原始 `.bin`（`DataTexture` / `Float16`）；**KTX2/Basis 暂不引入**（需要 transcoder JS，虽然算代码依赖，但为移动端带宽留到后续再评估）。
- **生成与入库（v2 已定）**：产物**不提交仓库**，由 `npm run bake` 在本地/CI 构建时生成到 `assets/baked/`（`.gitignore` 忽略）；CI 需要 Chrome（与 QA 同一套）。`npm run start` 首次缺产物时：开发期自动跑一次 bake 或运行时兜底；`npm run build:html` 自动先 bake。
- **体积预算**：全部产物合计 < 8 MB；移动端只加载半分辨率变体（尺寸/mip 减半）。

### 11.4 运行时降级

- 产物缺失 / `manifest.json` 版本不匹配 → 运行时现场烘焙（慢但可用），或退化为旧卡片树 / 平面草。
- 移动端按 `quality` 档加载不同尺寸的图集。
- **单文件离线版（v2 已定）**：`dist/sandstrike.html` 走 `file://` 无法 `fetch` 本地文件，因此构建期把烘焙产物**内联为 data URI**，写进内联 manifest（`window.__BAKED__`）。为控制体积，单文件版使用**半分辨率变体**：当前 HTML 2.2 MB，预计 +1.5–2.5 MB 后约 4–5 MB，仍可双击离线运行。

### 11.5 构建集成

```text
npm run bake                 # -> assets/baked/（gitignored）+ manifest.json
npm run start                # serve.mjs 读 assets/baked/；缺失时开发期兜底/提示
npm run build:html           # 1) 检查/执行 bake  2) esbuild  3) 内联 CSS/JS + baked data URI
npm run bake -- --check      # CI：输入参数 hash 与 manifest 比对，防止产物过期
```

- `build-standalone.mjs` 新增一步：读 `assets/baked/manifest.json` → 每个文件转 base64 → 注入 `window.__BAKED__`（或直接生成 `data:` URL 表）→ 运行时零 fetch。
- `verify-standalone.mjs` 增加断言：HTML 内无对本地路径的 `fetch(`、baked 资源以 `data:` 形式存在。
- **CI（已确认）**：构建机/CI 允许装 Chrome → `npm ci` + Chrome 后把 `bake` 作为 `build:html` 的前置步骤；本地无 Chrome 时退回运行时烘焙并给出提示。
- `.gitignore` 增加 `assets/baked/`；`npm run check` 增加"baked 产物存在 / manifest 版本匹配"的非阻断提示。

---

## 12. Three.js 依赖方式与版本升级

### 12.1 现状盘点（P0 前，已于 §13 完成升级）

- 仓库内 vendored：`vendor/three/three.module.js` + 7 个 addons，共 **1.33 MB / 15 文件**，版本 **r170**（2024 年）。
- `index.html` 用 importmap 指向 vendor；esbuild 单文件构建靠 `tsconfig.build.json` 的 paths；`dev_tools` 的 Vite 用 alias 指向 vendor；`scripts/check.mjs` 校验 import 是否存在于 vendor。
- npm registry 当前 latest：**three 0.187.0（r187）**，落后 17 个 release。
- 本工程用到的 addon：`EffectComposer / RenderPass / ShaderPass / UnrealBloomPass / OutputPass / Pass`、`RoundedBoxGeometry`、`BufferGeometryUtils`、`Sky`；这些在 r187 包内路径不变（`three/addons/*` → `examples/jsm/*`）。
- **CSM 无需再 vendor**：npm 包内自带 `three/addons/csm/CSM.js`（r187 仍在，且明确只支持 `WebGLRenderer`），正好解决原 §10 的"要不要 vendor CSM"问题。

### 12.2 结论：改成外部依赖，且可以"开发不打包"

- `package.json` 增加 `"dependencies": { "three": "0.187.0" }`（精确锁版本），删除 `vendor/three`。
- 开发期**仍然零打包器**：importmap 直接指向
  `"/node_modules/three/build/three.module.js"` 与 `"/node_modules/three/examples/jsm/"`；
  `serve.mjs` 以仓库根为静态根，本身就能服务 `node_modules`（无需改路由，只需确认 MIME）。
- 生产构建不变：`build-standalone.mjs` 的 esbuild 从 `node_modules` 解析并内联；`dev_tools` 直接 import npm 包，删掉 alias。
- 配套改动（都是小改）：
  - `index.html` importmap
  - `tsconfig.build.json` 的 `paths`
  - `scripts/check.mjs` 的 vendor 解析逻辑
  - `dev_tools/ui/vite.config.mjs` 的 alias
  - `npm run check` / `qa` 在 `npm ci` 之后运行
- 收益：仓库 −1.33 MB、升级只改一行版本、addon（含 CSM）随包提供；代价：首次需要 `npm install`（本来 devDependencies 也需要）。
- 可选退路：加 `npm run vendor:three`，把 node_modules 里实际用到的文件复制到 `vendor/`，供无网/离线演示；默认不走。

### 12.3 r170 → r187 已知影响清单（升级 spike 必查）

| 变更（release） | 影响位置 | 处理 |
|---|---|---|
| r187 PMREM 改为 cube render target，`CubeUVReflectionMapping` 删除 | `src/world/viewmodel-env.js:276`；`src/world/sky.js:462`（PMREM 环境） | 删除 mapping 赋值；重烘环境图；核对 `scene.environment` 表现 |
| r187 PMREM 质量提升 | 所有 IBL/金属材质 | 视觉重调（枪械反射、金属亮度） |
| r181 PBR 能量守恒 + 间接高光修正（粗材质更亮） | 全部 `MeshStandardMaterial` | 截图回归 → 重调 albedo / envMapIntensity / 灯光 |
| r182 `PCFSoftShadowMap` 弃用（`PCFShadowMap` 已软化） | `src/main.js:130`、`dev_tools/ui/src/stage/*.js` | 改 `PCFShadowMap`，重调 bias/radius/阴影软度 |
| r183 Sky 移除 legacy gamma | `src/dev-world.js`（Sky addon） | 仅 dev world 观感变化，重调参数或忽略 |
| r185 `updateWorldMatrix()` 尊重 `matrixWorldNeedsUpdate` | 16 处 `matrixAutoUpdate=false`（`models/core.js`、`batcher.js`、`terrain.js`、`island-scatter.js`…） | 审计：目前都调用 `updateMatrix()`，应安全；QA 验证静态物体位置 |
| r186 新增 `Object3D.dispose()` | 自定义 dispose 路径 | 检查是否有同名方法冲突 |
| r186 `Source`→`TextureSource` | 未直接使用 | 无需改 |
| r187 `setViewport/setScissor` 绑定 RT 时不再乘 pixelRatio | 未直接使用 | 无需改 |
| r188（尚未发布）`Float16BufferAttribute` 改用 `Float16Array` | 未来草实例半精度属性 | 草系统先按 r187 实现，r188 再切 |

### 12.4 执行建议（v3：直接升 r187）

1. **P0 时间盒 1–2 天**：分支 `chore/three-r187` → 加 npm 依赖、删 vendor、改 importmap/tsconfig/check/vite → 跑 `npm run check`、`qa`、三个验收镜头截图。
2. 修完 §12.3 的已知项、截图回归通过后**直接合入并重定基线**（不再保留 r170 分支；新草/树代码以 r187 为基准）。
3. **版本选择**：0.187.0（latest），不选中间版本——r181/r187 的 PBR/PMREM 视觉重调无论如何都要做一次。
4. 升级完成后，本方案的草/树 shader 以 r187 的 GLSL chunk 与 `ShaderMaterial` 为基准编写，避免二次迁移。
5. 若 r187 出现无法在 2 天内解决的阻塞（例如 PMREM 行为破坏环境光），才临时降级到 r184/r185 并记录原因；**r170 不再作为长期方案**。

---

## 13. P0 执行记录（2026-11-16，已完成）

### 13.1 Three.js r187 升级

- `three@0.187.0` 已作为 npm 唯一运行时依赖写入 `package.json` / `package-lock.json`；`vendor/three`（1.33 MB / 15 文件）已删除。
- `index.html` importmap、`tsconfig.build.json` paths、`scripts/check.mjs` 的 import 校验、`dev_tools/ui/vite.config.mjs` 的 alias 全部切到 `node_modules`；`npm run build:tools` 通过（251 modules）。
- 代码适配只有两处，未见其它 r170→r187 破坏：
  - `src/world/viewmodel-env.js`：删除已移除的 `CubeUVReflectionMapping` 赋值。
  - `src/main.js` + `dev_tools/ui/src/stage/{model,map}-stage.js`：`PCFSoftShadowMap` → `PCFShadowMap`。
- 验证：`npm run check` 全绿；island-01 与 `?world=dev` 启动 0 console error；`r181/r187` 的 PBR/PMREM 观感漂移存在，留到 P1/P3 统一重调。

### 13.2 离线烘焙管线

- 新增 `tools/bake/`：`bake.mjs`（CLI + 内建静态服务器 + headless Chrome）、`bake.html` / `bake-page.mjs`、`targets/`（P0 先放 `smoke` target，P1/P2 接草 mask / 树 impostor）。
- 产物写 `assets/baked/`（已加 `.gitignore`）；`manifest.json` 记录输入 hash，支持 `--check`（CI）与 `--if-missing`（本地/构建）。
- `npm run build:html` 现在会先 `bake --if-missing`，再在 `scripts/build-standalone.mjs` 里把产物转成 `data:` URI 注入 `window.__BAKED__`；`verify-standalone.mjs` 新增断言。
- 实测：`npm run bake` 生成 82.7 KB 的 smoke PNG；单文件版 2.37 MB，`window.__BAKED__` 内含 1 个 `data:image/png`；file:// 下 0 网络请求。

### 13.3 回归结果（r187）

| 检查 | 结果 |
|---|---|
| `npm run check` | 全绿（含 3 张地图数据） |
| `npm run build:tools` | 通过，251 modules |
| `npm run build:html` | 通过，2.37 MB，baked 内联 |
| `npm run qa:standalone`（file://，15 波 campaign） | **0 error**：加载 / 菜单 / 开场 / 渲染循环 / Boss 波 5·10·15 / 通关存档全部通过 |
| island-01 启动 | 0 console error；无 deprecation 警告 |
| `?world=dev` 启动 | 0 console error（Sky addon 正常） |

### 13.4 升级后基线（island-01 / high / 720p / iGPU）

- 模拟进行中采样 240 帧：**median 16.7 ms（60 fps）**、avg 21.1 ms、p95 41.8 ms（尖峰来自敌人/AI 与首帧编译，非稳态 GPU 成本）。
- 整帧：**589 draw calls / 4.33 M tris**（P1 目标仍是 ≤220 calls / ≤1.3 M tris）。
- 结论：r187 没有明显稳态性能回退；60 fps 目标的主要工作量仍在 P1（草）与 P4（收口）。

### 13.5 遗留到 P1（已完成，见 §14）

- 草田系统（`src/world/grass/`）、按 §4.1 的 15/46 m 分级 —— **已在 §14 落地**（草 mask 离线烘焙顺延到 P4；P1 直接复用运行时 `grassDensity`）。
- 用新基线重调 PBR/PMREM 后的灯光、材质与调色 —— 顺延 P3（草材质已按 r187 管线自调）。
- `assets/baked/` 在 CI fresh clone 上由 `build:html` 自动生成，需要 Chrome（已确认可用）。

---

## 14. P1 执行记录（2026-11-17，已完成）

### 14.1 交付结构

- 新增 `src/world/grass/`：
  - `grass-geometry.js`：程序化 tuft 几何（折 V 截面 + 沿高度扭转 + 逐叶弯曲；近场 9 叶 × 2 段 × 4 tris = **72 tris/tuft**，远场 4 叶 × 2 段 = 16 tris）。
  - `grass-material.js`：专用 `ShaderMaterial`（wrap diffuse + 半球/环境填充 + 叶片过滤透射 + Kajiya-Kay sheen + 根部 AO + 单张太阳阴影手动 PCF + fog/tonemapping/colorspace chunk）；**不做 PBR/灯光循环**。
  - `grass-field.js`：分块实例化、密度放置、逐帧 LOD/剔除、质量档、dispose。
- `island-scatter.js`：删除旧 `grassClumpGeo`（11200 个 alpha 卡片 clump）与对应 family；改为 `buildGrassField(ctx, { root, density: grassDensity, shade, blocked, allow, surfaceY })`，其余 13 个 scatter family（dry/understory/litter/pebbles…）原样保留；`probes.grass` 改为草场实例数并新增 `probes.grassField` 统计。
- 世界接口：`world.update(dt, time, camera)` 新增 camera（`src/main.js` 两处调用同步）；`disposeWorld()` 显式调用 `ctx.grassField.dispose()`（共享 tuft 基础几何/base material 由 field 自己释放）。
- 实例属性 20 B/tuft：`aPos` float32×3（世界坐标）+ `aData` uint8×4（yaw/宽/高/相位）+ `aTint` uint8×4（rgb tint + shade/AO）。

### 14.2 与方案的关键偏差（已记录，留待 P4 收口）

| # | 方案 | 实际实现 | 原因 / 影响 |
|---|---|---|---|
| 1 | 逐叶片实例化（单叶 4–6 tris） | **tuft 实例化**（9 叶合并成 1 个几何，72 tris） | 逐叶需要 ~0.9M 实例（~20 MB 属性 + 海量 draw/overdraw）；tuft 把实例降到 34.5k（~0.7 MB）且保留逐叶风动/弯曲。代价：叶片形状在 tuft 内是固定模板，靠 3 个几何变体 + 每实例 yaw/缩放/tint 打散重复。 |
| 2 | `THREE.LOD` | 手写逐帧距离开关：近场 10 m chunk（相机距 chunk 中心 <15 m 显示；每 chunk 最多 3 个几何变体），远场 4 个 48 m 象限（<46 m 显示） | 避免 LOD 层级/update 成本，且一个 LOD 只能互斥切一个层级；手写还能把近场变体 3 个 draw 全部一起显示。 |
| 3 | 草投影 + 逐级联阴影 | **草不进入 shadow pass**，只接收现有 4096 单张太阳阴影 + baked shade AO；阴影内保留 16% 直射作为 bounce | 4 cm/texel 的阴影贴图无法解析 6 cm 叶片，投射只会产生闪烁噪点；P4 若做 CSM 再评估。 |
| 4 | 草田 mask 离线烘焙（`tools/bake`） | **未做**：直接复用运行时 `grassDensity(x,z)`（与旧 scatter 完全同源，树荫/小径/草甸斑块布局不变） | 运行时构建 34.5k 实例约 0.3–0.5 s，不是加载瓶颈；mask 烘焙主要服务 P4 的 GPU 放置/踩踏，顺延。 |
| 5 | 0–8 m 密度 ≥160 根/m² | dense core 约 **108 根/m²**（12 tufts/m² × 9 叶），平均 ~59 根/m² | 折叠 V 叶每根 8 tris，是 flat 单片（4 tris）的 2×；在 ≤0.6M 可见 tri 预算内只能到这个密度。P4 可换 6 叶×2 段（48 tris/tuft）×24 tufts/m² ≈144 根/m² 且 tri 持平，或做 camera-following 高密度小环。 |
| 6 | 草 ≤8 draw | 实测 **25 draw**（近场 7 chunk × 3 变体 = 21 + 远场 4） | 近场变体换来的抗重复收益大于 20 个额外 draw；P4 可把 3 变体合并成 1 个 draw（vertex 里按实例 id 选形状，需要额外 attribute）或降变体数。 |

### 14.3 实测数据（island-01 / quality=high / 1280×720 / iGPU Intel Arc B390）

- 全岛实例：**near 34,548**（71 chunks）/ **far 9,215**（4 sectors）；near 总 2.49 M tris、far 0.15 M tris（不在视锥内的会被逐帧隐藏）。
- 相机内可见（草地近景视角）：7 个 near chunks × 3 变体 = 21 draw + 4 far draw = **25 draw**；可见 near 5,398 tufts × 72 = 388,656 tris + far 9,215 × 16 = 147,440 → **536,096 tris ≈ 0.54 M ≤ 0.6 M ✓**。
- 整帧（同视角，含其它 13 个 scatter family / 树 / 敌人）：**542 calls / 4.47 M tris**。
- GPU 时间（`EXT_disjoint_timer_query_webgl2`，headless Chrome + ANGLE D3D11）：1080p 内部 0.8×（1536×864）下草地 **+0.7–1.6 ms**（多次测量波动）；720p 约 **+0.5 ms**。整帧 ~27–28 ms 为**既有场景成本**，与草地无关——iGPU 60 fps 的差距主要在 P4（4.4 M tris / 542 calls）。
- 风动验证（冻结世界、只推进 `uTime`、绕过后期 grain）：同 `uTime` 两帧下方 2/3 画面像素差 **0%**；`uTime +1.3 s` 后 **56.8%** 像素发生变化 → 风动生效且无撕裂。
- 质量档：medium 20,080 near / 5,402 far；high 34,548 / 9,215；lowest 无 far 层。lowest/low/medium/high 启动均 **0 console error**；island→outpost→island 切图（world 重建 + grassField.dispose）**0 error**。
- 截图（`shots/`）：`p1-hero-gameplay.png`（出生点+UI）、`p1-hero-field.png`（草地近景）、`p1-hero-sunlit.png`（逆光/透射）、`p1-hero-wide.png`（草甸全景）、`p1-hero-field-medium.png`（medium 档对比）。

### 14.4 回归

| 检查 | 结果 |
|---|---|
| `node scripts/check.mjs` | 全绿（3 张地图） |
| `npm run build:html` | 通过：2.38 MB，baked smoke 内联为 `data:` |
| `npm run qa:standalone`（file://，15 波） | **0 error**（重新构建后的 dist 复跑，见日志） |
| `npm run qa`（dev server，QA_GPU=1，登记前 64 断言） | 57/64 通过；7 条**既有失败**均为「QA 期望单关卡 01/01，但当前关卡配置已是 2 关」导致的 HUD/victory/CONTINUE 文案断言过期（P1 未改 UI/关卡配置；游戏运行 0 console error）。建议 P4 前同步 QA 或配置。 |
| island-01 / quality 各档启动 | 0 console error |
| 切图 / dispose | 0 error |

### 14.5 P1 验收对照

| 验收项（§9 P1） | 目标 | 实测 | 结论 |
|---|---|---|---|
| 0–8 m 密度 | ≥160 根/m² | dense core 108 根/m² | ✗ 受 tri 预算限制，偏差与后续方案见 §14.2#5 |
| 可见草 tris | ≤0.6 M | 0.536 M | ✓ |
| 草 draw | ≤8（附录 B） | 25 | ✗ 见 §14.2#6 |
| 整帧 draw calls | ≤220 | 542 | ✗ 既有场景成本，P4 |
| 整帧三角形 | ≤1.3 M | 4.47 M | ✗ 既有场景成本，P4 |
| iGPU 1080p / 0.8× ≥55 fps | ≥55 fps | 整帧 ~27–28 ms（≈36 fps，草地仅 +0.7–1.6 ms） | ✗ 差在既有场景；草自身成本达标 |
| 0 console error / 档位 / 切图 | 全绿 | 0 error | ✓ |
| 风动 / 无撕裂 | 可见风浪 | 像素差验证通过 | ✓ |

**P1 结论**：草地新系统已替换旧卡片并稳定运行，可见 tris 0.54 M 达标、草自身 GPU 成本 ~1 ms 量级；**整帧性能与 draw call 收口仍差在既有场景（P4）**，近场密度 160 根/m² 与 ≤8 draw 两项按要求记录为偏差。建议顺序：P3（光照/后期调色，观感 ROI 最高）→ P2（树冠）→ P4（预算收口 + 草 LOD/合批 + 密度补齐）。

---

## 15. P3 执行记录（2026-11-17，已完成）

### 15.1 改动结构

- `src/config/maps/island-01/environment.json`（island 场景的光照/大气）：
  - 太阳：`#ffe2c0` 2.45 → `#ffd9a2` **3.1**（`update.js` 仍叠加 ±0.3% 呼吸）；hemi 1.5→**1.12**、ambient 0.55→**0.40**、bounce 0.5→**0.42** → 抬高直射/环境对比。
  - 雾：density 0.0034→**0.0046**、sunScatter 0.9→**1.15**，保留原有高度雾/散射通道。
  - 天空：sunColor `[2.0,1.35,0.8]`→`[2.12,1.30,0.66]`、sunHaloStrength 1.0→**1.12**、hazeGlow 0.9→**1.0**、horizonWarm 略暖（`[0.66,0.43,0.22]`）。
  - `ambience.shafts` 0→**3**：启用 `island-ambience.js` 已有的世界空间光柱（1 draw call，加色 billboard 帘）；同时把帘子最近距离 26→**34 m**、强度 1.0→**0.72**，避免近景出现白色硬边光柱。
- `src/postfx.js`：
  - 后处理档位新增 `rays` 体积光强度：medium **0.42** / high **0.55** / ultra **0.65**；lowest/low 仍为 0（pass 完全不创建，零成本）。
  - 体积光实现：16-tap 径向模糊，**半分辨率（0.5×）extract pass** 写入私有 HDR RT，太阳光柱项在 **SandGrade 里一次 full-res 采样合成**（不再增加额外的 full-res read/write pass）。`uSunVisible` 由太阳投影 + 相机朝向驱动，太阳出屏/背向时整 pass 走 0 输出 early-out。
  - Bloom：threshold 2.0→**1.85**、radius 0.58→**0.62**，强度 +0.02–0.03/档（low 0.18 / medium 0.16 / high 0.19 / ultra 0.21）。
  - SandGrade：阴影偏青 `(0.84,0.98,1.10)`、高光偏暖 `(1.10,1.03,0.90)`、高光 mask 提前；对比 1.07→**1.09**；新增**绿色分离**（按 `greenness` 权重抬 g、压 r/b，不做全局加饱和，避免皮肤/金属/天空偏绿）。
  - `renderer.toneMappingExposure` 1.06→**1.03**（抵消太阳强度提升，保住高光 shoulder）。
- 未做/替代（评审后决定）：
  - **DOF**：iGPU 预算紧张，且近景草叶失焦会削弱 P1 刚建立的密度感；
  - **per-map LUT 贴图**：坚持程序化 → 用 shader 内 split-tone + 绿色分离实现同等"暖高光/冷暗部/植被分离"；
  - **出生点逆光构图**：属于关卡动线（非本阶段代码内），保留现状；验收用逆光机位截图。

### 15.2 实测数据（island-01 / quality=high）

| 项 | 结果 |
|---|---|
| god rays 成本 | **+0.17 ms**（1080p 内部 0.8× / 1536×864；timer query，rays pass on/off A/B） |
| 后处理整链 | ~7.2 ms（既有 SSAO + bloom + grade，P4 优化目标；P3 新增部分仅 +0.17 ms） |
| 帧规模（720p 草地视角） | ~558–589 calls / 4.2–4.3 M tris（P3 未增加几何，与 P1 同量级） |
| 档位 | lowest/low 无 rays pass（`uRaysEnabled=0`，绑定 1×1 黑纹理）；medium/high 正常；4 档启动 **0 console error** |
| outpost-07 | 0 console error；grade 生效、rays 因太阳在背后不参与（`sunVisible=0`） |
| 静态检查 | `node scripts/check.mjs` 全绿 |
| 单文件版 | `npm run build:html` 2.39 MB；file:// 下 island-01 **0 error / 0 网络请求**，baked 正常内联 |
| `qa:standalone`（file://，15 波） | **0 error**（BOSS 5/10/15、通关、胜利存档全部通过） |
| 截图 | `shots/p3-spawn.png`（出生点+UI）、`p3-field.png`（草地近景）、`p3-canopy-backlit.png`（树冠逆光）、`p3-sunlit.png`（逆光栈道）、`p3-outpost.png`（沙漠回归） |

### 15.3 P3 验收对照

| 验收项（§9 P3） | 目标 | 实测 | 结论 |
|---|---|---|---|
| 三个验收镜头观感 | 评审通过 | 出生点 / 草地近景 / 树冠逆光 + 逆光栈道共 4 张；对比 §14 的 P1 截图：逆光更暖、雾感与绿色分离明显，高光不糊 | ✓（树冠透光仍待 P2） |
| 后处理 ≤ +1.5 ms | ≤1.5 ms | **+0.17 ms** | ✓ |
| 太阳/雾/体积光/Bloom/LUT/DOF（§7） | 全部落地 | 太阳/雾/体积光/Bloom/grade 已落地；LUT 用 shader split-tone 替代；DOF 未做且已说明理由 | ✓ / —（DOF 记偏差） |

**P3 结论**：光照与后期改造完成，观感提升以极低成本落地（体积光 +0.17 ms，档位可控）；剩余差距集中在树冠透光（P2）与整帧 draw call/tris（P4）。**建议后续顺序调整：P2（树冠）→ P4（预算收口/60 fps）**；P3 已完成的调色参数可在 P2 完成后微调一次（树冠变亮后可能需要压 highTint 或降 bloom 强度）。

---

## 16. P2 执行记录（2026-11-17，已完成）

### 16.1 改动结构

- **新增 `src/models/world/island/tree/tree-lod.js`**（核心）：
  - 三级 LOD，按相机距离每帧重新分桶（63 棵树 × 每层矩阵写入，无分配/无 GC）：
    - **L0 < 28 m**：map 全密度卡片 + 木结构（≈9.2 k tris/棵）
    - **L1 28–60 m**：同生成器 0.48 密度 + **1.3× 卡片尺寸**（≈6.3 k tris/棵）
    - **L2 60–150 m**：impostor billboard，**2 tris/棵**
  - 分桶带 **±2.5 m 滞后**避免边界抖动；超过 150 m 不绘制（雾/远景覆盖）。
  - **加载时 GPU 烘焙 impostor 图集**（不需要外部资源/CI 产物）：每个变体渲染 8 方位 × 2 视高（192 px 单元格 → 1536×384 RGBA16F），场景灯光按 `environment.json` 的太阳/hemi/ambient/bounce + 主场景 PMREM IBL 搭建，与近景树同色；billboard shader 按「相机方位 − 实例 yaw」选单元格、按相机高度选行，并接 `FogExp2`。
  - 每帧可见性由 instance count 控制（空层 `visible=false`）；近/中层的 bark+leaves 进入 `collideMeshes` 供弹道/LOS 射线，impostor 不参与。
- **`tree/meshers.js`**：叶片几何新增 `aThickness`；卡片法线直接烘焙为**弯曲法线**（`normal + up*0.25 + 外扩*0.35`），零运行时成本。
- **`tree/build-variant.js`**：`placeCard` 计算每个卡片的弯曲法线与厚度（0.35–1，按冠层径向 + 噪声）；新增 `cardScale` 选项（L1 用 1.3× 更大的卡片在低密度下保持冠层"实心"）。
- **`src/world/foliage-fx.js`**：新增 `canopy: true` 模式——顶点传 `aThickness`，片元用**三项透射**（backlit / forward scatter / ambient）、**逆光边缘光**、**双叶高光**替换原来的单一 glow；`uFxRim` 可调。其它植被材质保持原样。
- **`src/world/materials.js`**：新增 `M.vegLeafCanopy`（`vegLeaf` 的 clone + canopy patch，glow 0.7 / rim 0.22），加入 island 大气/雾 key 列表；`vine-drape` 继续使用原 `vegLeaf`。
- **`jungle-tree.js`**：map 路径改为构建 L0+L1 几何、烘焙图集、创建 `JungleTreeLod`，挂到 `ctx.islandTrees`；预览/舞台路径不变。L1 的多余木结构几何立即 dispose。
- **`src/world/update.js`**：每帧 `ctx.islandTrees.update(camera)`；dispose 时先释放图集/材质再走通用对象清扫。

### 16.2 实测数据（island-01 / quality=high / 1280×720 / iGPU）

| 项 | 结果 |
|---|---|
| 树三角形（出生点视角） | **236,582**（L0 4 棵 = 36.3 k + L1 32 棵 = 200.2 k + L2 18 棵 = 36） |
| 树三角形（其它视角） | 20 m 视角 304.6 k / 50 m 291.0 k / 62 m 264.1 k / 95 m 145.7 k —— 全部 ≤ 350 k |
| 改造前 L0-only 等价 | ≈ 503 k（55 棵 × 平均 ~9.2 k）→ **下降 ≈ 53%** |
| 树 draw calls | 20（每变体：L0 bark+leaves、L1 bark+leaves、L2 impostor × 4 变体）；远树由 63×2 个实例合并为 **4 个 impostor draw** |
| 整帧 | 出生点 **3.56 M tris / ~560 calls**（P3 同视角 4.12 M / 562）→ tris -13.6%，calls 持平（树层数增多但草/道具未变） |
| HUD 帧时间（headless 720p，同条件） | 出生点 **21.2–21.5 ms（47 fps）**（P3 27.5–28.3 ms / 36 fps）→ ≈ -24%；绝对值为 headless，仅作方向参考 |
| 档位 | lowest 1 / low 2 / medium 3 / high 4 变体；4 档启动 **0 console error**（图集随变体数烘焙） |
| 单文件版 | `npm run build:html` 2.40 MB；file:// island-01 **0 error / 0 网络请求 / baked 正常**；帧 564 calls / 3.92 M tris（P1 同视角 544 / 4.31 M） |
| `qa:standalone`（file://，15 波） | **0 error**（BOSS 5/10/15、通关、胜利存档全部通过） |
| 静态检查 | `node scripts/check.mjs` 全绿 |

### 16.3 P2 验收对照

| 验收项（§9 P2） | 目标 | 实测 | 结论 |
|---|---|---|---|
| 树冠逆光截图 | 评审通过 | `shots/p2-lod-d62.png`（逆光穿冠）、`p2-canopy-hero.png`（冠层剪影 vs 天空） | ✓ |
| L2 单棵三角形 | ≤2 | **2** | ✓ |
| 树三角形 | ≤350 k | 236 k（出生点）～305 k（最重视角） | ✓ |
| 远树 draw call 合并 | 是 | 63 棵树远层合并为 **4 draw**（每变体 1 个 InstancedMesh） | ✓ |
| 树三角形下降 | ≥40% | **≈53%** | ✓ |

### 16.4 关键偏差（留 P4 / 后续微调）

| # | 方案 | 实际实现 | 原因 / 影响 |
|---|---|---|---|
| 1 | L1「大簇卡片 1.5–2 m」独立几何 | 复用同一生成器、0.48 密度 + `cardScale 1.3` | 视觉等效（冠层仍实心），少一套几何/维护成本；若 P4 需要可再写专用大簇变体 |
| 2 | dithered fade 交叉过渡 | **未做**，只有 ±2.5 m 滞后 | 无 TAA/alphaHash 链路，dither 需要额外材质/排序；headless 巡检未观察到明显跳变，留 P4 评估 |
| 3 | impostor 构建时烘焙入库 | **加载时 GPU 烘焙**（每变体 16 视图，1536×384 RGBA16F） | 计划 §6.1 已允许"构建/加载时离屏渲染烘焙"；不引入外部资源/CI 产物。代价：4 张图集 ≈ 18.9 MB VRAM、加载多 ~百毫秒；P4 可合并单图集/降 RGBA8 |
| 4 | 树冠整体 ≤350 k 且阴影 pass 同步降 | 主 pass 达标；**L1 木结构仍是 `lod:'map'` 全几何**（3.3–4 k tris/棵，占 L1 成本一半以上） | P4 增加「wood LOD2」（更少环数/去掉装饰枝）可再省 ~80–120 k 阴影/主 pass 顶点 |
| 5 | impostor 光照与近景完全一致 | 用完整光照 rig（含 IBL）烘焙、但**无太阳阴影** | 远处树可能比近景略亮；60 m+ 有雾/大气透视掩盖，未观察到违和；如需可加 tint 或烘焙时压强度 |
| 6 | 树冠与近景的接触阴影 | 保持现有 4096 单张阴影 + 顶点 AO | 草/树冠 CSM 仍属 P4 |

**P2 结论**：树冠从"扁平半透明卡片"升级为有体积感的弯曲法线 + 三项透射 + 边缘光/双叶高光的着色，并以三级 LOD（含加载时烘焙 impostor）把树三角形从 ~503 k 降到 236 k（-53%）、远树合并为 4 draw；**主 pass 树预算已达标，60 fps 的最后差距仍在整帧 3.5 M tris / ~560 calls（P4 收口）**。建议 P4 顺序：① 树 wood LOD2 + 草 LOD 收口；② 分块剔除/合批把 calls 压到 ≤220；③ 阴影 LOD/CSM、动态分辨率。

### 16.5 P2 后续修复：dev tools / 地图编辑器兼容（2026-11-17）

**症状**：P2 落地后，地图编辑器里 63 棵 `island.flora.jungleTrees` 全部**不可见、也没有包围盒**，无法点选（用户反馈「没有碰撞 box，不能选择了」）；Map Viewer / 编辑器的整座岛都看不到巨树。

**根因**（两个都用到了"每帧 update"的隐含契约）：
1. `dev_tools/ui/src/stage/map-stage.js` 调 `world.update(dt, elapsed)` 时**没传相机** → `updateWorld()` 里 `if (ctx.islandTrees && camera)` 永不成立，世界级 LOD 实例计数一直是 0（`count 0 / visible false`）。
2. 编辑器的 **authored 逐实例层**（`authored-layer.js`）把每棵原始树在**世界 update 循环之外**重建为独立 Group；隔离 ctx 走的是 map 路径，于是同样创建了一个没人 update 的 `JungleTreeLod` → 组内 5 个 InstancedMesh 全 `count 0`，`Box3.setFromObject()` 为空；v2.1 的"空组 → 跳过"规则让这棵树既不可见也永远点不中。顺带代价：63 棵 ×（L0+L1 两套几何 + 3 张 impostor 图集烘焙），island 编辑器启动被拖到 3 分钟级、显存浪费。

**修复**：
1. `map-stage.js`：`world.update(dt, elapsed, camera)` —— 与游戏 `main.js` 一致，Map Viewer / 编辑器的草 P1 与树 P2 LOD 恢复逐帧分桶。
2. `jungle-tree.js`：新增 **隔离单实例分支** `ctx.isolated === true`（由 `authored-layer.js` 的 `makeAuthoredCtx()` 标记，并带 `isolatedIndex`）：只构建**一个静态 map-LOD 变体**（`isolatedIndex % count`；用的是原始索引，游戏按删条目后的编辑布局分桶，个别树的变体可能差一档，纯观感、不影响拾取），不再创建 `JungleTreeLod`、不烘焙 impostor —— 组内直接是可拾取的 `InstancedMesh`（`jungle-tree-bark/leaves`），Box3 正常，编辑器启动成本回落到单变体几何（island 编辑器启动也更省 GPU）。
3. `tree-lod.js`：`JungleTreeLod` 构造时把全部实例**预置到 L0**（`_primeNear()`），首个 `update(camera)` 再按距离重分桶；这样任何漏传相机的嵌入方最差退化为"全细节可见"，而不是"整棵树消失"。
4. `map-editor-stage.js` 拾取兜底：候选组 `Box3` 为空时不再是"跳过"，而是在组锚点（`+0.9 m`）生成 1.6 m 的**交互盒**；即使某类对象在当前画质档产出空几何，也仍能点选/删除，不会出现"没有碰撞 box 就永远选不中"。选中框（`BoxHelper`）同样用这个显式盒绘制，避免 three 的 `BoxHelper.setFromObject()` 在空盒上提前返回、留下上一个选中的旧框。

**验收**（`island-01` / quality=medium，headless Chrome + SwiftShader）：
- 编辑器：63/63 棵树组 `Box3` 非空（修复前 63/63 为空）；投影点真实鼠标点击 → `state().selected = {kind:'authored', id:'island.flora.jungleTrees:62'}`；拖动后 `current.x 15.48 → 23.34`、`dirty=true`；island 编辑器（257 个 authored 对象）启动 ≈195–202 s（headless SwiftShader）、0 console error；截图 `.scratch/tree-fixed-editor.png`（选中有橙色 BoxHelper）。
- Map Viewer：切换 island 后 `ctx.islandTrees` 分桶 = L0 6+6 / L1 30+30 / L2 18（相机 150 m 内 54 棵可见、实例槽 55），0 console error。
- 游戏（`?dev=1&quality=medium&map=island-01`，`:8080`）：LOD 分桶 22+29+3 = 54 可见、0 console error —— 游戏路径（`ctx.isolated` 未定义）仍是 L0/L1/impostor 三级 LOD，本次修改不影响其行为。
- 回归：`scripts/dev-tools-smoke.mjs` 增加两条断言 —— ① Map Viewer 切到 island 后等 3 帧，要求 LOD **被相机重新分桶**（`mid+far > 0`；`_primeNear` 的初始全 L0 状态无法伪造通过，能真正抓住"忘传相机"回归）；② 新增 `[3b] island editor tree picking` 段：island 编辑器 authored 树的 `Box3` 63/63 非空 + 真实鼠标点击选中 `jungleTrees`。`qa:devtools` 全绿（0 console error / pageerror / requestfailed）。
- 静态检查：`node scripts/check.mjs`、`node scripts/world-check.mjs`、`node scripts/map-editor-api-test.mjs`（136/136）全绿；`git diff --check` 干净。

---

## 17. 全局调色：科幻青绿（2026-11-17，P3 之后追加）

### 17.1 需求

- **降低绿色饱和度**（不要把丛林绿压成荧光黄绿）；
- 整体向**浅蓝绿色（青色）**偏移；
- 带一点**科幻风格**（冷青阴影、浅青高光、轻微降饱和、对比略升）。

### 17.2 实现

只改 `src/postfx.js` 的 `SandGradeShader`（两个地图共用，HUD 是 DOM 不受影响）：

| 参数 | P3 暖色版 | 科幻青绿版 |
|---|---|---|
| `shadowTint` | `(0.84, 0.98, 1.10)` | **`(0.78, 0.99, 1.18)`**（冷青阴影） |
| `highTint` | `(1.10, 1.03, 0.90)` 暖高光 | **`(0.93, 1.05, 1.16)`**（浅青高光） |
| `uSaturation` | 1.14 | **0.98**（整体轻微降饱和） |
| `uContrast` | 1.09 | **1.12**（科幻对比略升） |
| 绿色处理 | 绿色分离**加饱和**（g×1.07、r/b 压暗） | **绿色选择降饱和**：`greenness = smoothstep(0, 0.16, g - max(r,b))`，向 `sciGreen = (L*0.90, L*1.05, L*1.14)` 混合 **45%**（黄绿也覆盖到） |
| 暗部 | 青暖混合抬 toe | 冷青抬升 `+(-0.004, 0.006, 0.014)` + toe `(0.004,0.007,0.012)`，并做 1.02 中调提亮保持"浅" |

> 若后续想更轻/更重：调 `greenness * 0.45` 系数（绿→青力度）、`uSaturation`（整体饱和度）、`shadowTint/highTint`（青强度）。P3 §15 的暖高光调色已被本节取代。

### 17.3 验证（island-01 / outpost-07，quality=high，1280×720）

| 检查 | 结果 |
|---|---|
| 观感 | `shots/sci-island-spawn.png`（村落）、`sci-island-sunlit.png`（逆光草地）、`sci-island-field.png`（草地近景）、`sci-island-canopy.png`（树冠）、`sci-outpost.png`（沙漠）——绿色明显降饱和并偏蓝绿，阴影青、高光浅青，沙漠/木/皮肤仍可读 |
| console error | island / outpost 均 **0 console error** |
| 帧规模 | 与调色前一致（calls 564–572 / tris 3.6–3.96 M；仅片元多 ~10 ALU，无新增 pass） |
| 单文件版 | rebuild 后 `dist/sandstrike.html` 2.40 MB；file:// island **0 error / 0 网络**；`qa:standalone` 15 波 **0 error** |

**结论**：调色属于全屏后处理小改动，无性能/稳定性风险；已覆盖两个地图与所有画质档（低档无 rays 但同样走 SandGrade）。如需"更科幻"可再叠加青色 Bloom 或冷色体积光，但当前已满足"浅蓝绿 + 轻科幻"的诉求。

---

## 18. 沙滩去草（2026-11-17，产品反馈："原始json 里面给我移除在沙滩上长的草"）

### 18.1 问题

沙滩环（草地外缘 → `waterline`）原本有两层草：

1. **手摆草簇**：`src/config/maps/island-01/props.json` 的 `flora.grassTufts` 有 18 簇落在草地绘制边界之外（半径 42.4–46.4 m），绿色草簇直接长在沙上；
2. **程序化干莎草**：`src/world/island-scatter.js` 的 `beachGrass` pass 还会在 `r ≈ 46.6 ± 4` 的沙滩带撒 ~560×质量档 簇干莎草（`SLOPE`/`BEACH` 均允许），是沙滩上数量最多的一层"草"，且完全不在 JSON 里。

### 18.2 改动

| 文件 | 改动 |
|---|---|
| `src/config/maps/island-01/props.json` | 删除 18 条 `flora.grassTufts`（282 → 264），其余 264 簇全部位于草地区内（最大 r 42.68 m） |
| `src/world/island-scatter.js` | 删除 `beachGrass` pass 与 `TARGET.beachGrass`；`dry` 干莎草只允许 `classify === 'grass'`（去掉 SLOPE/BEACH）；`isGrassXZ()` 改用真实草地边界 `grassPlateRadius()`（原实现用独立 fbm 近似，某些方位比真实草缘多出 ~1 m，P1 草场/蕨类会压到沙上） |
| `src/world/island-terrain.js` | 新增导出 `grassPlateRadius(terrain, angle)`；`buildIslandTerrain()` 的 `grassEdge` 改用它（草地/沙滩边界只有一个真相源） |

沙滩上保留的只剩惰性杂物：贝壳/珊瑚碎石（`scatter-beach-rubble`）、浮木片（`scatter-fallen-fronds`）、潮线海藻带（wrack），以及既有的椰树/灌木等非草植被。

### 18.3 验收（island-01，quality=medium，2026-11-17）

按 `r > grassPlateRadius(atan2(x, z))` 逐实例统计"压在沙上"的草层实例数：

| 草层 | 实例数 | 沙上实例 | 改动前 |
|---|---|---|---|
| authored `grassTufts`（`grass-tuft-*`） | 1848 | **0** | 203 |
| P1 blade field（`island-grass-field`） | 28331 | **0** | 非 0（近似边界越界） |
| 程序化干莎草（`scatter-dry-sedge`） | 1108 | **0** | 904 |
| 林下蕨/阔叶（`scatter-understory`） | 2798 | **0** | 136 |
| 沙滩惰性杂物（碎石/浮木/海藻带） | 402 / 124 / 789 | 全部在沙上（应当如此） | — |

`node scripts/check.mjs`、`node scripts/world-check.mjs`（3 map OK）通过；浏览器 0 console error；沙滩俯视截图见 `.scratch/beach-clean.png`（聊天里贴图）。

> 想恢复沙滩干莎草：把 `island-scatter.js` 的 `dry` 允许集合加回 `SLOPE`，或重新加一个低目标的 `beachGrass` pass（原实现见 git 历史）。

---

## 附录 A：文件影响面（实施时）

| 文件 | 动作 |
|---|---|
| `src/world/grass/grass-field.js`（新，P1 ✅） | 分块实例化、密度放置、逐帧距离 LOD/剔除、质量档、dispose |
| `src/world/grass/grass-material.js`（新，P1 ✅） | 草着色 + 风 + 单张太阳阴影 PCF + 透射/sheen + fog/tonemap chunk（P4：CSM/踩踏/深度材质） |
| `src/world/grass/grass-geometry.js`（新，P1 ✅） | 折叠 + 扭转的 tuft 程序化几何（近 72 tris / 远 16 tris） |
| `src/world/grass/grass-mask.js`（新，**顺延 P4**） | 密度/AO/踩踏 mask 离线烘焙；P1 直接复用运行时 `grassDensity` |
| `src/world/island-scatter.js`（P1 ✅） | 草 family 改为调用新系统；其余 13 个 scatter family 保留 |
| `src/world/update.js` / `src/world/index.js`（P1 ✅） | `update(dt, time, camera)` 传相机；dispose 时释放 grassField |
| `src/main.js`（P1 ✅ 已含 P0） | 两处 `world.update` 传 `camera`；`PCFShadowMap` |
| `src/world/quality.js` | 未改：草密度档位内聚在 `grass-field.js` 的 `TIERS`，避免 quality 与草模块双源（P4 统一预算时再合并） |
| `src/world/foliage-fx.js`（P2 ✅） | 新增 `canopy: true` 模式：aThickness、三项透射、逆光边缘光、双叶高光（其它植被不变） |
| `src/models/world/island/jungle-tree.js`（P2 ✅） | map 路径改为 L0+L1+impostor 三级 LOD 管理；预览路径不变 |
| `src/models/world/island/tree/tree-lod.js`（新，P2 ✅） | 每帧距离分桶（28/60/150 m + 滞后）、加载时 impostor 图集 GPU 烘焙、billboard 材质/实例管理、dispose |
| `src/models/world/island/tree/meshers.js`（P2 ✅） | 叶片 `aThickness` + 弯曲法线烘焙 |
| `src/models/world/island/tree/build-variant.js`（P2 ✅） | 每卡片弯曲法线/厚度、`cardScale` 选项（L1 大卡片） |
| `src/world/materials.js`（P2 ✅） | `M.vegLeafCanopy` 克隆 + canopy patch；加入 island 大气 key |
| `src/world/update.js`（P2 ✅） | 每帧 `ctx.islandTrees.update(camera)`；dispose 树 LOD |
| `src/world/lights.js` | cascade / 阴影范围、太阳参数 |
| `src/world/quality.js` | 各档草密度/阴影/后处理预算 |
| `src/postfx.js`（P3 ✅） | 半分辨率体积光 `GodRaysPass`（extract→SandGrade 合成）、Bloom threshold/radius、SandGrade split-tone + 绿色分离；P1 已有的 SSAO/AO/grade 未改 |
| `src/config/maps/island-01/environment.json`（P3 ✅） | 太阳 3.1 / 暖色、hemi 1.12、ambient 0.40、bounce 0.42、雾 0.0046 + sunScatter 1.15、天空 halo/haze、`ambience.shafts: 3` |
| `src/world/island-ambience.js`（P3 ✅） | 世界空间光柱：最近距离 34 m、强度 0.72（原 26 m / 1.0，近景会出白色硬边） |
| `src/main.js`（P3 ✅） | `toneMappingExposure` 1.06→1.03 |
| `src/textures/island-flora.js` | 草叶/树冠图集增强（程序化） |
| `src/config/maps/island-01/environment.json` | 太阳/雾/体积光参数微调（P3 ✅ 已落地，见 §15） |
| `tools/bake/*`（新） | 离线烘焙 CLI + headless 页面 + 各 target |
| `assets/baked/*`（新，gitignored） | 构建期生成的烘焙产物 + manifest（非手作资产，不入库） |
| `scripts/build-standalone.mjs` | bake 检查/执行 + 读取 manifest + 内联 data URI |
| `scripts/verify-standalone.mjs` | 断言无本地 fetch、baked 资源以 `data:` 存在 |
| `.gitignore` | 增加 `assets/baked/` |
| `package.json` / `package-lock.json` | 增加 `three@0.187.0` 依赖与 `bake` 脚本 |
| `index.html` | importmap 指向 `node_modules` |
| `tsconfig.build.json` | paths 改为 node_modules 解析 |
| `scripts/check.mjs` | import 校验目标从 vendor 改为 node_modules |
| `dev_tools/ui/vite.config.mjs` | 删除 vendor alias，直接用 npm 包 |
| `src/world/viewmodel-env.js` | 删除 `CubeUVReflectionMapping` 赋值（r187 已移除） |
| `src/main.js` | `PCFSoftShadowMap` → `PCFShadowMap` |

## 附录 B：关键验收指标（建议直接写进 QA）

1. 近景（0–8 m）可见叶片密度 ≥ 160 根/m²（截图像素统计/人工评审）。
2. 整帧 draw calls ≤ 220；草 ≤ 8 draw；树 ≤ 20 draw。
3. 整帧三角形 ≤ 1.3 M；草 ≤ 0.6 M；树 ≤ 0.35 M；阴影 pass 顶点 −60%。
4. **本机 iGPU：1080p 窗口 / 内部 0.8× 下 ≥ 60 fps（high），1% low ≥ 50 fps**；独显同档 ≥ 60 fps。
5. 绘制范围符合 §4.1：草 >32 m 不可见、远树 40 m 起 impostor、小道具 35–45 m 截止；无可见 popping（dithered 过渡）。
6. 三个验收镜头与参考图并排：逆光透光、色彩斑块、风浪、树冠体积感四项人工评分 ≥ 4/5。
7. 无 alpha 黑边、无 LOD 跳变、无风浪撕裂（阴影与主体位移一致）。
8. `dist/sandstrike.html` 双击离线可玩：无网络请求、baked 资源为 `data:`；`npm run check` / `qa` / `bake --check` 全绿。
