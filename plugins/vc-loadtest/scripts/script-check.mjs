#!/usr/bin/env node
// scripts/script-check.mjs — the /loadtest-script CLI (spec §4.1, MVP steps 2, 3, 4, 6). Run from the harness clone.
//
//   smoke-script --sprint NN-NN [--once] [--fresh]  a smoke of the sprint branch's head with --dump-requests: the
//                                          script side (opens a check; smoke-main is the old name)
//   walk-plan [--group <G>]                per group: the steps and request classes to walk (twice), the lane, the account
//   mark --group <G> --walk <N> --step <s> [--missing]  the user action that starts now in walk N (before each step)
//   triage [--har-dir <d>] [--dump-log <f>]  two walks vs the script → triage.json, compare.json (followed only),
//                                          reports/<NN-NN>/decisions.json, reports/epochs.json
//   compare [--har-dir <d>] [--dump-log <f>]  script vs walk only (no journal) → compare.json — diagnostic
//   schema                                 the script's documents vs the stand's introspection → schema.json
//   fix [--commit-only] [--message <m>]    followed changes → loadtest/sprint-<NN-NN>, journaled, pushed
//   gate [--once]                          the debug smoke loop (≤ 3): passed | needs-fix | blocked-debug | blocked-product
//
// Every verb prints one JSON report (core.emit); a Stop becomes { status: "stopped" } and its exit code.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cli, emit, harness, loadModel, outputRoot, parseFlags, readJson, readLoadtestProfile, readState, Stop, updateState, writeJson } from "./lib/core.mjs";
import { assertSmokeProfile, defaultGateDeps, runGate, runScriptSmoke } from "./script-check/debug-gate.mjs";
import { markStep, runTriage } from "./script-check/cycle.mjs";
import { compareScriptToWalk } from "./script-check/diff.mjs";
import { parseDumpLog, readScriptDocuments } from "./script-check/dump.mjs";
import { runFix } from "./script-check/fix.mjs";
import { maskHarFile, readHarFile } from "./script-check/har.mjs";
import { fetchIntrospection, validateDocuments } from "./script-check/schema.mjs";

const LANE = "playwright-chrome";

function check(root) {
  const s = readState(root).script;
  if (!s || !s.checkId) throw new Stop("no script check is open — run `script-check.mjs smoke-script --sprint NN-NN` first", 2);
  return s;
}
const checkDir = (root, s) => join(harness.runs(root), s.checkId);

async function walkPlan(root, flags) {
  const { model } = await loadModel(root);
  const s = readState(root).script || {};
  let lt = {};
  try { lt = readLoadtestProfile(root).loadtest; } catch { lt = {}; }
  const g3 = Object.entries(model.groups).find(([, g]) => g.orders === "creates") || [];
  // The walk account: one of the order-creating group's pool in test-accounts.local.json (spec §4.1). Its login is
  // not secret (vc-browser.md); the password is typed by NAME. Found by the profile's `walkAccount` key, else by a
  // loaded <KEY>_EMAIL / <KEY>_LOGIN whose value is in the pool's range.
  const envName = String(lt.env || (model.environment && model.environment.name) || "").replace(/-/g, "_");
  let key = lt.walkAccount || null;
  let login = null;
  try {
    const { loadLayeredEnv } = await import("./lib/load-layered-env.mjs");
    const prev = process.cwd();
    process.chdir(root);
    try { loadLayeredEnv(envName || undefined); } finally { process.chdir(prev); }
    const a = g3[1] && g3[1].accounts;
    const inPool = (v) => {
      const m = a && new RegExp(`^${a.prefix}(\\d+)@${a.domain.replace(/\./g, "\\.")}$`, "i").exec(String(v || ""));
      return !!m && Number(m[1]) >= a.from && Number(m[1]) <= a.to;
    };
    if (key) login = process.env[`${key}_EMAIL`] || process.env[`${key}_LOGIN`] || null;
    else {
      const hit = Object.entries(process.env).find(([k, v]) => /_(EMAIL|LOGIN)$/.test(k) && inPool(v));
      if (hit) { key = hit[0].replace(/_(EMAIL|LOGIN)$/, ""); login = hit[1]; }
    }
  } catch { /* no env yet: the plan still prints, the account line says what is missing */ }
  const env = (envName || "<env>").toUpperCase();
  const groups = Object.entries(model.groups)
    .filter(([name]) => !flags.group || name === flags.group)
    .map(([name, g]) => ({
      group: name,
      title: g.title,
      steps: (g.steps || []).map((step) => ({ step, requests: (g.requestMap || {})[step] || [] })),
      lane: LANE,
      har: s.checkId ? `test-results/${s.checkId}/har/${name}.har` : `test-results/<checkId>/har/${name}.har`,
    }));
  if (!groups.length) throw new Stop(`no group ${flags.group} in model.json`, 3);
  return {
    status: "ok",
    checkId: s.checkId || null,
    storefrontUrl: model.environment && model.environment.storefrontUrl,
    account: {
      pool: g3[1] ? `${g3[0]}: ${g3[1].accounts.prefix}${g3[1].accounts.from}–${g3[1].accounts.to}@${g3[1].accounts.domain}` : "the order-creating group's pool",
      key,
      login,
      passwordName: key ? `${key}_PASSWORD_${env}` : null,
      ...(key && login ? {} : { missing: `no ${g3[0] || "order-creating group"} pool account in test-accounts.local.json for env ${envName || "?"} — add one with /project-init --add-env ${envName || "<env>"} (or set loadtest.walkAccount), then re-run walk-plan` }),
      rule: "type the login as plain text; type the password NAME into the password field (.claude/rules/vc-browser.md) — never the value",
    },
    lane: LANE,
    afterEachGroup: `browser_close, so the lane writes session.har; save it as the group's .har`,
    sideEffect: "the walk of the order-creating group places an order; /loadtest-stand deletes it with the previous run's orders",
    groups,
  };
}

