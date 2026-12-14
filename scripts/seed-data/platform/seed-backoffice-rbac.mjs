#!/usr/bin/env node
/**
 * scripts/seed-data/platform/seed-backoffice-rbac.mjs
 *
 * Provisions the back-office (Manager) RBAC test accounts the admin/API permission-gate suites
 * need — each a platform user that authenticates but LACKS one boundary permission:
 *
 *   1. RESTRICTED_CMS_ADMIN (CMS-123/124, suite 059): read-only Page Builder, LACKS `builder:update`.
 *   2. CATALOG_LINK_RESTRICTED (VCST-5318): products-only catalog Map/Link linker, LACKS
 *      `catalog:categories:link` (can link products/items, cannot link categories).
 *   ...and one STOREFRONT fixture: AGENT_TEST_IMP_CUSTOMER (IMP-038, suite 082) -- a Customer with a
 *   personal Contact whose only loginOnBehalf source is the global role AGENT-TEST-imp-role.
 *   ...and four STANDING fixtures (no AGENT-TEST- prefix, never swept): ORD_READONLY_USER (ORDA-126,
 *   order:read only), STORE_SCOPED_ADMIN (STORE-076..078, store:read + store:update scoped to its
 *   own dedicated store; owns a second, foreign store as the divergent pair), and the VCST-7107 order
 *   managers ORD_MANAGER_SCOPED_USER (order:update scoped to QA-ORDER-SCOPE-IN; owns both order-scope
 *   stores and ORD_SCOPE_ORDER_IN/_OUT) and ORD_MANAGER_USER (global order:update; owns ORD_MANAGER_ORDER).
 *
 *   TEST_ENV=vcst npm run seed:rbac -- --only ORD_READONLY_USER,STORE_SCOPED_ADMIN,ORD_MANAGER_SCOPED_USER,ORD_MANAGER_USER --verify
 *
 * Idempotent find-or-create per fixture; writes each runtime platform user id + role id to
 * aliases.<env>.json; ships a reverse --teardown (AGENT-TEST only, zero-residue) and a per-fixture
 * --verify live boundary check. Built on seed-common.mjs (single auth context).
 *
 * Single source of truth: ./backoffice-rbac-specs.mjs (side-effect-free).
 *
 *   TEST_ENV=vcst npm run seed:rbac
 *   TEST_ENV=vcst npm run seed:rbac -- --verify      # + live boundary proof (403) per fixture
 *   TEST_ENV=vcst npm run seed:rbac:teardown
 *
 * --verify EXITS NON-ZERO when any boundary cannot be proven (it used to only warn, so an
 * unprovable check still reported success). A probe that cannot reach the data it needs FAILS —
 * it never degrades to a weaker call that would pass for the wrong reason.
 *
 * Flags: --dry-run, --verbose, --teardown, --verify.
 */

import {
  assertSafeTarget, auth, api, log, verbose, DRY_RUN, TEARDOWN, VERBOSE, ONLY,
  BACK_URL, STORE_ID, writeEnvAliasOverride, discoverCatalogProducts,
} from '../../lib/seed-common.mjs';
import {
  RESTRICTED_ROLE, RESTRICTED_ACCOUNT, EXCLUDED_PERMISSION,
  CATALOG_LINK_ROLE, CATALOG_LINK_ACCOUNT, CATALOG_LINK_EXCLUDED_PERMISSION,
  SALESREP_READONLY_ROLE, SALESREP_READONLY_ACCOUNT, SALESREP_READONLY_EXCLUDED_PERMISSION,
  SALESREP_READONLY_EXCLUDED_PERMISSIONS, SALESREP_READONLY_REQUIRED_PERMISSIONS,
  SALESREP_ACCOUNTOPS_ROLE, SALESREP_ACCOUNTOPS_ACCOUNT, SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION,
  SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSIONS, SALESREP_ACCOUNTOPS_REQUIRED_PERMISSIONS,
  assertSalesRepAccountOpsRolePermissions,
  SALESREP_MEMBERONLY_ROLE, SALESREP_MEMBERONLY_ACCOUNT, SALESREP_MEMBERONLY_EXCLUDED_PERMISSION,
  SALESREP_MEMBERONLY_EXCLUDED_PERMISSIONS, SALESREP_MEMBERONLY_REQUIRED_PERMISSIONS,
  assertSalesRepMemberOnlyRolePermissions,
  SALESREP_FULL_ROLE, SALESREP_FULL_ACCOUNT,
  SALESREP_FULL_EXCLUDED_PERMISSIONS, SALESREP_FULL_REQUIRED_PERMISSIONS,
  assertSalesRepFullRolePermissions,
  TASK_READONLY_ROLE, TASK_READONLY_ACCOUNT, TASK_READONLY_EXCLUDED_PERMISSION, TASK_READONLY_REQUIRED_PERMISSIONS,
  TASK_READONLY_EXCLUDED_PERMISSIONS, assertTaskReadOnlyRolePermissions,
  CATALOG_READONLY_ROLE, CATALOG_READONLY_ACCOUNT, CATALOG_READONLY_EXCLUDED_PERMISSIONS,
  assertCatalogReadOnlyRolePermissions, CATALOG_CREATE_ENDPOINT, CATALOG_DELETE_ENDPOINT, CATALOG_BY_ID_ENDPOINT,
  roleBody, accountBody, assertRolePermissions, assertCatalogLinkRolePermissions,
  assertSalesRepReadOnlyRolePermissions,
  RETURN_AGENT_ROLE, RETURN_AGENT_ACCOUNT, RETURN_AGENT_EXCLUDED_PERMISSION,
  RETURN_AGENT_REQUIRED_PERMISSIONS, RETURN_AGENT_EXCLUDED_PERMISSIONS, assertReturnAgentRolePermissions,
  RETURN_AUTHORIZE_ENDPOINT, RETURN_SEARCH_ENDPOINT,
  COPY_ENDPOINT, LISTENTRYLINKS_ENDPOINT, CURRENTUSER_ENDPOINT, LINK_PROBE_VCATALOG_NAME,
  BROWSEFILTERS_READONLY_ROLE, BROWSEFILTERS_READONLY_ACCOUNT, BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION,
  assertBrowseFiltersReadOnlyRolePermissions,
  BROWSEFILTERS_NONE_ROLE, BROWSEFILTERS_NONE_ACCOUNT, BROWSEFILTERS_NONE_EXCLUDED_PERMISSION,
  assertBrowseFiltersNoneRolePermissions,
  BARCODE_SEARCH_ENDPOINT, BARCODE_FIELDS_ENDPOINT, BROWSEFILTERS_EXPECTED_STATUS,
  SHELL_SEARCH_NOREAD_ROLE, SHELL_SEARCH_NOREAD_ACCOUNT, SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSION,
  SHELL_SEARCH_NOREAD_REQUIRED_PERMISSIONS, SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSIONS, assertShellSearchNoReadRolePermissions,
  SHELL_SEARCH_READ_ROLE, SHELL_SEARCH_READ_ACCOUNT, SHELL_SEARCH_READ_EXCLUDED_PERMISSION,
  SHELL_SEARCH_READ_REQUIRED_PERMISSIONS, SHELL_SEARCH_READ_EXCLUDED_PERMISSIONS, assertShellSearchReadRolePermissions,
  SETTINGS_SCHEMA_ENDPOINT, USERS_SEARCH_ENDPOINT, ROLES_SEARCH_ENDPOINT, SHELL_SEARCH_EXPECTED_STATUS,
  IMP_OPERATOR_ROLE, IMP_OPERATOR_ACCOUNT, IMP_OPERATOR_REQUIRED_PERMISSIONS, assertImpOperatorRolePermissions, contactBodyFor,
  resolveRoleScopes,
  ORD_READONLY_ROLE, ORD_READONLY_ACCOUNT, ORD_READONLY_REQUIRED_PERMISSIONS, ORD_READONLY_EXCLUDED_PERMISSIONS,
  ORD_READONLY_EXCLUDED_PERMISSION, assertOrdReadOnlyRolePermissions, ORDER_SEARCH_ENDPOINT, ORDER_PAYMENTS_DELETE_ENDPOINT,
  STORE_SCOPED_ADMIN_ROLE, STORE_SCOPED_ADMIN_ACCOUNT, STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS,
  STORE_SCOPED_ADMIN_EXCLUDED_PERMISSIONS, STORE_SCOPED_ADMIN_EXCLUDED_PERMISSION, storeScopedAdminProblems,
  SCOPED_ADMIN_OWN_STORE, SCOPED_ADMIN_FOREIGN_STORE, buildFixtureStoreBody, STORE_BY_ID_ENDPOINT,
  ORDER_MANAGER_ROLE, ORDER_MANAGER_ACCOUNT, ORDER_MANAGER_SCOPED_ROLE, ORDER_MANAGER_SCOPED_ACCOUNT,
  ORDER_MANAGER_REQUIRED_PERMISSIONS, ORDER_MANAGER_EXCLUDED_PERMISSIONS, orderManagerProblems,
  ORDER_SCOPE_IN_STORE, ORDER_FIXTURE_START_STATUS, ORDER_FIXTURE_PROBE_STATUS, ORDER_FIXTURE_STOREFRONT_STATUS,
  XORDER_VCST7107_RELEASE, XORDER_VCST7107_PR, xorderHasVcst7107,
  buildFixtureOrderBody, changeOrderStatusMutation,
} from './backoffice-rbac-specs.mjs';
import { findOrdersByExactNumber } from '../../lib/seed-common.mjs';
import { putScopedRole, scopedStoresOf, missingScopes, assertScopeAvailable } from '../../lib/role-scopes.mjs';
import { STORE as BARCODE_STORE } from '../catalog/barcode-specs.mjs';
import { passwordFor, accountSet, accountUnset } from '../../lib/user-provision.mjs';

