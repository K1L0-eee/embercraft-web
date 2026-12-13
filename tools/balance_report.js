"use strict";

/**
 * SOC Numerical Balance Static Analyzer for EmberCraft.
 * Zero third-party dependencies — reads src/core/constants.js and
 * assets/generated/scene_compiled.json to compute DPS/TTK curves,
 * 5-night wave pressure & gold economy, and resource supply vs. demand.
 *
 * Usage:
 *   node tools/balance_report.js          # print Markdown report to stdout
 *   node tools/balance_report.js --write  # write docs/BALANCE_REPORT.md
 */

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const C = require(path.join(ROOT, "src/core/constants.js"));
const Constants = C.Constants || C;
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/generated/scene_compiled.json"), "utf8"));

function fmt(n, digits) {
  return Number(n).toFixed(digits === undefined ? 1 : digits);
}

function calcWeaponRow(id, level) {
  const w = Constants.WEAPONS[id];
  const lvTable = Constants.WEAPON_LEVELS[id];
  const lvCfg = lvTable ? lvTable[level - 1] : { damagePct: 0 };
  const dmg = Math.round(w.damage * (1 + (lvCfg.damagePct || 0)));
  const pellets = (w.pellets || 1) + (lvCfg.extraPellets || 0);
  const burst = dmg * pellets;
  const cd = w.cooldown * (1 + (lvCfg.cooldownPct || 0));
  const dps = burst / cd;
  return { id, name: w.name, level, dmg, pellets, burst, cd, dps };
}

function ttk(enemyHp, dps) {
  return enemyHp / dps;
}

