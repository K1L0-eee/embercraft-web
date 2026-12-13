"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const { createRng } = require(path.join(ROOT, "src/core/rng.js"));

describe("EmberCraft Architecture & Quality Gates", () => {
  test("Zero-DOM Gate: src/core/*.js contains no browser or DOM globals", () => {
    const coreDir = path.join(ROOT, "src/core");
    const files = fs.readdirSync(coreDir).filter((f) => f.endsWith(".js"));
    assert.ok(files.length > 0, "Expected at least one JS file in src/core");

    const forbidden = /\b(window|document|Image|AudioContext|localStorage|performance)\b/g;
    for (const file of files) {
      const content = fs.readFileSync(path.join(coreDir, file), "utf8");
      const matches = content.match(forbidden);
      assert.strictEqual(
        matches,
        null,
        `src/core/${file} contains forbidden DOM/browser global(s): ${JSON.stringify(matches)}`
      );
    }
  });

  test("JS Syntax Gate: all 6 game source files pass node --check", () => {
    const jsFiles = [
      "src/core/rng.js",
      "src/core/constants.js",
      "src/core/engine.js",
      "src/game/audio.js",
      "src/game/renderer.js",
      "src/game/main.js"
    ];
    for (const rel of jsFiles) {
      const fullPath = path.join(ROOT, rel);
      assert.doesNotThrow(
        () => execFileSync(process.execPath, ["--check", fullPath], { stdio: "pipe" }),
        `Syntax check failed for ${rel}`
      );
    }
  });

  test("file:// Playability Redline: no ES modules, no fetch(), no toDataURL()", () => {
    const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
    assert.ok(!/type\s*=\s*["']module["']/i.test(html), "index.html must not use <script type=\"module\">");
    assert.ok(!/\bfetch\s*\(/i.test(html), "index.html must not call fetch()");
    assert.ok(
      html.includes("assets/generated/compiled_data.js"),
      "index.html must load assets/generated/compiled_data.js"
    );

    const gameDir = path.join(ROOT, "src/game");
    const gameFiles = fs.readdirSync(gameDir).filter((f) => f.endsWith(".js"));
    for (const file of gameFiles) {
      const content = fs.readFileSync(path.join(gameDir, file), "utf8");
      assert.ok(
        !/\btoDataURL\s*\(/.test(content),
        `src/game/${file} must not call canvas.toDataURL()`
      );
    }
  });

  test("Deterministic PRNG: createRng reproduces identical sequences for identical seeds", () => {
    const r1 = createRng(123456);
    const r2 = createRng(123456);
    const r3 = createRng(654321);

    const seq1 = Array.from({ length: 20 }, () => r1.next());
    const seq2 = Array.from({ length: 20 }, () => r2.next());
    const seq3 = Array.from({ length: 20 }, () => r3.next());

    assert.deepStrictEqual(seq1, seq2);
    assert.notDeepStrictEqual(seq1, seq3);
    for (const v of seq1) {
      assert.ok(v >= 0 && v < 1, `PRNG value out of [0, 1): ${v}`);
    }
  });
});