function compare(root, flags) {
  const s = check(root);
  const harDir = resolve(root, flags.harDir || join("test-results", s.checkId, "har"));
  const dumpLog = resolve(root, flags.dumpLog || (s.scriptSmoke && s.scriptSmoke.log) || "");
  if (!existsSync(harDir)) throw new Stop(`${harDir} does not exist — walk the groups first (walk-plan)`, 2);
  if (!flags.dumpLog && !(s.scriptSmoke && s.scriptSmoke.log)) throw new Stop("no smoke log — run smoke-script first, or pass --dump-log", 2);
  if (!existsSync(dumpLog)) throw new Stop(`${dumpLog} does not exist`, 2);
  assertSmokeProfile(readJson(harness.model(root))); // calls are paired by per-VU order: exact only at 1 VU × 1 iteration
  const walk = {};
  const outside = [];
  const skipped = [];
  let masked = 0;
  const harFiles = readdirSync(harDir).filter((x) => /\.har(\.json)?$/i.test(x)).sort();
  // Mask EVERY file first, so a HAR that fails to read below never leaves the others holding the walk account's
  // bearer token, cookies or token answers; the comparison then reads the masked files (it uses no secret).
  const maskErrors = [];
  for (const f of harFiles) {
    try { masked += maskHarFile(join(harDir, f)); } catch (e) { maskErrors.push(`${f}: ${e.message}`); }
  }
  if (maskErrors.length) throw new Stop(`could not mask ${maskErrors.join("; ")} — delete those HAR files by hand (they may hold session secrets)`, 1);
  for (const f of harFiles) {
    const r = readHarFile(join(harDir, f));
    walk[r.group] = r.requests;
    outside.push(...r.outside);
    skipped.push(...r.skipped.map((x) => `${r.group}: ${x}`));
  }
  if (!Object.keys(walk).length) throw new Stop(`no .har file in ${harDir}`, 2);
  const dump = parseDumpLog(readFileSync(dumpLog, "utf8"));
  const result = compareScriptToWalk({ walk, script: dump.groups, scriptDocs: readScriptDocuments(harness.loadTests(root)), outside });
  if (skipped.length) result.notes.push(...skipped);
  if (dump.unparsable) result.notes.push(`${dump.unparsable} LOADTEST_DUMP line(s) in the log did not parse`);
  const out = join(checkDir(root, s), "compare.json");
  writeJson(out, result);
  updateState((st) => {
    st.script.phase = result.summary.change === "none" ? "no-change" : "compared";
    st.script.change = result.summary;
    st.script.compareNotes = result.differences.filter((d) => d.fixability === "note").map((d) => `${d.group}: ${d.message}`);
  }, root);
  return { status: "ok", out, harValuesMasked: masked, summary: result.summary, groups: result.groups, differences: result.differences.map(({ fix, ...d }) => d), notes: result.notes, outside: result.outside };
}

