#!/usr/bin/env node
// scripts/tools/stand.mjs — the `loadtest-stand` bridge tool (spec §2.4, §5, §5.1; stand.json: knowledge/run-folder.md).
//
//   node "$VC_RUN" loadtest-stand whoami
//   node "$VC_RUN" loadtest-stand check       [--profile <p>] [--state-dir <dir>] [--out <file>] [--unattended]
//   node "$VC_RUN" loadtest-stand sales       [--state-dir <dir>] [--out test-results/<prevRunId>/stand.json]
//   node "$VC_RUN" loadtest-stand cleanup     [--profile <p>] [--state-dir <dir>] [--out <file>] [--approved-orders <n> | --unattended] [--dry-run]
//   node "$VC_RUN" loadtest-stand clear-carts [--state-dir <dir>] [--out <file>] [--dry-run]
//   node "$VC_RUN" loadtest-stand restore     --golden .vc-loadtest/golden/inventory-golden.zip [--state-dir <dir>] [--out <file>]
//   node "$VC_RUN" loadtest-stand restock     [--profile <p>] [--state-dir <dir>] [--out <file>] [--dry-run]
//   node "$VC_RUN" loadtest-stand reindex     [--out <file>]
//   node "$VC_RUN" loadtest-stand golden      --out .vc-loadtest/golden/inventory-golden.zip
//
// Runs ONLY as the inner side of vc-init's $VC_RUN bridge (guard.requirePins): vc-secrets started it with the two
// passwords of the `loadtest` group, LOADTEST_ADMIN_PASSWORD and LOADTEST_ACCOUNT_PASSWORD, and the bridge handed it
// the trusted task's pin `host`. The passwords are read into local constants and removed from process.env BEFORE any
// env layer is loaded (so no file layer can replace them and nothing later can print them).
//
// Where it acts: BACK_URL of the harness env — project-profile.json loadtest.env, else model.json environment.name with "-" read as "_" (the env loader
// accepts [a-z0-9_] only, and /loadtest-init derived the pin from the same env), TEST_ENV only when the model names
// none — loaded with ../lib/load-layered-env.mjs; refused unless https and its hostname equals the host pin. The admin LOGIN is LOADTEST_ADMIN_LOGIN, else ADMIN, from those env layers
// (the plugin's admin account is not the read-only CI account, spec §2.4). The load model is the harness's own
// K6_Platform/load-tests/model.json, read as JSON — no harness code runs in this secret-holding process.
//
// Output: one JSON line on stdout (guard.out); files only under the --out / --state-dir paths, which the bridge
// already limited to test-results/ or .vc-loadtest/ (re-checked here). A decision (GO / NO-GO / ask) exits 0; exit
// 1 = a failure, 2 = setup missing, 3 = refused.
//
// The verbs are exported so the reference cases (scripts/reference/stand.mjs) run this very code against a mock
// transport; importing the module does not start the CLI.
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { harness, outputRoot, readJson, writeJson } from "../lib/core.mjs";
import { createPlatformApi, fetchTransport, goldenStock, zipEncrypted } from "../lib/platform-api.mjs";
import {
  INVENTORY_MODULE, RULES_VERSION, STOCK_WAIT_MS, accountLogin, busyGateReasons, accountNumber, cleanupPermission, decide, idsHash, planFixes,
  poolGroups, rangeLabel, releasedPerProduct, resetId, salesPerSku, sampleNumbers, stockByProduct, stockReturn, stockTargets,
} from "../lib/stand-decision.mjs";

export const GOLDEN_PATH = ".vc-loadtest/golden/inventory-golden.zip";
const DEFAULT_STATE = ".vc-loadtest/stand";
const DEFAULT_STAND = ".vc-loadtest/stand.json";
// Tool constants — chosen for this tool, NOT numbers from the spec (the spec's own is STOCK_WAIT_MS, 15 min, in
// stand-decision.mjs). They bound how long a verb waits and how much it samples; each run writes them into
// stand.json and the round (`waits`), so a reader sees what a check or a fix used:
//   RESTORE_WAIT_MS     30 min — how long restore waits for its ZIP to go / its notification to finish (also golden's export)
//   INDEX_WAIT_MS       60 min — how long reindex waits for the product index rebuild
//   POLL_MS             15 s   — the poll interval of every wait
//   RESTORE_SAMPLE      25     — golden stock records compared after a restore
//   AVAILABILITY_SAMPLE 10     — products whose xAPI availability is compared with REST stock in check
const RESTORE_WAIT_MS = 30 * 60 * 1000;
const INDEX_WAIT_MS = 60 * 60 * 1000;
const POLL_MS = 15 * 1000;
const RESTORE_SAMPLE = 25;
const AVAILABILITY_SAMPLE = 10;
export const WAITS = Object.freeze({ stockWaitMs: STOCK_WAIT_MS, restoreWaitMs: RESTORE_WAIT_MS, indexWaitMs: INDEX_WAIT_MS, pollMs: POLL_MS, restoreSample: RESTORE_SAMPLE, availabilitySample: AVAILABILITY_SAMPLE, source: "tool constants (scripts/tools/stand.mjs), stockWaitMs from spec §5.1" });

export const realClock = { now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };

