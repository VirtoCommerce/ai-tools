// Spec §15 "Replay" (G16): a logged line plus the policy commit it names reproduces decide()'s decision; the line
// holds structural fields and a salted hash only. The governance home is a temp dir; nothing touches ~.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "../hooks/lib/decide.mjs";
import { appendDecision, logPath, pruneLogs } from "../hooks/lib/log.mjs";
import { LOG_FILE_MAX_BYTES } from "../hooks/lib/budgets.mjs";

let home;
let env;
const NOW = new Date("2026-12-07T10:00:00Z");
const ctxBase = () => ({ env, now: NOW, projectId: "0123456789abcdef", session: "s-1" });

// The policies a log line can name, by commit (stands in for the policy cache).
const POLICIES = {
  c0ffee1: { schema: "virto-agent-governance/1", modes: { "git.push.force": "enforce" }, tracker: { transitionPolicy: "ask" } },
};

before(() => {
  home = mkdtempSync(join(tmpdir(), "vcg-replay-"));
  env = { VC_GOVERNANCE_HOME: home };
});
after(() => rmSync(home, { recursive: true, force: true }));

function readLines(path) {
  return readFileSync(path, "utf8").trim().split("\n").map((l) => JSON.parse(l));
}

test("a log line + its policy reproduces the decision", () => {
  const secretBody = "do-not-log-this-free-text";
  const input = { tool_name: "Bash", session_id: "s-1", tool_input: { command: `git push -f origin main # ${secretBody}` } };
  const intents = [
    { type: "git.push", force: true, refs: [{ dst: "main", kind: "branch", branch: "main", branchClass: "protected" }], repo: "example-org/app" },
    { type: "git.local", op: "rebase" },
  ];
  const ctx = { ...ctxBase(), policy: POLICIES.c0ffee1, policySource: { source: "https://example.com/policy", commit: "c0ffee1" }, override: { rules: { "git.local": "report" } } };
  const verdict = decide(intents, ctx);
  assert.equal(verdict.emit, "deny");
  const res = appendDecision(ctx, { tool: "Bash", matches: verdict.matches, input });
  assert.equal(res.ok, true);
  const lines = readLines(res.path);
  assert.equal(lines.length, verdict.matches.length);
  const text = readFileSync(res.path, "utf8");
  assert.equal(text.includes(secretBody), false, "free text never reaches the log");
  for (const line of lines) {
    assert.deepEqual(Object.keys(line).sort(), ["argsHash", "decision", "intent", "mode", "modeSource", "policy", "rule", "session", "t", "tool"]);
    assert.match(line.argsHash, /^[0-9a-f]{16}$/);
    assert.equal(line.session, "s-1");
    // Replay: the policy the line names, plus the person's override when the line says the mode came from it.
    const policy = POLICIES[line.policy.commit];
    const override = line.modeSource === "override" ? { rules: { [line.rule]: line.mode } } : undefined;
    const again = decide([line.intent], { policy, override });
    const m = again.matches.find((x) => x.id === line.rule);
    assert.ok(m, line.rule);
    assert.equal(m.effective, line.decision, line.rule);
    assert.equal(m.mode, line.mode, line.rule);
  }
  assert.ok(lines.some((l) => l.rule === "git.push.force" && l.decision === "deny" && l.modeSource === "policy"));
  assert.ok(lines.some((l) => l.rule === "git.push.protected-branch" && l.decision === "would-deny"));
});

test("the same args hash for the same input, a different one for different input; salt is 0600", () => {
  const m = decide([{ type: "git.unclassified", reason: "x" }]).matches;
  const a = appendDecision(ctxBase(), { tool: "Bash", matches: m, input: { tool_input: { command: "a" } } });
  const b = appendDecision(ctxBase(), { tool: "Bash", matches: m, input: { tool_input: { command: "a" } } });
  const c = appendDecision(ctxBase(), { tool: "Bash", matches: m, input: { tool_input: { command: "b" } } });
  const [la, lb, lc] = readLines(a.path).slice(-3);
  assert.equal(la.argsHash, lb.argsHash);
  assert.notEqual(la.argsHash, lc.argsHash);
  assert.ok(b.ok && c.ok);
  if (process.platform !== "win32") assert.equal(statSync(join(home, "salt")).mode & 0o777, 0o600);
});

test("a full log file stops growing with one log-full line", () => {
  const ctx = { ...ctxBase(), projectId: "fedcba9876543210" };
  const path = logPath(home, ctx.projectId, NOW);
  mkdirSync(join(home, "logs", ctx.projectId), { recursive: true });
  writeFileSync(path, "x".repeat(LOG_FILE_MAX_BYTES) + "\n");
  const m = decide([{ type: "git.unclassified", reason: "x" }]).matches;
  appendDecision(ctx, { tool: "Bash", matches: m, input: {} });
  appendDecision(ctx, { tool: "Bash", matches: m, input: {} });
  const tail = readFileSync(path, "utf8").slice(LOG_FILE_MAX_BYTES + 1);
  assert.equal(tail.trim().split("\n").length, 1);
  assert.match(tail, /"log-full"/);
});

test("logging never throws, whatever the home", () => {
  const blocker = join(home, "not-a-dir");
  writeFileSync(blocker, "");
  const m = decide([{ type: "git.unclassified", reason: "x" }]).matches;
  const r = appendDecision({ ...ctxBase(), env: { VC_GOVERNANCE_HOME: join(blocker, "sub") } }, { tool: "Bash", matches: m, input: {} });
  assert.equal(r.ok, false);
});

test("pruneLogs deletes files older than the retention and keeps the rest", () => {
  const dir = join(home, "logs", "aaaaaaaaaaaaaaaa");
  mkdirSync(dir, { recursive: true });
  const old = join(dir, "decisions-2026-08.jsonl");
  const fresh = join(dir, "decisions-2026-12.jsonl");
  writeFileSync(old, "{}\n");
  writeFileSync(fresh, "{}\n");
  const ninetyOneDaysAgo = (NOW.getTime() - 91 * 86400000) / 1000;
  utimesSync(old, ninetyOneDaysAgo, ninetyOneDaysAgo);
  const r = pruneLogs({ home, now: NOW });
  assert.equal(r.ok, true);
  assert.equal(existsSync(old), false);
  assert.equal(existsSync(fresh), true);
});
