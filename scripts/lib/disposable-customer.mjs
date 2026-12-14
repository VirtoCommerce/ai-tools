/**
 * disposable-customer.mjs — a storefront customer that exists for ONE test case and is deleted after it.
 *
 * WHY
 * ---
 * A shared test account is shared state: anyone running with a stale password locks it for everyone
 * (USER_DEFAULT on vcst, 2026-11-12: `login_failed` → `user_is_temporary_locked_out` for 15 minutes),
 * and every run that touches its cart, its memberships or its password leaves state behind for the
 * next. A customer minted for one case has neither problem: nothing else signs in as it, and it is gone
 * when the case ends.
 *
 * TWO CALLERS, ONE CREATE PATH
 * ----------------------------
 * - the Playwright spec fixture `disposableCustomer` (regression/lib/fixtures.ts);
 * - the agent lane, through `[PRE:DISPOSABLE_CUSTOMER:<kind>]` and the CLI
 *   `npm run td:customer -- create|delete|sweep` (scripts/seed-data/disposable-customer.mjs).
 * Both go through `createDisposableCustomer` / `deleteDisposableCustomer` here, which use the seeders'
 * proven account path (`loyalty-ephemeral-account.mjs`: contact → account → approve → password).
 *
 * KINDS
 * -----
 * `personal`  — a contact with no organization.
 * `orgMember` — a member of ONE organization:
 *     default        the only member of an organization created for it (and deleted with it); no
 *                    OrganizationMembership row unless `role` is given;
 *     `org`          JOINS an EXISTING organization (id or exact name) instead — contact.organizations=[org]
 *                    plus a membership row with `role` (default employee), status Approved. The org is
 *                    never modified and never deleted. `blocked` then locks that membership (read back).
 * `multiOrg`  — ONE buyer in TWO organizations created for it (A, B): contact.organizations=[A,B] and a
 *               real membership row in each (default A = Organization maintainer, B = Organization
 *               employee; `roleA`/`roleB` override), both status Approved, both unlocked. `pin` a|b sets
 *               contact.currentOrganizationId (read back — the create fails if it did not land).
 *
 * OWNERSHIP — what delete may remove
 * ----------------------------------
 * Every email starts with `DISPOSABLE_PREFIX`. An organization created for a customer is named
 * `<prefix>ORG[A|B]-<the customer's own handle suffix>`, so delete removes exactly the organizations
 * THIS customer owns — never a joined organization, and never another disposable customer's. Deleting
 * the security account removes its membership rows with it, a locked row included (vcst, 2026-12-09).
 *
 * The password is the ephemeral-account one (`DEFAULT_TEST_PASSWORD`): a browser lane types that key's
 * NAME, the spec fixture resolves it in process — no caller ever sees the value.
 *
 * Side-effect-free on import: no env load, no auth. The caller passes the authenticated admin `api`.
 */
import { readFileSync } from "node:fs";
import {
  createEphemeralAccount,
  deleteEphemeralAccount,
  findEphemeralAccounts,
  handleAgeHours,
} from "./loyalty-ephemeral-account.mjs";

export const DISPOSABLE_PREFIX = "AGENT-TEST-SPEC-";
export const KINDS = ["personal", "orgMember", "multiOrg"];
export const PINS = ["a", "b", "none"];

/** Short role keys → `test-data/b2b/roles.csv` role_id (which is the platform role id). A role_id is accepted as is. */
export const ROLE_KEYS = { maintainer: "org-maintainer", employee: "org-employee", "purchasing-agent": "purchasing-agent" };
const DEFAULT_ROLES = { multiOrgA: "maintainer", multiOrgB: "employee", join: "employee" };

const ROLES_CSV = new URL("../../test-data/b2b/roles.csv", import.meta.url);
const MEMBERSHIPS = "/api/customer/organization-memberships";

/** `<YYYYMMDDHHmmss>-<rand4>` of a disposable email — the part an owned organization's name ends with. */
export function handleSuffix(email) {
  const m = /-(\d{14}-[0-9a-f]{4})@/.exec(String(email || ""));
  return m ? m[1] : null;
}

/** True when `orgName` is an organization created FOR the customer whose email is given. */
export function ownsOrganization(email, orgName) {
  const suffix = handleSuffix(email);
  const name = String(orgName || "");
  return Boolean(suffix) && name.startsWith(DISPOSABLE_PREFIX) && name.endsWith(`-${suffix}`);
}

