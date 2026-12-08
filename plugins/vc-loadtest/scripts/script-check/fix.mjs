// scripts/script-check/fix.mjs — apply the MECHANICAL differences on a fix branch and push it (spec §4.1 step 6.1).
//
// What it may change is the allow-list of lib/branch-rules.mjs — K6_Platform/load-tests/graphql/ and requests/ —
// because the debug smoke runs on this branch before any review, with the repository's secrets (spec §3):
//   - a document fix replaces graphql/<operationName>.graphql with the page's document (print(parse()) form);
//   - a variables fix removes a top-level key the page no longer sends from the request class's getVars, only
//     when the property sits on one line of that class (otherwise it is reported, not guessed);
//   - a removal is reported, never applied: the call sits in scenarios/ / workflows/, outside the allow-list.
// Everything else (new operations, renames, new or retyped variables, different documents under one name) is
// needs-a-person and never reaches this module's edits.
//
// Git: plain local git for branch, add and commit (no token); the push goes through the bridge —
// `node "$VC_RUN" git-gh push origin loadtest/script-<sprint>`, as does the fetch of origin/main. Before the
// commit the WHOLE branch diff since its merge-base with origin/main (three-dot semantics, as loadtest-dispatch's
// compare main...sha; staged included) is checked with checkBranchDiff: a refusal
// stops before commit and push. Never force-pushes. The git and bridge runners are injected (deps), so the
// reference cases run this module with fakes and never the real bridge.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { ALLOWED_PREFIXES, checkBranchDiff, SCRIPT_BRANCH_RE } from "../lib/branch-rules.mjs";
import { harness, harnessBaseRef, outputRoot, readState, Stop, updateState, vcRun } from "../lib/core.mjs";
import { requestClassFile } from "./dump.mjs";

export const branchFor = (sprint) => `loadtest/script-${sprint}`;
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
    readFile: (p) => readFileSync(p, "utf8"),
    writeFile: (p, t) => writeFileSync(p, t),
    exists: (p) => existsSync(p),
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

/**
 * The file edits the comparison's mechanical differences make. Reads files, writes nothing.
 * @returns {{ edits: Array<{path, rel, ops: string[], kinds: string[], after: string}>, notApplied: Array<{op, kind, reason}>, changedOps: string[] }}
 */
export function planFix(compare, { root = outputRoot(), deps = defaultFixDeps(root) } = {}) {
  const loadTests = harness.loadTests(root);
  const files = new Map();
  const notApplied = [];
  const docTexts = new Map();
  const mech = (compare.differences || []).filter((d) => d.fixability === "mechanical" && d.fix);
  // An operation that also has a needs-a-person difference (a new or retyped variable) keeps its old document: a new
  // document whose variables the request class cannot fill would only fail on the stand.
  const personOps = new Map();
  for (const d of compare.differences || []) if (d.fixability === "needs-a-person" && d.op && !personOps.has(d.op)) personOps.set(d.op, d.kind);
  const droppedDoc = new Set();
  for (const d of mech) {
    if (d.fix.type === "document" && personOps.has(d.fix.operationName)) {
      if (!droppedDoc.has(d.fix.operationName)) {
        droppedDoc.add(d.fix.operationName);
        notApplied.push({ op: d.fix.operationName, kind: d.kind, reason: `the operation also has a needs-a-person difference (${personOps.get(d.fix.operationName)}) — its document changes together with that, by a person` });
      }
      continue;
    }
    if (d.fix.type === "document") {
      const prev = docTexts.get(d.fix.operationName);
      if (prev !== undefined && prev !== d.fix.text) {
        notApplied.push({ op: d.op, kind: d.kind, reason: "the walks of two groups give two different documents for this operation — a question for a person" });
        docTexts.set(d.fix.operationName, null);
      } else if (prev === undefined) docTexts.set(d.fix.operationName, d.fix.text);
    } else if (d.fix.type === "remove-variables") {
      const path = requestClassFile(loadTests, d.fix.op);
      if (!path) { notApplied.push({ op: d.fix.op, kind: d.kind, reason: `no requests/${d.fix.op}.js` }); continue; }
      const cur = files.get(path) || { path, ops: new Set(), kinds: new Set(), after: deps.readFile(path) };
      let text = cur.after;
      for (const key of d.fix.keys) {
        const next = removeVarLine(text, key);
        if (next === null) notApplied.push({ op: d.fix.op, kind: d.kind, reason: `"${key}" is not one complete line of getVars in ${toRel(root, path)} — a person edits it` });
        else text = next;
      }
      if (text !== cur.after) {
        cur.after = text;
        cur.ops.add(d.fix.op);
        cur.kinds.add(d.kind);
        files.set(path, cur);
      }
    } else if (d.fix.type === "remove-call") {
      notApplied.push({ op: d.op, kind: d.kind, reason: `the call to ${d.fix.ops.join(", ")} sits in scenarios/ or workflows/, outside what a fix branch may change (${ALLOWED_PREFIXES.join(", ")}) — a person removes it` });
    }
  }
  for (const [op, text] of docTexts) {
    if (text === null) continue;
    const path = join(loadTests, "graphql", `${op}.graphql`);
    const after = `${text}\n`;
    if (deps.exists(path) && deps.readFile(path) === after) continue;
    files.set(path, { path, ops: new Set([op]), kinds: new Set(["document"]), after });
  }
  const edits = [...files.values()].map((f) => ({ path: f.path, rel: toRel(root, f.path), ops: [...f.ops], kinds: [...f.kinds], after: f.after }));
  return { edits, notApplied, changedOps: [...new Set(edits.flatMap((e) => e.ops))].sort() };
}

