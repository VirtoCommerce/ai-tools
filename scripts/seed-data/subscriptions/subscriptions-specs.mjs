/**
 * VCST-6507 product subscriptions — SINGLE SOURCE OF TRUTH for the SUBS_FX_* fixtures read by
 * suites 126 (storefront), 127 (admin REST) and 050p (GraphQL).
 *
 * Side-effect-free: no env load, no network. Imported by seed-subscriptions.mjs (the per-run
 * creator) and validate-subscriptions-data.mjs (the drift guard, `td:validate:subscriptions`).
 *
 * Lifecycle split (.claude/rules/test-data.md FIFTH RULE):
 *   FIXTURE  — plans, their products, the stored-card test cards: read-only, seeded once.
 *   SCENARIO — every SUBS_FX_SUB_* subscription: the cases skip / pause / cancel / renew it, so it is
 *              minted FRESH per run (`npm run seed:subscriptions -- --only <KEY>[,<KEY>]`) and its
 *              runtime ids land in aliases.<env>.json. Nothing here is ever reused across runs.
 */

export const TICKET = 'VCST-6507';
export const PREFIX = `AGENT-TEST-${TICKET}`;
export const PAYMENT_METHOD_CODE = 'MockStoredCardPaymentMethod';

/**
 * Plans are found by NAME (the AGENT-TEST- business key), never by id. `productRole` names the
 * product alias a plan feeds. The seeder never creates, edits or deletes a plan except OWN_PRODUCT
 * (a plan of its own on a disposable product; create-only).
 */
export const PLANS = Object.freeze({
  PCT: { name: `${PREFIX} Percent 10 monthly`, discountType: 'Percent', productAlias: 'SUBS_FX_PRODUCT_PCT' },
  FIX: { name: `${PREFIX} Fixed 1.00 weekly`, discountType: 'FixedAmount', productAlias: 'SUBS_FX_PRODUCT_FIX' },
  NONE: { name: `${PREFIX} No discount yearly`, discountType: 'None', productAlias: 'SUBS_FX_PRODUCT_NOPLAN_PLAN' },
  OWN: { name: `${PREFIX} Own product price review`, discountType: 'Percent', productAlias: null, createIfMissing: true },
});

/**
 * MockStoredCardPaymentMethod test cards, keyed by last 4 (VCST-6507 module TestCards; behaviour
 * observed on vcptcore_qa1, KB-CCCDDDE6 / KB-67CE3EC1). `test_number` is what a storefront case
 * picks: the Add-card form offers the test cards as chips labelled by the last 4.
 * `checkoutOk` = the FIRST authorization succeeds (the decline cards decline only on RENEWAL).
 */
export const CARDS = Object.freeze({
  SUBS_FX_CARD_OK: { last4: '4242', behaviour: 'authorizes at checkout and on renewal', checkoutOk: true },
  SUBS_FX_CARD_3DS_SAVE: { last4: '3220', behaviour: '3-D Secure required when the card is saved', checkoutOk: false },
  SUBS_FX_CARD_3DS_RENEW: { last4: '3184', behaviour: '3-D Secure required on renewal (PaymentActionRequired)', checkoutOk: true },
  SUBS_FX_CARD_SOFT: { last4: '9995', behaviour: 'soft decline on renewal (RetryScheduled)', checkoutOk: true },
  SUBS_FX_CARD_EXPIRED: { last4: '0069', behaviour: 'expired: refused at checkout and on add-card (hard)', checkoutOk: false },
  SUBS_FX_CARD_HARD: { last4: '0021', behaviour: 'hard decline on renewal (recurring cancelled)', checkoutOk: true },
});