/** Role key or role_id → `{ roleId, roleName }`: the name from roles.csv, both confirmed on the live platform. */
async function resolveRole(api, key) {
  const roleId = ROLE_KEYS[key] || key;
  const row = readFileSync(ROLES_CSV, "utf8").split(/\r?\n/).slice(1)
    .map((l) => l.split(",", 2)).find(([id]) => id === roleId);
  if (!row) throw new Error(`disposable customer: unknown role "${key}" (${Object.keys(ROLE_KEYS).join(" | ")} or a roles.csv role_id)`);
  const roleName = row[1];
  const r = await api("POST", "/api/platform/security/roles/search", { keyword: roleName, take: 20 }, { expectStatus: [200, 201] });
  const live = (r?.results || []).find((x) => x.id === roleId && x.name === roleName);
  if (!live) throw new Error(`disposable customer: role ${roleId} "${roleName}" is not on this platform (seed roles first)`);
  return { roleId, roleName };
}

/** An existing organization by id or exact name — exactly one, or an error. */
async function resolveOrganization(api, idOrName) {
  const byId = await api("GET", `/api/members/${encodeURIComponent(idOrName)}`, null, { expectStatus: [200, 204, 404] });
  if (byId?.id && byId.memberType === "Organization") return { id: byId.id, name: byId.name };
  const r = await api("POST", "/api/members/search", { memberType: "Organization", keyword: idOrName, take: 50 }, { expectStatus: [200, 201] });
  const hits = (r?.results || []).filter((m) => m?.name === idOrName);
  if (hits.length !== 1) throw new Error(`disposable customer: organization "${idOrName}" resolves to ${hits.length} organizations (need exactly one, by id or exact name)`);
  return { id: hits[0].id, name: hits[0].name };
}

const membershipsOf = async (api, userId) =>
  (await api("POST", `${MEMBERSHIPS}/search`, { userId, take: 50 }, { expectStatus: [200, 201] }))?.results || [];

/**
 * Create one disposable customer. Returns the record the CLI prints (see the CLI header); for every
 * organization: `{ slot, id, name, createdHere, role, roleId, membershipId, status, isLocked }`.
 * Anything already created is deleted again if a later step fails.
 */