const VERIFY = process.argv.includes('--verify');

// --- reliable lookups (search-first — GET-by-name/id is cache-flaky, per user-provision.mjs) ---
async function findRole(role) {
  const r = await api('POST', '/api/platform/security/roles/search', { keyword: role.role_name, take: 50 }, { expectStatus: [200] });
  return (r?.results || []).find((x) => x.id === role.role_id || x.name === role.role_name) || null;
}
/** GET roles/{name} — the only role read that carries permissions + assignedScopes. */
async function getRoleByName(name) {
  const r = await api('GET', `/api/platform/security/roles/${encodeURIComponent(name)}`, null, { expectStatus: [200, 204, 404] });
  return r?.id ? r : null;
}
async function findUser(email) {
  const s = await api('POST', '/api/platform/security/users/search', { keyword: email, take: 10 }, { expectStatus: [200, 201] });
  return (s?.results || []).find((u) =>
    (u.userName || '').toLowerCase() === email.toLowerCase() ||
    (u.email || '').toLowerCase() === email.toLowerCase()) || null;
}
async function getUserById(id) {
  if (!id) return null;
  const u = await api('GET', `/api/platform/security/users/${encodeURIComponent(id)}`, null, { expectStatus: [200, 404] });
  return u?.id ? u : null;
}

// An account's password: the store's for this env, else one generated and recorded once the account is created with it.
const resolvePassword = (account) => passwordFor(account.passwordVar);

// --- seed (parameterized per fixture) ---
async function ensureRole(role, assertPerms, excluded) {
  assertPerms(); // guard: never PUT a role that violates its boundary (leaks the excluded perm)
  const exists = await findRole(role);
  const body = roleBody(role, { envStoreId: STORE_ID });
  if (role.storeScopes) {
    // VCST-6608: a store-scoped role. PUT drops scopes on create (VCST-7161) — putScopedRole re-PUTs by id
    // and reads the role back by name (the only read carrying permissions), throwing if the scope is missing.
    if (!DRY_RUN) {
      const list = await api('GET', '/api/platform/security/permissions');
      for (const p of Object.keys(role.storeScopes)) assertScopeAvailable(list, p, role.scopeTypes?.[p]);
    }
    const { role: got, puts } = await putScopedRole(api, body, getRoleByName, { dryRun: DRY_RUN });
    log(`${exists ? '↻ update' : '✓ create'} role ${role.role_id} (${role.permissions.join(', ')}) scoped ${JSON.stringify(resolveRoleScopes(role, STORE_ID))}${puts > 1 ? ' (scopes saved by the 2nd PUT — VCST-7161)' : ''} — EXCLUDES ${excluded}`);
    return got.id;
  }
  // PUT is idempotent on the fixed role_id, so it can never create a duplicate and keeps the
  // permission set in sync with the spec on every run.
  await api('PUT', '/api/platform/security/roles', body, { expectStatus: [200, 201, 204] });
  log(`${exists ? '↻ update' : '✓ create'} role ${role.role_id} (${role.permissions.join(', ')}) — EXCLUDES ${excluded}`);
  return role.role_id;
}

// A storefront fixture (account.contact) needs a personal Contact linked through memberId. Reuse the
// one already linked to the account, else the one carrying the account's email, else create it.
async function findContactByEmail(email) {
  const r = await api('POST', '/api/members/search', { keyword: email, memberType: 'Contact', take: 20 }, { expectStatus: [200, 201] });
  return (r?.results || []).find((m) => (m.emails || []).some((e) => (e || '').toLowerCase() === email.toLowerCase())) || null;
}
async function ensureContact(account, linkedMemberId) {
  if (!account.contact) return null;
  if (linkedMemberId) return linkedMemberId;
  const found = await findContactByEmail(account.email);
  if (found?.id) { verbose(`↻ reuse contact ${found.id} (${account.email})`); return found.id; }
  const created = await api('POST', '/api/members', contactBodyFor(account), { expectStatus: [200, 201, 204] });
  if (DRY_RUN) { log(`✓ create contact (dry) ${account.email}`); return `dry-contact-${account.email}`; }
  const id = created?.id || (await findContactByEmail(account.email))?.id;
  if (!id) throw new Error(`created contact for ${account.email} but could not resolve its id`);
  log(`✓ create contact ${id} (${account.email}) — personal, no organization`);
  return id;
}

// --- dedicated stores a fixture owns (account.stores) — created from the env store's catalog/lang/currency ---
async function ensureFixtureStores(account) {
  if (!account.stores?.length) return;
  const source = await api('GET', STORE_BY_ID_ENDPOINT(STORE_ID)); // read only
  for (const store of account.stores) {
    const existing = await api('GET', STORE_BY_ID_ENDPOINT(store.id), null, { expectStatus: [200, 204, 404] });
    if (!existing?.id) {
      await api('POST', '/api/stores', buildFixtureStoreBody(store, source), { expectStatus: [200, 201, 204] });
      log(`✓ create store ${store.id} ("${store.name}") → catalog ${source.catalog} (${source.defaultLanguage} / ${source.defaultCurrency})`);
      continue;
    }
    // Never adopt a store somebody else made under this id.
    if (existing.name !== store.name && existing.url !== store.url) throw new Error(`store ${store.id} exists but is not this fixture ("${existing.name}", ${existing.url}) — refusing to touch it`);
    verbose(`↻ reuse store ${store.id}`);
  }
}

// --- dedicated status-fixture orders (account.orders): find by EXACT number, create, else reset to the start status ---
async function findFixtureOrder(order) {
  const hits = await findOrdersByExactNumber(api, order.number);
  return hits.length ? api('GET', `/api/order/customerOrders/${hits[0].id}`) : null;
}
async function setOrderStatus(full, status) {
  if (full.status === status) return false;
  await api('PUT', '/api/order/customerOrders', { ...full, status }, { expectStatus: [200, 204] });
  return true;
}
// Each order is OWNED by the account that probes it (customerId = its user id): CanAccessOrder lets a
// non-administrator reach only an own or own-organization order. Runs AFTER ensureAccount.
async function ensureFixtureOrders(account, ownerId) {
  if (!account.orders?.length) return {};
  const ids = {};
  for (const order of account.orders) {
    const store = await api('GET', STORE_BY_ID_ENDPOINT(order.store.id), null, { expectStatus: [200, 204, 404] });
    if (!store?.id && !DRY_RUN) throw new Error(`order ${order.number}: store ${order.store.id} does not exist — seed the fixture that owns it first (FIXTURES order)`);
    let full = await findFixtureOrder(order);
    if (full && full.storeId !== order.store.id) throw new Error(`order ${order.number} exists in store ${full.storeId}, not ${order.store.id} — refusing to adopt it`);
    if (!full) {
      if (DRY_RUN) { log(`✓ create order (dry) ${order.number} in ${order.store.id}, owner ${account.email}`); continue; }
      const created = await api('POST', '/api/order/customerOrders', buildFixtureOrderBody(order, { currency: store.defaultCurrency, ownerId, ownerName: account.email }), { expectStatus: [200, 201] });
      full = await api('GET', `/api/order/customerOrders/${created.id}`);
      log(`✓ create order ${order.number} (${full.id}) in ${order.store.id} [${full.status}], owner ${account.email}`);
    } else if (!DRY_RUN && (full.customerId !== ownerId || full.status !== ORDER_FIXTURE_START_STATUS)) {
      await api('PUT', '/api/order/customerOrders', { ...full, customerId: ownerId, customerName: account.email, status: ORDER_FIXTURE_START_STATUS }, { expectStatus: [200, 204] });
      log(`↻ order ${order.number}: owner → ${account.email}, status ${full.status} → ${ORDER_FIXTURE_START_STATUS} (reset)`);
    } else verbose(`↻ reuse order ${order.number} [${full.status}]`);
    ids[order.aliasName] = full.id;
  }
  return ids;
}