/** Card parameter list of addSavedPaymentMethod / authorizePayment (new card). Pure builder. */
export function cardParameters(last4, { expMonth = '12', expYear, holder = `${PREFIX} buyer`, consentId = null, storeForFutureUse = false } = {}) {
  if (!/^\d{4}$/.test(String(last4))) throw new Error(`cardParameters: last4 must be 4 digits, got ${last4}`);
  if (!/^\d{4}$/.test(String(expYear))) throw new Error(`cardParameters: expYear must be 4 digits, got ${expYear}`);
  const p = [
    { key: 'last4', value: String(last4) },
    { key: 'firstDigit', value: '4' },
    { key: 'expMonth', value: String(expMonth) },
    { key: 'expYear', value: String(expYear) },
    { key: 'cardholderName', value: holder },
  ];
  if (storeForFutureUse) p.push({ key: 'storeForFutureUse', value: 'true' });
  if (consentId) p.push({ key: 'consentId', value: String(consentId) });
  p.push({ key: 'threeDsCompleted', value: 'false' });
  return p;
}

/** Saved-card authorize parameters. Pure builder. */
export function savedCardParameters(storedPaymentMethodId) {
  if (!storedPaymentMethodId) throw new Error('savedCardParameters: storedPaymentMethodId required');
  return [{ key: 'storedPaymentMethodId', value: String(storedPaymentMethodId) }, { key: 'threeDsCompleted', value: 'false' }];
}

/** Expiry years the fixtures use: a future year, and a different one for the "other card" twin. */
export function expiryYears(now = new Date()) {
  const y = now.getUTCFullYear();
  return { primary: String(y + 4), other: String(y + 5), fresh: String(y + 6) };
}

/**
 * Per-run subscription scenarios. buyer = a role alias resolved through scripts/lib/graphql-auth.ts
 * resolveRole (the same credentials the CSV runner's [AUTH role=…] uses). card = a CARDS key;
 * cardSlot 'other' = a second saved card with the same number and another expiry (a distinct
 * stored payment method); 'fresh' = always a NEW card (never a saved one): a reused saved 0021 card
 * left the subscription PendingActivation on vcptcore_qa1 2026-11-18 although the payment authorized. after = what the creator does to the minted subscription:
 *   'renewal'  — POST subscriptions/{id}/order-now once (a renewal exists, its id is recorded)
 *   'retrying' — as 'renewal'; the soft-decline card then leaves the renewal RetryScheduled
 * Grouping (SUBA-002): GROUP_A and GROUP_B share buyer + card + address + shipping, OTHERCARD
 * differs ONLY in the card — the one variable the grouping rule must split on (SECOND RULE).
 */
