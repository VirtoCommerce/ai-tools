// scripts/tools/stand-verbs.mjs — the stand-preparation verbs of the `loadtest-stand` bridge tool (spec §5.1; D-039,
// D-091…D-094). Started by tools/stand.mjs; the rules are lib/stand-decision.mjs, the platform calls lib/platform-api.mjs.
//
//   node "$VC_RUN" loadtest-stand check       [--profile <p>] [--state-dir <dir>] [--out <file>] [--unattended]
//   node "$VC_RUN" loadtest-stand sales       [--state-dir <dir>] [--out test-results/<prevRunId>/stand.json]
//   node "$VC_RUN" loadtest-stand cleanup     [--state-dir <dir>] [--out <file>] [--approved-orders <n> | --unattended] [--dry-run]
//   node "$VC_RUN" loadtest-stand clear-carts [--state-dir <dir>] [--out <file>] [--dry-run]
//   node "$VC_RUN" loadtest-stand restock     [--state-dir <dir>] [--out <file>] [--dry-run]
//   node "$VC_RUN" loadtest-stand reindex     [--out <file>]
//
// Runs ONLY as the inner side of vc-init's $VC_RUN bridge (guard.requirePins): vc-secrets started it with the two
// passwords of the `loadtest` group, LOADTEST_ADMIN_PASSWORD and LOADTEST_ACCOUNT_PASSWORD, and the bridge handed it
// the trusted task's pin `host`. The passwords are read into local constants and removed from process.env first.
//
// Where it acts: the pinned stand host only (https; http only for a loopback pin, the local copy of a stand). The admin
// login is project-profile.json loadtest.stand.adminLogin. The load model is the harness's own
// K6_Platform/load-tests/model.json, read as JSON — no harness code runs in this secret-holding process.
//
// Sign-ins: every one is tried ONCE. A refused one is written to the refusal record (lib/sign-in.mjs) at once, and no
// sign-in of that kind (admin / pool) is tried again on this host until the operator stores the right password and
// asks for a retry (`/loadtest-init --retry-sign-in <id>`) — five failures lock a shared account.
//
// Output: one JSON line on stdout (guard.out); files only under the --out / --state-dir paths, which the bridge already
// limited to test-results/ or .vc-loadtest/ (re-checked here). A decision (GO / NO-GO / ask) exits 0; exit 1 = a
// failure, 2 = setup missing, 3 = refused. The verbs are exported so the reference cases (scripts/reference/stand.mjs)
// run this very code against a mock transport.
import { join, resolve, sep } from "node:path";
import { harness, outputRoot, readJson, writeJson } from "../lib/core.mjs";
import { createPlatformApi, fetchTransport } from "../lib/platform-api.mjs";
import { poolLabel } from "../lib/pool.mjs";
import { anyRefused, markSignIn } from "../lib/sign-in.mjs";
import {
  BUSY_CHECK_MAX_AGE_MS, HISTORY_SAMPLE, RULES_VERSION, STOCK_WAIT_MS, accountLogin, accountNumber, busyGateReasons, cleanupPermission, decide, inPool, planFixes,
  releasedPerProduct, resetId, salesPerSku, sampleNumbers, standModel, stockByProduct, stockReturn, stockTargets,
} from "../lib/stand-decision.mjs";

const DEFAULT_STATE = ".vc-loadtest/stand";
const DEFAULT_STAND = ".vc-loadtest/stand.json";
// Tool constants — chosen for this tool, not spec numbers (the spec's own is STOCK_WAIT_MS, 15 min). Each run writes
// them into stand.json (`waits`), so a reader sees what a check or a fix used.
const INDEX_WAIT_MS = 60 * 60 * 1000; // how long reindex waits for the product index rebuild
const POLL_MS = 15 * 1000; //           the poll interval of every wait
const AVAILABILITY_SAMPLE = 10; //      products whose search availability is compared with the stock in check
export const WAITS = Object.freeze({ busyCheckMaxAgeMs: BUSY_CHECK_MAX_AGE_MS, stockWaitMs: STOCK_WAIT_MS, indexWaitMs: INDEX_WAIT_MS, pollMs: POLL_MS, availabilitySample: AVAILABILITY_SAMPLE });

