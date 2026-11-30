/**
 * punchout-specs.mjs — single source of truth for the VCST-5886 Punchout cXML test data.
 *
 * SIDE-EFFECT-FREE: no env load, no network, no main(). Imported by seed-punchout.mjs (provision +
 * live verify), validate-punchout-data.mjs (static drift guard) and the teardown-scope unit test.
 *
 * What it declares, and where each value's source of truth is:
 *
 *  1. CONFIGURATIONS — the `Punchout:Configurations` entries are PLATFORM APP SETTINGS, deployed
 *     per env through vc-deploy-dev `infra/environments.yml` (qa1: vc-deploy-dev#6693, then #6926 —
 *     Punchout PR #2 validates the options at platform START and refuses a configuration without an
 *     `Id` or a `StoreId`, so #6926 added Ids qa1-punchout-0..2 and REMOVED configuration 3; its alias
 *     stays registered as RETIRED so a case still citing it resolves to "" + a reason). vc-deploy-dev#7011
 *     (VCST-5888) then added two B2B-store configurations at yml positions 3 and 4 — DEFAULTS and
 *     BADCODES, which differ from configuration 0 ONLY in their default shipment/payment method codes
 *     (see "POSITION vs INDEX" below). There is no
 *     REST endpoint that reads them back, so the deployment is the source of truth and this module
 *     records what was deployed, keyed by TEST_ENV, with its provenance. The seeder writes these
 *     facts to aliases.<env>.json ONLY for an env listed here — every other env resolves them to ""
 *     (a clear miss, never qa1's values). The facts the seeder CAN observe without opening a session
 *     are re-probed live by `seed-punchout.mjs --verify` (VERIFY_PROBES below).
 *     The SharedSecret VALUE is never here: the alias carries the `{{VAR}}` token
 *     (`{{PUNCHOUT_SHARED_SECRET_<n>}}`), promoted by config.js from `.env.local`
 *     `PUNCHOUT_SHARED_SECRET_<n>_<TEST_ENV>` (<n> = 0..3, DEFAULTS, BADCODES).
 *
 *     POSITION vs INDEX — two different numbers, kept apart on purpose:
 *       - `index` is the LEGACY alias number (PUNCHOUT_CONFIG_<index>, 0..3), frozen. The retired
 *         PUNCHOUT_CONFIG_3 keeps index 3 = its yml position under #6693, a configuration that no longer
 *         exists; its secret {{PUNCHOUT_SHARED_SECRET_3}} still matches nothing (cXML 401).
 *       - `position` (configPosition()) is the yml positional index on the CURRENT deployment — the key
 *         of DEPLOYED_CONFIGS[env].configs and of every VERIFY_PROBES `config`. 0..2 equal their index;
 *         DEFAULTS is at position 3 and BADCODES at 4 (#7011). They carry NO index, so "configuration 3"
 *         of a deployment and "PUNCHOUT_CONFIG_3" in a case never mean the same thing. A retired spec
 *         has no position.
 *
 *  2. MAPPINGS — punchout user mappings (`/api/punchout-user-mappings`).
 *     - REQUISITION `AGENT-TEST-PO-300` → a DEDICATED buyer this seeder provisions (contact + Customer
 *       account + ONE org membership, VCST-5887). Exists because {{USER_EMAIL}} is shared by every run
 *       and holds a dozen named carts, so "the cart sent = the default cart" was unobservable on it.
 *       Its carts are emptied by `--reset-buyer-carts` (case Setup + Cleanup). Owned: teardown deletes
 *       mapping, membership, account and contact.
 *     - DEFAULT  `AGENT-TEST-PO-100` → the {{USER_EMAIL}} persona (contact in exactly ONE org — the
 *       single-org side of the org-resolution pair; MULTI_ORG is the other side). CREATED BY /qa-test 1r, deleted at
 *       run close-out. This seeder only REGISTERS it (writes its ids) and must NEVER create, change or
 *       delete it — see PROTECTED_EXTERNAL_IDS / teardownMappingTargets().
 *     - MULTI_ORG `AGENT-TEST-PO-200` → the {{MULTI_ORG_USER_EMAIL}} persona (contact in two orgs).
 *       Owned by this seeder (find-or-create, teardown deletes it by id).
 *
 *  3. BACK-OFFICE ROLES + ACCOUNTS — Manager accounts (isAdministrator=false so the gate applies).
 *     Permission sets are source-derived from vc-module-punchout#1 @ fbb9918a:
 *       - PunchoutUserMappingController: search/GET/new = punchout:read, POST = punchout:create,
 *         PUT = punchout:update, DELETE = punchout:delete.
 *       - Admin SPA widget `member-punchout-user-mapping-widget` registered on `customerDetail2` with
 *         `permission: 'punchout:read'`; the blade gates Save on `punchout:update`, Delete on
 *         `punchout:delete`; the "no security account" warning reads `blade.member.securityAccounts`
 *         (customer module payload — NO platform:security:read needed).
 *     `platform:access` is NOT a registered permission on this build (GET /api/platform/security/
 *     permissions, qa1 2026-10-01) — base back-office entry comes from userType Manager, exactly as the
 *     rbac fixtures document. To open Companies & contacts at all: customer:access + customer:read.
 *     Passwords are `{{DEFAULT_TEST_PASSWORD}}` tokens (resolved from .env.local at seed time).
 */

export const SEED_PREFIX = 'AGENT-TEST-';

// ── 1. Configurations ───────────────────────────────────────────────────────────────────────────

/**
 * The four configurations, env-invariant part: alias name, the env var that holds the secret, and the
 * role each one plays in the test model (VCST-5886-2026-10-01 Parts 1–5). The SECOND RULE pair is
 * 0 vs 1: they must DIFFER on store, on both optional checks and on both lifetimes, or "each
 * SharedSecret selects its own configuration" is undecidable — the guard asserts that divergence.
 */
