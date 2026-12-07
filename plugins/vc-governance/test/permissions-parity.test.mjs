// D-003 / spec §8.4: vc-governance's templates/permissions.json is a superset of vc-init's static deny list, so a
// machine that has only vc-governance gets every rule /project-init would have merged. Fails when vc-init's template
// has a rule ours lacks (strict: a missing vc-init template in this tree is a failure, never a skip).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLUGIN_ROOT } from "../hooks/lib/catalogue.mjs";

const read = (p) => JSON.parse(readFileSync(p, "utf8"));

test("templates/permissions.json ⊇ plugins/vc-init/templates/permissions.json", () => {
  const ours = read(join(PLUGIN_ROOT, "templates", "permissions.json")).deny;
  const theirs = read(join(PLUGIN_ROOT, "..", "vc-init", "templates", "permissions.json")).deny;
  assert.ok(Array.isArray(ours) && ours.every((r) => typeof r === "string" && r), "ours: a list of rule strings");
  assert.ok(Array.isArray(theirs) && theirs.length > 0, "vc-init's template has a deny list");
  assert.deepEqual(theirs.filter((r) => !ours.includes(r)), [], "rules vc-init merges that vc-governance's template lacks");
  assert.equal(new Set(ours).size, ours.length, "no duplicate rule");
});
