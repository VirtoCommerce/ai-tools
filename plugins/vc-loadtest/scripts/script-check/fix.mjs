// scripts/script-check/fix.mjs — apply the followed differences on the sprint branch and push it (D-052, D-063).
//
// The script update runs on `loadtest/sprint-<NN-NN>`. No person approves a script change (D-017, D-019, D-052): a
// FOLLOW from the triage is either applied here or journaled `applied:false` with its reason — never silently dropped.
// What a sprint branch may change is knowledge/harness-rules.md (the zones of harness v2, D-071; checked by
// lib/branch-rules.mjs). The base must be harness v2 (main.ts, operations/GraphQLOperation.ts, model.json
// methodology): on any other base `fix` stops with "harness is not v2".
//   - a document fix replaces graphql/<operationName>.graphql with the page's document (print(parse()) form);
//   - a rename writes graphql/<New>.graphql, removes graphql/<Old>.graphql (when no other class opens it), turns
//     every step-map entry and threshold key of Old into New with the threshold carried over (renameInModel), and
//     turns `super('Old')` into `super('New')` in the operation class that sends Old (operations/*.ts) — the class keeps its name, its variables() and its checks() (the oracle is a
//     multiset of checks() entries over all files, each kept under the same class OR operation, so it holds);
//   - a variables fix removes a top-level key the page no longer sends from the object the class's variables()
//     returns (only when the key is there exactly once; otherwise it is journaled, not guessed);
//   - a removal is journaled, never applied here: the call sits in pages/ (critical: comparability), where the agent
//     removes it by hand in the smoke loop and commits with `fix --commit-only`;
//   - a WIRING difference (a new operation, a new or retyped variable, two documents under one name) needs a value
//     from the journey: the agent wires it — an operation class in operations/, its call in pages/, the step map, a
//     new pause in methodology.think when the storefront's path needs one (harness-rules.md) — and commits with
//     `fix --commit-only`; until then it stays applied:null, and the smoke step journals what is still null as
//     applied:false (D-019).
// Every applied change lands in reports/<NN-NN>/decisions.json as `applied:true` with the file and the lines.
//
// Git: plain local git for branch, add and commit (no token); fetch and push go through the bridge —
// `node "$VC_RUN" git-gh push origin loadtest/sprint-<NN-NN>`. Before every commit and push the WHOLE branch diff since
// its merge-base with the base branch (staged included) is classified with classifyBranchDiff (every zone, the
// harness's own lib/model.js for the versions) and checked with checkOracle: a refusal stops before commit and push;
// the classes go into the journal (`branchDiff`). Never force-pushes. The git and bridge runners are injected (deps),
// so the reference cases run with fakes.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import { checkOracle, classifyBranchDiff, MAIN_TS, MODEL_JSON, notV2Reason, OPERATION_BASE, OPERATIONS_DIR, oracleSources, reportsPrefix, returnedObject, sprintBranch, SPRINT_RE, topLevelParts, tsClasses, methodOf, zonePaths } from "../lib/branch-rules.mjs";
import { baseBranch, harness, harnessVersions, outputRoot, readSettings, readState, Stop, updateState, vcRun } from "../lib/core.mjs";
import { readDecisions, sprintDir, writeDecisions } from "../lib/decisions.mjs";
import { readForms, readOperationClasses } from "./forms.mjs";
import { baseOperation, operationClass } from "./script-files.mjs";

export const branchFor = sprintBranch;
/** The phases that end a cycle without a run (a stopping finding, three failed smokes). */
export const BLOCKED = Object.freeze(["blocked-product", "blocked-smoke"]);
const toRel = (root, p) => relative(root, p).split(sep).join("/");

/** Default runners: local git in the harness clone, the bridge for fetch / push. */
export function defaultFixDeps(root = outputRoot()) {
  return {
    root,
    git: (args) => {
      const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
    },
    vcRun: (args) => vcRun(args, { cwd: root }),
    // The base branch: the harness's default branch, read on GitHub (D-043) — once per process.
    base: (() => { let b = null; return () => (b ||= baseBranch(readSettings(root).repo.name, root)); })(),
    readFile: (p) => readFileSync(p, "utf8"),
    writeFile: (p, t) => writeFileSync(p, t),
    removeFile: (p) => rmSync(p, { force: true }),
    exists: (p) => existsSync(p),
    // The harness's own version hash (lib/model.js canonical), for "new history line".
    versionsOf: () => harnessVersions(root),
  };
}

function must(r, what) {
  if (r.code !== 0) throw new Stop(`${what} failed: ${(r.stderr || r.stdout || "").trim().split("\n").pop() || `exit ${r.code}`}`);
  return r.stdout.trim();
}

/**
 * Remove one top-level key from the object the variables() of the class sending `op` returns (with its comma); null
 * when the class, its returned object literal or exactly one such key is not there.
 */
