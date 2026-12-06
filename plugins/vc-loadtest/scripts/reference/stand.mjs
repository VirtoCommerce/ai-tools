// scripts/reference/stand.mjs — the §11a reference cases of `/loadtest-stand` (items 2c and 6), offline.
//
// Each case runs the REAL verbs of scripts/tools/stand.mjs, with the real stand-decision.mjs and platform-api.mjs,
// against a MOCK STAND behind the injectable transport (fixtures/reference/stand-*/, every number synthetic). The
// mock behaves as spec §5/§5.1 describes the platform: an order deletion answers at once and its stock comes back
// later (a background job) to the warehouse it was reserved from; an Inventory import writes absolute stock and
// deletes its ZIP on a clean run, with events suppressed (the search index stays stale until a rebuild).
// Not a unit test (decision D-002): exported `cases()` → [{ id, item, title, expected, actual, pass }], read by the
// plugin's reference runner. A paired control in each item makes a judge that always says NO-GO (or always GO) fail.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { createPlatformApi } from "../lib/platform-api.mjs";
import { planFixes } from "../lib/stand-decision.mjs";
import { GOLDEN_PATH, VERBS } from "../tools/stand.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, "..", "..", "fixtures", "reference");
const load = (rel) => JSON.parse(readFileSync(join(fixtures, rel), "utf8"));
const clone = (v) => JSON.parse(JSON.stringify(v));
const merge = (a, b) => {
  if (!b || typeof b !== "object" || Array.isArray(b)) return b;
  const out = { ...(a || {}) };
  for (const [k, v] of Object.entries(b)) out[k] = merge(out[k], v);
  return out;
};