export const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/** A path the bridge allowed (relative, under test-results/ or .vc-loadtest/), made absolute under the harness root. */
export function runPath(root, rel) {
  const abs = resolve(root, String(rel));
  const ok = [join(root, "test-results") + sep, join(root, ".vc-loadtest") + sep].some((d) => abs.startsWith(d));
  if (!ok) throw Object.assign(new Error(`${rel}: files only under test-results/ or .vc-loadtest/`), { exit: 3 });
  return abs;
}

const nowIso = (ctx) => new Date(ctx.clock.now()).toISOString();
const reason = (code, message, fixable) => ({ code, message, fixable });

// ── the preparation round: what the fixes did since the last GO (stand.json gets it at the next check) ──

const roundFile = (dir) => join(dir, "round.json");
function readRound(ctx, dir = ctx.stateDir) {
  const r = readJson(roundFile(dir));
  return r && !r.closedAt ? r : { schemaVersion: 1, kind: "vc-loadtest-stand-round", startedAt: nowIso(ctx), deletions: [], notes: [], salesPerSku: {}, salesByOrder: {} };
}
function updateRound(ctx, mutate, dir = ctx.stateDir) {
  const r = readRound(ctx, dir);
  mutate(r);
  writeJson(roundFile(dir), r);
  return r;
}
const defaultStateDir = (ctx) => ctx.defaultStateDir || join(ctx.root, DEFAULT_STATE);

/** Sales per SKU of a set of orders, merged by order id (a repeat or an interrupted batch never double counts). */
function mergeSales(round, orders) {
  round.salesByOrder ||= {};
  for (const o of orders) round.salesByOrder[o.id] = salesPerSku([o]);
  const total = {};
  for (const per of Object.values(round.salesByOrder)) for (const [p, q] of Object.entries(per)) total[p] = (total[p] || 0) + q;
  round.salesPerSku = total;
  return total;
}

// ── the account pool: security user ids by account number (spec §5.1: CustomerId = the user id) ──

/** { pool, byNumber: Map<n, id>, byId: Map<id, n> } of the shared pool (D-084), cached per environment. */
async function poolUsers(ctx, { refresh = false } = {}) {
  const { pool } = standModel(ctx.model);
  const file = join(ctx.stateDir, "users.json");
  const cached = readJson(file);
  let ids;
  if (!refresh && cached?.environment === ctx.environment && cached.pool === poolLabel(pool) && cached.ids) ids = cached.ids;
  else {
    ids = {};
    for (const u of await ctx.api.searchUsers(pool.prefix)) {
      const n = accountNumber(u.userName, pool) ?? accountNumber(u.email, pool);
      if (inPool(pool, n)) ids[n] = u.id;
    }
    writeJson(file, { schemaVersion: 1, kind: "vc-loadtest-stand-users", environment: ctx.environment, pool: poolLabel(pool), capturedAt: nowIso(ctx), note: "security user ids of the pool accounts, by account number (spec §5.1)", ids });
  }
  const byNumber = new Map(Object.entries(ids).map(([n, id]) => [Number(n), id]));
  return { pool, byNumber, byId: new Map([...byNumber].map(([n, id]) => [id, n])) };
}

// ── sign-ins: once each, refusals recorded at once, never retried ──

async function signInAdmin(ctx) {
  if (!ctx.adminLogin) throw Object.assign(new Error("no admin login — project-profile.json loadtest.stand.adminLogin (run /loadtest-init)"), { exit: 2 });
  const onRecord = anyRefused(ctx.root, ctx.host, "admin");
  if (onRecord) return { ok: false, onRecord };
  // The credentials stay in this closure; the api keeps only the function, for one renewal on a 401 (an expired token).
  // Every sign-in it makes — the first and a renewal — is recorded at once when refused or unanswered.
  const login = ctx.adminLogin;
  const password = ctx.adminPassword;
  const s = { ok: false, last: null };
  const getToken = async () => {
    s.last = await ctx.api.tokenFor(login, password);
    recordSignIn(ctx, "admin", login, s.last);
    return s.last.token ?? null;
  };
  s.ok = await ctx.api.useAdmin(getToken);
  return s;
}