/** A path the bridge allowed (relative, under test-results/ or .vc-loadtest/), made absolute under the harness root. */
export function runPath(root, rel) {
  const abs = resolve(root, String(rel));
  const ok = [join(root, "test-results") + sep, join(root, ".vc-loadtest") + sep].some((d) => abs.startsWith(d));
  if (!ok) throw Object.assign(new Error(`${rel}: files only under test-results/ or .vc-loadtest/`), { exit: 3 });
  return abs;
}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const nowIso = (ctx) => new Date(ctx.clock.now()).toISOString();

// ── the preparation round: what the fixes did since the last GO (stand.json gets it at the next check) ──

// The round lives in --state-dir (default .vc-loadtest/stand). `reindex` takes no --state-dir (the bridge allows only
// --out), so it always records into the DEFAULT round, and check reads `reindex` from there when its own round has
// none — run the fix sequence with the default state dir and both agree.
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

// ── the account pool: security user ids by account number, per group (spec §5.1: CustomerId = the user id) ──

async function poolUsers(ctx, { refresh = false } = {}) {
  const { all, creates, readers, errors } = poolGroups(ctx.model);
  if (errors.length) throw Object.assign(new Error(`model.json: ${errors.join("; ")}`), { exit: 3 });
  const file = join(ctx.stateDir, "users.json");
  const cached = readJson(file);
  let ids;
  if (!refresh && cached?.environment === ctx.environment && cached.ids) ids = cached.ids;
  else {
    ids = {};
    const prefixes = [...new Map(all.map((g) => [`${g.accounts.prefix}|${g.accounts.domain}`, g.accounts])).values()];
    for (const a of prefixes) {
      for (const u of await ctx.api.searchUsers(a.prefix)) {
        const n = accountNumber(u.userName, a) ?? accountNumber(u.email, a);
        if (n !== null && all.some((g) => g.accounts.prefix === a.prefix && g.accounts.domain === a.domain && n >= g.accounts.from && n <= g.accounts.to)) ids[`${a.prefix}|${n}`] = u.id;
      }
    }
    writeJson(file, { schemaVersion: 1, kind: "vc-loadtest-stand-users", environment: ctx.environment, capturedAt: nowIso(ctx), note: "security user ids of the pool accounts, key <prefix>|<number> (spec §5.1)", ids });
  }
  const group = (g) => {
    const m = new Map();
    for (let n = g.accounts.from; n <= g.accounts.to; n++) {
      const id = ids[`${g.accounts.prefix}|${n}`];
      if (id) m.set(n, id);
    }
    return m;
  };
  return { all, creates, readers, group };
}

async function signInAdmin(ctx) {
  if (!ctx.adminLogin) throw Object.assign(new Error("no admin login — set LOADTEST_ADMIN_LOGIN (or ADMIN) in the harness env files"), { exit: 2 });
  // The credentials stay in this closure; the api keeps only the function, for one renewal on a 401.
  const login = ctx.adminLogin;
  const password = ctx.adminPassword;
  return ctx.api.useAdmin(() => ctx.api.tokenFor(login, password));
}

/** The fixed reply when the admin cannot sign in: stop, and name the vc-secrets entry (spec §2.4). */
const adminRefused = (ctx) => ({ status: "ok", decision: "NO-GO", reasons: decide({ signIn: { admin: false } }).reasons, environment: ctx.environment });

// ── history (for the restock target and the maxOrders default) — the local run folders ──