export function removeVarKey(source, op, key) {
  const c = tsClasses(source).find((x) => x.operation === op);
  const m = c && methodOf(c.body, "variables");
  const r = m && returnedObject(m.text);
  if (!r) return null;
  const at = c.bodyFrom + m.from + r.from + 1; // the literal's inside, in the source
  const parts = topLevelParts(r.text.slice(1, -1));
  const keyOf = (t) => { const k = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$]*))\s*(?::|$)/.exec(t); return k ? k[1] ?? k[2] ?? k[3] : null; };
  const hits = parts.map((p, i) => [p, i]).filter(([p]) => keyOf(p.text) === key);
  if (hits.length !== 1) return null;
  const [p, i] = hits[0];
  // From this part to the next one (its comma included); the last part takes the comma before it; the only part takes
  // a trailing comma after it (`{ key: x, }` → `{ }`, never `{ , }`).
  const inner = r.text.slice(1, -1);
  const trailing = /^\s*,/.exec(inner.slice(p.to));
  const from = at + (i + 1 < parts.length || i === 0 ? p.from : parts[i - 1].to);
  const to = at + (i + 1 < parts.length ? parts[i + 1].from : parts.length === 1 && trailing ? p.to + trailing[0].length : p.to);
  return source.slice(0, from) + source.slice(to);
}

/** `super('Old')` → `super('New')` in an operation class's file; null when the call is not there exactly once. */
export function renameSuper(source, from, to) {
  const re = new RegExp(`super\\(\\s*(['"])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1\\s*\\)`, "g");
  const hits = source.match(re) || [];
  if (hits.length !== 1) return null;
  return source.replace(re, (m, q) => `super(${q}${to}${q})`);
}

/** 1-based line numbers of `after` that differ from `before` (a trimmed common prefix/suffix — enough to cite). */
export function changedLines(before, after) {
  const a = (before ?? "").split("\n");
  if (after === null) return []; // a removed file: no line of it is left
  const b = after.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length - 1;
  let eb = b.length - 1;
  while (ea >= s && eb >= s && a[ea] === b[eb]) { ea--; eb--; }
  if (eb < s) return s < b.length || before === null ? [] : [Math.min(s + 1, b.length)]; // a pure deletion: the line where it was
  return [s + 1, eb + 1];
}

/** The index of the brace that closes the one at `open` in JSON text (strings respected); -1 when unbalanced. Pure. */
function jsonClose(text, open) {
  let depth = 0;
  for (let i = open, q = false; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === "\\") i++; else if (c === '"') q = false; continue; }
    if (c === '"') q = true;
    else if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) return i;
  }
  return -1;
}

/**
 * model.json after a rename `from` → `to` (0.5.3, the drill's M4), its layout kept: every step-map entry and every
 * `thresholds.<profile>.operations` key of `from` becomes `to`, and each such profile records it as carried over
 * (`thresholds.<profile>._carriedOver.<to> = "<from>"`, critical: thresholds — the owner sees the numbers moved, no
 * number is written). Null when `from` is not in the model or `to` already is. Pure.
 */
export function renameInModel(text, from, to) {
  const q = (n) => `"${n}"`;
  if (!text.includes(q(from)) || text.includes(q(to))) return null;
  let model;
  try { model = JSON.parse(text); } catch { return null; }
  // A sprint branch may change only the step map, thresholds.*.operations and thresholds.*._carriedOver
  // (knowledge/harness-rules.md): `_base` and `_headroom` keep the old name — _carriedOver says where it went.
  const profiles = Object.entries(model.thresholds || {}).filter(([k, v]) => !k.startsWith("_") && v && v.operations && from in v.operations).map(([k]) => k);
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = text.replace(new RegExp(`([\\[,]\\s*)"${esc}"(?=\\s*[,\\]])`, "g"), `$1${q(to)}`); // an item of a step-map list
  const th = out.indexOf('"thresholds"');
  for (const p of profiles) {
    const at = out.indexOf(`${q(p)}: {`, th);
    if (at === -1) return null;
    const open = out.indexOf("{", at);
    // The key in thresholds.<profile>.operations, whatever its value (an object, a number or null).
    const ops = out.indexOf('"operations"', open);
    const oOpen = ops === -1 ? -1 : out.indexOf("{", ops);
    const oClose = oOpen === -1 ? -1 : jsonClose(out, oOpen);
    if (oClose === -1 || oClose > jsonClose(out, open)) return null;
    const renamed = out.slice(oOpen, oClose).replace(new RegExp(`"${esc}"(\\s*:)`), `${q(to)}$1`);
    out = `${out.slice(0, oOpen)}${renamed}${out.slice(oClose)}`;
    const close = jsonClose(out, open);
    const body = out.slice(open, close + 1);
    const co = body.indexOf('"_carriedOver": {');
    if (co !== -1) {
      const cOpen = open + body.indexOf("{", co);
      const cClose = jsonClose(out, cOpen);
      const inner = out.slice(cOpen + 1, cClose).trim();
      out = `${out.slice(0, cClose).replace(/\s*$/, "")}${inner ? ", " : " "}${q(to)}: ${q(from)} ${out.slice(cClose)}`;
    } else {
      const indent = (/\n([ \t]*)\S/.exec(out.slice(open)) || [])[1] ?? "      ";
      out = `${out.slice(0, open + 1)}\n${indent}"_carriedOver": { ${q(to)}: ${q(from)} },${out.slice(open + 1)}`;
    }
  }
  if (out === text) return null;
  let after;
  try { after = JSON.parse(out); } catch { return null; }
  // Every profile's key moved (a nested `"<from>":` deeper in an entry must not have been taken for it).
  if (profiles.some((p) => from in after.thresholds[p].operations || !(to in after.thresholds[p].operations))) return null;
  return out;
}

