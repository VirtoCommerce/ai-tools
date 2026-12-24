/**
 * scripts/seed-data/platform/backoffice-rbac-specs.mjs
 *
 * SINGLE source of truth (side-effect-free) for the back-office RBAC test account that
 * suites 059/060 CMS-123 + CMS-124 need: a PLATFORM (back-office / Manager) account that
 * authenticates but LACKS the Page Builder UPDATE permission, so:
 *   - CMS-123 (059): the restricted user opens the page-builder-shell and Save/Load/Clone
 *     are hidden/disabled;
 *   - CMS-124 (059): the restricted user's Bearer token gets HTTP 403 (not 401, not 500,
 *     not 204) on POST /api/page-builder-pages/grouped/{tgt}/content/{src}.
 *
 * Importing this module has NO side effects (no env load, no network) so the seeder, the
 * drift-guard validator, and the unit tests can all import the same definitions.
 *
 * Permission model (verified live on vcst-qa 2026-07-21, module VirtoCommerce.PageBuilderModule
 * 3.1017.0): the Page Builder permission group is `builder:*` — access/read/create/update/
 * delete/publish/templates/theme. The test's informal "page-builder:update" IS `builder:update`.
 * The restricted role is deliberately READ-ONLY page builder: it can enter the back office and
 * open the designer (builder:access + builder:read) but cannot write (no update/create/delete/
 * publish), which is exactly the boundary CMS-123/124 assert.
 *
 * No runtime GUID lives here (VCST-5406 / .claude/rules/test-data.md): the role_id is a stable
 * business key; the account's runtime platform user id is written to aliases.<env>.json by the
 * seeder (writeEnvAliasOverride).
 */

import { permissionBody } from '../../lib/role-scopes.mjs';

export const AGENT_PREFIX = 'AGENT-TEST-';
/** A role's storeScopes name stores by this token, resolved to the env's STORE_ID at seed time — never a literal. */
export const STORE_TOKEN = '{{STORE_ID}}';

// The single permission the tests hinge on — must be ABSENT from the restricted role.
export const EXCLUDED_PERMISSION = 'builder:update';

// Every Page Builder WRITE permission the restricted role must NOT hold (superset of the one
// the copy endpoint checks — excluding all of them guarantees a 403 regardless of which the
// server enforces).
export const EXCLUDED_PERMISSIONS = [
  'builder:update', 'builder:create', 'builder:delete', 'builder:publish',
  'builder:templates', 'builder:theme',
];

// Read-only page-builder permission set: enough to authenticate into the back office and open
// the designer, nothing that can mutate/copy/publish a page.
export const RESTRICTED_ROLE = {
  role_id: 'AGENT-TEST-Restricted-CMS-Viewer',
  role_name: 'AGENT-TEST-Restricted-CMS-Viewer',
  description: 'AGENT-TEST restricted back-office role for CMS RBAC tests (CMS-123/124): read-only Page Builder, NO builder:update. Safe to delete.',
  permissions: ['builder:access', 'builder:read'],
};

// The restricted back-office account. Email is an env-invariant AGENT-TEST business key (same on
// every env, like LOYALTY_VIP_USER / LOCKOUT_TEST_USERS); the password is a secret resolved from
// .env.local at seed time (never committed). userType 'Manager' = back-office user; isAdministrator
// MUST be false so permission checks actually apply (an administrator bypasses them → would get 204,
// not the 403 CMS-124 asserts).
export const RESTRICTED_ACCOUNT = {
  aliasName: 'RESTRICTED_CMS_ADMIN',
  email: 'AGENT-TEST-restricted-cms@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RESTRICTED_CMS_ADMIN_PASSWORD',
};

// The copy endpoint CMS-124 probes; the seeder's --verify step calls it with the restricted token
// and asserts 403. Group ids are irrelevant to the AUTHORIZE gate (it runs before handler binding).
export const COPY_ENDPOINT = (tgt, src) =>
  `/api/page-builder-pages/grouped/${encodeURIComponent(tgt)}/content/${encodeURIComponent(src)}`;

/** Idempotent role upsert body (PUT /api/platform/security/roles). */
export function roleBody(role = RESTRICTED_ROLE, { envStoreId = '' } = {}) {
  const scopes = resolveRoleScopes(role, envStoreId);
  return {
    id: role.role_id,
    name: role.role_name,
    description: role.description,
    // A scope's TYPE is per permission: StoreSelectedScope unless role.scopeTypes names another (orders: OrderSelectedStoreScope).
    permissions: role.permissions.map((name) => permissionBody(name, scopes[name] || [], role.scopeTypes?.[name])),
  };
}

/**
 * `{permission → store ids}` of a role's storeScopes, STORE_TOKEN resolved ({} = unscoped). A scope names
 * either STORE_TOKEN or a dedicated store THIS seeder owns (FIXTURE_STORE_IDS — a business key it creates
 * on every env). Throws on any other literal, and on STORE_TOKEN with no store.
 */
export function resolveRoleScopes(role, envStoreId) {
  const out = {};
  for (const [perm, tokens] of Object.entries(role?.storeScopes || {})) {
    out[perm] = tokens.map((t) => {
      if (FIXTURE_STORE_IDS.includes(t)) return t;
      if (t !== STORE_TOKEN) throw new Error(`${role.role_name}.storeScopes.${perm}: "${t}" is neither ${STORE_TOKEN} nor a store this seeder owns — no store literal in a spec`);
      if (!envStoreId) throw new Error(`${role.role_name}.storeScopes.${perm}: STORE_ID is not set on this env`);
      return envStoreId;
    });
  }
  return out;
}

/**
 * security/users/create body for a restricted Manager account (role attached globally).
 * `account` defaults to RESTRICTED_ACCOUNT so existing callers keep the CMS behaviour; the
 * catalog-link fixture passes CATALOG_LINK_ACCOUNT (also Manager / isAdministrator=false).
 */
export function accountBody({ email, password, roleId, roleName, storeId, account = RESTRICTED_ACCOUNT, memberId }) {
  return {
    userName: email,
    email,
    password,
    storeId,
    userType: account.userType,
    isAdministrator: account.isAdministrator,
    roles: [{ id: roleId, name: roleName }],
    // A storefront account (one that declares a contact) signs in only when approved + confirmed.
    ...(memberId ? { memberId, status: 'Approved', emailConfirmed: true, lockoutEnabled: false } : {}),
  };
}

/**
 * Assert the restricted role's permission set is correct — used by the validator AND the unit
 * tests. Returns nothing; throws with a clear message on any violation.
 */
export function assertRolePermissions(permissions = RESTRICTED_ROLE.permissions) {
  const set = new Set(permissions);
  const leaked = EXCLUDED_PERMISSIONS.filter((p) => set.has(p));
  if (leaked.length) {
    throw new Error(`restricted role must NOT carry write permission(s): ${leaked.join(', ')}`);
  }
  if (!set.has('builder:read') || !set.has('builder:access')) {
    throw new Error('restricted role must include builder:access + builder:read (so it can open the designer read-only)');
  }
}

// ============================================================================
// CATALOG Map/Link RBAC fixture (VCST-5318) — a products-only "Map" linker.
// ============================================================================
//
// VCST-5318 gates the catalog Map/Link picker with two new permissions:
// `catalog:categories:link` and `catalog:products:link` (verified present on
// vc-module-catalog 3.1036.0-pr-898 / vcptcore-qa 2026-07-17). This fixture is the
// PRODUCTS-ONLY linker the suite asserts against: it can link products/items into a
// virtual catalog but CANNOT link categories — i.e. it holds `catalog:products:link`
// and deliberately EXCLUDES `catalog:categories:link` (the whole point of the gate).
//
// Rationale for the exact permission set (from the VCST-5318 live AC analysis):
//   - The restriction is SOURCE-TYPE keyed — granting only products:link makes products
//     selectable and categories blocked (backend Forbid + picker row-dimming). So the
//     single excluded permission IS the boundary the tests hinge on.
//   - `*:create` perms are included because reaching the "Map" flow (virtual catalog →
//     Add (+) → "Link" → "Choose categories and items for mapping" picker) is CREATE-gated
//     (`canCreateCatalogItem`); a pure link-only role cannot reach the picker at all. So a
//     usable products-only linker needs catalog:create + the per-type create perms.
//   - Base back-office entry comes from the Manager account type (userType: Manager). An
//     assignable `platform:access` permission exists only on some builds, so this role does
//     NOT hard-depend on it — do not add it to the set.
//
// Same no-hardcode contract as the CMS fixture: no runtime GUID here; the role_id/email are
// stable business keys, and the account's runtime platform user id + role id are written to
// aliases.<env>.json by the seeder (writeEnvAliasOverride).

// The single permission the CATALOG_LINK_RESTRICTED fixture hinges on — must be ABSENT.
export const CATALOG_LINK_EXCLUDED_PERMISSION = 'catalog:categories:link';

// Every catalog link/write permission the products-only linker must NOT hold. Only the
// category-link perm is excluded (products:link is precisely what it DOES hold). Derived from
// the singular constant so the two can never drift apart.
export const CATALOG_LINK_EXCLUDED_PERMISSIONS = [CATALOG_LINK_EXCLUDED_PERMISSION];

