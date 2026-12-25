import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { codeReviewDir } from "./code-review.mjs";

const skill = (...at) => {
  const dir = join(...at, "skills", "code-review");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "classify.mjs"), "");
  return dir;
};
const root = () => mkdtempSync(join(tmpdir(), "code-review-"));

test("finds the skill next to the plugin in a checkout", () => {
  const at = root();
  const dir = skill(at, "vc-frontend");
  assert.equal(codeReviewDir(join(at, "vc-buddy")), dir);
});

test("finds the newest version that has it in the plugin cache", () => {
  const at = root();
  skill(at, "vc-frontend", "0.9.0");
  const newest = skill(at, "vc-frontend", "0.10.0");
  mkdirSync(join(at, "vc-frontend", "0.11.0"), { recursive: true });
  assert.equal(codeReviewDir(join(at, "vc-buddy", "0.2.0")), newest);
});

test("says nothing is there when the plugin is missing", () => {
  assert.equal(codeReviewDir(join(root(), "vc-buddy", "0.2.0")), null);
});