/**
 * The file edits the comparison's mechanical differences make. Reads files, writes nothing.
 * @returns {{ edits: Array<{path, rel, ops: string[], kinds: string[], before: string|null, after: string}>, notApplied: Array<{op, kind, group?, reason}>, applied: Array<{op, kind, group?, files: string[]}>, changedOps: string[] }}
 */
export function planFix(compare, { root = outputRoot(), deps = defaultFixDeps(root) } = {}) {
  const loadTests = harness.loadTests(root);
  const files = new Map();
  const notApplied = [];
  const applied = [];
  const docTexts = new Map();
  const diffs = compare.differences || [];
  // Documents first: a variable is removed only when the operation's FINAL document no longer declares it.
  const mech = diffs.filter((d) => d.fixability === "mechanical" && d.fix).sort((a, b) => (a.fix.type === "document" ? 0 : 1) - (b.fix.type === "document" ? 0 : 1));
  const fileOf = (path) => files.get(path) || { path, ops: new Set(), kinds: new Set(), before: deps.exists(path) ? deps.readFile(path) : null, after: deps.exists(path) ? deps.readFile(path) : null };
  // An operation that also has a wiring difference (a new or retyped variable) keeps its old document until the
  // agent wires the value: a new document whose variables the operation class cannot fill would only fail the smoke.
  const wiringOps = new Map();
  for (const d of diffs) if (d.fixability === "wiring" && d.op && !wiringOps.has(d.op)) wiringOps.set(d.op, d.kind);
  const droppedDoc = new Set();
  // One operation class serves every group whose script calls it: a change is applied only when EVERY such group
  // followed it, and never to an operation some group did not follow (different documents, a finding on it).
  const callers = compare.callers || null;
  const held = new Set(compare.held || []);
  const followedBy = (pred) => new Set(mech.filter(pred).map((x) => x.group));
  const everyOf = (groups, pred) => !groups || !groups.length || groups.every((g) => followedBy(pred).has(g));
  const everyCaller = (op, pred) => everyOf(callers && callers[op], pred);
  const classOf = (op) => operationClass(loadTests, op);
  // The graphql file each operation reads (Rule 5: a variant may have its own, GetCategory_Tree.graphql, or share its
  // operation's, SearchProducts.graphql); a document change and a variable's removal go through that file.
  const variantFiles = new Map(Object.values(readForms(loadTests).byOp).flat().map((v) => [v.name, String(v.documentFile).split(/[\\/]/).pop()]));
  const docFileOf = (op, fix = null) => (fix && fix.file) || variantFiles.get(op) || `${classOf(op)?.operationName || baseOperation(op)}.graphql`;
  const refuse = (d, op, reason) => notApplied.push({ op, kind: d.kind, group: d.group, reason });
  for (const d of mech) {
    const opName = d.fix.operationName || d.op;
    const scriptOp = d.fix.type === "rename" ? d.fix.from : d.fix.type === "remove-variables" ? d.fix.op : opName;
    if (held.has(scriptOp) || held.has(opName)) { refuse(d, opName, `another group's walk of ${scriptOp} was not followed (a finding or different documents) — the shared operation class keeps its form`); continue; }
    if (d.fix.type === "document" && !everyCaller(opName, (x) => x.fix.type === "document" && (x.fix.operationName || x.op) === opName && x.fix.text === d.fix.text)) { refuse(d, opName, `not every group whose script calls ${opName} (${(callers[opName] || []).join(", ")}) shows this document — one class serves them all`); continue; }
    if (d.fix.type === "document" && wiringOps.has(opName)) {
      if (!droppedDoc.has(opName)) {
        droppedDoc.add(opName);
        notApplied.push({ op: opName, kind: d.kind, group: d.group, reason: `the operation also has a ${wiringOps.get(opName)} difference that needs a value from the journey — its document changes together with that wiring` });
      }
      continue;
    }
    if (d.fix.type === "document") {
      const file = docFileOf(opName, d.fix);
      const prev = docTexts.get(file);
      if (prev !== undefined && prev !== null && prev.text !== d.fix.text) {
        notApplied.push({ op: opName, kind: d.kind, group: d.group, reason: `the walks give two different documents for graphql/${file} (${[...new Set([prev.op, opName])].join(", ")}) — one document per file: wiring (a variant of its own, harness Rule 5)` });
        docTexts.set(file, null);
      } else if (prev === undefined) docTexts.set(file, { text: d.fix.text, kind: d.kind, group: d.group, op: opName, ops: new Set([opName]) });
      else if (prev) prev.ops.add(opName);
    } else if (d.fix.type === "rename") {
      const done = applied.find((a) => a.kind === "renamed" && a.op === d.fix.operationName && a.from === d.fix.from);
      if (done) { done.groups.push(d.group); continue; } // the same rename, seen by another group: applied once
      if (!everyCaller(d.fix.from, (x) => x.fix.type === "rename" && x.fix.from === d.fix.from && x.fix.operationName === d.fix.operationName)) { refuse(d, d.fix.operationName, `not every group whose script calls ${d.fix.from} (${(callers[d.fix.from] || []).join(", ")}) shows the rename to ${d.fix.operationName} — one class serves them all`); continue; }
      if (classOf(d.fix.operationName) || (callers && callers[d.fix.operationName])) { refuse(d, d.fix.operationName, `the script already has an operation class for ${d.fix.operationName} — renaming ${d.fix.from} onto it would put two classes under one name (wiring)`); continue; }
      const path = classOf(d.fix.from)?.file;
      if (!path) { notApplied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, reason: `no class in operations/ sends ${d.fix.from} — nothing to rename` }); continue; }
      const cur = fileOf(path);
      const next = renameSuper(cur.after, d.fix.from, d.fix.operationName);
      if (next === null) { notApplied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, reason: `super('${d.fix.from}') is not in ${toRel(root, path)} exactly once` }); continue; }
      cur.after = next;
      cur.ops.add(d.fix.operationName);
      cur.kinds.add(d.kind);
      files.set(path, cur);
      const docPath = join(loadTests, "graphql", `${d.fix.operationName}.graphql`);
      const doc = fileOf(docPath);
      doc.after = `${d.fix.text}\n`;
      doc.ops.add(d.fix.operationName);
      doc.kinds.add(d.kind);
      files.set(docPath, doc);
      const touched = [path, docPath];
      // The old document goes when no other class opens it (a variant's own file stays with its class).
      const oldDoc = join(loadTests, "graphql", `${d.fix.from}.graphql`);
      // Every class, a plain one of another operation included (readForms keeps only operations with variants).
      const opensOld = readOperationClasses(loadTests).some((v) => v.name !== d.fix.from && basename(String(v.documentFile)) === `${d.fix.from}.graphql`);
      if (deps.exists(oldDoc) && oldDoc !== docPath && !opensOld) {
        const od = fileOf(oldDoc);
        od.after = null;
        od.ops.add(d.fix.operationName);
        od.kinds.add(d.kind);
        files.set(oldDoc, od);
        touched.push(oldDoc);
      }
      // The step map and the thresholds follow the name (a renamed threshold is carried over, never re-derived).
      const modelPath = join(loadTests, "model.json");
      const mf = fileOf(modelPath);
      const renamedModel = renameInModel(mf.after, d.fix.from, d.fix.operationName);
      let modelReason = null;
      if (renamedModel === null) {
        modelReason = `model.json: ${d.fix.from} is not there, or ${d.fix.operationName} already is — the step map and the thresholds are renamed by hand`;
        notApplied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, reason: modelReason });
      } else {
        mf.after = renamedModel;
        mf.ops.add(d.fix.operationName);
        mf.kinds.add(d.kind);
        files.set(modelPath, mf);
        touched.push(modelPath);
      }
      // The class and the document were renamed; when model.json was not, the journal says so on the applied entry.
      applied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, from: d.fix.from, groups: [d.group], files: touched, ...(modelReason ? { reason: modelReason } : {}) });
    } else if (d.fix.type === "remove-variables") {
      const path = classOf(d.fix.op)?.file;
      if (!path) { notApplied.push({ op: d.fix.op, kind: d.kind, group: d.group, reason: `no class in operations/ sends ${d.fix.op}` }); continue; }
      const cur = fileOf(path);
      let text = cur.after;
      let done = 0;
      const docFile = join(loadTests, "graphql", docFileOf(d.fix.op));
      const finalDoc = docTexts.get(docFileOf(d.fix.op))?.text ?? (deps.exists(docFile) ? deps.readFile(docFile) : "");
      for (const key of d.fix.keys) {
        if (new RegExp(`\\$${key.replace(/[^A-Za-z0-9_]/g, "")}\\b`).test(finalDoc || "")) { refuse(d, d.fix.op, `the document of ${d.fix.op} still declares $${key} — the variable stays`); continue; }
        const users = callers ? callers[d.fix.op] || [] : null;
        if (!everyOf(users, (x) => x.fix.type === "remove-variables" && x.fix.op === d.fix.op && x.fix.keys.includes(key))) { refuse(d, d.fix.op, `"${key}": not every group whose script sends ${d.fix.op} (${(users || []).join(", ")}) stopped sending it — one class serves them all`); continue; }
        const next = removeVarKey(text, d.fix.op, key);
        if (next === null) notApplied.push({ op: d.fix.op, kind: d.kind, group: d.group, reason: `"${key}" is not exactly once in the object variables() returns for ${d.fix.op} in ${toRel(root, path)} — wired by hand in the smoke loop or left` });
        else { text = next; done++; }
      }
      if (text !== cur.after) {
        cur.after = text;
        cur.ops.add(d.fix.op);
        cur.kinds.add(d.kind);
        files.set(path, cur);
      }
      if (done) applied.push({ op: d.op, kind: d.kind, group: d.group, files: [path] });
    } else if (d.fix.type === "remove-call") {
      notApplied.push({ op: d.op, kind: d.kind, group: d.group, reason: `the walks no longer send ${d.fix.ops.join(", ")} here — a call in pages/ or only a step-map entry (the dry-run names those): removed by hand (fix --commit-only, critical: comparability), or kept when it depends on data the walk picked, with the reason` });
    }
  }
  for (const [file, v] of docTexts) {
    if (v === null) continue;
    const path = join(loadTests, "graphql", file);
    const after = `${v.text}\n`;
    if (deps.exists(path) && deps.readFile(path) === after) continue;
    const cur = fileOf(path);
    cur.after = after;
    for (const op of v.ops) cur.ops.add(op);
    cur.kinds.add("document");
    files.set(path, cur);
    applied.push({ op: v.op, ...(v.ops.size > 1 ? { ops: [...v.ops].sort() } : {}), kind: v.kind, group: v.group, files: [path] });
  }
  const edits = [...files.values()].filter((f) => f.after !== f.before).map((f) => ({ path: f.path, rel: toRel(root, f.path), ops: [...f.ops], kinds: [...f.kinds], before: f.before, after: f.after }));
  return { edits, notApplied, applied, changedOps: [...new Set(edits.flatMap((e) => e.ops))].sort() };
}

