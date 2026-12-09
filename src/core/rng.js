(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.EmberCraft = root.EmberCraft || {};
    root.EmberCraft.Rng = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  function normalizeSeed(seed) {
    if (typeof seed === "number" && Number.isFinite(seed)) {
      return (seed >>> 0) || 1;
    }
    if (typeof seed === "string" && seed.length > 0) {
      let h = 2166136261 >>> 0;
      for (let i = 0; i < seed.length; i++) {
        h ^= seed.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return h >>> 0 || 1;
    }
    return 20261209;
  }

  /**
   * Deterministic Mulberry32 PRNG.
   * Safe for serialization via `.getState()`.
   */
  function createRng(seed) {
    let a = normalizeSeed(seed);

    function next() {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    function range(min, max) {
      return min + next() * (max - min);
    }

    function int(min, maxInclusive) {
      return Math.floor(range(min, maxInclusive + 1));
    }

    function pick(arr) {
      if (!arr || arr.length === 0) return undefined;
      return arr[Math.floor(next() * arr.length)];
    }

    function getState() {
      return a >>> 0;
    }

    return { next, range, int, pick, getState };
  }

  return { createRng, normalizeSeed };
});
