#!/usr/bin/env node
/**
 * lob-org-fixtures.mjs — per-case CREATOR for Login on behalf with the organization scope (VCST-6608 part 2).
 *
 * Used by cases of suites 008, 031, 049 and 082. Every run creates its own disposable data and removes it:
 *   TEST_ENV=<env> node scripts/seed-data/auth/lob-org-fixtures.mjs create [--users a,b,c] [--out <handle.json>]
 *   TEST_ENV=<env> node scripts/seed-data/auth/lob-org-fixtures.mjs teardown --run <id>
 *
 * Creates: organizations A and B; role ORG (platform:security:loginOnBehalf, scope OrganizationScope),
 * appends that ONE role name to Customer.MembershipRolesWhitelist; and the accounts below.
 *
 *   op          Customer, member of A (default) and B, role ORG in A only          (always created)
 *   opMfa       like op, with two-factor sign-in enabled
 *   tA          member of A
 *   tAB         member of A and B, default organization B
 *   tB          member of B only
 *   tInvited    membership in A: Invited        tRejected  Rejected        tDeleted  Deleted
 *   tLocked     membership in A: locked         tUserLocked  account locked
 *   tManager    member of A, userType Manager
 *   tAdmin      member of A, userType Administrator, isAdministrator
 *   tStrong     member of A with a GLOBAL role holding user-administration permissions (role STRONG);
 *               creating it also creates role MARK (order:read), a harmless role to assign inside a session
 *
 * Without --users every account except opMfa is created. Accounts nobody signs in with (tAdmin, tStrong)
 * get a random password; the others use DEFAULT_TEST_PASSWORD from the env. No password or token is printed.
 * The handle (ids, userNames, role names; no secrets) is printed and, with --out, written to a file.
 */
import '../../lib/sync-stdio.mjs';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertSafeTarget, auth, api, log, STORE_ID } from '../../lib/seed-common.mjs';

const WHITELIST = 'Customer.MembershipRolesWhitelist';
const LOB = 'platform:security:loginOnBehalf';
const PREFIX = 'AGENT-TEST-LOBORG';
const DIR = join(tmpdir(), 'lob-org-fixtures');
const STRONG_PERMISSIONS = ['platform:security:access', 'platform:security:read', 'platform:security:update', 'platform:security:update:role'];

const ROSTER = {
  op: { name: 'Operator', orgs: ['A', 'B'], orgRole: ['A'], defaultOrg: 'A' },
  opMfa: { name: 'Mfaoperator', orgs: ['A', 'B'], orgRole: ['A'], defaultOrg: 'A', account: { twoFactorEnabled: true }, optIn: true },
  tA: { name: 'Active', orgs: ['A'] },
  tAB: { name: 'Twoorgs', orgs: ['A', 'B'], defaultOrg: 'B' },
  tB: { name: 'Otherorg', orgs: ['B'] },
  tInvited: { name: 'Invited', orgs: ['A'], membership: { status: 'Invited' } },
  tRejected: { name: 'Rejected', orgs: ['A'], membership: { status: 'Rejected' } },
  tDeleted: { name: 'Deleted', orgs: ['A'], membership: { status: 'Deleted' } },
  tLocked: { name: 'Orglocked', orgs: ['A'], lockMembership: true },
  tUserLocked: { name: 'Accountlocked', orgs: ['A'], lockAccount: true },
  tManager: { name: 'Manageruser', orgs: ['A'], account: { userType: 'Manager' } },
  tAdmin: { name: 'Adminuser', orgs: ['A'], account: { userType: 'Administrator', isAdministrator: true }, randomPassword: true },
  tStrong: { name: 'Stronger', orgs: ['A'], strong: true, randomPassword: true },
};

const arg = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null);
const q = encodeURIComponent;
const read = (path) => api('GET', path, null, { expectStatus: [200, 204, 404] }).then((r) => (r && r.id ? r : null));
const ledgerPath = (run) => join(DIR, `ledger-${run}.json`);
const save = (led) => { mkdirSync(DIR, { recursive: true }); writeFileSync(ledgerPath(led.run), JSON.stringify(led, null, 2)); };

