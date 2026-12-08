// scripts/script-check/debug-gate.mjs — the debug run that gates the script PR (spec §4.1 step 6, §3, §11a item 5).
//
// A state machine persisted in .vc-loadtest/state.json under `script` (core.updateState), so a dropped session
// resumes where it stopped and a CI run already going is waited for again, never re-dispatched:
//
//   fixed ─► attempt n (n ≤ 3):  schema-validate the changed documents (schema.mjs)
//                                 → dispatch a smoke on the fix branch AT the pushed sha:
//                                   loadtest-dispatch run --profile smoke --ref <branch> --sha <sha> --dump-requests --run-id <id>
//                                 → find the run by its run-name `loadtest <id>` (gh run list); a run whose
//                                   head_sha ≠ the checked sha is DISCARDED (spec §3): it does not count toward
//                                   the three, and the next attempt dispatches at the branch's current head
//                                 → poll `gh run view <id> --json status,conclusion,headSha,url` every 5 min
//                                   (`--once`: one poll, then return)
//                                 → download the artifact (run.json, summary.json) and the job log
//                                 → judge (judgeDebugRun) ─► PASS ─► PR body ─► gh pr create ─► waiting-for-pr
//                                                                    (a failed PR step is retried, never a failed attempt)
//                                                         └► FAIL ─► debugging (the agent fixes the branch:
//                                                                     fix --commit-only, then gate again)
//                                                                     after the 3rd failure ─► handoff
//   waiting-for-pr ─► --resume: gh pr view N --json state,mergedAt,mergeCommit
//                               MERGED ─► merged (the chain goes on with /loadtest-stand)
//                               CLOSED ─► pr-closed (a person decides whether to run on the old script)
//
// PASS (spec §4.1 step 6.4): every group finished its pass, no error of the "product" or "script" class, and
// every changed operation was called and returned data without GraphQL errors. Environment-data (and network)
// errors do not fail it: the stand is fixed later, right before the sprint run.
//
// Error classes. The full table is knowledge/error-classes.json (VCST-6061's, shared with /loadtest-report): when
// it exists at run time and its shape is recognised, it is used. Otherwise this module's MINIMAL fallback, in
// this order: "script" — GRAPHQL_VALIDATION_FAILED / GRAPHQL_PARSE_FAILED or a validation message (Cannot query
// field, Unknown type/argument, a variable of the wrong type, a syntax error); "environment-data" — stock and
// availability codes (…QTY…, …STOCK…, …INVENTORY…, …UNAVAILABLE…, PRODUCT_FFC_QTY) or such GraphQL / validation
// messages (never the raw response body: a 503 "Service Unavailable" page is not environment data), and a failed
// sign-in (Token 400/401); "network" — status 0, a transport error, 502, 504; "product" — any other 5xx or GraphQL
// error; an unknown signature counts as "product" with classDetermined: false (spec §7.4a).
//
// "Every group finished its pass": the group's last dumped call is its OWN last dumpable request class in its
// requestMap (model.json; Token and Logout never dump — NON_DUMPING), k6 logged no exception for its scenario and
// no interrupted iteration, and the summary's iteration count reaches groups × 1 × 1. run.json's
// k6.thresholdsBreached / a non-zero k6.exitCode fail it too. The smoke profile must be 1 VU × 1 iteration per
// group (calls are paired by per-VU order) — otherwise nothing is dispatched (assertSmokeProfile).
//
// Everything that touches the world is injected (deps: vcRun, git, introspection, now, sleep, files), so the
// reference cases run the real machine on fixtures with fakes. The bridge's `gh pr merge` is never attempted.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { harness, harnessBaseRef, newRunId, outputRoot, pluginRoot, readJson, readState, Stop, updateState, vcRun } from "../lib/core.mjs";
import { checkBranchDiff } from "../lib/branch-rules.mjs";
import { parseDumpLog, parseErrorLines } from "./dump.mjs";
import { opsOfFiles } from "./fix.mjs";
import { fetchIntrospection, validateDocuments } from "./schema.mjs";

export const MAX_ATTEMPTS = 3;
export const POLL_MS = 5 * 60 * 1000;
/** Give up waiting for one run after this long (a smoke has a 20-minute job timeout). */
export const RUN_WAIT_MS = 90 * 60 * 1000;
/** A dispatched run that never shows up in `gh run list` within this long fails the attempt. */
export const FIND_WAIT_MS = 15 * 60 * 1000;
/** Discarded runs (the branch moved under them) tolerated per check before a person looks. */
export const MAX_DISCARDS = 2;
export const SCRIPT_TREE_PATHS = Object.freeze(["K6_Platform/load-tests/graphql", "K6_Platform/load-tests/requests"]);

// ── error classes ──

export const FALLBACK_CLASSES = Object.freeze({
  source: "fallback",
  rules: [
    { class: "script", codes: [/^GRAPHQL_(VALIDATION|PARSE)_FAILED$/], message: /Cannot query field|Unknown (type|argument|fragment|directive)|Variable "\$[^"]+" (of required type|got invalid value|of type .* used in position)|is never used|is not defined|Syntax Error|must have a selection of subfields|argument "[^"]+" of type "[^"]+" is required/i },
    { class: "environment-data", codes: [/QTY|STOCK|INVENTORY|UNAVAILABLE|NOT_AVAILABLE|FFC/i], message: /out of stock|not enough|insufficient|unavailable|not available/i },
    { class: "environment-data", ops: /^Token$/, status: [400, 401] },
    { class: "network", status: [0, 502, 504], transport: true },
    { class: "product", status: (s) => s >= 500 },
  ],
});

