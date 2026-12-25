#!/usr/bin/env node
// scripts/seed-data/b2b/seed-wave-personas.mjs — create (or remove) the per-wave clones of the shared accounts.
//
//   npm run seed:wave-personas [-- --set S3] [--fixtures] [--dry-run]
//   npm run seed:wave-personas -- --teardown [--set S3] [--dry-run]
//
// For every account test-data/personas/sets.json lists and every set, read the ORIGINAL on the stand and create its
// clone (persona-sets.mjs `cloneLogin`) with the original's password and org roles. An original's ORGANIZATIONS are
// cloned too, once per set (`<name>-<set>`, same groups — so the same price lists and contracts — and the same
// addresses): a set's orders, addresses and members then live in its own copy, and the originals' — which a wave on
// the original accounts reads, e.g. the Sales Rep hub's served organizations — never move. The org aliases that name
// a cloned organization (ORG_ACME…) point at the copy inside the set (aliases.<env>.<set>.json). The clone is
// recorded in test-accounts.local.json under the original's password name, so a browser lane types the same NAME —
// also when it already exists (a store that lost the entry gets it back; the name is the one the clone was created
// with, no password is guessed or set). A clone's contact has status Approved: a null status renders its name on
// /company/members as "Invite sent" (KB-D8FDFA6F); an existing clone whose status is still null is healed by a PUT of
// its full contact. Other members of an original organization are NOT copied: a copy's roster is the clones that
// belong to it plus the static members test-data/personas/org-members.json declares for that org (a contact with
// status Approved, an account under DEFAULT_TEST_PASSWORD and an Approved membership with the declared role), so the
// roster cases (search, role filter, names) have a known, discriminating roster in every set.
// Nothing here writes to an original; an existing clone gets only the two heals above (last name, null status).
//
// --fixtures: then each set's orders and returns (the set-aware seeders, persona-sets.mjs SET_AWARE_SEEDERS).
// --teardown: removes a set's clones and static members (with their memberships), their organizations, their fixture
// orders (AGENT-TEST-ORD-…-<set>) and the set's alias file — the originals and every other set stay.
import "../../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
process.env.QA_PERSONA_SET = 'none'; // the originals, whatever this session is bound to
// persona-sets.mjs is an env-loader file mirrored byte-for-byte into the plugins (env:sync); the static members are
// this seeder's business only, so their declaration reader lives here, not there.
const { loadPersonaSets, cloneLogin, SET_AWARE_SEEDERS } = await import('../../lib/persona-sets.mjs');
const up = await import('../../lib/user-provision.mjs');
const { TestDataResolver } = await import('../../lib/test-data-resolver.ts');
const { readStore, envView, accountVars } = await import('../../lib/test-accounts.mjs');
const { join } = await import('node:path');
const { existsSync, readFileSync, rmSync, writeFileSync } = await import('node:fs');

const args = process.argv.slice(2);
const only = args.includes('--set') ? args[args.indexOf('--set') + 1] : null;
const dry = args.includes('--dry-run');
up.setFlags({ dryRun: dry, verbose: args.includes('--verbose') });
const api = (...a) => up.getApi()(...a);
const ORG_MEMBERS_FILE = 'test-data/personas/org-members.json';
const MEMBER_ROLES = ['Organization employee', 'Organization maintainer'];

/** The login of static member `key` in `set` (org-members.json): one per key and set, the same in every env. */
const memberLogin = (set, key) => `agent-test-wave-${String(set).toLowerCase()}-member-${key}@test-agent.com`;

/** The 3-letter prefixes a roster search uses to find one member: of its first and of its last name. */
const prefixes = (m) => [m.firstName, m.lastName].map((n) => String(n).slice(0, 3).toLowerCase());

/** Roster rows (`{ name, email }`) that `m`'s 3-letter prefixes also match — what a live roster adds to the file's own. */
const prefixClashes = (m, rows) => rows.filter((r) => prefixes(m).some((px) => `${r.name ?? ''} ${r.email ?? ''}`.toLowerCase().includes(px)));

