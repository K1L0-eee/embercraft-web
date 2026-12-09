(function () {
  "use strict";

  const EC = window.EmberCraft;
  const assets = window.EMBERCRAFT_ASSETS;
  if (!EC || !assets) {
    alert("资源或脚本未加载完成，请先运行 python tools/build_assets.py");
    return;
  }

  const Constants = EC.Constants;
  const Engine = EC.Engine;
  const AudioMgr = EC.Audio.createAudioManager();

  const canvas = document.getElementById("game-canvas");
  const imgs = EC.Renderer.loadImages("assets/generated/", initGame);

  let state = null;
  let renderer = null;
  let booted = false;

  const ui = {
    buildKind: null,
    cursorScreen: { x: canvas.width * 0.6, y: canvas.height * 0.5 },
    cursorWorld: { x: 480, y: 480 },
    keys: new Set(),
    mouseDown: false,
    queuedAttack: false,
    queuedUpgrade: false,
    queuedCraft: false,
    queuedSkipNight: false,
    queuedWeapon: null,
    queuedCycle: 0,
    queuedBuild: null,
    toastQueue: [],
    toastActive: null,
    toastTimer: 0
  };

  function newRun(startPlaying) {
    state = Engine.createGameState(assets.scene, assets.rig, { startPlaying: Boolean(startPlaying) });
    ui.buildKind = null;
    ui.queuedAttack = false;
    ui.queuedBuild = null;
    ui.mouseDown = false;
    document.getElementById("overlay-title").classList.toggle("hidden", Boolean(startPlaying));
    document.getElementById("overlay-victory").classList.add("hidden");
    document.getElementById("overlay-defeat").classList.add("hidden");
    syncHud();
  }

  function initGame() {
    if (booted) return;
    booted = true;
    renderer = EC.Renderer.createRenderer(canvas, assets.scene, assets.rig, imgs, Engine, Constants);
    newRun(false);

    let lastMs = performance.now();
    function frame(nowMs) {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.05);
      lastMs = nowMs;

      if (state.status === "playing") {
        let moveX = 0;
        let moveY = 0;
        if (ui.keys.has("w") || ui.keys.has("arrowup")) moveY -= 1;
        if (ui.keys.has("s") || ui.keys.has("arrowdown")) moveY += 1;
        if (ui.keys.has("a") || ui.keys.has("arrowleft")) moveX -= 1;
        if (ui.keys.has("d") || ui.keys.has("arrowright")) moveX += 1;

        ui.cursorWorld = renderer.screenToWorld(ui.cursorScreen.x, ui.cursorScreen.y);
        const aimAngle = Math.atan2(ui.cursorWorld.y - state.player.y, ui.cursorWorld.x - (state.player.x));
        const holdAttack = !ui.buildKind && (ui.mouseDown || ui.keys.has(" "));

        const input = {
          moveX,
          moveY,
          aimAngle,
          attackPressed: ui.queuedAttack || holdAttack,
          selectWeapon: ui.queuedWeapon,
          cycleWeapon: ui.queuedCycle,
          upgradePressed: ui.queuedUpgrade,
          craftPressed: ui.queuedCraft,
          buildAction: ui.queuedBuild,
          skipToNight: ui.queuedSkipNight
        };

        ui.queuedAttack = false;
        ui.queuedWeapon = null;
        ui.queuedCycle = 0;
        ui.queuedUpgrade = false;
        ui.queuedCraft = false;
        ui.queuedBuild = null;
        ui.queuedSkipNight = false;

        Engine.step(state, input, dt);

        if (ui.buildKind && !Engine.canAfford(state.inventory, Constants.BUILDINGS[ui.buildKind].cost)) {
          ui.buildKind = null;
        }

        if (state.events && state.events.length) {
          renderer.consumeEvents(state.events);
          for (let i = 0; i < state.events.length; i++) {
            const ev = state.events[i];
            AudioMgr.playEvent(ev);
            if (ev.type === "achievement") {
              ui.toastQueue.push({ title: ev.title, desc: ev.desc });
            } else if (ev.type === "victory") {
              showEndModal("victory");
            } else if (ev.type === "defeat") {
              showEndModal("defeat");
            }
          }
        }
      } else {
        // Gentle campfire & world idle animation behind title/modals
        state.timeSec += dt;
      }

      updateToast(dt);
      renderer.render(state, ui, dt);
      syncHud();
      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  }

  function updateToast(dt) {
    const el = document.getElementById("achievement-toast");
    if (!ui.toastActive && ui.toastQueue.length > 0) {
      ui.toastActive = ui.toastQueue.shift();
      ui.toastTimer = 3.2;
      document.getElementById("ach-title").textContent = ui.toastActive.title;
      document.getElementById("ach-desc").textContent = ui.toastActive.desc;
      el.classList.add("show");
    }
    if (ui.toastActive) {
      ui.toastTimer -= dt;
      if (ui.toastTimer <= 0) {
        ui.toastActive = null;
        el.classList.remove("show");
      }
    }
  }

  function showEndModal(kind) {
    const prefix = kind === "victory" ? "vic" : "def";
    document.getElementById(`${prefix}-days`).textContent = `${state.stats.daysCleared} 夜`;
    document.getElementById(`${prefix}-kills`).textContent = `${state.stats.kills} 只`;
    document.getElementById(`${prefix}-harvest`).textContent = `${state.stats.harvested} 处`;
    document.getElementById(`${prefix}-built`).textContent = `${state.stats.built} 座`;
    document.getElementById(`overlay-${kind}`).classList.remove("hidden");
  }

  function toggleBuild(kind) {
    if (!state || state.status !== "playing") return;
    AudioMgr.unlock();
    if (ui.buildKind === kind) {
      ui.buildKind = null;
      return;
    }
    const spec = Constants.BUILDINGS[kind];
    if (!Engine.canAfford(state.inventory, spec.cost)) {
      AudioMgr.playEvent({ type: "error" });
      renderer.consumeEvents([{
        type: "error",
        message: `${spec.name}材料不足（需 ${spec.cost.wood}木 ${spec.cost.stone}石）`,
        x: state.player.x,
        y: state.player.y
      }]);
      return;
    }
    ui.buildKind = kind;
  }

  function syncHud() {
    if (!state) return;
    const p = state.player;
    const phaseMap = {
      day: { icon: "☀️", name: "白天", cls: "phase-day" },
      dusk: { icon: "🌇", name: "黄昏", cls: "phase-dusk" },
      night: { icon: "🌙", name: "黑夜", cls: "phase-night" }
    };
    const pm = phaseMap[state.phase] || phaseMap.day;
    const phaseEl = document.getElementById("hud-phase");
    phaseEl.className = `hud-pill ${pm.cls}`;
    const nightLeft = state.phase === "night"
      ? ` · 剩 ${state.enemies.length + state.waveQueue.length} 怪`
      : "";
    phaseEl.textContent = `${pm.icon} Day ${state.day} ${pm.name} · ${Math.ceil(Math.max(0, state.phaseTimer))}s${nightLeft}`;

    document.getElementById("hud-hp").textContent = `${Math.ceil(p.hp)}/${p.maxHp}`;
    document.getElementById("hud-hp-bar").style.width = `${Math.max(0, (p.hp / p.maxHp) * 100)}%`;
    document.getElementById("hud-wood").textContent = state.inventory.wood;
    document.getElementById("hud-stone").textContent = state.inventory.stone;

    const w = Constants.WEAPONS[p.equipped];
    const wStat = w.consumeType === "durability"
      ? `耐久 ${p.durability[w.id]}/${w.maxDurability}`
      : `${w.ammoName} ${p.ammo[w.ammoKey] || 0}`;
    document.getElementById("hud-weapon").textContent = `${w.name} · ${wStat}`;
    document.getElementById("hud-fog").textContent = `${Engine.getCampfireRadius(state)}px`;

    // Skip Night button state
    const skipBtn = document.getElementById("btn-skip-night");
    skipBtn.disabled = state.status !== "playing" || state.phase === "night";

    // Weapon slots
    document.querySelectorAll("[data-wslot]").forEach((btn) => {
      const wid = btn.dataset.wslot;
      const unlocked = p.unlockedWeapons.indexOf(wid) >= 0;
      btn.classList.toggle("active", p.equipped === wid);
      btn.classList.toggle("locked", !unlocked);
      btn.disabled = !unlocked;
    });

    // Build buttons
    document.querySelectorAll("[data-build]").forEach((btn) => {
      const kind = btn.dataset.build;
      const spec = Constants.BUILDINGS[kind];
      const afford = Engine.canAfford(state.inventory, spec.cost);
      btn.classList.toggle("active", ui.buildKind === kind);
      btn.classList.toggle("unaffordable", !afford);
    });

    // Upgrade button
    const upBtn = document.getElementById("btn-upgrade");
    const nextW = Engine.getNextWeaponUpgrade(state);
    const nearCamp = Engine.isNearCampOrWorkbench(state);
    if (!nextW) {
      upBtn.textContent = "[3] 武器已满级";
      upBtn.classList.add("unaffordable");
    } else {
      const affordUp = Engine.canAfford(state.inventory, nextW.unlockCost);
      upBtn.textContent = `[3] 升级${nextW.name} (${nextW.unlockCost.wood}木${nextW.unlockCost.stone}石)`;
      upBtn.classList.toggle("unaffordable", !affordUp || !nearCamp);
    }

    // Repair / Craft button
    const crBtn = document.getElementById("btn-craft");
    if (w.consumeType === "durability") {
      if ((p.durability[w.id] || 0) < w.maxDurability) {
        const ok = nearCamp && Engine.canAfford(state.inventory, Constants.REPAIR_COST);
        crBtn.textContent = `[R] 修大刀 (${Constants.REPAIR_COST.wood}木${Constants.REPAIR_COST.stone}石)`;
        crBtn.classList.toggle("unaffordable", !ok);
      } else {
        const ok = nearCamp && p.hp < p.maxHp && Engine.canAfford(state.inventory, Constants.HEAL_COST);
        crBtn.textContent = `[R] 营火疗伤 (${Constants.HEAL_COST.wood}木)`;
        crBtn.classList.toggle("unaffordable", !ok);
      }
    } else {
      const ok = nearCamp && Engine.canAfford(state.inventory, w.craftCost);
      crBtn.textContent = `[R] 造${w.ammoName}×${w.craftAmount} (${w.craftCost.wood}木${w.craftCost.stone}石)`;
      crBtn.classList.toggle("unaffordable", !ok);
    }
  }

  /* ==================== INPUT LISTENERS ==================== */

  function updateCursor(e) {
    const rect = canvas.getBoundingClientRect();
    ui.cursorScreen.x = ((e.clientX - rect.left) * canvas.width) / rect.width;
    ui.cursorScreen.y = ((e.clientY - rect.top) * canvas.height) / rect.height;
    if (renderer) {
      ui.cursorWorld = renderer.screenToWorld(ui.cursorScreen.x, ui.cursorScreen.y);
    }
  }

  canvas.addEventListener("mousemove", updateCursor);

  canvas.addEventListener("mousedown", (e) => {
    AudioMgr.unlock();
    updateCursor(e);
    if (!state || state.status !== "playing") return;
    if (e.button === 2) {
      ui.buildKind = null;
      return;
    }
    if (e.button === 0) {
      if (ui.buildKind) {
        ui.queuedBuild = { kind: ui.buildKind, x: ui.cursorWorld.x, y: ui.cursorWorld.y };
      } else {
        ui.mouseDown = true;
        ui.queuedAttack = true;
      }
    }
  });

  window.addEventListener("mouseup", (e) => {
    if (e.button === 0) ui.mouseDown = false;
  });

  canvas.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    ui.buildKind = null;
  });

  canvas.addEventListener("wheel", (e) => {
    if (!state || state.status !== "playing") return;
    e.preventDefault();
    ui.queuedCycle = e.deltaY > 0 ? 1 : -1;
  }, { passive: false });

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) {
      e.preventDefault();
    }
    if (state && state.status === "title" && k === "enter") {
      AudioMgr.unlock();
      state.status = "playing";
      document.getElementById("overlay-title").classList.add("hidden");
      return;
    }
    ui.keys.add(k);
    if (!state || state.status !== "playing") return;
    AudioMgr.unlock();

    if (k === "1") toggleBuild("wall");
    else if (k === "2") toggleBuild("turret");
    else if (k === "4") toggleBuild("brazier");
    else if (k === "3") ui.queuedUpgrade = true;
    else if (k === "r") ui.queuedCraft = true;
    else if (k === "q") ui.queuedCycle = 1;
    else if (k === "n") ui.queuedSkipNight = true;
    else if (k === "escape") ui.buildKind = null;
    else if (k === "m") toggleMute();
  });

  window.addEventListener("keyup", (e) => {
    ui.keys.delete(e.key.toLowerCase());
  });

  window.addEventListener("blur", () => {
    ui.keys.clear();
    ui.mouseDown = false;
  });

  function toggleMute() {
    const next = !AudioMgr.isMuted();
    AudioMgr.setMuted(next);
    document.getElementById("btn-mute").textContent = next ? "🔇 静音 [M]" : "🔊 音效 [M]";
  }

  /* HUD Button Wiring */
  document.getElementById("btn-start").addEventListener("click", () => {
    AudioMgr.unlock();
    state.status = "playing";
    document.getElementById("overlay-title").classList.add("hidden");
  });
  document.getElementById("btn-endless").addEventListener("click", () => {
    Engine.continueEndless(state);
    document.getElementById("overlay-victory").classList.add("hidden");
  });
  document.getElementById("btn-restart-vic").addEventListener("click", () => newRun(true));
  document.getElementById("btn-restart-def").addEventListener("click", () => newRun(true));
  document.getElementById("btn-skip-night").addEventListener("click", () => {
    AudioMgr.unlock();
    ui.queuedSkipNight = true;
  });
  document.getElementById("btn-mute").addEventListener("click", toggleMute);

  document.querySelectorAll("[data-wslot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      AudioMgr.unlock();
      ui.queuedWeapon = btn.dataset.wslot;
      ui.buildKind = null;
    });
  });

  document.querySelectorAll("[data-build]").forEach((btn) => {
    btn.addEventListener("click", () => toggleBuild(btn.dataset.build));
  });

  document.getElementById("btn-upgrade").addEventListener("click", () => {
    AudioMgr.unlock();
    ui.queuedUpgrade = true;
  });

  document.getElementById("btn-craft").addEventListener("click", () => {
    AudioMgr.unlock();
    ui.queuedCraft = true;
  });
})();
