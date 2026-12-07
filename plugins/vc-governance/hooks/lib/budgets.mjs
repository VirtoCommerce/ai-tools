/**
 * budgets.mjs — every number the spec fixes for vc-governance, named ONCE.
 *
 * No other module holds a copy: a guard, the generator, the log and the tests import from here. The spec
 * (`docs/superpowers/specs/2026-11-30-vc-governance-design.md`) is the source of each value; the section is
 * named beside it. Changing a value here is a spec change first.
 */

/** Rendered rules core, hard limit (G3, §15 injection tests). */
export const CORE_MAX_CHARS = 8_000;

/** Claude Code's cap on hook additionalContext; the core stays under it with room (G3, §1, §16 L13). */
export const CONTEXT_CAP_CHARS = 10_000;

/** PreToolUse guard registration `timeout`, in SECONDS — Claude Code's unit (G4; the default is 600). */
export const GUARD_TIMEOUT_S = 5;

/** SessionStart / SubagentStart inject registration `timeout`, in SECONDS (G22: fetch bound 5 s, hook 15 s). */
export const INJECT_TIMEOUT_S = 15;

/** A guard answers within this at the 95th percentile on a developer laptop (§8.3 latency budget, M7). */
export const GUARD_P95_MS = 150;

/** A commit diff larger than this is not scanned: `ask` "too large to scan" (G21). */
export const COMMIT_SCAN_MAX_BYTES = 2 * 1024 * 1024;

/** A commit diff that takes longer than this to read is not scanned: `ask` (G21). */
export const COMMIT_SCAN_MAX_MS = 3_000;

/** One decisions-<YYYY-MM>.jsonl file stops growing at this size, with one `log-full` line (G16). */
export const LOG_FILE_MAX_BYTES = 10 * 1024 * 1024;

/** Decision log files older than this are deleted at SessionStart (G16: "older than three months"). */
export const LOG_RETENTION_DAYS = 90;

/** A cached policy older than this is named in every session's start message (G22). */
export const POLICY_CACHE_STALE_DAYS = 7;

/** The policy fetch is bounded at this; a slower fetch is killed and the cache stays in force (G22). */
export const POLICY_FETCH_TIMEOUT_MS = 5_000;

/**
 * Largest hook stdin a guard reads. Not a spec number: a Write tool call carries the whole file, so the bound
 * is generous; a larger input fails closed (deny) rather than being half-read.
 */
export const STDIN_MAX_BYTES = 64 * 1024 * 1024;

/** Length of the salted args hash and of the project id in the decision log, in hex characters (G16). */
export const HASH_HEX_CHARS = 16;

/** The first Claude Code version that honours a hook registration's `"onFailure": "block"` (G4, §16 L3). */
export const ONFAILURE_MIN_CLAUDE_VERSION = "2.1.295";

/** Oldest Node major a hook runs on — built-ins only, no install (architecture §Hard constraints). */
export const NODE_MIN_MAJOR = 18;

/** governance-check summarises the decisions log over this many days (§8.6 step 6). */
export const LOG_SUMMARY_DAYS = 14;
