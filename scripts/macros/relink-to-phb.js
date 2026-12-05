(async () => {
  if (!game.user.isGM) {
    ui.notifications.warn("Blooming Rot 2 relink: GM only.");
    return;
  }

  const SOURCE_PACK_PREFIXES = [
    "dnd-players-handbook",
    "dnd-dungeon-masters-guide",
    "dnd-monster-manual"
  ];

  const PACK_PRIORITY = [
    "dnd-players-handbook",
    "dnd-dungeon-masters-guide",
    "dnd-monster-manual"
  ];

  // Features BR2 writes by hand for each sheet. The official items of these names are the wrong thing for an NPC
  // (the PHB Battle Master Parry, the PHB Bard Spellcasting, the PHB rogue Sneak Attack on a class scale value,
  // the Monster Manual's unfilled Multiattack template), so they are never relinked. See gm-fix-ledger SHEET-01..03.
  const SKIP_NAMES = new Set(["multiattack", "parry", "spellcasting", "sneak attack"]);

  // ---- guard 1: source modules installed? ----
  const sourcePacks = game.packs.filter(p =>
    SOURCE_PACK_PREFIXES.some(prefix => p.collection.startsWith(prefix)) &&
    p.documentName === "Item"
  );

  if (sourcePacks.length === 0) {
    ChatMessage.create({
      content: `<h3>Blooming Rot 2 — Relink</h3>
        <p><strong>No source modules found.</strong></p>
        <p>This macro requires the official D&amp;D 2024 modules:</p>
        <ul>
          <li>Player's Handbook (<code>dnd-players-handbook</code>)</li>
          <li>Dungeon Master's Guide (<code>dnd-dungeon-masters-guide</code>)</li>
          <li>Monster Manual (<code>dnd-monster-manual</code>)</li>
        </ul>
        <p>Install at least one and re-run.</p>`,
      whisper: [game.user.id]
    });
    return;
  }

  // ---- guard 2: find BR2 actors imported into the world ----
  //
  // A world actor is "from BR2" if either:
  //   - its core.sourceId flag points at a Compendium.blooming-rot-2.* pack
  //   - or its blooming-rot-2 flag block is present
  //   - or (fallback) it came in via Import All Content and we can detect
  //     the original compendium via _stats.compendiumSource.
  //
  // This catches actors imported by drag, by "Import All Content", and by
  // any folder organisation the user has applied afterward.
  const isBR2Actor = (a) => {
    const sid = a?.flags?.core?.sourceId;
    if (sid && typeof sid === "string" && sid.includes("blooming-rot-2.")) return true;
    if (a?.flags?.["blooming-rot-2"]) return true;
    const cs = a?._stats?.compendiumSource;
    if (cs && typeof cs === "string" && cs.includes("blooming-rot-2.")) return true;
    return false;
  };

  const br2Actors = game.actors.filter(isBR2Actor);

  if (br2Actors.length === 0) {
    ChatMessage.create({
      content: `<h3>Blooming Rot 2 — Relink</h3>
        <p><strong>No imported BR2 actors found in this world.</strong></p>
        <p>Foundry does not permit persistent modification of a module's compendium packs,
        so this macro relinks <em>world-imported</em> actors. To use it:</p>
        <ol>
          <li>Open the Compendium tab, expand each <strong>Blooming Rot 2 &mdash; Phase N &mdash; NPCs</strong> pack.</li>
          <li>Right-click the pack &rarr; <strong>Import All Content</strong> into a folder (e.g. "BR2 &mdash; Phase 1").</li>
          <li>(Or drag individual actors as you need them.)</li>
          <li>Re-run this macro.</li>
        </ol>
        <p><em>This macro can be run as many times as you like; it skips already-linked items and reports new ones.</em></p>`,
      whisper: [game.user.id]
    });
    return;
  }

  ui.notifications.info(`BR2 relink: ${br2Actors.length} BR2 actor(s) in world; indexing ${sourcePacks.length} source pack(s)...`);

  // ---- name normalization ----
  const normalize = (s) => String(s ?? "")
    .toLowerCase()
    .replace(/\s*\(.*?\)\s*/g, " ")  // drop parentheticals like "(10)"
    .replace(/[^a-z0-9 ]+/g, " ")         // strip punctuation
    .replace(/\s+/g, " ")
    .trim();

  // ---- build name -> [matches] index from PHB/DMG/MM ----
  const nameIndex = new Map();
  for (const pack of sourcePacks) {
    let index;
    try {
      index = await pack.getIndex({ fields: ["type", "img"] });
    } catch (err) {
      console.warn("BR2 relink: failed to index", pack.collection, err);
      continue;
    }
    for (const entry of index) {
      const key = normalize(entry.name);
      if (!key) continue;
      if (!nameIndex.has(key)) nameIndex.set(key, []);
      nameIndex.get(key).push({
        uuid: `Compendium.${pack.collection}.Item.${entry._id}`,
        type: entry.type,
        packId: pack.collection,
        img: entry.img,
        name: entry.name
      });
    }
  }

  // ---- pick best candidate: the SAME item type only, then PHB > DMG > MM ----
  // Foundry will not change a document's type through a normal update (the system data model would change under it),
  // so a name that exists officially only as another type is left alone and reported, not relinked.
  const pickBestMatch = (item, candidates) => {
    if (!candidates || candidates.length === 0) return null;
    const sameType = candidates.filter(c => c.type === item.type);
    if (!sameType.length) return null;
    const ranked = [...sameType].sort((a, b) => {
      const ai = PACK_PRIORITY.findIndex(p => a.packId.startsWith(p));
      const bi = PACK_PRIORITY.findIndex(p => b.packId.startsWith(p));
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
    });
    return ranked[0];
  };

  // ---- check if an item is already linked to PHB/DMG/MM ----
  const isAlreadyLinked = (item) => {
    const sid = item?.flags?.core?.sourceId
      ?? item?._stats?.compendiumSource
      ?? item?._source?.flags?.core?.sourceId;
    if (!sid || typeof sid !== "string") return false;
    return SOURCE_PACK_PREFIXES.some(p => sid.includes(`Compendium.${p}`));
  };

  // ---- walk world actors, relink ----
  const stats = {
    actors: br2Actors.length,
    actorsTouched: 0,
    linked: 0,
    alreadyLinked: 0,
    skipped: 0,
    typeMismatch: [],
    handWritten: 0,
    missing: [],
    errors: []
  };

  for (const actor of br2Actors) {
    const updates = [];
    for (const item of actor.items) {
      if (isAlreadyLinked(item)) {
        stats.alreadyLinked++;
        continue;
      }
      if (SKIP_NAMES.has(normalize(item.name))) {
        stats.handWritten++;
        continue;
      }
      const candidates = nameIndex.get(normalize(item.name)) ?? [];
      const best = pickBestMatch(item, candidates);
      if (!best) {
        stats.skipped++;
        if (candidates.length) {
          stats.typeMismatch.push(`${actor.name}: ${item.name} (${item.type}; official item is ${[...new Set(candidates.map(c => c.type))].join("/")})`);
        } else {
          stats.missing.push(`${actor.name}: ${item.name}`);
        }
        continue;
      }
      let sourceDoc;
      try {
        sourceDoc = await fromUuid(best.uuid);
      } catch (err) {
        console.warn("BR2 relink: failed to load", best.uuid, err);
        stats.errors.push(`${actor.name}: ${item.name} (load failed)`);
        continue;
      }
      if (!sourceDoc) {
        stats.errors.push(`${actor.name}: ${item.name} (not found)`);
        continue;
      }
      const sourceData = sourceDoc.toObject();
      delete sourceData._id;
      const merged = foundry.utils.mergeObject(
        sourceData,
        {
          _id: item.id,
          flags: foundry.utils.mergeObject(
            sourceData.flags ?? {},
            { core: { sourceId: best.uuid } },
            { inplace: false }
          )
        },
        { inplace: false }
      );
      updates.push(merged);
      stats.linked++;
    }
    if (updates.length) {
      try {
        await actor.updateEmbeddedDocuments("Item", updates);
        stats.actorsTouched++;
      } catch (err) {
        // one bad item must not cost the actor every other link: retry one at a time and name the one that fails
        console.warn("BR2 relink: batch update failed for", actor.name, "- retrying item by item", err);
        let ok = 0;
        for (const u of updates) {
          try {
            await actor.updateEmbeddedDocuments("Item", [u]);
            ok++;
          } catch (err2) {
            const name = actor.items.get(u._id)?.name ?? u._id;
            console.error("BR2 relink: update failed for", actor.name, name, err2);
            stats.errors.push(`${actor.name}: ${name} (${err2?.message ?? err2})`);
            stats.linked--;
          }
        }
        if (ok) stats.actorsTouched++;
      }
    }
  }

  // ---- whispered chat report ----
  const skippedHtml = stats.missing.length
    ? `<details><summary>Skipped (${stats.missing.length}) — likely custom BR2 items, kept as-is</summary><ul>${stats.missing.map(m => `<li>${m}</li>`).join("")}</ul></details>`
    : "";
  const mismatchHtml = stats.typeMismatch.length
    ? `<details><summary>Type mismatch (${stats.typeMismatch.length}) — the official item of that name is another kind of document; kept as-is</summary><ul>${stats.typeMismatch.map(m => `<li>${m}</li>`).join("")}</ul></details>`
    : "";
  const errorHtml = stats.errors.length
    ? `<details><summary>Errors (${stats.errors.length})</summary><ul>${stats.errors.map(m => `<li>${m}</li>`).join("")}</ul></details>`
    : "";
  ChatMessage.create({
    content: `<h3>Blooming Rot 2 — Relink Complete</h3>
      <p><strong>${stats.actors}</strong> BR2 actors found in the world (<strong>${stats.actorsTouched}</strong> modified).</p>
      <p><strong>${stats.linked}</strong> items newly linked to PHB/DMG/MM.</p>
      <p><strong>${stats.alreadyLinked}</strong> items already linked (skipped).</p>
      <p><strong>${stats.skipped}</strong> items with no PHB/DMG/MM match of the same type (kept as-is — likely custom BR2 gear or unique NPC features).</p>
      <p><strong>${stats.handWritten}</strong> hand-written BR2 features left alone (Multiattack, Parry, Spellcasting, Sneak Attack).</p>
      ${skippedHtml}
      ${mismatchHtml}
      ${errorHtml}
      <p><em>Idempotent — re-run after importing more actors.</em></p>`,
    whisper: [game.user.id]
  });
  ui.notifications.info(`BR2 relink: ${stats.linked} newly linked, ${stats.alreadyLinked} already linked, ${stats.skipped} no match, ${stats.errors.length} errors.`);
})();
