/**
 * mfa-fixtures-specs.mjs — side-effect-free source of truth for the VCST-5904 MFA-by-email fixtures.
 * Imported by the creator (`mfa-fixtures.mjs`) and the drift guard (`validate-mfa-fixtures-data.mjs`);
 * importing it reads no env, touches no file and makes no request.
 *
 * WHY A CREATOR AND NOT A SEEDED POOL (`.claude/rules/test-data.md` §FIFTH RULE): an MFA account carries
 * terminal per-sign-in state the environment and the case itself use up — the emailed code, the
 * two-factor ticket (single redemption), the wrong-code window and a 15-minute lockout. A shared seeded
 * account would be mid-window for the next case. So every case CREATES its own accounts (lifecycle
 * SCENARIO/STEP, `test-data/models/auth.data-model.json` data.auth.account.mfa-eligible) through
 * `createMfaAccount`, keyed by a per-run `runId`, and the run's teardown sweeps by that runId.
 *
 * WHY OUR OWN STORE: `MultiFactorAuthentication.StoreMode` on {{STORE_ID}} would put every
 * [PRE:SIGNIN_AS] suite into BLOCKED, and the global switch is a whole-stand window
 * (data.auth.platform.mfa-global-on). A disposable `AGENT-TEST-MFA-<runId>` store whose mode we own
 * separates the per-store rule from the global one without touching shared settings. It deliberately
 * carries NO `url`: the storefront resolves a store by host, and a second store with {{STORE_ID}}'s url
 * could capture its traffic. So our store is reachable by API grants that name `storeId`, not by a
 * storefront host — a case that needs the storefront UI uses the orchestrator's global/B2B-store window.
 *
 * NO PUBLIC INBOX: every address is `@example.com` (RFC 2606, undeliverable). A back-office account
 * here receives its code ONLY through the admin notification journal, which needs an admin token —
 * never on a public inbox (the reason the OTP set retired its back-office accounts).
 */

import { LOGIN_ON_BEHALF } from '../../lib/role-scopes.mjs';

export const PREFIX = 'AGENT-TEST-MFA';
export const EMAIL_PREFIX = 'agent-test-mfa-';
export const EMAIL_DOMAIN = 'example.com';
/** The ONLY password source — an env var NAME, never a value (VCST-5406). */
export const PASSWORD_VAR = 'DEFAULT_TEST_PASSWORD';
export const STORE_MODE_SETTING = 'MultiFactorAuthentication.StoreMode';
// No list of StoreMode values lives here: the creator reads the setting's allowedValues from the stand
// (GOLDEN RULE). A transcribed list of the three 3.1000.x values made the creator refuse the VCST-6597
// modes AdminManaged / CustomerChoice the moment they shipped.
export const MFA_NOTIFICATION_TYPE = 'MfaSignInEmailNotification';
/** OrganizationMembership.Status values (Customer.OrganizationMembershipStatuses, KB-A241C915). */
export const MEMBERSHIP_STATUSES = Object.freeze(['Approved', 'Invited', 'Rejected', 'Deleted']);
/** Org-scoped roles (VCST-5028 — org roles live on the membership, never global). */
export const ORG_ROLE_MEMBER = 'org-employee';
export const ORG_ROLE_OPERATOR = 'org-maintainer'; // carries platform:security:loginOnBehalf (live 2026-10-23) — UNSCOPED, so refused since VCST-6608
/**
 * The VCST-6597 company MFA permission. No stock org role carries it (domain-map auth rev 4 D28), a stock role
 * is never edited for a run, and a run role cannot sit on a membership once Customer.MembershipRolesWhitelist is
 * saved (vc-module-customer OrganizationRoleAssignmentAuthorizer: 400 "Role '…' is not allowed for organization
 * memberships") — a GLOBAL setting the creator never writes. So the maintainer holds it through a run role on the
 * ACCOUNT (RUN_ROLES.OrgMfa) beside the same org-employee membership as its member: the token carries the
 * account's own permissions plus the current org's membership ones (OrganizationIdClaimProvider), and
 * MfaUserResolver.CanManageOrganizationAsync checks that principal plus membership of the organization.
 * Limit: a permission in user.Roles makes the maintainer a Backoffice account (KB-1C1755AC), which a Disabled
 * store treats differently — read the pair on a CustomerChoice / company-Required store, never a Disabled one.
 */
