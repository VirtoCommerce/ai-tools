// scripts/script-check/fix.mjs — apply the followed differences on the sprint branch and push it (D-052, D-063).
//
// The script update runs on `loadtest/sprint-<NN-NN>`. No person approves a script change (D-017, D-019, D-052): a
// FOLLOW from the triage is either applied here or journaled `applied:false` with its reason — never silently dropped.
// What a sprint branch may change is knowledge/harness-rules.md (the zones; checked by lib/branch-rules.mjs):
//   - a document fix replaces graphql/<operationName>.graphql with the page's document (print(parse()) form);
//   - a rename writes graphql/<New>.graphql and turns `super('Old')` into `super('New')` in requests/Old.js — the
//     class keeps its file, its getVars and its checks (the oracle is a multiset over all files, so it holds);
//   - a variables fix removes a top-level key the page no longer sends from the request class's getVars, only
//     when the property sits on one line of that class (otherwise it is journaled, not guessed);
//   - a removal is journaled, never applied here: the call sits in scenarios/, where the agent removes it by hand in
//     the smoke loop and commits with `fix --commit-only`;
//   - a WIRING difference (a new operation, a new or retyped variable, two documents under one name) needs a value
//     from the journey: the agent wires it — in requests/ / scenarios/, and in the step map, a new pause or a helper
//     when the storefront's path needs one (harness-rules.md) — and commits with `fix --commit-only`; until then it
//     stays applied:null, and the smoke step journals what is still null as applied:false (D-019).
// Every applied change lands in reports/<NN-NN>/decisions.json as `applied:true` with the file and the lines.
//
// Git: plain local git for branch, add and commit (no token); fetch and push go through the bridge —
// `node "$VC_RUN" git-gh push origin loadtest/sprint-<NN-NN>`. Before every commit and push the WHOLE branch diff since
// its merge-base with the base branch (staged included) is classified with classifyBranchDiff (every zone, the
// harness's own lib/model.js for the versions) and checked with checkOracle: a refusal stops before commit and push;
// the classes go into the journal (`branchDiff`). Never force-pushes. The git and bridge runners are injected (deps),
// so the reference cases run with fakes.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { checkOracle, classifyBranchDiff, MODEL_JSON, reportsPrefix, requestSources, sprintBranch, SPRINT_RE, zonePaths } from "../lib/branch-rules.mjs";
import { baseBranch, harness, harnessVersions, outputRoot, readSettings, readState, Stop, updateState, vcRun } from "../lib/core.mjs";
import { readDecisions, writeDecisions } from "../lib/decisions.mjs";
import { baseOperation, requestClassFile } from "./script-files.mjs";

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
    exists: (p) => existsSync(p),
    // The harness's own version hash (lib/model.js canonical), for "new history line".
    versionsOf: () => harnessVersions(root),
  };
}

function must(r, what) {
  if (r.code !== 0) throw new Stop(`${what} failed: ${(r.stderr || r.stdout || "").trim().split("\n").pop() || `exit ${r.code}`}`);
  return r.stdout.trim();
}

