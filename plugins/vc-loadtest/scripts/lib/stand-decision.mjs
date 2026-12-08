// scripts/lib/stand-decision.mjs — the PURE rules of `/loadtest-stand` (spec §5.1; the stand.json contract is
// knowledge/run-folder.md). Observations in, a decision out: no I/O, no clock, no stand call. The bridge tool
// (scripts/tools/stand.mjs) gathers the observations; the reference cases (scripts/reference/stand.mjs) feed it a mock.
//
// What is decided here:
//   - GO / NO-GO and its reasons (each { code, message, fixable });
//   - whether an order cleanup is covered by the standing permission a person wrote (model.json cleanup.allow) —
//     spec §5.1 [decided]: only the environment named there, only orders of the group whose `orders` is "creates"
//     (group 3), only in the harness's store, at most cleanup.maxOrders. Anything else is a one-line question when a
//     person is there, and NO-GO with nothing deleted when not. No permission at all is the same;
//   - the order of the fixes: delete orders → wait for their stock → clear carts → restore the golden Inventory ZIP
//     (or, without one, restock to target) → reindex → check again;
//   - the reset id and the stock target. A number the spec says is derived (stockFloor, maxOrders) is never made up
//     here: null stays null and becomes a NO-GO reason (.claude/rules/test-data.md GOLDEN RULE, in this repository).

import { createHash } from "node:crypto";

/** The version of these rules — part of the reset id (spec §6.1). Bump it when a rule below changes meaning. */
export const RULES_VERSION = 1;
/** How long the stock of deleted orders may take to come back, counted from the last deletion (spec §5.1). */
export const STOCK_WAIT_MS = 15 * 60 * 1000;
/** Accounts signed in per group range (spec §5.1). */
export const SAMPLE_PER_GROUP = 5;
/** The Inventory module's id in a backup (spec §5). */
export const INVENTORY_MODULE = "VirtoCommerce.Inventory";

/** Reasons that stop every fix (planFixes): fixing a busy stand, one whose busy state is unknown, one whose golden
 * ZIP cannot be read, or one whose model is inconsistent would change data a run is using or restore the wrong data. */
export const BLOCKERS = new Set(["STAND_BUSY", "STAND_BUSY_UNKNOWN", "GOLDEN_PASSWORD_MISSING", "MODEL_INVALID"]);

/** Busy codes: a stand in use, or one whose state nobody could check. */
export const BUSY_CODES = new Set(["STAND_BUSY", "STAND_BUSY_UNKNOWN"]);

/**
 * Record the busy check on a stand.json (stand-step.mjs record): `busyCheck` { at, ran, busy[] } and STAND_BUSY when
 * a run is going. A check that could not run is folded as STAND_BUSY_UNKNOWN (NO-GO) when unattended; attended, the
 * decision stays but `ran: false` makes every stand-changing verb refuse with its one-line reason (busyGateReasons).
 * Mutates and returns `stand`.
 */
export function markBusyCheck(stand, { at, ran, busy = [], error = null, unattended = false }) {
  stand.busyCheck = { at, ran, busy, ...(error ? { error } : {}) };
  const add = (code, message) => {
    if (stand.reasons.some((r) => r.code === code)) return;
    stand.reasons.push(reason(code, message, false));
    stand.decision = "NO-GO";
  };
  if (!ran && unattended) add("STAND_BUSY_UNKNOWN", `could not check whether the stand is free (${error || "no answer"}) — unattended run: NO-GO, nothing is fixed`);
  if (busy.length) add("STAND_BUSY", `a harness run is in progress, queued or waiting: ${busy.join(", ")}`);
  return stand;
}

/**
 * The gate every stand-changing verb passes (cleanup, clear-carts, restore, restock, reindex): the latest stand.json
 * carries a busy check that RAN, at or after its own check, and no busy code. Returns the refusal reasons ([] = pass).
 */
