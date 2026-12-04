#!/usr/bin/env node
/**
 * scripts/seed-data/platform/validate-backoffice-rbac-data.mjs
 *
 * STATIC drift-guard for the back-office RBAC fixtures (no network). Wired as `td:validate:rbac`.
 * Covers the fixtures the seeder owns:
 *   - RESTRICTED_CMS_ADMIN   (CMS-123/124): read-only Page Builder, NO builder:update.
 *   - CATALOG_LINK_RESTRICTED (VCST-5318):  products-only Map/Link, NO catalog:categories:link.
 *   - SHELL_SEARCH_NOREAD / SHELL_SEARCH_READ (VCST-6260): pair differing by exactly setting:read + security:read.
 *
 * Asserts:
 *   1. each restricted role's permission set is correct (holds its base/link perms, EXCLUDES its
 *      boundary permission);
 *   2. no runtime GUID leaked into the spec module (VCST-5406 — ids live in aliases.<env>.json);
 *   3. each alias is registered in test-data/aliases.json, its email and role match the spec, its
 *      declared excluded_permission is coherent (equals the spec's excluded perm AND is genuinely
 *      absent from the role), and it carries NO GUID.
 *
 * Exit 1 on any violation.
 */
import "../../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  RESTRICTED_ROLE, RESTRICTED_ACCOUNT, EXCLUDED_PERMISSION, assertRolePermissions,
  CATALOG_LINK_ROLE, CATALOG_LINK_ACCOUNT, CATALOG_LINK_EXCLUDED_PERMISSION, assertCatalogLinkRolePermissions,
  SALESREP_READONLY_ROLE, SALESREP_READONLY_ACCOUNT, SALESREP_READONLY_EXCLUDED_PERMISSION, assertSalesRepReadOnlyRolePermissions,
  SALESREP_ACCOUNTOPS_ROLE, SALESREP_ACCOUNTOPS_ACCOUNT, SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION, assertSalesRepAccountOpsRolePermissions,
  SALESREP_MEMBERONLY_ROLE, SALESREP_MEMBERONLY_ACCOUNT, SALESREP_MEMBERONLY_EXCLUDED_PERMISSION, assertSalesRepMemberOnlyRolePermissions,
  SALESREP_FULL_ROLE, SALESREP_FULL_ACCOUNT, SALESREP_FULL_REQUIRED_PERMISSIONS, assertSalesRepFullRolePermissions,
  CATALOG_READONLY_ROLE, CATALOG_READONLY_ACCOUNT, CATALOG_READONLY_EXCLUDED_PERMISSION,
  CATALOG_READONLY_EXCLUDED_PERMISSIONS, assertCatalogReadOnlyRolePermissions,
  BROWSEFILTERS_READONLY_ROLE, BROWSEFILTERS_READONLY_ACCOUNT, BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION, assertBrowseFiltersReadOnlyRolePermissions,
  BROWSEFILTERS_NONE_ROLE, BROWSEFILTERS_NONE_ACCOUNT, BROWSEFILTERS_NONE_EXCLUDED_PERMISSION, assertBrowseFiltersNoneRolePermissions,
  BROWSEFILTERS_READ_PERMISSION,
  RETURN_AGENT_ROLE, RETURN_AGENT_ACCOUNT, RETURN_AGENT_EXCLUDED_PERMISSION, assertReturnAgentRolePermissions,
  SHELL_SEARCH_NOREAD_ROLE, SHELL_SEARCH_NOREAD_ACCOUNT, SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSION, assertShellSearchNoReadRolePermissions,
  SHELL_SEARCH_READ_ROLE, SHELL_SEARCH_READ_ACCOUNT, SHELL_SEARCH_READ_EXCLUDED_PERMISSION, assertShellSearchReadRolePermissions,
  SHELL_SEARCH_READ_PERMISSIONS, SHELL_SEARCH_NEVER_PERMISSIONS,
  IMP_OPERATOR_ROLE, IMP_OPERATOR_ACCOUNT, IMP_OPERATOR_REQUIRED_PERMISSIONS, assertImpOperatorRolePermissions,
  TASK_READONLY_ROLE, TASK_READONLY_ACCOUNT, TASK_READONLY_EXCLUDED_PERMISSION, assertTaskReadOnlyRolePermissions,
  findGuidLeaks,
} from './backoffice-rbac-specs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const problems = [];
const ok = (m) => console.log(`  ✓ ${m}`);
const fail = (m) => { problems.push(m); console.log(`  ✗ ${m}`); };

