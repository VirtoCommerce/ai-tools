// scripts/reference/stand.mjs — /loadtest-data, offline: the stand verbs (tools/stand-verbs.mjs) run as they are, over
// the real platform client (lib/platform-api.mjs), against a mock stand that answers the platform's routes the way
// spec §5.1 and the module sources describe: an order deletion answers at once and its stock comes back 20 s later;
// a stock write raises index events unless the variant says the search lags. Every input is built here; no network.
// Decisions under test: D-039 (what a reset does), D-091 (a deletion needs the person's yes to the exact set),
// D-092 (the zero point), D-093 (restock to 9999), D-094 (reindex only when the search lags), the once-only sign-in.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readJson, writeJson } from "../lib/core.mjs";
import { createPlatformApi } from "../lib/platform-api.mjs";
import { anyRefused } from "../lib/sign-in.mjs";
import { markBusyCheck, planFixes } from "../lib/stand-decision.mjs";
import { judge } from "../lib/verdict.mjs";
import * as V from "../tools/stand-verbs.mjs";
import { alignModuleSet, closeDependencies, compareVersions, foldVersions, latestReleases, manifestRegistries, outdatedReason, parseManifestUrl, planTarget, releaseIndex, standAgainstModuleSet, standAgainstReleases, updatedManifest } from "../lib/stand-versions.mjs";
import { buildPlan, changesTable, checkVersions, editManifestText, insertModuleText, moduleSetExclude, moduleSetLink, prBranch, prPossible, removeModuleText } from "../stand-versions.mjs";
import { decisionLines } from "../lib/stand-decision.mjs";
import { nextStep } from "../chain.mjs";
import { labelRun, standForRun } from "../run.mjs";

