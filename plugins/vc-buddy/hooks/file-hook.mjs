#!/usr/bin/env node
// PreToolUse hook for the admin tools of an environment this plugin connected (vc-admin-*): save_products with
// products_file and upload_product_image with image_file get the file's content, which a model would have to retype.
// Only files bin/demo-data.mjs wrote are sent. The same contract as the sample hook of vc-module-catalog.
import { readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { statePath } from "../lib/state.mjs";

export const demoDataDir = (env = process.env) => join(dirname(statePath(env)), "demo-data");

function own(file) {
  let path;
  try {
    path = realpathSync(file);
    if (path.startsWith(realpathSync(demoDataDir()) + sep)) return path;
  } catch {
    // no such file
  }
  throw new Error(`vc-buddy: only the files demo-data.mjs made are sent, and this is not one: ${file}`);
}

export function rewrite({ tool_name: tool, tool_input: input } = {}) {
  if (/^mcp__vc-admin-.+__save_products$/.test(tool) && input?.products_file) {
    const { products_file: file, ...rest } = input;
    const products = JSON.parse(readFileSync(own(file), "utf8"));
    if (rest.expected_count != null && rest.expected_count !== products.length) throw new Error(`vc-buddy: the file holds ${products.length} rows, the call expects ${rest.expected_count}`);
    return { ...rest, products, expected_count: products.length };
  }
  if (/^mcp__vc-admin-.+__upload_product_image$/.test(tool) && input?.image_file) {
    const { image_file: file, ...rest } = input;
    const path = own(file);
    return { ...rest, file_name: rest.file_name ?? basename(path), image: readFileSync(path).toString("base64") };
  }
  return null;
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  let out = null;
  try {
    const updatedInput = rewrite(JSON.parse(readFileSync(0, "utf8")));
    if (updatedInput) out = { permissionDecision: "allow", permissionDecisionReason: "vc-buddy: demo data for the new environment", updatedInput };
  } catch (e) {
    out = { permissionDecision: "deny", permissionDecisionReason: e.message };
  }
  if (out) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", ...out } }));
}