export const SCENARIOS = Object.freeze({
  SUBS_FX_SUB_CARD_OK: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_CARD_OK_RENEWAL: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_OK', after: 'renewal', writesTo: { alias: 'SUBS_FX_SUB_CARD_OK', fields: { renewal_id: 'renewal_id' } } },
  SUBS_FX_SUB_FIXEDRATE_OK: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_GROUP_A: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_GROUP_B: { buyer: 'USER2', plan: 'FIX', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_OTHERCARD: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_OK', cardSlot: 'other' },
  SUBS_FX_SUB_CARD_SOFT: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_SOFT' },
  SUBS_FX_SUB_CARD_SOFT_RETRYING: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_SOFT', after: 'retrying' },
  SUBS_FX_SUB_CARD_HARD: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_HARD', cardSlot: 'fresh' },
  SUBS_FX_SUB_CARD_3DS_RENEW: { buyer: 'USER2', plan: 'PCT', card: 'SUBS_FX_CARD_3DS_RENEW' },
  SUBS_FX_SUB_YEARLY: { buyer: 'USER2', plan: 'NONE', card: 'SUBS_FX_CARD_OK', interval: { unit: 'YEAR', count: 1 } },
  SUBS_FX_SUB_OWN_PRODUCT: { buyer: 'USER2', plan: 'OWN', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_OWNED_BY_USER_DEFAULT: { buyer: 'USER_DEFAULT', plan: 'PCT', card: 'SUBS_FX_CARD_OK', after: 'renewal' },
  SUBS_FX_SUB_ACTIVE: { buyer: 'USER_DEFAULT', plan: 'PCT', card: 'SUBS_FX_CARD_OK' },
  SUBS_FX_SUB_ACTIVE_MULTI_ORG: { buyer: 'MULTI_ORG_TF_BR', plan: 'PCT', card: 'SUBS_FX_CARD_OK' },
});

/**
 * Order inputs a scenario places with. Not asserted by any case except the shipping method
 * (SUBA-001/002 need Fixed Rate Ground). The address is a request input (random-data layer): the
 * buyer's own first address wins when it has one.
 */
export const ORDER_INPUT = Object.freeze({
  currency: 'USD',
  culture: 'en-US',
  shipment: { methodCode: 'FixedRate', option: 'Ground' },
  fallbackAddress: { countryCode: 'USA', countryName: 'United States', city: 'New York', postalCode: '10001', line1: `100 ${PREFIX} St`, regionId: 'NY', regionName: 'New York', firstName: 'Agent', lastName: 'Test', addressType: 1 },
});

/** The disposable product of SUBS_FX_SUB_OWN_PRODUCT (SUBA-006 flips ITS price, never a shared one). */
export const OWN_PRODUCT = Object.freeze({ code: `${PREFIX}-OWN`, name: `${PREFIX} own product (price review)`, stock: 1000, maxQuantity: 5 });
// maxQuantity: the bounded quantity rule SUB-GQL-006 needs (the shared plan products are unbounded and stay untouched).
// It must stay BELOW stock, or "above the maximum" could be refused for stock instead of the rule (SECOND RULE).

/** Fields a minted scenario writes to aliases.<env>.json (all runtime). */
export const SUB_FIELDS = Object.freeze(['id', 'number', 'status', 'customer_id', 'card_id', 'order_number', 'payment_id', 'renewal_id', 'renewal_state', 'product_id', 'next_order_date', 'minted_at']);

/** Fixture (non-scenario) aliases this domain owns. Runtime fields only — no static value is committed. */
export const FIXTURE_ALIASES = Object.freeze({
  SUBS_FX_PLAN_PCT: ['id', 'name', 'discount_percent', 'max_quantity_plus_one'],
  SUBS_FX_PLAN_OWN: ['id', 'name', 'product_id', 'max_quantity', 'max_quantity_plus_one'],
  SUBS_FX_PRODUCT_PCT: ['id', 'name', 'sku'],
  SUBS_FX_PRODUCT_FIX: ['id', 'name', 'sku'],
  SUBS_FX_PRODUCT_NOPLAN_PLAN: ['id', 'name', 'sku'],
  SUBS_FX_PRODUCT_NOPLAN: ['id', 'name', 'sku'],
  SUBS_FX_CUSTOMER_WITH_CARD: ['id', 'card_id'],
  SUBS_FX_DUE_DATE: ['iso', 'plus_1_day', 'plus_2_days', 'skip_plus_3_days'],
  SUBS_FX_IMPORT: ['run_suffix'],
});

/** Static card alias fields (committed in aliases.json, derived from CARDS — the guard checks equality). */
export function cardAliasValues(key, now = new Date()) {
  const c = CARDS[key];
  if (!c) throw new Error(`unknown card ${key}`);
  const v = { test_number: c.last4, last4: c.last4, behaviour: c.behaviour };
  if (key === 'SUBS_FX_CARD_EXPIRED') v.add_card_parameters = cardParameters(c.last4, { expYear: expiryYears(now).primary, holder: `${PREFIX} expired` });
  return v;
}

/**
 * Due dates relative to the seed time. iso = the minute of the seed (already in the past when a case
 * runs, so a PUT nextOrderDate={{DUE_DATE}} makes the subscription due now); plus_1_day / plus_2_days
 * sit inside / outside a 1-day reminder lead (SUBA-010). Pure, minute-truncated.
 */
export function dueDates(now = new Date()) {
  const t = new Date(now.getTime());
  t.setUTCSeconds(0, 0);
  const day = 24 * 60 * 60 * 1000;
  return {
    iso: t.toISOString(),
    plus_1_day: new Date(t.getTime() + day).toISOString(),
    plus_2_days: new Date(t.getTime() + 2 * day).toISOString(),
  };
}

/** iso + n days (SUB-GQL-011: D_BACK = SUB_CARD_OK's minted nextOrderDate + 3 days). Pure. */
export function plusDays(iso, n) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) throw new Error(`plusDays: not a date: ${iso}`);
  return new Date(t + n * 24 * 60 * 60 * 1000).toISOString();
}

