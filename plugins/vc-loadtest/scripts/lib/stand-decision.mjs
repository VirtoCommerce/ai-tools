// scripts/lib/stand-decision.mjs — the PURE rules of `/loadtest-data` (spec §5.1; D-039, D-091…D-094). Observations
// in, a decision out: no I/O, no clock, no stand call. The bridge tool (scripts/tools/stand.mjs) gathers the
// observations; the reference cases (scripts/reference/stand.mjs) feed it a mock.
//
// What is decided here:
//   - GO / NO-GO and its reasons (each { code, message, fixable });
//   - whether an order cleanup may run (D-091): only a person's yes in the chat to the exact question — how many
//     orders, of which accounts, on which stand, the order set's short hash. Unattended ⇒ NO-GO, nothing deleted. The
//     orders are those of the shared account pool (D-084), in the harness's store, created after the zero point
//     `stand.ordersBaselineAt` (D-092); an order outside that is never deleted, whoever asks;
//   - the order of the fixes (D-039): delete the orders → wait for their stock → clear the pool's carts → restock to
//     `stand.stockTarget` (D-093) → reindex only when the search lags the stock (D-094) → check again;
//   - the reset id. A number the model does not set (stockTarget) is never made up: null becomes a NO-GO reason
//     (.claude/rules/test-data.md GOLDEN RULE, in this repository).
import { createHash } from "node:crypto";
import { poolLabel, poolOf } from "./pool.mjs";

/** The version of these rules — part of the reset id (spec §6.1). Bump it when a rule below changes meaning. */
export const RULES_VERSION = 2;
/** How long the stock of deleted orders may take to come back, counted from the last deletion (spec §5.1). */
export const STOCK_WAIT_MS = 15 * 60 * 1000;
/** Pool accounts signed in by a check (both edges of every range and evenly spaced between them). */
export const SIGN_IN_SAMPLE = 5;
/** Pool accounts whose order history a check samples (Group4 reads it; an account without one sees an empty list). */
export const HISTORY_SAMPLE = 20;

/**
 * How old the busy check may be when a stand-changing verb starts (a tool constant, not a spec number): the person's
 * yes to a cleanup can come hours after the check, and a harness run started meanwhile must not be cleaned under.
 */
export const BUSY_CHECK_MAX_AGE_MS = 60 * 60 * 1000;

/** Reasons that stop every fix (planFixes): a busy stand, one whose busy state is unknown, an inconsistent model. */
export const BLOCKERS = new Set(["STAND_BUSY", "STAND_BUSY_UNKNOWN", "MODEL_INVALID"]);
/** Busy codes: a stand in use, or one whose state nobody could check. */
export const BUSY_CODES = new Set(["STAND_BUSY", "STAND_BUSY_UNKNOWN"]);
/** Reasons that explain an empty search by themselves: the restock fixes them, a reindex is not needed first (D-094). */
const STOCK_CODES = new Set(["STOCK_EMPTY", "STOCK_LOW"]);

const reason = (code, message, fixable) => ({ code, message, fixable });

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
 * The gate every stand-changing verb passes (cleanup, clear-carts, restock, reindex): the latest stand.json carries a
 * busy check that RAN, at or after its own check, no older than BUSY_CHECK_MAX_AGE_MS at `now` (ms; omitted = no age
 * test, for the record step itself), and no busy code. Returns the refusal reasons ([] = pass).
 */
export function busyGateReasons(stand, now = null) {
  if (!stand || stand.kind !== "vc-loadtest-stand") return [reason("STAND_BUSY_UNKNOWN", "no stand check on record — run check and stand-step.mjs record first", false)];
  const busy = (stand.reasons || []).filter((r) => BUSY_CODES.has(r.code)).map((r) => ({ ...r, fixable: false }));
  if (busy.length) return busy;
  const bc = stand.busyCheck;
  if (!bc || !bc.at || String(bc.at) < String(stand.checkedAt)) return [reason("STAND_BUSY_UNKNOWN", "the stand check has no busy check after it — run stand-step.mjs record after check", false)];
  if (bc.ran !== true) return [reason("STAND_BUSY_UNKNOWN", "the busy check could not run — nothing is changed on a stand nobody could see is free", false)];
  if (now !== null && !(now - Date.parse(bc.at) <= BUSY_CHECK_MAX_AGE_MS)) return [reason("STAND_BUSY_UNKNOWN", `the busy check (${bc.at}) is older than ${BUSY_CHECK_MAX_AGE_MS / 60000} min — run check and stand-step.mjs record again, then this step`, false)];
  return [];
}