export const ORG_MFA_PERMISSION = 'xapi:my_organization:mfa:manage';
/** A back-office role we create per run, read-only, so the Manager/Customer pair differs only by userType. */
export const BACKOFFICE_PERMISSIONS = Object.freeze(['platform:security:read']);
/**
 * Every run role, by tag → the permissions it holds. The
 * ids are roleNameFor(runId, tag): teardown deletes exactly these and nothing else. The MFA permission
 * names are checked against the stand's permission list before a role is written (fail loud, never assumed).
 */
export const RUN_ROLES = Object.freeze({
  Backoffice: BACKOFFICE_PERMISSIONS,
  // platform:security:access/read open Security > Users, where the user blade and its MFA widget live: an
  // mfa-only Manager sees no Security menu (vcst 2026-11-04, KB-CED68DA3). Both roles carry them, so the pair
  // still differs in mfa:manage only.
  MfaRead: Object.freeze(['platform:security:access', 'platform:security:read', 'mfa:read']),
  MfaManage: Object.freeze(['platform:security:access', 'platform:security:read', 'mfa:read', 'mfa:manage']),
  OrgMfa: Object.freeze([ORG_MFA_PERMISSION]), // on the account, see ORG_MFA_PERMISSION — nothing else, so the pair differs in it only
  // VCST-6608 (vc-platform#3191 + vc-module-store#201): the impersonate grant is allowed only when the
  // target's StoreId is in the operator's STORE-SCOPED loginOnBehalf grants; an org-role (unscoped) grant
  // is refused 403. One run role per store an operator kind is bound to, scoped to exactly that store
  // (RUN_ROLE_STORE_SCOPE), so an operator can impersonate its own target and no customer of another store.
  ImpB2b: Object.freeze([LOGIN_ON_BEHALF]),
  ImpMfa: Object.freeze([LOGIN_ON_BEHALF]),
});
/**
 * Run roles whose permissions carry a StoreSelectedScope, by tag → the storeScope ('b2b' | 'mfa') whose
 * store id the scope names — resolved per account exactly like the account's own storeId, never a literal.
 */
export const RUN_ROLE_STORE_SCOPE = Object.freeze({ ImpB2b: 'b2b', ImpMfa: 'mfa' });

/**
 * The account kinds. Every field a kind does not set takes the baseline: Customer, contact, store =
 * the MFA store, emailConfirmed true, lockoutEnabled true, twoFactorEnabled false, no back-office role,
 * no org (the org role applies only when orgs > 0), no impersonation target.
 *
 * The falsifiability contract the drift guard enforces (`.claude/rules/test-data.md` §SECOND RULE):
 *   `sibling`          the kind this one is read AGAINST;
 *   `discriminates`    the ONE property that separates the pair — it must differ;
 *   `allowedConfounds` { field: why it cannot decide what the pair's cases observe } — EVERY other
 *                      data field that differs between the pair must be listed here (on either kind of
 *                      the pair) or the guard fails. An entry naming a field that no longer differs is
 *                      stale and fails too. Meta fields (`META_FIELDS`) are not compared.
 */
const BASE = Object.freeze({
  userType: 'Customer', hasContact: true, emailConfirmed: true, lockoutEnabled: true,
  twoFactorEnabled: false, backofficeRole: false, backofficeRoleTag: 'Backoffice', impersonateRoleTag: null, orgs: 0, orgRole: ORG_ROLE_MEMBER, storeScope: 'mfa', targetKind: null,
});
/** Contract fields, not account data: never compared between siblings. */
export const META_FIELDS = Object.freeze(['sibling', 'discriminates', 'allowedConfounds', 'purpose']);

/**
 * Why the operator kinds still hold the maintainer org role though it no longer decides impersonation:
 * cited by both operator kinds' orgRole confound.
 */
const ORG_MAINTAINER_KEPT = `Since VCST-6608 the unscoped loginOnBehalf of the org-maintainer role is refused 403 (insufficient_access), so the org role cannot decide whether an impersonation starts — the store-scoped run role (impersonateRoleTag) does. It is kept because MFASF-008's state under test names the operator an organization maintainer, and both sides of the pair sit in the same org on the same store.`;