async function ensureAccount(account, role, roleId) {
  const email = account.email;
  const password = resolvePassword(account);
  const storeId = account.storeId || STORE_ID;
  const existing = await findUser(email);
  if (existing?.id) {
    // Reconcile: ensure the restricted role is attached and NO administrator flag crept in. A standing
    // fixture holds EXACTLY its one role (another role could grant what the case proves absent).
    if (!DRY_RUN) {
      const full = await getUserById(existing.id) || existing;
      let dirty = false;
      const hasRole = (full.roles || []).some((r) => r.id === roleId || r.name === role.role_name);
      const onlyRole = (full.roles || []).length === 1 && hasRole;
      if (!hasRole || (account.standing && !onlyRole)) { full.roles = [{ id: roleId, name: role.role_name }]; dirty = true; }
      if (account.standing && full.storeId !== storeId) { full.storeId = storeId; dirty = true; }
      if (full.isAdministrator) { full.isAdministrator = false; dirty = true; }
      if (account.contact && !full.memberId) { full.memberId = await ensureContact(account, null); dirty = true; }
      if (dirty) { await api('PUT', '/api/platform/security/users', full, { expectStatus: [200, 204] }); log(`↻ reconciled account ${email} (role + isAdministrator=false)`); }
      else verbose(`↻ reuse account ${email} (${existing.id})`);
    }
    return existing.id;
  }
  const memberId = await ensureContact(account, null);
  const res = await api('POST', '/api/platform/security/users/create', accountBody({ email, password, roleId, roleName: role.role_name, storeId, account, memberId }));
  if (res && res.succeeded === false) throw new Error(`create ${email}: ${JSON.stringify(res.errors)}`);
  if (DRY_RUN) { log(`✓ create account (dry) ${email}`); return `dry-${email}`; }
  const fresh = await findUser(email);
  if (!fresh?.id) throw new Error(`created ${email} but could not resolve its id`);
  log(`✓ create account ${fresh.id} (${email}) — ${account.userType}, isAdministrator=false, role ${role.role_name}`);
  accountSet(email, password);
  return fresh.id;
}

// --- live verification: CMS-124 boundary (restricted token → 403 on copy endpoint) ---
async function verifyCopyForbidden() {
  const { email } = RESTRICTED_ACCOUNT;
  const password = resolvePassword(RESTRICTED_ACCOUNT);
  log('\n  [verify] CMS-124 — restricted token must get 403 on the copy endpoint');
  const tok = await loginToken(email, password);
  if (!tok) return false;
  // Dummy group ids — the [Authorize] gate runs before handler binding, so a permission denial
  // returns 403 regardless of whether the groups exist.
  const path = COPY_ENDPOINT('AGENT-TEST-tgt-nonexistent', 'AGENT-TEST-src-nonexistent');
  const res = await fetch(`${BACK_URL}${path}`, { method: 'POST', headers: { Authorization: `Bearer ${tok}` } });
  if (res.status === 403) { log(`  ✓ copy endpoint → 403 Forbidden (CMS-124 boundary confirmed; lacks ${EXCLUDED_PERMISSION})`); return true; }
  log(`  ✗ copy endpoint → ${res.status} (expected 403). Restricted role may be over-permissioned or the endpoint auth changed.`);
  return false;
}

// --- live verification: VCST-5318 boundary (products-only token → 403 linking a CATEGORY) ---
//
// REAL ids are mandatory here. /api/catalog/listentrylinks short-circuits to 200 when the
// referenced entries do not resolve, BEFORE the permission gate evaluates — so the dummy-id probe
// this used to send could never fail for the right reason (measured 2026-07-31 on vcst-qa: a token
// with ZERO catalog permissions got 200 on a dummy-id category link, 403 on a real one).
//
// So the probe resolves a real category + product, links them into a THROWAWAY virtual catalog
// (never a storefront-bound one), and asserts BOTH sides of the boundary:
//   negative — category link → 403 (lacks catalog:categories:link)
//   positive — product  link → 2xx (holds catalog:products:link)
// The positive control is what stops a role that lost ALL link perms from passing the negative for
// the wrong reason. Cleanup deletes the temp catalog in `finally` (which drops its links with it).

/** First real category in a catalog that has one — prefers our own AGENT-TEST seed catalogs. */
async function resolveProbeEntries() {
  const cats = await api('POST', '/api/catalog/catalogs/search', { take: 500 }, { expectStatus: [200, 201] });
  const all = cats?.results || cats?.items || [];
  const physical = all.filter((c) => c && c.id && !c.isVirtual);
  const candidates = [
    ...physical.filter((c) => /^AGENT-TEST/i.test(c.name || '')),
    ...physical.filter((c) => !/^AGENT-TEST/i.test(c.name || '')),
  ].slice(0, 8);

  for (const cat of candidates) {
    const entries = await api('POST', '/api/catalog/listentries', { catalogId: cat.id, take: 50 }, { expectStatus: [200, 201] }).catch(() => null);
    const category = (entries?.results || entries?.listEntries || []).find((e) => e.type === 'category');
    if (!category) continue;
    // Product is the positive control — optional (a category-only catalog still proves the negative).
    const products = await discoverCatalogProducts(api, 1, { catalogId: cat.id }).catch(() => []);
    verbose(`link probe fixture: catalog "${cat.name}" category "${category.name}" product "${products[0]?.sku || '(none)'}"`);
    return { category, product: products[0] || null, sourceCatalog: cat };
  }
  return null;
}

/**
 * Throwaway virtual catalog to link INTO. Reuses a leftover from a crashed run, else creates.
 * Its languages are inherited from the SOURCE catalog we resolved the probe entries from, so the
 * probe carries no hardcoded locale (a link into a catalog with an incompatible default language
 * would fail for a reason that has nothing to do with the permission boundary).
 */
async function ensureProbeVirtualCatalog(sourceCatalog) {
  const cats = await api('POST', '/api/catalog/catalogs/search', { take: 500 }, { expectStatus: [200, 201] });
  const existing = (cats?.results || cats?.items || []).find((c) => c.name === LINK_PROBE_VCATALOG_NAME);
  if (existing?.id) return existing.id;
  // The search projection may omit languages — read the full source catalog before falling back.
  let src = sourceCatalog;
  if (!src?.languages?.length && src?.id) {
    src = await api('GET', CATALOG_BY_ID_ENDPOINT(src.id), null, { expectStatus: [200, 404] }).catch(() => null) || sourceCatalog;
  }
  const languages = src?.languages?.length
    ? src.languages.map((l) => ({ languageCode: l.languageCode, isDefault: !!l.isDefault }))
    : [{ languageCode: src?.defaultLanguage?.languageCode || process.env.CULTURE_NAME, isDefault: true }];
  const created = await api('POST', '/api/catalog/catalogs', {
    name: LINK_PROBE_VCATALOG_NAME, isVirtual: true, languages,
  }, { expectStatus: [200, 201] });
  return created?.id || null;
}

async function deleteProbeVirtualCatalog(vcatId) {
  if (!vcatId) return;
  // Deleting the catalog drops the links it holds. Path-segment id — `?ids=` returns 405 here.
  await api('DELETE', CATALOG_BY_ID_ENDPOINT(vcatId), null, { expectStatus: [200, 204, 404] })
    .catch((e) => log(`  ⚠ probe cleanup: could not delete ${LINK_PROBE_VCATALOG_NAME} (${String(e.message).slice(0, 100)}) — sweep with --teardown`));
}