// The catalog permissions a usable products-only linker MUST hold (base access + read + the
// create perms that gate the Map flow + the products link perm). Update/create allow reaching
// and using the Map picker; products:link is the productive boundary.
export const CATALOG_LINK_REQUIRED_PERMISSIONS = [
  'catalog:access', 'catalog:read',
  'catalog:categories:read', 'catalog:products:read',
  'catalog:update', 'catalog:create',
  'catalog:categories:create', 'catalog:products:create',
  'catalog:products:link',
];

// Products-only Map/Link role. Permission set = REQUIRED (there is nothing extra); it EXCLUDES
// catalog:categories:link, which is the whole point of the VCST-5318 gate.
export const CATALOG_LINK_ROLE = {
  role_id: 'AGENT-TEST-Catalog-Link-Restricted',
  role_name: 'AGENT-TEST-Catalog-Link-Restricted',
  description: 'AGENT-TEST products-only catalog Map/Link role for VCST-5318: can link products/items into a virtual catalog but NOT categories (holds catalog:products:link, EXCLUDES catalog:categories:link). Includes catalog:*:create because the Map flow is create-gated. Safe to delete.',
  permissions: [...CATALOG_LINK_REQUIRED_PERMISSIONS],
};

// The restricted back-office (Manager) account that carries the products-only Map/Link role.
// Email is an env-invariant AGENT-TEST business key; the password is a secret resolved from
// .env.local at seed time. userType 'Manager' = back-office user; isAdministrator MUST be false
// so the permission gate actually applies (an administrator bypasses it and could link anything).
export const CATALOG_LINK_ACCOUNT = {
  aliasName: 'CATALOG_LINK_RESTRICTED',
  email: 'AGENT-TEST-catalog-link-restricted@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'CATALOG_LINK_RESTRICTED_PASSWORD',
};

// The Create-Links endpoint the VCST-5318 backend guard protects; the seeder's --verify step
// posts a CATEGORY link entry with the restricted token and asserts 403 (products:link cannot
// link a category).
//
// The probe MUST use REAL, resolvable ids. This endpoint short-circuits to 200 when the
// referenced entries do not resolve — BEFORE the permission gate evaluates — so a dummy-id
// probe proves nothing: measured 2026-07-31 on vcst-qa, a token holding ZERO catalog
// permissions got 200 on a dummy-id category link, while the same token got 403 on a real
// one. The earlier "the gate is entity-type keyed, so ids need not exist" premise was wrong
// and made this check unable to fail for the right reason. See LINK_PROBE_VCATALOG_NAME.
export const LISTENTRYLINKS_ENDPOINT = '/api/catalog/listentrylinks';

// Single catalog-by-id route: the link probe READS the source catalog through it (to inherit its
// languages instead of hardcoding a locale) and DELETES its temp catalog through it. The id must be
// a PATH segment — the `?ids=` query form returns 405 here. PLAT-079's delete probe reuses it below.
export const CATALOG_BY_ID_ENDPOINT = (id) => `/api/catalog/catalogs/${encodeURIComponent(id)}`;

// The throwaway virtual catalog the link probe links INTO, so the probe never mutates a real
// (storefront-bound) virtual catalog. AGENT-TEST-prefixed and deleted in the probe's `finally`;
// a re-run reuses then deletes a leftover from a crashed run, and --teardown sweeps it.
export const LINK_PROBE_VCATALOG_NAME = 'AGENT-TEST-VERIFY-LINK-PROBE';

/**
 * Assert the products-only Map/Link role's permission set is correct — used by the validator
 * AND the unit tests. Throws with a clear message on any violation.
 */
export function assertCatalogLinkRolePermissions(permissions = CATALOG_LINK_ROLE.permissions) {
  const set = new Set(permissions);
  const leaked = CATALOG_LINK_EXCLUDED_PERMISSIONS.filter((p) => set.has(p));
  if (leaked.length) {
    throw new Error(`catalog-link restricted role must NOT carry ${leaked.join(', ')} — a products-only linker cannot link categories (VCST-5318 boundary)`);
  }
  const missing = CATALOG_LINK_REQUIRED_PERMISSIONS.filter((p) => !set.has(p));
  if (missing.length) {
    throw new Error(`catalog-link restricted role is missing required permission(s): ${missing.join(', ')} (needs base catalog access/read, create perms to reach the Map flow, and catalog:products:link)`);
  }
}

// ============================================================================
// SALES REP back-office RBAC fixture (SR-ADM-023 / candidate BL-SREP-003) — a
// read-only Sales Rep admin who can VIEW reps but cannot mutate.
// ============================================================================
//
// Source-verified permission model (vc-module-sales-rep `dev`,
// useSalesRepPermissions/index.ts): the embedded Sales Rep Admin app gates on the
// CUSTOMER module's member permissions, NOT on `sales-rep:access`.
//   - `customer:read`              → ACCESS + read (open the app, list/view reps). THE access gate.
//   - `customer:create/update/delete` → create/edit/delete a rep (the member side of a mutation).
//   - `platform:security:create/update/delete` → the rep's login account (a create/edit/delete
//     also touches the account, so BOTH the member perm AND the account perm are needed to mutate).
//   - `sales-rep:access` only DEFINES a user as a STOREFRONT rep — it does NOT gate the back-office
//     app, so it is deliberately NOT part of this fixture.
//   - isAdministrator=true bypasses ALL permission checks, so the account MUST be a Manager with
//     isAdministrator=false or the gate never applies.
//
// This fixture is the finest gate boundary: it holds ONLY `customer:read` (enough to enter the back
// office and open the Sales Rep app read-only) and EXCLUDES every write perm that would let it
// create/edit/delete a rep or the rep's login account. The single representative boundary permission
// is `customer:update` (editing an existing rep — the canonical "mutate a rep" action); it is a
// member of the full excluded set below, exactly as EXCLUDED_PERMISSION ⊂ EXCLUDED_PERMISSIONS for
// the CMS fixture.
//
// Same no-hardcode contract: no runtime GUID here; role_id/email are stable business keys, and the
// account's runtime platform user id + role id are written to aliases.<env>.json by the seeder.

// The single representative permission the SR-ADM-023 read-only boundary hinges on — must be ABSENT.
export const SALESREP_READONLY_EXCLUDED_PERMISSION = 'customer:update';

// Every WRITE permission the read-only Sales Rep admin must NOT hold: the member-side mutate perms
// AND the account-side (platform:security) mutate perms. Excluding all of them guarantees the app
// cannot create/edit/delete a rep regardless of which perm a given mutate path enforces.
export const SALESREP_READONLY_EXCLUDED_PERMISSIONS = [
  'customer:create', 'customer:update', 'customer:delete',
  'platform:security:create', 'platform:security:update', 'platform:security:delete',
];

// The permission(s) a usable read-only Sales Rep admin MUST hold. `customer:read` is the whole
// access+read gate — nothing else is needed to open the app and view reps.
export const SALESREP_READONLY_REQUIRED_PERMISSIONS = ['customer:read'];

// Read-only Sales Rep admin role: customer:read only. It can enter the back office and open the
// Sales Rep app read-only, but holds no perm that can create/edit/delete a rep or its login account.
export const SALESREP_READONLY_ROLE = {
  role_id: 'AGENT-TEST-SalesRep-ReadOnly',
  role_name: 'AGENT-TEST-SalesRep-ReadOnly',
  description: 'AGENT-TEST read-only Sales Rep admin role for SR-ADM-023 / candidate BL-SREP-003: holds customer:read (opens the Sales Rep back-office app + views reps) but EXCLUDES every mutate perm (customer:create/update/delete + platform:security:create/update/delete) so it cannot create/edit/delete a rep or its login account. Gates on customer member perms, NOT sales-rep:access. Safe to delete.',
  permissions: [...SALESREP_READONLY_REQUIRED_PERMISSIONS],
};

// The read-only Sales Rep back-office (Manager) account. Email is an env-invariant AGENT-TEST
// business key; the password is a secret resolved from .env.local at seed time. userType 'Manager'
// = back-office user; isAdministrator MUST be false so the permission gate actually applies (an
// administrator bypasses every check and could mutate reps freely).
export const SALESREP_READONLY_ACCOUNT = {
  aliasName: 'RESTRICTED_ADMIN_SALESREP_READONLY',
  email: 'AGENT-TEST-restricted-salesrep@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RESTRICTED_SALESREP_ADMIN_PASSWORD',
};

// The Platform endpoint the seeder's --verify step reads with the restricted token: it must reflect
// customer:read present and the six write perms absent (isAdministrator=false), proving the gate
// applies to this account. No mutating call is made — verification is read-only.
export const CURRENTUSER_ENDPOINT = '/api/platform/security/currentuser';

/**
 * Assert the read-only Sales Rep admin role's permission set is correct — used by the validator AND
 * the unit tests. Throws with a clear message on any violation.
 */
export function assertSalesRepReadOnlyRolePermissions(permissions = SALESREP_READONLY_ROLE.permissions) {
  const set = new Set(permissions);
  const leaked = SALESREP_READONLY_EXCLUDED_PERMISSIONS.filter((p) => set.has(p));
  if (leaked.length) {
    throw new Error(`read-only Sales Rep role must NOT carry write permission(s): ${leaked.join(', ')} — it must be able to VIEW reps but not mutate them (SR-ADM-023 boundary)`);
  }
  const missing = SALESREP_READONLY_REQUIRED_PERMISSIONS.filter((p) => !set.has(p));
  if (missing.length) {
    throw new Error(`read-only Sales Rep role is missing required permission(s): ${missing.join(', ')} (needs customer:read — the access/read gate for the Sales Rep back-office app)`);
  }
}

