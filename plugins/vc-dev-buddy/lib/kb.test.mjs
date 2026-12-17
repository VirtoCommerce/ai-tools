import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { anchorMatch, find, indexPath, isEntryId, listDocs, loadDoc, loadEntry, loadIndex, MAX_CHARS, outline, parseQuery, rank, section } from "./kb.mjs";

const E = [
  { id: "KB-00000001", subject: "Cart line quantity drops '-' keystrokes", question: "", anchors: ["/cart"], trust: 5, status: "active" },
  { id: "KB-00000002", subject: "Order row click opens details in a new tab by design", question: "", anchors: ["/account/orders/{id}"], trust: 9, status: "active" },
  { id: "KB-00000003", subject: "Old order row behaviour", question: "", anchors: ["/account/orders/{id}"], trust: 2, status: "superseded" },
  { id: "KB-00000004", subject: "Breadcrumb links take the preset color_link", question: "breadcrumb colour", anchors: ["/catalog"], trust: 1, status: "active" },
  { id: "KB-00000005", subject: "products query paging", question: "", anchors: ["Query.products", "POST /graphql"], trust: 3, status: "active" },
];

test("parseQuery separates coordinates from words", () => {
  assert.deepEqual(parseQuery("/account/orders/ GET Query.products OrderLineItemType.configurationItems row colour"), {
    coords: ["/account/orders", "Query.products", "OrderLineItemType.configurationItems"],
    words: ["row", "colour"],
  });
});

test("anchorMatch: placeholders, parents, operations", () => {
  assert.equal(anchorMatch("/account/orders/123", "/account/orders/{id}"), 2);
  assert.equal(anchorMatch("/account/orders", "/account/orders/{id}"), 1);
  assert.equal(anchorMatch("/cart", "/account/orders/{id}"), 0);
  assert.equal(anchorMatch("/api/files/1", "GET /api/files/{id}"), 2);
  assert.equal(anchorMatch("Query.products", "Query.products"), 2);
  assert.equal(anchorMatch("Query.products", "/catalog"), 0);
});

test("rank: route hits first, superseded skipped, weak word matches dropped", () => {
  assert.deepEqual(rank(E, "/account/orders/55").map((e) => e.id), ["KB-00000002"]);
  assert.deepEqual(rank(E, "breadcrumb color_link").map((e) => e.id), ["KB-00000004"]);
  assert.deepEqual(rank(E, "breadcrumb something"), []);
  assert.deepEqual(rank(E, "Query.products").map((e) => e.id), ["KB-00000005"]);
});

test("isEntryId rejects paths", () => {
  assert.equal(isEntryId("KB-0047E1FA"), true);
  assert.equal(isEntryId("../README"), false);
  assert.equal(isEntryId("KB-0047E1FA/../x"), false);
});

const ok = (body) => async () => ({ ok: true, status: 200, text: async () => body });
const down = async () => ({ ok: false, status: 503, text: async () => "" });