async function postLink(tok, vcatId, listEntryId, listEntryType) {
  const res = await fetch(`${BACK_URL}${LISTENTRYLINKS_ENDPOINT}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify([{ listEntryId, listEntryType, catalogId: vcatId }]),
  });
  return res.status;
}

async function verifyCategoryLinkForbidden() {
  const { email } = CATALOG_LINK_ACCOUNT;
  const password = resolvePassword(CATALOG_LINK_ACCOUNT);
  log('\n  [verify] VCST-5318 — products-only token must get 403 linking a CATEGORY (real ids)');
  const tok = await loginToken(email, password);
  if (!tok) return false;

  const fixture = await resolveProbeEntries();
  if (!fixture) {
    // Unreachable source ⇒ FAIL, never a silent pass: a dummy-id fallback would 200 and read green.
    log('  ✗ no real category found on this environment — VCST-5318 boundary UNPROVEN (seed a catalog first)');
    return false;
  }

  let vcatId = null;
  try {
    vcatId = await ensureProbeVirtualCatalog(fixture.sourceCatalog);
    if (!vcatId) { log(`  ✗ could not provision ${LINK_PROBE_VCATALOG_NAME} — boundary UNPROVEN`); return false; }

    const catStatus = await postLink(tok, vcatId, fixture.category.id, 'category');
    const negativeOk = catStatus === 403;
    if (negativeOk) log(`  ✓ create-links (category "${fixture.category.name}") → 403 Forbidden (VCST-5318 boundary confirmed; lacks ${CATALOG_LINK_EXCLUDED_PERMISSION})`);
    else log(`  ✗ create-links (category "${fixture.category.name}") → ${catStatus} (expected 403). Role may be over-permissioned or the endpoint auth changed.`);

    if (!fixture.product) {
      log('  ⚠ positive control SKIPPED — no product resolved in the source catalog (negative side proven alone)');
      return negativeOk;
    }
    const prodStatus = await postLink(tok, vcatId, fixture.product.id, 'product');
    const positiveOk = prodStatus >= 200 && prodStatus < 300;
    if (positiveOk) log(`  ✓ create-links (product ${fixture.product.sku}) → ${prodStatus} (positive control: catalog:products:link still works)`);
    else log(`  ✗ create-links (product ${fixture.product.sku}) → ${prodStatus} (expected 2xx). The role lost catalog:products:link — the 403 above proves nothing.`);

    return negativeOk && positiveOk;
  } finally {
    await deleteProbeVirtualCatalog(vcatId);
  }
}

// --- live verification: SR-ADM-023 boundary (read-only Sales Rep admin) ---
// Read-only proof (no mutating call): the restricted account authenticates, and /currentuser
// reflects customer:read present, the six write perms absent, and isAdministrator=false — so the
// Sales Rep app opens read-only and the gate applies. This is the access side; the "cannot mutate"
// side is guaranteed by the excluded perms being absent (asserted at role upsert + drift-guard).
async function verifySalesRepReadOnlyAccess() {
  const { email } = SALESREP_READONLY_ACCOUNT;
  const password = resolvePassword(SALESREP_READONLY_ACCOUNT);
  log('\n  [verify] SR-ADM-023 — read-only Sales Rep admin: customer:read present, write perms absent');
  const tok = await loginToken(email, password);
  if (!tok) return false;
  const res = await fetch(`${BACK_URL}${CURRENTUSER_ENDPOINT}`, { headers: { Authorization: `Bearer ${tok}` } });
  if (!res.ok) { log(`  ✗ /currentuser → ${res.status} (expected 200). Cannot confirm effective perms — boundary UNPROVEN.`); return false; }
  const me = await res.json();
  const perms = new Set(me?.permissions || []);
  const hasRead = SALESREP_READONLY_REQUIRED_PERMISSIONS.every((p) => perms.has(p));
  const leaked = SALESREP_READONLY_EXCLUDED_PERMISSIONS.filter((p) => perms.has(p));
  const isAdmin = me?.isAdministrator === true;
  if (hasRead && leaked.length === 0 && !isAdmin) {
    log(`  ✓ currentuser: customer:read present, no write perms, isAdministrator=false (SR-ADM-023 read-only boundary confirmed)`);
    return true;
  }
  log(`  ✗ currentuser boundary mismatch — read:${hasRead} leakedWrites:[${leaked.join(', ')}] isAdministrator:${isAdmin}`);
  return false;
}

// --- live verification: PLAT-079 boundary (read-only catalog token → 403 on CREATE and DELETE) ---
async function verifyCatalogReadOnlyForbidden() {
  const { email } = CATALOG_READONLY_ACCOUNT;
  const password = resolvePassword(CATALOG_READONLY_ACCOUNT);
  log('\n  [verify] PLAT-079 — catalog:read-only token must get 403 on BOTH create and delete');
  const tok = await loginToken(email, password);
  if (!tok) return false;

  const createRes = await fetch(`${BACK_URL}${CATALOG_CREATE_ENDPOINT}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'AGENT-TEST-verify-readonly-nonexistent', languages: [{ languageCode: 'en-US', isDefault: true }] }),
  });
  const createOk = createRes.status === 403;
  if (createOk) log(`  ✓ create catalog → 403 Forbidden (PLAT-079 boundary confirmed; lacks catalog:create)`);
  else log(`  ✗ create catalog → ${createRes.status} (expected 403). Role may be over-permissioned.`);

  // The [Authorize] gate runs before handler binding, so a nonexistent catalog id still 403s.
  const deleteRes = await fetch(`${BACK_URL}${CATALOG_DELETE_ENDPOINT('AGENT-TEST-cat-nonexistent')}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${tok}` },
  });
  const deleteOk = deleteRes.status === 403;
  if (deleteOk) log(`  ✓ delete catalog → 403 Forbidden (PLAT-079 boundary confirmed; lacks catalog:delete)`);
  else log(`  ✗ delete catalog → ${deleteRes.status} (expected 403). Role may be over-permissioned.`);

  return createOk && deleteOk;
}

// --- generic effective-permission proof (read-only, no mutating call) ---------------------------
// Auth-sanity for a Sales Rep matrix fixture: password grant 200, then /currentuser reflects EXACTLY
// the intended include-set present, none of the exclude-set, and isAdministrator=false. This proves
// the grant landed correctly and the gate applies; the endpoint-level 403/200 behaviour is verified
// live by qa-backend-expert against the controller matrix.
async function verifyEffectivePermissions(account, required, excluded, label) {
  const { email } = account;
  const password = resolvePassword(account);
  log(`\n  [verify] ${label} — currentuser must reflect the exact include/exclude set, isAdministrator=false`);
  const tok = await loginToken(email, password);
  if (!tok) return false;
  const res = await fetch(`${BACK_URL}${CURRENTUSER_ENDPOINT}`, { headers: { Authorization: `Bearer ${tok}` } });
  if (!res.ok) { log(`  ✗ /currentuser → ${res.status} (expected 200). Cannot confirm effective perms — boundary UNPROVEN.`); return false; }
  const me = await res.json();
  const perms = new Set(me?.permissions || []);
  const missing = required.filter((p) => !perms.has(p));
  const leaked = excluded.filter((p) => perms.has(p));
  const isAdmin = me?.isAdministrator === true;
  if (missing.length === 0 && leaked.length === 0 && !isAdmin) {
    log(`  ✓ currentuser: include-set [${required.join(', ')}] present, exclude-set absent, isAdministrator=false (${label} boundary confirmed)`);
    return true;
  }
  log(`  ✗ currentuser boundary mismatch — missing:[${missing.join(', ')}] leaked:[${leaked.join(', ')}] isAdministrator:${isAdmin}`);
  return false;
}

const verifyAccountOps = () => verifyEffectivePermissions(
  SALESREP_ACCOUNTOPS_ACCOUNT, SALESREP_ACCOUNTOPS_REQUIRED_PERMISSIONS, SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSIONS,
  'SalesRep ACCOUNT-OPS (platform:security:update, no customer:update)');
const verifyTaskReadOnly = () => verifyEffectivePermissions(
  TASK_READONLY_ACCOUNT, TASK_READONLY_REQUIRED_PERMISSIONS, TASK_READONLY_EXCLUDED_PERMISSIONS,
  'Task Management READ-ONLY (task:access + task:read, no task:create)');
const verifyMemberOnly = () => verifyEffectivePermissions(
  SALESREP_MEMBERONLY_ACCOUNT, SALESREP_MEMBERONLY_REQUIRED_PERMISSIONS, SALESREP_MEMBERONLY_EXCLUDED_PERMISSIONS,
  'SalesRep MEMBER-ONLY (customer:update, no platform:security:update)');
const verifyFull = () => verifyEffectivePermissions(
  SALESREP_FULL_ACCOUNT, SALESREP_FULL_REQUIRED_PERMISSIONS, SALESREP_FULL_EXCLUDED_PERMISSIONS,
  'SalesRep FULL positive control (full CRUD + account-ops, isAdministrator=false)');

// --- live verification: VCST-2945 barcode-search RBAC (GET / GET fields / PUT per account) ---
//
// Probes ONLY the dedicated AGENT-TEST barcode store (seeded by `npm run seed:barcode`), never
// STORE_ID: a PUT that unexpectedly succeeded would otherwise rewrite the shared storefront's scan
// configuration. The PUT body is the store's CURRENT settings read with the admin token, so even an
// over-permissioned account that got through would write a no-op. A store that does not exist makes
// the probe UNPROVEN (GET returns defaults for an unknown store and PUT 404s, so neither decides).
async function verifyBrowseFilters(account) {
  const expected = BROWSEFILTERS_EXPECTED_STATUS[account.aliasName];
  log(`\n  [verify] VCST-2945 — ${account.aliasName}: barcode-search GET ${expected.get} / fields ${expected.fields} / PUT ${expected.put} on ${BARCODE_STORE.id}`);
  const store = await api('GET', `/api/stores/${encodeURIComponent(BARCODE_STORE.id)}`, null, { expectStatus: [200, 404] }).catch(() => null);
  if (!store?.id) { log(`  ✗ ${BARCODE_STORE.id} does not exist — run \`npm run seed:barcode\` first; boundary UNPROVEN`); return false; }
  const current = await api('GET', BARCODE_SEARCH_ENDPOINT(BARCODE_STORE.id));
  const tok = await loginToken(account.email, resolvePassword(account));
  if (!tok) return false;
  const auth = { Authorization: `Bearer ${tok}` };
  const got = {
    get: (await fetch(`${BACK_URL}${BARCODE_SEARCH_ENDPOINT(BARCODE_STORE.id)}`, { headers: auth })).status,
    fields: (await fetch(`${BACK_URL}${BARCODE_FIELDS_ENDPOINT(BARCODE_STORE.id)}`, { headers: auth })).status,
    put: (await fetch(`${BACK_URL}${BARCODE_SEARCH_ENDPOINT(BARCODE_STORE.id)}`, {
      method: 'PUT', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ scannerEnabled: current?.scannerEnabled ?? true, fields: current?.fields ?? [] }),
    })).status,
  };
  const ok = Object.keys(expected).every((k) => got[k] === expected[k]);
  log(`  ${ok ? '✓' : '✗'} GET ${got.get} · GET fields ${got.fields} · PUT ${got.put} (expected ${expected.get} / ${expected.fields} / ${expected.put})`);
  return ok;
}