export const CONFIG_SPECS = [
  { alias: 'PUNCHOUT_CONFIG_0', index: 0, secretVar: 'PUNCHOUT_SHARED_SECRET_0',
    purpose: 'happy path — every optional check ON (sender domain + return-URL allow-list), default-length lifetimes' },
  { alias: 'PUNCHOUT_CONFIG_1', index: 1, secretVar: 'PUNCHOUT_SHARED_SECRET_1',
    purpose: 'checks OFF (no SenderDomain, no AllowedReturnUrls), a DIFFERENT store, short lifetimes (token/session expiry cases)' },
  { alias: 'PUNCHOUT_CONFIG_2', index: 2, secretVar: 'PUNCHOUT_SHARED_SECRET_2',
    purpose: 'StoreId points at a store that does not exist → mapped identity gets cXML 500 (N15)' },
  { alias: 'PUNCHOUT_CONFIG_3', index: 3, secretVar: 'PUNCHOUT_SHARED_SECRET_3',
    purpose: 'RETIRED — was: no StoreId at all → cXML 500 for any identity (N16)',
    retired: 'not deployable since Punchout PR #2 (build 3.1000.0-pr-2): PunchoutOptionsValidator runs at platform start and refuses a configuration without Id/StoreId, so vc-deploy-dev#6926 removed it from vcptcore-qa1 (2026-10-14). Its secret now matches no configuration (cXML 401). The "no StoreId" scenario is a startup failure, not a cXML answer — test it as a deployment check, not with this alias.' },
  // VCST-5888 OrderRequest default methods (vc-deploy-dev#7011). NO `index` — see "POSITION vs INDEX".
  { alias: 'PUNCHOUT_CONFIG_DEFAULTS', position: 3, secretVar: 'PUNCHOUT_SHARED_SECRET_DEFAULTS',
    purpose: 'same store as config 0; DefaultShipmentMethodCode + DefaultPaymentMethodCode name methods ACTIVE on that store — the OrderRequest applies them (VCST-5888 T1 methods / T4)' },
  { alias: 'PUNCHOUT_CONFIG_BADCODES', position: 4, secretVar: 'PUNCHOUT_SHARED_SECRET_BADCODES',
    purpose: 'same store as config 0; default method codes that match NO method of that store (VCST-5888 T17b)' },
];

/** The yml positional index of a configuration on the current deployment; null for a retired one. */
export const configPosition = (spec) => (spec.retired ? null : (spec.position ?? spec.index));

/**
 * SECOND RULE triad for the OrderRequest default methods (VCST-5888): three configurations of ONE store
 * that differ in their default method codes — none (config 0, T17a), active codes (T1/T4), codes that
 * exist nowhere (T17b). Guard [5] asserts the shared store and the three diverging code states.
 */
export const DEFAULT_METHODS_TRIAD = { absent: 'PUNCHOUT_CONFIG_0', valid: 'PUNCHOUT_CONFIG_DEFAULTS', invalid: 'PUNCHOUT_CONFIG_BADCODES' };

/** Configurations a deployment can actually carry (the retired one is excluded everywhere it is probed). */
export const ACTIVE_CONFIG_SPECS = CONFIG_SPECS.filter((c) => !c.retired);

/** Platform default lifetimes when a configuration omits them (developer notes, VCST-5886). */
export const DEFAULT_TOKEN_LIFETIME = '00:15:00';
export const DEFAULT_SESSION_LIFETIME = '04:00:00';

/**
 * What each env actually deployed. Keyed by TEST_ENV. Only envs listed here get config facts in their
 * overlay. Keyed by POSITION (configPosition), never by alias index. `storeExists` is asserted live by
 * the seeder's --verify (GET /api/stores/{id}); `defaultMethodsActive` (true = both codes are ACTIVE
 * methods of the configuration's store, false = neither exists there) by POST /api/shipping/search +
 * /api/payment/search filtered by storeId + codes.
 */
export const DEPLOYED_CONFIGS = {
  vcptcore_qa1: {
    source: 'vc-deploy-dev#6693 infra/environments.yml (Punchout__Configurations__0..3, 2026-10-01) + #6926 (Ids qa1-punchout-0..2 added, configuration 3 removed, 2026-10-14) + #7011 (positions 3 qa1-punchout-defaults, 4 qa1-punchout-badcodes, 2026-10-27)',
    configs: {
      0: { id: 'qa1-punchout-0', storeId: 'B2B-store', storeExists: true, senderDomain: 'NetworkId', allowedReturnUrls: ['https://punchoutcommerce.com/*'],
           tokenLifetime: '00:15:00', sessionLifetime: '04:00:00' },
      1: { id: 'qa1-punchout-1', storeId: 'New-super', storeExists: true, senderDomain: '', allowedReturnUrls: [],
           tokenLifetime: '00:02:00', sessionLifetime: '00:10:00' },
      2: { id: 'qa1-punchout-2', storeId: 'AGENT-TEST-no-such-store', storeExists: false, senderDomain: '', allowedReturnUrls: [],
           tokenLifetime: '', sessionLifetime: '' },
      // #7011: neither sets AllowedReturnUrls or lifetimes (platform defaults apply).
      3: { id: 'qa1-punchout-defaults', storeId: 'B2B-store', storeExists: true, senderDomain: 'NetworkId', allowedReturnUrls: [],
           tokenLifetime: '', sessionLifetime: '',
           defaultShipmentMethodCode: 'FixedRate', defaultPaymentMethodCode: 'DefaultManualPaymentMethod', defaultMethodsActive: true },
      4: { id: 'qa1-punchout-badcodes', storeId: 'B2B-store', storeExists: true, senderDomain: '', allowedReturnUrls: [],
           tokenLifetime: '', sessionLifetime: '',
           defaultShipmentMethodCode: 'AGENT-TEST-NoSuchShipping', defaultPaymentMethodCode: 'AGENT-TEST-NoSuchPayment', defaultMethodsActive: false },
    },
  },
  // vcst: the configurations came with vc-deploy-dev#6935 (no Ids; position 3 had no StoreId) and were read by nothing
  // until #7167 (2026-11-26) pinned Punchout 3.1001.0, added Ids vcst-punchout-0..2 and turned position 3 into DEFAULTS
  // on the existing punchout-3-sharedsecret. No BADCODES (position 4): vcst-qa's vault has no punchout-4-sharedsecret.
  vcst: {
    source: 'vc-deploy-dev#6935 infra/environments.yml (Punchout__Configurations__0..3, branch vcst-qa) + #7167 (Punchout 3.1001.0 pinned, Ids vcst-punchout-0..2, position 3 vcst-punchout-defaults, 2026-11-26)',
    configs: {
      0: { id: 'vcst-punchout-0', storeId: 'B2B-store', storeExists: true, senderDomain: 'NetworkId', allowedReturnUrls: ['https://punchoutcommerce.com/*'],
           tokenLifetime: '00:15:00', sessionLifetime: '04:00:00' },
      1: { id: 'vcst-punchout-1', storeId: 'QA-STORE', storeExists: true, senderDomain: '', allowedReturnUrls: [],
           tokenLifetime: '00:02:00', sessionLifetime: '00:10:00' },
      2: { id: 'vcst-punchout-2', storeId: 'AGENT-TEST-no-such-store', storeExists: false, senderDomain: '', allowedReturnUrls: [],
           tokenLifetime: '', sessionLifetime: '' },
      3: { id: 'vcst-punchout-defaults', storeId: 'B2B-store', storeExists: true, senderDomain: 'NetworkId', allowedReturnUrls: [],
           tokenLifetime: '', sessionLifetime: '',
           defaultShipmentMethodCode: 'FixedRate', defaultPaymentMethodCode: 'DefaultManualPaymentMethod', defaultMethodsActive: true },
    },
    // Positions an active spec claims but this env does not deploy: the guard notes them instead of failing, the
    // overlay resolves them to "" and the verify skips their probes. Add the configuration, then drop the entry.
    absent: { 4: 'BADCODES needs a Key Vault secret punchout-4-sharedsecret on vcst-qa, which does not exist' },
  },
};