const toRe = (v) => {
  if (v instanceof RegExp) return v;
  const m = /^\/(.*)\/([a-z]*)$/.exec(String(v));
  return m ? new RegExp(m[1], m[2]) : new RegExp(`^${String(v).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`);
};

/** knowledge/error-classes.json when it exists and is recognisable, else the fallback (with the reason). */
export function loadErrorClasses(path = join(pluginRoot(), "knowledge", "error-classes.json"), exists = existsSync, read = (p) => readFileSync(p, "utf8")) {
  if (!exists(path)) return { ...FALLBACK_CLASSES, note: "knowledge/error-classes.json not found — the debug gate's minimal fallback rules were used" };
  try {
    const json = JSON.parse(read(path));
    const raw = Array.isArray(json) ? json : json.rules || json.signatures || json.classes;
    if (!Array.isArray(raw) || !raw.length) throw new Error("no rules array");
    const rules = raw.map((r) => {
      if (!r || typeof r.class !== "string") throw new Error("a rule without a class");
      const codes = [].concat(r.codes || r.code || []).map(toRe);
      const msg = r.messagePattern || r.pattern || r.message;
      const st = [].concat(r.statuses || r.status || []).map(Number);
      const ops = r.ops || r.op;
      return { class: r.class, ...(codes.length && { codes }), ...(msg && { message: toRe(msg) }), ...(st.length && { status: st }), ...(ops && { ops: Array.isArray(ops) ? new RegExp(`^(${ops.join("|")})$`) : toRe(ops) }) };
    });
    return { source: "knowledge/error-classes.json", rules };
  } catch (e) {
    return { ...FALLBACK_CLASSES, note: `knowledge/error-classes.json not recognised (${e.message}) — the debug gate's minimal fallback rules were used` };
  }
}

/** One LOADTEST_ERROR line → { class, classDetermined, signature }. */
export function classifyError(line, classes = FALLBACK_CLASSES) {
  // Message rules test only the GraphQL / validation messages — never the raw response body (a 503 page saying
  // "Service Unavailable" is not environment data). A non-200 line carries none of its own; its body's GraphQL
  // `errors[]` (message, extensions.code) are read when the body is JSON, and nothing else of it.
  const fromBody = graphqlErrorsOf(line.body);
  const codes = [...(line.codes || []), ...(line.codes && line.codes.length ? [] : fromBody.codes)].map(String);
  const messages = [...(line.messages || []), ...(line.messages && line.messages.length ? [] : fromBody.messages)].map(String);
  const text = messages.join("\n");
  const status = Number(line.status ?? -1);
  for (const r of classes.rules) {
    const conds = [];
    if (r.codes) conds.push(codes.some((c) => r.codes.some((re) => re.test(c))) || (r.message ? r.message.test(text) : false));
    else if (r.message) conds.push(r.message.test(text));
    if (r.ops) conds.push(r.ops.test(String(line.op || "")));
    if (r.status) conds.push(typeof r.status === "function" ? r.status(status) : r.status.includes(status) || (r.transport && !!line.transportError));
    if (conds.length && conds.every(Boolean)) return { class: r.class, classDetermined: true, signature: signatureOf(line) };
  }
  return { class: "product", classDetermined: false, signature: signatureOf(line) };
}

function graphqlErrorsOf(body) {
  try {
    const b = typeof body === "string" ? JSON.parse(body) : null;
    const errs = b && Array.isArray(b.errors) ? b.errors : [];
    return { codes: errs.map((e) => e && e.extensions && e.extensions.code).filter(Boolean), messages: errs.map((e) => e && e.message).filter(Boolean) };
  } catch {
    return { codes: [], messages: [] };
  }
}

/** Operation + code, or the first message line without GUIDs, numbers and emails (spec §7.4a). */
export function signatureOf(line) {
  const code = (line.codes || [])[0];
  const msg = String((line.messages || [])[0] || line.transportError || `HTTP ${line.status}`).split("\n")[0]
    .replace(/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi, "<id>")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "<email>")
    .replace(/\d+/g, "<n>");
  return `${line.op || "?"}:${code || msg}`;
}

// ── the judge (pure) ──

const baseOp = (op) => String(op || "").replace(/_.*$/, "");

/**
 * Request classes that never print a LOADTEST_DUMP line: Token overrides request() (its body is the password) and
 * Logout posts to /revoke/token without _ParentRequest.request(). A group's pass ends at its last OTHER class.
 */
export const NON_DUMPING = Object.freeze(["Token", "Logout"]);

/** The group's own last dumpable request class, from model.json requestMap in step order. */
export function lastDumpable(def) {
  const order = (def.steps || []).flatMap((s) => (def.requestMap || {})[s] || []);
  return [...order].reverse().find((op) => !NON_DUMPING.includes(op)) || null;
}

/**
 * Groups whose iteration threw in k6, the exceptions no scenario claims, and the interrupted-iteration count. Only a
 * real k6 exception line counts — level=error with source=stacktrace, a GoError or an Uncaught error — never a
 * LOADTEST_* line (an error line about a request carries words like "exception" in its body).
 */
