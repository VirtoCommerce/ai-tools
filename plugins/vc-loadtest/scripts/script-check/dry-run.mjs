// scripts/script-check/dry-run.mjs — the script, run in Node before any smoke (vc-loadtest 0.5.0, harness-rules.md).
//
// Each group of model.json with a share runs ONE iteration in its own Node process (dry-run/child.mjs): the k6
// modules and the jslib URLs are stubs (dry-run/hooks.mjs), GraphQL answers come from this sprint's HAR by
// operationName (the answers without GraphQL errors first, in the order the walks saw them), Token gets a stub token —
// no password is needed, none is sent, nothing reaches the stand or Elasticsearch. It catches what would only show in
// CI: an exception (a broken binding, a missing import), a read of a conf.delay pause that does not exist, a request
// the HAR has no answer for, more than MAX_REQUESTS requests in one iteration (a loop), a failing check(). The child
// gets an empty environment and a time limit. The result goes into the state with the sha it ran at: `smoke` refuses
// unless dry-run passed at the branch head on a clean tree.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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

/**
 * Run every group once. `hars` are parsed HAR objects; `groups` defaults to every group of model.json with a share.
 * @returns {{ pass: boolean, profile: string, groups: object[], operationsInHar: number }}
 */
export function runDryRun({ loadTests, hars, groups = null, profile = "smoke", max = MAX_REQUESTS, timeoutMs = GROUP_TIMEOUT_MS, seed = 20261216 }) {
  const model = JSON.parse(readFileSync(join(loadTests, "model.json"), "utf8"));
  const names = groups || Object.entries(model.groups || {}).filter(([, g]) => g.share > 0).map(([n]) => n);
  const responses = harResponses(hars);
  const dir = mkdtempSync(join(tmpdir(), "vc-loadtest-dry-run-"));
  const results = [];
  try {
    for (const group of names) {
      const inFile = join(dir, `${group}.in.json`);
      const outFile = join(dir, `${group}.out.json`);
      writeFileSync(inFile, JSON.stringify({ loadTests, group, profile, max, seed, responses }));
      const r = spawnSync(process.execPath, ["--import", join(HERE, "dry-run", "register.mjs"), join(HERE, "dry-run", "child.mjs"), inFile, outFile], { cwd: dir, env: { NODE_NO_WARNINGS: "1" }, encoding: "utf8", timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 });
      if (existsSync(outFile)) results.push(JSON.parse(readFileSync(outFile, "utf8")));
      else results.push({ group, ok: false, requests: null, problems: [r.error && r.error.code === "ETIMEDOUT" ? `no end after ${Math.round(timeoutMs / 1000)} s — a loop that sends no request?` : `the run stopped: ${(r.stderr || "").trim().split("\n").slice(-2).join(" ") || `exit ${r.status}`}`] });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { pass: results.length > 0 && results.every((g) => g.ok), profile, groups: results, operationsInHar: Object.keys(responses).length };
}