/** `{{VAR}}` token for a configuration's secret — the only form a committed file may carry. */
export const secretToken = (spec) => `{{${spec.secretVar}}}`;

/**
 * Overlay fields for one configuration on one env (pure). Effective lifetimes fall back to the
 * platform defaults when the deployment omitted them, so a case asserting "token dies after N minutes"
 * reads the number the platform will actually apply.
 */
export function configOverlayFields(spec, deployed) {
  // An env that deploys some configurations but not this one (vcst has no BADCODES): every fact empty, the
  // reason carried — the same "clear miss" shape as a retired one, so its cases BLOCK instead of reading null.
  if (!deployed) return { ...retiredOverlayFields(spec), retired: false, retiredReason: '', notDeployedReason: `${spec.alias} is not deployed on this env` };
  const tokenLifetime = deployed.tokenLifetime || DEFAULT_TOKEN_LIFETIME;
  const sessionLifetime = deployed.sessionLifetime || DEFAULT_SESSION_LIFETIME;
  return {
    deployed: true,
    configurationId: deployed.id || '',
    storeId: deployed.storeId,
    storeExists: deployed.storeExists,
    senderDomain: deployed.senderDomain,
    senderDomainCheck: Boolean(deployed.senderDomain),
    allowedReturnUrl: deployed.allowedReturnUrls[0] || '',
    returnUrlCheck: deployed.allowedReturnUrls.length > 0,
    tokenLifetime,
    sessionLifetime,
    tokenLifetimeMinutes: hhmmssToMinutes(tokenLifetime),
    sessionLifetimeMinutes: hhmmssToMinutes(sessionLifetime),
    ...defaultMethodFields(deployed),
  };
}

/**
 * Default-method facts (pure). `defaultMethodsDeclared` = at least one code is set; `defaultMethodsActive`
 * is the deployment's declaration (null when no code is set), re-checked live by --verify.
 */
export function defaultMethodFields(deployed = {}) {
  const ship = deployed.defaultShipmentMethodCode || '';
  const pay = deployed.defaultPaymentMethodCode || '';
  const declared = Boolean(ship || pay);
  return {
    defaultShipmentMethodCode: ship,
    defaultPaymentMethodCode: pay,
    defaultMethodsDeclared: declared,
    defaultMethodsActive: declared ? Boolean(deployed.defaultMethodsActive) : null,
  };
}

/** Overlay for a RETIRED configuration (pure): every env fact empty, the reason carried. */
export function retiredOverlayFields(spec) {
  return {
    deployed: false, retired: true, retiredReason: spec.retired, configurationId: '', storeId: '', storeExists: false,
    senderDomain: '', senderDomainCheck: false, allowedReturnUrl: '', returnUrlCheck: false,
    tokenLifetime: '', sessionLifetime: '', tokenLifetimeMinutes: null, sessionLifetimeMinutes: null,
    ...defaultMethodFields(),
  };
}

export function hhmmssToMinutes(s) {
  const m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 60;
}

// ── 2. Mappings ─────────────────────────────────────────────────────────────────────────────────