export function k6Failures(log) {
  const groups = new Set();
  let unattributed = 0;
  let interrupted = 0;
  for (const line of String(log || "").split(/\r?\n/)) {
    if (line.includes("LOADTEST_")) continue;
    if (/level=error/.test(line) && /source=stacktrace|GoError|Uncaught/.test(line)) {
      const m = /scenario=([\w-]+)/.exec(line) || /\bat (Group\w*) \(/.exec(line);
      if (m) groups.add(m[1]);
      else unattributed++;
    }
    const i = /(\d+) interrupted iterations?/.exec(line);
    if (i) interrupted = Math.max(interrupted, Number(i[1]));
  }
  return { groups, unattributed, interrupted };
}

/** Calls are paired by their per-VU seq, which is exact only at 1 VU × 1 iteration per group (spec §6.1 smoke). */
export function smokeProfileProblem(model) {
  const p = model && model.profiles && model.profiles.smoke;
  if (!p) return "model.json has no smoke profile";
  if (p.vusPerGroup !== 1 || p.iterations !== 1) return `model.json profiles.smoke is vusPerGroup ${p.vusPerGroup} × iterations ${p.iterations}; the script check pairs calls by their per-VU order and needs 1 × 1 (spec §6.1) — fix the profile through a reviewed PR first`;
  return null;
}
export function assertSmokeProfile(model) {
  const problem = smokeProfileProblem(model);
  if (problem) throw new Stop(problem, 3);
}

/**
 * Did the debug run pass? Pure.
 * @param {{ log: string, summary: object|null, run: object|null, model: object, changedOps: string[], classes?: object, schema?: object }} input
 */
export function judgeDebugRun({ log, summary, run, model, changedOps = [], classes = FALLBACK_CLASSES, schema = null }) {
  const reasons = [];
  if (!summary) reasons.push("no summary.json — the run was interrupted (aborted)");
  if (run && run.status === "aborted") reasons.push("run.json says aborted");
  const k6 = (run && run.k6) || {};
  if (k6.thresholdsBreached === true) reasons.push("k6 reported breached thresholds (run.json k6.thresholdsBreached)");
  if (k6.exitCode !== undefined && k6.exitCode !== null && k6.exitCode !== 0) reasons.push(`k6 exited with ${k6.exitCode} (run.json k6.exitCode)`);
  const profileProblem = smokeProfileProblem(model);
  if (profileProblem) reasons.push(profileProblem);
  const dump = parseDumpLog(log);
  const dumped = new Set(Object.values(dump.groups).flat().map((c) => c.op));
  const fails = k6Failures(log);
  if (fails.interrupted) reasons.push(`k6 reports ${fails.interrupted} interrupted iteration(s)`);
  if (fails.unattributed) reasons.push(`k6 logged ${fails.unattributed} exception(s) outside a known scenario`);
  const groups = {};
  for (const [g, def] of Object.entries((model && model.groups) || {})) {
    const expected = lastDumpable(def);
    const calls = dump.groups[g] || [];
    const last = calls.length ? calls[calls.length - 1].op : null;
    const threw = fails.groups.has(g);
    const finished = calls.length > 0 && (!expected || last === expected) && !threw;
    groups[g] = { calls: calls.length, last, expected, threw, finished };
    if (!finished) reasons.push(`${g} did not finish its pass (last call ${last || "none"}${expected ? `, expected ${expected}` : ""}${threw ? "; k6 logged an exception in its iteration" : ""})`);
  }
  const prof = model && model.profiles && model.profiles.smoke;
  const iters = summary && summary.metrics && summary.metrics.iterations && summary.metrics.iterations.values;
  if (summary && prof && iters) {
    const want = Object.keys(model.groups || {}).length * (prof.vusPerGroup || 1) * (prof.iterations || 1);
    if ((iters.count || 0) < want) reasons.push(`only ${iters.count || 0} of ${want} iterations completed`);
  }
  const errors = parseErrorLines(log).map((e) => ({ ...e, ...classifyError(e, classes) }));
  const byClass = {};
  for (const e of errors) byClass[e.class] = (byClass[e.class] || 0) + 1;
  const blocking = errors.filter((e) => e.class === "product" || e.class === "script");
  if (blocking.length) {
    const sigs = [...new Set(blocking.map((e) => `${e.class}: ${e.signature}`))];
    reasons.push(`${blocking.length} product/script error(s): ${sigs.slice(0, 5).join("; ")}${sigs.length > 5 ? " …" : ""}`);
  }
  const allOps = [...new Set([...changedOps, ...dumped])];
  const schemaOf = (op) => {
    if (!schema) return "—";
    if (schema.skipped) return "skipped";
    const d = (schema.documents || []).find((x) => x.op === baseOp(op) || x.op === op);
    return d ? (d.valid ? "valid" : `invalid: ${d.errors[0]}`) : "—";
  };
  const durOf = (op) => {
    const m = summary && summary.metrics && Object.entries(summary.metrics).find(([k]) => k.startsWith(`http_req_duration{`) && k.includes(`name:${op},`));
    return m ? m[1].values : null;
  };
  // LOADTEST_RESP present ⇒ each call's answer is known (status, bytes, errors, data); an older harness has none and
  // the error lines alone decide.
  const withResp = dump.respLines > 0;
  const operations = allOps.map((op) => {
    const callList = Object.values(dump.groups).flat().filter((c) => c.op === op || (changedOps.includes(op) && c.operationName === op));
    const calls = callList.length;
    const errs = errors.filter((e) => e.op === op || (changedOps.includes(op) && baseOp(e.op) === op));
    const resps = callList.map((c) => c.resp).filter(Boolean);
    const bad = resps.filter((r) => r.status !== 200 || r.hasErrors || !r.hasData);
    const d = durOf(op);
    return {
      op, changed: changedOps.includes(op), calls, errors: errs.length,
      errorClasses: [...new Set(errs.map((e) => e.class))],
      answered: resps.length, badAnswers: bad.length,
      status: !calls ? "not called" : errs.length ? `error (${[...new Set(errs.map((e) => `${e.status} ${e.class}`))].join(", ")})` : bad.length ? `no data (${bad.map((r) => `${r.status}${r.hasErrors ? " errors" : ""}`).join(", ")})` : "200, data",
      responseSize: resps.length ? Math.max(...resps.map((r) => r.bytes)) : null,
      p95ms: d && d["p(95)"] !== undefined ? Math.round(d["p(95)"]) : null,
      schema: schemaOf(op),
    };
  }).sort((a, b) => Number(b.changed) - Number(a.changed) || a.op.localeCompare(b.op));
  for (const o of operations.filter((x) => x.changed)) {
    if (!o.calls) reasons.push(`changed operation ${o.op} was never called`);
    else if (o.errors) reasons.push(`changed operation ${o.op} returned ${o.errors} error(s) (${o.errorClasses.join(", ")})`);
    else if (withResp && o.answered < o.calls) reasons.push(`changed operation ${o.op}: ${o.calls - o.answered} call(s) without a LOADTEST_RESP answer`);
    else if (o.badAnswers) reasons.push(`changed operation ${o.op}: ${o.badAnswers} answer(s) without data or with GraphQL errors`);
  }
  return { pass: reasons.length === 0, reasons, groups, errors: { total: errors.length, byClass }, operations, classesSource: classes.source, classesNote: classes.note || null };
}

// ── texts ──

const fmtBytes = (b) => (b === null || b === undefined ? "n/a¹" : b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} kB`);

export function buildPrBody({ sprint, branch, sha, attempt, judge, schema, notApplied = [], notes = [] }) {
  const changed = judge.operations.filter((o) => o.changed);
  const rows = judge.operations.map((o) => `| ${o.changed ? `**${o.op}**` : o.op} | ${o.changed ? "yes" : ""} | ${o.calls} | ${o.status} | ${o.errors} | ${fmtBytes(o.responseSize)} | ${o.schema} |`);
  const schemaLine = !schema ? "not run" : schema.skipped ? `skipped — ${schema.note}` : schema.valid ? `all ${schema.documents.length} changed document(s) valid against the stand's introspection${schema.documents.some((d) => d.deprecated.length) ? " (deprecations: " + schema.documents.flatMap((d) => d.deprecated).join("; ") + ")" : ""}` : `INVALID: ${schema.documents.filter((d) => !d.valid).map((d) => `${d.op}: ${d.errors.join("; ")}`).join(" | ")}`;
  return [
    `## loadtest-script ${sprint}: the script brought up to date with the storefront`,
    "",
    `The browser walk of the VU groups found mechanical differences between the script and what the storefront sends; this branch fixes them. Changed operations: ${changed.map((o) => `\`${o.op}\``).join(", ") || "none"}.`,
    "",
    "### Debug run (smoke on this branch, before review)",
    "",
    `- CI run: ${attempt.url || "(no link)"} — attempt ${attempt.n} of ${MAX_ATTEMPTS}, run id \`${attempt.runId}\``,
    `- Branch \`${branch}\` at \`${sha}\` (the run's head_sha matched the checked sha)`,
    `- Result: PASS — every group finished its pass; no product or script error; every changed operation returned data without GraphQL errors`,
    `- Errors by class: ${Object.entries(judge.errors.byClass).map(([k, v]) => `${k} ${v}`).join(", ") || "none"} (environment-data errors do not block: the stand is prepared right before the sprint run)`,
    `- Error classes from: ${judge.classesSource}${judge.classesNote ? ` (${judge.classesNote})` : ""}`,
    `- Schema validation: ${schemaLine}`,
    "",
    "| Operation | Changed | Calls | Status | Errors | Response size | Schema |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    ...(judge.operations.some((o) => o.responseSize === null) ? ["¹ No LOADTEST_RESP answer in the smoke log for this operation (an older harness, or not called)."] : []),
    ...(notApplied.length ? ["", "### Not changed here — needs a person", "", ...notApplied.map((n) => `- \`${n.op}\` (${n.kind}): ${n.reason}`)] : []),
    ...(notes.length ? ["", "### Notes from the comparison (not changed)", "", ...notes.map((n) => `- ${n}`)] : []),
    "",
    "The sprint's official run waits for this PR's merge and runs from `main` (spec §3).",
    "",
    "Opened by `/loadtest-script` (vc-loadtest).",
    "",
  ].join("\n");
}

