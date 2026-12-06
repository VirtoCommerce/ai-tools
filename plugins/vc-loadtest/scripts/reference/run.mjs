// scripts/reference/run.mjs — §11a item 8, offline half: run.json carries the engine fields and the reset id.
// Runs the plugin's real labelRun/checkRunJson (scripts/run.mjs) on fixtures; when the harness clone is reachable
// (VC_LOADTEST_HARNESS, or ../vc-loadtests beside the ai-tools checkout) it also runs the harness's real
// write-run-json.mjs on the fixture inputs and checks what it wrote.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

export async function cases() {
  const out = [];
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