console.log('=== validate back-office RBAC fixtures (static drift-guard) ===');

const aliases = JSON.parse(readFileSync(join(ROOT, 'test-data/aliases.json'), 'utf8'));

/** Assert one fixture's alias is registered, GUID-free, and its excluded_permission is coherent. */
function checkAlias(role, account, excludedPermission) {
  const alias = aliases[account.aliasName];
  if (!alias) { fail(`alias ${account.aliasName} not registered in test-data/aliases.json`); return; }

  const emailOk = (alias.email || alias.login) === account.email;
  if (!emailOk) fail(`alias ${account.aliasName}.email must equal the spec email ${account.email}`);
  else ok(`alias ${account.aliasName} registered (email matches spec)`);

  if (alias.role !== role.role_name) {
    fail(`alias ${account.aliasName}.role is "${alias.role}" but the spec role is "${role.role_name}"`);
  } else ok(`alias ${account.aliasName}.role matches spec ("${role.role_name}")`);

  if (excludedPermission === null) {
    // Positive control (FULL): no boundary permission. The load-bearing negative assertion is
    // isAdministrator=false — assert the alias declares it and the spec account honours it.
    if (alias.excluded_permission != null) {
      fail(`alias ${account.aliasName} is a positive control (no boundary perm) — excluded_permission must be null, got "${alias.excluded_permission}"`);
    } else ok(`alias ${account.aliasName} is a positive control (excluded_permission: null)`);
    if (alias.is_administrator !== false || account.isAdministrator !== false) {
      fail(`alias ${account.aliasName} positive control must be isAdministrator=false (exercise the gate, not the bypass) — alias:${alias.is_administrator} spec:${account.isAdministrator}`);
    } else ok(`alias ${account.aliasName} positive control is isAdministrator=false (exercises the real gate)`);
  } else if (alias.excluded_permission !== excludedPermission) {
    // excluded_permission must equal the spec's boundary AND be genuinely absent from the role.
    fail(`alias ${account.aliasName}.excluded_permission is "${alias.excluded_permission}" but the spec boundary is "${excludedPermission}"`);
  } else if (role.permissions.includes(excludedPermission)) {
    fail(`alias ${account.aliasName}.excluded_permission "${excludedPermission}" is INCOHERENT — the role actually grants it`);
  } else {
    ok(`alias ${account.aliasName}.excluded_permission "${excludedPermission}" is coherent (declared + genuinely absent from the role)`);
  }

  // An alias that declares its permission set (business key for the browser lane) must match the spec.
  if (Array.isArray(alias.permissions)) {
    const want = [...role.permissions].sort().join(','); const got = [...alias.permissions].sort().join(',');
    if (want !== got) fail(`alias ${account.aliasName}.permissions [${got}] drifted from the spec role [${want}]`);
    else ok(`alias ${account.aliasName}.permissions match the spec role`);
  }
  if (Array.isArray(alias.excluded_permissions)) {
    const granted = alias.excluded_permissions.filter((p) => role.permissions.includes(p));
    if (granted.length) fail(`alias ${account.aliasName}.excluded_permissions lists ${granted.join(', ')} but the role grants it`);
    else ok(`alias ${account.aliasName}.excluded_permissions are all genuinely absent from the role`);
  }

  const aliasLeaks = findGuidLeaks(JSON.stringify(alias));
  if (aliasLeaks.length) fail(`alias ${account.aliasName} carries a runtime GUID in aliases.json (${aliasLeaks.join(', ')}) — it belongs in aliases.<env>.json`);
  else ok(`alias ${account.aliasName} carries no runtime GUID (platform_id resolves from the env overlay)`);
}

// 1. role permission sets
try { assertRolePermissions(); ok(`role "${RESTRICTED_ROLE.role_name}" is read-only page builder (${RESTRICTED_ROLE.permissions.join(', ')}) — excludes ${EXCLUDED_PERMISSION}`); }
catch (e) { fail(e.message); }

try { assertCatalogLinkRolePermissions(); ok(`role "${CATALOG_LINK_ROLE.role_name}" is a products-only Map/Link role — holds catalog:products:link, excludes ${CATALOG_LINK_EXCLUDED_PERMISSION}`); }
catch (e) { fail(e.message); }