export function buildHandoff({ sprint, branch, attempts, notApplied = [] }) {
  const last = attempts[attempts.length - 1] || {};
  return [
    `# loadtest-script ${sprint}: the debug run did not pass — handed to a person`,
    "",
    `No PR was opened. The fix is on branch \`${branch}\` (last pushed sha \`${last.sha || "?"}\`).`,
    `Last debug run: ${last.url || "(none)"} (run id \`${last.runId || "-"}\`).`,
    "",
    "## What was tried",
    "",
    ...attempts.map((a) => `- attempt ${a.n} at \`${a.sha}\`: ${a.result}${a.url ? ` — ${a.url}` : ""}\n${(a.reasons || []).map((r) => `  - ${r}`).join("\n")}`),
    ...(notApplied.length ? ["", "## Left for a person by the fix", "", ...notApplied.map((n) => `- \`${n.op}\` (${n.kind}): ${n.reason}`)] : []),
    "",
    "## Next",
    "",
    "Fix the branch by hand (only K6_Platform/load-tests/graphql/ and requests/), then open the PR yourself, or decide to run the sprint on the current script.",
    "",
  ].join("\n");
}

/**
 * Pure: may an official run start? The graphql/ and requests/ trees of main's head must equal those of the
 * merged PR's merge commit (spec §3: the plugin refuses a run whose graphql/ and requests/ differ from what was
 * merged). Inputs: `git ls-tree -r <commit> -- <SCRIPT_TREE_PATHS>` output for each.
 * @returns {null | string}  null when they match, else the refusal
 */