export async function createDisposableCustomer(api, {
  kind = "personal", storeId, org = null, role = null, blocked = false, roleA = null, roleB = null, pin = "none",
} = {}) {
  if (!KINDS.includes(kind)) throw new Error(`disposable customer: unknown kind "${kind}" (${KINDS.join(" | ")})`);
  if (!storeId) throw new Error("disposable customer: storeId is required");
  if (kind !== "orgMember" && (org || role || blocked)) throw new Error("disposable customer: org / role / blocked apply to kind orgMember only");
  if (kind !== "multiOrg" && (roleA || roleB || (pin && pin !== "none"))) throw new Error("disposable customer: roleA / roleB / pin apply to kind multiOrg only");
  if (!PINS.includes(pin || "none")) throw new Error(`disposable customer: unknown pin "${pin}" (${PINS.join(" | ")})`);
  if (blocked && !org && !role) throw new Error("disposable customer: blocked needs a membership row — pass org (join) or role");

  // Plan the organizations and resolve every role BEFORE anything is created.
  const plan = [];
  if (kind === "orgMember" && org) {
    plan.push({ slot: "org", existing: await resolveOrganization(api, org), role: await resolveRole(api, role || DEFAULT_ROLES.join) });
  } else if (kind === "orgMember") {
    plan.push({ slot: "org", label: "ORG", role: role ? await resolveRole(api, role) : null });
  } else if (kind === "multiOrg") {
    plan.push({ slot: "a", label: "ORGA", role: await resolveRole(api, roleA || DEFAULT_ROLES.multiOrgA) });
    plan.push({ slot: "b", label: "ORGB", role: await resolveRole(api, roleB || DEFAULT_ROLES.multiOrgB) });
  }
  const joined = plan.find((p) => p.existing);

  const account = await createEphemeralAccount(api, {
    prefix: DISPOSABLE_PREFIX,
    storeId,
    withOrg: false,
    organizationId: joined ? joined.existing.id : null,
    firstName: "Agent",
    lastName: { personal: "Personal", orgMember: "OrgMember", multiOrg: "MultiOrg" }[kind],
  });
  const { email, userId, memberId } = account;
  const owned = [];
  try {
    // Organizations created for this customer carry its handle suffix — the delete guard.
    const suffix = handleSuffix(email);
    for (const p of plan.filter((x) => !x.existing)) {
      const name = `${DISPOSABLE_PREFIX}${p.label}-${suffix}`;
      const made = await api("POST", "/api/members", { memberType: "Organization", name, status: "Approved" }, { expectStatus: [200, 201] });
      owned.push(made.id);
      p.existing = { id: made.id, name };
      p.createdHere = true;
    }
    if (owned.length) {
      const contact = await api("GET", `/api/members/${encodeURIComponent(memberId)}`, null, { expectStatus: [200] });
      await api("PUT", "/api/members", { ...contact, organizations: plan.map((p) => p.existing.id) }, { expectStatus: [200, 204] });
    }

    // One membership row per organization that has a role: Approved explicitly, unlocked.
    for (const p of plan.filter((x) => x.role)) {
      await api("POST", MEMBERSHIPS, {
        userId, organizationId: p.existing.id, organizationName: p.existing.name,
        roles: [p.role], isLocked: false, status: "Approved",
      }, { expectStatus: [200, 201] });
    }
    const rows = plan.some((p) => p.role) ? await membershipsOf(api, userId) : [];
    for (const p of plan.filter((x) => x.role)) {
      const m = rows.find((x) => x.organizationId === p.existing.id);
      const roleOk = m && (m.roles || []).length === 1 && m.roles[0].roleId === p.role.roleId;
      if (!m || !roleOk || m.status !== "Approved" || m.isLocked) {
        throw new Error(`membership in ${p.existing.name} did not land as Approved / unlocked / ${p.role.roleName}: ${JSON.stringify(m ?? null)}`);
      }
      p.membership = m;
    }

    if (blocked) {
      const m = plan[0].membership;
      await api("POST", `${MEMBERSHIPS}/${encodeURIComponent(m.id)}/lock`, { lockoutEnd: null }, { expectStatus: [200, 201, 204] });
      const back = await api("GET", `${MEMBERSHIPS}/${encodeURIComponent(m.id)}`, null, { expectStatus: [200] });
      if (back?.isLocked !== true) throw new Error(`membership ${m.id} did not read back locked after POST .../lock`);
      plan[0].membership = back;
    }

    let currentOrganizationId = null;
    if (kind === "multiOrg" && pin && pin !== "none") {
      const target = plan.find((p) => p.slot === pin).existing.id;
      const contact = await api("GET", `/api/members/${encodeURIComponent(memberId)}`, null, { expectStatus: [200] });
      await api("PUT", "/api/members", { ...contact, currentOrganizationId: target }, { expectStatus: [200, 204] });
      const back = await api("GET", `/api/members/${encodeURIComponent(memberId)}`, null, { expectStatus: [200] });
      if (back?.currentOrganizationId !== target) {
        throw new Error(`pin ${pin} did not land: contact.currentOrganizationId reads ${back?.currentOrganizationId ?? "null"}, expected ${target}`);
      }
    }
    const contact = await api("GET", `/api/members/${encodeURIComponent(memberId)}`, null, { expectStatus: [200] });
    currentOrganizationId = contact?.currentOrganizationId ?? null;
    const missing = plan.map((p) => p.existing.id).filter((id) => !(contact?.organizations || []).includes(id));
    if (missing.length) throw new Error(`contact ${memberId} does not read back organizations ${missing.join(", ")}`);

    const organizations = plan.map((p) => ({
      slot: p.slot,
      id: p.existing.id,
      name: p.existing.name,
      createdHere: Boolean(p.createdHere),
      role: p.role?.roleName ?? null,
      roleId: p.role?.roleId ?? null,
      membershipId: p.membership?.id ?? null,
      status: p.membership?.status ?? null,
      isLocked: p.membership ? Boolean(p.membership.isLocked) : null,
    }));
    const record = { kind, email, userId, memberId, storeId, currentOrganizationId };
    if (kind === "orgMember") {
      const o = organizations[0];
      Object.assign(record, {
        organizationId: o.id, organizationName: o.name, joinedExistingOrg: !o.createdHere,
        membershipId: o.membershipId, role: o.role, blocked: Boolean(blocked),
      });
    }
    if (kind === "multiOrg") {
      const [a, b] = organizations;
      Object.assign(record, {
        organizationIds: [a.id, b.id], pin: pin || "none",
        orgAId: a.id, orgAName: a.name, orgARole: a.role, orgAMembershipId: a.membershipId,
        orgBId: b.id, orgBName: b.name, orgBRole: b.role, orgBMembershipId: b.membershipId,
      });
    }
    if (organizations.length) record.organizations = organizations;
    return record;
  } catch (e) {
    await deleteDisposableCustomer(api, { email, memberId, organizationIds: owned }).catch(() => {});
    throw e;
  }
}

