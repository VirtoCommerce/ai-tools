// scripts/reference/script.mjs — the offline half of spec §11a item 5 (/loadtest-script), as reference cases.
//
// Runs the REAL modules (diff, fix, debug-gate) on fixtures/reference/script-check/ with injected fakes for the
// bridge (`node "$VC_RUN" …`: loadtest-dispatch, gh run/pr, git-gh push) and for git — the real bridge is never
// called. Each case works in its own temporary copy of the fixture harness, so .vc-loadtest/state.json and the
// run folders are real files, then removed. The expected outcomes come from the fixture's expected.json.
//   (a) a broken fix: every debug run fails with a script-class error ⇒ no PR, a hand-off after exactly 3 attempts
//   (b) a working fix: the debug run passes ⇒ the PR body carries the run, state "waiting for PR #N"
//   (c) --resume: merged ⇒ the chain continues; closed ⇒ ask a person; main ≠ the merge ⇒ refused
//   (d) the diff: a selection-set change is mechanical, a new operation needs a person
//   (e) a fix branch whose diff touches model.json is refused by branch-rules — no commit, no push (merge-base diff)
//   (f) a passed attempt whose PR step failed: the next gate retries the PR, not the debug run (control: b)
//   (g) another sprint: the old gate's attempts / PR are dropped and a fresh main smoke is dispatched (control: same sprint)
//   (h) "group finished" = its own last dumpable class and no k6 exception (control: the passing log)
//   (i) header notes name the header and same/different only — no value in compare.json (control: the note exists)
//   (j) a discarded run (head_sha moved) does not count; the next attempt dispatches the new head with changedOps
//       recomputed from its merge-base diff (control: b — one dispatch, no discard)
//   (k) a schema failure of a changed document fails attempt 1 before any dispatch (control: b — a valid document dispatches)
//   e also has a positive control: a branch touching only graphql/ is committed and pushed
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readJson, readState, Stop, updateState } from "../lib/core.mjs";
import { checkMainMatchesMerge, FALLBACK_CLASSES, judgeDebugRun, runGate, runMainSmoke } from "../script-check/debug-gate.mjs";
import { compareScriptToWalk } from "../script-check/diff.mjs";
import { parseDumpLog, readScriptDocuments } from "../script-check/dump.mjs";
import { commitAndPush, planFix, runFix } from "../script-check/fix.mjs";
import { readHarFile } from "../script-check/har.mjs";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "script-check");
const REPO = "RefOrg/harness";
const SPRINT = "26-20";
const BRANCH = `loadtest/script-${SPRINT}`;
const sha = (c) => c.repeat(40);

function tempHarness() {
  const root = mkdtempSync(join(tmpdir(), "vc-loadtest-ref-script-"));
  cpSync(join(FX, "harness"), root, { recursive: true });
  return root;
}