/** A refused or unanswered sign-in into the refusal record (lib/sign-in.mjs); anything else is not the password's. */
function recordSignIn(ctx, id, user, s) {
  if (s.refused) markSignIn(ctx.root, { id, host: ctx.host, user, refused: true, unknown: !!s.unknown, reason: s.reason });
}

/** The fixed reply when the admin cannot sign in: stop, and name the vc-secrets entry. */
function adminRefused(ctx, s) {
  const retry = "/loadtest-init --retry-sign-in admin";
  const why = s.onRecord ? `not tried — the admin's last sign-in on ${ctx.host} (${s.onRecord.at}) was refused or got no answer; store the right password (vc-secrets set loadtest-admin-password), then ${retry}`
    : s.last?.unknown ? `the sign-in got no answer (${s.last.why}) — recorded, as the stand may have counted it; it is not tried again until ${retry}`
    : s.last?.refused ? `the stand refused the admin's password (recorded — it is not tried again until ${retry})`
    : `the stand answered ${s.last?.why || "no token"}${s.last?.reason ? ` (${s.last.reason})` : ""} — a stand setting, not the stored password; not recorded`;
  return { status: "ok", decision: "NO-GO", reasons: [reason("SIGN_IN_FAILED", `the admin account cannot sign in: ${why}`, false)], environment: ctx.environment };
}

// ── gates every stand-changing verb passes ──

/** The busy gate: the latest stand.json must carry a busy check that ran after it and found no harness run. */
function busyRefusal(ctx) {
  if (ctx.flags.dryRun) return null;
  const reasons = busyGateReasons(readJson(join(ctx.root, DEFAULT_STAND)), ctx.clock.now());
  if (!reasons.length) return null;
  const r = { status: "ok", decision: "NO-GO", refused: true, reasons, message: reasons[0].message };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}
/** A model without a pool, a zero point or a store is a NO-GO before any stand call. */
function modelRefusal(ctx) {
  const { errors } = standModel(ctx.model);
  return errors.length ? { status: "ok", decision: "NO-GO", reasons: [reason("MODEL_INVALID", `model.json: ${errors.join("; ")}`, false)] } : null;
}

/** The pool's orders created after the zero point, in the harness's store (the search is store-wide, then filtered). */
async function ordersLeft(ctx, users) {
  const { since, storeId } = standModel(ctx.model);
  const all = await ctx.api.ordersSince(storeId, since);
  return all.filter((o) => users.byId.has(o.customerId) && String(o.createdDate || "") > since && o.storeId === storeId);
}

// ── verbs ──

