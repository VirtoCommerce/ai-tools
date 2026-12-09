// scripts/reference/script.mjs — the offline half of spec §11a item 5 (/loadtest-script), as reference cases.
//
// Runs the REAL modules (diff, fix, debug-gate) on fixtures/reference/script-check/ with injected fakes for the
// bridge (`node "$VC_RUN" …`: loadtest-dispatch, gh run/pr, git-gh push) and for git — the real bridge is never
// called. Each case works in its own temporary copy of the fixture harness, so .vc-loadtest/state.json and the
// run folders are real files, then removed. The expected outcomes come from the fixture's expected.json.
//   (a) a broken fix: every debug smoke fails with a script-class error ⇒ blocked-debug after exactly 3 attempts, no run
//   (b) a working fix: the debug smoke passes ⇒ passed at its sha, the chain goes on (no PR, nobody asked)
//   (c) the official run's preflight: passed at the branch head ⇒ go; the head moved ⇒ refused; not passed ⇒ refused;
//       a blocked script step sends the chain to the report, with no stand and no run
//   (d) the diff: a selection-set change is mechanical, a new operation is wiring
//   (e) a sprint branch whose diff touches model.json is refused by branch-rules — no commit, no push (merge-base diff)
//   (f) a smoke failing on an operation the triage holds a finding for ⇒ blocked-product at once (control: a)
//   (g) another sprint: the old gate's attempts are dropped and a fresh script smoke is dispatched (control: same sprint)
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
import { FALLBACK_CLASSES, judgeDebugRun, runGate, runScriptSmoke } from "../script-check/debug-gate.mjs";
import { nextStep } from "../chain.mjs";
import { preflight } from "../run.mjs";
import { compareScriptToWalk } from "../script-check/diff.mjs";
import { parseDumpLog, readScriptDocuments } from "../script-check/dump.mjs";
import { commitAndPush, planFix, runFix } from "../script-check/fix.mjs";
import { readHarFile } from "../script-check/har.mjs";

