import assert from "node:assert/strict";
import { test } from "node:test";
import { fill, isReady, newPassword, Stop, target } from "./env-fill.mjs";

const PLATFORM = "https://vcptcore-demo1.govirto.com";
const STOREFRONT = "https://front-vcptcore-demo1.govirto.com";
const reply = (status, body) => new Response(typeof body === "string" && status !== 200 ? body : JSON.stringify(body), { status });

/** A platform as it behaves: the import brings back the first admin password, and a password once used is refused. */
function platform({ adminPassword = "store", state = "Undefined", stores = 0, indexErrors = 0 } = {}) {
  const p = { passwords: { admin: adminPassword }, used: new Set(), state, stores, store: { id: "B2B-store" }, step: null, calls: [], changes: 0 };
  const changing = /changepassword|resetpassword|sampledata\/import|indexes\/index$/;
  p.fetch = async (url, init = {}) => {
    const { origin, pathname, searchParams } = new URL(url);
    const method = init.method ?? "GET";
    if (origin === STOREFRONT) return reply(200, {});
    p.calls.push(`${method} ${pathname}`);
    if (changing.test(pathname) || (method === "PUT")) p.changes += 1;
    if (pathname === "/connect/token") {
      const { username, password, storeId } = Object.fromEntries(init.body);
      const user = username === "b2badmin@test.com" && storeId ? "b2badmin" : username;
      return p.passwords[user] && p.passwords[user] === password ? reply(200, { access_token: "t" }) : reply(400, { error: "invalid_grant" });
    }
    if (pathname === "/api/platform/sampledata/state") return reply(200, p.state);
    if (pathname === "/graphql") return reply(200, { data: { products: { totalCount: 5, items: [{ images: [{ url: "x" }], price: { list: { amount: 1 } } }] } } });
    const body = init.body ? JSON.parse(init.body) : null;
    if (pathname.endsWith("/changepassword")) {
      if (p.used.has(body.newPassword) || body.oldPassword !== p.passwords.admin) return reply(200, { succeeded: false, errors: [null] });
      p.used.add(body.newPassword);
      p.passwords.admin = body.newPassword;
      return reply(200, { succeeded: true });
    }
    if (pathname.endsWith("/resetpassword")) {
      p.passwords[pathname.split("/").at(-2)] = body.newPassword;
      return reply(200, { succeeded: true });
    }
    if (pathname === "/api/stores/search") return reply(200, { totalCount: p.stores });
    if (pathname === "/api/platform/sampledata/import") {
      assert.equal(searchParams.get("name"), "B2B Sample Store");
      Object.assign(p, { state: "Completed", stores: 1 });
      Object.assign(p.passwords, { admin: "store", b2badmin: "known", b2bagent: "known" });
      return reply(200, { id: "import" });
    }
    if (pathname === "/api/platform/pushnotifications") return reply(200, { notifyEvents: [{ id: body.ids[0], finished: "now", errorCount: body.ids[0] === "index" ? indexErrors : 0, errors: indexErrors ? ["Indexation is already in progress"] : [] }] });
    if (pathname === "/api/platform/security/users/search") return reply(200, { users: Object.keys(p.passwords).map((userName) => ({ userName })) });
    if (pathname === "/api/stores/B2B-store") return reply(200, p.store);
    if (pathname === "/api/stores") return (p.store = body), new Response(null, { status: 204 });
    if (pathname.endsWith("/VirtoCommerce.SetupStep")) return reply(200, { name: "VirtoCommerce.SetupStep", value: p.step });
    if (pathname === "/api/platform/settings") return (p.step = body[0].value), new Response(null, { status: 204 });
    if (pathname === "/api/search/indexes") return reply(200, [{ documentType: "Product" }, { documentType: "Category" }]);
    if (pathname === "/api/search/indexes/index") return (p.indexed = body.map((x) => x.documentType)), reply(200, { id: "index" });
    return reply(404, "no such address");
  };
  return p;
}
function run(p, saved = null) {
  const kept = [];
  const said = [];
  const done = fill({ platform: PLATFORM, storefront: STOREFRONT, saved, save: (c) => kept.push(structuredClone(c)), say: (l) => said.push(l), fetchImpl: p.fetch, sleep: async () => {} });
  return { done, kept, said };
}

test("an empty environment ends with a filled store and two working logins", async () => {
  const p = platform();
  const { done, kept, said } = run(p);
  const result = await done;
  assert.equal(isReady(result), true, JSON.stringify(result));
  assert.equal(kept.at(-1).admin.password, p.passwords.admin);
  assert.equal(kept.at(-1).buyer.password, p.passwords.b2badmin);
  assert.equal(p.store.url, STOREFRONT);
  assert.equal(p.step, "workspace");
  assert.deepEqual(p.indexed, ["Category", "Product"]);
  assert.ok(!["store", "known"].includes(p.passwords.admin) && p.passwords.b2bagent !== "known");
  for (const secret of [kept.at(-1).admin.password, kept.at(-1).buyer.password]) assert.ok(!`${said}${JSON.stringify(result)}`.includes(secret));
});

test("an environment somebody set up is left as it was", async () => {
  for (const p of [platform({ adminPassword: "theirs" }), platform({ stores: 1 }), platform({ state: "Completed", stores: 1 })]) {
    const { done, kept } = run(p);
    await assert.rejects(done, Stop);
    assert.equal(p.changes, 0);
    assert.equal(kept.length, 0);
  }
});

test("a second run goes on after the import and does not repeat it", async () => {
  const p = platform();
  const first = run(p);
  await first.done;
  p.passwords.admin = "store";
  const before = p.calls.length;
  const again = run(p, first.kept.at(-1));
  assert.equal(isReady(await again.done), true);
  assert.ok(!p.calls.slice(before).some((c) => c.includes("sampledata/import")));
  assert.equal(again.kept.at(-1).admin.password, p.passwords.admin);
});

test("an index that was not built is not reported as ready", async () => {
  const result = await run(platform({ indexErrors: 1 })).done;
  assert.match(result.indexErrors, /already in progress/);
  assert.equal(isReady(result), false);
});

test("only a new environment's own pair of addresses is accepted", () => {
  assert.equal(target(PLATFORM, `${STOREFRONT}/`).name, "vcptcore-demo1");
  assert.equal(target("http://localhost:8090", "http://localhost:3000").name, "local-8090");
  for (const [a, b] of [
    ["https://vcst-qa.govirto.com", "https://vcst-qa-storefront.govirto.com"],
    [PLATFORM, "https://front-vcptcore-other.govirto.com"],
    [PLATFORM, "https://front-vcptcore-demo1.example.com"],
    ["http://vcptcore-demo1.govirto.com", STOREFRONT],
    ["https://vcptcore-demo1.govirto.com.example.com", STOREFRONT],
    [PLATFORM, "http://localhost:3000"],
  ]) assert.throws(() => target(a, b), Stop, `${a} ${b}`);
});

test("a password has every kind of character", () => {
  for (let i = 0; i < 50; i++) {
    const p = newPassword();
    assert.equal(p.length, 18);
    for (const kind of [/[A-Z]/, /[a-z]/, /\d/, /[-_!]/]) assert.match(p, kind);
  }
});
