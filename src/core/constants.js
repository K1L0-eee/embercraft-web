(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.EmberCraft = root.EmberCraft || {};
    root.EmberCraft.Constants = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const FINAL_DAY = 5;

  const DAY_SCHEDULE = {
    1: { day: 45, dusk: 15, night: 30, fogRadius: 220, label: "第一日 · 营火初燃" },
    2: { day: 45, dusk: 15, night: 35, fogRadius: 320, label: "第二日 · 林间扩域" },
    3: { day: 55, dusk: 20, night: 45, fogRadius: 440, label: "第三日 · 矿脉全开" },
    4: { day: 45, dusk: 15, night: 40, fogRadius: 500, label: "第四日 · 林线外扩" },
    5: { day: 55, dusk: 20, night: 50, fogRadius: 560, label: "第五日 · 长夜决战" }
  };

  function getDayConfig(day) {
    if (DAY_SCHEDULE[day]) {
      return DAY_SCHEDULE[day];
    }
    const extra = Math.max(0, day - FINAL_DAY);
    return {
      day: 50,
      dusk: 15,
      night: 50 + extra * 5,
      fogRadius: 560,
      label: `无尽第 ${day} 日`
    };
  }

  const FOG = {
    duskShrink: 0.90,
    nightShrink: 0.78,
    brazierRadius: 75
  };

  const CAMPFIRE_FUEL = {
    max: 100,
    start: 85,
    dayDrain: 0.45,
    duskDrain: 0.75,
    nightDrain: 1.0,
    woodCost: 1,
    woodGain: 28,
    highThreshold: 60,
    lowThreshold: 20,
    midRadiusMult: 0.80,
    lowRadiusMult: 0.52,
    lowEnemySpeedMult: 1.15,
    interactRadius: 46
  };

  const PLAYER = {
    maxHp: 100,
    speed: 108,
    radius: 11,
    hurtInvuln: 0.45,
    interactRadius: 120
  };

  const WEAPONS = {
    // Bare hands: always available, weak, costs nothing. Only used while
    // player.equipped === null (before the broad blade is crafted).
    unarmed: {
      id: "unarmed",
      name: "徒手",
      tier: 0,
      mode: "melee",
      damage: 8,
      cooldown: 0.62,
      range: 44,
      arcRad: 1.3,
      knockback: 70,
      consumeType: "none",
      durationSec: 0.44,
      fireRatio: 0.50,
      impactCell: 2
    },
    broad_blade: {
      id: "broad_blade",
      name: "铁血大刀",
      tier: 1,
      mode: "melee",
      damage: 25,
      cooldown: 0.48,
      range: 58,
      arcRad: 1.6,
      knockback: 120,
      consumeType: "durability",
      consumeOn: "hit",
      maxDurability: 45,
      costPerHit: 1,
      durationSec: 0.52,
      fireRatio: 0.55,
      impactCell: 2
    },
    crossbow: {
      id: "crossbow",
      name: "猎魔连弩",
      tier: 2,
      mode: "ranged",
      damage: 28,
      cooldown: 0.44,
      projSpeed: 420,
      projRange: 270,
      consumeType: "ammo",
      ammoKey: "bolt",
      ammoName: "雷光弩箭",
      ammoPerShot: 1,
      unlockCost: { wood: 6, stone: 4, iron: 3 },
      unlockAmmo: 20,
      craftCost: { wood: 2, stone: 1 },
      craftAmount: 12,
      durationSec: 0.40,
      fireRatio: 0.36,
      projCell: 0,
      impactCell: 0
    },
    sun_cannon: {
      id: "sun_cannon",
      name: "炎阳三连炮",
      tier: 3,
      mode: "spread",
      damage: 26,
      pellets: 3,
      spreadRad: 0.22,
      cooldown: 0.58,
      projSpeed: 360,
      projRange: 235,
      consumeType: "ammo",
      ammoKey: "ember_shell",
      ammoName: "炎阳火弹",
      ammoPerShot: 1,
      unlockCost: { wood: 8, stone: 8, iron: 6 },
      unlockAmmo: 18,
      craftCost: { wood: 2, stone: 2 },
      craftAmount: 10,
      durationSec: 0.44,
      fireRatio: 0.36,
      projCell: 1,
      impactCell: 1
    }
  };

  const WEAPON_ORDER = ["broad_blade", "crossbow", "sun_cannon"];

  /**
   * Weapon levels (BAL-002). Values are TOTALS for that level, not increments:
   * index 0 = Lv.1 (100% baseline). Upgrades are additive percentage points on
   * top of the base damage, combined with buffs inside Engine.getWeaponDamage().
   */
  const WEAPON_MAX_LEVEL = 3;

  const WEAPON_LEVELS = {
    broad_blade: [
      { damagePct: 0, maxDurability: 45 },
      { damagePct: 0.30, maxDurability: 55 },
      { damagePct: 0.80, maxDurability: 65 }
    ],
    crossbow: [
      { damagePct: 0 },
      { damagePct: 0.30 },
      { damagePct: 0.80, cooldownPct: -0.15 }
    ],
    sun_cannon: [
      { damagePct: 0, extraPellets: 0 },
      { damagePct: 0.30, extraPellets: 0 },
      { damagePct: 0.80, extraPellets: 1 }
    ]
  };

  // Cost to reach level N (all weapons share the same table).
  const WEAPON_UPGRADE_COSTS = {
    2: { wood: 2, iron: 3 },
    3: { stone: 4, iron: 6 }
  };

  const REPAIR_COST = { wood: 2, stone: 1 };
  const HEAL_COST = { wood: 2 };
  const HEAL_AMOUNT = 35;

  const HARVEST = {
    range: 38,
    durationSec: 0.44,
    fireRatio: 0.50,
    treeHits: 5,
    treeYield: { wood: 2 },
    stoneHits: 6,
    stoneYield: { stone: 2 },
    richOreHits: 8,
    richOreYield: { stone: 2, iron: 3 }
  };

  // Max distance (px) from player feet to a placement point: "hand reach"
  const BUILD_REACH = 64;
  // Max distance (px) from player to a crafting station (workbench / campfire)
  const STATION_RADIUS = 90;
  // 靠近 NPC 才能用 E 抽卡的距离（比站点更近，避免隔老远就弹面板）
  const NPC_TALK_RADIUS = 40;

  /**
   * 站桩类建筑（工作台 / 铁砧 / 火盆）的「下方贴边」允许量。
   * 玩家从这些建筑的下方接近时，纵向阻挡半径从 radius 收到 bottomGap，
   * 于是可以再往上走 (radius - bottomGap) 像素。围墙与箭塔保持原样（bottomGap = 0）。
   */
  const BUILDING_BOTTOM_GAP = 5;

  const BUILDINGS = {
    workbench: {
      kind: "workbench",
      name: "工匠工作台",
      hotkey: "1",
      cost: { wood: 4, stone: 2 },
      maxHp: 150,
      radius: 16,
      solid: true,
      bottomGap: BUILDING_BOTTOM_GAP
    },
    anvil: {
      kind: "anvil",
      name: "铁砧",
      hotkey: "5",
      cost: { wood: 5, stone: 3, iron: 2 },
      maxHp: 120,
      radius: 16,
      solid: true,
      bottomGap: BUILDING_BOTTOM_GAP
    },
    wall: {
      kind: "wall",
      name: "防御围墙",
      hotkey: "2",
      cost: { wood: 3, stone: 2 },
      maxHp: 120,
      radius: 15,
      solid: true
    },
    turret: {
      kind: "turret",
      name: "自动箭塔",
      hotkey: "3",
      cost: { wood: 5, stone: 4, iron: 3 },
      maxHp: 90,
      radius: 13,
      solid: true,
      range: 215,
      damage: 20,
      cooldown: 2.6,
      projSpeed: 380,
      projCell: 2
    },
    brazier: {
      kind: "brazier",
      name: "供暖火盆",
      hotkey: "4",
      cost: { wood: 4, stone: 3 },
      maxHp: 80,
      radius: 13,
      solid: true,
      lightBonus: 75,
      bottomGap: BUILDING_BOTTOM_GAP
    }
  };

  /**
   * Unified crafting recipes shown in the [E] crafting panel.
   * station: null = by hand anywhere, "workbench" = near a built workbench, "campfire" = near the campfire.
   * type: "placeable" -> crafted into carried items, then placed by the player within BUILD_REACH.
   */
  const RECIPES = [
    { id: "workbench", type: "placeable", category: "build", name: "工匠工作台", station: null, cost: { wood: 4, stone: 2 }, desc: "制作武器与设施的前置工作站" },
    { id: "anvil", type: "placeable", category: "build", name: "铁砧", station: null, cost: { wood: 5, stone: 3, iron: 2 }, desc: "升级武器 · 造弹药 · 修大刀（需铁，Day 2 起可造成）" },
    { id: "wall", type: "placeable", category: "build", name: "防御围墙", station: null, cost: { wood: 3, stone: 2 }, desc: "阻挡怪物路径 · 120 HP" },
    { id: "brazier", type: "placeable", category: "build", name: "供暖火盆", station: null, cost: { wood: 4, stone: 3 }, desc: "周围撑起 +75px 驱雾暖光圈" },
    { id: "turret", type: "placeable", category: "build", name: "自动箭塔", station: "workbench", cost: { wood: 5, stone: 4, iron: 3 }, desc: "自动索敌高伤慢射 · 伤害 20" },
    { id: "broad_blade", type: "weapon", category: "weapon", name: "Lv.1 铁血大刀", station: "workbench", cost: { wood: 2, stone: 1 }, desc: "扇形近战挥砍 · 伤害 25 · 耐久 45" },
    { id: "crossbow", type: "weapon", category: "weapon", name: "Lv.2 猎魔连弩", station: "workbench", cost: { wood: 6, stone: 4, iron: 3 }, requires: "broad_blade", desc: "远程射击 · 附赠 20 枚雷光弩箭" },
    { id: "sun_cannon", type: "weapon", category: "weapon", name: "Lv.3 炎阳三连炮", station: "workbench", cost: { wood: 8, stone: 8, iron: 6 }, requires: "crossbow", desc: "三发扇形弹幕 · 附赠 18 枚炎阳火弹" },
    { id: "ammo_bolt", type: "ammo", category: "supply", name: "雷光弩箭 ×12", station: "anvil", cost: { wood: 2, stone: 1 }, requires: "crossbow", ammoKey: "bolt", amount: 12, desc: "猎魔连弩弹药" },
    { id: "ammo_ember", type: "ammo", category: "supply", name: "炎阳火弹 ×10", station: "anvil", cost: { wood: 2, stone: 2 }, requires: "sun_cannon", ammoKey: "ember_shell", amount: 10, desc: "炎阳三连炮弹药" },
    { id: "repair_blade", type: "repair", category: "supply", name: "修复铁血大刀", station: "anvil", cost: { wood: 2, stone: 1 }, desc: "耐久恢复至上限" },
    { id: "heal", type: "heal", category: "supply", name: "营火疗伤 +35", station: "campfire", cost: { wood: 2 }, desc: "在篝火旁烤火疗伤" }
  ];

  const ENEMIES = {
    slime: {
      kind: "slime",
      name: "暗夜史莱姆",
      row: 0,
      hp: 85,
      speed: 46,
      damage: 10,
      attackCd: 1.0,
      radius: 11,
      score: 15,
      goldMin: 1,
      goldMax: 2
    },
    stalker: {
      kind: "stalker",
      name: "突袭影狼",
      row: 1,
      hp: 72,
      speed: 76,
      damage: 13,
      attackCd: 0.85,
      radius: 11,
      score: 25,
      goldMin: 2,
      goldMax: 3
    },
    bat: {
      kind: "bat",
      name: "暗夜妖蝠",
      row: 3,
      hp: 58,
      speed: 56,
      damage: 8,
      attackCd: 2.2,
      attackRange: 135,
      projSpeed: 195,
      projCell: 3,
      radius: 10,
      isRanged: true,
      score: 30,
      goldMin: 2,
      goldMax: 3
    },
    boss: {
      kind: "boss",
      name: "精英夜魔首领",
      row: 2,
      hp: 560,
      speed: 40,
      damage: 24,
      attackCd: 1.15,
      rangedCd: 3.2,
      attackRange: 165,
      projSpeed: 210,
      projCell: 3,
      radius: 18,
      score: 200,
      isBoss: true,
      goldMin: 20,
      goldMax: 30
    },
    overlord: {
      kind: "overlord",
      name: "深渊夜魔领主",
      row: 2,
      hp: 1200,
      speed: 46,
      damage: 30,
      attackCd: 1.0,
      rangedCd: 2.8,
      attackRange: 190,
      projSpeed: 235,
      projCell: 3,
      radius: 22,
      score: 400,
      isBoss: true,
      ringBarrage: true,
      goldMin: 40,
      goldMax: 60
    }
  };

  const WAVES = {
    1: { slime: 7, bat: 2, stalker: 0, boss: 0 },
    2: { slime: 8, stalker: 5, bat: 3, boss: 0 },
    3: { slime: 10, stalker: 8, bat: 4, boss: 1 },
    4: { slime: 12, stalker: 10, bat: 6, boss: 0 },
    5: { slime: 12, stalker: 10, bat: 8, boss: 0, overlord: 1 }
  };

  function getWavePlan(day) {
    if (WAVES[day]) {
      return Object.assign({}, WAVES[day]);
    }
    const extra = Math.max(1, day - FINAL_DAY);
    return {
      slime: 10 + extra * 3,
      stalker: 8 + extra * 3,
      bat: 6 + extra * 2,
      boss: 1,
      overlord: extra >= 2 ? 1 : 0
    };
  }

  /**
   * Roguelike buffs / debuffs (SYS-006).
   * Effects NEVER touch raw numbers like WEAPONS.damage: they only contribute
   * percentage points / flats into one modifier object built by Engine.getBuffMods().
   * damagePct only affects the held weapon; turretPct / turretRatePct only the turrets.
   */
  const BUFFS = {
    regen: { id: "regen", kind: "buff", name: "篝火余温", desc: "每 3 秒回复 2 点生命", mods: { regenAmount: 2, regenInterval: 3 } },
    power: { id: "power", kind: "buff", name: "刃上添火", desc: "武器伤害 +15%", mods: { damagePct: 0.15 } },
    swift: { id: "swift", kind: "buff", name: "轻身步法", desc: "移动速度 +12%", mods: { speedPct: 0.12 } },
    vigor: { id: "vigor", kind: "buff", name: "夜行体魄", desc: "生命上限 +20", mods: { maxHpFlat: 20 } },
    light: { id: "light", kind: "buff", name: "旺火", desc: "安全光圈 +40px", mods: { lightFlat: 40 } },
    ammo: { id: "ammo", kind: "buff", name: "省着点打", desc: "每 5 次射击免 1 发弹药", mods: { ammoFreeEvery: 5 } },
    chop: { id: "chop", kind: "buff", name: "老木匠手", desc: "采伐速度 +20%", mods: { harvestPct: 0.2 } },
    thrift: { id: "thrift", kind: "buff", name: "精打细算", desc: "制作耗材 −20%", mods: { costPct: -0.2 } },
    turret_dmg: { id: "turret_dmg", kind: "buff", name: "塔尖淬火", desc: "箭塔伤害 +25%", mods: { turretPct: 0.25 } },
    turret_rate: { id: "turret_rate", kind: "buff", name: "连射机括", desc: "箭塔射速 +15%", mods: { turretRatePct: 0.15 } },
    slow: { id: "slow", kind: "nerf", name: "湿透的靴子", desc: "移动速度 −10%", mods: { speedPct: -0.1 } },
    bleed: { id: "bleed", kind: "nerf", name: "暗影侵体", desc: "每秒 −0.5 生命（最低留 1）", mods: { hpDrainPerSec: 0.5 } },
    hunt: { id: "hunt", kind: "nerf", name: "被盯上了", desc: "怪物移速 +10%", mods: { enemySpeedPct: 0.1 } },
    gloom: { id: "gloom", kind: "nerf", name: "阴云压顶", desc: "安全光圈 −30px", mods: { lightFlat: -30 } }
  };

  /**
   * NPC tutorial scripts (SYS-004).
   * style: "banner" = 屏幕底部大横幅（DOM 渲染）, "bubble" = NPC 头顶小气泡（Canvas 渲染）
   */
  const NPC_INTRO = {
    name: "守夜人·灰鸦",
    day1: [
      { style: "banner", text: "醒了？别乱动，火刚续上。上一个倒在这儿的人，柴都还没来得及劈。" },
      { style: "bubble", text: "趁天还亮，把眼前的木头和石头收一收。" },
      { style: "banner", text: "这片林子一落黑就不讲道理。围墙能替你挡挡史莱姆，真撞上夜里的大家伙，光靠木板可不够看。" },
      { style: "bubble", text: "我还有外圈要巡，这堆火……先交给你看着。" },
      { style: "banner", text: "按 E 打开背包工作台，趁早把大刀打出来。真想空手迎夜，我明天还得重新挑火种。" },
      { style: "banner", text: "往后挖到铁了就支个铁砧，靠过去按 E 或 Q，锻武器、修刀、补弹药全靠它。" }
    ],
    day1Loop: {
      victory: "哈，明明都见过真正的黎明了，怎么又回到火堆边了？行吧，老规矩，家伙自己敲。",
      overlord: "差点啊……上回离天亮就剩最后那头深渊领主了。这回把刀升满，别再功亏一篑。",
      boss: "又醒了？上回那头夜魔首领可把营地拆得够呛，这回早点架箭塔。",
      stalker: "醒得挺快。上回那头影狼冲过来的时候，你连墙都没来得及补。",
      bat: "睁眼了？上回天上那些妖蝠把你耗死了吧，尽早把连弩敲出来。",
      slime: "又睁眼了？上回居然被史莱姆糊死在火边，这回别光顾着挥刀。",
      generic: "又睁眼了？上回熬到第 {day} 夜就没扛住，这回手脚麻利点，别让火熄得太早。"
    },
    gacha: [
      { style: "banner", text: "哟，头一夜真让你扛过去了？怪不得这火今天烧得比往常稳。" },
      { style: "bubble", text: "行，那我箱底这副牌，总算没白留。" },
      { style: "banner", text: "熬不过第一夜的人，给了也是糟蹋。走近按 E 找我翻牌，杀怪掉的金币放我这儿能换点旧货——摸出神兵还是晦气，看你命硬不硬了。" }
    ],
    day5Bark: "第五夜了……林子深处那个东西醒了。这次别死在我前头。"
  };

  /**
   * 抽卡（SYS-005）。三张盖牌选一张，花金币立刻生效。
   * 权重、保底、池子都在这里改，内核只负责按种子随机与结算。
   */
  const GACHA = {
    cost: 2,
    cards: 3,
    pity: 5, // 连续 4 张没出增益 → 第 5 张强制增益
    weights: [
      { kind: "buff", weight: 50 },
      { kind: "supply", weight: 25 },
      { kind: "weapon", weight: 10 },
      { kind: "nerf", weight: 15 }
    ],
    supplies: [
      { id: "supply_wood", label: "木材 ×20", resource: "wood", amount: 20 },
      { id: "supply_stone", label: "石块 ×12", resource: "stone", amount: 12 },
      { id: "supply_iron", label: "铁矿 ×6", resource: "iron", amount: 6 },
      { id: "supply_bolt", label: "雷光弩箭 ×12", ammoKey: "bolt", amount: 12 },
      { id: "supply_ember", label: "炎阳火弹 ×10", ammoKey: "ember_shell", amount: 10 }
    ],
    weapons: ["broad_blade", "crossbow", "sun_cannon"],
    weaponRefundGold: 10
  };

  const ACHIEVEMENTS = {
    first_harvest: { id: "first_harvest", title: "林间初伐", desc: "首次砍伐树木或开采矿石获取建材" },
    first_build: { id: "first_build", title: "营地雏形", desc: "在安全区内建起第一座防御建筑" },
    night_1: { id: "night_1", title: "第一夜幸存者", desc: "守住第 1 夜的暗夜怪物进攻" },
    fire_workshop: { id: "fire_workshop", title: "火力工坊", desc: "建造自动箭塔或解锁 Lv.2 猎魔连弩" },
    dawn_watcher: { id: "dawn_watcher", title: "黎明守望者", desc: "守过 5 个漫长黑夜并击败深渊夜魔领主" },

    first_kill: { id: "first_kill", title: "第一滴血", desc: "第一次击倒暗夜怪物" },
    kill_50: { id: "kill_50", title: "夜行猎手", desc: "单局累计击杀 50 只怪物" },
    harvest_20: { id: "harvest_20", title: "老樵夫", desc: "单局累计采伐 20 处树木或矿脉" },
    build_10: { id: "build_10", title: "土木工程师", desc: "单局累计建起 10 座建筑" },
    upgrade_max: { id: "upgrade_max", title: "炉火纯青", desc: "把任意一把武器在铁砧上升至 Lv.3" },
    gacha_first: { id: "gacha_first", title: "赌徒的手", desc: "第一次用金币抽卡" },
    gacha_nerf_3: { id: "gacha_nerf_3", title: "命犯太岁", desc: "单局抽到 3 张减益卡还活着" },
    rich_100: { id: "rich_100", title: "富甲一方", desc: "背包里的金币一度达到 100" },
    no_hit_night: { id: "no_hit_night", title: "铁壁之夜", desc: "一整夜没让怪物碰到自己" },
    fist_kill: { id: "fist_kill", title: "拳怕少壮", desc: "空手打倒一只怪物" },
    boss_down: { id: "boss_down", title: "屠影者", desc: "正面击败精英夜魔首领" }
  };

  return {
    DAY_SCHEDULE,
    getDayConfig,
    FOG,
    CAMPFIRE_FUEL,
    PLAYER,
    WEAPONS,
    WEAPON_ORDER,
    WEAPON_MAX_LEVEL,
    WEAPON_LEVELS,
    WEAPON_UPGRADE_COSTS,
    REPAIR_COST,
    HEAL_COST,
    HEAL_AMOUNT,
    HARVEST,
    BUILD_REACH,
    STATION_RADIUS,
    NPC_TALK_RADIUS,
    FINAL_DAY,
    BUILDINGS,
    BUILDING_BOTTOM_GAP,
    RECIPES,
    ENEMIES,
    WAVES,
    getWavePlan,
    BUFFS,
    NPC_INTRO,
    GACHA,
    ACHIEVEMENTS
  };
});