export function busyGateReasons(stand) {
  if (!stand || stand.kind !== "vc-loadtest-stand") return [reason("STAND_BUSY_UNKNOWN", "no stand check on record — run check and stand-step.mjs record first", false)];
  const busy = (stand.reasons || []).filter((r) => BUSY_CODES.has(r.code)).map((r) => ({ ...r, fixable: false }));
  if (busy.length) return busy;
  const bc = stand.busyCheck;
  if (!bc || !bc.at || String(bc.at) < String(stand.checkedAt)) return [reason("STAND_BUSY_UNKNOWN", "the stand check has no busy check after it — run stand-step.mjs record after check", false)];
  if (bc.ran !== true) return [reason("STAND_BUSY_UNKNOWN", "the busy check could not run — nothing is changed on a stand nobody could see is free", false)];
  return [];
}

/** A short, stable hash of an order set (sorted ids) — names the set in the one-line cleanup question. */
export function idsHash(orders) {
  return createHash("sha256").update([...orders.map((o) => o.id)].sort().join("\n"), "utf8").digest("hex").slice(0, 8);
}

/** `api-inv-<zip sha256[0:8]>-v<RULES_VERSION>`, or `api-clean-v<RULES_VERSION>` until a golden ZIP exists. */
export function resetId(goldenSha256) {
  return goldenSha256 ? `api-inv-${String(goldenSha256).slice(0, 8)}-v${RULES_VERSION}` : `api-clean-v${RULES_VERSION}`;
}

/**
 * The account pool from model.json groups: which group creates orders (exactly one), which read them, and all of
 * them. A model whose `stand.deleteOrdersOf` / `keepOrdersOf` contradict `orders` is an error, not a guess.
 */
export function poolGroups(model) {
  const errors = [];
  const all = Object.entries(model?.groups || {}).map(([name, g]) => ({ name, accounts: g.accounts, orders: g.orders }));
  for (const g of all) {
    const a = g.accounts || {};
    if (!a.prefix || !a.domain || !Number.isInteger(a.from) || !Number.isInteger(a.to) || a.from > a.to) errors.push(`groups.${g.name}.accounts is not { prefix, domain, from, to }`);
  }
  const creators = all.filter((g) => g.orders === "creates");
  const readers = all.filter((g) => g.orders === "reads");
  if (creators.length !== 1) errors.push(`exactly one group must have orders "creates" (found ${creators.length})`);
  const creates = creators[0] || null;
  const del = model?.stand?.deleteOrdersOf;
  if (creates && del && del !== creates.name) errors.push(`stand.deleteOrdersOf is ${del}, but the group that creates orders is ${creates.name}`);
  const since = model?.stand?.ordersBaselineAt;
  if (since != null && (typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(since) || Number.isNaN(Date.parse(since)))) errors.push(`stand.ordersBaselineAt is ${JSON.stringify(since)}, not an ISO time`);
  const keep = model?.stand?.keepOrdersOf;
  if (keep && !readers.some((g) => g.name === keep)) errors.push(`stand.keepOrdersOf is ${keep}, which is not a group whose orders are "reads"`);
  // A creating range that overlaps a reading range of the same accounts would put the reading group's orders in the
  // delete set (a typo in a range is enough) — refused, never resolved by guessing which range was meant.
  const same = (a, b) => String(a?.prefix).toLowerCase() === String(b?.prefix).toLowerCase() && String(a?.domain).toLowerCase() === String(b?.domain).toLowerCase();
  if (creates) for (const r of readers) {
    const a = creates.accounts || {};
    const b = r.accounts || {};
    if (same(a, b) && a.from <= b.to && b.from <= a.to) errors.push(`${creates.name} (orders "creates", ${a.from}–${a.to}) overlaps ${r.name} (orders "reads", ${b.from}–${b.to}) — the cleanup would delete ${r.name}'s orders`);
  }
  return { all, creates, readers, errors };
}