/**
 * `{ <org alias>: [{ key, firstName, lastName, role }] }` from org-members.json ({} without one), checked before
 * anything is written: a declaration that would make the roster cases undecidable fails here, loud (SECOND RULE).
 * The checks: a key is lower-case letters and unique across every org (it is the login); a name is letters only
 * (KB-7339F16F); a role is one of MEMBER_ROLES; inside one org no member's first- or last-name prefix occurs in another
 * member's name or login — so a 3-letter search for one member narrows the roster to that member.
 */
function loadOrgMembers(root) {
  const p = join(root, ORG_MEMBERS_FILE);
  if (!existsSync(p)) return {};
  const orgs = JSON.parse(readFileSync(p, 'utf8')).orgs ?? {};
  const errors = [], keys = new Set();
  for (const [alias, members] of Object.entries(orgs)) {
    for (const m of members) {
      if (!/^[a-z]+$/.test(m.key ?? '')) errors.push(`${alias}: key "${m.key}" is not lower-case letters`);
      if (keys.has(m.key)) errors.push(`${alias}: key "${m.key}" is used twice (keys are logins, unique across orgs)`);
      keys.add(m.key);
      for (const f of ['firstName', 'lastName']) if (!/^[A-Za-z]{3,}$/.test(m[f] ?? '')) errors.push(`${alias}/${m.key}: ${f} "${m[f]}" is not 3+ letters`);
      if (!MEMBER_ROLES.includes(m.role)) errors.push(`${alias}/${m.key}: role "${m.role}" is not one of ${MEMBER_ROLES.join(', ')}`);
    }
    for (const m of members) {
      const others = members.filter((o) => o !== m).map((o) => ({ name: `${o.firstName} ${o.lastName}`, email: memberLogin('sx', o.key) }));
      for (const r of prefixClashes(m, others)) errors.push(`${alias}: ${m.firstName} ${m.lastName}'s 3-letter prefix also matches ${r.name} — a search would not narrow`);
    }
  }
  if (errors.length) throw new Error(`${ORG_MEMBERS_FILE}:\n  ${errors.join('\n  ')}`);
  return orgs;
}

const defs = loadPersonaSets(up.ROOT);
const orgMembers = loadOrgMembers(up.ROOT); // throws before any write on a declaration that would not discriminate
const MEMBER_PASSWORD = 'DEFAULT_TEST_PASSWORD';
const sets = only ? [only] : defs.sets;
if (only && !defs.sets.includes(only)) { console.error(`unknown set ${only} — ${defs.sets.join(', ')}`); process.exit(1); }
const quietResolver = () => { const l = console.log; console.log = () => {}; try { return new TestDataResolver(join(up.ROOT, 'test-data'), up.TEST_ENV); } finally { console.log = l; } };
const resolver = quietResolver();
const cloneOrgName = (name, set) => `${name}-${set}`;
const setAliasFile = (set) => join(up.ROOT, 'test-data', `aliases.${up.TEST_ENV}.${set}.json`);

/** The original's login and password NAME, for a store name or an alias. */
/** Every account behind a listed name: a store account, or an alias's login — two for a lane slot row (its personal
 *  account and its B2B one, AGENT_POOL_SLOT_<n>.b2b_email). */
function originals(name) {
  const a = envView(readStore(up.ROOT), up.TEST_ENV).accounts[name];
  if (a?.login) {
    const { passwordVar } = accountVars(name, a);
    return [{ name, login: a.login, passwordName: typeof a.password === 'string' ? passwordVar : a.password?.use }];
  }
  const out = [];
  for (const [loginField, passwordField] of [['email', 'password'], ['b2b_email', 'b2b_password']]) {
    const login = resolver.resolve(`@td(${name}.${loginField})`);
    if (!login || login.startsWith('@td(')) continue;
    out.push({ name: loginField === 'email' ? name : `${name}.${loginField}`, login, passwordName: up.passwordVarOfCell(resolver.resolve(`@td(${name}.${passwordField})`)) });
  }
  if (!out.length) throw new Error(`${name}: neither a store account nor an alias with a login`);
  return out;
}

