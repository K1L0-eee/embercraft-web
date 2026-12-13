# 《夜火工坊 EmberCraft》交接文档（给下一个 AI）

> 生成时间：2026-12-13 · 覆盖范围：从「肉鸽扩建规划」到「沉浸式 HUD + 主界面」的全部改动
> 上一版交接文档是 [HANDOFF.md](file:///z:/embercraft-web/docs/HANDOFF.md)，**其中部分数值/结构已过期**（敌人帧、HUD 结构），以本文为准。
> 仓库：`z:\embercraft-web`，分支 `main`，129 个提交，最新 `53efb1d`（2026-12-12）。

---

## 0. 一句话现状

一个零依赖、`file://` 双击即玩的 2D 像素昼夜生存建造游戏，已从「3 天防守 demo」长成**可完整通关 5 夜**的肉鸽向作品：白天采伐建造、傍晚整备、黑夜打波次，有武器分级、铁砧、物品栏、NPC 对话、金币抽卡、14 种 buff/debuff、16 个成就、5 种怪物各带技能、第 5 夜终极 Boss。界面已改成**沉浸式 HUD**（无外框、饥荒式时钟、低血红屏），并新增**主界面菜单**。移动端双摇杆与联机中转服务器由并行窗口完成。

---

## 1. 怎么跑 / 怎么验（每次改完必做三件套）

```powershell
cd z:\embercraft-web

# 1) 语法（6 个 js 全过才算过）
node --check src/core/rng.js
node --check src/core/constants.js
node --check src/core/engine.js
node --check src/game/audio.js
node --check src/game/renderer.js
node --check src/game/main.js

# 2) 无头断言与架构门禁（tests/，含 202 条引擎断言 + 4 项架构门禁，必须全部通过）
node --test

# 3) 只在动过美术/配置/图集时跑：双跑一致性
python tools/build_assets.py
$h1 = (Get-FileHash assets\generated\manifest.json -Algorithm SHA256).Hash
python tools/build_assets.py
$h2 = (Get-FileHash assets\generated\manifest.json -Algorithm SHA256).Hash
"DETERMINISTIC=$($h1 -eq $h2)"   # 必须 True，且两次都打印 [BUILD OK]
```

**✅ Stage 3 已完成（2026-12-13）**：原 `%TEMP%\ember_verify.js` 的 202 条无头断言已正式迁入 `tests/engine.test.js`，并配套 `tests/architecture.test.js` 与 `package.json`（`node --test` 跑通）。

浏览器验证：直接开 [index.html](file:///z:/embercraft-web/index.html)。手机上同一 WiFi 可访问本机静态服务器（若还开着）：
`http://192.168.71.69:8080/index.html`（`python -m http.server 8080 --bind 0.0.0.0`，在仓库根目录跑）。

**无头截图技巧**（我用来验证 UI 的手段，很好用）：

```powershell
$chrome='C:\Program Files\Google\Chrome\Application\chrome.exe'
& $chrome --headless=new --disable-gpu --hide-scrollbars --window-size=1280,760 `
  --screenshot="$env:TEMP\shot.png" --virtual-time-budget=5000 "file:///z:/embercraft-web/index.html"
```

要看"进入游戏后"的画面：复制一份 index.html，在 `</body>` 前插
`<script>setTimeout(()=>document.getElementById('overlay-title').classList.add('hidden'),1200)</script>`，再截图（截完删临时文件）。

---

## 2. 代码地图（当前真实行数）

| 文件 | 行数 | 职责 | 改的时候注意 |
| :--- | ---: | :--- | :--- |
| `index.html` | ~1900 | 单页壳：CSS + 9 个 overlay + HUD 容器 + 7 个 script 标签 | 样式全内联；DOM id 是 main.js 的契约 |
| `src/core/rng.js` | 61 | Mulberry32 确定性随机 | 不许引入非确定性 |
| `src/core/constants.js` | 496 | 全部数值：日程/波次/敌人/武器/配方/建筑/buff/成就/抽卡 | 只放数据，不放逻辑 |
| `src/core/engine.js` | 2234 | 纯逻辑内核：`createGameState` / `step(state, input, dt)` | **零 DOM**，见 §3 |
| `src/game/audio.js` | 236 | WebAudio 采样 + 合成音效 | 需用户手势解锁 |
| `src/game/renderer.js` | 1324 | 世界渲染、深度排序、屏幕 HUD（时钟/雷达/Boss 血条/飘字） | 只读 state，不改 state |
| `src/game/main.js` | 1941 | 输入、面板、HUD 同步、触屏、作弊台、主菜单 | 面板互斥逻辑集中在这 |
| `tools/build_assets.py` | ~1400 | 资产编译（纯 Python 标准库，无 PIL） | 改动必须双跑校验 |
| `tools/net/server.js` | 330 | 零依赖联机中转（WebSocket 手写实现 + 房间转发） | 并行窗口产物，未接入游戏 |
| `configs/scene_spec.json` | — | 道具贴图来源与目标尺寸 | 换图改这里 |
| `configs/character_rig.json` | — | 主角帧、武器贴图、手部挂点 | 换角色改这里 |

**图集格子速查（当前）**

- `props.png`（1024×64，16 格 64×64，CSS `background-size:1600% 100%`）
  `0..7` 篝火 8 帧 · `8` 松树 · `9` 石矿 · `10` 富矿 · `11` 工作台 · `12` **围墙（48×42 合成图）** · `13` 箭塔(30px,r13) · `14` **火盆（brazier.png 34px）** · `15` 铁砧(34px,r16)
- `enemies.png`（120×96，4 行 × 5 列 24×24）
  `Row0` 史莱姆（现在读 `slime.png` 5 帧 A/B/A/B/A，构建期缩放后实际 12×13）· `Row1` 影狼（`wolf.png`，13×17）· `Row2` Boss/深渊领主（程序绘制，渲染放大 34px）· `Row3` 妖蝠（`bat.png` 16×24 居中，5 帧）
- `hero_spritesheet.png`（2040×272，4 行 × 30 列 68×68，脚底 y=56）
- `icons.png`（112×16，7 格：木/石/铁/弩箭/火弹/红心/耐久）
- `projectiles.png`（64×16，4 格：弩箭/火弹/塔箭/妖球）

---

## 3. 铁律（破了就返工）

1. **`file://` 双击必须能玩**：不许 `type="module"`、不许 fetch 本地 JSON（数据走 `compiled_data.js`）、不许第三方库。
2. **`src/core/` 零 DOM**：改完必须自查
   `Select-String -Path src\core\*.js -Pattern 'window|document|Image|AudioContext|localStorage|performance' | Measure-Object` → 必须是 **0**。
3. **单入口**：一切游戏推进只走 `Engine.step(state, input, dt)`；input 是纯数据包（移动/攻击/瞄准/放置），键盘、鼠标、触屏摇杆都只生成它。
4. **确定性**：随机只用 `state._rng`；资产构建必须双跑 hash 一致。
5. **深度排序只有一套映射**：建筑贴图只从 `drawBuildingSprite()` 出去（BUG-001 就是双映射导致的）。
6. **不许随便改按键**：`E`=上下文交互（工作台/铁砧/守夜人取最近，空手开背包工作台）、`B`=背包、`Q`=铁砧快捷键、`T`=抽卡快捷键、`N`=提前入夜、`P`=buff 列表、`F`=全屏、`ESC`=取消/暂停、`滚轮`=换武器、`1~5`=放置设施、`~`=作弊台、长按 `C`=跳过对话。
7. **删文件/移动文件先问制作人**；外部目录（`C:\Users\chxz\Downloads\`、`D:\桌面\AII_GODOT\`、`z:\造纸游戏相关\`）只读。
8. **美术分工**：另有"美术窗口"负责出图/抠图/改尺寸，本类窗口只接图、改配置、跑构建。

---

## 4. 游戏现在长什么样（数值事实）

### 4.1 五天流程（`constants.js: DAY_SCHEDULE`，`FINAL_DAY=5`）

| 天 | 白天 | 傍晚 | 黑夜 | 光圈 | 通关条件 |
| --- | ---: | ---: | ---: | ---: | :--- |
| 1 | 45s | 15s | 30s | 220 | — |
| 2 | 45s | 15s | 35s | 320 | — |
| 3 | 55s | 20s | 45s | 440 | 精英夜魔 Boss |
| 4 | 45s | 15s | 40s | 500 | 无 Boss，混合潮 |
| 5 | 55s | 20s | 50s | 560 | **深渊夜魔领主**，清完即胜利 |

黑夜**不会超时自动结束**，必须清空 `waveQueue + enemies`。`day >= 5` 且非无尽才判定胜利。

### 4.2 波次（`WAVES`）

`1: 7滑+2蝠` · `2: 8滑+5狼+3蝠` · `3: 10+8+4+1Boss` · `4: 12+10+6` · `5: 12+10+8+1深渊领主`

### 4.3 敌人（5 种）与技能

| 敌人 | 血量/伤害 | 技能 |
| :--- | :--- | :--- |
| 暗夜史莱姆 | 85 / 10 | 贴身**每 0.5s 扣 3 血（≈6/s）**，不等抬手；死亡留半径 26、3 秒的**减速粘液**（移速 ×0.6） |
| 突袭影狼 | 72 / 13 | 每 2.4~4s **蓄力 0.6s**（地面红色虚线预警）→ **2.5 倍速冲锋 0.45s**；撞建筑自伤 10、建筑掉 6，**眩晕 1s** |
| 暗夜妖蝠 | 58 / 8（远程） | 妖球远程 + 每 6s **俯冲**（2.2 倍速、6 伤），拉升后 **0.8s 近战免疫** |
| 夜魔首领 | 560 / 24 | 拆墙 + 3 发扇形弹幕 + 每 10s 召 2 只史莱姆 |
| **深渊夜魔领主** | **1200 / 30** | **8 发环形弹幕**（2.8s）、每 **8s 召 3 只史莱姆**、**半血狂暴移速 ×1.3**，金币 40~60 |

### 4.4 武器（3 把 + 空手）

百分比威力模型：`getWeaponDamage() = baseDamage × (1 + 等级% + buff%)`，上限 300%；塔走独立 `turretPct / turretRatePct`。
`unarmed 8` · `铁血大刀 25`（耐久 45/55/65）· `猎魔连弩 22`（弹药 bolt，Lv3 冷却 −15%）· `炎阳三连炮 18`（弹药 ember_shell，Lv3 多 1 弹丸）。
升级只认铁砧（`Q`）：Lv2 花 `2木3铁`、Lv3 花 `4石6铁`；面板显示"当前→升级后"完整对比。

### 4.5 抽卡 / Buff / 成就

- 抽卡：第 2 天 NPC 回归解锁（脚本 `gacha`），**2 金币**一次，3 张盖牌选 1，权重 `50/25/10/15`，连续 4 次没出增益则第 5 次保底强制增益；牌池含补给、武器解锁、buff、nerf。
- Buff：14 种（10 增益 / 4 减益），百分比叠加，HUD 只显示前 6 个 + `P 查看全部`。
- 成就：**16 个**（原 5 + 新增 11）。新增的：第一滴血、夜行猎手（50 杀）、老樵夫（采伐 20）、土木工程师（造 10 座）、炉火纯青（任一武器 Lv3）、赌徒的手、命犯太岁（单局 3 张减益）、富甲一方（金币 100）、铁壁之夜（整夜未受伤）、拳怕少壮（空手击杀）、屠影者（Boss 击杀）。

### 4.6 建筑

`工作台/围墙/箭塔/火盆/铁砧`；`BUILD_REACH=64`、`STATION_RADIUS=90`、`NPC_TALK_RADIUS=40`；非墙类建筑底部 5px"贴边放宽"（`BUILDING_BOTTOM_GAP`）；2.5D 排序锚点：玩家 `y+9`、建筑/怪/篝火 `y+3`。

---

## 5. 我接手后改了什么（按主题）

> 时间线：2026-12-11 肉鸽扩建规划 → 2026-12-12 沉浸式 HUD 与主界面。
> **并行窗口**同期做了「移动端适配」与「联机服务器」，它们的提交夹在中间，下面单列。

### 5.1 肉鸽扩建九步（核心玩法）

| 步 | 内容 | 提交 |
| :--- | :--- | :--- |
| 规划 | `PLAN_roguelike.md` + `preview_gacha.html` 抽卡 Demo + 百分比武器模型文档 | `af1f37b` `fb8713a` `88b65e1` |
| 1 | SYS-001 击杀掉金币（自动入包、不可手持） | `c237394` |
| 2 | SYS-006 Buff/Debuff 框架（14 种 + HUD 图标条） | `ac36bda` |
| 3 | SYS-003 铁砧（5木3石2铁，靠近 `Q`；修理与弹药从工作台迁入） | `39e2314` |
| 4 | BAL-002 武器 Lv1→Lv3 百分比升级（伤害改为 `baseDamage × 倍率`） | `63b0785` |
| 5 | SYS-002 物品栏（`B`，手持唯一 + 背包分区） | `0898362` |
| 6 | SYS-004 Day1 守夜人引导对话（横幅 + 头顶气泡，长按 `C` 跳过） | `4a0387f` |
| 7 | SYS-005 抽卡实装（3 选 1、保底、`T`/右键开） | `4ba33d9` |
| 8 | BAL-004 怪物技能差异化（见 §4.3） | `6a87924` |
| 9 | BAL-003 五天流程 + 深渊夜魔领主 | `5bfd4bc` |

期间的口径修正：`E` 改上下文交互（`51f29f9`），空手 `E` 恢复开背包工作台、NPC 半径 70→40、抽卡降到 2 金币（`e105c2d`），抽卡 NPC 提前到第 2 天（`d5301c7`）。

### 5.2 成就从 5 个扩到 16 个（`f69cbc9`）

`awardKill` 内置首杀/空手/Boss 三条钩子；`upgradeWeaponLevel` 满级钩子；`pickGachaCard` 首抽 + 减益计数（新增 `gacha.nerfs`）；清夜时判定「整夜未受伤」（新增 `nightDamageTaken`，入夜重置、被近战或妖球打中置真）；新增 `checkMilestoneAchievements()` 每帧末尾结算计数类（50 杀 / 20 采 / 10 建 / 100 金）。

### 5.3 美术接入与尺寸调整

| 提交 | 内容 |
| :--- | :--- |
| `349b8d1` | 按 `docs/prompts/HANDOFF_assets_to_code.md`：敌人 `Row0/Row1` 改为读 `slime.png` / `wolf.png` 5 帧条带；火盆改为读 `brazier.png`（props 第 14 格），图集尺寸不变 |
| `84a7ec8` | 史莱姆缩到 12×13（更圆）、影狼缩到 13×17（更瘦）。**做法**：先取 5 帧联合 alpha 包围盒再统一非等比缩放，保住压扁/呼吸动画；每帧水平居中、底部对齐 |
| `e1f8d24` | 围墙重做：`pixellab-16-objects` 里 16 张 48×48 是同一设计的不同局部碎片（像素密度还不一致），**无法无缝拼接**，遂按碎片造型+配色合成一段 48×42 木石墙（石基 + 四板 + 铁条 + 两端带箍木柱） |
| 更早 | 箭塔接入（46→38→30px，碰撞 15→13）、铁砧接入（34px，碰撞 19→16） |

### 5.4 Bug 修复

| 编号 | 现象 | 根因 | 提交 |
| :--- | :--- | :--- | :--- |
| BUG-001 | 铁砧放置预览显示成火盆 | 两份重复的 kind→sprite 映射 | `6178e8c`（收敛为 `drawBuildingSprite()`） |
| BUG-002 | 长按左键疯狂刷"耐久/弹药耗尽" | 无扣血/扣弹药失败的节流 | `d1467a7`（加 `attackBlocked` 闩锁 + 文案改"靠近铁砧按 Q"） |
| BUG-003 | 放火盆后打死影狼，狼变白、打不死、黑夜结束不了 | 影狼撞墙自伤 `e.hp -= 10` 没走击杀结算 → 尸体留在 `enemies`，清场条件永远不满足；`hitFlash` 不再衰减所以发白 | `072c71a`（AI 循环后补兜底清理：`hp<=0` 补 `awardKill` 再移除；渲染跳过 `hp<=0`） |
| — | ESC 关作弊台会连带弹暂停 | 按键分支缺失 | `3d2ebb1` |

### 5.5 UI / 体验

| 提交 | 内容 |
| :--- | :--- |
| `2fa54d6` | 右下角武器浮层放宽放大 |
| `3199b01` | 武器升级面板显示"当前→升级后"完整对比；右下常驻当前伤害 |
| `4a59156` | 角色头顶血条（22×3.5 世界像素，>50% 绿 / 25~50% 黄 / <25% 红） |
| `e46846e` | 左上 buff 条加 `P 查看全部` 按钮 + buff 明细面板（`getActiveBuffDetails()`，增益在前、带层数与说明） |
| `d69b5c3` | **沉浸式 HUD**：删除顶栏与底栏整块、`.stage-wrap` 去边框圆角、加低血红屏脉动、放置提示、首次进入全屏提示、像素风面板 |
| `d705542` | 沉浸式 HUD 归档 Sprint 17 |
| `14bc7ee` | 小地图左移 88px 给时钟让位（后被 `b370f73` 取代） |
| `b370f73` | **时钟改画进游戏画布**（雷达回右上角、时钟在雷达左侧同一行、图标放大）——DOM 版时钟与画布雷达对不齐 |
| `31e45c9` | 时钟/雷达统一**像素风铁盘**：斜向受光边框、12/6/9 点铆钉、当前时段外发光、描边指针 + 轴心、带描边日月图标；雷达点带描边、营火点有外发光 |
| `53efb1d` | **主界面**：开始游戏 / 选项 / 退出游戏；选项面板含音量、静音、试听、全屏、当前操控方式、键位速查；退出先试 `window.close()`，失败显示"可关闭标签页"面板 |

**沉浸式 HUD 的关键约定（下个 AI 必读）**

- 游戏内**没有任何常驻数值条**：时间看右上时钟、血量看头顶血条 + 低血屏幕红边、资源看 `B` 背包、武器看右下角浮层。
- 时钟三段角度：白天 0°~180°、黄昏 180°~270°、黑夜 270°~360°（从 12 点方向顺时针），中心 `Day N` + 日/月图标，圆盘下方一行剩余秒数（夜里改"剩 N 怪"）。
- 时钟与小地图都在 `renderer.js` 的**屏幕空间**绘制（`drawClock()` / `drawMiniMap()`，共用 `drawPixelPlate()`），位置：雷达贴右上角，时钟 = `radarCx - radarR - 12 - R`，同一 `cy`。
- 已删除的 DOM：`#topbar`、`#actionbar`、`#clock-canvas`、`hud-*` 数值节点；`main.js` 里对旧按钮的监听全部做了空值保护（`legacySkipNight` 等），键盘等价键保留。

### 5.6 并行窗口的产物（不是本窗口做的，但现在是现状）

**移动端**（`MOBILE_SPEC.md`）：
`75bb93b` A 阶段双摇杆 → `c5c802f`/`a5b28d4`/`e6a53ec` 设备自动识别 + `?mode=touch|pc` → `42fc537`/`e84b706`/`334fa36`/`4d3b6fc`/`0269f7d` 触屏 HUD 与面板紧凑化 → `9a7b7e7` 全屏按钮 → `3d52b66` 假横屏旋转 → `f0ba932` **左手按住摇杆时右手按钮点不动**（改 `pointerdown`）→ `a83ae68` 右半屏整片浮动瞄准 + 移除触屏全屏钮。

**联机**（`NET_SPEC.md` + `tools/net/server.js`，330 行手写 WebSocket 中转）：`b1da56a`，**尚未接入游戏**。

---

## 6. 渲染与状态流（改之前先看懂）

```
main.js frame():
  读键盘/鼠标/触屏 → input 包
  Engine.step(state, input, dt)        // 纯逻辑，产出 events
  handleEngineEvents(state.events)     // 音效/飘字/成就 toast/面板
  syncHud() + syncBuffHud() + syncWeaponCorner()
  renderer.render(state, ui, dt)

renderer.render 顺序：
  1 地形 → 2 篝火光晕 → 3 地面危险区(粘液) → 4 深度排序 drawables(树/矿/建筑/怪/NPC/玩家/掉落)
  → 5 掉落/飘字 → 6 弹幕/特效 → 7 对话框
  → 8 屏幕空间环境光 + 离屏径向雾遮罩(fogCanvas)
  → 9 屏幕飘字 → 10 Boss 血条 + 时钟 + 小地图 + 对话气泡
```

- 深度排序：`drawables.sort((a,b)=>a.y-b.y)`，锚点常量 `SORT_FEET_OFFSET=9`（玩家/NPC）、`SORT_BASE_OFFSET=3`（其余）。
- 敌人自伤/地形伤害**必须**走 `awardKill`（BUG-003 的教训）；AI 循环后已加兜底清理，但仍建议新逻辑直接调结算。
- `state.hazards` 是地面危险区数组（目前只有 `goo`），在 `step` 里倒计时，移速计算时读 `getHazardSlow()`。

---

## 7. 已知问题（按优先级）

1. ~~**无头断言只在 `%TEMP%`**~~（已于 2026-12-13 解决）：已迁入 `tests/engine.test.js` 并接入 `node --test`（含 `tests/architecture.test.js` 架构门禁）。
2. ~~**BACKLOG 活跃池没清理**~~（已于 2026-12-13 解决）：已将 `BAL-003/004`、`SYS-002/004/005`、`UI-010` 归档对齐，活跃区只保留 `UI-002` 与 `UI-015c`。
3. ~~**UI-003 / UI-015 未归档**~~（已于 2026-12-13 解决）：移动端 A/B 阶段已归档至 Sprint 16，剩余 C 阶段保留为 `UI-015c`。
4. **主界面背景那块"棕色光斑"**：是篝火安全区的低分辨率暖光，在标题页偏抢眼，可选优化（暗角再压暗，或标题页只画静态剪影）。**没有查证成 bug，别当 bug 修**。
5. ~~**无 `tests/` 目录、无 CI**~~（已于 2026-12-13 解决）：Stage 3 `tests/` 与 Stage 4 `.github/workflows/deploy.yml` 均已就绪。
6. **GitHub Pages 待绑定推送**：`.github/workflows/deploy.yml` 已就绪，本地仓库尚未配置 `origin` 远程，绑定并推送 `main`、在 GitHub 开启 `Settings → Pages → Source: GitHub Actions` 即可上线。
7. **未引用的旧资源**：`assets/sfx/chop.wav`、`assets/sfx/hit_metal_1.wav`、`assets/pixellab/props/brazier_clean.png`、`assets/pixellab/props/anvil_bright.png`（删之前必须问制作人）。
8. **`docs/prompts/` 下有几份未跟踪文件**（美术窗口产出），不要擅自提交/删除。
9. 手机端 C 阶段（摇杆死区/按钮透明度设置）未做。

---

## 8. 建议的下一步顺序

1. **把断言脚本搬进仓库**（`tests/verify.js`），并在 README/本文件写上跑法——这是所有后续工作的安全网。
2. **清理 BACKLOG 活跃池**：把 §7-2 列的条目勾掉或移到对应 Sprint，只留真正未做的（UI-002 配方扩展、UI-003/015 归档判断、C 阶段设置）。
3. **实测平衡**：现在数值是纸上推的，第 4/5 夜（22 只怪 + 环形弹幕领主 + 抽卡强度）必须真打一遍再调；建议用 `~` 作弊台的 `mats/gold/night/weapon/god` 快速压测。
4. 可选：主界面加版本号/署名、主界面背景处理、Stage 4（GitHub Pages + Actions）。
5. 若做联机：先读 `docs/NET_SPEC.md`，`tools/net/server.js` 已能跑房间转发，缺客户端与状态同步协议。

**作弊台命令**（游戏内按 `~`）：`help / mats / gold <n> / wood|stone|iron <n> / weapon <id> / buff <id> / buffs / clear / heal / kill / night / god / close`

---

## 9. 踩坑记录（能省下好几小时）

1. **PowerShell 单引号里的反引号是字面量**：用 `'...`r`n...'` 做替换会把字面的 `` `r`n `` 写进 JS，表现为 `SyntaxError: Unexpected identifier 'n'`。修法：`$t.Replace('`r`n', "`r`n")` 全局还原，或用 `[Environment]::NewLine`。
2. **仓库文件 CRLF / LF 混排**：`Get-Content -Raw` 后做字符串替换时，同一文件里不同区块换行符可能不同，导致 `MISS`。稳妥做法：**按行号 splice**（`Get-Content` 成数组，切片后 `-join "`r`n"`），或先确认目标区块的换行符再匹配。
3. **`document.getElementById(x).addEventListener` 在元素被删后会抛错**，整段初始化中断、游戏黑屏。删 DOM 必须同时给 JS 加空值保护（沉浸式 HUD 就是这么做的）。
4. **多窗口并行改仓库**：开工前先 `git log --oneline -15` + `git status`，否则会重复实现（`20261125` 记忆里有记录）。本仓库这段时间有代码窗口 / 美术窗口 / 移动端窗口 / 联机窗口四方并行。
5. **改图后必须双跑 hash**：`build_assets.py` 会把结果写进 `manifest.json`，两次不一致说明引入了不稳定排序/随机。
6. **`canvas.toDataURL()` 禁用**（`file://` 下会污染），所有截图验证走 Chrome `--headless --screenshot`。
7. **触屏按钮必须 `pointerdown`**：多指触控下左手按住摇杆时，第二根手指的 `click` 常被浏览器吞掉。
8. **改按键前先问**：制作人明确说过"这些按键不要轻易修改"。

---

## 10. 两个文件级备忘

- `preview_depth.html`：2.5D 遮挡沙盒（方案 A 已上线正式游戏，沙盒保留做对照）。
- `preview_gacha.html`：抽卡独立演示页（三张盖牌 + 权重 + 种子复现）。
- `preview_stage1.html`：资产验收台（主界面底部有入口）。
- `docs/IMMERSIVE_HUD_SPEC.md`：沉浸式 HUD 的方案原文（含待拍板项，已全部按推荐执行）。
- `docs/MOBILE_SPEC.md`：移动端方案原文。
- `docs/NET_SPEC.md`：联机方案与平台能力实测。