export const accountLogin = (a, n) => `${a.prefix}${n}@${a.domain}`;
export const rangeLabel = (a) => `${a.prefix}${a.from}–${a.to}`;
export const inRange = (a, n) => Number.isInteger(n) && n >= a.from && n <= a.to;

/** The account number of a user name (or email) of the pool's prefix and domain; null for anything else. */
export function accountNumber(name, a) {
  const m = String(name || "").match(/^(.+?)(\d+)(?:@(.+))?$/);
  if (!m || m[1].toLowerCase() !== a.prefix.toLowerCase()) return null;
  if (m[3] && m[3].toLowerCase() !== a.domain.toLowerCase()) return null;
  return Number(m[2]);
}

/** The accounts to sign in on: both edges and evenly spaced numbers between them, `k` in all (fewer for a small range). */
export function sampleNumbers(a, k = SAMPLE_PER_GROUP) {
  const size = a.to - a.from + 1;
  if (size <= k) return Array.from({ length: size }, (_, i) => a.from + i);
  const out = new Set([a.from, a.to]);
  for (let i = 1; out.size < k; i++) out.add(a.from + Math.round((i * (size - 1)) / (k - 1)));
  return [...out].sort((x, y) => x - y);
}

/**
 * Is this cleanup covered by the standing permission?
 * @param {object} p
 * @param {object} p.model           model.json
 * @param {string} p.environment     the environment the tool is acting on (model environment.name)
 * @param {Array<{id, storeId, customerId}>} p.orders  the orders the cleanup would delete
 * @param {Map<string, number>} p.creatorIds  security user id → account number, of the group that creates orders
 * @param {boolean} p.attended       a person is in the chat
 * @param {number|null} p.approvedOrders  the count a person approved in chat (attended only)
 * @param {string|null} p.askedHash  idsHash of the order set the person was ASKED about (stored by cleanup); a yes
 *   counts only when the count AND the current set's hash match it — the bridge lets a yes through as a count only
 * @param {number|null} p.lastCleanRunOrders  orders of the last clean run (the maxOrders default: twice that)
 * @returns {{ verdict: "allowed"|"ask"|"refused"|"nothing", permission: string|null, reasons: object[], question: string|null, count: number, limit: number|null }}
 */