// ============================================================================
// SALES REP back-office RBAC matrix — the three DISCRIMINATING fixtures that,
// with the read-only fixture above and the no-access CMS control, exercise the
// COMPLETE SalesRepController permission matrix (api/sales-rep).
// ============================================================================
//
// Source-verified matrix (SalesRepController.cs — multiple [Authorize] = logical AND):
//   - Read   (search / roles / dictionaries / get) → customer:read
//   - Create → customer:create  AND platform:security:create
//   - Update → customer:update  AND platform:security:update
//   - Delete → customer:delete  AND platform:security:delete
//   - Account-ops (block / unblock / set-password) → platform:security:update ONLY
//                 (NOT customer:update) — a distinct permission class
//   - isAdministrator=true bypasses ALL of the above.
//
// The READONLY fixture (customer:read only) and the no-access CMS control cover the two
// extremes. These three isolate the interesting interior of the matrix:
//   ACCOUNTOPS — the account-ops class in isolation (platform:security:update WITHOUT
//                customer:update): block/unblock/set-password succeed, entity Update 403s.
//   MEMBERONLY — the AND from the other side (customer:update WITHOUT platform:security:update):
//                entity Update STILL 403s, and block 403s.
//   FULL       — the permissioned NON-admin positive control: holds the full CRUD + account-ops
//                perm set and is NOT isAdministrator, so it exercises the REAL gate (not the bypass).
//
// The complete Sales Rep permission universe, split by side (member vs account). Declared once so
// every fixture's include/exclude set is derived from the same source and they cannot drift.
export const SALESREP_MEMBER_MUTATE_PERMISSIONS = ['customer:create', 'customer:update', 'customer:delete'];
export const SALESREP_ACCOUNT_MUTATE_PERMISSIONS = ['platform:security:create', 'platform:security:update', 'platform:security:delete'];
export const SALESREP_ALL_MUTATE_PERMISSIONS = [...SALESREP_MEMBER_MUTATE_PERMISSIONS, ...SALESREP_ACCOUNT_MUTATE_PERMISSIONS];

/**
 * Shared permission-set assertion (include-set present + exclude-set absent). The three named
 * asserts below wrap this so each fixture mirrors assertSalesRepReadOnlyRolePermissions while the
 * check logic lives in one place. Throws with a clear message on any violation.
 */
function assertPermissionSet(permissions, { required, excluded, label }) {
  const set = new Set(permissions);
  const leaked = (excluded || []).filter((p) => set.has(p));
  if (leaked.length) {
    throw new Error(`${label} role must NOT carry permission(s): ${leaked.join(', ')} (boundary violation)`);
  }
  const missing = (required || []).filter((p) => !set.has(p));
  if (missing.length) {
    throw new Error(`${label} role is missing required permission(s): ${missing.join(', ')}`);
  }
}

// ---------------------------------------------------------------------------
// 1. ACCOUNT-OPS: platform:security:update WITHOUT customer:update.
//    Isolates the account-ops class — block/unblock/set-password should SUCCEED (they gate on
//    platform:security:update only), while entity Update should 403 (it also needs customer:update,
//    which this role lacks). Representative boundary = customer:update (the perm whose absence
//    forbids entity Update).
// ---------------------------------------------------------------------------
export const SALESREP_ACCOUNTOPS_REQUIRED_PERMISSIONS = ['customer:read', 'platform:security:update'];
export const SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSIONS = [
  'customer:create', 'customer:update', 'customer:delete',
  'platform:security:create', 'platform:security:delete',
];
export const SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION = 'customer:update';

export const SALESREP_ACCOUNTOPS_ROLE = {
  role_id: 'AGENT-TEST-SalesRep-AccountOps',
  role_name: 'AGENT-TEST-SalesRep-AccountOps',
  description: 'AGENT-TEST Sales Rep admin role isolating the ACCOUNT-OPS class (SalesRepController matrix): holds customer:read + platform:security:update so block/unblock/set-password succeed, but EXCLUDES customer:update (+ the other member/account mutate perms) so entity Update 403s. Proves account-ops gate on platform:security:update ONLY, not customer:update. isAdministrator=false. Safe to delete.',
  permissions: [...SALESREP_ACCOUNTOPS_REQUIRED_PERMISSIONS],
};

export const SALESREP_ACCOUNTOPS_ACCOUNT = {
  aliasName: 'RESTRICTED_ADMIN_SALESREP_ACCOUNTOPS',
  email: 'AGENT-TEST-salesrep-accountops@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RESTRICTED_SALESREP_ADMIN_PASSWORD',
};

export function assertSalesRepAccountOpsRolePermissions(permissions = SALESREP_ACCOUNTOPS_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: SALESREP_ACCOUNTOPS_REQUIRED_PERMISSIONS,
    excluded: SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSIONS,
    label: 'account-ops Sales Rep',
  });
}

// ---------------------------------------------------------------------------
// 2. MEMBER-ONLY: customer:update WITHOUT platform:security:update.
//    Proves the AND from the other side — entity Update still 403s (it needs BOTH customer:update
//    AND platform:security:update; this role has only the member side), and block also 403s (it
//    needs platform:security:update). Representative boundary = platform:security:update.
// ---------------------------------------------------------------------------
export const SALESREP_MEMBERONLY_REQUIRED_PERMISSIONS = ['customer:read', 'customer:update'];
export const SALESREP_MEMBERONLY_EXCLUDED_PERMISSIONS = [
  'customer:create', 'customer:delete',
  'platform:security:create', 'platform:security:update', 'platform:security:delete',
];
export const SALESREP_MEMBERONLY_EXCLUDED_PERMISSION = 'platform:security:update';

export const SALESREP_MEMBERONLY_ROLE = {
  role_id: 'AGENT-TEST-SalesRep-MemberOnly',
  role_name: 'AGENT-TEST-SalesRep-MemberOnly',
  description: 'AGENT-TEST Sales Rep admin role proving the Update AND-gate from the member side (SalesRepController matrix): holds customer:read + customer:update but EXCLUDES platform:security:update (+ the other mutate perms), so entity Update STILL 403s (needs the account side too) and block 403s. Complements ACCOUNT-OPS. isAdministrator=false. Safe to delete.',
  permissions: [...SALESREP_MEMBERONLY_REQUIRED_PERMISSIONS],
};

export const SALESREP_MEMBERONLY_ACCOUNT = {
  aliasName: 'RESTRICTED_ADMIN_SALESREP_MEMBERONLY',
  email: 'AGENT-TEST-salesrep-memberonly@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RESTRICTED_SALESREP_ADMIN_PASSWORD',
};

export function assertSalesRepMemberOnlyRolePermissions(permissions = SALESREP_MEMBERONLY_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: SALESREP_MEMBERONLY_REQUIRED_PERMISSIONS,
    excluded: SALESREP_MEMBERONLY_EXCLUDED_PERMISSIONS,
    label: 'member-only Sales Rep',
  });
}

// ---------------------------------------------------------------------------
// 3. FULL: the permissioned NON-admin positive control.
//    Holds the full CRUD + account-ops perm set (customer:read/create/update/delete +
//    platform:security:create/update/delete) and is NOT isAdministrator — so a properly permissioned
//    non-admin can do everything by satisfying the real [Authorize] gate, NOT by the admin bypass.
//    There is no excluded permission (excluded set is []); the load-bearing negative assertion is
//    isAdministrator=false.
// ---------------------------------------------------------------------------
export const SALESREP_FULL_REQUIRED_PERMISSIONS = [
  'customer:read',
  ...SALESREP_MEMBER_MUTATE_PERMISSIONS,   // customer:create/update/delete
  ...SALESREP_ACCOUNT_MUTATE_PERMISSIONS,  // platform:security:create/update/delete
];
export const SALESREP_FULL_EXCLUDED_PERMISSIONS = []; // positive control — nothing excluded
export const SALESREP_FULL_EXCLUDED_PERMISSION = null; // no boundary perm; gate is exercised, not bypassed

export const SALESREP_FULL_ROLE = {
  role_id: 'AGENT-TEST-SalesRep-Full',
  role_name: 'AGENT-TEST-SalesRep-Full',
  description: 'AGENT-TEST Sales Rep admin POSITIVE CONTROL (SalesRepController matrix): holds the full CRUD + account-ops perm set (customer:read/create/update/delete + platform:security:create/update/delete) yet is isAdministrator=false, so it exercises the REAL permission gate (not the admin bypass). Proves a properly-permissioned non-admin can create/update/delete a rep and run account-ops. Safe to delete.',
  permissions: [...SALESREP_FULL_REQUIRED_PERMISSIONS],
};

export const SALESREP_FULL_ACCOUNT = {
  aliasName: 'RESTRICTED_ADMIN_SALESREP_FULL',
  email: 'AGENT-TEST-salesrep-full@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false, // load-bearing: the positive control must NOT be an administrator
  passwordVar: 'RESTRICTED_SALESREP_ADMIN_PASSWORD',
};

export function assertSalesRepFullRolePermissions(permissions = SALESREP_FULL_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: SALESREP_FULL_REQUIRED_PERMISSIONS,
    excluded: SALESREP_FULL_EXCLUDED_PERMISSIONS,
    label: 'full Sales Rep positive control',
  });
  if (SALESREP_FULL_ACCOUNT.isAdministrator !== false) {
    throw new Error('full Sales Rep positive control MUST be isAdministrator=false — it has to exercise the real gate, not the admin bypass');
  }
}

