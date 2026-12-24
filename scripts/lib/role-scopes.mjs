/**
 * role-scopes.mjs — store-scoped role permissions for seeders (VCST-6608).
 *
 * Since vc-platform#3191 + vc-module-store#201, platform:security:loginOnBehalf must carry a store
 * scope: the impersonate grant on /connect/token is allowed only when the target's StoreId is in the
 * union of the operator's scoped grants; an unscoped grant (org-role grants and Administrators without
 * a scoped role included) answers 403 insufficient_access (kb KB-1BA1478E).
 *
 * Creating a role with PUT /api/platform/security/roles drops assignedScopes; an update of the existing
 * role keeps them (VCST-7161, kb KB-F581A916). So `putScopedRole` PUTs, reads the role back by NAME
 * (GET roles/{name} is the only read that carries permissions, kb KB-49F6B6EF), PUTs again when a scope
 * is missing, and throws when the read-back still lacks it — a scoped role is never assumed.
 *
 * Pure helpers + one async function that takes the caller's api(); importing reads no env.
 */

export const LOGIN_ON_BEHALF = 'platform:security:loginOnBehalf';
export const STORE_SCOPE_TYPE = 'StoreSelectedScope';
/** The Orders module's store scope (order:read / order:update / order:delete) — the same {type, scope, storeId, label} shape. */
export const ORDER_STORE_SCOPE_TYPE = 'OrderSelectedStoreScope';
/** Every scope type that names a store. */
export const STORE_SCOPE_TYPES = [STORE_SCOPE_TYPE, ORDER_STORE_SCOPE_TYPE];

/** One store scope entry — the shape the Admin SPA role editor saves. `type` defaults to StoreSelectedScope. */
export const storeScope = (storeId, type = STORE_SCOPE_TYPE) => ({ type, scope: storeId, storeId, label: storeId });

/** A role permission body: `{ name }`, or `{ name, assignedScopes }` when store ids are given. */
export function permissionBody(name, storeIds = [], type = STORE_SCOPE_TYPE) {
  const ids = [...new Set((storeIds || []).filter(Boolean))];
  return ids.length ? { name, assignedScopes: ids.map((id) => storeScope(id, type)) } : { name };
}

/** The store ids a role's `permName` is scoped to, as read back ([] = unscoped or absent). `types`: which scope types count. */
export function scopedStoresOf(role, permName, types = STORE_SCOPE_TYPES) {
  const p = (role?.permissions || []).find((x) => (x?.name || x?.id) === permName);
  return (p?.assignedScopes || [])
    .filter((s) => types.includes(s?.type))
    .map((s) => s.storeId || s.scope)
    .filter(Boolean);
}

/** Every `{permission → storeIds}` the read-back role is missing. [] = it carries all of them. */
export function missingScopes(role, wanted) {
  const out = [];
  for (const [perm, storeIds] of Object.entries(wanted || {})) {
    const have = scopedStoresOf(role, perm).map((s) => s.toLowerCase());
    const lack = storeIds.filter((s) => !have.includes(String(s).toLowerCase()));
    if (lack.length) out.push(`${perm} lacks StoreSelectedScope ${lack.join(', ')} (has [${have.join(', ')}])`);
  }
  return out;
}

/** `{permission → storeIds}` declared by a role body's permissions. */
export function wantedScopesOf(body) {
  const out = {};
  for (const p of body?.permissions || []) {
    const ids = (p.assignedScopes || []).map((s) => s.storeId || s.scope).filter(Boolean);
    if (ids.length) out[p.name] = ids;
  }
  return out;
}

/**
 * PUT a role body (it MUST carry the pinned `id` and `name`) and make its scopes stick.
 * `getByName(name)` reads the role back (GET /api/platform/security/roles/{name}).
 * Returns { role, puts } — puts = 2 when the first PUT dropped the scopes (VCST-7161).
 */
export async function putScopedRole(api, body, getByName, { dryRun = false, expectStatus = [200, 201, 204] } = {}) {
  if (!body?.id || !body?.name) throw new Error('putScopedRole: the role body needs its pinned id and name (the second PUT is an update by id)');
  const wanted = wantedScopesOf(body);
  await api('PUT', '/api/platform/security/roles', body, { expectStatus });
  if (dryRun) return { role: { id: body.id, name: body.name, permissions: body.permissions }, puts: 1 };
  let role = await getByName(body.name);
  let puts = 1;
  if (role?.id && missingScopes(role, wanted).length) {
    // VCST-7161: the create dropped the scopes; the same body on the existing role id keeps them.
    await api('PUT', '/api/platform/security/roles', { ...body, id: role.id }, { expectStatus });
    role = await getByName(body.name);
    puts = 2;
  }
  if (!role?.id) throw new Error(`PUT role ${body.name} succeeded but reading it back by name finds nothing`);
  const missing = missingScopes(role, wanted);
  if (missing.length) throw new Error(`FIXTURE-GAP: role ${body.name} read back without its scopes after ${puts} PUT(s): ${missing.join('; ')}`);
  return { role, puts };
}

/** Fail loud when the stand does not offer StoreSelectedScope for `permName` (a build without store#201). */
export function assertScopeAvailable(permissionsList, permName = LOGIN_ON_BEHALF, type = STORE_SCOPE_TYPE) {
  const p = (Array.isArray(permissionsList) ? permissionsList : []).find((x) => (x?.name || x?.id) === permName);
  if (!p) throw new Error(`the stand registers no permission ${permName}`);
  const types = (p.availableScopes || []).map((s) => s?.type).filter(Boolean);
  if (!types.includes(type)) throw new Error(`${permName} offers no ${type} on this stand (available: [${types.join(', ')}]) — is vc-module-store with #201 installed?`);
}
