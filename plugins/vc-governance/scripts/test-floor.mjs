#!/usr/bin/env node
/**
 * test-floor.mjs — runs the committed vc-governance suites and refuses a silent loss of tests (spec §15, §9 M8).
 *
 *   node test-floor.mjs            run every test/**\/*.test.mjs; exit 1 when a test fails, or when fewer tests ran
 *                                  than the committed floor in test/.test-count-floor
 *   node test-floor.mjs --update   run, then RAISE the floor to the count that ran (never lowers it); exit 1 on a failure
 *
 * The floor counts declared tests (a test skipped on one platform still counts; a deleted one does not). It is
 * written by this script, never by hand (no transcribed number): a deleted or emptied suite
 * lowers the count below it and turns CI red. Lowering it on purpose means deleting the file and running --update,
 * which shows in review.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_ROOT } from "../hooks/lib/catalogue.mjs";
import { checkArgs } from "./lib/args.mjs";

export const TEST_DIR = path.join(PLUGIN_ROOT, "test");
export const FLOOR_FILE = path.join(TEST_DIR, ".test-count-floor");

/** Every *.test.mjs under the test folder (recursive, sorted; no glob support needed from Node). */
export function testFiles(dir = TEST_DIR) {
  const out = [];
  for (const e of readdirSync(dir).sort()) {
    const p = path.join(dir, e);
    if (statSync(p).isDirectory()) out.push(...testFiles(p));
    else if (e.endsWith(".test.mjs")) out.push(p);
  }
  return out;
}

/** `# tests N`, `# pass N`, `# fail N` … from a TAP summary. */
export function tapSummary(text) {
  const n = (k) => {
    const m = new RegExp(`^# ${k} (\\d+)\\s*$`, "m").exec(text);
    return m ? Number(m[1]) : null;
  };
  return { tests: n("tests"), pass: n("pass"), fail: n("fail"), skipped: n("skipped"), todo: n("todo"), cancelled: n("cancelled") };
}

export function readFloor(file = FLOOR_FILE) {
  if (!existsSync(file)) return null;
  const v = Number(readFileSync(file, "utf8").trim());
  return Number.isInteger(v) && v >= 0 ? v : null;
}

function main(argv) {
  const bad = checkArgs(argv, { flags: ["--update"], usage: "usage: node test-floor.mjs [--update]" });
  if (bad !== null) return bad;
  const files = testFiles();
  if (!files.length) {
    console.error(`vc-governance: no *.test.mjs under ${TEST_DIR}`);
    return 1;
  }
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files], { cwd: path.resolve(PLUGIN_ROOT, "..", ".."), encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
  const s = tapSummary(r.stdout || "");
  if (s.tests === null) {
    console.error("vc-governance: the test run printed no TAP summary");
    return 1;
  }
  // skipped tests count: a platform skip (a symlink on Windows) is declared in the file, a lost test is not
  const ran = s.tests - (s.todo || 0);
  const floor = readFloor();
  const failed = r.status !== 0 || (s.fail || 0) > 0 || (s.cancelled || 0) > 0;
  if (argv.includes("--update")) {
    if (failed) {
      console.error("vc-governance: tests fail — the floor is not raised");
      return 1;
    }
    const next = Math.max(floor ?? 0, ran);
    writeFileSync(FLOOR_FILE, `${next}\n`);
    console.log(`vc-governance test floor: ${next} (${ran} ran${floor !== null && next === floor ? "; unchanged" : ""})`);
    return 0;
  }
  console.log(`vc-governance tests: ${ran} ran (${files.length} files), floor ${floor ?? "missing"}`);
  if (failed) return 1;
  if (floor === null) {
    console.error(`vc-governance: ${path.relative(PLUGIN_ROOT, FLOOR_FILE)} is missing — run: node plugins/vc-governance/scripts/test-floor.mjs --update`);
    return 1;
  }
  if (ran < floor) {
    console.error(`vc-governance: only ${ran} tests ran, the floor is ${floor} — a suite was lost`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