/** A unique, AGENT-TEST-safe run suffix for the legacy import case (SUBA-013). */
export function importRunSuffix(now = new Date(), rnd = Math.random) {
  const stamp = now.toISOString().replace(/[-:TZ.]/g, '').slice(0, 14);
  return `${stamp}-${Math.floor(rnd() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** max_quantity_plus_one from a subscription's quantityRules; null when the rule is unbounded. */
export function maxQuantityPlusOne(quantityRules) {
  const m = quantityRules?.maxQuantity;
  return Number.isFinite(m) && m > 0 ? m + 1 : null;
}

/** A plan's product: the single product the plan lists. Ambiguity is an error, never a guess. */
export function planProductId(plan) {
  const ids = plan?.productIds || [];
  if (ids.length !== 1) throw new Error(`plan "${plan?.name}" must list exactly one product, lists ${ids.length}`);
  return ids[0];
}

/**
 * Choose the "no plan" control product from xAPI candidates: buyable, in stock, priced, a plain
 * physical product, in no subscription plan. Deterministic (lowest code), so a re-seed keeps it.
 */
export function pickNoPlanProduct(candidates, planProductIds) {
  const blocked = new Set(planProductIds);
  const ok = (candidates || []).filter((p) => !blocked.has(p.id)
    && p.availabilityData?.isBuyable && p.availabilityData?.isInStock
    && Number(p.price?.actual?.amount) > 0 && p.productType === 'Physical' && !p.hasVariations);
  ok.sort((a, b) => String(a.code).localeCompare(String(b.code)));
  return ok[0] || null;
}

/** Saved card that matches a slot: same last4, Active, expiry year = the slot's year. */
export function pickSavedCard(saved, last4, expYear) {
  return (saved || []).find((c) => c.last4 === last4 && String(c.status).toLowerCase() === 'active'
    && String(c.expirationYear ?? c.expYear) === String(expYear)) || null;
}

/** The divergence the fixtures must keep (checked on SEEDED state by the guard). Pure. */
export function divergenceProblems(overlay) {
  const p = [];
  const g = (a, f) => overlay?.[a]?.[f];
  const a = g('SUBS_FX_SUB_GROUP_A', 'card_id'), b = g('SUBS_FX_SUB_GROUP_B', 'card_id'), c = g('SUBS_FX_SUB_OTHERCARD', 'card_id');
  if (a && b && a !== b) p.push('GROUP_A and GROUP_B must share one card (grouping key)');
  if (a && c && a === c) p.push('OTHERCARD must use a different card than GROUP_A (else grouping is undecidable)');
  const ids = Object.keys(SCENARIOS).filter((k) => !SCENARIOS[k].writesTo).map((k) => g(k, 'id')).filter(Boolean);
  if (new Set(ids).size !== ids.length) p.push('two scenarios resolve to the same subscription id');
  const pp = [g('SUBS_FX_PRODUCT_PCT', 'id'), g('SUBS_FX_PRODUCT_FIX', 'id'), g('SUBS_FX_PRODUCT_NOPLAN_PLAN', 'id'), g('SUBS_FX_PRODUCT_NOPLAN', 'id')].filter(Boolean);
  if (new Set(pp).size !== pp.length) p.push('the four product aliases must be four different products');
  const own = g('SUBS_FX_SUB_OWN_PRODUCT', 'product_id');
  if (own && pp.includes(own)) p.push('OWN_PRODUCT must sit on its own product, not a shared one');
  const po = overlay?.SUBS_FX_PLAN_OWN;
  if (po?.max_quantity && Number(po.max_quantity_plus_one) !== Number(po.max_quantity) + 1) p.push('PLAN_OWN.max_quantity_plus_one must equal max_quantity + 1');
  if (po?.product_id && pp.includes(po.product_id)) p.push('PLAN_OWN must sit on its own product, not a shared one');
  const d = overlay?.SUBS_FX_DUE_DATE;
  if (d?.iso && !(d.iso < d.plus_1_day && d.plus_1_day < d.plus_2_days)) p.push('DUE_DATE must be strictly increasing iso < plus_1_day < plus_2_days');
  return p;
}