// --- VCST-5883: the return agent reads returns but the decision endpoint refuses it --------------
// Three proofs. (1) /currentuser carries return:access/read/update and NOT return:authorize,
// isAdministrator=false. (2) POST /api/return/search → 200 — the account is a working agent, so a
// later 403 is about the DECISION, not about reaching the module at all. (3) POST authorize on a
// DUMMY id → 403. A dummy id is deliberate: a real Requested return would be DECIDED if the gate were
// broken, destroying a fixture. The dummy-id caveat the catalog probe paid for (a handler that
// short-circuits before the gate) is handled by the verdict: only 403 counts as proof; a 404/400
// means the handler ran first and the boundary is UNPROVEN, never "fine".
async function verifyReturnAgentNoAuthorize() {
  const ok1 = await verifyEffectivePermissions(RETURN_AGENT_ACCOUNT, RETURN_AGENT_REQUIRED_PERMISSIONS, RETURN_AGENT_EXCLUDED_PERMISSIONS,
    'Return agent (return:read+update, NO return:authorize)');
  const tok = await loginToken(RETURN_AGENT_ACCOUNT.email, resolvePassword(RETURN_AGENT_ACCOUNT));
  if (!tok) return false;
  const h = { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' };
  const s = await fetch(`${BACK_URL}${RETURN_SEARCH_ENDPOINT}`, { method: 'POST', headers: h, body: JSON.stringify({ take: 1 }) });
  log(`  ${s.status === 200 ? '✓' : '✗'} POST ${RETURN_SEARCH_ENDPOINT} → ${s.status} (expected 200 — the agent can read returns)`);
  const dummy = 'AGENT-TEST-nonexistent-return';
  const a = await fetch(`${BACK_URL}${RETURN_AUTHORIZE_ENDPOINT(dummy)}`, { method: 'POST', headers: h, body: JSON.stringify({ returnId: dummy, items: [] }) });
  log(`  ${a.status === 403 ? '✓' : '✗'} POST ${RETURN_AUTHORIZE_ENDPOINT('<dummy>')} → ${a.status} (expected 403 — lacks ${RETURN_AGENT_EXCLUDED_PERMISSION})${a.status === 403 ? '' : ' — boundary UNPROVEN'}`);
  return ok1 && s.status === 200 && a.status === 403;
}

// --- VCST-6260: shell global search provider data calls — 403 without the read perms, 200 with ---
// Read-only probes (GET schema + two searches with take:1). /currentuser proves the exact grant first;
// the per-endpoint statuses are what make the pair DISCRIMINATING — if NOREAD got 200 the providers
// would leak, if READ got 403 the control proves nothing.
async function verifyShellSearch(account, required, excluded) {
  const expected = SHELL_SEARCH_EXPECTED_STATUS[account.aliasName];
  const ok1 = await verifyEffectivePermissions(account, required, excluded, `${account.aliasName} (VCST-6260 shell search)`);
  const tok = await loginToken(account.email, resolvePassword(account));
  if (!tok) return false;
  const h = { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' };
  const got = {
    settingsSchema: (await fetch(`${BACK_URL}${SETTINGS_SCHEMA_ENDPOINT}`, { headers: h })).status,
    usersSearch: (await fetch(`${BACK_URL}${USERS_SEARCH_ENDPOINT}`, { method: 'POST', headers: h, body: JSON.stringify({ take: 1 }) })).status,
    rolesSearch: (await fetch(`${BACK_URL}${ROLES_SEARCH_ENDPOINT}`, { method: 'POST', headers: h, body: JSON.stringify({ take: 1 }) })).status,
  };
  const ok2 = Object.keys(expected).every((k) => got[k] === expected[k]);
  log(`  ${ok2 ? '✓' : '✗'} schema ${got.settingsSchema} · users/search ${got.usersSearch} · roles/search ${got.rolesSearch} (expected ${expected.settingsSchema} / ${expected.usersSearch} / ${expected.rolesSearch})`);
  return ok1 && ok2;
}

// IMP-038: the operator signs in on the STOREFRONT (bare password grant + storeId — some stands 401
// a correct password when client_id/scope are sent) and its token carries loginOnBehalf from the
// one global role, with isAdministrator=false.
async function verifyImpOperator() {
  const { email } = IMP_OPERATOR_ACCOUNT;
  log(`\n  [verify] IMP-038 — ${email}: storefront sign-in (storeId ${STORE_ID}) + loginOnBehalf from ${IMP_OPERATOR_ROLE.role_name} only`);
  const res = await fetch(`${BACK_URL}/connect/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', username: email, password: resolvePassword(IMP_OPERATOR_ACCOUNT), storeId: STORE_ID }),
  });
  if (!res.ok) { log(`  ✗ storefront /connect/token → ${res.status} (expected 200)`); return false; }
  log('  ✓ storefront /connect/token 200');
  const tok = (await res.json()).access_token;
  const me = await (await fetch(`${BACK_URL}${CURRENTUSER_ENDPOINT}`, { headers: { Authorization: `Bearer ${tok}` } })).json().catch(() => null);
  const perms = new Set(me?.permissions || []);
  // currentuser carries no roles[] — read the assignment from the admin users SEARCH (GET-by-id is cache-flaky).
  const roles = ((await findUser(email))?.roles || []).map((r) => r.name || r.id);
  const missing = IMP_OPERATOR_REQUIRED_PERMISSIONS.filter((p) => !perms.has(p));
  const onlyRole = roles.length === 1 && roles[0] === IMP_OPERATOR_ROLE.role_name;
  // VCST-6608: the role's loginOnBehalf must read back scoped to STORE_ID — an unscoped grant is refused 403.
  const roleRead = await getRoleByName(IMP_OPERATOR_ROLE.role_name);
  const scopeGaps = roleRead ? missingScopes(roleRead, resolveRoleScopes(IMP_OPERATOR_ROLE, STORE_ID)) : ['role not found'];
  log(`  ${scopeGaps.length ? '✗' : '✓'} role ${IMP_OPERATOR_ROLE.role_name}: loginOnBehalf scoped to [${roleRead ? scopedStoresOf(roleRead, 'platform:security:loginOnBehalf').join(', ') : ''}]${scopeGaps.length ? ` — ${scopeGaps.join('; ')}` : ''}`);
  if (scopeGaps.length) return false;
  if (!missing.length && me?.isAdministrator === false && onlyRole) {
    log(`  ✓ currentuser: ${IMP_OPERATOR_REQUIRED_PERMISSIONS.join(', ')} present, roles [${roles.join(', ')}], isAdministrator=false`);
    return true;
  }
  log(`  ✗ currentuser mismatch — missing:[${missing.join(', ')}] roles:[${roles.join(', ')}] isAdministrator:${me?.isAdministrator}`);
  return false;
}

/** Read a role back by NAME (the only read carrying permissions + scopes) and the user's role assignment. */
async function readBack(role, account) {
  const live = await getRoleByName(role.role_name);
  const perms = (live?.permissions || []).map((p) => p.name || p.id).sort();
  const user = await findUser(account.email);
  const full = user?.id ? (await getUserById(user.id)) || user : null;
  const roles = (full?.roles || []).map((r) => r.name || r.id);
  return { live, perms, roles, full };
}

// --- VCST-7115 ORDA-126: the order reader is provably delete-free ---------------------------------
// (1) the role READ BACK holds exactly [order:read] — no other permission, no scope; (2) the user holds
// exactly that one role, isAdministrator=false; (3) /currentuser: order:read present, every order/payment
// write absent; (4) order search 200 (a working reader, so a later 403 is about the write); (5) DELETE
// api/order/payments?ids=<dummy> → 403. A dummy id is deliberate: a broken gate deletes nothing. Only 403
// counts — a 2xx/404 means the handler ran before (or without) the gate, and the boundary is UNPROVEN.
async function verifyOrderReader() {
  const role = ORD_READONLY_ROLE; const account = ORD_READONLY_ACCOUNT;
  log(`\n  [verify] ORDA-126 — ${account.aliasName}: role read back, delete-free, payments DELETE → 403`);
  const { live, perms, roles, full } = await readBack(role, account);
  const exact = perms.join(',') === [...role.permissions].sort().join(',');
  const scoped = (live?.permissions || []).filter((p) => (p.assignedScopes || []).length).map((p) => p.name);
  log(`  ${exact && !scoped.length ? '✓' : '✗'} role "${role.role_name}" read back: permissions [${perms.join(', ')}], scoped [${scoped.join(', ')}]`);
  const oneRole = roles.length === 1 && roles[0] === role.role_name && full?.isAdministrator === false;
  log(`  ${oneRole ? '✓' : '✗'} user ${account.email}: roles [${roles.join(', ')}], isAdministrator=${full?.isAdministrator}`);
  const tok = await loginToken(account.email, resolvePassword(account));
  if (!tok) return false;
  // One sign-in first: a refused password grant stops here — never a second attempt (five lock the account).
  const eff = await verifyEffectivePermissions(account, ORD_READONLY_REQUIRED_PERMISSIONS, ORD_READONLY_EXCLUDED_PERMISSIONS, 'order reader (order:read only)');
  const h = { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' };
  const s = await fetch(`${BACK_URL}${ORDER_SEARCH_ENDPOINT}`, { method: 'POST', headers: h, body: JSON.stringify({ take: 1 }) });
  log(`  ${s.status === 200 ? '✓' : '✗'} POST ${ORDER_SEARCH_ENDPOINT} → ${s.status} (expected 200 — the reader reads orders)`);
  const d = await fetch(`${BACK_URL}${ORDER_PAYMENTS_DELETE_ENDPOINT('qa-nonexistent-payment')}`, { method: 'DELETE', headers: h });
  log(`  ${d.status === 403 ? '✓' : '✗'} DELETE /api/order/payments?ids=<dummy> → ${d.status} (expected 403 — lacks ${ORD_READONLY_EXCLUDED_PERMISSION})${d.status === 403 ? '' : ' — boundary UNPROVEN'}`);
  return exact && !scoped.length && oneRole && eff && s.status === 200 && d.status === 403;
}

// --- VCST-7106 STORE-076..078: the store admin is scoped to ONE store ----------------------------
// (1) the role READ BACK scopes store:read AND store:update to exactly [own] and holds nothing else;
// (2) the user holds exactly that role, storeId = own, isAdministrator=false; (3) probes that change
// nothing: GET own 200 / GET foreign 403, and a PATCH that replaces `name` with its CURRENT value (a
// no-op even if a gate were broken) — own 2xx, foreign 403.
async function verifyStoreScopedAdmin() {
  const role = STORE_SCOPED_ADMIN_ROLE; const account = STORE_SCOPED_ADMIN_ACCOUNT;
  const own = SCOPED_ADMIN_OWN_STORE.id; const foreign = SCOPED_ADMIN_FOREIGN_STORE.id;
  log(`\n  [verify] STORE-076..078 — ${account.aliasName}: store:read + store:update scoped to ${own} only`);
  const problems = storeScopedAdminProblems();
  if (problems.length) { log(`  ✗ spec: ${problems.join('; ')}`); return false; }
  const { live, perms, roles, full } = await readBack(role, account);
  const exact = perms.join(',') === [...role.permissions].sort().join(',');
  const gaps = live ? missingScopes(live, resolveRoleScopes(role, STORE_ID)) : ['role not found'];
  const scopeOf = (p) => (live ? scopedStoresOf(live, p) : []);
  const onlyOwn = role.permissions.every((p) => { const s = scopeOf(p); return s.length === 1 && s[0].toLowerCase() === own.toLowerCase(); });
  log(`  ${exact && onlyOwn && !gaps.length ? '✓' : '✗'} role "${role.role_name}" read back: permissions [${perms.join(', ')}]; ${role.permissions.map((p) => `${p} → [${scopeOf(p).join(', ')}]`).join('; ')}${gaps.length ? ` — ${gaps.join('; ')}` : ''}`);
  const userOk = roles.length === 1 && roles[0] === role.role_name && full?.isAdministrator === false && full?.storeId === own;
  log(`  ${userOk ? '✓' : '✗'} user ${account.email}: roles [${roles.join(', ')}], storeId ${full?.storeId}, isAdministrator=${full?.isAdministrator}`);
  const tok = await loginToken(account.email, resolvePassword(account));
  if (!tok) return false;
  // One sign-in first: a refused password grant stops here — never a second attempt (five lock the account).
  const eff = await verifyEffectivePermissions(account, STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS, STORE_SCOPED_ADMIN_EXCLUDED_PERMISSIONS, 'store-scoped admin');
  const h = { Authorization: `Bearer ${tok}` };
  const names = {};
  for (const id of [own, foreign]) names[id] = (await api('GET', STORE_BY_ID_ENDPOINT(id), null, { expectStatus: [200, 404] }))?.name;
  if (!names[own] || !names[foreign]) { log(`  ✗ a fixture store is missing (${own}: ${names[own] ?? '—'}, ${foreign}: ${names[foreign] ?? '—'}) — UNPROVEN`); return false; }
  const patch = (id) => fetch(`${BACK_URL}${STORE_BY_ID_ENDPOINT(id)}`, {
    method: 'PATCH', headers: { ...h, 'Content-Type': 'application/json-patch+json' },
    body: JSON.stringify([{ op: 'replace', path: '/name', value: names[id] }]),
  }).then((r) => r.status);
  const got = {
    getOwn: (await fetch(`${BACK_URL}${STORE_BY_ID_ENDPOINT(own)}`, { headers: h })).status,
    getForeign: (await fetch(`${BACK_URL}${STORE_BY_ID_ENDPOINT(foreign)}`, { headers: h })).status,
    patchOwn: await patch(own),
    patchForeign: await patch(foreign),
  };
  const probesOk = got.getOwn === 200 && got.getForeign === 403 && got.patchOwn >= 200 && got.patchOwn < 300 && got.patchForeign === 403;
  log(`  ${probesOk ? '✓' : '✗'} GET own ${got.getOwn} · GET foreign ${got.getForeign} · PATCH own (no-op) ${got.patchOwn} · PATCH foreign (no-op) ${got.patchForeign} (expected 200 / 403 / 2xx / 403)`);
  for (const id of [own, foreign]) {
    const after = (await api('GET', STORE_BY_ID_ENDPOINT(id)))?.name;
    if (after !== names[id]) { log(`  ✗ store ${id} name changed by the probe ("${names[id]}" → "${after}")`); return false; }
  }
  return exact && onlyOwn && !gaps.length && userOk && eff && probesOk;
}

// --- VCST-7107: order managers and xAPI changeOrderStatus ------------------------------------------
// The storefront xAPI token is minted the way the GraphQL runner mints it for a role with no email_env
// (scripts/lib/graphql-auth.ts acquireToken): password grant, scope offline_access, storeId = {{STORE_ID}}.
// It is requested ONCE; a refusal stops the proof (never a second attempt).
async function xapiToken(email, password) {
  const res = await fetch(`${BACK_URL}/connect/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', username: email, password, scope: 'offline_access', storeId: STORE_ID }),
  });
  if (!res.ok) { log(`  ✗ xAPI token (password grant + storeId ${STORE_ID}) REFUSED ${res.status} for ${email} — not retried`); return null; }
  log(`  ✓ xAPI token (password grant + storeId ${STORE_ID}) 200 for ${email}`);
  return (await res.json()).access_token;
}
async function changeStatus(tok, orderId, status) {
  const r = await fetch(`${BACK_URL}/graphql`, {
    method: 'POST', headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: changeOrderStatusMutation(orderId, status) }),
  });
  const j = await r.json().catch(() => ({}));
  const err = (j.errors || []).map((e) => e.extensions?.code || e.message).join('; ');
  return { http: r.status, ok: j?.data?.changeOrderStatus === true && !err, err };
}
/** One status change with `tok`, read back through admin REST, then restore the start status. */
async function tryStatus(tok, order, id, status) {
  const res = await changeStatus(tok, id, status);
  const after = await api('GET', `/api/order/customerOrders/${id}`);
  const observed = res.ok && after.status === status ? 'changed'
    : !res.ok && after.status === ORDER_FIXTURE_START_STATUS ? 'refused' : `inconsistent (result ${res.ok}, status ${after.status})`;
  if (await setOrderStatus(after, ORDER_FIXTURE_START_STATUS)) verbose(`  ↻ ${order.number} restored to ${ORDER_FIXTURE_START_STATUS}`);
  return { ...res, observed, status: after.status };
}
/** The deployed vc-module-x-order version, and whether it carries VCST-7107 (true / false / null = unknown). */
async function deployedXOrder() {
  const mods = await api('GET', '/api/platform/modules', null, { expectStatus: [200] });
  const version = (Array.isArray(mods) ? mods : mods?.results || []).find((m) => m.id === 'VirtoCommerce.XOrder')?.version;
  return { version, has7107: xorderHasVcst7107(version) };
}
/**
 * Probe each order the account owns: New -> Processing (expect per order on a stock VCST-7107 build), plus the
 * storefront control New -> Cancelled where the order asks for it. On a build without VCST-7107 the observations
 * are logged but nothing is PROVEN (the pre-7107 handler lets an owner set any status).
 */
