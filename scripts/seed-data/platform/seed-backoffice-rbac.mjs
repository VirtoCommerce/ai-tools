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
} from './backoffice-rbac-specs.mjs';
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
      for (const p of Object.keys(role.storeScopes)) assertScopeAvailable(list, p);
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

async function ensureAccount(account, role, roleId) {
  const email = account.email;
  const password = resolvePassword(account);
  const existing = await findUser(email);
  if (existing?.id) {
    // Reconcile: ensure the restricted role is attached and NO administrator flag crept in.
    if (!DRY_RUN) {
      const full = await getUserById(existing.id) || existing;
      let dirty = false;
      const hasRole = (full.roles || []).some((r) => r.id === roleId || r.name === role.role_name);
      if (!hasRole) { full.roles = [{ id: roleId, name: role.role_name }]; dirty = true; }
      if (full.isAdministrator) { full.isAdministrator = false; dirty = true; }
      if (account.contact && !full.memberId) { full.memberId = await ensureContact(account, null); dirty = true; }
      if (dirty) { await api('PUT', '/api/platform/security/users', full, { expectStatus: [200, 204] }); log(`↻ reconciled account ${email} (role + isAdministrator=false)`); }
      else verbose(`↻ reuse account ${email} (${existing.id})`);
    }
    return existing.id;
  }
  const memberId = await ensureContact(account, null);
  const res = await api('POST', '/api/platform/security/users/create', accountBody({ email, password, roleId, roleName: role.role_name, storeId: STORE_ID, account, memberId }));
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

  if (!DRY_RUN) {
    const acctLeft = await findUser(email);
    const roleLeft = await findRole(role);
    const contactLeft = account.contact ? await findContactByEmail(email) : null;
    if (acctLeft?.id || roleLeft?.id || contactLeft?.id) {
      log(`⚠ residue: ${acctLeft ? 'account ' : ''}${contactLeft ? 'contact ' : ''}${roleLeft ? 'role' : ''} still present for ${role.role_name}`);
      process.exitCode = 1;
    } else log(`✓ teardown zero-residue for ${role.role_name} (account${account.contact ? ' + contact' : ''} + role removed)`);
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
    const roleId = await ensureRole(role, assertPerms, excluded);
    const userId = await ensureAccount(account, role, roleId);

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