export function checkMainMatchesMerge(mergedLsTree, mainLsTree) {
  const parse = (t) => new Map(String(t || "").split("\n").filter(Boolean).map((l) => {
    const m = /^\d+\s+\w+\s+([0-9a-f]+)\t(.+)$/.exec(l);
    return m ? [m[2], m[1]] : [l, l];
  }));
  const a = parse(mergedLsTree);
  const b = parse(mainLsTree);
  const diff = [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort();
  return diff.length ? `main's script differs from the merged PR in ${diff.slice(0, 10).join(", ")}${diff.length > 10 ? ` and ${diff.length - 10} more` : ""} — re-run /loadtest-script before an official run (spec §3)` : null;
}
export const lsTreeArgs = (commit) => ["ls-tree", "-r", commit, "--", ...SCRIPT_TREE_PATHS];

// ── the machine ──

export function defaultGateDeps(root = outputRoot()) {
  const model = () => readJson(harness.model(root));
  return {
    root,
    vcRun: (args) => vcRun(args, { cwd: root }),
    git: (args) => {
      const r = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
      return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
    },
    model,
    introspection: async () => fetchIntrospection(((model() || {}).environment || {}).storefrontUrl),
    classes: () => loadErrorClasses(),
    now: () => new Date(),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    readFile: (p) => (existsSync(p) ? readFileSync(p, "utf8") : null),
    writeFile: (p, t) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, t); },
    log: (m) => process.stderr.write(`${m}\n`),
  };
}

function bridgeJson(deps, args, what) {
  const r = deps.vcRun(args);
  let parsed = null;
  try { parsed = r.stdout.trim() ? JSON.parse(r.stdout.trim()) : null; } catch { parsed = null; }
  if (r.code !== 0) throw new Stop(`${what} failed (exit ${r.code}): ${(parsed && parsed.error) || (r.stderr || "").trim().split("\n").pop() || "no output"}`, r.code === 3 || r.code === 64 ? 3 : 1);
  return parsed;
}

const runDir = (deps, runId) => join(deps.root, "test-results", runId);
const readJsonText = (t) => { try { return t ? JSON.parse(t) : null; } catch { return null; } };

/** Dispatch a smoke at (ref, sha). Returns the record the follower advances. */
export function dispatchSmoke(deps, { ref, sha }) {
  const runId = newRunId("smoke", deps.now());
  const res = bridgeJson(deps, ["loadtest-dispatch", "run", "--profile", "smoke", "--ref", ref, "--sha", sha, "--dump-requests", "--run-id", runId], "loadtest-dispatch run");
  return { runId, ref, sha, repo: res && res.repo, dispatchedAt: deps.now().toISOString() };
}

/**
 * One step of following a dispatched run: find it, poll it, and when it completed download its artifact and log.
 * Returns the updated record; `rec.done` once there is nothing more to wait for, `rec.discarded` on a sha mismatch.
 */
export function followRun(deps, rec) {
  const r = { ...rec };
  const age = deps.now() - new Date(r.dispatchedAt);
  if (!r.ghRunId) {
    // `main` is dispatched on the pinned base in test mode (D-009): the run shows up under that branch.
    const branch = r.ref === "main" ? harnessBaseRef(deps.root) : r.ref;
    const list = bridgeJson(deps, ["gh", "run", "list", "-R", r.repo, "--branch", branch, "--event", "workflow_dispatch", "--limit", "30", "--json", "databaseId,displayTitle,headSha,status,conclusion,url"], "gh run list") || [];
    const hit = list.find((x) => x.displayTitle === `loadtest ${r.runId}`);
    if (!hit) {
      if (age > FIND_WAIT_MS) return { ...r, done: true, notFound: true };
      return { ...r, status: "queued" };
    }
    r.ghRunId = hit.databaseId;
    r.url = hit.url;
  }
  const view = bridgeJson(deps, ["gh", "run", "view", String(r.ghRunId), "-R", r.repo, "--json", "status,conclusion,headSha,url"], "gh run view") || {};
  r.status = view.status;
  r.conclusion = view.conclusion || null;
  r.url = view.url || r.url;
  if (view.headSha && view.headSha !== r.sha) return { ...r, done: true, discarded: true, headSha: view.headSha };
  if (view.status !== "completed") {
    if (age > RUN_WAIT_MS) throw new Stop(`run ${r.ghRunId} is still ${view.status} after ${Math.round(age / 60000)} min — check it in GitHub, then run the step again (it resumes from the state)`);
    return r;
  }
  const dir = `test-results/${r.runId}`;
  const dl = deps.vcRun(["gh", "run", "download", String(r.ghRunId), "-R", r.repo, "-n", `loadtest-${r.runId}`, "-D", dir]);
  r.artifact = dl.code === 0;
  const log = deps.vcRun(["gh", "run", "view", String(r.ghRunId), "-R", r.repo, "--log"]);
  deps.writeFile(join(runDir(deps, r.runId), "log.txt"), log.stdout || "");
  r.log = `${dir}/log.txt`;
  r.done = true;
  return r;
}