/**
 * The operations a branch diff touches: graphql/X.graphql → X; operations/*.ts → the full name each class sends whose
 * text differs between `baseTextOf(path)` and `textOf(path)` (a class added, removed or changed — a rename shows as
 * the new name). Without the texts an operations file names nothing (it holds many classes).
 */
export function opsOfFiles(names, textOf = null, baseTextOf = null) {
  const ops = new Set();
  const classes = (t) => new Map(tsClasses(t || "").filter((c) => c.operation).map((c) => [c.operation, c.body.replace(/\s+/g, " ")]));
  for (const n of names) {
    const g = /load-tests\/graphql\/(.+)\.graphql$/.exec(n);
    if (g) { if (!textOf || textOf(n) !== null) ops.add(g[1]); continue; } // a deleted document names no operation
    if (!n.startsWith(OPERATIONS_DIR) || !n.endsWith(".ts") || !textOf) continue;
    const after = classes(textOf(n));
    const before = classes(baseTextOf ? baseTextOf(n) : "");
    for (const [op, body] of after) if (before.get(op) !== body) ops.add(op);
  }
  return [...ops].sort();
}

/**
 * Write applied / notApplied into the sprint's decisions.json (D-019): a follow entry of the same operation (and
 * group, when both name one) gets `applied:true` with the files and lines, or `applied:false` with the reason.
 */