/**
 * Delete one disposable customer: its account (its membership rows go with it), its contact, and every
 * organization it OWNS — found from the record and from the contact's live organizations, deleted only
 * when the name carries this customer's handle (`ownsOrganization`). A joined organization is kept.
 * Returns `{ deleted, email, organizationIds, keptOrganizationIds }`.
 */
export async function deleteDisposableCustomer(api, { email, memberId, organizationId, organizationIds } = {}) {
  if (!String(email || "").startsWith(DISPOSABLE_PREFIX)) throw new Error(`refusing to delete ${email}: not a disposable customer (${DISPOSABLE_PREFIX}*)`);
  const user = await api("GET", `/api/platform/security/users/${encodeURIComponent(email)}`, null, { expectStatus: [200, 204, 404] });
  const contactId = memberId || user?.memberId || null;
  const candidates = new Set([organizationId, ...(organizationIds || [])].filter(Boolean));
  if (contactId) {
    const contact = await api("GET", `/api/members/${encodeURIComponent(contactId)}`, null, { expectStatus: [200, 204, 404] });
    for (const id of contact?.organizations || []) candidates.add(id);
  }
  const owned = []; const kept = [];
  for (const id of candidates) {
    const o = await api("GET", `/api/members/${encodeURIComponent(id)}`, null, { expectStatus: [200, 204, 404] });
    if (!o?.id) continue;
    (ownsOrganization(email, o.name) ? owned : kept).push(id);
  }
  await deleteEphemeralAccount(api, { email, memberId: contactId, prefix: DISPOSABLE_PREFIX });
  if (owned.length) await api("DELETE", `/api/members?${owned.map((id) => `ids=${encodeURIComponent(id)}`).join("&")}`, null, { expectStatus: [200, 204, 404] });
  return { deleted: Boolean(user?.id || contactId), email, organizationIds: owned, keptOrganizationIds: kept };
}

/** Every organization whose name starts with the disposable prefix (paged member search). */
async function findDisposableOrganizations(api) {
  const out = [];
  for (let skip = 0; skip < 2000; skip += 200) {
    const r = await api("POST", "/api/members/search", { memberType: "Organization", keyword: DISPOSABLE_PREFIX, skip, take: 200 }, { expectStatus: [200, 201] });
    const page = r?.results || [];
    out.push(...page.filter((m) => String(m?.name || "").startsWith(DISPOSABLE_PREFIX)));
    if (page.length < 200) break;
  }
  return out;
}

/**
 * Sweep what crashed runs left behind, older than `maxAgeHours` (so a run in progress is spared):
 * accounts (with their contacts, memberships and owned organizations), then leftover prefixed
 * organizations nobody owns any more. An organization whose name carries no handle timestamp is spared.
 * Returns `{ removed, spared, orgsRemoved, orgsSpared }`.
 */
export async function sweepDisposableCustomers(api, { maxAgeHours = 2, dryRun = false, log = () => {}, now = new Date() } = {}) {
  let removed = 0; let spared = 0; let orgsRemoved = 0; let orgsSpared = 0;
  const old = (name) => { const age = handleAgeHours(name, now); return age != null && (maxAgeHours == null || age >= maxAgeHours); };
  const gone = new Set();
  for (const u of await findEphemeralAccounts(api, DISPOSABLE_PREFIX)) {
    if (!old(u.userName)) { spared += 1; continue; }
    if (dryRun) { log(`  [DRY] would delete ${u.userName}`); removed += 1; continue; }
    const r = await deleteDisposableCustomer(api, { email: u.userName, memberId: u.memberId });
    for (const id of r.organizationIds) gone.add(id);
    orgsRemoved += r.organizationIds.length;
    removed += 1;
  }
  const leftover = [];
  for (const o of await findDisposableOrganizations(api)) {
    if (gone.has(o.id)) continue;
    if (!old(o.name)) { orgsSpared += 1; continue; }
    if (dryRun) { log(`  [DRY] would delete organization ${o.name}`); orgsRemoved += 1; continue; }
    leftover.push(o.id);
  }
  for (let i = 0; i < leftover.length; i += 50) {
    const ids = leftover.slice(i, i + 50);
    await api("DELETE", `/api/members?${ids.map((id) => `ids=${encodeURIComponent(id)}`).join("&")}`, null, { expectStatus: [200, 204, 404] });
  }
  orgsRemoved += leftover.length;
  return { removed, spared, orgsRemoved, orgsSpared };
}
