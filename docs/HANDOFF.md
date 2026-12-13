# 《夜火工坊 EmberCraft》项目交接与续做指南（HANDOFF）

> ⚠️ **先读新文档**：[HANDOFF_NEXT_AI.md](file:///z:/embercraft-web/docs/HANDOFF_NEXT_AI.md)（2026-12-13 生成）
> 本文档写于肉鸽扩建之前，**第 2 节的进度、第 3.2 节的敌人帧数、HUD 结构均已过期**（顶栏/底栏已删除、敌人已改为读图、天数为 5 天、成就 16 个）。
> 两文冲突时，**一律以 `HANDOFF_NEXT_AI.md` 为准**；本文档保留架构红线与资产管线说明仍然有效。

> **致接手本项目的 AI 助手**：请先完整通读本文档再动手改代码。本项目采用 **「制作人（用户）主导拍板 + AI 副驾分步交付、每步验收」** 的协作节奏；**所有修改请严格遵守第 6 节架构红线，只改当前需求涉及的局部模块，严禁擅自重构或越界大改。**

---

## 1. 项目终极目标与求职简历对齐（不可偏离的主线）

- **制作人背景**：赵健皓（上海商学院 · 2027 届物联网工程，GitHub：`https://github.com/K1L0-eee`）。
- **项目定位**：浏览器 **3 秒直玩**（支持本地 `file://` 双击离线直开 + GitHub Pages 线上托管）、单局约 **5 分钟** 的 2D 像素风「昼夜循环迷你 SOC 生存建造 + 近战/远程防守」独立网页游戏。
- **核心商业/求职对标 JD（决定技术选型与汇报亮点）**：
  1. **主目标 · TapTap 游戏开发实习生**：直接命中 JD 三大核心要求——① **Vibe Coding 从 0-1 完成游戏设计、开发、上线**；② **AI 美术资产管线（文本/JSON → 2D 像素场景编译）**；③ **人物 AI 建模与 2D 动作挂点绑定管线（PixelLab 四向帧 + 逐帧 Socket 绑定）**。
  2. **兼顾目标 · 网易 / 假面科技 / 姚记科技 / 上海萤之森 游戏测试实习生**：直接展示 **逻辑与渲染彻底分离（零 DOM 纯 JS 内核）+ 确定性 PRNG 回放 + 自动化测试套件（Stage 3 `node --test`）+ GitHub Actions CI/CD 质量门禁（Stage 4）**。
- **相关外部目录（切勿误改）**：
  - 简历与求职资料目录：`z:\造纸游戏相关`（如 `docs\赵健皓_莉莉丝双版本简历生成器.html`）——**仅在 Stage 5 用户明确要求更新简历时再动**。
  - 原始下载与参考素材：`C:\Users\chxz\Downloads`、`D:\桌面\AII_GODOT\Action RPG Resources\Action RPG Resources`——**绝对只读，严禁修改或删除**。

---

## 2. 对照《开发副驾作战清单》的当前精确进度

参考离线清单：`z:\embercraft-web\docs\EmberCraft_开发副驾作战清单.html`（已 `.gitignore`，仅供本地查看）与 [GDD.md](file:///z:/embercraft-web/docs/GDD.md)。

**当前 Git 状态**：分支 `main`，最新功能提交 `e2afd6f`，工作树干净。

### ✅ 已完成阶段

- **Stage 0 · 独立建仓与极简 GDD（已完成）**
  - 初始化 `z:\embercraft-web`，编写 [GDD.md](file:///z:/embercraft-web/docs/GDD.md) 与 `.gitignore`（忽略 `exports/` 与离线清单 HTML）。
- **Stage 1 · AI 2D 场景与角色动作绑定管线（已完成并获制作人验收）**
  - 零第三方依赖 Python 3.11 资产编译器 [tools/build_assets.py](file:///z:/embercraft-web/tools/build_assets.py)：内置纯 stdlib PNG 编解码、四边泛洪去白底、像素降采样、确定性地图生成与 SHA-256 清单输出。
  - 集成 PixelLab V3 四向主角全动作图集 [hero_spritesheet.png](file:///z:/embercraft-web/assets/generated/hero_spritesheet.png)（**`4×30` = `2040×272`，120 格，99 帧**：`idle 8帧 + walk 8帧 + 空手近战挥砍 9帧 + 端弩瞄射 5帧`），实现 **星露谷式四向映射** 与 **3 阶段连贯出招循环（前摇 → 爆发 → 收招，零定格）**。
  - 集成 3 把 PixelLab 武器 1:1 像素降采样（大刀 `32×32`、连弩 `28×28`、三连炮 `22×22`）、Plan B 智能自动切换伐木斧/采矿镐（`tools_harvest.png`）、7 枚 `16×16` UI 图标（`icons.png`）、实拍 8 帧透明篝火燃烧动画 + 6 种实景道具（`props.png`，16 格 `64×64`，含铁砧）、以及来自 `Action RPG Resources` 的 5 帧飞行蝙蝠（`enemies.png`，4 行×5 列）。
  - 离线资产验收台：[preview_stage1.html](file:///z:/embercraft-web/preview_stage1.html)。
- **Stage 2 · 纯内核 + 60FPS PC 可玩网页版（PC 端主体已完成并经多轮打磨）**
  - 零 DOM 确定性模拟内核：`src/core/rng.js`、`src/core/constants.js`、`src/core/engine.js`（关键提交：`3d0e1f0` → `e2afd6f`）。
  - 已落地并验证的全部 PC 玩法：
    - 昼夜 3 天循环（`45/15/30`、`45/15/35`、`55/20/45`）+ 圆形安全光圈逐日外扩（`220 → 320 → 440px`）+ 入夜寒雾收缩（`×0.78`）+ 暖炉火盆外围扩圈（`+75px`）。
    - **黑夜清怪过夜机制**（`86c12f5`）：取消倒计时自动过夜，必须击杀当夜全部怪物才迎来黎明；守过第 3 夜击败 Boss 达成胜利并可切无尽模式。
    - **出招定身（防边走边砍）**（`89b2f45`）：攻击/采伐动作期间锁住移动，动作结束立即恢复走位。
    - **近身自动切斧/镐采伐**（`f0e4273`）：交互半径 `38px`，松树 5 下（掉 2 木）、石矿 6 下（掉 2 石）、富铁矿 8 下（掉 2 石 + 3 铁，**Day 1 无铁矿，Day 2 扩圈起开放 4 处，Day 3 外圈 7 处**），零消耗大刀耐久。
    - **大刀仅命中扣耐久（空挥不耗）**；连弩（`6木 4石 3铁`）与三连炮（`8木 8石 6铁`）消耗对应弹药；自动箭塔（`5木 4石 3铁`，高伤慢射 `20 dmg / 2.6s`）。
    - **工作台先制作后放置 + 手长放置限制**（`c59d817`）：开局无预置工作台，需在 `[E]` 制作台徒手造工作台后按 `[1]` 在主角 `64px` 蓝圈手长范围内放置，靠近工作台解锁高阶武器/箭塔/补给。
    - **怪物远程攻打与难度提升**（`de6df70`）：史莱姆 `85 HP`、影狼 `72 HP`、远程妖蝠 `58 HP`（发射暗紫妖球）、夜魔 Boss `560 HP`（近战拆墙 + 3 发扇形暗焰弹幕）。
    - **完整 UI 与全屏支持**：`ESC` 暂停与选项弹窗（音量滑块 + 静音 + 试音 + 5 枚成就进度墙）、`F` 全屏撑满视口且保留顶部数值与底栏（`549c5b1`）、**`[E]` 三栏翻页式像素工坊面板**（建筑与设施 / 武器打造 / 弹药修理与疗伤，全真实图集图标 + 缺料标红，`e2afd6f`）。
    - **开局空手 · 打造大刀 · 背包工作台 · 右下角武器浮层 · 采伐实采样音效**（`2bcd496`，2026-12-11）：
      - 开局 `equipped = null`，需造工作台并花 `2木1石` 打造铁血大刀才可挥砍；空手仍可自动切斧/镐采伐，并保留徒手 `8` 伤轻击兜底（防首夜软锁）；连弩前置改为 `requires: broad_blade`。
      - 顶部武器信息移除，改到 `#hud-weapon-corner`（屏幕右下角，`pointer-events: none`）：武器像素图 + 耐久条 / 弹药数，低耐久闪烁，标题与结算界面自动隐藏。
      - `[E]` 面板更名**「背包工作台」**，卡片改为 The Forest 风格大图标瓷砖（`64px` 图标 + 材料图标 + 单一按钮，去长描述）。
      - 采伐音效改用实采样 `assets/sfx/`：砍树 `chop.wav`、挖石 `stone_1.wav`、挖铁 `hit_metal_1.wav`；**拾取与击破音效仍为程序化合成**（`audio.js` 4 路轮转采样池，`Audio` 不可用时回退合成音）。
        - ↳ 2026-12-11 二次替换（`9fc790a`）：砍树改为 `impactWood_000.ogg`、挖铁改为 `impactMetal_000.ogg`，石矿换用新版 `stone_1.wav`；`SAMPLE_SRC` 键位同步改为 `wood/stone/metal`。

### ⏳ 待完成阶段（按优先级顺次推进）

1. **Stage 2 尾声（可选，按制作人意愿）**：
   - 制作人可能提出的 PC 手感/UI 微调（见第 5 节范例）；
   - 手机端适配：左侧虚拟摇杆 + 右侧攻击/交互/制作快捷按键（仅在 PC 版全部定型后再加）。
2. **Stage 3 · 零依赖自动化测试套件（`tests/`，`node --test`）**：
   - 将目前临时跑的 Node 无头验证脚本沉淀为 `tests/` 下 20+ 条正式测试用例（覆盖：星露谷朝向、迷雾限位、火盆扩圈、采伐自动切工具与距离限制、大刀空挥零耗/命中耗耐久、工作台前置与 `BUILD_REACH` 手长校验、铁矿经济、怪物远程弹幕、清怪过夜、3 夜通关、死亡失败、同种子确定性回放）。
3. **Stage 4 · GitHub Actions CI/CD 自动部署上线**：
   - 新增 `.github/workflows/deploy.yml`：每次 `git push` 自动运行 `python tools/build_assets.py`（检查确定性产物）+ `node --test tests/*.test.js`，全绿后自动部署至 **GitHub Pages**（`https://k1l0-eee.github.io/embercraft-web/`）。
   - 协助制作人创建远程库 `K1L0-eee/embercraft-web` 并推送上线，验收线上 3 秒直玩链接。
4. **Stage 5 · 作品集与求职简历收尾**：
   - 完善 `z:\embercraft-web\README.md`（含玩法截图/GIF、AI 资产管线架构图、在线试玩链接、自动化测试与 CI/CD 徽章）。
   - 更新 GitHub 主页 `K1L0-eee/K1L0-eee` README，并在 `z:\造纸游戏相关\docs\赵健皓_莉莉丝双版本简历生成器.html` 中新增 **TapTap AI / Vibe Coding 专版** Tab。

---

## 3. 完整代码与资产地图

### 3.1 核心目录职责

| 路径 | 职责 | 关键注意事项 |
| :--- | :--- | :--- |
| `configs/scene_spec.json` | 场景文本配置：世界尺寸 `960`、篝火坐标 `(480,480)`、3 天迷雾半径与各环资源分布、昼夜光影、道具目标尺寸 | 改完必须运行 `python tools/build_assets.py` |
| `configs/character_rig.json` | 主角四向源图、逐帧 `attack_sockets` / `ranged_sockets`、5 个状态机（`idle/walk/attack/attack_ranged/hurt`）、3 把武器降采样尺寸与枢轴/枪口 | `west` 朝向保持连续负角度 + `flip_y: true` 防翻转 |
| `tools/build_assets.py` | 纯 Python 3.11 stdlib 资产编译器，生成 `assets/generated/*` 与 `compiled_data.js` | **严禁引入 Pillow/numpy 等第三方包** |
| `assets/pixellab/` | 原始像素素材（`hero/`、`weapons/`、`props/`、`enemies/bat.png`） | 编译器的唯一只读输入源 |
| `assets/generated/` | 编译产物（12 张 PNG + `scene_compiled.json` + `rig_compiled.json` + `manifest.json` + `compiled_data.js`） | `compiled_data.js` 挂载 `window.EMBERCRAFT_ASSETS` 供 `file://` 直接读取 |
| `src/core/rng.js` | 确定性 Mulberry32 PRNG（UMD：`EmberCraft.Rng`） | **零 DOM** |
| `src/core/constants.js` | 全部玩法数值、成本、武器、建筑、配方 `RECIPES`、敌人、波次、成就（UMD：`EmberCraft.Constants`） | **调数值优先改这里** |
| `src/core/engine.js` | 纯无头模拟内核 `step(state, input, dt)`、建造/制作/战斗/波次/胜负逻辑（UMD：`EmberCraft.Engine`） | **严禁引用 `window`/`document`/`AudioContext`** |
| `src/game/audio.js` | Web Audio API 复古音效合成器 + `assets/sfx/` 实采样播放池（采伐音效），含音量滑块与 `localStorage` 记忆（UMD：`EmberCraft.Audio`） | 其余事件仍为纯程序化合成；`Audio` 不可用时采样自动回退合成音 |
| `assets/sfx/` | 采伐实采样：`impactWood_000.ogg`（砍树）/ `stone_1.wav`（挖石）/ `impactMetal_000.ogg`（挖铁）。`chop.wav` / `hit_metal_1.wav` 为上一版遗留、已无引用 | 仅供 `harvest_hit` 使用，**拾取与击破音效不得替换**；`<audio>` 在 `file://` 下可正常加载（`.ogg` 用 Ogg Vorbis），不要改成 `fetch()+decodeAudioData`（会被 CORS 拦） |
| `src/game/renderer.js` | 60FPS Canvas 像素渲染器（`ZOOM=2`，`HERO_SCALE=0.75`，`1024×600` 逻辑画布，Y 轴排序、迷雾遮罩、手长圈） | 保持 `imageSmoothingEnabled = false`；排序锚点用视觉底座（玩家 `y+9`、建筑/怪物 `y+3`），见 `SORT_FEET_OFFSET` / `SORT_BASE_OFFSET` |
| `src/game/main.js` | 游戏主循环、键盘/鼠标事件、HUD 同步、全屏自适应 `fitCanvas()`、`ESC` 暂停弹窗、`[E]` 三栏像素工坊渲染 | 与 `index.html` DOM ID 一一对应 |
| `index.html` | 游戏主入口、CSS 样式、顶部数值栏、底栏、标题/工坊/暂停/胜负弹窗 | 按固定顺序加载 7 个 `<script>`，**严禁改 `type="module"`** |
| `preview_stage1.html` | Stage 1 资产与动作挂点独立预览台 | 保持可独立双击打开 |
| `docs/BACKLOG.md` | 制作人三分类需求池（Bug / 数值手感 / UI 美术）与历史 Sprint 归档 | **只增不删**，做完后标记 `[x]` 并移入底部 `Archive` 新开 Sprint 小节 |

### 3.2 编译图集格子索引速查表（改 UI/换图必看）

- **`assets/generated/icons.png`**（`112×16`，共 7 格 `16×16`，CSS `background-size: 700% 100%`）：
  - `0` = 木材 (`wood`) · `1` = 石块 (`stone`) · `2` = 铁矿 (`iron` / `rich_ore`) · `3` = 雷光弩箭 (`bolt`) · `4` = 炎阳火弹 (`ember_shell`) · `5` = 血量红心 (`heart`) · `6` = 铁砧/耐久 (`durability`)
- **`assets/generated/props.png`**（`1024×64`，共 16 格 `64×64`，CSS `background-size: 1600% 100%`）：
  - `0..7` = 实拍 8 帧篝火燃烧循环（`10 fps`）· `8` = 松树 · `9` = 石矿 · `10` = 富铁矿 · `11` = 工匠工作台 · `12` = 围墙 · `13` = 箭塔（`turret.png` 30px，AI 生成的弩炮塔，碰撞半径 `13`） · `14` = 供暖火盆 · `15` = 铁砧（`anvil.png` 34px，碰撞半径 `16`，与工作台同档）
- **`assets/generated/hero_spritesheet.png`**（`2040×272`，`4行×30列`，每格 `68×68`，脚底固定在 `y=56`）：
  - 行：`0=south`、`1=north`、`2=east`、`3=west`
  - 列：`0..7` = `idle`（`south` 8 帧呼吸）· `8..15` = `walk`（四向 8 帧）· `16..24` = 空手近战挥砍（四向 9 帧）· `25..29` = 端弩瞄射（5 帧，`north` 复用背面剪影）
- **`assets/generated/enemies.png`**（`120×96`，`4行×5列`，每格 `24×24`）：
  - `Row 0` = 暗夜史莱姆（2 帧循环）· `Row 1` = 突袭影狼（2 帧循环）· `Row 2` = 夜魔 Boss（2 帧循环，渲染缩放 `34px`）· `Row 3` = 暗夜妖蝠（5 帧真实飞行动画）
- **`assets/generated/projectiles.png`**（`64×16`，4 格 `16×16`）：
  - `0` = 青色雷光弩箭 · `1` = 炎阳火弹 · `2` = 箭塔木箭 · `3` = 怪物暗紫妖球

---

## 4. 高频维护实操手册（换图 / 改 UI / 调数值）

### 4.1 替换美术图片 / 精灵图
1. **放入原图**：将新 PNG 复制到 `assets/pixellab/` 对应子目录（绝不修改原下载文件夹）。
2. **更新配置**：
   - 换道具/调整道具大小：改 `configs/scene_spec.json` 的 `prop_sources.*.source` 或 `target_size`（支持自动四边泛洪去白底）。
   - 换主角帧/武器贴图/调手部挂点：改 `configs/character_rig.json` 的 `hero_sources`、`weapons`、`attack_sockets` 或 `ranged_sockets`。
   - 换怪物/子弹/图标：改 `tools/build_assets.py` 中对应的 `build_enemies()` / `build_projectiles()` / `build_icons()`。
3. **双跑编译校验（Windows PowerShell 5.1）**：
   ```powershell
   cd z:\embercraft-web
   python tools/build_assets.py
   $h1 = (Get-FileHash assets\generated\manifest.json -Algorithm SHA256).Hash
   python tools/build_assets.py
   $h2 = (Get-FileHash assets\generated\manifest.json -Algorithm SHA256).Hash
   Write-Host "DETERMINISTIC=$($h1 -eq $h2)"
   ```
   必须输出 `[BUILD OK]` 且 `DETERMINISTIC=True`。

### 4.2 修改 UI 与 HUD（界面、弹窗、图标、全屏）
- **HTML 结构与样式**：改 `index.html`（若新增像素图标，统一使用 `.px-sprite` + CSS `background-position`，**不要用 `canvas.toDataURL()`**，否则 `file://` 下会触发 CORS 报错）。
- **UI 交互与数据同步**：改 `src/game/main.js`（顶部数值在 `syncHud()`；暂停与成就在 `renderPauseModal()`；`[E]` 三栏工坊在 `renderCraftModal()`）。
- **画布内视觉与缩放**：改 `src/game/renderer.js`（如主角大小 `HERO_SCALE`、手长虚线圆、飘字、小地图、Boss 血条）。
- **改完必跑语法校验**：
  ```powershell
  cd z:\embercraft-web
  foreach ($f in @("src/core/rng.js","src/core/constants.js","src/core/engine.js","src/game/audio.js","src/game/renderer.js","src/game/main.js")) { node --check $f; if ($LASTEXITCODE -ne 0) { exit 1 } }
  ```

### 4.3 调整玩法数值与逻辑
- **纯数值调整**（血量、伤害、攻速、砍树次数、合成耗材、手长 `BUILD_REACH`、工作台距离 `STATION_RADIUS`、波次数量）：只改 `src/core/constants.js`，并同步检查 `RECIPES` 的文字描述。
- **规则/状态机改动**（碰撞、AI、胜负、制作流程）：改 `src/core/engine.js`，保持所有状态变更通过 `step(state, input, dt)` 或导出纯函数完成，并通过 `state.events` 通知音效与渲染层。
- **改完必跑 Node.js 无头验证**：使用 PowerShell 单引号 here-string `@' ... '@ | node -` 直接 `require("z:\\embercraft-web\\src\\core\\engine.js")` 跑通核心断言后再提交 Git。

---

## 5. 后续可能的需求改造方向与实现指引（范例化施工图）

> 以下为制作人已提及的潜在后续改动方向，接手 AI 收到具体指令后，直接按下面指明的**文件落点与最小改动思路**落地即可，不要大拆大改：

### 方向 A：将铁血大刀耐久 / 当前武器状态挪到屏幕右下角（手持时直观可见）
> ✅ **已完成**（2026-12-11 · `2bcd496`，对应 BACKLOG `UI-001`）。现实现：`#hud-weapon-corner` 在 `.stage-wrap` 内，显示武器像素图 + 耐久条 / 弹药数，低耐久与低弹药闪烁，标题与结算界面自动隐藏，空手显示「按 E 打造大刀」；顶部 `#hud-weapon` 已移除。以下为原始施工思路，仅供追溯。
- **改动文件**：`index.html`、`src/game/main.js`（无需改 `src/core/`）。
- **实现思路**：
  1. 在 `index.html` 的 `.stage-wrap` 内新增一个绝对定位浮层容器（如 `#hud-weapon-corner`，`position: absolute; right: 14px; bottom: 14px; pointer-events: none; z-index: 5;`），放置武器像素图（`.px-weapon`）+ 耐久进度条 / 弹药图标数字。
  2. 在 `src/game/main.js` 的 `syncHud()` 中根据 `state.player.equipped` 动态切换显示内容：手持 `broad_blade` 时显示大刀图标 + 彩色耐久条（`durability / maxDurability`，低耐久变红闪烁）；手持 `crossbow` / `sun_cannon` 时切换对应武器图标 + 剩余弹药数；标题画面或空手时自动隐藏。
  3. 顶部栏 `#hud-weapon` 可精简或移除，避免信息重复。

### 方向 B：开局身上没有大刀，需先采集材料在工作台制作后才能装备
> ✅ **已完成**（2026-12-11 · `2bcd496`，对应 BACKLOG `BAL-001`）。实做差异：`broad_blade` 成本定为 **`2木1石`**（原稿 `3木2石`）以保证首日 `45s` 内「造工作台 + 采 1 树 1 矿 + 打造大刀」可稳定完成；空手保留 **徒手轻击 `8` 伤**（`WEAPONS.unarmed`）+ `6s` 节流提示，彻底消除软锁。以下为原始施工思路，仅供追溯。
- **改动文件**：`src/core/constants.js`、`src/core/engine.js`、`src/game/renderer.js`、`src/game/main.js`、`index.html`。
- **实现思路**：
  1. `constants.js`：在 `RECIPES` 的 `category: "weapon"` 中新增 `broad_blade` 配方（如 `station: "workbench"`，耗材如 `3木 2石`），同时将 `crossbow` 的 `requires` 设为 `"broad_blade"`（或保持可选）。
  2. `engine.js`：
     - `createGameState` 中设 `unlockedWeapons: []`、`equipped: null`（或 `"unarmed"`）；
     - `startAttackOrHarvest()` 中：先判断 `findHarvestTarget`（徒手/自动切斧镐砍树挖矿仍可正常执行！）；若不在采伐状态且 `equipped === null`，可选择「徒手轻击（低伤害如 `8`、不耗耐久）」或直接提示 `"尚未拥有武器，请先制作工作台并打造铁血大刀"`（按制作人届时拍板为准）。
     - `craftRecipe()` 打造出 `broad_blade` 时自动装备并初始化耐久 `45/45`。
  3. `renderer.js`：在 `getActiveWeaponVisual(player)` 中兼容 `player.equipped === null`（空手时不绘制武器图层，仅绘制主角帧）。
  4. `main.js` & `index.html`：底栏大刀槽位初始加 `locked`，`syncHud()` 中兼容 `equipped === null` 显示 `"空手（靠近树木/矿石可自动采伐）"`。

### 方向 C：按 `E` 打开的工坊制作台持续扩展（新配方 / 新分类 / 选中详情）
- **改动文件**：`src/core/constants.js`、`src/core/engine.js`（如有新物品类型）、`src/game/main.js`、`index.html`。
- **实现思路**：
  - 配方列表由 `Constants.RECIPES` 单一数据源驱动，新增同类配方只需在 `RECIPES` 加一条记录，并在 `main.js` 的 `renderRecipePreviewHtml(id)` 中补齐图集切片映射即可自动出现在对应页签。
  - 如需调整页签分类，同步修改 `index.html` 的 `#craft-tabs` 按钮、`main.js` 的 `CRAFT_TABS` 数组和 `RECIPES[].category`。

### 方向 D：V1.1 预留扩展（仅当制作人明确要求时开启）
- **手机端操控**：在 `index.html` + `src/game/main.js` 中对触屏设备叠加左下虚拟摇杆与右下攻击/工坊按钮，全部映射到现有 `input` 指令包，**不改 `src/core/`**。
- **类《饥荒》篝火三档添柴衰减**：在 `engine.js` 启用 `campfireFuel` 燃料槽与按 `E`/`F` 投木添柴逻辑（目前 `scene_spec.json` 为 `"campfire_mode": "always_bright"`）。

---

## 6. 给接手 AI 的铁律与红线（严禁触碰）

1. **严禁破坏 `file://` 双击 3 秒直玩**：
   - 严禁把 `index.html` 里的 `<script src="...">` 改成 `<script type="module">`（Chrome/Edge 本地 `file://` 会报 CORS 白屏）。
   - 所有 `src/core/` 与 `src/game/` 模块必须维持现有 **UMD 包装格式**，保证浏览器全局与 Node.js `require()` 双端通吃。
   - 严禁对本地图片调用 `canvas.toDataURL()`，UI 像素切图统一用 CSS `background-image` + `background-position` + `image-rendering: pixelated`。
2. **严禁污染零 DOM 内核**：
   - `src/core/` 下任何文件严禁出现 `window`、`document`、`Image`、`AudioContext`、`localStorage`、`performance.now()`。必须保证随时能在纯 Node.js 中无头跑完 3 夜仿真。
3. **严禁引入外部付费或第三方构建依赖**：
   - `tools/build_assets.py` 必须保持 100% Python 3.11 标准库；项目不引入 npm/webpack/vite；测试保持纯 Node 24 `node --test`。
4. **严禁触碰外部原文件**：
   - 绝不修改或删除 `C:\Users\chxz\Downloads\`、`D:\桌面\AII_GODOT\`、`z:\造纸游戏相关\` 下的任何文件（除非制作人明确指令）。
5. **严禁用终端命令弹开浏览器**：
   - 不要运行 `Start-Process` / `start` 打开 HTML，交付时给出带正斜杠的可点击 `file:///` 链接由制作人自行打开。
6. **严禁做超出当前需求的跨架构大重构**：
   - 每次只改制作人明确提出的需求范围；修改完必须跑通语法校验（`node --check`）、资产双跑确定性校验（如改了资产/配置）以及 Node 无头回归测试，再干净提交到 `main` 分支。
7. **Windows PowerShell 5.1 命令注意**：
   - 不要用 `&&` 或 `||` 链接命令（用 `;` 并检查 `$LASTEXITCODE`）；向 `node` / `python` 传入内联脚本时使用单引号 here-string `@' ... '@ | node -` 防止双引号被剥离。