export const MAPPING_SPECS = [
  // vcst: {{USER_EMAIL}} belongs to no organization there, so the single-org persona is {{ORG_USER_EMAIL}}.
  { alias: 'PUNCHOUT_MAPPING_DEFAULT', externalId: 'AGENT-TEST-PO-100', personaEmailVar: 'USER_EMAIL',
    personaEmailVarByEnv: { vcst: 'ORG_USER_EMAIL' },
    owned: false, maxOrganizations: 1, ownerNote: 'created by /qa-test VCST-5886 step 1r; deleted at run close-out — this seeder only registers it' },
  { alias: 'PUNCHOUT_MAPPING_MULTI_ORG', externalId: 'AGENT-TEST-PO-200', personaEmailVar: 'MULTI_ORG_USER_EMAIL',
    owned: true, minOrganizations: 2, ownerNote: 'seed-punchout.mjs find-or-create; teardown deletes it by id' },
  { alias: 'PUNCHOUT_MAPPING_REQUISITION', externalId: 'AGENT-TEST-PO-300', owned: true, maxOrganizations: 1,
    ownerNote: 'seed-punchout.mjs provisions the buyer AND the mapping (find-or-create); teardown deletes mapping, membership, account, contact',
    buyer: {
      email: 'AGENT-TEST-punchout-buyer@test.virtocommerce.com',
      firstName: 'AGENT-TEST-Punchout', lastName: 'Buyer',
      passwordToken: '{{B2B_USER_PASSWORD}}',
      // The org is DERIVED, never transcribed: the single org of this persona's contact, so the buyer
      // prices exactly like the default punchout persona and differs from it ONLY by owning its carts.
      organizationFromPersonaVar: 'USER_EMAIL',
      orgRoleName: 'Purchasing agent',
      // `--only requisition` scopes seed/teardown/cart-reset to this buyer.
      scope: 'requisition',
      // The requisition handler reads the `default` cart, so a reset leaves exactly one, empty.
      mintDefaultCart: true,
    } },
  // VCST-5888 PNCO-050/052: a SECOND dedicated buyer on the same org/store/config as REQUISITION, owned
  // by suite 113 alone. PunchoutOrderRequestProcessor finds a Returned session by (StoreId,
  // ConfigurationId, UserId) and sessions have NO REST/UI surface (no list, no delete), so "never
  // returned a requisition" can only be restored by a NEW user id: `--renew --only second` deletes
  // and rebuilds this buyer (new userId, same externalId/email) — see seed-punchout.mjs.
  { alias: 'PUNCHOUT_MAPPING_SECOND', externalId: 'AGENT-TEST-PO-400', owned: true, maxOrganizations: 1,
    ownerNote: 'seed-punchout.mjs provisions the buyer AND the mapping (find-or-create); --renew --only second rebuilds it with a new user id; teardown deletes mapping, carts, membership, account, contact',
    buyer: {
      email: 'AGENT-TEST-punchout-buyer2@test.virtocommerce.com',
      firstName: 'AGENT-TEST-Punchout', lastName: 'Second Buyer',
      passwordToken: '{{B2B_USER_PASSWORD}}',
      organizationFromPersonaVar: 'USER_EMAIL',
      orgRoleName: 'Purchasing agent',
      scope: 'second',
      // No cart at all after a reset: the cases create the cart they need ("no pre-existing carts").
      mintDefaultCart: false,
      // PNCO-052 Setup renews it and a renew writes the runtime ids back empty — an empty overlay id is normal.
      renewedByCases: true,
    } },
];

/** Provisioned buyers inside an `--only` scope (all of them when the scope is not a buyer scope). */
export const BUYER_SCOPES = ['requisition', 'second'];
export const buyersInScope = (only, specs = MAPPING_SPECS) => specs.filter((m) => m.buyer && (!BUYER_SCOPES.includes(only) || m.buyer.scope === only));

/** The mapping whose persona the seeder provisions itself (vs. an existing env persona). */
export const isProvisionedBuyer = (spec) => Boolean(spec && spec.buyer);

/** External ids this seeder must never delete or mutate, whatever a search returns. */
export const PROTECTED_EXTERNAL_IDS = new Set(MAPPING_SPECS.filter((m) => !m.owned).map((m) => m.externalId));

/** The env var naming a mapping's persona on one env (pure). */
export const personaEmailVarFor = (spec, env) => spec.personaEmailVarByEnv?.[env] || spec.personaEmailVar;

/**
 * Persona overlay fields (pure): the `{{VAR}}` tokens a case reads as the mapped buyer, so a suite
 * never names the persona variable itself and stays correct on an env that maps a different one.
 */
export function personaOverlayFields(spec, env) {
  const emailVar = personaEmailVarFor(spec, env);
  const passwordVar = emailVar.replace(/_EMAIL$/, '_PASSWORD');
  return { persona_email_var: emailVar, persona_email: `{{${emailVar}}}`, persona_password: `{{${passwordVar}}}` };
}

/** POST /api/punchout-user-mappings body (shape from GET /api/punchout-user-mappings/new). */
export function mappingBody(spec, user) {
  return { isActive: true, externalId: spec.externalId, userId: user.id, userName: user.userName, memberId: user.memberId };
}

/**
 * Teardown scope (pure): from live search results, the mapping ids this seeder may delete — only
 * OWNED specs' externalIds, never a protected one, never an entity whose externalId lacks the seed
 * prefix. A wrong answer here deletes another step's fixture, which is why it is unit-tested.
 */
export function teardownMappingTargets(results = [], specs = MAPPING_SPECS) {
  const owned = new Set(specs.filter((m) => m.owned).map((m) => m.externalId));
  return results
    .filter((r) => r && r.id && typeof r.externalId === 'string')
    .filter((r) => owned.has(r.externalId))
    .filter((r) => !PROTECTED_EXTERNAL_IDS.has(r.externalId))
    .filter((r) => r.externalId.startsWith(SEED_PREFIX))
    .map((r) => r.id);
}

// ── 3. Back-office roles + accounts ─────────────────────────────────────────────────────────────

export const ALL_PUNCHOUT_PERMISSIONS = ['punchout:access', 'punchout:read', 'punchout:create', 'punchout:update', 'punchout:delete'];
export const CONTACTS_BASE_PERMISSIONS = ['customer:access', 'customer:read'];

