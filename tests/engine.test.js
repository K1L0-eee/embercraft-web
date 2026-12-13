"use strict";

const { describe, test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");
const scene = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/generated/scene_compiled.json"), "utf8"));
const rig = JSON.parse(fs.readFileSync(path.join(ROOT, "assets/generated/rig_compiled.json"), "utf8"));
const E = require(path.join(ROOT, "src/core/engine.js"));
const C = require(path.join(ROOT, "src/core/constants.js"));
const EE = E.Engine || E;
const Cc = C.Constants || C;

let assertionCount = 0;

function check(name, cond, extra) {
  assertionCount += 1;
  assert.ok(cond, extra !== undefined ? `${name} -> ${JSON.stringify(extra)}` : name);
}

function fresh(opts) {
  const o = Object.assign({ startPlaying: true, seed: 42 }, opts || {});
  const st = EE.createGameState(scene, rig, o);
  // 绝大多数用例关心世界逻辑，默认标记序章已看过；要测对话的传 { keepIntro: true }
  if (!o.keepIntro) st.npc.introDone = true;
  return st;
}

function stepFor(state, seconds, input) {
  const dt = 1 / 60;
  const evs = [];
  for (let i = 0; i < Math.round(seconds * 60); i++) {
    EE.step(state, input || {}, dt);
    for (const e of state.events) evs.push(e);
  }
  return evs;
}

describe("EmberCraft Core Engine Headless Verification", () => {
  after(() => {
    assert.strictEqual(assertionCount, 202, `Expected 202 engine assertions, got ${assertionCount}`);
  });

  test("[BAL-001] 开局空手", () => {
    const st = fresh();
    check("equipped 为 null", st.player.equipped === null, st.player.equipped);
    check("unlockedWeapons 为空", st.player.unlockedWeapons.length === 0);
    check("大刀耐久为 0", st.player.durability.broad_blade === 0);

    const st2 = fresh();
    const st3 = fresh();
    check("未造工作台时无法打造大刀", EE.craftRecipe(st2, "broad_blade").ok === false,
      EE.getRecipeStatus(st2, "broad_blade").label);
    check("未持刀时修复被拒", EE.getRecipeStatus(st3, "repair_blade").reason === "locked",
      EE.getRecipeStatus(st3, "repair_blade").label);
  });

  test("[BAL-001] 空手仍可采伐", () => {
    const st = fresh();
    let tree = null;
    let bestD = Infinity;
    for (const n of st.nodes) {
      if (n.kind !== "tree" || n.hp <= 0) continue;
      const d = Math.hypot(n.x - st.player.x, n.y - st.player.y);
      if (d < bestD) { bestD = d; tree = n; }
    }
    check("场景里能找到树", Boolean(tree), { bestD });
    if (tree) {
      st.player.x = tree.x + 20;
      st.player.y = tree.y;
      const evs = stepFor(st, 1.2, { attackPressed: true, aimAngle: Math.PI, moveX: 0, moveY: 0 });
      const hit = evs.find((e) => e.type === "harvest_hit");
      check("空手挥砍触发采伐命中", Boolean(hit), evs.map((e) => e.type));
      check("采伐用的是斧头动作", hit && hit.toolId === "axe", hit && hit.toolId);
    }
  });

  test("[BAL-001] 空手攻击伤害 8 且不耗耐久", () => {
    const st = fresh();
    st.enemies.push({
      id: "e1", kind: "slime", row: 0, x: st.player.x + 30, y: st.player.y,
      hp: 85, maxHp: 85, radius: 11, speed: 0, damage: 10, attackCd: 1,
      hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15
    });
    const before = st.player.durability.broad_blade;
    stepFor(st, 0.8, { attackPressed: true, aimAngle: 0, moveX: 0, moveY: 0 });
    check("史莱姆被打掉 8 血", st.enemies.length === 0 || st.enemies[0].hp === 77,
      st.enemies.map((e) => e.hp));
    check("空手攻击不改大刀耐久", st.player.durability.broad_blade === before, st.player.durability.broad_blade);
  });

  test("[BAL-001] 完整链路：造工作台 → 放置 → 打造大刀", () => {
    const st = fresh();
    check("开局材料 4木2石", st.inventory.wood === 4 && st.inventory.stone === 2, st.inventory);
    const craftBench = EE.craftRecipe(st, "workbench");
    check("制作工作台成功", craftBench.ok === true, craftBench);
    check("背包里有 1 个工作台", st.player.items.workbench === 1);
    check("材料已扣光", st.inventory.wood === 0 && st.inventory.stone === 0, st.inventory);

    const px = st.player.x;
    const py = st.player.y;
    const placed = EE.placeBuilding(st, "workbench", px + 40, py);
    check("放置工作台成功", placed.ok === true, placed);
    check("工作台已在场景中", EE.getWorkbenches(st).length === 1);

    const tooFar = EE.getRecipeStatus(st, "broad_blade");
    check("靠近工作台后配方解锁（缺料提示）", tooFar.reason === "no_resources", tooFar.label);
    st.inventory.wood = 2;
    st.inventory.stone = 1;
    const craftBlade = EE.craftRecipe(st, "broad_blade");
    check("打造铁血大刀成功", craftBlade.ok === true, craftBlade);
    check("自动装备大刀", st.player.equipped === "broad_blade", st.player.equipped);
    check("耐久恢复 45/45", st.player.durability.broad_blade === 45, st.player.durability.broad_blade);
    check("材料已扣除", st.inventory.wood === 0 && st.inventory.stone === 0, st.inventory);
  });

  test("[BAL-001] 连弩依赖大刀前置", () => {
    const st = fresh();
    const st2 = fresh();
    EE.craftRecipe(st2, "workbench");
    EE.placeBuilding(st2, "workbench", st2.player.x + 40, st2.player.y);
    st2.inventory.wood = 99; st2.inventory.stone = 99; st2.inventory.iron = 99;
    check("未持大刀时连弩被前置锁住", EE.getRecipeStatus(st2, "crossbow").reason === "locked",
      EE.getRecipeStatus(st2, "crossbow").label);
    EE.craftRecipe(st2, "broad_blade");
    const after = EE.getRecipeStatus(st2, "crossbow");
    check("打造大刀后连弩可制作", after.canCraft === true, after.label);
    check("原状态不影响（新状态独立）", st.player.equipped === null);
  });

  test("[回归] 同种子确定性 + 无头 300s", () => {
    const runOne = (seed) => {
      const st = fresh({ seed });
      stepFor(st, 120, { moveX: 0.7, moveY: 0.3, attackPressed: true });
      return JSON.stringify(st);
    };
    const a = runOne(4242);
    const b = runOne(4242);
    const c = runOne(4243);
    check("同种子终态一致", a === b);
    check("换种子会分叉", a !== c);

    const st = fresh({ seed: 7 });
    stepFor(st, 300, { moveX: 1, moveY: 0, attackPressed: false });
    check("300 秒无头仿真不崩，已推进到夜里", st.day >= 1 && st.timeSec > 0, { day: st.day, phase: st.phase });
    check("全局没有 window/document", typeof window === "undefined" && typeof document === "undefined");
  });

  test("[SYS-001] 金币掉落与自动入包", () => {
    const st = fresh({ seed: 99 });
    check("开局金币为 0", st.inventory.gold === 0, st.inventory.gold);
    st.player.unlockedWeapons.push("broad_blade");
    st.player.equipped = "broad_blade";
    st.player.durability.broad_blade = 45;
    st.enemies.push({
      id: "e2", kind: "slime", row: 0, x: st.player.x + 30, y: st.player.y,
      hp: 8, maxHp: 85, radius: 11, speed: 0, damage: 10, attackCd: 1,
      hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15
    });
    stepFor(st, 1.2, { attackPressed: true, aimAngle: 0, moveX: 0, moveY: 0 });
    check("史莱姆已被击杀", st.enemies.length === 0, st.enemies.length);
    check("击杀后金币已进背包（磁吸很快，掉落在同帧被吸走）", st.inventory.gold >= 1, st.inventory.gold);
    check("金币数量落在 1~2", st.inventory.gold >= 1 && st.inventory.gold <= 2, st.inventory.gold);
    check("金币不是可放置物", !("gold" in st.player.items));

    const st3 = fresh({ seed: 7 });
    st3.player.unlockedWeapons.push("broad_blade");
    st3.player.equipped = "broad_blade";
    st3.player.durability.broad_blade = 45;
    st3.enemies.push({
      id: "e3", kind: "slime", row: 0, x: st3.player.x + 200, y: st3.player.y,
      hp: 1, maxHp: 85, radius: 11, speed: 0, damage: 10, attackCd: 1,
      hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15
    });
    st3.enemies[0].hp = 1;
    st3.player.x = st3.enemies[0].x - 30;
    st3.player.y = st3.enemies[0].y;
    stepFor(st3, 1.2, { attackPressed: true, aimAngle: 0, moveX: 0, moveY: 0 });
    check("击杀确实产生 gold 掉落物或已入包", st3.drops.some((d) => d.resource === "gold") || st3.inventory.gold >= 1,
      { drops: st3.drops.map((d) => d.resource), gold: st3.inventory.gold });

    const st2 = fresh({ seed: 99 });
    check("新局金币重新从 0 开始", st2.inventory.gold === 0, st2.inventory.gold);
  });

  test("[SYS-006] Buff / Debuff 框架", () => {
    const st = fresh();
    st.player.unlockedWeapons.push("broad_blade");
    st.player.equipped = "broad_blade";

    const base = EE.getWeaponDamage(st, "broad_blade");
    check("初始武器伤害 = 基础 100%（25）", base === 25, base);

    EE.addBuff(st, "power");
    check("+15% 后伤害 = 29（累加）", EE.getWeaponDamage(st, "broad_blade") === 29, EE.getWeaponDamage(st, "broad_blade"));

    EE.addBuff(st, "power");
    check("再叠一层 = 130% → 33", EE.getWeaponDamage(st, "broad_blade") === 33, EE.getWeaponDamage(st, "broad_blade"));

    for (let i = 0; i < 20; i++) EE.addBuff(st, "power");
    check("加成封顶 300%（伤害 75）", EE.getWeaponDamage(st, "broad_blade") === 75, EE.getWeaponDamage(st, "broad_blade"));
    check("buff 叠加层数记录正确", EE.getBuffStacks(st, "power") === 22, EE.getBuffStacks(st, "power"));

    EE.clearBuffs(st);
    check("清空后回到 100%", EE.getWeaponDamage(st, "broad_blade") === 25);

    const stRegen = fresh();
    stRegen.player.hp = 50;
    EE.addBuff(stRegen, "regen");
    stepFor(stRegen, 3.1, {});
    check("每 3 秒回 2 血", stRegen.player.hp >= 52 && stRegen.player.hp <= 53, stRegen.player.hp);

    const stBleed = fresh();
    EE.addBuff(stBleed, "bleed");
    stepFor(stBleed, 5, {});
    check("减益每秒 −0.5 血", stBleed.player.hp > 90 && stBleed.player.hp < 98, stBleed.player.hp);
    const stFloor = fresh();
    stFloor.player.hp = 1.4;
    EE.addBuff(stFloor, "bleed");
    stepFor(stFloor, 2, {});
    check("减益不会把人打死（最低留 1）", stFloor.player.hp === 1, stFloor.player.hp);

    const stVigor = fresh();
    EE.addBuff(stVigor, "vigor");
    stepFor(stVigor, 0.1, {});
    check("生命上限 +20 → 120", stVigor.player.maxHp === 120, stVigor.player.maxHp);

    const stLight = fresh();
    const r0 = EE.getCampfireRadius(stLight);
    EE.addBuff(stLight, "light");
    check("光圈增益 +40px", EE.getCampfireRadius(stLight) === r0 + 40, { before: r0, after: EE.getCampfireRadius(stLight) });
    EE.addBuff(stLight, "gloom");
    check("光圈减益 −30px 与增益叠加", EE.getCampfireRadius(stLight) === r0 + 10, EE.getCampfireRadius(stLight));

    const runDist = (buffs) => {
      const s = fresh({ seed: 5 });
      EE.clearBuffs(s);
      buffs.forEach((id) => EE.addBuff(s, id));
      const x0 = s.player.x;
      stepFor(s, 0.6, { moveX: 1, moveY: 0 });
      return s.player.x - x0;
    };
    const d0 = runDist([]);
    const dFast = runDist(["swift"]);
    check("移速增益确实更快", dFast > d0 * 1.05, { normal: d0.toFixed(1), fast: dFast.toFixed(1) });

    const stTurret = fresh();
    const t0 = EE.getTurretStats(stTurret);
    EE.addBuff(stTurret, "turret_dmg");
    EE.addBuff(stTurret, "turret_rate");
    const t1 = EE.getTurretStats(stTurret);
    check("箭塔伤害 20 → 25（+25%）", t0.damage === 20 && t1.damage === 25, { t0: t0.damage, t1: t1.damage });
    check("箭塔冷却 2.6s → 2.26s（+15% 射速）", Math.abs(t1.cooldown - 2.6 / 1.15) < 1e-6, { t1: t1.cooldown });
    EE.clearBuffs(stTurret);
    EE.addBuff(stTurret, "power");
    check("武器伤害 buff 不影响箭塔", EE.getTurretStats(stTurret).damage === 20, EE.getTurretStats(stTurret).damage);

    const stCost = fresh();
    EE.addBuff(stCost, "thrift");
    const c = EE.getEffectiveCost(stCost, { wood: 10, stone: 5 });
    check("耗材 −20% 且向上取整", c.wood === 8 && c.stone === 4, c);

    const stAmmo = fresh();
    stAmmo.player.unlockedWeapons.push("broad_blade", "crossbow");
    stAmmo.player.equipped = "crossbow";
    stAmmo.player.ammo.bolt = 10;
    EE.addBuff(stAmmo, "ammo");
    let shots = 0;
    for (let i = 0; i < 60 * 8 && shots < 5; i++) {
      EE.step(stAmmo, { attackPressed: true, aimAngle: 1.5, moveX: 0, moveY: 0 }, 1 / 60);
      for (const ev of stAmmo.events) if (ev.type === "ranged_fire") shots += 1;
    }
    check("打出 5 发", shots === 5, shots);
    check("第 5 发免弹药（10 → 6）", stAmmo.player.ammo.bolt === 6, stAmmo.player.ammo.bolt);
  });

  test("[SYS-003] 铁砧", () => {
    const Cc2 = Cc;
    const st = fresh();
    check("铁砧建造耗 5木3石2铁", JSON.stringify(Cc2.BUILDINGS.anvil.cost) === JSON.stringify({ wood: 5, stone: 3, iron: 2 }),
      Cc2.BUILDINGS.anvil.cost);
    check("开局没铁，铁砧造不出", EE.getRecipeStatus(st, "anvil").reason === "no_resources",
      EE.getRecipeStatus(st, "anvil").label);

    st.inventory.wood = 10;
    st.inventory.stone = 10;
    st.inventory.iron = 5;
    const crafted = EE.craftRecipe(st, "anvil");
    check("有铁后可制作铁砧", crafted.ok === true, crafted);
    check("背包里有 1 个铁砧", st.player.items.anvil === 1);

    const placed = EE.placeBuilding(st, "anvil", st.player.x + 40, st.player.y);
    check("铁砧可放置", placed.ok === true, placed);
    check("场景里有 1 座铁砧", EE.getAnvils(st).length === 1);
    check("站在铁砧旁 isNearAnvil 为真", EE.isNearAnvil(st) === true);

    st.player.unlockedWeapons.push("broad_blade", "crossbow");
    st.player.equipped = "broad_blade";
    st.player.durability.broad_blade = 10;
    check("靠近铁砧可修刀", EE.getRecipeStatus(st, "repair_blade").canCraft === true,
      EE.getRecipeStatus(st, "repair_blade").label);
    EE.craftRecipe(st, "repair_blade");
    check("修完耐久回满 45", st.player.durability.broad_blade === 45, st.player.durability.broad_blade);

    check("靠近铁砧可造弩箭", EE.getRecipeStatus(st, "ammo_bolt").canCraft === true,
      EE.getRecipeStatus(st, "ammo_bolt").label);
    const boltBefore = st.player.ammo.bolt;
    EE.craftRecipe(st, "ammo_bolt");
    check("造出 12 支弩箭", st.player.ammo.bolt === boltBefore + 12, st.player.ammo.bolt);

    st.player.x = st.player.x + 200;
    check("走远后 isNearAnvil 为假", EE.isNearAnvil(st) === false);
    st.player.durability.broad_blade = 5;
    check("走远后不能修刀（需靠近铁砧）", EE.getRecipeStatus(st, "repair_blade").reason === "no_station",
      EE.getRecipeStatus(st, "repair_blade").label);

    const workbenchStations = Cc2.RECIPES.filter((r) => r.station === "workbench").map((r) => r.type);
    check("弹药/修理已从工作台迁出", workbenchStations.indexOf("ammo") === -1 && workbenchStations.indexOf("repair") === -1,
      workbenchStations);
    const anvilIds = Cc2.RECIPES.filter((r) => r.station === "anvil").map((r) => r.id).sort();
    check("铁砧面板只有修理与两种弹药", JSON.stringify(anvilIds) === JSON.stringify(["ammo_bolt", "ammo_ember", "repair_blade"]),
      anvilIds);
  });

  test("[BAL-002] 武器升级 Lv.1→Lv.3", () => {
    const st = fresh();
    st.player.unlockedWeapons.push("broad_blade", "crossbow", "sun_cannon");
    st.player.equipped = "broad_blade";
    check("默认等级 Lv.1", EE.getWeaponLevel(st, "broad_blade") === 1);
    check("Lv.1 伤害 25（100%）", EE.getWeaponDamage(st, "broad_blade") === 25);
    st.player.weaponLevels.broad_blade = 2;
    check("Lv.2 = 130% → 33", EE.getWeaponDamage(st, "broad_blade") === 33, EE.getWeaponDamage(st, "broad_blade"));
    check("Lv.2 耐久上限 55", EE.getMaxDurability(st, "broad_blade") === 55);
    st.player.weaponLevels.broad_blade = 3;
    check("Lv.3 = 180% → 45", EE.getWeaponDamage(st, "broad_blade") === 45, EE.getWeaponDamage(st, "broad_blade"));
    check("Lv.3 耐久上限 65", EE.getMaxDurability(st, "broad_blade") === 65);
    EE.addBuff(st, "power");
    check("Lv.3 + 15% 增益 = 195% → 49", EE.getWeaponDamage(st, "broad_blade") === 49, EE.getWeaponDamage(st, "broad_blade"));
    EE.clearBuffs(st);
    st.player.weaponLevels.crossbow = 3;
    st.player.weaponLevels.sun_cannon = 3;
    check("连弩 Lv.3 冷却 −15%", Math.abs(EE.getWeaponCooldown(st, "crossbow") - 0.44 * 0.85) < 1e-9,
      EE.getWeaponCooldown(st, "crossbow"));
    check("三连炮 Lv.3 弹数 4", EE.getWeaponPellets(st, "sun_cannon") === 4, EE.getWeaponPellets(st, "sun_cannon"));

    const st2 = fresh();
    st2.player.unlockedWeapons.push("broad_blade");
    st2.player.equipped = "broad_blade";
    st2.inventory.wood = 20;
    st2.inventory.stone = 20;
    st2.inventory.iron = 20;
    check("不在铁砧旁不能升级", EE.getWeaponUpgradeInfo(st2, "broad_blade").reason === "no_station",
      EE.getWeaponUpgradeInfo(st2, "broad_blade").label);
    check("升级被拒时等级不变", EE.upgradeWeaponLevel(st2, "broad_blade").ok === false && EE.getWeaponLevel(st2, "broad_blade") === 1);

    EE.craftRecipe(st2, "anvil");
    EE.placeBuilding(st2, "anvil", st2.player.x + 40, st2.player.y);
    check("铁砧旁可升到 Lv.2", EE.getWeaponUpgradeInfo(st2, "broad_blade").canUpgrade === true,
      EE.getWeaponUpgradeInfo(st2, "broad_blade").label);

    const woodBefore = st2.inventory.wood;
    const ironBefore = st2.inventory.iron;
    EE.upgradeWeaponLevel(st2, "broad_blade");
    check("等级升到 Lv.2", EE.getWeaponLevel(st2, "broad_blade") === 2);
    check("Lv.2 立即补满耐久 55", st2.player.durability.broad_blade === 55, st2.player.durability.broad_blade);
    check("扣料 2木 3铁", st2.inventory.wood === woodBefore - 2 && st2.inventory.iron === ironBefore - 3,
      { wood: st2.inventory.wood, iron: st2.inventory.iron });

    EE.upgradeWeaponLevel(st2, "broad_blade");
    check("等级升到 Lv.3", EE.getWeaponLevel(st2, "broad_blade") === 3);
    check("Lv.3 耐久 65", st2.player.durability.broad_blade === 65, st2.player.durability.broad_blade);
    check("满级后不可再升", EE.getWeaponUpgradeInfo(st2, "broad_blade").reason === "maxed",
      EE.getWeaponUpgradeInfo(st2, "broad_blade").label);
    check("未解锁武器显示未解锁", EE.getWeaponUpgradeInfo(st2, "sun_cannon").reason === "not_owned");
    check("满级后修刀判定按新上限", EE.getRecipeStatus(st2, "repair_blade").reason === "full",
      EE.getRecipeStatus(st2, "repair_blade").label);

    const st3 = fresh();
    st3.player.unlockedWeapons.push("broad_blade");
    st3.player.equipped = "broad_blade";
    st3.player.weaponLevels.broad_blade = 2;
    const curStats = EE.getWeaponStats(st3, "broad_blade");
    const nxtStats = EE.getWeaponStats(st3, "broad_blade", 3);
    check("当前数值：Lv.2 伤害 33 / 倍率 130%", curStats.damage === 33 && Math.round(curStats.pct * 100) === 130,
      { dmg: curStats.damage, pct: curStats.pct });
    check("升级后数值：Lv.3 伤害 45 / 倍率 180%", nxtStats.damage === 45 && Math.round(nxtStats.pct * 100) === 180,
      { dmg: nxtStats.damage, pct: nxtStats.pct });
    check("升级后耐久上限跟着变", curStats.maxDurability === 55 && nxtStats.maxDurability === 65,
      { cur: curStats.maxDurability, nxt: nxtStats.maxDurability });
    const curCb = EE.getWeaponStats(st3, "crossbow", 2);
    const nxtCb = EE.getWeaponStats(st3, "crossbow", 3);
    check("连弩升级预览带冷却变化", Math.abs(nxtCb.cooldown - curCb.cooldown) > 1e-6,
      { cur: curCb.cooldown, nxt: nxtCb.cooldown });
    const nxtCannon = EE.getWeaponStats(st3, "sun_cannon", 3);
    check("三连炮升级预览带弹丸变化", nxtCannon.pellets === 4, nxtCannon.pellets);
  });

  test("[BUG-002] 长按攻击不重复弹耗尽提示", () => {
    const st = fresh();
    st.player.unlockedWeapons.push("broad_blade");
    st.player.equipped = "broad_blade";
    st.player.durability.broad_blade = 0;
    let errs = 0;
    const texts = [];
    for (let i = 0; i < 90; i++) {
      EE.step(st, { attackPressed: true, aimAngle: 0 }, 1 / 60);
      for (const ev of st.events) {
        if (ev.type === "error") {
          errs += 1;
          texts.push(ev.message);
        }
      }
    }
    check("长按 1.5 秒只弹 1 次耐久提示", errs === 1, errs);
    check("提示指向铁砧而不是工作台", texts[0] && texts[0].indexOf("铁砧") >= 0 && texts[0].indexOf("工作台") === -1, texts[0]);

    EE.step(st, { attackPressed: false }, 1 / 60);
    for (let i = 0; i < 10; i++) {
      EE.step(st, { attackPressed: true }, 1 / 60);
      for (const ev of st.events) if (ev.type === "error") errs += 1;
    }
    check("松手后重新按下会再提示一次", errs === 2, errs);

    const st2 = fresh();
    st2.player.unlockedWeapons.push("broad_blade", "crossbow");
    st2.player.equipped = "crossbow";
    st2.player.ammo.bolt = 0;
    let ammoErrs = 0;
    for (let i = 0; i < 120; i++) {
      EE.step(st2, { attackPressed: true, aimAngle: 0 }, 1 / 60);
      for (const ev of st2.events) if (ev.type === "error" && ev.code === "out_of_ammo") ammoErrs += 1;
    }
    check("长按 2 秒只弹 1 次弹药提示", ammoErrs === 1, ammoErrs);
  });

  test("[SYS-002] 物品栏：手持唯一 / 未解锁不可装备", () => {
    const st = fresh();
    st.player.unlockedWeapons.push("broad_blade");
    check("未解锁的连弩不能装备", EE.selectWeapon(st, "crossbow") === false && st.player.equipped === null,
      st.player.equipped);
    check("装备大刀成功", EE.selectWeapon(st, "broad_blade") === true && st.player.equipped === "broad_blade");
    st.player.unlockedWeapons.push("crossbow");
    st.player.ammo.bolt = 10;
    EE.selectWeapon(st, "crossbow");
    check("切换后手持依然只有 1 把", st.player.equipped === "crossbow");
    let equippedCount = 0;
    ["broad_blade", "crossbow", "sun_cannon"].forEach((w) => { if (st.player.equipped === w) equippedCount += 1; });
    check("统计手持数为 1", equippedCount === 1, equippedCount);
    check("切换武器会打断当前动作", st.player.action === null);
  });

  test("[SYS-004] NPC 引导对话", () => {
    const st = fresh({ keepIntro: true, startPlaying: false });
    check("开局回到标题时不触发对话", EE.isDialogueActive(st) === false);
    EE.step(st, {}, 1 / 60);
    check("标题页 step 不会开始对话", EE.isDialogueActive(st) === false);

    const play = fresh({ keepIntro: true });
    EE.step(play, {}, 1 / 60);
    check("进入游戏第一帧自动触发 Day1 对话", EE.isDialogueActive(play) === true);
    check("NPC 出现在场上", play.npc.visible === true);
    const firstLine = EE.getDialogueLine(play);
    check("第一句是横幅样式", firstLine && firstLine.style === "banner", firstLine && firstLine.style);
    check("脚本里两种样式都有", Cc.NPC_INTRO.day1.some((l) => l.style === "banner") &&
      Cc.NPC_INTRO.day1.some((l) => l.style === "bubble"));

    const phaseTimerBefore = play.phaseTimer;
    const enemiesBefore = play.enemies.length;
    for (let i = 0; i < 120; i++) EE.step(play, { moveX: 1, attackPressed: true }, 1 / 60);
    check("对话期间白天倒计时不走", play.phaseTimer === phaseTimerBefore, { before: phaseTimerBefore, after: play.phaseTimer });
    check("对话期间不刷怪", play.enemies.length === enemiesBefore);
    check("对话期间仍可渲染（timeSec 在走）", play.timeSec > 0);

    const total = play.dialogue.lines.length;
    let advanced = 0;
    while (EE.isDialogueActive(play) && advanced < 50) {
      EE.dialogueNext(play);
      advanced += 1;
    }
    check("逐句点击能走完整个脚本", advanced === total, { advanced, total });
    check("走完后对话结束", EE.isDialogueActive(play) === false);
    check("NPC 进入消散状态", play.npc.leaving === true);

    for (let i = 0; i < 120; i++) EE.step(play, {}, 1 / 60);
    check("淡出后 NPC 消失", play.npc.visible === false && play.npc.fade === 0, { v: play.npc.visible, f: play.npc.fade });
    check("同一次游戏不会重复触发", EE.isDialogueActive(play) === false);
    check("淡出后白天倒计时恢复", play.phaseTimer < phaseTimerBefore, { before: phaseTimerBefore, after: play.phaseTimer });

    const skipSt = fresh({ keepIntro: true });
    EE.step(skipSt, {}, 1 / 60);
    check("跳过前对话活跃", EE.isDialogueActive(skipSt) === true);
    EE.skipDialogue(skipSt);
    check("skipDialogue 立即结束", EE.isDialogueActive(skipSt) === false);
    check("跳过也会让 NPC 消散", skipSt.npc.leaving === true);
    check("跳过对已结束的对话返回 false", EE.skipDialogue(skipSt) === false);
  });

  test("[UI-010b] 下方贴边放宽（仅工作台/铁砧/火盆）", () => {
    function makeState(kind) {
      const st = fresh();
      st.nodes.length = 0;
      st.player.x = 560;
      st.player.y = 520;
      const by = 420;
      st.buildings.push({
        id: "b1", kind, name: kind, x: 560, y: by,
        hp: 100, maxHp: 100, radius: (kind === "wall" || kind === "turret") ? 15 : 16,
        solid: true, bottomGap: (kind === "workbench" || kind === "anvil" || kind === "brazier") ? 5 : 0,
        cooldown: 0, lightBonus: 0, hitFlash: 0
      });
      return { st, by };
    }

    function stopFromBelow(kind) {
      const { st, by } = makeState(kind);
      for (let i = 0; i < 300; i++) EE.step(st, { moveY: -1, moveX: 0 }, 1 / 60);
      return st.player.y - by;
    }

    function stopFromAbove(kind) {
      const { st, by } = makeState(kind);
      st.player.y = 300;
      for (let i = 0; i < 300; i++) EE.step(st, { moveY: 1, moveX: 0 }, 1 / 60);
      return st.player.y - by;
    }

    const bench = stopFromBelow("workbench");
    const anvil = stopFromBelow("anvil");
    const wall = stopFromBelow("wall");
    const turret = stopFromBelow("turret");

    check("工作台下方能走到 b.y+16", Math.abs(bench - 16) < 1.5, bench);
    check("铁砧下方能走到 b.y+16", Math.abs(anvil - 16) < 1.5, anvil);
    check("围墙下方仍是 b.y+27（不变）", Math.abs(wall - 27) < 1.5, wall);
    check("箭塔下方仍是 b.y+27（不变）", Math.abs(turret - 27) < 1.5, turret);
    check("站桩建筑比围墙多走近约 11px", Math.abs((wall - bench) - 11) < 1.5, { wall, bench });

    const aboveBench = stopFromAbove("workbench");
    const aboveWall = stopFromAbove("wall");
    check("上方贴近距离两者一致（不改上方）", Math.abs(aboveBench - aboveWall) < 1.5, { aboveBench, aboveWall });
    check("上方约 b.y−27", Math.abs(aboveBench + 27) < 1.5, aboveBench);
  });

  test("[UI-012] 树木 / 矿石 / 篝火也放宽下方贴边", () => {
    function blankState() {
      const st = fresh();
      st.nodes.length = 0;
      st.buildings.length = 0;
      st.player.x = 560;
      st.player.y = 560;
      return st;
    }

    const tree = blankState();
    tree.player.x = 560;
    tree.player.y = 520;
    tree.nodes.push({ id: "n1", kind: "tree", unlockDay: 1, x: 560, y: 420, hp: 5, maxHp: 5, yieldRes: { wood: 2 }, hitFlash: 0, shake: 0 });
    for (let i = 0; i < 300; i++) EE.step(tree, { moveY: -1 }, 1 / 60);
    const treeGap = tree.player.y - 420;
    check("树木下方能走到 b.y+16（原 24）", Math.abs(treeGap - 16) < 1.5, treeGap);

    const camp = blankState();
    camp.player.x = 480;
    camp.player.y = 580;
    for (let i = 0; i < 300; i++) EE.step(camp, { moveY: -1 }, 1 / 60);
    const campGap = camp.player.y - camp.campfire.y;
    check("篝火下方能走到 b.y+16（原 31）", Math.abs(campGap - 16) < 1.5, campGap);
  });

  test("[SYS-005] 抽卡", () => {
    const st = fresh();
    check("未解锁时不能抽", EE.getGachaStatus(st).canDraw === false && EE.getGachaStatus(st).reason === "locked");
    check("未解锁时 startGacha 被拒", EE.startGacha(st).ok === false);

    st.npc.visible = true;
    st.npc.gachaUnlocked = true;
    st.inventory.gold = 30;
    check("解锁且有金币时可抽", EE.getGachaStatus(st).canDraw === true);

    const draw = EE.startGacha(st);
    check("发三张牌", draw.ok === true && draw.cards.length === 3, draw.cards && draw.cards.length);
    check("扣 2 金币", st.inventory.gold === 28, st.inventory.gold);
    check("发牌后处于待选状态", Boolean(st.gacha.pending));
    check("没选完不能再抽", EE.startGacha(st).ok === false);

    const card = st.gacha.pending[0];
    const before = {
      buffs: st.buffs.length,
      wood: st.inventory.wood,
      iron: st.inventory.iron,
      ammo: (st.player.ammo.bolt || 0) + (st.player.ammo.ember_shell || 0),
      weapons: st.player.unlockedWeapons.length
    };
    const pick = EE.pickGachaCard(st, 0);
    check("选牌成功并清除待选", pick.ok === true && st.gacha.pending === null);
    const applied =
      st.buffs.length > before.buffs ||
      st.inventory.wood > before.wood ||
      st.inventory.iron > before.iron ||
      (st.player.ammo.bolt || 0) + (st.player.ammo.ember_shell || 0) > before.ammo ||
      st.player.unlockedWeapons.length > before.weapons;
    check("选中的卡效果已生效", applied, card);
    check("重复选牌被拒", EE.pickGachaCard(st, 0).ok === false);

    const st2 = fresh();
    st2.npc.visible = true;
    st2.npc.gachaUnlocked = true;
    st2.inventory.gold = 100;
    st2.gacha.pity = 4;
    const d2 = EE.startGacha(st2);
    check("保底触发：第一张必为增益", d2.cards[0].type === "buff", d2.cards[0].type);

    const st3 = fresh();
    st3.npc.visible = true;
    st3.npc.gachaUnlocked = true;
    st3.inventory.gold = 1;
    check("金币不足（成本 2）时不能抽", EE.getGachaStatus(st3).reason === "no_gold" && EE.startGacha(st3).ok === false);

    const st4 = fresh();
    st4.npc.visible = true;
    st4.npc.x = st4.player.x;
    st4.npc.y = st4.player.y;
    check("贴脸时 isNearNpc 为真", EE.isNearNpc(st4) === true);
    st4.npc.x += 45;
    check("超出 40px 后 isNearNpc 为假", EE.isNearNpc(st4) === false);
  });

  test("[SYS-005] 第二天 NPC 回归并解锁抽卡", () => {
    const st = fresh();
    st.day = 2;
    st.phase = "day";
    st.npc.gachaTalkDone = false;
    EE.step(st, {}, 1 / 60);
    check("第二天白天自动触发对话", EE.isDialogueActive(st) === true && st.dialogue.id === "gacha", st.dialogue.id);
    EE.skipDialogue(st);
    check("讲完 NPC 留在营地", st.npc.visible === true && st.npc.leaving === false);
    check("对话结束后抽卡解锁", st.npc.gachaUnlocked === true);
    check("抽卡状态解锁", EE.getGachaStatus(st).unlocked === true);
  });

  test("[SYS-013] E 键上下文交互目标", () => {
    const st = fresh();
    st.player.x = 480;
    st.player.y = 560;
    st.buildings.length = 0;
    st.npc.visible = false;
    st.npc.gachaUnlocked = false;
    check("四周空无一物 → null（E 不做事，背包走 B）", EE.getInteractTarget(st) === null, EE.getInteractTarget(st));

    st.buildings.push({ id: "w1", kind: "workbench", x: 480, y: 500, hp: 150, maxHp: 150, radius: 16, solid: true, bottomGap: 5, cooldown: 0, lightBonus: 0, hitFlash: 0 });
    check("靠近工作台 → workbench", EE.getInteractTarget(st) === "workbench", EE.getInteractTarget(st));

    st.buildings.push({ id: "a1", kind: "anvil", x: 480, y: 540, hp: 120, maxHp: 120, radius: 16, solid: true, bottomGap: 5, cooldown: 0, lightBonus: 0, hitFlash: 0 });
    check("两者都在范围内取最近 → anvil", EE.getInteractTarget(st) === "anvil", EE.getInteractTarget(st));

    st.npc.visible = true;
    st.npc.gachaUnlocked = false;
    st.npc.x = 480;
    st.npc.y = 545;
    check("NPC 未解锁不参与判定", EE.getInteractTarget(st) === "anvil", EE.getInteractTarget(st));
    st.npc.gachaUnlocked = true;
    check("NPC 解锁且最近 → npc", EE.getInteractTarget(st) === "npc", EE.getInteractTarget(st));

    st.player.x = 200;
    st.player.y = 200;
    check("全部走远 → null", EE.getInteractTarget(st) === null, EE.getInteractTarget(st));
  });

  test("[ACH] 新增成就触发", () => {
    const st = fresh();
    st.player.unlockedWeapons.push("broad_blade");
    st.player.equipped = "broad_blade";
    st.player.durability.broad_blade = 45;
    st.enemies.push({ id: "e1", kind: "slime", row: 0, x: st.player.x + 28, y: st.player.y, hp: 1, maxHp: 85, radius: 11, speed: 0, damage: 0, attackCd: 1, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15 });
    stepFor(st, 1.0, { attackPressed: true, aimAngle: 0 });
    check("首杀解锁「第一滴血」", st.achievements.indexOf("first_kill") >= 0, st.achievements);

    const st2 = fresh();
    st2.player.equipped = null;
    st2.player.durability.broad_blade = 0;
    st2.enemies.push({ id: "e2", kind: "slime", row: 0, x: st2.player.x + 26, y: st2.player.y, hp: 4, maxHp: 85, radius: 11, speed: 0, damage: 0, attackCd: 1, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15 });
    stepFor(st2, 1.0, { attackPressed: true, aimAngle: 0 });
    check("空手击杀解锁「拳怕少壮」", st2.achievements.indexOf("fist_kill") >= 0, st2.achievements);

    const st3 = fresh();
    st3.player.unlockedWeapons.push("broad_blade");
    st3.player.equipped = "broad_blade";
    st3.player.durability.broad_blade = 45;
    st3.enemies.push({ id: "b1", kind: "boss", row: 2, x: st3.player.x + 30, y: st3.player.y, hp: 1, maxHp: 560, radius: 18, speed: 0, damage: 0, attackCd: 1, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, isBoss: true, score: 200 });
    stepFor(st3, 1.0, { attackPressed: true, aimAngle: 0 });
    check("击败 Boss 解锁「屠影者」", st3.achievements.indexOf("boss_down") >= 0, st3.achievements);

    const st4 = fresh();
    st4.stats.kills = 50;
    st4.stats.harvested = 20;
    st4.stats.built = 10;
    st4.inventory.gold = 120;
    EE.step(st4, {}, 1 / 60);
    check("击杀 50 解锁「夜行猎手」", st4.achievements.indexOf("kill_50") >= 0);
    check("采伐 20 解锁「老樵夫」", st4.achievements.indexOf("harvest_20") >= 0);
    check("建造 10 解锁「土木工程师」", st4.achievements.indexOf("build_10") >= 0);
    check("金币 100 解锁「富甲一方」", st4.achievements.indexOf("rich_100") >= 0);

    const st5 = fresh();
    st5.npc.visible = true;
    st5.npc.gachaUnlocked = true;
    st5.inventory.gold = 20;
    st5.gacha.pending = [{ type: "nerf", buffId: "slow", name: "湿透的靴子", desc: "移动速度 −10%" }];
    EE.pickGachaCard(st5, 0);
    check("首次抽卡解锁「赌徒的手」", st5.achievements.indexOf("gacha_first") >= 0);
    for (let i = 0; i < 2; i++) {
      st5.gacha.pending = [{ type: "nerf", buffId: "slow", name: "湿透的靴子", desc: "移动速度 −10%" }];
      EE.pickGachaCard(st5, 0);
    }
    check("三张减益解锁「命犯太岁」", st5.achievements.indexOf("gacha_nerf_3") >= 0);

    const st6 = fresh();
    st6.phase = "night";
    st6.waveQueue.length = 0;
    st6.enemies.length = 0;
    st6.nightDamageTaken = false;
    EE.step(st6, {}, 1 / 60);
    check("整夜没掉血解锁「铁壁之夜」", st6.achievements.indexOf("no_hit_night") >= 0, st6.achievements);

    const st7 = fresh();
    st7.phase = "night";
    st7.waveQueue.length = 0;
    st7.enemies.length = 0;
    st7.nightDamageTaken = true;
    EE.step(st7, {}, 1 / 60);
    check("掉过血就不解锁「铁壁之夜」", st7.achievements.indexOf("no_hit_night") === -1);

    const st8 = fresh();
    st8.player.unlockedWeapons.push("broad_blade");
    st8.player.equipped = "broad_blade";
    st8.inventory.wood = 30; st8.inventory.stone = 30; st8.inventory.iron = 30;
    EE.craftRecipe(st8, "anvil");
    EE.placeBuilding(st8, "anvil", st8.player.x + 40, st8.player.y);
    EE.upgradeWeaponLevel(st8, "broad_blade");
    EE.upgradeWeaponLevel(st8, "broad_blade");
    check("武器升到 Lv.3 解锁「炉火纯青」", st8.achievements.indexOf("upgrade_max") >= 0, st8.achievements);
  });

  test("[BAL-004] 怪物技能", () => {
    const st = fresh();
    st.nodes.length = 0;
    st.player.x = 500; st.player.y = 500;
    st.enemies.push({ id: "s1", kind: "slime", row: 0, x: 500, y: 512, hp: 85, maxHp: 85, radius: 11, speed: 0, damage: 10, attackCd: 1, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 });
    const hp0 = st.player.hp;
    stepFor(st, 4.0, {});
    const lost = hp0 - st.player.hp;
    check("史莱姆贴身 4 秒约扣 24 血（≈6/秒）", lost >= 20 && lost <= 28, lost);

    const st2 = fresh();
    st2.nodes.length = 0;
    st2.player.x = 500; st2.player.y = 500;
    const wolf = { id: "w1", kind: "stalker", row: 1, x: 500, y: 380, hp: 72, maxHp: 72, radius: 11, speed: 76, damage: 13, attackCd: 0.85, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 25, contactAcc: 0, chargeTimer: 0.05, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 };
    st2.enemies.push(wolf);
    stepFor(st2, 0.1, {});
    check("影狼进入蓄力（chargeWindup > 0）", wolf.chargeWindup > 0, wolf.chargeWindup);
    stepFor(st2, 0.7, {});
    check("蓄力结束进入冲锋", wolf.chargeTime > 0 || wolf.chargeTimer > 0, { windup: wolf.chargeWindup, charge: wolf.chargeTime });
    const wolfY = wolf.y;
    stepFor(st2, 0.3, {});
    check("冲锋期间位置明显前移", wolf.y < 380 || wolf.stunned > 0 || wolfY !== wolf.y, wolf.y);

    const st3 = fresh();
    st3.nodes.length = 0;
    st3.player.x = 500; st3.player.y = 500;
    const bat = { id: "b1", kind: "bat", row: 3, x: 500, y: 420, hp: 58, maxHp: 58, radius: 10, speed: 56, damage: 8, attackCd: 2.2, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: true, attackRange: 135, projSpeed: 195, projCell: 3, score: 30, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0.05, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 };
    st3.enemies.push(bat);
    stepFor(st3, 0.1, {});
    check("妖蝠开始俯冲", bat.diving > 0, bat.diving);
    stepFor(st3, 0.6, {});
    check("俯冲结束后近战免疫生效", bat.meleeImmune > 0, bat.meleeImmune);

    const st4 = fresh();
    st4.nodes.length = 0;
    st4.player.x = 500; st4.player.y = 500;
    st4.enemies.push({ id: "boss", kind: "boss", row: 2, x: 520, y: 520, hp: 560, maxHp: 560, radius: 18, speed: 40, damage: 24, attackCd: 1.15, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, isBoss: true, attackRange: 165, rangedCd: 3.2, rangedTimer: 3, projSpeed: 210, projCell: 3, score: 200, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0.05 });
    stepFor(st4, 0.2, {});
    const slimes = st4.enemies.filter((x) => x.kind === "slime").length;
    check("Boss 召唤出 2 只史莱姆", slimes === 2, slimes);

    const st5 = fresh();
    st5.nodes.length = 0;
    st5.player.unlockedWeapons.push("broad_blade");
    st5.player.equipped = "broad_blade";
    st5.player.durability.broad_blade = 45;
    st5.enemies.push({ id: "s9", kind: "slime", row: 0, x: st5.player.x + 24, y: st5.player.y, hp: 1, maxHp: 85, radius: 11, speed: 0, damage: 10, attackCd: 1, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 15, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 });
    stepFor(st5, 0.8, { attackPressed: true, aimAngle: 0 });
    check("史莱姆死亡留下粘液", st5.hazards.length === 1 && st5.hazards[0].kind === "goo", st5.hazards.length);
    stepFor(st5, 3.2, {});
    check("粘液 3 秒后消失", st5.hazards.length === 0, st5.hazards.length);

    const measure = (withGoo) => {
      const s = fresh();
      s.nodes.length = 0;
      s.player.x = 480;
      s.player.y = 560;
      s.hazards.length = 0;
      if (withGoo) s.hazards.push({ id: "g1", kind: "goo", x: s.player.x, y: s.player.y, radius: 26, ttl: 3, maxTtl: 3 });
      const x0 = s.player.x;
      stepFor(s, 0.4, { moveX: 1 });
      return s.player.x - x0;
    };
    const normal = measure(false);
    const slowed = measure(true);
    check("踩在粘液上移速明显变慢（×0.6）", slowed < normal * 0.8, { normal, slowed });
  });

  test("[BAL-003] 五天流程 + 第五夜终极 Boss", () => {
    check("日程表有 5 天", Object.keys(Cc.DAY_SCHEDULE).length === 5, Object.keys(Cc.DAY_SCHEDULE));
    check("第 4/5 天光圈依次外扩", Cc.getDayConfig(4).fogRadius === 500 && Cc.getDayConfig(5).fogRadius === 560,
      [Cc.getDayConfig(4).fogRadius, Cc.getDayConfig(5).fogRadius]);
    check("第 5 夜波次含深渊领主", Cc.getWavePlan(5).overlord === 1, Cc.getWavePlan(5));
    check("第 4 夜没有 Boss", (Cc.getWavePlan(4).boss || 0) === 0 && (Cc.getWavePlan(4).overlord || 0) === 0);

    const st = fresh();
    st.day = 5;
    st.endless = false;
    st.phase = "dusk";
    st.phaseTimer = 0.01;
    EE.step(st, {}, 1 / 30);
    check("第 5 夜会进入夜间阶段", st.phase === "night", st.phase);
    const queued = st.waveQueue.slice();
    check("夜战队列里排了深渊领主", queued.indexOf("overlord") >= 0, queued.length);

    const st2 = fresh();
    st2.day = 5;
    st2.endless = false;
    st2.phase = "night";
    st2.waveQueue.length = 0;
    st2.enemies.length = 0;
    EE.step(st2, {}, 1 / 60);
    check("第 5 夜清场即通关", st2.status === "victory", st2.status);
    check("解锁「黎明守望者」", st2.achievements.indexOf("dawn_watcher") >= 0, st2.achievements);

    const st3 = fresh();
    st3.day = 3;
    st3.endless = false;
    st3.phase = "night";
    st3.waveQueue.length = 0;
    st3.enemies.length = 0;
    EE.step(st3, {}, 1 / 60);
    check("第 3 夜清场只是进入下一段白天（不通关）", st3.status === "playing", st3.status);

    const lord = Cc.ENEMIES.overlord;
    check("深渊领主 1200 血、是 Boss", lord.hp === 1200 && lord.isBoss === true);
    check("深渊领主带环形弹幕标记", lord.ringBarrage === true);
    check("深渊领主金币 40~60", lord.goldMin === 40 && lord.goldMax === 60);

    const st4 = fresh();
    st4.nodes.length = 0;
    st4.player.x = 500; st4.player.y = 500;
    st4.enemies.push({ id: "ol", kind: "overlord", row: 2, x: 660, y: 500, hp: 1200, maxHp: 1200, radius: 22, speed: 46, damage: 30, attackCd: 1, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, isBoss: true, ringBarrage: true, attackRange: 190, rangedCd: 2.8, rangedTimer: 0, projSpeed: 235, projCell: 3, score: 400, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 5 });
    const projBefore = st4.projectiles.length;
    EE.step(st4, {}, 1 / 60);
    const ringShots = st4.projectiles.length - projBefore;
    check("环弹一次打出 8 发", ringShots === 8, ringShots);

    const st5 = fresh();
    st5.nodes.length = 0;
    st5.player.x = 500; st5.player.y = 500;
    st5.enemies.push({ id: "ol2", kind: "overlord", row: 2, x: 600, y: 500, hp: 1200, maxHp: 1200, radius: 22, speed: 0, damage: 30, attackCd: 1, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, isBoss: true, ringBarrage: true, attackRange: 190, rangedCd: 2.8, rangedTimer: 9, projSpeed: 235, projCell: 3, score: 400, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 });
    EE.step(st5, {}, 1 / 60);
    const summoned = st5.enemies.filter((x) => x.kind === "slime").length;
    check("深渊领主召唤 3 只史莱姆", summoned === 3, summoned);
  });

  test("[BUG-003] 影狼撞墙自伤致死必须走击杀结算", () => {
    const st = fresh();
    st.nodes.length = 0;
    st.player.x = 300; st.player.y = 560;
    st.buildings.push({ id: "w1", kind: "wall", x: 560, y: 420, hp: 120, maxHp: 120, radius: 15, solid: true, bottomGap: 0, cooldown: 0, lightBonus: 0, hitFlash: 0 });
    const wolf = { id: "wlf", kind: "stalker", row: 1, x: 480, y: 420, hp: 8, maxHp: 72, radius: 11, speed: 76, damage: 13, attackCd: 0.85, cooldown: 0, hitFlash: 0.2, knockVx: 0, knockVy: 0, isRanged: false, score: 25, contactAcc: 0, chargeTimer: 0, chargeWindup: 0, chargeTime: 0.4, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 };
    st.enemies.push(wolf);
    const killsBefore = st.stats.kills;
    for (let i = 0; i < 60; i++) EE.step(st, {}, 1 / 60);
    check("撞墙自伤致死后不再留在敌人列表里", st.enemies.length === 0, st.enemies.length);
    check("这一下记录了击杀数", st.stats.kills === killsBefore + 1, st.stats.kills);
    check("掉落了金币", st.drops.some((d) => d.resource === "gold"), st.drops.map((d) => d.resource));

    const st2 = fresh();
    st2.day = 2;
    st2.phase = "night";
    st2.waveQueue.length = 0;
    st2.enemies.push({ id: "z1", kind: "stalker", row: 1, x: st2.player.x + 300, y: st2.player.y, hp: -5, maxHp: 72, radius: 11, speed: 0, damage: 13, attackCd: 1, cooldown: 0, hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 25, contactAcc: 0, chargeTimer: 99, chargeWindup: 0, chargeTime: 0, chargeAim: 0, stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0 });
    EE.step(st2, {}, 1 / 60);
    check("历史遗留的 0 血敌人也会被清掉", st2.enemies.length === 0, st2.enemies.length);
    check("清空后黑夜能正常结束", st2.phase === "day", st2.phase);
  });

  test("[SYS-006b] Buff 明细列表", () => {
    const st = fresh();
    check("没有 buff 时列表为空", EE.getActiveBuffDetails(st).length === 0);
    EE.addBuff(st, "power");
    EE.addBuff(st, "power");
    EE.addBuff(st, "slow");
    const list = EE.getActiveBuffDetails(st);
    check("列出 2 条（增益+减益）", list.length === 2, list.length);
    check("增益排在前", list[0].kind === "buff" && list[0].name === "刃上添火", list[0]);
    check("层数正确", list[0].stacks === 2, list[0].stacks);
    check("带说明文字", typeof list[0].desc === "string" && list[0].desc.length > 0, list[0].desc);
    check("减益在后", list[1].kind === "nerf");
  });
});