/** The bridge as CI would answer it, for one fixture log; every call is recorded. */
function fakeBridge(root, { debugLog, prState = "OPEN", prCreateFailures = 0, git = null, movedHead = null }) {
  const calls = [];
  const runs = new Map();
  let nextId = 9000;
  const ok = (v) => ({ code: 0, stdout: typeof v === "string" ? v : JSON.stringify(v), stderr: "" });
  const vcRun = (args) => {
    calls.push(args);
    const at = (flag) => args[args.indexOf(flag) + 1];
    const key = args.slice(0, 3).join(" ");
    if (args[0] === "loadtest-dispatch") {
      const runId = at("--run-id");
      // movedHead: the branch moved before CI checked it out, so the FIRST run reports another head_sha.
      runs.set(runId, { id: ++nextId, sha: movedHead && runs.size === 0 ? movedHead : at("--sha"), ref: at("--ref") });
      return ok({ status: "dispatched", repo: REPO, ref: at("--ref"), sha: at("--sha"), profile: "smoke", runId, runName: `loadtest ${runId}` });
    }
    if (key === "gh run list") {
      return ok([...runs].map(([runId, r]) => ({ databaseId: r.id, displayTitle: `loadtest ${runId}`, headSha: r.sha, status: "completed", conclusion: "success", url: `https://github.com/${REPO}/actions/runs/${r.id}` })));
    }
    const byId = (id) => [...runs].find(([, r]) => String(r.id) === String(id));
    if (key.startsWith("gh run view") && args.includes("--log")) return ok(readFileSync(join(FX, debugLog), "utf8"));
    if (key.startsWith("gh run view")) {
      const [, r] = byId(args[3]);
      return ok({ status: "completed", conclusion: "success", headSha: r.sha, url: `https://github.com/${REPO}/actions/runs/${r.id}` });
    }
    if (key.startsWith("gh run download")) {
      const dir = join(root, at("-D"));
      cpSync(join(FX, "summary.json"), join(dir, "summary.json"));
      cpSync(join(FX, "run.json"), join(dir, "run.json"));
      return ok("");
    }
    if (key === "gh pr list") return ok([]);
    if (key === "gh pr create") {
      if (prCreateFailures-- > 0) return { code: 1, stdout: "", stderr: "HTTP 502: Bad Gateway (fake)" };
      return ok(`https://github.com/${REPO}/pull/42\n`);
    }
    if (args[0] === "git-gh" && args[1] === "ls-remote") return ok(`${movedHead || sha("a")}\t${args[3]}\n`);
    if (args[0] === "git-gh") return ok("");
    if (key === "gh pr view") return ok({ state: prState, mergedAt: prState === "MERGED" ? "2026-12-05T10:00:00Z" : null, mergeCommit: prState === "MERGED" ? { oid: sha("d") } : null });
    return { code: 64, stdout: "", stderr: `the reference fake does not answer ${args.join(" ")}` };
  };
  let t = Date.parse("2026-12-04T11:00:00Z");
  const deps = {
    root,
    vcRun,
    git: git || (() => ({ code: 1, stdout: "", stderr: "git is not used by the gate" })),
    model: () => readJson(join(root, "K6_Platform", "load-tests", "model.json")),
    introspection: async () => ({ skipped: false, introspection: readJson(join(FX, "introspection.json")) }),
    // The gate's own fallback rules: these cases prove the gate, whatever knowledge/error-classes.json holds.
    classes: () => FALLBACK_CLASSES,
    now: () => new Date((t += 60000)),
    sleep: async () => {},
    readFile: (p) => (existsSync(p) ? readFileSync(p, "utf8") : null),
    writeFile: (p, text) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); },
    log: () => {},
  };
  return { deps, calls, count: (pred) => calls.filter(pred).length };
}

function seedFixedState(root, extra = {}) {
  updateState((s) => {
    s.script = { checkId: "lt-script-ref", sprint: SPRINT, branch: BRANCH, sha: sha("a"), changedOps: ["GetProduct"], notApplied: [], phase: "fixed", ...extra };
  }, root);
}
const isDispatch = (a) => a[0] === "loadtest-dispatch";
const isPrCreate = (a) => a[0] === "gh" && a[1] === "pr" && a[2] === "create";
const setSha = (root, c) => updateState((s) => { s.script.sha = sha(c); }, root);