async function probeOrders(tok, account, xorder) {
  let good = true;
  for (const order of account.orders || []) {
    const before = await findFixtureOrder(order);
    if (!before?.id) { log(`  ✗ fixture order ${order.number} missing — UNPROVEN`); good = false; continue; }
    if (before.status !== ORDER_FIXTURE_START_STATUS) await setOrderStatus(before, ORDER_FIXTURE_START_STATUS);
    const p = await tryStatus(tok, order, before.id, ORDER_FIXTURE_PROBE_STATUS);
    let ok = p.observed === order.expect;
    log(`  ${xorder.has7107 !== true ? '·' : ok ? '✓' : '✗'} changeOrderStatus ${order.number} (${order.store.id}) ${ORDER_FIXTURE_START_STATUS} → ${ORDER_FIXTURE_PROBE_STATUS}: HTTP ${p.http}, ${p.ok ? 'true' : `refused [${p.err || 'false'}]`}, status ${p.status} → ${p.observed} (expected ${order.expect})`);
    if (order.storefrontControl) {
      const c = await tryStatus(tok, order, before.id, ORDER_FIXTURE_STOREFRONT_STATUS);
      const cOk = c.observed === 'changed';
      log(`  ${xorder.has7107 !== true ? '·' : cOk ? '✓' : '✗'} control: ${order.number} ${ORDER_FIXTURE_START_STATUS} → ${ORDER_FIXTURE_STOREFRONT_STATUS} (storefront transition): ${c.ok ? 'true' : `refused [${c.err || 'false'}]`} → ${c.observed} (expected changed — the order is reachable)`);
      ok = ok && cOk;
    }
    good = good && ok;
  }
  if (xorder.has7107 !== true) {
    log(`  ✗ UNPROVEN — deployed VirtoCommerce.XOrder ${xorder.version || '(not found)'} ${xorder.has7107 === false ? 'lacks' : 'may lack'} VCST-7107 (release ${XORDER_VCST7107_RELEASE} / PR #${XORDER_VCST7107_PR}); the observations above are not a verdict on the fixture`);
    return false;
  }
  return good;
}
async function verifyOrderManager(role, account, label) {
  log(`\n  [verify] VCST-7107 — ${account.aliasName}: ${label}`);
  const p = orderManagerProblems();
  if (p.length) { log(`  ✗ spec: ${p.join('; ')}`); return false; }
  const { live, perms, roles, full } = await readBack(role, account);
  const exact = perms.join(',') === [...role.permissions].sort().join(',');
  const upd = live ? scopedStoresOf(live, 'order:update') : [];
  const rd = live ? scopedStoresOf(live, 'order:read') : [];
  const updType = (live?.permissions || []).find((x) => x.name === 'order:update')?.assignedScopes?.map((s) => s.type) || [];
  const wantUpd = (role.storeScopes?.['order:update'] || []);
  const scopeOk = rd.length === 0 && upd.join() === wantUpd.join() && (wantUpd.length ? updType.join() === 'OrderSelectedStoreScope' : true);
  log(`  ${exact && scopeOk ? '✓' : '✗'} role "${role.role_name}" read back: permissions [${perms.join(', ')}]; order:read scoped [${rd.join(', ')}]; order:update scoped [${upd.join(', ')}] ${updType.length ? `(${updType.join(', ')})` : ''}`);
  const oneRole = roles.length === 1 && roles[0] === role.role_name && full?.isAdministrator === false;
  log(`  ${oneRole ? '✓' : '✗'} user ${account.email}: roles [${roles.join(', ')}], isAdministrator=${full?.isAdministrator}`);
  const tok = await loginToken(account.email, resolvePassword(account));
  if (!tok) return false;
  const eff = await verifyEffectivePermissions(account, ORDER_MANAGER_REQUIRED_PERMISSIONS, ORDER_MANAGER_EXCLUDED_PERMISSIONS, `${account.aliasName} (order:read + order:update)`);
  const owned = [];
  for (const o of account.orders || []) owned.push((await findFixtureOrder(o))?.customerId === full?.id);
  const ownOk = owned.length > 0 && owned.every(Boolean);
  log(`  ${ownOk ? '✓' : '✗'} ${account.aliasName} owns its fixture orders ${(account.orders || []).map((o) => o.number).join(', ')} (CanAccessOrder reaches an own order only)`);
  const xtok = await xapiToken(account.email, resolvePassword(account));
  if (!xtok) return false;
  const probes = await probeOrders(xtok, account, await deployedXOrder());
  return exact && scopeOk && oneRole && eff && ownOk && probes;
}