// ============================================================================
// CATALOG READ-ONLY RBAC fixture (PLAT-079 "Authorization Scopes", suite
// 020-platform-users-roles-settings) — a back-office role that can VIEW the
// catalog but cannot create or delete catalog items.
// ============================================================================
//
// PLAT-079 asserts that a role scoped to catalog:read ONLY still gets a 403
// Forbidden (not 200) when it attempts a catalog CREATE or DELETE — i.e. the
// RBAC gate blocks BOTH mutate directions, not just one. The nearest existing
// fixture, CATALOG_LINK_ROLE above, is the wrong shape for this: it's a
// products-only Map/Link linker that deliberately HOLDS catalog:create (to
// reach the create-gated Map flow) and only excludes catalog:categories:link.
// This fixture is the opposite boundary — read-only, both create AND delete
// excluded.
//
// Same no-hardcode contract as the other fixtures in this file: no runtime
// GUID here; role_id/email are stable business keys, and the account's
// runtime platform user id + role id are written to aliases.<env>.json by the
// seeder (writeEnvAliasOverride).

// The two catalog mutate permissions the read-only role must NOT hold — the
// PLAT-079 boundary hinges on BOTH being absent (create AND delete each 403).
export const CATALOG_READONLY_EXCLUDED_PERMISSIONS = ['catalog:create', 'catalog:delete'];

// Representative excluded permission for the alias's `excluded_permission` field
// (mirrors the SalesRep ACCOUNTOPS/MEMBERONLY pattern — a single representative
// value even though the full exclude-set has more than one member).
export const CATALOG_READONLY_EXCLUDED_PERMISSION = 'catalog:create';

// The permission(s) a usable read-only catalog viewer MUST hold: base access +
// read — enough to enter the back office and view catalog items, nothing more.
export const CATALOG_READONLY_REQUIRED_PERMISSIONS = ['catalog:access', 'catalog:read'];

// Read-only catalog role: catalog:access + catalog:read only. EXCLUDES both
// catalog:create and catalog:delete, which is exactly the PLAT-079 boundary.
export const CATALOG_READONLY_ROLE = {
  role_id: 'AGENT-TEST-Catalog-Read-Only',
  role_name: 'AGENT-TEST-Catalog-Read-Only',
  description: 'AGENT-TEST catalog:read-ONLY back-office role for PLAT-079 (Authorization Scopes): holds catalog:access + catalog:read (view catalog items) but EXCLUDES catalog:create AND catalog:delete — both mutate directions must 403, not just one. Safe to delete.',
  permissions: [...CATALOG_READONLY_REQUIRED_PERMISSIONS],
};

// The restricted back-office (Manager) account that carries the read-only catalog role. Email is
// an env-invariant AGENT-TEST business key; the password is a secret resolved from .env.local at
// seed time. userType 'Manager' = back-office user; isAdministrator MUST be false so the
// permission gate actually applies (an administrator bypasses it and would get 200, not 403).
export const CATALOG_READONLY_ACCOUNT = {
  aliasName: 'CATALOG_READ_ONLY',
  email: 'AGENT-TEST-catalog-readonly@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'CATALOG_READ_ONLY_PASSWORD',
};

// The catalog endpoints PLAT-079 probes: POST creates a catalog (catalog:create), DELETE removes
// one by id (catalog:delete). The seeder's --verify step calls both with the restricted token and
// asserts 403 on each — here the [Authorize] gate DOES run before handler binding, so a
// nonexistent catalog id still returns 403 for the DELETE probe (measured 2026-07-31 on vcst-qa).
// That is route-specific: LISTENTRYLINKS_ENDPOINT behaves the opposite way — see its note.
export const CATALOG_CREATE_ENDPOINT = '/api/catalog/catalogs';
export const CATALOG_DELETE_ENDPOINT = CATALOG_BY_ID_ENDPOINT;

/**
 * Assert the read-only catalog role's permission set is correct — used by the validator AND the
 * unit tests. Throws with a clear message on any violation.
 */
export function assertCatalogReadOnlyRolePermissions(permissions = CATALOG_READONLY_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: CATALOG_READONLY_REQUIRED_PERMISSIONS,
    excluded: CATALOG_READONLY_EXCLUDED_PERMISSIONS,
    label: 'read-only catalog (PLAT-079)',
  });
}

// ============================================================================
// VCST-2945 — barcode-search configuration RBAC (BROWSEFILTERS_READ_ONLY / BROWSEFILTERS_NONE)
// ============================================================================
//
// pr909's endpoints `api/catalog/barcode-search/store/{storeId}[/fields]` are gated like their Sorting
// and Facets siblings: GET needs catalog:BrowseFilters:Read, PUT needs catalog:BrowseFilters:Update.
// Two accounts make both gates decidable, and they differ in EXACTLY ONE permission so a result can
// only be attributed to it:
//   READ_ONLY = base + catalog:BrowseFilters:Read   → GET 200, GET fields 200, PUT 403
//   NONE      = base (no BrowseFilters at all)      → GET 403, GET fields 403, PUT 403
// The shared BASE (store:access + store:read + catalog:access) is what lets either user open the
// Store blade that hosts the Search configuration widget, so a blade-level difference is also the
// BrowseFilters difference and nothing else. Neither holds store:update — the store itself must not
// be writable through the generic settings path either.

export const BROWSEFILTERS_READ_PERMISSION = 'catalog:BrowseFilters:Read';
export const BROWSEFILTERS_UPDATE_PERMISSION = 'catalog:BrowseFilters:Update';
export const BROWSEFILTERS_BASE_PERMISSIONS = ['store:access', 'store:read', 'catalog:access'];
const BROWSEFILTERS_NEVER = [BROWSEFILTERS_UPDATE_PERMISSION, 'store:update', 'store:create', 'store:delete'];

export const BROWSEFILTERS_READONLY_REQUIRED_PERMISSIONS = [...BROWSEFILTERS_BASE_PERMISSIONS, BROWSEFILTERS_READ_PERMISSION];
export const BROWSEFILTERS_READONLY_EXCLUDED_PERMISSIONS = [...BROWSEFILTERS_NEVER];
export const BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION = BROWSEFILTERS_UPDATE_PERMISSION;
export const BROWSEFILTERS_READONLY_ROLE = {
  role_id: 'AGENT-TEST-BrowseFilters-Read-Only',
  role_name: 'AGENT-TEST-BrowseFilters-Read-Only',
  description: 'AGENT-TEST back-office role for VCST-2945 (barcode search configuration): store:access + store:read + catalog:access + catalog:BrowseFilters:Read, EXCLUDES catalog:BrowseFilters:Update and store:update — may VIEW barcode settings (GET 200) but not save them (PUT 403). Safe to delete.',
  permissions: [...BROWSEFILTERS_READONLY_REQUIRED_PERMISSIONS],
};
export const BROWSEFILTERS_READONLY_ACCOUNT = {
  aliasName: 'BROWSEFILTERS_READ_ONLY',
  email: 'AGENT-TEST-browsefilters-readonly@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'BROWSEFILTERS_READ_ONLY_PASSWORD',
};

export const BROWSEFILTERS_NONE_REQUIRED_PERMISSIONS = [...BROWSEFILTERS_BASE_PERMISSIONS];
export const BROWSEFILTERS_NONE_EXCLUDED_PERMISSIONS = [BROWSEFILTERS_READ_PERMISSION, ...BROWSEFILTERS_NEVER];
export const BROWSEFILTERS_NONE_EXCLUDED_PERMISSION = BROWSEFILTERS_READ_PERMISSION;
export const BROWSEFILTERS_NONE_ROLE = {
  role_id: 'AGENT-TEST-BrowseFilters-None',
  role_name: 'AGENT-TEST-BrowseFilters-None',
  description: 'AGENT-TEST back-office role for VCST-2945: store:access + store:read + catalog:access and NO catalog:BrowseFilters permission — barcode settings GET, GET fields and PUT must all 403. Differs from AGENT-TEST-BrowseFilters-Read-Only by exactly catalog:BrowseFilters:Read. Safe to delete.',
  permissions: [...BROWSEFILTERS_NONE_REQUIRED_PERMISSIONS],
};
export const BROWSEFILTERS_NONE_ACCOUNT = {
  aliasName: 'BROWSEFILTERS_NONE',
  email: 'AGENT-TEST-browsefilters-none@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'BROWSEFILTERS_NONE_PASSWORD',
};

/** The three pr909 routes the --verify step probes, and the status each account must get. */
export const BARCODE_SEARCH_ENDPOINT = (storeId) => `/api/catalog/barcode-search/store/${encodeURIComponent(storeId)}`;
export const BARCODE_FIELDS_ENDPOINT = (storeId) => `${BARCODE_SEARCH_ENDPOINT(storeId)}/fields`;
export const BROWSEFILTERS_EXPECTED_STATUS = {
  BROWSEFILTERS_READ_ONLY: { get: 200, fields: 200, put: 403 },
  BROWSEFILTERS_NONE: { get: 403, fields: 403, put: 403 },
};