export async function check(ctx) {
  const m = ctx.model;
  const env = m.environment || {};
  const round = readRound(ctx);
  const base = { schemaVersion: 1, kind: "vc-loadtest-stand", environment: ctx.environment, checkedAt: nowIso(ctx), profile: ctx.flags.profile || "sprint", rulesVersion: RULES_VERSION, resetId: resetId(m), waits: WAITS };
  const write = (stand) => { writeJson(ctx.out, stand); return summary(stand, ctx); };
  const sm = standModel(m);
  if (sm.errors.length) return write({ ...base, ...decide({ modelErrors: sm.errors }) });

  const admin = await signInAdmin(ctx);
  if (!admin.ok) return write({ ...base, decision: "NO-GO", reasons: adminRefused(ctx, admin).reasons, notes: [] });
  const sys = await ctx.api.systemInfo();
  const settings = { "Order.AdjustInventory": await ctx.api.setting("Order.AdjustInventory"), "Cart.EnableDeleteObsoleteCarts": await ctx.api.setting("Cart.EnableDeleteObsoleteCarts") };
  const users = await poolUsers(ctx, { refresh: true });

  // accounts: the edges of every range exist; a sample signs in the way k6 does — one refusal stops the sampling
  const missing = sm.pool.ranges.flatMap((r) => [r.from, r.to]).filter((n) => !users.byNumber.has(n)).map((n) => `${sm.pool.prefix}${n}`);
  const failedAccounts = [];
  let searchAs = null;
  const poolOnRecord = anyRefused(ctx.root, ctx.host, "pool");
  if (poolOnRecord) failedAccounts.push(`${poolOnRecord.user} (not tried — refused on ${poolOnRecord.at}; /loadtest-init --retry-sign-in pool)`);
  else {
    for (const n of sampleNumbers(sm.pool)) {
      if (!users.byNumber.has(n)) continue;
      const login = accountLogin(sm.pool, n);
      const s = await ctx.api.tokenFor(login, ctx.accountPassword, { storeId: env.storeId });
      if (!s.token) {
        recordSignIn(ctx, "pool", login, s);
        failedAccounts.push(s.refused && !s.unknown ? login : `${login} (${s.why}${s.refused ? "" : " — not the password; not recorded"})`);
        break;
      }
      searchAs ||= { token: s.token, userId: users.byNumber.get(n) };
    }
  }

  // orders: none of the pool's after the zero point; a sample of the pool has history before it (Group4 reads it)
  const left = await ordersLeft(ctx, users);
  const sampled = sampleNumbers(sm.pool, HISTORY_SAMPLE).filter((n) => users.byNumber.has(n));
  const withHistory = new Set((await ctx.api.listOrders(env.storeId, sampled.map((n) => users.byNumber.get(n)))).filter((o) => String(o.createdDate || "") <= sm.since).map((o) => o.customerId));
  const noHistory = sampled.filter((n) => !withHistory.has(users.byNumber.get(n))).map((n) => `${sm.pool.prefix}${n}`);

  // stock: every stock-tracked product of the catalog at least the target (D-093)
  const tracked = await ctx.api.trackedProductIds(env.catalogId);
  const sum = stockByProduct(await ctx.api.inventories(tracked));
  const t = stockTargets(m, tracked);
  const empty = tracked.filter((p) => !(sum[p] > 0));
  const low = t.targets ? tracked.filter((p) => sum[p] > 0 && sum[p] < t.targets[p]) : [];
  const stock = { empty, low, targetReason: t.reason };

  // index: every keyword finds in-stock products; the search's availability of a sample matches the stock (D-094)
  let index = null;
  if (searchAs) {
    const emptyKeywords = [];
    const picked = [];
    for (const query of m.data?.keywords || []) {
      const r = await ctx.api.xapiSearch({ accountToken: searchAs.token, userId: searchAs.userId, storeId: env.storeId, cultureName: env.cultureName, currencyCode: env.currencyCode, catalogId: env.catalogId, query });
      if (!r.totalCount) emptyKeywords.push(query);
      for (const it of r.items.slice(0, 2)) if (picked.length < AVAILABILITY_SAMPLE && !picked.some((s) => s.id === it.id)) picked.push(it);
    }
    const s2 = picked.length ? stockByProduct(await ctx.api.inventories(picked.map((s) => s.id))) : {};
    // A product that does not track inventory has no stock to compare (the search calls it in stock with quantity 0
    // and REST has no record — vcptcore-loadtest 2026-12-08): left out, never a reason to reindex.
    const differs = picked.filter((s) => s.isInStock !== ((s2[s.id] || 0) > 0)).map((s) => s.id);
    const trackedDiff = differs.length ? await ctx.api.trackedAmong(differs) : new Set();
    index = { emptyKeywords, availabilityMismatch: differs.filter((id) => trackedDiff.has(id)), untrackedSkipped: differs.filter((id) => !trackedDiff.has(id)) };
  }

  const decision = decide({
    signIn: { admin: true, failedAccounts }, accounts: { missing },
    orders: { left: left.length, since: sm.since, sampled: sampled.length, noHistory },
    stock, index,
    // A refused cleanup of this round still stands while its orders are on the stand.
    extra: left.length ? round.cleanupRefused || [] : [],
  });
  const stand = {
    ...base, ...decision, notes: [...decision.notes, ...round.notes],
    platform: { version: sys.platformVersion, modules: sys.modules }, settings, pool: poolLabel(sm.pool), ordersBaselineAt: sm.since,
    deletions: [...round.deletions, ...(round.cleanupProgress ? [{ ...round.cleanupProgress.deletion, count: round.cleanupProgress.ids.length, interrupted: true }] : [])],
    index, salesPerSku: round.salesPerSku, stockReturned: round.stockReturned || null,
    round: { startedAt: round.startedAt, cartsCleared: round.cartsCleared ?? null, restock: round.restock ?? null, reindex: round.reindex ?? (ctx.stateDir === defaultStateDir(ctx) ? null : readRound(ctx, defaultStateDir(ctx)).reindex ?? null) },
    counts: { ordersLeft: left.length, historySampled: sampled.length, historyMissing: noHistory.length, stockEmpty: empty.length, stockLow: low.length, tracked: tracked.length, accountsSampleFailed: failedAccounts.length },
  };
  if (stand.decision === "GO") updateRound(ctx, (r) => { r.closedAt = stand.checkedAt; });
  return write(stand);
}