export function cleanupPermission({ model, environment, orders, creatorIds, attended, approvedOrders = null, askedHash = null, lastCleanRunOrders = null }) {
  const { creates, errors } = poolGroups(model);
  const count = orders.length;
  if (errors.length || !creates) {
    return { verdict: "refused", permission: null, count, limit: null, question: null, reasons: [reason("MODEL_INVALID", `model.json: ${errors.join("; ")}`, false)] };
  }
  if (count === 0) return { verdict: "nothing", permission: null, count, limit: null, question: null, reasons: [] };
  const storeId = model.environment?.storeId;

  // Never deleted, whoever asks: an order the search returned for an account outside the creating group, or in
  // another store — the search was supposed to exclude it, so the filter did not hold (group 4's orders must stay).
  const foreign = orders.filter((o) => !creatorIds.has(o.customerId) || o.storeId !== storeId);
  if (foreign.length) {
    return {
      verdict: "refused", permission: null, count, limit: null, question: null,
      reasons: [reason("CLEANUP_NOT_ALLOWED", `${foreign.length} of ${count} orders to delete belong to accounts outside ${creates.name} (${rangeLabel(creates.accounts)}) or to another store — nothing deleted; the order search did not keep to ${creates.name}'s accounts in ${storeId}`, false)],
    };
  }

  const allow = model.cleanup?.allow || null;
  const limit = Number.isInteger(model.cleanup?.maxOrders) ? model.cleanup.maxOrders : Number.isInteger(lastCleanRunOrders) ? 2 * lastCleanRunOrders : null;
  const gaps = [];
  if (!allow) gaps.push(reason("CLEANUP_NOT_ALLOWED", "model.json has no cleanup.allow — no standing permission to delete orders", true));
  else {
    if (allow.environment !== environment) gaps.push(reason("CLEANUP_NOT_ALLOWED", `cleanup.allow names environment ${JSON.stringify(allow.environment)}, this is ${environment}`, true));
    if (allow.store !== storeId) gaps.push(reason("CLEANUP_NOT_ALLOWED", `cleanup.allow names store ${JSON.stringify(allow.store)}, the harness's store is ${storeId}`, true));
    const aa = allow.accounts || {};
    const sameAccounts = aa.prefix && aa.domain && aa.prefix.toLowerCase() === creates.accounts.prefix.toLowerCase() && aa.domain.toLowerCase() === creates.accounts.domain.toLowerCase();
    const outside = sameAccounts ? orders.filter((o) => !inRange(aa, creatorIds.get(o.customerId))) : orders;
    if (outside.length) gaps.push(reason("CLEANUP_NOT_ALLOWED", `${outside.length} orders are of ${creates.name} accounts that cleanup.allow.accounts does not cover`, true));
  }
  if (limit === null) gaps.push(reason("CLEANUP_OVER_LIMIT", "cleanup.maxOrders is not set and there is no clean run to derive it from — the limit is not guessed", true));
  else if (count > limit) gaps.push(reason("CLEANUP_OVER_LIMIT", `${count} orders to delete, more than the limit of ${limit} (cleanup.maxOrders)`, true));

  if (!gaps.length) return { verdict: "allowed", permission: "cleanup.allow", count, limit, question: null, reasons: [] };
  const hash = idsHash(orders);
  const question = `Delete ${count} orders of ${rangeLabel(creates.accounts)} in ${storeId} on ${environment} (order set ${hash})? (${gaps.map((g) => g.message).join("; ")})`;
  if (!attended) {
    return { verdict: "refused", permission: null, count, limit, question: null, reasons: gaps.map((g) => ({ ...g, message: `${g.message} — unattended run: nothing deleted`, fixable: false })) };
  }
  if (approvedOrders !== null && approvedOrders === count && askedHash === hash) return { verdict: "allowed", permission: "chat", count, limit, hash, question: null, reasons: [] };
  // A yes to another question (other orders, even of the same count) is no yes: ask again about this set.
  const stale = approvedOrders !== null ? [reason("CLEANUP_APPROVAL_STALE", `the approved question was about ${askedHash ? `order set ${askedHash}` : "no recorded order set"}, the orders now are set ${hash} (${count}) — asked again, nothing deleted`, true)] : [];
  return { verdict: "ask", permission: null, count, limit, hash, question, reasons: [...stale, ...gaps] };
}

/** Units per product the deleted orders will give back (only stock-tracked products, spec §5.1). */
export function releasedPerProduct(orders, tracked) {
  const out = {};
  for (const o of orders) for (const i of o.items || []) if (tracked.has(i.productId)) out[i.productId] = (out[i.productId] || 0) + i.quantity;
  return out;
}

/** Units sold per SKU in the orders (all products) — written to the previous run's stand.json (spec §5.1). */
export function salesPerSku(orders) {
  const out = {};
  for (const o of orders) for (const i of o.items || []) out[i.productId] = (out[i.productId] || 0) + i.quantity;
  return out;
}

/** Stock summed over every warehouse of each product: [{ productId, inStockQuantity }] → { productId: n }. */
export function stockByProduct(records) {
  const out = {};
  for (const r of records) out[r.productId] = (out[r.productId] || 0) + r.inStockQuantity;
  return out;
}

/** Has every product's stock reached before + released? → { complete, expected, observed, short: [productId] } */
export function stockReturn(before, released, current) {
  let expected = 0;
  let observed = 0;
  const short = [];
  for (const [pid, qty] of Object.entries(released)) {
    const want = (before[pid] || 0) + qty;
    const have = current[pid] || 0;
    expected += qty;
    observed += Math.max(0, Math.min(qty, have - (before[pid] || 0)));
    if (have < want) short.push(pid);
  }
  return { complete: short.length === 0, expected, observed, short };
}

