#!/usr/bin/env node
// node bin/kb.mjs ask "<route or GraphQL operation> <words>"   — entries about it, best first
// node bin/kb.mjs show KB-XXXXXXXX                             — one entry in full
// node bin/kb.mjs domains                                      — the domain maps and architecture notes
// node bin/kb.mjs domain <name>                                — a note's headings, with their length
// node bin/kb.mjs domain <name> "<heading words>"              — one section of it
// Exit codes: 0 found, 1 nothing recorded or no such section, 3 could not be read.
import { listDocs, loadDoc, loadEntry, loadIndex, outline, rank, section } from "../lib/kb.mjs";

const [verb, ...rest] = process.argv.slice(2);
const arg = rest.join(" ").trim();

async function domain(name, query) {
  let doc;
  try {
    doc = await loadDoc(name);
  } catch (err) {
    console.log(`kb: ${err.message}`);
    return 3;
  }
  if (doc.text === null) {
    console.log(`kb: no note "${name}" could be read (${doc.why}); see: kb.mjs domains`);
    return 3;
  }
  if (doc.stale) console.log(`kb: using a cached copy, the note could not be refreshed (${doc.why}).`);
  if (!query) {
    for (const h of outline(doc.text)) if (h.level >= 2 && h.level <= 3) console.log(`${"  ".repeat(h.level - 2)}${h.title} (${h.lines} lines)`);
    return 0;
  }
  const s = section(doc.text, query);
  if (!s) {
    console.log(`kb: no heading in "${name}" contains: ${query}`);
    return 1;
  }
  console.log(s.text);
  if (s.cut) console.log(`\nkb: section cut at 300 lines; ask for one of its sub-headings.`);
  if (s.others.length) console.log(`\nkb: also matching: ${s.others.join(" | ")}`);
  return 0;
}

async function main() {
  if (verb === "ask" && arg) {
    const { entries, stale, why } = await loadIndex();
    if (!entries) {
      console.log(`kb: the base could not be read (${why}).`);
      return 3;
    }
    if (stale) console.log(`kb: using a cached copy, the base could not be refreshed (${why}).`);
    const hits = rank(entries, arg);
    if (!hits.length) {
      console.log("kb: nothing recorded about this.");
      return 1;
    }
    for (const e of hits) {
      const flags = [`trust ${e.trust ?? 0}`, e.disputed ? "disputed" : null].filter(Boolean).join(", ");
      console.log(`${e.id} (${flags}): ${e.subject}`);
      if (e.anchors?.length) console.log(`  at: ${e.anchors.join(" · ")}`);
    }
    return 0;
  }
  if (verb === "show" && arg) {
    try {
      console.log((await loadEntry(arg)).trimEnd());
      return 0;
    } catch (err) {
      console.log(`kb: ${err.message}`);
      return 3;
    }
  }
  if (verb === "domains") {
    const { docs, why } = await listDocs();
    if (!docs) {
      console.log(`kb: the notes could not be listed (${why}).`);
      return 3;
    }
    for (const [folder, names] of Object.entries(docs)) console.log(`${folder}: ${names.join(", ")}`);
    return 0;
  }
  if (verb === "domain" && rest[0]) return domain(rest[0], rest.slice(1).join(" ").trim());
  console.log('usage: kb.mjs ask "<route or operation> <words>" | show KB-XXXXXXXX | domains | domain <name> ["<heading words>"]');
  return 2;
}

process.exitCode = await main();