/** Backoffice sign-in reads the GLOBAL switch only (VCST-5904 Jira comment 112278). Cited by both confounds of the userType pair. */
const BACKOFFICE_GLOBAL_ONLY = 'Backoffice sign-in decides the second factor from the global MultiFactorAuthentication.Enabled alone, for every user (VCST-5904 Jira comment 112278: "Backoffice sign-in: the global setting only")';

export const KINDS = Object.freeze({
  'customer-confirmed': { ...BASE, sibling: 'customer-unconfirmed', discriminates: 'emailConfirmed',
    purpose: 'MFA-eligible storefront customer (data.auth.account.mfa-eligible): challenged, served by email' },
  'customer-unconfirmed': { ...BASE, emailConfirmed: false, sibling: 'customer-confirmed', discriminates: 'emailConfirmed',
    purpose: 'Unconfirmed twin: MFA applies but the email provider cannot serve it (mfa_provider_not_available per PR)' },
  'manager-backoffice': { ...BASE, userType: 'Manager', hasContact: false, backofficeRole: true, storeScope: 'none',
    sibling: 'customer-role-for-backoffice', discriminates: 'userType',
    allowedConfounds: {
      storeScope: `${BACKOFFICE_GLOBAL_ONLY} — StoreMode is not an input on that path, so the store an account is bound to cannot decide the userType contrast, which is read on the Backoffice (MFA-001/011/012/016/020/023 against MFA-014). This kind's other cases (MFA-004/026/031/032) are not read against customer-role-for-backoffice.`,
      hasContact: `${BACKOFFICE_GLOBAL_ONLY} — the rule names no member-side input, and MFA-014 compares the customer-role account with its OWN control sign-in (controlStatus vs mfaStatus), so whether a contact backs the account is constant inside that comparison.`,
    },
    purpose: 'Back-office Manager with a back-office role: the Backoffice branch of global MFA' },
  'customer-role-for-backoffice': { ...BASE, backofficeRole: true, sibling: 'manager-backoffice', discriminates: 'userType',
    purpose: 'Customer holding the SAME back-office role: userType, not the role, decides the branch' },
  'b2b-two-org': { ...BASE, orgs: 2, storeScope: 'b2b', sibling: 'customer-confirmed', discriminates: 'orgs',
    allowedConfounds: {
      storeScope: `Whether a challenge happens is the same on both sides when the pair is read: the creator sets the MFA store to Enabled, and every b2b-two-org case is BLOCKED unless operator window W2 has {{STORE_ID}} StoreMode=Enabled (MFASF-005). The org outcome is read between this kind's OWN two memberships on one store (lock Org A, land in Org B), so the bound store is constant inside it. Precondition-dependent: outside W2 the store WOULD decide the challenge — kept because MFASF-005 (Automated) signs in on the storefront, which resolves only {{STORE_ID}}.`,
    },
    purpose: 'Contact in two AGENT-TEST orgs: per-org membership lock/status + current org on the mfa grant' },
  'impersonation-operator': { ...BASE, orgs: 1, orgRole: ORG_ROLE_OPERATOR, impersonateRoleTag: 'ImpB2b', targetKind: 'impersonation-target', storeScope: 'b2b',
    sibling: 'impersonation-target', discriminates: 'impersonateRoleTag',
    allowedConfounds: {
      orgRole: ORG_MAINTAINER_KEPT,
      targetKind: `targetKind provisions the OTHER side of this pair: the operator's fixture creates its impersonation-target in the operator's own org, so both sides of the orgRole contrast see the same accounts; it is not a property of either account's sign-in.`,
    },
    purpose: 'Org maintainer + a run role with loginOnBehalf scoped to the bound store (VCST-6608), and a target member of the same org: does impersonation bypass MFA' },
  'impersonation-target': { ...BASE, orgs: 1, storeScope: 'b2b', sibling: 'impersonation-operator', discriminates: 'impersonateRoleTag',
    purpose: `Org employee in the operator's org, the account impersonation-operator impersonates: created BY that kind (targetKind), never alone` },
  // No supported API yields this on a default stand: users/create's Identity CreateAsync re-enables lockout
  // (Lockout.AllowedForNewUsers) and PUT users restores it unless AllowUpdateProtectedUserFields is on (vc-platform
  // SecurityController). enforceFlags then reports a FIXTURE-GAP, so a case that needs this kind is BLOCKED there.
  'lockout-disabled': { ...BASE, lockoutEnabled: false, sibling: 'customer-confirmed', discriminates: 'lockoutEnabled',
    purpose: 'lockoutEnabled false (data.auth.account.lockout-disabled): what MFA does with an account it cannot lock' },
  'per-user-2fa': { ...BASE, twoFactorEnabled: true, sibling: 'customer-confirmed', discriminates: 'twoFactorEnabled',
    purpose: 'Identity twoFactorEnabled true: per-user 2FA flag against store/global MFA' },
  'manager-mfa-read': { ...BASE, userType: 'Manager', hasContact: false, backofficeRole: true, backofficeRoleTag: 'MfaRead', storeScope: 'none',
    sibling: 'manager-mfa-manage', discriminates: 'backofficeRoleTag',
    purpose: 'Back-office Manager with mfa:read only (data.auth.operator.mfa-read-only): sees the MFA widget and blade, cannot Save, PUT 403' },
  'manager-mfa-manage': { ...BASE, userType: 'Manager', hasContact: false, backofficeRole: true, backofficeRoleTag: 'MfaManage', storeScope: 'none',
    sibling: 'manager-mfa-read', discriminates: 'backofficeRoleTag',
    purpose: 'The same Manager with mfa:read + mfa:manage: the mode can be changed and saved, PUT 200' },
  'org-mfa-maintainer': { ...BASE, orgs: 1, backofficeRole: true, backofficeRoleTag: 'OrgMfa', targetKind: 'org-mfa-member',
    sibling: 'org-mfa-member', discriminates: 'backofficeRole',
    allowedConfounds: {
      backofficeRoleTag: `Names WHICH account-level run role backofficeRole grants; the member holds none (backofficeRole false), so the tag it inherits from the baseline is never applied and cannot decide anything the pair observes.`,
      targetKind: `targetKind provisions the OTHER side of this pair: the maintainer's fixture creates its org-mfa-member in the maintainer's own org on the same store, so both sides see the same organization; it is not a property of either account's sign-in or of the company MFA switch.`,
    },
    purpose: 'Org employee whose account-level run role adds xapi:my_organization:mfa:manage (data.auth.role.org-mfa-manage): Company › Info widget, updateMfaOrganizationMode accepted' },
  'org-mfa-member': { ...BASE, orgs: 1, sibling: 'org-mfa-maintainer', discriminates: 'backofficeRole',
    purpose: `Org employee in the maintainer's org: no company widget, mfa_organization_not_allowed — created BY org-mfa-maintainer (targetKind), never alone` },
  // VCST-6530: a Disabled store skips the code only for its own customers that are not Backoffice accounts, and the
  // default admin-UI access policy counts ANY permission — a back-office role or a storefront org role alike.
  'customer-permission-role': { ...BASE, backofficeRole: true, sibling: 'customer-confirmed', discriminates: 'backofficeRole',
    purpose: 'Own customer of a Disabled run store holding a run role with a permission: a Backoffice account, so the global setting applies (asked) where customer-confirmed passes' },
  'org-member-own-store': { ...BASE, orgs: 1, sibling: 'customer-confirmed', discriminates: 'orgs',
    purpose: 'Own customer of a Disabled run store in one run org as Organization employee (storefront permissions only): read against role-less customer-confirmed' },
  'imp-operator-run-store': { ...BASE, orgs: 1, orgRole: ORG_ROLE_OPERATOR, impersonateRoleTag: 'ImpMfa', targetKind: 'imp-target-run-store',
    sibling: 'imp-target-run-store', discriminates: 'impersonateRoleTag',
    allowedConfounds: {
      orgRole: ORG_MAINTAINER_KEPT,
      targetKind: `targetKind provisions the OTHER side of this pair: the operator's fixture creates its imp-target-run-store in the operator's own org on the run store, so both sides see the same accounts; it is not a property of either account's sign-in or MFA mode.`,
    },
    purpose: 'Org maintainer + a run role with loginOnBehalf scoped to the run store (VCST-6608): an impersonated session on a CustomerChoice store, where the MFA change mutations must be refused' },
  'imp-target-run-store': { ...BASE, orgs: 1, sibling: 'imp-operator-run-store', discriminates: 'impersonateRoleTag',
    purpose: `Org employee on the run store that imp-operator-run-store impersonates: created BY that kind (targetKind), never alone` },
});
export const KIND_NAMES = Object.freeze(Object.keys(KINDS));