export function assertBrowseFiltersReadOnlyRolePermissions(permissions = BROWSEFILTERS_READONLY_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: BROWSEFILTERS_READONLY_REQUIRED_PERMISSIONS,
    excluded: BROWSEFILTERS_READONLY_EXCLUDED_PERMISSIONS,
    label: 'BrowseFilters read-only (VCST-2945)',
  });
}
export function assertBrowseFiltersNoneRolePermissions(permissions = BROWSEFILTERS_NONE_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: BROWSEFILTERS_NONE_REQUIRED_PERMISSIONS,
    excluded: BROWSEFILTERS_NONE_EXCLUDED_PERMISSIONS,
    label: 'BrowseFilters none (VCST-2945)',
  });
}

// ============================================================================
// RETURNS back-office RBAC fixture (VCST-5883, returns step 2) — an agent who can
// read and edit a return but can NOT decide it.
// ============================================================================
//
// Permission universe of VirtoCommerce.Return 3.1003.0-pr-27-51fc, read live on vcptcore-qa1
// 2026-09-29 from GET /api/platform/security/permissions: return:access, return:read, return:create,
// return:update, return:delete, return:authorize. PR #27 adds POST /api/return/{id}/authorize, and the
// case under test is that it gates on return:authorize SPECIFICALLY — not on return:update, which is
// the permission an implementation would most plausibly reuse. So this role HOLDS return:update (the
// look-alike) and EXCLUDES return:authorize: if the endpoint wrongly checked update, this account
// would get through, and the case would fail. A role without update would 403 either way and prove
// nothing about which permission the gate reads (.claude/rules/test-data.md §SECOND RULE).
//
// `platform:access` does NOT exist on this build (same finding as the catalog-link fixture), so the
// Manager account type is what lets it sign in. Same no-hardcode contract: the role id / email are
// business keys; the runtime user id lands in aliases.<env>.json.
export const RETURN_AGENT_EXCLUDED_PERMISSION = 'return:authorize';
export const RETURN_AGENT_EXCLUDED_PERMISSIONS = [RETURN_AGENT_EXCLUDED_PERMISSION];
export const RETURN_AGENT_REQUIRED_PERMISSIONS = ['return:access', 'return:read', 'return:update'];

export const RETURN_AGENT_ROLE = {
  role_id: 'AGENT-TEST-Return-Agent-NoAuthorize',
  role_name: 'AGENT-TEST-Return-Agent-NoAuthorize',
  description: 'AGENT-TEST back-office role for VCST-5883: can open, read and edit returns (return:access/read/update) but EXCLUDES return:authorize, so the per-line approve/decline endpoint must refuse it. Holds update on purpose — the permission a mis-wired gate would check instead. Safe to delete.',
  permissions: [...RETURN_AGENT_REQUIRED_PERMISSIONS],
};

export const RETURN_AGENT_ACCOUNT = {
  aliasName: 'RETURNS_AGENT_NO_AUTHORIZE',
  email: 'AGENT-TEST-return-agent-noauth@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RETURNS_AGENT_NO_AUTHORIZE_PASSWORD',
};

/** The decision endpoint the --verify probe calls with the restricted token (dummy id — see the seeder). */
export const RETURN_AUTHORIZE_ENDPOINT = (id) => `/api/return/${encodeURIComponent(id)}/authorize`;
export const RETURN_SEARCH_ENDPOINT = '/api/return/search';

export function assertReturnAgentRolePermissions(permissions = RETURN_AGENT_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: RETURN_AGENT_REQUIRED_PERMISSIONS,
    excluded: RETURN_AGENT_EXCLUDED_PERMISSIONS,
    label: 'return agent (no authorize)',
  });
}

// ============================================================================
// VCST-6260 — Admin shell global search (Ctrl+K) provider RBAC (SHELL_SEARCH_NOREAD / SHELL_SEARCH_READ)
// ============================================================================
//
// vc-platform PR #3134 adds a global search to the Admin shell with providers for menu, apps, settings,
// users and roles, each scoped by permissions. The Settings provider is shown on platform:setting:access
// but its data call (GET /api/platform/settings/v2/global/schema) needs platform:setting:read; the users
// and roles providers have the same split (platform:security:access vs platform:security:read, which is
// also what users/roles search require). So the pair below differs in EXACTLY the two read permissions:
//   NOREAD = base                                   → provider groups may appear, their data calls 403
//   READ   = base + setting:read + security:read    → the same groups return results
// An implementation that hides the group, shows "Search failed", or leaks results gives a different
// observation on NOREAD, and READ is the control that the group works at all for a non-admin.
// Base = setting:access + security:access + catalog:access: Catalog is the ONE business menu item both
// accounts can see; order:access and pricing:access are absent so Orders/Pricing must NOT appear in the
// menu provider's results for either account.
//
// Permission names read live on vcptcore-qa1 2026-10-21 (platform 3.1087.0-pr-3134-a3d2) from
// GET /api/platform/security/permissions. `platform:access` does NOT exist on this build (same finding as
// the catalog-link and return-agent fixtures), so it cannot be granted; userType Manager is what lets the
// accounts sign in to the back office. Both accounts share one password secret (SHELL_SEARCH_PASSWORD).
export const SHELL_SEARCH_READ_PERMISSIONS = ['platform:setting:read', 'platform:security:read'];
export const SHELL_SEARCH_BASE_PERMISSIONS = ['platform:setting:access', 'platform:security:access', 'catalog:access'];
// Never granted to either account: the other business menu items, and every settings/security WRITE.
export const SHELL_SEARCH_NEVER_PERMISSIONS = [
  'order:access', 'pricing:access',
  'platform:setting:update',
  'platform:security:create', 'platform:security:update', 'platform:security:delete',
];

export const SHELL_SEARCH_NOREAD_REQUIRED_PERMISSIONS = [...SHELL_SEARCH_BASE_PERMISSIONS];
export const SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSIONS = [...SHELL_SEARCH_READ_PERMISSIONS, ...SHELL_SEARCH_NEVER_PERMISSIONS];
export const SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSION = 'platform:setting:read';
export const SHELL_SEARCH_NOREAD_ROLE = {
  role_id: 'AGENT-TEST-Shell-Search-NoRead',
  role_name: 'AGENT-TEST-Shell-Search-NoRead',
  description: 'AGENT-TEST back-office role for VCST-6260 (Admin shell global search): platform:setting:access + platform:security:access + catalog:access, EXCLUDES platform:setting:read and platform:security:read (and order/pricing access). The settings/users/roles providers are visible by access but their data calls must not return results. Differs from AGENT-TEST-Shell-Search-Read by exactly the two read permissions. Safe to delete.',
  permissions: [...SHELL_SEARCH_NOREAD_REQUIRED_PERMISSIONS],
};
export const SHELL_SEARCH_NOREAD_ACCOUNT = {
  aliasName: 'SHELL_SEARCH_NOREAD',
  email: 'AGENT-TEST-shell-search-noread@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'SHELL_SEARCH_PASSWORD',
};

export const SHELL_SEARCH_READ_REQUIRED_PERMISSIONS = [...SHELL_SEARCH_BASE_PERMISSIONS, ...SHELL_SEARCH_READ_PERMISSIONS];
export const SHELL_SEARCH_READ_EXCLUDED_PERMISSIONS = [...SHELL_SEARCH_NEVER_PERMISSIONS];
export const SHELL_SEARCH_READ_EXCLUDED_PERMISSION = 'order:access';
export const SHELL_SEARCH_READ_ROLE = {
  role_id: 'AGENT-TEST-Shell-Search-Read',
  role_name: 'AGENT-TEST-Shell-Search-Read',
  description: 'AGENT-TEST back-office role for VCST-6260 (Admin shell global search): the NoRead base PLUS platform:setting:read and platform:security:read, still no order/pricing access and no settings/security write. Control pair: settings/users/roles providers must return results. Safe to delete.',
  permissions: [...SHELL_SEARCH_READ_REQUIRED_PERMISSIONS],
};
export const SHELL_SEARCH_READ_ACCOUNT = {
  aliasName: 'SHELL_SEARCH_READ',
  email: 'AGENT-TEST-shell-search-read@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'SHELL_SEARCH_PASSWORD',
};

/** Data calls of the settings / users / roles providers — the --verify probe expects 403 vs 200 per account. */
export const SETTINGS_SCHEMA_ENDPOINT = '/api/platform/settings/v2/global/schema';
export const USERS_SEARCH_ENDPOINT = '/api/platform/security/users/search';
export const ROLES_SEARCH_ENDPOINT = '/api/platform/security/roles/search';
export const SHELL_SEARCH_EXPECTED_STATUS = {
  SHELL_SEARCH_NOREAD: { settingsSchema: 403, usersSearch: 403, rolesSearch: 403 },
  SHELL_SEARCH_READ: { settingsSchema: 200, usersSearch: 200, rolesSearch: 200 },
};

export function assertShellSearchNoReadRolePermissions(permissions = SHELL_SEARCH_NOREAD_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: SHELL_SEARCH_NOREAD_REQUIRED_PERMISSIONS,
    excluded: SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSIONS,
    label: 'shell search no-read (VCST-6260)',
  });
}
export function assertShellSearchReadRolePermissions(permissions = SHELL_SEARCH_READ_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: SHELL_SEARCH_READ_REQUIRED_PERMISSIONS,
    excluded: SHELL_SEARCH_READ_EXCLUDED_PERMISSIONS,
    label: 'shell search read (VCST-6260)',
  });
}