/** Org aliases (aliases.json, any alias with a platform_id field) by the platform id they resolve to. */
function orgAliasesById() {
  const base = JSON.parse(readFileSync(join(up.ROOT, 'test-data', 'aliases.json'), 'utf8'));
  const out = new Map();
  for (const [k, v] of Object.entries(base)) {
    if (!v?.fields?.platform_id || !/organizations/.test(String(v.file ?? ''))) continue;
    const id = resolver.resolve(`@td(${k}.platform_id)`);
    if (id && !id.startsWith('@td(')) out.set(id, [...(out.get(id) ?? []), k]);
  }
  return out;
}

/** The organizations a set copies for an account: its contact's organizations and its memberships'. Seeding and
 *  teardown both derive them here, so teardown finds every copy seeding made — aliased or not. */
const orgIdsOf = (contact, memberships) => [...new Set([...(contact?.organizations ?? []), ...(memberships ?? []).map((m) => m.organizationId)])];

function mergeSetAliases(set, updates) {
  if (dry || !Object.keys(updates).length) return;
  const p = setAliasFile(set);
  const cur = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : {};
  for (const [k, v] of Object.entries(updates)) cur[k] = { ...(cur[k] ?? {}), ...v };
  cur._meta = { ...(cur._meta ?? {}), env: up.TEST_ENV, set, note: `Auto-generated: persona set ${set}'s organizations and fixtures on ${up.TEST_ENV} (npm run seed:wave-personas).` };
  writeFileSync(p, `${JSON.stringify(cur, null, 2)}\n`);
}

/** The set's copy of an organization: found by name, else created with the original's groups and addresses. */
async function cloneOrg(orgId, set) {
  const o = await api('GET', `/api/members/${orgId}`, null, { expectStatus: [200, 404] });
  if (!o?.id) throw new Error(`organization ${orgId} not found`);
  const name = cloneOrgName(o.name, set);
  const found = await up.findOrgByName(name);
  if (found?.id) return { id: found.id, name, created: false };
  const strip = (a) => { const { id, key, ...rest } = a ?? {}; return rest; };
  const body = {
    memberType: 'Organization', name, description: o.description, businessCategory: o.businessCategory,
    groups: o.groups ?? [], phones: o.phones ?? [], emails: o.emails ?? [], addresses: (o.addresses ?? []).map(strip),
  };
  if (dry) return { id: `dry-org-${name}`, name, created: true };
  const res = await api('POST', '/api/members', body, { expectStatus: [200, 201, 204] });
  let id = res?.id;
  for (let i = 0; !id && i < 10; i++) { await new Promise((r) => setTimeout(r, 3000)); id = (await up.findOrgByName(name))?.id; }
  if (!id) throw new Error(`${name}: created but not found after 30 s`);
  return { id, name, created: true };
}

/** A contact's status is the seeder's to heal only when the seeder left it out (null/empty) — never one a case set. */
const statusMissing = (c) => c?.status == null || c.status === '';