function summary(stand, ctx) {
  return {
    status: "ok", decision: stand.decision, environment: stand.environment, resetId: stand.resetId,
    reasons: stand.reasons.map((r) => ({ code: r.code, message: r.message, fixable: r.fixable })), notes: stand.notes || [],
    fixes: stand.decision === "GO" ? { steps: [], blockedBy: [] } : planFixes({ reasons: stand.reasons }),
    platformVersion: stand.platform?.version ?? null, out: ctx.outRel,
  };
}

export async function sales(ctx) {
  const invalid = modelRefusal(ctx);
  if (invalid) return invalid;
  const admin = await signInAdmin(ctx);
  if (!admin.ok) return adminRefused(ctx, admin);
  const orders = await ordersLeft(ctx, await poolUsers(ctx));
  // Merged by order id, in the round and in the run folder's file: a repeat after a partial cleanup keeps the sales of
  // the orders already deleted.
  const perSku = updateRound(ctx, (r) => { mergeSales(r, orders); }).salesPerSku;
  const doc = readJson(ctx.out) || { schemaVersion: 1, kind: "vc-loadtest-stand", environment: ctx.environment };
  doc.salesByOrder = { ...(doc.salesByOrder || {}), ...Object.fromEntries(orders.map((o) => [o.id, salesPerSku([o])])) };
  const merged = {};
  for (const per of Object.values(doc.salesByOrder)) for (const [p, q] of Object.entries(per)) merged[p] = (merged[p] || 0) + q;
  doc.salesPerSku = merged;
  doc.salesCountedAt = nowIso(ctx);
  writeJson(ctx.out, doc);
  return { status: "ok", orders: orders.length, skus: Object.keys(perSku).length, units: Object.values(perSku).reduce((a, b) => a + b, 0), out: ctx.outRel };
}