export function journalFix(decisions, plan, root) {
  if (!decisions) return decisions;
  // H1 (a hard-coded value, coverage.mjs) is no difference fix.mjs applies: only `decide` closes it, never a change
  // of the same operation's class.
  const match = (e, x) => e.bin === "follow" && e.detector !== "H1" && e.op === x.op && (!e.group || (x.groups ? x.groups.includes(e.group) : !x.group || e.group === x.group));
  const lines = new Map(plan.edits.map((e) => [e.path, changedLines(e.before, e.after)]));
  for (const x of plan.applied || []) {
    for (const e of decisions.entries.filter((en) => match(en, x))) {
      e.applied = true;
      e.change = { files: x.files.map((p) => ({ path: toRel(root, p), lines: lines.get(p) || [] })), ...(x.reason ? { reason: x.reason } : {}) };
    }
  }
  for (const x of plan.notApplied || []) {
    for (const e of decisions.entries.filter((en) => match(en, x) && en.applied !== true)) {
      e.applied = false;
      e.change = { reason: x.reason };
    }
  }
  return decisions;
}

/** Switch the clone to the sprint branch (created from the base after a bridge fetch, or continued). */
export function prepareBranch(sprint, deps) {
  if (!SPRINT_RE.test(String(sprint || ""))) throw new Stop(`sprint ${JSON.stringify(sprint)} must look like 26-20 (branch loadtest/sprint-NN-NN)`, 3);
  const branch = sprintBranch(sprint);
  const current = must(deps.git(["rev-parse", "--abbrev-ref", "HEAD"]), "git rev-parse");
  const dirty = must(deps.git(["status", "--porcelain", "--untracked-files=no"]), "git status");
  if (dirty && current !== branch) throw new Stop(`the harness clone has uncommitted changes on ${current} — commit them before the sprint branch is made`, 3);
  const base = deps.base();
  const f = deps.vcRun(["git-gh", "fetch", "origin", base]);
  if (f.code !== 0) throw new Stop(`git-gh fetch origin ${base} failed: ${(f.stderr || "").trim().split("\n").pop()}`);
  if (current !== branch) {
    const exists = deps.git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).code === 0;
    // FETCH_HEAD: a single-branch clone fetches the base without an origin/<base> ref.
    const baseSha = must(deps.git(["rev-parse", "FETCH_HEAD"]), "git rev-parse FETCH_HEAD");
    must(deps.git(exists ? ["checkout", branch] : ["checkout", "-b", branch, baseSha]), `git checkout ${branch}`);
  }
  return { branch, returnTo: current === branch ? null : current };
}

