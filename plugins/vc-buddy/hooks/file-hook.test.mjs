// The hook puts a file's bytes into a call and allows it: only the demo data may leave the computer, and only to an
// environment the plugin connected.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./file-hook.mjs", import.meta.url));
const TMP = mkdtempSync(join(tmpdir(), "vc-buddy-files-"));
process.on("exit", () => rmSync(TMP, { recursive: true, force: true }));
const DATA = join(TMP, "demo-data");
mkdirSync(DATA);
writeFileSync(join(DATA, "products.json"), '[{"sku":"A"},{"sku":"B"}]');
writeFileSync(join(DATA, "a.png"), "picture");
writeFileSync(join(TMP, "secret.json"), '["secret"]');

const run = (tool_name, tool_input) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name, tool_input }), env: { ...process.env, VC_BUDDY_DATA: TMP }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout).hookSpecificOutput : null;
};
const SAVE = "mcp__vc-admin-x__save_products";

test("the demo products and pictures go with the call", () => {
  assert.deepEqual(run(SAVE, { store_id: "s", products_file: join(DATA, "products.json") }).updatedInput, { store_id: "s", products: [{ sku: "A" }, { sku: "B" }], expected_count: 2 });
  assert.deepEqual(run("mcp__vc-admin-x__upload_product_image", { sku: "A", image_file: join(DATA, "a.png") }).updatedInput, { sku: "A", file_name: "a.png", image: Buffer.from("picture").toString("base64") });
});

test("any other file is refused, also through a link", () => {
  assert.equal(run(SAVE, { products_file: join(TMP, "secret.json") }).permissionDecision, "deny");
  assert.equal(run(SAVE, { products_file: join(DATA, "..", "secret.json") }).permissionDecision, "deny");
  assert.equal(run(SAVE, { products_file: join(DATA, "missing.json") }).permissionDecision, "deny");
  if (process.platform !== "win32") {
    symlinkSync(join(TMP, "secret.json"), join(DATA, "link.json"));
    assert.equal(run(SAVE, { products_file: join(DATA, "link.json") }).permissionDecision, "deny");
  }
});

test("a count that differs is refused; other servers and calls are left alone", () => {
  assert.equal(run(SAVE, { products_file: join(DATA, "products.json"), expected_count: 3 }).permissionDecision, "deny");
  assert.equal(run("mcp__elsewhere__save_products", { products_file: join(DATA, "products.json") }), null);
  assert.equal(run(SAVE, { products: [{ sku: "A" }] }), null);
});
