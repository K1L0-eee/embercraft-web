(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.EmberCraft = root.EmberCraft || {};
    root.EmberCraft.Renderer = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const ZOOM = 2; // 1024x600 canvas -> 512x300 crisp world pixels at 1:1 sprite density
  const HERO_SCALE = 0.75; // Slightly smaller hero & held weapon relative to trees/world
  // 2.5D 深度排序锚点（UI-010 方案 A）：按「视觉脚底 / 视觉底座」排序，而不是实体坐标。
  // 玩家贴图 68×0.75 的底边落在 y+9，道具 64 格的底边落在 y+3，两边都用视觉底座后，
  // 前后切换点不再有约 6px 的系统性错位。
  const SORT_FEET_OFFSET = 9; // 玩家 / NPC
  const SORT_BASE_OFFSET = 3; // 建筑 / 资源 / 怪物 / 篝火

  const ASSET_FILES = [
    "tileset.png",
    "props.png",
    "hero_spritesheet.png",
    "enemies.png",
    "vfx_slash.png",
    "projectiles.png",
    "vfx_hit.png",
    "tools_harvest.png",
    "icons.png",
    "weapon_broad_blade.png",
    "weapon_crossbow.png",
    "weapon_sun_cannon.png",
    "hud_clock_bezel.png",
    "hud_clock_icons.png"
  ];

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function loadImages(basePath, onReady) {
    const imgs = {};
    let loaded = 0;
    const prefix = basePath || "assets/generated/";
    for (let i = 0; i < ASSET_FILES.length; i++) {
      const name = ASSET_FILES[i];
      const im = new Image();
      im.onload = () => {
        loaded += 1;
        if (loaded === ASSET_FILES.length && onReady) onReady(imgs);
      };
      im.onerror = () => {
        loaded += 1;
        if (loaded === ASSET_FILES.length && onReady) onReady(imgs);
      };
      im.src = prefix + name;
      imgs[name] = im;
    }
    return imgs;
  }

  function evalSocketTrack(uRaw, sockets, frames) {
    const u = Math.max(0, Math.min(0.9999, uRaw));
    if (!sockets || !sockets.length || !frames || !frames.length) {
      return {
        stepIdx: 0,
        frameIndex: 0,
        frame: { col: 0, sxOverride: undefined, syOverride: undefined, recoil_px: 0, angle_offset_deg: 0, body_lunge_px: 0 },
        socket: { angleDeg: 0, behind: false, flipY: false }
      };
    }
    const stepIdx = Math.min(frames.length - 1, Math.floor(u * frames.length));
    const posF = u * (frames.length - 1);
    const k0 = Math.floor(posF);
    const k1 = Math.min(frames.length - 1, k0 + 1);
    const frac = posF - k0;
    const f0 = frames[k0];
    const f1 = frames[k1];
    const fi0 = f0.frame_index !== undefined ? f0.frame_index : k0;
    const fi1 = f1.frame_index !== undefined ? f1.frame_index : k1;
    const s0 = sockets[Math.min(sockets.length - 1, fi0)];
    const s1 = sockets[Math.min(sockets.length - 1, fi1)];
    const stepFrame = frames[stepIdx];
    const curFi = stepFrame.frame_index !== undefined ? stepFrame.frame_index : stepIdx;
    const curSock = sockets[Math.min(sockets.length - 1, curFi)];
    return {
      stepIdx,
      frameIndex: curFi,
      frame: {
        col: stepFrame.col,
        sxOverride: lerp(s0.x, s1.x, frac),
        syOverride: lerp(s0.y, s1.y, frac),
        recoil_px: lerp(f0.recoil_px || 0, f1.recoil_px || 0, frac),
        angle_offset_deg: lerp(f0.angle_offset_deg || 0, f1.angle_offset_deg || 0, frac),
        body_lunge_px: lerp(f0.body_lunge_px || 0, f1.body_lunge_px || 0, frac)
      },
      socket: {
        angleDeg: lerp(s0.angle_deg, s1.angle_deg, frac),
        behind: Boolean(curSock.behind),
        flipY: Boolean(curSock.flip_y)
      }
    };
  }

  function createRenderer(canvas, sceneData, rigData, imgs, Engine, Constants) {
    const ctx = canvas.getContext("2d");
    const fogCanvas = document.createElement("canvas");
    fogCanvas.width = canvas.width;
    fogCanvas.height = canvas.height;
    const fctx = fogCanvas.getContext("2d");

    const cam = {
      x: sceneData.campfire ? sceneData.campfire.x : 480,
      y: sceneData.campfire ? sceneData.campfire.y : 480,
      initialized: false
    };

    const fx = {
      slashes: [],
      muzzleFlashes: [],
      hits: [],
      floatTexts: [],
      fogMsgUntil: 0,
      shakeTimer: 0,
      shakeMag: 0
    };

    function getViewWorldSize() {
      return {
        w: canvas.width / ZOOM,
        h: canvas.height / ZOOM
      };
    }

    function updateCamera(state, dt) {
      const vw = getViewWorldSize();
      const targetX = state.player.x;
      const targetY = state.player.y;
      if (!cam.initialized) {
        cam.x = targetX;
        cam.y = targetY;
        cam.initialized = true;
      } else {
        const smooth = 1 - Math.exp(-10 * (dt || 0.016));
        cam.x += (targetX - cam.x) * smooth;
        cam.y += (targetY - cam.y) * smooth;
      }
      const halfW = vw.w / 2;
      const halfH = vw.h / 2;
      const ws = state.worldSize || 960;
      cam.x = Math.max(halfW, Math.min(ws - halfW, cam.x));
      cam.y = Math.max(halfH, Math.min(ws - halfH, cam.y));
      if (fx.shakeTimer > 0) fx.shakeTimer = Math.max(0, fx.shakeTimer - (dt || 0));
    }

    function screenToWorld(sx, sy) {
      const vw = getViewWorldSize();
      return {
        x: cam.x - vw.w / 2 + sx / ZOOM,
        y: cam.y - vw.h / 2 + sy / ZOOM
      };
    }

    function worldToScreen(wx, wy) {
      const vw = getViewWorldSize();
      return {
        x: (wx - (cam.x - vw.w / 2)) * ZOOM,
        y: (wy - (cam.y - vw.h / 2)) * ZOOM
      };
    }

    function pushFloatText(x, y, text, color, dur) {
      fx.floatTexts.push({ x, y, text, color: color || "#f8fafc", age: 0, dur: dur || 0.85 });
    }

    function consumeEvents(events) {
      if (!events || !events.length) return;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.type === "melee_slash") {
          fx.slashes.push({ x: ev.x, y: ev.y - 8, angle: ev.angle, age: 0, dur: 0.21 });
          if (ev.hitCount === 0 && ev.weaponId !== "unarmed") {
            pushFloatText(ev.x + Math.cos(ev.angle) * 20, ev.y - 24, "空挥 · 不耗耐久", "#94a3b8", 0.7);
          } else if (ev.hitCount > 0) {
            fx.shakeTimer = 0.08;
            fx.shakeMag = 1.5;
          }
        } else if (ev.type === "harvest_hit") {
          fx.slashes.push({ x: ev.x, y: ev.y - 8, angle: ev.angle, age: 0, dur: 0.16 });
          fx.hits.push({ x: ev.x, y: ev.y - 10, cell: 2, age: 0, dur: 0.16 });
        } else if (ev.type === "harvest_break") {
          const yKeys = Object.keys(ev.yieldRes || {});
          const parts = yKeys.map((k) => `+${ev.yieldRes[k]}${k === "wood" ? "木" : (k === "iron" ? "铁" : "石")}`);
          if (parts.length) {
            pushFloatText(ev.x, ev.y - 18, parts.join(" "), yKeys.includes("iron") ? "#fb923c" : (yKeys[0] === "wood" ? "#86efac" : "#e2e8f0"), 0.9);
          }
        } else if (ev.type === "weapon_upgrade") {
          pushFloatText(ev.x, ev.y - 30, `${ev.name} → Lv.${ev.level}`, "#fbbf24", 1.2);
        } else if (ev.type === "buff_gain") {
          pushFloatText(
            ev.x,
            ev.y - 28,
            `「${ev.name}」`,
            ev.kind === "buff" ? "#6ee7b7" : "#fca5a5",
            1.1
          );
        } else if (ev.type === "heal") {
          pushFloatText(ev.x, ev.y - 20, `+${ev.amount}`, "#6ee7b7", 0.7);
        } else if (ev.type === "pickup") {
          const label = ev.resource === "wood"
            ? "木材"
            : (ev.resource === "iron" ? "铁矿" : (ev.resource === "gold" ? "金币" : "石块"));
          const color = ev.resource === "gold"
            ? "#fbbf24"
            : (ev.resource === "iron" ? "#fb923c" : "#fde047");
          pushFloatText(ev.x, ev.y - 18, `+${ev.amount} ${label}`, color, 0.75);
        } else if (ev.type === "ranged_fire") {
          fx.muzzleFlashes.push({
            x: ev.x,
            y: ev.y,
            color: ev.weaponId === "sun_cannon" ? "#fde047" : "#67e8f9",
            age: 0,
            dur: 0.1
          });
          if (ev.weaponId === "sun_cannon") {
            fx.shakeTimer = 0.1;
            fx.shakeMag = 2.0;
          }
        } else if (ev.type === "hit") {
          fx.hits.push({ x: ev.x, y: ev.y - 6, cell: ev.impactCell !== undefined ? ev.impactCell : 2, age: 0, dur: 0.2 });
          pushFloatText(ev.x, ev.y - 18, `-${ev.damage}`, "#fb923c", 0.65);
        } else if (ev.type === "player_hurt") {
          fx.shakeTimer = 0.18;
          fx.shakeMag = 3.0;
          pushFloatText(ev.x, ev.y - 24, `-${ev.damage}`, "#f87171", 0.85);
        } else if (ev.type === "build") {
          pushFloatText(ev.x, ev.y - 22, `放置 ${ev.name || "建筑"}`, "#34d399", 0.9);
        } else if (ev.type === "upgrade") {
          pushFloatText(ev.x, ev.y - 24, `打造 ${ev.name}!`, "#facc15", 1.2);
        } else if (ev.type === "craft") {
          const msg = ev.kind === "item"
            ? `制成 ${ev.name}`
            : (ev.kind === "repair" ? "大刀已修复" : (ev.kind === "heal" ? `+${ev.amount} 生命` : `+${ev.amount} 弹药`));
          pushFloatText(ev.x, ev.y - 24, msg, "#38bdf8", 0.95);
        } else if (ev.type === "fog_edge") {
          pushFloatText(ev.x, ev.y - 24, "寒雾边缘 · 需扩火盆或等天亮", "#93c5fd", 1.1);
        } else if (ev.type === "error") {
          pushFloatText(ev.x, ev.y - 24, ev.message, "#fca5a5", 1.1);
        }
      }
    }

    function stepFx(dt) {
      const lists = [fx.slashes, fx.muzzleFlashes, fx.hits, fx.floatTexts];
      for (let li = 0; li < lists.length; li++) {
        const arr = lists[li];
        for (let i = arr.length - 1; i >= 0; i--) {
          arr[i].age += dt;
          if (arr[i].age >= arr[i].dur) arr.splice(i, 1);
        }
      }
    }

    function getActiveWeaponVisual(player) {
      if (player.action && player.action.isHarvest) {
        const ht = rigData.harvest_tools[player.action.weaponId];
        return {
          isHarvestTool: true,
          mode: "melee",
          sourceFile: ht.source_file,
          cell: ht.cell,
          size: ht.cell_size,
          pivot: ht.pivot
        };
      }
      const w = rigData.weapons[player.equipped];
      if (!w) {
        // Unarmed: no weapon sprite, just the bare-handed hero frames
        return {
          isHarvestTool: false,
          unarmed: true,
          mode: "melee",
          sourceFile: null,
          cell: 0,
          size: 0,
          pivot: { x: 0, y: 0 },
          recoilMult: 1.0
        };
      }
      return {
        isHarvestTool: false,
        mode: w.mode,
        sourceFile: w.source_file,
        cell: 0,
        size: w.compiled_size || w.source_size,
        pivot: w.compiled_pivot || w.pivot,
        recoilMult: w.recoil_mult || 1.0
      };
    }

    /** 角色头顶血条：世界坐标绘制，随缩放保持一致 */
    function drawHeroHpBar(state) {
      const p = state.player;
      const ratio = Math.max(0, Math.min(1, p.hp / p.maxHp));
      const w = 22;
      const h = 3.5;
      const x = p.x - w / 2;
      const y = p.y - 50;
      ctx.save();
      // 底槽
      ctx.fillStyle = "rgba(2, 6, 23, 0.8)";
      ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(x, y, w, h);
      // 血量填充
      const color = ratio > 0.5 ? "#4ade80" : (ratio > 0.25 ? "#fbbf24" : "#ef4444");
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w * ratio, h);
      // 边框
      ctx.strokeStyle = "rgba(148, 163, 184, 0.6)";
      ctx.lineWidth = 0.5;
      ctx.strokeRect(x - 0.5, y - 0.5, w + 1, h + 1);
      ctx.restore();
    }
    function drawHeroAndWeapon(state) {
      const p = state.player;
      const fw = rigData.frame_width;
      const fh = rigData.frame_height;
      const dirSpec = rigData.hero_sources[p.facing] || rigData.hero_sources.south;
      const vis = getActiveWeaponVisual(p);
      const isRangedWeapon = vis.mode !== "melee";

      let effectiveState = "idle";
      let frameSpec = rigData.states.idle.frames[0];
      let useTrackSocket = false;
      let trackSocket = null;

      if (p.action) {
        effectiveState = isRangedWeapon ? "attack_ranged" : "attack";
        const st = rigData.states[effectiveState];
        const u = p.action.elapsed / p.action.durationSec;
        if (!isRangedWeapon && dirSpec.attack_sockets) {
          const m = evalSocketTrack(u, dirSpec.attack_sockets, st.frames);
          frameSpec = m.frame;
          trackSocket = m.socket;
          useTrackSocket = true;
        } else if (isRangedWeapon && dirSpec.ranged_sockets) {
          const r = evalSocketTrack(u, dirSpec.ranged_sockets, st.frames);
          frameSpec = r.frame;
          const targetAim = p.action.aimAngle;
          const facingLeft = Math.cos(targetAim) < 0;
          const aimWeight = [0, 0.35, 0.75, 1.0, 1.0][r.frameIndex] !== undefined ? [0, 0.35, 0.75, 1.0, 1.0][r.frameIndex] : 1.0;
          const lowReady = targetAim + (facingLeft ? -22 : 22) * (Math.PI / 180);
          const aimRad = lerp(lowReady, targetAim, aimWeight);
          const rotRad = aimRad + ((frameSpec.angle_offset_deg || 0) * Math.PI / 180) * (facingLeft ? -1 : 1);
          frameSpec.recoilDirAngle = targetAim;
          trackSocket = {
            angleDeg: (rotRad * 180) / Math.PI,
            behind: p.facing === "north" ? true : r.socket.behind,
            flipY: facingLeft
          };
          useTrackSocket = true;
        }
      } else if (p.moving) {
        effectiveState = "walk";
        const st = rigData.states.walk;
        const idx = Math.floor(p.walkTime * st.fps) % st.frames.length;
        frameSpec = st.frames[idx];
      } else {
        effectiveState = "idle";
        const st = rigData.states.idle;
        const idx = Math.floor(state.timeSec * st.fps) % st.frames.length;
        frameSpec = Object.assign({}, st.frames[idx]);
        if (isRangedWeapon && dirSpec.ranged_sockets && dirSpec.ranged_sockets.length) {
          const baseRs = dirSpec.ranged_sockets[0];
          const facingLeft = p.facing === "west" || (p.facing === "south" && Math.cos(p.aimAngle) < 0);
          frameSpec.sxOverride = (p.facing === "south" && facingLeft) ? 31 : baseRs.x;
          frameSpec.syOverride = baseRs.y + (frameSpec.hand_dy || 0);
          const relaxedDeg = p.facing === "west"
            ? baseRs.angle_deg
            : (p.facing === "north" ? baseRs.angle_deg : (facingLeft ? 180 - baseRs.angle_deg : baseRs.angle_deg));
          trackSocket = {
            angleDeg: relaxedDeg,
            behind: Boolean(baseRs.behind),
            flipY: facingLeft
          };
          useTrackSocket = true;
        }
      }

      const facingLeft = Math.cos(p.aimAngle) < 0;
      const motionAng = frameSpec.recoilDirAngle !== undefined ? frameSpec.recoilDirAngle : p.aimAngle;
      const lunge = frameSpec.body_lunge_px || 0;
      const hx = p.x + Math.cos(motionAng) * lunge;
      const hy = p.y + Math.sin(motionAng) * lunge * 0.45;
      // Boots stand cleanly on world (p.x, p.y) at sprite y=56, center x=34 inside 68x68 cell
      const heroLeft = hx - 34;
      const heroTop = hy - 56;

      const baseSock = isRangedWeapon
        ? ((p.facing === "south" && facingLeft && dirSpec.ranged_socket_left)
          ? dirSpec.ranged_socket_left
          : (dirSpec.ranged_socket || dirSpec.hand_socket))
        : ((p.facing === "south" && facingLeft && dirSpec.hand_socket_left)
          ? dirSpec.hand_socket_left
          : dirSpec.hand_socket);
      const sxLocal = frameSpec.sxOverride !== undefined ? frameSpec.sxOverride : (baseSock.x + (frameSpec.hand_dx || 0) * (facingLeft ? -1 : 1));
      const syLocal = frameSpec.syOverride !== undefined ? frameSpec.syOverride : (baseSock.y + (frameSpec.hand_dy || 0));
      const recoil = (frameSpec.recoil_px || 0) * (vis.recoilMult || 1.0);
      const sockX = heroLeft + sxLocal + Math.cos(motionAng) * recoil;
      const sockY = heroTop + syLocal + Math.sin(motionAng) * recoil;

      const offsetRad = ((frameSpec.angle_offset_deg || 0) * Math.PI) / 180 * (facingLeft ? -1 : 1);
      const wRot = useTrackSocket ? (trackSocket.angleDeg * Math.PI) / 180 : (p.aimAngle + offsetRad);
      const flipWeaponY = useTrackSocket ? trackSocket.flipY : facingLeft;
      const weaponBehind = useTrackSocket ? trackSocket.behind : dirSpec.weapon_behind_hero;

      const drawHero = () => {
        ctx.save();
        if (p.hurtTimer > 0 && Math.floor(state.timeSec * 22) % 2 === 0) {
          ctx.filter = "sepia(1) saturate(6) hue-rotate(-30deg) brightness(1.15)";
        }
        // Soft ground shadow
        ctx.fillStyle = "rgba(2, 6, 23, 0.45)";
        ctx.beginPath();
        ctx.ellipse(hx, hy - 1, 9, 4, 0, 0, Math.PI * 2);
        ctx.fill();

        ctx.drawImage(
          imgs["hero_spritesheet.png"],
          frameSpec.col * fw,
          dirSpec.row * fh,
          fw,
          fh,
          Math.round(heroLeft),
          Math.round(heroTop),
          fw,
          fh
        );
        ctx.restore();
      };

      const drawWeapon = () => {
        if (!vis.sourceFile) return; // unarmed: bare hands only
        const wImg = imgs[vis.sourceFile];
        if (!wImg || !wImg.complete) return;
        ctx.save();
        ctx.translate(sockX, sockY);
        ctx.rotate(wRot);
        if (flipWeaponY) ctx.scale(1, -1);
        ctx.drawImage(
          wImg,
          vis.isHarvestTool ? vis.cell * vis.size : 0,
          0,
          vis.size,
          vis.size,
          -vis.pivot.x,
          -vis.pivot.y,
          vis.size,
          vis.size
        );
        if (vis.mode === "melee" && !weaponBehind) {
          ctx.fillStyle = "#1c1412";
          ctx.fillRect(-1, -2, 2, 3);
          ctx.fillRect(-2, -1, 4, 1);
          ctx.fillStyle = "#eab38f";
          ctx.fillRect(-1, -1, 2, 1);
        }
        ctx.restore();
      };

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(HERO_SCALE, HERO_SCALE);
      ctx.translate(-p.x, -p.y);
      if (weaponBehind) {
        drawWeapon();
        drawHero();
      } else {
        drawHero();
        drawWeapon();
      }
      ctx.restore();
    }

    /** 饥荒式时钟：画在小地图左侧（同一行），三段圆环 + 指针 + 放大的日月图标 */
    /* ---------- 像素风圆盘底板（时钟与小地图共用） ---------- */
    function drawPixelPlate(cx, cy, radius, innerFill) {
      ctx.save();
      // 外圈深色描边
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 3, 0, Math.PI * 2);
      ctx.lineWidth = 5;
      ctx.strokeStyle = "#1c1a17";
      ctx.stroke();
      // 受光边（左上亮、右下暗），像素金属感
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 1, Math.PI * 0.95, Math.PI * 1.75);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#8c97a6";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, radius + 1, Math.PI * 1.85, Math.PI * 0.75);
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#3a4150";
      ctx.stroke();
      // 盘面
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fillStyle = innerFill || "rgba(12, 10, 9, 0.92)";
      ctx.fill();
      // 内圈凹槽
      ctx.beginPath();
      ctx.arc(cx, cy, radius - 3, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "rgba(60, 54, 48, 0.9)";
      ctx.stroke();
      ctx.restore();
    }


    function drawClockIconShape(cx, cy, r, phase, outlined) {
      const outline = outlined ? "#1c1a17" : null;
      const strokeW = outlined ? 3 : 0;
      if (phase === "day") {
        if (outline) {
          ctx.fillStyle = outline;
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.58 + strokeW, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#fde047";
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.58, 0, Math.PI * 2);
        ctx.fill();
        for (let i = 0; i < 4; i++) {
          const a = (i * Math.PI) / 2 + Math.PI / 4;
          const rx = Math.round(cx + Math.cos(a) * r * 0.86);
          const ry = Math.round(cy + Math.sin(a) * r * 0.86);
          if (outline) {
            ctx.fillStyle = outline;
            ctx.fillRect(rx - 3, ry - 3, 7, 7);
          }
          ctx.fillStyle = "#fde047";
          ctx.fillRect(rx - 1, ry - 1, 4, 4);
        }
      } else if (phase === "dusk") {
        if (outline) {
          ctx.fillStyle = outline;
          ctx.beginPath();
          ctx.arc(cx, cy + 4, r * 0.68, Math.PI, Math.PI * 2);
          ctx.fill();
          ctx.fillRect(cx - r * 0.95, cy + 3, r * 1.9, 7);
        }
        ctx.fillStyle = "#fbbf24";
        ctx.beginPath();
        ctx.arc(cx, cy + 4, r * 0.64, Math.PI, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#e07a3a";
        ctx.fillRect(cx - r * 0.86, cy + 6, r * 1.72, 3);
      } else {
        if (outline) {
          ctx.fillStyle = outline;
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.62 + strokeW, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = "#e2e8f0";
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        ctx.globalCompositeOperation = "destination-out";
        ctx.beginPath();
        ctx.arc(cx + r * 0.4, cy - r * 0.22, r * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    function drawClock(state) {
      const R = 52;                 // 底盘半径（比小地图略大）
      const radarR = 46;
      const radarCx = canvas.width - radarR - 14;
      const gap = 12;
      const cx = radarCx - radarR - gap - R;
      const cy = radarR + 14;       // 与小地图同一行
      const segs = [
        { phase: "day", start: 0, span: 180, color: "#f5c451", dim: "rgba(245,196,81,0.20)" },
        { phase: "dusk", start: 180, span: 90, color: "#e07a3a", dim: "rgba(224,122,58,0.20)" },
        { phase: "night", start: 270, span: 90, color: "#4b4a86", dim: "rgba(75,74,134,0.24)" }
      ];

      const bezelImg = imgs["hud_clock_bezel.png"];
      const iconsImg = imgs["hud_clock_icons.png"];
      const hasBezel = Boolean(bezelImg && bezelImg.complete && bezelImg.naturalWidth > 0);
      const hasIcons = Boolean(iconsImg && iconsImg.complete && iconsImg.naturalWidth > 0);

      ctx.save();
      if (hasBezel) {
        ctx.beginPath();
        ctx.arc(cx, cy, R - 2, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(14, 11, 10, 0.94)";
        ctx.fill();
      } else {
        drawPixelPlate(cx, cy, R, "rgba(12, 10, 9, 0.92)");
      }

      // 三段环（落在外框镂空内圈）
      const ringMid = hasBezel ? R - 17 : R - 10;
      const ringWidth = hasBezel ? 15 : 12;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const a0 = ((s.start - 90) * Math.PI) / 180;
        const a1 = ((s.start + s.span - 90) * Math.PI) / 180;
        ctx.beginPath();
        ctx.arc(cx, cy, ringMid, a0, a1);
        const active = s.phase === state.phase;
        if (active) {
          ctx.lineWidth = ringWidth + 5;
          ctx.strokeStyle = s.dim;
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx, cy, ringMid, a0, a1);
        }
        ctx.lineWidth = ringWidth;
        ctx.strokeStyle = active ? s.color : s.dim;
        ctx.stroke();
        if (active) {
          ctx.beginPath();
          ctx.arc(cx, cy, ringMid - 4, a0, a1);
          ctx.lineWidth = 2;
          ctx.strokeStyle = "rgba(255,255,255,0.45)";
          ctx.stroke();
        }
      }

      // 叠加锻铁余烬外框（自带 12/6/9 点铜铆钉）
      if (hasBezel) {
        const bezelSz = (R + 6) * 2;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(bezelImg, Math.round(cx - bezelSz / 2), Math.round(cy - bezelSz / 2), bezelSz, bezelSz);
      } else {
        for (let i = 0; i < segs.length; i++) {
          const a = ((segs[i].start - 90) * Math.PI) / 180;
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(a);
          ctx.fillStyle = "#1c1a17";
          ctx.fillRect(ringMid - 8, -8, 10, 16);
          ctx.fillStyle = "#8c97a6";
          ctx.fillRect(ringMid - 7, -6, 8, 12);
          ctx.fillStyle = "#3a4150";
          ctx.fillRect(ringMid - 5, -2, 4, 4);
          ctx.restore();
        }
      }

      // 中心锻铁徽章底盘
      ctx.beginPath();
      ctx.arc(cx, cy, 21, 0, Math.PI * 2);
      ctx.fillStyle = "#18161a";
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = "#1c1a17";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 18.5, 0, Math.PI * 2);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#5c6370";
      ctx.stroke();

      // 中心三态像素图标（日/昏/夜）
      if (hasIcons) {
        const slot = state.phase === "day" ? 0 : (state.phase === "dusk" ? 1 : 2);
        const iconSz = 32;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          iconsImg,
          slot * 64, 0, 64, 64,
          Math.round(cx - iconSz / 2), Math.round(cy - iconSz / 2), iconSz, iconSz
        );
      } else {
        drawClockIconShape(cx, cy - 6, 24, state.phase, true);
      }

      // 锻铁余烬指针：深色描边 + 钢质针身 + 菱形余烬晶尖 + 铜铆钉轴心
      const seg = segs.find((s) => s.phase === state.phase) || segs[0];
      const dur = Math.max(0.001, state.phaseDuration || 1);
      const t = Math.max(0, Math.min(1, 1 - state.phaseTimer / dur));
      const ang = ((seg.start + seg.span * t - 90) * Math.PI) / 180;
      const tipR = ringMid + 5;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.fillStyle = "#1c1a17";
      ctx.fillRect(-4, -3.5, tipR - 2, 7);
      ctx.fillStyle = "#9ca3af";
      ctx.fillRect(-2, -1.5, tipR - 10, 3);
      // 菱形余烬箭尖
      ctx.beginPath();
      ctx.moveTo(tipR - 13, 0);
      ctx.lineTo(tipR - 6, -5.5);
      ctx.lineTo(tipR + 2, 0);
      ctx.lineTo(tipR - 6, 5.5);
      ctx.closePath();
      ctx.fillStyle = "#1c1a17";
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(tipR - 11, 0);
      ctx.lineTo(tipR - 6, -3.5);
      ctx.lineTo(tipR, 0);
      ctx.lineTo(tipR - 6, 3.5);
      ctx.closePath();
      ctx.fillStyle = "#f97316";
      ctx.fill();
      ctx.fillStyle = "#fde047";
      ctx.fillRect(tipR - 7, -1.5, 4, 3);
      ctx.restore();

      // 中心铜铆钉轴心
      ctx.beginPath();
      ctx.arc(cx, cy, 5, 0, Math.PI * 2);
      ctx.fillStyle = "#1c1a17";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = "#b45309";
      ctx.fill();
      ctx.beginPath();
      ctx.arc(cx - 0.8, cy - 0.8, 1.4, 0, Math.PI * 2);
      ctx.fillStyle = "#f59e0b";
      ctx.fill();

      // 底部锻铁铆钉铭牌（Day N）
      const pw = 62;
      const ph = 20;
      const px = Math.round(cx - pw / 2);
      const py = Math.round(cy + R - 4);
      ctx.fillStyle = "#1c1a17";
      ctx.fillRect(px - 2, py - 2, pw + 4, ph + 4);
      ctx.fillStyle = "#25272e";
      ctx.fillRect(px, py, pw, ph);
      ctx.fillStyle = "#6b7280";
      ctx.fillRect(px, py, pw, 2);
      // 四角铜铆钉
      ctx.fillStyle = "#c2783a";
      ctx.fillRect(px + 3, py + 3, 3, 3);
      ctx.fillRect(px + pw - 6, py + 3, 3, 3);
      ctx.fillRect(px + 3, py + ph - 6, 3, 3);
      ctx.fillRect(px + pw - 6, py + ph - 6, 3, 3);

      ctx.fillStyle = "#f5ead6";
      ctx.font = "bold 12px Microsoft YaHei, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(`Day ${state.day}`, cx, py + 14);

      // 阶段剩余（夜里显示剩余怪数）
      const remain = state.phase === "night"
        ? `剩 ${state.enemies.length + state.waveQueue.length} 怪`
        : `${Math.ceil(Math.max(0, state.phaseTimer))}s`;
      ctx.fillStyle = "rgba(226, 232, 240, 0.9)";
      ctx.font = "11px Microsoft YaHei, sans-serif";
      ctx.fillText(remain, cx, cy + R + 28);
      ctx.textAlign = "left";
      ctx.restore();
    }


    function drawMiniMap(state) {
      const r = 46;
      const mx = canvas.width - r - 14;
      const my = r + 14;
      const ws = state.worldSize || 960;
      const scale = (r * 2) / ws;
      const mapPt = (wx, wy) => ({
        x: mx + (wx - ws / 2) * scale,
        y: my + (wy - ws / 2) * scale
      });

      ctx.save();
      drawPixelPlate(mx, my, r, "rgba(8, 12, 22, 0.88)");
      // 裁剪到盘面（留出外圈边框不被擦掉）
      ctx.beginPath();
      ctx.arc(mx, my, r - 2, 0, Math.PI * 2);
      ctx.clip();

      // Safe zone circle
      const campR = Engine.getCampfireRadius(state);
      const cp = mapPt(state.campfire.x, state.campfire.y);
      ctx.fillStyle = "rgba(251, 146, 60, 0.14)";
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, campR * scale, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(251, 191, 36, 0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();

      // Braziers
      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        const bp = mapPt(b.x, b.y);
        if (b.kind === "brazier") {
          ctx.fillStyle = "rgba(251, 146, 60, 0.16)";
          ctx.beginPath();
          ctx.arc(bp.x, bp.y, (b.lightBonus || 75) * scale, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = b.kind === "turret"
          ? "#38bdf8"
          : (b.kind === "brazier" ? "#fb923c" : (b.kind === "workbench" ? "#a78bfa" : "#cbd5e1"));
        ctx.fillRect(bp.x - 1.5, bp.y - 1.5, 3, 3);
      }

      // Living nodes
      for (let i = 0; i < state.nodes.length; i++) {
        const n = state.nodes[i];
        if (n.hp <= 0) continue;
        const np = mapPt(n.x, n.y);
        ctx.fillStyle = n.kind === "tree" ? "#22c55e" : (n.kind === "rich_ore" ? "#f59e0b" : "#94a3b8");
        ctx.fillRect(np.x - 1, np.y - 1, 2, 2);
      }

      // Campfire dot（深色描边方块 + 外发光 + 高光芯）
      ctx.fillStyle = "rgba(249, 115, 22, 0.22)";
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1c1a17";
      ctx.fillRect(cp.x - 3, cp.y - 3, 6, 6);
      ctx.fillStyle = "#f97316";
      ctx.fillRect(cp.x - 2, cp.y - 2, 4, 4);
      ctx.fillStyle = "#fde047";
      ctx.fillRect(cp.x - 1, cp.y - 1, 2, 2);

      // Enemies（深色描边方块，Boss 更大）
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        const ep = mapPt(e.x, e.y);
        const sz = e.isBoss ? 5 : 3;
        ctx.fillStyle = "#1c1a17";
        ctx.fillRect(ep.x - sz / 2 - 1, ep.y - sz / 2 - 1, sz + 2, sz + 2);
        ctx.fillStyle = e.isBoss ? "#facc15" : (e.isRanged ? "#c084fc" : "#ef4444");
        ctx.fillRect(ep.x - sz / 2, ep.y - sz / 2, sz, sz);
      }

      // Player：带描边的方块 + 高光芯
      const pp = mapPt(state.player.x, state.player.y);
      ctx.fillStyle = "#1c1a17";
      ctx.fillRect(pp.x - 4, pp.y - 4, 8, 8);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(pp.x - 3, pp.y - 3, 6, 6);
      ctx.fillStyle = "#e0f2fe";
      ctx.fillRect(pp.x - 1, pp.y - 1, 2, 2);

      ctx.restore();

      const radarBezel = imgs["hud_clock_bezel.png"];
      if (radarBezel && radarBezel.complete && radarBezel.naturalWidth > 0) {
        const bezelSz = (r + 6) * 2;
        ctx.save();
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(radarBezel, Math.round(mx - bezelSz / 2), Math.round(my - bezelSz / 2), bezelSz, bezelSz);
        ctx.restore();
      }
    }

    /** 史莱姆死亡留下的减速粘液（地面贴花） */
    function drawHazards(state) {
      const hazards = state.hazards || [];
      for (let i = 0; i < hazards.length; i++) {
        const h = hazards[i];
        if (h.kind !== "goo") continue;
        const k = Math.max(0, Math.min(1, h.ttl / (h.maxTtl || 3)));
        ctx.save();
        ctx.globalAlpha = 0.28 + 0.3 * k;
        ctx.fillStyle = "#4ade80";
        ctx.beginPath();
        ctx.ellipse(h.x, h.y + 2, h.radius, h.radius * 0.45, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.55 * k;
        ctx.strokeStyle = "#86efac";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.restore();
      }
    }

    function roundRectPath(c, x, y, w, h, r) {
      c.beginPath();
      c.moveTo(x + r, y);
      c.lineTo(x + w - r, y);
      c.quadraticCurveTo(x + w, y, x + w, y + r);
      c.lineTo(x + w, y + h - r);
      c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      c.lineTo(x + r, y + h);
      c.quadraticCurveTo(x, y + h, x, y + h - r);
      c.lineTo(x, y + r);
      c.quadraticCurveTo(x, y, x + r, y);
      c.closePath();
    }

    function wrapByChars(text, maxChars) {
      const out = [];
      for (let i = 0; i < text.length; i += maxChars) out.push(text.slice(i, i + maxChars));
      return out;
    }

    /** NPC head bubble (dialogue style "bubble"), drawn in screen space above the fog. */
    function drawNpcBubble(state, text) {
      const sp = worldToScreen(state.npc.x, state.npc.y);
      const lines = wrapByChars(text, 13);
      ctx.save();
      ctx.font = "12px Microsoft YaHei, sans-serif";
      let widest = 0;
      for (let i = 0; i < lines.length; i++) widest = Math.max(widest, ctx.measureText(lines[i]).width);
      const boxW = Math.min(236, Math.round(widest) + 24);
      const boxH = 16 + lines.length * 18;
      const bx = Math.round(sp.x - boxW / 2);
      const by = Math.round(sp.y - 132 - boxH);
      ctx.fillStyle = "rgba(2, 6, 23, 0.92)";
      ctx.strokeStyle = "#94a3b8";
      ctx.lineWidth = 1.5;
      roundRectPath(ctx, bx, by, boxW, boxH, 8);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(sp.x - 7, by + boxH - 1);
      ctx.lineTo(sp.x + 7, by + boxH - 1);
      ctx.lineTo(sp.x, by + boxH + 8);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = "#e2e8f0";
      for (let i = 0; i < lines.length; i++) {
        ctx.fillText(lines[i], bx + 12, by + 19 + i * 18);
      }
      ctx.restore();
    }

    /**
     * ONE place that maps a building kind to its sprite.
     * Used by both the placement ghost and the placed-building pass, so adding a
     * new building can never show the wrong art in only one of the two.
     */
    function drawBuildingSprite(kind, x, y) {
      const pcs = sceneData.prop_cell_size || 64;
      const cells = sceneData.prop_cells || {};
      const cell = kind === "workbench"
        ? cells.workbench
        : (kind === "anvil"
          ? cells.anvil
          : (kind === "wall" ? cells.wall : (kind === "turret" ? cells.turret : cells.brazier)));
      ctx.drawImage(imgs["props.png"], cell * pcs, 0, pcs, pcs, x - pcs / 2, y - 61, pcs, pcs);
    }

    function render(state, uiState, dt) {
      updateCamera(state, dt);
      stepFx(dt);

      const vw = getViewWorldSize();
      const shakeX = fx.shakeTimer > 0 ? (Math.random() - 0.5) * fx.shakeMag : 0;
      const shakeY = fx.shakeTimer > 0 ? (Math.random() - 0.5) * fx.shakeMag : 0;
      const camLeft = cam.x - vw.w / 2 + shakeX;
      const camTop = cam.y - vw.h / 2 + shakeY;

      ctx.save();
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.scale(ZOOM, ZOOM);
      ctx.translate(-camLeft, -camTop);

      /* 1. Compiled Tilemap (visible tiles only) */
      const ts = sceneData.tile_size;
      const rows = sceneData.tile_rows;
      const tx0 = Math.max(0, Math.floor(camLeft / ts));
      const tx1 = Math.min(rows[0].length - 1, Math.ceil((camLeft + vw.w) / ts));
      const ty0 = Math.max(0, Math.floor(camTop / ts));
      const ty1 = Math.min(rows.length - 1, Math.ceil((camTop + vw.h) / ts));
      const tileImg = imgs["tileset.png"];
      if (tileImg && tileImg.complete) {
        for (let ty = ty0; ty <= ty1; ty++) {
          for (let tx = tx0; tx <= tx1; tx++) {
            const tid = rows[ty][tx];
            ctx.drawImage(tileImg, tid * ts, 0, ts, ts, tx * ts, ty * ts, ts, ts);
          }
        }
      }

      /* 2. Warm Campfire & Brazier Ground Glow */
      const campR = Engine.getCampfireRadius(state);
      const liveR = campR + Math.sin(state.timeSec * 4.2) * 2.5;
      const lightCfg = sceneData.lighting[state.phase] || sceneData.lighting.day;
      const glow = ctx.createRadialGradient(state.campfire.x, state.campfire.y, 12, state.campfire.x, state.campfire.y, liveR * 0.72);
      glow.addColorStop(0, lightCfg.glow_color || "rgba(255, 196, 110, 0.28)");
      glow.addColorStop(1, "rgba(255, 196, 110, 0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(state.campfire.x, state.campfire.y, liveR * 0.72, 0, Math.PI * 2);
      ctx.fill();

      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        if (b.kind !== "brazier") continue;
        const bGrad = ctx.createRadialGradient(b.x, b.y, 6, b.x, b.y, b.lightBonus);
        bGrad.addColorStop(0, "rgba(251, 146, 60, 0.25)");
        bGrad.addColorStop(1, "rgba(251, 146, 60, 0)");
        ctx.fillStyle = bGrad;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.lightBonus, 0, Math.PI * 2);
        ctx.fill();
      }

      /* 3. Build Placement Ghost + Hand-Reach Ring */
      if (uiState && uiState.buildKind && uiState.cursorWorld && state.status === "playing") {
        const bx = Math.round(uiState.cursorWorld.x);
        const by = Math.round(uiState.cursorWorld.y);
        const check = Engine.canPlaceBuilding(state, uiState.buildKind, bx, by);
        const pcs = sceneData.prop_cell_size || 64;
        ctx.save();
        // Hand-reach circle centered on player so the player sees placement range
        ctx.setLineDash([4, 3]);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(state.player.x, state.player.y, Constants.BUILD_REACH, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.globalAlpha = 0.65;
        drawBuildingSprite(uiState.buildKind, bx, by);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = check.ok ? "#34d399" : "#ef4444";
        ctx.fillStyle = check.ok ? "rgba(16, 185, 129, 0.18)" : "rgba(239, 68, 68, 0.22)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(bx, by, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (uiState.buildKind === "brazier") {
          ctx.setLineDash([4, 4]);
          ctx.strokeStyle = check.ok ? "rgba(251, 146, 60, 0.85)" : "rgba(239, 68, 68, 0.5)";
          ctx.beginPath();
          ctx.arc(bx, by, Constants.FOG.brazierRadius, 0, Math.PI * 2);
          ctx.stroke();
        }
        if (!check.ok && check.label) {
          ctx.font = "bold 9px Microsoft YaHei, sans-serif";
          ctx.fillStyle = "#fca5a5";
          ctx.fillText(check.label, bx - 32, by - 26);
        }
        ctx.restore();
      }

      /* 4. Depth-Sorted World Entities */
      const pcs = sceneData.prop_cell_size || 64;
      const cells = sceneData.prop_cells;
      const propImg = imgs["props.png"];
      const cfAnim = sceneData.campfire_anim || { start_cell: 0, frames: 8, fps: 10 };
      const drawables = [];

      // Living Resource Nodes
      for (let i = 0; i < state.nodes.length; i++) {
        const n = state.nodes[i];
        if (n.hp <= 0) continue;
        if (n.x < camLeft - 48 || n.x > camLeft + vw.w + 48 || n.y < camTop - 48 || n.y > camTop + vw.h + 48) continue;
        const cell = n.kind === "tree" ? cells.tree : (n.kind === "stone" ? cells.stone : cells.rich_ore);
        drawables.push({
          y: n.y + SORT_BASE_OFFSET,
          draw: () => {
            const jx = n.shake > 0 ? Math.sin(state.timeSec * 65) * 1.5 : 0;
            ctx.save();
            if (n.hitFlash > 0) ctx.filter = "brightness(1.8)";
            ctx.drawImage(propImg, cell * pcs, 0, pcs, pcs, Math.round(n.x - pcs / 2 + jx), Math.round(n.y - 61), pcs, pcs);
            ctx.restore();
            if (n.hp < n.maxHp) {
              ctx.fillStyle = "rgba(2, 6, 23, 0.75)";
              ctx.fillRect(n.x - 10, n.y + 3, 20, 3);
              ctx.fillStyle = n.kind === "tree" ? "#4ade80" : "#fbbf24";
              ctx.fillRect(n.x - 10, n.y + 3, 20 * (n.hp / n.maxHp), 3);
            }
          }
        });
      }

      // 8-Frame Animated Campfire + SOC Fuel Bar
      const fireCell = cfAnim.start_cell + (Math.floor(state.timeSec * cfAnim.fps) % cfAnim.frames);
      drawables.push({
        y: state.campfire.y + SORT_BASE_OFFSET,
        draw: () => {
          const cf = state.campfire;
          ctx.drawImage(propImg, fireCell * pcs, 0, pcs, pcs, cf.x - pcs / 2, cf.y - 61, pcs, pcs);
          if (typeof cf.fuel === "number") {
            const maxF = cf.maxFuel || 100;
            const ratio = Math.max(0, Math.min(1, cf.fuel / maxF));
            const bw = 28;
            const bx = Math.round(cf.x - bw / 2);
            const by = Math.round(cf.y + 6);
            ctx.fillStyle = "rgba(12, 10, 9, 0.85)";
            ctx.fillRect(bx - 1, by - 1, bw + 2, 5);
            const tier = Engine.getCampfireTier ? Engine.getCampfireTier(state) : "high";
            ctx.fillStyle = tier === "high" ? "#f97316" : (tier === "mid" ? "#f59e0b" : "#ef4444");
            ctx.fillRect(bx, by, Math.round(bw * ratio), 3);
            if (cf.fuel < 75 && Math.hypot(state.player.x - cf.x, state.player.y - cf.y) <= 46) {
              ctx.fillStyle = "rgba(12, 10, 9, 0.78)";
              ctx.fillRect(Math.round(cf.x - 22), Math.round(cf.y - 34), 44, 11);
              ctx.fillStyle = "#fdba74";
              ctx.font = "bold 8px Microsoft YaHei, sans-serif";
              ctx.textAlign = "center";
              ctx.fillText("[E] 添柴", cf.x, cf.y - 26);
              ctx.textAlign = "left";
            }
          }
        }
      });

      // Buildings (sprite mapping shared with the placement ghost)
      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        drawables.push({
          y: b.y + SORT_BASE_OFFSET,
          draw: () => {
            ctx.save();
            if (b.hitFlash > 0) ctx.filter = "brightness(1.9)";
            drawBuildingSprite(b.kind, b.x, b.y);
            ctx.restore();
            if (b.hp < b.maxHp) {
              ctx.fillStyle = "rgba(2, 6, 23, 0.8)";
              ctx.fillRect(b.x - 12, b.y + 3, 24, 3);
              ctx.fillStyle = "#38bdf8";
              ctx.fillRect(b.x - 12, b.y + 3, 24 * (b.hp / b.maxHp), 3);
            }
          }
        });
      }

      // Drops (icons.png 16x16: 0=wood, 1=stone, 2=iron/rich_ore; gold is drawn as a coin)
      for (let i = 0; i < state.drops.length; i++) {
        const d = state.drops[i];
        const isGold = d.resource === "gold";
        const iconCell = d.resource === "wood" ? 0 : (d.resource === "iron" ? 2 : 1);
        const bob = Math.sin(state.timeSec * 6 + i) * 2;
        drawables.push({
          y: d.y,
          draw: () => {
            if (isGold) {
              const cx = d.x;
              const cy = d.y - 8 + bob;
              ctx.fillStyle = "rgba(250, 204, 21, 0.28)";
              ctx.beginPath();
              ctx.arc(cx, cy + 2, 8, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = "#fbbf24";
              ctx.beginPath();
              ctx.arc(cx, cy, 5, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = "#b45309";
              ctx.beginPath();
              ctx.arc(cx, cy, 3, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = "#fef3c7";
              ctx.fillRect(Math.round(cx - 2), Math.round(cy - 3), 2, 1);
              return;
            }
            ctx.fillStyle = "rgba(250, 204, 21, 0.25)";
            ctx.beginPath();
            ctx.arc(d.x, d.y - 4 + bob, 7, 0, Math.PI * 2);
            ctx.fill();
            ctx.drawImage(imgs["icons.png"], iconCell * 16, 0, 16, 16, Math.round(d.x - 8), Math.round(d.y - 12 + bob), 16, 16);
          }
        });
      }

      // Enemies (24x24 spritesheet: row 3 Bat has 5 real frames; Boss scaled up cleanly)
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        if (e.hp <= 0) continue; // 已死但还没被清掉的残影不画（避免白光僵尸）
        const col = e.row === 3 ? (Math.floor(state.timeSec * 10 + i) % 5) : (Math.floor(state.timeSec * 4 + i) % 2);
        const sz = e.isBoss ? 34 : 24;
        const flyLift = e.row === 3 ? (4 + Math.sin(state.timeSec * 8 + i) * 2) : 0;
        drawables.push({
          y: e.y + SORT_BASE_OFFSET,
          draw: () => {
            // 影狼蓄力：地面红色预警线（起手 0.6 秒内可见）
            if (e.chargeWindup > 0) {
              ctx.save();
              ctx.strokeStyle = "rgba(248, 113, 113, 0.85)";
              ctx.lineWidth = 2;
              ctx.setLineDash([5, 4]);
              ctx.beginPath();
              ctx.moveTo(e.x, e.y - 4);
              ctx.lineTo(e.x + Math.cos(e.chargeAim) * 120, e.y - 4 + Math.sin(e.chargeAim) * 120);
              ctx.stroke();
              ctx.setLineDash([]);
              ctx.restore();
            }
            ctx.save();
            ctx.fillStyle = "rgba(2, 6, 23, 0.45)";
            ctx.beginPath();
            ctx.ellipse(e.x, e.y, e.radius * 0.85, 4, 0, 0, Math.PI * 2);
            ctx.fill();
            if (e.isBoss) {
              ctx.strokeStyle = "rgba(249, 115, 22, 0.65)";
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              ctx.arc(e.x, e.y - 8, e.radius + 4, 0, Math.PI * 2);
              ctx.stroke();
            }
            if (e.hitFlash > 0) ctx.filter = "brightness(2.4) contrast(1.4)";
            const flipX = e.row === 3 && state.player.x < e.x;
            ctx.translate(Math.round(e.x), Math.round(e.y - sz + 3 - flyLift));
            if (flipX) ctx.scale(-1, 1);
            ctx.drawImage(imgs["enemies.png"], col * 24, e.row * 24, 24, 24, -sz / 2, 0, sz, sz);
            ctx.restore();
            if (e.hp < e.maxHp) {
              const bw = e.isBoss ? 32 : 20;
              ctx.fillStyle = "rgba(2, 6, 23, 0.85)";
              ctx.fillRect(e.x - bw / 2, e.y - sz - 2 - flyLift, bw, 3);
              ctx.fillStyle = e.isBoss ? "#f97316" : (e.isRanged ? "#c084fc" : "#ef4444");
              ctx.fillRect(e.x - bw / 2, e.y - sz - 2 - flyLift, bw * Math.max(0, e.hp / e.maxHp), 3);
            }
          }
        });
      }

      // NPC (Day-1 keeper): hero sheet with a cold tint, fades out after the talk ends
      const npc = state.npc;
      if (npc && npc.visible && npc.fade > 0.01) {
        drawables.push({
          y: npc.y + SORT_FEET_OFFSET,
          draw: () => {
            const dirSpec = rigData.hero_sources.south;
            const frames = rigData.states.idle.frames;
            const frame = frames[Math.floor(state.timeSec * 4) % frames.length];
            const fw2 = rigData.frame_width * HERO_SCALE;
            const fh2 = rigData.frame_height * HERO_SCALE;
            const left = Math.round(npc.x - fw2 / 2);
            const top = Math.round(npc.y - fh2 + 22);
            ctx.save();
            ctx.globalAlpha = npc.fade;
            ctx.filter = "hue-rotate(205deg) saturate(0.5) brightness(0.8)";
            ctx.drawImage(
              imgs["hero_spritesheet.png"],
              frame.col * rigData.frame_width,
              dirSpec.row * rigData.frame_height,
              rigData.frame_width,
              rigData.frame_height,
              left,
              top,
              fw2,
              fh2
            );
            ctx.restore();
            ctx.save();
            ctx.globalAlpha = npc.fade;
            ctx.font = "bold 9px Microsoft YaHei, sans-serif";
            ctx.textAlign = "center";
            ctx.fillStyle = "rgba(2, 6, 23, 0.8)";
            ctx.fillText(npc.name || "守夜人", npc.x + 1, top + 11);
            ctx.fillStyle = "#cbd5e1";
            ctx.fillText(npc.name || "守夜人", npc.x, top + 10);
            ctx.textAlign = "left";
            ctx.restore();
          }
        });
      }

      // Hero + Socket Weapon
      drawables.push({
        y: state.player.y + SORT_FEET_OFFSET,
        draw: () => {
          drawHeroAndWeapon(state);
          drawHeroHpBar(state);
        }
      });

      // 地面危险区（史莱姆粘液）——画在实体之前，作为地面贴花
      drawHazards(state);

      drawables.sort((a, b) => a.y - b.y);
      for (let i = 0; i < drawables.length; i++) {
        drawables[i].draw();
      }

      /* 5. Projectiles */
      for (let i = 0; i < state.projectiles.length; i++) {
        const prj = state.projectiles[i];
        ctx.save();
        ctx.translate(prj.x, prj.y);
        ctx.rotate(prj.angle);
        ctx.drawImage(imgs["projectiles.png"], prj.cell * 16, 0, 16, 16, -8, -8, 16, 16);
        ctx.restore();
      }

      /* 6. Transient VFX (Slashes, Muzzle Flash, Impact Bursts) */
      for (let i = 0; i < fx.slashes.length; i++) {
        const sl = fx.slashes[i];
        const fIdx = Math.min(2, Math.floor((sl.age / sl.dur) * 3));
        ctx.save();
        ctx.translate(sl.x, sl.y);
        ctx.rotate(sl.angle);
        ctx.drawImage(imgs["vfx_slash.png"], fIdx * 32, 0, 32, 32, -6, -13, 26, 26);
        ctx.restore();
      }
      for (let i = 0; i < fx.muzzleFlashes.length; i++) {
        const mf = fx.muzzleFlashes[i];
        const prog = mf.age / mf.dur;
        const sz = Math.round(4 + (1 - prog) * 3);
        ctx.save();
        ctx.globalAlpha = 1 - prog * 0.4;
        ctx.fillStyle = mf.color;
        ctx.fillRect(mf.x - sz / 2, mf.y - sz / 2, sz, sz);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(mf.x - 1, mf.y - 1, 2, 2);
        ctx.restore();
      }
      for (let i = 0; i < fx.hits.length; i++) {
        const hv = fx.hits[i];
        const prog = hv.age / hv.dur;
        const sz = 18 + prog * 6;
        ctx.save();
        ctx.globalAlpha = 1 - prog * 0.65;
        ctx.drawImage(imgs["vfx_hit.png"], hv.cell * 24, 0, 24, 24, hv.x - sz / 2, hv.y - sz / 2, sz, sz);
        ctx.restore();
      }

      /* 7. Perimeter Safe Guide */
      ctx.save();
      ctx.strokeStyle = state.phase === "night" ? "rgba(249, 115, 22, 0.55)" : "rgba(250, 204, 21, 0.36)";
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(state.campfire.x, state.campfire.y, liveR, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        if (b.kind === "brazier") {
          ctx.beginPath();
          ctx.arc(b.x, b.y, b.lightBonus, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();

      ctx.restore(); // exit world-space transform

      /* 8. Screen-Space Ambient Lighting & Offscreen Radial Fog Mask */
      const amb = lightCfg.ambient_rgba || [255, 248, 232, 0.04];
      ctx.fillStyle = `rgba(${amb[0]}, ${amb[1]}, ${amb[2]}, ${amb[3]})`;
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const fc = lightCfg.fog_rgba || [15, 23, 42, 0.88];
      fctx.globalCompositeOperation = "source-over";
      fctx.clearRect(0, 0, fogCanvas.width, fogCanvas.height);
      fctx.fillStyle = `rgba(${fc[0]}, ${fc[1]}, ${fc[2]}, ${fc[3]})`;
      fctx.fillRect(0, 0, fogCanvas.width, fogCanvas.height);

      fctx.globalCompositeOperation = "destination-out";
      const cutHole = (wx, wy, wr) => {
        const sx = (wx - camLeft) * ZOOM;
        const sy = (wy - camTop) * ZOOM;
        const sr = wr * ZOOM;
        const grad = fctx.createRadialGradient(sx, sy, sr * 0.62, sx, sy, sr);
        grad.addColorStop(0, "rgba(0,0,0,1)");
        grad.addColorStop(1, "rgba(0,0,0,0)");
        fctx.fillStyle = grad;
        fctx.beginPath();
        fctx.arc(sx, sy, sr, 0, Math.PI * 2);
        fctx.fill();
      };
      cutHole(state.campfire.x, state.campfire.y, liveR);
      for (let i = 0; i < state.buildings.length; i++) {
        const b = state.buildings[i];
        if (b.kind === "brazier") cutHole(b.x, b.y, b.lightBonus);
      }
      ctx.drawImage(fogCanvas, 0, 0);

      /* 8.5 NPC speech bubble (dialogue style "bubble"), above the fog so it stays readable */
      const dlgLine = state.dialogue && state.dialogue.active
        ? state.dialogue.lines[state.dialogue.index]
        : null;
      if (dlgLine && dlgLine.style === "bubble" && npc && npc.visible && npc.fade > 0.01) {
        drawNpcBubble(state, dlgLine.text);
      }

      /* 9. Crisp World Floating Texts (drawn after fog mask in screen space so always readable!) */
      ctx.save();
      ctx.font = "bold 13px Microsoft YaHei, sans-serif";
      for (let i = 0; i < fx.floatTexts.length; i++) {
        const ft = fx.floatTexts[i];
        const prog = ft.age / ft.dur;
        const sp = worldToScreen(ft.x, ft.y);
        const fy = sp.y - prog * 26;
        ctx.globalAlpha = Math.max(0, 1 - prog * 0.85);
        ctx.fillStyle = "#020617";
        ctx.fillText(ft.text, sp.x - 24 + 1, fy + 1);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, sp.x - 24, fy);
      }
      ctx.restore();

      /* 10. Boss HP Bar (top-center if alive) & Mini-Map */
      const boss = state.enemies.find((e) => e.isBoss);
      if (boss) {
        const bw = 320;
        const bx = (canvas.width - bw) / 2;
        const by = 18;
        ctx.save();
        ctx.fillStyle = "rgba(2, 6, 23, 0.85)";
        ctx.fillRect(bx - 4, by - 4, bw + 8, 28);
        ctx.strokeStyle = "#f97316";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx - 4, by - 4, bw + 8, 28);
        ctx.fillStyle = "#fdba74";
        ctx.font = "bold 12px Microsoft YaHei, sans-serif";
        ctx.fillText(`🔥 精英夜魔首领  HP ${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`, bx + 4, by + 10);
        ctx.fillStyle = "#334155";
        ctx.fillRect(bx, by + 15, bw, 6);
        ctx.fillStyle = "#ea580c";
        ctx.fillRect(bx, by + 15, bw * Math.max(0, boss.hp / boss.maxHp), 6);
        ctx.restore();
      }

      if (state.status !== "title") {
        drawClock(state);
        drawMiniMap(state);
      }
    }

    return {
      render,
      consumeEvents,
      screenToWorld,
      worldToScreen
    };
  }

  return {
    ASSET_FILES,
    loadImages,
    createRenderer
  };
});