/** Static member `m` (org-members.json) of the set's copy `copy`: contact, account and membership, each found or made. */
async function ensureMember(set, copy, m, password) {
  const login = memberLogin(set, m.key);
  const roleId = up.roleIdByName(m.role);
  if (!roleId) throw new Error(`${login}: role "${m.role}" is not in test-data/b2b/roles.csv`);
  const fullName = `${m.firstName} ${m.lastName}`;
  const user = await up.findUserByEmail(login);
  let contact = user?.memberId ? await up.findContactById(user.memberId) : null;
  if (!contact) contact = await up.findContactByEmail(login);
  if (contact?.id && !dry) contact = (await up.findContactById(contact.id)) ?? contact; // the full contact, for a PUT
  const did = [];
  if (!contact?.id) {
    const body = {
      memberType: 'Contact', firstName: m.firstName, lastName: m.lastName, fullName, name: fullName, emails: [login],
      organizations: [copy.id], status: 'Approved', defaultLanguage: 'en-US', currencyCode: 'USD',
    };
    const res = dry ? { id: `dry-contact-${login}` } : await api('POST', '/api/members', body, { expectStatus: [200, 201, 204] });
    contact = res?.id ? res : null;
    for (let i = 0; !contact?.id && i < 10; i++) { await new Promise((r) => setTimeout(r, 3000)); contact = await up.findContactByEmail(login); }
    if (!contact?.id) throw new Error(`${login}: contact created but not found after 30 s`);
    did.push(`contact ${contact.id} created`);
  } else {
    const fix = {};
    if (statusMissing(contact)) fix.status = 'Approved';
    if (!(contact.organizations ?? []).includes(copy.id)) fix.organizations = [...(contact.organizations ?? []), copy.id];
    if (Object.keys(fix).length) {
      if (!dry) await api('PUT', '/api/members', { ...contact, ...fix }, { expectStatus: [200, 204] });
      did.push(`contact ${contact.id} healed (${Object.keys(fix).join(', ')})`);
    }
  }
  const userId = await up.ensureSecurityAccount(login, password, contact.id, 'Approved');
  if (!user?.id) did.push(`account ${userId} created`);
  const existing = await up.searchMemberships(userId);
  const before = existing.find((x) => x.organizationId === copy.id)?.id;
  const mid = await up.ensureOrgMembership(userId, copy.id, copy.name, roleId, existing, false, login, 'Approved');
  if (!before) did.push(`membership ${mid} created`);
  up.accountSet(login, password, MEMBER_PASSWORD);
  console.log(`  ${did.length ? '✓' : '↻'} member ${set}: ${login} (${fullName}, ${m.role}) in ${copy.name}${did.length ? ` — ${did.join('; ')}` : ' — already there'}${dry ? ' [DRY]' : ''}`);
  return { created: !user?.id };
}

/** What a copy's roster now holds — members, Approved contacts, roles, prefix clashes — read back from the stand. */
async function rosterReport(copy, set, declared) {
  if (dry && String(copy.id).startsWith('dry-')) return;
  const cs = await api('POST', '/api/members/search', { memberType: 'Contact', memberId: copy.id, take: 100 });
  const rows = (cs?.results ?? []).map((c) => ({ id: c.id, name: c.fullName ?? c.name, email: (c.emails ?? [])[0], status: c.status ?? null }));
  const ms = await api('POST', '/api/customer/organization-memberships/search', { organizationId: copy.id, take: 100 });
  const roles = (ms?.results ?? []).filter((x) => !x.isLocked).flatMap((x) => (x.roles ?? []).map((r) => r.roleName));
  const approved = rows.filter((r) => r.status === 'Approved').length;
  const clashes = declared.flatMap((m) => {
    const self = memberLogin(set, m.key);
    return prefixClashes(m, rows.filter((r) => String(r.email).toLowerCase() !== self)).map((r) => `${m.key}~"${r.name}"`);
  });
  const has = (role) => roles.filter((r) => r === role).length;
  console.log(`  roster ${copy.name}: ${rows.length} contact(s), ${approved} Approved, ${has('Organization maintainer')} maintainer(s), ${has('Organization employee')} employee(s)${clashes.length ? ` — ⚠ prefix clash: ${clashes.join(', ')}` : ''}`);
  const notApproved = rows.filter((r) => r.status !== 'Approved');
  if (notApproved.length) console.log(`    ⚠ not Approved (rendered as "Invite sent" when null): ${notApproved.map((r) => `${r.email} [${r.status}]`).join(', ')}`);
}

await up.authenticate();