async function loginToken(email, password) {
  try {
    const res = await fetch(`${BACK_URL}/connect/token`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'password', username: email, password, scope: 'offline_access' }),
    });
    if (!res.ok) { log(`  ✗ restricted login FAILED (${res.status}) for ${email}`); return null; }
    log(`  ✓ restricted account authenticates (${email}, /connect/token 200)`);
    return (await res.json()).access_token;
  } catch (e) { log(`  ✗ restricted login error: ${String(e.message).slice(0, 120)}`); return null; }
}

// --- teardown (reverse; AGENT-TEST only; zero-residue) ---
async function teardownFixture(role, account) {
  const email = account.email;
  const user = await findUser(email);
  if (user?.id) {
    await api('DELETE', `/api/platform/security/users?names=${encodeURIComponent(email)}`, null, { expectStatus: [200, 204, 404] });
    log(`✗ deleted account ${email}`);
  } else verbose(`account ${email} already gone`);
  accountUnset(email);

  // Storefront fixtures own a personal Contact: delete the linked one, or the one carrying the email.
  if (account.contact) {
    const contactId = user?.memberId || (await findContactByEmail(email))?.id;
    if (contactId) {
      await api('DELETE', `/api/members?ids=${encodeURIComponent(contactId)}`, null, { expectStatus: [200, 204, 404] });
      log(`✗ deleted contact ${email}`);
    } else verbose(`contact ${email} already gone`);
  }

  const found = await findRole(role);
  if (found?.id) {
    // Role delete accepts the repeated ids= query form; tolerate either 200/204/404.
    await api('DELETE', `/api/platform/security/roles?ids=${encodeURIComponent(found.id)}`, null, { expectStatus: [200, 204, 404] });
    log(`✗ deleted role ${role.role_name}`);
  } else verbose(`role ${role.role_name} already gone`);

  // Dedicated fixture orders, then their stores. An order is deleted only when it sits in this fixture's store.
  for (const order of [...(account.orders || [])].reverse()) {
    for (const h of await findOrdersByExactNumber(api, order.number, { withPrototypes: true })) {
      const full = await api('GET', `/api/order/customerOrders/${h.id}`, null, { expectStatus: [200, 404] });
      if (full?.storeId !== order.store.id) { log(`⚠ order ${order.number} (${h.id}) is in ${full?.storeId}, not this fixture's store — left alone`); process.exitCode = 1; continue; }
      await api('DELETE', `/api/order/customerOrders?ids=${encodeURIComponent(h.id)}`, null, { expectStatus: [200, 204, 404] });
      log(`✗ deleted order ${order.number}`);
    }
  }
  if (!DRY_RUN && account.orders?.length) writeEnvAliasOverride(Object.fromEntries(account.orders.map((o) => [o.aliasName, { id: '' }])));

  // Dedicated fixture stores go last (the role scoped to them is already gone). Only a store that is
  // still this fixture (name or url match) is deleted.
  for (const store of [...(account.stores || [])].reverse()) {
    const live = await api('GET', STORE_BY_ID_ENDPOINT(store.id), null, { expectStatus: [200, 204, 404] });
    if (!live?.id) { verbose(`store ${store.id} already gone`); continue; }
    if (live.name !== store.name && live.url !== store.url) { log(`⚠ store ${store.id} is not this fixture ("${live.name}") — left alone`); process.exitCode = 1; continue; }
    // Another fixture's order may still sit here (ORD_MANAGER_ORDER): never orphan it.
    const inStore = await api('POST', ORDER_SEARCH_ENDPOINT, { storeIds: [store.id], take: 1, withPrototypes: true }, { expectStatus: [200] });
    if (DRY_RUN ? false : (inStore?.totalCount ?? 0) > 0) { log(`⚠ store ${store.id} still holds ${inStore.totalCount} order(s) — left alone (tear down ORD_MANAGER_USER first)`); process.exitCode = 1; continue; }
    await api('DELETE', `/api/stores?ids=${encodeURIComponent(store.id)}`, null, { expectStatus: [200, 204, 404] });
    log(`✗ deleted store ${store.id}`);
  }

  if (!DRY_RUN) {
    const acctLeft = await findUser(email);
    const roleLeft = await findRole(role);
    const contactLeft = account.contact ? await findContactByEmail(email) : null;
    const storesLeft = [];
    for (const s of account.stores || []) if ((await api('GET', STORE_BY_ID_ENDPOINT(s.id), null, { expectStatus: [200, 204, 404] }))?.id) storesLeft.push(s.id);
    for (const o of account.orders || []) if ((await findOrdersByExactNumber(api, o.number, { withPrototypes: true })).length) storesLeft.push(`order ${o.number}`);
    if (acctLeft?.id || roleLeft?.id || contactLeft?.id || storesLeft.length) {
      log(`⚠ residue: ${acctLeft ? 'account ' : ''}${contactLeft ? 'contact ' : ''}${roleLeft ? 'role ' : ''}${storesLeft.length ? `stores ${storesLeft.join(', ')}` : ''} still present for ${role.role_name}`);
      process.exitCode = 1;
    } else log(`✓ teardown zero-residue for ${role.role_name} (account${account.contact ? ' + contact' : ''} + role${account.stores ? ` + ${account.stores.length} store(s)` : ''} removed)`);
  }
}