/** A stored (uncompressed) ZIP — enough for the golden fixture; the plugin's reader handles stored and deflated. */
function zipStored(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, data);
    centrals.push(ch, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** The mock stand: state + a transport that serves the endpoints platform-api.mjs calls, and a transcript. */
function mockStand({ base, golden, variant, clock }) {
  const s = clone(base);
  const userId = (n) => `u-${n}`;
  const stock = new Map(golden.inventories.map((r) => [`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity]));
  for (const r of variant.setStock || []) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity);
  let orders = [...s.orders, ...(variant.addOrders || [])].filter((o) => !(variant.removeOrders || []).includes(o.id)).map((o) => ({ ...o, customerId: userId(o.customer) }));
  const carts = [...s.carts, ...(variant.addCarts || [])].map((c) => ({ ...c, customerId: userId(c.customer) }));
  const assets = new Map();
  const notifications = new Map();
  const pending = []; // { due, productId, fulfillmentCenterId, qty } — the release job after a deletion
  let indexSnapshot = new Map(stock); // what the search index last saw (restore suppresses events)
  let lastIndexed = new Date(clock.now() - 86400000).toISOString();
  const transcript = [];
  const tokens = new Map();
  const productSum = (map, pid) => [...map].filter(([k]) => k.startsWith(`${pid}|`)).reduce((a, [, v]) => a + v, 0);
  const applyDue = () => {
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].due <= clock.now()) {
        const p = pending.splice(i, 1)[0];
        const k = `${p.productId}|${p.fulfillmentCenterId}`;
        stock.set(k, (stock.get(k) || 0) + p.qty);
      }
    }
  };
  const ok = (json, status = 200) => ({ status, json, text: json === undefined ? "" : JSON.stringify(json) });

  async function transport(req) {
    transcript.push({ method: req.method, path: req.path, mutating: req.mutating });
    const q = req.query || {};
    const b = req.json;
    const route = `${req.method} ${req.path}`;
    const auth = String(req.headers?.Authorization || "").replace(/^Bearer /, "");
    if (route !== "POST /connect/token" && !tokens.has(auth)) return ok({ error: "unauthorized" }, 401);
    switch (true) {
      case route === "POST /connect/token": {
        const u = s.users.find((x) => x.userName === req.form.username);
        const pw = req.form.username === s.adminLogin ? s.adminPassword : s.accountPassword;
        if (!u || req.form.password !== pw) return ok({ error: "invalid_grant" }, 400);
        const t = `tok-${u.id}-${tokens.size}`;
        tokens.set(t, u.id);
        return ok({ access_token: t });
      }
      case route === "GET /api/platform/diagnostics/systeminfo": return ok(s.systemInfo);
      case route.startsWith("GET /api/platform/settings/"): return ok({ name: decodeURIComponent(req.path.split("/").pop()), value: s.settings[decodeURIComponent(req.path.split("/").pop())] ?? null });
      case route === "POST /api/platform/security/users/search": {
        const all = s.users.filter((u) => u.userName.toLowerCase().startsWith(String(b.keyword).toLowerCase()));
        return ok({ totalCount: all.length, users: all.slice(b.skip, b.skip + b.take) });
      }
      case route === "POST /api/order/customerOrders/search": {
        const hit = orders.filter((o) => (!b.storeIds || b.storeIds.includes(o.storeId)) && (variant.ignoreCustomerIdsFilter || !b.customerIds || b.customerIds.includes(o.customerId)));
        return ok({ totalCount: hit.length, results: b.take ? hit.slice(b.skip, b.skip + b.take) : [] });
      }
      case route === "DELETE /api/order/customerOrders": {
        const o = orders.find((x) => x.id === q.ids);
        if (o) {
          orders = orders.filter((x) => x !== o);
          for (const it of o.items) {
            const prod = s.products.find((p) => p.id === it.productId);
            if (prod?.trackInventory && s.settings["Order.AdjustInventory"]) pending.push({ due: clock.now() + 20000, productId: it.productId, fulfillmentCenterId: it.fulfillmentCenterId || s.store.mainFulfillmentCenterId, qty: it.quantity });
          }
        }
        return ok(undefined, 204);
      }
      case route === "POST /api/catalog/listentries": {
        const list = s.products.filter((p) => !b.onlyWithTrackingInventory || p.trackInventory).map((p) => ({ type: "product", id: p.id, name: p.name }));
        return ok({ totalCount: list.length, listEntries: list.slice(b.skip, b.skip + b.take) });
      }
      case route === "POST /api/catalog/products/plenty": return ok(s.products.filter((p) => b.includes(p.id)).map((p) => ({ id: p.id, trackInventory: p.trackInventory })));
      case route === `GET /api/stores/${s.store.id}`: return ok(s.store);
      case route === "POST /api/inventory/search": {
        applyDue();
        const rows = [...stock].filter(([k]) => b.productIds.includes(k.split("|")[0])).map(([k, v]) => ({ id: `inv-${k}`, productId: k.split("|")[0], fulfillmentCenterId: k.split("|")[1], inStockQuantity: v, reservedQuantity: 0 }));
        return ok({ totalCount: rows.length, results: rows.slice(b.skip, b.skip + b.take) });
      }
      case route === "PUT /api/inventory/plenty": for (const r of b) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity); return ok(undefined, 204);
      case route === "POST /api/carts/search": {
        const hit = carts.filter((c) => c.storeId === b.storeId && b.customerIds.includes(c.customerId) && (!b.hasLineItems || c.items.length));
        return ok({ totalCount: hit.length, results: hit.slice(b.skip, b.skip + b.take).map((c) => ({ id: c.id, customerId: c.customerId, type: c.type, itemsCount: c.items.length })) });
      }
      case /^DELETE \/api\/carts\/[^/]+\/items$/.test(route): { const c = carts.find((x) => x.id === decodeURIComponent(req.path.split("/")[3])); if (c) c.items = []; return ok(undefined, 204); }
      case route === "GET /api/assets": return ok({ results: [...assets.keys()].filter((n) => q.folderUrl === "backups" && (!q.keyword || n.includes(q.keyword))).map((name) => ({ name, url: `backups/${name}` })) });
      case route === "POST /api/assets": assets.set(req.multipart.name, req.multipart.bytes); return ok([{ name: req.multipart.name, url: `backups/${req.multipart.name}` }]);
      case route === "GET /api/platform/export/manifest/load": return ok({ fileUrl: q.fileUrl, modules: [{ id: "VirtoCommerce.Inventory" }] });
      case route === "POST /api/platform/import": {
        const name = String(b.fileUrl).split("/").pop();
        const errors = assets.has(name) && b.modules?.length === 1 && b.modules[0] === "VirtoCommerce.Inventory" && !b.handleSecurity && !b.handleSettings ? [] : ["fixture: unexpected import request"];
        if (!errors.length) {
          for (const r of golden.inventories) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity); // absolute, no index event
          assets.delete(name);
        }
        notifications.set("n-import", { id: "n-import", finished: new Date(clock.now()).toISOString(), errorCount: errors.length, errors });
        return ok({ id: "n-import" });
      }
      case route === "POST /api/platform/pushnotifications": return ok({ notifyEvents: b.ids.map((id) => notifications.get(id)).filter(Boolean) });
      case route === "POST /api/search/indexes/index": {
        applyDue();
        indexSnapshot = new Map(stock);
        lastIndexed = new Date(clock.now()).toISOString();
        notifications.set("n-index", { id: "n-index", finished: lastIndexed, errorCount: 0, errors: [] });
        return ok({ id: "n-index" });
      }
      case route === "GET /api/search/indexes": return ok([{ documentType: "Product", lastIndexationDate: lastIndexed, indexedDocumentsCount: s.products.length }]);
      case route === "POST /graphql": {
        const v = b.variables;
        const items = s.products.filter((p) => p.name.includes(v.query) && productSum(indexSnapshot, p.id) > 0).map((p) => ({ id: p.id, availabilityData: { isInStock: productSum(indexSnapshot, p.id) > 0, availableQuantity: productSum(indexSnapshot, p.id) } }));
        return ok({ data: { products: { totalCount: items.length, items: items.slice(0, v.first) } } });
      }
      default:
        transcript[transcript.length - 1].unhandled = true;
        return ok({ error: `mock: no route ${route}` }, 404);
    }
  }
  return { transport, transcript, state: { get orders() { return orders; }, stock, carts, assets } };
}

const fakeClock = () => {
  let t = Date.parse("2026-12-01T22:00:00Z"); // synthetic
  return { now: () => t, sleep: async (ms) => { t += ms; } };
};

/** A stand context for the real verbs over a fresh mock (its own temp harness root, removed by the caller). */
function setup(variant, { modelPatch, attended = true } = {}) {
  const base = load("stand-base/stand.json");
  const golden = load("stand-base/golden.json");
  const model = merge(load("stand-base/model.json"), modelPatch || {});
  const clock = fakeClock();
  const mock = mockStand({ base, golden, variant, clock });
  const root = mkdtempSync(join(tmpdir(), "vc-loadtest-stand-ref-"));
  const zip = zipStored({
    "Manifest.json": JSON.stringify({ _fixture: "synthetic", isEncrypted: false, modules: [{ id: "VirtoCommerce.Inventory" }] }),
    "VirtoCommerce.Inventory.json": JSON.stringify({ FulfillmentCenters: golden.fulfillmentCenters, Inventories: golden.inventories }),
  });
  mkdirSync(dirname(join(root, GOLDEN_PATH)), { recursive: true });
  writeFileSync(join(root, GOLDEN_PATH), zip);
  const ctxFor = (verb, flags = {}) => ({
    api: createPlatformApi({ transport: mock.transport }), model, environment: model.environment.name, host: "fixture.invalid", root,
    stateDir: join(root, ".vc-loadtest", "stand"), out: join(root, verb === "check" ? ".vc-loadtest/stand.json" : `.vc-loadtest/stand/${verb}.json`), outRel: verb,
    adminLogin: base.adminLogin, adminPassword: base.adminPassword, accountPassword: base.accountPassword, clock,
    flags: { profile: undefined, golden: GOLDEN_PATH, unattended: !attended, dryRun: false, approvedOrders: null, ...flags },
  });
  const run = (verb, flags) => VERBS[verb](ctxFor(verb, flags));
  return { mock, golden, root, run, done: () => rmSync(root, { recursive: true, force: true }) };
}

const codes = (r) => (r.reasons || []).map((x) => x.code);
const mutating = (t) => t.filter((c) => c.mutating).length;
const goldenMatches = (mock, golden) => golden.inventories.every((r) => mock.state.stock.get(`${r.productId}|${r.fulfillmentCenterId}`) === r.inStockQuantity);

/** check → the fixes check named, in order (spec §5.1) → check. */
async function checkFixCheck(env, { force = false } = {}) {
  const first = await env.run("check");
  const plan = force ? { steps: ["cleanup", "clear-carts", "restore", "reindex", "check"] } : first.fixes;
  const steps = [];
  let after = first;
  let restore = null;
  for (const step of plan.steps) {
    const r = await env.run(step);
    steps.push(`${step}:${r.decision ?? r.status}`);
    if (step === "restore") restore = r;
    if (step === "check") after = r;
  }
  return { first, steps, after, restore };
}

async function case2c() {
  const v = load("stand-2c/variants.json").variants;
  const out = [];

  { // dirty → NO-GO with both reasons → fixes → GO, sampled stock = golden
    const env = setup(v.dirty);
    try {
      const { first, steps, after, restore } = await checkFixCheck(env);
      const e = v.dirty.expected;
      const pass = first.decision === e.first && e.mustInclude.every((c) => codes(first).includes(c)) && first.reasons.every((r) => r.fixable)
        && after.decision === e.afterFixes && restore?.sample?.checked > 0 && restore.sample.mismatched === 0 && goldenMatches(env.mock, env.golden)
        && env.mock.state.orders.every((o) => o.customer < 21) && env.mock.state.carts.find((c) => c.id === "c-2w").items.length === 1 && env.mock.state.carts.every((c) => c.type === "Wishlist" || !c.items.length);
      out.push({
        id: "stand-2c-dirty", item: "11a.2c", title: v.dirty.title,
        expected: `NO-GO incl. ${e.mustInclude.join("+")}, all fixable → fixes → GO; sampled stock = golden; Group4 orders and the wishlist untouched`,
        actual: `${first.decision} [${codes(first).join(",")}] → ${steps.join(" → ")} → ${after.decision}; restore sample ${restore?.sample?.checked - (restore?.sample?.mismatched ?? 0)}/${restore?.sample?.checked} equal; full stock = golden: ${goldenMatches(env.mock, env.golden)}; orders left ${env.mock.state.orders.length}`,
        pass,
      });
    } finally { env.done(); }
  }

  { // paired control: clean → GO at once, no fix
    const env = setup(v.clean);
    try {
      const first = await env.run("check");
      const pass = first.decision === "GO" && first.fixes.steps.length === 0 && mutating(env.mock.transcript) === 0;
      out.push({ id: "stand-2c-clean-control", item: "11a.2c", title: v.clean.title, expected: "GO, no fix, zero mutating calls", actual: `${first.decision} [${codes(first).join(",")}], fixes ${first.fixes.steps.length}, mutating ${mutating(env.mock.transcript)}`, pass });
    } finally { env.done(); }
  }

  { // group 4 account without an order: NO-GO the fixes do not clear (the full sequence is run anyway)
    const env = setup(v["group4-missing"]);
    try {
      const plan = planFixes({ reasons: [{ code: "GROUP4_NO_ORDERS", message: "", fixable: false }], golden: true });
      const { first, steps, after } = await checkFixCheck(env, { force: true });
      const e = v["group4-missing"].expected;
      const pass = first.decision === e.first && codes(first).includes("GROUP4_NO_ORDERS") && first.fixes.steps.length === 0 && plan.steps.length === 0
        && after.decision === e.afterFixes && e.stillInclude.every((c) => codes(after).includes(c)) && env.mock.state.orders.length === 2;
      out.push({ id: "stand-2c-group4-missing", item: "11a.2c", title: v["group4-missing"].title, expected: "NO-GO GROUP4_NO_ORDERS, no fix planned; after the full fix sequence still NO-GO GROUP4_NO_ORDERS; no order created", actual: `${first.decision} [${codes(first).join(",")}] planned ${first.fixes.steps.length} → forced ${steps.join(" → ")} → ${after.decision} [${codes(after).join(",")}]; orders ${env.mock.state.orders.length}`, pass });
    } finally { env.done(); }
  }
  return out;
}

async function case6() {
  const f = load("stand-6/variants.json");
  const dirty = load(`stand-2c/variants.json`).variants[f.ordersFrom.split("/")[1]];
  const out = [];
  for (const [name, v] of Object.entries(f.variants)) {
    const variant = { ...dirty, ...v, expected: v.expected };
    const env = setup(variant, { modelPatch: v.model, attended: v.attended });
    try {
      const first = await env.run("check");
      const r = await env.run("cleanup", v.approvedOrders !== undefined ? { approvedOrders: v.approvedOrders } : {});
      const e = v.expected;
      const m = mutating(env.mock.transcript);
      const left = env.mock.state.orders.length;
      let pass;
      if (e.status === "ask") pass = r.status === "ask" && typeof r.question === "string" && r.question.length > 0 && !r.question.includes("\n") && m === e.mutatingCalls && left === e.ordersLeft;
      else if (e.decision === "NO-GO") pass = first.decision === "NO-GO" && r.decision === "NO-GO" && r.status !== "ask" && !r.question && codes(r).includes(e.reason) && r.deleted === 0 && m === e.mutatingCalls && left === e.ordersLeft;
      else pass = r.decision === e.decision && r.deleted === e.deleted && m >= e.mutatingCallsAtLeast && left === e.ordersLeft && r.permission === e.permission && r.stockReturned?.complete === true;
      out.push({
        id: `stand-6-${name}`, item: "11a.6", title: v.title,
        expected: e.status === "ask" ? `a one-line question, ${e.mutatingCalls} mutating calls, ${e.ordersLeft} orders left` : e.decision === "NO-GO" ? `NO-GO ${e.reason}, nothing deleted, ${e.mutatingCalls} mutating calls` : `GO, ${e.deleted} deleted under ${e.permission}, stock returned, ${e.ordersLeft} orders left`,
        actual: `cleanup ${r.status}/${r.decision} [${codes(r).join(",")}] deleted ${r.deleted ?? 0}${r.question ? ` question "${r.question}"` : ""}; mutating calls ${m}; orders left ${left}; unhandled ${env.mock.transcript.filter((c) => c.unhandled).length}`,
        pass: pass && env.mock.transcript.every((c) => !c.unhandled),
      });
    } finally { env.done(); }
  }
  return out;
}

/** The tool started outside the bridge refuses (exit 2) and touches nothing. */
function caseBridge() {
  const tool = resolve(here, "..", "tools", "stand.mjs");
  const env = { ...process.env, LOADTEST_ADMIN_PASSWORD: "fixture", LOADTEST_ACCOUNT_PASSWORD: "fixture" };
  delete env.VC_BRIDGE;
  delete env.VC_LOADTEST_PINS;
  const r = spawnSync(process.execPath, [tool, "check"], { env, encoding: "utf8" });
  let line = null;
  try { line = JSON.parse(r.stdout.trim()); } catch { line = null; }
  return [{ id: "stand-bridge-refusal", item: "2.4", title: "loadtest-stand refuses to run without the bridge", expected: "exit 2, one JSON line naming the bridge", actual: `exit ${r.status}: ${r.stdout.trim()}`, pass: r.status === 2 && /bridge/.test(line?.error || "") && !r.stdout.includes("fixture\"") }];
}

export async function cases() {
  return [...(await case2c()), ...(await case6()), ...caseBridge()];
}
