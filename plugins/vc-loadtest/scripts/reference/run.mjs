// scripts/reference/run.mjs — §11a item 8, offline half: run.json carries the engine fields and the reset id.
// Runs the plugin's real labelRun/checkRunJson (scripts/run.mjs) on fixtures; when the harness clone is reachable
// (VC_LOADTEST_HARNESS, or ../vc-loadtests beside the ai-tools checkout) it also runs the harness's real
// write-run-json.mjs on the fixture inputs and checks what it wrote.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRunJson, labelRun } from "../run.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, "..", "..", "fixtures", "reference", "run-json-engine");
const read = (n) => JSON.parse(readFileSync(join(FIX, n), "utf8"));
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith("_")));

function harnessRoot() {
  const candidates = [process.env.VC_LOADTEST_HARNESS, resolve(HERE, "..", "..", "..", "..", "..", "vc-loadtests")].filter(Boolean);
  return candidates.find((c) => existsSync(join(c, "K6_Platform", "pipeline", "write-run-json.mjs"))) || null;
}

const engineFields = (run) => ({ k6Version: Boolean(run.k6?.version), imageSha256: Boolean(run.k6?.imageSha256), httpProtocol: Object.keys(run.k6?.httpProtocols || {}).join(",") || null, resetId: run.resetId });

/**
 * §11a item 4, offline half: a session drops after the dispatch; `run.mjs resume` finds the run (by id from state, or by
 * run-name with --run-id when the state never had it), waits, registers, and hands over to /loadtest-report. The real
 * run.mjs runs as a child process against a FAKE $VC_RUN that answers only the gh calls run.mjs makes (run list, run
 * view, run download, the artifacts API) and logs every call, so the case also proves nothing is dispatched again.
 */
const FAKE_SHIM = String.raw`
const fs = require("fs"); const path = require("path");
const args = process.argv.slice(2); const dir = process.env.FAKE_DIR;
fs.appendFileSync(path.join(dir, "calls.ndjson"), JSON.stringify(args) + "\n");
const runs = JSON.parse(fs.readFileSync(path.join(dir, "runs.json"), "utf8"));
const [tool, a, b] = args;
if (tool !== "gh") { process.stderr.write("fake: only gh is served\n"); process.exit(64); }
if (a === "run" && b === "list") { process.stdout.write(JSON.stringify(runs)); process.exit(0); }
if (a === "run" && b === "view") {
  const r = runs.find((x) => String(x.databaseId) === args[3]);
  if (!r) process.exit(1);
  if (args.includes("--log")) { process.stdout.write("Run test	k6 exit code: 0\n"); process.exit(0); }
  process.stdout.write(JSON.stringify({ status: r.status, conclusion: r.conclusion, headSha: r.headSha, url: r.url })); process.exit(0);
}
if (a === "run" && b === "download") {
  const to = args[args.indexOf("-D") + 1]; const name = args[args.indexOf("-n") + 1];
  const src = path.join(dir, "artifacts", name);
  if (!fs.existsSync(src)) { process.stderr.write("no artifact\n"); process.exit(1); }
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(src)) fs.copyFileSync(path.join(src, f), path.join(to, f));
  process.exit(0);
}
process.stderr.write("fake: not served " + args.join(" ") + "\n"); process.exit(1);
`;