const FX = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "fixtures", "reference", "script-check");
const REPO = "RefOrg/harness";
const SPRINT = "26-20";
const BRANCH = `loadtest/sprint-${SPRINT}`;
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
    const blocked = existsSync(join(root, last.blocked || "-")) ? readFileSync(join(root, last.blocked), "utf8") : "";
    add("script-a", "broken fix: 3 failing debug smokes ⇒ blocked-debug, no run, nobody asked",
      { status: exp.a.status, dispatches: exp.a.dispatches, prCreates: exp.a.prCreates, afterFirstFailureWithoutFix: exp.a.afterFirstFailureWithoutFix, dispatchesWithoutFix: exp.a.dispatchesWithoutFix, blockedMentions: exp.a.blockedMentions.map(() => true), firstReasonIsScript: true },
      { status: after.status, dispatches: f.count(isDispatch), prCreates: f.count(isPrCreate), afterFirstFailureWithoutFix: again.status, dispatchesWithoutFix, blockedMentions: exp.a.blockedMentions.map((m) => blocked.includes(m)), firstReasonIsScript: first.status === "needs-fix" && /script error|product\/script/.test(JSON.stringify(first.attempts[0].reasons)) });
  });

  // (b) a working fix
  await withRoot(async (root) => {
    seedFixedState(root);
    const f = fakeBridge(root, { debugLog: "debug-pass.log" });
    const r = await runGate({ deps: f.deps });
    const s = readState(root).script;
    add("script-b", "working fix: the debug smoke passes ⇒ passed at its sha, the chain goes on, no PR",
      { status: exp.b.status, phase: "passed", passedSha: sha("a"), next: exp.b.next, prCreates: 0, dispatches: 1 },
      { status: r.status, phase: s.phase, passedSha: s.passedSha, next: r.next, prCreates: f.count(isPrCreate), dispatches: f.count(isDispatch) });
  });

  // (c) the official run's preflight on the sprint branch, and the chain's way past a blocked script step
  {
    const stand = { kind: "vc-loadtest-stand", decision: "GO", checkedAt: "2026-12-04T12:00:00Z" };
    const pf = (script, branchHead) => preflight({ profile: "sprint", stand, lastRunEndedAt: null, script, branchHead, busyRuns: [], model: null });
    const passed = { sprint: SPRINT, branch: BRANCH, phase: "passed", passedSha: sha("a") };
    const go = pf(passed, sha("a"));
    const moved = pf(passed, sha("b"));
    const notPassed = pf({ ...passed, phase: "debugging", passedSha: null }, sha("a"));
    const chain = { script: { status: "blocked", note: "blocked-debug" }, stand: { status: "pending" }, run: { status: "pending" }, report: { status: "pending" } };
    const n = nextStep(chain);
    add("script-c", "official run: only at the sha the debug smoke passed; a blocked script goes to the report, no question",
      { go: true, moved: exp.c.moved, notPassed: exp.c.notPassed, blockedNext: "report", asks: false },
      { go: go.go, moved: !moved.go && moved.reasons.some((r) => r.includes(exp.c.moved)) ? exp.c.moved : moved.reasons, notPassed: !notPassed.go && notPassed.reasons.some((r) => r.includes(exp.c.notPassed)) ? exp.c.notPassed : notPassed.reasons, blockedNext: n.step, asks: !!n.wait || /\bask\b|a person/.test(n.reason || "") });
  }

  // (d) the diff
  await withRoot(async (root) => {
    const walk = readHarFile(join(FX, "walk", "Group1.har.json"));
    const dump = parseDumpLog(readFileSync(join(FX, "dump-main.log"), "utf8"));
    const cmp = compareScriptToWalk({ walk: { Group1: walk.requests }, script: dump.groups, scriptDocs: readScriptDocuments(join(root, "K6_Platform", "load-tests")), outside: walk.outside });
    const kindOf = (op) => { const d = cmp.differences.find((x) => x.op === op && x.fixability !== "note"); return d ? [d.kind, d.fixability] : null; };
    const plan = planFix(cmp, { root, deps: { root, readFile: (p) => readFileSync(p, "utf8"), exists: existsSync } });
    add("script-d", "diff: selection-set change is mechanical, a new operation is wiring",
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
      commitAndPush(SPRINT, "reference", { root: "/nonexistent-ref", git, vcRun, exists: () => false });
    } catch (e) {
      refusal = e instanceof Stop ? e : null;
    }
    add("script-e", "a sprint branch touching model.json is refused before commit and push",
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
    try { pushed = commitAndPush(SPRINT, "reference", { root: "/nonexistent-ref", exists: () => false, git: okGit, vcRun: (args) => { okCalls.push(args); return { code: 0, stdout: "", stderr: "" }; } }); } catch { pushed = null; }
    add("script-e-control", "control: a sprint branch touching only graphql/ is committed and pushed",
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

  // (f) a smoke failing on an operation the walk already found broken is the product's
  await withRoot(async (root) => {
    seedFixedState(root);
    const dir = join(root, "K6_Platform", "load-tests", "reports", SPRINT);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "decisions.json"), JSON.stringify({ schemaVersion: 1, kind: "vc-loadtest-decisions", sprint: SPRINT, outcome: "following", entries: [{ id: "D1", bin: "finding", detector: "E3", group: "Group1", step: "open product", op: "GetProduct", message: "GraphQL errors in the walk", stopsJourney: false, applied: false }], debug: { attempts: [] } }));
    const f = fakeBridge(root, { debugLog: "debug-fail.log" });
    const r = await runGate({ deps: f.deps });
    const j = readJson(join(dir, "decisions.json"));
    add("script-f", "a smoke failing on an operation with a finding ⇒ blocked-product at once; the journal says so",
      { status: exp.f.status, dispatches: exp.f.dispatches, outcome: exp.f.status, attemptsJournaled: 1, findings: ["D1"] },
      { status: r.status, dispatches: f.count(isDispatch), outcome: j.outcome, attemptsJournaled: (j.debug.attempts || []).length, findings: readState(root).script.attempts[0].findings || null });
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
  const oldGate = { attempts: [1, 2, 3].map((n) => ({ n, sha: sha("a"), runId: `lt-old-${n}`, result: "fail", reasons: ["x"] })), blocked: "b.md", passedSha: sha("9") };
  const afterFix = (prevBranch) => withRoot(async (root) => {
    seedFixedState(root, { branch: prevBranch, ...oldGate });
    runFix({ sprint: SPRINT, commitOnly: true, root, deps: { root, exists: () => false, git: fixGit(BRANCH), vcRun: () => ({ code: 0, stdout: "", stderr: "" }) } });
    return readState(root).script;
  });
  const newSprint = await afterFix("loadtest/sprint-26-19");
  const sameSprint = await afterFix(BRANCH);
  const smokeFor = (sprint) => withRoot(async (root) => {
    updateState((st) => { st.script = { checkId: "lt-script-old", sprint: "26-19", phase: "walk", scriptSmoke: { runId: "lt-smoke-old", sha: sha("a"), repo: REPO, done: true, log: "test-results/lt-smoke-old/log.txt" } }; }, root);
    const f = fakeBridge(root, { debugLog: "dump-main.log", git: fixGit("main") });
    await runScriptSmoke({ sprint, deps: f.deps });
    return f.calls.filter(isDispatch).map((a) => a[a.indexOf("--ref") + 1]);
  });
  add("script-g", "another sprint: the old gate is dropped and the script smoke is fresh, on the sprint branch",
    { newSprintAttempts: exp.g.newSprintAttempts, newSprintPassedSha: null, sameSprintAttempts: exp.g.sameSprintAttempts, newSprintSmokeRefs: exp.g.newSprintSmokeRefs, sameSprintSmokeRefs: exp.g.sameSprintSmokeRefs },
    { newSprintAttempts: (newSprint.attempts || []).length, newSprintPassedSha: newSprint.passedSha ?? null, sameSprintAttempts: (sameSprint.attempts || []).length, newSprintSmokeRefs: await smokeFor(SPRINT), sameSprintSmokeRefs: await smokeFor("26-19") });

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