try { assertSalesRepReadOnlyRolePermissions(); ok(`role "${SALESREP_READONLY_ROLE.role_name}" is a read-only Sales Rep admin — holds customer:read, excludes ${SALESREP_READONLY_EXCLUDED_PERMISSION} (+ the other 5 mutate perms)`); }
catch (e) { fail(e.message); }

try { assertSalesRepAccountOpsRolePermissions(); ok(`role "${SALESREP_ACCOUNTOPS_ROLE.role_name}" is the account-ops Sales Rep admin — holds customer:read + platform:security:update, excludes ${SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION} (entity Update 403s)`); }
catch (e) { fail(e.message); }

try { assertSalesRepMemberOnlyRolePermissions(); ok(`role "${SALESREP_MEMBERONLY_ROLE.role_name}" is the member-only Sales Rep admin — holds customer:read + customer:update, excludes ${SALESREP_MEMBERONLY_EXCLUDED_PERMISSION} (Update AND-gate still 403s)`); }
catch (e) { fail(e.message); }

try { assertSalesRepFullRolePermissions(); ok(`role "${SALESREP_FULL_ROLE.role_name}" is the Sales Rep positive control — holds the full CRUD + account-ops set (${SALESREP_FULL_REQUIRED_PERMISSIONS.length} perms), isAdministrator=false`); }
catch (e) { fail(e.message); }

try { assertCatalogReadOnlyRolePermissions(); ok(`role "${CATALOG_READONLY_ROLE.role_name}" is read-only catalog (PLAT-079) — holds catalog:access + catalog:read, excludes ${CATALOG_READONLY_EXCLUDED_PERMISSIONS.join(', ')}`); }
catch (e) { fail(e.message); }

try { assertBrowseFiltersReadOnlyRolePermissions(); ok(`role "${BROWSEFILTERS_READONLY_ROLE.role_name}" holds ${BROWSEFILTERS_READ_PERMISSION}, excludes ${BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION} (VCST-2945 barcode settings: GET 200, PUT 403)`); }
catch (e) { fail(e.message); }

try { assertBrowseFiltersNoneRolePermissions(); ok(`role "${BROWSEFILTERS_NONE_ROLE.role_name}" holds no BrowseFilters permission (VCST-2945: GET, fields and PUT all 403)`); }
catch (e) { fail(e.message); }

// The two VCST-2945 roles must differ by EXACTLY catalog:BrowseFilters:Read — any other difference
// would let a 200-vs-403 result be caused by something other than the permission under test.
{
  const a = new Set(BROWSEFILTERS_READONLY_ROLE.permissions); const b = new Set(BROWSEFILTERS_NONE_ROLE.permissions);
  const diff = [...a].filter((x) => !b.has(x)).concat([...b].filter((x) => !a.has(x)));
  if (diff.length === 1 && diff[0] === BROWSEFILTERS_READ_PERMISSION) ok(`BrowseFilters roles differ by exactly ${BROWSEFILTERS_READ_PERMISSION}`);
  else fail(`BrowseFilters roles must differ by exactly ${BROWSEFILTERS_READ_PERMISSION}, they differ by [${diff.join(", ")}]`);
}

try { assertReturnAgentRolePermissions(); ok(`role "${RETURN_AGENT_ROLE.role_name}" is a return agent (VCST-5883) — holds ${RETURN_AGENT_ROLE.permissions.join(', ')}, excludes ${RETURN_AGENT_EXCLUDED_PERMISSION}`); }
catch (e) { fail(e.message); }

try { assertShellSearchNoReadRolePermissions(); ok(`role "${SHELL_SEARCH_NOREAD_ROLE.role_name}" holds ${SHELL_SEARCH_NOREAD_ROLE.permissions.join(', ')}, excludes ${SHELL_SEARCH_READ_PERMISSIONS.join(' + ')} (VCST-6260 shell search: provider data calls 403)`); }
catch (e) { fail(e.message); }

try { assertShellSearchReadRolePermissions(); ok(`role "${SHELL_SEARCH_READ_ROLE.role_name}" holds ${SHELL_SEARCH_READ_ROLE.permissions.join(', ')} (VCST-6260 control: provider data calls 200)`); }
catch (e) { fail(e.message); }
try { assertTaskReadOnlyRolePermissions(); ok(`role "${TASK_READONLY_ROLE.role_name}" holds ${TASK_READONLY_ROLE.permissions.join(', ')} and no task write (085 TASK-016 create gate)`); }
catch (e) { fail(e.message); }

