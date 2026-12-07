#!/usr/bin/env node
/**
 * bench.mjs — guard latency, as Claude Code pays it: one `node hooks/<guard>.mjs` process per call, stdin JSON in,
 * decision out (spec §8.3 latency budget, §9 M7, acceptance runbook B3).
 *
 *   node bench.mjs [--runs N] [--builtin]
 *
 * Rows: the built-in self-test sample, plus the committed corpus (`test/corpus/*.json`, run through
 * test/lib/guard-harness.mjs's throwaway projects) when this copy has it (`--builtin`: the sample only). Each row runs
 * N times (default 5), one process at a time, in a sandbox (temporary HOME and governance home). Prints p50 / p95 per
 * guard and exits 1 when any guard's p95 exceeds GUARD_P95_MS (budgets.mjs), or a guard is missing or crashes.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GUARD_P95_MS } from "../hooks/lib/budgets.mjs";
import { checkArgs } from "./lib/args.mjs";
import { builtInRows, corpusRun, guardForTool, guardNames, loadCorpora, loadHarness, makeSandbox, runGuard } from "./lib/guard-runner.mjs";

const RUNS_DEFAULT = 5;

/** The p-th percentile (nearest rank) of a list of numbers. */
export function percentile(values, p) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * s.length);
  return s[Math.min(s.length, Math.max(1, rank)) - 1];
}

/**
 * Time every row `runs` times, sequentially (one process at a time, as Claude Code runs one call's guard).
 * Returns { perGuard: {guard: {samples, p50, p95, crashes, missing}}, rows, source }.
 */
export async function bench({ runs = RUNS_DEFAULT, builtin = false } = {}) {
  const sb = makeSandbox();
  const h = builtin ? null : await loadHarness();
  const corpora = h ? loadCorpora() : [];
  const world = corpora.length ? new h.World() : null;
  try {
    const rows = [...builtInRows(sb), ...(world ? corpora.flatMap((c) => c.rows.map((row) => corpusRun(h, world, c, row))) : [])];
    const source = world ? `the built-in sample and test/corpus (${corpora.map((c) => c.name).join(", ")})` : "the built-in sample";
    const perGuard = Object.fromEntries(guardNames().map((g) => [g, { samples: [], crashes: 0, missing: false }]));
    for (const row of rows) {
      const guard = row.guard || guardForTool(row.tool);
      if (!guard || !perGuard[guard] || perGuard[guard].missing) continue;
      for (let i = 0; i < runs; i++) {
        const r = runGuard({ tool: row.tool, toolInput: row.toolInput, cwd: row.cwd || sb.project, env: row.env || sb.env, guard });
        if (r.missing) {
          perGuard[guard].missing = true;
          break;
        }
        if (r.status !== 0) perGuard[guard].crashes++;
        perGuard[guard].samples.push(r.ms);
      }
    }
    for (const g of Object.values(perGuard)) {
      g.p50 = percentile(g.samples, 50);
      g.p95 = percentile(g.samples, 95);
    }
    return { perGuard, rows: rows.length, source };
  } finally {
    sb.cleanup();
    if (world) world.cleanup();
  }
}

const USAGE = "usage: node bench.mjs [--runs N] [--builtin]";

async function main(argv) {
  const bad0 = checkArgs(argv, { flags: ["--builtin"], values: ["--runs"], usage: USAGE });
  if (bad0 !== null) return bad0;
  const i = argv.indexOf("--runs");
  const runs = i >= 0 ? Math.max(1, Number(argv[i + 1]) || RUNS_DEFAULT) : RUNS_DEFAULT;
  const r = await bench({ runs, builtin: argv.includes("--builtin") });
  console.log(`vc-governance bench — ${r.rows} rows from ${r.source}, ${runs} runs each, budget p95 ≤ ${GUARD_P95_MS} ms (${process.platform}, node ${process.versions.node})`);
  let bad = false;
  for (const [guard, g] of Object.entries(r.perGuard)) {
    if (g.missing) {
      bad = true;
      console.log(`  FAIL ${guard}: not present`);
      continue;
    }
    if (!g.samples.length) {
      console.log(`  --   ${guard}: no row routes here`);
      continue;
    }
    const over = g.p95 > GUARD_P95_MS;
    if (over || g.crashes) bad = true;
    console.log(`  ${over || g.crashes ? "FAIL" : "ok  "} ${guard}: n=${g.samples.length} p50=${g.p50.toFixed(1)} ms p95=${g.p95.toFixed(1)} ms${g.crashes ? ` — ${g.crashes} crash(es)` : ""}`);
  }
  return bad ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
