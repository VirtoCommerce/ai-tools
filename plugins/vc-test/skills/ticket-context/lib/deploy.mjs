// plugins/vc-test/skills/ticket-context/lib/deploy.mjs — D3. No probe of its own: the PR's CI artifact comes from
// `deploy:pr` (dry-run, read-only), and whether it is on the stand from the pre-flight core via its CLI
// (`preflight --expect`). This file only maps a PR to an `expect`, folds the answers and writes blockers.
// A PR the operator excluded on purpose (`deploy --exclude <owner/repo#N> --reason "<text>"`, kept as `excluded[]`
// { pr, reason, at }) is not asked about: its row is EXCLUDED, it is folded into no chain and is never a blocker.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { hasScript, runNpmJson } from "./npm.mjs";

export const O2_NOTE = "pre-release builds may not bump the live version — confirm with `npm run deploy:pr -- <KEY> --verify`";
export const baseOf = (v) => String(v).split("-")[0];

// The id and version come from a PR body's artifact URL, i.e. text anyone who can edit the PR controls.
const ID_RE = /^[A-Za-z0-9_.]+$/;
const VERSION_RE = /^[0-9A-Za-z.+_-]+$/;

export function expectFor(artifact, merged) {
  if (!artifact) return { skip: "no CI artifact resolved for this PR" };
  if (artifact.kind === "theme") {
    // The theme zip names its version (vc-theme-b2b-vue-2.60.0-pr-2543-….zip); pre-flight reads the live one from the storefront bundle.
    const file = decodeURIComponent(String(artifact.themeUrl ?? "").split("/").pop() ?? "");
    const version = /-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.zip$/i.exec(file)?.[1];
    if (!version || !VERSION_RE.test(version)) return { skip: "theme artifact URL names no version" };
    return { module: "vc-frontend", version: merged ? baseOf(version) : version };
  }
  if (artifact.kind === "platform") return { skip: "no-live-source: the pre-flight core's --expect covers modules only" };
  if (!ID_RE.test(String(artifact.id ?? "")) || !VERSION_RE.test(String(artifact.version ?? ""))) return { skip: "artifact id or version has unexpected characters" };
  return { module: artifact.id, version: merged ? baseOf(artifact.version) : artifact.version };
}

export function deployedFromPreflight(json, error, theme = false) {
  if (!json) return { deployed: "UNKNOWN", reason: error ? `pre-flight could not run (${error})` : "pre-flight could not run" };
  // The theme's live version comes from the storefront bundle, not the modules API: only its own probe can make it unknown.
  const dep = theme ? json.facts?.deployedTheme : json.facts?.deployed;
  if (dep && typeof dep === "object" && "unknown" in dep) return { deployed: "UNKNOWN", reason: `deployed state unknown: ${dep.unknown}` };
  const row = (json.checks ?? []).find((c) => c.id === "expect");
  if (!row) return { deployed: "UNKNOWN", reason: "pre-flight returned no expect row" };
  return row.status === "OK" ? { deployed: "YES", reason: row.found } : { deployed: "NO", reason: row.found };
}

export const EXCLUDED = "EXCLUDED";
export const excludedReason = (reason) => `not deployed on purpose — ${reason}`;
const lcRef = (r) => String(r ?? "").toLowerCase();
/** `excluded` entries merged by PR (case-insensitive): a later decision on the same PR replaces the earlier one. */
export function mergeExcluded(...lists) {
  const m = new Map();
  for (const e of lists.flat().filter((x) => x?.pr)) m.set(lcRef(e.pr), e);
  return [...m.values()];
}
/** `--exclude <ref> --reason <text>` pairs, in order, from an argv; refs checked against `known` (PR refs). */
export function excludeArgs(argv, known, at = new Date().toISOString()) {
  const errors = [], out = [];
  const refs = new Map(known.map((r) => [lcRef(r), r]));
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] !== "--exclude") continue;
    const pr = argv[i + 1], reason = argv[i + 2] === "--reason" ? String(argv[i + 3] ?? "").trim() : "";
    if (!pr || pr.startsWith("--")) { errors.push("--exclude needs a PR: --exclude <owner/repo#N> --reason \"<text>\""); continue; }
    if (!reason) { errors.push(`--exclude ${pr}: needs --reason "<why it is not deployed on purpose>" right after it`); continue; }
    if (!refs.has(lcRef(pr))) { errors.push(`--exclude ${pr}: not a PR of this ticket (${known.join(", ") || "none"})`); continue; }
    out.push({ pr: refs.get(lcRef(pr)), reason, at });
  }
  return { errors, excluded: out };
}

