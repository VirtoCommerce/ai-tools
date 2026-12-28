#!/usr/bin/env node
// drill/run.mjs — run /loadtest-script's own pipeline on a drill built by build.mjs and judge it (README.md here).
//
// Steps, with the plugin's real functions and no stand, no GitHub, no CI: open the sprint branch from the drill's
// main (STALE) → triage on the copied walks → fix (the mechanical changes, committed and "pushed" to the local origin)
// → dry-run → compare the branch with `pristine`. Then, per mutation of expected.json: was it detected as expected,
// and does the branch leave its files as expected (pristine / unchanged / for the agent to wire)?
//
//   node run.mjs --drill <dir from build.mjs> --plugin <vc-loadtest plugin dir> [--sprint 99-90] [--phase triage|fix|judge]
// --phase judge re-judges an existing run (e.g. after the agent wired the wiring entries by hand and ran
// `fix --commit-only`). Prints one JSON report and writes it to <drill>/result.json.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const drill = resolve(args.drill || "");
const plugin = resolve(args.plugin || "");
const sprint = args.sprint || "99-90";
const phase = args.phase || "fix";
if (!existsSync(join(drill, "expected.json")) || !existsSync(join(plugin, "scripts", "script-check.mjs"))) {
  console.error("usage: node run.mjs --drill <dir from build.mjs> --plugin <plugins/vc-loadtest dir>");
  process.exit(2);
}
const expected = JSON.parse(readFileSync(join(drill, "expected.json"), "utf8"));
const root = join(drill, "harness");
process.env.VC_FIX_HOME = root;
const S = join(plugin, "scripts");
const { loadModel, updateState } = await import(join(S, "lib", "core.mjs"));
const { runTriage } = await import(join(S, "script-check", "cycle.mjs"));
const { defaultFixDeps, runFix } = await import(join(S, "script-check", "fix.mjs"));
const { runDryRun } = await import(join(S, "script-check", "dry-run.mjs"));
const { zonePaths, reportsPrefix } = await import(join(S, "lib", "branch-rules.mjs"));
const { structureOf } = await import(join(S, "script-check", "diff.mjs"));

const git = (...a) => spawnSync("git", a, { cwd: root, encoding: "utf8", maxBuffer: 1 << 26 });
const branch = `loadtest/sprint-${sprint}`;
const harDir = join(root, "test-results", expected.checkId, "har");
const deps = defaultFixDeps(root);
deps.base = () => "main";
// git-gh is git with the GitHub token in the real bridge; the drill's origin is a local bare repo.
deps.vcRun = (a) => {
  if (a[0] !== "git-gh") return { code: 1, stdout: "", stderr: `no bridge in the drill: ${a[0]}` };
  const r = git(...a.slice(1));
  return { code: r.status ?? 1, stdout: r.stdout || "", stderr: r.stderr || "" };
};
const report = { sprint, phase, steps: {} };

if (phase !== "judge") {
  // begin: the sprint branch from main (STALE), on origin, as beginSprint makes it.
  git("checkout", "-q", "main");
  git("branch", "-q", "-f", branch, "main");
  git("checkout", "-q", branch);
  git("push", "-q", "-f", "origin", branch);
  updateState((s) => { s.script = { sprint, branch, sha: git("rev-parse", "HEAD").stdout.trim(), checkId: expected.checkId, phase: "walking" }; }, root);
  const { model } = await loadModel(root);
  const t = runTriage({ root, checkId: expected.checkId, sprint, model, harDir, introspection: { skipped: true, note: "drill: no stand" } });
  report.steps.triage = { stops: t.triage.stops, summary: t.decisions.summary };
  if (phase === "fix") {
    const compare = JSON.parse(readFileSync(join(root, "test-results", expected.checkId, "compare.json"), "utf8"));
    try {
      const f = await runFix({ sprint, compare, root, deps });
      report.steps.fix = { status: f.status, applied: (f.applied || []).length, notApplied: (f.notApplied || []).length, critical: f.critical || [] };
    } catch (e) { report.steps.fix = { stop: e.message }; }
  }
}

// What the triage saw, per mutation.
const compare = JSON.parse(readFileSync(join(root, "test-results", expected.checkId, "compare.json"), "utf8"));
const decisions = JSON.parse(readFileSync(join(root, reportsPrefix(sprint), "decisions.json"), "utf8"));
const differences = compare.differences || [];
const f1 = (decisions.entries || []).filter((e) => e.detector === "F1");

// The dry-run at the branch head, on the drill's walks.
const hars = readdirSync(harDir).filter((f) => f.endsWith(".har")).map((f) => JSON.parse(readFileSync(join(harDir, f), "utf8")));
const dr = runDryRun({ loadTests: join(root, "K6_Platform", "load-tests"), hars });
const dryRunMod = await import(join(S, "script-check", "dry-run.mjs"));
const onlyInMap = dryRunMod.stepMapOnly ? dryRunMod.stepMapOnly(dr.groups, decisions.entries) : [];
report.steps.dryRun = { pass: dr.pass, groups: dr.groups.map((g) => ({ group: g.group, ok: g.ok, requests: g.requests, problems: g.problems })), stepMapOnly: onlyInMap };