async function createRole(led, key, permissions) {
  const name = `${PREFIX}-${led.run}-${key}`;
  const body = { id: name, name, description: 'VCST-6608 temporary QA role', permissions };
  led.roles.push({ key, id: name, name }); save(led);
  const scoped = permissions.some((p) => p.assignedScopes?.length);
  await api('PUT', '/api/platform/security/roles', body, { expectStatus: [200, 201, 204] });
  // VCST-7161: a role created by PUT loses its scopes; the same body on the existing role keeps them.
  if (scoped) await api('PUT', '/api/platform/security/roles', body, { expectStatus: [200, 201, 204] });
  const back = await read(`/api/platform/security/roles/${q(name)}`);
  if (!back) throw new Error(`role ${name} cannot be read back`);
  for (const p of permissions) {
    const got = (back.permissions || []).find((x) => x.name === p.name);
    if (!got) throw new Error(`role ${name} lost permission ${p.name}`);
    for (const s of p.assignedScopes || []) {
      if (!(got.assignedScopes || []).some((g) => g.type === s.type)) throw new Error(`BLOCKED: role ${name} has no ${s.type} on ${p.name} (does the stand carry vc-module-customer#337?)`);
    }
  }
  return { roleId: back.id, roleName: back.name };
}

/** Append or remove OUR role name only; the list is re-read right before the write. */
async function whitelist(roleName, present) {
  const setting = await api('GET', `/api/platform/settings/${WHITELIST}`);
  const values = setting.allowedValues || [];
  if (values.includes(roleName) === present) return;
  setting.allowedValues = present ? [...values, roleName] : values.filter((v) => v !== roleName);
  await api('POST', '/api/platform/settings', [setting], { expectStatus: [200, 204] });
}

async function createUser(led, key, roles) {
  const spec = ROSTER[key];
  const userName = `agent-test-lob-${key.toLowerCase()}-${led.run}@example.com`;
  const password = spec.randomPassword ? `Aa1!${randomBytes(12).toString('hex')}` : process.env.DEFAULT_TEST_PASSWORD;
  if (!password) throw new Error('DEFAULT_TEST_PASSWORD is not set');
  const fullName = `${spec.name} ${led.run}`;
  const contact = await api('POST', '/api/members', {
    memberType: 'Contact', firstName: spec.name, lastName: led.run, fullName, name: fullName,
    status: 'Approved', outerId: `${PREFIX}:${led.run}:${key}`, emails: [userName],
    organizations: spec.orgs.map((o) => led.orgs[o].id),
    defaultOrganizationId: led.orgs[spec.defaultOrg || spec.orgs[0]].id,
  }, { expectStatus: [200, 201] });
  const user = { key, userName, memberId: contact.id, fullName, memberships: {} };
  led.users[key] = user; save(led);
  const created = await api('POST', '/api/platform/security/users/create', {
    userName, email: userName, password, userType: 'Customer', storeId: STORE_ID, status: 'Approved',
    emailConfirmed: true, memberId: contact.id,
    ...(spec.strong ? { roles: [{ id: roles.STRONG.roleId, name: roles.STRONG.roleName }] } : {}),
    ...spec.account,
  });
  if (!created?.succeeded) throw new Error(`user ${key}: ${JSON.stringify(created?.errors)}`);
  user.id = (await api('GET', `/api/platform/security/users/${q(userName)}`)).id; save(led);

  for (const o of spec.orgs) {
    const byPair = `/api/customer/organization-memberships/user/${user.id}/org/${led.orgs[o].id}`;
    const body = {
      userId: user.id, organizationId: led.orgs[o].id,
      roles: spec.orgRole?.includes(o) ? [roles.ORG] : [],
      status: spec.membership?.status || 'Approved', isLocked: false,
    };
    const existing = await read(byPair);
    if (existing) await api('PUT', `/api/customer/organization-memberships/${existing.id}`, { ...existing, ...body }, { expectStatus: [200, 204] });
    else await api('POST', '/api/customer/organization-memberships', body);
    let m = await read(byPair);
    if (!m) throw new Error(`no membership of ${key} in organization ${o}`);
    user.memberships[o] = m.id; save(led);
    if (spec.lockMembership) {
      await api('POST', `/api/customer/organization-memberships/${m.id}/lock`, {}, { expectStatus: [200, 201, 204] });
      m = await read(byPair);
      if (!m.isCurrentlyLocked) throw new Error(`membership of ${key} did not lock`);
    }
  }
  if (spec.lockAccount) await api('POST', `/api/platform/security/users/${user.id}/lock`, null, { expectStatus: [200, 204] });
}