function resumeEnv({ runId, inState }) {
  const root = mkdtempSync(join(tmpdir(), "vc-lt-resume-"));
  spawnSync("git", ["init", "-q", root]);
  spawnSync("git", ["-C", root, "remote", "add", "origin", "https://github.com/VirtoCommerce/vc-loadtests.git"]);
  const fake = join(root, ".fake");
  mkdirSync(join(fake, "artifacts", `loadtest-${runId}`), { recursive: true });
  const sha = "0123456789abcdef0123456789abcdef01234567";
  writeFileSync(join(fake, "runs.json"), JSON.stringify([{ databaseId: 4242, displayTitle: `loadtest ${runId}`, status: "completed", conclusion: "success", headSha: sha, headBranch: "main", createdAt: "2026-12-06T00:00:00Z", workflowName: "Load test", url: "https://example.invalid/runs/4242" }]));
  const run = { ...strip(read("run.json")), runId, profile: "sprint-closed", k6: { ...strip(read("run.json")).k6, exitCode: 0, thresholdsBreached: false, thresholdFactor: 1 } };
  writeFileSync(join(fake, "artifacts", `loadtest-${runId}`, "run.json"), JSON.stringify(run));
  writeFileSync(join(fake, "artifacts", `loadtest-${runId}`, "summary.json"), JSON.stringify({ schemaVersion: 1, kind: "vc-loadtest-summary", profile: "sprint-closed", metrics: {} }));
  writeFileSync(join(fake, "shim.cjs"), FAKE_SHIM);
  const stand = strip(read("stand.json"));
  if (inState) {
    mkdirSync(join(root, ".vc-loadtest"), { recursive: true });
    // Exactly what `run.mjs start` writes right after a successful dispatch — the listing never came back (session dropped).
    writeFileSync(join(root, ".vc-loadtest", "state.json"), JSON.stringify({ schemaVersion: 1, chain: { id: "c1", profile: "sprint", run: { runId, status: "running" } }, runs: { [runId]: { runId, profile: "sprint-closed", repo: "VirtoCommerce/vc-loadtests", sha, dispatchedAt: "2026-12-06T00:00:00Z", githubRunId: null, url: null, status: "dispatched", stand } }, lastRunId: runId }));
  }
  const runScript = join(HERE, "..", "run.mjs");
  const call = (...a) => {
    const r = spawnSync(process.execPath, [runScript, ...a], { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME, VC_RUN: join(fake, "shim.cjs"), FAKE_DIR: fake, VC_FIX_HOME: root } });
    let json = null;
    try { json = JSON.parse(r.stdout); } catch { json = null; }
    return { code: r.status, json };
  };
  const calls = () => (existsSync(join(fake, "calls.ndjson")) ? readFileSync(join(fake, "calls.ndjson"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const state = () => JSON.parse(readFileSync(join(root, ".vc-loadtest", "state.json"), "utf8"));
  return { root, call, calls, state, done: () => rmSync(root, { recursive: true, force: true }) };
}

async function resumeCases() {
  const out = [];
  const dispatched = (cs) => cs.some((c) => String(c[0]).startsWith("loadtest-dispatch") || (c[0] === "gh" && c[1] === "workflow"));
  { // (a) the run is in the state, without a GitHub id: resume finds it by run-name, sees it completed, registers it
    const env = resumeEnv({ runId: "lt-sprint-closed-resume-a", inState: true });
    try {
      const first = env.call("resume", "--once");
      const second = env.call("resume");
      const st = env.state();
      const fp = join(env.root, "test-results", "lt-sprint-closed-resume-a", "run.json");
      if (!existsSync(fp)) throw new Error(`resume a: no run folder; first=${JSON.stringify(first.json)} second=${JSON.stringify(second.json)} calls=${JSON.stringify(env.calls())}`);
      const folder = JSON.parse(readFileSync(fp, "utf8"));
      const pass = first.json?.status === "completed" && first.json?.githubRunId === 4242 && second.json?.status === "registered"
        && /\/loadtest-report lt-sprint-closed-resume-a/.test(second.json?.next || "") && st.runs["lt-sprint-closed-resume-a"].status === "registered"
        && st.chain.run.status === "done" && folder.resetId === "api-inv-1a2b3c4d-v1" && !dispatched(env.calls());
      out.push({ id: "run-4-resume", item: "11a-4", title: "a dropped session after the dispatch: resume finds the run by run-name, registers it with the stand label and hands over to /loadtest-report — nothing dispatched again", expected: "completed (gh id 4242) → registered → next /loadtest-report; resetId from the stand at the launch; chain step done; no dispatch call", actual: `${first.json?.status} (${first.json?.githubRunId}) → ${second.json?.status} → ${second.json?.next}; resetId ${folder.resetId}; chain ${st.chain.run.status}; dispatch calls ${dispatched(env.calls())}`, pass });
    } finally { env.done(); }
  }
  { // (b) the state never had it (another machine): resume --run-id finds it by run-name in the harness's runs
    const env = resumeEnv({ runId: "lt-sprint-closed-resume-b", inState: false });
    try {
      const r = env.call("resume", "--run-id", "lt-sprint-closed-resume-b");
      const pass = r.json?.status === "registered" && existsSync(join(env.root, "test-results", "lt-sprint-closed-resume-b", "run.json")) && env.state().runs["lt-sprint-closed-resume-b"].foundByName === true && !dispatched(env.calls());
      out.push({ id: "run-4-resume-by-name", item: "11a-4", title: "resume --run-id for a run this folder never recorded: found by run-name, registered (resetId unknown: no stand known)", expected: "registered, foundByName, no dispatch call", actual: `${r.json?.status}; foundByName ${env.state().runs["lt-sprint-closed-resume-b"]?.foundByName}; dispatch calls ${dispatched(env.calls())}`, pass });
    } finally { env.done(); }
  }
  { // control: no such run anywhere — a clear stop, nothing dispatched, nothing registered
    const env = resumeEnv({ runId: "lt-sprint-closed-resume-c", inState: false });
    try {
      const r = env.call("resume", "--run-id", "lt-does-not-exist");
      const pass = r.code === 2 && /neither in .vc-loadtest\/state.json nor in the harness/.test(r.json?.error || "") && !existsSync(join(env.root, "test-results")) && !dispatched(env.calls());
      out.push({ id: "run-4-resume-control", item: "11a-4", title: "control: a run id nobody knows — resume stops with the reason, dispatches nothing, registers nothing", expected: "exit 2 with the reason; no dispatch; no run folder", actual: `exit ${r.code}: ${r.json?.error}`, pass });
    } finally { env.done(); }
  }
  return out;
}

export async function cases() {
  const out = [...(await resumeCases())];
  const stand = strip(read("stand.json"));
  const run = strip(read("run.json"));

  const labelled = labelRun(run, stand);
  const c = checkRunJson(labelled);
  out.push({ id: "8a", item: "11a-8", title: "registered run.json carries k6 version, image sha256, HTTP protocol, golden reset id", expected: { ok: true, ...{ k6Version: true, imageSha256: true, httpProtocol: "HTTP/2.0", resetId: "api-inv-1a2b3c4d-v1" } }, actual: { ok: c.ok, ...engineFields(labelled) }, pass: c.ok && labelled.resetId === "api-inv-1a2b3c4d-v1" && engineFields(labelled).httpProtocol === "HTTP/2.0" });

  // Controls: the check must notice what is missing, and must refuse a format it does not know.
  const noSha = labelRun({ ...run, k6: { ...run.k6, imageSha256: null } }, stand);
  const c2 = checkRunJson(noSha);
  out.push({ id: "8b", item: "11a-8", title: "control: a run.json without the image sha256 is flagged", expected: { ok: false, missing: ["k6.imageSha256"] }, actual: { ok: c2.ok, missing: c2.missing }, pass: !c2.ok && c2.missing.includes("k6.imageSha256") });
  const noStand = labelRun(run, null);
  const c3 = checkRunJson(noStand);
  out.push({ id: "8c", item: "11a-8", title: "control: a run without /loadtest-stand gets resetId unknown (its own line, §7.1)", expected: { resetId: "unknown" }, actual: { resetId: noStand.resetId, ok: c3.ok }, pass: noStand.resetId === "unknown" });
  const c4 = checkRunJson({ ...run, schemaVersion: 2 });
  out.push({ id: "8d", item: "11a-8", title: "control: an unknown run.json schemaVersion is refused and named (§2.4)", expected: { refused: true }, actual: { refused: Boolean(c4.refused) }, pass: Boolean(c4.refused) && /schemaVersion 2/.test(c4.refused) });
  out.push({ id: "8e", item: "11a-8", title: "a smoke made to fail on purpose (thresholdFactor) is never official", expected: { official: false }, actual: { official: labelled.official }, pass: labelled.official === false });

  const h = harnessRoot();
  if (!h) {
    out.push({ id: "8f", item: "11a-8", title: "harness write-run-json.mjs on fixture inputs (skipped: no harness clone found)", expected: "skipped", actual: "skipped", pass: true, skipped: true });
  } else {
    const inputs = read("harness-inputs.json");
    const dir = mkdtempSync(join(tmpdir(), "vc-lt-runjson-"));
    try {
      writeFileSync(join(dir, "summary.json"), JSON.stringify(inputs.summary));
      writeFileSync(join(dir, "systeminfo.json"), JSON.stringify(inputs.systeminfo));
      const r = spawnSync(process.execPath, [join(h, "K6_Platform", "pipeline", "write-run-json.mjs")], { cwd: h, encoding: "utf8", env: { PATH: process.env.PATH, ...inputs.env, RESULTS_DIR: dir } });
      const written = r.status === 0 ? JSON.parse(readFileSync(join(dir, "run.json"), "utf8")) : null;
      const f = written ? engineFields(labelRun(written, stand)) : null;
      out.push({ id: "8f", item: "11a-8", title: "the harness's real write-run-json.mjs on fixture inputs, then labelled", expected: { k6Version: true, imageSha256: true, httpProtocol: "HTTP/2.0", resetId: "api-inv-1a2b3c4d-v1", status: "complete" }, actual: written ? { ...f, status: written.status } : { error: r.stderr.trim() }, pass: Boolean(f && f.k6Version && f.imageSha256 && f.httpProtocol === "HTTP/2.0" && f.resetId === "api-inv-1a2b3c4d-v1" && written.status === "complete") });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return out;
}