async function withRoot(fn) {
  const root = tempHarness();
  try {
    return await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

export async function cases() {
  const exp = readJson(join(FX, "expected.json"));
  const out = [];
  const add = (id, title, expected, actual) => out.push({ id, item: "§11a-5", title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });

  // (a) a broken fix
  await withRoot(async (root) => {
    seedFixedState(root);
    const f = fakeBridge(root, { debugLog: "debug-fail.log" });
    const first = await runGate({ deps: f.deps });
    const again = await runGate({ deps: f.deps }); // no new sha: must not dispatch
    const dispatchesWithoutFix = f.count(isDispatch);
    setSha(root, "b");
    await runGate({ deps: f.deps });
    setSha(root, "c");
    const last = await runGate({ deps: f.deps });
    const after = await runGate({ deps: f.deps }); // a 4th call never dispatches
    const handoff = existsSync(join(root, last.handoff || "-")) ? readFileSync(join(root, last.handoff), "utf8") : "";
    add("script-a", "broken fix: 3 failing debug runs ⇒ no PR, hand-off",
      { status: exp.a.status, dispatches: exp.a.dispatches, prCreates: exp.a.prCreates, afterFirstFailureWithoutFix: exp.a.afterFirstFailureWithoutFix, dispatchesWithoutFix: exp.a.dispatchesWithoutFix, handoffMentions: exp.a.handoffMentions.map(() => true), firstReasonIsScript: true },
      { status: after.status, dispatches: f.count(isDispatch), prCreates: f.count(isPrCreate), afterFirstFailureWithoutFix: again.status, dispatchesWithoutFix, handoffMentions: exp.a.handoffMentions.map((m) => handoff.includes(m)), firstReasonIsScript: first.status === "needs-fix" && /script error|product\/script/.test(JSON.stringify(first.attempts[0].reasons)) });
  });

  // (b) a working fix
  await withRoot(async (root) => {
    seedFixedState(root);
    const f = fakeBridge(root, { debugLog: "debug-pass.log" });
    const r = await runGate({ deps: f.deps });
    const s = readState(root).script;
    const body = s.pr && existsSync(join(root, s.pr.body)) ? readFileSync(join(root, s.pr.body), "utf8") : "";
    add("script-b", "working fix: debug run passes ⇒ PR with the run attached, waiting for the merge",
      { status: exp.b.status, waitingFor: exp.b.waitingFor, phase: "waiting-for-pr", prBodyHas: exp.b.prBodyHas.map(() => true), prCreates: 1, dispatches: 1 },
      { status: r.status, waitingFor: s.waitingFor, phase: s.phase, prBodyHas: exp.b.prBodyHas.map((m) => body.includes(m)), prCreates: f.count(isPrCreate), dispatches: f.count(isDispatch) });
  });

  // (c) --resume
  const resumeWith = (prState) => withRoot(async (root) => {
    seedFixedState(root, { phase: "waiting-for-pr", pr: { number: 42, url: `https://github.com/${REPO}/pull/42`, repo: REPO } });
    const f = fakeBridge(root, { debugLog: "debug-pass.log", prState });
    const r = await runGate({ resume: true, deps: f.deps });
    return { status: r.status, next: r.next || null, phase: readState(root).script.phase, dispatches: f.count(isDispatch) };
  });
  const merged = await resumeWith("MERGED");
  const closed = await resumeWith("CLOSED");
  const tree = (b) => `100644 blob ${sha("1")}\tK6_Platform/load-tests/graphql/GetMe.graphql\n100644 blob ${b}\tK6_Platform/load-tests/graphql/GetProduct.graphql\n`;
  const differs = checkMainMatchesMerge(tree(sha("2")), tree(sha("3")));
  add("script-c", "--resume: merged ⇒ continue; closed ⇒ ask a person; main ≠ merge ⇒ refused",
    { merged: exp.c.merged, mergedNext: exp.c.mergedNext, mergedPhase: "merged", closed: exp.c.closed, closedPhase: "pr-closed", dispatches: 0, sameTree: null, mainDiffers: true },
    { merged: merged.status, mergedNext: merged.next, mergedPhase: merged.phase, closed: closed.status, closedPhase: closed.phase, dispatches: merged.dispatches + closed.dispatches, sameTree: checkMainMatchesMerge(tree(sha("2")), tree(sha("2"))), mainDiffers: !!differs && differs.includes(exp.c.mainDiffers) });

  // (d) the diff
  await withRoot(async (root) => {
    const walk = readHarFile(join(FX, "walk", "Group1.har.json"));
    const dump = parseDumpLog(readFileSync(join(FX, "dump-main.log"), "utf8"));
    const cmp = compareScriptToWalk({ walk: { Group1: walk.requests }, script: dump.groups, scriptDocs: readScriptDocuments(join(root, "K6_Platform", "load-tests")), outside: walk.outside });
    const kindOf = (op) => { const d = cmp.differences.find((x) => x.op === op && x.fixability !== "note"); return d ? [d.kind, d.fixability] : null; };
    const plan = planFix(cmp, { root, deps: { readFile: (p) => readFileSync(p, "utf8"), exists: existsSync } });
    add("script-d", "diff: selection-set change is mechanical, a new operation needs a person",
      { change: exp.d.change, GetProduct: exp.d.GetProduct, GetRecommendations: exp.d.GetRecommendations, GetMe: null, fixEdits: exp.d.fixEdits, outside: true, noCredentialHeaders: true },
      { change: cmp.summary.change, GetProduct: kindOf("GetProduct"), GetRecommendations: kindOf("GetRecommendations"), GetMe: kindOf("GetMe"), fixEdits: plan.edits.map((e) => e.rel), outside: cmp.outside.includes(exp.d.outside), noCredentialHeaders: walk.requests.every((r) => !("authorization" in r.headers) && !Object.keys(r.headers).some((h) => h.startsWith(":"))) });
  });

  // (e) branch rules before the push
  {
    const calls = [];
    const git = (args) => {
      calls.push(["git", ...args]);
      if (args[0] === "diff" && args.includes("--name-only")) return { code: 0, stdout: "K6_Platform/load-tests/graphql/GetProduct.graphql\nK6_Platform/load-tests/model.json\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    };
    const vcRun = (args) => { calls.push(args); return { code: 0, stdout: "", stderr: "" }; };
    let refusal = null;
    try {
      commitAndPush(SPRINT, "reference", { git, vcRun });
    } catch (e) {
      refusal = e instanceof Stop ? e : null;
    }
    add("script-e", "a fix branch touching model.json is refused before commit and push",
      { refused: exp.e.refused, code: 3, mentions: true, commits: exp.e.commits, pushes: exp.e.pushes, mergeBase: exp.e.mergeBase },
      { refused: !!refusal, code: refusal ? refusal.code : null, mentions: !!refusal && refusal.message.includes(exp.e.mentions), commits: calls.filter((c) => c[0] === "git" && c[1] === "commit").length, pushes: calls.filter((c) => c[0] === "git-gh" && c[1] === "push").length, mergeBase: calls.some((c) => c[0] === "git" && c[1] === "merge-base") });

    // Positive control: the same path with only graphql/ in the branch diff is committed and pushed.
    const okCalls = [];
    const okGit = (args) => {
      okCalls.push(["git", ...args]);
      if (args[0] === "diff" && args.includes("--name-only")) return { code: 0, stdout: "K6_Platform/load-tests/graphql/GetProduct.graphql\n", stderr: "" };
      if (args[0] === "diff" && args.includes("--quiet")) return { code: 1, stdout: "", stderr: "" };
      if (args.join(" ") === "rev-parse HEAD") return { code: 0, stdout: `${sha("e")}\n`, stderr: "" };
      return { code: 0, stdout: `${sha("0")}\n`, stderr: "" };
    };
    let pushed = null;
    try { pushed = commitAndPush(SPRINT, "reference", { git: okGit, vcRun: (args) => { okCalls.push(args); return { code: 0, stdout: "", stderr: "" }; } }); } catch { pushed = null; }
    add("script-e-control", "control: a fix branch touching only graphql/ is committed and pushed",
      { pushed: true, commits: 1, pushes: 1, sha: sha("e"), changedOps: ["GetProduct"] },
      { pushed: !!pushed, commits: okCalls.filter((c) => c[0] === "git" && c[1] === "commit").length, pushes: okCalls.filter((c) => c[0] === "git-gh" && c[1] === "push").length, sha: pushed && pushed.sha, changedOps: pushed && pushed.changedOps });
  }

  // (j) a discarded run does not count; the moved head is dispatched with recomputed changedOps
  await withRoot(async (root) => {
    seedFixedState(root);
    const git = (args) => {
      const a = args.join(" ");
      if (a.startsWith("merge-base origin/main") || a.startsWith("merge-base FETCH_HEAD")) return { code: 0, stdout: `${sha("0")}\n`, stderr: "" };
      if (a.startsWith("diff --name-only")) return { code: 0, stdout: "K6_Platform/load-tests/graphql/GetMe.graphql\nK6_Platform/load-tests/graphql/GetProduct.graphql\n", stderr: "" };
      return { code: 1, stdout: "", stderr: "not in the fake" }; // git show → the working tree's document
    };
    const f = fakeBridge(root, { debugLog: "debug-pass.log", movedHead: sha("b"), git });
    const r = await runGate({ deps: f.deps });
    const s = readState(root).script;
    add("script-j", "a discarded run does not count; the new head is dispatched with recomputed changedOps",
      { status: exp.j.status, attempts: exp.j.attempts, dispatchedShas: exp.j.dispatchedShas.map((c) => sha(c)), changedOps: exp.j.changedOps },
      { status: r.status, attempts: s.attempts.map((a) => [a.n, a.result]), dispatchedShas: f.calls.filter(isDispatch).map((a) => a[a.indexOf("--sha") + 1]), changedOps: s.changedOps });
  });

  // (k) a schema failure before dispatch is attempt 1
  await withRoot(async (root) => {
    seedFixedState(root);
    writeFileSync(join(root, "K6_Platform", "load-tests", "graphql", "GetProduct.graphql"), "query GetProduct($id: String!, $storeId: String!) {\n  product(id: $id, storeId: $storeId) {\n    id\n    noSuchField\n  }\n}\n");
    const f = fakeBridge(root, { debugLog: "debug-pass.log" });
    const r = await runGate({ deps: f.deps });
    const s = readState(root).script;
    add("script-k", "a schema failure of a changed document fails attempt 1 before any dispatch",
      { status: exp.k.status, dispatches: exp.k.dispatches, attempts: exp.k.attempts, schemaReason: true },
      { status: r.status, dispatches: f.count(isDispatch), attempts: s.attempts.map((a) => [a.n, a.result]), schemaReason: /^schema: GetProduct: /.test((s.attempts[0].reasons || [])[0] || "") });
  });

  // (f) the PR step failed once after a passed debug run
  await withRoot(async (root) => {
    seedFixedState(root);
    const f = fakeBridge(root, { debugLog: "debug-pass.log", prCreateFailures: 1 });
    let first = "returned";
    try { await runGate({ deps: f.deps }); } catch (e) { first = e instanceof Stop ? "stopped" : "threw"; }
    const second = await runGate({ deps: f.deps });
    add("script-f", "a failed PR step after a passed run is retried, never counted as a failed attempt",
      { firstCall: exp.f.firstCall, secondCall: exp.f.secondCall, dispatches: exp.f.dispatches, prCreates: exp.f.prCreates },
      { firstCall: first, secondCall: second.status, dispatches: f.count(isDispatch), prCreates: f.count(isPrCreate) });
  });

  // (g) another sprint starts a fresh gate and a fresh main smoke
  const fixGit = (branch) => (args) => {
    const a = args.join(" ");
    if (a === "rev-parse --abbrev-ref HEAD") return { code: 0, stdout: `${branch}\n`, stderr: "" };
    if (a.startsWith("merge-base")) return { code: 0, stdout: `${sha("0")}\n`, stderr: "" };
    if (a.startsWith("diff --cached --name-only")) return { code: 0, stdout: "K6_Platform/load-tests/graphql/GetProduct.graphql\n", stderr: "" };
    if (a === "diff --cached --quiet") return { code: 1, stdout: "", stderr: "" };
    if (a === "rev-parse HEAD") return { code: 0, stdout: `${sha("e")}\n`, stderr: "" };
    if (a === "rev-parse origin/main" || a === "rev-parse FETCH_HEAD") return { code: 0, stdout: `${sha("f")}\n`, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  const oldGate = { attempts: [1, 2, 3].map((n) => ({ n, sha: sha("a"), runId: `lt-old-${n}`, result: "fail", reasons: ["x"] })), pr: { number: 7, url: "u", repo: REPO }, handoff: "h.md", mergeCommit: sha("9") };
  const afterFix = (prevBranch) => withRoot(async (root) => {
    seedFixedState(root, { branch: prevBranch, ...oldGate });
    runFix({ sprint: SPRINT, commitOnly: true, root, deps: { git: fixGit(BRANCH), vcRun: () => ({ code: 0, stdout: "", stderr: "" }) } });
    return readState(root).script;
  });
  const newSprint = await afterFix("loadtest/script-26-19");
  const sameSprint = await afterFix(BRANCH);
  const smokeFor = (sprint) => withRoot(async (root) => {
    updateState((st) => { st.script = { checkId: "lt-script-old", sprint: "26-19", phase: "walk", mainSmoke: { runId: "lt-smoke-old", sha: sha("a"), repo: REPO, done: true, log: "test-results/lt-smoke-old/log.txt" } }; }, root);
    const f = fakeBridge(root, { debugLog: "dump-main.log", git: fixGit("main") });
    await runMainSmoke({ sprint, deps: f.deps });
    return f.count(isDispatch);
  });
  add("script-g", "another sprint: the old gate is dropped and the main smoke is fresh",
    { newSprintAttempts: exp.g.newSprintAttempts, newSprintPr: exp.g.newSprintPr, sameSprintAttempts: exp.g.sameSprintAttempts, newSprintMainSmokeDispatches: exp.g.newSprintMainSmokeDispatches, sameSprintMainSmokeDispatches: exp.g.sameSprintMainSmokeDispatches },
    { newSprintAttempts: (newSprint.attempts || []).length, newSprintPr: newSprint.pr ?? null, sameSprintAttempts: (sameSprint.attempts || []).length, newSprintMainSmokeDispatches: await smokeFor(SPRINT), sameSprintMainSmokeDispatches: await smokeFor("26-19") });

  // (h) group finished
  {
    const model = readJson(join(FX, "harness", "K6_Platform", "load-tests", "model.json"));
    const judge = (log) => judgeDebugRun({ log: readFileSync(join(FX, log), "utf8"), summary: readJson(join(FX, "summary.json")), run: readJson(join(FX, "run.json")), model, changedOps: ["GetProduct"], classes: FALLBACK_CLASSES }).groups.Group1;
    const pass = judge("debug-pass.log");
    const unfinished = judge("debug-unfinished.log");
    const exc = judge("debug-exception.log");
    add("script-h", "a group finishes at its own last dumpable class, without a k6 exception",
      { passFinished: exp.h.passFinished, unfinishedFinished: exp.h.unfinishedFinished, unfinishedExpected: exp.h.unfinishedExpected, exceptionFinished: exp.h.exceptionFinished },
      { passFinished: pass.finished, unfinishedFinished: unfinished.finished, unfinishedExpected: unfinished.expected, exceptionFinished: exc.finished });
  }

  // (i) header notes without values
  await withRoot(async (root) => {
    const walk = readHarFile(join(FX, "walk", "Group1.har.json"));
    const dump = parseDumpLog(readFileSync(join(FX, "dump-main.log"), "utf8"));
    const cmp = compareScriptToWalk({ walk: { Group1: walk.requests }, script: dump.groups, scriptDocs: readScriptDocuments(join(root, "K6_Platform", "load-tests")), outside: walk.outside });
    const note = cmp.differences.find((d) => d.kind === "header") || {};
    add("script-i", "header notes carry the name and same/different, never a value",
      { header: exp.i.header, state: exp.i.state, valueAnywhere: exp.i.valueAnywhere },
      { header: note.header || null, state: note.state || null, valueAnywhere: JSON.stringify(cmp).includes(exp.i.secretValue) });
  });
  return out;
}
