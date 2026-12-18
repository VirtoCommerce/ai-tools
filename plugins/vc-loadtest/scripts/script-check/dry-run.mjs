// scripts/script-check/dry-run.mjs — harness v2, run in Node before any smoke (vc-loadtest 0.5.0, D-076).
//
// Each group of model.json with a share runs ONE iteration in its own Node process (dry-run/child.mjs): the harness's
// TypeScript is transpiled on load by the pinned `typescript` (dry-run/hooks.mjs), the k6 modules and the jslib URLs
// are stubs, GraphQL answers come from this sprint's HAR by operationName and root fields (the answers without GraphQL
// errors first, in the order the walks saw them), Token gets a stub token — no password is needed, none is sent,
// nothing reaches the stand or Elasticsearch. The child gets an empty environment and a time limit; it records, and
// judgeGroup() here judges. It catches what would only show in CI: an exception at start (a broken binding, a missing
// import, an invalid model), a journey that ends `failed` (or `skipped` at sign-in) in its journey_outcome sample, a
// console.error, a think name methodology does not declare (it fails the journey), a request the HAR has no answer
// for, more than MAX_REQUESTS requests in one iteration (a loop), a failing check — and the ACTUAL step map against
// model.json requestMap (D-070, D-071): an operation sent in a step that does not declare it, a request outside every
// step(), a step entered that sent none of its declared operations. A step never entered and a declared operation
// never sent are listed as not covered, not refused. And every request of an operation with variants against the forms
// the harness declares (Rule 5, D-078; forms.mjs): sent under its own name, it must match its own variant and no other
// one. The result goes into the state with the sha it ran at: `smoke` refuses unless dry-run passed at the branch head
// on a clean tree.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { leaves, matchVariants, readForms } from "./forms.mjs";

export const MAX_REQUESTS = 500;
export const GROUP_TIMEOUT_MS = 90_000;
const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * The HAR's GraphQL answers by operationName: [{ fields, text }] — `fields` the answer's root fields (one operation
 * name may carry two documents), bodies without errors first, each list in the walks' order. Pure.
 */
export function harResponses(hars) {
  const good = {};
  const bad = {};
  for (const har of hars) {
    const entries = [...((har && har.log && har.log.entries) || [])].sort((a, b) => String(a.startedDateTime).localeCompare(String(b.startedDateTime)));
    for (const e of entries) {
      const req = e.request || {};
      if (!/\/graphql(\?|$)/.test(String(req.url || ""))) continue;
      let ops = [];
      try {
        const b = JSON.parse((req.postData && req.postData.text) || "null");
        ops = Array.isArray(b) ? b : [b];
      } catch { ops = []; }
      const c = (e.response && e.response.content) || {};
      let text = typeof c.text === "string" ? c.text : null;
      if (text && c.encoding === "base64") text = Buffer.from(text, "base64").toString("utf8");
      if (!text || ops.length !== 1 || !ops[0] || !ops[0].operationName) continue; // a batch: no per-operation answer
      let errors = false;
      let fields = "";
      try {
        const j = JSON.parse(text);
        errors = !j || !j.data || (Array.isArray(j.errors) && j.errors.length > 0);
        fields = j && j.data && typeof j.data === "object" ? Object.keys(j.data).sort().join(",") : "";
      } catch { continue; }
      const into = errors || e.response.status !== 200 ? bad : good;
      (into[ops[0].operationName] ||= []).push({ fields, text });
    }
  }
  const out = {};
  for (const op of new Set([...Object.keys(good), ...Object.keys(bad)])) out[op] = [...(good[op] || []), ...(bad[op] || [])];
  return out;
}

const NO_STEP = "(no step)";
const count = (list, key) => list.reduce((m, x) => ({ ...m, [x[key]]: (m[x[key]] || 0) + 1 }), {});

/**
 * The child's record of one group → { group, ok, problems, journeys, steps, … }. Pure.
 * journeys: { completed, skipped, failed, reasons: { "<result>: <reason>": n } } from the journey_outcome samples.
 * steps: { notEntered: [step], unsent: { step: [op] } } — what the iteration did not cover; listed, never a problem.
 */
