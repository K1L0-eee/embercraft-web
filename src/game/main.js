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
    paused: false,
    craftOpen: false,
    anvilOpen: false,
    invOpen: false,
    gachaOpen: false,
    buffOpen: false,
    gachaPicked: -1,
    gachaLast: null,
    inputMode: 'pc',
    touchMove: { x: 0, y: 0 },
    touchAim: { x: 0, y: 0 },
    touchMoveId: null,
    touchAimId: null,
    craftTab: "build",
    cursorScreen: { x: canvas.width * 0.6, y: canvas.height * 0.5 },
    cursorWorld: { x: 480, y: 480 },
    keys: new Set(),
    mouseDown: false,
    queuedAttack: false,
    queuedWeapon: null,
    queuedCycle: 0,
    queuedBuild: null,
    queuedSkipNight: false,
    toastQueue: [],
    toastActive: null,
    toastTimer: 0,
    anvilHintCd: 0,
    cheatOpen: false,
    godMode: false,
    dlgKey: "",
    dlgChars: 0,
    cHoldStart: 0
  };

  function newRun(startPlaying) {
    state = Engine.createGameState(assets.scene, assets.rig, { startPlaying: Boolean(startPlaying) });
    ui.buildKind = null;
    ui.paused = false;
    ui.craftOpen = false;
    ui.anvilOpen = false;
    ui.invOpen = false;
    ui.gachaOpen = false;
    ui.buffOpen = false;
    ui.gachaPicked = -1;
    ui.gachaLast = null;
    ui.cheatOpen = false;
    ui.godMode = false;
    ui.queuedAttack = false;
    ui.queuedBuild = null;
    ui.mouseDown = false;
    ui.keys.clear();
    document.getElementById("overlay-title").classList.toggle("hidden", Boolean(startPlaying));
    document.getElementById("overlay-craft").classList.add("hidden");
    document.getElementById("overlay-anvil").classList.add("hidden");
    document.getElementById("overlay-inventory").classList.add("hidden");
    document.getElementById("overlay-gacha").classList.add("hidden");
    document.getElementById("overlay-buffs").classList.add("hidden");
    document.getElementById("cheat-console").classList.add("hidden");
    document.getElementById("dialogue-banner").classList.add("hidden");
    ui.dlgKey = "";
    ui.dlgChars = 0;
    ui.cHoldStart = 0;
    document.getElementById("overlay-pause").classList.add("hidden");
    document.getElementById("overlay-victory").classList.add("hidden");
    document.getElementById("overlay-defeat").classList.add("hidden");
    syncAudioControls();
    syncHud();
  }

  function handleEngineEvents(events) {
    if (!events || !events.length) return;
    if (renderer) renderer.consumeEvents(events);
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      AudioMgr.playEvent(ev);
      if (ev.type === "achievement") {
        ui.toastQueue.push({ title: ev.title, desc: ev.desc });
      } else if (ev.type === "victory") {
        setCraftOpen(false);
        setPaused(false);
        showEndModal("victory");
      } else if (ev.type === "defeat") {
        setCraftOpen(false);
        setPaused(false);
        showEndModal("defeat");
      }
    }
  }

  function initGame() {
    if (booted) return;
    booted = true;
    fitCanvas();
    renderer = EC.Renderer.createRenderer(canvas, assets.scene, assets.rig, imgs, Engine, Constants);
    newRun(false);

    let lastMs = performance.now();
    function frame(nowMs) {
      const dt = Math.min((nowMs - lastMs) / 1000, 0.05);
      lastMs = nowMs;

      if (state.status === "playing" && !ui.paused && !ui.craftOpen && !ui.anvilOpen && !ui.cheatOpen && !ui.invOpen && !ui.gachaOpen && !ui.buffOpen) {
        let moveX = 0;
        let moveY = 0;
        let attackPressed = false;

        ui.cursorWorld = renderer.screenToWorld(ui.cursorScreen.x, ui.cursorScreen.y);
        let aimAngle = Math.atan2(ui.cursorWorld.y - state.player.y, ui.cursorWorld.x - state.player.x);

        if (ui.inputMode === "touch") {
          // 左摇杆移动，右摇杆瞄准（拖出死区即持续开火）
          moveX = ui.touchMove.x;
          moveY = ui.touchMove.y;
          const aimMag = Math.hypot(ui.touchAim.x, ui.touchAim.y);
          if (aimMag > 0.15) aimAngle = Math.atan2(ui.touchAim.y, ui.touchAim.x);
          attackPressed = !ui.buildKind && aimMag > 0.15;
        } else {
          if (ui.keys.has("w") || ui.keys.has("arrowup")) moveY -= 1;
          if (ui.keys.has("s") || ui.keys.has("arrowdown")) moveY += 1;
          if (ui.keys.has("a") || ui.keys.has("arrowleft")) moveX -= 1;
          if (ui.keys.has("d") || ui.keys.has("arrowright")) moveX += 1;
          attackPressed = !ui.buildKind && (ui.mouseDown || ui.keys.has(" "));
        }

        const input = {
          moveX,
          moveY,
          aimAngle,
          attackPressed: ui.queuedAttack || attackPressed,
          selectWeapon: ui.queuedWeapon,
          cycleWeapon: ui.queuedCycle,
          buildAction: ui.queuedBuild,
          skipToNight: ui.queuedSkipNight
        };

        ui.queuedAttack = false;
        ui.queuedWeapon = null;
        ui.queuedCycle = 0;
        ui.queuedBuild = null;
        ui.queuedSkipNight = false;

        Engine.step(state, input, dt);
        if (ui.godMode && state.player.hp < state.player.maxHp) state.player.hp = state.player.maxHp;

        if (ui.buildKind && (state.player.items[ui.buildKind] || 0) <= 0) {
          ui.buildKind = null;
        }

        handleEngineEvents(state.events);
      } else if (state.status === "title") {
        // Campfire breathes on title screen; freeze world timer while paused or crafting
        state.timeSec += dt;
      }

      updateToast(dt);
      renderClock();
      maybeShowFirstHint();
      syncDialogue(dt);
      // Hold C for 0.6s to skip the whole NPC script
      if (ui.cHoldStart > 0 && Engine.isDialogueActive(state) && Date.now() - ui.cHoldStart >= 600) {
        ui.cHoldStart = 0;
        Engine.skipDialogue(state);
        handleEngineEvents(state.events);
        state.events = [];
      }
      if (ui.anvilHintCd > 0) ui.anvilHintCd = Math.max(0, ui.anvilHintCd - dt);
      // Walking away from the anvil closes its panel automatically
      if (ui.anvilOpen && !Engine.isNearAnvil(state)) setAnvilOpen(false);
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

  function clearTransientInputs() {
    ui.keys.clear();
    ui.mouseDown = false;
    ui.queuedAttack = false;
    ui.queuedBuild = null;
  }

  function setPaused(paused) {
    if (!state || state.status !== "playing") return;
    ui.paused = Boolean(paused);
    if (ui.paused) {
      ui.craftOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-craft").classList.add("hidden");
      renderPauseModal();
    }
    document.getElementById("overlay-pause").classList.toggle("hidden", !ui.paused);
  }

  function setCraftOpen(open) {
    if (!state || state.status !== "playing") return;
    ui.craftOpen = Boolean(open);
    if (ui.craftOpen) {
      ui.paused = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-pause").classList.add("hidden");
      renderCraftModal();
    }
    document.getElementById("overlay-craft").classList.toggle("hidden", !ui.craftOpen);
  }

  function setAnvilOpen(open) {
    if (!state || state.status !== "playing") return;
    ui.anvilOpen = Boolean(open);
    if (ui.anvilOpen) {
      ui.paused = false;
      ui.craftOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-pause").classList.add("hidden");
      document.getElementById("overlay-craft").classList.add("hidden");
      renderAnvilModal();
    }
    document.getElementById("overlay-anvil").classList.toggle("hidden", !ui.anvilOpen);
  }

  function setInvOpen(open) {
    if (!state || state.status !== "playing") return;
    ui.invOpen = Boolean(open);
    if (ui.invOpen) {
      ui.paused = false;
      ui.craftOpen = false;
      ui.anvilOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-pause").classList.add("hidden");
      document.getElementById("overlay-craft").classList.add("hidden");
      document.getElementById("overlay-anvil").classList.add("hidden");
      renderInventory();
    }
    document.getElementById("overlay-inventory").classList.toggle("hidden", !ui.invOpen);
  }

  /**
   * Inventory panel: one held-weapon slot on the left (always exactly one),
   * bag on the right (weapons / consumable resources / placeable items).
   */
  function renderInventory() {
    if (!state) return;
    const p = state.player;
    document.getElementById("inv-wood").textContent = state.inventory.wood;
    document.getElementById("inv-stone").textContent = state.inventory.stone;
    document.getElementById("inv-iron").textContent = state.inventory.iron;
    document.getElementById("inv-gold").textContent = state.inventory.gold || 0;

    // ---- Held slot (never more than one) ----
    const hand = document.getElementById("inv-hand-slot");
    const w = p.equipped ? Constants.WEAPONS[p.equipped] : null;
    if (w) {
      const lv = Engine.getWeaponLevel(state, w.id);
      const dmg = Engine.getWeaponDamage(state, w.id);
      const sub = w.consumeType === "durability"
        ? `耐久 ${p.durability[w.id] || 0}/${Engine.getMaxDurability(state, w.id)}`
        : `${w.ammoName} ${p.ammo[w.ammoKey] || 0}`;
      hand.className = "inv-slot filled";
      hand.innerHTML = `
        <span class="px-sprite" style="width:84px;height:84px;background-image:url('${WEAPON_ICONS[w.id] || ""}');background-size:contain;background-position:center;"></span>
        <span class="slot-name">${w.name}</span>
        <span class="slot-lv">Lv.${lv} · 伤害 ${dmg}</span>
        <span class="slot-sub">${sub}</span>
      `;
    } else {
      hand.className = "inv-slot";
      hand.innerHTML = `
        <span class="slot-name">空手</span>
        <span class="slot-sub">伤害 8 · 按 E 打造大刀</span>
      `;
    }

    // ---- Weapons in bag ----
    const wg = document.getElementById("inv-weapons");
    wg.innerHTML = "";
    Constants.WEAPON_ORDER.forEach((wid) => {
      const spec = Constants.WEAPONS[wid];
      const unlocked = p.unlockedWeapons.indexOf(wid) >= 0;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = `inv-cell${p.equipped === wid ? " active" : ""}${unlocked ? "" : " locked"}`;
      cell.title = unlocked ? `${spec.name} Lv.${Engine.getWeaponLevel(state, wid)} · 伤害 ${Engine.getWeaponDamage(state, wid)}` : "尚未解锁";
      cell.innerHTML = `
        <span class="px-sprite" style="width:44px;height:44px;background-image:url('${WEAPON_ICONS[wid] || ""}');background-size:contain;background-position:center;"></span>
        <span class="cell-name">${spec.name}</span>
        <span class="cell-sub">${unlocked ? `Lv.${Engine.getWeaponLevel(state, wid)} · 伤害 ${Engine.getWeaponDamage(state, wid)}` : "未解锁"}</span>
      `;
      if (unlocked) {
        cell.addEventListener("click", () => {
          AudioMgr.unlock();
          Engine.selectWeapon(state, wid);
          handleEngineEvents(state.events);
          state.events = [];
          renderInventory();
          syncHud();
        });
      } else {
        cell.disabled = true;
      }
      wg.appendChild(cell);
    });

    // ---- Consumable resources (never held) ----
    const rg = document.getElementById("inv-resources");
    rg.innerHTML = "";
    const resList = [
      { key: "wood", name: "木材", cell: 0 },
      { key: "stone", name: "石块", cell: 1 },
      { key: "iron", name: "铁矿", cell: 2 },
      { key: "gold", name: "金币", coin: true }
    ];
    resList.forEach((r) => {
      const cell = document.createElement("div");
      cell.className = "inv-cell";
      cell.style.cursor = "default";
      const art = r.coin
        ? `<span class="inv-coin"><i></i></span>`
        : `<span class="px-sprite" style="width:44px;height:44px;background-image:url('assets/generated/icons.png');background-size:700% 100%;background-position:${spritePos(r.cell, 7)};"></span>`;
      cell.innerHTML = `${art}
        <span class="cell-name">${r.name}</span>
        <span class="cell-count">×${state.inventory[r.key] || 0}</span>`;
      rg.appendChild(cell);
    });

    // ---- Placeable items in bag ----
    const ig = document.getElementById("inv-items");
    ig.innerHTML = "";
    ["workbench", "anvil", "wall", "turret", "brazier"].forEach((kind) => {
      const spec = Constants.BUILDINGS[kind];
      if (!spec) return;
      const count = p.items[kind] || 0;
      const cell = document.createElement("button");
      cell.type = "button";
      cell.className = `inv-cell${count > 0 ? "" : " locked"}`;
      cell.innerHTML = `
        ${count > 0 ? `<span class="cell-count">×${count}</span>` : ""}
        <div style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;">${renderRecipePreviewHtml(kind)}</div>
        <span class="cell-name">${spec.name}</span>
        <span class="cell-sub">${count > 0 ? "点击进入放置" : "背包暂无"}</span>
      `;
      if (count > 0) {
        cell.addEventListener("click", () => {
          AudioMgr.unlock();
          setInvOpen(false);
          ui.buildKind = kind;
          syncHud();
        });
      } else {
        cell.disabled = true;
      }
      ig.appendChild(cell);
    });
  }

  function renderAnvilModal() {
    if (!state) return;
    document.getElementById("anvil-wood").textContent = state.inventory.wood;
    document.getElementById("anvil-stone").textContent = state.inventory.stone;
    document.getElementById("anvil-iron").textContent = state.inventory.iron;

    const near = Engine.isNearAnvil(state);
    document.getElementById("anvil-status").innerHTML = `
      <span class="st-badge ${near ? "ok" : "warn"}">
        <span class="px-sprite px-icon sm" style="background-position:${spritePos(6, 7)};"></span>
        铁砧：${near ? "已靠近" : "请走近铁砧"}
      </span>
      <span class="st-badge ok">🔧 修理 · 🏹 弹药 · ⚒ 武器升级（下一步开放）</span>
    `;

    // ---- Weapon upgrades (BAL-002): always show 当前 → 升级后 ----
    const upGrid = document.getElementById("anvil-upgrades");
    upGrid.innerHTML = "";
    const order = Constants.WEAPON_ORDER;
    for (let i = 0; i < order.length; i++) {
      const wid = order[i];
      const info = Engine.getWeaponUpgradeInfo(state, wid);
      if (!info) continue;
      const w = Constants.WEAPONS[wid];
      const cur = Engine.getWeaponStats(state, wid);
      const nxt = info.maxed ? null : Engine.getWeaponStats(state, wid, info.nextLevel);
      const levelBadge = info.owned ? `Lv.${info.level}` : "未解锁";

      let numsHtml;
      if (!info.owned) {
        numsHtml = `<div class="upg-nums"><span class="dim">先在背包工作台解锁，之后可来这里升到 Lv.${info.maxLevel}</span></div>`;
      } else if (nxt) {
        const rows = [];
        rows.push(`伤害 当前 <b>${cur.damage}</b> → 升级后 <b class="up">${nxt.damage}</b>`);
        rows.push(`威力倍率 ${pctText(cur.pct)} → ${pctText(nxt.pct)}`);
        if (nxt.maxDurability !== cur.maxDurability) rows.push(`耐久上限 ${cur.maxDurability} → ${nxt.maxDurability}`);
        if (Math.abs(nxt.cooldown - cur.cooldown) > 1e-6) rows.push(`攻击间隔 ${cur.cooldown.toFixed(2)}s → ${nxt.cooldown.toFixed(2)}s`);
        if (nxt.pellets !== cur.pellets) rows.push(`单次弹丸 ${cur.pellets} → ${nxt.pellets} 发`);
        numsHtml = `<div class="upg-nums">${rows.join("<br>")}</div>`;
      } else {
        const bits = [`伤害 <b>${cur.damage}</b>（倍率 ${pctText(cur.pct)}）`];
        if (cur.maxDurability) bits.push(`耐久上限 ${cur.maxDurability}`);
        if (w.mode === "spread") bits.push(`单次弹丸 ${cur.pellets} 发`);
        numsHtml = `<div class="upg-nums">${bits.join(" · ")} <span class="dim">· 已达满级</span></div>`;
      }

      const costHtml = info.cost ? renderCostRowHtml(info.cost, state.inventory) : "";
      const btnHtml = info.owned && !info.maxed
        ? `<button class="tile-btn primary" data-upgrade-id="${wid}" ${info.canUpgrade ? "" : "disabled"}>${
            info.canUpgrade ? `升级到 Lv.${info.nextLevel}` : info.label
          }</button>`
        : `<button class="tile-btn" disabled>${info.label}</button>`;

      const row = document.createElement("div");
      row.className = `upg-row${info.canUpgrade ? " ready" : " blocked"}`;
      row.innerHTML = `
        <div class="upg-icon">${renderRecipePreviewHtml(wid)}</div>
        <div class="upg-main">
          <div class="upg-title">${w.name}<span class="upg-lv${info.owned ? "" : " lock"}">${levelBadge}</span></div>
          ${numsHtml}
        </div>
        <div class="upg-side">
          <div class="upg-cost">${costHtml}</div>
          ${btnHtml}
        </div>
      `;
      upGrid.appendChild(row);
    }
    upGrid.querySelectorAll("[data-upgrade-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        AudioMgr.unlock();
        Engine.upgradeWeaponLevel(state, btn.dataset.upgradeId);
        handleEngineEvents(state.events);
        state.events = [];
        renderAnvilModal();
        syncHud();
      });
    });

    const grid = document.getElementById("anvil-sections");
    grid.innerHTML = "";
    const list = Constants.RECIPES.filter((r) => r.station === "anvil");
    for (let i = 0; i < list.length; i++) {
      grid.appendChild(buildRecipeTile(list[i], Engine.getRecipeStatus(state, list[i].id)));
    }
    bindRecipeTiles(grid, renderAnvilModal);
  }

  function syncAudioControls() {
    const muted = AudioMgr.isMuted();
    const pct = Math.round(AudioMgr.getVolume() * 100);
    const muteBtn = document.getElementById("btn-mute");
    if (muteBtn) muteBtn.textContent = muted ? "🔇 静音" : "🔊 音效";
    document.getElementById("opt-mute").textContent = muted ? "🔇 已静音（点此开启）" : "🔊 声音开启";
    document.getElementById("opt-volume").value = String(pct);
    document.getElementById("opt-volume-val").textContent = `${pct}%`;
  }

  function renderPauseModal() {
    syncAudioControls();
    const allIds = Object.keys(Constants.ACHIEVEMENTS);
    const unlockedCount = state.achievements.length;
    document.getElementById("pause-ach-summary").textContent = `🏆 成就解锁进度（${unlockedCount} / ${allIds.length}）`;
    const listEl = document.getElementById("pause-ach-list");
    listEl.innerHTML = "";
    for (let i = 0; i < allIds.length; i++) {
      const id = allIds[i];
      const ach = Constants.ACHIEVEMENTS[id];
      const unlocked = state.achievements.indexOf(id) >= 0;
      const card = document.createElement("div");
      card.className = `ach-item${unlocked ? " unlocked" : ""}`;
      card.innerHTML = `
        <div class="ach-item-title">${unlocked ? "✅" : "🔒"} ${ach.title}</div>
        <div class="ach-item-desc">${ach.desc}</div>
      `;
      listEl.appendChild(card);
    }
  }

  const CRAFT_TABS = ["build", "weapon", "supply"];

  function spritePos(idx, total) {
    if (total <= 1) return "0% 0%";
    return `${((idx / (total - 1)) * 100).toFixed(4)}% 0%`;
  }

  function pctText(v) {
    return `${Math.round((v || 0) * 100)}%`;
  }

  function renderRecipePreviewHtml(id) {
    const propMap = { workbench: 11, wall: 12, turret: 13, brazier: 14, anvil: 15 };
    if (propMap[id] !== undefined) {
      return `<span class="px-sprite px-prop" style="background-position:${spritePos(propMap[id], 16)};"></span>`;
    }
    const weaponImgMap = {
      broad_blade: "assets/generated/weapon_broad_blade.png",
      crossbow: "assets/generated/weapon_crossbow.png",
      sun_cannon: "assets/generated/weapon_sun_cannon.png"
    };
    if (weaponImgMap[id]) {
      return `<span class="px-sprite px-weapon" style="background-image:url('${weaponImgMap[id]}');"></span>`;
    }
    const iconMap = { ammo_bolt: 3, ammo_ember: 4, heal: 5, repair_blade: 6 };
    const iconCell = iconMap[id] !== undefined ? iconMap[id] : 0;
    return `<span class="px-sprite px-icon lg" style="background-position:${spritePos(iconCell, 7)};"></span>`;
  }

  function renderCostRowHtml(cost, inventory) {
    const mats = [
      { key: "wood", cell: 0, label: "木材" },
      { key: "stone", cell: 1, label: "石块" },
      { key: "iron", cell: 2, label: "铁矿" }
    ];
    let html = "";
    for (let i = 0; i < mats.length; i++) {
      const m = mats[i];
      const need = cost[m.key] || 0;
      if (need <= 0) continue;
      const lack = (inventory[m.key] || 0) < need;
      html += `<span class="cost-chip${lack ? " lacking" : ""}" title="${m.label} 需 ${need} / 现有 ${inventory[m.key] || 0}">
        <span class="px-sprite px-icon sm" style="background-position:${spritePos(m.cell, 7)};"></span>
        <span>×${need}</span>
      </span>`;
    }
    return html;
  }

  function stationTextOf(r) {
    if (r.station === "workbench") return "需工作台";
    if (r.station === "anvil") return "需铁砧";
    if (r.station === "campfire") return "需篝火";
    return "徒手";
  }

  /** One big-icon tile, shared by the [E] backpack bench and the [Q] anvil panel. */
  function buildRecipeTile(r, st) {
    const actionLabel = r.type === "weapon" ? "打造" : "制作";
    const ownedBadge = r.type === "placeable" && st.owned > 0 ? `<span class="tile-badge">×${st.owned}</span>` : "";
    const lockBadge = st.reason === "locked" ? `<span class="tile-badge lock">🔒</span>` : "";
    const placeBtn = r.type === "placeable" && st.owned > 0
      ? `<button class="tile-btn place" data-place-id="${r.id}">去放置</button>`
      : "";
    const tile = document.createElement("div");
    tile.className = `craft-tile${st.canCraft ? " ready" : " blocked"}`;
    tile.title = `${r.desc} · ${stationTextOf(r)}`;
    tile.innerHTML = `
      ${ownedBadge}${lockBadge}
      <div class="tile-icon">${renderRecipePreviewHtml(r.id)}</div>
      <div class="tile-name">${r.name}</div>
      <div class="tile-cost">${renderCostRowHtml(r.cost, state.inventory)}</div>
      <div class="tile-foot">
        ${placeBtn}
        <button class="tile-btn primary" data-craft-id="${r.id}" ${st.canCraft ? "" : "disabled"}>${st.canCraft ? actionLabel : st.label}</button>
      </div>
    `;
    return tile;
  }

  /** Wire craft / place buttons inside any recipe grid. */
  function bindRecipeTiles(grid, rerender) {
    grid.querySelectorAll("[data-craft-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        AudioMgr.unlock();
        Engine.craftRecipe(state, btn.dataset.craftId);
        handleEngineEvents(state.events);
        state.events = [];
        rerender();
        syncHud();
      });
    });

    grid.querySelectorAll("[data-place-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const kind = btn.dataset.placeId;
        setCraftOpen(false);
        setAnvilOpen(false);
        ui.buildKind = kind;
        syncHud();
      });
    });
  }

  function renderCraftModal() {
    if (!state) return;
    document.getElementById("craft-wood").textContent = state.inventory.wood;
    document.getElementById("craft-stone").textContent = state.inventory.stone;
    document.getElementById("craft-iron").textContent = state.inventory.iron;

    document.querySelectorAll("[data-craft-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.craftTab === ui.craftTab);
    });

    const hasBench = Engine.getWorkbenches(state).length > 0;
    const nearBench = Engine.isNearWorkbench(state);
    const nearCamp = Engine.isNearCampfire(state);
    const stationsEl = document.getElementById("craft-stations");
    stationsEl.innerHTML = `
      <span class="st-badge ok">✋ 徒手：随时可造</span>
      <span class="st-badge ${nearBench ? "ok" : "warn"}">
        <span class="px-sprite px-icon sm" style="background-position:${spritePos(6, 7)};"></span>
        工作台：${nearBench ? "已靠近，高阶配方已解锁" : (hasBench ? "请走近工作台" : "需先制作并放置工作台")}
      </span>
      <span class="st-badge ${nearCamp ? "ok" : "warn"}">
        <span class="px-sprite px-icon sm" style="background-position:${spritePos(5, 7)};"></span>
        篝火：${nearCamp ? "已靠近，可疗伤" : "请走近篝火"}
      </span>
    `;

    const grid = document.getElementById("craft-sections");
    grid.innerHTML = "";
    const list = Constants.RECIPES.filter((r) => r.category === ui.craftTab && r.station !== "anvil");
    for (let i = 0; i < list.length; i++) {
      grid.appendChild(buildRecipeTile(list[i], Engine.getRecipeStatus(state, list[i].id)));
    }

    bindRecipeTiles(grid, renderCraftModal);
  }

  function toggleBuild(kind) {
    if (!state || state.status !== "playing" || ui.paused || ui.craftOpen || ui.anvilOpen || ui.invOpen || ui.gachaOpen || ui.buffOpen) return;
    AudioMgr.unlock();
    if (ui.buildKind === kind) {
      ui.buildKind = null;
      return;
    }
    const spec = Constants.BUILDINGS[kind];
    if ((state.player.items[kind] || 0) <= 0) {
      AudioMgr.playEvent({ type: "error" });
      renderer.consumeEvents([{
        type: "error",
        message: `背包暂无${spec.name} · 按 E 打开背包工作台制作`,
        x: state.player.x,
        y: state.player.y
      }]);
      return;
    }
    ui.buildKind = kind;
  }

  const WEAPON_ICONS = {
    broad_blade: "assets/generated/weapon_broad_blade.png",
    crossbow: "assets/generated/weapon_crossbow.png",
    sun_cannon: "assets/generated/weapon_sun_cannon.png"
  };

  // Bottom-right floating weapon status: durability bar / ammo count.
  // Hidden on the title screen, shows a bare-hand hint while unarmed.
  function syncWeaponCorner(p, w) {
    const el = document.getElementById("hud-weapon-corner");
    if (!el) return;
    if (!state || state.status !== "playing") {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");

    const iconEl = document.getElementById("wc-icon");
    const nameEl = document.getElementById("wc-name");
    const fillEl = document.getElementById("wc-fill");
    const valEl = document.getElementById("wc-value");

    if (!w) {
      el.classList.add("empty");
      iconEl.style.backgroundImage = "none";
      nameEl.textContent = "空手";
      fillEl.style.width = "0%";
      fillEl.className = "wc-fill";
      valEl.textContent = "按 E 打造大刀";
      const dmgEl2 = document.getElementById("wc-dmg");
      if (dmgEl2) dmgEl2.textContent = "伤害 8（徒手）";
      return;
    }

    el.classList.remove("empty");
    iconEl.style.backgroundImage = `url('${WEAPON_ICONS[w.id] || ""}')`;
    nameEl.textContent = `${w.name} Lv.${Engine.getWeaponLevel(state, w.id)}`;
    const dmgEl = document.getElementById("wc-dmg");
    if (dmgEl) dmgEl.textContent = `伤害 ${Engine.getWeaponDamage(state, w.id)}`;

    if (w.consumeType === "durability") {
      const maxDur = Engine.getMaxDurability(state, w.id);
      const cur = p.durability[w.id] || 0;
      const ratio = maxDur > 0 ? Math.max(0, Math.min(1, cur / maxDur)) : 0;
      fillEl.style.width = `${ratio * 100}%`;
      fillEl.className = `wc-fill${ratio <= 0.25 ? " low" : ""}`;
      valEl.textContent = `耐久 ${cur}/${maxDur}`;
    } else {
      const ammo = p.ammo[w.ammoKey] || 0;
      const full = Math.max(1, w.unlockAmmo || 20);
      fillEl.style.width = `${Math.max(0, Math.min(1, ammo / full)) * 100}%`;
      fillEl.className = `wc-fill${ammo <= 3 ? " low" : ""}`;
      valEl.textContent = `${w.ammoName} ${ammo}`;
    }
  }

  /* ==================== BUFF LIST PANEL (P) ==================== */

  function setBuffOpen(open) {
    if (!state || state.status !== "playing") return;
    ui.buffOpen = Boolean(open);
    if (ui.buffOpen) {
      ui.paused = false;
      ui.craftOpen = false;
      ui.anvilOpen = false;
      ui.invOpen = false;
      ui.gachaOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      ["overlay-pause", "overlay-craft", "overlay-anvil", "overlay-inventory", "overlay-gacha"].forEach((id) => {
        document.getElementById(id).classList.add("hidden");
      });
      renderBuffPanel();
    }
    document.getElementById("overlay-buffs").classList.toggle("hidden", !ui.buffOpen);
  }

  function renderBuffPanel() {
    const list = Engine.getActiveBuffDetails(state);
    const box = document.getElementById("buff-list");
    const emptyEl = document.getElementById("buff-empty");
    box.innerHTML = "";
    if (emptyEl) emptyEl.style.display = list.length ? "none" : "block";
    for (let i = 0; i < list.length; i++) {
      const b = list[i];
      const row = document.createElement("div");
      row.className = `buff-row ${b.kind}`;
      const stack = b.stacks > 1 ? `<span class="buff-row-stack">×${b.stacks}</span>` : "";
      const icon = b.kind === "nerf" ? "☠" : "✦";
      row.innerHTML = `<span class="buff-row-name">${icon} ${b.name}</span>${stack}<span class="buff-row-desc">${b.desc}</span>`;
      box.appendChild(row);
    }
  }

  // Active buff / debuff chips (top-left). Six are shown, the rest are summarized.
  function syncBuffHud() {
    const el = document.getElementById("hud-buffs");
    if (!el || !state) return;
    const list = state.buffs || [];
    if (!list.length) {
      if (el.innerHTML !== "") el.innerHTML = "";
      return;
    }
    let html = "";
    const shown = list.slice(0, 6);
    for (let i = 0; i < shown.length; i++) {
      const b = shown[i];
      const def = Constants.BUFFS[b.id];
      const icon = b.kind === "nerf" ? "☠" : "✦";
      const stacks = b.stacks > 1 ? ` <span class="st">×${b.stacks}</span>` : "";
      html += `<span class="buff-chip ${b.kind}" title="${def ? def.desc : ""}">${icon} ${b.name}${stacks}</span>`;
    }
    if (list.length > 6) html += `<span class="buff-chip">+${list.length - 6}</span>`;
    html += `<button class="buff-chip buff-more" data-buff-open="1" title="查看全部 buff 说明">P 查看全部</button>`;
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  function syncHud() {
    if (!state) return;
    const p = state.player;
    syncBuffHud();

    const w = p.equipped ? Constants.WEAPONS[p.equipped] : null;
    syncWeaponCorner(p, w);

    // 触屏「交互」按钮显示当前能交互的对象名（无目标=工作台）
    const interactBtn = document.getElementById("tbtn-interact");
    if (interactBtn && ui.inputMode === "touch") {
      const interactTarget = Engine.getInteractTarget(state);
      interactBtn.textContent = interactTarget === "anvil" ? "铁砧"
        : (interactTarget === "npc" ? "抽卡" : "工作台");
    }

    // 放置模式提示：只在拿着建筑准备放下时出现
    const placeHint = document.getElementById("place-hint");
    if (placeHint) placeHint.classList.toggle("hidden", !ui.buildKind);

    // 低血反馈：屏幕四周红色脉动
    const vig = document.getElementById("lowhp-vignette");
    if (vig) {
      const ratio = p.maxHp > 0 ? p.hp / p.maxHp : 1;
      if (ratio < 0.3 && state.status === "playing") {
        const pulse = 0.45 + 0.3 * Math.abs(Math.sin(state.timeSec * 2.4));
        const deep = ratio < 0.15 ? 1.25 : 1;
        vig.style.opacity = String(Math.min(1, pulse * deep));
      } else {
        vig.style.opacity = "0";
      }
    }
  }

  /* ==================== 饥荒式时钟（右上角） ==================== */

  const CLOCK = {
    size: 168,          // 内部分辨率，CSS 缩到 84px
    center: 84,
    outer: 62,
    inner: 44,
    icon: 14
  };

  // 三段按 12 小时制分配角度：白天 12:00→6:00（180°）、黄昏 6:00→9:00（90°）、黑夜 9:00→12:00（90°）
  const CLOCK_SEGMENTS = [
    { phase: "day", start: 0, span: 180, color: "#f5c451", dim: "#8a6b28" },
    { phase: "dusk", start: 180, span: 90, color: "#e07a3a", dim: "#7d431e" },
    { phase: "night", start: 270, span: 90, color: "#4b4a86", dim: "#2b2a4d" }
  ];

  function clockAngleForPhase() {
    // 角度从 12 点方向顺时针；day 起点 0°
    const seg = CLOCK_SEGMENTS.find((s) => s.phase === state.phase) || CLOCK_SEGMENTS[0];
    const dur = Math.max(0.001, state.phaseDuration || 1);
    const t = Math.max(0, Math.min(1, 1 - state.phaseTimer / dur));
    return seg.start + seg.span * t;
  }

  function drawClockIcon(c, phase) {
    const cx = CLOCK.center;
    const cy = CLOCK.center;
    const r = CLOCK.icon;
    c.save();
    if (phase === "day") {
      c.fillStyle = "#fde047";
      c.beginPath();
      c.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = "#fde047";
      for (let i = 0; i < 4; i++) {
        const ang = (i * Math.PI) / 2;
        c.fillRect(
          Math.round(cx + Math.cos(ang) * r * 0.82) - 1,
          Math.round(cy + Math.sin(ang) * r * 0.82) - 2,
          2,
          4
        );
      }
    } else if (phase === "dusk") {
      c.fillStyle = "#fbbf24";
      c.beginPath();
      c.arc(cx, cy + 3, r * 0.7, Math.PI, Math.PI * 2);
      c.fill();
      c.fillStyle = "#e07a3a";
      c.fillRect(cx - r, cy + 4, r * 2, 2);
    } else {
      c.fillStyle = "#e2e8f0";
      c.beginPath();
      c.arc(cx, cy, r * 0.66, 0, Math.PI * 2);
      c.fill();
      c.globalCompositeOperation = "destination-out";
      c.beginPath();
      c.arc(cx + r * 0.34, cy - r * 0.18, r * 0.58, 0, Math.PI * 2);
      c.fill();
      c.globalCompositeOperation = "source-over";
    }
    c.restore();
  }

  function renderClock() {
    const el = document.getElementById("clock-canvas");
    if (!el || !state) return;
    const c = el.getContext("2d");
    const S = CLOCK.size;
    const cx = CLOCK.center;
    c.clearRect(0, 0, S, S);
    c.imageSmoothingEnabled = false;

    // 底盘
    c.fillStyle = "rgba(18, 15, 13, 0.92)";
    c.beginPath();
    c.arc(cx, cx, CLOCK.outer + 8, 0, Math.PI * 2);
    c.fill();

    // 三段环
    for (let i = 0; i < CLOCK_SEGMENTS.length; i++) {
      const seg = CLOCK_SEGMENTS[i];
      const active = seg.phase === state.phase;
      c.beginPath();
      c.arc(
        cx, cx, (CLOCK.outer + CLOCK.inner) / 2,
        ((seg.start - 90) * Math.PI) / 180,
        ((seg.start + seg.span - 90) * Math.PI) / 180
      );
      c.strokeStyle = active ? seg.color : seg.dim;
      c.lineWidth = active ? CLOCK.outer - CLOCK.inner : CLOCK.outer - CLOCK.inner - 8;
      c.stroke();
    }

    // 指针
    const ang = ((clockAngleForPhase() - 90) * Math.PI) / 180;
    c.save();
    c.translate(cx, cx);
    c.rotate(ang);
    c.fillStyle = "#f8fafc";
    c.fillRect(0, -2, CLOCK.outer - 6, 4);
    c.fillStyle = "#f97316";
    c.fillRect(CLOCK.outer - 12, -3, 6, 6);
    c.restore();

    // 中心圆 + 图标 + 天数
    c.fillStyle = "#120f0d";
    c.beginPath();
    c.arc(cx, cx - 4, CLOCK.inner - 6, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = "#3b3630";
    c.lineWidth = 2;
    c.stroke();

    drawClockIcon(c, state.phase);

    c.fillStyle = "#f1e7d8";
    c.font = "bold 17px Microsoft YaHei, sans-serif";
    c.textAlign = "center";
    c.fillText(`Day ${state.day}`, cx, cx + CLOCK.inner + 12);

    const remain = state.phase === "night"
      ? `剩 ${state.enemies.length + state.waveQueue.length} 怪`
      : `${Math.ceil(Math.max(0, state.phaseTimer))}s`;
    c.fillStyle = "rgba(203, 213, 225, 0.8)";
    c.font = "11px Microsoft YaHei, sans-serif";
    c.fillText(remain, cx, cx + CLOCK.inner + 27);
    c.textAlign = "left";
  }

  /* ==================== 首次进入的全屏提示 ==================== */

  let firstHintShown = false;
  function maybeShowFirstHint() {
    if (firstHintShown) return;
    if (!state || state.status !== "playing") return;
    firstHintShown = true;
    const el = document.getElementById("first-hint");
    if (!el) return;
    el.classList.remove("hidden");
    setTimeout(() => el.classList.add("hidden"), 4200);
  }


  /* ==================== DEV CHEAT CONSOLE (~) ==================== */

  const CHEAT_HELP = [
    "help / ?              显示本帮助",
    "mats [n]              木材 · 石块 · 铁矿 各 +n（默认 9999）",
    "gold [n]              金币 +n（默认 9999）",
    "wood|stone|iron [n]   单项材料 +n",
    "weapon <blade|crossbow|cannon>   解锁并装备（附赠弹药）",
    "buff <id>             施加一个 buff / debuff",
    "buffs                 列出全部 buff id",
    "clear                 清空 buff",
    "heal                  回满生命",
    "kill                  清空当夜所有怪物",
    "night                 立刻跳到黑夜",
    "god                   无敌开 / 关",
    "close                 关闭控制台"
  ];

  function cheatLog(text, cls) {
    const el = document.getElementById("cheat-log");
    if (!el) return;
    const line = document.createElement("div");
    if (cls) line.className = cls;
    line.textContent = text;
    el.appendChild(line);
    while (el.children.length > 10) el.removeChild(el.firstChild);
    el.scrollTop = el.scrollHeight;
  }

  function setCheatOpen(open) {
    if (!state) return;
    ui.cheatOpen = Boolean(open);
    const el = document.getElementById("cheat-console");
    const input = document.getElementById("cheat-input");
    el.classList.toggle("hidden", !ui.cheatOpen);
    if (ui.cheatOpen) {
      ui.paused = false;
      ui.craftOpen = false;
      ui.anvilOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-craft").classList.add("hidden");
      document.getElementById("overlay-anvil").classList.add("hidden");
      document.getElementById("overlay-pause").classList.add("hidden");
      cheatLog("输入 help 查看指令", "cc-dim");
      input.value = "";
      input.focus();
    } else {
      input.blur();
    }
  }

  function cheatWeapon(rawId) {
    const alias = {
      blade: "broad_blade",
      broad: "broad_blade",
      broad_blade: "broad_blade",
      crossbow: "crossbow",
      bow: "crossbow",
      cannon: "sun_cannon",
      sun_cannon: "sun_cannon"
    };
    const w = Constants.WEAPONS[alias[rawId] || rawId];
    if (!w || w.id === "unarmed") return "没有这把武器：blade / crossbow / cannon";
    if (state.player.unlockedWeapons.indexOf(w.id) === -1) state.player.unlockedWeapons.push(w.id);
    if (!state.player.weaponLevels) state.player.weaponLevels = {};
    state.player.weaponLevels[w.id] = state.player.weaponLevels[w.id] || 1;
    if (w.consumeType === "durability") state.player.durability[w.id] = Engine.getMaxDurability(state, w.id);
    if (w.consumeType === "ammo") state.player.ammo[w.ammoKey] = (state.player.ammo[w.ammoKey] || 0) + (w.unlockAmmo || 16);
    Engine.selectWeapon(state, w.id);
    return `已解锁并装备 ${w.name}`;
  }

  function runCheatCommand(raw) {
    const text = String(raw || "").trim();
    if (!text) return;
    cheatLog("> " + text, "cc-dim");
    const parts = text.split(/\s+/);
    const cmd = parts[0].toLowerCase();
    const arg = parts[1];
    const amount = (() => {
      const v = Number(arg);
      return Number.isFinite(v) && v > 0 ? Math.floor(v) : 9999;
    })();

    let msg = "";
    let err = false;

    if (cmd === "help" || cmd === "?" || cmd === "帮助") {
      CHEAT_HELP.forEach((line) => cheatLog(line, "cc-dim"));
    } else if (cmd === "mats" || cmd === "材料" || cmd === "资源") {
      ["wood", "stone", "iron"].forEach((k) => { state.inventory[k] = (state.inventory[k] || 0) + amount; });
      msg = `木材 / 石块 / 铁矿 各 +${amount}`;
    } else if (cmd === "gold" || cmd === "金币") {
      state.inventory.gold = (state.inventory.gold || 0) + amount;
      msg = `金币 +${amount}`;
    } else if (cmd === "wood" || cmd === "木") {
      state.inventory.wood = (state.inventory.wood || 0) + amount;
      msg = `木材 +${amount}`;
    } else if (cmd === "stone" || cmd === "石") {
      state.inventory.stone = (state.inventory.stone || 0) + amount;
      msg = `石块 +${amount}`;
    } else if (cmd === "iron" || cmd === "铁") {
      state.inventory.iron = (state.inventory.iron || 0) + amount;
      msg = `铁矿 +${amount}`;
    } else if (cmd === "weapon" || cmd === "武器") {
      msg = cheatWeapon(arg || "");
    } else if (cmd === "buff") {
      const def = arg ? Constants.BUFFS[arg] : null;
      if (!def) {
        msg = "用法：buff <id>（可用 id 见 buffs）";
        err = true;
      } else {
        Engine.addBuff(state, arg);
        msg = `获得「${def.name}」`;
      }
    } else if (cmd === "buffs") {
      cheatLog(Object.keys(Constants.BUFFS)
        .map((id) => `${id}（${Constants.BUFFS[id].name}·${Constants.BUFFS[id].kind === "nerf" ? "减益" : "增益"}）`)
        .join("、"), "cc-dim");
    } else if (cmd === "clear") {
      Engine.clearBuffs(state);
      msg = "已清空全部 buff / debuff";
    } else if (cmd === "heal" || cmd === "回血") {
      state.player.hp = state.player.maxHp;
      msg = "生命已回满";
    } else if (cmd === "kill" || cmd === "清怪") {
      const n = state.enemies.length + state.waveQueue.length;
      state.enemies.length = 0;
      state.waveQueue.length = 0;
      msg = `已清空 ${n} 只怪物`;
    } else if (cmd === "night" || cmd === "入夜") {
      Engine.skipToNight(state);
      msg = "已跳到黑夜";
    } else if (cmd === "god" || cmd === "无敌") {
      ui.godMode = !ui.godMode;
      msg = ui.godMode ? "无敌已开启" : "无敌已关闭";
    } else if (cmd === "close" || cmd === "exit" || cmd === "关闭") {
      setCheatOpen(false);
      return;
    } else {
      msg = `未知指令：${cmd}（输入 help 查看）`;
      err = true;
    }

    if (msg) cheatLog(msg, err ? "cc-err" : "cc-ok");
    handleEngineEvents(state.events);
    state.events = [];
    syncHud();
  }

  document.getElementById("cheat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      // Enter/Escape must not bubble to the window handler: otherwise the same
      // ESC that closes the console immediately opens the pause menu too.
      e.preventDefault();
      e.stopPropagation();
      const input = e.target;
      runCheatCommand(input.value);
      input.value = "";
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setCheatOpen(false);
    }
  });

  /* ==================== NPC DIALOGUE (SYS-004) ==================== */

  function advanceDialogue() {
    if (!state || !Engine.isDialogueActive(state)) return;
    const line = Engine.getDialogueLine(state);
    if (!line) return;
    // First click/space reveals the whole line, the next one moves on
    if (line.style !== "bubble" && ui.dlgChars < line.text.length) {
      ui.dlgChars = line.text.length;
      syncDialogue(0);
      return;
    }
    AudioMgr.unlock();
    Engine.dialogueNext(state);
    handleEngineEvents(state.events);
    state.events = [];
  }

  function syncDialogue(dt) {
    const el = document.getElementById("dialogue-banner");
    if (!el) return;
    const line = state ? Engine.getDialogueLine(state) : null;
    if (!line) {
      if (!el.classList.contains("hidden")) el.classList.add("hidden");
      ui.dlgKey = "";
      ui.dlgChars = 0;
      return;
    }
    const key = `${state.dialogue.id}:${state.dialogue.index}`;
    if (ui.dlgKey !== key) {
      ui.dlgKey = key;
      ui.dlgChars = 0;
    }
    ui.dlgChars = Math.min(line.text.length, ui.dlgChars + Math.max(0, dt) * 42);

    // Bubble-style lines are rendered on the canvas above the NPC, not in the banner
    if (line.style === "bubble") {
      if (!el.classList.contains("hidden")) el.classList.add("hidden");
      return;
    }

    el.classList.remove("hidden");
    document.getElementById("dlg-name").textContent = (state.npc && state.npc.name) || "守夜人";
    document.getElementById("dlg-text").textContent = line.text.slice(0, Math.floor(ui.dlgChars));
    document.getElementById("dlg-hint").textContent = ui.dlgChars < line.text.length
      ? "左键 / 空格 立刻显示全文 · 长按 C 跳过"
      : "左键 / 空格 继续 · 长按 C 跳过";
  }

  /* ==================== GACHA PANEL (SYS-005) ==================== */

  const GACHA_KIND_LABEL = { buff: "增益", nerf: "减益", supply: "补给", weapon: "武器" };

  function setGachaOpen(open) {
    if (!state || state.status !== "playing") return;
    ui.gachaOpen = Boolean(open);
    if (ui.gachaOpen) {
      ui.paused = false;
      ui.craftOpen = false;
      ui.anvilOpen = false;
      ui.invOpen = false;
      ui.buildKind = null;
      clearTransientInputs();
      document.getElementById("overlay-pause").classList.add("hidden");
      document.getElementById("overlay-craft").classList.add("hidden");
      document.getElementById("overlay-anvil").classList.add("hidden");
      document.getElementById("overlay-inventory").classList.add("hidden");
      renderGacha();
    }
    document.getElementById("overlay-gacha").classList.toggle("hidden", !ui.gachaOpen);
  }

  function renderGacha() {
    if (!state) return;
    const status = Engine.getGachaStatus(state);
    document.getElementById("gacha-gold").textContent = String(status.gold);
    const grid = document.getElementById("gacha-cards");
    const logEl = document.getElementById("gacha-log");
    const drawBtn = document.getElementById("btn-draw-gacha");
    grid.innerHTML = "";

    const cards = state.gacha.pending || ui.gachaLast;

    if (!cards) {
      for (let i = 0; i < 3; i++) {
        const slot = document.createElement("div");
        slot.className = "gcard";
        slot.style.opacity = "0.22";
        slot.innerHTML = `<div class="gcard-inner"><div class="gface gback">🎲</div></div>`;
        grid.appendChild(slot);
      }
      logEl.className = "gacha-log";
      logEl.textContent = !status.unlocked
        ? "抽卡尚未解锁：守过第一夜，第二天 NPC 就会带着它回来"
        : (status.gold < status.cost
          ? `金币不足（需要 ${status.cost}，现有 ${status.gold}）`
          : "三张盖牌，挑一张翻开");
      drawBtn.textContent = `开始抽卡（${status.cost} 金币）`;
      drawBtn.disabled = !status.canDraw;
      return;
    }

    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      const picked = ui.gachaPicked;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "gcard";
      if (picked === i) btn.classList.add("flipped", card.type);
      else if (picked >= 0) btn.classList.add("dim", card.type);
      btn.innerHTML = `
        <div class="gcard-inner">
          <div class="gface gback">🎲</div>
          <div class="gface gfront">
            <span class="gkind ${card.type}">${GACHA_KIND_LABEL[card.type] || ""}</span>
            <span class="gname">${card.name}</span>
            <span class="gdesc">${card.desc}</span>
          </div>
        </div>`;
      if (picked < 0) {
        btn.addEventListener("click", () => {
          AudioMgr.unlock();
          ui.gachaLast = state.gacha.pending ? state.gacha.pending.slice() : null;
          Engine.pickGachaCard(state, i);
          ui.gachaPicked = i;
          handleEngineEvents(state.events);
          state.events = [];
          renderGacha();
          syncHud();
        });
      } else {
        btn.disabled = true;
      }
      grid.appendChild(btn);
    }

    if (ui.gachaPicked < 0) {
      logEl.className = "gacha-log";
      logEl.textContent = "挑一张翻开";
      drawBtn.disabled = true;
      drawBtn.textContent = "请先选一张";
    } else {
      const card = cards[ui.gachaPicked];
      logEl.className = `gacha-log ${card.type}`;
      logEl.textContent = `拿到「${card.name}」—— ${card.desc}`;
      drawBtn.disabled = !Engine.getGachaStatus(state).canDraw;
      drawBtn.textContent = "再抽一次";
    }
  }

  /* ==================== INPUT MODE (PC / TOUCH) ==================== */

  const INPUT_MODE_KEY = "embercraft_input_mode";

  function readModeFromUrl() {
    try {
      const p = new URLSearchParams(window.location.search).get("mode");
      if (p === "touch" || p === "pc") return p;
    } catch (_err) {}
    return null;
  }

  function detectTouchDevice() {
    const coarse = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const touchPoints = navigator.maxTouchPoints || 0;
    return Boolean(coarse || touchPoints > 0);
  }

  // 优先级：链接参数 > 设备自动识别（不再让玩家在标题页选）
  function loadInputMode() {
    const fromUrl = readModeFromUrl();
    if (fromUrl) return fromUrl;
    return detectTouchDevice() ? "touch" : "pc";
  }

  function resetStickKnob(knobId) {
    const knob = document.getElementById(knobId);
    if (knob) knob.style.transform = "translate(0px, 0px)";
  }

  function setInputMode(mode, persist) {
    ui.inputMode = mode === "touch" ? "touch" : "pc";
    document.body.classList.toggle("touch-mode", ui.inputMode === "touch");
    updateOrientation();
    const touchEl = document.getElementById("touch-ui");
    if (touchEl) touchEl.classList.toggle("hidden", ui.inputMode !== "touch");
    document.querySelectorAll("[data-input-mode]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.inputMode === ui.inputMode);
    });
    const hintEl = document.getElementById("mode-hint");
    if (hintEl) {
      const fromUrl = readModeFromUrl();
      const auto = detectTouchDevice();
      const label = ui.inputMode === "touch" ? "手机触屏（双摇杆）" : "PC 键鼠";
      const reason = fromUrl
        ? "链接参数指定"
        : (auto ? "检测到触屏设备" : "未检测到触屏设备");
      hintEl.textContent = `操控：${label} · ${reason}`;
    }
    ui.touchMove = { x: 0, y: 0 };
    ui.touchAim = { x: 0, y: 0 };
    ui.touchMoveId = null;
    ui.touchAimId = null;
    resetStickKnob("stick-move-knob");
    resetStickKnob("stick-aim-knob");
    if (persist) {
      try { localStorage.setItem(INPUT_MODE_KEY, ui.inputMode); } catch (_err) {}
    }
  }

  /** 左摇杆 = 移动，右摇杆 = 瞄准（拖出死区即持续开火） */
  function bindStick(elId, knobId, which) {
    const el = document.getElementById(elId);
    const knob = document.getElementById(knobId);
    if (!el || !knob) return;
    const MAX = 56;
    const DEAD = 12;

    function apply(clientX, clientY) {
      const rect = el.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > MAX) {
        dx = (dx / dist) * MAX;
        dy = (dy / dist) * MAX;
      }
      // 假横屏时把屏幕位移转回游戏坐标，摇杆头和输出方向才跟手指一致
      const local = screenVecToGame(dx, dy);
      const len = Math.hypot(local.x, local.y);
      const norm = len < DEAD ? 0 : Math.min(1, len / MAX);
      const nx = len > 0.0001 ? local.x / len : 0;
      const ny = len > 0.0001 ? local.y / len : 0;
      const vec = { x: nx * norm, y: ny * norm };
      if (which === "move") ui.touchMove = vec;
      else ui.touchAim = vec;
      knob.style.transform = `translate(${local.x}px, ${local.y}px)`;
      el.classList.toggle("aiming", which === "aim" && norm > 0.05);
    }

    function release() {
      if (which === "move") { ui.touchMove = { x: 0, y: 0 }; ui.touchMoveId = null; }
      else { ui.touchAim = { x: 0, y: 0 }; ui.touchAimId = null; }
      knob.style.transform = "translate(0px, 0px)";
      el.classList.remove("aiming");
    }

    el.addEventListener("pointerdown", (e) => {
      if (ui.inputMode !== "touch") return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch (_err) {}
      if (which === "move") ui.touchMoveId = e.pointerId;
      else ui.touchAimId = e.pointerId;
      apply(e.clientX, e.clientY);
    });

    el.addEventListener("pointermove", (e) => {
      const owner = which === "move" ? ui.touchMoveId : ui.touchAimId;
      if (owner !== e.pointerId) return;
      e.preventDefault();
      apply(e.clientX, e.clientY);
    });

    el.addEventListener("pointerup", (e) => {
      const owner = which === "move" ? ui.touchMoveId : ui.touchAimId;
      if (owner === e.pointerId) release();
    });
    el.addEventListener("pointercancel", (e) => {
      const owner = which === "move" ? ui.touchMoveId : ui.touchAimId;
      if (owner === e.pointerId) release();
    });
    window.addEventListener("blur", release);
  }

  /** E 键与触屏「E」按钮共用同一套就近交互逻辑 */
  function doInteract() {
    if (!state || state.status !== "playing" || ui.paused) return;
    if (ui.craftOpen || ui.anvilOpen || ui.invOpen || ui.gachaOpen) {
      setCraftOpen(false);
      setAnvilOpen(false);
      setInvOpen(false);
      setGachaOpen(false);
      return;
    }
    const target = Engine.getInteractTarget(state);
    if (target === "anvil") setAnvilOpen(true);
    else if (target === "workbench") setCraftOpen(true);
    else if (target === "npc") setGachaOpen(true);
    else setCraftOpen(true);
  }

  /** 半屏浮动摇杆：手指任意位置按下就成为圆心（左半屏=移动，右半屏=瞄准开火） */
  function bindFloatZone(zoneId, stickId, knobId, which) {
    const zone = document.getElementById(zoneId);
    const stick = document.getElementById(stickId);
    const knob = document.getElementById(knobId);
    if (!zone || !stick || !knob) return;
    const MAX = 56;
    const DEAD = 12;
    let pid = null;
    let base = null;

    function update(clientX, clientY) {
      if (!base) return;
      let dx = clientX - base.x;
      let dy = clientY - base.y;
      const dist = Math.hypot(dx, dy);
      if (dist > MAX) {
        dx = (dx / dist) * MAX;
        dy = (dy / dist) * MAX;
      }
      const local = screenVecToGame(dx, dy);
      const len = Math.hypot(local.x, local.y);
      const norm = len < DEAD ? 0 : Math.min(1, len / MAX);
      const nx = len > 0.0001 ? local.x / len : 0;
      const ny = len > 0.0001 ? local.y / len : 0;
      if (which === "move") ui.touchMove = { x: nx * norm, y: ny * norm };
      else ui.touchAim = { x: nx * norm, y: ny * norm };
      knob.style.transform = `translate(${local.x}px, ${local.y}px)`;
    }

    function end() {
      pid = null;
      base = null;
      if (which === "move") ui.touchMove = { x: 0, y: 0 };
      else ui.touchAim = { x: 0, y: 0 };
      knob.style.transform = "translate(0px, 0px)";
      stick.style.left = "";
      stick.style.top = "";
      stick.style.bottom = "";
    }

    zone.addEventListener("pointerdown", (e) => {
      if (ui.inputMode !== "touch") return;
      if (e.pointerType === "mouse") return;
      e.preventDefault();
      if (!state) return;
      // 对话推进 / 建筑放置优先，不当摇杆用
      if (Engine.isDialogueActive(state)) {
        advanceDialogue();
        return;
      }
      if (state.status === "playing" && !ui.paused && !ui.craftOpen && !ui.anvilOpen
        && !ui.invOpen && !ui.gachaOpen && !ui.cheatOpen && ui.buildKind) {
        updateCursor(e);
        ui.queuedBuild = { kind: ui.buildKind, x: ui.cursorWorld.x, y: ui.cursorWorld.y };
        return;
      }
      pid = e.pointerId;
      try { zone.setPointerCapture(pid); } catch (_err) {}
      const rect = zone.getBoundingClientRect();
      base = { x: e.clientX, y: e.clientY };
      stick.style.left = `${e.clientX - rect.left - 64}px`;
      stick.style.top = `${e.clientY - rect.top - 64}px`;
      stick.style.bottom = "auto";
      update(e.clientX, e.clientY);
    });

    zone.addEventListener("pointermove", (e) => {
      if (e.pointerId !== pid || !base) return;
      e.preventDefault();
      update(e.clientX, e.clientY);
    });
    zone.addEventListener("pointerup", (e) => { if (e.pointerId === pid) end(); });
    zone.addEventListener("pointercancel", (e) => { if (e.pointerId === pid) end(); });
    window.addEventListener("blur", end);
  }

  /** 竖屏 + 触屏模式时，用 CSS 把整个游戏转 90°（假横屏），iOS 也能横着玩 */
  function isFakeLandscape() {
    return document.body.classList.contains("force-landscape");
  }

  function updateOrientation() {
    if (!ui || !ui.inputMode) return;
    const portrait = window.innerHeight > window.innerWidth;
    const shouldRotate = ui.inputMode === "touch" && portrait;
    document.body.classList.toggle("force-landscape", shouldRotate);
    setTimeout(fitCanvas, 60);
  }

  /** 假横屏下把手写坐标换算回画布坐标（画面被顺时针转了 90°） */
  function eventToCanvasPoint(e) {
    const rect = canvas.getBoundingClientRect();
    if (isFakeLandscape()) {
      const nx = (e.clientX - rect.left) / rect.width;
      const ny = (e.clientY - rect.top) / rect.height;
      return { x: ny * canvas.width, y: (1 - nx) * canvas.height };
    }
    return {
      x: ((e.clientX - rect.left) * canvas.width) / rect.width,
      y: ((e.clientY - rect.top) * canvas.height) / rect.height
    };
  }

  /** 假横屏下把屏幕方向向量旋转回游戏坐标 */
  function screenVecToGame(dx, dy) {
    if (!isFakeLandscape()) return { x: dx, y: dy };
    return { x: dy, y: -dx };
  }

  /* ==================== TOUCH INPUT ==================== */

  // 触屏模式下画布上的点按：对话推进 / 建筑放置（攻击由右摇杆负责）
  canvas.addEventListener("pointerdown", (e) => {
    if (ui.inputMode !== "touch") return;
    if (e.pointerType === "mouse") return;
    e.preventDefault();
    updateCursor(e);
    if (!state) return;
    if (Engine.isDialogueActive(state)) {
      advanceDialogue();
      return;
    }
    if (state.status !== "playing" || ui.paused || ui.craftOpen || ui.anvilOpen || ui.invOpen || ui.gachaOpen || ui.cheatOpen) return;
    if (ui.buildKind) {
      ui.queuedBuild = { kind: ui.buildKind, x: ui.cursorWorld.x, y: ui.cursorWorld.y };
    }
  }, { passive: false });

  bindStick("stick-move", "stick-move-knob", "move");
  bindStick("stick-aim", "stick-aim-knob", "aim");
  bindFloatZone("move-zone", "stick-move", "stick-move-knob", "move");
  bindFloatZone("aim-zone", "stick-aim", "stick-aim-knob", "aim");

  document.querySelectorAll("[data-tbtn]").forEach((btn) => {
    // 用 pointerdown 而不是 click：左手摇杆按住时，多指触控下 click 会被浏览器吞掉
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      AudioMgr.unlock();
      const action = btn.dataset.tbtn;
      if (action === "interact") {
        doInteract();
      } else if (action === "bag") {
        if (state && state.status === "playing") setInvOpen(!ui.invOpen);
      } else if (action === "weapon") {
        if (state && state.status === "playing" && !ui.paused) ui.queuedCycle = 1;
      } else if (action === "night") {
        if (state && state.status === "playing" && !ui.paused && state.phase !== "night") {
          ui.queuedSkipNight = true;
        }
      } else if (action === "pause") {
        setPaused(!ui.paused);
      }
    });
  });

  document.querySelectorAll("[data-input-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setInputMode(btn.dataset.inputMode, false); // 仅本次会话生效，下次仍按设备自动识别
      syncAudioControls();
    });
  });

  setInputMode(loadInputMode(), false);

  /* ==================== INPUT LISTENERS ==================== */

  function updateCursor(e) {
    const pt = eventToCanvasPoint(e);
    ui.cursorScreen.x = pt.x;
    ui.cursorScreen.y = pt.y;
    if (renderer) {
      ui.cursorWorld = renderer.screenToWorld(ui.cursorScreen.x, ui.cursorScreen.y);
    }
  }

  canvas.addEventListener("mousemove", updateCursor);

  canvas.addEventListener("mousedown", (e) => { if (ui.inputMode === "touch") return; // 触屏走 pointerdown
    AudioMgr.unlock();
    updateCursor(e);
    if (!state || state.status !== "playing" || ui.paused || ui.craftOpen || ui.anvilOpen || ui.cheatOpen || ui.invOpen || ui.gachaOpen || ui.buffOpen) return;
    if (Engine.isDialogueActive(state)) {
      if (e.button === 0) advanceDialogue();
      return;
    }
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
    if (!state || state.status !== "playing" || ui.paused || ui.craftOpen || ui.anvilOpen || ui.cheatOpen || ui.invOpen || ui.gachaOpen || ui.buffOpen) return;
    e.preventDefault();
    ui.queuedCycle = e.deltaY > 0 ? 1 : -1;
  }, { passive: false });

  window.addEventListener("keydown", (e) => {
    const k = e.key.toLowerCase();
    if (ui.cheatOpen) {
      if (k === "escape") setCheatOpen(false);
      return;
    }
    if (k === "`" || k === "~") {
      if (state && state.status === "playing") {
        e.preventDefault();
        setCheatOpen(true);
      }
      return;
    }
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(k)) {
      e.preventDefault();
    }
    if (state && state.status === "title" && k === "enter") {
      AudioMgr.unlock();
      state.status = "playing";
      document.getElementById("overlay-title").classList.add("hidden");
      return;
    }
    if (!state || state.status !== "playing") return;
    AudioMgr.unlock();

    // NPC dialogue owns the keyboard while it is on screen
    if (Engine.isDialogueActive(state)) {
      if (k === "c") {
        ui.cHoldStart = Date.now();
        return;
      }
      if (k === " " || k === "enter") {
        e.preventDefault();
        advanceDialogue();
        return;
      }
      return;
    }

    if (k === "escape") {
      if (ui.buildKind) {
        ui.buildKind = null;
      } else if (ui.buffOpen) {
        setBuffOpen(false);
      } else if (ui.gachaOpen) {
        setGachaOpen(false);
      } else if (ui.invOpen) {
        setInvOpen(false);
      } else if (ui.anvilOpen) {
        setAnvilOpen(false);
      } else if (ui.craftOpen) {
        setCraftOpen(false);
      } else {
        setPaused(!ui.paused);
      }
      return;
    }
    if (k === "b" && !ui.paused) {
      // Inventory (SYS-002): the main weapon-switching entrance
      if (ui.craftOpen) setCraftOpen(false);
      if (ui.anvilOpen) setAnvilOpen(false);
      setInvOpen(!ui.invOpen);
      return;
    }
    if (k === "e" && !ui.paused) {
      doInteract();
      return;
    }
    if (k === "p") {
      // P：查看当前所有 buff / debuff 的详细说明（左上角也有按钮）
      setBuffOpen(!ui.buffOpen);
      return;
    }
    if (k === "m") {
      toggleMute();
      return;
    }
    if (k === "f") {
      toggleFullscreen();
      return;
    }
    // 抽卡的兜底入口：走到 NPC 旁边忘了右键时，按 T 也能开
    if (k === "t") {
      if (state.npc && state.npc.gachaUnlocked && Engine.isNearNpc(state)) {
        setGachaOpen(true);
        return;
      }
    }
    if (ui.craftOpen && (k === "arrowleft" || k === "arrowright" || k === "tab")) {
      e.preventDefault();
      const idx = CRAFT_TABS.indexOf(ui.craftTab);
      const step = k === "arrowleft" ? -1 : 1;
      ui.craftTab = CRAFT_TABS[(idx + step + CRAFT_TABS.length) % CRAFT_TABS.length];
      renderCraftModal();
      return;
    }
    if (ui.paused || ui.craftOpen || ui.anvilOpen || ui.invOpen || ui.gachaOpen || ui.buffOpen) return;

    ui.keys.add(k);
    if (k === "1") toggleBuild("workbench");
    else if (k === "2") toggleBuild("wall");
    else if (k === "3") toggleBuild("turret");
    else if (k === "4") toggleBuild("brazier");
    else if (k === "5") toggleBuild("anvil");
    else if (k === "q") {
      // Q belongs to the anvil only (weapon switching is wheel / item bar)
      if (Engine.isNearAnvil(state)) {
        setAnvilOpen(!ui.anvilOpen);
      } else if (ui.anvilHintCd <= 0) {
        ui.anvilHintCd = 3;
        renderer.consumeEvents([{
          type: "error",
          message: "靠近铁砧才能交互",
          x: state.player.x,
          y: state.player.y
        }]);
      }
    }
    else if (k === "n") ui.queuedSkipNight = true;
  });

  window.addEventListener("keyup", (e) => {
    const k = e.key.toLowerCase();
    if (k === "c") ui.cHoldStart = 0;
    ui.keys.delete(k);
  });

  window.addEventListener("blur", clearTransientInputs);

  function toggleMute() {
    AudioMgr.setMuted(!AudioMgr.isMuted());
    syncAudioControls();
  }

  function fitCanvas() {
    const wrap = canvas.parentElement;
    if (!wrap) return;
    const availW = Math.max(320, wrap.clientWidth - 4);
    const availH = Math.max(200, wrap.clientHeight - 4);
    const ratio = canvas.width / canvas.height;
    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }
    canvas.style.width = `${Math.floor(w)}px`;
    canvas.style.height = `${Math.floor(h)}px`;
  }

  function syncFullscreenBtn() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const btn = document.getElementById("btn-fullscreen");
    if (btn) btn.textContent = fsEl ? "🗗 退出全屏" : "⛶ 全屏";
    fitCanvas();
  }

  /** 轻量提示（2.6 秒淡出），用于「本机不支持」这类一次性说明 */
  function showQuickTip(text) {
    let el = document.getElementById("quick-tip");
    if (!el) {
      el = document.createElement("div");
      el.id = "quick-tip";
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add("show");
    clearTimeout(showQuickTip._timer);
    showQuickTip._timer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  /**
   * 全屏 + 尝试锁定横屏。
   * 说明：浏览器只在「全屏状态」下允许 screen.orientation.lock()；
   * iOS Safari 既不给任意元素全屏、也不支持 orientation.lock，只能提示手动横屏。
   */
  function toggleFullscreen() {
    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    if (fsEl) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        Promise.resolve(exit.call(document)).catch(() => {});
      }
      try {
        if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock();
      } catch (_err) {}
      return;
    }
    const target = document.documentElement;
    const req = target.requestFullscreen || target.webkitRequestFullscreen;
    if (!req) {
      showQuickTip("这台设备的浏览器不支持网页全屏，请手动横屏并隐藏地址栏");
      return;
    }
    Promise.resolve(req.call(target))
      .then(() => {
        fitCanvas();
        try {
          if (screen.orientation && screen.orientation.lock) {
            return screen.orientation.lock("landscape");
          }
        } catch (_err) {}
        return null;
      })
      .catch(() => {
        showQuickTip("已进入全屏，但系统不允许强制横屏，请手动旋转手机");
      });
  }

  window.addEventListener("resize", () => { updateOrientation(); fitCanvas(); });
  window.addEventListener("orientationchange", updateOrientation);
  document.addEventListener("fullscreenchange", syncFullscreenBtn);
  document.addEventListener("webkitfullscreenchange", syncFullscreenBtn);
  fitCanvas();

  /* HUD & Modal Button Wiring */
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
  document.getElementById("btn-restart-pause").addEventListener("click", () => newRun(true));
  // 沉浸式 HUD：以下按钮已从界面移除，监听全部做空值保护（对应键盘操作仍然可用）
  const btnFullTitle = document.getElementById("btn-fullscreen-title");
  if (btnFullTitle) {
    btnFullTitle.addEventListener("click", () => {
      AudioMgr.unlock();
      toggleFullscreen();
    });
  }
  const legacySkipNight = document.getElementById("btn-skip-night");
  if (legacySkipNight) {
    legacySkipNight.addEventListener("click", () => {
      AudioMgr.unlock();
      if (!ui.paused && !ui.craftOpen) ui.queuedSkipNight = true;
    });
  }
  const legacyMute = document.getElementById("btn-mute");
  if (legacyMute) legacyMute.addEventListener("click", toggleMute);
  const legacyFullscreen = document.getElementById("btn-fullscreen");
  if (legacyFullscreen) {
    legacyFullscreen.addEventListener("click", () => {
      AudioMgr.unlock();
      toggleFullscreen();
    });
  }
  const legacyPause = document.getElementById("btn-pause");
  if (legacyPause) {
    legacyPause.addEventListener("click", () => {
      AudioMgr.unlock();
      setPaused(!ui.paused);
    });
  }
  document.getElementById("btn-resume").addEventListener("click", () => setPaused(false));
  document.getElementById("btn-resume-top").addEventListener("click", () => setPaused(false));
  const legacyOpenCraft = document.getElementById("btn-open-craft");
  if (legacyOpenCraft) {
    legacyOpenCraft.addEventListener("click", () => {
      AudioMgr.unlock();
      setCraftOpen(!ui.craftOpen);
    });
  }
  document.getElementById("btn-close-craft").addEventListener("click", () => setCraftOpen(false));
  document.getElementById("btn-close-anvil").addEventListener("click", () => setAnvilOpen(false));
  const legacyOpenInv = document.getElementById("btn-open-inv");
  if (legacyOpenInv) {
    legacyOpenInv.addEventListener("click", () => {
      AudioMgr.unlock();
      setInvOpen(!ui.invOpen);
    });
  }
  document.getElementById("btn-close-inv").addEventListener("click", () => setInvOpen(false));
  document.getElementById("btn-close-gacha").addEventListener("click", () => setGachaOpen(false));
  document.getElementById("btn-close-buffs").addEventListener("click", () => setBuffOpen(false));
  document.getElementById("hud-buffs").addEventListener("click", (ev) => {
    if (ev.target.closest("[data-buff-open]")) {
      AudioMgr.unlock();
      setBuffOpen(true);
    }
  });
  document.getElementById("btn-draw-gacha").addEventListener("click", () => {
    AudioMgr.unlock();
    const res = Engine.startGacha(state);
    handleEngineEvents(state.events);
    state.events = [];
    if (res.ok) {
      ui.gachaPicked = -1;
      ui.gachaLast = null;
    }
    renderGacha();
    syncHud();
  });
  document.querySelectorAll("[data-craft-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      AudioMgr.unlock();
      ui.craftTab = btn.dataset.craftTab;
      renderCraftModal();
    });
  });

  document.getElementById("opt-volume").addEventListener("input", (e) => {
    AudioMgr.unlock();
    AudioMgr.setVolume(Number(e.target.value) / 100);
    if (AudioMgr.isMuted() && Number(e.target.value) > 0) AudioMgr.setMuted(false);
    syncAudioControls();
  });
  document.getElementById("opt-mute").addEventListener("click", () => {
    AudioMgr.unlock();
    toggleMute();
  });
  document.getElementById("opt-test-sfx").addEventListener("click", () => {
    AudioMgr.unlock();
    AudioMgr.playTestSound();
  });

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
})();