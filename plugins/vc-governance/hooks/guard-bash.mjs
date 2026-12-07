#!/usr/bin/env node
/**
 * guard-bash.mjs — PreToolUse guard for the Bash and PowerShell tools (spec G4, G5, G8, G9, G11, G12, G21).
 *
 * This entry has NO imports. Its fast path reads stdin and exits 0 at once when the command names none of the
 * shell guard's triggers, without loading the parser — so a broken or slow parser can never block an unrelated
 * command (§15: "a command with no trigger is allowed even when the parser cannot load"). Only a line that names a
 * trigger loads ./lib/bash-guard.mjs, which parses, normalises, decides, logs and prints.
 *
 * Fails closed (§15, architecture §Hook I/O): empty stdin or invalid JSON ⇒ deny; the library cannot load, or throws,
 * while the line names a trigger ⇒ deny. The registration carries "onFailure": "block" and a 5 s timeout.
 *
 * TRIGGER is the vocabulary of what the guard reads: the command names of its families (git, gh, the vc-init bridge,
 * HTTP clients, package runners and the interpreters that run listed scripts, nested shells, encoders that hide a
 * name) and the distinctive tokens of the G11 path shapes. test/guard-bash.test.mjs fails when a floor path shape
 * (catalogue/floor.json) or a tool the corpus names is not matched here.
 */

export const TRIGGER = new RegExp(
  [
    // command names (whole words; quotes and escapes are removed before the test)
    "(?:^|[^A-Za-z0-9_-])(?:git|gh|curl|wget|iwr|irm|npm|npx|pnpm|pnpx|yarn|node|nodejs|tsx|ts-node|bun|deno|pwsh|powershell|cmd|eval|iex|base64|xxd|vc-run)(?:\\.exe|\\.cmd)?(?![A-Za-z0-9_-])",
    "invoke-(?:webrequest|restmethod|expression)",
    "start-process",
    "vc_run",
    "run\\.mjs",
    // encodings that hide a word: $'\x67it', \147, g
    "\\$'",
    "\\\\x[0-9a-f]{2}",
    "\\\\[0-7]{3}",
    "\\\\u[0-9a-f]{4}",
    // G11 path shapes (catalogue/floor.json paths)
    "\\.claude",
    "\\.mcp\\.json",
    "project-profile",
    "\\.git[\\\\/]",
    "vc-secrets",
    "\\.vc-governance",
    "mcp-playwright",
    "[\\\\/]hooks(?:[\\\\/]|$)",
    "settings(?:\\.local)?\\.json",
    "vc-governance\\.json",
  ].join("|"),
  "i",
);

/**
 * A command NAME the line assembles at run time (spec G4: a form it cannot classify asks): the command-word position
 * of a simple command — the start of the line or of a list / pipeline / group / substitution element, after keywords
 * and env assignments — holds a parameter expansion, a substitution or a backtick (`G=gi; ${G}t push`, `g${X}it`,
 * `$(printf git) push`); a wrapper that runs its argument vector has one in any later word of its element
 * (`sudo -u x $G push`); or PowerShell calls / dot-sources an expression (`& ('g'+'it')`, `. $x`). Only those
 * positions count: `ls $HOME` stays on the fast path. The parser then resolves the name or, when it cannot, the
 * normaliser asks. A linear scan, not a regular expression: a nested-quantifier pattern backtracks exponentially on a
 * long line, and the fast path must stay fast.
 */
const HEAD_SKIP = new Set("then do else elif if while until ! { ( time".split(" "));
const HEAD_WRAPPERS = new Set(
  "exec command builtin env sudo doas nohup nice ionice setsid stdbuf xargs timeout gtimeout watch chronic unbuffer strace ltrace runuser chroot busybox flock script su parallel ssh".split(" "),
);
const PWSH_CALL = /(?:^|[;|({\n\r\s]|&&)[&.]\s*[($'"]/;
const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*\+?=/;
const isDyn = (t) => t.includes("$") || t.includes("`");

export function dynamicHead(command) {
  const s = String(command);
  if (!s.includes("$") && !s.includes("`") && !s.includes("(")) return false;
  if (PWSH_CALL.test(s)) return true;
  for (const seg of s.split(/[;&|({\n\r]/)) {
    const toks = seg.split(/[ \t]+/).filter(Boolean);
    let k = 0;
    while (k < toks.length && (HEAD_SKIP.has(toks[k]) || ASSIGN.test(toks[k]))) k++;
    if (k >= toks.length) continue;
    if (isDyn(toks[k])) return true;
    const name = toks[k].replace(/^.*[\\/]/, "").replace(/^["'\\]+|["']+$/g, "").toLowerCase();
    if (HEAD_WRAPPERS.has(name) && toks.slice(k + 1).some(isDyn)) return true;
  }
  return false;
}

/** The trigger test: on the raw line and on the line with quotes and escape characters removed; or a dynamic name. */
export function hasTrigger(command) {
  const s = String(command);
  return TRIGGER.test(s) || TRIGGER.test(s.replace(/[\\`^'"]/g, "")) || dynamicHead(s);
}

const DENY = (cls) =>
  JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      // same text as hook-io.mjs failClosedReason (this file imports nothing before the fast path)
      permissionDecisionReason: `vc-governance could not check this call (${cls}) — it is blocked; ${
        cls === "guard-load" ? "the plugin install is damaged — update or reinstall vc-governance, then run governance-check" : "run /vc-governance:governance-check"
      }`,
    },
  }) + "\n";

function denyAndExit(cls) {
  process.stdout.write(DENY(cls), () => process.exit(0));
}

async function main(raw) {
  let input = null;
  try {
    input = JSON.parse(raw);
  } catch {
    input = null;
  }
  const command = input && typeof input === "object" && input.tool_input && input.tool_input.command;
  if (typeof command === "string" && !hasTrigger(command)) process.exit(0); // fast path: nothing to read
  let lib;
  try {
    lib = await import("./lib/bash-guard.mjs");
  } catch {
    return denyAndExit("guard-load");
  }
  try {
    await lib.run({ raw, triggerRe: TRIGGER, dynamicHead });
  } catch {
    denyAndExit("guard-error");
  }
}

// Run as the hook (node guard-bash.mjs); a test that imports TRIGGER does not start the reader.
const isMain = typeof process.argv[1] === "string" && /(^|[\\/])guard-bash\.mjs$/.test(process.argv[1]);
if (isMain) {
  const chunks = [];
  process.stdin.on("data", (c) => chunks.push(c));
  process.stdin.on("error", () => denyAndExit("stdin-unreadable"));
  process.stdin.on("end", () => {
    main(Buffer.concat(chunks).toString("utf8")).catch(() => denyAndExit("guard-error"));
  });
}
