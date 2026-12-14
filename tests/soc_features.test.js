"use strict";

const { describe, test } = require("node:test");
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

function fresh(opts) {
  return EE.createGameState(scene, rig, Object.assign({ startPlaying: true, seed: 42 }, opts || {}));
}

describe("EmberCraft SOC & Grey Crow Loop Features", () => {
  test("Grey Crow dialogue: fresh run vs loop memory & Day 2 E-key fix", () => {
    const first = fresh();
    EE.step(first, {}, 1 / 60);
    const line0 = EE.getDialogueLine(first);
    assert.ok(line0 && line0.text.includes("柴都还没来得及劈"), "First run should use default opener");

    const stalkerRun = fresh({
      chronicle: { runs: 2, lastOutcome: "defeat", lastDeathDay: 2, lastKiller: "stalker" }
    });
    EE.step(stalkerRun, {}, 1 / 60);
    assert.ok(
      EE.getDialogueLine(stalkerRun).text.includes("影狼"),
      "Rerun after stalker death should mention stalker"
    );

    const victoryRun = fresh({
      chronicle: { runs: 3, lastOutcome: "victory", lastDeathDay: 5, lastKiller: null }
    });
    EE.step(victoryRun, {}, 1 / 60);
    assert.ok(
      EE.getDialogueLine(victoryRun).text.includes("黎明"),
      "Rerun after victory should mention dawn"
    );

    const genericRun = fresh({
      chronicle: { runs: 1, lastOutcome: "defeat", lastDeathDay: 4, lastKiller: null }
    });
    EE.step(genericRun, {}, 1 / 60);
    assert.ok(
      EE.getDialogueLine(genericRun).text.includes("第 4 夜"),
      "Generic rerun should interpolate lastDeathDay"
    );

    const gachaText = Cc.NPC_INTRO.gacha.map((l) => l.text).join(" ");
    assert.ok(gachaText.includes("按 E"), "Day 2 gacha script should instruct E key");
    assert.ok(!gachaText.includes("右键"), "Day 2 gacha script should not mention outdated right-click");
  });

  test("Defeat event records killer kind for chronicle loop memory", () => {
    const st = fresh();
    st.npc.introDone = true;
    st.nodes.length = 0;
    st.player.hp = 2;
    st.enemies.push({
      id: "k1", kind: "stalker", row: 1, x: st.player.x + 8, y: st.player.y,
      hp: 72, maxHp: 72, radius: 11, speed: 0, damage: 13, attackCd: 0.5, cooldown: 0,
      hitFlash: 0, knockVx: 0, knockVy: 0, isRanged: false, score: 25,
      contactAcc: 0, chargeTimer: 99, chargeWindup: 0, chargeTime: 0, chargeAim: 0,
      stunned: 0, diveTimer: 0, diving: 0, diveAim: 0, meleeImmune: 0, summonTimer: 0
    });
    EE.step(st, {}, 1 / 60);
    const defeatEv = st.events.find((e) => e.type === "defeat");
    assert.ok(defeatEv, "Expected defeat event");
    assert.strictEqual(defeatEv.killer, "stalker");
    assert.strictEqual(st.status, "defeat");
  });

  test("SOC Campfire Fuel: 3-tier radius scaling, phase drain rates, and stokeCampfire", () => {
    const st = fresh();
    st.npc.introDone = true;
    assert.strictEqual(st.campfire.fuel, 85);
    assert.strictEqual(EE.getCampfireTier(st), "high");
    const rHigh = EE.getCampfireRadius(st);
    assert.strictEqual(rHigh, 220);

    st.campfire.fuel = 40;
    assert.strictEqual(EE.getCampfireTier(st), "mid");
    assert.strictEqual(EE.getCampfireRadius(st), Math.round(220 * Cc.CAMPFIRE_FUEL.midRadiusMult));

    st.campfire.fuel = 10;
    assert.strictEqual(EE.getCampfireTier(st), "low");
    assert.strictEqual(EE.getCampfireRadius(st), Math.round(220 * Cc.CAMPFIRE_FUEL.lowRadiusMult));

    // Drain rate increases from day -> night
    const stDay = fresh();
    stDay.npc.introDone = true;
    const f0 = stDay.campfire.fuel;
    for (let i = 0; i < 60; i++) EE.step(stDay, {}, 1 / 60);
    const dayLost = f0 - stDay.campfire.fuel;

    const stNight = fresh();
    stNight.npc.introDone = true;
    stNight.phase = "night";
    stNight.waveQueue.push("slime");
    const fn0 = stNight.campfire.fuel;
    for (let i = 0; i < 60; i++) EE.step(stNight, {}, 1 / 60);
    const nightLost = fn0 - stNight.campfire.fuel;
    assert.ok(nightLost > dayLost, `Expected night drain (${nightLost}) > day drain (${dayLost})`);

    // Stoke campfire: consumes 1 wood, adds +28 fuel (capped at 100)
    const stStoke = fresh();
    stStoke.npc.introDone = true;
    stStoke.campfire.fuel = 50;
    stStoke.player.x = stStoke.campfire.x + 20;
    stStoke.player.y = stStoke.campfire.y;
    stStoke.inventory.wood = 2;
    assert.strictEqual(EE.getInteractTarget(stStoke), "campfire");
    const res = EE.stokeCampfire(stStoke);
    assert.strictEqual(res.ok, true);
    assert.strictEqual(stStoke.campfire.fuel, 78);
    assert.strictEqual(stStoke.inventory.wood, 1);

    // Too far -> rejected
    stStoke.player.x = stStoke.campfire.x + 120;
    assert.strictEqual(EE.stokeCampfire(stStoke).ok, false);

    // Out of wood -> rejected
    stStoke.player.x = stStoke.campfire.x + 15;
    stStoke.inventory.wood = 0;
    assert.strictEqual(EE.stokeCampfire(stStoke).reason, "no_wood");
  });
});