function runFolders(root) {
  const dir = join(root, "test-results");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dir, d.name));
}
/** Newest first: [{ runId, salesPerSku, outOfStock }] of `profile` (runs whose stand.json carries salesPerSku). */
export function salesHistory(root, profile) {
  const rows = [];
  for (const f of runFolders(root)) {
    const stand = readJson(join(f, "stand.json"));
    const run = readJson(join(f, "run.json")) || {};
    if (!stand?.salesPerSku || (profile && run.profile && run.profile !== profile)) continue;
    const sig = readJson(join(f, "signatures.json"));
    // A run with out-of-stock errors is not counted (spec §5.1): marked so by the stand, or carrying a signature the
    // class table's stock rules matched (rule ids `env-stock-*`, knowledge/error-classes.json — the only place that
    // knows what a stock error looks like; decision D-005 item 9).
    const outOfStock = stand.outOfStockErrors === true || !!sig?.signatures?.some((s) => /^env-stock-/.test(String(s.rule || "")));
    rows.push({ runId: run.runId || f.split(sep).pop(), at: run.startedAt || stand.checkedAt || "", salesPerSku: stand.salesPerSku, outOfStock });
  }
  return rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
/** Completed orders of the newest clean run (verdict.json clean: true), or null. */
export function lastCleanRunOrders(root) {
  let best = null;
  for (const f of runFolders(root)) {
    const v = readJson(join(f, "verdict.json"));
    const run = readJson(join(f, "run.json")) || {};
    if (v?.clean === true && Number.isInteger(v.orders?.completed) && (!best || String(run.startedAt || "") > best.at)) best = { at: String(run.startedAt || ""), n: v.orders.completed };
  }
  return best ? best.n : null;
}

function resolveProfile(model, name) {
  const p = !name || name === "sprint" ? model.sprint : name;
  if (!Object.prototype.hasOwnProperty.call(model.profiles || {}, p)) throw Object.assign(new Error(`profile ${JSON.stringify(name)} is not in model.json (known: ${Object.keys(model.profiles || {}).join(", ")})`), { exit: 3 });
  return p;
}

// ── gates every stand-changing verb passes ──

/**
 * The busy gate (cleanup, clear-carts, restore, restock, reindex): the latest stand.json must carry a busy check that
 * ran after the stand check and found no harness run. The tool holds no GitHub token, so stand-step.mjs records it;
 * the gate is here, so it holds whatever the agent remembers to do. A dry run changes nothing and is not gated.
 */
function busyRefusal(ctx) {
  if (ctx.flags.dryRun) return null;
  const reasons = busyGateReasons(readJson(join(ctx.root, DEFAULT_STAND)));
  if (!reasons.length) return null;
  const r = { status: "ok", decision: "NO-GO", refused: true, reasons, message: reasons[0].message };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}
/** A model whose groups contradict each other (stand-decision.mjs poolGroups) is a NO-GO before any stand call. */
/** Orders of the creating group placed before model.json stand.ordersBaselineAt are the stand's zero point: never counted, never deleted. */
const ordersSince = (model) => ({ since: model?.stand?.ordersBaselineAt || null });

function modelRefusal(ctx) {
  const { errors } = poolGroups(ctx.model);
  return errors.length ? { status: "ok", decision: "NO-GO", reasons: [{ code: "MODEL_INVALID", message: `model.json: ${errors.join("; ")}`, fixable: false }] } : null;
}

// ── verbs ──

export async function whoami(ctx) {
  const ok = await signInAdmin(ctx);
  if (!ok) return adminRefused(ctx);
  const sys = await ctx.api.systemInfo();
  return { status: "ok", environment: ctx.environment, host: ctx.host, admin: ctx.adminLogin, platformVersion: sys.platformVersion };
}

export async function check(ctx) {
  const m = ctx.model;
  const env = m.environment;
  const profile = resolveProfile(m, ctx.flags.profile);
  const goldenFile = join(ctx.root, GOLDEN_PATH);
  const goldenBytes = existsSync(goldenFile) ? readFileSync(goldenFile) : null;
  const golden = goldenBytes ? { name: "inventory-golden.zip", sha256: sha256(goldenBytes) } : null;
  const round = readRound(ctx);
  const base = { schemaVersion: 1, kind: "vc-loadtest-stand", environment: ctx.environment, checkedAt: nowIso(ctx), profile, rulesVersion: RULES_VERSION, resetId: resetId(golden?.sha256), golden, waits: WAITS };
  const invalid = modelRefusal(ctx);
  if (invalid) {
    const stand = { ...base, decision: "NO-GO", reasons: invalid.reasons };
    writeJson(ctx.out, stand);
    return summary(stand, ctx, golden);
  }

  if (!(await signInAdmin(ctx))) {
    const stand = { ...base, ...decide({ signIn: { admin: false } }) };
    writeJson(ctx.out, stand);
    return summary(stand, ctx, golden);
  }
  const sys = await ctx.api.systemInfo();
  const settings = { "Order.AdjustInventory": await ctx.api.setting("Order.AdjustInventory"), "Cart.EnableDeleteObsoleteCarts": await ctx.api.setting("Cart.EnableDeleteObsoleteCarts") };
  const pool = await poolUsers(ctx, { refresh: true });

  // accounts: the edges exist, a sample signs in
  const missing = [];
  const failedAccounts = [];
  let xapiAccount = null;
  for (const g of pool.all) {
    const ids = pool.group(g);
    for (const n of [g.accounts.from, g.accounts.to]) if (!ids.has(n)) missing.push(`${g.accounts.prefix}${n}`);
    for (const n of sampleNumbers(g.accounts)) {
      if (!ids.has(n)) continue;
      const token = await ctx.api.tokenFor(accountLogin(g.accounts, n), ctx.accountPassword, { storeId: env.storeId });
      if (!token) failedAccounts.push(`${g.accounts.prefix}${n}`);
      // The xAPI search runs as a pool account (the store may be private); a browsing group's account is preferred.
      else if (!xapiAccount || (xapiAccount.orders !== "none" && g.orders === "none")) xapiAccount = { token, userId: ids.get(n), orders: g.orders };
    }
  }

  // orders: the creating group has none, every reading account has one
  const creatorIds = [...pool.group(pool.creates).values()];
  const creators = creatorIds.length ? await ctx.api.countOrders(env.storeId, creatorIds, ordersSince(m)) : 0;
  const readersMissing = [];
  for (const r of pool.readers) {
    const ids = pool.group(r);
    const withOrders = new Set((await ctx.api.listOrders(env.storeId, [...ids.values()])).map((o) => o.customerId));
    for (const [n, id] of ids) if (!withOrders.has(id)) readersMissing.push(`${r.accounts.prefix}${n}`);
  }

  // stock
  let stock;
  // An encrypted golden without its password cannot be compared or restored: NO-GO, never a restock instead (D-004).
  const goldenBlocked = goldenBytes && zipEncrypted(goldenBytes) && !ctx.goldenPassword
    ? [{ code: "GOLDEN_PASSWORD_MISSING", message: "the golden ZIP is encrypted and the loadtest task gave no LOADTEST_GOLDEN_PASSWORD — store it in a terminal: vc-secrets set loadtest-golden-password", fixable: false }]
    : [];
  if (goldenBlocked.length) {
    stock = { golden: true, empty: [], drift: [] };
  } else if (goldenBytes) {
    const g = goldenStock(goldenBytes, { password: ctx.goldenPassword }).stock;
    const productIds = [...new Set([...g.keys()].map((k) => k.split("|")[0]))];
    const records = await ctx.api.inventories(productIds);
    const current = new Map(records.map((r) => [`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity]));
    const goldenSum = {};
    for (const [k, v] of g) goldenSum[k.split("|")[0]] = (goldenSum[k.split("|")[0]] || 0) + v;
    const sum = stockByProduct(records);
    const empty = productIds.filter((p) => goldenSum[p] > 0 && !(sum[p] > 0));
    const emptySet = new Set(empty);
    const drift = [...g].filter(([k, v]) => !emptySet.has(k.split("|")[0]) && (current.get(k) ?? 0) !== v).map(([k]) => k);
    stock = { golden: true, empty, drift };
  } else {
    const tracked = await ctx.api.trackedProductIds(env.catalogId);
    const sum = stockByProduct(await ctx.api.inventories(tracked));
    const t = stockTargets(m, tracked, salesHistory(ctx.root, profile));
    const empty = tracked.filter((p) => !(sum[p] > 0));
    const low = t.targets ? tracked.filter((p) => sum[p] > 0 && sum[p] < t.targets[p]) : [];
    stock = { golden: false, empty, low, targetReason: t.reason };
  }

  // index: every keyword finds in-stock products; sampled xAPI availability matches REST stock
  let index = null;
  if (xapiAccount) {
    const emptyKeywords = [];
    const sampled = [];
    for (const query of m.data?.keywords || []) {
      const r = await ctx.api.xapiSearch({ accountToken: xapiAccount.token, userId: xapiAccount.userId, storeId: env.storeId, cultureName: env.cultureName, currencyCode: env.currencyCode, catalogId: env.catalogId, query });
      if (!r.totalCount) emptyKeywords.push(query);
      for (const it of r.items.slice(0, 2)) if (sampled.length < AVAILABILITY_SAMPLE && !sampled.some((s) => s.id === it.id)) sampled.push(it);
    }
    const sum = sampled.length ? stockByProduct(await ctx.api.inventories(sampled.map((s) => s.id))) : {};
    // UNCONFIRMED: xAPI isInStock covers the store's warehouses, REST sums all of the product's — compared as in/out of stock.
    // A product that does not track inventory has no stock to compare: xAPI calls it in stock with availableQuantity 0
    // and REST has no record (vcptcore-loadtest 2026-12-08, after a reindex) — left out, never a reason to reindex.
    const differs = sampled.filter((s) => s.isInStock !== ((sum[s.id] || 0) > 0)).map((s) => s.id);
    const tracked = differs.length ? await ctx.api.trackedAmong(differs) : new Set();
    const availabilityMismatch = differs.filter((id) => tracked.has(id));
    const mismatchDetail = availabilityMismatch.map((id) => { const s = sampled.find((x) => x.id === id); return { productId: id, xapiInStock: s.isInStock, xapiQuantity: s.availableQuantity, restStock: sum[id] || 0 }; });
    index = { emptyKeywords, availabilityMismatch, mismatchDetail, untrackedSkipped: differs.filter((id) => !tracked.has(id)) };
  }

  // restore: the last one in this round finished cleanly
  let restore = null;
  if (round.restore) {
    const left = await ctx.api.listAssets("backups", round.restore.name);
    restore = { errors: round.restore.errors || 0, zipLeft: left.some((b) => b.name === round.restore.name) || round.restore.confirmed === false };
  }

  const decision = decide({
    signIn: { admin: true, failedAccounts }, accounts: { missing },
    orders: { creators, since: ordersSince(m).since, creatorGroup: pool.creates.name, readersMissing, readerGroup: pool.readers.map((r) => r.name).join("/") || "reading group" },
    // A refused cleanup of this round still stands while its orders are on the stand.
    stock, index, restore, extra: [...goldenBlocked, ...(creators > 0 ? round.cleanupRefused || [] : [])],
  });
  const stand = {
    ...base, ...decision,
    platform: { version: sys.platformVersion, modules: sys.modules }, settings,
    deletions: [...round.deletions, ...(round.cleanupProgress ? [{ ...round.cleanupProgress.deletion, count: round.cleanupProgress.ids.length, interrupted: true }] : [])],
    index,
    salesPerSku: round.salesPerSku, stockReturned: round.stockReturned || null, notes: round.notes,
    round: { startedAt: round.startedAt, cartsCleared: round.cartsCleared ?? null, restore: round.restore ?? null, restock: round.restock ?? null, reindex: round.reindex ?? (ctx.stateDir === defaultStateDir(ctx) ? null : readRound(ctx, defaultStateDir(ctx)).reindex ?? null) },
    counts: { ordersLeft: creators, readersMissing: readersMissing.length, stockEmpty: stock.empty.length, stockDrift: stock.drift?.length ?? null, stockLow: stock.low?.length ?? null, accountsSampleFailed: failedAccounts.length },
  };
  writeJson(ctx.out, stand);
  if (stand.decision === "GO") updateRound(ctx, (r) => { r.closedAt = stand.checkedAt; });
  return summary(stand, ctx, golden);
}

function summary(stand, ctx, golden) {
  return {
    status: "ok", decision: stand.decision, environment: stand.environment, resetId: stand.resetId,
    reasons: stand.reasons.map((r) => ({ code: r.code, message: r.message, fixable: r.fixable })),
    fixes: stand.decision === "GO" ? { steps: [], blockedBy: [] } : planFixes({ reasons: stand.reasons, golden: !!golden }),
    platformVersion: stand.platform?.version ?? null, out: ctx.outRel,
  };
}

export async function sales(ctx) {
  const invalid = modelRefusal(ctx);
  if (invalid) return invalid;
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const pool = await poolUsers(ctx);
  const orders = await ctx.api.listOrders(ctx.model.environment.storeId, [...pool.group(pool.creates).values()], ordersSince(ctx.model));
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

  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const pool = await poolUsers(ctx);
  const creatorMap = pool.group(pool.creates);
  const creatorIds = new Map([...creatorMap].map(([n, id]) => [id, n]));
  const orders = await ctx.api.listOrders(env.storeId, [...creatorMap.values()], ordersSince(ctx.model));
  const round0 = readRound(ctx);
  const perm = cleanupPermission({
    model: ctx.model, environment: ctx.environment, orders, creatorIds,
    attended: !ctx.flags.unattended, approvedOrders: ctx.flags.approvedOrders ?? null, askedHash: round0.cleanupAsk?.hash ?? null, lastCleanRunOrders: lastCleanRunOrders(ctx.root),
  });
  const label = rangeLabel(pool.creates.accounts);
  if (perm.verdict === "nothing" && !round0.cleanupProgress) return done({ status: "ok", decision: "GO", deleted: 0, message: `no orders of ${label} to delete` });
  if (perm.verdict === "refused") {
    updateRound(ctx, (r) => { r.cleanupRefused = perm.reasons; });
    return done({ status: "ok", decision: "NO-GO", deleted: 0, orders: perm.count, limit: perm.limit, reasons: perm.reasons });
  }
  if (perm.verdict === "ask") {
    // The yes the bridge can carry is a count; the order set it answers is bound here (hash in the question and the round).
    updateRound(ctx, (r) => { r.cleanupAsk = { hash: perm.hash, count: perm.count, at: nowIso(ctx) }; });
    return done({ status: "ask", decision: "NO-GO", deleted: 0, orders: perm.count, limit: perm.limit, orderSet: perm.hash, question: perm.question, reasons: perm.reasons });
  }

  // An order with no line items: the release cannot be counted (responseGroup WithItems is UNCONFIRMED). Deleting is
  // irreversible, so nothing is deleted rather than calling an empty release complete.
  const noItems = orders.filter((o) => !(o.items || []).length);
  if (noItems.length) {
    const reasons = [{ code: "ORDER_ITEMS_MISSING", message: `${noItems.length} of ${orders.length} orders came back with no line items — the stock they give back cannot be counted; nothing deleted (check the order search's responseGroup)`, fixable: false }];
    updateRound(ctx, (r) => { r.cleanupRefused = reasons; });
    return done({ status: "ok", decision: "NO-GO", deleted: 0, orders: orders.length, reasons });
  }

  // allowed: count the sales and the stock to come back BEFORE deleting (after the deletion they exist nowhere)
  const tracked = await ctx.api.trackedAmong(Object.keys(salesPerSku(orders)));
  const adjust = await ctx.api.setting("Order.AdjustInventory");
  const releasedNow = releasedPerProduct(orders, tracked);
  if (ctx.flags.dryRun) {
    return done({ status: "ok", decision: "NO-GO", dryRun: true, wouldDelete: perm.count, permission: perm.permission, products: Object.keys(releasedNow).length, units: Object.values(releasedNow).reduce((a, b) => a + b, 0) });
  }
  const measured = stockByProduct(await ctx.api.inventories(Object.keys(releasedNow)));
  // An earlier batch interrupted mid-way: its pre-deletion stock is the baseline, and its deleted orders' units are
  // still to come back — they join this wait.
  const prog = updateRound(ctx, (r) => {
    mergeSales(r, orders);
    delete r.cleanupRefused;
    delete r.cleanupAsk;
    r.cleanupProgress ||= { before: {}, releasedDone: {}, ids: [], deletion: { accounts: label, environment: ctx.environment, store: env.storeId, startedAt: nowIso(ctx), permission: perm.permission } };
    r.cleanupProgress.before = { ...measured, ...r.cleanupProgress.before };
  }).cleanupProgress;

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
  const at = new Date(lastDeletion).toISOString();
  const released = final.releasedDone;
  const before = final.before;
  const notes = [];

  let ret;
  if (adjust === false) {
    // Order.AdjustInventory off: a deletion gives no stock back, so there is nothing to wait for.
    ret = { complete: true, expected: 0, observed: 0, short: [], skipped: "Order.AdjustInventory is off" };
    notes.push("Order.AdjustInventory is off: the deleted orders give no stock back — no wait; the restore sets stock");
  } else {
    // wait for the release job: stock (all warehouses) back to before + released, ≤ 15 min from the last deletion
    ret = stockReturn(before, released, before);
    while (Object.keys(released).length) {
      ret = stockReturn(before, released, stockByProduct(await ctx.api.inventories(Object.keys(released))));
      if (ret.complete || ctx.clock.now() - lastDeletion >= STOCK_WAIT_MS) break;
      await ctx.clock.sleep(POLL_MS);
    }
    if (!ret.complete) notes.push(`stock of ${ret.short.length} products did not come back in full within 15 min of the last deletion (${ret.observed} of ${ret.expected} units) — stock is set anyway; a late return can only add`);
  }
  if (refused.length) notes.push(`${refused.length} orders were refused (403) and not deleted: ${refused.slice(0, 5).join(", ")}`);
  const stockReturned = { expected: ret.expected, observed: ret.observed, complete: ret.complete, ...(ret.skipped ? { skipped: ret.skipped } : {}) };
  const deletion = { ...final.deletion, count: final.ids.length, at, refused: refused.length };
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
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const pool = await poolUsers(ctx);
  const ids = pool.all.flatMap((g) => [...pool.group(g).values()]);
  // Default and saved-for-later carts hold the pool's leftovers; a wishlist is not a cart the scenarios use.
  // UNCONFIRMED: a wishlist's cart type is "Wishlist" (vc-module-x-cart lists); a saved-for-later cart has another type.
  const carts = (await ctx.api.cartsWithItems(ctx.model.environment.storeId, ids)).filter((c) => String(c.type || "").toLowerCase() !== "wishlist");
  if (ctx.flags.dryRun) return { status: "ok", dryRun: true, carts: carts.length };
  for (const c of carts) await ctx.api.clearCart(c.id);
  updateRound(ctx, (r) => { r.cartsCleared = { carts: carts.length, at: nowIso(ctx) }; });
  const r = { status: "ok", cartsCleared: carts.length };
  writeJson(ctx.out, { ...r, at: nowIso(ctx) });
  return r;
}

export async function restore(ctx) {
  if (!ctx.flags.golden) throw Object.assign(new Error("--golden is required"), { exit: 3 });
  const file = runPath(ctx.root, ctx.flags.golden);
  // One golden ZIP, one place: the file check compares and golden writes (its reset id names the history line).
  if (file !== resolve(ctx.root, GOLDEN_PATH)) throw Object.assign(new Error(`restore reads only ${GOLDEN_PATH} (got ${ctx.flags.golden})`), { exit: 3 });
  const busy = busyRefusal(ctx);
  if (busy) return busy;
  if (!existsSync(file)) throw Object.assign(new Error(`${ctx.flags.golden} does not exist — make it once with /loadtest-stand golden`), { exit: 2 });
  const bytes = readFileSync(file);
  const sum = sha256(bytes);
  // An encrypted golden needs its password (vc-secrets loadtest-golden-password): without it — or with a wrong one —
  // NO-GO, never an unprotected fallback and never a restock instead (decision D-004).
  if (zipEncrypted(bytes) && !ctx.goldenPassword) {
    const r = { status: "ok", decision: "NO-GO", restored: false, reasons: [{ code: "GOLDEN_PASSWORD_MISSING", message: "the golden ZIP is encrypted and the loadtest task gave no LOADTEST_GOLDEN_PASSWORD — store it in a terminal: vc-secrets set loadtest-golden-password", fixable: false }] };
    writeJson(ctx.out, { ...r, at: nowIso(ctx) });
    return r;
  }
  const golden = goldenStock(bytes, { password: ctx.goldenPassword }).stock; // fails loud on a wrong password or a ZIP without Inventory, before the stand is touched
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const name = `loadtest-golden-${sum.slice(0, 8)}.zip`;
  const fileUrl = `backups/${name}`;
  await ctx.api.uploadAsset("backups", name, bytes);
  // Absence proves a clean restore only if the listing could see the ZIP at all (spec §5): look once before the import.
  const zipSeen = (await ctx.api.listAssets("backups", name)).some((b) => b.name === name);
  const manifest = await ctx.api.loadManifest(fileUrl);
  const id = await ctx.api.startImport(fileUrl, manifest, [INVENTORY_MODULE], zipEncrypted(bytes) ? ctx.goldenPassword : null);
  const started = ctx.clock.now();
  let errors = 0;
  let zipLeft = true;
  let finishedSeen = false;
  for (;;) {
    const n = id ? (await ctx.api.notifications([id])).find((x) => x.id === id) : null;
    if (n?.finished) { finishedSeen = true; errors = n.errorCount || 0; }
    zipLeft = (await ctx.api.listAssets("backups", name)).some((b) => b.name === name);
    // The ZIP is deleted only after a clean restore (spec §5): its absence is the instance-independent signal — when
    // the listing saw it after the upload. Otherwise only the notification can say the restore finished.
    if ((zipSeen && !zipLeft) || finishedSeen || ctx.clock.now() - started >= RESTORE_WAIT_MS) break;
    await ctx.clock.sleep(POLL_MS);
  }
  // Sampled stock must equal the golden values (spec §11a items 2, 8).
  const keys = [...golden.keys()].sort();
  const sample = keys.filter((_, i) => keys.length <= RESTORE_SAMPLE || i % Math.ceil(keys.length / RESTORE_SAMPLE) === 0).slice(0, RESTORE_SAMPLE);
  const current = new Map((await ctx.api.inventories([...new Set(sample.map((k) => k.split("|")[0]))])).map((r) => [`${r.productId}|${r.fulfillmentCenterId}`, r.inStockQuantity]));
  const mismatched = sample.filter((k) => (current.get(k) ?? 0) !== golden.get(k));
  // Confirmed clean: the seen ZIP is gone, or the notification finished with zero errors (and the ZIP is not left).
  const confirmed = errors === 0 && ((zipSeen && !zipLeft) || (finishedSeen && !(zipSeen && zipLeft)));
  const result = { waits: { restoreWaitMs: RESTORE_WAIT_MS, pollMs: POLL_MS, restoreSample: RESTORE_SAMPLE }, name, sha256: sum, at: nowIso(ctx), errors, zipLeft: zipSeen ? zipLeft : null, zipSeen, finishedSeen, confirmed, sample: { checked: sample.length, mismatched: mismatched.length, keys: mismatched.slice(0, 10) } };
  updateRound(ctx, (r) => { r.restore = result; });
  const clean = confirmed && mismatched.length === 0;
  const reasons = confirmed ? [] : [{ code: "RESTORE_NOT_CONFIRMED", message: zipSeen ? "the restore did not finish cleanly within 30 min (the ZIP is still in backups/ or errors were reported)" : "the backups/ listing never showed the uploaded ZIP and no finished notification was seen — a clean restore is not confirmed", fixable: false }];
  const r = { status: "ok", decision: clean ? "GO" : "NO-GO", restored: clean, errors, zipLeft: result.zipLeft, zipSeen, confirmed, sample: result.sample, reasons, resetId: resetId(sum) };
  writeJson(ctx.out, { ...r, at: result.at });
  return r;
}

export async function restock(ctx) {
  const m = ctx.model;
  const profile = resolveProfile(m, ctx.flags.profile);
  const busy = busyRefusal(ctx);
  if (busy) return busy;
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const tracked = await ctx.api.trackedProductIds(m.environment.catalogId);
  const t = stockTargets(m, tracked, salesHistory(ctx.root, profile));
  if (!t.targets) return { status: "ok", decision: "NO-GO", restocked: 0, reasons: [t.reason] };
  const main = await ctx.api.mainWarehouse(m.environment.storeId);
  if (!main) return { status: "ok", decision: "NO-GO", restocked: 0, reasons: [{ code: "STOCK_EMPTY", message: `store ${m.environment.storeId} has no main warehouse`, fixable: false }] };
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
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const productState = async () => (await ctx.api.indexStates()).find((s) => String(s.documentType).toLowerCase() === "product")?.lastIndexationDate ?? null;
  // The server's own value before the start: the fallback signal is that IT changes — never a comparison with this
  // machine's clock.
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

export async function golden(ctx) {
  // One place for the golden ZIP: check and restore read exactly GOLDEN_PATH, and its .password file lives beside it.
  if (resolve(ctx.out) !== resolve(ctx.root, GOLDEN_PATH)) throw Object.assign(new Error(`golden writes only ${GOLDEN_PATH} (got ${ctx.outRel})`), { exit: 3 });
  if (!(await signInAdmin(ctx))) return adminRefused(ctx);
  const manifest = await ctx.api.newExportManifest();
  const { notificationId, password } = await ctx.api.startExport(manifest, [INVENTORY_MODULE]);
  // The one-time password the platform generated (KB-0B4DAD09) goes to a 0600 file beside the ZIP for the operator
  // to move into vc-secrets — never to stdout, stand.json or any log (decision D-004).
  if (!password) throw new Error("the platform returned no backup password for a protected export — nothing written");
  const started = ctx.clock.now();
  let n = null;
  while (ctx.clock.now() - started < RESTORE_WAIT_MS) {
    await ctx.clock.sleep(POLL_MS);
    n = notificationId ? (await ctx.api.notifications([notificationId])).find((x) => x.id === notificationId) : null;
    if (n?.finished) break;
  }
  if (!n?.finished) throw new Error("the export's notification was not seen finishing (push notifications live per instance) — download the newest backup from Admin → Backup storage and save it as the --out file");
  if (n.errorCount) throw new Error(`the Inventory export finished with ${n.errorCount} errors: ${n.errors.slice(0, 2).join("; ")}`);
  const fileName = String(n.downloadUrl || "").split("/").pop();
  const bytes = await ctx.api.downloadExport(fileName);
  const parsed = goldenStock(bytes, { password }); // a ZIP without readable Inventory is refused now, not at the first restore
  mkdirSync(dirname(ctx.out), { recursive: true });
  writeFileSync(ctx.out, bytes);
  // An existing file keeps its old mode under writeFileSync: remove it first, and set 0600 after in any case.
  const pwFile = `${ctx.out}.password`;
  if (existsSync(pwFile)) unlinkSync(pwFile);
  writeFileSync(pwFile, password, { mode: 0o600 });
  chmodSync(pwFile, 0o600);
  const sum = sha256(bytes);
  writeJson(`${ctx.out}.json`, { schemaVersion: 1, kind: "vc-loadtest-golden", environment: ctx.environment, createdAt: nowIso(ctx), source: fileName, sha256: sum, entry: parsed.entry, records: parsed.stock.size, resetId: resetId(sum) });
  return {
    status: "ok", golden: ctx.outRel, sha256: sum, records: parsed.stock.size, resetId: resetId(sum),
    operatorSteps: [
      "bind the password secret to the stand task: node \"$pluginRoot/scripts/init.mjs\" golden-secret",
      `in a terminal: vc-secrets set loadtest-golden-password — paste the one-time password from ${ctx.outRel}.password (never in chat), then vc-secrets trust`,
      `then delete ${ctx.outRel}.password`,
      "keep a copy of the ZIP outside the stand: a restore deletes the ZIP it used",
      "a new golden ZIP (or a new password) is a new reset id and starts a new history line (§6.1) — do not rotate it casually",
    ],
  };
}

export const VERBS = { whoami, check, sales, cleanup, "clear-carts": clearCarts, restore, restock, reindex, golden };

// ── the CLI (inner side of the bridge only) ──

async function main() {
  const { EX, fail, out, parseArgs, requirePins } = await import("./guard.mjs");
  const pins = requirePins("loadtest-stand");
  // Read the two passwords first and take them out of the environment: no env layer may replace them, and nothing
  // below can print them by dumping process.env.
  const adminPassword = process.env.LOADTEST_ADMIN_PASSWORD || "";
  const accountPassword = process.env.LOADTEST_ACCOUNT_PASSWORD || "";
  // Optional: needed only to restore (and to read) an encrypted golden ZIP.
  const goldenPassword = process.env.LOADTEST_GOLDEN_PASSWORD || "";
  delete process.env.LOADTEST_ADMIN_PASSWORD;
  delete process.env.LOADTEST_ACCOUNT_PASSWORD;
  delete process.env.LOADTEST_GOLDEN_PASSWORD;
  if (!adminPassword || !accountPassword) fail("the loadtest task gave no LOADTEST_ADMIN_PASSWORD / LOADTEST_ACCOUNT_PASSWORD — store them with vc-secrets set", EX.SETUP);
  if (!pins.host) fail("the trusted task pins no host — re-run /loadtest-init", EX.SETUP);

  const { verb, flags } = parseArgs(process.argv.slice(2), ["--unattended", "--dry-run", "--json"]);
  const run = VERBS[verb];
  if (!run) fail(`unknown verb ${JSON.stringify(verb)} (known: ${Object.keys(VERBS).join(", ")})`, EX.REFUSED);

  const root = outputRoot();
  const model = readJson(harness.model(root));
  if (!model?.environment?.storeId || !(model.environment.name || process.env.TEST_ENV)) fail(`${harness.model(root)} is missing or has no environment.name / storeId`, EX.SETUP);
  // The env /loadtest-init recorded (project-profile.json loadtest.env — the operator may name it, e.g. `lt`), else
  // the model's environment, else TEST_ENV: a TEST_ENV the session happens to carry cannot switch the stand. Whatever
  // the name, BACK_URL must be https on the pinned host (below), so the env file cannot move the stand either.
  const profileEnv = readJson(join(root, "project-profile.json"))?.loadtest?.env;
  const testEnv = (profileEnv || model.environment.name || process.env.TEST_ENV).replace(/-/g, "_");
  process.env.TEST_ENV = testEnv;
  const { loadLayeredEnv } = await import("../lib/load-layered-env.mjs");
  loadLayeredEnv(testEnv);
  let back;
  try {
    back = new URL(process.env.BACK_URL || "");
  } catch {
    fail(`BACK_URL is not set for env ${testEnv} — /loadtest-init writes .env.${testEnv}`, EX.SETUP);
  }
  // The pin is a host: an explicit port (even 443) is another endpoint than the one the operator trusted.
  const explicitPort = /^[a-z][a-z0-9+.-]*:\/\/(?:[^/@]*@)?(?:\[[^\]]*\]|[^/:?#]*):\d*(?:[/?#]|$)/i.test(String(process.env.BACK_URL).trim());
  if (back.protocol !== "https:" || explicitPort || back.port !== "" || back.hostname.toLowerCase() !== String(pins.host).toLowerCase()) {
    // Only scheme, host and whether a port was given — never the raw URL (it could carry user:pass@).
    fail(`BACK_URL of env ${testEnv} is ${back.protocol}//${back.hostname}${explicitPort ? " with an explicit port" : ""}, not https on the pinned host ${pins.host} without a port — refused`, EX.REFUSED);
  }
  const defaultOut = verb === "check" ? DEFAULT_STAND : `${DEFAULT_STATE}/${verb}.json`;
  const outRel = flags["--out"] || defaultOut;
  try {
    const ctx = {
      api: createPlatformApi({ transport: fetchTransport(back.origin) }),
      model, environment: model.environment.name || testEnv, host: back.hostname, root,
      stateDir: runPath(root, flags["--state-dir"] || DEFAULT_STATE), defaultStateDir: runPath(root, DEFAULT_STATE), out: runPath(root, outRel), outRel,
      adminLogin: process.env.LOADTEST_ADMIN_LOGIN || process.env.ADMIN || "", adminPassword, accountPassword, goldenPassword: goldenPassword || null,
      clock: realClock,
      flags: {
        profile: flags["--profile"], golden: flags["--golden"], unattended: !!flags["--unattended"], dryRun: !!flags["--dry-run"],
        approvedOrders: flags["--approved-orders"] !== undefined ? Number(flags["--approved-orders"]) : null,
      },
    };
    if (ctx.flags.unattended && ctx.flags.approvedOrders !== null) fail("--approved-orders cannot be combined with --unattended", EX.REFUSED);
    const report = await run(ctx);
    out(report, EX.OK);
  } catch (e) {
    let msg = String(e?.message || e);
    for (const secret of [adminPassword, accountPassword, goldenPassword]) if (secret) msg = msg.split(secret).join("***");
    fail(msg, e?.exit ?? EX.FAILED);
  }
}

const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) await main();