/** Remove one top-level property line from getVars; null when it is not exactly one complete line. */
export function removeVarLine(source, key) {
  const lines = source.split("\n");
  const first = lines.findIndex((l) => /getVars\s*\([^)]*\)\s*\{/.test(l));
  if (first === -1) return null;
  const re = new RegExp(`^\\s*["']?${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']?\\s*:`);
  const strip = (l) => l.replace(/\/\/.*$/, "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
  const hits = [];
  let depth = 0;
  for (let i = first; i < lines.length; i++) {
    // depth 2 at the start of a line = inside `getVars(ctx){ return {` — the variables object's own properties.
    if (i > first && depth === 2 && re.test(lines[i])) hits.push(i);
    for (const c of strip(lines[i])) {
      if ("{[(".includes(c)) depth++;
      else if ("}])".includes(c)) depth--;
    }
    if (i > first && depth <= 0) break;
  }
  if (hits.length !== 1) return null;
  const line = lines[hits[0]];
  const value = line.slice(line.indexOf(":") + 1).replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""');
  let bal = 0;
  for (const c of value) {
    if ("{[(".includes(c)) bal++;
    else if ("}])".includes(c)) bal--;
  }
  if (bal !== 0 || /`/.test(value)) return null;
  lines.splice(hits[0], 1);
  return lines.join("\n");
}

/** `super('Old')` → `super('New')` in a request class; null when the call is not there exactly once. */
export function renameSuper(source, from, to) {
  const re = new RegExp(`super\\(\\s*(['"])${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\1\\s*\\)`, "g");
  const hits = source.match(re) || [];
  if (hits.length !== 1) return null;
  return source.replace(re, (m, q) => `super(${q}${to}${q})`);
}

/** 1-based line numbers of `after` that differ from `before` (a trimmed common prefix/suffix — enough to cite). */
export function changedLines(before, after) {
  const a = (before ?? "").split("\n");
  const b = after.split("\n");
  let s = 0;
  while (s < a.length && s < b.length && a[s] === b[s]) s++;
  let ea = a.length - 1;
  let eb = b.length - 1;
  while (ea >= s && eb >= s && a[ea] === b[eb]) { ea--; eb--; }
  if (eb < s) return s < b.length || before === null ? [] : [Math.min(s + 1, b.length)]; // a pure deletion: the line where it was
  return [s + 1, eb + 1];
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
  // agent wires the value: a new document whose variables the request class cannot fill would only fail the smoke.
  const wiringOps = new Map();
  for (const d of diffs) if (d.fixability === "wiring" && d.op && !wiringOps.has(d.op)) wiringOps.set(d.op, d.kind);
  const droppedDoc = new Set();
  // One request class serves every group whose script calls it: a change is applied only when EVERY such group
  // followed it, and never to an operation some group did not follow (different documents, a finding on it).
  const callers = compare.callers || null;
  const held = new Set(compare.held || []);
  const followedBy = (pred) => new Set(mech.filter(pred).map((x) => x.group));
  const everyOf = (groups, pred) => !groups || !groups.length || groups.every((g) => followedBy(pred).has(g));
  const everyCaller = (op, pred) => everyOf(callers && callers[op], pred);
  // The groups whose script runs a request class FILE: every operation (base or variant) that resolves to it — a
  // variant without a file of its own, and a variant that extends the class, both run its getVars.
  const callersOfFile = (path) => (callers ? [...new Set(Object.keys(callers).filter((k) => requestClassFile(loadTests, k) === path || requestClassFile(loadTests, baseOperation(k)) === path).flatMap((k) => callers[k]))] : null);
  const refuse = (d, op, reason) => notApplied.push({ op, kind: d.kind, group: d.group, reason });
  for (const d of mech) {
    const opName = d.fix.operationName || d.op;
    const scriptOp = d.fix.type === "rename" ? d.fix.from : d.fix.type === "remove-variables" ? d.fix.op : opName;
    if (held.has(scriptOp) || held.has(opName)) { refuse(d, opName, `another group's walk of ${scriptOp} was not followed (a finding or different documents) — the shared request class keeps its form`); continue; }
    if (d.fix.type === "document" && !everyCaller(opName, (x) => x.fix.type === "document" && (x.fix.operationName || x.op) === opName && x.fix.text === d.fix.text)) { refuse(d, opName, `not every group whose script calls ${opName} (${(callers[opName] || []).join(", ")}) shows this document — one class serves them all`); continue; }
    if (d.fix.type === "document" && wiringOps.has(opName)) {
      if (!droppedDoc.has(opName)) {
        droppedDoc.add(opName);
        notApplied.push({ op: opName, kind: d.kind, group: d.group, reason: `the operation also has a ${wiringOps.get(opName)} difference that needs a value from the journey — its document changes together with that wiring` });
      }
      continue;
    }
    if (d.fix.type === "document") {
      const prev = docTexts.get(opName);
      if (prev !== undefined && prev !== null && prev.text !== d.fix.text) {
        notApplied.push({ op: opName, kind: d.kind, group: d.group, reason: "the walks of two groups give two different documents for this operation — one request class per document is wiring" });
        docTexts.set(opName, null);
      } else if (prev === undefined) docTexts.set(opName, { text: d.fix.text, kind: d.kind, group: d.group });
    } else if (d.fix.type === "rename") {
      const done = applied.find((a) => a.kind === "renamed" && a.op === d.fix.operationName && a.from === d.fix.from);
      if (done) { done.groups.push(d.group); continue; } // the same rename, seen by another group: applied once
      if (!everyCaller(d.fix.from, (x) => x.fix.type === "rename" && x.fix.from === d.fix.from && x.fix.operationName === d.fix.operationName)) { refuse(d, d.fix.operationName, `not every group whose script calls ${d.fix.from} (${(callers[d.fix.from] || []).join(", ")}) shows the rename to ${d.fix.operationName} — one class serves them all`); continue; }
      if (requestClassFile(loadTests, d.fix.operationName) || (callers && callers[d.fix.operationName])) { refuse(d, d.fix.operationName, `the script already has a request class for ${d.fix.operationName} — renaming ${d.fix.from} onto it would put two classes under one name (wiring)`); continue; }
      const path = requestClassFile(loadTests, d.fix.from);
      if (!path) { notApplied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, reason: `no requests/${d.fix.from}.js to rename` }); continue; }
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
      applied.push({ op: d.fix.operationName, kind: d.kind, group: d.group, from: d.fix.from, groups: [d.group], files: [path, docPath] });
    } else if (d.fix.type === "remove-variables") {
      const path = requestClassFile(loadTests, d.fix.op);
      if (!path) { notApplied.push({ op: d.fix.op, kind: d.kind, group: d.group, reason: `no requests/${d.fix.op}.js` }); continue; }
      const cur = fileOf(path);
      let text = cur.after;
      let done = 0;
      const finalDoc = docTexts.get(d.fix.op)?.text ?? (deps.exists(join(loadTests, "graphql", `${d.fix.op}.graphql`)) ? deps.readFile(join(loadTests, "graphql", `${d.fix.op}.graphql`)) : "");
      for (const key of d.fix.keys) {
        if (new RegExp(`\\$${key.replace(/[^A-Za-z0-9_]/g, "")}\\b`).test(finalDoc || "")) { refuse(d, d.fix.op, `the document of ${d.fix.op} still declares $${key} — the variable stays`); continue; }
        const users = callersOfFile(path);
        if (!everyOf(users, (x) => x.fix.type === "remove-variables" && requestClassFile(loadTests, x.fix.op) === path && x.fix.keys.includes(key))) { refuse(d, d.fix.op, `"${key}": not every group whose script runs ${toRel(root, path)} (${(users || []).join(", ")}) stopped sending it — one class serves them all`); continue; }
        const next = removeVarLine(text, key);
        if (next === null) notApplied.push({ op: d.fix.op, kind: d.kind, group: d.group, reason: `"${key}" is not one complete line of getVars in ${toRel(root, path)} — wired by hand in the smoke loop or left` });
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
      notApplied.push({ op: d.op, kind: d.kind, group: d.group, reason: `the call to ${d.fix.ops.join(", ")} sits in scenarios/ — removed by hand in the smoke loop (fix --commit-only), or left` });
    }
  }
  for (const [op, v] of docTexts) {
    if (v === null) continue;
    const path = join(loadTests, "graphql", `${op}.graphql`);
    const after = `${v.text}\n`;
    if (deps.exists(path) && deps.readFile(path) === after) continue;
    const cur = fileOf(path);
    cur.after = after;
    cur.ops.add(op);
    cur.kinds.add("document");
    files.set(path, cur);
    applied.push({ op, kind: v.kind, group: v.group, files: [path] });
  }
  const edits = [...files.values()].filter((f) => f.after !== f.before).map((f) => ({ path: f.path, rel: toRel(root, f.path), ops: [...f.ops], kinds: [...f.kinds], before: f.before, after: f.after }));
  return { edits, notApplied, applied, changedOps: [...new Set(edits.flatMap((e) => e.ops))].sort() };
}

/**
 * The operations a branch diff touches: graphql/X.graphql → X; requests/X.js → the operation the class SENDS, read
 * from its super('…') when `textOf(path)` can read the file (after a rename, GetStore.js sends InitializeApplication),
 * else X.
 */
export function opsOfFiles(names, textOf = null) {
  const ops = new Set();
  for (const n of names) {
    const m = /load-tests\/(?:graphql\/(.+)\.graphql|requests\/(.+)\.js)$/.exec(n);
    if (!m || (m[2] || "").startsWith("_")) continue;
    if (m[1]) { ops.add(m[1]); continue; }
    const text = textOf ? textOf(n) : null;
    // Only a class that extends Request names its operation in super('…'); a variant (`extends GetCart`) passes its
    // sub-name there (super('Init')), and its operation is its file name (AddOrUpdateCartShipment_Init).
    const direct = text && /\bclass\s+\w+\s+extends\s+Request\b/.test(text);
    const sent = direct ? /super\(\s*['"]([^'"]+)['"]/.exec(text) : null;
    ops.add(sent ? sent[1] : m[2]);
  }
  return [...ops].sort();
}

/**
 * Write applied / notApplied into the sprint's decisions.json (D-019): a follow entry of the same operation (and
 * group, when both name one) gets `applied:true` with the files and lines, or `applied:false` with the reason.
 */
export function journalFix(decisions, plan, root) {
  if (!decisions) return decisions;
  const match = (e, x) => e.bin === "follow" && e.op === x.op && (!e.group || (x.groups ? x.groups.includes(e.group) : !x.group || e.group === x.group));
  const lines = new Map(plan.edits.map((e) => [e.path, changedLines(e.before, e.after)]));
  for (const x of plan.applied || []) {
    for (const e of decisions.entries.filter((en) => match(en, x))) {
      e.applied = true;
      e.change = { files: x.files.map((p) => ({ path: toRel(root, p), lines: lines.get(p) || [] })) };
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

/** The text of every requests/*.js at a tree-ish (`<sha>` or `""` for the index). */
function requestsAt(deps, treeish) {
  const ls = treeish
    ? must(deps.git(["ls-tree", "-r", "--name-only", treeish, "--", "K6_Platform/load-tests/requests/"]), `git ls-tree ${treeish}`)
    : must(deps.git(["ls-files", "--", "K6_Platform/load-tests/requests/"]), "git ls-files");
  const out = {};
  for (const n of requestSources(ls.split("\n").filter(Boolean))) {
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
  const names = must(deps.git(treeish === "" ? ["diff", "--cached", "--name-only", base] : ["diff", "--name-only", base, treeish]), "git diff").split("\n").filter(Boolean);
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
  if (requestSources(names).length) {
    const oracle = checkOracle(requestsAt(deps, base), requestsAt(deps, ""));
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
  const textAt = (n) => { const r = deps.git(["show", `HEAD:${n}`]); return r.code === 0 ? r.stdout : null; };
  return { branch, sha, files: names, changedOps: opsOfFiles(names, textAt), classes: result };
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
  const loadTests = harness.loadTests(deps.root);
  let plan = { edits: [], notApplied: [], applied: [], changedOps: [] };
  if (!commitOnly) {
    plan = planFix(compare, { root: deps.root, deps }); // on the branch's own files
    for (const e of plan.edits) deps.writeFile(e.path, e.after);
    const d = readDecisions(loadTests, sprint);
    if (d) writeDecisions(loadTests, sprint, journalFix(d, plan, deps.root));
  }
  const msg = message || `loadtest ${sprint}: ${plan.edits.length} change(s) followed from the browser walk\n\n${plan.edits.map((e) => `- ${e.rel}: ${e.kinds.join(", ")} (${e.ops.join(", ")})`).join("\n")}${plan.notApplied.length ? `\n\nNot applied (journaled in reports/${sprint}/decisions.json):\n${plan.notApplied.map((n) => `- ${n.op}: ${n.reason}`).join("\n")}` : ""}`;
  const headBefore = must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD");
  const pushed = await commitAndPush(sprint, msg, deps, { allowEmpty: true });
  // A commit that touches only reports/<NN-NN>/ (the journal, the before/after page) leaves the smoked script as it was.
  const since = headBefore === pushed.sha ? [] : must(deps.git(["diff", "--name-only", headBefore, pushed.sha]), "git diff").split("\n").filter(Boolean);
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