const scriptOf = (deps) => (readState(deps.root).script || null);
const saveScript = (deps, mutate) => updateState((s) => { s.script = s.script || {}; mutate(s.script); }, deps.root).script;

/** The changed documents AT the checked sha (git show), else from the working tree; by base operation. */
function changedDocs(deps, changedOps, sha) {
  const docs = {};
  for (const op of changedOps || []) {
    const rel = `K6_Platform/load-tests/graphql/${baseOp(op)}.graphql`;
    const shown = sha ? deps.git(["show", `${sha}:${rel}`]) : { code: 1 };
    const t = shown.code === 0 ? shown.stdout : deps.readFile(join(harness.loadTests(deps.root), "graphql", `${baseOp(op)}.graphql`));
    if (t !== null && t !== undefined) docs[baseOp(op)] = t;
  }
  return docs;
}

/**
 * After a discard the branch moved: fetch it, and recompute what it changes since its merge-base with origin/main at
 * the new head — changedOps for the judge and the schema check, the branch rules for safety. A failure is a stop.
 */
export function recomputeAt(deps, branch, head) {
  const f = deps.vcRun(["git-gh", "fetch", "origin", branch]);
  if (f.code !== 0) throw new Stop(`the branch moved to ${head}, and git-gh fetch origin ${branch} failed — fetch it and run gate again`);
  const fb = deps.vcRun(["git-gh", "fetch", "origin", harnessBaseRef(deps.root)]);
  const base = fb.code === 0 ? deps.git(["merge-base", "FETCH_HEAD", head]) : fb;
  const diff = base.code === 0 ? deps.git(["diff", "--name-only", base.stdout.trim(), head]) : base;
  if (diff.code !== 0) throw new Stop(`the branch moved to ${head} and its diff could not be read (${(diff.stderr || "").trim()}) — ask a person whether to go on`, 3);
  const names = diff.stdout.split("\n").filter(Boolean);
  const refusal = checkBranchDiff(names);
  if (refusal) throw new Stop(`the branch moved to ${head}: ${refusal}`, 3);
  return opsOfFiles(names);
}

const counted = (attempts) => (attempts || []).filter((a) => a.result !== "discarded");

/** The branch's current head on origin (git-gh ls-remote), or null. */
function remoteHead(deps, branch) {
  const r = deps.vcRun(["git-gh", "ls-remote", "origin", `refs/heads/${branch}`]);
  const m = r.code === 0 && /^([0-9a-f]{40})\s/m.exec(r.stdout || "");
  return m ? m[1] : null;
}

async function startAttempt(deps, s) {
  assertSmokeProfile(deps.model());
  const n = counted(s.attempts).length + 1;
  const schema = validateDocuments(await deps.introspection(), changedDocs(deps, s.changedOps, s.sha));
  if (!schema.skipped && !schema.valid) {
    return { n, sha: s.sha, result: "fail", reasons: schema.documents.filter((d) => !d.valid).map((d) => `schema: ${d.op}: ${d.errors.join("; ")}`), schema, at: deps.now().toISOString() };
  }
  return { n, ...dispatchSmoke(deps, { ref: s.branch, sha: s.sha }), schema };
}

function judgeAttempt(deps, s, att) {
  if (att.notFound) return { result: "fail", reasons: [`the dispatched run "loadtest ${att.runId}" never appeared in gh run list`] };
  if (att.discarded) return { result: "discarded", reasons: [`discarded: the run's head_sha ${att.headSha} is not the checked ${att.sha} (spec §3)`] };
  const dir = runDir(deps, att.runId);
  const judge = judgeDebugRun({
    log: deps.readFile(join(dir, "log.txt")) || "",
    summary: readJsonText(deps.readFile(join(dir, "summary.json"))),
    run: readJsonText(deps.readFile(join(dir, "run.json"))),
    model: deps.model(),
    changedOps: s.changedOps || [],
    classes: deps.classes(),
    schema: att.schema,
  });
  return { result: judge.pass ? "pass" : "fail", reasons: judge.reasons, judge };
}

function openPr(deps, s, att) {
  const body = buildPrBody({ sprint: s.sprint, branch: s.branch, sha: att.sha, attempt: att, judge: att.judge, schema: att.schema, notApplied: s.notApplied || [], notes: s.compareNotes || [] });
  const bodyRel = `test-results/${att.runId}/pr.md`;
  deps.writeFile(join(deps.root, bodyRel), body);
  const existing = bridgeJson(deps, ["gh", "pr", "list", "-R", att.repo, "--head", s.branch, "--state", "open", "--json", "number,url"], "gh pr list") || [];
  if (existing.length) return { number: existing[0].number, url: existing[0].url, body: bodyRel, reused: true };
  const title = `loadtest-script ${s.sprint}: ${(s.changedOps || []).length} operation(s) brought up to date (debug run passed)`;
  const r = deps.vcRun(["gh", "pr", "create", "-R", att.repo, "--head", s.branch, "--base", harnessBaseRef(deps.root), "--title", title, "--body-file", bodyRel]);
  if (r.code !== 0) throw new Stop(`gh pr create failed: ${(r.stderr || "").trim().split("\n").pop()}`);
  const url = (r.stdout.match(/https:\/\/\S+\/pull\/\d+/) || [""])[0];
  const number = Number((url.match(/\/pull\/(\d+)/) || [])[1]);
  if (!number) throw new Stop(`gh pr create printed no PR link: ${r.stdout.trim().slice(0, 200)}`);
  return { number, url, body: bodyRel };
}