export const BACKOFFICE_SPECS = [
  {
    alias: 'BACKOFFICE_PUNCHOUT_READ',
    email: 'AGENT-TEST-punchout-reader@test.virtocommerce.com',
    passwordToken: '{{DEFAULT_TEST_PASSWORD}}',
    role: {
      id: 'AGENT-TEST-Punchout-Reader',
      name: 'AGENT-TEST-Punchout-Reader',
      description: 'AGENT-TEST VCST-5886 BSC-2: opens Companies & contacts (customer:access + customer:read) and sees the Punchout user widget (punchout:read). Holds NO punchout:create/update/delete, so Save/Delete must be disabled and POST/PUT/DELETE /api/punchout-user-mappings must 403. Safe to delete.',
      permissions: [...CONTACTS_BASE_PERMISSIONS, 'punchout:read'],
    },
    mustHave: ['punchout:read'],
    mustNotHave: ['punchout:create', 'punchout:update', 'punchout:delete', 'punchout:access'],
    expect: { search: 200, write: 403 },
  },
  {
    alias: 'BACKOFFICE_NO_PUNCHOUT',
    email: 'AGENT-TEST-no-punchout@test.virtocommerce.com',
    passwordToken: '{{DEFAULT_TEST_PASSWORD}}',
    role: {
      id: 'AGENT-TEST-Punchout-None',
      name: 'AGENT-TEST-Punchout-None',
      description: 'AGENT-TEST VCST-5886 BSC-3: opens Companies & contacts (customer:access + customer:read) with NO punchout:* permission, so the Punchout user widget must be hidden and POST /api/punchout-user-mappings/search must 403. Safe to delete.',
      permissions: [...CONTACTS_BASE_PERMISSIONS],
    },
    mustHave: [],
    mustNotHave: [...ALL_PUNCHOUT_PERMISSIONS],
    expect: { search: 403, write: 403 },
  },
];

export const BACKOFFICE_ACCOUNT_TYPE = { userType: 'Manager', isAdministrator: false };

/** PUT /api/platform/security/roles (idempotent upsert keyed by the stable role id). */
export function roleBody(role) {
  return { id: role.id, name: role.name, description: role.description, permissions: role.permissions.map((name) => ({ name })) };
}

/** POST /api/platform/security/users/create body. */
export function accountBody(spec, { password, storeId, roleId }) {
  return {
    userName: spec.email, email: spec.email, password, storeId,
    userType: BACKOFFICE_ACCOUNT_TYPE.userType, isAdministrator: BACKOFFICE_ACCOUNT_TYPE.isAdministrator,
    roles: [{ id: roleId, name: spec.role.name }],
  };
}

// ── 4. Live verify probes that open NO session ──────────────────────────────────────────────────
// Check order in source: secret → sender domain → return URL → user mapping → store. A probe whose
// expected outcome is decided BEFORE the success path writes nothing; config 1's own success path
// would write a PunchoutSession row, so config 1 is verified by the cases, not here.
// `provesMapping: true` = the probe's outcome must CHANGE if the identity were unmapped (guard [8]).
// `config` is a POSITION (configPosition), never a legacy alias index.
// `opensSession: true` = the deliberate exception (VCST-5888): a setup that SUCCEEDS (cXML 200 +
// StartPage) for the dedicated REQUISITION buyer, proving the configuration is live under its secret.
// It writes one PunchoutSession row (expires by its lifetime) and touches NO cart — the setup processor
// neither reads nor writes carts, and the StartPage URL is never followed. Guard [8] allows it only for
// an owned, provisioned buyer.

export const FOREIGN_RETURN_URL = 'https://evil.example.com/return';
export const ALLOWED_RETURN_URL = 'https://punchoutcommerce.com/tools/cxml-punchout-return';

export const VERIFY_PROBES = [
  { name: 'config0 + mapped DEFAULT + foreign return URL → 400 (secret selects config 0; allow-list ON)',
    config: 0, mapping: 'PUNCHOUT_MAPPING_DEFAULT', domain: 'NetworkId', returnUrl: FOREIGN_RETURN_URL, expectCode: '400' },
  { name: 'config0 + mapped DEFAULT + domain DUNS → 401 (sender-domain check ON)',
    config: 0, mapping: 'PUNCHOUT_MAPPING_DEFAULT', domain: 'DUNS', returnUrl: ALLOWED_RETURN_URL, expectCode: '401' },
  { name: 'config2 + mapped DEFAULT → 500 (mapping active; nonexistent store)',
    config: 2, mapping: 'PUNCHOUT_MAPPING_DEFAULT', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '500', provesMapping: true },
  { name: 'config2 + mapped MULTI_ORG → 500 (MULTI_ORG mapping is active and recognised)',
    config: 2, mapping: 'PUNCHOUT_MAPPING_MULTI_ORG', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '500', provesMapping: true },
  { name: 'config2 + unmapped identity → 401 (control: the 500 above is the mapping, not the config)',
    config: 2, identity: 'AGENT-TEST-PO-UNMAPPED', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '401' },
  { name: 'config2 + mapped REQUISITION → 500 (dedicated buyer mapping is active and recognised)',
    config: 2, mapping: 'PUNCHOUT_MAPPING_REQUISITION', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '500', provesMapping: true },
  { name: 'DEFAULTS (position 3) + mapped REQUISITION → 200 + StartPage (secret live; session only, no cart)',
    config: 3, mapping: 'PUNCHOUT_MAPPING_REQUISITION', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '200', opensSession: true },
  { name: 'BADCODES (position 4) + mapped REQUISITION → 200 + StartPage (secret live; session only, no cart)',
    config: 4, mapping: 'PUNCHOUT_MAPPING_REQUISITION', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '200', opensSession: true },
  { name: 'config2 + mapped SECOND → 500 (second buyer mapping is active and recognised)',
    config: 2, mapping: 'PUNCHOUT_MAPPING_SECOND', domain: 'NetworkId', returnUrl: ALLOWED_RETURN_URL, expectCode: '500', provesMapping: true },
  // No opensSession probe for SECOND: every verify would add an Active session to a buyer whose cases
  // (PNCO-050/052) start their own; the config-2 probe proves the mapping, ensureBuyer the sign-in.
];

/** True when a cXML response carries a non-empty StartPage URL (pure; the URL holds a token — never log it). */
export const cxmlHasStartPage = (xml) => /<StartPage>\s*<URL>\s*[^<\s][^<]*<\/URL>/.test(String(xml || ''));

