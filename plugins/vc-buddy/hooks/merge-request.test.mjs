import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { foreignMerge } from "./merge-request.mjs";

const HOOK = fileURLToPath(new URL("./merge-request.mjs", import.meta.url));
const FE = "https://github.com/VirtoCommerce/vc-frontend/pull/1";
const DEPLOY = "https://github.com/VirtoCommerce/vc-deploy-dev/pull/2";
const stop = (message, more = {}) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ last_assistant_message: message, ...more }), encoding: "utf8" });
  assert.equal(r.status, 0);
  return r.stdout ? JSON.parse(r.stdout) : null;
};

test("asking the operator to merge anything but a deployment is sent back once", () => {
  assert.equal(foreignMerge(`Влей [витрину](${FE}).`), "VirtoCommerce/vc-frontend");
  assert.equal(foreignMerge(`Please merge ${FE}`), "VirtoCommerce/vc-frontend");
  assert.equal(stop(`Влейте ${FE}`).decision, "block");
  assert.equal(stop(`Влейте ${FE}`, { stop_hook_active: true }), null);
});

test("a deployment, a report and a message for the developers pass", () => {
  assert.equal(foreignMerge(`Влей [обновление среды](${DEPLOY}).\n\nPR витрины: ${FE}`), null);
  assert.equal(foreignMerge(`${FE}: одобрено, вольют разработчики. Не вливай сам.`), null);
  assert.equal(foreignMerge(`Отправь разработчикам:\n\n\`\`\`text\nHi! Could you merge ${FE}?\n\`\`\``), null);
  assert.equal(stop("not a request"), null);
});
