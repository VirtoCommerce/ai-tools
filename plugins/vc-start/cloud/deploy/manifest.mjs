// backend/packages.json — reading it, and editing it with the smallest possible diff.
//
// WHY A TEXT EDIT AND NOT JSON.stringify. The manifest is 391 hand-maintained lines with
// inconsistent indentation, trailing spaces, and the odd `_comment`. A parse/serialise
// round-trip reformats every one of those lines, so a one-module change arrives as a
// 391-line diff that nobody can review — on a file where a single wrong entry rolls back the
// whole environment's deploy. So: locate the right `Modules` array in the TEXT, splice in (or
// cut out) exactly one object, leave every other byte alone.
//
// The text edit is then CHECKED STRUCTURALLY (verifyEdit): re-parse the result and assert it
// differs from the original in exactly the one entry we intended and nowhere else. A clever
// text edit that silently mangled something would fail there rather than at deploy time.

import { compareVersions } from "./registry.mjs";

export const SOURCES = ["AzureBlob", "GithubReleases"];

export function parseManifest(text) {
  let m;
  try { m = JSON.parse(text); }
  catch (e) { throw new Error(`backend/packages.json is not valid JSON: ${e.message}`); }
  if (!Array.isArray(m.Sources)) throw new Error("backend/packages.json has no Sources array");
  return m;
}

// An entry's effective module id. Three shapes occur in the wild on the same branch:
//   { Id: "VirtoCommerce.Cart", Version: "3.1009.0" }              → plain
//   { Id: "VirtoCommerce.AlgoliaSearch_3.801.0", BlobName: … }     → id carries a version suffix
//   { BlobName: "VirtoCommerce.AIDocumentProcessing_3.901.0-pr-7-05c5.zip" }  → no Id at all
// Treating the last two as "not present" is how a module ends up declared twice.
export function entryId(entry) {
  if (entry.Id) return String(entry.Id).replace(/_\d+(\.\d+)*.*$/, "");
  if (entry.BlobName) return String(entry.BlobName).replace(/\.zip$/i, "").replace(/_\d+(\.\d+)*.*$/, "");
  return null;
}

export function entryVersion(entry) {
  if (entry.Version) return String(entry.Version);
  // Strip the extension BEFORE matching: a prerelease suffix legitimately contains dots
  // ("…_3.1000.0-pr-2-9e9c.zip"), so a `(?:\.zip)?$` alternative just gets eaten by the
  // greedy suffix class and the ".zip" ends up inside the version.
  const m = String(entry.BlobName || entry.Id || "").replace(/\.zip$/i, "").match(/_(\d+(?:\.\d+)*(?:-[\w.-]+)?)$/);
  return m ? m[1] : null;
}

export function declaredModules(manifest) {
  const out = [];
  for (const src of manifest.Sources || []) {
    for (const e of src.Modules || []) {
      out.push({ source: src.Name, id: entryId(e), version: entryVersion(e), entry: e });
    }
  }
  return out;
}

export function findDeclared(manifest, id) {
  const want = String(id).toLowerCase();
  return declaredModules(manifest).find((d) => String(d.id || "").toLowerCase() === want) || null;
}

// Is the module's required platform version satisfied by the manifest's platform? A module
// built for a NEWER platform than the image is the classic silent-failure install.
export function platformCompatible(manifest, modulePlatformVersion) {
  if (!modulePlatformVersion || !manifest.PlatformVersion) return { ok: true, unknown: true };
  const cmp = compareVersions(modulePlatformVersion, manifest.PlatformVersion);
  return { ok: cmp <= 0, unknown: false, needs: modulePlatformVersion, has: manifest.PlatformVersion };
}

// ---------------------------------------------------------------------------------------
// text surgery
// ---------------------------------------------------------------------------------------

// Scan forward from an opening bracket to its match, skipping over string literals (a `]`
// inside a BlobName would otherwise end the array early).
function matchBracket(text, openIdx) {
  const open = text[openIdx];
  const close = open === "[" ? "]" : "}";
  let depth = 0, inStr = false, esc = false;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === open) depth++;
    else if (c === close) { depth--; if (!depth) return i; }
  }
  throw new Error("backend/packages.json: unbalanced brackets — refusing to edit it");
}