/** A runId is a short slug: it lands in emails, store ids and names. */
export function assertRunId(runId) {
  if (!/^[a-z0-9]{3,16}$/.test(String(runId || ''))) throw new Error(`runId "${runId}" must be 3-16 chars [a-z0-9]`);
  return runId;
}
export const newRunId = (now = Date.now()) => now.toString(36).slice(-6) + Math.random().toString(36).slice(2, 5);

export const storeIdFor = (runId) => `${PREFIX}-${assertRunId(runId)}`;
export const invalidUrlFor = (runId) => `https://agent-test-mfa-${assertRunId(runId)}.invalid`;
/** Storefront-binding fields a cloned store must never share with its source. */
export const STOREFRONT_BINDING_FIELDS = Object.freeze(['url', 'secureUrl']);
export const roleNameFor = (runId, tag = 'Backoffice') => {
  if (!(tag in RUN_ROLES)) throw new Error(`unknown run role tag ${tag} (one of ${Object.keys(RUN_ROLES).join(', ')})`);
  return `${PREFIX}-${assertRunId(runId)}-${tag}`;
};
/** Every role id a run may own — the only role ids teardown ever deletes. */
export const roleIdsFor = (runId) => Object.keys(RUN_ROLES).map((tag) => roleNameFor(runId, tag));
export const orgNameFor = (runId, tag) => `${PREFIX}-${assertRunId(runId)}-${tag}`;
/** Every entity of a run carries this marker — the teardown sweep key. */
export const runMarker = (runId) => `${EMAIL_PREFIX}${assertRunId(runId)}-`;
export const emailFor = (runId, kind, n = 0) => {
  if (!KINDS[kind]) throw new Error(`unknown kind ${kind}`);
  return `${runMarker(runId)}${kind}${n ? `-${n}` : ''}@${EMAIL_DOMAIN}`;
};
export const isRunEmail = (email, runId) => String(email || '').toLowerCase().startsWith(runMarker(runId));
export const isRunName = (name, runId) => {
  const base = `${PREFIX}-${runId}`;
  const n = String(name || '');
  return n === base || n.startsWith(`${base}-`);
};