// ============================================================================
// IMP-038 (suite 082) — impersonation operator whose loginOnBehalf comes from ONE global role
// ============================================================================
//
// IMP-038 proves that REMOVING platform:security:loginOnBehalf from a role stops the storefront
// silent impersonation flow after a fresh sign-in. The case needs (1) a role that holds the
// permission and (2) a storefront Customer whose ONLY source of the permission is that role —
// assigned globally on the user, not through an organization membership. If the account got
// loginOnBehalf from anywhere else (an org-scoped org-maintainer role, isAdministrator) the removal
// would change nothing and the second half of the case could not fail. So: no organization, no
// membership, no other role, isAdministrator=false.
//
// A global loginOnBehalf role with no organization relation to the target is enough for the
// impersonate grant (kb KB-28DB8660). Customer + a personal Contact + storeId B2B-store is the
// shape aliases.json AGENT_TEST_IMP_CUSTOMER declares for a storefront sign-in. Email and role
// name are the business keys the suite already uses; the runtime user/contact ids land in
// aliases.<env>.json. The case's own Cleanup deletes both — re-seed with `--only
// AGENT_TEST_IMP_CUSTOMER` before the next run.
//
// VCST-6608 (vc-platform#3191 + vc-module-store#201): loginOnBehalf must carry a store scope — the
// impersonate grant is allowed only when the target's StoreId is in the operator's scoped grants, and an
// unscoped grant answers 403. So the role scopes it to STORE_ID (the store the operator and its targets
// live on). PUT /roles drops scopes on create (VCST-7161): the seeder re-PUTs by id and reads it back.
export const IMP_OPERATOR_REQUIRED_PERMISSIONS = ['platform:security:loginOnBehalf'];
export const IMP_OPERATOR_ROLE = {
  role_id: 'AGENT-TEST-imp-role',
  role_name: 'AGENT-TEST-imp-role',
  description: 'Test role for impersonation regression — safe to delete',
  permissions: [...IMP_OPERATOR_REQUIRED_PERMISSIONS],
  storeScopes: { 'platform:security:loginOnBehalf': [STORE_TOKEN] },
};
export const IMP_OPERATOR_ACCOUNT = {
  aliasName: 'AGENT_TEST_IMP_CUSTOMER',
  email: 'agent-test-imp-customer@test-agent.com',
  userType: 'Customer',
  isAdministrator: false,
  passwordVar: 'DEFAULT_TEST_PASSWORD',
  // Personal storefront contact (no organization): created first, linked through memberId.
  contact: { firstName: 'Agent Test', lastName: 'Impersonation Customer' },
};

/** Personal Contact body for an account that declares `contact` (POST /api/members). */
export function contactBodyFor(account) {
  const { firstName, lastName } = account.contact;
  const fullName = `${firstName} ${lastName}`;
  return {
    memberType: 'Contact', firstName, lastName, fullName, name: fullName,
    emails: [account.email], status: 'Approved', timeZone: 'America/New_York', defaultLanguage: 'en-US', currencyCode: 'USD',
  };
}

export function assertImpOperatorRolePermissions(permissions = IMP_OPERATOR_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: IMP_OPERATOR_REQUIRED_PERMISSIONS,
    excluded: [],
    label: 'impersonation operator (IMP-038)',
  });
  // The role must hold loginOnBehalf and NOTHING else: IMP-038 removes that one permission and
  // expects the silent flow to stop, so a second permission would only blur what was removed.
  const extra = permissions.filter((p) => !IMP_OPERATOR_REQUIRED_PERMISSIONS.includes(p));
  if (extra.length) throw new Error(`impersonation operator (IMP-038) role must hold only ${IMP_OPERATOR_REQUIRED_PERMISSIONS.join(', ')} — extra: ${extra.join(', ')}`);
}

// ============================================================================
// Task Management read-only fixture (suite 085 TASK-016, persona RESTRICTED_USER)
// ============================================================================
// A back-office (Manager) account that may OPEN the Tasks app and READ tasks but holds no task write
// permission, so the create gate is decidable: the Add/Create control must be absent or disabled and
// POST /api/task-management must answer 403 for this token. Permission names were read live from
// GET /api/platform/security/permissions (TaskManagement group: task:access, task:read, task:create,
// task:update, task:delete, task:finish, task:attachment:management).
export const TASK_READONLY_REQUIRED_PERMISSIONS = ['task:access', 'task:read'];
export const TASK_READONLY_EXCLUDED_PERMISSIONS = ['task:create', 'task:update', 'task:delete', 'task:finish', 'task:attachment:management'];
export const TASK_READONLY_EXCLUDED_PERMISSION = 'task:create';
export const TASK_READONLY_ROLE = {
  role_id: 'AGENT-TEST-Task-ReadOnly',
  role_name: 'AGENT-TEST-Task-ReadOnly',
  description: 'AGENT-TEST back-office role for suite 085 TASK-016: task:access + task:read only, EXCLUDES task:create (and every other task write) so the Tasks app opens but creating a task is refused. isAdministrator=false. Safe to delete.',
  permissions: [...TASK_READONLY_REQUIRED_PERMISSIONS],
};
export const TASK_READONLY_ACCOUNT = {
  aliasName: 'RESTRICTED_USER',
  email: 'AGENT-TEST-task-readonly@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'RESTRICTED_USER_PASSWORD',
};
export function assertTaskReadOnlyRolePermissions(permissions = TASK_READONLY_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: TASK_READONLY_REQUIRED_PERMISSIONS,
    excluded: TASK_READONLY_EXCLUDED_PERMISSIONS,
    label: 'task management read-only (085 TASK-016)',
  });
}

// ============================================================================
// STANDING back-office fixtures (sprint 26-24): ORD_READONLY_USER (VCST-7115 ORDA-126) and
// STORE_SCOPED_ADMIN (VCST-7106 STORE-076..078)
// ============================================================================
//
// STANDING, not per-run: no AGENT-TEST- prefix, so an AGENT-TEST sweep (`/qa-regression --teardown`)
// never removes them. Names follow the role registry's standing convention (scripts/lib/user-roles.mjs
// keys; test-data/b2b/roles.csv kebab role ids + sentence-case names), with a `qa-` / `QA ` marker so a
// person reading the stand's role list sees they are test-owned. Only `npm run seed:rbac:teardown`
// (optionally `--only <alias>`) deletes them. Permission universe read live on vcst 2026-12-09
// (VirtoCommerce.Orders 3.1025.0-pr-516, VirtoCommerce.Store 3.1019.0) from GET
// /api/platform/security/permissions: order:read/update/delete take OnlyOrderResponsibleScope /
// OrderSelectedStoreScope; store:read/update/delete take StoreSelectedScope; store:access none.

export const STANDING_MARKER = 'qa-';

// ORD_READONLY_USER — the minimum to sign in (Manager account type) and read orders: order:read, GLOBAL
// (unscoped) so the reader sees any order's payments. Holds NOTHING else. ORDA-126 asserts 403 on
// DELETE api/order/payments?ids=…; any permission below would let that case pass vacuously (or let a
// broken gate delete the payment), so the role is exactly [order:read] and every one is checked absent.
export const ORD_READONLY_REQUIRED_PERMISSIONS = ['order:read'];
export const ORD_READONLY_EXCLUDED_PERMISSIONS = [
  'order:delete', 'order:update', 'order:create', 'order:update_shipments', 'order:capture_payment',
  'order:refund', 'order:payment:execute_callback', 'paymentplan:manage',
  'order-management:create', 'order-management:update', 'order-management:delete',
  'payment:update',
];
export const ORD_READONLY_EXCLUDED_PERMISSION = 'order:delete';
export const ORD_READONLY_ROLE = {
  role_id: 'qa-order-reader',
  role_name: 'QA Order reader',
  description: 'STANDING QA back-office role (VCST-7115 ORDA-126): order:read only (global), NO order/payment create, update or delete of any kind. Seeded by seed:rbac; removed only by seed:rbac:teardown.',
  permissions: [...ORD_READONLY_REQUIRED_PERMISSIONS],
  exactPermissions: true,
};
export const ORD_READONLY_ACCOUNT = {
  aliasName: 'ORD_READONLY_USER',
  email: 'qa-order-reader@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'ORD_READONLY_USER_PASSWORD',
  standing: true,
};
export const ORDER_SEARCH_ENDPOINT = '/api/order/customerOrders/search';
export const ORDER_PAYMENTS_DELETE_ENDPOINT = (id) => `/api/order/payments?ids=${encodeURIComponent(id)}`;

export function assertOrdReadOnlyRolePermissions(permissions = ORD_READONLY_ROLE.permissions) {
  assertPermissionSet(permissions, {
    required: ORD_READONLY_REQUIRED_PERMISSIONS,
    excluded: ORD_READONLY_EXCLUDED_PERMISSIONS,
    label: 'order reader (ORDA-126)',
  });
  const extra = permissions.filter((p) => !ORD_READONLY_REQUIRED_PERMISSIONS.includes(p));
  if (extra.length) throw new Error(`order reader (ORDA-126) role must hold exactly ${ORD_READONLY_REQUIRED_PERMISSIONS.join(', ')} — extra: ${extra.join(', ')}`);
}