// The branch against PRISTINE, in the zones a sprint may change (its report folder aside).
git("fetch", "-q", "origin", "pristine");
const zones = zonePaths(null);
const changed = git("diff", "--name-only", "FETCH_HEAD", "HEAD", "--", ...zones).stdout.split("\n").filter(Boolean);
const at = (ref, p) => { const r = git("show", `${ref}:${p}`); return r.status === 0 ? r.stdout : null; };
const LT = "K6_Platform/load-tests/";
const jsonPaths = (a, b, p = "", out = []) => {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) jsonPaths(a[k], b[k], p ? `${p}.${k}` : k, out);
  } else out.push(p);
  return out;
};
const modelDiff = changed.includes(`${LT}model.json`) ? jsonPaths(JSON.parse(at("FETCH_HEAD", `${LT}model.json`)), JSON.parse(at("HEAD", `${LT}model.json`))) : [];
// A graphql document equal in structure (values and variable definitions aside) is not counted as left different.
const docDiff = changed.filter((p) => p.endsWith(".graphql")).filter((p) => {
  const a = at("FETCH_HEAD", p); const b = at("HEAD", p);
  return !(a && b && structureOf(a) === structureOf(b) && a.replace(/\s+/g, " ").match(/\(([^)]*)\)/)?.[1] === b.replace(/\s+/g, " ").match(/\(([^)]*)\)/)?.[1]);
});
report.leftVsPristine = { files: changed, modelPaths: modelDiff, documentsNotEqual: docDiff };

// Judge each mutation.
const touches = (m) => {
  const op = m.expect.detect.op;
  const files = changed.filter((p) => p.includes(op) || (op === "GetShortCart" && p.endsWith("operations/store.ts")) || (op === "SearchProducts" && p.endsWith("operations/catalog.ts")) || (op === "GetSearchHistory" && p.endsWith("pages/Page.ts")) || (op === "GetSlugInfo" && p.endsWith("operations/catalog.ts")));
  // A model path counts for this op when the op's name is in the path (a threshold key) or in exactly one side of
  // the value there (a requestMap list that gained or lost it).
  const atPath = (o, p) => p.split(".").reduce((x, k) => (x == null ? x : x[k]), o);
  const pm = changed.includes(`${LT}model.json`) ? [JSON.parse(at("FETCH_HEAD", `${LT}model.json`)), JSON.parse(at("HEAD", `${LT}model.json`))] : null;
  const inValue = (p) => pm && [atPath(pm[0], p), atPath(pm[1], p)].map((v) => JSON.stringify(v ?? null).includes(`"${op}"`)).reduce((a, b) => a !== b);
  const allowed = (p) => (m.expect.allowedDiff || []).some((x) => new RegExp(`^${x.replace(/^model\.json: /, "").split(".").map((k) => (k === "*" ? "[^.]+" : k.replace(/[-]/g, "\\-"))).join("\\.")}$`).test(p));
  const paths = modelDiff.filter((p) => (p.includes(op) || inValue(p)) && !allowed(p));
  // A code file counts only when one of its changed lines carries this mutation's marker (several mutations may share
  // a file: M4 and M7 both live in operations/catalog.ts). Only the ---/+++ file headers are skipped: a changed line may
  // itself start with + or - (a unary sign, a decrement).
  const markers = m.expect.markers || [op];
  const carries = (p) => git("diff", "-U0", "FETCH_HEAD", "HEAD", "--", p).stdout.split("\n").some((l) => /^[-+](?![-+]{2} )/.test(l) && markers.some((k) => l.includes(k)));
  return { files: files.filter((p) => (p.endsWith(".graphql") ? docDiff.includes(p) : carries(p))), modelPaths: paths };
};
report.mutations = expected.mutations.map((m) => {
  const d = m.expect.detect;
  const seen = d.detector === "F1"
    ? f1.filter((e) => e.op === d.op)
    : differences.filter((x) => x.kind === d.kind && (x.op === d.op || x.from === d.op || x.op?.startsWith(`${d.op}`)) && (!d.group || x.group === d.group));
  // Seen but held: the journal has it as a finding (e.g. "not followed: …" because the op also carries an S1/S2).
  const held = d.detector === "F1" ? [] : (decisions.entries || []).filter((e) => e.kind === d.kind && e.op === d.op && e.bin === "finding");
  const detected = seen.length > 0 || held.length > 0;
  const fixabilityOk = d.fixability ? seen.some((x) => x.fixability === d.fixability) : true;
  const proposalOk = (d.proposalForm ? seen.some((e) => JSON.stringify(e.proposal?.form) === JSON.stringify(d.proposalForm)) : true)
    && (d.stepMapOnly ? onlyInMap.some((x) => x.op === d.op && (!d.group || x.group === d.group)) : true);
  const left = touches(m);
  const restored = left.files.length === 0 && left.modelPaths.length === 0;
  const want = m.expect.after;
  const afterOk = want === "pristine" ? restored : want === "unchanged" ? !restored : want === "agent-wires" ? !restored : true;
  return {
    id: m.id, what: m.what,
    detected, fixabilityOk, proposalOk, after: want, afterOk,
    verdict: detected && fixabilityOk && proposalOk && afterOk ? "PASS" : "FAIL",
    held: held.slice(0, 2).map((e) => `${e.id} ${e.group} ${e.detector}: ${(e.message || "").slice(0, 140)}`),
    seen: seen.slice(0, 4).map((x) => (x.detector ? { detector: x.detector, op: x.op, proposal: x.proposal?.form } : { group: x.group, kind: x.kind, op: x.op, from: x.from, fixability: x.fixability })),
    left,
  };
});
report.summary = { pass: report.mutations.filter((m) => m.verdict === "PASS").length, of: report.mutations.length, dryRun: dr.pass };
writeFileSync(join(drill, "result.json"), `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify(report, null, 2));