/** A short, stable hash of an order set (sorted ids) — names the set in the one-line cleanup question. */
export function idsHash(orders) {
  return createHash("sha256").update([...orders.map((o) => o.id)].sort().join("\n"), "utf8").digest("hex").slice(0, 8);
}

/** `api-clean-v<RULES_VERSION>-<stockTarget>`: how the stand was brought to its state (spec §6.1). */
export const resetId = (model) => `api-clean-v${RULES_VERSION}-t${model?.stand?.stockTarget ?? "unset"}`;

/**
 * What the model says about the stand: the shared pool (D-084), the zero point and the stock target. Errors, never
 * guesses: no pool, a zero point that is not an ISO time, a target that is not a whole number ≥ 0.
 */
export function standModel(model) {
  const errors = [];
  const pool = poolOf(model);
  if (!pool) errors.push("model.json names no account pool (accounts: { prefix, domain, ranges })");
  const since = model?.stand?.ordersBaselineAt ?? null;
  if (since === null) errors.push("model.json stand.ordersBaselineAt is not set — the zero point of the orders is not guessed (D-092)");
  else if (typeof since !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(since) || Number.isNaN(Date.parse(since))) errors.push(`stand.ordersBaselineAt is ${JSON.stringify(since)}, not an ISO time`);
  const target = model?.stand?.stockTarget ?? null;
  if (target !== null && !(Number.isInteger(target) && target >= 0)) errors.push(`stand.stockTarget is ${JSON.stringify(target)}, not a whole number ≥ 0`);
  const storeId = model?.environment?.storeId || null;
  if (!storeId) errors.push("model.json environment.storeId is not set");
  return { pool, since, target, storeId, errors };
}

export const accountLogin = (pool, n) => `${pool.prefix}${n}@${pool.domain}`;
export const inPool = (pool, n) => Number.isInteger(n) && pool.ranges.some((r) => n >= r.from && n <= r.to);

/** The account number of a user name (or email) of the pool's prefix and domain; null for anything else. */
export function accountNumber(name, pool) {
  const m = String(name || "").match(/^(.+?)(\d+)(?:@(.+))?$/);
  if (!m || m[1].toLowerCase() !== pool.prefix.toLowerCase()) return null;
  if (m[3] && m[3].toLowerCase() !== pool.domain.toLowerCase()) return null;
  return Number(m[2]);
}

/** `k` accounts spread evenly over the whole pool, its first and last account included. Pure. */
export function sampleNumbers(pool, k = SIGN_IN_SAMPLE) {
  const size = pool.ranges.reduce((n, r) => n + r.to - r.from + 1, 0);
  const at = (i) => { let left = i; for (const r of pool.ranges) { const s = r.to - r.from + 1; if (left < s) return r.from + left; left -= s; } return null; };
  const n = Math.min(k, size);
  const out = new Set();
  for (let i = 0; i < n; i++) out.add(at(n === 1 ? 0 : Math.round((i * (size - 1)) / (n - 1))));
  return [...out].sort((x, y) => x - y);
}

/**
 * May this cleanup run (D-091)? Always a person's yes: the count AND the order set's hash must match the question
 * that was asked; unattended ⇒ refused, nothing deleted.
 * @param {object} p
 * @param {object} p.model           model.json
 * @param {string} p.environment     the stand the tool is acting on (model environment.name)
 * @param {Array<{id, storeId, customerId, createdDate}>} p.orders  the orders the cleanup would delete
 * @param {Map<string, number>} p.poolIds  security user id → account number, of the pool's accounts
 * @param {boolean} p.attended       a person is in the chat
 * @param {number|null} p.approvedOrders  the count a person approved in chat
 * @param {string|null} p.askedHash  idsHash of the set the person was asked about (stored by cleanup)
 * @returns {{ verdict: "allowed"|"ask"|"refused"|"nothing", permission: string|null, reasons: object[], question: string|null, count: number, hash?: string }}
 */
