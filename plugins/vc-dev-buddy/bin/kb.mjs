#!/usr/bin/env node
// node bin/kb.mjs ask "<route or GraphQL operation> <words>"   — entries about it, best first
// node bin/kb.mjs show KB-XXXXXXXX                             — one entry in full
// node bin/kb.mjs domains                                      — the domain maps and architecture notes
// node bin/kb.mjs domain <name>                                — a note's headings, with their length
// node bin/kb.mjs domain <name> "<heading words>"              — one section of it
// node bin/kb.mjs find <name> "<words>"                        — the paragraphs and table rows that mention them
// Exit codes: 0 found, 1 nothing recorded or no such section, 3 could not be read.
import { find, listDocs, loadDoc, loadEntry, loadIndex, MAX_CHARS, outline, rank, section } from "../lib/kb.mjs";

const [verb, ...rest] = process.argv.slice(2);
const arg = rest.join(" ").trim();

const size = (chars) => (chars < 1000 ? `${chars} chars` : `${Math.round(chars / 1000)}k chars`);

async function domain(name, query, mode = "section") {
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
    const lines = doc.text.split("\n");
    const when = ["generated", "rev"].map((k) => new RegExp(`^${k}:\\s*(.+)$`, "m").exec(doc.text)?.[1]).filter(Boolean);
    if (when.length) console.log(`(written: ${when.join(", rev ")})`);
    for (const h of outline(doc.text))
      if (h.level >= 2 && h.level <= 3)
        console.log(`${"  ".repeat(h.level - 2)}${h.title} (${size(lines.slice(h.line, h.line + h.lines).join("\n").length)})`);
    return 0;
  }
  if (mode === "find") {
    const f = find(doc.text, query);
    if (!f.count) {
      console.log(`kb: no line in "${name}" contains all of: ${query}`);
      return 1;
    }
    console.log(f.text);
    if (f.cut) console.log(`\nkb: ${f.count} lines match; shown up to ${size(MAX_CHARS)}. Add a word to narrow it.`);
    return 0;
  }
  const s = section(doc.text, query);
  if (!s) {
    console.log(`kb: no heading in "${name}" contains: ${query}`);
    return 1;
  }
  console.log(s.text);
  if (s.cut) console.log(`\nkb: section cut at ${size(MAX_CHARS)}; read a sub-heading, or find <name> "<words>" for the rows you need.`);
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
    const { docs, stale, why } = await listDocs();
    if (!docs) {
      console.log(`kb: the notes could not be listed (${why}).`);
      return 3;
    }
    if (stale) console.log(`kb: using a cached list, it could not be refreshed (${why}).`);
    for (const [folder, notes] of Object.entries(docs)) {
      console.log(`${folder}/`);
      for (const n of notes) console.log(`  ${n.name}: ${n.about}`);
    }
    return 0;
  }
  if (verb === "domain" && rest[0]) return domain(rest[0], rest.slice(1).join(" ").trim());
  if (verb === "find" && rest[0] && rest.length > 1) return domain(rest[0], rest.slice(1).join(" ").trim(), "find");
  console.log('usage: kb.mjs ask "<route or operation> <words>" | show KB-XXXXXXXX | domains | domain <name> ["<heading words>"] | find <name> "<words>"');
  return 2;
}

process.exitCode = await main();