export async function cleanup(ctx) {
  const env = ctx.model.environment;
  const done = (r) => { writeJson(ctx.out, { ...r, at: nowIso(ctx) }); return r; };
  const invalid = modelRefusal(ctx);
  if (invalid) return done({ ...invalid, deleted: 0 });
  const busy = busyRefusal(ctx);
  if (busy) return { ...busy, deleted: 0 };
  const admin = await signInAdmin(ctx);
  if (!admin.ok) return adminRefused(ctx, admin);
  const users = await poolUsers(ctx);
  const orders = await ordersLeft(ctx, users);
  const round0 = readRound(ctx);
  const perm = cleanupPermission({
    model: ctx.model, environment: ctx.environment, orders, poolIds: users.byId,
    attended: !ctx.flags.unattended, approvedOrders: ctx.flags.approvedOrders ?? null, askedHash: round0.cleanupAsk?.hash ?? null,
  });
  if (perm.verdict === "nothing" && !round0.cleanupProgress) return done({ status: "ok", decision: "GO", deleted: 0, message: `no orders of ${poolLabel(users.pool)} after the zero point to delete` });
  if (perm.verdict === "refused") {
    updateRound(ctx, (r) => { r.cleanupRefused = perm.reasons; });
    return done({ status: "ok", decision: "NO-GO", deleted: 0, orders: perm.count, reasons: perm.reasons });
  }
  if (perm.verdict === "ask") {
    // The yes the bridge can carry is a count; the order set it answers is bound here (hash in the question and the round).
    updateRound(ctx, (r) => { r.cleanupAsk = { hash: perm.hash, count: perm.count, at: nowIso(ctx) }; });
    return done({ status: "ask", decision: "NO-GO", deleted: 0, orders: perm.count, orderSet: perm.hash, question: perm.question, reasons: perm.reasons });
  }
  // An order with no line items: the stock it gives back cannot be counted. Deleting is irreversible, so nothing is
  // deleted rather than calling an empty release complete.
  const noItems = orders.filter((o) => !(o.items || []).length);
  if (noItems.length) {
    const reasons = [reason("ORDER_ITEMS_MISSING", `${noItems.length} of ${orders.length} orders came back with no line items — the stock they give back cannot be counted; nothing deleted`, false)];
    updateRound(ctx, (r) => { r.cleanupRefused = reasons; });
    return done({ status: "ok", decision: "NO-GO", deleted: 0, orders: orders.length, reasons });
  }

  // allowed: count the sales and the stock to come back BEFORE deleting (after the deletion they exist nowhere)
  const tracked = await ctx.api.trackedAmong(Object.keys(salesPerSku(orders)));
  const adjust = await ctx.api.setting("Order.AdjustInventory");
  const releasedNow = releasedPerProduct(orders, tracked);
  if (ctx.flags.dryRun) return done({ status: "ok", decision: "NO-GO", dryRun: true, wouldDelete: perm.count, permission: perm.permission, products: Object.keys(releasedNow).length, units: Object.values(releasedNow).reduce((a, b) => a + b, 0) });
  const measured = stockByProduct(await ctx.api.inventories(Object.keys(releasedNow)));
  // An earlier batch interrupted mid-way: its pre-deletion stock is the baseline, and its deleted orders' units are
  // still to come back — they join this wait.
  updateRound(ctx, (r) => {
    mergeSales(r, orders);
    delete r.cleanupRefused;
    delete r.cleanupAsk;
    r.cleanupProgress ||= { before: {}, releasedDone: {}, ids: [], deletion: { accounts: poolLabel(users.pool), since: standModel(ctx.model).since, environment: ctx.environment, store: env.storeId, startedAt: nowIso(ctx), permission: perm.permission, orderSet: perm.hash } };
    r.cleanupProgress.before = { ...measured, ...r.cleanupProgress.before };
  });

  const refused = [];
  for (const o of orders) {
    const res = await ctx.api.deleteOrder(o.id);
    if (res === "refused") { refused.push(o.number || o.id); continue; }
    // Recorded at once: an interruption leaves the count, the ids done and their units to come back.
    updateRound(ctx, (r) => {
      const p = r.cleanupProgress;
      p.ids.push(o.id);
      for (const [pid, q] of Object.entries(releasedPerProduct([o], tracked))) p.releasedDone[pid] = (p.releasedDone[pid] || 0) + q;
    });
  }
  const final = readRound(ctx).cleanupProgress;
  const lastDeletion = ctx.clock.now();
  const released = final.releasedDone;
  const before = final.before;
  const notes = [];
  let ret;
  if (adjust === false) {
    // Order.AdjustInventory off: a deletion gives no stock back, so there is nothing to wait for.
    ret = { complete: true, expected: 0, observed: 0, short: [], skipped: "Order.AdjustInventory is off" };
    notes.push("Order.AdjustInventory is off: the deleted orders give no stock back — no wait; the restock sets stock");
  } else {
    // wait for the release job: stock (all warehouses) back to before + released, ≤ 15 min from the last deletion
    ret = stockReturn(before, released, before);
    while (Object.keys(released).length) {
      ret = stockReturn(before, released, stockByProduct(await ctx.api.inventories(Object.keys(released))));
      if (ret.complete || ctx.clock.now() - lastDeletion >= STOCK_WAIT_MS) break;
      await ctx.clock.sleep(POLL_MS);
    }
    if (!ret.complete) notes.push(`stock of ${ret.short.length} products did not come back in full within 15 min of the last deletion (${ret.observed} of ${ret.expected} units) — the restock sets it anyway; a late return can only add`);
  }
  if (refused.length) notes.push(`${refused.length} orders were refused (403) and not deleted: ${refused.slice(0, 5).join(", ")}`);
  const stockReturned = { expected: ret.expected, observed: ret.observed, complete: ret.complete, ...(ret.skipped ? { skipped: ret.skipped } : {}) };
  const deletion = { ...final.deletion, count: final.ids.length, at: new Date(lastDeletion).toISOString(), refused: refused.length };
  updateRound(ctx, (r) => {
    r.deletions.push(deletion);
    delete r.cleanupProgress;
    r.stockReturned = stockReturned;
    r.notes.push(...notes);
  });
  const r = { status: "ok", decision: refused.length ? "NO-GO" : "GO", deleted: final.ids.length, refused: refused.length, permission: perm.permission ?? final.deletion.permission, stockReturned, notes };
  writeJson(ctx.out, { ...r, deletion });
  return r;
}

