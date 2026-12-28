/**
 * VCST-6507 product subscriptions — fixture resolver + PER-RUN subscription creator.
 *
 *   npx tsx scripts/seed-data/subscriptions/seed-subscriptions.mjs                 fixtures + every scenario
 *   ... --fixtures-only                                                             plans/products/cards/dates only
 *   ... --only SUBS_FX_SUB_CARD_OK,SUBS_FX_SUB_ACTIVE                               fixtures + the named scenarios
 *   ... --dry-run                                                                   reads only
 *   ... --teardown                                                                  CANCELS (never deletes) the subscriptions
 *                                                                                   the overlay names; the plans, products,
 *                                                                                   cards and orders stay
 *
 * Runs under tsx because buyer credentials come from scripts/lib/graphql-auth.ts resolveRole — the
 * SAME resolution the CSV runner's [AUTH role=…] uses, so a scenario is owned by exactly the
 * account the case signs in as. Every subscription is created through the storefront chain
 * (xAPI cart → setCartItemSubscription → acceptSubscriptionTerms → createOrderFromCart →
 * authorizePayment), never written directly. Spec: subscriptions-specs.mjs. Guard:
 * npm run td:validate:subscriptions.
 */
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import {
  assertSafeTarget, auth, api, log, verbose, ROOT, BACK_URL, STORE_ID, TEST_ENV, DRY_RUN, TEARDOWN,
  writeEnvAliasOverride, verifyRemoved, idsParam,
} from '../../lib/seed-common.mjs';
import { resolveRole } from '../../lib/graphql-auth.ts';
import {
  PREFIX, PAYMENT_METHOD_CODE, PLANS, CARDS, SCENARIOS, ORDER_INPUT, OWN_PRODUCT,
  cardParameters, savedCardParameters, expiryYears, dueDates, importRunSuffix, maxQuantityPlusOne, plusDays,
  planProductId, pickNoPlanProduct, pickSavedCard, divergenceProblems,
} from './subscriptions-specs.mjs';

const P = '/api/product-subscription';
const argv = process.argv.slice(2);
const ONLY_LIST = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',').map((s) => s.trim()).filter(Boolean) : null;
const FIXTURES_ONLY = argv.includes('--fixtures-only');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const overlayPath = () => join(ROOT, `test-data/aliases.${TEST_ENV}.json`);
const readOverlay = () => { try { return existsSync(overlayPath()) ? JSON.parse(readFileSync(overlayPath(), 'utf8')) : {}; } catch { return {}; } };