/** A mode must be one the stand's setting allows; `allowedModes` is that list, read live by the creator. */
export function assertStoreMode(mode, allowedModes) {
  if (mode === null || mode === undefined) return;
  if (!Array.isArray(allowedModes) || !allowedModes.length) throw new Error(`StoreMode "${mode}": no allowedValues read from the stand to check it against`);
  if (!allowedModes.includes(mode)) throw new Error(`StoreMode "${mode}" not in the stand's ${allowedModes.join(' / ')}`);
}

/** POST /api/stores body: the minimum cloned from a source store + our mode. */
export function storeBody(runId, source, mode, allowedModes) {
  assertStoreMode(mode, allowedModes);
  const id = storeIdFor(runId);
  return {
    id, name: id, storeState: 'Open', timeZone: source.timeZone || 'UTC',
    catalog: source.catalog, defaultCurrency: source.defaultCurrency, currencies: [...(source.currencies || [])],
    defaultLanguage: source.defaultLanguage, languages: [...(source.languages || [])],
    // email/emailName: a notification's From. url/secureUrl: NEVER cloned (header) — pinned to an
    // unresolvable .invalid host so no storefront host can ever resolve to this store (2026-10-23:
    // another throwaway store that copied B2B-store's url captured the shared storefront for ~7 min).
    url: invalidUrlFor(runId), secureUrl: invalidUrlFor(runId),
    email: source.email, emailName: source.emailName,
    settings: mode == null ? [] : [{ name: STORE_MODE_SETTING, valueType: 'ShortText', value: mode }],
  };
}

