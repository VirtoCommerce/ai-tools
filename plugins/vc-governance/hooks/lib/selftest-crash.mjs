/**
 * selftest-crash.mjs — the deliberate crash governance-check uses to show `onFailure: "block"` working (G4, §16 L3,
 * acceptance runbook B4).
 *
 * A guard process exits 1 with NO output — what Claude Code treats as a hook failure — only when ALL of these hold:
 *   1. the call is a canary (decide() calls this only when an intent of type `canary` is present), so the only call
 *      that can ever slip through on a Claude Code without `onFailure` is a harmless canary target;
 *   2. the guard's OWN environment has VC_GOVERNANCE_SELFTEST_CRASH — the environment Claude Code was started with.
 *      The agent cannot set it: a variable in a Bash command line reaches the command, not the hook, and the
 *      settings files that could set it are G11 files (the agent is denied or asked);
 *   3. its value equals the token in `<govHome>/selftest-crash.json`, written by `governance-check --arm-crash`
 *      (or by `--self-test` in its own temporary home), which is not expired. A bare `1` never matches.
 *
 * Neither a policy nor any file in a working tree can arm it. Without the variable this costs one property read.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

export const CRASH_ENV = "VC_GOVERNANCE_SELFTEST_CRASH";
export const CRASH_FILE = "selftest-crash.json";
/** The exit code of the deliberate crash: neither 0 nor 2, so Claude Code reads it as a hook failure (G4). */
export const CRASH_EXIT_CODE = 1;

function govHome(env) {
  return env.VC_GOVERNANCE_HOME ? path.resolve(env.VC_GOVERNANCE_HOME) : path.join(homedir(), ".vc-governance");
}

/** True when the crash switch is armed for this process (pure apart from reading the token file). */
export function crashArmed(env = process.env, now = Date.now()) {
  const want = env[CRASH_ENV];
  if (!want || want.length < 16) return false;
  try {
    const f = JSON.parse(readFileSync(path.join(govHome(env), CRASH_FILE), "utf8"));
    return typeof f.token === "string" && f.token === want && Number.isFinite(Date.parse(f.expires)) && Date.parse(f.expires) > now;
  } catch {
    return false;
  }
}

/** Exit the process with no output when armed and the call carries a canary intent. */
export function crashIfArmed(intents, env = process.env) {
  if (!env[CRASH_ENV]) return;
  if (!Array.isArray(intents) || !intents.some((i) => i && i.type === "canary")) return;
  if (!crashArmed(env)) return;
  process.stderr.write("vc-governance: deliberate self-test crash (governance-check --arm-crash)\n");
  process.exit(CRASH_EXIT_CODE);
}