function handoff(deps, s) {
  const rel = `test-results/${s.checkId || `script-${s.sprint}`}/handoff.md`;
  deps.writeFile(join(deps.root, rel), buildHandoff({ sprint: s.sprint, branch: s.branch, attempts: s.attempts, notApplied: s.notApplied || [] }));
  return saveScript(deps, (x) => { x.phase = "handoff"; x.handoff = rel; });
}

const summaryOf = (s, extra = {}) => ({ phase: s.phase, branch: s.branch, sha: s.sha, attempts: (s.attempts || []).map((a) => ({ n: a.n, sha: a.sha, runId: a.runId, url: a.url, result: a.result || "running", reasons: a.reasons })), pr: s.pr || null, handoff: s.handoff || null, ...extra });

/** --resume: where does the PR stand? */
export function resumePr(deps) {
  const s = scriptOf(deps);
  if (!s || !s.pr) throw new Stop("no script PR is recorded in .vc-loadtest/state.json — nothing to resume", 2);
  const v = bridgeJson(deps, ["gh", "pr", "view", String(s.pr.number), "-R", s.pr.repo, "--json", "state,mergedAt,mergeCommit"], "gh pr view") || {};
  if (v.state === "MERGED") {
    const x = saveScript(deps, (y) => { y.phase = "merged"; y.mergedAt = v.mergedAt; y.mergeCommit = v.mergeCommit && v.mergeCommit.oid; });
    return { status: "merged", next: "/loadtest-stand", mergeCommit: x.mergeCommit, prNumber: s.pr.number, message: `PR #${s.pr.number} is merged — the chain goes on from main`, afterMerge: ["git checkout main", 'node "$VC_RUN" git-gh fetch origin main', "git merge --ff-only origin/main"], ...summaryOf(x) };
  }
  if (v.state === "CLOSED") {
    const x = saveScript(deps, (y) => { y.phase = "pr-closed"; });
    return { status: "ask-a-person", message: `PR #${s.pr.number} was closed without a merge — ask the person whether to run the sprint on the current script`, ...summaryOf(x) };
  }
  return { status: "waiting-for-pr", message: `waiting for PR #${s.pr.number} (${s.pr.url}) to be merged`, ...summaryOf(s) };
}

/** A passed attempt → its PR (created, or the open one reused) → waiting-for-pr. Retried when the PR step failed. */
function finishPass(deps, s, att) {
  // A non-mechanical change opens a PR only after a person said yes (fix --person-approved / gate --person-approved).
  if (s.change && s.change.change === "needs-a-person" && !s.personApproved) {
    throw new Stop("the comparison has needs-a-person differences and no person approved opening the PR — ask them, then run gate --person-approved", 3);
  }
  const pr = openPr(deps, s, att);
  const x = saveScript(deps, (y) => { y.phase = "waiting-for-pr"; y.pr = { ...pr, repo: att.repo }; y.waitingFor = `PR #${pr.number}`; });
  return { status: "waiting-for-pr", message: `debug run passed; PR #${pr.number} opened (${pr.url}) — the chain waits for its merge`, ...summaryOf(x) };
}

/**
 * `gate`: advance the debug-gate machine as far as it can go. `once` = at most one poll of a running run.
 * A discarded attempt (head_sha ≠ the checked sha) does not count toward the three: the next one dispatches at the
 * branch's current head (at most MAX_DISCARDS times per check). A passed attempt whose PR step failed retries the PR.
 */
