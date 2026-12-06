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
import { createCipheriv, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { createPlatformApi } from "../lib/platform-api.mjs";
import { markBusyCheck, planFixes } from "../lib/stand-decision.mjs";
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

/**
 * A WinZip-AES-256 (AE-2) ZIP, the scheme of the platform's protected backup (KB-0B4DAD09) — Manifest.json in the
 * clear, every other entry encrypted (zip method 99, the stored data inside). Written here from the APPNOTE layout
 * so the reference case exercises platform-api.mjs's reader on an encrypted golden; that the platform's real ZIP
 * reads the same way is an acceptance check (runbook A3).
 */
function zipAes(files, password) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const plain = Buffer.from(text, "utf8");
    const nameBuf = Buffer.from(name, "utf8");
    const enc = name !== "Manifest.json";
    let data = plain;
    let extra = Buffer.alloc(0);
    if (enc) {
      const salt = randomBytes(16);
      const keys = pbkdf2Sync(Buffer.from(password, "utf8"), salt, 1000, 66, "sha1");
      const blocks = Math.ceil(plain.length / 16);
      const counters = Buffer.alloc(blocks * 16);
      for (let i = 0; i < blocks; i++) counters.writeUInt32LE(i + 1, i * 16);
      const ecb = createCipheriv("aes-256-ecb", keys.subarray(0, 32), null);
      ecb.setAutoPadding(false);
      const ks = Buffer.concat([ecb.update(counters), ecb.final()]);
      const ct = Buffer.from(plain.map((b, i) => b ^ ks[i]));
      const mac = createHmac("sha1", keys.subarray(32, 64)).update(ct).digest().subarray(0, 10);
      data = Buffer.concat([salt, keys.subarray(64, 66), ct, mac]);
      extra = Buffer.alloc(11);
      extra.writeUInt16LE(0x9901, 0); extra.writeUInt16LE(7, 2); extra.writeUInt16LE(2, 4); extra.write("AE", 6, "latin1"); extra.writeUInt8(3, 8); extra.writeUInt16LE(0, 9);
    }
    const crc = enc ? 0 : crc32(plain); // AE-2 leaves the CRC at 0
    const flags = enc ? 1 : 0;
    const method = enc ? 99 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(51, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(plain.length, 22); lh.writeUInt16LE(nameBuf.length, 26); lh.writeUInt16LE(extra.length, 28);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(51, 4); ch.writeUInt16LE(51, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(plain.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt16LE(extra.length, 30); ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, extra, data);
    centrals.push(ch, nameBuf, extra);
    offset += 30 + nameBuf.length + extra.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** The mock stand: state + a transport that serves the endpoints platform-api.mjs calls, and a transcript. */
function mockStand({ base, golden, variant, clock, backupPassword = null }) {
  const s = clone(base);
  const userId = (n) => `u-${n}`;
  const stock = new Map(golden.inventories.map((r) => [`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity]));
  for (const r of variant.setStock || []) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity);
  let deletes = 0;
  let failedOnce = false;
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
        const page = b.take ? hit.slice(b.skip, b.skip + b.take) : [];
        return ok({ totalCount: hit.length, results: variant.stripOrderItems ? page.map((o) => ({ ...o, items: [] })) : page });
      }
      case route === "DELETE /api/order/customerOrders": {
        if (variant.failDeleteAfter !== undefined && deletes++ >= variant.failDeleteAfter && !failedOnce) { failedOnce = true; throw new Error("fixture: connection reset"); }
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
      case route === "GET /api/assets": return ok({ results: variant.assetsListingBlind ? [] : [...assets.keys()].filter((n) => q.folderUrl === "backups" && (!q.keyword || n.includes(q.keyword))).map((name) => ({ name, url: `backups/${name}` })) });
      case route === "POST /api/assets": assets.set(req.multipart.name, req.multipart.bytes); return ok([{ name: req.multipart.name, url: `backups/${req.multipart.name}` }]);
      case route === "GET /api/platform/export/manifest/load": return ok({ fileUrl: q.fileUrl, modules: [{ id: "VirtoCommerce.Inventory" }] });
      case route === "POST /api/platform/import": {
        const name = String(b.fileUrl).split("/").pop();
        let errors = assets.has(name) && b.modules?.length === 1 && b.modules[0] === "VirtoCommerce.Inventory" && !b.handleSecurity && !b.handleSettings ? [] : ["fixture: unexpected import request"];
        // An encrypted backup restores only with its password in the body (KB-0B4DAD09).
        if (!errors.length && backupPassword && b.password !== backupPassword) errors = ["Invalid backup password\nNo password available for AES encrypted stream"];
        if (!errors.length) {
          for (const r of golden.inventories) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity); // absolute, no index event
          assets.delete(name);
        }
        notifications.set("n-import", { id: "n-import", finished: new Date(clock.now()).toISOString(), errorCount: errors.length, errors });
        return ok({ id: "n-import" });
      }
      case route === "POST /api/platform/pushnotifications": return ok({ notifyEvents: variant.hideNotifications ? [] : b.ids.map((id) => notifications.get(id)).filter(Boolean) });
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
  const swapOrder = (oldId, order) => { orders = [...orders.filter((o) => o.id !== oldId), { ...order, customerId: userId(order.customer) }]; };
  return { transport, transcript, state: { get orders() { return orders; }, stock, carts, assets, swapOrder } };
}

const fakeClock = () => {
  let t = Date.parse("2026-12-01T22:00:00Z"); // synthetic
  return { now: () => t, sleep: async (ms) => { t += ms; } };
};

/** A stand context for the real verbs over a fresh mock (its own temp harness root, removed by the caller). */
function setup(variant, { modelPatch, attended = true, encryptWith = null, goldenPassword = null, autoFree = true } = {}) {
  const base = load("stand-base/stand.json");
  const golden = load("stand-base/golden.json");
  const model = merge(load("stand-base/model.json"), modelPatch || {});
  const clock = fakeClock();
  const mock = mockStand({ base, golden, variant, clock, backupPassword: encryptWith });
  const root = mkdtempSync(join(tmpdir(), "vc-loadtest-stand-ref-"));
  const entries = {
    "Manifest.json": JSON.stringify({ _fixture: "synthetic", isEncrypted: !!encryptWith, modules: [{ id: "VirtoCommerce.Inventory" }] }),
    "VirtoCommerce.Inventory.json": JSON.stringify({ FulfillmentCenters: golden.fulfillmentCenters, Inventories: golden.inventories }),
  };
  const zip = encryptWith ? zipAes(entries, encryptWith) : zipStored(entries);
  mkdirSync(dirname(join(root, GOLDEN_PATH)), { recursive: true });
  writeFileSync(join(root, GOLDEN_PATH), zip);
  const ctxFor = (verb, flags = {}) => ({
    api: createPlatformApi({ transport: mock.transport }), model, environment: model.environment.name, host: "fixture.invalid", root,
    stateDir: join(root, ".vc-loadtest", "stand"), out: join(root, verb === "check" ? ".vc-loadtest/stand.json" : `.vc-loadtest/stand/${verb}.json`), outRel: verb,
    adminLogin: base.adminLogin, adminPassword: base.adminPassword, accountPassword: base.accountPassword, goldenPassword, clock,
    flags: { profile: undefined, golden: GOLDEN_PATH, unattended: !attended, dryRun: false, approvedOrders: null, ...flags },
  });
  // What stand-step.mjs record does after a check when gh answers "no harness run": the busy gate then passes.
  // autoFree:false leaves it out, so a case can show the gate refusing.
  const standFile = join(root, ".vc-loadtest", "stand.json");
  const markFree = (opts = { ran: true }) => {
    const st = JSON.parse(readFileSync(standFile, "utf8"));
    markBusyCheck(st, { at: st.checkedAt, ...opts });
    writeFileSync(standFile, JSON.stringify(st));
  };
  /** A recorded free stand without running check (for cases that start at a fix verb). */
  const free = () => {
    mkdirSync(dirname(standFile), { recursive: true });
    writeFileSync(standFile, JSON.stringify({ schemaVersion: 1, kind: "vc-loadtest-stand", checkedAt: new Date(clock.now()).toISOString(), decision: "GO", reasons: [], _fixture: "synthetic" }));
    markFree();
  };
  const run = async (verb, flags) => {
    const r = await VERBS[verb](ctxFor(verb, flags));
    if (verb === "check" && autoFree) markFree();
    return r;
  };
  return { mock, golden, root, run, markFree, free, standFile, done: () => rmSync(root, { recursive: true, force: true }) };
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
      // A yes answers a question: an attended approval is given after the cleanup asked (the order set is bound then).
      if (v.approvedOrders !== undefined && v.attended) await env.run("cleanup");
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

/** The golden ZIP encrypted as the platform exports it (decision D-004): restored with its password, NO-GO without. */
async function caseEncryptedGolden() {
  const v = load("stand-2c/variants.json").variants;
  const PW = "fixture-golden-password";
  const out = [];
  { // with the password: the same dirty stand reaches GO, the import carried the password, stock = golden
    const env = setup(v.dirty, { encryptWith: PW, goldenPassword: PW });
    try {
      const { first, steps, after, restore } = await checkFixCheck(env);
      const pass = first.decision === "NO-GO" && after.decision === "GO" && restore?.restored === true && goldenMatches(env.mock, env.golden);
      out.push({ id: "stand-golden-encrypted", item: "11a.2c", title: "an encrypted golden ZIP (as exported) is read and restored with its password from vc-secrets", expected: "NO-GO → fixes → GO; restore clean; stock = golden", actual: `${first.decision} → ${steps.join(" → ")} → ${after.decision}; restored ${restore?.restored}; stock = golden ${goldenMatches(env.mock, env.golden)}`, pass });
    } finally { env.done(); }
  }
  { // control: no password → NO-GO GOLDEN_PASSWORD_MISSING, the restore touches nothing, and no restock fallback
    const env = setup(v.dirty, { encryptWith: PW, goldenPassword: null });
    try {
      const first = await env.run("check");
      const before = mutating(env.mock.transcript);
      const r = await env.run("restore");
      const pass = first.decision === "NO-GO" && codes(first).includes("GOLDEN_PASSWORD_MISSING") && !first.fixes.steps.includes("restock") && r.decision === "NO-GO" && codes(r).includes("GOLDEN_PASSWORD_MISSING") && mutating(env.mock.transcript) === before;
      out.push({ id: "stand-golden-no-password", item: "11a.2c", title: "control: an encrypted golden without its password is a NO-GO, never an unprotected or restock fallback", expected: "check and restore NO-GO GOLDEN_PASSWORD_MISSING; restore makes zero mutating calls; no restock planned", actual: `check ${first.decision} [${codes(first).join(",")}] fixes [${first.fixes.steps.join(",")}]; restore ${r.decision} [${codes(r).join(",")}]; mutating by restore ${mutating(env.mock.transcript) - before}`, pass });
    } finally { env.done(); }
  }
  { // control: a wrong password fails loud before the stand is touched
    const env = setup(v.dirty, { encryptWith: PW, goldenPassword: "not-the-password" });
    try {
      let msg = "";
      env.free();
      try { await env.run("restore"); } catch (e) { msg = e.message; }
      const pass = /password is wrong/.test(msg) && mutating(env.mock.transcript) === 0 && !msg.includes(PW);
      out.push({ id: "stand-golden-wrong-password", item: "11a.2c", title: "control: a wrong golden password fails loud before any stand call, and is not echoed", expected: "error 'password is wrong', zero mutating calls", actual: `${msg || "no error"}; mutating ${mutating(env.mock.transcript)}`, pass });
    } finally { env.done(); }
  }
  return out;
}


/** The review fixes (VCST-6065 /code-review): each case has a paired control that the opposite behaviour fails. */
async function caseReview() {
  const v = load("stand-2c/variants.json").variants;
  const r6 = load("stand-6/variants.json").variants;
  const out = [];
  const row = (id, item, title, expected, actual, pass) => out.push({ id, item, title, expected, actual, pass });
  const unhandled = (env) => env.mock.transcript.filter((c) => c.unhandled).length;

  // 1a — a blocker stops every fix
  {
    const busy = planFixes({ reasons: [{ code: "ORDERS_LEFT", message: "", fixable: true }, { code: "STAND_BUSY", message: "", fixable: false }], golden: true });
    const free = planFixes({ reasons: [{ code: "ORDERS_LEFT", message: "", fixable: true }], golden: true });
    row("stand-busy-plan", "5.1", "a busy stand gets no fix; the same NO-GO on a free stand does (control)", "busy: no steps, blockedBy STAND_BUSY; free: cleanup…check",
      `busy [${busy.steps.join(",")}] blockedBy [${busy.blockedBy.join(",")}]; free [${free.steps.join(",")}]`,
      busy.steps.length === 0 && busy.blockedBy.includes("STAND_BUSY") && free.steps[0] === "cleanup");
  }
  // 1b — cleanup refuses while the recorded check says the stand is busy
  for (const busyFlag of [true, false]) {
    const env = setup(v.dirty, { attended: false });
    try {
      await env.run("check");
      if (busyFlag) {
        const f = join(env.root, ".vc-loadtest", "stand.json");
        const st = JSON.parse(readFileSync(f, "utf8"));
        st.reasons.push({ code: "STAND_BUSY", message: "fixture: a harness run is in progress", fixable: false });
        writeFileSync(f, JSON.stringify(st));
      }
      const r = await env.run("cleanup");
      const m = mutating(env.mock.transcript);
      row(busyFlag ? "stand-busy-cleanup" : "stand-busy-cleanup-control", "5.1", busyFlag ? "cleanup refuses while stand.json records STAND_BUSY" : "control: the same cleanup on a free stand deletes",
        busyFlag ? "NO-GO STAND_BUSY, 0 mutating calls" : "GO, 4 deleted",
        `${r.decision} [${codes(r).join(",")}] deleted ${r.deleted}; mutating ${m}`,
        busyFlag ? r.decision === "NO-GO" && codes(r).includes("STAND_BUSY") && m === 0 : r.decision === "GO" && r.deleted === 4);
    } finally { env.done(); }
  }
  // 1c — the busy check failing (no GitHub reachable here) is a NO-GO unattended, a note attended
  for (const unattended of [true, false]) {
    const env = setup(v.clean);
    try {
      await env.run("check");
      const childEnv = { ...process.env, VC_FIX_HOME: env.root };
      delete childEnv.VC_RUN;
      const r = spawnSync(process.execPath, [resolve(here, "..", "stand-step.mjs"), "record", ...(unattended ? ["--unattended"] : [])], { env: childEnv, cwd: env.root, encoding: "utf8" });
      let rep = null;
      try { rep = JSON.parse(r.stdout); } catch { rep = null; }
      const lines = (rep?.lines || []).join(" | ");
      row(unattended ? "stand-busy-unknown-unattended" : "stand-busy-unknown-attended", "5.1", unattended ? "an unattended run whose busy check fails is NO-GO (never fail-open)" : "control: attended, the same failure is a note and the GO stands",
        unattended ? "NO-GO STAND_BUSY_UNKNOWN, no fix steps" : "GO with a note",
        `exit ${r.status}: ${rep?.decision} ${lines}; fixes [${(rep?.fixes?.steps || []).join(",")}]; notes ${(rep?.notes || []).length}`,
        unattended ? rep?.decision === "NO-GO" && /STAND_BUSY_UNKNOWN/.test(lines) && rep.fixes.steps.length === 0 : rep?.decision === "GO" && rep.notes.length > 0);
    } finally { env.done(); }
  }
  // 2 — an interrupted cleanup is recorded as it goes, and the repeat carries its units and sales
  {
    const results = {};
    for (const [name, extra] of [["interrupted", { failDeleteAfter: 2 }], ["control", {}]]) {
      const env = setup({ ...v.dirty, ...extra }, { attended: false });
      try {
        env.free();
        let firstError = null;
        let progress = null;
        if (extra.failDeleteAfter !== undefined) {
          try { await env.run("cleanup"); } catch (e) { firstError = e.message; }
          progress = JSON.parse(readFileSync(join(env.root, ".vc-loadtest", "stand", "round.json"), "utf8")).cleanupProgress;
        }
        const r = await env.run("cleanup");
        const round = JSON.parse(readFileSync(join(env.root, ".vc-loadtest", "stand", "round.json"), "utf8"));
        results[name] = { firstError, progressIds: progress?.ids?.length ?? null, r, sales: round.salesPerSku, count: round.deletions.reduce((a, d) => a + d.count, 0) };
      } finally { env.done(); }
    }
    const a = results.interrupted;
    const c = results.control;
    const sameSales = JSON.stringify(a.sales) === JSON.stringify(c.sales);
    row("stand-cleanup-interrupted", "5.1", "a cleanup cut off after 2 deletions: the round has them, the repeat waits for all 27 units and keeps every sale", "progress 2 ids; repeat GO, 4 recorded, expected 27 = control's, sales = control's",
      `cut: ${a.firstError}; progress ${a.progressIds} ids; repeat ${a.r.decision} deleted-in-round ${a.count}, stockReturned ${a.r.stockReturned.observed}/${a.r.stockReturned.expected} complete ${a.r.stockReturned.complete}; sales = control ${sameSales} ${JSON.stringify(a.sales)}`,
      !!a.firstError && a.progressIds === 2 && a.r.decision === "GO" && a.count === 4 && a.r.stockReturned.expected === c.r.stockReturned.expected && c.r.stockReturned.expected === 27 && a.r.stockReturned.complete && sameSales);
    row("stand-cleanup-interrupted-control", "5.1", "control: the same cleanup uninterrupted", "GO, 4 deleted, 27 units back", `${c.r.decision} deleted ${c.r.deleted}, ${c.r.stockReturned.observed}/${c.r.stockReturned.expected}`, c.r.decision === "GO" && c.r.deleted === 4 && c.r.stockReturned.expected === 27);
  }
  // 4 — orders without line items: nothing deleted, never a silent "stock returned"
  for (const strip of [true, false]) {
    const env = setup({ ...v.dirty, stripOrderItems: strip }, { attended: false });
    try {
      env.free();
      const r = await env.run("cleanup");
      const m = mutating(env.mock.transcript);
      row(strip ? "stand-order-items-missing" : "stand-order-items-control", "5.1", strip ? "the order search returns no line items: NO-GO, nothing deleted" : "control: with line items the cleanup deletes and the stock comes back",
        strip ? "NO-GO ORDER_ITEMS_MISSING, 0 mutating calls" : "GO, stockReturned complete with expected > 0",
        `${r.decision} [${codes(r).join(",")}] deleted ${r.deleted}; mutating ${m}; stockReturned ${JSON.stringify(r.stockReturned ?? null)}`,
        strip ? r.decision === "NO-GO" && codes(r).includes("ORDER_ITEMS_MISSING") && m === 0 : r.decision === "GO" && r.stockReturned.complete && r.stockReturned.expected > 0);
    } finally { env.done(); }
  }
  // 5 — a backups/ listing that never shows the ZIP proves nothing
  for (const hide of [true, false]) {
    const env = setup({ ...v.dirty, assetsListingBlind: true, hideNotifications: hide });
    try {
      env.free();
      const r = await env.run("restore");
      row(hide ? "stand-restore-unconfirmed" : "stand-restore-notification-control", "5", hide ? "the listing never shows the uploaded ZIP and no notification is seen: not confirmed" : "control: same blind listing, the finished notification confirms it",
        hide ? "NO-GO RESTORE_NOT_CONFIRMED" : "GO, restored",
        `${r.decision} [${codes(r).join(",")}] zipSeen ${r.zipSeen} confirmed ${r.confirmed}; unhandled ${unhandled(env)}`,
        hide ? r.decision === "NO-GO" && codes(r).includes("RESTORE_NOT_CONFIRMED") : r.decision === "GO" && r.restored === true);
    } finally { env.done(); }
  }
  // 7 — a yes is bound to the order set it answered, not only to its count
  for (const swap of [true, false]) {
    const env = setup(v.dirty, { modelPatch: r6["over-limit-attended"].model, attended: true });
    try {
      env.free();
      const ask = await env.run("cleanup");
      if (swap) env.mock.state.swapOrder("o-g3-24", { _fixture: "synthetic", id: "o-g3-27", number: "FX-0027", storeId: "fixture-store", customer: 25, items: [{ productId: "P4", quantity: 1 }] });
      const r = await env.run("cleanup", { approvedOrders: ask.orders });
      const m = mutating(env.mock.transcript);
      row(swap ? "stand-approval-stale" : "stand-approval-control", "11a.6", swap ? "a yes to 4 orders, then one order is replaced (still 4): asked again, nothing deleted" : "control: the yes to the same order set deletes under chat",
        swap ? "ask again with CLEANUP_APPROVAL_STALE, a new order set in the question, 0 mutating" : "GO, 4 deleted, permission chat",
        `asked set ${ask.orderSet} "${ask.question}"; then ${r.status}/${r.decision} [${codes(r).join(",")}] set ${r.orderSet ?? "-"} deleted ${r.deleted}; mutating ${m}`,
        swap ? ask.status === "ask" && ask.question.includes(ask.orderSet) && r.status === "ask" && codes(r).includes("CLEANUP_APPROVAL_STALE") && r.orderSet !== ask.orderSet && m === 0
          : r.decision === "GO" && r.deleted === 4 && r.permission === "chat");
    } finally { env.done(); }
  }
  return out;
}


/** The five-reader review fixes: a stuck restore record, overlapping ranges, the busy gate on every changing verb. */
async function caseReview2() {
  const v = load("stand-2c/variants.json").variants;
  const out = [];
  const row = (id, item, title, expected, actual, pass) => out.push({ id, item, title, expected, actual, pass });

  // 1 — an unconfirmed restore is cleared by a fresh, confirmed restore — and only by one
  for (const recovers of [true, false]) {
    const variant = { ...v.dirty, assetsListingBlind: true, hideNotifications: true };
    const env = setup(variant);
    try {
      env.free();
      const r0 = await env.run("restore");
      if (recovers) variant.hideNotifications = false; // the notification is visible again: a fresh restore can confirm
      const { first, steps, after } = await checkFixCheck(env);
      const re = first.reasons.find((r) => r.code === "RESTORE_ERRORS");
      row(recovers ? "stand-restore-stuck-recovers" : "stand-restore-stuck-control", "5", recovers ? "an unconfirmed restore is a fixable NO-GO: the fresh restore confirms it and the stand reaches GO" : "control: when the fresh restore is not confirmed either, the NO-GO stays",
        recovers ? "RESTORE_ERRORS fixable, restore planned → GO" : "RESTORE_ERRORS fixable → still NO-GO RESTORE_ERRORS",
        `first restore ${r0.decision}; check ${first.decision} RESTORE_ERRORS fixable=${re?.fixable} plan [${first.fixes.steps.join(",")}] → ${steps.join(" → ")} → ${after.decision} [${codes(after).join(",")}]`,
        re?.fixable === true && first.fixes.steps.includes("restore") && (recovers ? after.decision === "GO" : after.decision === "NO-GO" && codes(after).includes("RESTORE_ERRORS")));
    } finally { env.done(); }
  }
  // 2 — a "creates" range overlapping a "reads" range is MODEL_INVALID, before any stand call
  for (const overlap of [true, false]) {
    const env = setup(v.dirty, { attended: false, modelPatch: overlap ? { groups: { Group3: { accounts: { from: 11 } } } } : {} });
    try {
      const first = await env.run("check");
      const r = await env.run("cleanup");
      const m = mutating(env.mock.transcript);
      row(overlap ? "stand-model-overlap" : "stand-model-overlap-control", "5.1", overlap ? "Group3's range typed as 11–26 overlaps Group4 (11–13): MODEL_INVALID, nothing deleted" : "control: the model as written — no MODEL_INVALID, the cleanup deletes Group3's orders only",
        overlap ? "check and cleanup NO-GO MODEL_INVALID, no fix planned, 0 mutating, 7 orders left" : "GO, 4 deleted, Group4's 3 orders left",
        `check ${first.decision} [${codes(first).join(",")}] plan [${first.fixes.steps.join(",")}]; cleanup ${r.decision} [${codes(r).join(",")}] deleted ${r.deleted}; mutating ${m}; orders left ${env.mock.state.orders.length}`,
        overlap ? codes(first).includes("MODEL_INVALID") && first.fixes.steps.length === 0 && codes(r).includes("MODEL_INVALID") && m === 0 && env.mock.state.orders.length === 7
          : !codes(first).includes("MODEL_INVALID") && r.decision === "GO" && r.deleted === 4 && env.mock.state.orders.length === 3);
    } finally { env.done(); }
  }
  // 3 — every stand-changing verb refuses without a fresh busy check that ran; with one, they run
  const verbs = ["cleanup", "clear-carts", "restore", "restock", "reindex"];
  for (const [name, prep] of [
    ["none", () => {}],
    ["stale", (env) => { const st = JSON.parse(readFileSync(env.standFile, "utf8")); markBusyCheck(st, { at: "2000-01-01T00:00:00.000Z", ran: true }); writeFileSync(env.standFile, JSON.stringify(st)); }],
    ["could-not-run", (env) => env.markFree({ ran: false, error: "fixture: gh unreachable" })],
    ["control", (env) => env.markFree()],
  ]) {
    const env = setup(v.dirty, { attended: true, autoFree: false });
    try {
      await env.run("check");
      prep(env);
      const res = [];
      for (const verb of verbs) res.push([verb, await env.run(verb)]);
      const m = mutating(env.mock.transcript);
      const refusedAll = res.every(([, r]) => r.decision === "NO-GO" && codes(r).includes("STAND_BUSY_UNKNOWN"));
      const ranAll = res.every(([, r]) => !codes(r).some((c) => c.startsWith("STAND_BUSY")));
      row(name === "control" ? "stand-busy-gate-control" : `stand-busy-gate-${name}`, "5.1",
        name === "control" ? "control: a busy check that ran after the check — every verb runs" : `no usable busy check (${name}): every stand-changing verb refuses`,
        name === "control" ? "no busy refusal, mutating calls > 0" : "all five NO-GO STAND_BUSY_UNKNOWN, 0 mutating calls",
        `${res.map(([vb, r]) => `${vb}:${r.decision ?? r.status}[${codes(r).join(",")}]`).join(" ")}; mutating ${m}`,
        name === "control" ? ranAll && m > 0 : refusedAll && m === 0);
    } finally { env.done(); }
  }
  return out;
}

export async function cases() {
  return [...(await case2c()), ...(await case6()), ...(await caseEncryptedGolden()), ...(await caseReview()), ...(await caseReview2()), ...caseBridge()];
}
