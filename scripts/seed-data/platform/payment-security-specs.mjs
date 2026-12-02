/**
 * scripts/seed-data/platform/payment-security-specs.mjs
 *
 * SINGLE source of truth (side-effect-free) for the back-office accounts VCST-7086 needs — the
 * Payment module's permissions payment:read / payment:update on the Admin SPA (AngularJS) Payment
 * methods widget of a store and its method detail blade (suite 034 STORE-070 / STORE-071). Imported by
 * the seeder (seed-payment-security.mjs) and the drift guard (validate-payment-security-data.mjs);
 * no env load, no network.
 *
 * Three Manager accounts (isAdministrator=false, emailConfirmed, not locked), each with one owned
 * AGENT-TEST role of GLOBAL (unscoped) permissions. The guard fails when two of them stop disagreeing
 * on the permission the link under test reads:
 *
 *   PAY_NOPERM    — store:access + store:read + store:update, NO payment:*. Opens Stores > store, sees
 *                   the widget; the list's POST api/payment/search answers 403 (STORE-070).
 *   PAY_READONLY  — the same + payment:read, NO payment:update. The detail blade opens; Save is not
 *                   usable although store:update is held (STORE-071 negative).
 *   PAY_EDITOR    — store:access + store:read + payment:read + payment:update, NO store:update. Save is
 *                   usable (STORE-071 positive).
 *   READONLY and EDITOR disagree on BOTH payment:update and store:update, in opposite directions, so
 *   "Save follows payment:update, not store:update" fails if the blade still reads store:update.
 *
 * Permission names read live on vcptcore 2026-12-02 from GET /api/platform/security/permissions
 * (VirtoCommerce.Payment 3.1015.0, VirtoCommerce.Store 3.1015.0). What opens the screens, from the
 * modules' Admin SPA source at those tags: the Stores menu item needs store:access; the store blade
 * reads GET api/stores/{id} (store:read); the payment widget has no permission gate; the method list
 * calls POST api/payment/search (payment:read) and sets updatePermission 'payment:update'.
 *
 * No runtime GUID lives here: emails and role names are business keys; the runtime user ids and
 * role ids land in test-data/aliases.<env>.json (writeEnvAliasOverride). Every account's password
 * is the {{DEFAULT_TEST_PASSWORD}} token, resolved at seed time by user-provision.mjs resolvePassword().
 */

export const AGENT_PREFIX = 'AGENT-TEST-';
export const PASSWORD_TOKEN = '{{DEFAULT_TEST_PASSWORD}}';

export const STORE_ACCESS = 'store:access';
export const STORE_READ = 'store:read';
export const STORE_UPDATE = 'store:update';
export const PAYMENT_READ = 'payment:read';
export const PAYMENT_UPDATE = 'payment:update';
/** Every permission the three fixtures are defined by — the seeder skips a stand that lacks one. */
export const ALL_PAYMENT_FIXTURE_PERMISSIONS = [STORE_ACCESS, STORE_READ, STORE_UPDATE, PAYMENT_READ, PAYMENT_UPDATE];

export const NOPERM_ROLE = {
  role_id: 'AGENT-TEST-Payment-NoPerm',
  role_name: 'AGENT-TEST-Payment-NoPerm',
  description: 'AGENT-TEST back-office role for VCST-7086 (Payment methods widget): store:access + store:read + store:update, NO payment:read / payment:update. Safe to delete.',
  permissions: [STORE_ACCESS, STORE_READ, STORE_UPDATE],
};
export const READONLY_ROLE = {
  role_id: 'AGENT-TEST-Payment-ReadOnly',
  role_name: 'AGENT-TEST-Payment-ReadOnly',
  description: 'AGENT-TEST back-office role for VCST-7086 (payment method detail): store:access + store:read + store:update + payment:read, NO payment:update. Safe to delete.',
  permissions: [STORE_ACCESS, STORE_READ, STORE_UPDATE, PAYMENT_READ],
};
export const EDITOR_ROLE = {
  role_id: 'AGENT-TEST-Payment-Editor',
  role_name: 'AGENT-TEST-Payment-Editor',
  description: 'AGENT-TEST back-office role for VCST-7086 (payment method detail Save): store:access + store:read + payment:read + payment:update, NO store:update. Safe to delete.',
  permissions: [STORE_ACCESS, STORE_READ, PAYMENT_READ, PAYMENT_UPDATE],
};
export const ROLES = [NOPERM_ROLE, READONLY_ROLE, EDITOR_ROLE];

