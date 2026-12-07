// Spec §15 "Parity of the floor" (G6, Q12): the bridge's refused-branch list equals the catalogue's floor branches
// whose decision is deny — the protected list minus the release lines. Strict: never skipped.
import { test } from "node:test";
import assert from "node:assert/strict";
import { REFUSED_PUSH_BRANCHES } from "../../vc-init/bridge/allowlist.mjs";
import { floor, rules } from "../hooks/lib/catalogue.mjs";

const sorted = (a) => [...a].sort();

test("vc-init's REFUSED_PUSH_BRANCHES equals floor.protectedBranches minus floor.releaseLines", () => {
  const f = floor();
  const denied = f.protectedBranches.filter((b) => !f.releaseLines.includes(b));
  assert.deepEqual(sorted(REFUSED_PUSH_BRANCHES), sorted(denied));
});

test("the release lines are protected branches, and agent prefixes match no protected pattern", () => {
  const f = floor();
  for (const r of f.releaseLines) assert.ok(f.protectedBranches.includes(r), r);
  for (const p of f.agentBranchPrefixes) {
    for (const b of f.protectedBranches) {
      const stem = b.endsWith("/*") ? b.slice(0, -1) : null; // "release/"
      const clash = stem ? p.startsWith(stem) || stem.startsWith(p) : b.startsWith(p);
      assert.equal(clash, false, `agent prefix ${p} overlaps protected ${b}`);
    }
  }
});

test("the catalogue denies a protected-branch push and asks on a release line, both floor rows", () => {
  const byId = Object.fromEntries(rules().map((r) => [r.id, r]));
  assert.equal(byId["git.push.protected-branch"].decision, "deny");
  assert.equal(byId["git.push.protected-branch"].floor, true);
  assert.equal(byId["git.push.release-line"].decision, "ask");
  assert.equal(byId["git.push.release-line"].floor, true);
});
