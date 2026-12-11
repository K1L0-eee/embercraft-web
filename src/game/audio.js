(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.EmberCraft = root.EmberCraft || {};
    root.EmberCraft.Audio = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function createAudioManager() {
    let ctx = null;
    let muted = false;
    let volume = 0.7;

    try {
      if (typeof localStorage !== "undefined") {
        const savedVol = localStorage.getItem("embercraft_vol");
        if (savedVol !== null) {
          const parsed = Number(savedVol);
          if (Number.isFinite(parsed)) volume = Math.max(0, Math.min(1, parsed));
        }
        const savedMute = localStorage.getItem("embercraft_mute");
        if (savedMute !== null) muted = savedMute === "1";
      }
    } catch (_err) {
      // ignore storage errors on restricted origins
    }

    function ensureContext() {
      if (muted || volume <= 0.001) return null;
      if (typeof window === "undefined") return null;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) {
        try {
          ctx = new AC();
        } catch (_err) {
          return null;
        }
      }
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }
      return ctx;
    }

    // ---- Real sampled hit SFX (harvest swing only) ----
    // Only the chopping/mining impact is sampled; pickup & node-break stay procedural.
    const SAMPLE_SRC = {
      wood: "assets/sfx/impactWood_000.ogg",
      stone: "assets/sfx/stone_1.wav",
      metal: "assets/sfx/impactMetal_000.ogg"
    };
    const SAMPLE_POOL_SIZE = 4;
    const samplePools = {};

    function samplePool(name) {
      if (samplePools[name]) return samplePools[name];
      const src = SAMPLE_SRC[name];
      if (!src || typeof Audio === "undefined") return null;
      const pool = { list: [], idx: 0 };
      for (let i = 0; i < SAMPLE_POOL_SIZE; i++) {
        try {
          const el = new Audio(src);
          el.preload = "auto";
          pool.list.push(el);
        } catch (_err) {
          // Audio element unavailable: fall back to the procedural tone
        }
      }
      samplePools[name] = pool;
      return pool;
    }

    function playSample(name, gain) {
      if (muted || volume <= 0.001) return false;
      const pool = samplePool(name);
      if (!pool || !pool.list.length) return false;
      const el = pool.list[pool.idx % pool.list.length];
      pool.idx += 1;
      try {
        el.volume = Math.max(0, Math.min(1, (gain || 0.85) * volume));
        el.currentTime = 0;
        const played = el.play();
        if (played && typeof played.catch === "function") played.catch(() => {});
      } catch (_err) {
        return false;
      }
      return true;
    }

    function tone(freq0, freq1, dur, type, vol, delay) {
      const ac = ensureContext();
      if (!ac) return;
      const t0 = ac.currentTime + (delay || 0);
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type || "square";
      osc.frequency.setValueAtTime(Math.max(40, freq0), t0);
      if (freq1 && freq1 !== freq0) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq1), t0 + dur);
      }
      const scaledVol = Math.max(0.001, (vol || 0.08) * volume);
      gain.gain.setValueAtTime(scaledVol, t0);
      gain.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.02);
    }

    function playEvent(ev) {
      if (muted || !ev) return;
      switch (ev.type) {
        case "melee_slash":
          tone(360, 140, 0.09, "triangle", 0.08);
          break;
        case "harvest_hit": {
          const sampleName = ev.kind === "tree" ? "wood" : (ev.kind === "rich_ore" ? "metal" : "stone");
          if (!playSample(sampleName, 0.85)) {
            tone(ev.kind === "tree" ? 190 : 520, ev.kind === "tree" ? 110 : 320, 0.07, ev.kind === "tree" ? "triangle" : "square", 0.07);
          }
          break;
        }
        case "harvest_break":
          tone(280, 560, 0.12, "triangle", 0.08);
          break;
        case "pickup":
          tone(620, 880, 0.06, "sine", 0.05);
          break;
        case "ranged_fire":
          if (ev.weaponId === "sun_cannon") {
            tone(180, 62, 0.16, "sawtooth", 0.11);
          } else {
            tone(740, 320, 0.08, "triangle", 0.07);
          }
          break;
        case "turret_fire":
          tone(540, 310, 0.05, "triangle", 0.035);
          break;
        case "enemy_fire":
          tone(420, 170, 0.1, "sine", 0.05);
          break;
        case "hit":
          tone(210, 95, 0.07, "sawtooth", 0.06);
          break;
        case "enemy_kill":
          tone(340, 140, 0.11, "square", 0.05);
          break;
        case "build":
          tone(240, 420, 0.09, "square", 0.07);
          tone(420, 540, 0.08, "triangle", 0.05, 0.06);
          break;
        case "upgrade":
          tone(440, 554, 0.09, "triangle", 0.08, 0);
          tone(554, 659, 0.09, "triangle", 0.08, 0.08);
          tone(659, 880, 0.16, "triangle", 0.09, 0.16);
          break;
        case "craft":
          tone(380, 660, 0.1, "sine", 0.07);
          break;
        case "player_hurt":
          tone(160, 72, 0.14, "sawtooth", 0.1);
          break;
        case "phase_change":
          tone(ev.phase === "night" ? 196 : 330, ev.phase === "night" ? 130 : 262, 0.25, "sawtooth", 0.07);
          break;
        case "dawn":
          tone(440, 660, 0.14, "sine", 0.07, 0);
          tone(554, 880, 0.18, "sine", 0.07, 0.1);
          break;
        case "achievement":
          tone(523, 659, 0.1, "triangle", 0.08, 0);
          tone(659, 784, 0.1, "triangle", 0.08, 0.09);
          tone(784, 1046, 0.22, "triangle", 0.09, 0.18);
          break;
        case "victory":
          tone(523, 523, 0.12, "triangle", 0.09, 0);
          tone(659, 659, 0.12, "triangle", 0.09, 0.12);
          tone(784, 784, 0.12, "triangle", 0.09, 0.24);
          tone(1046, 1046, 0.35, "triangle", 0.1, 0.36);
          break;
        case "defeat":
          tone(293, 220, 0.2, "sawtooth", 0.08, 0);
          tone(220, 130, 0.35, "sawtooth", 0.08, 0.2);
          break;
        case "error":
          tone(180, 140, 0.07, "square", 0.045);
          break;
        default:
          break;
      }
    }

    function setMuted(v) {
      muted = Boolean(v);
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem("embercraft_mute", muted ? "1" : "0");
      } catch (_err) {}
    }

    function setVolume(v) {
      volume = Math.max(0, Math.min(1, Number(v) || 0));
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem("embercraft_vol", String(volume));
      } catch (_err) {}
    }

    function playTestSound() {
      ensureContext();
      tone(523, 659, 0.08, "triangle", 0.09, 0);
      tone(659, 880, 0.12, "triangle", 0.09, 0.07);
    }

    function unlock() {
      const ac = ensureContext();
      samplePool("wood");
      samplePool("stone");
      samplePool("metal");
      return ac;
    }

    return {
      unlock,
      setMuted,
      isMuted() { return muted; },
      setVolume,
      getVolume() { return volume; },
      playTestSound,
      playEvent
    };
  }

  return { createAudioManager };
});
