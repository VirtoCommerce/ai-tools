import { test } from "node:test";
import assert from "node:assert/strict";
import { checkStore, verdict } from "./store-check.mjs";

test("verdict: a store, an empty platform, and something else", () => {
  assert.deepEqual(verdict(200, '{"data":{"pageContext":{"store":{"storeId":"B2B-store","storeName":"B2B"}}}}'), {
    state: "ok", storeId: "B2B-store", detail: "B2B",
  });
  const nullRef = '{"errors":[{"message":"Error trying to resolve field \'pageContext\'.","extensions":{"code":"NULL_REFERENCE"}}]}';
  assert.equal(verdict(400, nullRef).state, "no-store");
  assert.equal(verdict(200, '{"data":{"pageContext":{"store":null}}}').state, "no-store");
  assert.equal(verdict(502, "<html>Bad gateway</html>").state, "unreachable");
  assert.equal(verdict(401, '{"errors":[{"message":"Unauthorized"}]}').state, "unreachable");
});

test("checkStore asks /graphql and reports a network failure as unreachable", async () => {
  let asked = null;
  const ok = await checkStore("https://platform.example/", async (url, init) => {
    asked = { url, body: JSON.parse(init.body) };
    return { status: 200, text: async () => '{"data":{"pageContext":{"store":{"storeId":"S"}}}}' };
  });
  assert.equal(asked.url, "https://platform.example/graphql");
  assert.match(asked.body.query, /pageContext/);
  assert.equal(ok.storeId, "S");
  const down = await checkStore("https://platform.example/", async () => {
    throw new Error("fetch failed");
  });
  assert.equal(down.state, "unreachable");
});
