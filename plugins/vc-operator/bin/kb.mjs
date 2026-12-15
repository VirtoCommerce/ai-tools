#!/usr/bin/env node
// node bin/kb.mjs ask "<route or GraphQL operation> <words>"   — entries about it, best first
// node bin/kb.mjs show KB-XXXXXXXX                             — one entry in full
// Exit codes: 0 found, 1 the base holds nothing on it, 3 the base could not be read.
import { loadEntry, loadIndex, rank } from "../lib/kb.mjs";

const [verb, ...rest] = process.argv.slice(2);
const arg = rest.join(" ").trim();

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
  console.log('usage: kb.mjs ask "<route or operation> <words>" | kb.mjs show KB-XXXXXXXX');
  return 2;
}

process.exitCode = await main();