/** The operations a branch diff touches: graphql/X.graphql → X, requests/X.js → X. */
export function opsOfFiles(names) {
  const ops = new Set();
  for (const n of names) {
    const m = /load-tests\/(?:graphql\/(.+)\.graphql|requests\/(.+)\.js)$/.exec(n);
    if (m && !(m[2] || "").startsWith("_")) ops.add(m[1] || m[2]);
  }
  return [...ops].sort();
}

/** Switch the clone to the fix branch (created from origin/main after a bridge fetch). */
export function prepareBranch(sprint, deps) {
  const branch = branchFor(sprint);
  if (!SCRIPT_BRANCH_RE.test(branch)) throw new Stop(`sprint ${JSON.stringify(sprint)} must look like 26-20 (branch loadtest/script-NN-NN)`, 3);
  const current = must(deps.git(["rev-parse", "--abbrev-ref", "HEAD"]), "git rev-parse");
  const dirty = must(deps.git(["status", "--porcelain", "--untracked-files=no"]), "git status");
  if (dirty && current !== branch) throw new Stop(`the harness clone has uncommitted changes on ${current} — commit or stash them before /loadtest-script makes its branch`, 3);
  const base = harnessBaseRef(deps.root); // main, or loadtest.baseRef in test mode (D-009)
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

/** Stage the allow-listed folders, check the whole branch diff, commit, push through the bridge. */
export function commitAndPush(sprint, message, deps) {
  const branch = branchFor(sprint);
  must(deps.git(["add", "--", ...ALLOWED_PREFIXES]), "git add");
  // Since the merge-base, not two-dot against origin/main: what main gained after the branch is not the branch's.
  const baseName = harnessBaseRef(deps.root);
  const fb = deps.vcRun(["git-gh", "fetch", "origin", baseName]);
  if (fb.code !== 0) throw new Stop(`git-gh fetch origin ${baseName} failed: ${(fb.stderr || "").trim().split("\n").pop()}`);
  const baseRef = `origin/${baseName}`;
  const base = must(deps.git(["merge-base", "FETCH_HEAD", "HEAD"]), `git merge-base ${baseRef} HEAD`);
  const names = must(deps.git(["diff", "--cached", "--name-only", base]), "git diff").split("\n").filter(Boolean);
  const refusal = checkBranchDiff(names);
  if (refusal) throw new Stop(`not pushed: ${refusal}`, 3);
  if (!names.length) throw new Stop(`${branch} has no change against ${baseRef} — nothing to push`, 3);
  if (deps.git(["diff", "--cached", "--quiet"]).code !== 0) must(deps.git(["commit", "-m", message]), "git commit");
  const p = deps.vcRun(["git-gh", "push", "origin", branch]);
  if (p.code !== 0) throw new Stop(`git-gh push origin ${branch} failed: ${(p.stderr || "").trim().split("\n").pop()}`);
  const sha = must(deps.git(["rev-parse", "HEAD"]), "git rev-parse HEAD");
  return { branch, sha, files: names, changedOps: opsOfFiles(names) };
}

/**
 * `fix`: plan → (nothing ⇒ stop, git untouched) → branch → apply → commit → push → state.script.
 * `commitOnly`: the agent edited the branch itself (a later debug attempt) — commit, push, record the new sha.
 */
export function runFix({ sprint, compare = null, commitOnly = false, message = null, personApproved = false, fresh: restart = false, root = outputRoot(), deps = defaultFixDeps(root) }) {
  let plan = { edits: [], notApplied: [], changedOps: [] };
  const before = readState(root).script || {};
  // A push onto a branch whose PR is open (or handed off) would put an unproven commit into the review.
  if (before.branch === branchFor(sprint) && ["waiting-for-pr", "handoff"].includes(before.phase) && !restart) {
    throw new Stop(`${before.branch} is ${before.phase === "handoff" ? "handed to a person" : `under review (PR #${before.pr && before.pr.number})`} — a new commit there would skip the debug run; pass --fresh to start a new debug gate on it`, 3);
  }
  if (!commitOnly) {
    if (!compare) throw new Stop("fix needs the comparison (compare.json) — run `script-check.mjs compare` first", 2);
    if (compare.summary && compare.summary.change === "needs-a-person" && !personApproved && !before.personApproved) {
      throw new Stop("the comparison has needs-a-person differences — show them to the person and ask; only after their yes re-run fix with --person-approved", 3);
    }
    plan = planFix(compare, { root, deps });
    if (!plan.edits.length) return { status: "nothing-to-fix", notApplied: plan.notApplied };
  }
  const { branch, returnTo } = prepareBranch(sprint, deps);
  if (!commitOnly) {
    plan = planFix(compare, { root, deps }); // again, on the branch's own files
    for (const e of plan.edits) deps.writeFile(e.path, e.after);
  }
  const msg = message || `loadtest-script ${sprint}: ${plan.edits.length} mechanical change(s) from the browser walk\n\n${plan.edits.map((e) => `- ${e.rel}: ${e.kinds.join(", ")} (${e.ops.join(", ")})`).join("\n")}`;
  const pushed = commitAndPush(sprint, msg, deps);
  updateState((s) => {
    const prev = s.script || {};
    // Another branch (a new sprint) is a new debug gate: its attempts, PR, hand-off and merge are not this one's.
    const fresh = prev.branch !== branch;
    const carried = { ...prev };
    if (fresh) for (const k of ["attempts", "pr", "handoff", "mergeCommit", "mergedAt", "waitingFor", "returnTo", "personApproved", "personApprovedAt"]) delete carried[k];
    else if (restart) for (const k of ["attempts", "pr", "handoff", "waitingFor"]) delete carried[k];
    if (personApproved) { carried.personApproved = true; carried.personApprovedAt = new Date().toISOString(); }
    s.script = {
      ...carried,
      sprint,
      branch,
      sha: pushed.sha,
      returnTo: carried.returnTo ?? returnTo,
      changedOps: [...new Set([...(fresh ? [] : prev.changedOps || []), ...plan.changedOps, ...pushed.changedOps])].sort(),
      notApplied: commitOnly && !fresh ? prev.notApplied || [] : plan.notApplied,
      phase: !fresh && !restart && prev.phase === "debugging" ? "debugging" : "fixed",
      fixedAt: new Date().toISOString(),
    };
  }, root);
  return { status: "pushed", branch, sha: pushed.sha, files: pushed.files, changedOps: pushed.changedOps, notApplied: plan.notApplied };
}
