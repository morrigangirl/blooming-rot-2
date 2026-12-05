#!/usr/bin/env node
// Blooming Rot 2 — generator for the relink macro JSON.
//
// Emits:
//   packs/_source/module-macros/macro-relink-to-phb.json
//
// The macro inside that JSON is the runtime utility:
//   "Relink BR2 Actors to PHB/DMG/MM"
//
// We keep the JS body in this file as a template literal so we can edit
// it normally (no \n / \" escaping nightmare), and let JSON.stringify
// handle the encoding when we serialize the Macro document.
//
// Re-run this any time you tweak the macro source:
//   node scripts/build-macro-pack.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const OUT_DIR = path.join(ROOT, "packs", "_source", "module-macros");
const OUT_FILE = path.join(OUT_DIR, "macro-relink-to-phb.json");

// Stable IDs so re-runs are idempotent.
const MACRO_ID = "BR2MacroRelink01";

const MACRO_NAME = "Relink BR2 Actors to PHB/DMG/MM";
const MACRO_IMG = "icons/svg/dice-target.svg";

// === The macro script body ===
//
// Runs inside the user's Foundry world. Walks the world's imported BR2
// actors (game.actors), finds each item's real PHB/DMG/MM 2024 counterpart
// by NAME, and replaces the bundled stub with the real document — proper
// icons, weapon masteries, official rules text. Items without a match
// (custom BR2 gear, NPC features) stay exactly as shipped.
//
// IMPORTANT: This operates on actors IMPORTED INTO THE WORLD, not on the
// compendium packs themselves. Foundry does not permit persistent
// modification of a module's shipped compendium packs, so the workflow is:
//
//   1. Import the BR2 actors you want into the world (drag from compendium,
//      or right-click compendium → Import All Content).
//   2. Run this macro. It relinks the world-imported actors' items.
//   3. Drag those actors to the table as needed.
//
// Re-run this any time you import new BR2 actors. Idempotent. GM-only.

// The macro body lives in scripts/macros/relink-to-phb.js, edited as ordinary JavaScript and read verbatim.
// (It was a template literal here until v2.0.1; the v1.9.9 fix was made to the pack JSON only, so every build
// after it regenerated the old body and shipped the type-changing bug again. One source now.)
const COMMAND = fs.readFileSync(path.join(HERE, "macros", "relink-to-phb.js"), "utf8");

// === Build the Macro document JSON ===

const macroDoc = {
  _key: `!macros!${MACRO_ID}`,
  _id: MACRO_ID,
  name: MACRO_NAME,
  type: "script",
  author: null,
  img: MACRO_IMG,
  scope: "global",
  command: COMMAND,
  folder: null,
  sort: 0,
  ownership: { default: 0 },
  flags: {
    "blooming-rot-2": {
      kind: "utility-macro",
      purpose: "relink-actors-to-phb-dmg-mm"
    }
  },
  _stats: {
    compendiumSource: null,
    duplicateSource: null,
    exportSource: null,
    coreVersion: "13.351",
    systemId: "dnd5e",
    systemVersion: "5.3.0",
    createdTime: null,
    modifiedTime: null,
    lastModifiedBy: null
  }
};

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT_FILE, JSON.stringify(macroDoc, null, 2) + "\n");
console.log(`Wrote ${path.relative(ROOT, OUT_FILE)} (${MACRO_NAME})`);