/**
 * The restock target per product (the fallback until a golden ZIP exists, spec §5.1): stockTarget when the model sets
 * it, else max(stockFloor, sold × stockSafety), "sold" = the largest of the last three usable runs. A run with
 * out-of-stock errors is not usable (its sales are understated); no usable history ⇒ stockFloor.
 * @param {object} model
 * @param {string[]} productIds
 * @param {Array<{ runId, salesPerSku, outOfStock: boolean }>} history  newest first
 * @returns {{ targets: Record<string, number>|null, reason: object|null, basis: string }}
 */
export function stockTargets(model, productIds, history = []) {
  const st = model?.stand || {};
  if (Number.isInteger(st.stockTarget) && st.stockTarget >= 0) {
    return { targets: Object.fromEntries(productIds.map((p) => [p, st.stockTarget])), reason: null, basis: "stand.stockTarget" };
  }
  if (!Number.isInteger(st.stockFloor) || st.stockFloor < 0) {
    return { targets: null, basis: "none", reason: reason("STOCK_FLOOR_NOT_SET", "model.json stand.stockFloor is not set (the owner approves it with the thresholds, spec §10 q1) — the restock target is not guessed", false) };
  }
  const safety = typeof st.stockSafety === "number" && st.stockSafety > 0 ? st.stockSafety : 3;
  const usable = history.filter((h) => h && h.salesPerSku && !h.outOfStock).slice(0, 3);
  const targets = {};
  for (const p of productIds) {
    const sold = Math.max(0, ...usable.map((h) => Number(h.salesPerSku[p]) || 0));
    targets[p] = Math.max(st.stockFloor, Math.ceil(sold * safety));
  }
  return { targets, reason: null, basis: usable.length ? `max(stockFloor, sold × ${safety}) over ${usable.map((h) => h.runId).join(", ")}` : "stockFloor (no usable run history)" };
}

const reason = (code, message, fixable) => ({ code, message, fixable });

/**
 * GO / NO-GO from the observations of one check. Every observation that is missing is skipped, not assumed good:
 * the tool passes what it measured.
 * @param {object} o
 * @param {{ admin: boolean, failedAccounts?: string[] }} [o.signIn]
 * @param {{ missing: string[] }} [o.accounts]
 * @param {{ creators: number, creatorGroup: string, readersMissing: string[], readerGroup: string }} [o.orders]
 * @param {{ golden: boolean, empty: string[], drift?: string[], low?: string[], targetReason?: object|null }} [o.stock]
 * @param {{ emptyKeywords: string[], availabilityMismatch: string[] }} [o.index]
 * @param {{ errors: number, zipLeft: boolean }} [o.restore]
 * @param {boolean} [o.busy]
 * @param {object[]} [o.extra]   reasons another step already decided (e.g. a refused cleanup)
 */