if (args.includes('--teardown')) {
  const accounts = defs.accounts.flatMap(originals);
  // The names of the originals' organizations, read once: a set's copy of each is `<name>-<set>` (cloneOrg).
  const origOrgNames = new Set();
  for (const o of accounts) {
    const orig = await up.findUserByEmail(o.login);
    if (!orig?.id) continue;
    const full = { ...orig, ...((await up.getUserById(orig.id)) ?? {}) };
    const contact = full.memberId ? await up.findContactById(full.memberId) : null;
    for (const id of orgIdsOf(contact, await up.searchMemberships(orig.id))) {
      const org = await api('GET', `/api/members/${id}`, null, { expectStatus: [200, 404] });
      if (org?.name) origOrgNames.add(org.name);
    }
  }
  for (const set of sets) {
    let users = 0, orders = 0;
    const isCopy = (name) => String(name ?? '').endsWith(`-${set}`);
    const copies = new Map(); // id → name; only organizations named `<…>-<set>` are ever deleted
    for (const name of origOrgNames) {
      const copy = await up.findOrgByName(cloneOrgName(name, set));
      if (copy?.id) copies.set(copy.id, cloneOrgName(name, set));
    }
    for (const o of accounts) {
      const login = cloneLogin(o.login, set);
      const u = await up.findUserByEmail(login);
      const c = u?.memberId ?? (await up.findContactByEmail(login))?.id;
      // The clone's own organizations too, before it goes — a copy of an org its original has left since seeding.
      const cc = c ? await up.findContactById(c) : null;
      for (const id of orgIdsOf(cc, u?.id ? await up.searchMemberships(u.id) : [])) {
        if (copies.has(id)) continue;
        const org = await api('GET', `/api/members/${id}`, null, { expectStatus: [200, 404] });
        if (isCopy(org?.name)) copies.set(id, org.name);
      }
      if (dry) { up.accountUnset(login); if (u?.id || c) users++; continue; } // dry: says what it would remove
      // Its membership rows first: deleting the account leaves them behind, pointing at a user that is gone.
      const mids = u?.id ? (await up.searchMemberships(u.id)).map((m) => m.id).filter(Boolean) : [];
      if (mids.length) await api('DELETE', `/api/customer/organization-memberships?${mids.map((id) => `ids=${encodeURIComponent(id)}`).join('&')}`, null, { expectStatus: [200, 204, 404] });
      if (u?.id) await api('DELETE', `/api/platform/security/users?names=${encodeURIComponent(u.userName)}`, null, { expectStatus: [200, 204] });
      up.accountUnset(login); // after the delete: a failed one throws above and keeps the entry
      if (c) await api('DELETE', `/api/members?ids=${encodeURIComponent(c)}`, null, { expectStatus: [200, 204] });
      if (u?.id || c) users++;
    }
    // The static members (org-members.json): exactly the logins this set derives from the declared keys — memberships,
    // account and contact, and their store entry. Nothing is searched for, so nothing else can be hit.
    let members = 0;
    for (const m of Object.values(orgMembers).flat()) {
      const login = memberLogin(set, m.key);
      if (dry) { const u = await up.findUserByEmail(login); if (u?.id || (await up.findContactByEmail(login))) members++; up.accountUnset(login); continue; }
      const r = await up.deleteUserByEmail(login);
      if (r.account || r.contact) members++;
    }
    // Every page first, then delete: deleting while paging shifts the pages under the cursor.
    const suffix = new RegExp(`-${set}$`);
    const mine = [];
    for (let skip = 0; ; skip += 100) {
      const r = await api('POST', '/api/order/customerOrders/search', { keyword: 'AGENT-TEST-ORD', take: 100, skip });
      const page = r?.results ?? [];
      mine.push(...page.filter((o) => suffix.test(o.number)));
      if (page.length < 100) break;
    }
    for (const o of mine) {
      orders++;
      if (dry) continue;
      const rets = await api('POST', '/api/return/search', { orderId: o.id, take: 100 }).catch(() => null);
      const ids = (rets?.results ?? []).filter((x) => x.orderId === o.id).map((x) => `ids=${encodeURIComponent(x.id)}`);
      if (ids.length) await api('DELETE', `/api/return?${ids.join('&')}`, null, { expectStatus: [200, 204] });
      await api('DELETE', `/api/order/customerOrders?ids=${o.id}`, null, { expectStatus: [200, 204] });
    }
    for (const [id, name] of copies) {
      if (!isCopy(name)) continue;
      if (!dry) await api('DELETE', `/api/members?ids=${encodeURIComponent(id)}`, null, { expectStatus: [200, 204] });
    }
    if (!dry && existsSync(setAliasFile(set))) rmSync(setAliasFile(set));
    console.log(`teardown ${set}: ${users} clone(s), ${members} static member(s), ${orders} fixture order(s), ${copies.size} organization(s)${dry ? ' (dry run)' : ''}`);
  }
  process.exit(0);
}