// The VCST-6260 pair must differ by EXACTLY the two read permissions, and neither may hold order/pricing
// access or a settings/security write — otherwise a provider difference could come from something else.
{
  const a = new Set(SHELL_SEARCH_READ_ROLE.permissions); const b = new Set(SHELL_SEARCH_NOREAD_ROLE.permissions);
  const diff = [...a].filter((x) => !b.has(x)).concat([...b].filter((x) => !a.has(x))).sort();
  const want = [...SHELL_SEARCH_READ_PERMISSIONS].sort();
  if (diff.length === want.length && diff.every((x, i) => x === want[i])) ok(`Shell-search roles differ by exactly ${want.join(' + ')}`);
  else fail(`Shell-search roles must differ by exactly ${want.join(' + ')}, they differ by [${diff.join(', ')}]`);
  const leak = SHELL_SEARCH_NEVER_PERMISSIONS.filter((p) => a.has(p) || b.has(p));
  if (leak.length) fail(`Shell-search roles must not hold ${leak.join(', ')}`); else ok('Shell-search roles hold no order/pricing access and no settings/security write');
}

// 2. no GUID in the spec module (single scan covers both fixtures)
const specSrc = readFileSync(join(ROOT, 'scripts/seed-data/platform/backoffice-rbac-specs.mjs'), 'utf8');
const specLeaks = findGuidLeaks(specSrc);
if (specLeaks.length) fail(`spec module leaks runtime GUID(s): ${specLeaks.join(', ')}`);
else ok('spec module carries no runtime GUID (ids belong in aliases.<env>.json)');

// 3. aliases registered + GUID-free + coherent excluded_permission
checkAlias(RESTRICTED_ROLE, RESTRICTED_ACCOUNT, EXCLUDED_PERMISSION);
checkAlias(CATALOG_LINK_ROLE, CATALOG_LINK_ACCOUNT, CATALOG_LINK_EXCLUDED_PERMISSION);
checkAlias(SALESREP_READONLY_ROLE, SALESREP_READONLY_ACCOUNT, SALESREP_READONLY_EXCLUDED_PERMISSION);
checkAlias(SALESREP_ACCOUNTOPS_ROLE, SALESREP_ACCOUNTOPS_ACCOUNT, SALESREP_ACCOUNTOPS_EXCLUDED_PERMISSION);
checkAlias(SALESREP_MEMBERONLY_ROLE, SALESREP_MEMBERONLY_ACCOUNT, SALESREP_MEMBERONLY_EXCLUDED_PERMISSION);
checkAlias(SALESREP_FULL_ROLE, SALESREP_FULL_ACCOUNT, null); // positive control — no boundary perm
checkAlias(CATALOG_READONLY_ROLE, CATALOG_READONLY_ACCOUNT, CATALOG_READONLY_EXCLUDED_PERMISSION);
checkAlias(BROWSEFILTERS_READONLY_ROLE, BROWSEFILTERS_READONLY_ACCOUNT, BROWSEFILTERS_READONLY_EXCLUDED_PERMISSION);
checkAlias(BROWSEFILTERS_NONE_ROLE, BROWSEFILTERS_NONE_ACCOUNT, BROWSEFILTERS_NONE_EXCLUDED_PERMISSION);
checkAlias(RETURN_AGENT_ROLE, RETURN_AGENT_ACCOUNT, RETURN_AGENT_EXCLUDED_PERMISSION);
checkAlias(SHELL_SEARCH_NOREAD_ROLE, SHELL_SEARCH_NOREAD_ACCOUNT, SHELL_SEARCH_NOREAD_EXCLUDED_PERMISSION);
checkAlias(SHELL_SEARCH_READ_ROLE, SHELL_SEARCH_READ_ACCOUNT, SHELL_SEARCH_READ_EXCLUDED_PERMISSION);
checkAlias(TASK_READONLY_ROLE, TASK_READONLY_ACCOUNT, TASK_READONLY_EXCLUDED_PERMISSION);

