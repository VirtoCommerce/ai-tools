#!/usr/bin/env node
/**
 * scripts/seed-data/platform/seed-payment-security.mjs
 *
 * Provisions the three VCST-7086 back-office accounts (PAY_NOPERM, PAY_READONLY, PAY_EDITOR) —
 * Manager, isAdministrator=false, emailConfirmed, not locked out, storeId {{STORE_ID}}, password
 * {{DEFAULT_TEST_PASSWORD}}, each with its own owned AGENT-TEST role of global (unscoped) permissions.
 * Single source of truth: ./payment-security-specs.mjs.
 *
 * Idempotent find-or-create; existing accounts are reconciled (roles, isAdministrator, userType,
 * emailConfirmed, storeId, lock). Runtime ids → aliases.<env>.json. --verify signs every account in
 * (password grant, no browser) and checks /currentuser: required permissions present, excluded ones
 * absent, not admin; and that the role's permissions carry no scope.
 *
 *   TEST_ENV=vcptcore npm run seed:payment-security -- --verify
 *   TEST_ENV=vcptcore npm run seed:payment-security:teardown
 *
 * Flags: --dry-run, --verbose, --teardown, --verify, --only PAY_EDITOR[,PAY_NOPERM].
 */

import {
  assertSafeTarget, auth, api, log, verbose, DRY_RUN, TEARDOWN, ONLY,
  BACK_URL, STORE_ID, writeEnvAliasOverride, resetSecurityPassword, isLockedOut,
} from '../../lib/seed-common.mjs';
import { accountSet, resolvePassword, passwordSource } from '../../lib/user-provision.mjs';
import {
  ACCOUNTS, ALL_PAYMENT_FIXTURE_PERMISSIONS, CURRENTUSER_ENDPOINT, roleBody, accountBody, decidabilityProblems,
} from './payment-security-specs.mjs';

const VERIFY = process.argv.includes('--verify');
const ONLY_SET = ONLY ? new Set(String(ONLY).split(',').map((x) => x.trim()).filter(Boolean)) : null;
const SELECTED = ONLY_SET ? ACCOUNTS.filter((a) => ONLY_SET.has(a.aliasName)) : ACCOUNTS;

// --- lookups. Users: search to find, GET users/{userName} for the full record. Roles: GET roles/{name},
// because roles/search returns permissions: [] for every role (kb KB-49F6B6EF). ---
async function getRole(name) {
  const r = await api('GET', `/api/platform/security/roles/${encodeURIComponent(name)}`, null, { expectStatus: [200, 204, 404] });
  return r?.id ? r : null;
}
async function findUser(email) {
  const s = await api('POST', '/api/platform/security/users/search', { keyword: email, take: 10 }, { expectStatus: [200, 201] });
  return (s?.results || []).find((u) => (u.userName || '').toLowerCase() === email.toLowerCase()
    || (u.email || '').toLowerCase() === email.toLowerCase()) || null;
}
async function getUser(userName) {
  const u = await api('GET', `/api/platform/security/users/${encodeURIComponent(userName)}`, null, { expectStatus: [200, 204, 404] });
  return u?.id ? u : null;
}
const permsOf = (role) => (role?.permissions || []).map((p) => p.name || p.id).sort();
const scopedPerms = (role) => (role?.permissions || []).filter((p) => (p.assignedScopes || []).length).map((p) => p.name);

async function upsertRole(role) {
  const before = await getRole(role.role_name);
  await api('PUT', '/api/platform/security/roles', roleBody(role), { expectStatus: [200, 201, 204] });
  log(`${before ? '↻ update' : '✓ create'} role ${role.role_name} [${role.permissions.join(', ')}]`);
  if (DRY_RUN) return { id: role.role_id, name: role.role_name };
  const after = await getRole(role.role_name);
  if (!after) throw new Error(`role ${role.role_name} not readable after PUT`);
  const got = permsOf(after).join(','); const want = [...role.permissions].sort().join(',');
  if (got !== want) throw new Error(`role ${role.role_name} holds [${got}] after PUT, expected [${want}]`);
  const scoped = scopedPerms(after);
  if (scoped.length) throw new Error(`role ${role.role_name} carries scoped permission(s) ${scoped.join(', ')} — the fixtures are global`);
  return { id: after.id, name: after.name };
}