export async function clearCarts(ctx) {
  const blocked = modelRefusal(ctx) || busyRefusal(ctx);
  if (blocked) return blocked;
  const admin = await signInAdmin(ctx);
  if (!admin.ok) return adminRefused(ctx, admin);
  const users = await poolUsers(ctx);
  // Default and saved-for-later carts hold the pool's leftovers; a wishlist is not a cart the scenarios use. Items are
  // removed, the cart is kept (a deleted cart changes the load mix).
  const carts = (await ctx.api.cartsWithItems(ctx.model.environment.storeId, [...users.byNumber.values()])).filter((c) => String(c.type || "").toLowerCase() !== "wishlist");
  if (ctx.flags.dryRun) return { status: "ok", dryRun: true, carts: carts.length };
  for (const c of carts) await ctx.api.clearCart(c.id);
  updateRound(ctx, (r) => { r.cartsCleared = { carts: carts.length, at: nowIso(ctx) }; });
  const r = { status: "ok", cartsCleared: carts.length };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}

export async function restock(ctx) {
  const m = ctx.model;
  const busy = busyRefusal(ctx);
  if (busy) return busy;
  const admin = await signInAdmin(ctx);
  if (!admin.ok) return adminRefused(ctx, admin);
  const tracked = await ctx.api.trackedProductIds(m.environment.catalogId);
  const t = stockTargets(m, tracked);
  if (!t.targets) return { status: "ok", decision: "NO-GO", restocked: 0, reasons: [t.reason] };
  const main = await ctx.api.mainWarehouse(m.environment.storeId);
  if (!main) return { status: "ok", decision: "NO-GO", restocked: 0, reasons: [reason("STOCK_EMPTY", `store ${m.environment.storeId} has no main warehouse`, false)] };
  const records = await ctx.api.inventories(tracked);
  const sum = stockByProduct(records);
  const writes = [];
  for (const p of tracked) {
    if ((sum[p] || 0) >= t.targets[p]) continue; // only products below the target are written
    const rec = records.find((r) => r.productId === p && r.fulfillmentCenterId === main);
    const others = (sum[p] || 0) - (rec?.inStockQuantity || 0);
    writes.push({ record: rec?.record, productId: p, fulfillmentCenterId: main, inStockQuantity: t.targets[p] - others });
  }
  if (ctx.flags.dryRun) return { status: "ok", dryRun: true, wouldRestock: writes.length, basis: t.basis };
  await ctx.api.setStock(writes);
  updateRound(ctx, (r) => { r.restock = { products: writes.length, basis: t.basis, warehouse: main, at: nowIso(ctx) }; });
  const r = { status: "ok", restocked: writes.length, basis: t.basis };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}

export async function reindex(ctx) {
  const busy = busyRefusal(ctx);
  if (busy) return busy;
  const admin = await signInAdmin(ctx);
  if (!admin.ok) return adminRefused(ctx, admin);
  const productState = async () => (await ctx.api.indexStates()).find((s) => String(s.documentType).toLowerCase() === "product")?.lastIndexationDate ?? null;
  // The server's own value before the start: the fallback signal is that IT changes — never this machine's clock.
  const before = await productState();
  const started = ctx.clock.now();
  const id = await ctx.api.startIndex("Product");
  let done = false;
  let errors = 0;
  while (ctx.clock.now() - started < INDEX_WAIT_MS) {
    await ctx.clock.sleep(POLL_MS);
    const n = id ? (await ctx.api.notifications([id])).find((x) => x.id === id) : null;
    if (n?.finished) { done = true; errors = n.errorCount || 0; break; }
    // The notification may live on another instance: the index's last-indexation time moving is the fallback.
    const now = await productState();
    if (now && now !== before && (!before || Date.parse(now) > Date.parse(before))) { done = true; break; }
  }
  // reindex takes no --state-dir (the bridge allows --out only): it records into the default round, which check reads.
  updateRound(ctx, (r) => { r.reindex = { done, errors, at: nowIso(ctx), waits: { indexWaitMs: INDEX_WAIT_MS, pollMs: POLL_MS } }; }, defaultStateDir(ctx));
  const r = { status: "ok", decision: done && !errors ? "GO" : "NO-GO", reindexed: done, errors };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}