// ── buyer tokens + xAPI ────────────────────────────────────────────────────────
const tokens = {};
async function buyerToken(role) {
  if (tokens[role]) return tokens[role];
  const c = resolveRole(role, join(ROOT, 'test-data'));
  const body = { grant_type: 'password', scope: 'offline_access', username: c.email, password: c.password, storeId: c.storeId || STORE_ID };
  if (c.organizationId) body.organization_id = c.organizationId;
  const r = await fetch(`${BACK_URL}/connect/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error(`sign-in failed for role ${role}: ${r.status} ${j.error || ''} ${j.error_description || ''}`.trim());
  tokens[role] = j.access_token;
  return j.access_token;
}
async function gql(role, query, variables = {}) {
  const t = await buyerToken(role);
  const r = await fetch(`${BACK_URL}/graphql`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query, variables }) });
  const j = await r.json();
  if (j.errors?.length) throw new Error(`xAPI ${role}: ${j.errors.map((e) => `${e.message} [${e.extensions?.code || ''}] ${e.extensions?.message || e.extensions?.details || ''}`).join('; ').slice(0, 700)}`);
  return j.data;
}

// ── fixtures (read-only, except the OWN product + its plan: create-only) ─────────
async function findPlans() {
  const r = await api('POST', `${P}/plans/search`, { keyword: PREFIX, take: 50 });
  const byName = Object.fromEntries((r.results || []).map((p) => [p.name, p]));
  return byName;
}

async function ensureOwnProduct(pctProductId) {
  const found = await api('POST', '/api/catalog/search/products', { searchPhrase: OWN_PRODUCT.code, take: 5, responseGroup: 'ItemInfo' });
  let prod = (found.items || found.results || []).find((p) => p.code === OWN_PRODUCT.code);
  const [tmpl] = await api('GET', `/api/catalog/products?${idsParam([pctProductId])}&respGroup=ItemInfo`);
  if (!prod) {
    if (DRY_RUN) { log(`[DRY] would create product ${OWN_PRODUCT.code}`); return null; }
    prod = await api('POST', '/api/catalog/products', {
      catalogId: tmpl.catalogId, categoryId: tmpl.categoryId, code: OWN_PRODUCT.code, name: OWN_PRODUCT.name,
      productType: 'Physical', isActive: true, isBuyable: true, trackInventory: true,
    }, { expectStatus: [200, 201] });
    log(`created product ${OWN_PRODUCT.code} ${prod.id}`);
  }
  // price: same list price, same USD pricelist(s) as the PCT product — so the plan math is identical
  // the store's EVALUATED price (GET /api/products/{id}/prices answers [] on qa1 2026-11-18)
  const evaluate = async (id) => (DRY_RUN ? [] : (await api('POST', '/api/pricing/evaluate', { productIds: [id], storeId: STORE_ID, currency: ORDER_INPUT.currency }, { expectStatus: [200] })) || []);
  const tList = (await evaluate(pctProductId)).filter((x) => x.currency === ORDER_INPUT.currency);
  if (!tList.length && !DRY_RUN) throw new Error(`no ${ORDER_INPUT.currency} price evaluated for the PCT product`);
  const hList = await evaluate(prod.id);
  const missing = tList.filter((t) => !hList.some((h) => h.pricelistId === t.pricelistId));
  if (missing.length && !DRY_RUN) {
    await api('PUT', '/api/products/prices', [{ productId: prod.id, prices: missing.map((t) => ({ pricelistId: t.pricelistId, productId: prod.id, list: t.list, sale: t.sale ?? null, currency: t.currency, minQuantity: 1 })) }], { expectStatus: [200, 204] });
    log(`priced ${OWN_PRODUCT.code} in ${missing.length} pricelist(s)`);
  }
  // stock: in every fulfillment center the PCT product is stocked in
  const tInv = await api('GET', `/api/inventory/products/${pctProductId}`).catch(() => []);
  const hInv = await api('GET', `/api/inventory/products/${prod.id}`).catch(() => []);
  const need = (tInv || []).filter((i) => i.inStockQuantity > 0 && !(hInv || []).some((h) => h.fulfillmentCenterId === i.fulfillmentCenterId && h.inStockQuantity > 0));
  if (need.length && !DRY_RUN) {
    await api('PUT', '/api/inventory/plenty', need.map((i) => ({ fulfillmentCenterId: i.fulfillmentCenterId, productId: prod.id, inStockQuantity: OWN_PRODUCT.stock, reservedQuantity: 0, status: 'Enabled' })), { expectStatus: [200, 204] });
    log(`stocked ${OWN_PRODUCT.code} in ${need.length} fulfillment center(s)`);
  }
  // bounded quantity rule (create-only data of this ticket: the product was made by this seeder)
  const [full] = await api('GET', `/api/catalog/products?${idsParam([prod.id])}&respGroup=ItemInfo`);
  const maxChanged = full && full.maxQuantity !== OWN_PRODUCT.maxQuantity;
  if (maxChanged && !DRY_RUN) { await api('POST', '/api/catalog/products', { ...full, maxQuantity: OWN_PRODUCT.maxQuantity }, { expectStatus: [200, 201, 204] }); log(`${OWN_PRODUCT.code}: maxQuantity ${full.maxQuantity} -> ${OWN_PRODUCT.maxQuantity}`); }
  if ((missing.length || need.length || maxChanged) && !DRY_RUN) await api('POST', '/api/search/indexes/index', [{ documentType: 'Product', documentIds: [prod.id], rebuild: false }], { expectStatus: [200, 204] });
  return prod;
}

async function ensureOwnPlan(plans, ownProductId) {
  const name = PLANS.OWN.name;
  if (plans[name]) return plans[name];
  if (DRY_RUN || !ownProductId) { log(`[DRY] would create plan "${name}"`); return null; }
  const tmpl = plans[PLANS.PCT.name];
  const body = {
    storeId: tmpl.storeId, name, isActive: true, priority: 0, discountType: tmpl.discountType, discountValue: tmpl.discountValue,
    intervals: tmpl.intervals.map(({ unit, count, isDefault }) => ({ unit, count, isDefault })), productIds: [ownProductId], categoryIds: [],
  };
  const created = await api('POST', `${P}/plans`, body, { expectStatus: [200, 201] });
  log(`created plan "${name}" ${created?.id}`);
  return created?.id ? created : (await findPlans())[name];
}

async function waitOffer(role, productId, tries = 18) {
  for (let i = 0; i < tries; i++) {
    const d = await gql(role, 'query($s:String!,$ids:[String!]!){ subscriptionOffers(storeId:$s, productIds:$ids){ productId planId } }', { s: STORE_ID, ids: [productId] }).catch(() => null);
    const p = await gql(role, 'query($s:String!,$id:String!){ product(storeId:$s, id:$id, currencyCode:"USD", cultureName:"en-US"){ id availabilityData{ isBuyable isInStock } } }', { s: STORE_ID, id: productId }).catch(() => null);
    if (d?.subscriptionOffers?.length && p?.product?.availabilityData?.isBuyable) return true;
    await sleep(10000);
  }
  return false;
}

async function resolveFixtures() {
  const plans = await findPlans();
  const out = {};
  const products = {};
  for (const key of ['PCT', 'FIX', 'NONE']) {
    const plan = plans[PLANS[key].name];
    if (!plan) throw new Error(`plan "${PLANS[key].name}" not found on ${TEST_ENV} (FIXTURE-GAP: the VCST-6507 plans are seeded by hand; this seeder never creates them)`);
    if (plan.discountType !== PLANS[key].discountType) throw new Error(`plan "${plan.name}" discountType ${plan.discountType} ≠ ${PLANS[key].discountType}`);
    products[key] = planProductId(plan);
  }
  const all = Object.values(plans).flatMap((p) => p.productIds || []);
  const items = await api('GET', `/api/catalog/products?${idsParam([products.PCT, products.FIX, products.NONE])}&respGroup=ItemInfo`);
  const byId = Object.fromEntries(items.map((p) => [p.id, p]));
  for (const key of ['PCT', 'FIX', 'NONE']) {
    const p = byId[products[key]];
    out[PLANS[key].productAlias] = { id: p.id, name: p.name, sku: p.code };
  }
  const pct = plans[PLANS.PCT.name];
  out.SUBS_FX_PLAN_PCT = { id: pct.id, name: pct.name, discount_percent: String(pct.discountValue) };

  // "no plan" control product: keep the previous one while it still qualifies, else discover
  const q = 'query($s:String!,$f:Int!,$ids:[String]){ products(storeId:$s, currencyCode:"USD", cultureName:"en-US", first:$f, productIds:$ids){ items{ id code name productType hasVariations availabilityData{ isBuyable isInStock } price{ actual{ amount } } } } }';
  const prev = readOverlay().SUBS_FX_PRODUCT_NOPLAN?.id;
  let one = null;
  if (prev) one = pickNoPlanProduct((await gql('USER2', q, { s: STORE_ID, f: 1, ids: [prev] })).products.items, all);
  if (!one) one = pickNoPlanProduct((await gql('USER2', q, { s: STORE_ID, f: 100 })).products.items, all);
  if (!one) throw new Error('no buyable, in-stock, priced product outside every plan was found (FIXTURE-GAP)');
  out.SUBS_FX_PRODUCT_NOPLAN = { id: one.id, name: one.name, sku: one.code };

  out.SUBS_FX_DUE_DATE = dueDates();
  out.SUBS_FX_IMPORT = { run_suffix: importRunSuffix() };
  return { out, plans };
}

// ── the per-run creator ─────────────────────────────────────────────────────────
const savedCards = async (customerId) => api('GET', `${P}/customers/${customerId}/saved-payment-methods`).catch(() => []);

async function mint(key, sc, ctx) {
  const role = sc.buyer;
  const plan = ctx.planByKey[sc.plan];
  if (!plan && DRY_RUN) { log(`[DRY] ${key}: plan ${sc.plan} would be created first`); return null; }
  if (!plan) throw new Error(`${key}: plan ${sc.plan} unavailable`);
  const productId = planProductId(plan);
  const me = (await gql(role, '{ me { id contact { id addresses(first:1){ items{ countryCode countryName regionId regionName city postalCode line1 firstName lastName } } } } }')).me;
  const base = { storeId: STORE_ID, userId: me.id, currencyCode: ORDER_INPUT.currency, cultureName: ORDER_INPUT.culture };
  if (DRY_RUN) { log(`[DRY] ${key}: would order ${plan.name} as ${role} with card ${CARDS[sc.card].last4}${sc.cardSlot ? ` (${sc.cardSlot})` : ''}`); return null; }

  let cart = (await gql(role, 'query($s:String!,$u:String!){ cart(storeId:$s,userId:$u,currencyCode:"USD",cultureName:"en-US"){ id items{ id } } }', { s: STORE_ID, u: me.id })).cart || { id: undefined, items: [] }; // a buyer with no cart yet gets null; addItem creates one
  if (cart.items.length) await gql(role, 'mutation($c:InputClearCartType!){ clearCart(command:$c){ id } }', { c: { ...base, cartId: cart.id } });
  cart = (await gql(role, 'mutation($c:InputAddItemType!){ addItem(command:$c){ id items{ id productId } } }', { c: { ...base, ...(cart.id ? { cartId: cart.id } : {}), productId, quantity: 1 } })).addItem;
  const line = cart.items.find((i) => i.productId === productId);
  const iv = sc.interval || (() => { const d = plan.intervals.find((i) => i.isDefault) || plan.intervals[0]; return { unit: d.unit.toUpperCase(), count: d.count }; })();
  await gql(role, 'mutation($c:InputSetCartItemSubscription!){ setCartItemSubscription(command:$c){ __typename } }', { c: { storeId: STORE_ID, cartId: cart.id, lineItemId: line.id, planId: plan.id, intervalUnit: iv.unit, intervalCount: iv.count } });
  const a = me.contact?.addresses?.items?.[0];
  const addr = a?.line1 ? { ...a, addressType: 1 } : ORDER_INPUT.fallbackAddress;
  const methods = (await gql(role, 'query($s:String!,$u:String!){ cart(storeId:$s,userId:$u,currencyCode:"USD",cultureName:"en-US"){ availableShippingMethods{ code optionName price{ amount } } } }', { s: STORE_ID, u: me.id })).cart.availableShippingMethods;
  const sm = methods.find((m) => m.code === ORDER_INPUT.shipment.methodCode && m.optionName === ORDER_INPUT.shipment.option);
  if (!sm) throw new Error(`${key}: shipping ${ORDER_INPUT.shipment.methodCode}/${ORDER_INPUT.shipment.option} not offered (offered: ${methods.map((m) => m.code + '/' + m.optionName).join(', ')})`);
  await gql(role, 'mutation($c:InputAddOrUpdateCartShipmentType!){ addOrUpdateCartShipment(command:$c){ id } }', { c: { ...base, cartId: cart.id, shipment: { shipmentMethodCode: sm.code, shipmentMethodOption: sm.optionName, deliveryAddress: addr, price: sm.price.amount } } });
  const total = (await gql(role, 'query($s:String!,$u:String!){ cart(storeId:$s,userId:$u,currencyCode:"USD",cultureName:"en-US"){ total{ amount } } }', { s: STORE_ID, u: me.id })).cart.total.amount;
  await gql(role, 'mutation($c:InputAddOrUpdateCartPaymentType!){ addOrUpdateCartPayment(command:$c){ id } }', { c: { ...base, cartId: cart.id, payment: { paymentGatewayCode: PAYMENT_METHOD_CODE, billingAddress: addr, amount: total } } });
  const terms = (await gql(role, 'query($s:String!){ subscriptionTerms(storeId:$s){ version hash } }', { s: STORE_ID })).subscriptionTerms;
  const consentId = (await gql(role, 'mutation($c:InputAcceptSubscriptionTerms!){ acceptSubscriptionTerms(command:$c) }', { c: { storeId: STORE_ID, cartId: cart.id, termsVersion: terms.version, termsHash: terms.hash } })).acceptSubscriptionTerms;
  const order = (await gql(role, 'mutation($c:InputCreateOrderFromCartType!){ createOrderFromCart(command:$c){ id number customerId inPayments{ id } } }', { c: { cartId: cart.id } })).createOrderFromCart;

  // card: reuse the buyer's saved card of this slot, else pay with a new one (saving is forced)
  const years = expiryYears();
  const year = years[sc.cardSlot || 'primary'];
  const last4 = CARDS[sc.card].last4;
  const saved = sc.cardSlot === 'fresh' ? null : pickSavedCard(await savedCards(order.customerId), last4, year);
  const params = saved ? savedCardParameters(saved.id) : cardParameters(last4, { expYear: year, consentId, storeForFutureUse: true });
  const auth = (await gql(role, 'mutation($c:InputAuthorizePaymentType!){ authorizePayment(command:$c){ isSuccess errorMessage } }', { c: { orderId: order.id, paymentId: order.inPayments[0].id, storeId: STORE_ID, parameters: params } })).authorizePayment;
  if (!auth.isSuccess) throw new Error(`${key}: authorizePayment failed on ${order.number}: ${auth.errorMessage}`);

  let sub = null;
  for (let i = 0; i < 10 && !(sub && sub.status === 'Active'); i++) {
    await sleep(2000);
    const r = await api('POST', `${P}/subscriptions/search`, { customerId: order.customerId, take: 20, sort: 'createdDate:desc' });
    sub = (r.results || []).find((s) => s.initialOrderId === order.id) || sub;
  }
  if (!sub) throw new Error(`${key}: no subscription found for order ${order.number}`);
  if (sub.status !== 'Active') throw new Error(`${key}: subscription ${sub.number} is ${sub.status}, not Active`);
  const rec = {
    id: sub.id, number: sub.number, status: sub.status, customer_id: sub.customerId, card_id: sub.storedPaymentMethodId,
    order_number: order.number, payment_id: order.inPayments[0].id, product_id: sub.productId, next_order_date: sub.nextOrderDate, minted_at: new Date().toISOString(),
  };
  if (sc.after) rec._after = { mode: sc.after, orderedAt: Date.now() };
  if (key === 'SUBS_FX_SUB_CARD_OK') {
    const q = await gql(role, 'query($id:String!){ productSubscription(id:$id){ quantityRules{ maxQuantity } } }', { id: sub.id });
    rec._maxPlusOne = maxQuantityPlusOne(q.productSubscription?.quantityRules);
  }
  log(`${key}: ${sub.number} ${sub.status} (${role}, card ${last4}${saved ? ' saved' : ' new'}, order ${order.number}${rec.renewal_id ? `, renewal ${rec.renewal_state}` : ''})`);
  return rec;
}

/**
 * order-now once, after the "just ordered" window: within ~2 minutes of a subscription's last order
 * (the checkout order included) order-now is refused 'This subscription was just ordered'
 * (KB-EEB9B6FC). Per-subscription — never POST scheduler/run, which touches every due subscription.
 */
const JUST_ORDERED_MS = 130000;
const SETTLED = ['Authorized', 'Ordered', 'RetryScheduled', 'PaymentActionRequired', 'Failed', 'PastDue'];
async function orderNowOnce(key, rec) {
  const wait = rec._after.orderedAt + JUST_ORDERED_MS - Date.now();
  if (wait > 0) { log(`${key}: waiting ${Math.ceil(wait / 1000)}s for the just-ordered window`); await sleep(wait); }
  const ren = await api('POST', `${P}/subscriptions/${rec.id}/order-now`, null, { expectStatus: [200, 201] });
  let r = ren;
  for (let i = 0; i < 15 && !SETTLED.includes(r?.state); i++) { await sleep(2000); r = await api('GET', `${P}/renewals/${ren.id}`); }
  rec.renewal_id = ren.id; rec.renewal_state = r?.state;
  if (rec._after.mode === 'retrying' && r?.state !== 'RetryScheduled') throw new Error(`${key}: renewal ${ren.id} is ${r?.state}, expected RetryScheduled`);
  log(`${key}: renewal ${ren.number || ren.id} ${r?.state}`);
}

// ── teardown: CANCEL only (subscriptions cannot be "created back"; orders/cards stay) ──
async function teardown() {
  const ov = readOverlay();
  const ids = Object.keys(SCENARIOS).map((k) => ov[k]?.id).filter(Boolean);
  for (const id of ids) {
    const s = await api('GET', `${P}/subscriptions/${id}`).catch(() => null);
    if (!s || s.status === 'Cancelled') continue;
    if (!String(s.planName || '').startsWith(PREFIX)) { log(`skip ${s.number}: not on an ${PREFIX} plan`); continue; }
    await api('POST', `${P}/subscriptions/${id}/cancel`, { reason: `${PREFIX} teardown` });
    log(`cancelled ${s.number}`);
  }
  const left = await verifyRemoved(async () => {
    const out = [];
    for (const id of ids) { const s = await api('GET', `${P}/subscriptions/${id}`).catch(() => null); if (s && s.status !== 'Cancelled') out.push(s); }
    return out;
  });
  log(left ? `RESIDUE: ${left} subscription(s) not cancelled` : 'teardown: every overlay subscription is Cancelled');
  if (left) process.exitCode = 1;
}

async function main() {
  assertSafeTarget();
  await auth();
  if (TEARDOWN) { await teardown(); return; }
  const { out, plans } = await resolveFixtures();
  const keys = FIXTURES_ONLY ? [] : (ONLY_LIST || Object.keys(SCENARIOS));
  for (const k of keys) if (!SCENARIOS[k]) throw new Error(`unknown scenario ${k}; known: ${Object.keys(SCENARIOS).join(', ')}`);

  const planByKey = { PCT: plans[PLANS.PCT.name], FIX: plans[PLANS.FIX.name], NONE: plans[PLANS.NONE.name] };
  {
    const prod = await ensureOwnProduct(planProductId(planByKey.PCT));
    planByKey.OWN = await ensureOwnPlan(plans, prod?.id);
    if (prod && !DRY_RUN && !(await waitOffer('USER2', prod.id))) throw new Error(`${OWN_PRODUCT.code} is not buyable with a subscription offer after indexing`);
    if (prod && planByKey.OWN && !DRY_RUN) {
      // max_quantity is READ BACK from the storefront (xAPI product minQuantity/maxQuantity), never echoed from the spec
      const live = (await gql('USER2', 'query($s:String!,$id:String!){ product(storeId:$s, id:$id, currencyCode:"USD", cultureName:"en-US"){ maxQuantity } }', { s: STORE_ID, id: prod.id })).product;
      const plus = maxQuantityPlusOne({ maxQuantity: live?.maxQuantity });
      if (plus == null) throw new Error(`${OWN_PRODUCT.code}: storefront reports no maxQuantity (got ${live?.maxQuantity})`);
      out.SUBS_FX_PLAN_OWN = { id: planByKey.OWN.id, name: planByKey.OWN.name, product_id: prod.id, max_quantity: String(live.maxQuantity), max_quantity_plus_one: String(plus) };
    }
  }
  writeEnvAliasOverride(out); // fixtures first: a failing scenario still leaves them resolvable

  const failed = [];
  const deferred = [];
  for (const k of keys) {
    try {
      const rec = await mint(k, SCENARIOS[k], { planByKey });
      if (!rec) continue;
      if (rec._after) { deferred.push([k, rec]); continue; }
      persist(k, rec);
    } catch (e) { failed.push(`${k}: ${e.message}`); log(`FAILED ${k}: ${e.message}`); }
  }
  deferred.sort((a, b) => a[1]._after.orderedAt - b[1]._after.orderedAt);
  for (const [k, rec] of deferred) {
    try { await orderNowOnce(k, rec); persist(k, rec); } catch (e) { failed.push(`${k}: ${e.message}`); log(`FAILED ${k}: ${e.message}`); }
  }
  function persist(k, rec) {
    {
      const upd = {};
      if (rec._maxPlusOne != null) upd.SUBS_FX_PLAN_PCT = { max_quantity_plus_one: String(rec._maxPlusOne) };
      delete rec._maxPlusOne; delete rec._after;
      if (k === 'SUBS_FX_SUB_CARD_OK') {
        upd.SUBS_FX_CUSTOMER_WITH_CARD = { id: rec.customer_id, card_id: rec.card_id };
        upd.SUBS_FX_DUE_DATE = { skip_plus_3_days: plusDays(rec.next_order_date, 3) };
      }
      const w = SCENARIOS[k].writesTo;
      if (w) upd[w.alias] = Object.fromEntries(Object.entries(w.fields).map(([to, from]) => [to, rec[from]]));
      else upd[k] = rec;
      writeEnvAliasOverride(upd);
    }
  }
  const problems = DRY_RUN ? [] : divergenceProblems(readOverlay());
  for (const p of problems) log(`DIVERGENCE: ${p}`);
  if (failed.length || problems.length) { console.error(`\n${failed.length} scenario(s) failed, ${problems.length} divergence problem(s)`); process.exit(1); }
  log(DRY_RUN ? 'DRY RUN complete.' : `Seed complete — aliases.${TEST_ENV}.json updated.`);
}

main().catch((e) => { console.error('SEED FAILED:', e.message); process.exit(1); });