/**
 * Cart reset scope (pure): from a /api/carts/search page, the cart ids that belong to the dedicated
 * buyer and may be deleted. Every cart type goes (default, named, SavedForLater, wishlists) — the
 * buyer exists only for punchout cases — but never a cart of another customer the search returned.
 */
export function buyerCartTargets(results = [], userId) {
  if (!userId) return [];
  return results.filter((c) => c && c.id && c.customerId === userId).map((c) => c.id);
}

const xmlEscape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Minimal PunchOutSetupRequest (cXML 1.2.041) — used only by the seeder's verify probes. */
export function buildSetupRequest({ secret, identity, domain = 'NetworkId', returnUrl, buyerCookie, payloadId, timestamp, supplierUrl }) {
  const bfp = returnUrl == null ? '' : `<BrowserFormPost><URL>${xmlEscape(returnUrl)}</URL></BrowserFormPost>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<cXML payloadID="${xmlEscape(payloadId)}" timestamp="${xmlEscape(timestamp)}" xml:lang="en-US">
<Header>
<From><Credential domain="NetworkId"><Identity>AGENT-TEST-buyer-company</Identity></Credential></From>
<To><Credential domain="NetworkId"><Identity>VirtoCommerce</Identity></Credential></To>
<Sender><Credential domain="${xmlEscape(domain)}"><Identity>${xmlEscape(identity)}</Identity><SharedSecret>${xmlEscape(secret)}</SharedSecret></Credential><UserAgent>AGENT-TEST seed-punchout verify</UserAgent></Sender>
</Header>
<Request deploymentMode="test">
<PunchOutSetupRequest operation="create">
<BuyerCookie>${xmlEscape(buyerCookie)}</BuyerCookie>
${bfp}
<SupplierSetup><URL>${xmlEscape(supplierUrl)}</URL></SupplierSetup>
</PunchOutSetupRequest>
</Request>
</cXML>`;
}

/** cXML Status code from a response body, or null. */
export const cxmlStatusCode = (xml) => (/<Status[^>]*\bcode="(\d+)"/.exec(String(xml || '')) || [])[1] || null;

// ── 5. Catalog fixtures: UoM product pair, punchout price lists, config-1 store FFC (VCST-5887) ─
// Why the punchout seeder owns these rather than seed:products / seed:pricing / seed:store:
//  - seed:products is CSV-driven (test-products.csv) and has no MeasureUnit column; its price lists
//    are date-named, shared by ~100 rows and assigned by CATALOG — a punchout fixture added there
//    would be torn down with (or tear down) unrelated rows.
//  - seed:pricing prices DISCOVERED products in bulk; seed:store configures STORE_ID from stores.csv
//    by a whole-store reconcile. Neither may touch config 1's store (New-super), which is not ours.
// So: OWNED products (the UoM pair, plus five plain ones for VCST-6764), two OWNED store-scoped price lists that price ONLY those products, and one
// guarded field write on config 1's store, all reversed by `--teardown` (also `--only catalog`).
//
// SECOND RULE pairs this section carries:
//  - UoM vs PLAIN: the same shape except MeasureUnit — a distinctive value ('box') vs none, so a cXML
//    <UnitOfMeasure> that ignores the product (always the fallback) FAILS on the UoM line, and one that
//    leaks a non-empty default FAILS on the plain line. 'box' is deliberately not 'EA' (the fallback).
//  - USD vs EUR: every product's EUR amount differs from its USD amount, and the two products differ
//    from each other in both currencies, so a line priced in the wrong currency or swapped with its
//    sibling is visible in the amount alone.

/**
 * Placement is DERIVED, never transcribed: the products go into the catalog + category of the standard
 * fixture this row of test-products.csv names (resolved live by its sku). That category is already in
 * the store's catalog, so the seeder writes no catalog or category. (seed-common ensureCategoryPath is
 * deliberately not used: on an env still on the date-named layout — vcptcore_qa1 — it would create a
 * whole AGENT-TEST-SEED catalog pair.)
 */
export const PRODUCT_PLACEMENT = { csv: 'test-data/products/test-products.csv', keyColumn: 'product_id', key: 'PROD-001', codeColumn: 'sku' };
export const PRODUCT_MIN_STOCK = 100;
export const FALLBACK_UOM = 'EA';

export const PRODUCT_SPECS = [
  { alias: 'PUNCHOUT_PRODUCT_UOM', code: 'AGENT-TEST-PO-UOM-001', name: 'AGENT-TEST-Punchout UoM Box Product',
    measureUnit: 'box', stock: 500, prices: { USD: 24.0, EUR: 21.5 },
    purpose: 'MeasureUnit "box" — the cXML ItemIn UnitOfMeasure must carry the product value, not the EA fallback' },
  { alias: 'PUNCHOUT_PRODUCT_PLAIN', code: 'AGENT-TEST-PO-PLAIN-001', name: 'AGENT-TEST-Punchout Plain Product',
    measureUnit: '', stock: 500, prices: { USD: 12.0, EUR: 10.75 },
    purpose: 'no MeasureUnit — the sibling of the UoM product (fallback side of the pair); plain in-stock EUR line' },
  // VCST-6764 (suite 113, OrderRequest lifecycle): five more plain products, same shape as PLAIN (no
  // MeasureUnit → EA fallback). Every amount is unique across ALL products AND both currencies, so a
  // swapped line, a stale snapshot or a product replaced on a line shows in the amount alone.
  { alias: 'PUNCHOUT_PRODUCT_C', code: 'AGENT-TEST-PO-C-001', name: 'AGENT-TEST-Punchout Product C',
    measureUnit: '', stock: 500, prices: { USD: 7.0, EUR: 6.25 },
    purpose: 'plain line of multi-session S1 (×3)' },
  { alias: 'PUNCHOUT_PRODUCT_D', code: 'AGENT-TEST-PO-D-001', name: 'AGENT-TEST-Punchout Product D',
    measureUnit: '', stock: 500, prices: { USD: 31.0, EUR: 27.4 },
    purpose: 'plain line of multi-session S2 (×1)' },
  { alias: 'PUNCHOUT_PRODUCT_E', code: 'AGENT-TEST-PO-E-001', name: 'AGENT-TEST-Punchout Product E',
    measureUnit: '', stock: 500, prices: { USD: 9.5, EUR: 8.15 },
    purpose: 'plain line of multi-session S2 (×2)' },
  { alias: 'PUNCHOUT_PRODUCT_F', code: 'AGENT-TEST-PO-F-001', name: 'AGENT-TEST-Punchout Product F',
    measureUnit: '', stock: 500, prices: { USD: 45.0, EUR: 39.9 },
    purpose: 'single line of multi-session S3 (×1)' },
  { alias: 'PUNCHOUT_PRODUCT_G', code: 'AGENT-TEST-PO-G-001', name: 'AGENT-TEST-Punchout Product G',
    measureUnit: '', stock: 500, prices: { USD: 17.25, EUR: 14.6 },
    purpose: 'spare — in no session; the extra line an update case (UPD-05/UPD-06 style) adds' },
];