// --- accounts ---
async function ensureAccount(account, roleRef) {
  const password = resolvePassword(account.password);
  const existing = await findUser(account.email);
  if (!existing) {
    const res = await api('POST', '/api/platform/security/users/create', accountBody(account, { password, storeId: STORE_ID, roleRef }));
    if (res && res.succeeded === false) throw new Error(`create ${account.email}: ${JSON.stringify(res.errors)}`);
    if (DRY_RUN) { log(`✓ create account (dry) ${account.email}`); return null; }
    accountSet(account.email, password);
    const fresh = await findUser(account.email);
    if (!fresh?.id) throw new Error(`created ${account.email} but could not resolve its id`);
    log(`✓ create account ${account.email} (${fresh.id}) — Manager, isAdministrator=false, store ${STORE_ID}, roles [${roleRef.name}]`);
    await reconcile(fresh, account, roleRef); // in case users/create dropped emailConfirmed
    return fresh.id;
  }
  if (!DRY_RUN) await reconcile(existing, account, roleRef);
  return existing.id;
}

/** Make an existing account match the spec exactly. lockoutEnabled is not reconciled (see seed-mcp-security.mjs). */
async function reconcile(found, account, roleRef) {
  const full = (await getUser(account.email)) || found;
  const fixes = [];
  const roleNames = (full.roles || []).map((r) => r.name).sort().join(',');
  if (roleNames !== roleRef.name) { full.roles = [roleRef]; fixes.push(`roles [${roleNames}]→[${roleRef.name}]`); }
  if (full.isAdministrator) { full.isAdministrator = false; fixes.push('isAdministrator→false'); }
  if (full.userType !== account.userType) { full.userType = account.userType; fixes.push(`userType→${account.userType}`); }
  if (full.emailConfirmed !== true) { full.emailConfirmed = true; fixes.push('emailConfirmed→true'); }
  if (full.storeId !== STORE_ID) { full.storeId = STORE_ID; fixes.push(`storeId→${STORE_ID}`); }
  if (fixes.length) {
    await api('PUT', '/api/platform/security/users', full, { expectStatus: [200, 204] });
    log(`↻ reconciled ${account.email}: ${fixes.join(', ')}`);
  } else verbose(`↻ reuse ${account.email} (${found.id})`);
  if (isLockedOut(full)) {
    await api('POST', `/api/platform/security/users/${encodeURIComponent(found.id)}/unlock`, null, { expectStatus: [200, 204] });
    log(`↻ unlocked ${account.email}`);
  }
}