export function foldChain(rows) {
  rows = rows.filter((r) => r.deployed !== EXCLUDED);
  if (!rows.length) return "NONE";
  if (rows.some((r) => r.deployed === "NO")) return "NO";
  if (rows.some((r) => r.deployed === "UNKNOWN")) return "UNKNOWN";
  return "YES";
}

/** A PR closed without merge never ships: it is shown, but not counted in the chain and never a blocker. */
export const closedUnmerged = (p) => String(p.state ?? "").toLowerCase() === "closed" && !p.merged;
/** The PRs the chain is folded from — the gate (rule 4) uses the same predicate. Over-cap PRs count (unchecked ⇒ UNKNOWN). */
export const isCounted = (p) => !p.context_only && !closedUnmerged(p);
// deploy:pr keeps the LAST artifact per module id: oldest first, so the newest PR wins a shared target.
const oldestFirst = (a, b) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || (a.number ?? 0) - (b.number ?? 0);

export const blockerLine = (row) => `${row.deployed === "NO" ? "NOT DEPLOYED" : "DEPLOYMENT UNKNOWN"}: ${row.ref} — ${row.deployed_reason}`;

export function artifactsBySource(deployPrJson) {
  const m = new Map();
  for (const t of deployPrJson?.bundle ?? []) {
    const s = /^PR (\S+#\d+)$/.exec(t.source ?? "");
    if (s) m.set(s[1], { kind: t.kind, id: t.id ?? null, version: t.version ?? null, ...(t.themeUrl ? { themeUrl: t.themeUrl } : {}) });
  }
  return m;
}

/** A project without deploy:pr / preflight (spec §5.3, F6): the stand read by vc-test's deployed.mjs, when the run
 *  wrote one for this ticket and env (<outputRoot>/.vc-fix/vc-test/<KEY>/<env>/deployed.json, as workDir names it).
 *  No step writes one yet — the expect list (the versions each PR builds) has no source without deploy:pr — so today
 *  this reads nothing and the counted PRs stay DEPLOYMENT UNKNOWN; the producer is deferred (CHANGELOG 0.4.1).
 *  Only its `expect` verdicts (compareExpected's rows) count, and only from a file written after this run's prepare
 *  (`since`, prepare's fetched_at): an earlier round's file describes another build. UNKNOWN never reads as NOT DEPLOYED. */
export function deployedJsonBlockers(root, key, env, since = null) {
  if (!env) return null;
  let d;
  try { d = JSON.parse(readFileSync(join(root, ".vc-fix", "vc-test", String(key), String(env), "deployed.json"), "utf8")); } catch { return null; }
  const rows = d?.expect;
  if (!Array.isArray(rows)) return null;
  if (since && !(Date.parse(d.at) >= Date.parse(since))) return null;
  return rows.filter((e) => e?.verdict === "NOT DEPLOYED" || e?.verdict === "UNKNOWN").map((e) =>
    `${e.verdict === "NOT DEPLOYED" ? "NOT DEPLOYED" : "DEPLOYMENT UNKNOWN"}: ${e.id} — expected ${e.expected}, live ${e.live ?? "unknown"} (deployed.json)`);
}

export function checkDeployment({ root, key, prs, run = runNpmJson, env = null, since = null, excluded = [] }) {
  const gaps = [];
  const out = new Map(excluded.map((e) => [lcRef(e.pr), e]));
  const excludedRows = prs.filter((p) => isCounted(p) && out.has(lcRef(p.ref)))
    .map((p) => ({ ref: p.ref, artifact: null, deployed: EXCLUDED, deployed_reason: excludedReason(out.get(lcRef(p.ref)).reason) }));
  const counted = prs.filter((p) => isCounted(p) && !out.has(lcRef(p.ref)));
  const closed = prs.filter((p) => !p.context_only && closedUnmerged(p))
    .map((p) => ({ ref: p.ref, artifact: null, deployed: "UNKNOWN", deployed_reason: "closed without merge" }));
  const canResolve = hasScript(root, "deploy:pr");
  const canAsk = hasScript(root, "preflight");
  // No counted PR ⇒ nothing of this ticket's to be deployed (chain NONE): a stand line would block a run on no change.
  const standLines = counted.length && (!canResolve || !canAsk) ? deployedJsonBlockers(root, key, env, since) : null;
  if (counted.length && (!canResolve || !canAsk)) {
    gaps.push({ where: "change.deployed", reason: "not-available-in-install", detail: `needs npm scripts: ${[!canResolve && "deploy:pr", !canAsk && "preflight"].filter(Boolean).join(", ")}`
      + (standLines ? "; PR artifacts not resolved; the stand was read by deployed.mjs" : "") });
  }
  const readable = counted.filter((p) => !p.gap);
  let artifacts = new Map();
  let resolveFailure = null;
  const noteToolMissing = () => { if (!gaps.some((g) => g.reason === "tool-missing")) gaps.push({ where: "change.deployed", reason: "tool-missing", detail: "npm CLI not found next to the node binary" }); };
  if (canResolve && canAsk && readable.length) {
    const r = run(root, ["deploy:pr", "--", key, ...[...readable].sort(oldestFirst).map((p) => `--pr=${p.ref}`), "--json"]);
    if (r.json && !r.error) artifacts = artifactsBySource(r.json);
    else {
      resolveFailure = `deploy:pr could not run (${r.error ?? `exit ${r.status}`})`;
      if (r.error === "npm-cli-not-found") noteToolMissing();
      else gaps.push({ where: "change.deployed", reason: "unreadable", detail: `deploy:pr exit ${r.status}: no artifact table` });
    }
  }
  const asked = new Map();
  const rows = [];
  for (const p of counted) {
    if (p.gap?.reason === "over-cap") { rows.push({ ref: p.ref, artifact: null, deployed: "UNKNOWN", deployed_reason: "over-cap — not checked" }); continue; }
    if (p.gap) { rows.push({ ref: p.ref, artifact: null, deployed: "UNKNOWN", deployed_reason: `PR could not be read: ${p.gap.detail ?? p.gap.reason}` }); continue; }
    if (!canResolve || !canAsk) { rows.push({ ref: p.ref, artifact: null, deployed: "UNKNOWN", deployed_reason: "pre-flight core not available in this install" }); continue; }
    if (resolveFailure) { rows.push({ ref: p.ref, artifact: null, deployed: "UNKNOWN", deployed_reason: resolveFailure }); continue; }
    const artifact = artifacts.get(p.ref) ?? null;
    const e = expectFor(artifact, p.merged);
    if (e.skip) { rows.push({ ref: p.ref, artifact, deployed: "UNKNOWN", deployed_reason: e.skip }); continue; }
    const id = `${e.module}@${e.version}`;
    if (!asked.has(id)) {
      const pf = run(root, ["preflight", "--", "--for", "ticket", "--ticket", key, "--expect", id, "--json"]);
      if (pf.error === "npm-cli-not-found") noteToolMissing();
      asked.set(id, deployedFromPreflight(pf.json, pf.error, artifact?.kind === "theme"));
    }
    const ans = asked.get(id);
    const reason = ans.deployed === "NO" && !p.merged ? `${ans.reason}; ${O2_NOTE.replace("<KEY>", key)}` : ans.reason;
    rows.push({ ref: p.ref, artifact, deployed: ans.deployed, deployed_reason: `${id}: ${reason}` });
  }
  return { prs: [...rows, ...excludedRows, ...closed], chain_deployed: foldChain(rows), blockers: [...rows.filter((r) => r.deployed !== "YES").map(blockerLine), ...(standLines ?? [])], gaps,
    excluded: mergeExcluded(excluded) };
}
