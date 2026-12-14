(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    const Rng = require("./rng.js");
    const Constants = require("./constants.js");
    module.exports = factory(Rng, Constants);
  } else {
    root.EmberCraft = root.EmberCraft || {};
    root.EmberCraft.Engine = factory(root.EmberCraft.Rng, root.EmberCraft.Constants);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Rng, Constants) {
  "use strict";

  const {
    getDayConfig,
    FOG,
    CAMPFIRE_FUEL,
    PLAYER,
    WEAPONS,
    WEAPON_ORDER,
    WEAPON_MAX_LEVEL,
    WEAPON_LEVELS,
    WEAPON_UPGRADE_COSTS,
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
    BUFFS,
    NPC_INTRO,
    GACHA,
    getWavePlan,
    ACHIEVEMENTS
  } = Constants;

  function resolveStardewFacing(dx, dy, prevDir) {
    if (dx < 0) return "west";
    if (dx > 0) return "east";
    if (dy < 0) return "north";
    if (dy > 0) return "south";
    return prevDir || "south";
  }

  function wrapAngle(a) {
    while (a <= -Math.PI) a += Math.PI * 2;
    while (a > Math.PI) a -= Math.PI * 2;
    return a;
  }

  function canAfford(inventory, cost) {
    if (!cost) return true;
    const keys = Object.keys(cost);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if ((inventory[k] || 0) < cost[k]) {
        return false;
      }
    }
    return true;
  }

  function deductResources(inventory, cost) {
    if (!canAfford(inventory, cost)) return false;
    if (!cost) return true;
    const keys = Object.keys(cost);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      inventory[k] = (inventory[k] || 0) - cost[k];
    }
    return true;
  }

  function addResources(inventory, gain) {
    if (!gain) return;
    const keys = Object.keys(gain);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      inventory[k] = (inventory[k] || 0) + gain[k];
    }
  }

  /* ==================== Roguelike buffs / modifiers (SYS-006) ==================== */

  /** 当前所有 buff / debuff 的明细（给左上角列表用） */
  function getActiveBuffDetails(state) {
    const list = state.buffs || [];
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const def = BUFFS[entry.id];
      if (!def) continue;
      out.push({
        id: entry.id,
        kind: def.kind,
        name: def.name,
        desc: def.desc,
        stacks: entry.stacks || 1
      });
    }
    out.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : (a.kind === "buff" ? -1 : 1)));
    return out;
  }

  function getBuffStacks(state, id) {
    const list = state.buffs || [];
    for (let i = 0; i < list.length; i++) {
      if (list[i].id === id) return list[i].stacks;
    }
    return 0;
  }

  /**
   * Aggregate every active buff / debuff into ONE flat modifier object.
   * Percentages are additive percentage points (never multiplicative), so the
   * stacking rule lives in exactly one place.
   */
  function getBuffMods(state) {
    const out = {
      damagePct: 0,
      speedPct: 0,
      maxHpFlat: 0,
      lightFlat: 0,
      harvestPct: 0,
      costPct: 0,
      turretPct: 0,
      turretRatePct: 0,
      enemySpeedPct: 0,
      hpDrainPerSec: 0,
      regenAmount: 0,
      regenInterval: 3,
      ammoFreeEvery: 0
    };
    const list = state.buffs || [];
    for (let i = 0; i < list.length; i++) {
      const entry = list[i];
      const def = BUFFS[entry.id];
      if (!def) continue;
      const stacks = entry.stacks || 1;
      const mods = def.mods || {};
      const keys = Object.keys(mods);
      for (let k = 0; k < keys.length; k++) {
        const key = keys[k];
        if (key === "regenInterval") {
          out.regenInterval = mods.regenInterval;
        } else if (key === "ammoFreeEvery") {
          out.ammoFreeEvery = out.ammoFreeEvery > 0
            ? Math.min(out.ammoFreeEvery, mods.ammoFreeEvery)
            : mods.ammoFreeEvery;
        } else if (out[key] !== undefined) {
          out[key] += mods[key] * stacks;
        }
      }
    }
    return out;
  }

  function addBuff(state, id, stacks) {
    const def = BUFFS[id];
    if (!def) return false;
    const amount = Math.max(1, Math.round(stacks || 1));
    let entry = null;
    for (let i = 0; i < state.buffs.length; i++) {
      if (state.buffs[i].id === id) {
        entry = state.buffs[i];
        break;
      }
    }
    if (entry) {
      entry.stacks += amount;
    } else {
      entry = { id, kind: def.kind, name: def.name, stacks: amount };
      state.buffs.push(entry);
    }
    state.events.push({
      type: "buff_gain",
      id,
      kind: def.kind,
      name: def.name,
      desc: def.desc,
      stacks: entry.stacks,
      x: state.player.x,
      y: state.player.y
    });
    return true;
  }

  function removeBuff(state, id) {
    for (let i = state.buffs.length - 1; i >= 0; i--) {
      if (state.buffs[i].id !== id) continue;
      if (state.buffs[i].stacks <= 1) state.buffs.splice(i, 1);
      else state.buffs[i].stacks -= 1;
      return true;
    }
    return false;
  }

  function clearBuffs(state) {
    state.buffs = [];
    state.buffTick = 0;
  }

  /** Per-tick buff settlement: max-HP modifier, life drain, periodic regen. */
  function applyBuffTick(state, mods, dt) {
    const p = state.player;
    const maxHp = (p.baseMaxHp || PLAYER.maxHp) + (mods.maxHpFlat || 0);
    if (p.maxHp !== maxHp) {
      p.maxHp = maxHp;
      if (p.hp > maxHp) p.hp = maxHp;
    }
    if (mods.hpDrainPerSec > 0 && p.hp > 1) {
      p.hp = Math.max(1, p.hp - mods.hpDrainPerSec * dt);
    }
    if (mods.regenAmount > 0) {
      state.buffTick += dt;
      const interval = Math.max(0.5, mods.regenInterval || 3);
      while (state.buffTick >= interval) {
        state.buffTick -= interval;
        if (p.hp < p.maxHp) {
          p.hp = Math.min(p.maxHp, p.hp + mods.regenAmount);
          state.events.push({ type: "heal", amount: mods.regenAmount, x: p.x, y: p.y });
        }
      }
    } else {
      state.buffTick = 0;
    }
  }

  function getWeaponLevel(state, weaponId) {
    const map = state.player.weaponLevels || {};
    return Math.max(1, Math.min(WEAPON_MAX_LEVEL, map[weaponId] || 1));
  }

  function getWeaponLevelSpec(weaponId, level) {
    const table = WEAPON_LEVELS[weaponId];
    if (!table || !table.length) return { damagePct: 0 };
    const idx = Math.max(0, Math.min(table.length - 1, (level || 1) - 1));
    return table[idx];
  }

  function getMaxDurability(state, weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return 0;
    const spec = getWeaponLevelSpec(weaponId, getWeaponLevel(state, weaponId));
    return spec.maxDurability !== undefined ? spec.maxDurability : (w.maxDurability || 0);
  }

  /**
   * THE single exit for weapon damage: base value (100%) × (1 + upgrade% + buff%).
   * Additive percentage points, clamped to 300% so stacking can never run away.
   */
  function getWeaponDamage(state, weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return 0;
    const mods = getBuffMods(state);
    const upgradePct = getWeaponLevelSpec(weaponId, getWeaponLevel(state, weaponId)).damagePct || 0;
    const pct = Math.min(3, Math.max(0.1, 1 + upgradePct + mods.damagePct));
    return Math.max(1, Math.round((w.damage || 0) * pct));
  }

  function getWeaponCooldown(state, weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return 0;
    const spec = getWeaponLevelSpec(weaponId, getWeaponLevel(state, weaponId));
    return Math.max(0.1, (w.cooldown || 0) * (1 + (spec.cooldownPct || 0)));
  }

  function getWeaponPellets(state, weaponId) {
    const w = WEAPONS[weaponId];
    if (!w) return 1;
    const spec = getWeaponLevelSpec(weaponId, getWeaponLevel(state, weaponId));
    return Math.max(1, (w.pellets || 1) + (spec.extraPellets || 0));
  }

  /**
   * Weapon stats at a given level (defaults to the current level), INCLUDING
   * active buffs. Used by the anvil panel to show "current → after upgrade".
   */
  function getWeaponStats(state, weaponId, levelOverride) {
    const w = WEAPONS[weaponId];
    if (!w) return null;
    const lv = Math.max(1, Math.min(WEAPON_MAX_LEVEL, levelOverride || getWeaponLevel(state, weaponId)));
    const spec = getWeaponLevelSpec(weaponId, lv);
    const mods = getBuffMods(state);
    const pct = Math.min(3, Math.max(0.1, 1 + (spec.damagePct || 0) + mods.damagePct));
    return {
      level: lv,
      pct,
      damage: Math.max(1, Math.round((w.damage || 0) * pct)),
      maxDurability: spec.maxDurability !== undefined ? spec.maxDurability : (w.maxDurability || 0),
      cooldown: Math.max(0.1, (w.cooldown || 0) * (1 + (spec.cooldownPct || 0))),
      pellets: Math.max(1, (w.pellets || 1) + (spec.extraPellets || 0))
    };
  }

  /** Live upgrade status of one weapon, for the anvil panel. */
  function getWeaponUpgradeInfo(state, weaponId) {
    const w = WEAPONS[weaponId];
    if (!w || weaponId === "unarmed") return null;
    const owned = state.player.unlockedWeapons.indexOf(weaponId) >= 0;
    const level = getWeaponLevel(state, weaponId);
    const maxed = level >= WEAPON_MAX_LEVEL;
    const nextLevel = level + 1;
    const cost = maxed ? null : (WEAPON_UPGRADE_COSTS[nextLevel] || null);
    const info = {
      weaponId,
      name: w.name,
      level,
      maxLevel: WEAPON_MAX_LEVEL,
      nextLevel,
      maxed,
      cost,
      owned,
      canUpgrade: false,
      reason: null,
      label: ""
    };
    if (!owned) {
      info.reason = "not_owned";
      info.label = "未解锁";
      return info;
    }
    if (maxed) {
      info.reason = "maxed";
      info.label = "已满级";
      return info;
    }
    if (!isNearAnvil(state)) {
      info.reason = "no_station";
      info.label = "需靠近铁砧";
      return info;
    }
    if (!canAfford(state.inventory, cost)) {
      info.reason = "no_resources";
      info.label = "材料不足";
      return info;
    }
    info.canUpgrade = true;
    info.label = `升级 Lv.${nextLevel}`;
    return info;
  }

  function upgradeWeaponLevel(state, weaponId) {
    const info = getWeaponUpgradeInfo(state, weaponId);
    if (!info) return { ok: false, reason: "invalid" };
    if (!info.canUpgrade) {
      emitError(state, info.reason || "invalid", info.label);
      return { ok: false, reason: info.reason, label: info.label };
    }
    const p = state.player;
    deductResources(state.inventory, info.cost);
    if (!p.weaponLevels) p.weaponLevels = {};
    p.weaponLevels[weaponId] = info.nextLevel;
    if (info.nextLevel >= WEAPON_MAX_LEVEL) unlockAchievement(state, "upgrade_max");
    const w = WEAPONS[weaponId];
    if (w.consumeType === "durability") {
      p.durability[weaponId] = getMaxDurability(state, weaponId);
    }
    state.events.push({
      type: "weapon_upgrade",
      weaponId,
      level: info.nextLevel,
      name: w.name,
      x: p.x,
      y: p.y
    });
    return { ok: true, level: info.nextLevel };
  }

  /** Turrets do NOT inherit weapon buffs; they read their own turret channels. */
  function getTurretStats(state) {
    const spec = BUILDINGS.turret;
    const mods = getBuffMods(state);
    const dmgPct = Math.min(3, Math.max(0.1, 1 + mods.turretPct));
    const ratePct = Math.min(3, Math.max(0.2, 1 + mods.turretRatePct));
    return {
      damage: Math.max(1, Math.round(spec.damage * dmgPct)),
      cooldown: spec.cooldown / ratePct,
      range: spec.range,
      projSpeed: spec.projSpeed,
      projCell: spec.projCell
    };
  }

  /** Recipe costs after the "精打细算" style modifiers (rounded up, never negative). */
  function getEffectiveCost(state, cost) {
    const mods = getBuffMods(state);
    const pct = Math.max(-0.9, Math.min(0.9, mods.costPct || 0));
    const out = {};
    const keys = Object.keys(cost || {});
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      out[k] = Math.max(0, Math.ceil(cost[k] * (1 + pct) - 1e-9));
    }
    return out;
  }

  /** 站在史莱姆粘液上 → 移速 ×0.6（取最强的那摊） */
  function getHazardSlow(state) {
    const p = state.player;
    let slow = 1;
    for (let i = 0; i < state.hazards.length; i++) {
      const h = state.hazards[i];
      if (h.kind !== "goo") continue;
      if (Math.hypot(p.x - h.x, p.y - h.y) <= h.radius) slow = Math.min(slow, 0.6);
    }
    return slow;
  }

  function isNextShotFree(state, player) {
    const mods = getBuffMods(state);
    const every = mods.ammoFreeEvery || 0;
    return every > 0 && ((player.shotCount || 0) + 1) % every === 0;
  }

  function getCampfireTier(state) {
    const cf = state.campfire;
    const fuel = cf && typeof cf.fuel === "number" ? cf.fuel : CAMPFIRE_FUEL.start;
    if (fuel >= CAMPFIRE_FUEL.highThreshold) return "high";
    if (fuel >= CAMPFIRE_FUEL.lowThreshold) return "mid";
    return "low";
  }

  function getCampfireRadius(state) {
    const dayCfg = getDayConfig(state.day);
    let mult = 1.0;
    if (state.phase === "night") mult = FOG.nightShrink;
    else if (state.phase === "dusk") mult = FOG.duskShrink;
    const tier = getCampfireTier(state);
    const fuelMult = tier === "high"
      ? 1.0
      : (tier === "mid" ? CAMPFIRE_FUEL.midRadiusMult : CAMPFIRE_FUEL.lowRadiusMult);
    const mods = getBuffMods(state);
    return Math.max(60, Math.round(dayCfg.fogRadius * mult * fuelMult + (mods.lightFlat || 0)));
  }

  function stokeCampfire(state) {
    const cf = state.campfire;
    const p = state.player;
    const dist = Math.hypot(p.x - cf.x, p.y - cf.y);
    if (dist > CAMPFIRE_FUEL.interactRadius) {
      return { ok: false, reason: "too_far" };
    }
    const maxFuel = cf.maxFuel || CAMPFIRE_FUEL.max;
    if (cf.fuel >= maxFuel - 1) {
      return { ok: false, reason: "full" };
    }
    if ((state.inventory.wood || 0) < CAMPFIRE_FUEL.woodCost) {
      state.events.push({ type: "error", code: "no_wood", message: "木材不足，无法添柴", x: cf.x, y: cf.y - 24 });
      return { ok: false, reason: "no_wood" };
    }
    state.inventory.wood -= CAMPFIRE_FUEL.woodCost;
    cf.fuel = Math.min(maxFuel, (cf.fuel || 0) + CAMPFIRE_FUEL.woodGain);
    state.events.push({
      type: "floating_text",
      text: `添柴 +${CAMPFIRE_FUEL.woodGain} 燃料`,
      x: cf.x,
      y: cf.y - 26,
      color: "#fb923c"
    });
    state.events.push({ type: "stoke_campfire", fuel: cf.fuel });
    return { ok: true, fuel: cf.fuel };
  }

  function getSafeZones(state) {
    const zones = [
      { x: state.campfire.x, y: state.campfire.y, r: getCampfireRadius(state), kind: "campfire" }
    ];
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.kind === "brazier" && b.hp > 0) {
        zones.push({ x: b.x, y: b.y, r: b.lightBonus || FOG.brazierRadius, kind: "brazier" });
      }
    }
    return zones;
  }

  function isInsideSafeZone(state, x, y, margin) {
    const m = margin || 0;
    const zones = getSafeZones(state);
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const r = Math.max(4, z.r - m);
      const dx = x - z.x;
      const dy = y - z.y;
      if (dx * dx + dy * dy <= r * r) {
        return true;
      }
    }
    return false;
  }

  function clampToSafeZone(state, x, y) {
    const zones = getSafeZones(state);
    const pad = 6;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const r = Math.max(8, z.r - pad);
      const dx = x - z.x;
      const dy = y - z.y;
      if (dx * dx + dy * dy <= r * r) {
        return { x, y, clamped: false };
      }
    }
    // Project onto nearest safe-zone perimeter
    let best = zones[0];
    let bestOverflow = Infinity;
    for (let i = 0; i < zones.length; i++) {
      const z = zones[i];
      const r = Math.max(8, z.r - pad);
      const dist = Math.hypot(x - z.x, y - z.y);
      const overflow = dist - r;
      if (overflow < bestOverflow) {
        bestOverflow = overflow;
        best = z;
      }
    }
    const r = Math.max(8, best.r - pad);
    const dx = x - best.x;
    const dy = y - best.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = Math.max(18, Math.min(state.worldSize - 18, best.x + (dx / dist) * r));
    const ny = Math.max(18, Math.min(state.worldSize - 18, best.y + (dy / dist) * r));
    return { x: nx, y: ny, clamped: true };
  }

  function cloneNodes(sceneNodes) {
    const list = [];
    for (let i = 0; i < sceneNodes.length; i++) {
      const n = sceneNodes[i];
      let hp = HARVEST.treeHits;
      let yieldRes = HARVEST.treeYield;
      if (n.kind === "stone") {
        hp = HARVEST.stoneHits;
        yieldRes = HARVEST.stoneYield;
      } else if (n.kind === "rich_ore") {
        hp = HARVEST.richOreHits;
        yieldRes = HARVEST.richOreYield;
      }
      list.push({
        id: n.id,
        kind: n.kind,
        unlockDay: n.unlock_day || 1,
        x: n.x,
        y: n.y,
        hp,
        maxHp: hp,
        yieldRes: Object.assign({}, yieldRes),
        hitFlash: 0,
        shake: 0
      });
    }
    return list;
  }

  function createGameState(sceneData, rigData, options) {
    const opts = options || {};
    const seed = opts.seed !== undefined ? opts.seed : (sceneData.seed || 20261209);
    const rng = Rng.createRng(seed);
    const campfire = sceneData.campfire || { x: 480, y: 480 };
    const day1 = getDayConfig(1);

    return {
      schemaVersion: 3,
      seed,
      _rng: rng,
      worldSize: sceneData.world_size || 960,
      status: opts.startPlaying ? "playing" : "title",
      endless: false,
      timeSec: 0,
      day: 1,
      phase: "day",
      phaseTimer: day1.day,
      phaseDuration: day1.day,
      campfire: { x: campfire.x, y: campfire.y, fuel: CAMPFIRE_FUEL.start, maxFuel: CAMPFIRE_FUEL.max },
      player: {
        x: campfire.x + 28,
        y: campfire.y + 12,
        vx: 0,
        vy: 0,
        facing: "south",
        aimAngle: 0.08,
        radius: PLAYER.radius,
        hp: PLAYER.maxHp,
        maxHp: PLAYER.maxHp,
        hurtTimer: 0,
        moving: false,
        walkTime: 0,
        cooldown: 0,
        baseMaxHp: PLAYER.maxHp,
        shotCount: 0,
        equipped: null,
        unlockedWeapons: [],
        weaponLevels: {},
        durability: {
          broad_blade: 0
        },
        ammo: {
          bolt: 0,
          ember_shell: 0
        },
        items: {
          workbench: 0,
          wall: 0,
          turret: 0,
          brazier: 0
        },
        action: null
      },
      inventory: {
        wood: opts.startWood !== undefined ? opts.startWood : 4,
        stone: opts.startStone !== undefined ? opts.startStone : 2,
        iron: opts.startIron !== undefined ? opts.startIron : 0,
        gold: opts.startGold !== undefined ? opts.startGold : 0
      },
      nodes: cloneNodes(sceneData.nodes || []),
      buildings: [],
      enemies: [],
      projectiles: [],
      drops: [],
      events: [],
      achievements: [],
      waveQueue: [],
      waveSpawnTimer: 0,
      waveSpawnInterval: 1.0,
      waveInitialized: false,
      nextEntityId: 1,
      fogToastCd: 0,
      unarmedHintCd: 0,
      buffs: [],
      buffTick: 0,
      attackBlocked: false,
      npc: {
        name: NPC_INTRO.name,
        x: campfire.x - 56,
        y: campfire.y + 46,
        visible: false,
        leaving: false,
        fade: 0,
        introDone: false,
        gachaTalkDone: false,
        day5BarkDone: false,
        talkedDay3: false
      },
      chronicle: opts.chronicle || null,
      lastKiller: null,
      dialogue: { active: false, id: null, index: 0, lines: [] },
      gacha: { pity: 0, pending: null, nerfs: 0 },
      hazards: [],
      nightDamageTaken: false,
      stats: {
        kills: 0,
        harvested: 0,
        built: 0,
        daysCleared: 0,
        damageDealt: 0
      },
      rigMeta: rigData ? { frameWidth: rigData.frame_width, frameHeight: rigData.frame_height } : null
    };
  }

  function unlockAchievement(state, id) {
    if (!ACHIEVEMENTS[id]) return;
    if (state.achievements.indexOf(id) >= 0) return;
    state.achievements.push(id);
    state.events.push({
      type: "achievement",
      id,
      title: ACHIEVEMENTS[id].title,
      desc: ACHIEVEMENTS[id].desc
    });
  }

  function emitError(state, code, message, x, y) {
    state.events.push({
      type: "error",
      code,
      message,
      x: x !== undefined ? x : state.player.x,
      y: y !== undefined ? y : state.player.y
    });
  }

  /**
   * Single place where an enemy death is settled: kill stat, kill event and the
   * gold drop (gold is a pure consumable resource, never a held item).
   */
  function awardKill(state, enemy) {
    state.stats.kills += 1;
    state.events.push({
      type: "enemy_kill",
      kind: enemy.kind,
      isBoss: enemy.isBoss,
      x: enemy.x,
      y: enemy.y
    });
    // 成就钩子：首杀 / 空手击杀 / 屠影者（数量类在 step 里统一结算）
    unlockAchievement(state, "first_kill");
    if (state.player.equipped === null) unlockAchievement(state, "fist_kill");
    if (enemy.isBoss) unlockAchievement(state, "boss_down");
    // 史莱姆死亡留一摊减速粘液（3 秒）
    if (enemy.kind === "slime") {
      state.hazards.push({ id: "hz_" + state.nextEntityId++, kind: "goo", x: enemy.x, y: enemy.y, radius: 26, ttl: 3, maxTtl: 3 });
    }
    const spec = ENEMIES[enemy.kind];
    if (!spec) return;
    const min = spec.goldMin || 0;
    const max = spec.goldMax !== undefined ? spec.goldMax : min;
    if (max <= 0 && min <= 0) return;
    const amount = max > min ? state._rng.int(min, max) : min;
    if (amount <= 0) return;
    const ang = state._rng.range(0, Math.PI * 2);
    state.drops.push({
      id: `drop_${state.nextEntityId++}`,
      resource: "gold",
      amount,
      x: enemy.x + Math.cos(ang) * 10,
      y: enemy.y + Math.sin(ang) * 10,
      age: 0
    });
  }

  /* ==================== NPC dialogue (SYS-004) ==================== */

  function getNpcScript(scriptId, state) {
    const script = NPC_INTRO[scriptId];
    if (!script || !script.length) return null;
    const lines = script.map((line) => ({ style: line.style, text: line.text }));
    if (scriptId === "day1" && state && state.chronicle && state.chronicle.runs > 0 && NPC_INTRO.day1Loop) {
      const ch = state.chronicle;
      let opener = null;
      if (ch.lastOutcome === "victory") {
        opener = NPC_INTRO.day1Loop.victory;
      } else if (ch.lastKiller && NPC_INTRO.day1Loop[ch.lastKiller]) {
        opener = NPC_INTRO.day1Loop[ch.lastKiller];
      } else if (NPC_INTRO.day1Loop.generic) {
        opener = NPC_INTRO.day1Loop.generic.replace("{day}", String(ch.lastDeathDay || 1));
      }
      if (opener) lines[0].text = opener;
    }
    return lines;
  }

  function isDialogueActive(state) {
    return Boolean(state.dialogue && state.dialogue.active);
  }

  function getDialogueLine(state) {
    if (!isDialogueActive(state)) return null;
    const d = state.dialogue;
    return d.lines[d.index] || null;
  }

  function startDialogue(state, scriptId) {
    const lines = getNpcScript(scriptId, state);
    if (!lines) return false;
    state.dialogue = { active: true, id: scriptId, index: 0, lines };
    state.npc.visible = true;
    state.npc.leaving = false;
    state.npc.fade = 1;
    state.events.push({ type: "dialogue_start", scriptId, name: state.npc.name });
    return true;
  }

  function endDialogue(state) {
    if (!state.dialogue || !state.dialogue.active) return false;
    const scriptId = state.dialogue.id;
    state.dialogue.active = false;
    if (scriptId === "gacha") {
      // 第三天这位不走了：留在营地当抽卡台
      state.npc.visible = true;
      state.npc.leaving = false;
      state.npc.fade = 1;
      state.npc.gachaUnlocked = true;
    } else {
      state.npc.leaving = true;
      state.npc.fade = 1;
    }
    state.events.push({ type: "dialogue_end", scriptId });
    return true;
  }

  // Advance one line; returns true when a line was consumed (or the talk ended)
  function dialogueNext(state) {
    if (!isDialogueActive(state)) return false;
    const d = state.dialogue;
    d.index += 1;
    if (d.index >= d.lines.length) {
      endDialogue(state);
      return true;
    }
    state.events.push({ type: "dialogue_line", index: d.index });
    return true;
  }

  // Hold-C skip: ends the whole script at once
  function skipDialogue(state) {
    if (!isDialogueActive(state)) return false;
    return endDialogue(state);
  }

  /* ==================== Gacha (SYS-005) ==================== */

  /** NPC 交互半径：走近才能右键抽卡 */
  function isNearNpc(state) {
    if (!state.npc || !state.npc.visible) return false;
    const p = state.player;
    return Math.hypot(p.x - state.npc.x, p.y - state.npc.y) <= NPC_TALK_RADIUS;
  }

  function getGachaStatus(state) {
    const unlocked = Boolean(state.npc && state.npc.gachaUnlocked);
    const gold = state.inventory.gold || 0;
    const busy = Boolean(state.gacha.pending);
    return {
      unlocked,
      gold,
      cost: GACHA.cost,
      canDraw: unlocked && !busy && gold >= GACHA.cost,
      reason: !unlocked ? "locked" : (busy ? "busy" : (gold < GACHA.cost ? "no_gold" : null))
    };
  }

  function rollGachaKind(state) {
    let total = 0;
    for (let i = 0; i < GACHA.weights.length; i++) total += GACHA.weights[i].weight;
    let r = state._rng.next() * total;
    for (let i = 0; i < GACHA.weights.length; i++) {
      r -= GACHA.weights[i].weight;
      if (r <= 0) return GACHA.weights[i].kind;
    }
    return "buff";
  }

  function makeBuffCard(state, kind) {
    const wantBuff = kind === "buff";
    const ids = Object.keys(BUFFS).filter((id) => (BUFFS[id].kind === "buff") === wantBuff);
    const id = ids[Math.floor(state._rng.next() * ids.length)] || ids[0];
    const def = BUFFS[id];
    return { type: kind, buffId: id, name: def.name, desc: def.desc };
  }

  function makeSupplyCard(state) {
    const list = GACHA.supplies;
    const s = list[Math.floor(state._rng.next() * list.length)] || list[0];
    return {
      type: "supply",
      supplyId: s.id,
      resource: s.resource || null,
      ammoKey: s.ammoKey || null,
      amount: s.amount,
      name: s.label,
      desc: "直接进背包"
    };
  }

  function makeWeaponCard(state) {
    const locked = GACHA.weapons.filter((id) => state.player.unlockedWeapons.indexOf(id) === -1);
    if (!locked.length) {
      const card = makeSupplyCard(state);
      card.desc = "武器已全部解锁，折算成补给";
      return card;
    }
    const id = locked[Math.floor(state._rng.next() * locked.length)] || locked[0];
    const w = WEAPONS[id];
    return { type: "weapon", weaponId: id, name: `${w.name} · 空投`, desc: "立刻解锁并装备" };
  }

  function rollGachaCard(state) {
    let kind = rollGachaKind(state);
    // 保底：连续 4 张没出增益，第 5 张强制增益
    if (state.gacha.pity >= GACHA.pity - 1) kind = "buff";
    const card = kind === "supply"
      ? makeSupplyCard(state)
      : (kind === "weapon" ? makeWeaponCard(state) : makeBuffCard(state, kind));
    state.gacha.pity = card.type === "buff" ? 0 : state.gacha.pity + 1;
    return card;
  }

  /** 发三张盖牌（内容已按种子决定，UI 先不显示） */
  function startGacha(state) {
    const st = getGachaStatus(state);
    if (!st.canDraw) {
      const msg = st.reason === "locked"
        ? "抽卡还没解锁：守过第一夜，第二天 NPC 就会带着它回来"
        : (st.reason === "no_gold" ? `金币不足（一次 ${GACHA.cost}）` : "先把这次翻开的卡处理掉");
      emitError(state, st.reason || "gacha_locked", msg);
      return { ok: false, reason: st.reason };
    }
    state.inventory.gold -= GACHA.cost;
    const cards = [];
    for (let i = 0; i < GACHA.cards; i++) cards.push(rollGachaCard(state));
    state.gacha.pending = cards;
    state.events.push({ type: "gacha_deal", count: cards.length, cost: GACHA.cost });
    return { ok: true, cards };
  }

  function applyGachaCard(state, card) {
    const p = state.player;
    if (card.type === "buff" || card.type === "nerf") {
      addBuff(state, card.buffId);
      return;
    }
    if (card.type === "supply") {
      if (card.ammoKey) {
        p.ammo[card.ammoKey] = (p.ammo[card.ammoKey] || 0) + card.amount;
      } else if (card.resource) {
        state.inventory[card.resource] = (state.inventory[card.resource] || 0) + card.amount;
      }
      return;
    }
    if (card.type === "weapon") {
      const w = WEAPONS[card.weaponId];
      if (!w) return;
      if (p.unlockedWeapons.indexOf(w.id) === -1) p.unlockedWeapons.push(w.id);
      if (!p.weaponLevels) p.weaponLevels = {};
      p.weaponLevels[w.id] = p.weaponLevels[w.id] || 1;
      if (w.consumeType === "durability") p.durability[w.id] = getMaxDurability(state, w.id);
      if (w.consumeType === "ammo") p.ammo[w.ammoKey] = (p.ammo[w.ammoKey] || 0) + (w.unlockAmmo || 16);
      selectWeapon(state, w.id);
    }
  }

  function pickGachaCard(state, index) {
    const pending = state.gacha.pending;
    if (!pending) return { ok: false, reason: "no_pending" };
    const card = pending[index];
    if (!card) return { ok: false, reason: "invalid_index" };
    applyGachaCard(state, card);
    state.gacha.pending = null;
    unlockAchievement(state, "gacha_first");
    if (card.type === "nerf") {
      state.gacha.nerfs = (state.gacha.nerfs || 0) + 1;
      if (state.gacha.nerfs >= 3) unlockAchievement(state, "gacha_nerf_3");
    }
    state.events.push({
      type: "gacha_result",
      kind: card.type,
      name: card.name,
      desc: card.desc
    });
    return { ok: true, card };
  }

  /**
   * E 键的上下文交互目标：返回最近的可交互对象（"anvil" / "workbench" / "npc"）。
   * 三个都够不着时返回 null —— UI 约定此时 E 打开背包工作台（背包固定用 B）。
   * 站点半径用 STATION_RADIUS，NPC 用 NPC_TALK_RADIUS；都够得着时取最近的。
   */
  function getInteractTarget(state) {
    const p = state.player;
    let best = null;
    let bestD = Infinity;
    const consider = (kind, x, y, radius) => {
      const d = Math.hypot(p.x - x, p.y - y);
      if (d <= radius && d < bestD) {
        bestD = d;
        best = kind;
      }
    };
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.hp <= 0) continue;
      if (b.kind === "anvil") consider("anvil", b.x, b.y, STATION_RADIUS);
      else if (b.kind === "workbench") consider("workbench", b.x, b.y, STATION_RADIUS);
    }
    if (state.npc && state.npc.visible && state.npc.gachaUnlocked) {
      consider("npc", state.npc.x, state.npc.y, NPC_TALK_RADIUS);
    }
    if (state.campfire) {
      const cf = state.campfire;
      const maxFuel = cf.maxFuel || CAMPFIRE_FUEL.max;
      if (cf.fuel < maxFuel - 1 && (state.inventory.wood || 0) >= CAMPFIRE_FUEL.woodCost) {
        consider("campfire", cf.x, cf.y, CAMPFIRE_FUEL.interactRadius);
      }
    }
    return best;
  }

  function getWorkbenches(state) {
    const list = [];
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.kind === "workbench" && b.hp > 0) list.push(b);
    }
    return list;
  }

  function isNearWorkbench(state) {
    const p = state.player;
    const benches = getWorkbenches(state);
    for (let i = 0; i < benches.length; i++) {
      if (Math.hypot(p.x - benches[i].x, p.y - benches[i].y) <= STATION_RADIUS) return true;
    }
    return false;
  }

  function getAnvils(state) {
    const list = [];
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.kind === "anvil" && b.hp > 0) list.push(b);
    }
    return list;
  }

  function isNearAnvil(state) {
    const p = state.player;
    const anvils = getAnvils(state);
    for (let i = 0; i < anvils.length; i++) {
      if (Math.hypot(p.x - anvils[i].x, p.y - anvils[i].y) <= STATION_RADIUS) return true;
    }
    return false;
  }

  function isNearCampfire(state) {
    const p = state.player;
    return Math.hypot(p.x - state.campfire.x, p.y - state.campfire.y) <= STATION_RADIUS;
  }

  // Kept for HUD/back-compat: near campfire OR any built workbench
  function isNearCampOrWorkbench(state) {
    return isNearCampfire(state) || isNearWorkbench(state);
  }

  function getNextWeaponUpgrade(state) {
    for (let i = 0; i < WEAPON_ORDER.length; i++) {
      const wid = WEAPON_ORDER[i];
      if (state.player.unlockedWeapons.indexOf(wid) === -1) {
        return WEAPONS[wid];
      }
    }
    return null;
  }

  function selectWeapon(state, weaponId) {
    const p = state.player;
    if (p.unlockedWeapons.indexOf(weaponId) === -1) return false;
    if (p.equipped === weaponId) return true;
    p.equipped = weaponId;
    p.action = null;
    state.events.push({ type: "weapon_switch", weaponId });
    return true;
  }

  function cycleWeapon(state, delta) {
    const unlocked = state.player.unlockedWeapons;
    if (unlocked.length <= 1) return state.player.equipped;
    const curIdx = Math.max(0, unlocked.indexOf(state.player.equipped));
    const stepDir = delta < 0 ? -1 : 1;
    const nextIdx = (curIdx + stepDir + unlocked.length) % unlocked.length;
    selectWeapon(state, unlocked[nextIdx]);
    return state.player.equipped;
  }

  function getRecipe(id) {
    for (let i = 0; i < RECIPES.length; i++) {
      if (RECIPES[i].id === id) return RECIPES[i];
    }
    return null;
  }

  function costLabel(cost) {
    const parts = [];
    if (cost.wood) parts.push(`${cost.wood}木`);
    if (cost.stone) parts.push(`${cost.stone}石`);
    if (cost.iron) parts.push(`${cost.iron}铁`);
    return parts.join(" ");
  }

  /**
   * Live status of a recipe for the [E] crafting panel.
   * Returns { recipe, canCraft, reason, label, owned }.
   */
  function getRecipeStatus(state, id) {
    const r = getRecipe(id);
    if (!r) return { recipe: null, canCraft: false, reason: "invalid", label: "未知配方" };
    const p = state.player;
    const owned = r.type === "placeable" ? (p.items[r.id] || 0) : 0;
    const res = (reason, label) => ({ recipe: r, canCraft: reason === null, reason, label, owned });

    if (r.type === "weapon" && p.unlockedWeapons.indexOf(r.id) >= 0) {
      return res("owned", "已拥有");
    }
    if (r.requires && p.unlockedWeapons.indexOf(r.requires) === -1) {
      const reqName = WEAPONS[r.requires] ? WEAPONS[r.requires].name : r.requires;
      return res("locked", `需先制作${reqName}`);
    }
    if (r.type === "repair" && p.unlockedWeapons.indexOf("broad_blade") === -1) {
      return res("locked", "需先打造铁血大刀");
    }
    if (r.type === "repair" && (p.durability.broad_blade || 0) >= getMaxDurability(state, "broad_blade")) {
      return res("full", "大刀耐久已满");
    }
    if (r.type === "heal" && p.hp >= p.maxHp) {
      return res("full", "生命值已满");
    }
    if (r.station === "workbench" && !isNearWorkbench(state)) {
      return res("no_station", getWorkbenches(state).length ? "需靠近工作台" : "需先制作并放置工作台");
    }
    if (r.station === "anvil" && !isNearAnvil(state)) {
      return res("no_station", getAnvils(state).length ? "需靠近铁砧" : "需先制作并放置铁砧");
    }
    if (r.station === "campfire" && !isNearCampfire(state)) {
      return res("no_station", "需靠近篝火");
    }
    const effectiveCost = getEffectiveCost(state, r.cost);
    if (!canAfford(state.inventory, effectiveCost)) {
      return res("no_resources", `材料不足（${costLabel(effectiveCost)}）`);
    }
    return res(null, "可制作");
  }

  function craftRecipe(state, id) {
    const status = getRecipeStatus(state, id);
    if (!status.canCraft) {
      emitError(state, status.reason || "invalid", status.label);
      return { ok: false, reason: status.reason, label: status.label };
    }
    const r = status.recipe;
    const p = state.player;
    deductResources(state.inventory, getEffectiveCost(state, r.cost));

    if (r.type === "placeable") {
      p.items[r.id] = (p.items[r.id] || 0) + 1;
      state.events.push({ type: "craft", kind: "item", itemId: r.id, name: r.name, x: p.x, y: p.y });
      return { ok: true, kind: "item", itemId: r.id };
    }
    if (r.type === "weapon") {
      const w = WEAPONS[r.id];
      p.unlockedWeapons.push(w.id);
      p.equipped = w.id;
      p.action = null;
      if (!p.weaponLevels) p.weaponLevels = {};
      p.weaponLevels[w.id] = 1;
      if (w.consumeType === "durability") {
        p.durability[w.id] = getMaxDurability(state, w.id);
      }
      if (w.consumeType === "ammo") {
        p.ammo[w.ammoKey] = (p.ammo[w.ammoKey] || 0) + (w.unlockAmmo || 16);
      }
      if (w.id === "crossbow") unlockAchievement(state, "fire_workshop");
      state.events.push({ type: "upgrade", weaponId: w.id, name: w.name, x: p.x, y: p.y });
      return { ok: true, kind: "weapon", weaponId: w.id };
    }
    if (r.type === "ammo") {
      p.ammo[r.ammoKey] = (p.ammo[r.ammoKey] || 0) + r.amount;
      state.events.push({ type: "craft", kind: "ammo", ammoKey: r.ammoKey, amount: r.amount, x: p.x, y: p.y });
      return { ok: true, kind: "ammo", amount: r.amount };
    }
    if (r.type === "repair") {
      p.durability.broad_blade = getMaxDurability(state, "broad_blade");
      state.events.push({ type: "craft", kind: "repair", weaponId: "broad_blade", x: p.x, y: p.y });
      return { ok: true, kind: "repair" };
    }
    if (r.type === "heal") {
      p.hp = Math.min(p.maxHp, p.hp + HEAL_AMOUNT);
      state.events.push({ type: "craft", kind: "heal", amount: HEAL_AMOUNT, x: p.x, y: p.y });
      return { ok: true, kind: "heal" };
    }
    return { ok: false, reason: "invalid" };
  }

  // Back-compat helper: craft the next weapon tier via the recipe system
  function upgradeWeapon(state) {
    const nextW = getNextWeaponUpgrade(state);
    if (!nextW) {
      emitError(state, "max_tier", "武器已升至最高级");
      return { ok: false, reason: "max_tier" };
    }
    return craftRecipe(state, nextW.id);
  }

  function canPlaceBuilding(state, kind, wx, wy) {
    const spec = BUILDINGS[kind];
    if (!spec) return { ok: false, reason: "invalid_kind", label: "未知建筑" };
    if ((state.player.items[kind] || 0) <= 0) {
      return { ok: false, reason: "no_item", label: "背包暂无 · 请按 E 制作" };
    }
    if (Math.hypot(wx - state.player.x, wy - state.player.y) > BUILD_REACH) {
      return { ok: false, reason: "out_of_reach", label: "手不够长 · 请走近些" };
    }
    if (wx < 24 || wx > state.worldSize - 24 || wy < 24 || wy > state.worldSize - 24) {
      return { ok: false, reason: "out_of_world", label: "超出地图边界" };
    }
    if (!isInsideSafeZone(state, wx, wy, 10)) {
      return { ok: false, reason: "in_fog", label: "不可在黑夜迷雾内建造" };
    }
    if (Math.hypot(wx - state.campfire.x, wy - state.campfire.y) < 34) {
      return { ok: false, reason: "campfire_keepout", label: "距离中央篝火过近" };
    }
    if (Math.hypot(wx - state.player.x, wy - state.player.y) < 20) {
      return { ok: false, reason: "player_overlap", label: "不能压在主角脚下" };
    }
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.hp > 0 && Math.hypot(wx - b.x, wy - b.y) < 26) {
        return { ok: false, reason: "building_overlap", label: "与已有建筑重叠" };
      }
    }
    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.hp > 0 && Math.hypot(wx - n.x, wy - n.y) < 24) {
        return { ok: false, reason: "node_overlap", label: "请先清理此处树木/矿石" };
      }
    }
    return { ok: true, reason: null, label: "" };
  }

  function placeBuilding(state, kind, wx, wy) {
    const check = canPlaceBuilding(state, kind, wx, wy);
    if (!check.ok) {
      emitError(state, check.reason, check.label, wx, wy);
      return check;
    }
    const spec = BUILDINGS[kind];
    state.player.items[kind] -= 1;
    const id = `bld_${state.nextEntityId++}`;
    const bld = {
      id,
      kind,
      name: spec.name,
      x: Math.round(wx),
      y: Math.round(wy),
      hp: spec.maxHp,
      maxHp: spec.maxHp,
      radius: spec.radius,
      solid: spec.solid,
      bottomGap: spec.bottomGap || 0,
      cooldown: 0,
      lightBonus: spec.lightBonus || 0,
      hitFlash: 0
    };
    state.buildings.push(bld);
    state.stats.built += 1;
    unlockAchievement(state, "first_build");
    if (kind === "turret") {
      unlockAchievement(state, "fire_workshop");
    }
    state.events.push({ type: "build", kind, name: spec.name, id, x: bld.x, y: bld.y });
    return { ok: true, building: bld };
  }

  function beginNightPhase(state) {
    state.nightDamageTaken = false;
    const dayCfg = getDayConfig(state.day);
    state.phase = "night";
    state.phaseTimer = dayCfg.night;
    state.phaseDuration = dayCfg.night;
    const plan = getWavePlan(state.day);
    const queue = [];
    for (let i = 0; i < (plan.slime || 0); i++) queue.push("slime");
    for (let i = 0; i < (plan.stalker || 0); i++) queue.push("stalker");
    for (let i = 0; i < (plan.bat || 0); i++) queue.push("bat");
    for (let i = 0; i < (plan.boss || 0); i++) queue.push("boss");
    for (let i = 0; i < (plan.overlord || 0); i++) queue.push("overlord");
    // Interleave slimes & stalkers deterministically, saving Boss slightly after wave start
    for (let i = queue.length - 1; i > 0; i--) {
      if (queue[i] === "boss") continue;
      const j = state._rng.int(0, i);
      if (queue[j] === "boss") continue;
      const tmp = queue[i];
      queue[i] = queue[j];
      queue[j] = tmp;
    }
    state.waveQueue = queue;
    const total = Math.max(1, queue.length);
    state.waveSpawnInterval = Math.max(0.45, (dayCfg.night * 0.58) / total);
    state.waveSpawnTimer = 0.35;
    state.waveInitialized = true;
    state.events.push({ type: "phase_change", day: state.day, phase: "night", totalEnemies: queue.length });
  }

  function skipToNight(state) {
    if (state.status !== "playing") return false;
    if (state.phase === "night") return false;
    beginNightPhase(state);
    return true;
  }

  function continueEndless(state) {
    if (state.status !== "victory") return false;
    state.status = "playing";
    state.endless = true;
    state.day += 1;
    const cfg = getDayConfig(state.day);
    state.phase = "day";
    state.phaseTimer = cfg.day;
    state.phaseDuration = cfg.day;
    state.waveInitialized = false;
    state.waveQueue = [];
    state.events.push({ type: "dawn", day: state.day, endless: true });
    return true;
  }

  /** 在指定坐标造一只怪（Boss 召唤 / 波次生成共用） */
  function createEnemy(state, kind, ex, ey) {
    const spec = ENEMIES[kind] || ENEMIES.slime;
    const e = {
      id: `mob_${state.nextEntityId++}`,
      kind,
      name: spec.name,
      row: spec.row,
      x: ex,
      y: ey,
      vx: 0,
      vy: 0,
      hp: spec.hp,
      maxHp: spec.hp,
      speed: spec.speed,
      damage: spec.damage,
      attackCd: spec.attackCd,
      cooldown: 0.3,
      radius: spec.radius,
      isBoss: Boolean(spec.isBoss),
      isRanged: Boolean(spec.isRanged),
      attackRange: spec.attackRange || 0,
      projSpeed: spec.projSpeed || 195,
      projCell: spec.projCell !== undefined ? spec.projCell : 3,
      rangedCd: spec.rangedCd || 0,
      rangedTimer: spec.rangedCd ? spec.rangedCd * 0.7 : 0,
      hitFlash: 0,
      knockVx: 0,
      knockVy: 0,
      // BAL-004 技能字段（按种类初始化，其余保持 0）
      contactAcc: 0,
      chargeTimer: kind === "stalker" ? state._rng.range(1.6, 3.0) : 0,
      chargeWindup: 0,
      chargeTime: 0,
      chargeAim: 0,
      stunned: 0,
      diveTimer: kind === "bat" ? state._rng.range(2.5, 4.5) : 0,
      diving: 0,
      diveAim: 0,
      meleeImmune: 0,
      summonTimer: kind === "boss" ? 6 : (kind === "overlord" ? 5 : 0)
    };
    state.enemies.push(e);
    return e;
  }

  function spawnEnemy(state, kind) {
    const angle = state._rng.range(0, Math.PI * 2);
    const campR = getCampfireRadius(state);
    const dist = campR + 30;
    const ex = Math.max(24, Math.min(state.worldSize - 24, state.campfire.x + Math.cos(angle) * dist));
    const ey = Math.max(24, Math.min(state.worldSize - 24, state.campfire.y + Math.sin(angle) * dist));
    return createEnemy(state, kind, ex, ey);
  }

  function fireEnemyProjectile(state, enemy, aimAngle, spreadOffsets) {
    const offsets = spreadOffsets || [0];
    const spd = enemy.projSpeed || 195;
    const cell = enemy.projCell !== undefined ? enemy.projCell : 3;
    const dmg = enemy.isBoss ? Math.round(enemy.damage * 0.7) : enemy.damage;
    for (let i = 0; i < offsets.length; i++) {
      const ang = aimAngle + offsets[i];
      state.projectiles.push({
        id: `prj_${state.nextEntityId++}`,
        from: "enemy",
        weaponId: enemy.kind,
        cell,
        impactCell: 1,
        damage: dmg,
        x: enemy.x + Math.cos(ang) * 10,
        y: enemy.y - 6 + Math.sin(ang) * 10,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        angle: ang,
        traveled: 0,
        maxRange: (enemy.attackRange || 140) + 55
      });
    }
    state.events.push({ type: "enemy_fire", kind: enemy.kind, x: enemy.x, y: enemy.y - 6 });
  }

  function resolveSolidCollisions(state, x, y, radius) {
    let px = x;
    let py = y;
    const colliders = [
      { x: state.campfire.x, y: state.campfire.y, r: 20, bottomGap: BUILDING_BOTTOM_GAP }
    ];
    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.hp > 0) colliders.push({ x: n.x, y: n.y, r: 13, bottomGap: BUILDING_BOTTOM_GAP });
    }
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.hp > 0 && b.solid) {
        colliders.push({ x: b.x, y: b.y, r: b.radius, bottomGap: b.bottomGap || 0 });
      }
    }
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i];
      const dx = px - c.x;
      const dy = py - c.y;

      // 站桩建筑（工作台 / 铁砧 / 火盆）：玩家从下方接近时改用扁椭圆，
      // 纵向阻挡半径收到 bottomGap，于是能再往上贴 (r - bottomGap) 像素。
      // 上方与左右仍然是原来的圆，围墙 / 箭塔 bottomGap = 0 完全不受影响。
      if (c.bottomGap > 0 && dy > 0) {
        const ex = radius + c.r;
        const ey = radius + c.bottomGap;
        const nx = dx / ex;
        const ny = dy / ey;
        const nl = Math.hypot(nx, ny);
        if (nl > 0.0001 && nl < 1) {
          px = c.x + (nx / nl) * ex;
          py = c.y + (ny / nl) * ey;
        }
        continue;
      }

      const minD = radius + c.r;
      const d2 = dx * dx + dy * dy;
      if (d2 > 0 && d2 < minD * minD) {
        const d = Math.sqrt(d2);
        const push = minD - d;
        px += (dx / d) * push;
        py += (dy / d) * push;
      } else if (d2 === 0) {
        px += minD;
      }
    }
    return { x: px, y: py };
  }

  function findHarvestTarget(state, aimAngle) {
    const p = state.player;
    // Combat takes priority if any monster is dangerously close
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.hp > 0 && Math.hypot(e.x - p.x, e.y - p.y) <= 56) {
        return null;
      }
    }
    const aimX = Math.cos(aimAngle);
    const aimY = Math.sin(aimAngle);
    let best = null;
    let bestScore = Infinity;
    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.hp <= 0) continue;
      if (!isInsideSafeZone(state, n.x, n.y, -10)) continue;
      const dx = n.x - p.x;
      const dy = n.y - p.y;
      const d = Math.hypot(dx, dy);
      if (d > HARVEST.range) continue;
      const dot = d > 1 ? (dx * aimX + dy * aimY) / d : 1;
      if (d > 26 && dot < 0.15) continue;
      const score = d - dot * 16;
      if (score < bestScore) {
        bestScore = score;
        best = n;
      }
    }
    return best;
  }

  function startAttackOrHarvest(state, aimAngle) {
    const p = state.player;
    if (p.cooldown > 0 || p.action) return false;

    const targetNode = findHarvestTarget(state, aimAngle);
    if (targetNode) {
      const toolId = targetNode.kind === "tree" ? "axe" : "pickaxe";
      const ang = Math.atan2(targetNode.y - p.y, targetNode.x - p.x);
      p.action = {
        weaponId: toolId,
        isHarvest: true,
        targetNodeId: targetNode.id,
        aimAngle: ang,
        elapsed: 0,
        durationSec: HARVEST.durationSec / (1 + getBuffMods(state).harvestPct),
        fireRatio: HARVEST.fireRatio,
        fired: false
      };
      p.cooldown = 0.42;
      return true;
    }

    const unarmed = !p.equipped || !WEAPONS[p.equipped];
    const w = unarmed ? WEAPONS.unarmed : WEAPONS[p.equipped];
    if (unarmed) {
      if ((state.unarmedHintCd || 0) <= 0 && !state.attackBlocked) {
        state.unarmedHintCd = 6;
        state.attackBlocked = true;
        emitError(state, "unarmed_attack", "空手只能轻击 8 点 · 按 E 打开背包工作台打造铁血大刀");
      }
    } else if (w.consumeType === "durability") {
      if ((p.durability[w.id] || 0) <= 0) {
        // Held attack must not spam the toast: one message per press
        if (!state.attackBlocked) {
          state.attackBlocked = true;
          emitError(state, "out_of_durability", "铁血大刀耐久耗尽！靠近铁砧按 Q 修理");
        }
        return false;
      }
    } else if (w.consumeType === "ammo") {
      if ((p.ammo[w.ammoKey] || 0) < (w.ammoPerShot || 1) && !isNextShotFree(state, p)) {
        if (!state.attackBlocked) {
          state.attackBlocked = true;
          emitError(state, "out_of_ammo", `${w.ammoName}耗尽！靠近铁砧按 Q 补造，或滚轮切换武器`);
        }
        return false;
      }
    }

    p.action = {
      weaponId: w.id,
      isHarvest: false,
      targetNodeId: null,
      aimAngle,
      elapsed: 0,
      durationSec: w.durationSec,
      fireRatio: w.fireRatio,
      fired: false
    };
    p.cooldown = getWeaponCooldown(state, w.id);
    return true;
  }

  function executeActionImpact(state, action) {
    const p = state.player;
    if (action.isHarvest) {
      const node = state.nodes.find((n) => n.id === action.targetNodeId && n.hp > 0);
      if (!node) return;
      node.hp -= 1;
      node.hitFlash = 0.14;
      node.shake = 0.18;
      state.events.push({
        type: "harvest_hit",
        toolId: action.weaponId,
        nodeId: node.id,
        kind: node.kind,
        x: node.x,
        y: node.y,
        angle: action.aimAngle
      });
      if (node.hp <= 0) {
        state.stats.harvested += 1;
        unlockAchievement(state, "first_harvest");
        const keys = Object.keys(node.yieldRes);
        for (let i = 0; i < keys.length; i++) {
          const res = keys[i];
          const qty = node.yieldRes[res];
          const spreadA = state._rng.range(0, Math.PI * 2);
          state.drops.push({
            id: `drop_${state.nextEntityId++}`,
            resource: res,
            amount: qty,
            x: node.x + Math.cos(spreadA) * 10,
            y: node.y + Math.sin(spreadA) * 10,
            age: 0
          });
        }
        state.events.push({
          type: "harvest_break",
          kind: node.kind,
          yieldRes: Object.assign({}, node.yieldRes),
          x: node.x,
          y: node.y
        });
      }
      return;
    }

    const w = WEAPONS[action.weaponId];
    if (w.mode === "melee") {
      const weaponDamage = getWeaponDamage(state, w.id);
      let hitCount = 0;
      for (let i = state.enemies.length - 1; i >= 0; i--) {
        const e = state.enemies[i];
        if (e.hp <= 0) continue;
        if (e.meleeImmune > 0) continue; // 妖蝠俯冲拉升期间免疫近战
        const dx = e.x - p.x;
        const dy = e.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d > w.range + e.radius) continue;
        const angDiff = Math.abs(wrapAngle(Math.atan2(dy, dx) - action.aimAngle));
        if (d <= 28 || angDiff <= w.arcRad * 0.5 + 0.18) {
          hitCount += 1;
          e.hp -= weaponDamage;
          e.hitFlash = 0.15;
          state.stats.damageDealt += weaponDamage;
          const nx = d > 1 ? dx / d : Math.cos(action.aimAngle);
          const ny = d > 1 ? dy / d : Math.sin(action.aimAngle);
          e.knockVx = nx * w.knockback;
          e.knockVy = ny * w.knockback;
          state.events.push({ type: "hit", weaponId: w.id, impactCell: w.impactCell, damage: weaponDamage, x: e.x, y: e.y });
          if (e.hp <= 0) {
            awardKill(state, e);
            state.enemies.splice(i, 1);
          }
        }
      }
      let durabilityLost = 0;
      if (hitCount > 0 && w.consumeOn === "hit") {
        durabilityLost = w.costPerHit || 1;
        p.durability[w.id] = Math.max(0, (p.durability[w.id] || 0) - durabilityLost);
      }
      state.events.push({
        type: "melee_slash",
        weaponId: w.id,
        hitCount,
        durabilityLost,
        x: p.x,
        y: p.y,
        angle: action.aimAngle
      });
      return;
    }

    // Ranged / Spread fire (consumes 1 ammo per shot unless "省着点打" makes it free)
    p.shotCount = (p.shotCount || 0) + 1;
    const shotMods = getBuffMods(state);
    const freeEvery = shotMods.ammoFreeEvery || 0;
    const freeShot = freeEvery > 0 && p.shotCount % freeEvery === 0;
    if (!freeShot) {
      if ((p.ammo[w.ammoKey] || 0) < (w.ammoPerShot || 1)) {
        emitError(state, "out_of_ammo", `${w.ammoName}已耗尽！靠近铁砧按 Q 补造`);
        return;
      }
      p.ammo[w.ammoKey] -= w.ammoPerShot || 1;
    }
    const shotDamage = getWeaponDamage(state, w.id);
    const pellets = w.mode === "spread" ? getWeaponPellets(state, w.id) : 1;
    const spread = w.spreadRad || 0;
    const muzX = p.x + Math.cos(action.aimAngle) * 16;
    const muzY = p.y - 4 + Math.sin(action.aimAngle) * 16;
    for (let k = 0; k < pellets; k++) {
      const offsetIdx = pellets === 1 ? 0 : k - (pellets - 1) / 2;
      const ang = action.aimAngle + offsetIdx * spread;
      state.projectiles.push({
        id: `prj_${state.nextEntityId++}`,
        from: "player",
        weaponId: w.id,
        cell: w.projCell,
        impactCell: w.impactCell,
        damage: shotDamage,
        x: muzX,
        y: muzY,
        vx: Math.cos(ang) * w.projSpeed,
        vy: Math.sin(ang) * w.projSpeed,
        angle: ang,
        traveled: 0,
        maxRange: w.projRange
      });
    }
    state.events.push({
      type: "ranged_fire",
      weaponId: w.id,
      ammoKey: w.ammoKey,
      x: muzX,
      y: muzY,
      angle: action.aimAngle
    });
  }

  /** 计数类成就的统一结算口：每次 step 末尾跑一次，便宜且不会漏 */
  function checkMilestoneAchievements(state) {
    const s = state.stats;
    if (s.kills >= 50) unlockAchievement(state, "kill_50");
    if (s.harvested >= 20) unlockAchievement(state, "harvest_20");
    if (s.built >= 10) unlockAchievement(state, "build_10");
    if ((state.inventory.gold || 0) >= 100) unlockAchievement(state, "rich_100");
  }

  function advanceDayNight(state, dt) {
    state.phaseTimer -= dt;
    if (state.phase === "day") {
      if (state.phaseTimer <= 0) {
        const cfg = getDayConfig(state.day);
        state.phase = "dusk";
        state.phaseTimer = cfg.dusk;
        state.phaseDuration = cfg.dusk;
        state.events.push({ type: "phase_change", day: state.day, phase: "dusk" });
      }
      return;
    }

    if (state.phase === "dusk") {
      if (state.phaseTimer <= 0) {
        beginNightPhase(state);
      }
      return;
    }

    // Night wave spawning & completion check
    if (state.waveQueue.length > 0) {
      state.waveSpawnTimer -= dt;
      while (state.waveSpawnTimer <= 0 && state.waveQueue.length > 0) {
        const kind = state.waveQueue.shift();
        spawnEnemy(state, kind);
        state.waveSpawnTimer += state.waveSpawnInterval;
      }
    }

    // Night only clears once every spawned and queued monster is defeated (no timer auto-clear)
    const waveCleared = state.waveQueue.length === 0 && state.enemies.length === 0;
    if (waveCleared) {
      state.stats.daysCleared = Math.max(state.stats.daysCleared, state.day);
      if (!state.nightDamageTaken) unlockAchievement(state, "no_hit_night");
      if (state.day === 1) {
        unlockAchievement(state, "night_1");
      }
      if (state.day >= FINAL_DAY && !state.endless) {
        unlockAchievement(state, "dawn_watcher");
        state.status = "victory";
        state.events.push({ type: "victory", day: state.day });
        return;
      }
      state.day += 1;
      const nextCfg = getDayConfig(state.day);
      state.phase = "day";
      state.phaseTimer = nextCfg.day;
      state.phaseDuration = nextCfg.day;
      state.waveInitialized = false;
      state.waveQueue = [];
      state.player.hp = Math.min(state.player.maxHp, state.player.hp + 25);
      // In endless mode, regrow up to 4 depleted nodes at dawn
      if (state.endless) {
        let regrown = 0;
        for (let i = 0; i < state.nodes.length && regrown < 4; i++) {
          if (state.nodes[i].hp <= 0) {
            state.nodes[i].hp = state.nodes[i].maxHp;
            regrown += 1;
          }
        }
      }
      state.events.push({ type: "dawn", day: state.day });
    }
  }

  function step(state, input, rawDt) {
    const dt = Math.min(Math.max(rawDt || 0, 0), 0.05);
    const inp = input || {};
    state.events = [];

    if (state.status !== "playing") {
      return state;
    }

    state.timeSec += dt;

    // SYS-004: Day-1 NPC tutorial fires once on the first playing tick
    if (!state.npc.introDone && state.day === 1 && state.phase === "day") {
      state.npc.introDone = true;
      startDialogue(state, "day1");
    }
    // SYS-005: 第二天 NPC 就带着抽卡回来
    if (!state.npc.gachaTalkDone && state.day >= 2 && state.phase === "day") {
      state.npc.gachaTalkDone = true;
      startDialogue(state, "gacha");
    }
    // 第五夜前灰鸦轻提示（不暂停世界）
    if (!state.npc.day5BarkDone && state.day === FINAL_DAY && state.phase === "day" && NPC_INTRO.day5Bark) {
      state.npc.day5BarkDone = true;
      state.events.push({
        type: "floating_text",
        text: NPC_INTRO.day5Bark,
        x: state.npc.x,
        y: state.npc.y - 36,
        color: "#fbbf24"
      });
    }

    // Dialogue freezes the world (time keeps breathing for animations, nothing else moves)
    if (isDialogueActive(state)) {
      return state;
    }

    // NPC fade-out after the talk ends
    if (state.npc.leaving) {
      state.npc.fade = Math.max(0, state.npc.fade - dt * 0.9);
      if (state.npc.fade <= 0) {
        state.npc.leaving = false;
        state.npc.visible = false;
      }
    }

    if (state.fogToastCd > 0) state.fogToastCd = Math.max(0, state.fogToastCd - dt);
    if (state.unarmedHintCd > 0) state.unarmedHintCd = Math.max(0, state.unarmedHintCd - dt);

    // SOC 篝火燃料消耗（白天慢 / 黄昏中 / 黑夜快）
    if (state.campfire && typeof state.campfire.fuel === "number") {
      const drain = state.phase === "night"
        ? CAMPFIRE_FUEL.nightDrain
        : (state.phase === "dusk" ? CAMPFIRE_FUEL.duskDrain : CAMPFIRE_FUEL.dayDrain);
      state.campfire.fuel = Math.max(0, state.campfire.fuel - drain * dt);
    }

    // 地面危险区（史莱姆粘液）计时
    for (let hi = state.hazards.length - 1; hi >= 0; hi--) {
      state.hazards[hi].ttl -= dt;
      if (state.hazards[hi].ttl <= 0) state.hazards.splice(hi, 1);
    }
    if (state.player.hurtTimer > 0) state.player.hurtTimer = Math.max(0, state.player.hurtTimer - dt);
    if (state.player.cooldown > 0) state.player.cooldown = Math.max(0, state.player.cooldown - dt);

    // SYS-006: aggregate buff / debuff modifiers once per tick
    const buffMods = getBuffMods(state);
    applyBuffTick(state, buffMods, dt);

    // 1. Immediate commands
    if (inp.selectWeapon) selectWeapon(state, inp.selectWeapon);
    if (inp.cycleWeapon) cycleWeapon(state, inp.cycleWeapon);
    if (inp.upgradePressed) upgradeWeapon(state);
    if (inp.craftRecipeId) craftRecipe(state, inp.craftRecipeId);
    if (inp.buildAction) placeBuilding(state, inp.buildAction.kind, inp.buildAction.x, inp.buildAction.y);
    if (inp.skipToNight) skipToNight(state);

    // 2. Player movement & Stardew 4-dir facing
    const p = state.player;
    if (typeof inp.aimAngle === "number" && Number.isFinite(inp.aimAngle)) {
      p.aimAngle = inp.aimAngle;
    }
    // Start attack/harvest BEFORE movement so the hero is rooted on the very same tick.
    // Holding the button must not repeat the "out of ammo / durability" toast: the
    // latch clears only when the attack input is released.
    if (!inp.attackPressed) state.attackBlocked = false;
    if (inp.attackPressed) {
      startAttackOrHarvest(state, p.aimAngle);
    }
    // Rooted while an attack/harvest action plays (windup -> strike -> recovery): no move-while-attacking
    const rooted = Boolean(p.action);
    const mx = rooted ? 0 : (inp.moveX || 0);
    const my = rooted ? 0 : (inp.moveY || 0);
    const mag = Math.hypot(mx, my);
    if (mag > 0.01) {
      const nx = mx / mag;
      const ny = my / mag;
      p.moving = true;
      p.walkTime += dt;
      const hazardSlow = getHazardSlow(state);
      p.vx = nx * PLAYER.speed * (1 + buffMods.speedPct) * hazardSlow;
      p.vy = ny * PLAYER.speed * (1 + buffMods.speedPct) * hazardSlow;
      p.facing = resolveStardewFacing(mx, my, p.facing);
      let nextX = p.x + p.vx * dt;
      let nextY = p.y + p.vy * dt;
      const resolved = resolveSolidCollisions(state, nextX, nextY, p.radius);
      const safe = clampToSafeZone(state, resolved.x, resolved.y);
      p.x = safe.x;
      p.y = safe.y;
      if (safe.clamped && state.fogToastCd <= 0) {
        state.fogToastCd = 1.4;
        state.events.push({ type: "fog_edge", x: p.x, y: p.y });
      }
    } else {
      p.moving = false;
      p.vx = 0;
      p.vy = 0;
    }

    // 3. Advance active attack / Plan B auto-switch harvest action
    if (p.action) {
      p.action.elapsed += dt;
      if (!p.action.fired && p.action.elapsed / p.action.durationSec >= p.action.fireRatio) {
        p.action.fired = true;
        executeActionImpact(state, p.action);
      }
      if (p.action && p.action.elapsed >= p.action.durationSec) {
        p.action = null;
      }
    }

    // 4. Node shake/flash timers
    for (let i = 0; i < state.nodes.length; i++) {
      const n = state.nodes[i];
      if (n.hitFlash > 0) n.hitFlash = Math.max(0, n.hitFlash - dt);
      if (n.shake > 0) n.shake = Math.max(0, n.shake - dt);
    }

    // 5. Drops magnet & pickup
    for (let i = state.drops.length - 1; i >= 0; i--) {
      const d = state.drops[i];
      d.age += dt;
      const dx = p.x - d.x;
      const dy = p.y - d.y;
      const dist = Math.hypot(dx, dy);
      if (dist <= 58 && dist > 1) {
        const pull = Math.min(dist, 150 * dt);
        d.x += (dx / dist) * pull;
        d.y += (dy / dist) * pull;
      }
      if (Math.hypot(p.x - d.x, p.y - d.y) <= 20 || d.age > 8.0) {
        state.inventory[d.resource] = (state.inventory[d.resource] || 0) + d.amount;
        state.events.push({ type: "pickup", resource: d.resource, amount: d.amount, x: d.x, y: d.y });
        state.drops.splice(i, 1);
      }
    }

    // 6. Auto-Turrets AI (turret buffs live in their own channel, not weapon buffs)
    const turretSpec = BUILDINGS.turret;
    const turretStats = getTurretStats(state);
    for (let i = 0; i < state.buildings.length; i++) {
      const b = state.buildings[i];
      if (b.hp <= 0) continue;
      if (b.hitFlash > 0) b.hitFlash = Math.max(0, b.hitFlash - dt);
      if (b.kind !== "turret") continue;
      if (b.cooldown > 0) b.cooldown -= dt;
      if (b.cooldown <= 0 && state.enemies.length > 0) {
        let bestE = null;
        let bestD = turretStats.range;
        for (let ei = 0; ei < state.enemies.length; ei++) {
          const e = state.enemies[ei];
          if (e.hp <= 0) continue;
          const dist = Math.hypot(e.x - b.x, e.y - b.y);
          if (dist <= bestD) {
            bestD = dist;
            bestE = e;
          }
        }
        if (bestE) {
          b.cooldown = turretStats.cooldown;
          const ang = Math.atan2(bestE.y - (b.y - 10), bestE.x - b.x);
          state.projectiles.push({
            id: `prj_${state.nextEntityId++}`,
            from: "turret",
            weaponId: "turret",
            cell: turretSpec.projCell,
            impactCell: 2,
            damage: turretStats.damage,
            x: b.x,
            y: b.y - 10,
            vx: Math.cos(ang) * turretSpec.projSpeed,
            vy: Math.sin(ang) * turretSpec.projSpeed,
            angle: ang,
            traveled: 0,
            maxRange: turretSpec.range + 40
          });
          state.events.push({ type: "turret_fire", x: b.x, y: b.y - 10, angle: ang });
        }
      }
    }

    // 7. Projectiles integration & collision
    for (let i = state.projectiles.length - 1; i >= 0; i--) {
      const prj = state.projectiles[i];
      const stepDist = Math.hypot(prj.vx * dt, prj.vy * dt);
      prj.x += prj.vx * dt;
      prj.y += prj.vy * dt;
      prj.traveled += stepDist;

      let hit = false;
      if (prj.from === "enemy") {
        // Enemy projectiles hit solid buildings or the hero
        for (let bi = 0; bi < state.buildings.length; bi++) {
          const b = state.buildings[bi];
          if (b.hp <= 0) continue;
          if (Math.hypot(b.x - prj.x, b.y - prj.y) <= b.radius + 4) {
            hit = true;
            b.hp -= prj.damage;
            b.hitFlash = 0.14;
            state.events.push({ type: "building_hit", kind: b.kind, x: b.x, y: b.y });
            if (b.hp <= 0) {
              state.events.push({ type: "building_destroyed", kind: b.kind, x: b.x, y: b.y });
            }
            break;
          }
        }
        if (!hit && Math.hypot(p.x - prj.x, p.y - prj.y) <= p.radius + 4) {
          hit = true;
          if (p.hurtTimer <= 0) {
            p.hurtTimer = PLAYER.hurtInvuln;
            p.hp = Math.max(0, p.hp - prj.damage);
            state.lastKiller = prj.weaponId || "bat";
            if (state.phase === "night") state.nightDamageTaken = true;
            state.events.push({ type: "player_hurt", damage: prj.damage, x: p.x, y: p.y });
            if (p.hp <= 0) {
              state.status = "defeat";
              state.events.push({ type: "defeat", day: state.day, killer: state.lastKiller });
              return state;
            }
          }
        }
      } else {
        for (let ei = state.enemies.length - 1; ei >= 0; ei--) {
          const e = state.enemies[ei];
          if (e.hp <= 0) continue;
          if (Math.hypot(e.x - prj.x, e.y - prj.y) <= e.radius + 6) {
            hit = true;
            e.hp -= prj.damage;
            e.hitFlash = 0.14;
            state.stats.damageDealt += prj.damage;
            const pmag = Math.hypot(prj.vx, prj.vy) || 1;
            e.knockVx = (prj.vx / pmag) * 70;
            e.knockVy = (prj.vy / pmag) * 70;
            state.events.push({
              type: "hit",
              weaponId: prj.weaponId,
              impactCell: prj.impactCell,
              damage: prj.damage,
              x: prj.x,
              y: prj.y
            });
            if (e.hp <= 0) {
              awardKill(state, e);
              state.enemies.splice(ei, 1);
            }
            break;
          }
        }
      }
      if (
        hit ||
        prj.traveled >= prj.maxRange ||
        prj.x < 0 ||
        prj.x > state.worldSize ||
        prj.y < 0 ||
        prj.y > state.worldSize
      ) {
        state.projectiles.splice(i, 1);
      }
    }

    // 8. Enemies AI (pursue player, bash blocking walls/turrets/braziers)
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      if (e.hp <= 0) continue;
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      if (e.cooldown > 0) e.cooldown = Math.max(0, e.cooldown - dt);
      if (e.meleeImmune > 0) e.meleeImmune = Math.max(0, e.meleeImmune - dt);

      // 影狼撞墙眩晕：期间完全不动也不攻击
      if (e.stunned > 0) {
        e.stunned -= dt;
        e.vx = 0;
        e.vy = 0;
        continue;
      }

      // Apply knockback decay
      if (Math.abs(e.knockVx) > 1 || Math.abs(e.knockVy) > 1) {
        e.x += e.knockVx * dt;
        e.y += e.knockVy * dt;
        const decay = Math.pow(0.02, dt);
        e.knockVx *= decay;
        e.knockVy *= decay;
      }

      // Check nearest solid building within striking distance
      let targetBuilding = null;
      let bestBldDist = Infinity;
      for (let bi = 0; bi < state.buildings.length; bi++) {
        const b = state.buildings[bi];
        if (b.hp <= 0) continue;
        const bd = Math.hypot(b.x - e.x, b.y - e.y);
        if (bd <= e.radius + b.radius + 10 && bd < bestBldDist) {
          bestBldDist = bd;
          targetBuilding = b;
        }
      }

      const dPlayer = Math.hypot(p.x - e.x, p.y - e.y);

      // ===== BAL-004：影狼 · 蓄力冲锋状态机 =====
      if (e.kind === "stalker") {
        if (e.chargeWindup > 0) {
          e.chargeWindup -= dt;
          e.vx = 0;
          e.vy = 0;
          if (e.chargeWindup <= 0) e.chargeTime = 0.45;
          continue;
        }
        if (e.chargeTime > 0) {
          e.chargeTime -= dt;
          const dash = e.speed * 2.5;
          e.x = Math.max(12, Math.min(state.worldSize - 12, e.x + Math.cos(e.chargeAim) * dash * dt));
          e.y = Math.max(12, Math.min(state.worldSize - 12, e.y + Math.sin(e.chargeAim) * dash * dt));
          // 撞到建筑：自伤 10 + 眩晕 1 秒
          for (let bi = 0; bi < state.buildings.length; bi++) {
            const b = state.buildings[bi];
            if (b.hp <= 0) continue;
            if (Math.hypot(b.x - e.x, b.y - e.y) <= e.radius + b.radius + 2) {
              e.hp -= 10;
              e.hitFlash = 0.2;
              e.chargeTime = 0;
              e.stunned = 1.0;
              b.hp -= 6;
              b.hitFlash = 0.16;
              state.events.push({ type: "charge_crash", x: e.x, y: e.y });
              break;
            }
          }
          if (e.chargeTime > 0 && dPlayer <= e.radius + p.radius + 2 && p.hurtTimer <= 0) {
            p.hurtTimer = PLAYER.hurtInvuln;
            p.hp = Math.max(0, p.hp - e.damage);
            state.lastKiller = e.kind;
            if (state.phase === "night") state.nightDamageTaken = true;
            state.events.push({ type: "player_hurt", damage: e.damage, x: p.x, y: p.y });
            if (p.hp <= 0) {
              state.status = "defeat";
              state.events.push({ type: "defeat", day: state.day, killer: state.lastKiller });
              return state;
            }
          }
          if (e.chargeTime <= 0) e.chargeTimer = state._rng.range(2.4, 4.0);
          continue;
        }
        e.chargeTimer = Math.max(0, e.chargeTimer - dt);
        if (e.chargeTimer <= 0 && dPlayer > 40 && dPlayer < 220) {
          e.chargeWindup = 0.6;
          e.chargeAim = Math.atan2(p.y - e.y, p.x - e.x);
          state.events.push({ type: "charge_windup", x: e.x, y: e.y, angle: e.chargeAim });
          continue;
        }
      }

      // ===== BAL-004：妖蝠 · 俯冲掠击 =====
      if (e.kind === "bat") {
        if (e.diving > 0) {
          e.diving -= dt;
          const dash = e.speed * 2.2;
          e.x = Math.max(12, Math.min(state.worldSize - 12, e.x + Math.cos(e.diveAim) * dash * dt));
          e.y = Math.max(12, Math.min(state.worldSize - 12, e.y + Math.sin(e.diveAim) * dash * dt));
          if (dPlayer <= e.radius + p.radius + 4 && p.hurtTimer <= 0) {
            p.hurtTimer = PLAYER.hurtInvuln;
            p.hp = Math.max(0, p.hp - 6);
            state.lastKiller = e.kind;
            if (state.phase === "night") state.nightDamageTaken = true;
            state.events.push({ type: "player_hurt", damage: 6, x: p.x, y: p.y });
            if (p.hp <= 0) {
              state.status = "defeat";
              state.events.push({ type: "defeat", day: state.day, killer: state.lastKiller });
              return state;
            }
          }
          if (e.diving <= 0) e.meleeImmune = 0.8;
          continue;
        }
        e.diveTimer = Math.max(0, e.diveTimer - dt);
        if (e.diveTimer <= 0 && dPlayer <= 170 && dPlayer > 20) {
          e.diving = 0.5;
          e.diveAim = Math.atan2(p.y - e.y, p.x - e.x);
          e.diveTimer = 6;
          state.events.push({ type: "bat_dive", x: e.x, y: e.y });
          continue;
        }
      }

      // ===== BAL-004：夜魔首领 · 召唤 =====
      if (e.kind === "boss" || e.kind === "overlord") {
        e.summonTimer = Math.max(0, e.summonTimer - dt);
        if (e.summonTimer <= 0) {
          const isLord = e.kind === "overlord";
          e.summonTimer = isLord ? 8 : 10;
          const summonCount = isLord ? 3 : 2;
          for (let s = 0; s < summonCount; s++) {
            const ang = state._rng.range(0, Math.PI * 2);
            const child = createEnemy(state, "slime", e.x + Math.cos(ang) * 30, e.y + Math.sin(ang) * 30);
            state.events.push({ type: "summon", x: child.x, y: child.y });
          }
        }
      }

      if (e.isBoss && e.rangedCd > 0) {
        if (e.rangedTimer > 0) e.rangedTimer = Math.max(0, e.rangedTimer - dt);
        if (e.rangedTimer <= 0 && dPlayer <= e.attackRange && dPlayer > 52) {
          e.rangedTimer = e.rangedCd;
          const bossAim = Math.atan2(p.y - e.y, p.x - e.x);
          if (e.ringBarrage) {
            // 深渊领主：8 发环形弹幕，逼玩家走位
            const ring = [];
            for (let k = 0; k < 8; k++) ring.push((k * Math.PI) / 4);
            fireEnemyProjectile(state, e, bossAim, ring);
            state.events.push({ type: "ring_barrage", x: e.x, y: e.y });
          } else {
            fireEnemyProjectile(state, e, bossAim, [-0.24, 0, 0.24]);
          }
        }
      }

      if (e.isRanged && dPlayer <= e.attackRange && dPlayer > 44) {
        e.vx = 0;
        e.vy = 0;
        if (e.cooldown <= 0) {
          e.cooldown = e.attackCd;
          const batAim = Math.atan2(p.y - e.y, p.x - e.x);
          fireEnemyProjectile(state, e, batAim, [0]);
        }
      } else if (targetBuilding && dPlayer > e.radius + p.radius + 8) {
        e.vx = 0;
        e.vy = 0;
        if (e.cooldown <= 0) {
          e.cooldown = e.attackCd;
          targetBuilding.hp -= e.damage;
          targetBuilding.hitFlash = 0.14;
          state.events.push({ type: "building_hit", kind: targetBuilding.kind, x: targetBuilding.x, y: targetBuilding.y });
          if (targetBuilding.hp <= 0) {
            state.events.push({ type: "building_destroyed", kind: targetBuilding.kind, x: targetBuilding.x, y: targetBuilding.y });
          }
        }
      } else if (dPlayer <= e.radius + p.radius + 6) {
        e.vx = 0;
        e.vy = 0;
        if (e.kind === "slime") {
          // ===== BAL-004：史莱姆 · 贴身持续扣血（6/秒，不等抬手）=====
          e.contactAcc += dt;
          if (e.contactAcc >= 0.5) {
            e.contactAcc -= 0.5;
            p.hp = Math.max(0, p.hp - 3);
            state.lastKiller = e.kind;
            if (state.phase === "night") state.nightDamageTaken = true;
            state.events.push({ type: "player_hurt", damage: 3, x: p.x, y: p.y });
            if (p.hp <= 0) {
              state.status = "defeat";
              state.events.push({ type: "defeat", day: state.day, killer: state.lastKiller });
              return state;
            }
          }
        } else if (e.cooldown <= 0 && p.hurtTimer <= 0) {
          e.cooldown = e.attackCd;
          p.hurtTimer = PLAYER.hurtInvuln;
          p.hp = Math.max(0, p.hp - e.damage);
          state.lastKiller = e.kind;
          if (state.phase === "night") state.nightDamageTaken = true;
          state.events.push({ type: "player_hurt", damage: e.damage, x: p.x, y: p.y });
          if (p.hp <= 0) {
            state.status = "defeat";
            state.events.push({ type: "defeat", day: state.day, killer: state.lastKiller });
            return state;
          }
        }
      } else if (dPlayer > 1) {
        const nx = (p.x - e.x) / dPlayer;
        const ny = (p.y - e.y) / dPlayer;
        const rageMul = (e.kind === "overlord" && e.hp < e.maxHp * 0.5) ? 1.3 : 1;
        const fuelEnemyMul = getCampfireTier(state) === "low" ? CAMPFIRE_FUEL.lowEnemySpeedMult : 1;
        e.vx = nx * e.speed * rageMul * fuelEnemyMul * (1 + buffMods.enemySpeedPct);
        e.vy = ny * e.speed * rageMul * fuelEnemyMul * (1 + buffMods.enemySpeedPct);
        e.x = Math.max(12, Math.min(state.worldSize - 12, e.x + e.vx * dt));
        e.y = Math.max(12, Math.min(state.worldSize - 12, e.y + e.vy * dt));
      }
    }

    // 兜底击杀结算：任何在 AI 里被扣到 0 血却没走 awardKill 的敌人（典型是影狼撞墙自伤致死）
    // 如果不在这里清掉，它会以 hp<=0 的状态赖在数组里，导致「黑夜永远清不完」
    for (let i = state.enemies.length - 1; i >= 0; i--) {
      const dead = state.enemies[i];
      if (dead.hp <= 0) {
        awardKill(state, dead);
        state.enemies.splice(i, 1);
      }
    }

    // Prune destroyed buildings cleanly
    for (let i = state.buildings.length - 1; i >= 0; i--) {
      if (state.buildings[i].hp <= 0) {
        state.buildings.splice(i, 1);
      }
    }

    // Keep player inside safe zone if a brazier collapsed or night fog shrank
    const safePost = clampToSafeZone(state, p.x, p.y);
    p.x = safePost.x;
    p.y = safePost.y;

    // 9. Advance Day / Dusk / Night + Wave Spawner + Victory check
    checkMilestoneAchievements(state);
    advanceDayNight(state, dt);

    return state;
  }

  return {
    resolveStardewFacing,
    canAfford,
    deductResources,
    addResources,
    getCampfireTier,
    stokeCampfire,
    getCampfireRadius,
    getSafeZones,
    isInsideSafeZone,
    clampToSafeZone,
    getWorkbenches,
    getAnvils,
    isNearWorkbench,
    isNearAnvil,
    getInteractTarget,
    isNearCampfire,
    isNearCampOrWorkbench,
    getNextWeaponUpgrade,
    getRecipeStatus,
    getEffectiveCost,
    getWeaponDamage,
    getWeaponLevel,
    getWeaponStats,
    getMaxDurability,
    getWeaponCooldown,
    getWeaponPellets,
    getWeaponUpgradeInfo,
    upgradeWeaponLevel,
    getTurretStats,
    getBuffMods,
    getBuffStacks,
    getActiveBuffDetails,
    addBuff,
    removeBuff,
    clearBuffs,
    startDialogue,
    dialogueNext,
    skipDialogue,
    isDialogueActive,
    getDialogueLine,
    isNearNpc,
    getGachaStatus,
    startGacha,
    pickGachaCard,
    craftRecipe,
    canPlaceBuilding,
    placeBuilding,
    selectWeapon,
    cycleWeapon,
    upgradeWeapon,
    skipToNight,
    continueEndless,
    createGameState,
    step
  };
});