export function cleanupPermission({ model, environment, orders, poolIds, attended, approvedOrders = null, askedHash = null }) {
  const sm = standModel(model);
  const count = orders.length;
  if (sm.errors.length) return { verdict: "refused", permission: null, count, question: null, reasons: [reason("MODEL_INVALID", `model.json: ${sm.errors.join("; ")}`, false)] };
  if (count === 0) return { verdict: "nothing", permission: null, count, question: null, reasons: [] };
  // Never deleted, whoever asks: an order of an account outside the pool, in another store, or from before the zero
  // point — the search was to exclude it, so the filter did not hold (the history Group4 reads must stay).
  const foreign = orders.filter((o) => !inPool(sm.pool, poolIds.get(o.customerId)) || o.storeId !== sm.storeId || !(String(o.createdDate || "") > sm.since));
  if (foreign.length) {
    return { verdict: "refused", permission: null, count, question: null,
      reasons: [reason("CLEANUP_NOT_ALLOWED", `${foreign.length} of ${count} orders to delete are outside the pool (${poolLabel(sm.pool)}), the store ${sm.storeId} or the time after ${sm.since} — nothing deleted; the order search did not keep to them`, false)] };
  }
  const hash = idsHash(orders);
  const question = `Delete ${count} orders of ${poolLabel(sm.pool)} created after ${sm.since} in ${sm.storeId} on ${environment} (order set ${hash})?`;
  if (!attended) return { verdict: "refused", permission: null, count, question: null, reasons: [reason("CLEANUP_NEEDS_YES", `${count} orders to delete need a person's yes (D-091) — unattended run: nothing deleted`, false)] };
  if (approvedOrders !== null && approvedOrders === count && askedHash === hash) return { verdict: "allowed", permission: "chat", count, hash, question: null, reasons: [] };
  // A yes to another question (other orders, even of the same count) is no yes: ask again about this set.
  const stale = approvedOrders !== null ? [reason("CLEANUP_APPROVAL_STALE", `the approved question was about ${askedHash ? `order set ${askedHash}` : "no recorded order set"}, the orders now are set ${hash} (${count}) — asked again, nothing deleted`, true)] : [];
  return { verdict: "ask", permission: null, count, hash, question, reasons: stale };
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

/** The restock target per product (D-093): stand.stockTarget for every stock-tracked product; unset ⇒ a NO-GO reason. */
export function stockTargets(model, productIds) {
  const t = model?.stand?.stockTarget;
  if (Number.isInteger(t) && t >= 0) return { targets: Object.fromEntries(productIds.map((p) => [p, t])), reason: null, basis: "stand.stockTarget" };
  return { targets: null, basis: "none", reason: reason("STOCK_TARGET_NOT_SET", "model.json stand.stockTarget is not set — the restock target is not guessed", false) };
}

/**
 * GO / NO-GO from the observations of one check. A missing observation is skipped, never assumed good: the tool
 * passes what it measured.
 * @param {object} o
 * @param {{ admin: boolean, failedAccounts?: string[] }} [o.signIn]
 * @param {{ missing: string[] }} [o.accounts]
 * @param {{ left: number, since: string|null, sampled?: number, noHistory?: string[] }} [o.orders]
 * @param {{ empty: string[], low?: string[], targetReason?: object|null }} [o.stock]
 * @param {{ emptyKeywords: string[], availabilityMismatch: string[] }} [o.index]
 * @param {string[]} [o.modelErrors]
 * @param {object[]} [o.extra]   reasons another step already decided (e.g. a refused cleanup)
 * @returns {{ decision: "GO"|"NO-GO", reasons: object[], notes: string[] }}
 */
export function decide(o) {
  const reasons = [];
  const notes = [];
  if (o.modelErrors?.length) reasons.push(reason("MODEL_INVALID", `model.json: ${o.modelErrors.join("; ")}`, false));
  if (o.signIn && !o.signIn.admin) reasons.push(reason("SIGN_IN_FAILED", "the admin account cannot sign in — update the vc-secrets entry loadtest-admin-password", false));
  if (o.signIn?.failedAccounts?.length) reasons.push(reason("SIGN_IN_FAILED", `${o.signIn.failedAccounts.length} sampled pool accounts cannot sign in (${o.signIn.failedAccounts.slice(0, 5).join(", ")}) — check the vc-secrets entry loadtest-account-password`, false));
  if (o.accounts?.missing?.length) reasons.push(reason("ACCOUNTS_MISSING", `${o.accounts.missing.length} edge accounts of the pool do not exist: ${o.accounts.missing.slice(0, 6).join(", ")}`, false));
  if (o.orders) {
    if (o.orders.left > 0) reasons.push(reason("ORDERS_LEFT", `${o.orders.left} orders of the pool created after the zero point ${o.orders.since} — left over from earlier runs`, true));
    // Group4 reads the history; an account without it sees an empty list and the journey still completes (model.json
    // accounts._note) — a note for the reader, not a NO-GO.
    if (o.orders.noHistory?.length) notes.push(`${o.orders.noHistory.length} of ${o.orders.sampled} sampled pool accounts have no order before the zero point (${o.orders.noHistory.slice(0, 5).join(", ")}) — Group4 sees an empty order list for them`);
  }
  if (o.stock) {
    if (o.stock.empty?.length) reasons.push(reason("STOCK_EMPTY", `${o.stock.empty.length} stock-tracked products are out of stock`, true));
    if (o.stock.low?.length) reasons.push(reason("STOCK_LOW", `${o.stock.low.length} products are below the restock target`, true));
    if (o.stock.targetReason) reasons.push(o.stock.targetReason);
  }
  if (o.index) {
    if (o.index.emptyKeywords?.length) reasons.push(reason("INDEX_NOT_READY", `the search returns no in-stock product for: ${o.index.emptyKeywords.join(", ")}`, true));
    if (o.index.availabilityMismatch?.length) reasons.push(reason("INDEX_NOT_READY", `the search's availability disagrees with the stock for ${o.index.availabilityMismatch.length} sampled products (${o.index.availabilityMismatch.slice(0, 5).join(", ")})`, true));
  }
  for (const r of o.extra || []) reasons.push(r);
  return { decision: reasons.length ? "NO-GO" : "GO", reasons, notes };
}

/**
 * The fixes for a NO-GO, in the order D-039 fixes them. A reindex only when the search lags and no stock reason
 * explains it (D-094): the restock's own index events usually bring the search back, and the repeat check says if
 * not. Empty when nothing is fixable; `blockedBy` lists the reasons no fix clears.
 */
export function planFixes({ reasons }) {
  const fixable = reasons.filter((r) => r.fixable);
  const blockedBy = reasons.filter((r) => !r.fixable).map((r) => r.code);
  if (!fixable.length || reasons.some((r) => BLOCKERS.has(r.code))) return { steps: [], blockedBy };
  const codes = new Set(fixable.map((r) => r.code));
  const steps = [];
  if (codes.has("ORDERS_LEFT") || codes.has("CLEANUP_APPROVAL_STALE")) steps.push("cleanup");
  steps.push("clear-carts");
  if ([...codes].some((c) => STOCK_CODES.has(c)) || codes.has("ORDERS_LEFT")) steps.push("restock");
  if (codes.has("INDEX_NOT_READY") && ![...codes].some((c) => STOCK_CODES.has(c))) steps.push("reindex");
  steps.push("check");
  return { steps, blockedBy };
}

/**
 * One line per reason for the person — the decision, not a dump. The stand's versions get ONE line, and only one:
 * `✓` when they check out (the newest releases, or a standing plan's target — D-100), the STAND_OUTDATED reason when
 * not; a version number never stands under a `✓` that is about something else.
 */
export function decisionLines(stand) {
  const head = stand.decision === "GO" ? "GO" : `NO-GO: ${stand.reasons.length} problem${stand.reasons.length === 1 ? "" : "s"} found`;
  const v = stand.versions;
  const outdated = (stand.reasons || []).some((r) => r.code === "STAND_OUTDATED");
  const versions = v?.checked && !outdated
    ? [`✓ versions: platform ${v.platform?.stand ?? "?"} and every module ${v.against === "plan" ? `on the target of the plan made ${v.planAt}` : "on the newest releases"}`]
    : [];
  return [head, ...versions, ...stand.reasons.map((r) => `${r.fixable ? "✗ (fixable)" : "✗"} ${r.code}: ${r.message}`), ...(stand.notes || []).map((n) => `· ${n}`)];
}