async function create() {
  const wanted = (arg('--users')?.split(',') || Object.keys(ROSTER).filter((k) => !ROSTER[k].optIn));
  const unknown = wanted.filter((k) => !ROSTER[k]);
  if (unknown.length) throw new Error(`unknown account key(s): ${unknown.join(', ')}`);
  const keys = [...new Set(['op', ...wanted])];
  const run = randomBytes(4).toString('hex');
  const led = { run, host: new URL(process.env.BACK_URL).host, roles: [], orgs: {}, users: {} };
  save(led);
  log(`run ${run} (teardown: node scripts/seed-data/auth/lob-org-fixtures.mjs teardown --run ${run})`);

  const roles = {};
  roles.ORG = await createRole(led, 'ORG', [{ name: LOB, assignedScopes: [{ type: 'OrganizationScope' }] }]);
  await whitelist(roles.ORG.roleName, true);
  if (keys.includes('tStrong')) {
    roles.STRONG = await createRole(led, 'STRONG', STRONG_PERMISSIONS.map((name) => ({ name })));
    roles.MARK = await createRole(led, 'MARK', [{ name: 'order:read' }]);
  }
  for (const o of ['A', 'B']) {
    const name = `${PREFIX}-${run}-${o}`;
    const org = await api('POST', '/api/members', { memberType: 'Organization', name, status: 'Approved', outerId: `${PREFIX}:${run}` }, { expectStatus: [200, 201] });
    led.orgs[o] = { id: org.id, name }; save(led);
  }
  for (const key of keys) await createUser(led, key, roles);

  const handle = { run, storeId: STORE_ID, passwordVar: 'DEFAULT_TEST_PASSWORD', roles, orgs: led.orgs, users: led.users };
  const out = arg('--out');
  if (out) writeFileSync(out, JSON.stringify(handle, null, 2));
  console.log(JSON.stringify(handle, null, 2));
}

async function teardown() {
  const run = arg('--run');
  if (!run || !/^[0-9a-f]{8}$/.test(run)) throw new Error('teardown needs --run <8 hex chars>');
  if (!existsSync(ledgerPath(run))) throw new Error(`no ledger for run ${run} at ${ledgerPath(run)}`);
  const led = JSON.parse(readFileSync(ledgerPath(run), 'utf8'));
  if (led.host !== new URL(process.env.BACK_URL).host) throw new Error(`run ${run} was created on ${led.host}; bind that env`);
  const del = (path) => api('DELETE', path, null, { expectStatus: [200, 204, 404] });
  const users = Object.values(led.users);
  // A case can make the platform recreate a membership, so delete what the user holds now, not only the ledger's ids.
  const held = async (u) => (u.id ? (await api('POST', '/api/customer/organization-memberships/search', { userId: u.id, take: 100 })).results || [] : []).map((m) => m.id);
  for (const u of users) {
    for (const id of new Set([...Object.values(u.memberships), ...(await held(u))])) await del(`/api/customer/organization-memberships?ids=${q(id)}`);
    await del(`/api/platform/security/users?names=${q(u.userName)}`);
    await del(`/api/members?ids=${q(u.memberId)}`);
  }
  for (const o of Object.values(led.orgs)) await del(`/api/members?ids=${q(o.id)}`);
  for (const r of led.roles) {
    if (r.key === 'ORG') await whitelist(r.name, false);
    await del(`/api/platform/security/roles?ids=${q(r.id)}`);
  }

  const left = [];
  for (const u of users) {
    if (await read(`/api/platform/security/users/${q(u.userName)}`)) left.push(`user ${u.userName}`);
    if (await read(`/api/members/${u.memberId}`)) left.push(`contact ${u.memberId}`);
    for (const id of new Set([...Object.values(u.memberships), ...(await held(u))])) if (await read(`/api/customer/organization-memberships/${id}`)) left.push(`membership ${id}`);
  }
  for (const o of Object.values(led.orgs)) if (await read(`/api/members/${o.id}`)) left.push(`organization ${o.name}`);
  for (const r of led.roles) if (await read(`/api/platform/security/roles/${q(r.name)}`)) left.push(`role ${r.name}`);
  const listed = (await api('GET', `/api/platform/settings/${WHITELIST}`)).allowedValues || [];
  for (const r of led.roles) if (listed.includes(r.name)) left.push(`${WHITELIST} entry ${r.name}`);
  if (left.length) throw new Error(`teardown left: ${left.join('; ')}`);
  unlinkSync(ledgerPath(run));
  log(`teardown ${run}: ${users.length} users, ${Object.keys(led.orgs).length} organizations, ${led.roles.length} roles re-read as gone`);
}

const command = process.argv[2];
if (command !== 'create' && command !== 'teardown') {
  console.error('usage: lob-org-fixtures.mjs create [--users a,b] [--out <file>] | teardown --run <id>');
  process.exit(2);
}
assertSafeTarget();
await auth();
await (command === 'create' ? create() : teardown());