export async function runGate({ resume = false, once = false, personApproved = false, deps = defaultGateDeps() } = {}) {
  if (resume) return resumePr(deps);
  if (personApproved) saveScript(deps, (x) => { x.personApproved = true; x.personApprovedAt = deps.now().toISOString(); });
  for (;;) {
    let s = scriptOf(deps);
    if (!s || !s.branch || !s.sha) throw new Stop("no fix branch is recorded — run `script-check.mjs fix` first", 2);
    if (s.phase === "waiting-for-pr") return { status: "waiting-for-pr", message: `waiting for PR #${s.pr.number} — run gate --resume after the review`, ...summaryOf(s) };
    if (["handoff", "merged", "pr-closed"].includes(s.phase)) return { status: s.phase, ...summaryOf(s) };
    const attempts = s.attempts || [];
    let att = attempts[attempts.length - 1];
    if (att && att.result === "pass" && !s.pr) return finishPass(deps, s, att);
    if (!att || att.result) {
      if (counted(attempts).length >= MAX_ATTEMPTS) return { status: "handoff", ...summaryOf(handoff(deps, s)) };
      if (att && att.result === "discarded") {
        if (attempts.filter((a) => a.result === "discarded").length > MAX_DISCARDS) throw new Stop(`${MAX_DISCARDS + 1} debug runs were discarded (the branch moved under them) — find out who pushes to ${s.branch}, then run gate again`, 3);
        const head = remoteHead(deps, s.branch);
        if (head && head !== s.sha) {
          const ops = recomputeAt(deps, s.branch, head);
          s = saveScript(deps, (x) => { x.sha = head; x.changedOps = ops; });
        }
      } else if (att && att.sha === s.sha) {
        return { status: "needs-fix", message: `attempt ${att.n} failed; fix the branch (edit graphql/ or requests/, then script-check.mjs fix --commit-only) and run gate again — ${MAX_ATTEMPTS - counted(attempts).length} attempt(s) left`, ...summaryOf(s) };
      }
      att = await startAttempt(deps, s);
      s = saveScript(deps, (x) => { x.attempts = [...(x.attempts || []), att]; x.phase = "debugging"; });
      deps.log(`attempt ${att.n}: ${att.result ? `failed before dispatch (${att.reasons.join("; ")})` : `smoke dispatched as ${att.runId}`}`);
      if (att.result) continue;
    }
    const next = followRun(deps, att);
    if (!next.done) {
      s = saveScript(deps, (x) => { x.attempts[x.attempts.length - 1] = next; });
      if (once) return { status: "running", message: `debug run ${next.runId} is ${next.status || "queued"}`, ...summaryOf(s) };
      await deps.sleep(next.ghRunId ? POLL_MS : 30000);
      continue;
    }
    const verdict = judgeAttempt(deps, s, next);
    const done = { ...next, ...verdict, at: deps.now().toISOString() };
    s = saveScript(deps, (x) => { x.attempts[x.attempts.length - 1] = done; });
    if (done.result === "pass") return finishPass(deps, s, done);
    deps.log(`attempt ${done.n} ${done.result}: ${done.reasons.join("; ")}`);
    if (done.result === "discarded") continue;
    if (counted(s.attempts).length >= MAX_ATTEMPTS) return { status: "handoff", ...summaryOf(handoff(deps, s)) };
    return { status: "needs-fix", message: `attempt ${done.n} failed — read ${done.log || "the run's log"}, fix the branch (fix --commit-only) and run gate again`, ...summaryOf(s) };
  }
}

/** `smoke-main`: the script side of the comparison — a smoke of main with --dump-requests (spec §4.1). */
export async function runMainSmoke({ once = false, fresh = false, sprint = null, deps = defaultGateDeps() } = {}) {
  let s = scriptOf(deps);
  // A new sprint is a new check: its own main smoke, never the previous sprint's.
  const otherSprint = !!(s && sprint && s.sprint && s.sprint !== sprint);
  const finished = !s || ["merged", "pr-closed", "handoff", "no-change"].includes(s.phase) || fresh || otherSprint;
  if (s && s.phase === "waiting-for-pr" && !fresh && !otherSprint) throw new Stop(`a script PR (#${s.pr.number}) is waiting for its merge — run gate --resume first`, 3);
  if (finished || !s.mainSmoke) {
    assertSmokeProfile(deps.model());
    // The script's base: main, or project-profile.json loadtest.baseRef in test mode (D-009). `--ref main` is what the
    // dispatch tool maps to its pinned base, so the sha must be the base's head, not origin/main's.
    const base = harnessBaseRef(deps.root);
    const f = deps.vcRun(["git-gh", "fetch", "origin", base]);
    if (f.code !== 0) throw new Stop(`git-gh fetch origin ${base} failed: ${(f.stderr || "").trim().split("\n").pop()}`);
    // FETCH_HEAD, not origin/<base>: a single-branch clone fetches another branch without a remote-tracking ref.
    const sha = deps.git(["rev-parse", "FETCH_HEAD"]).stdout.trim();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Stop(`cannot read origin/${base}'s sha in the harness clone`);
    const rec = dispatchSmoke(deps, { ref: "main", sha });
    const checkId = newRunId("script", deps.now());
    s = updateState((st) => { st.script = { checkId, ...(sprint ? { sprint } : {}), phase: "main-smoke", mainSmoke: rec, startedAt: deps.now().toISOString() }; }, deps.root).script;
  }
  for (;;) {
    if (s.mainSmoke.done) break;
    const next = followRun(deps, s.mainSmoke);
    s = saveScript(deps, (x) => { x.mainSmoke = next; });
    if (next.done) break;
    if (once) return { status: "running", checkId: s.checkId, message: `main smoke ${next.runId} is ${next.status || "queued"}`, mainSmoke: next };
    await deps.sleep(next.ghRunId ? POLL_MS : 30000);
  }
  const m = s.mainSmoke;
  if (m.notFound || m.discarded) throw new Stop(`the main smoke ${m.runId} ${m.notFound ? "never appeared in gh run list" : `ran at ${m.headSha}, not ${m.sha} — discarded`}; run smoke-main --fresh`);
  const log = deps.readFile(join(runDir(deps, m.runId), "log.txt")) || "";
  const dump = parseDumpLog(log);
  const classes = deps.classes();
  const errs = parseErrorLines(log).map((e) => classifyError(e, classes).class);
  const byClass = {};
  for (const c of errs) byClass[c] = (byClass[c] || 0) + 1;
  s = saveScript(deps, (x) => { x.phase = "walk"; });
  return { status: "done", checkId: s.checkId, dumpLog: m.log, url: m.url, groups: Object.fromEntries(Object.entries(dump.groups).map(([g, l]) => [g, l.length])), errorsByClass: byClass, note: dump.lines ? null : "no LOADTEST_DUMP line in the log — was --dump-requests passed and does the harness have VCST-6059?" };
}