/** The store's own override; '' and absent both read as null (no override — the global setting decides). */
export const storeModeOf = (store) => (store?.settings || []).find((s) => s.name === STORE_MODE_SETTING)?.value || null;

/**
 * `defaults` = { currencyCode, defaultLanguage } read by the creator from the store the account is bound
 * to (the run's own store, the B2B store for a 'b2b' kind, {{STORE_ID}} for a store-less one) — GOLDEN
 * RULE: never a literal here, and no fallback: a missing value throws.
 */
export function contactBody({ email, runId, kind, orgIds = [], defaults = {} }) {
  const { currencyCode, defaultLanguage } = defaults;
  if (!currencyCode || !defaultLanguage) throw new Error(`contactBody ${kind}: currencyCode/defaultLanguage must come from the bound store (got ${JSON.stringify(defaults)})`);
  const first = `${PREFIX}-${runId}`;
  return {
    memberType: 'Contact', firstName: first, lastName: kind, fullName: `${first} ${kind}`, name: `${first} ${kind}`,
    emails: [email], organizations: orgIds, status: 'Approved', defaultLanguage, currencyCode,
    outerId: `${PREFIX}:${runId}:${kind}`,
  };
}

export function accountBody({ email, kind, password, memberId, storeId, roles = [] }) {
  const k = KINDS[kind] || BASE;
  return {
    userName: email, email, password, memberId: k.hasContact ? memberId : null,
    storeId: storeId || null, userType: k.userType, isAdministrator: false,
    roles, status: 'Approved', emailConfirmed: k.emailConfirmed, lockoutEnabled: k.lockoutEnabled,
    twoFactorEnabled: k.twoFactorEnabled, passwordExpired: false,
  };
}

/** The flags a created account must read back with. [] = the kind was produced. */
export function accountProblems(kind, user) {
  const k = KINDS[kind] || BASE;
  if (!user) return ['no security account'];
  const out = [];
  for (const f of ['userType', 'emailConfirmed', 'lockoutEnabled', 'twoFactorEnabled']) {
    if (user[f] !== k[f]) out.push(`${f} ${user[f]}, expected ${k[f]}`);
  }
  if (user.isAdministrator) out.push('isAdministrator true');
  if (user.passwordExpired) out.push('passwordExpired true');
  if (k.hasContact && !user.memberId) out.push('no memberId');
  return out;
}

/** Decode a JWT payload without verifying (read amr/claims of a token we just minted). */
export function jwtClaims(token) {
  try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch { return null; }
}

/* ── binding an admin credential to the stand it was minted on ── */

/** The lower-cased host[:port] a URL names; a bare host is accepted as-is; '' when there is none. */
export function hostOf(u) {
  const s = String(u || '').trim();
  if (!s) return '';
  try { return new URL(s.includes('://') ? s : `https://${s}`).host.toLowerCase(); } catch { return ''; }
}
/** The host of a JWT's `iss` claim, decoded WITHOUT verification — '' when the token carries none. */
export const issHostOf = (token) => hostOf(jwtClaims(token)?.iss);
/**
 * VC_ADMIN_REFRESH_FILE contents → { host, refreshToken }. The bound form is JSON
 * {"host": "<BACK_URL host>", "refresh_token": "..."}; anything else is a LEGACY bare token, whose
 * host is null (the caller must then be told the host out of band, VC_ADMIN_REFRESH_HOST).
 */
export function parseRefreshFile(text) {
  const t = String(text || '').trim();
  if (t.startsWith('{')) {
    let j = null;
    try { j = JSON.parse(t); } catch { /* malformed: no host, no token */ }
    return { host: hostOf(j?.host) || null, refreshToken: typeof j?.refresh_token === 'string' ? j.refresh_token.trim() : '' };
  }
  return { host: null, refreshToken: t };
}
export const refreshFileBody = (host, refreshToken) => `${JSON.stringify({ host, refresh_token: refreshToken })}\n`;

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** A reason short enough to be a label is not a reason. */
export const MIN_CONFOUND_REASON = 40;
/**
 * Emails of 66, 67 and 69 characters failed requestMfaChangeCode on vcst, 61 worked (2026-11-04, KB-4D018A86);
 * 65 (customer-role-for-backoffice) is proven on the sign-in path only — keep a change-code kind shorter.
 */