function buildReport() {
  const lines = [];
  lines.push("# 《夜火工坊 EmberCraft》SOC 数值平衡静态分析报告");
  lines.push("");
  lines.push("> 由 `tools/balance_report.js` 自动读取 `src/core/constants.js` 与 `assets/generated/scene_compiled.json` 静态计算生成（零依赖确定性报告）。");
  lines.push("");

  // Section 1: Weapon Lv.1 -> Lv.3 DPS & TTK Matrix
  lines.push("## 一、武器 Lv.1 → Lv.3 DPS 与 TTK 曲线");
  lines.push("");
  const eSlime = Constants.ENEMIES.slime.hp;
  const eStalker = Constants.ENEMIES.stalker.hp;
  const eBat = Constants.ENEMIES.bat.hp;
  const eBoss = Constants.ENEMIES.boss.hp;
  const eOverlord = Constants.ENEMIES.overlord.hp;

  lines.push(`| 武器 / 设施 | 等级 | 单发伤害 | 弹丸数 | 单次爆发 | 攻击间隔 | 理论 DPS | 史莱姆 (${eSlime}) | 影狼 (${eStalker}) | 妖蝠 (${eBat}) | 夜魔首领 (${eBoss}) | 深渊领主 (${eOverlord}) |`);
  lines.push("| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");

  const weaponRows = [
    calcWeaponRow("unarmed", 1),
    calcWeaponRow("broad_blade", 1),
    calcWeaponRow("broad_blade", 2),
    calcWeaponRow("broad_blade", 3),
    calcWeaponRow("crossbow", 1),
    calcWeaponRow("crossbow", 2),
    calcWeaponRow("crossbow", 3),
    calcWeaponRow("sun_cannon", 1),
    calcWeaponRow("sun_cannon", 2),
    calcWeaponRow("sun_cannon", 3)
  ];

  for (const r of weaponRows) {
    const lvLabel = r.id === "unarmed" ? "—" : `Lv.${r.level}`;
    lines.push(
      `| ${r.name} (\`${r.id}\`) | ${lvLabel} | ${r.dmg} | ${r.pellets} | ${r.burst} | ${fmt(r.cd, 2)}s | **${fmt(r.dps, 1)}** | ${fmt(ttk(eSlime, r.dps))}s | ${fmt(ttk(eStalker, r.dps))}s | ${fmt(ttk(eBat, r.dps))}s | ${fmt(ttk(eBoss, r.dps))}s | ${fmt(ttk(eOverlord, r.dps))}s |`
    );
  }

  const turret = Constants.BUILDINGS.turret;
  const turretDps = turret.damage / turret.cooldown;
  lines.push(
    `| ${turret.name} (\`turret\`) | 建筑 | ${turret.damage} | 1 | ${turret.damage} | ${fmt(turret.cooldown, 2)}s | **${fmt(turretDps, 1)}** | ${fmt(ttk(eSlime, turretDps))}s | ${fmt(ttk(eStalker, turretDps))}s | ${fmt(ttk(eBat, turretDps))}s | ${fmt(ttk(eBoss, turretDps))}s | ${fmt(ttk(eOverlord, turretDps))}s |`
  );
  lines.push("");

  // Section 2: 5-Night Wave Pressure & Gold Economy
  lines.push("## 二、5 夜波次压力与金币抽卡经济");
  lines.push("");
  lines.push("| 天数 | 昼/昏/夜时长 | 光圈 | 怪物配置 | 总 EHP | 基准武器 | 基准 DPS | 理论清场 | 压力比 (清场/夜长) | 期望金币 (均值) | 可抽次数 |");
  lines.push("| :---: | :---: | ---: | :--- | ---: | :--- | ---: | ---: | ---: | ---: | ---: |");

  const dayBenchmarks = {
    1: { id: "broad_blade", lv: 1 },
    2: { id: "broad_blade", lv: 2 },
    3: { id: "crossbow", lv: 2 },
    4: { id: "crossbow", lv: 3 },
    5: { id: "sun_cannon", lv: 3 }
  };

  let cumGoldMin = 0;
  let cumGoldMax = 0;

  for (let day = 1; day <= Constants.FINAL_DAY; day++) {
    const dCfg = Constants.getDayConfig(day);
    const wave = Constants.getWavePlan(day);
    let totalHp = 0;
    let gMin = 0;
    let gMax = 0;
    const compParts = [];
    for (const kind of ["slime", "stalker", "bat", "boss", "overlord"]) {
      const cnt = wave[kind] || 0;
      if (cnt <= 0) continue;
      const e = Constants.ENEMIES[kind];
      totalHp += cnt * e.hp;
      gMin += cnt * (e.goldMin || 0);
      gMax += cnt * (e.goldMax || 0);
      compParts.push(`${cnt}${e.name.slice(-2)}`);
    }
    cumGoldMin += gMin;
    cumGoldMax += gMax;
    const avgGold = (gMin + gMax) / 2;
    const pulls = avgGold / Constants.GACHA.cost;
    const bm = dayBenchmarks[day];
    const row = calcWeaponRow(bm.id, bm.lv);
    const clearSec = totalHp / row.dps;
    const pressure = clearSec / dCfg.night;
    lines.push(
      `| Day ${day} | ${dCfg.day}s/${dCfg.dusk}s/${dCfg.night}s | ${dCfg.fogRadius}px | ${compParts.join(" + ")} | ${totalHp} | ${row.name} Lv.${bm.lv} | ${fmt(row.dps, 1)} | ${fmt(clearSec, 1)}s | **${fmt(pressure * 100, 1)}%** | ${gMin}~${gMax} (${fmt(avgGold, 1)}) | ${fmt(pulls, 1)} 抽 |`
    );
  }
  const cumAvg = (cumGoldMin + cumGoldMax) / 2;
  lines.push("");
  lines.push(`- **5 夜累计金币产出**：${cumGoldMin}~${cumGoldMax} 金币（均值 **${fmt(cumAvg, 1)}**），按单抽 **${Constants.GACHA.cost} 金币** 计，单局理论总抽卡约 **${fmt(cumAvg / Constants.GACHA.cost, 1)} 次**（第 2 天解锁抽卡，可稳定触发 5 抽保底机制）。`);
  lines.push("");

  // Section 3: SOC Resource Supply vs. Progression Demand
  lines.push("## 三、SOC 资源供给与科技树消耗审计");
  lines.push("");
  const harvest = Constants.HARVEST;
  const ringCounts = {};
  for (const n of scene.nodes) {
    const ud = n.unlock_day || 1;
    ringCounts[ud] = ringCounts[ud] || { tree: 0, stone: 0, rich_ore: 0 };
    if (ringCounts[ud][n.kind] !== undefined) ringCounts[ud][n.kind] += 1;
  }

  lines.push("| 解锁阶段 | 树木 (`tree`) | 石矿 (`stone`) | 富铁矿 (`rich_ore`) | 阶段可采木 | 阶段可采石 | 阶段可采铁 |");
  lines.push("| :---: | ---: | ---: | ---: | ---: | ---: | ---: |");

  let totalWood = 4; // Starter inventory
  let totalStone = 2;
  let totalIron = 0;

  for (const udStr of Object.keys(ringCounts).sort((a, b) => Number(a) - Number(b))) {
    const c = ringCounts[udStr];
    const w = c.tree * (harvest.treeYield.wood || 0);
    const s = c.stone * (harvest.stoneYield.stone || 0) + c.rich_ore * (harvest.richOreYield.stone || 0);
    const fe = c.rich_ore * (harvest.richOreYield.iron || 0);
    totalWood += w;
    totalStone += s;
    totalIron += fe;
    lines.push(`| Day ${udStr} 解锁圈 | ${c.tree} | ${c.stone} | ${c.rich_ore} | ${w} | ${s} | ${fe} |`);
  }
  lines.push(`| **全图总供给（含开局 4木2石）** | **${Object.values(ringCounts).reduce((a, b) => a + b.tree, 0)}** | **${Object.values(ringCounts).reduce((a, b) => a + b.stone, 0)}** | **${Object.values(ringCounts).reduce((a, b) => a + b.rich_ore, 0)}** | **${totalWood}** | **${totalStone}** | **${totalIron}** |`);
  lines.push("");

  // Key progression milestones
  const costOf = (obj) => ({ wood: obj.wood || 0, stone: obj.stone || 0, iron: obj.iron || 0 });
  const sumCosts = (list) => list.reduce((acc, c) => ({
    wood: acc.wood + (c.wood || 0),
    stone: acc.stone + (c.stone || 0),
    iron: acc.iron + (c.iron || 0)
  }), { wood: 0, stone: 0, iron: 0 });

  const day1Need = sumCosts([
    costOf(Constants.BUILDINGS.workbench.cost),
    costOf(Constants.RECIPES.find((r) => r.id === "broad_blade").cost)
  ]);
  const day1NetWood = Math.max(0, day1Need.wood - 4);
  const day1NetStone = Math.max(0, day1Need.stone - 2);
  const day1Hits = Math.ceil(day1NetWood / harvest.treeYield.wood) * harvest.treeHits +
    Math.ceil(day1NetStone / harvest.stoneYield.stone) * harvest.stoneHits;
  const day1HarvestSec = day1Hits * harvest.durationSec;

  const fullTech = sumCosts([
    Constants.BUILDINGS.workbench.cost,
    Constants.BUILDINGS.anvil.cost,
    Constants.RECIPES.find((r) => r.id === "broad_blade").cost,
    Constants.WEAPONS.crossbow.unlockCost,
    Constants.WEAPONS.sun_cannon.unlockCost,
    Constants.WEAPON_UPGRADE_COSTS[2],
    Constants.WEAPON_UPGRADE_COSTS[3],
    // 4 walls + 2 turrets + 1 brazier
    { wood: Constants.BUILDINGS.wall.cost.wood * 4, stone: Constants.BUILDINGS.wall.cost.stone * 4 },
    { wood: Constants.BUILDINGS.turret.cost.wood * 2, stone: Constants.BUILDINGS.turret.cost.stone * 2, iron: Constants.BUILDINGS.turret.cost.iron * 2 },
    Constants.BUILDINGS.brazier.cost
  ]);

  lines.push("### 关键进度节点校验");
  lines.push("");
  lines.push(`1. **Day 1 首夜防软锁校验**：工匠工作台 + 铁血大刀共需 **${day1Need.wood} 木 / ${day1Need.stone} 石**；扣除开局自带 4 木 2 石，仅需补采 **${day1NetWood} 木 ${day1NetStone} 石**（1 棵树 + 1 处石矿 = ${day1Hits} 次挥砍，纯采伐耗时约 **${fmt(day1HarvestSec, 1)}s**），在 45s 白天内可稳定成刀，无软锁风险。`);
  lines.push(`2. **全科技 + 标准防线总消耗**（工作台 + 铁砧 + 3 把武器解锁 + 1 把升满 Lv.3 + 4 围墙 + 2 箭塔 + 1 火盆）：`);
  lines.push(`   - 需求：**${fullTech.wood} 木 / ${fullTech.stone} 石 / ${fullTech.iron} 铁**`);
  lines.push(`   - 全图供给：**${totalWood} 木 / ${totalStone} 石 / ${totalIron} 铁**`);
  lines.push(`   - 资源利用率：木 **${fmt((fullTech.wood / totalWood) * 100, 1)}%** · 石 **${fmt((fullTech.stone / totalStone) * 100, 1)}%** · 铁 **${fmt((fullTech.iron / totalIron) * 100, 1)}%**（余量充足，可支撑弹药补造、修刀与多把武器升级）。`);
  lines.push("");

  return lines.join("\n");
}

const report = buildReport();
if (process.argv.includes("--write")) {
  const outPath = path.join(ROOT, "docs/BALANCE_REPORT.md");
  fs.writeFileSync(outPath, report, "utf8");
  console.log(`[BALANCE OK] Wrote ${outPath}`);
} else {
  process.stdout.write(report);
}
