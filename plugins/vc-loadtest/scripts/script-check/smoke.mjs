// scripts/script-check/smoke.mjs — the short smoke that checks the script update (D-046, D-052).
//
// After `fix` pushed the sprint branch, a `smoke` run is dispatched in CI on the branch AT the pushed sha (run.mjs
// launch: the bridge's loadtest-dispatch refuses a sha that is not the branch head and a branch whose diff leaves
// the zones of knowledge/harness-rules.md). At most three attempts; the state lives in
// .vc-loadtest/state.json `script` and in reports/<NN-NN>/decisions.json `smokes.attempts`, so a dropped session picks
// up the attempt that is running instead of dispatching another one.
//
//   fixed ─► attempt n (n ≤ 3): launch smoke on the branch → poll (every 5 min, or once) → register (artifact + log)
//            → judge ─► PASS  ─► passed (passedSha = the sha the smoke ran at; the official run must run there)
//                     └► FAIL on an operation the triage holds a FINDING for ─► blocked-product (the storefront, not
//                        the script: no further attempt — the report says why)
//                     └► FAIL ─► smoking (the agent fixes the script's mechanics: fix --commit-only, then smoke again;
//                                 never a threshold, a check() or a retry around a call)
//                        after the 3rd failure ─► blocked-smoke (no run)
//
// Before an attempt is dispatched: `dry-run` must have passed at the branch head (script-check/dry-run.mjs). A running
// attempt recorded at another sha than the head is discarded (state and journal) and never reused: the next attempt
// runs at the head. Every smoke is a debug run (knowledge/harness-rules.md §Debug mode).
//
// A failed attempt in which no Token passed and every Token failed with invalid_grant, while `loadtest-stand whoami`
// signs the pool account in (it respects the refusal record of lib/sign-in.mjs and sends nothing for a refused
// account), is `blocked-secret`: the repository secret LOADTEST_ACCOUNT_PASSWORD is wrong, not the script. It does not
// count as an attempt; the operator stores the secret (`gh secret set LOADTEST_ACCOUNT_PASSWORD -R <repo>` — the plugin
// never sees or types the value) and runs smoke again.
//
// PASS: the run is complete with k6 exit 0 (no breached threshold, no aborted run), every iteration of the smoke
// profile completed, k6 logged no exception and no interrupted iteration, no LOADTEST_ERROR line of class "product"
// or "script", and every operation the update changed was called. Environment-data and network errors do not fail
// it: the stand is prepared by hand before the official run (stage 3 automates that).
// The journeys' outcomes (harness v2's journey_outcome samples: completed / skipped / failed with a reason, and the
// "<Group>: journey failed: …" console lines) are read and shown with the verdict. A FAILED journey fails the smoke:
// harness v2 catches a script exception inside the journey, so k6 no longer logs it as an exception — the old gate
// "k6 logged no exception" is kept through this one. A skipped journey (a reason the user would also hit) is shown only.
import { join } from "node:path";
import { readDecisions, writeDecisions } from "../lib/decisions.mjs";
import { branchHead, harness, outputRoot, readJson, readSettings, readState, Stop, updateState, vcRun } from "../lib/core.mjs";
import { errorLines, launch, pollOnce, registerRun } from "../run.mjs";

export const MAX_ATTEMPTS = 3;
export const POLL_MS = 5 * 60 * 1000;

// ── error classes (the minimal rules; the report's full table comes with stage 2) ──

export const CLASS_RULES = Object.freeze([
  { class: "script", codes: [/^GRAPHQL_(VALIDATION|PARSE)_FAILED$/], message: /Cannot query field|Unknown (type|argument|fragment|directive)|Variable "\$[^"]+" (of required type|got invalid value|of type .* used in position)|is never used|is not defined|Syntax Error|must have a selection of subfields|argument "[^"]+" of type "[^"]+" is required/i },
  { class: "environment-data", codes: [/QTY|STOCK|INVENTORY|UNAVAILABLE|NOT_AVAILABLE|FFC/i], message: /out of stock|not enough|insufficient|unavailable|not available/i },
  { class: "environment-data", ops: /^Token$/, status: [400, 401] },
  { class: "network", status: [0, 502, 504], transport: true },
  { class: "product", status: (s) => s >= 500 },
]);