// STORE_SCOPED_ADMIN — store:read + store:update, BOTH scoped (StoreSelectedScope) to ONE dedicated
// store. SECOND RULE: own vs foreign must be a real divergent pair, and a broken gate must never
// overwrite a shared store — so BOTH stores are dedicated fixtures this seeder owns (the cases patch
// them and restore a harmless field). They copy the env's {{STORE_ID}} store's catalog, language and
// currency at seed time (read only), and answer to a non-live URL so domain-based store resolution of
// the live storefront is never taken over (same rule as the barcode store).
export const SCOPED_ADMIN_OWN_STORE = {
  aliasField: 'own_store_id',
  id: 'QA-SCOPED-ADMIN-OWN',
  name: 'QA Scoped Admin - own store',
  url: 'https://qa-scoped-admin-own.example.com',
};
export const SCOPED_ADMIN_FOREIGN_STORE = {
  aliasField: 'foreign_store_id',
  id: 'QA-SCOPED-ADMIN-FOREIGN',
  name: 'QA Scoped Admin - foreign store',
  url: 'https://qa-scoped-admin-foreign.example.com',
};
export const FIXTURE_STORES = [SCOPED_ADMIN_OWN_STORE, SCOPED_ADMIN_FOREIGN_STORE];

export const STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS = ['store:read', 'store:update'];
export const STORE_SCOPED_ADMIN_EXCLUDED_PERMISSIONS = ['store:create', 'store:delete'];
export const STORE_SCOPED_ADMIN_EXCLUDED_PERMISSION = 'store:delete';
export const STORE_SCOPED_ADMIN_ROLE = {
  role_id: 'qa-store-scoped-admin',
  role_name: 'QA Store-scoped admin',
  description: `STANDING QA back-office role (VCST-7106 STORE-076..078): store:read + store:update, both scoped (StoreSelectedScope) to ${SCOPED_ADMIN_OWN_STORE.id} only; no store:create / store:delete. Seeded by seed:rbac; removed only by seed:rbac:teardown.`,
  permissions: [...STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS],
  storeScopes: { 'store:read': [SCOPED_ADMIN_OWN_STORE.id], 'store:update': [SCOPED_ADMIN_OWN_STORE.id] },
  exactPermissions: true,
};
export const STORE_SCOPED_ADMIN_ACCOUNT = {
  aliasName: 'STORE_SCOPED_ADMIN',
  email: 'qa-store-scoped-admin@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'STORE_SCOPED_ADMIN_PASSWORD',
  storeId: SCOPED_ADMIN_OWN_STORE.id,
  stores: FIXTURE_STORES,
  standing: true,
};
export const STORE_BY_ID_ENDPOINT = (id) => `/api/stores/${encodeURIComponent(id)}`;

/** POST /api/stores body for a dedicated fixture store, copying the env store's resolution roots. Pure. */
export function buildFixtureStoreBody(store, source) {
  if (!source?.catalog) throw new Error('buildFixtureStoreBody: source store has no catalog');
  if (!source.defaultLanguage || !source.defaultCurrency) throw new Error('buildFixtureStoreBody: source store has a null default language/currency');
  return {
    id: store.id, name: store.name, storeState: 'Open',
    catalog: source.catalog,
    defaultLanguage: source.defaultLanguage, languages: [source.defaultLanguage],
    defaultCurrency: source.defaultCurrency, currencies: [source.defaultCurrency],
    url: store.url, email: source.email || 'noreply@example.com',
    timeZone: source.timeZone ?? null,
    mainFulfillmentCenterId: source.mainFulfillmentCenterId ?? null,
  };
}

/** The decidability contract of STORE_SCOPED_ADMIN (SECOND RULE). [] = the pair still decides. Pure. */
export function storeScopedAdminProblems(role = STORE_SCOPED_ADMIN_ROLE, account = STORE_SCOPED_ADMIN_ACCOUNT) {
  const p = [];
  try { assertPermissionSet(role.permissions, { required: STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS, excluded: STORE_SCOPED_ADMIN_EXCLUDED_PERMISSIONS, label: 'store-scoped admin (STORE-076..078)' }); }
  catch (e) { p.push(e.message); }
  const extra = role.permissions.filter((x) => !STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS.includes(x));
  if (extra.length) p.push(`store-scoped admin role must hold exactly ${STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS.join(', ')} — extra: ${extra.join(', ')}`);
  const own = SCOPED_ADMIN_OWN_STORE.id; const foreign = SCOPED_ADMIN_FOREIGN_STORE.id;
  if (own === foreign) p.push('own and foreign store are the same store — the pair decides nothing');
  for (const perm of STORE_SCOPED_ADMIN_REQUIRED_PERMISSIONS) {
    const scoped = role.storeScopes?.[perm] || [];
    if (scoped.length !== 1 || scoped[0] !== own) p.push(`${perm} must be scoped to exactly [${own}], got [${scoped.join(', ')}] — an unscoped grant reaches every store`);
    if (scoped.includes(foreign)) p.push(`${perm} is scoped to the foreign store ${foreign}`);
  }
  if (account.storeId !== own) p.push(`account storeId must be the own store ${own}`);
  if (account.isAdministrator !== false) p.push('isAdministrator must be false (an administrator bypasses the scope)');
  return p;
}

// ORD_MANAGER_USER / ORD_MANAGER_SCOPED_USER (VCST-7107, 050c ORD-GQL: xAPI changeOrderStatus). Not reused
// from the stand: its built-in "Order Manager" also holds order:create + order:delete with order:read scoped to
// one store, and "B2B Order Manager" scopes order:update to {{STORE_ID}} among a dozen other permissions — neither
// is the exact grant, and seed:rbac had no order-manager role. Both roles hold exactly order:read (global) +
// order:update; the scoped one restricts order:update with OrderSelectedStoreScope to ONE dedicated store.
//
// ACCESS comes first. changeOrderStatus authorises in two steps (vc-module-x-order, VCST-7107 PR #60, in
// release 3.1020.0): CanAccessOrder — an Administrator reaches any order, anyone else only an order whose
// customerId is their own user id or whose organization they belong to (order:read / order:update do NOT
// widen that) — then CanChangeOrderStatus — an Administrator or a GLOBAL order:update may set any Order.Status
// value; everyone else, a store-scoped order:update included, gets the storefront transitions only
// (New/Pending -> Cancelled). So each fixture order is OWNED by the manager that probes it: ownership opens the
// door and grants nothing more (an owner without global order:update is the storefront case).
//
// SECOND RULE — what decides by default: the SAME transition (New -> Processing) on an order each manager
// can reach: global changes it, scoped is refused with a ValidationError; the scoped manager's Cancelled control
// proves the refusal is the transition rule, not a missing access. What does NOT decide by default: in-scope
// vs out-of-scope store. x-order honours no store scope unless a solution overrides
// CanChangeOrderStatusAuthorizationHandler.CanChangeAnyStatusAsync, so ORD_SCOPE_ORDER_IN and _OUT behave the
// same; the pair is kept for that override and the case must not expect IN to change on a stock build.
// The cases change the status; a re-seed resets every fixture order to start_status (FIFTH RULE: nothing but
// the cases moves these orders, so a seeded fixture plus a Cleanup that restores start_status is sound).
export const ORDER_MANAGER_REQUIRED_PERMISSIONS = ['order:read', 'order:update'];
export const ORDER_MANAGER_EXCLUDED_PERMISSIONS = [
  'order:delete', 'order:create', 'order:update_shipments', 'order:capture_payment', 'order:refund',
  'order:payment:execute_callback', 'paymentplan:manage',
  'order-management:create', 'order-management:update', 'order-management:delete', 'payment:update',
];
export const ORDER_MANAGER_EXCLUDED_PERMISSION = 'order:delete';
export const ORDER_SCOPE_IN_STORE = { aliasField: 'in_scope_store_id', id: 'QA-ORDER-SCOPE-IN', name: 'QA Order scope - in-scope store', url: 'https://qa-order-scope-in.example.com' };
export const ORDER_SCOPE_OUT_STORE = { aliasField: 'out_of_scope_store_id', id: 'QA-ORDER-SCOPE-OUT', name: 'QA Order scope - out-of-scope store', url: 'https://qa-order-scope-out.example.com' };
export const ORDER_SCOPE_STORES = [ORDER_SCOPE_IN_STORE, ORDER_SCOPE_OUT_STORE];
export const ORDER_FIXTURE_START_STATUS = 'New';
/** The status a --verify probe sets and then restores: an Order.Status key outside the storefront transitions. */
export const ORDER_FIXTURE_PROBE_STATUS = 'Processing';
/** The one storefront transition (New/Pending -> Cancelled) every caller who can reach the order may make. */
export const ORDER_FIXTURE_STOREFRONT_STATUS = 'Cancelled';
export const ORDER_STOREFRONT_FROM = ['New', 'Pending'];
/** Release of vc-module-x-order that carries VCST-7107 (PR #60, merged before the 3.1020.0 tag). */
export const XORDER_VCST7107_RELEASE = '3.1020.0';
export const XORDER_VCST7107_PR = 60;
// expect: the verdict of the New -> Processing probe on a stock VCST-7107 build ('changed' | 'refused').
export const ORDER_MANAGER_ORDERS = [
  { aliasName: 'ORD_MANAGER_ORDER', number: 'QA-ORDMGR-001', store: ORDER_SCOPE_OUT_STORE, expect: 'changed' },
];
export const ORDER_SCOPE_ORDERS = [
  { aliasName: 'ORD_SCOPE_ORDER_IN', number: 'QA-ORDSCOPE-IN-001', store: ORDER_SCOPE_IN_STORE, expect: 'refused', storefrontControl: true },
  { aliasName: 'ORD_SCOPE_ORDER_OUT', number: 'QA-ORDSCOPE-OUT-001', store: ORDER_SCOPE_OUT_STORE, expect: 'refused' },
];

