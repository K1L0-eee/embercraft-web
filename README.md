# 《夜火工坊 EmberCraft》

> 一款零外部运行时依赖、双击 `index.html`（`file://`）或浏览器在线即玩的 **2D 像素昼夜生存建造（SOC）Roguelike** 独立游戏。

[![Verify & Deploy EmberCraft](https://github.com/K1L0-eee/embercraft-web/actions/workflows/deploy.yml/badge.svg)](https://github.com/K1L0-eee/embercraft-web/actions/workflows/deploy.yml)
![Zero Dependencies](https://img.shields.io/badge/Dependencies-0%20Runtime-brightgreen)
![Headless Tests](https://img.shields.io/badge/Tests-27%20passed%20(202%20assertions)-blue)

---

## 🎮 在线试玩与配套工作台

- **正式版在线试玩（PC 键鼠 / 手机双摇杆自适应）**：👉 **[https://k1l0-eee.github.io/embercraft-web/](https://k1l0-eee.github.io/embercraft-web/)**
- **资产与动作绑定验收台**：[preview_stage1.html](https://k1l0-eee.github.io/embercraft-web/preview_stage1.html)
- **Roguelike 抽卡机制演示**：[preview_gacha.html](https://k1l0-eee.github.io/embercraft-web/preview_gacha.html)
- **2.5D 深度遮挡与碰撞沙盒**：[preview_depth.html](https://k1l0-eee.github.io/embercraft-web/preview_depth.html)

---

## 🔥 核心玩法（5 夜 SOC 生存建造闭环）

- **昼夜三段循环**：白天砍树挖矿采集建造 → 黄昏迷雾收缩整备 → 黑夜守卫篝火迎战波次（必须清光当夜怪物才能迎来黎明，第 5 夜迎战**深渊夜魔领主**）。
- **设施建造与交互**：`工匠工作台`（`E`）、`铁砧`（`Q` 升级/修刀/造弹药）、`防御围墙`、`自动箭塔`、`供暖火盆`（额外 +75px 驱雾光圈）。
- **武器与百分比成长模型**：徒手兜底 + `铁血大刀` / `猎魔连弩` / `炎阳三连炮` 三把武器，铁砧支持 `Lv.1 → Lv.3` 百分比强化（`100% → 130% → 180%`），与 14 种增益/减益 Buff 累加（上限 300%）。
- **守夜人引导与金币抽卡**：Day 1 守夜人灰鸦双样式引导（横幅 + 头顶气泡，长按 `C` 跳过）；Day 2 回归解锁金币抽卡（3 选 1、5 抽保底），配合 16 项成就与沉浸式锻铁余烬 HUD。
- **双端操控**：PC 端支持完整键鼠（`WASD` 移动、左键攻击/采伐、`E` 就近上下文交互、`B` 背包、`Q` 铁砧、`T` 抽卡、`1~5` 建造）；移动端自动识别触屏并切换双摇杆 + 假横屏兜底。

---

## 🛠️ 资产与配置生产 SOP（Text-to-2D 确定性管线）

项目将 AI 美术生成、JSON 声明式配置、零依赖确定性合图编译、可视化验收与无头 CI 门禁串成标准化生产流水线：

```mermaid
flowchart LR
    A["AI 2D 美术生成<br/>(PixelLab / Nano Banana)"] --> B["声明式配置<br/>configs/scene_spec.json<br/>configs/character_rig.json"]
    B --> C["确定性编译管线<br/>tools/build_assets.py<br/>(零第三方库 + SHA-256)"]
    C --> D["产物输出<br/>assets/generated/*.png<br/>compiled_data.js / manifest.json"]
    D --> E["可视化验收台<br/>preview_stage1.html"]
    D --> F["零 DOM 纯逻辑内核<br/>src/core/ + node --test"]
    F --> G["GitHub Actions CI<br/>双跑哈希校验 + 202 断言"]
    G --> H["GitHub Pages<br/>在线试玩自动发布"]
```

---

## 📊 SOC 数值平衡与工程质量门禁

- **数值静态分析工具**（[tools/balance_report.js](tools/balance_report.js) → [docs/BALANCE_REPORT.md](docs/BALANCE_REPORT.md)）：
  - 自动读取 `src/core/constants.js` 与 `assets/generated/scene_compiled.json`，静态计算武器 `Lv.1 → Lv.3` DPS/TTK 曲线、5 夜波次 EHP 压力比与金币抽卡经济、以及全图资源供给利用率（木 `80.3%` / 石 `58.6%` / 铁 `78.8%`），确保 Day 1 无软锁且 5 夜经济闭环。
- **零 DOM 纯逻辑内核**（`src/core/`）：
  - `rng.js`（Mulberry32 确定性 PRNG）、`constants.js`、`engine.js` 严格禁止任何 `window` / `document` / `Image` / `AudioContext` / `localStorage` / `performance` 引用，支持 100% Node.js 无头高速仿真与同种子复现。
- **自动化质量门禁**（`tests/`，`node --test` 27/27 通过）：
  - `tests/engine.test.js`：23 组、**202 条**引擎无头回归断言（开局防软锁、金币、Buff 累加封顶、铁砧升级、NPC 对话、抽卡保底、怪物 AI 技能、5 夜通关、Bug 回归）。
  - `tests/architecture.test.js`：4 项架构红线门禁（`src/core/` 零 DOM 扫描、全量 `node --check`、`file://` 可玩红线校验、PRNG 确定性校验）。

---

## 💻 本地运行与开发命令

1. **直接试玩**：双击仓库根目录 [index.html](index.html) 即可游玩（无需起本地服务器，严守 `file://` 离线可玩规范）。
2. **常用研发脚本**（仅依赖 Python 3.11 标准库与 Node.js v24 内置模块）：

```powershell
# 运行全量无头断言与架构门禁（27 项测试 / 202 条断言）
node --test

# 生成 / 打印 SOC 数值平衡静态分析报告
node tools/balance_report.js
node tools/balance_report.js --write

# 重新编译像素图集并校验双跑 SHA-256 确定性
python tools/build_assets.py
```