export function judgeGroup(raw, def = {}, byOp = {}) {
  const declared = (def && def.requestMap) || {};
  const stepMap = raw.stepMap || {};
  const entered = raw.entered || [];
  const outcomes = (raw.outcomes || []).filter((o) => !o.scenario || o.scenario === raw.group);
  const problems = [...(raw.errors || [])];
  problems.push(...(raw.missing || []).map((m) => `no answer in the HAR for ${m}`));
  if (raw.checks && raw.checks.failed) problems.push(`${raw.checks.failed} check(s) failed: ${(raw.checks.names || []).slice(0, 6).join("; ")}`);
  for (const o of outcomes) {
    if (o.result === "failed") problems.push(`the journey failed${o.reason ? ` (${o.reason})` : ""}`);
    else if (o.result === "skipped" && o.reason === "sign-in") problems.push("the journey was skipped at sign-in — the stub sign-in was refused");
  }
  if (!raw.overflow && !(raw.errors || []).length && !outcomes.length) problems.push("the journey recorded no journey_outcome sample");
  problems.push(...(raw.consoleErrors || []).map((l) => `console.error: ${l}`));
  if (raw.requests === 0) problems.push("the group sent no request");
  // The actual step map against the declaration (D-070, D-071, D-076).
  if (stepMap[NO_STEP] && stepMap[NO_STEP].length) problems.push(`sent outside every step(): ${stepMap[NO_STEP].join(", ")}`);
  for (const [step, ops] of Object.entries(stepMap)) {
    if (step === NO_STEP) continue;
    const undeclared = ops.filter((op) => !(declared[step] || []).includes(op));
    if (undeclared.length) problems.push(`step "${step}" sent ${undeclared.join(", ")}, which model.json requestMap does not declare there`);
  }
  // After a loop stopped at the request limit, the steps the journey still entered could send nothing: not judged.
  for (const step of raw.overflow ? [] : new Set(entered)) {
    if (!(declared[step] || []).length) continue; // a step without declared operations is reported above if it sent any
    if (!(stepMap[step] || []).some((op) => declared[step].includes(op))) problems.push(`step "${step}" was entered and sent none of its declared operations`);
  }
  // Each variant sends its own form (Rule 5): matches its own declaration, and no other variant's.
  for (const f of raw.forms || []) {
    const variants = byOp[f.operationName];
    if (!variants) continue;
    const hits = matchVariants(variants, f);
    const form = leaves(f.filled).join(",") || "no filled variable";
    if (!hits.includes(f.name)) problems.push(`${f.name} is sent with ${form}, which ${hits.length ? `is the form of ${hits.join(", ")}` : "no variant declares"} — its variables() and its form disagree`);
    else if (hits.length > 1) problems.push(`${f.name}'s request (${form}) matches ${hits.filter((h) => h !== f.name).join(", ")} too — the forms overlap`);
  }
  const reached = new Set(entered);
  const notEntered = [...new Set((def && def.steps) || [])].filter((st) => !reached.has(st));
  const unsent = {};
  for (const step of reached) {
    const left = (declared[step] || []).filter((op) => !(stepMap[step] || []).includes(op));
    if (left.length) unsent[step] = left;
  }
  const byResult = count(outcomes, "result");
  const reasons = {};
  for (const o of outcomes) { const k = `${o.result}${o.reason ? `: ${o.reason}` : ""}`; reasons[k] = (reasons[k] || 0) + 1; }
  return {
    group: raw.group, ok: problems.length === 0, requests: raw.requests, operations: raw.operations, checks: raw.checks, pauses: raw.pauses,
    problems: [...new Set(problems)],
    journeys: { completed: byResult.completed || 0, skipped: byResult.skipped || 0, failed: byResult.failed || 0, reasons },
    steps: { notEntered, unsent },
    errorLines: raw.errorLines, firstErrorLines: raw.firstErrorLines,
  };
}

/**
 * Step-map entries no code may send (0.5.3, the drill's M5): an operation a step lists that the walks no longer send
 * there (a `removed` entry of the journal) and the script did not send there either in this dry-run (`steps.unsent`).
 * Neither side proves the page has no such call — it may depend on data the walk picked (a configurable product) —
 * so it is not removed automatically: it is named, and the agent reads the page's code and removes the entry, or
 * keeps it and says why (commands/loadtest-script.md §3a). [{ group, step, op }]. Pure.
 */