/** True / false when the deployed XOrder version decides it, null when it cannot (a PR build of another PR). Pure. */
export function xorderHasVcst7107(version) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-(.+))?$/.exec(String(version || '').trim());
  if (!m) return null;
  const pr = m[4] ? /(?:^|-)pr-(\d+)(?:-|$)/.exec(m[4]) : null;
  if (pr && Number(pr[1]) === XORDER_VCST7107_PR) return true;
  const [a, b, c] = m.slice(1, 4).map(Number);
  const [ra, rb, rc] = XORDER_VCST7107_RELEASE.split('.').map(Number);
  const atLeast = a !== ra ? a > ra : b !== rb ? b > rb : c >= rc;
  if (!m[4]) return atLeast;
  // A pre-release built from another branch: older than the release ⇒ certainly without; otherwise unknown.
  return atLeast ? null : false;
}

export const ORDER_MANAGER_ROLE = {
  role_id: 'qa-order-manager',
  role_name: 'QA Order manager',
  description: 'STANDING QA back-office role (VCST-7107): order:read + order:update, both GLOBAL; no order create/delete, no payment write. Seeded by seed:rbac; removed only by seed:rbac:teardown.',
  permissions: [...ORDER_MANAGER_REQUIRED_PERMISSIONS],
  exactPermissions: true,
};
export const ORDER_MANAGER_ACCOUNT = {
  aliasName: 'ORD_MANAGER_USER',
  email: 'qa-order-manager@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'ORD_MANAGER_USER_PASSWORD',
  orders: ORDER_MANAGER_ORDERS,
  standing: true,
};
export const ORDER_MANAGER_SCOPED_ROLE = {
  role_id: 'qa-order-manager-scoped',
  role_name: 'QA Order manager (store-scoped)',
  description: `STANDING QA back-office role (VCST-7107): order:read GLOBAL + order:update scoped (OrderSelectedStoreScope) to ${ORDER_SCOPE_IN_STORE.id} only; no order create/delete, no payment write. Seeded by seed:rbac; removed only by seed:rbac:teardown.`,
  permissions: [...ORDER_MANAGER_REQUIRED_PERMISSIONS],
  storeScopes: { 'order:update': [ORDER_SCOPE_IN_STORE.id] },
  scopeTypes: { 'order:update': 'OrderSelectedStoreScope' },
  exactPermissions: true,
};
export const ORDER_MANAGER_SCOPED_ACCOUNT = {
  aliasName: 'ORD_MANAGER_SCOPED_USER',
  email: 'qa-order-manager-scoped@test.virtocommerce.com',
  userType: 'Manager',
  isAdministrator: false,
  passwordVar: 'ORD_MANAGER_SCOPED_USER_PASSWORD',
  stores: ORDER_SCOPE_STORES,
  orders: ORDER_SCOPE_ORDERS,
  standing: true,
};
/** The xAPI mutation as suite 050c writes it (inline command). JSON.stringify quotes and escapes both values. */
export const changeOrderStatusMutation = (orderId, status) =>
  `mutation { changeOrderStatus(command: { orderId: ${JSON.stringify(orderId)}, status: ${JSON.stringify(status)} }) }`;

/** POST /api/order/customerOrders body for a dedicated status fixture: owned by the probing manager, no line. Pure. */
export function buildFixtureOrderBody(order, { currency, ownerId, ownerName }) {
  if (!ownerId) throw new Error(`order ${order.number}: an owner user id is required (CanAccessOrder reaches only an own order)`);
  return {
    number: order.number, storeId: order.store.id, storeName: order.store.name,
    customerId: ownerId, customerName: ownerName,
    currency, status: ORDER_FIXTURE_START_STATUS, organizationId: null, isPrototype: false, items: [],
  };
}

/** The decidability contract of the two order-manager fixtures (SECOND RULE). [] = still decides. Pure. */
export function orderManagerProblems() {
  const p = [];
  for (const [role, label] of [[ORDER_MANAGER_ROLE, 'global'], [ORDER_MANAGER_SCOPED_ROLE, 'scoped']]) {
    try { assertPermissionSet(role.permissions, { required: ORDER_MANAGER_REQUIRED_PERMISSIONS, excluded: ORDER_MANAGER_EXCLUDED_PERMISSIONS, label: `order manager (${label})` }); }
    catch (e) { p.push(e.message); }
    const extra = role.permissions.filter((x) => !ORDER_MANAGER_REQUIRED_PERMISSIONS.includes(x));
    if (extra.length) p.push(`order manager (${label}) must hold exactly ${ORDER_MANAGER_REQUIRED_PERMISSIONS.join(', ')} — extra: ${extra.join(', ')}`);
  }
  if (Object.keys(ORDER_MANAGER_ROLE.storeScopes || {}).length) p.push('the global order manager must carry no scope');
  const sc = ORDER_MANAGER_SCOPED_ROLE.storeScopes || {};
  if (Object.keys(sc).join() !== 'order:update') p.push(`the scoped order manager must scope order:update only (order:read stays global), got [${Object.keys(sc)}]`);
  if ((sc['order:update'] || []).join() !== ORDER_SCOPE_IN_STORE.id) p.push(`order:update must be scoped to exactly [${ORDER_SCOPE_IN_STORE.id}], got [${sc['order:update'] || []}]`);
  if (ORDER_MANAGER_SCOPED_ROLE.scopeTypes?.['order:update'] !== 'OrderSelectedStoreScope') p.push('order:update scope type must be OrderSelectedStoreScope');
  const [inO, outO] = ORDER_SCOPE_ORDERS;
  if (inO.store.id !== ORDER_SCOPE_IN_STORE.id || outO.store.id !== ORDER_SCOPE_OUT_STORE.id) p.push('ORD_SCOPE_ORDER_IN / _OUT must sit in the in-scope / out-of-scope store');
  if (ORDER_SCOPE_IN_STORE.id === ORDER_SCOPE_OUT_STORE.id) p.push('in-scope and out-of-scope store are the same — the pair decides nothing');
  const all = [...ORDER_MANAGER_ORDERS, ...ORDER_SCOPE_ORDERS];
  if (new Set(all.map((o) => o.number)).size !== all.length) p.push('two fixture orders share a number');
  if (new Set(all.map((o) => o.aliasName)).size !== all.length) p.push('two fixture orders share an alias');
  if (ORDER_FIXTURE_PROBE_STATUS === ORDER_FIXTURE_START_STATUS) p.push('probe status equals start status — a status change would be unobservable');
  if (!ORDER_STOREFRONT_FROM.includes(ORDER_FIXTURE_START_STATUS)) p.push(`start status ${ORDER_FIXTURE_START_STATUS} is not a storefront "from" status — the Cancelled control would be refused for the wrong reason`);
  if (ORDER_FIXTURE_PROBE_STATUS === ORDER_FIXTURE_STOREFRONT_STATUS) p.push('probe status is the storefront transition — the scoped manager would legitimately make it and the pair would agree');
  // The discriminating pair: one manager's order changes, the other's is refused, on the SAME transition.
  if (!ORDER_MANAGER_ORDERS.some((o) => o.expect === 'changed')) p.push('the global manager owns no order expected to change — global vs scoped decides nothing');
  if (!ORDER_SCOPE_ORDERS.length || ORDER_SCOPE_ORDERS.some((o) => o.expect !== 'refused')) p.push('every scoped-manager order must expect "refused" on a stock VCST-7107 build (x-order honours no store scope by default)');
  if (!ORDER_SCOPE_ORDERS.some((o) => o.storefrontControl)) p.push('no scoped-manager order carries the Cancelled control — a refusal could be a missing access');
  if (ORDER_MANAGER_ACCOUNT.orders !== ORDER_MANAGER_ORDERS || ORDER_MANAGER_SCOPED_ACCOUNT.orders !== ORDER_SCOPE_ORDERS) p.push('each manager must own exactly its own fixture orders (CanAccessOrder reaches an own order only)');
  return p;
}

/** A standing fixture must not carry the AGENT-TEST- prefix an AGENT-TEST sweep deletes. Pure. */
export function standingNameProblems(role, account) {
  const p = [];
  for (const [what, v] of [['email', account.email], ['role_id', role.role_id], ['role_name', role.role_name], ...((account.stores || []).flatMap((s) => [['store id', s.id], ['store name', s.name]]))]) {
    if (String(v).toUpperCase().startsWith(AGENT_PREFIX)) p.push(`${account.aliasName} ${what} "${v}" carries ${AGENT_PREFIX} — a standing fixture would be swept`);
  }
  if (!String(account.email).startsWith(STANDING_MARKER)) p.push(`${account.aliasName} email must start with ${STANDING_MARKER}`);
  return p;
}

/** Every dedicated store this seeder owns — the only store literals a role scope may name. */
export const FIXTURE_STORE_IDS = [...FIXTURE_STORES, ...ORDER_SCOPE_STORES].map((s) => s.id);

const GUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
/** Scan text for a runtime platform GUID that must never be committed to a spec/fixture. */
export function findGuidLeaks(text) {
  return (String(text).match(new RegExp(GUID_RE, 'gi')) || []);
}