export const VERBS = { check, sales, cleanup, "clear-carts": clearCarts, restock, reindex };

/** A loopback stand pin (D-040): `localhost:<port>` or `127.0.0.1:<port>` — the local copy of a stand. */
export const LOOPBACK_PIN = /^(localhost|127\.0\.0\.1):([1-9]\d{0,4})$/;

// ── the CLI (inner side of the bridge only) ──

export async function main() {
  const { EX, fail, out, parseArgs, requirePins } = await import("./guard.mjs");
  const pins = requirePins("loadtest-stand");
  // Read the two passwords first and take them out of the environment: no env layer may replace them, and nothing
  // below can print them by dumping process.env.
  const adminPassword = process.env.LOADTEST_ADMIN_PASSWORD || "";
  const accountPassword = process.env.LOADTEST_ACCOUNT_PASSWORD || "";
  delete process.env.LOADTEST_ADMIN_PASSWORD;
  delete process.env.LOADTEST_ACCOUNT_PASSWORD;
  if (!adminPassword || !accountPassword) fail("the loadtest task gave no LOADTEST_ADMIN_PASSWORD / LOADTEST_ACCOUNT_PASSWORD — store them with vc-secrets set", EX.SETUP);
  if (!pins.host) fail("the trusted task pins no host — re-run /loadtest-init", EX.SETUP);
  const { verb, flags } = parseArgs(process.argv.slice(2), ["--unattended", "--dry-run", "--json"]);
  const run = VERBS[verb];
  if (!run) fail(`loadtest-stand ${verb}: not a verb of this vc-loadtest (known: whoami, ${Object.keys(VERBS).join(", ")})`, EX.REFUSED);
  const root = outputRoot();
  const model = readJson(harness.model(root));
  if (!model?.environment?.storeId) fail(`${harness.model(root)} is missing or has no environment.storeId`, EX.SETUP);
  const lt = readJson(process.env.PROJECT_PROFILE_PATH || join(root, "project-profile.json"))?.loadtest || {};
  const adminLogin = lt.stand?.adminLogin || "";
  if (!adminLogin) fail("project-profile.json has no loadtest.stand.adminLogin — run /loadtest-init", EX.SETUP);
  // The pin IS the stand: https on that host (http only for a loopback pin) — no file can move it elsewhere.
  const origin = LOOPBACK_PIN.test(pins.host) ? `http://${pins.host}` : `https://${pins.host}`;
  const defaultOut = verb === "check" ? DEFAULT_STAND : `${DEFAULT_STATE}/${verb}.json`;
  const outRel = flags["--out"] || defaultOut;
  try {
    const ctx = {
      api: createPlatformApi({ transport: fetchTransport(origin) }),
      model, environment: model.environment.name || lt.stand?.name || pins.host, host: pins.host, root,
      stateDir: runPath(root, flags["--state-dir"] || DEFAULT_STATE), defaultStateDir: runPath(root, DEFAULT_STATE), out: runPath(root, outRel), outRel,
      adminLogin, adminPassword, accountPassword, clock: realClock,
      flags: {
        profile: flags["--profile"], unattended: !!flags["--unattended"], dryRun: !!flags["--dry-run"],
        approvedOrders: flags["--approved-orders"] !== undefined ? Number(flags["--approved-orders"]) : null,
      },
    };
    if (ctx.flags.unattended && ctx.flags.approvedOrders !== null) fail("--approved-orders cannot be combined with --unattended", EX.REFUSED);
    out(await run(ctx), EX.OK);
  } catch (e) {
    let msg = String(e?.message || e);
    for (const secret of [adminPassword, accountPassword]) if (secret) msg = msg.split(secret).join("***");
    fail(msg, e?.exit ?? EX.FAILED);
  }
}