async function schema(root) {
  const s = check(root);
  const { model } = await loadModel(root);
  const intro = await fetchIntrospection(model.environment && model.environment.storefrontUrl);
  const result = validateDocuments(intro, readScriptDocuments(harness.loadTests(root)));
  const out = join(checkDir(root, s), "schema.json");
  writeJson(out, { schemaVersion: 1, kind: "vc-loadtest-script-schema", ...result });
  return { status: result.skipped ? "skipped" : result.valid ? "valid" : "invalid", out, note: result.note || null, invalid: (result.documents || []).filter((d) => !d.valid), deprecated: (result.documents || []).filter((d) => d.deprecated.length).map((d) => ({ op: d.op, deprecated: d.deprecated })) };
}

function fix(root, flags) {
  const s = check(root);
  const sprint = flags.sprint || s.sprint;
  if (!sprint) throw new Stop("fix needs --sprint NN-NN (the branch is loadtest/sprint-<NN-NN>)", 3);
  const compareFile = join(checkDir(root, s), "compare.json");
  const cmp = flags.commitOnly ? null : readJson(compareFile);
  if (!flags.commitOnly && !cmp) throw new Stop(`no ${compareFile} — run triage first`, 2);
  return { ...runFix({ sprint, compare: cmp, commitOnly: !!flags.commitOnly, message: flags.message || null, root }) };
}

async function doTriage(root, flags) {
  const s = check(root);
  if (!s.sprint) throw new Stop("the open check has no sprint — run smoke-script --sprint NN-NN", 2);
  const { model } = await loadModel(root);
  const harDir = resolve(root, flags.harDir || join("test-results", s.checkId, "har"));
  const dumpLog = resolve(root, flags.dumpLog || (s.scriptSmoke && s.scriptSmoke.log) || "");
  if (!existsSync(dumpLog)) throw new Stop(`no smoke log at ${dumpLog} — run smoke-script first, or pass --dump-log`, 2);
  let introspection = null;
  try { introspection = await fetchIntrospection(model.environment && model.environment.storefrontUrl); } catch (e) { introspection = { skipped: true, note: `introspection failed: ${e.message}` }; }
  const r = runTriage({ root, checkId: s.checkId, sprint: s.sprint, model, harDir, dumpLogText: readFileSync(dumpLog, "utf8"), introspection });
  updateState((st) => {
    st.script.phase = r.triage.stops ? "blocked-product" : r.compare.summary.change === "none" ? "no-change" : "triaged";
    st.script.change = r.compare.summary;
  }, root);
  const d = r.decisions;
  return {
    status: r.triage.stops ? "blocked-product" : "ok",
    files: r.files,
    summary: d.summary,
    independence: d.independence,
    stopping: d.entries.filter((e) => e.bin === "finding" && e.stopsJourney).map((e) => `${e.id} ${e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}: ${e.message}`),
    follow: d.entries.filter((e) => e.bin === "follow").map((e) => `${e.id} ${e.kind || e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}`),
    findings: d.entries.filter((e) => e.bin === "finding" && !e.stopsJourney).map((e) => `${e.id} ${e.detector} ${e.group}/${e.step || "*"} ${e.op || ""}`),
    newEpochs: r.epochs.map((e) => `${e.action}: ${e.reason}`),
    next: r.triage.stops ? "no run: a stopping finding — /loadtest-report writes the blocked report (spec §4.1a)" : r.compare.summary.change === "none" ? "nothing to follow — fix pushes the journal, then gate" : "fix, then gate",
  };
}

cli(async () => {
  const [verb, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest, { bool: ["once", "fresh", "commit-only", "missing"] });
  const root = outputRoot();
  switch (verb) {
    case "walk-plan": return emit(await walkPlan(root, flags));
    case "smoke-main":
    case "smoke-script": return emit(await runScriptSmoke({ once: !!flags.once, fresh: !!flags.fresh, sprint: flags.sprint || null, deps: defaultGateDeps(root) }));
    case "mark": {
      const s = check(root);
      return emit(markStep(resolve(root, flags.harDir || join("test-results", s.checkId, "har")), { group: flags.group, walk: Number(flags.walk), step: flags.step, missing: !!flags.missing }));
    }
    case "triage": {
      const r = await doTriage(root, flags);
      return emit(r, r.status === "blocked-product" ? 1 : 0);
    }
    case "compare": return emit(compare(root, flags));
    case "schema": return emit(await schema(root));
    case "fix": return emit(fix(root, flags));
    case "gate": {
      const r = await runGate({ once: !!flags.once, deps: defaultGateDeps(root) });
      return emit(r, ["blocked-debug", "blocked-product"].includes(r.status) ? 1 : 0);
    }
    default:
      throw new Stop(`unknown verb ${JSON.stringify(verb)} — smoke-script | walk-plan | mark | triage | compare | schema | fix | gate`, 3);
  }
});