function graphqlErrorsOf(body) {
  try {
    const b = typeof body === "string" ? JSON.parse(body) : null;
    const errs = b && Array.isArray(b.errors) ? b.errors : [];
    return { codes: errs.map((e) => e && e.extensions && e.extensions.code).filter(Boolean), messages: errs.map((e) => e && e.message).filter(Boolean) };
  } catch {
    return { codes: [], messages: [] };
  }
}

/** Operation + code, or the first message line without ids, numbers and e-mails. Pure. */
export function signatureOf(line) {
  const code = (line.codes || [])[0];
  const msg = String((line.messages || [])[0] || line.transportError || `HTTP ${line.status}`).split("\n")[0]
    .replace(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi, "<id>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "<email>")
    .replace(/\d+/g, "<n>");
  return `${line.op || "?"}:${code || msg}`;
}

/**
 * One LOADTEST_ERROR line → { class, classDetermined, signature }. Message rules test only GraphQL / validation
 * messages, never a raw body (a 503 page saying "Service Unavailable" is not environment data). Pure.
 */
export function classifyError(line) {
  const fromBody = graphqlErrorsOf(line.body);
  const codes = [...(line.codes || []), ...(line.codes && line.codes.length ? [] : fromBody.codes)].map(String);
  const messages = [...(line.messages || []), ...(line.messages && line.messages.length ? [] : fromBody.messages)].map(String);
  const text = messages.join("\n");
  const status = Number(line.status ?? -1);
  for (const r of CLASS_RULES) {
    const conds = [];
    if (r.codes) conds.push(codes.some((c) => r.codes.some((re) => re.test(c))) || (r.message ? r.message.test(text) : false));
    else if (r.message) conds.push(r.message.test(text));
    if (r.ops) conds.push(r.ops.test(String(line.op || "")));
    if (r.status) conds.push(typeof r.status === "function" ? r.status(status) : r.status.includes(status) || (r.transport && !!line.transportError));
    if (conds.length && conds.every(Boolean)) return { class: r.class, classDetermined: true, signature: signatureOf(line) };
  }
  return { class: "product", classDetermined: false, signature: signatureOf(line) };
}

/** k6 exception lines (level=error with a stacktrace, a GoError, an Uncaught error) and the interrupted count. Pure. */
export function k6Failures(log) {
  let exceptions = 0;
  let interrupted = 0;
  for (const line of String(log || "").split(/\r?\n/)) {
    if (line.includes("LOADTEST_")) continue;
    if (/level=error/.test(line) && /source=stacktrace|GoError|Uncaught/.test(line)) exceptions++;
    const i = /(\d+) interrupted iterations?/.exec(line);
    if (i) interrupted = Math.max(interrupted, Number(i[1]));
  }
  return { exceptions, interrupted };
}

const baseOp = (op) => String(op || "").replace(/_.*$/, "");

/** Whether an operation was called in the run: its http_req_duration sub-metric (k6 per-operation thresholds) has samples. */
function called(summary, op) {
  const metrics = (summary && summary.metrics) || {};
  return Object.entries(metrics).some(([k, m]) => k.startsWith("http_req_duration{") && new RegExp(`name:${op.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(_[^,}]*)?[,}]`).test(k) && ((m.values && m.values.count) || 0) > 0);
}

/**
 * The journeys' outcomes of a run, as information. Pure.
 * From summary.json: the total of `journey_outcome` and, when the harness breaks it down (sub-metrics such as
 * `journey_outcome{scenario:Group1,result:failed}`), the counts per group and result; from the log: the
 * "<Group>: journey failed: <message>" lines the journey writes with console.error.
 * @returns {{ total: number|null, byGroup: Record<string, Record<string, number>>, failures: Array<{group, message}> }}
 */
export function journeyOutcomes({ summary, log }) {
  const metrics = (summary && summary.metrics) || {};
  const total = metrics.journey_outcome && metrics.journey_outcome.values ? metrics.journey_outcome.values.count ?? null : null;
  const byGroup = {};
  for (const [k, m] of Object.entries(metrics)) {
    const t = /^journey_outcome\{(.+)\}$/.exec(k);
    if (!t) continue;
    const tags = Object.fromEntries(t[1].split(",").map((x) => x.split(":")).filter((x) => x.length === 2).map(([a, b]) => [a.trim(), b.trim()]));
    if (!tags.scenario || !tags.result || Object.keys(tags).some((x) => !["scenario", "result"].includes(x))) continue;
    (byGroup[tags.scenario] ||= {})[tags.result] = (m.values && m.values.count) || 0;
  }
  const failures = [];
  for (const line of String(log || "").split(/\r?\n/)) {
    const f = /\b(Group[\w-]*): journey failed: ([^"\n]*)/.exec(line);
    if (f && !failures.some((x) => x.group === f[1] && x.message === f[2].trim())) failures.push({ group: f[1], message: f[2].trim() });
  }
  return { total, byGroup, failures: failures.slice(0, 10) };
}

/**
 * Did the smoke pass? Pure.
 * @param {{ run: object|null, summary: object|null, log: string, model: object, changedOps?: string[], findingOps?: string[] }} input
 * @returns {{ pass: boolean, reasons: string[], errors: Record<string, number>, blockedProduct: boolean, signatures: string[], journeys: object }}
 */
export function judgeSmoke({ run, summary, log, model, changedOps = [], findingOps = [] }) {
  const reasons = [];
  if (!summary) reasons.push("no summary.json — the run was interrupted (aborted)");
  if (run && run.status === "aborted") reasons.push("run.json says aborted");
  const k6 = (run && run.k6) || {};
  if (k6.exitCode !== undefined && k6.exitCode !== null && k6.exitCode !== 0) reasons.push(`k6 exited with ${k6.exitCode}${k6.exitCode === 99 ? " (thresholds breached)" : ""}`);
  const prof = model && model.profiles && model.profiles.smoke;
  const iters = summary && summary.metrics && summary.metrics.iterations && summary.metrics.iterations.values;
  if (summary && prof) {
    const groups = Object.values((model && model.groups) || {}).filter((g) => g.share > 0).length;
    const want = groups * (prof.vusPerGroup || 1) * (prof.iterations || 1);
    if (((iters && iters.count) || 0) < want) reasons.push(`only ${(iters && iters.count) || 0} of ${want} iterations completed`);
  }
  const fails = k6Failures(log);
  if (fails.exceptions) reasons.push(`k6 logged ${fails.exceptions} exception(s) in the scenarios`);
  if (fails.interrupted) reasons.push(`k6 reports ${fails.interrupted} interrupted iteration(s)`);
  const errors = errorLines(log).map((e) => ({ ...e, ...classifyError(e) }));
  const byClass = {};
  for (const e of errors) byClass[e.class] = (byClass[e.class] || 0) + 1;
  const blocking = errors.filter((e) => e.class === "product" || e.class === "script");
  const signatures = [...new Set(blocking.map((e) => `${e.class}: ${e.signature}`))];
  if (blocking.length) reasons.push(`${blocking.length} product/script error(s): ${signatures.slice(0, 5).join("; ")}${signatures.length > 5 ? " …" : ""}`);
  // An operation the script no longer sends (renamed or removed: its old name is still among the branch's changes) has
  // nothing to call; requestMap declares every one it sends (the dry-run checks that), variants as <op>_<variant>.
  const sent = new Set(Object.values((model && model.groups) || {}).flatMap((g) => Object.values(g.requestMap || {}).flat()));
  const inScript = (op) => !sent.size || [...sent].some((n) => n === op || n.startsWith(`${op}_`));
  for (const op of changedOps) if (summary && inScript(op) && !called(summary, op)) reasons.push(`${op} was changed but not called in the smoke`);
  const findings = new Set(findingOps.map(baseOp));
  const blockedProduct = blocking.some((e) => e.class === "product" && findings.has(baseOp(e.op)));
  const journeys = journeyOutcomes({ summary, log });
  const failedJourneys = Object.entries(journeys.byGroup).filter(([, r]) => (r.failed || 0) > 0).map(([g, r]) => `${g} ${r.failed}`);
  if (failedJourneys.length) reasons.push(`journeys failed: ${failedJourneys.join(", ")}${journeys.failures.length ? ` — ${journeys.failures.slice(0, 3).map((f) => `${f.group}: ${f.message}`).join("; ")}` : ""}`);
  else if (journeys.failures.length) reasons.push(`journeys failed: ${journeys.failures.slice(0, 3).map((f) => `${f.group}: ${f.message}`).join("; ")}`);
  // A group in which no journey completed tested nothing past where it stopped (0.5.3: sprint 26-26's first smoke —
  // every sign-in refused, every journey skipped at sign-in, every iteration "completed" — was judged passed).
  // Only groups that ran (k6 writes a share-0 group's outcomes with count 0), and only a group whose skips are refused
  // sign-ins (a Token error line of that group) — a journey skipped for a reason a user also hits (empty search, cart
  // not filled) is information — unless no group completed any journey at all.
  const ran = Object.entries(journeys.byGroup).filter(([, r]) => Object.values(r).reduce((a, v) => a + (Number(v) || 0), 0) > 0);
  const noneCompleted = ran.length > 0 && ran.every(([, r]) => !(r.completed > 0));
  const refusedIn = new Set(errors.filter((e) => e.op === "Token").map((e) => e.group));
  // A Token line that names no group could be any group's: read as refused in every group that ran.
  const refusedAnywhere = refusedIn.has(undefined) || refusedIn.has(null) || refusedIn.has("");
  const idle = ran.filter(([g, r]) => !(r.completed > 0) && (noneCompleted || (r.skipped > 0 && (refusedAnywhere || refusedIn.has(g))))).map(([g, r]) => `${g} (${Object.entries(r).map(([k, v]) => `${k} ${v}`).join(", ") || "none"})`);
  if (idle.length) reasons.push(`no journey completed in ${idle.join("; ")} — nothing past where they stopped was tested`);
  return { pass: reasons.length === 0, reasons, errors: byClass, blockedProduct, signatures, journeys };
}

/**
 * No Token passed and every Token failed with invalid_grant: the CI's password is refused. Read from the log's
 * LOADTEST_ERROR lines (status 400/401 and "invalid_grant" in the body or messages) and, when the summary has it, from
 * the Token's op_errors rate (1 = every sign-in failed). Pure.
 */
export function tokensRefused({ summary, log }) {
  const tokens = errorLines(log).filter((e) => e.op === "Token");
  if (!tokens.length) return false;
  if (!tokens.every((e) => [400, 401].includes(Number(e.status)) && /invalid_grant/.test(`${e.body || ""} ${(e.messages || []).join(" ")} ${(e.codes || []).join(" ")}`))) return false;
  const m = Object.entries((summary && summary.metrics) || {}).filter(([k]) => /^op_errors\{/.test(k) && /name:Token[,}]/.test(k));
  return m.every(([, v]) => !v.values || v.values.rate === undefined || v.values.rate === 1);
}

/** The pool row of `loadtest-stand whoami`'s last JSON line: { ok, detail } or null when it did not run. Pure. */
export function poolOfWhoami(stdout) {
  const lines = String(stdout || "").trim().split("\n").reverse();
  for (const l of lines) {
    try {
      const j = JSON.parse(l);
      if (Array.isArray(j.checks)) { const c = j.checks.find((x) => x.n === 2); return c ? { ok: c.ok === true, detail: c.detail || "" } : null; }
    } catch { /* not the report line */ }
  }
  return null;
}

/** The dry-run gate: it passed at exactly this sha, on a clean tree. Pure. */
export function dryRunPassed(sc, sha) {
  const d = sc && sc.dryRun;
  return Boolean(d && d.pass === true && d.sha === sha && !d.dirty);
}

// ── the loop ──

function journal(root, sprint, mutate) {
  const loadTests = harness.loadTests(root);
  const d = readDecisions(loadTests, sprint);
  if (!d) return;
  d.smokes ||= { attempts: [] };
  mutate(d);
  writeDecisions(loadTests, sprint, d);
}

/**
 * One step of the smoke loop: dispatch an attempt, or look at the running one (and judge it when it ended).
 * `once`: return after one look instead of polling until the attempt ends.
 */
export async function runSmoke({
  root = outputRoot(),
  once = false,
  again = false,
  model,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  headOf = (branch) => branchHead(readSettings(root).repo.name, branch, root),
  whoami = () => vcRun(["loadtest-stand", "whoami", "--json"], { cwd: root, timeoutMs: 300_000 }),
  launchSmoke = () => launch({ profile: "smoke", on: "sprint", scriptSmoke: true, debug: true }, root),
  poll = (runId) => pollOnce(runId, root),
  register = (runId) => registerRun(runId, readState(root).runs[runId], root),
}) {
  const sc = readState(root).script;
  if (!sc || !sc.branch || !sc.sha) throw new Stop("no pushed sprint branch — run triage and fix first", 2);
  // `--again`: a new attempt at the same head although one passed (0.5.3 — e.g. a pass that a person found hollow);
  // the earlier pass is kept in the journal, marked superseded, and the official run waits for the new verdict.
  if (sc.phase === "passed" && again) {
    updateState((s) => { s.script.phase = "smoking"; const was = s.script.supersededPass; s.script.supersededPass = [...(Array.isArray(was) ? was : was ? [was] : []), { sha: s.script.passedSha, at: s.script.passedAt }]; delete s.script.passedSha; delete s.script.passedAt; }, root);
    journal(root, sc.sprint, (dj) => { if (dj.smokes.passedSha) { dj.smokes.superseded = [...(dj.smokes.superseded || []), dj.smokes.passedSha]; delete dj.smokes.passedSha; } dj.outcome = "following"; });
    return runSmoke({ root, once, again: false, model, sleep, headOf, whoami, launchSmoke, poll, register });
  }
  if (sc.phase === "passed") return { status: "passed", branch: sc.branch, passedSha: sc.passedSha, next: "smoke --again for a new attempt at this head" };
  if (["blocked-product", "blocked-smoke"].includes(sc.phase)) return { status: sc.phase, branch: sc.branch, reasons: sc.blocked || [] };
  const attempts = sc.attempts || [];
  let current = attempts.find((a) => a.status === "running");
  // The head decides whether a running attempt is still this script's, and gates a new one. A failed lookup while an
  // attempt runs does not stop the poll (the run's own head_sha check in pollOnce still discards a moved branch).
  let head = null;
  try { head = headOf(sc.branch); } catch (e) { if (!current) throw e; }
  // An attempt running at another sha than the head is not this script's smoke: discarded, never reused (0.4.4 took
  // a run of 02f77b0 while the head was c6df7b9).
  if (current && head && current.sha && current.sha !== head) {
    const reason = `the attempt ran at ${String(current.sha).slice(0, 10)}, the branch head is ${String(head).slice(0, 10)}`;
    updateState((s) => { const a = s.script.attempts.find((x) => x.runId === current.runId); if (a) Object.assign(a, { status: "discarded", reason, endedAt: new Date().toISOString() }); }, root);
    journal(root, sc.sprint, (d) => { const a = d.smokes.attempts.find((x) => x.runId === current.runId); if (a) Object.assign(a, { discarded: true, reasons: [reason] }); });
    current = null;
  }
  if (!current) {
    if (attempts.filter((a) => a.status === "failed").length >= MAX_ATTEMPTS) throw new Stop(`${MAX_ATTEMPTS} smokes failed already`, 3);
    if (!dryRunPassed(sc, head)) return { status: "refused", reasons: [`dry-run has not passed at the branch head ${String(head || "?").slice(0, 10)}${sc.dryRun ? ` (last: ${sc.dryRun.pass ? "passed" : "failed"} at ${String(sc.dryRun.sha).slice(0, 10)}${sc.dryRun.dirty ? ", uncommitted changes" : ""})` : ""} — run script-check.mjs dry-run first`] };
    const r = await launchSmoke();
    if (r.status === "refused") return { status: "refused", reasons: r.reasons };
    const now = readState(root).script.attempts || [];
    current = { n: now.filter((a) => a.status !== "discarded" && a.status !== "blocked-secret").length + 1, runId: r.runId, sha: r.sha, status: "running", startedAt: new Date().toISOString(), url: r.url };
    updateState((s) => { s.script.attempts = [...(s.script.attempts || []), current]; s.script.phase = "smoking"; }, root);
    journal(root, sc.sprint, (d) => { d.smokes.attempts.push({ n: current.n, runId: current.runId, sha: current.sha }); });
  }
  for (;;) {
    const p = poll(current.runId);
    if (p.status === "discarded") {
      // The branch moved under the run: it does not count (state and journal both say so); the next step dispatches
      // at the new head.
      updateState((s) => { const a = s.script.attempts.find((x) => x.runId === current.runId); if (a) Object.assign(a, { status: "discarded", reason: p.reason, endedAt: new Date().toISOString() }); }, root);
      journal(root, sc.sprint, (d) => { const a = d.smokes.attempts.find((x) => x.runId === current.runId); if (a) Object.assign(a, { discarded: true, reasons: [p.reason] }); });
      return { status: "discarded", runId: current.runId, reason: p.reason, next: "smoke again" };
    }
    if (p.status === "completed") break;
    if (once) return { status: "running", attempt: current.n, runId: current.runId, githubStatus: p.githubStatus || p.status };
    await sleep(POLL_MS);
  }
  const reg = await register(current.runId);
  const run = readJson(join(reg.dir, "run.json"));
  const summary = readJson(join(reg.dir, "summary.json"));
  let log = "";
  try { log = (await import("node:fs")).readFileSync(join(reg.dir, "log.txt"), "utf8"); } catch { log = ""; }
  const d = readDecisions(harness.loadTests(root), sc.sprint);
  const findingOps = ((d && d.entries) || []).filter((e) => e.bin === "finding" && e.op).map((e) => e.op);
  const verdict = judgeSmoke({ run, summary, log, model, changedOps: sc.changedOps || [], findingOps });
  if (!verdict.pass && tokensRefused({ summary, log })) {
    const pool = poolOfWhoami(whoami().stdout);
    if (pool && pool.ok) {
      const repo = readSettings(root).repo.name;
      const reason = "every Token failed with invalid_grant in CI while the pool account signs in with the stored password — the repository secret LOADTEST_ACCOUNT_PASSWORD is wrong";
      updateState((s) => {
        const a = s.script.attempts.find((x) => x.runId === current.runId);
        Object.assign(a, { status: "blocked-secret", reasons: [reason], endedAt: new Date().toISOString() });
        s.script.phase = "blocked-secret";
      }, root);
      journal(root, sc.sprint, (dj) => { const a = dj.smokes.attempts.find((x) => x.runId === current.runId); if (a) Object.assign(a, { blockedSecret: true, reasons: [reason] }); });
      return { status: "blocked-secret", attempt: current.n, runId: current.runId, counted: false, reasons: [reason], operator: `gh secret set LOADTEST_ACCOUNT_PASSWORD -R ${repo}`, next: "the operator stores the pool password as the repository secret (the plugin never sees it), then smoke again" };
    }
  }
  const failedBefore = (sc.attempts || []).filter((a) => a.status === "failed").length;
  const phase = verdict.pass ? "passed" : verdict.blockedProduct ? "blocked-product" : failedBefore + 1 >= MAX_ATTEMPTS ? "blocked-smoke" : "smoking";
  updateState((s) => {
    const a = s.script.attempts.find((x) => x.runId === current.runId);
    Object.assign(a, { status: verdict.pass ? "passed" : "failed", reasons: verdict.reasons, errors: verdict.errors, journeys: verdict.journeys, endedAt: new Date().toISOString() });
    s.script.phase = phase;
    if (verdict.pass) Object.assign(s.script, { passedSha: current.sha, passedAt: new Date().toISOString() });
    if (phase.startsWith("blocked")) s.script.blocked = verdict.reasons;
  }, root);
  journal(root, sc.sprint, (dj) => {
    const a = dj.smokes.attempts.find((x) => x.runId === current.runId);
    if (a) Object.assign(a, { pass: verdict.pass, reasons: verdict.reasons, errors: verdict.errors, signatures: verdict.signatures, journeys: verdict.journeys, esIndex: (run && run.esIndex) || null });
    dj.outcome = verdict.pass ? "ready-for-run" : phase.startsWith("blocked") ? phase : dj.outcome;
    if (verdict.pass) {
      dj.smokes.passedSha = current.sha;
      // A followed change nobody wired before the run is journaled as such (D-019).
      for (const e of dj.entries || []) if (e.bin === "follow" && e.applied === null) { e.applied = false; e.change = { reason: "not wired before the run" }; }
    }
  });
  return { status: phase, attempt: current.n, runId: current.runId, sha: current.sha, pass: verdict.pass, reasons: verdict.reasons, errors: verdict.errors, journeys: verdict.journeys, runFolder: reg.dir };
}