test("loadIndex: fetches and caches, then serves a fresh cache, then a stale one when offline", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-dev-buddy-kb-"));
  try {
    const env = { CLAUDE_PLUGIN_DATA: dir };
    const first = await loadIndex({ env, fetchImpl: ok(JSON.stringify({ entries: E })) });
    assert.equal(first.entries.length, E.length);
    assert.ok(existsSync(indexPath(env)));
    const cached = await loadIndex({ env, fetchImpl: down });
    assert.equal(cached.stale, false);
    const old = new Date(Date.now() - 7 * 60 * 60 * 1000);
    utimesSync(indexPath(env), old, old);
    const stale = await loadIndex({ env, fetchImpl: down });
    assert.equal(stale.stale, true);
    assert.equal(stale.entries.length, E.length);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadIndex: no cache and no network means not read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-dev-buddy-kb-"));
  try {
    const r = await loadIndex({ env: { CLAUDE_PLUGIN_DATA: dir }, fetchImpl: down });
    assert.equal(r.entries, null);
    writeFileSync(indexPath({ CLAUDE_PLUGIN_DATA: dir }), "not json");
    assert.equal((await loadIndex({ env: { CLAUDE_PLUGIN_DATA: dir }, fetchImpl: down })).entries, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadEntry refuses anything but an entry id", async () => {
  await assert.rejects(loadEntry("../index", { fetchImpl: ok("x") }), /not an entry id/);
  assert.equal(await loadEntry("KB-00000001", { fetchImpl: ok("body") }), "body");
});

const DOC = ["---", "domain_slug: x", "---", "# Title", "## §1 — Purpose", "text", "### Actors", "a", "```", "# not a heading", "```",
  "## §5 — Where the layers DISAGREE", "d1", "## §6 — Coverage", "c"].join("\n");

test("outline: headings with their length, code fences ignored", () => {
  const o = outline(DOC);
  assert.deepEqual(o.map((h) => [h.level, h.title, h.lines]), [
    [1, "Title", 12], [2, "§1 — Purpose", 7], [3, "Actors", 5], [2, "§5 — Where the layers DISAGREE", 2], [2, "§6 — Coverage", 2],
  ]);
});

test("section: by heading words, up to the next heading of its level", () => {
  assert.equal(section(DOC, "layers disagree").text, "## §5 — Where the layers DISAGREE\nd1");
  assert.equal(section(DOC, "purpose").text.split("\n").length, 7);
  assert.equal(section(DOC, "nothing like it"), null);
});

test("loadDoc: refuses paths, falls back to the next folder, says when nothing could be read", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-dev-buddy-kb-"));
  try {
    const env = { CLAUDE_PLUGIN_DATA: dir };
    await assert.rejects(loadDoc("../secrets", { env, fetchImpl: ok("x") }), /not a note name/);
    const byUrl = async (url) => (url.includes("/architecture/") ? { ok: true, status: 200, text: async () => "arch" } : { ok: false, status: 404, text: async () => "" });
    assert.equal((await loadDoc("vc-frontend-architecture", { env, fetchImpl: byUrl })).text, "arch");
    assert.equal((await loadDoc("missing", { env, fetchImpl: down })).text, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("listDocs: notes with what they answer, from the roster; no template", async () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-dev-buddy-kb-"));
  try {
    const roster = [
      "### `agents/` — 2 files", "| [`README.md`](./agents/README.md) | teams |",
      "### `architecture/` — 1 files", "| [`vc-frontend-architecture.md`](./architecture/vc-frontend-architecture.md) | repo anatomy |",
      "### `domain/` — 2 files", "| [`auth.md`](./domain/auth.md) | sign-in |", "| [`domain-map.md`](./domain/domain-map.md) | shape |",
    ].join("\n");
    const r = await listDocs({ env: { CLAUDE_PLUGIN_DATA: dir }, fetchImpl: ok(roster) });
    assert.deepEqual(r.docs, { architecture: [{ name: "vc-frontend-architecture", about: "repo anatomy" }], domain: [{ name: "auth", about: "sign-in" }] });
    assert.equal((await listDocs({ env: { CLAUDE_PLUGIN_DATA: join(dir, "x") }, fetchImpl: ok("# nothing") })).docs, null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("section and find stay under the size cap, however long the lines", () => {
  const row = `| D | ${"x".repeat(5000)} |`;
  const doc = ["## §6 — Where the layers DISAGREE", row, row, row, row, "## §7 — Gaps", "g"].join("\n");
  const s = section(doc, "disagree");
  assert.equal(s.cut, true);
  assert.ok(s.text.length <= MAX_CHARS);
  const f = find(doc, "| d |");
  assert.equal(f.count, 4);
  assert.equal(f.cut, true);
  assert.ok(f.text.startsWith("[§6 — Where the layers DISAGREE] | D |"));
  assert.ok(section(["## a", "y".repeat(MAX_CHARS * 2)].join("\n"), "a").text.length <= MAX_CHARS + 10);
});

test("find: lines with every word, headings excluded", () => {
  assert.deepEqual(find(DOC, "d1"), { text: "[§5 — Where the layers DISAGREE] d1", cut: false, count: 1 });
  assert.equal(find(DOC, "purpose").count, 0);
});