// 4. IMP-038 operator. The case removes loginOnBehalf from the role and expects impersonation to stop,
// so it is decidable only if the role holds that permission (else the first half cannot pass) and the
// account has no other source of it: not an administrator, a Customer, one role. The suite reads the
// role by @td(AGENT_TEST_IMP_ROLE.name) and the user by @td(AGENT_TEST_IMP_CUSTOMER.*).
{
  try { assertImpOperatorRolePermissions(); ok(`role "${IMP_OPERATOR_ROLE.role_name}" holds exactly ${IMP_OPERATOR_REQUIRED_PERMISSIONS.join(', ')} (IMP-038)`); }
  catch (e) { fail(e.message); }
  // VCST-6608: an unscoped loginOnBehalf is refused 403, so IMP-038's first half (impersonation works)
  // could not pass; the scope must name the run store token and nothing else.
  const wantScopes = JSON.stringify({ 'platform:security:loginOnBehalf': ['{{STORE_ID}}'] });
  if (JSON.stringify(IMP_OPERATOR_ROLE.storeScopes || {}) !== wantScopes) fail(`IMP_OPERATOR_ROLE.storeScopes must be ${wantScopes} (VCST-6608), got ${JSON.stringify(IMP_OPERATOR_ROLE.storeScopes)}`);
  else ok('IMP_OPERATOR_ROLE scopes loginOnBehalf to {{STORE_ID}} (VCST-6608)');
  const roleAlias = aliases.AGENT_TEST_IMP_ROLE; const acct = aliases[IMP_OPERATOR_ACCOUNT.aliasName];
  if (!roleAlias || !acct) fail('AGENT_TEST_IMP_ROLE / AGENT_TEST_IMP_CUSTOMER must both be registered in test-data/aliases.json');
  else {
    if (roleAlias.name !== IMP_OPERATOR_ROLE.role_name) fail(`AGENT_TEST_IMP_ROLE.name "${roleAlias.name}" != spec role "${IMP_OPERATOR_ROLE.role_name}"`);
    else ok('AGENT_TEST_IMP_ROLE.name matches the spec role');
    if (!IMP_OPERATOR_ROLE.permissions.includes(roleAlias.permission_key)) fail(`AGENT_TEST_IMP_ROLE.permission_key "${roleAlias.permission_key}" is not granted by the spec role`);
    else ok(`AGENT_TEST_IMP_ROLE.permission_key "${roleAlias.permission_key}" is granted by the spec role (IMP-038 removes it)`);
    if (acct.email !== IMP_OPERATOR_ACCOUNT.email) fail(`AGENT_TEST_IMP_CUSTOMER.email "${acct.email}" != spec "${IMP_OPERATOR_ACCOUNT.email}"`);
    else ok('AGENT_TEST_IMP_CUSTOMER.email matches the spec');
    if (acct.role_name !== IMP_OPERATOR_ROLE.role_name) fail(`AGENT_TEST_IMP_CUSTOMER.role_name "${acct.role_name}" != spec role`);
    else ok('AGENT_TEST_IMP_CUSTOMER.role_name matches the spec role');
    if (acct.account_type !== IMP_OPERATOR_ACCOUNT.userType || IMP_OPERATOR_ACCOUNT.isAdministrator !== false) fail(`AGENT_TEST_IMP_CUSTOMER must be a non-admin ${IMP_OPERATOR_ACCOUNT.userType} (alias account_type "${acct.account_type}")`);
    else ok('AGENT_TEST_IMP_CUSTOMER is a non-admin Customer (no admin bypass of the gate under test)');
    if (acct.password !== `{{${IMP_OPERATOR_ACCOUNT.passwordVar}}}`) fail(`AGENT_TEST_IMP_CUSTOMER.password must be the {{${IMP_OPERATOR_ACCOUNT.passwordVar}}} token the seeder sets, got "${acct.password}"`);
    else ok(`AGENT_TEST_IMP_CUSTOMER.password is {{${IMP_OPERATOR_ACCOUNT.passwordVar}}} — the same secret the seeder sets`);
    const leaks = findGuidLeaks(JSON.stringify(roleAlias) + JSON.stringify(acct));
    if (leaks.length) fail(`IMP-038 aliases carry a runtime GUID in aliases.json (${leaks.join(', ')})`);
    else ok('IMP-038 aliases carry no runtime GUID');
  }
}

console.log(`\n${problems.length ? `FAILED — ${problems.length} problem(s)` : 'OK'}`);
process.exit(problems.length ? 1 : 0);