// Every back-office RBAC fixture this seeder owns. Add a new entry here to extend coverage.
const FIXTURES = [
  {
    role: RESTRICTED_ROLE, account: RESTRICTED_ACCOUNT,
    assertPerms: assertRolePermissions, excluded: EXCLUDED_PERMISSION, verify: verifyCopyForbidden,
  },
  {
    role: CATALOG_LINK_ROLE, account: CATALOG_LINK_ACCOUNT,
    assertPerms: assertCatalogLinkRolePermissions, excluded: CATALOG_LINK_EXCLUDED_PERMISSION, verify: verifyCategoryLinkForbidden,
  },
  {
    role: SALESREP_READONLY_ROLE, account: SALESREP_READONLY_ACCOUNT,
    assertPerms: assertSalesRepReadOnlyRolePermissions, excluded: SALESREP_READONLY_EXCLUDED_PERMISSION, verify: verifySalesRepReadOnlyAccess,
  },
  {
    role: SALESREP_ACCOUNTOPS_ROLE, account: SALESREP_ACCOUNTOPS_ACCOUNT,
    assertPerms: assertSalesRepAccountOpsRolePermissions, excluded: SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION, verify: verifyAccountOps,
  },
  {
    role: SALESREP_MEMBERONLY_ROLE, account: SALESREP_MEMBERONLY_ACCOUNT,
    assertPerms: assertSalesRepMemberOnlyRolePermissions, excluded: SALESREP_MEMBERONLY_EXCLUDED_PERMISSION, verify: verifyMemberOnly,
  },
  {
    role: SALESREP_FULL_ROLE, account: SALESREP_FULL_ACCOUNT,
    assertPerms: assertSalesRepFullRolePermissions, excluded: '(none — positive control, isAdministrator=false)', verify: verifyFull,
  },
  {
    role: CATALOG_READONLY_ROLE, account: CATALOG_READONLY_ACCOUNT,
    assertPerms: assertCatalogReadOnlyRolePermissions, excluded: CATALOG_READONLY_EXCLUDED_PERMISSIONS.join(', '), verify: verifyCatalogReadOnlyForbidden,
  },
  {
    role: BROWSEFILTERS_READONLY_ROLE, account: BROWSEFILTERS_READONLY_ACCOUNT,
    assertPerms: assertBrowseFiltersReadOnlyRolePermissions, excluded: BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION,
    verify: () => verifyBrowseFilters(BROWSEFILTERS_READONLY_ACCOUNT),
  },
  {
    role: BROWSEFILTERS_NONE_ROLE, account: BROWSEFILTERS_NONE_ACCOUNT,
    assertPerms: assertBrowseFiltersNoneRolePermissions, excluded: BROWSEFILTERS_NONE_EXCLUDED_PERMISSION,
    verify: () => verifyBrowseFilters(BROWSEFILTERS_NONE_ACCOUNT),
  },
  {
    role: RETURN_AGENT_ROLE, account: RETURN_AGENT_ACCOUNT,
    assertPerms: assertReturnAgentRolePermissions, excluded: RETURN_AGENT_EXCLUDED_PERMISSION, verify: verifyReturnAgentNoAuthorize,
  },
  {
    role: SHELL_SEARCH_NOREAD_ROLE, account: SHELL_SEARCH_NOREAD_ACCOUNT,
    assertPerms: assertShellSearchNoReadRolePermissions, excluded: SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSIONS.join(', '),
    verify: () => verifyShellSearch(SHELL_SEARCH_NOREAD_ACCOUNT, SHELL_SEARCH_NOREAD_REQUIRED_PERMISSIONS, SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSIONS),
  },
  {
    role: TASK_READONLY_ROLE, account: TASK_READONLY_ACCOUNT,
    assertPerms: assertTaskReadOnlyRolePermissions, excluded: TASK_READONLY_EXCLUDED_PERMISSION, verify: verifyTaskReadOnly,
  },
  {
    role: SHELL_SEARCH_READ_ROLE, account: SHELL_SEARCH_READ_ACCOUNT,
    assertPerms: assertShellSearchReadRolePermissions, excluded: SHELL_SEARCH_READ_EXCLUDED_PERMISSIONS.join(', '),
    verify: () => verifyShellSearch(SHELL_SEARCH_READ_ACCOUNT, SHELL_SEARCH_READ_REQUIRED_PERMISSIONS, SHELL_SEARCH_READ_EXCLUDED_PERMISSIONS),
  },
  {
    role: IMP_OPERATOR_ROLE, account: IMP_OPERATOR_ACCOUNT,
    assertPerms: assertImpOperatorRolePermissions, excluded: '(none — positive operator; IMP-038 removes loginOnBehalf itself)', verify: verifyImpOperator,
  },
  // STANDING fixtures (sprint 26-24) — no AGENT-TEST- prefix, see the spec module.
  {
    role: ORD_READONLY_ROLE, account: ORD_READONLY_ACCOUNT,
    assertPerms: assertOrdReadOnlyRolePermissions, excluded: ORD_READONLY_EXCLUDED_PERMISSIONS.join(', '), verify: verifyOrderReader,
  },
  {
    role: STORE_SCOPED_ADMIN_ROLE, account: STORE_SCOPED_ADMIN_ACCOUNT,
    assertPerms: () => { const p = storeScopedAdminProblems(); if (p.length) throw new Error(p.join('; ')); },
    excluded: STORE_SCOPED_ADMIN_EXCLUDED_PERMISSIONS.join(', '), verify: verifyStoreScopedAdmin,
  },
  // Scoped BEFORE global: the scoped fixture owns the two stores; the global manager's order sits in one of them.
  // Teardown runs in reverse, so the global manager's order is gone before the stores are deleted.
  {
    role: ORDER_MANAGER_SCOPED_ROLE, account: ORDER_MANAGER_SCOPED_ACCOUNT,
    assertPerms: () => { const p = orderManagerProblems(); if (p.length) throw new Error(p.join('; ')); },
    excluded: ORDER_MANAGER_EXCLUDED_PERMISSIONS.join(', '),
    verify: () => verifyOrderManager(ORDER_MANAGER_SCOPED_ROLE, ORDER_MANAGER_SCOPED_ACCOUNT,
      `order:update scoped to ${ORDER_SCOPE_IN_STORE.id}: Processing refused in BOTH stores (no store scope honoured by default), Cancelled allowed`),
  },
  {
    role: ORDER_MANAGER_ROLE, account: ORDER_MANAGER_ACCOUNT,
    assertPerms: () => { const p = orderManagerProblems(); if (p.length) throw new Error(p.join('; ')); },
    excluded: ORDER_MANAGER_EXCLUDED_PERMISSIONS.join(', '),
    verify: () => verifyOrderManager(ORDER_MANAGER_ROLE, ORDER_MANAGER_ACCOUNT, 'global order:update sets Processing on its own order'),
  },
];

// --only <ALIAS[,ALIAS]> scopes seed / teardown / --verify to those accounts
// (e.g. --only BROWSEFILTERS_READ_ONLY,BROWSEFILTERS_NONE); a role_id is accepted too.
const ONLY_SET = ONLY ? new Set(String(ONLY).split(',').map((x) => x.trim()).filter(Boolean)) : null;
const SELECTED = () => (ONLY_SET ? FIXTURES.filter((f) => ONLY_SET.has(f.account.aliasName) || ONLY_SET.has(f.role.role_id)) : FIXTURES);

async function main() {
  assertSafeTarget();
  if (ONLY_SET && !SELECTED().length) throw new Error(`--only ${ONLY} matched no fixture (use an aliasName, e.g. BROWSEFILTERS_READ_ONLY)`);
  await auth();

  if (TEARDOWN) {
    // Reverse order (symmetry): tear down in the mirror of the create order.
    for (const { role, account } of [...SELECTED()].reverse()) await teardownFixture(role, account);
    // Sweep the link probe's throwaway virtual catalog if a crashed --verify run left one behind.
    if (!DRY_RUN) {
      const cats = await api('POST', '/api/catalog/catalogs/search', { take: 500 }, { expectStatus: [200, 201] });
      const leftover = (cats?.results || cats?.items || []).find((c) => c.name === LINK_PROBE_VCATALOG_NAME);
      if (leftover?.id) { await deleteProbeVirtualCatalog(leftover.id); log(`✗ deleted leftover ${LINK_PROBE_VCATALOG_NAME}`); }
      else verbose(`${LINK_PROBE_VCATALOG_NAME} already gone`);
    }
    return;
  }

  for (const { role, account, assertPerms, excluded } of SELECTED()) {
    await ensureFixtureStores(account); // a store a role scope names must exist before the role
    const roleId = await ensureRole(role, assertPerms, excluded);
    const userId = await ensureAccount(account, role, roleId);
    const orderIds = await ensureFixtureOrders(account, userId); // owned by the account (needs its id)
    if (!DRY_RUN && Object.keys(orderIds).length) {
      writeEnvAliasOverride(Object.fromEntries(Object.entries(orderIds).map(([alias, id]) => [alias, { _inline: true, id }])));
      log(`✓ aliases.${process.env.TEST_ENV || 'vcst'}.json: wrote ${Object.keys(orderIds).map((a) => `${a}.id`).join(', ')}`);
    }

    if (!DRY_RUN && userId && !String(userId).startsWith('dry-')) {
      writeEnvAliasOverride({
        [account.aliasName]: {
          _inline: true, platform_id: userId, user_id: userId, role_id: roleId, userName: account.email,
          ...(account.contact ? { contact_id: (await findUser(account.email))?.memberId || null } : {}),
        },
      });
      log(`✓ aliases.${process.env.TEST_ENV || 'vcst'}.json: wrote ${account.aliasName}.platform_id`);
    }
  }

  log(DRY_RUN ? 'DRY RUN complete.' : 'Seed complete.');

  // A boundary that could not be PROVEN must fail the run — a warning-only --verify reported
  // success while one of its seven proofs proved nothing (VCST-5318 dummy-id probe, 2026-07-31).
  if (VERIFY) {
    const results = [];
    for (const { role, verify } of SELECTED()) results.push({ name: role.role_name, ok: await verify() });
    const failed = results.filter((r) => !r.ok);
    if (failed.length) {
      log(`\n✗ ${failed.length}/${results.length} boundary proof(s) FAILED: ${failed.map((f) => f.name).join(', ')}`);
      process.exitCode = 1;
    } else {
      log(`\n✓ all ${results.length} boundary proofs confirmed live.`);
    }
  }
}

main().catch((e) => { console.error('SEED FAILED:', e.message); process.exit(1); });
