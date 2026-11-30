#!/usr/bin/env node
// PreToolUse hook — WARNS, never blocks, when a browser evaluate / run-code payload forges user input.
//
// Replaces `enforce-real-user.mjs` (removed 2026-11-30). That hook blocked everything outside an allow-list
// of read-only snippets, and so also refused a scroll, a throttled network, a failed request: every case
// that needed one ended BLOCKED / TEST_DEFECT. What it protected, and what is kept here, is one thing: a
// real user cannot click a disabled control, so a result obtained by forging the click proves nothing about
// the UI, and filing it as a bug wastes a review cycle (VCST-5100: a disabled Save is validation working).
//
// WHAT IT FLAGS — only input a user's hands cannot produce:
//   - a scripted `.click()` / `.dblclick()` / `.submit()` / `.requestSubmit()` in page JS
//   - `dispatchEvent` / `fireEvent` / a synthetic `new MouseEvent(...)` and kin
//   - removing `disabled` / `readonly` / `aria-disabled` / `inert`, or `.disabled = false`
//   - setting `.value` / `.checked` / `.selected` / `.selectedIndex`
//   - in browser_run_code_unsafe also `force: true` (a click past Playwright's actionability checks)
// Reads, measurement, scrolling, request interception, throttling and Playwright's own locator actions
// (a trusted click / fill) are never flagged: in run_code a `.click()` is the real thing, so only the
// arguments of the evaluate family (`evaluate`, `evaluateAll`, `evaluateHandle`, `$eval`, `$$eval`) are
// searched for page-JS patterns.
//
// WHAT IT DOES — nothing but tell the model. Exit 0 and no `permissionDecision`, so the call proceeds
// through the normal permission flow. The text rides `hookSpecificOutput.additionalContext` (Claude Code
// wraps it in a system reminder next to the tool result): `systemMessage` is shown to the USER only and
// stderr at exit 0 reaches nobody, so neither would warn the agent. A short `systemMessage` is added too,
// so the operator watching sees that a forged input was attempted.
//
// A deliberate tamper is declared with `/* @exploratory: <probe> — <reason> */` (/qa-exploratory, /qa-sbtm,
// skills/qa-sbtm/modern-web-attack-surface.md): the warning is skipped, and a finding from such a probe is
// a server/API-layer finding, never a UI defect.
//
// MIRROR NOTE: this file ships TWICE — `.claude/hooks/` and `plugins/vc-fix/hooks/` — and both are
// registered (`.claude/settings.json`, `plugins/vc-fix/hooks/hooks.json`). Change both in the same commit;
// nothing checks it. Fails OPEN: a hook bug must never get in the way of a test.
//
// Rule source: knowledge/agents/qa/browser-rules.md §Browser Interaction.

import { readFileSync } from "node:fs";

const EXPLORATORY = /@exploratory\b/;

// Page-JS patterns: [what to call it in the message, regex].
const PAGE_FORGERY = [
  ["a scripted .click() / .submit()", /\.(?:click|dblclick|submit|requestSubmit)\s*\(/],
  [
    "dispatchEvent / a synthetic event",
    /\b(?:dispatchEvent|fireEvent|initEvent)\b|\bnew\s+(?:Mouse|Keyboard|Pointer|Touch|Input|Focus|Submit|Custom)?Event\b/,
  ],
  [
    "removing disabled / readonly",
    /removeAttribute\s*\(\s*['"](?:disabled|readonly|aria-disabled|inert)['"]|\.(?:disabled|readOnly)\s*=\s*(?:false|!1|0)\b|setAttribute\s*\(\s*['"]aria-disabled['"]\s*,\s*['"]false['"]/,
  ],
  ["setting .value / .checked / .selected", /\.(?:value|checked|selected|selectedIndex)\s*=(?!=)/],
];

// run_code adds one Playwright-side forgery: a click that skips the actionability checks.
const FORCE_CLICK = /\bforce\s*:\s*true\b/;
// run_code: a locator's own dispatchEvent is a synthetic event too.
const LOCATOR_DISPATCH = /\.dispatchEvent\s*\(/;

const EVALUATE_FAMILY = /\.(?:evaluate|evaluateAll|evaluateHandle|\$eval|\$\$eval)\s*\(/g;

// The text between the parentheses of each evaluate-family call, by paren balancing (strings are not
// parsed: a stray paren inside one can only shorten or lengthen the slice, and the cost is a warning).
function evaluateArguments(code) {
  const out = [];
  for (const m of code.matchAll(EVALUATE_FAMILY)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    for (; i < code.length && depth > 0; i++) {
      if (code[i] === "(") depth++;
      else if (code[i] === ")") depth--;
    }
    out.push(code.slice(start, i));
  }
  return out;
}

function findForgery(toolName, js) {
  if (!js.trim() || EXPLORATORY.test(js)) return [];
  const found = new Set();
  if (/__browser_run_code_unsafe$/.test(toolName)) {
    if (FORCE_CLICK.test(js)) found.add("a click with force: true");
    if (LOCATOR_DISPATCH.test(js)) found.add("dispatchEvent / a synthetic event");
    for (const arg of evaluateArguments(js)) {
      for (const [label, re] of PAGE_FORGERY) if (re.test(arg)) found.add(label);
    }
  } else {
    for (const [label, re] of PAGE_FORGERY) if (re.test(js)) found.add(label);
  }
  return [...found];
}

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function extractJs(input) {
  if (!input || typeof input !== "object") return "";
  return String(input.function ?? input.code ?? input.expression ?? input.script ?? "");
}

function main() {
  const raw = readStdin();
  if (!raw.trim()) return;
  const event = JSON.parse(raw);
  const toolName = String(event.tool_name || "");
  if (!/__(browser_evaluate|browser_run_code_unsafe|evaluate_script)$/.test(toolName)) return;

  const found = findForgery(toolName, extractJs(event.tool_input));
  if (found.length === 0) return;

  const list = found.join("; ");
  const context =
    `This ${toolName.replace(/^mcp__.*?__/, "")} payload forges user input: ${list}. ` +
    "The call was NOT blocked. A real user cannot click a disabled control or type into a read-only field, " +
    "so a result obtained this way says nothing about the UI: a disabled Save means validation is working, " +
    "not that the UI is broken (VCST-5100). To test the UI, drive the real control with browser_click / " +
    "browser_type / browser_press_key, or with Playwright locator actions in browser_run_code_unsafe. " +
    "If this is a deliberate exploratory probe, label it `/* @exploratory: <probe> — <reason> */`; a finding " +
    "from it is a server/API-layer finding, never a UI defect.";
  process.stdout.write(
    JSON.stringify({
      systemMessage: `real-user rule: a browser payload forges input (${list}) — not blocked.`,
      hookSpecificOutput: { hookEventName: "PreToolUse", additionalContext: context },
    }),
  );
}

try {
  main();
} catch (err) {
  process.stderr.write(`warn-forged-input hook error: ${err?.message ?? err}\n`);
}
process.exit(0);