export const MAX_EMAIL_LENGTH = 65;

/**
 * STATIC non-vacuity contract (`td:validate:mfa`). Every kind must differ from its declared sibling in
 * the property it claims to discriminate, and in NOTHING ELSE unless that field is an allowed confound
 * with a reason — and the baseline flags must stay as declared, or the pair observes the same thing on
 * both sides (or a different thing for a reason the pair does not name).
 */
export function specProblems(kinds = KINDS) {
  const out = [];
  for (const [name, k] of Object.entries(kinds)) {
    const sib = kinds[k.sibling];
    if (!sib) { out.push(`${name}: sibling "${k.sibling}" is not a kind`); continue; }
    if (!k.discriminates) out.push(`${name}: no discriminating property declared`);
    else if (same(k[k.discriminates], sib[k.discriminates])) {
      out.push(`${name}: ${k.discriminates} equals its sibling ${k.sibling}'s (${JSON.stringify(k[k.discriminates] ?? null)}) — the pair decides nothing`);
    }
    // Every other data field: equal, or an allowed confound declared on either kind of the pair.
    const allowed = { ...(sib.allowedConfounds || {}), ...(k.allowedConfounds || {}) };
    const fields = new Set([...Object.keys(k), ...Object.keys(sib)].filter((f) => !META_FIELDS.includes(f)));
    for (const f of fields) {
      if (f === k.discriminates || same(k[f], sib[f])) continue;
      if (!allowed[f]) out.push(`${name}: also differs from its sibling ${k.sibling} in ${f} (${JSON.stringify(k[f] ?? null)} vs ${JSON.stringify(sib[f] ?? null)}) — a confound: remove it, or declare allowedConfounds.${f} with why it cannot decide the observation`);
      else if (String(allowed[f]).trim().length < MIN_CONFOUND_REASON) out.push(`${name}: allowedConfounds.${f} gives no reason ("${allowed[f]}")`);
    }
    // A declared allowance that no longer matches a difference is stale — it would silently excuse the next one.
    for (const f of Object.keys(k.allowedConfounds || {})) {
      if (f === k.discriminates) out.push(`${name}: allowedConfounds.${f} names the discriminating property itself`);
      else if (same(k[f], sib[f])) out.push(`${name}: allowedConfounds.${f} is stale — ${f} no longer differs from ${k.sibling}`);
    }
    if (k.targetKind != null && !kinds[k.targetKind]) out.push(`${name}: targetKind "${k.targetKind}" is not a kind`);
    if (!k.purpose) out.push(`${name}: no purpose`);
  }
  const cc = kinds['customer-confirmed'];
  if (cc && !(cc.emailConfirmed && cc.lockoutEnabled && !cc.twoFactorEnabled && cc.userType === 'Customer' && cc.storeScope === 'mfa')) {
    out.push('customer-confirmed is no longer the MFA-eligible baseline (Customer, confirmed, lockout on, 2FA off, MFA store)');
  }
  if (kinds['lockout-disabled']?.lockoutEnabled !== false) out.push('lockout-disabled has lockoutEnabled !== false');
  if (kinds['per-user-2fa']?.twoFactorEnabled !== true) out.push('per-user-2fa has twoFactorEnabled !== true');
  if (kinds['b2b-two-org']?.orgs !== 2) out.push('b2b-two-org must sit in exactly 2 orgs');
  if (kinds['impersonation-operator']?.orgRole !== ORG_ROLE_OPERATOR) out.push('impersonation-operator must hold the operator org role');
  // VCST-6608: an operator kind can impersonate only through a run role scoped to the store its target lives on.
  for (const [name, k] of Object.entries(kinds)) {
    if (k.targetKind && k.orgRole === ORG_ROLE_OPERATOR) {
      if (!k.impersonateRoleTag) out.push(`${name}: an impersonation operator needs impersonateRoleTag — its org role's unscoped loginOnBehalf is refused since VCST-6608`);
      const t = kinds[k.targetKind];
      if (t && t.storeScope !== k.storeScope) out.push(`${name}: its target ${k.targetKind} is bound to storeScope ${t.storeScope}, the operator to ${k.storeScope} — the scoped grant would not cover the target`);
    }
    if (k.impersonateRoleTag == null) continue;
    const tag = k.impersonateRoleTag;
    if (!(tag in RUN_ROLES)) { out.push(`${name}: impersonateRoleTag "${tag}" is not a run role`); continue; }
    if (JSON.stringify(RUN_ROLES[tag]) !== JSON.stringify([LOGIN_ON_BEHALF])) out.push(`RUN_ROLES.${tag} must carry ${LOGIN_ON_BEHALF} and nothing else`);
    if (RUN_ROLE_STORE_SCOPE[tag] !== k.storeScope) out.push(`${name}: impersonateRoleTag ${tag} is scoped to storeScope ${RUN_ROLE_STORE_SCOPE[tag]}, the account is bound to ${k.storeScope} — the operator could not impersonate its own target`);
  }
  for (const tag of Object.keys(RUN_ROLE_STORE_SCOPE)) {
    if (!(tag in RUN_ROLES)) out.push(`RUN_ROLE_STORE_SCOPE.${tag} names no run role`);
    if (!['b2b', 'mfa'].includes(RUN_ROLE_STORE_SCOPE[tag])) out.push(`RUN_ROLE_STORE_SCOPE.${tag} must be a store-bound storeScope (b2b | mfa) — an unscoped loginOnBehalf is refused`);
  }
  for (const [tag, perms] of Object.entries(RUN_ROLES)) {
    if (perms?.includes(LOGIN_ON_BEHALF) && !RUN_ROLE_STORE_SCOPE[tag]) out.push(`RUN_ROLES.${tag} carries ${LOGIN_ON_BEHALF} without a store scope (RUN_ROLE_STORE_SCOPE) — refused since VCST-6608`);
  }
  const om = kinds['org-mfa-maintainer'];
  if (!(om?.backofficeRole && om.backofficeRoleTag === 'OrgMfa' && om.orgRole === kinds['org-mfa-member']?.orgRole)) out.push('org-mfa-maintainer must hold run role OrgMfa on the account and the SAME org role as org-mfa-member');
  if (JSON.stringify(RUN_ROLES.OrgMfa) !== JSON.stringify([ORG_MFA_PERMISSION])) out.push(`RUN_ROLES.OrgMfa must carry ${ORG_MFA_PERMISSION} and nothing else — the pair would differ in more than it`);
  for (const [name, k] of Object.entries(kinds)) {
    if (k.backofficeRole && !(k.backofficeRoleTag in RUN_ROLES)) out.push(`${name}: backofficeRoleTag "${k.backofficeRoleTag}" is not a run role`);
  }
  if (RUN_ROLES.MfaRead?.includes('mfa:manage')) out.push('RUN_ROLES.MfaRead must not carry mfa:manage — the read-only operator would decide nothing');
  if (!/^[a-z0-9.-]+$/.test(EMAIL_DOMAIN) || !/example\.(com|org|net)$/.test(EMAIL_DOMAIN)) out.push(`EMAIL_DOMAIN ${EMAIL_DOMAIN} is not an RFC 2606 reserved domain — a back-office code would reach a real inbox`);
  if (!PREFIX.startsWith('AGENT-TEST-')) out.push('PREFIX must start with AGENT-TEST-');
  // vcst 2026-11-04 (KB-4D018A86): requestMfaChangeCode fails with DB_UPDATE for an account whose email is 66+
  // characters — so every kind's email, at newRunId()'s length, stays at or under MAX_EMAIL_LENGTH.
  const sampleRun = newRunId();
  for (const name of Object.keys(kinds)) {
    const e = `${runMarker(sampleRun)}${name}@${EMAIL_DOMAIN}`;
    if (e.length > MAX_EMAIL_LENGTH) out.push(`${name}: its email is ${e.length} characters at a ${sampleRun.length}-character runId — over ${MAX_EMAIL_LENGTH}, the MFA change code cannot be requested for it; shorten the kind name`);
  }
  return out;
}