let created = 0, reused = 0, healed = 0;
const seen = new Set();
const setCopies = new Map(); // set → (original org id → its copy in the set): the copies that get static members
const orgAliases = orgAliasesById();
for (const o of defs.accounts.flatMap(originals)) {
  const { name } = o;
  if (!o.passwordName) throw new Error(`${name}: no password name — a clone would need a password nobody declared`);
  const password = process.env[o.passwordName];
  if (!password) throw new Error(`${name}: ${o.passwordName} has no value for ${up.TEST_ENV} (npm run creds:check)`);
  const orig = await up.findUserByEmail(o.login);
  if (!orig?.id) throw new Error(`${name}: ${o.login} does not exist on ${up.TEST_ENV} — seed the original first`);
  // The search hit carries memberId; the GET-by-id is cache-flaky (user-provision.mjs findUserByEmail), so it only adds.
  const full = { ...orig, ...((await up.getUserById(orig.id)) ?? {}) };
  if ((full.roles ?? []).length) console.warn(`  ⚠ ${name}: ${o.login} has ${full.roles.length} global role(s) — a clone gets its org roles only`);
  const contact = await up.findContactById(full.memberId);
  if (!contact) throw new Error(`${name}: ${o.login} has no contact (memberId ${full.memberId ?? 'none'})`);
  const memberships = await up.searchMemberships(orig.id);
  for (const set of sets) {
    const login = cloneLogin(o.login, set);
    if (seen.has(login)) continue; // two names for one account share one clone
    seen.add(login);
    const orgMap = new Map();
    for (const id of orgIdsOf(contact, memberships)) {
      const c = await cloneOrg(id, set);
      orgMap.set(id, c);
      if (c.created) console.log(`  ✓ organization ${c.name}`);
      const names = orgAliases.get(id) ?? [];
      mergeSetAliases(set, Object.fromEntries(names.map((a) => [a, { platform_id: c.id, name: c.name }])));
      if (!setCopies.has(set)) setCopies.set(set, new Map());
      setCopies.get(set).set(id, c);
    }
    const user = await up.findUserByEmail(login);
    if (user?.id) {
      reused++;
      // Two heals, in ONE PUT of the full contact (not a search hit), so it cannot drop its addresses or phones:
      // - clones seeded before 2026-11-26 carry the set in the last name ("Doe S1"); a digit fails the storefront name
      //   pattern (KB-7339F16F), so profile edits on the clone are refused. Strip it; the set stays in fullName;
      // - clones seeded before 2026-12-09 have no contact status; /company/members renders such a row's name as
      //   "Invite sent" (KB-D8FDFA6F). Set Approved — only when the status is missing, never over one a case set.
      const old = user.memberId ? await up.findContactById(user.memberId) : null;
      const fix = {};
      const fixed = old?.lastName?.replace(new RegExp(`\\s*${set}$`), '');
      if (fixed && fixed !== old.lastName) fix.lastName = fixed;
      if (old?.id && statusMissing(old)) fix.status = 'Approved';
      if (old?.id && Object.keys(fix).length) {
        if (!dry) await api('PUT', '/api/members', { ...old, ...fix }, { expectStatus: [200, 204] });
        const what = [fix.lastName ? `last name "${old.lastName}" → "${fixed}"` : null, fix.status ? `contact ${old.id} status ${old.status ?? 'null'} → Approved` : null].filter(Boolean);
        console.log(`  ✎ ${name} ${set}: ${login} ${what.join('; ')}${dry ? ' [DRY]' : ''}`);
        healed++;
      } else console.log(`  ↻ ${name} ${set}: ${login} exists — left as it is`);
      // Recorded again under the original's password name — the one it was created with (below). A store that lost the
      // entry (another checkout seeded it) gets it back; an entry already there is not rewritten.
      up.accountSet(login, password, o.passwordName);
      continue;
    }
    const body = {
      // The set goes into fullName only: a digit in lastName fails the storefront name pattern (KB-7339F16F).
      // status Approved: a null status renders the name on /company/members as "Invite sent" (KB-D8FDFA6F).
      memberType: 'Contact', status: 'Approved', firstName: contact.firstName, lastName: contact.lastName ?? '',
      fullName: `${contact.fullName ?? `${contact.firstName} ${contact.lastName}`} ${set}`, emails: [login],
      organizations: (contact.organizations ?? []).map((id) => orgMap.get(id)?.id ?? id),
      defaultLanguage: contact.defaultLanguage, currencyCode: contact.currencyCode,
    };
    body.name = body.fullName;
    // A contact from an earlier, interrupted run is reused; a new one is taken from the create response, because the
    // member search reads the index and lags the write.
    let cloneContact = dry ? { id: `dry-contact-${login}` } : await up.findContactByEmail(login);
    if (!cloneContact?.id) {
      const res = await api('POST', '/api/members', body, { expectStatus: [200, 201, 204] });
      cloneContact = res?.id ? res : null;
      for (let i = 0; !cloneContact?.id && i < 10; i++) { await new Promise((r) => setTimeout(r, 3000)); cloneContact = await up.findContactByEmail(login); }
    }
    if (!cloneContact?.id) throw new Error(`${login}: contact created but not found after 30 s`);
    const userId = await up.ensureSecurityAccount(login, password, cloneContact.id, 'Approved');
    const existing = await up.searchMemberships(userId);
    for (const m of memberships) {
      const roleId = (m.roles ?? [])[0]?.roleId ?? (m.roles ?? [])[0]?.id;
      const c = orgMap.get(m.organizationId);
      if (!roleId || !c) continue;
      await up.ensureOrgMembership(userId, c.id, c.name, roleId, existing, false, login, m.status ?? null);
    }
    up.accountSet(login, password, o.passwordName);
    created++;
    console.log(`  ✓ ${name} ${set}: ${login} — ${orgMap.size} own organization(s), ${memberships.length} membership(s)`);
  }
}
// The static members of each copy (org-members.json, keyed by the ORIGINAL org's alias), then its roster read back.
let membersCreated = 0, membersThere = 0;
const memberPassword = process.env[MEMBER_PASSWORD];
if (Object.keys(orgMembers).length && !memberPassword) throw new Error(`${MEMBER_PASSWORD} has no value for ${up.TEST_ENV} (npm run creds:check) — static members need it`);
for (const set of sets) {
  for (const [origId, copy] of setCopies.get(set) ?? []) {
    const declared = (orgAliases.get(origId) ?? []).flatMap((a) => orgMembers[a] ?? []);
    if (!declared.length) continue;
    for (const m of declared) ((await ensureMember(set, copy, m, memberPassword)).created ? membersCreated++ : membersThere++);
    await rosterReport(copy, set, declared);
  }
}
console.log(`seed:wave-personas on ${up.TEST_ENV}: ${created} clone(s) created, ${reused} already there (${healed} healed), ${membersCreated} static member(s) created, ${membersThere} already there${dry ? ' (dry run)' : ''}`);

if (args.includes('--fixtures')) {
  const { spawnSync } = await import('node:child_process');
  const scripts = { 'seed-order-states.mjs': 'seed:orders', 'seed-return-orders.mjs': 'seed:returns' };
  let failed = 0;
  for (const set of sets) for (const file of SET_AWARE_SEEDERS) {
    console.log(`\n── ${scripts[file]} for ${set}`);
    const r = spawnSync('npm', ['run', '-s', scripts[file], '--', ...(dry ? ['--dry-run'] : [])], {
      stdio: 'inherit', shell: true, env: { ...process.env, QA_PERSONA_SET: set, TEST_ENV: up.TEST_ENV },
    });
    if (r.status !== 0) { failed++; console.error(`   ${scripts[file]} for ${set} exited ${r.status}`); }
  }
  if (failed) process.exit(1);
}