// Locate the `Modules: [ … ]` array belonging to one named source block.
// Exported so platform.mjs can reuse this tested matcher instead of keeping a second copy.
export function locateModulesArray(text, sourceName) {
  const nameRe = new RegExp(`"Name"\\s*:\\s*"${sourceName}"`);
  const nameAt = text.search(nameRe);
  if (nameAt < 0) throw new Error(`backend/packages.json has no "${sourceName}" source block`);
  const modulesRe = /"Modules"\s*:\s*\[/g;
  modulesRe.lastIndex = nameAt;
  const m = modulesRe.exec(text);
  if (!m) throw new Error(`backend/packages.json: the "${sourceName}" source block has no Modules array`);
  const open = m.index + m[0].length - 1;
  return { open, close: matchBracket(text, open) };
}

// Top-level `{ … }` spans inside a Modules array. Exported for the same reason.
export function entrySpans(text, open, close) {
  const spans = [];
  let i = open + 1;
  while (i < close) {
    const c = text[i];
    if (c === "{") { const end = matchBracket(text, i); spans.push({ start: i, end }); i = end + 1; continue; }
    if (c === '"') { // shouldn't happen in a well-formed array, but never scan into a string
      let j = i + 1, esc = false;
      while (j < close && (esc || text[j] !== '"')) { esc = !esc && text[j] === "\\"; j++; }
      i = j + 1; continue;
    }
    i++;
  }
  return spans;
}

// Indentation of the last entry, so an inserted block lines up with its neighbours instead of
// announcing itself as machine-written.
function entryIndent(text, spans, open) {
  const ref = spans.length ? spans[spans.length - 1].start : open + 1;
  const lineStart = text.lastIndexOf("\n", ref) + 1;
  const ws = text.slice(lineStart, ref).match(/^[ \t]*/)[0];
  return ws || "        ";
}

const NL = (text) => (text.includes("\r\n") ? "\r\n" : "\n");

// Insert one entry at the END of a source's Modules array.
export function addEntryText(text, sourceName, entryObj) {
  const { open, close } = locateModulesArray(text, sourceName);
  const spans = entrySpans(text, open, close);
  const indent = entryIndent(text, spans, open);
  const nl = NL(text);
  const body = JSON.stringify(entryObj, null, 2)
    .split("\n")
    .map((l, i) => (i === 0 ? indent + l : indent + l))
    .join(nl);

  if (!spans.length) {
    return text.slice(0, open + 1) + nl + body + nl + text.slice(close);
  }
  const last = spans[spans.length - 1];
  // Insert straight after the previous entry's closing brace, with a comma — everything the
  // previous entry's own line already contains (including any trailing spaces) is untouched.
  return text.slice(0, last.end + 1) + "," + nl + body + text.slice(last.end + 1);
}

// Remove the entry whose effective id matches, wherever it is declared.
export function removeEntryText(text, id) {
  const want = String(id).toLowerCase();
  for (const sourceName of SOURCES) {
    let loc;
    try { loc = locateModulesArray(text, sourceName); } catch { continue; }
    const spans = entrySpans(text, loc.open, loc.close);
    for (let i = 0; i < spans.length; i++) {
      const raw = text.slice(spans[i].start, spans[i].end + 1);
      let obj; try { obj = JSON.parse(raw); } catch { continue; }
      if (String(entryId(obj) || "").toLowerCase() !== want) continue;
      // Cut the entry plus exactly one comma: the preceding one when we're removing the last
      // entry, otherwise the following one. Leaving both (or neither) produces invalid JSON.
      let start = spans[i].start, end = spans[i].end + 1;
      if (i < spans.length - 1) {
        const after = text.slice(end, spans[i + 1].start);
        end += after.indexOf(",") + 1;
        // drop the now-empty line the entry occupied
        const rest = text.slice(end);
        const lead = rest.match(/^[ \t]*\r?\n/);
        if (lead) end += lead[0].length;
        const lineStart = text.lastIndexOf("\n", start) + 1;
        if (!text.slice(lineStart, start).trim()) start = lineStart;
      } else if (i > 0) {
        const before = text.slice(spans[i - 1].end + 1, start);
        start = spans[i - 1].end + 1 + before.lastIndexOf(",");
      } else {
        const lineStart = text.lastIndexOf("\n", start) + 1;
        if (!text.slice(lineStart, start).trim()) start = lineStart;
        const rest = text.slice(end);
        const lead = rest.match(/^[ \t]*\r?\n/);
        if (lead) end += lead[0].length;
      }
      return { text: text.slice(0, start) + text.slice(end), source: sourceName, entry: obj };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------------------
// the structural check that makes the text surgery trustworthy
// ---------------------------------------------------------------------------------------

// Assert `after` is `before` with exactly one entry added to (or removed from) one source and
// NOTHING else changed. Throws with a specific reason; returns true when clean.
export function verifyEdit(beforeText, afterText, { op, source, entry, id }) {
  const before = parseManifest(beforeText);
  const after = parseManifest(afterText);

  const scalarKeys = ["ManifestVersion", "PlatformVersion", "PlatformImage", "PlatformImageTag"];
  for (const k of scalarKeys) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) throw new Error(`edit changed ${k} — refusing (${JSON.stringify(before[k])} → ${JSON.stringify(after[k])})`);
  }
  if (JSON.stringify(before.ModuleSources) !== JSON.stringify(after.ModuleSources)) throw new Error("edit changed ModuleSources — refusing");
  if (before.Sources.length !== after.Sources.length) throw new Error("edit changed the number of source blocks — refusing");

  for (let i = 0; i < before.Sources.length; i++) {
    const b = before.Sources[i], a = after.Sources[i];
    if (b.Name !== a.Name) throw new Error("edit reordered or renamed the source blocks — refusing");
    for (const k of Object.keys(b)) {
      if (k === "Modules") continue;
      if (JSON.stringify(b[k]) !== JSON.stringify(a[k])) throw new Error(`edit changed ${b.Name}.${k} — refusing`);
    }
    const touched = b.Name === source;
    const bm = b.Modules || [], am = a.Modules || [];
    if (!touched) {
      if (JSON.stringify(bm) !== JSON.stringify(am)) throw new Error(`edit changed the ${b.Name} block, which it was not supposed to touch — refusing`);
      continue;
    }
    if (op === "add") {
      if (am.length !== bm.length + 1) throw new Error(`add should leave ${b.Name} with ${bm.length + 1} entries, got ${am.length} — refusing`);
      if (JSON.stringify(am.slice(0, bm.length)) !== JSON.stringify(bm)) throw new Error(`add disturbed the existing ${b.Name} entries — refusing`);
      if (JSON.stringify(am[am.length - 1]) !== JSON.stringify(entry)) throw new Error(`add wrote ${JSON.stringify(am[am.length - 1])}, expected ${JSON.stringify(entry)} — refusing`);
    } else {
      if (am.length !== bm.length - 1) throw new Error(`remove should leave ${b.Name} with ${bm.length - 1} entries, got ${am.length} — refusing`);
      const want = String(id).toLowerCase();
      const dropped = bm.filter((e) => String(entryId(e) || "").toLowerCase() === want);
      if (dropped.length !== 1) throw new Error(`remove matched ${dropped.length} entries for ${id} — refusing`);
      const expected = bm.filter((e) => String(entryId(e) || "").toLowerCase() !== want);
      if (JSON.stringify(am) !== JSON.stringify(expected)) throw new Error(`remove disturbed the surviving ${b.Name} entries — refusing`);
    }
  }
  return true;
}

// A compact unified-style diff of the changed lines, with `context` lines around each hunk — what the person
// confirms. A plain LCS over lines: the files are a few hundred lines, and an edit may touch several places
// (a bump and an add in one plan), so a single prefix/suffix splice would print everything between them.
export function lineDiff(beforeText, afterText, { context = 2 } = {}) {
  const b = beforeText.split("\n"), a = afterText.split("\n");
  let p = 0;
  while (p < b.length && p < a.length && b[p] === a[p]) p++;
  let s = 0;
  while (s < b.length - p && s < a.length - p && b[b.length - 1 - s] === a[a.length - 1 - s]) s++;
  const B = b.slice(p, b.length - s), A = a.slice(p, a.length - s);
  const L = Array.from({ length: B.length + 1 }, () => new Uint32Array(A.length + 1));
  for (let i = B.length - 1; i >= 0; i--) for (let j = A.length - 1; j >= 0; j--) L[i][j] = B[i] === A[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const ops = [];
  for (let k = 0; k < p; k++) ops.push([" ", b[k]]);
  let i = 0, j = 0;
  while (i < B.length || j < A.length) {
    if (i < B.length && j < A.length && B[i] === A[j]) { ops.push([" ", B[i]]); i++; j++; }
    else if (i < B.length && (j >= A.length || L[i + 1][j] >= L[i][j + 1])) ops.push(["-", B[i++]]);
    else ops.push(["+", A[j++]]);
  }
  for (let k = b.length - s; k < b.length; k++) ops.push([" ", b[k]]);
  const keep = ops.map(() => false);
  ops.forEach(([t], k) => { if (t !== " ") for (let c = Math.max(0, k - context); c <= Math.min(ops.length - 1, k + context); c++) keep[c] = true; });
  const out = [];
  let gap = false;
  ops.forEach(([t, line], k) => {
    if (!keep[k]) { gap = true; return; }
    if (gap && out.length) out.push("  …");
    gap = false;
    out.push(`${t === " " ? " " : t} ${line}`);
  });
  return out.join("\n");
}