// --- verification (no browser: password grant + /currentuser + admin record). The password is
// resolved in-process and never printed. ---
async function token(email, password) {
  const res = await fetch(`${BACK_URL}/connect/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'password', username: email, password, scope: 'offline_access' }),
  });
  return res.ok ? (await res.json()).access_token : { status: res.status };
}

async function verifyAccount(account, roleRef) {
  const pw = resolvePassword(account.password);
  let tok = await token(account.email, pw);
  if (typeof tok !== 'string' && passwordSource(account.password).kind === 'env') {
    log(`  ⚠ ${account.email}: /connect/token ${tok.status} — re-applying {{DEFAULT_TEST_PASSWORD}} once`);
    await resetSecurityPassword(api, account.email, pw);
    accountSet(account.email, pw);
    tok = await token(account.email, pw);
  }
  if (typeof tok !== 'string') { log(`  ✗ ${account.aliasName}: /connect/token ${tok.status}`); return false; }
  const me = await (await fetch(`${BACK_URL}${CURRENTUSER_ENDPOINT}`, { headers: { Authorization: `Bearer ${tok}` } })).json().catch(() => null);
  const perms = new Set(me?.permissions || []);
  const missing = account.required.filter((p) => !perms.has(p));
  const leaked = account.excluded.filter((p) => perms.has(p));
  const u = (await getUser(account.email)) || {};
  const roles = (u.roles || []).map((r) => r.name).sort().join(',');
  const scoped = scopedPerms(await getRole(roleRef.name));
  const ok = !missing.length && !leaked.length && me?.isAdministrator === false && !scoped.length
    && u.emailConfirmed === true && !isLockedOut(u) && roles === roleRef.name && u.storeId === STORE_ID;
  log(`  ${ok ? '✓' : '✗'} ${account.aliasName}: token 200 · roles [${roles}] · store ${u.storeId} · emailConfirmed=${u.emailConfirmed} · locked=${isLockedOut(u)} · `
    + `isAdministrator=${me?.isAdministrator} · scoped [${scoped.join(', ')}] · missing [${missing.join(', ')}] · leaked [${leaked.join(', ')}] · `
    + `effective [${[...perms].sort().join(', ')}]`);
  return ok;
}

// --- teardown (reverse; AGENT-TEST accounts and their own AGENT-TEST roles only) ---
async function teardown() {
  for (const account of [...SELECTED].reverse()) {
    if (await findUser(account.email)) {
      await api('DELETE', `/api/platform/security/users?names=${encodeURIComponent(account.email)}`, null, { expectStatus: [200, 204, 404] });
      log(`✗ deleted account ${account.email}`);
    } else verbose(`account ${account.email} already gone`);
  }
  const roles = [...SELECTED].reverse().map((a) => a.role);
  for (const role of roles) {
    const live = await getRole(role.role_name);
    if (live) {
      await api('DELETE', `/api/platform/security/roles?ids=${encodeURIComponent(live.id)}`, null, { expectStatus: [200, 204, 404] });
      log(`✗ deleted role ${role.role_name}`);
    } else verbose(`role ${role.role_name} already gone`);
  }
  if (DRY_RUN) return;
  const left = [];
  for (const a of SELECTED) if (await findUser(a.email)) left.push(a.email);
  for (const r of roles) if (await getRole(r.role_name)) left.push(r.role_name);
  if (left.length) { log(`⚠ residue: ${left.join(', ')}`); process.exitCode = 1; }
  else log(`✓ teardown zero-residue (${SELECTED.length} account(s) + ${roles.length} role(s))`);
}

async function main() {
  assertSafeTarget();
  if (ONLY_SET && !SELECTED.length) throw new Error(`--only ${ONLY} matched no fixture (${ACCOUNTS.map((a) => a.aliasName).join(', ')})`);
  const spec = decidabilityProblems();
  if (spec.length) throw new Error(`spec is not decidable: ${spec.join('; ')}`);
  await auth();
  if (TEARDOWN) { await teardown(); return; }

  // A stand whose Payment module predates VCST-7086 registers no payment:read / payment:update: skip
  // (exit 0), never seed roles that would carry permissions the platform does not know.
  const known = new Set(((await api('GET', '/api/platform/security/permissions', null, { expectStatus: [200] })) || []).map((p) => p.id || p.name));
  const unknown = ALL_PAYMENT_FIXTURE_PERMISSIONS.filter((p) => !known.has(p));
  if (unknown.length) { log(`⏭ skip — this stand does not register ${unknown.join(', ')} (Payment module older than VCST-7086?)`); return; }

  const roleRefs = {};
  for (const account of SELECTED) roleRefs[account.aliasName] = await upsertRole(account.role);

  for (const account of SELECTED) {
    const roleRef = roleRefs[account.aliasName];
    const id = await ensureAccount(account, roleRef);
    if (id) {
      writeEnvAliasOverride({
        [account.aliasName]: {
          _inline: true, platform_id: id, user_id: id, id, userName: account.email, email: account.email,
          role_id: roleRef.id, role_name: roleRef.name,
        },
      });
      log(`✓ aliases.${process.env.TEST_ENV || 'vcst'}.json: wrote ${account.aliasName}`);
    }
  }
  log(DRY_RUN ? 'DRY RUN complete.' : 'Seed complete.');

  if (VERIFY && !DRY_RUN) {
    log('\n  [verify] sign-in (password grant) + /currentuser + admin record per account');
    const results = [];
    for (const account of SELECTED) results.push(await verifyAccount(account, roleRefs[account.aliasName]));
    const bad = results.filter((x) => !x).length;
    if (bad) { log(`\n✗ ${bad}/${results.length} account(s) FAILED verification`); process.exitCode = 1; }
    else log(`\n✓ all ${results.length} account(s) verified live.`);
  }
}

main().catch((e) => { console.error('SEED FAILED:', e.message); process.exit(1); });