/** What each account must and must not hold, as /currentuser reports it. */
export const ACCOUNTS = [
  {
    aliasName: 'PAY_NOPERM',
    email: 'AGENT-TEST-pay-noperm@test.virtocommerce.com',
    role: NOPERM_ROLE,
    required: [...NOPERM_ROLE.permissions],
    excluded: [PAYMENT_READ, PAYMENT_UPDATE],
  },
  {
    aliasName: 'PAY_READONLY',
    email: 'AGENT-TEST-pay-readonly@test.virtocommerce.com',
    role: READONLY_ROLE,
    required: [...READONLY_ROLE.permissions],
    excluded: [PAYMENT_UPDATE],
  },
  {
    aliasName: 'PAY_EDITOR',
    email: 'AGENT-TEST-pay-editor@test.virtocommerce.com',
    role: EDITOR_ROLE,
    required: [...EDITOR_ROLE.permissions],
    excluded: [STORE_UPDATE],
  },
].map((a) => ({ ...a, userType: 'Manager', isAdministrator: false, password: PASSWORD_TOKEN }));

export const CURRENTUSER_ENDPOINT = '/api/platform/security/currentuser';

/** Idempotent role upsert body (PUT /api/platform/security/roles). Global permissions: no scopes. */
export function roleBody(role) {
  return { id: role.role_id, name: role.role_name, description: role.description, permissions: role.permissions.map((name) => ({ name })) };
}

/** POST /api/platform/security/users/create body. `roleRef` = { id, name }. */
export function accountBody(account, { password, storeId, roleRef }) {
  return {
    userName: account.email,
    email: account.email,
    password,
    storeId,
    userType: account.userType,
    isAdministrator: account.isAdministrator,
    emailConfirmed: true,
    roles: roleRef ? [roleRef] : [],
  };
}

/**
 * The decidability contract (SECOND RULE). Returns a list of problems; [] = the three accounts still
 * disagree on every permission a case reads. Pure — the guard calls it on the spec.
 */
export function decidabilityProblems(accounts = ACCOUNTS) {
  const p = [];
  const by = Object.fromEntries(accounts.map((a) => [a.aliasName, a]));
  for (const a of accounts) {
    const granted = new Set(a.role?.permissions || []);
    const missing = a.required.filter((x) => !granted.has(x));
    const leaked = a.excluded.filter((x) => granted.has(x));
    if (missing.length) p.push(`${a.aliasName}: role does not grant required ${missing.join(', ')}`);
    if (leaked.length) p.push(`${a.aliasName}: role grants excluded ${leaked.join(', ')}`);
    if (!granted.has(STORE_ACCESS) || !granted.has(STORE_READ)) p.push(`${a.aliasName}: needs store:access + store:read to open Stores > store`);
    if (a.isAdministrator !== false) p.push(`${a.aliasName}: isAdministrator must be false (an administrator bypasses every check)`);
    if (a.userType !== 'Manager') p.push(`${a.aliasName}: userType must be Manager (back-office account)`);
    if (!a.email.startsWith(AGENT_PREFIX)) p.push(`${a.aliasName}: email must start with ${AGENT_PREFIX}`);
    if (!a.role?.role_name?.startsWith(AGENT_PREFIX)) p.push(`${a.aliasName}: role name must start with ${AGENT_PREFIX}`);
    if (a.password !== PASSWORD_TOKEN) p.push(`${a.aliasName}: password must be the ${PASSWORD_TOKEN} token`);
  }
  const has = (name, perm) => (by[name]?.role?.permissions || []).includes(perm);
  // STORE-070: NOPERM vs READONLY differ on payment:read (and NOPERM holds no payment permission at all).
  if (has('PAY_NOPERM', PAYMENT_READ) || has('PAY_NOPERM', PAYMENT_UPDATE) || !has('PAY_READONLY', PAYMENT_READ)) {
    p.push('payment:read: PAY_READONLY must hold it and PAY_NOPERM must hold no payment permission');
  }
  // STORE-071: READONLY vs EDITOR differ on payment:update AND, in the opposite direction, on store:update.
  if (has('PAY_READONLY', PAYMENT_UPDATE) || !has('PAY_EDITOR', PAYMENT_UPDATE)) p.push('payment:update: PAY_EDITOR must hold it and PAY_READONLY must not');
  if (!has('PAY_READONLY', STORE_UPDATE) || has('PAY_EDITOR', STORE_UPDATE)) p.push('store:update: PAY_READONLY must hold it and PAY_EDITOR must not (else "Save follows payment:update, not store:update" is undecidable)');
  if (!has('PAY_EDITOR', PAYMENT_READ)) p.push('PAY_EDITOR must hold payment:read (the list must open before Save can be checked)');
  const emails = accounts.map((a) => a.email.toLowerCase());
  if (new Set(emails).size !== emails.length) p.push('every fixture must be a different user (distinct emails)');
  const roles = accounts.map((a) => a.role?.role_name);
  if (new Set(roles).size !== roles.length) p.push('every fixture must have its own role');
  return p;
}

const GUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** Runtime GUIDs in a text that must never be committed (spec module, aliases.json entry). */
export function findGuidLeaks(text) { return String(text).match(GUID_RE) || []; }