const parseOrNull = (t) => { try { return JSON.parse(t); } catch { return null; } };
const manifestIdsOf = (m) => (m.Sources || []).flatMap((x) => (x.Modules || []).map((y) => y.Id));
const row = (id, title, expected, actual) => ({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const ZERO = "2026-12-21T10:00:00Z";
const MODEL = {
  environment: { name: "mock-stand", storeId: "B2B-store", catalogId: "cat", cultureName: "en-US", currencyCode: "USD" },
  data: { keywords: ["bolt", "box"] },
  accounts: { prefix: "JmeterAccount", domain: "yopmail.com", ranges: [{ from: 1, to: 6 }, { from: 10, to: 12 }] },
  groups: { Group3: { share: 50, orders: "creates" }, Group4: { share: 5, orders: "reads" } },
  stand: { ordersBaselineAt: ZERO, stockTarget: 9999 },
};
const POOL = [1, 2, 3, 4, 5, 6, 10, 11, 12];
const PRODUCTS = [
  { id: "p1", name: "bolt M8", trackInventory: true }, { id: "p2", name: "bolt M10", trackInventory: true },
  { id: "p3", name: "box small", trackInventory: true }, { id: "p4", name: "box large", trackInventory: true },
  { id: "p5", name: "gift card box", trackInventory: false },
];
const order = (id, customer, createdDate, items, storeId = "B2B-store") => ({ id, number: id, customer, storeId, createdDate, items });

/** The mock stand. `dirty`: orders after the zero point, stock used up, carts filled. */
function mockStand({ clock, dirty = true, lagIndex = false, extra = {} }) {
  const userId = (n) => (typeof n === "number" ? `u-${n}` : n);
  const users = [{ id: "u-admin", userName: "admin", email: "admin@x" }, ...POOL.map((n) => ({ id: `u-${n}`, userName: `JmeterAccount${n}@yopmail.com`, email: `JmeterAccount${n}@yopmail.com` })), { id: "u-stranger", userName: "someone@example.com", email: "someone@example.com" }];
  const stock = new Map([["p1|fc1", dirty ? 0 : 9999], ["p2|fc1", dirty ? 40 : 9999], ["p3|fc1", 9999], ["p4|fc1", dirty ? 2 : 9999], ...Object.entries(extra.stock || {})]);
  let orders = [
    order("old-1", 10, "2026-11-01T00:00:00Z", [{ productId: "p3", quantity: 1 }]), // history Group4 reads — before the zero point
    order("old-2", 11, "2026-11-02T00:00:00Z", [{ productId: "p3", quantity: 1 }]),
    order("ext-1", "u-stranger", "2026-12-21T12:00:00Z", [{ productId: "p1", quantity: 1 }]), // not the pool's
    ...(dirty ? [order("new-1", 1, "2026-12-21T11:00:00Z", [{ productId: "p1", quantity: 3 }]), order("new-2", 4, "2026-12-21T11:30:00Z", [{ productId: "p2", quantity: 2 }, { productId: "p5", quantity: 1 }])] : []),
    ...(extra.orders || []),
  ].map((o) => ({ ...o, customerId: userId(o.customer) }));
  const carts = [{ id: "c1", storeId: "B2B-store", customerId: "u-2", type: null, items: dirty ? [{ id: "li" }] : [] }, { id: "w1", storeId: "B2B-store", customerId: "u-2", type: "Wishlist", items: [{ id: "li" }] }];
  const pending = [];
  let indexSnapshot = new Map(stock);
  let lastIndexed = "2026-12-20T00:00:00Z";
  const transcript = [];
  const tokens = new Map();
  const sum = (map, pid) => [...map].filter(([k]) => k.startsWith(`${pid}|`)).reduce((a, [, v]) => a + v, 0);
  const applyDue = () => {
    for (let i = pending.length - 1; i >= 0; i--) if (pending[i].due <= clock.now()) { const p = pending.splice(i, 1)[0]; const k = `${p.productId}|fc1`; stock.set(k, (stock.get(k) || 0) + p.qty); if (!lagIndex) indexSnapshot = new Map(stock); }
  };
  const ok = (json, status = 200) => ({ status, json, text: json === undefined ? "" : JSON.stringify(json) });
  async function transport(req) {
    transcript.push({ method: req.method, path: req.path, mutating: req.mutating, user: req.form?.username });
    const b = req.json;
    const route = `${req.method} ${req.path}`;
    const auth = String(req.headers?.Authorization || "").replace(/^Bearer /, "");
    if (route !== "POST /connect/token" && !tokens.has(auth)) return ok({ error: "unauthorized" }, 401);
    switch (true) {
      case route === "POST /connect/token": {
        // a fault on one account's sign-in: no answer (sent, the stand may count it), a 5xx, or a stand setting
        const fault = extra.tokenFault?.user === req.form.username ? extra.tokenFault.kind : null;
        if (fault === "timeout") throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
        if (fault === "500") return ok({ error: "server_error" }, 500);
        if (fault === "store") return ok({ error: "invalid_grant", code: "user_cannot_login_in_store", error_description: "The user cannot sign in to this store." }, 400);
        const u = users.find((x) => x.userName === req.form.username);
        const pw = req.form.username === "admin" ? (extra.adminPassword ?? "A") : (extra.accountPassword ?? "P");
        if (!u || req.form.password !== pw) return ok({ error: "invalid_grant" }, 400);
        const t = `tok-${u.id}-${tokens.size}`;
        tokens.set(t, u.id);
        return ok({ access_token: t });
      }
      case route === "GET /api/platform/diagnostics/systeminfo": return ok({ platformVersion: "3.1076.0", installedModules: [] });
      case route.startsWith("GET /api/platform/settings/"): return ok({ value: true });
      case route === "POST /api/platform/security/users/search": { const all = users.filter((u) => u.userName.toLowerCase().startsWith(String(b.keyword).toLowerCase())); return ok({ totalCount: all.length, users: all.slice(b.skip, b.skip + b.take) }); }
      case route === "POST /api/order/customerOrders/search": {
        const hit = orders.filter((o) => (!b.storeIds || b.storeIds.includes(o.storeId)) && (!b.customerIds || b.customerIds.includes(o.customerId)) && (!b.startDate || o.createdDate >= b.startDate));
        return ok({ totalCount: hit.length, results: b.take ? hit.slice(b.skip, b.skip + b.take) : [] });
      }
      case route === "DELETE /api/order/customerOrders": {
        const o = orders.find((x) => x.id === req.query.ids);
        if (o) { orders = orders.filter((x) => x !== o); for (const it of o.items) if (PRODUCTS.find((p) => p.id === it.productId)?.trackInventory) pending.push({ due: clock.now() + 20000, productId: it.productId, qty: it.quantity }); }
        return ok(undefined, 204);
      }
      case route === "POST /api/catalog/listentries": { const list = PRODUCTS.filter((p) => !b.onlyWithTrackingInventory || p.trackInventory).map((p) => ({ type: "product", id: p.id })); return ok({ totalCount: list.length, listEntries: list.slice(b.skip, b.skip + b.take) }); }
      case route === "POST /api/catalog/products/plenty": return ok(PRODUCTS.filter((p) => b.includes(p.id)).map((p) => ({ id: p.id, trackInventory: p.trackInventory })));
      case route === "GET /api/stores/B2B-store": return ok({ id: "B2B-store", mainFulfillmentCenterId: "fc1" });
      case route === "POST /api/inventory/search": { applyDue(); const rows = [...stock].filter(([k]) => b.productIds.includes(k.split("|")[0])).map(([k, v]) => ({ id: `inv-${k}`, productId: k.split("|")[0], fulfillmentCenterId: "fc1", inStockQuantity: v, reservedQuantity: 0 })); return ok({ totalCount: rows.length, results: rows.slice(b.skip, b.skip + b.take) }); }
      case route === "PUT /api/inventory/plenty": for (const r of b) stock.set(`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity); if (!lagIndex) indexSnapshot = new Map(stock); return ok(undefined, 204);
      case route === "POST /api/carts/search": { const hit = carts.filter((c) => c.storeId === b.storeId && b.customerIds.includes(c.customerId) && (!b.hasLineItems || c.items.length)); return ok({ totalCount: hit.length, results: hit.slice(b.skip, b.skip + b.take).map((c) => ({ id: c.id, customerId: c.customerId, type: c.type, itemsCount: c.items.length })) }); }
      case /^DELETE \/api\/carts\/[^/]+\/items$/.test(route): { const c = carts.find((x) => x.id === decodeURIComponent(req.path.split("/")[3])); if (c) c.items = []; return ok(undefined, 204); }
      case route === "POST /api/platform/pushnotifications": return ok({ notifyEvents: b.ids.map((id) => (id === "n-index" ? { id, finished: lastIndexed, errorCount: 0, errors: [] } : null)).filter(Boolean) });
      case route === "POST /api/search/indexes/index": applyDue(); indexSnapshot = new Map(stock); lastIndexed = new Date(clock.now()).toISOString(); return ok({ id: "n-index" });
      case route === "GET /api/search/indexes": return ok([{ documentType: "Product", lastIndexationDate: lastIndexed, indexedDocumentsCount: PRODUCTS.length }]);
      case route === "POST /graphql": {
        const v = b.variables;
        const items = PRODUCTS.filter((p) => p.name.includes(v.query) && (!p.trackInventory || sum(indexSnapshot, p.id) > 0)).map((p) => ({ id: p.id, availabilityData: { isInStock: !p.trackInventory || sum(indexSnapshot, p.id) > 0, availableQuantity: sum(indexSnapshot, p.id) } }));
        return ok({ data: { products: { totalCount: items.length, items: items.slice(0, v.first) } } });
      }
      default: transcript[transcript.length - 1].unhandled = true; return ok({ error: `mock: no route ${route}` }, 404);
    }
  }
  return { transport, transcript, state: { get orders() { return orders; }, stock, carts } };
}

const fakeClock = () => { let t = Date.parse("2026-12-21T13:00:00Z"); return { now: () => t, sleep: async (ms) => { t += ms; } }; };

/** The real verbs over a fresh mock, in their own temporary harness root. */
function setup(opts = {}) {
  const clock = fakeClock();
  const mock = mockStand({ clock, ...opts });
  const root = mkdtempSync(join(tmpdir(), "lt-stand-"));
  const ctxFor = (verb, flags = {}) => ({
    api: createPlatformApi({ transport: mock.transport }), model: opts.model || MODEL, environment: "mock-stand", host: "stand.example.com", root,
    stateDir: join(root, ".vc-loadtest", "stand"), defaultStateDir: join(root, ".vc-loadtest", "stand"),
    out: join(root, ".vc-loadtest", verb === "check" ? "stand.json" : `stand/${verb}.json`), outRel: verb,
    adminLogin: "admin", adminPassword: "A", accountPassword: "P", clock, flags: { unattended: false, dryRun: false, approvedOrders: null, ...flags },
  });
  const run = (verb, flags) => V.VERBS[verb](ctxFor(verb, flags));
  /** stand-step.mjs record, without gh: the stand is free. */
  const record = (busy = []) => { const f = join(root, ".vc-loadtest", "stand.json"); const s = readJson(f); markBusyCheck(s, { at: new Date(clock.now()).toISOString(), ran: true, busy }); writeJson(f, s); };
  const tokenCalls = (user) => mock.transcript.filter((t) => t.path === "/connect/token" && (!user || (user === "pool" ? t.user !== "admin" : t.user === user))).length;
  return { mock, root, clock, run, record, tokenCalls, done: () => rmSync(root, { recursive: true, force: true }) };
}

export async function cases() {
  const out = [];

  { // s1 the model names no zero point: NO-GO before any stand call
    const e = setup({ model: { ...MODEL, stand: { stockTarget: 9999 } } });
    const r = await e.run("check");
    out.push(row("s1", "no stand.ordersBaselineAt: NO-GO MODEL_INVALID, nothing sent to the stand", { decision: "NO-GO", code: "MODEL_INVALID", calls: 0 }, { decision: r.decision, code: r.reasons[0]?.code, calls: e.mock.transcript.length }));
    e.done();
  }
  { // s2 a clean stand
    const e = setup({ dirty: false });
    const r = await e.run("check");
    out.push(row("s2", "a clean stand: GO, no stand-changing call", { decision: "GO", mutating: 0 }, { decision: r.decision, mutating: e.mock.transcript.filter((t) => t.mutating).length }));
    e.done();
  }
  { // s3-s8 the whole round on a dirty stand
    const e = setup();
    const c1 = await e.run("check");
    out.push(row("s3", "a dirty stand: the pool's 2 orders after the zero point and the stock are found; fixes cleanup → clear-carts → restock → check, no reindex", { decision: "NO-GO", codes: ["ORDERS_LEFT", "STOCK_EMPTY", "STOCK_LOW"], steps: ["cleanup", "clear-carts", "restock", "check"] },
      { decision: c1.decision, codes: c1.reasons.map((r) => r.code).filter((c) => c !== "INDEX_NOT_READY").sort(), steps: c1.fixes.steps }));
    const gated = await e.run("cleanup", { approvedOrders: 2 });
    out.push(row("s4", "no busy check after the stand check: every stand-changing verb refuses, nothing deleted", { code: "STAND_BUSY_UNKNOWN", mutating: 0 }, { code: gated.reasons?.[0]?.code, mutating: e.mock.transcript.filter((t) => t.mutating).length }));
    e.record();
    const unattended = await e.run("cleanup", { unattended: true });
    out.push(row("s5", "unattended: the deletion needs a person's yes — NO-GO, nothing deleted (D-091)", { decision: "NO-GO", code: "CLEANUP_NEEDS_YES", orders: 5 }, { decision: unattended.decision, code: unattended.reasons?.[0]?.code, orders: e.mock.state.orders.length }));
    const ask = await e.run("cleanup");
    out.push(row("s6", "attended: one question — the count, the pool, the zero point, the stand, the order set — and nothing deleted", { status: "ask", orders: 2, names: true, kept: 5 },
      { status: ask.status, orders: ask.orders, names: /Delete 2 orders of JmeterAccount1–6, 10–12@yopmail\.com created after 2026-12-21T10:00:00Z in B2B-store on mock-stand \(order set [0-9a-f]{8}\)\?/.test(ask.question), kept: e.mock.state.orders.length }));
    // the stand changes after the question, at the same count: one order of the pool replaced by another
    const i2 = e.mock.state.orders.findIndex((o) => o.id === "new-2");
    e.mock.state.orders.splice(i2, 1, { ...order("new-3", 5, "2026-12-21T12:30:00Z", [{ productId: "p4", quantity: 1 }]), customerId: "u-5" });
    const stale = await e.run("cleanup", { approvedOrders: 2 });
    out.push(row("s7", "a yes to the question before the orders changed is no yes, even at the same count: asked again, nothing deleted", { status: "ask", code: "CLEANUP_APPROVAL_STALE", orders: 2, left: 5 }, { status: stale.status, code: stale.reasons?.[0]?.code, orders: stale.orders, left: e.mock.state.orders.length }));
    const del = await e.run("cleanup", { approvedOrders: 2 });
    const kept = e.mock.state.orders.map((o) => o.id).sort();
    out.push(row("s8", "the yes to this set: only the pool's orders after the zero point are deleted, the history and a stranger's order stay; their stock came back", { deleted: 2, kept: ["ext-1", "old-1", "old-2"], returned: true },
      { deleted: del.deleted, kept, returned: del.stockReturned?.complete }));
    const carts = await e.run("clear-carts");
    const restock = await e.run("restock");
    const c2 = await e.run("check");
    out.push(row("s9", "clear-carts empties the pool's cart (not the wishlist), restock sets every tracked product to 9999, the repeat check is GO", { carts: 1, wishlist: 1, restocked: 3, stock: true, decision: "GO" },
      { carts: carts.cartsCleared, wishlist: e.mock.state.carts.find((c) => c.id === "w1").items.length, restocked: restock.restocked, stock: ["p1", "p2", "p3", "p4"].every((p) => (e.mock.state.stock.get(`${p}|fc1`) || 0) >= 9999), decision: c2.decision }));
    e.done();
  }
  { // s10 the search lags the stock: only then a reindex (D-094)
    // every "bolt" product out of stock in the index; the restock fills them, but no index event follows
    const e = setup({ lagIndex: true, extra: { stock: { "p2|fc1": 0 } } });
    await e.run("check"); e.record();
    await e.run("cleanup"); await e.run("cleanup", { approvedOrders: 2 });
    await e.run("clear-carts"); await e.run("restock");
    const c2 = await e.run("check");
    e.record();
    const rx = await e.run("reindex");
    const c3 = await e.run("check");
    out.push(row("s10", "stock restored but the search still lags: the repeat check asks for a reindex alone, after which it is GO", { codes: ["INDEX_NOT_READY"], steps: ["clear-carts", "reindex", "check"], reindexed: true, decision: "GO" },
      { codes: [...new Set(c2.reasons.map((r) => r.code))], steps: c2.fixes.steps, reindexed: rx.reindexed, decision: c3.decision }));
    out.push(row("s11", "a stock problem explains an empty search by itself: no reindex planned before the restock", ["cleanup", "clear-carts", "restock", "check"],
      planFixes({ reasons: [{ code: "ORDERS_LEFT", fixable: true }, { code: "STOCK_EMPTY", fixable: true }, { code: "INDEX_NOT_READY", fixable: true }] }).steps));
    e.done();
  }
  { // s12 the admin's password refused: recorded, never tried again
    const e = setup({ extra: { adminPassword: "other" } });
    const r1 = await e.run("check");
    const r2 = await e.run("check");
    out.push(row("s12", "a refused admin sign-in: NO-GO SIGN_IN_FAILED, recorded, and the next check sends no sign-in", { d1: "NO-GO", code: "SIGN_IN_FAILED", tries: 1, onRecord: true },
      { d1: r1.decision, code: r1.reasons[0]?.code, tries: e.tokenCalls("admin"), onRecord: /not tried/.test(r2.reasons[0]?.message || "") }));
    e.done();
  }
  { // s13 the pool's password refused: one try, then none
    const e = setup({ dirty: false, extra: { accountPassword: "other" } });
    const r1 = await e.run("check");
    await e.run("check");
    out.push(row("s13", "a refused pool sign-in stops the sampling at once, and the next check tries no pool account", { decision: "NO-GO", code: "SIGN_IN_FAILED", poolTries: 1 },
      { decision: r1.decision, code: r1.reasons.find((r) => r.code === "SIGN_IN_FAILED")?.code, poolTries: e.tokenCalls("pool") }));
    e.done();
  }
  { // s14 Group4's history: a sampled account without an order before the zero point is a note, not a NO-GO
    const e = setup({ dirty: false });
    const r = await e.run("check");
    out.push(row("s14", "pool accounts without history before the zero point are named in a note; the check stays GO", { decision: "GO", note: true }, { decision: r.decision, note: r.notes.some((n) => /sampled pool accounts have no order before the zero point/.test(n)) }));
    e.done();
  }
  { // s15 the chain and the run folder
    const stand = { kind: "vc-loadtest-stand", checkedAt: "2026-12-21T13:00:00Z", decision: "GO", resetId: "api-clean-v2-t9999" };
    const run = { runId: "r", profile: "sprint-closed", startedAt: "2026-12-21T14:00:00Z" };
    out.push(row("s15", "the chain prepares the stand after the script and before the run; the run carries the check taken before it, never one taken after", { step: "data", resetId: "api-clean-v2-t9999", after: null },
      { step: nextStep({ script: { status: "done" } }).step, resetId: labelRun(run, {}, standForRun(stand, run)).resetId, after: standForRun({ ...stand, checkedAt: "2026-12-21T15:00:00Z" }, run) }));
  }
  { // s16-s18 every sign-in is sent once: no retry on a timeout or a 5xx; only a refusal or no answer is recorded
    const e = setup({ dirty: false, extra: { tokenFault: { user: "admin", kind: "timeout" } } });
    const r1 = await e.run("check");
    const r2 = await e.run("check");
    out.push(row("s16", "an admin sign-in that got no answer is sent once, recorded (the stand may have counted it), and not sent again", { d: "NO-GO", tries: 1, recorded: "unknown", next: true },
      { d: r1.decision, tries: e.tokenCalls("admin"), recorded: anyRefused(e.root, "stand.example.com", "admin")?.outcome ?? null, next: /not tried/.test(r2.reasons[0]?.message || "") }));
    e.done();
    const f = setup({ dirty: false, extra: { tokenFault: { user: "admin", kind: "500" } } });
    const r3 = await f.run("check");
    out.push(row("s17", "a 5xx on the admin sign-in is not retried and not recorded as a refused password", { d: "NO-GO", tries: 1, recorded: null }, { d: r3.decision, tries: f.tokenCalls("admin"), recorded: anyRefused(f.root, "stand.example.com", "admin") }));
    f.done();
    const g = setup({ dirty: false, extra: { tokenFault: { user: "JmeterAccount1@yopmail.com", kind: "store" } } });
    const r4 = await g.run("check");
    out.push(row("s18", "a pool sign-in the stand refuses for a store setting (not login_failed): NO-GO, sampling stops, the password is not recorded as refused", { d: "NO-GO", tries: 1, recorded: null, named: true },
      { d: r4.decision, tries: g.tokenCalls("pool"), recorded: anyRefused(g.root, "stand.example.com", "pool"), named: /user_cannot_login_in_store/.test(r4.reasons.find((r) => r.code === "SIGN_IN_FAILED")?.message || "") }));
    g.done();
  }
  { // s19-s20 the run folder's stand.json: the check of THIS run only; a sales-only file is no check
    const stand = { kind: "vc-loadtest-stand", checkedAt: "2026-12-21T13:00:00Z", decision: "GO", resetId: "api-clean-v2-t9999" };
    const entry = { runId: "r", dispatchedAt: "2026-12-21T13:55:00Z" };
    const run = { runId: "r", profile: "sprint-closed", startedAt: "2026-12-21T14:00:00Z" };
    const smoke = { runId: "s", debug: true, dispatchedAt: "2026-12-21T13:20:00Z", status: "completed" };
    const prev = { runId: "p", debug: false, dispatchedAt: "2026-12-20T09:00:00Z", status: "completed" };
    out.push(row("s19", "a check followed by another run's dispatch no longer describes the stand; an aborted run without a start is matched by its dispatch", { ok: true, smokeBetween: null, oldSprint: null, aborted: true },
      { ok: standForRun(stand, run, { entry, runs: { r: entry, p: prev } }) === stand, smokeBetween: standForRun(stand, run, { entry, runs: { r: entry, s: smoke } }),
        oldSprint: standForRun({ ...stand, checkedAt: "2026-12-19T09:00:00Z" }, run, { entry, runs: { r: entry, p: prev } }), aborted: standForRun(stand, { runId: "r", status: "aborted" }, { entry, runs: { r: entry } }) === stand }));
    const salesOnly = { schemaVersion: 1, kind: "vc-loadtest-stand", environment: "mock-stand", salesPerSku: { p1: 3 }, salesCountedAt: "2026-12-22T09:00:00Z" };
    const v = judge({ run: { schemaVersion: 1, status: "complete", profile: "sprint-closed" }, summary: null, signatures: null, stand: salesOnly, thresholds: null, params: {} });
    out.push(row("s20", "a run folder's stand.json holding only sales (sales verb, no check) is no stand check: STAND_NOT_CHECKED (D-096), never STAND_NOT_GO", { notGo: false, notChecked: true },
      { notGo: v.reasons.some((r) => r.code === "STAND_NOT_GO"), notChecked: v.reasons.some((r) => r.code === "STAND_NOT_CHECKED") }));
  }
  { // s21 the busy check is good for BUSY_CHECK_MAX_AGE_MS: a step started later refuses, nothing changed
    const e = setup();
    await e.run("check"); e.record();
    await e.run("cleanup"); // the question
    await e.clock.sleep(61 * 60 * 1000); // the yes comes an hour later
    const late = await e.run("cleanup", { approvedOrders: 2 });
    const left = e.mock.state.orders.length;
    await e.run("check"); e.record();
    const again = await e.run("cleanup", { approvedOrders: 2 });
    out.push(row("s21", "a yes that comes after the busy check aged past 60 min: refused, nothing deleted; after check + record the same yes deletes", { code: "STAND_BUSY_UNKNOWN", left: 5, deleted: 2 },
      { code: late.reasons?.[0]?.code, left, deleted: again.deleted }));
    e.done();
  }
  { // s22 an aborted run sends the chain back to /loadtest-data before the retry
    const chain = { script: { status: "done" }, data: { status: "done", at: "2026-12-21T13:00:00.000Z" }, run: { status: "failed", at: "2026-12-21T14:00:00.000Z" } };
    out.push(row("s22", "run failed after data done: the next step is data again; once data is done after the failure, the run", { first: "data", after: "run" },
      { first: nextStep(chain).step, after: nextStep({ ...chain, data: { status: "done", at: "2026-12-21T15:00:00.000Z" } }).step }));
  }
  { // v1-v6 the stand against the newest releases (D-097)
    const registry = [
      { Id: "VirtoCommerce.Catalog", Versions: [{ Version: "3.1048.0" }, { Version: "3.1059.0" }, { Version: "3.1060.0", VersionTag: "alpha.1" }] },
      { Id: "VirtoCommerce.XCart", Versions: [{ Version: "3.1054.0" }] },
      { Id: "VirtoCommerce.Orders", Versions: [{ Version: "3.1027.0" }] },
    ];
    const latest = latestReleases(registry);
    out.push(row("v1", "versions: a pre-release is older than its release; the newest release ignores pre-releases", { pre: -1, num: true, catalog: "3.1059.0" },
      { pre: Math.sign(compareVersions("3.1059.0-alpha.3", "3.1059.0")), num: compareVersions("3.1100.0", "3.999.0") > 0, catalog: latest.get("VirtoCommerce.Catalog") }));
    const stand = { version: "3.1076.0", modules: [{ id: "VirtoCommerce.Catalog", version: "3.1048.0" }, { id: "VirtoCommerce.XCart", version: "3.1055.0-alpha.9" }, { id: "VirtoCommerce.Orders", version: "3.1027.0" }, { id: "Custom.Module", version: "1.0.0" }] };
    const cmp = standAgainstReleases(stand, latest, "3.1118.0");
    out.push(row("v2", "the stand: a module behind its newest release is listed, an alpha newer than it is not, an unknown module is named, never judged; the platform too", { behind: ["VirtoCommerce.Catalog"], unknown: ["Custom.Module"], platform: true },
      { behind: cmp.behind.map((b) => b.id), unknown: cmp.unknown, platform: cmp.platform.behind }));
    const manifest = { PlatformVersion: "3.1076.0", PlatformImageTag: "3.1076.0", Sources: [{ Name: "AzureBlob", Modules: [] }, { Name: "GithubReleases", Modules: [{ Id: "VirtoCommerce.Catalog", Version: "3.1048.0" }, { Id: "VirtoCommerce.XCart", Version: "3.1060.0" }, { Id: "Custom.Module", Version: "1.0.0" }] }] };
    const up = updatedManifest(manifest, latest, "3.1118.0");
    out.push(row("v3", "the manifest: raised to the newest releases, never lowered, nothing added or removed; the platform and its image tag move together", { changes: ["platform", "VirtoCommerce.Catalog"], xcart: "3.1060.0", count: 3, tag: "3.1118.0" },
      { changes: up.changes.map((c) => c.id), xcart: up.manifest.Sources[1].Modules[1].Version, count: up.manifest.Sources[1].Modules.length, tag: up.manifest.PlatformImageTag }));
    const text = JSON.stringify(manifest, null, 2);
    const edited = editManifestText(text, up.changes);
    const changed = text.split("\n").filter((l, i) => l !== edited.split("\n")[i]).length;
    out.push(row("v4", "the manifest's text: only the changed version lines differ, and the result parses to the updated manifest", { lines: 3, same: true },
      { lines: changed, same: JSON.stringify(JSON.parse(edited)) === JSON.stringify(up.manifest) }));
    const twice = `${text.slice(0, -1)}, "Again": { "Id": "VirtoCommerce.Catalog", "Version": "3.1048.0" }}`;
    out.push(row("v5", "a change that cannot be placed exactly once is not made (nothing is written)", null, editManifestText(twice, up.changes.filter((c) => c.id !== "platform"))));
    const virto = { moduleRegistry: "https://registry.default/modules_v3.json", platformReleases: "https://releases.example/latest" };
    const ownRegistry = { ...manifest, Sources: [{ Name: "GithubReleases", ModuleSources: ["https://registry.own/modules_v3.json"], Modules: manifest.Sources[1].Modules }] };
    const asked = [];
    const get = async (url) => { asked.push(url); return url.includes("registry") ? registry : { tag_name: "3.1118.0" }; };
    const profileWith = (link) => ({ loadtest: { stand: link ? { deployManifest: link } : {} } });
    const link = "https://github.com/VirtoCommerce/vc-deploy-dev/blob/vcptcore-loadtest/backend/packages.json";
    const fromManifest = await checkVersions({ platform: stand }, profileWith(link), { get, getText: async () => JSON.stringify(ownRegistry), virto });
    const registriesAsked = asked.filter((u) => u.includes("registry"));
    asked.length = 0;
    const noLink = await checkVersions({ platform: stand }, profileWith(null), { get, virto });
    const down = await checkVersions({ platform: stand }, profileWith(null), { get: async () => { throw new Error("HTTP 503"); }, virto, unattended: true });
    const downAttended = await checkVersions({ platform: stand }, profileWith(null), { get: async () => { throw new Error("HTTP 503"); }, virto });
    out.push(row("v6", "the check: the registries come from the stand's own vc-package.json (its ModuleSources), the platform's default registry only without one; behind ⇒ STAND_OUTDATED; sources silent — a note attended, VERSIONS_UNKNOWN unattended",
      { asked: ["https://registry.own/modules_v3.json"], outdated: "STAND_OUTDATED", fallback: ["https://registry.default/modules_v3.json"], down: "VERSIONS_UNKNOWN", attended: null, note: true },
      { asked: registriesAsked, outdated: fromManifest.reason?.code, fallback: noLink.versions.registries, down: down.reason?.code, attended: downAttended.reason, note: downAttended.notes.length === 1 }));
    out.push(row("v7", "the one setting is a link to vc-package.json: a GitHub blob link gives repository, branch, path and its raw URL; an Azure Repos link is read from a local copy; anything else is refused",
      { github: ["VirtoCommerce/vc-deploy-dev", "vcptcore-loadtest", "backend/packages.json", true], azure: ["main", null], other: null, regs: ["https://registry.own/modules_v3.json"] },
      { github: (({ repo, branch, path, raw }) => [repo, branch, path, raw.startsWith("https://raw.githubusercontent.com/")])(parseManifestUrl(link)), azure: (({ branch, raw }) => [branch, raw])(parseManifestUrl("https://dev.azure.com/o/p/_git/r?path=/vc-package.json&version=GBmain")), other: parseManifestUrl("https://gitlab.com/x/y/-/blob/main/vc-package.json"), regs: manifestRegistries(ownRegistry) }));
    const privateLink = await checkVersions({ platform: stand }, profileWith(link), { get, getText: async () => { throw new Error("HTTP 404"); }, virto });
    out.push(row("v8", "a link that is set but cannot be read: the default registry is used and the person is told so in a note", { registries: ["https://registry.default/modules_v3.json"], note: true },
      { registries: privateLink.versions.registries, note: privateLink.notes.some((n) => /could not be read/.test(n) && /default registry/.test(n)) }));
    const rec = { decision: "GO", reasons: [] };
    foldVersions(rec, down);
    const afterUnknown = rec.decision;
    const current = { versions: { checked: true, behind: [] }, reason: null };
    foldVersions(rec, current);
    const busy = { decision: "NO-GO", reasons: [{ code: "VERSIONS_UNKNOWN" }, { code: "STAND_BUSY" }] };
    foldVersions(busy, current);
    out.push(row("v9", "record run again on the same check: the earlier version reason is replaced, not kept — GO again when it was the only reason; other reasons stay", { first: "NO-GO", again: "GO", reasons: [], other: ["NO-GO", ["STAND_BUSY"]] },
      { first: afterUnknown, again: rec.decision, reasons: rec.reasons.map((r) => r.code), other: [busy.decision, busy.reasons.map((r) => r.code)] }));
    // v10-v14 — 0.8.2, from the first live check: a module the new versions require (UCP → MCP broke the deploy);
    // a plan's target stands while its deploy lands (D-100); one versions line; the pull request offer (D-099)
    const reg2 = [
      { Id: "VirtoCommerce.UCP", Versions: [{ Version: "3.1013.0", PlatformVersion: "3.1100.0", Dependencies: [{ Id: "VirtoCommerce.MCP", Version: "3.1005.0" }, { Id: "VirtoCommerce.Opt", Version: "1.0.0", Optional: true }] }] },
      { Id: "VirtoCommerce.MCP", Versions: [{ Version: "3.1006.0", Dependencies: [{ Id: "VirtoCommerce.Core", Version: "3.1010.0" }] }] },
      { Id: "VirtoCommerce.Core", Versions: [{ Version: "3.1009.0" }, { Version: "3.1016.0" }] },
      { Id: "VirtoCommerce.Big", Versions: [{ Version: "2.0.0", PlatformVersion: "9.0.0" }] },
    ];
    const lat2 = latestReleases(reg2);
    const idx2 = releaseIndex(reg2);
    const man2 = { PlatformVersion: "3.1119.0", Sources: [{ Name: "GithubReleases", Modules: [{ Id: "VirtoCommerce.Core", Version: "3.1009.0" }, { Id: "VirtoCommerce.UCP", Version: "3.1013.0" }] }] };
    const closed = closeDependencies(man2, idx2, lat2);
    const bad = closeDependencies({ PlatformVersion: "3.1119.0", Sources: [{ Name: "S", Modules: [{ Id: "VirtoCommerce.Big", Version: "2.0.0" }, { Id: "X.Unknown", Version: "1.0.0" }] }] }, releaseIndex([...reg2, { Id: "X.Unknown", Versions: [{ Version: "1.0.0", Dependencies: [{ Id: "X.Gone", Version: "1.0.0" }] }] }]), lat2);
    out.push(row("v10", "requirements closed: a required module the manifest lacks is added at its newest release, its own requirements followed, an older one raised; an optional one is not; what cannot be met is a problem",
      { added: ["VirtoCommerce.MCP 3.1006.0 by VirtoCommerce.UCP"], raised: ["VirtoCommerce.Core 3.1009.0 → 3.1016.0"], problems: 0, bad: 2 },
      { added: closed.added.map((a) => `${a.id} ${a.version} by ${a.requiredBy}`), raised: closed.raised.map((r) => `${r.id} ${r.from} → ${r.to}`), problems: closed.problems.length, bad: bad.problems.length }));
    const text2 = JSON.stringify(man2, null, 2);
    const ins = insertModuleText(text2, { id: "VirtoCommerce.MCP", version: "3.1006.0", after: "VirtoCommerce.UCP" });
    const insMods = JSON.parse(ins).Sources[0].Modules.map((m) => m.Id);
    out.push(row("v11", "the added module is written right after the module that needs it, the way that entry is written; the text parses; an unknown requirer is not placed",
      { order: ["VirtoCommerce.Core", "VirtoCommerce.UCP", "VirtoCommerce.MCP"], indent: true, none: null },
      { order: insMods, indent: /\n( *)"Id": "VirtoCommerce\.UCP"[\s\S]*\n\1"Id": "VirtoCommerce\.MCP"/.test(ins), none: insertModuleText(text2, { id: "A", version: "1", after: "Nope" }) }));
    const tgt = planTarget({ PlatformVersion: "3.1119.0", Sources: [{ Modules: [{ Id: "VirtoCommerce.Catalog", Version: "3.1059.0" }] }] });
    const planAt = "2026-12-22T10:00:00.000Z";
    const plan = { at: planAt, from: link, target: tgt };
    const later = new Date("2026-12-22T12:00:00Z");
    const regNewer = [{ Id: "VirtoCommerce.Catalog", Versions: [{ Version: "3.1059.0" }, { Version: "3.1060.0" }] }];
    const getNewer = async (url) => (url.includes("registry") ? regNewer : { tag_name: "3.1120.0" });
    const onTarget = { version: "3.1119.0", modules: [{ id: "VirtoCommerce.Catalog", version: "3.1059.0" }] };
    const belowTarget = { version: "3.1118.0", modules: [{ id: "VirtoCommerce.Catalog", version: "3.1059.0" }] };
    const ownLink = async () => JSON.stringify(ownRegistry);
    const met = await checkVersions({ platform: onTarget }, profileWith(link), { get: getNewer, getText: ownLink, virto, plan, now: later });
    const notYet = await checkVersions({ platform: belowTarget }, profileWith(link), { get: getNewer, getText: ownLink, virto, plan, now: later });
    const stale = await checkVersions({ platform: onTarget }, profileWith(link), { get: getNewer, getText: ownLink, virto, plan, now: new Date("2027-01-10T00:00:00Z") });
    const otherLink = await checkVersions({ platform: onTarget }, profileWith("https://github.com/o/r/blob/main/vc-package.json"), { get: getNewer, getText: ownLink, virto, plan, now: later });
    out.push(row("v12", "D-100: on the plan's target ⇒ no NO-GO, a release after the plan is a note; below the target ⇒ STAND_OUTDATED naming the plan; a plan older than 14 days or for another link ⇒ the newest releases again",
      { met: [null, true], notYet: ["STAND_OUTDATED", true], stale: "STAND_OUTDATED", other: "STAND_OUTDATED" },
      { met: [met.reason, met.notes.some((n) => /released after the plan/.test(n) && /Catalog 3\.1059\.0 → 3\.1060\.0/.test(n))], notYet: [notYet.reason?.code, /target of the plan made/.test(notYet.reason?.message || "")], stale: stale.reason?.code, other: otherLink.reason?.code }));
    const linesOk = decisionLines({ decision: "GO", reasons: [], notes: [], versions: { checked: true, against: "plan", planAt, platform: { stand: "3.1119.0" } } });
    const linesOld = decisionLines({ decision: "NO-GO", reasons: [{ code: "STAND_OUTDATED", message: "m", fixable: false }], notes: [], versions: { checked: true, platform: { stand: "3.1076.0" } } });
    out.push(row("v13", "the versions get one line: ✓ when they check out, none beside a STAND_OUTDATED reason (no version under an unrelated ✓)",
      { ok: 1, outdated: 0, under: false }, { ok: linesOk.filter((l) => l.startsWith("✓ versions")).length, outdated: linesOld.filter((l) => l.startsWith("✓")).length, under: linesOld.some((l) => l.startsWith("✓") && /3\.1076/.test(l)) }));
    const ghFor = (repo, branches) => (args) => {
      if (args[1] === `repos/${repo.name}`) { if (!repo.read) throw new Error("HTTP 404"); return { permissions: { push: repo.push } }; }
      if (branches.some((b) => args[1] === `repos/${repo.name}/branches/${b}`)) return { name: "b" };
      throw new Error("HTTP 404");
    };
    const wh = parseManifestUrl(link);
    out.push(row("v14", "D-099: the PR is offered only on GitHub, with a token that may push, to a branch that exists; its branch is named after the plan",
      { ok: true, noPush: false, noBranch: false, azure: false, local: false, branch: "vc-loadtest/stand-update-20261222-100000Z" },
      { ok: prPossible(wh, "/x", ghFor({ name: wh.repo, read: true, push: true }, [wh.branch])).possible, noPush: prPossible(wh, "/x", ghFor({ name: wh.repo, read: true, push: false }, [wh.branch])).possible, noBranch: prPossible(wh, "/x", ghFor({ name: wh.repo, read: true, push: true }, [])).possible, azure: prPossible(parseManifestUrl("https://dev.azure.com/o/p/_git/r?path=/vc-package.json&version=GBmain"), "/x", () => ({})).possible, local: prPossible(null, "/x", () => ({})).possible, branch: prBranch(planAt) }));
    // v15 — a PlatformImageTag of its own (not the version string) stays, in the object and in the text alike: the
    // plan's text-vs-object check must not stop on it
    const tagged = { PlatformVersion: "3.1100.0", PlatformImageTag: "3.1100.0-linux", Sources: [{ Name: "S", Modules: [] }] };
    const upT = updatedManifest(tagged, new Map(), "3.1120.0");
    const edT = JSON.parse(editManifestText(JSON.stringify(tagged, null, 2), upT.changes));
    out.push(row("v15", "an image tag of its own stays (object and text agree, so the plan does not stop); the platform still moves",
      { tag: "3.1100.0-linux", text: "3.1100.0-linux", platform: "3.1120.0" }, { tag: upT.manifest.PlatformImageTag, text: edT.PlatformImageTag, platform: upT.manifest.PlatformVersion }));
    // v16-v20 — D-105: which modules a stand deploys comes from the reference stand (VirtoStart for Virto's stands)
    const reg3 = [
      { Id: "VirtoCommerce.Core", Versions: [{ Version: "3.1016.0" }] },
      { Id: "VirtoCommerce.AdminAngularJs", Versions: [{ Version: "3.1106.0", PlatformVersion: "3.1111.0" }] },
      { Id: "VirtoCommerce.PageBuilderModule", Versions: [{ Version: "3.1042.0" }] },
      { Id: "VirtoCommerce.Datatrans", Versions: [{ Version: "3.1003.0" }] },
      { Id: "VirtoCommerce.Needs", Versions: [{ Version: "1.0.0", Dependencies: [{ Id: "VirtoCommerce.Datatrans", Version: "3.1000.0" }] }] },
    ];
    const lat3 = latestReleases(reg3);
    const idx3 = releaseIndex(reg3);
    const own3 = { PlatformVersion: "3.1119.0", Sources: [{ Name: "AzureBlob", Modules: [] }, { Name: "GithubReleases", ModuleSources: ["https://registry.own/modules_v3.json"], Modules: [{ Id: "VirtoCommerce.Core", Version: "3.1016.0" }, { Id: "VirtoCommerce.PageBuilderModule", Version: "3.1042.0" }, { Id: "Client.Own", Version: "1.0.0" }] }] };
    const ref3 = { PlatformVersion: "3.1116.0", Sources: [{ Name: "GithubReleases", Modules: [{ Id: "VirtoCommerce.Core", Version: "3.1010.0" }, { Id: "VirtoCommerce.AdminAngularJs", Version: "3.1106.0" }] }] };
    const al = alignModuleSet(own3, ref3, lat3);
    out.push(row("v16", "the module set: a reference module the manifest lacks is added at its newest release into the registry source; a registry module the reference lacks is removed; the stand's own module stays; versions are not taken from the reference",
      { added: ["VirtoCommerce.AdminAngularJs 3.1106.0 after Client.Own"], removed: ["VirtoCommerce.PageBuilderModule"], mods: ["VirtoCommerce.Core", "Client.Own", "VirtoCommerce.AdminAngularJs"], core: "3.1016.0", problems: 0 },
      { added: al.added.map((a) => `${a.id} ${a.version} after ${a.after}`), removed: al.removed.map((r) => r.id), mods: al.manifest.Sources[1].Modules.map((x) => x.Id), core: al.manifest.Sources[1].Modules[0].Version, problems: al.problems.length }));
    const text3 = JSON.stringify(own3, null, 2);
    const rm = removeModuleText(text3, "VirtoCommerce.PageBuilderModule");
    const rmFirst = removeModuleText(text3, "VirtoCommerce.Core");
    const rmLast = removeModuleText(text3, "Client.Own");
    const plus = insertModuleText(rm, { id: "VirtoCommerce.AdminAngularJs", version: "3.1106.0", after: "Client.Own" });
    out.push(row("v17", "the manifest's text: a removed entry goes with its comma (first, middle and last alike), other lines stay; the added one follows the source's last entry; the result parses to the aligned manifest",
      { parses: [true, true, true], same: true, kept: true, none: null },
      { parses: [rm, rmFirst, rmLast].map((t) => !!parseOrNull(t)), same: JSON.stringify(JSON.parse(plus)) === JSON.stringify(al.manifest), kept: text3.split("\n").filter((l) => !/PageBuilder|3\.1042/.test(l)).length - 2 === rm.split("\n").length, none: removeModuleText(text3, "Nope") }));
    const needs = alignModuleSet({ ...own3, Sources: [{ Name: "GithubReleases", ModuleSources: ["r"], Modules: [{ Id: "VirtoCommerce.Needs", Version: "1.0.0" }, { Id: "VirtoCommerce.Datatrans", Version: "3.1003.0" }] }] }, { Sources: [{ Modules: [{ Id: "VirtoCommerce.Needs" }] }] }, lat3);
    const reAdded = closeDependencies(needs.manifest, idx3, lat3).added.map((a) => a.id);
    const kept = alignModuleSet({ ...own3, Sources: [{ Name: "GithubReleases", ModuleSources: ["r"], Modules: [{ Id: "VirtoCommerce.Needs", Version: "1.0.0" }, { Id: "VirtoCommerce.Datatrans", Version: "3.1003.0" }] }] }, { Sources: [{ Modules: [{ Id: "VirtoCommerce.Needs" }] }] }, lat3, { keep: reAdded });
    const unknownRef = alignModuleSet(own3, { Sources: [{ Modules: [{ Id: "X.Unknown" }] }] }, lat3);
    out.push(row("v18", "a removed module a kept one requires comes back through the requirements and is then kept, not removed; a reference module no registry knows is skipped and named, never a stop",
      { reAdded: ["VirtoCommerce.Datatrans"], keptRemoved: [], problems: 0, skipped: ["X.Unknown"] },
      { reAdded, keptRemoved: kept.removed.map((r) => r.id), problems: unknownRef.problems.length, skipped: unknownRef.skipped }));
    const virtoK = { moduleSet: { link: "https://github.com/VirtoCommerce/vc-deploy-dev/blob/virtostart/backend/packages.json", for: ["VirtoCommerce/vc-deploy-dev"] } };
    const lt = "https://github.com/VirtoCommerce/vc-deploy-dev/blob/vcptcore-loadtest/backend/packages.json";
    out.push(row("v19", "the reference link: knowledge's VirtoStart for a stand whose manifest is in vc-deploy-dev; the project's own link wins; false switches it off; a client's repository gets none; never the stand's own manifest",
      { ours: virtoK.moduleSet.link, own: "https://github.com/o/r/blob/main/ref.json", off: null, client: null, self: null },
      { ours: moduleSetLink({ loadtest: { stand: { deployManifest: lt } } }, virtoK), own: moduleSetLink({ loadtest: { stand: { deployManifest: lt, moduleSet: "https://github.com/o/r/blob/main/ref.json" } } }, virtoK), off: moduleSetLink({ loadtest: { stand: { deployManifest: lt, moduleSet: false } } }, virtoK), client: moduleSetLink({ loadtest: { stand: { deployManifest: "https://github.com/client/deploy/blob/main/vc-package.json" } } }, virtoK), self: moduleSetLink({ loadtest: { stand: { deployManifest: virtoK.moduleSet.link } } }, virtoK) }));
    const st3 = { version: "3.1119.0", modules: [{ id: "VirtoCommerce.Core", version: "3.1016.0" }, { id: "VirtoCommerce.PageBuilderModule", version: "3.1042.0" }, { id: "Client.Own", version: "1.0.0" }] };
    const getRef = async (url) => (url.includes("virtostart") ? JSON.stringify(ref3) : JSON.stringify(own3));
    const get3 = async (url) => (url.includes("registry") ? reg3 : { tag_name: "3.1119.0" });
    const chk = await checkVersions({ platform: st3 }, { loadtest: { stand: { deployManifest: lt } } }, { get: get3, getText: getRef, virto: { ...virto, ...virtoK } });
    const sameSet = standAgainstModuleSet({ modules: [{ id: "VirtoCommerce.Core", version: "3.1016.0" }, { id: "VirtoCommerce.AdminAngularJs", version: "3.1106.0" }] }, manifestIdsOf(ref3), lat3, idx3);
    const tbl = changesTable({ changes: [], added: [{ id: "VirtoCommerce.AdminAngularJs", version: "3.1106.0", requiredBy: null }], removed: [{ id: "VirtoCommerce.PageBuilderModule", version: "3.1042.0" }], where: parseManifestUrl(lt), reference: virtoK.moduleSet.link });
    out.push(row("v20", "the check: a stand missing a reference module or carrying one it lacks is STAND_OUTDATED naming them, even with every version current; the same set is no reason; the table says added and removed by the set",
      { code: "STAND_OUTDATED", missing: ["VirtoCommerce.AdminAngularJs"], extra: ["VirtoCommerce.PageBuilderModule"], named: true, same: [[], []], none: null, table: [true, true] },
      { code: chk.reason?.code, missing: chk.versions.set?.missing, extra: chk.versions.set?.extra, named: /AdminAngularJs/.test(chk.reason?.message || "") && /PageBuilderModule/.test(chk.reason?.message || ""), same: [sameSet.missing, sameSet.extra], none: outdatedReason({ behind: [], platform: { behind: false }, set: sameSet }), table: [/in the reference stand's module set/.test(tbl), /removed: not in the reference/.test(tbl)] }));
    // v21-v24 — the review of 0.8.4: the whole plan assembled (buildPlan), an older plan, requirement chains, empty source
    const reg4 = [
      ...reg3,
      { Id: "VirtoCommerce.Chain", Versions: [{ Version: "1.0.0", Dependencies: [{ Id: "VirtoCommerce.Needs", Version: "1.0.0" }] }] },
      { Id: "VirtoCommerce.Old", Versions: [{ Version: "1.0.0" }, { Version: "2.0.0" }] },
    ];
    const nr4 = { latest: latestReleases(reg4), index: releaseIndex(reg4), platformLatest: "3.1119.0" };
    const own4 = { PlatformVersion: "3.1119.0", Sources: [{ Name: "GithubReleases", ModuleSources: ["r"], Modules: [{ Id: "VirtoCommerce.Core", Version: "3.1016.0" }, { Id: "VirtoCommerce.Old", Version: "1.0.0" }, { Id: "VirtoCommerce.Chain", Version: "1.0.0" }, { Id: "VirtoCommerce.Needs", Version: "1.0.0" }, { Id: "VirtoCommerce.Datatrans", Version: "3.1003.0" }, { Id: "Client.Own", Version: "1.0.0" }] }] };
    const ref4 = { Sources: [{ Modules: [{ Id: "VirtoCommerce.Core" }, { Id: "VirtoCommerce.Chain" }, { Id: "VirtoCommerce.AdminAngularJs" }, { Id: "X.Unknown" }] }] };
    const text4 = JSON.stringify(own4, null, 2);
    const bp = buildPlan({ text: text4, manifest: own4, nr: nr4, reference: ref4 });
    out.push(row("v21", "the whole plan: a removed module's version change is dropped; a chain of requirements (Chain → Needs → Datatrans) is kept, not removed; the reference module goes after the source's last entry; the unknown one is skipped; the text equals the object",
      { removed: ["VirtoCommerce.Old"], changes: [], added: ["VirtoCommerce.AdminAngularJs"], skipped: ["X.Unknown"], mods: ["VirtoCommerce.Core", "VirtoCommerce.Chain", "VirtoCommerce.Needs", "VirtoCommerce.Datatrans", "Client.Own", "VirtoCommerce.AdminAngularJs"], same: true },
      { removed: bp.removed.map((r) => r.id), changes: bp.changes.map((c) => c.id), added: bp.added.map((a) => a.id), skipped: bp.skipped, mods: JSON.parse(bp.edited).Sources[0].Modules.map((x) => x.Id), same: JSON.stringify(JSON.parse(bp.edited)) === JSON.stringify(bp.manifest) }));
    const emptySrc = { PlatformVersion: "3.1119.0", Sources: [{ Name: "GithubReleases", ModuleSources: ["r"], Modules: [] }] };
    let stopped = null;
    try { buildPlan({ text: JSON.stringify(emptySrc, null, 2), manifest: emptySrc, nr: nr4, reference: ref4 }); } catch (e) { stopped = e.constructor.name === "Stop" && /by hand/.test(e.message); }
    out.push(row("v22", "a module to add into a source with no modules: a clean stop naming it, never a crash", true, stopped));
    const oldPlan = { at: "2026-12-22T10:00:00.000Z", from: lt, target: { platform: "3.1119.0", modules: { "VirtoCommerce.Core": "3.1016.0", "VirtoCommerce.PageBuilderModule": "3.1042.0", "Client.Own": "1.0.0" } } };
    const withOld = await checkVersions({ platform: st3 }, { loadtest: { stand: { deployManifest: lt } } }, { get: get3, getText: getRef, virto: { ...virto, ...virtoK }, plan: oldPlan, now: new Date("2026-12-23T10:00:00Z") });
    const aligned = await checkVersions({ platform: st3 }, { loadtest: { stand: { deployManifest: lt } } }, { get: get3, getText: getRef, virto: { ...virto, ...virtoK }, plan: { ...oldPlan, moduleSet: { from: virtoK.moduleSet.link } }, now: new Date("2026-12-23T10:00:00Z") });
    out.push(row("v23", "a standing plan that did not align the set (made before 0.8.4) does not stand: the set difference is not blamed on it, so step 2a plans again; a plan that aligned it is the set",
      { old: ["newest", false], aligned: ["plan", null] },
      { old: [withOld.versions.against, /target of the plan/.test(withOld.reason?.message || "")], aligned: [aligned.versions.against, aligned.reason] }));
    const chainStand = { modules: [{ id: "VirtoCommerce.Chain", version: "1.0.0" }, { id: "VirtoCommerce.Needs", version: "1.0.0" }, { id: "VirtoCommerce.Datatrans", version: "3.1003.0" }, { id: "VirtoCommerce.Old", version: "1.0.0" }] };
    const alpha = { modules: [{ id: "VirtoCommerce.Needs", version: "1.0.0-alpha.3" }, { id: "VirtoCommerce.Datatrans", version: "3.1003.0" }] };
    out.push(row("v24", "the check's requirement chain: a module required through another kept one is not extra, an alpha's requirements are read from its newest release; a set module no registry knows is not missing",
      { chain: ["VirtoCommerce.Old"], alpha: [], unknown: [] },
      { chain: standAgainstModuleSet(chainStand, ["VirtoCommerce.Chain"], nr4.latest, nr4.index).extra, alpha: standAgainstModuleSet(alpha, ["VirtoCommerce.Needs"], nr4.latest, nr4.index).extra, unknown: standAgainstModuleSet(alpha, ["VirtoCommerce.Needs", "X.Unknown"], nr4.latest, nr4.index).missing }));
    // v25 — a module taken out of the set (MFA on a load stand: a code step in every sign-in, the harness's included)
    const reg5 = [...reg4, { Id: "VirtoCommerce.MFA", Versions: [{ Version: "3.1012.0" }] }];
    const nr5 = { latest: latestReleases(reg5), index: releaseIndex(reg5), platformLatest: "3.1119.0" };
    const own5 = { PlatformVersion: "3.1119.0", Sources: [{ Name: "GithubReleases", ModuleSources: ["r"], Modules: [{ Id: "VirtoCommerce.Core", Version: "3.1016.0" }, { Id: "VirtoCommerce.MFA", Version: "3.1012.0" }] }] };
    const ref5 = { Sources: [{ Modules: [{ Id: "VirtoCommerce.Core" }, { Id: "VirtoCommerce.MFA" }] }] };
    const bp5 = buildPlan({ text: JSON.stringify(own5, null, 2), manifest: own5, nr: nr5, reference: ref5, exclude: ["VirtoCommerce.MFA"] });
    const virtoX = { moduleSet: { ...virtoK.moduleSet, exclude: ["VirtoCommerce.MFA"] } };
    const st5 = { version: "3.1119.0", modules: [{ id: "VirtoCommerce.Core", version: "3.1016.0" }, { id: "VirtoCommerce.MFA", version: "3.1012.0" }] };
    const getRef5 = async () => JSON.stringify(ref5);
    const get5 = async (url) => (url.includes("registry") ? reg5 : { tag_name: "3.1119.0" });
    const prof5 = { loadtest: { stand: { deployManifest: lt } } };
    const chk5 = await checkVersions({ platform: st5 }, prof5, { get: get5, getText: getRef5, virto: { ...virto, ...virtoX } });
    const planNoExclude = { at: "2026-12-23T10:00:00.000Z", from: lt, moduleSet: { from: virtoK.moduleSet.link }, target: { platform: "3.1119.0", modules: { "VirtoCommerce.Core": "3.1016.0", "VirtoCommerce.MFA": "3.1012.0" } } };
    const chkOld5 = await checkVersions({ platform: st5 }, prof5, { get: get5, getText: getRef5, virto: { ...virto, ...virtoX }, plan: planNoExclude, now: new Date("2026-12-23T12:00:00Z") });
    out.push(row("v25", "an excluded module (knowledge's MFA, plus the project's own list): removed from the manifest though the reference lists it, never added; the check calls it extra; a plan made without that exclusion does not stand",
      { removed: ["VirtoCommerce.MFA"], added: [], extra: ["VirtoCommerce.MFA"], code: "STAND_OUTDATED", old: "newest", merged: ["A.Own", "VirtoCommerce.MFA"] },
      { removed: bp5.removed.map((r) => r.id), added: bp5.added.map((a) => a.id), extra: chk5.versions.set?.extra, code: chk5.reason?.code, old: chkOld5.versions.against, merged: moduleSetExclude({ loadtest: { stand: { moduleSetExclude: ["A.Own", "VirtoCommerce.MFA"] } } }, virtoX) }));
  }
  return out;
}
