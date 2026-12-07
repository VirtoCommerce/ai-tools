#!/usr/bin/env node
/**
 * gen-hooks.mjs — writes hooks/hooks.json from catalogue/tools.json (spec G26, §15 Matcher drift).
 *
 *   node scripts/gen-hooks.mjs           write hooks/hooks.json
 *   node scripts/gen-hooks.mjs --check   exit 1, with the first differing lines, when hooks/hooks.json differs
 *
 * hooks.json is never hand-edited. PreToolUse: one registration per tools.json family, in file order, each with
 * "onFailure": "block" and the guard timeout (G4) — a guard that cannot start, crashes or times out blocks the
 * call. SessionStart / SubagentStart run inject-rules.mjs with the event as an argument and NO onFailure: the
 * injection fails open (G3). Output is deterministic: fixed key order, 2-space JSON, trailing newline.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { GUARD_TIMEOUT_S, INJECT_TIMEOUT_S } from "../hooks/lib/budgets.mjs";
import { PLUGIN_ROOT, families as catalogueFamilies, matcherFor, validateRules } from "../hooks/lib/catalogue.mjs";
import { checkArgs } from "./lib/args.mjs";

export const HOOKS_JSON = join(PLUGIN_ROOT, "hooks", "hooks.json");

/** The inject registrations: event → the argument inject-rules.mjs takes (G3). */
export const INJECT_EVENTS = Object.freeze({ SessionStart: "session", SubagentStart: "subagent" });

function command(script, arg) {
  return `node "\${CLAUDE_PLUGIN_ROOT}/hooks/${script}"${arg ? ` ${arg}` : ""}`;
}

/** The hooks.json object for a families map (pure). */
export function buildHooks(fams = catalogueFamilies()) {
  const seen = new Map();
  for (const [name, fam] of Object.entries(fams)) {
    for (const t of fam.tools) {
      const key = fam.kind === "mcp" ? `mcp:${t}` : t;
      if (seen.has(key)) throw new Error(`catalogue/tools.json: ${t} is in both ${seen.get(key)} and ${name}`);
      seen.set(key, name);
    }
  }
  const preToolUse = Object.values(fams).map((fam) => ({
    matcher: matcherFor(fam),
    hooks: [{ type: "command", command: command(fam.guard), timeout: GUARD_TIMEOUT_S, onFailure: "block" }],
  }));
  const hooks = { PreToolUse: preToolUse };
  for (const [event, arg] of Object.entries(INJECT_EVENTS)) {
    hooks[event] = [{ hooks: [{ type: "command", command: command("inject-rules.mjs", arg), timeout: INJECT_TIMEOUT_S }] }];
  }
  return { hooks };
}

/** The exact file text (pure). */
export function renderHooks(fams) {
  return JSON.stringify(buildHooks(fams), null, 2) + "\n";
}

function firstDiff(a, b) {
  const x = a.split("\n");
  const y = b.split("\n");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) return `line ${i + 1}:\n  hooks.json: ${x[i] ?? "<end of file>"}\n  generated:  ${y[i] ?? "<end of file>"}`;
  }
  return "";
}

const USAGE = "usage: node scripts/gen-hooks.mjs [--check]";

function main(argv) {
  const bad = checkArgs(argv, { flags: ["--check"], usage: USAGE });
  if (bad !== null) return bad;
  // a malformed catalogue row turns every matching call into a fail-closed deny: refuse it here, before it ships
  const errors = validateRules();
  if (errors.length) {
    console.error(`catalogue/rules.json is invalid:\n  ${errors.join("\n  ")}`);
    return 1;
  }
  const want = renderHooks();
  if (argv.includes("--check")) {
    let have = null;
    try {
      have = readFileSync(HOOKS_JSON, "utf8");
    } catch {
      /* missing */
    }
    if (have === want) {
      console.log("hooks/hooks.json matches catalogue/tools.json");
      return 0;
    }
    console.error(
      have === null
        ? "hooks/hooks.json is missing — run: node plugins/vc-governance/scripts/gen-hooks.mjs"
        : `hooks/hooks.json differs from the generator's output (${firstDiff(have, want)})\n` +
            "Never hand-edit it: change catalogue/tools.json, then run: node plugins/vc-governance/scripts/gen-hooks.mjs",
    );
    return 1;
  }
  writeFileSync(HOOKS_JSON, want);
  console.log("wrote hooks/hooks.json");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