export function stepMapOnly(groups, entries) {
  const removed = (entries || []).filter((e) => e.kind === "removed" && e.op);
  const out = [];
  for (const g of groups || []) {
    for (const [step, ops] of Object.entries((g.steps && g.steps.unsent) || {})) {
      for (const op of ops) if (removed.some((e) => e.group === g.group && e.op === op)) out.push({ group: g.group, step, op });
    }
  }
  return out;
}

/**
 * The journal's `removed` entries the dry-run names (stepMapOnly) get the reason the agent acts on — never over a
 * reason someone else wrote (the agent's «kept: depends on data»): only over fix's own or an earlier dry-run's. An earlier
 * dry-run's reason for an entry it no longer names is replaced by one that says so.
 * Mutates `entries`. Pure but for that.
 */
export function journalStepMapOnly(entries, only) {
  for (const e of entries || []) {
    const hit = (only || []).filter((x) => x.group === e.group && x.op === e.op && e.kind === "removed");
    const own = !e.change || !e.change.reason || /^(the walks no longer send|listed in the step map only)/.test(e.change.reason);
    if (hit.length && e.applied !== true && own) e.change = { reason: `listed in the step map only (${hit.map((x) => x.step).join(", ")}): neither the walks nor the script send it there — remove the entry if the page has no call there, or keep it if the call depends on data the walk picked, and say so` };
    // An earlier dry-run's reason the agent has since acted on (the entry is no longer listed without a call) is not left
    // telling them to remove it.
    else if (!hit.length && e.kind === "removed" && e.applied !== true && /^listed in the step map only/.test(e.change?.reason || "")) e.change = { reason: `the walks no longer send ${e.op} here, and the dry-run no longer finds it listed in the step map without a call — removed or wired by hand` };
  }
  return entries;
}

/**
 * Run every group once. `hars` are parsed HAR objects; `groups` defaults to every group of model.json with a share.
 * @returns {{ pass: boolean, profile: string, groups: object[], operationsInHar: number }}
 */
export function runDryRun({ loadTests, hars, groups = null, profile = "smoke", max = MAX_REQUESTS, timeoutMs = GROUP_TIMEOUT_MS, seed = 20261216 }) {
  const model = JSON.parse(readFileSync(join(loadTests, "model.json"), "utf8"));
  const names = groups || Object.entries(model.groups || {}).filter(([, g]) => g.share > 0).map(([n]) => n);
  const responses = harResponses(hars);
  const forms = readForms(loadTests);
  const dir = mkdtempSync(join(tmpdir(), "vc-loadtest-dry-run-"));
  const results = [];
  try {
    for (const group of names) {
      const inFile = join(dir, `${group}.in.json`);
      const outFile = join(dir, `${group}.out.json`);
      writeFileSync(inFile, JSON.stringify({ loadTests, group, profile, max, seed, responses }));
      const r = spawnSync(process.execPath, ["--import", join(HERE, "dry-run", "register.mjs"), join(HERE, "dry-run", "child.mjs"), inFile, outFile], { cwd: dir, env: { NODE_NO_WARNINGS: "1" }, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
      if (existsSync(outFile)) {
        const judged = judgeGroup(JSON.parse(readFileSync(outFile, "utf8")), (model.groups || {})[group], forms.byOp);
        if (forms.errors.length) { judged.problems.push(...forms.errors.map((e) => `a variant's form cannot be read: ${e}`)); judged.ok = false; }
        results.push(judged);
      }
      else results.push({ group, ok: false, requests: null, problems: [r.error && r.error.code === "ETIMEDOUT" ? `no end after ${Math.round(timeoutMs / 1000)} s — a loop that sends no request?` : `the run stopped: ${(r.stderr || "").trim().split("\n").slice(-2).join(" ") || `exit ${r.status}`}`] });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { pass: results.length > 0 && results.every((g) => g.ok), profile, groups: results, operationsInHar: Object.keys(responses).length };
}