/**
 * `chain begin --sprint`: make the sprint branch or continue it, and have it on origin (the smokes dispatch on it).
 * Continues origin's branch when there is one (another session or machine began the sprint); else branches from the
 * base and pushes. Never force-pushes; nothing on the branch changes here.
 */
export function beginSprint(sprint, deps) {
  if (!SPRINT_RE.test(String(sprint || ""))) throw new Stop(`sprint ${JSON.stringify(sprint)} must look like 26-20 (branch loadtest/sprint-NN-NN)`, 3);
  const branch = sprintBranch(sprint);
  const remote = deps.vcRun(["git-gh", "ls-remote", "origin", `refs/heads/${branch}`]);
  const remoteSha = remote.code === 0 ? ((/^([0-9a-f]{40})\s/m.exec(remote.stdout || "") || [])[1] || null) : null;
  if (remoteSha) {
    const current = must(deps.git(["rev-parse", "--abbrev-ref", "HEAD"]), "git rev-parse");
    const f = deps.vcRun(["git-gh", "fetch", "origin", branch]);
    if (f.code !== 0) throw new Stop(`git-gh fetch origin ${branch} failed: ${(f.stderr || "").trim().split("\n").pop()}`);
    const exists = deps.git(["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]).code === 0;
    if (current !== branch) {
      const dirty = must(deps.git(["status", "--porcelain", "--untracked-files=no"]), "git status");
      if (dirty) throw new Stop(`the harness clone has uncommitted changes on ${current} — commit them before the sprint branch is checked out`, 3);
      must(deps.git(exists ? ["checkout", branch] : ["checkout", "-b", branch, "FETCH_HEAD"]), `git checkout ${branch}`);
    }
    must(deps.git(["merge", "--ff-only", "FETCH_HEAD"]), `git merge --ff-only origin/${branch}`);
    return { branch, sha: must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD"), created: false, returnTo: current === branch ? null : current };
  }
  const { returnTo } = prepareBranch(sprint, deps);
  const p = deps.vcRun(["git-gh", "push", "origin", branch]);
  if (p.code !== 0) throw new Stop(`git-gh push origin ${branch} failed: ${(p.stderr || "").trim().split("\n").pop()}`);
  return { branch, sha: must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD"), created: true, returnTo };
}

/** The text of every operations/*.ts at a tree-ish (`<sha>` or `""` for the index). */
function operationsAt(deps, treeish) {
  const ls = treeish
    ? must(deps.git(["ls-tree", "-r", "--name-only", treeish, "--", OPERATIONS_DIR]), `git ls-tree ${treeish}`)
    : must(deps.git(["ls-files", "--", OPERATIONS_DIR]), "git ls-files");
  const out = {};
  for (const n of oracleSources(ls.split("\n").filter(Boolean))) {
    const r = deps.git(["show", `${treeish}:${n}`]);
    if (r.code === 0) out[n] = r.stdout;
  }
  return out;
}

/**
 * The zone files of a diff since `base`: every changed name, with its text at `base` and at `treeish` ("" = the
 * index, "HEAD", a sha); model.json always (its storefront host is the only one the branch may call).
 */
export function zoneFiles(deps, base, treeish) {
  const names = must(deps.git(treeish === "" ? ["diff", "--cached", "--no-renames", "--name-only", base] : ["diff", "--no-renames", "--name-only", base, treeish]), "git diff").split("\n").filter(Boolean);
  const show = (rev, n) => { const r = deps.git(["show", `${rev}:${n}`]); return r.code === 0 ? r.stdout : null; };
  const baseFiles = {};
  const branchFiles = {};
  for (const n of new Set([...names, MODEL_JSON])) {
    baseFiles[n] = show(base, n);
    branchFiles[n] = show(treeish, n);
  }
  return { names, baseFiles, branchFiles };
}

/** classifyBranchDiff over zoneFiles, with the harness's versions when deps can compute them. */
export async function classifyAt(deps, base, treeish, sprint) {
  const z = zoneFiles(deps, base, treeish);
  let versionsOf = null;
  let versionsError = null;
  // Without the harness's lib/model.js the push still goes (the bridge checks without versions too), but the page,
  // the PR and fix say why the versions are missing.
  if (deps.versionsOf) try { versionsOf = await deps.versionsOf(); } catch (e) { versionsError = e.message; }
  const result = classifyBranchDiff(z.baseFiles, z.branchFiles, { sprint, versionsOf });
  if (versionsError) result.versionsError = versionsError;
  return { names: z.names, result };
}

/** What the journal keeps of a classification: the page and the PR are built from it. */
export function journalClasses(result, sha = null) {
  return {
    checkedAt: new Date().toISOString(),
    sha,
    versions: result.versions,
    ...(result.versionsError ? { versionsError: result.versionsError } : {}),
    changes: result.changes.filter((c) => c.zone !== "report"),
    thresholds: result.thresholds,
    delays: result.delays,
    newOps: result.newOps,
    steps: result.steps,
  };
}

/** The merge-base of HEAD with the base branch, after a bridge fetch of the base. */
export function mergeBase(deps) {
  const baseName = deps.base();
  const fb = deps.vcRun(["git-gh", "fetch", "origin", baseName]);
  if (fb.code !== 0) throw new Stop(`git-gh fetch origin ${baseName} failed: ${(fb.stderr || "").trim().split("\n").pop()}`);
  return { baseName, base: must(deps.git(["merge-base", "FETCH_HEAD", "HEAD"]), `git merge-base origin/${baseName} HEAD`) };
}

/** Stop with "harness is not v2" when the merge-base of HEAD with the fetched base is not harness v2 (D-071). */
export function assertV2(deps) {
  const base = must(deps.git(["merge-base", "FETCH_HEAD", "HEAD"]), "git merge-base FETCH_HEAD HEAD");
  const has = (p) => deps.git(["cat-file", "-e", `${base}:${p}`]).code === 0;
  const model = deps.git(["show", `${base}:${MODEL_JSON}`]);
  const why = notV2Reason({ hasMainTs: has(MAIN_TS), hasOperationBase: has(OPERATION_BASE), modelText: model.code === 0 ? model.stdout : null });
  if (why) throw new Stop(why, 3);
}

/**
 * Stage every zone, classify the whole branch diff and check the oracle, journal the classes, commit, push through
 * the bridge.
 */
export async function commitAndPush(sprint, message, deps, { allowEmpty = false } = {}) {
  const branch = sprintBranch(sprint);
  const paths = zonePaths(sprint).filter((p) => deps.exists(join(deps.root, p)));
  if (paths.length) must(deps.git(["add", "--", ...paths]), "git add");
  // Since the merge-base, not two-dot against the base: what the base gained after the branch is not the branch's.
  const { baseName, base } = mergeBase(deps);
  const { names, result } = await classifyAt(deps, base, "", sprint);
  if (result.refusals.length) throw new Stop(`not pushed: ${result.refusals.join(" | ")}`, 3);
  if (oracleSources(names).length) {
    // D-081: a deleted variant's checks may move to its replacement only when the walks no longer send it.
    // The journal as this commit will carry it (the zones were staged above) — what the dispatch tool reads at the sha.
    let replaceable = [];
    const j = deps.git(["show", `:${reportsPrefix(sprint)}decisions.json`]);
    if (j.code === 0) { try { replaceable = JSON.parse(j.stdout)?.forms?.replaceable || []; } catch { replaceable = []; } }
    const oracle = checkOracle(operationsAt(deps, base), operationsAt(deps, ""), { replaced: replaceable });
    if (oracle) throw new Stop(`not pushed: ${oracle}`, 3);
  }
  if (!names.length && !allowEmpty) throw new Stop(`${branch} has no change against origin/${baseName} — nothing to push`, 3);
  // The classes go into the journal with the commit that carries them (a reports-only addition: it changes no class).
  const loadTests = harness.loadTests(deps.root);
  const d = readDecisions(loadTests, sprint);
  if (d) {
    d.branchDiff = journalClasses(result);
    writeDecisions(loadTests, sprint, d);
    must(deps.git(["add", "--", reportsPrefix(sprint)]), "git add");
  }
  if (deps.git(["diff", "--cached", "--quiet"]).code !== 0) must(deps.git(["commit", "-m", message]), "git commit");
  const p = deps.vcRun(["git-gh", "push", "origin", branch]);
  if (p.code !== 0) throw new Stop(`git-gh push origin ${branch} failed: ${(p.stderr || "").trim().split("\n").pop()}`);
  const sha = must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD");
  const textAt = (rev) => (n) => { const r = deps.git(["show", `${rev}:${n}`]); return r.code === 0 ? r.stdout : null; };
  return { branch, sha, files: names, changedOps: opsOfFiles(names, textAt("HEAD"), textAt(base)), classes: result };
}

/**
 * `fix`: plan → branch → apply → journal → commit → push → state.script.
 * `commitOnly`: the agent edited the branch itself (wiring in a smoke attempt) — commit, push, record the new sha.
 * Nothing to apply still journals what was not applied, and records the branch (the smoke runs on its head).
 */
export async function runFix({ sprint, compare = null, commitOnly = false, message = null, root = outputRoot(), deps = defaultFixDeps(root) }) {
  const before = readState(root).script || {};
  const sameBranch = before.branch === sprintBranch(sprint);
  if (sameBranch && before.phase === "passed" && !commitOnly) {
    throw new Stop(`${before.branch} already passed its smoke at ${before.passedSha} — a new commit there needs a new smoke (run the triage again)`, 3);
  }
  // A blocked cycle stays blocked: only the report is committed (--commit-only); a new walk and triage reopen it.
  if (sameBranch && BLOCKED.includes(before.phase) && !commitOnly) {
    throw new Stop(`${before.branch} is ${before.phase} — no fix is applied; commit the report with --commit-only, or walk and triage again`, 3);
  }
  if (!commitOnly && !compare) throw new Stop("fix needs the comparison (compare.json) — run `script-check.mjs triage` first", 2);
  const { branch, returnTo } = prepareBranch(sprint, deps);
  assertV2(deps);
  const loadTests = harness.loadTests(deps.root);
  let plan = { edits: [], notApplied: [], applied: [], changedOps: [] };
  // What the fix overwrites, to put back when the commit is refused: a refused push must not leave the edits in the tree
  // and the journal saying they were applied.
  const journalPath = join(sprintDir(loadTests, sprint), "decisions.json");
  const journalBefore = deps.exists(journalPath) ? deps.readFile(journalPath) : null;
  if (!commitOnly) {
    plan = planFix(compare, { root: deps.root, deps }); // on the branch's own files
    for (const e of plan.edits) { if (e.after === null) deps.removeFile(e.path); else deps.writeFile(e.path, e.after); }
    const d = readDecisions(loadTests, sprint);
    if (d) writeDecisions(loadTests, sprint, journalFix(d, plan, deps.root));
  }
  const msg = message || `loadtest ${sprint}: ${plan.edits.length} change(s) followed from the browser walk\n\n${plan.edits.map((e) => `- ${e.rel}: ${e.kinds.join(", ")} (${e.ops.join(", ")})`).join("\n")}${plan.notApplied.length ? `\n\nNot applied (journaled in reports/${sprint}/decisions.json):\n${plan.notApplied.map((n) => `- ${n.op}: ${n.reason}`).join("\n")}` : ""}`;
  const headBefore = must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD");
  let pushed;
  try {
    pushed = await commitAndPush(sprint, msg, deps, { allowEmpty: true });
  } catch (err) {
    // Refused before the commit (HEAD did not move): the files and the journal go back to what they were, unstaged.
    const head = deps.git(["rev-parse", "HEAD"]);
    if (!commitOnly && head.code === 0 && head.stdout.trim() === headBefore) {
      for (const e of plan.edits) { if (e.before === null) deps.removeFile(e.path); else deps.writeFile(e.path, e.before); }
      if (journalBefore === null) deps.removeFile(journalPath); else deps.writeFile(journalPath, journalBefore);
      const paths = [...plan.edits.map((e) => e.path), journalPath].map((p) => relative(deps.root, p).split(sep).join("/"));
      deps.git(["reset", "-q", "--", ...paths]);
    }
    throw err;
  }
  // A commit that touches only reports/<NN-NN>/ (the journal, the before/after page) leaves the smoked script as it was.
  const since = headBefore === pushed.sha ? [] : must(deps.git(["diff", "--no-renames", "--name-only", headBefore, pushed.sha]), "git diff").split("\n").filter(Boolean);
  const reportsOnly = since.every((n) => n.startsWith(reportsPrefix(sprint)));
  updateState((s) => {
    const prev = s.script || {};
    // Another branch (a new sprint) is a new smoke loop: its attempts and outcome are not this one's.
    const fresh = prev.branch !== branch;
    const carried = { ...prev };
    if (fresh) for (const k of ["attempts", "passedSha", "passedAt", "blocked", "returnTo"]) delete carried[k];
    else if (!reportsOnly) for (const k of ["passedSha", "passedAt"]) delete carried[k]; // the script changed: a new smoke
    s.script = {
      ...carried,
      sprint,
      branch,
      sha: pushed.sha,
      returnTo: carried.returnTo ?? returnTo,
      changedOps: [...new Set([...(fresh ? [] : prev.changedOps || []), ...plan.changedOps, ...pushed.changedOps])].sort(),
      notApplied: commitOnly && !fresh ? prev.notApplied || [] : plan.notApplied,
      phase: !fresh && BLOCKED.includes(prev.phase) ? prev.phase : !fresh && prev.phase === "passed" && reportsOnly ? "passed" : !fresh && prev.phase === "smoking" ? "smoking" : "fixed",
      fixedAt: new Date().toISOString(),
    };
  }, root);
  const crit = pushed.classes.changes.filter((c) => c.class === "critical");
  return { status: plan.edits.length || commitOnly ? "pushed" : "nothing-to-fix", branch, sha: pushed.sha, files: pushed.files, changedOps: pushed.changedOps, notApplied: plan.notApplied, applied: plan.applied, versions: pushed.classes.versions, ...(pushed.classes.versionsError ? { versionsError: pushed.classes.versionsError } : {}), critical: crit.map((c) => `${c.critical}: ${c.detail}`) };
}