/** The UoM SECOND RULE pair (guard [9]): exactly these two differ on MeasureUnit; every other product is plain. */
export const UOM_PAIR = { uom: 'PUNCHOUT_PRODUCT_UOM', plain: 'PUNCHOUT_PRODUCT_PLAIN' };

/**
 * Cross-product COMBINATIONS (VCST-6764). A combo names which products a multi-session case puts in which
 * session, with quantities; comboFields() expands it into flat @td fields (sku, qty, unit prices, line and
 * session totals per currency) and comboOverlayFields() adds the runtime product ids per env, so a case
 * reads `@td(PUNCHOUT_COMBO_MULTISESSION.s1_l3_id)` — never a literal and never a second alias hop.
 * `limits` states what the combo cannot decide (SECOND RULE: state the fixture's own limits).
 */
export const COMBO_SPECS = [
  { alias: 'PUNCHOUT_COMBO_MULTISESSION',
    purpose: 'three sessions of one buyer with disjoint products: S1 = PLAIN×2, UOM×1, C×3; S2 = D×1, E×2; S3 = F×1; G spare (extra line for an update case)',
    sessions: [
      { key: 's1', lines: [['PUNCHOUT_PRODUCT_PLAIN', 2], ['PUNCHOUT_PRODUCT_UOM', 1], ['PUNCHOUT_PRODUCT_C', 3]] },
      { key: 's2', lines: [['PUNCHOUT_PRODUCT_D', 1], ['PUNCHOUT_PRODUCT_E', 2]] },
      { key: 's3', lines: [['PUNCHOUT_PRODUCT_F', 1]] },
    ],
    spare: 'PUNCHOUT_PRODUCT_G',
    // Declared, not discovered: guard [10] recomputes the line-total ties and fails on any not listed here.
    lineTotalTies: [['s1', 'PUNCHOUT_PRODUCT_PLAIN', 'PUNCHOUT_PRODUCT_UOM']],
    limits: 'In S1 the PLAIN×2 and UOM×1 lines have EQUAL line totals (24.00 USD / 21.50 EUR) — tell those two lines apart by sku, quantity or unit price, never by line total alone. Unit prices and session totals are all distinct.' },
];

const money2 = (n) => (Math.round(n * 100) / 100).toFixed(2);

/** Business fields of a combo (pure; no runtime id). Throws on an unknown product alias. */
export function comboFields(combo, specs = PRODUCT_SPECS) {
  const by = new Map(specs.map((s) => [s.alias, s]));
  const get = (al) => { const s = by.get(al); if (!s) throw new Error(`${combo.alias}: unknown product ${al}`); return s; };
  const out = { sessions: combo.sessions.map((s) => s.key.toUpperCase()).join(',') };
  for (const s of combo.sessions) {
    const tot = { USD: 0, EUR: 0 };
    s.lines.forEach(([al, qty], i) => {
      const p = get(al); const k = `${s.key}_l${i + 1}`;
      Object.assign(out, {
        [`${k}_product`]: al, [`${k}_sku`]: p.code, [`${k}_qty`]: String(qty),
        [`${k}_price_usd`]: money2(p.prices.USD), [`${k}_price_eur`]: money2(p.prices.EUR),
        [`${k}_total_usd`]: money2(p.prices.USD * qty), [`${k}_total_eur`]: money2(p.prices.EUR * qty),
      });
      tot.USD += p.prices.USD * qty; tot.EUR += p.prices.EUR * qty;
    });
    Object.assign(out, {
      [`${s.key}_line_count`]: String(s.lines.length), [`${s.key}_skus`]: s.lines.map(([al]) => get(al).code).join(','),
      [`${s.key}_total_usd`]: money2(tot.USD), [`${s.key}_total_eur`]: money2(tot.EUR),
    });
  }
  if (combo.spare) {
    const p = get(combo.spare);
    Object.assign(out, { spare_product: combo.spare, spare_sku: p.code, spare_price_usd: money2(p.prices.USD), spare_price_eur: money2(p.prices.EUR) });
  }
  return out;
}

/** The runtime-id field names of a combo (`<line>_id`, `spare_id`) — empty in the base registry. */
export function comboIdFields(combo) {
  const f = combo.sessions.flatMap((s) => s.lines.map((_, i) => `${s.key}_l${i + 1}_id`));
  return combo.spare ? [...f, 'spare_id'] : f;
}

/** Overlay ids of a combo from the products write-back `{ alias: { id } }` (pure). */
export function comboOverlayFields(combo, products) {
  const out = {};
  for (const s of combo.sessions) s.lines.forEach(([al], i) => { out[`${s.key}_l${i + 1}_id`] = products?.[al]?.id || ''; });
  if (combo.spare) out.spare_id = products?.[combo.spare]?.id || '';
  return out;
}