export function decide(o) {
  const reasons = [];
  if (o.signIn && !o.signIn.admin) reasons.push(reason("SIGN_IN_FAILED", "the admin account cannot sign in — update the vc-secrets entry loadtest-admin-password (or the admin login in the env)", false));
  if (o.signIn?.failedAccounts?.length) reasons.push(reason("SIGN_IN_FAILED", `${o.signIn.failedAccounts.length} sampled test accounts cannot sign in (${o.signIn.failedAccounts.slice(0, 5).join(", ")}) — check the vc-secrets entry loadtest-account-password`, false));
  if (o.accounts?.missing?.length) reasons.push(reason("ACCOUNTS_MISSING", `${o.accounts.missing.length} edge accounts of the groups do not exist: ${o.accounts.missing.slice(0, 6).join(", ")}`, false));
  if (o.orders) {
    if (o.orders.creators > 0) reasons.push(reason("ORDERS_LEFT", `${o.orders.creators} orders of ${o.orders.creatorGroup} left over from the previous run${o.orders.since ? ` (counted from stand.ordersBaselineAt ${o.orders.since})` : ""}`, true));
    if (o.orders.readersMissing?.length) reasons.push(reason("GROUP4_NO_ORDERS", `${o.orders.readersMissing.length} ${o.orders.readerGroup} accounts have no order (${o.orders.readersMissing.slice(0, 5).join(", ")}) — the reorder group would silently do nothing; the plugin does not create them`, false));
  }
  if (o.stock) {
    if (o.stock.empty?.length) reasons.push(reason("STOCK_EMPTY", `${o.stock.empty.length} products the scenarios buy are out of stock${o.stock.golden ? " (in stock in the golden ZIP)" : ""}`, true));
    if (o.stock.drift?.length) reasons.push(reason("STOCK_DRIFT", `${o.stock.drift.length} stock records differ from the golden ZIP`, true));
    if (o.stock.low?.length) reasons.push(reason("STOCK_LOW", `${o.stock.low.length} products are below the restock target`, true));
    if (!o.stock.golden && o.stock.targetReason) reasons.push(o.stock.targetReason);
  }
  if (o.index) {
    if (o.index.emptyKeywords?.length) reasons.push(reason("INDEX_NOT_READY", `the search returns no in-stock product for: ${o.index.emptyKeywords.join(", ")}`, true));
    if (o.index.availabilityMismatch?.length) reasons.push(reason("INDEX_NOT_READY", `xAPI availability disagrees with REST stock for ${o.index.availabilityMismatch.length} sampled products (${o.index.availabilityMismatch.slice(0, 5).join(", ")})`, true));
  }
  if (o.restore && (o.restore.errors > 0 || o.restore.zipLeft)) reasons.push(reason("RESTORE_ERRORS", o.restore.errors > 0 ? `the last Inventory restore finished with ${o.restore.errors} errors` : "the last Inventory restore was not confirmed clean (its ZIP is still in backups/, or nothing could confirm it)", true));
  // fixable: a fresh `restore` replaces this round's restore record — only its own confirmation clears the reason.
  if (o.busy) reasons.push(reason("STAND_BUSY", "a harness run is in progress, queued or waiting", false));
  for (const r of o.extra || []) reasons.push(r);
  return { decision: reasons.length ? "NO-GO" : "GO", reasons };
}

/**
 * The fixes for a NO-GO, in the order spec §5.1 fixes them. Empty when nothing is fixable; `blockedBy` lists the
 * reasons no fix clears (they keep the NO-GO after the repeat check).
 */
export function planFixes({ reasons, golden }) {
  const fixable = reasons.filter((r) => r.fixable);
  const blockedBy = reasons.filter((r) => !r.fixable).map((r) => r.code);
  // A blocker stops every fix: the stand is in use, its state is unknown, or a fix could not do its job.
  if (!fixable.length || reasons.some((r) => BLOCKERS.has(r.code))) return { steps: [], blockedBy };
  const codes = new Set(fixable.map((r) => r.code));
  const steps = [];
  if (codes.has("ORDERS_LEFT")) steps.push("cleanup");
  steps.push("clear-carts");
  steps.push(golden ? "restore" : "restock");
  if (golden || codes.has("INDEX_NOT_READY")) steps.push("reindex");
  steps.push("check");
  return { steps, blockedBy };
}

/** One line per reason for the person — the decision, not a dump. */
export function decisionLines(stand) {
  const head = stand.decision === "GO" ? "GO" : `NO-GO: ${stand.reasons.length} problem${stand.reasons.length === 1 ? "" : "s"} found`;
  return [head, ...stand.reasons.map((r) => `${r.fixable ? "✗ (fixable)" : "✗"} ${r.code}: ${r.message}`)];
}