/**
 * One OWNED price list per currency, assigned by STORE (not catalog) with an empty condition tree, so
 * every shopper of that store resolves it — and it prices nothing but PRODUCT_SPECS, so no existing
 * product's USD or EUR price can move. `stores` names which configuration's store(s) get an
 * assignment: config 0 (B2B-store) always; the USD list also config 1's store, so a product there is
 * priced once that store has a fulfillment center (EUR is not a currency of config 1's store).
 */
export const PRICELIST_SPECS = [
  { alias: 'PUNCHOUT_PRICELIST_USD', name: 'AGENT-TEST-Punchout-USD', currency: 'USD', priority: 100, storesFromConfigs: [0, 1] },
  { alias: 'PUNCHOUT_PRICELIST_EUR', name: 'AGENT-TEST-Punchout-EUR', currency: 'EUR', priority: 100, storesFromConfigs: [0] },
];
export const assignmentName = (pl, storeId) => `${pl.name} → ${storeId}`;

/** PUT /api/products/prices rows for one product in one owned price list (pure). */
export function priceRows(spec, pricelist, pricelistId, productId) {
  const amount = spec.prices[pricelist.currency];
  if (amount == null) return [];
  return [{ pricelistId, productId, currency: pricelist.currency, list: amount, minQuantity: 1 }];
}

/** POST /api/catalog/products body (pure — the caller adds the store SEO record). */
export function productBody(spec, { catalogId, categoryId, seoInfos = [] }) {
  return {
    catalogId, categoryId, code: spec.code, name: spec.name, productType: 'Physical', vendor: 'QA',
    isActive: true, isBuyable: true, trackInventory: true, measureUnit: spec.measureUnit || null, seoInfos,
  };
}

/**
 * Config 1's store gets ONE fulfillment-center field: its main FFC, set to config 0's store's main FFC
 * (derived live — never a transcribed GUID), only when it has none (null or dangling). An FFC someone
 * else assigned is left alone and not owned. Written GET → change only this field → PUT the FULL body
 * → GET + diff every other field (KB-2CBB229F: PUT /api/stores replaces the whole entity).
 */
export const STORE_FFC_SPEC = {
  alias: 'PUNCHOUT_STORE_FFC_CONFIG_1', targetConfig: 1, sourceConfig: 0, field: 'mainFulfillmentCenterId',
};

/** Store fields a PUT may legitimately change besides the one we set (audit stamps). */
export const STORE_AUDIT_FIELDS = new Set(['modifiedDate', 'modifiedBy']);

/**
 * Decide the store-FFC write (pure). `liveFfcIds` = FFCs that exist; `recorded` = the overlay entry a
 * previous seed wrote ({ owned, assignedFfcId, previousValue }).
 * → { action: 'set'|'none', value, previous, owned }
 */
export function planStoreFfc({ current, desired, liveFfcIds, recorded }) {
  const live = liveFfcIds instanceof Set ? liveFfcIds : new Set(liveFfcIds || []);
  if (current && current === desired && recorded?.owned && recorded.assignedFfcId === desired) {
    return { action: 'none', value: desired, previous: recorded.previousValue ?? '', owned: true };
  }
  if (current && live.has(current)) return { action: 'none', value: current, previous: '', owned: false };
  return { action: 'set', value: desired, previous: current || '', owned: true };
}

/** Decide the teardown restore (pure): only an owned assignment still holding our value is reverted. */
export function planStoreFfcRestore({ current, recorded }) {
  if (!recorded?.owned || !recorded.assignedFfcId) return { action: 'skip', reason: 'not owned by this seeder' };
  if (current !== recorded.assignedFfcId) return { action: 'skip', reason: `changed since the seed (now ${current || 'null'}) — not reverting someone else's value` };
  return { action: 'restore', value: recorded.previousValue || null };
}

/**
 * Deep diff of two store payloads (pure): every path whose value differs, except `allowed` top-level
 * fields and audit stamps at any depth. An array whose elements are all objects with a string `name`
 * (store `settings`) is compared BY NAME, not by index: a full-body PUT /api/stores was observed to
 * return the same 125 settings in a different order (vcptcore_qa1 2026-10-14: Stores.SeoLinksType
 * moved from index 8 to 112), which an index-wise diff reports as hundreds of false changes. Other
 * arrays compare index-wise. Returns [{ path, before, after }].
 */
const byName = (arr) => Array.isArray(arr) && arr.length > 0 && arr.every((x) => x && typeof x === 'object' && typeof x.name === 'string');
export function diffStore(before, after, allowed = new Set()) {
  const out = [];
  const walk = (a, b, path) => {
    const key = path[path.length - 1];
    if (path.length === 1 && allowed.has(key)) return;
    if (STORE_AUDIT_FIELDS.has(key)) return;
    if ((byName(a) || byName(b)) && Array.isArray(a) && Array.isArray(b) && (byName(a) || !a.length) && (byName(b) || !b.length)) {
      const ma = new Map(a.map((x) => [x.name, x])); const mb = new Map(b.map((x) => [x.name, x]));
      if (ma.size !== a.length || mb.size !== b.length) { out.push({ path: path.join('.'), before: `${a.length} items`, after: `${b.length} items (duplicate names)` }); return; }
      for (const n of new Set([...ma.keys(), ...mb.keys()])) walk(ma.get(n), mb.get(n), [...path, n]);
      return;
    }
    if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
      const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
      for (const k of keys) walk(a[k], b[k], [...path, k]);
      return;
    }
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) out.push({ path: path.join('.'), before: a ?? null, after: b ?? null });
  };
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) walk(before?.[k], after?.[k], [k]);
  return out;
}

/** Ownership guard for teardown (pure): only AGENT-TEST products whose code is a spec code. */
export function teardownProductTargets(found = [], specs = PRODUCT_SPECS) {
  const codes = new Set(specs.map((s) => s.code));
  return found.filter((p) => p && p.id && codes.has(p.code) && String(p.name || '').startsWith(SEED_PREFIX)).map((p) => p.id);
}
