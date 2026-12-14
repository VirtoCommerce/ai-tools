#!/usr/bin/env node
/**
 * disposable-customer.mjs — the agent lane's door to `[PRE:DISPOSABLE_CUSTOMER:<kind>]`.
 *
 *   npm run td:customer -- create [--kind personal|orgMember|multiOrg] [options]
 *       Creates a customer for ONE case and prints one JSON line. Always:
 *         kind, email, userId, memberId (the CONTACT id — what xAPI lockOrganizationContact takes),
 *         storeId (the account's store; a password grant must send it as storeId), currentOrganizationId,
 *         passwordKey ("DEFAULT_TEST_PASSWORD")
 *       orgMember   [--org <organizationId|exact name>] [--role employee|maintainer|purchasing-agent] [--blocked]
 *         default: the only member of an organization created for it (no membership row unless --role);
 *         --org: JOINS that existing organization (membership row, --role default employee, Approved);
 *         --blocked: then locks that membership (read back isLocked=true).
 *         + organizationId, organizationName, joinedExistingOrg, membershipId, role, blocked, organizations[]
 *       multiOrg    [--role-a <role>] [--role-b <role>] [--pin a|b|none]
 *         two organizations created for it, a membership row in each (default A = maintainer,
 *         B = employee), both Approved and unlocked; --pin sets contact.currentOrganizationId (read back).
 *         + organizationIds, pin, orgAId, orgAName, orgARole, orgAMembershipId, orgB… (same four), organizations[]
 *       Sign in with that email as plain text and type the password by its NAME (`passwordKey`, in the
 *       form the lane's passwords spell it — e.g. DEFAULT_TEST_PASSWORD_VCST).
 *
 *   npm run td:customer -- delete --email <email>
 *       Deletes that customer (its memberships go with the account), its contact and every organization
 *       created FOR it; a joined organization is kept. Refuses any email without the disposable prefix.
 *
 *   npm run td:customer -- sweep [--max-age-hours 2] [--dry-run]
 *       Deletes leftovers of crashed runs older than the age floor — accounts and prefixed organizations
 *       (a run in progress is spared) — and prints the counts.
 *
 * The create/delete path is scripts/lib/disposable-customer.mjs — the same one the Playwright fixture
 * `disposableCustomer` uses. Never prints a password. Exit 2 = refused (env guard, bad arguments).
 */
import "../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import { argv } from "node:process";
import { api, assertSafeTarget, auth, STORE_ID } from "../lib/seed-common.mjs";
import {
  DISPOSABLE_PREFIX,
  KINDS,
  PINS,
  createDisposableCustomer,
  deleteDisposableCustomer,
  sweepDisposableCustomers,
} from "../lib/disposable-customer.mjs";
import { PASSWORD_VAR, password } from "../lib/loyalty-ephemeral-account.mjs";

const USAGE = "usage: create [--kind personal|orgMember|multiOrg] [--org <id|name>] [--role <role>] [--blocked] "
  + "[--role-a <role>] [--role-b <role>] [--pin a|b|none] | delete --email <email> | sweep [--max-age-hours N] [--dry-run]";
const [, , command, ...rest] = argv;
const flag = (name, fallback = undefined) => {
  const i = rest.indexOf(`--${name}`);
  return i >= 0 && rest[i + 1] && !rest[i + 1].startsWith("--") ? rest[i + 1] : fallback;
};
const fail = (msg) => {
  console.error(`td:customer: ${msg}`);
  process.exit(2);
};

if (!["create", "delete", "sweep"].includes(command)) fail(USAGE);

if (command === "create") {
  const kind = flag("kind", "personal");
  if (!KINDS.includes(kind)) fail(`unknown --kind "${kind}" (${KINDS.join(" | ")})`);
  const pin = flag("pin", "none");
  if (!PINS.includes(pin)) fail(`unknown --pin "${pin}" (${PINS.join(" | ")})`);
  const opts = {
    kind, storeId: STORE_ID, org: flag("org", null), role: flag("role", null), blocked: rest.includes("--blocked"),
    roleA: flag("role-a", null), roleB: flag("role-b", null), pin,
  };
  if (kind !== "orgMember" && (opts.org || opts.role || opts.blocked)) fail("--org / --role / --blocked apply to --kind orgMember only");
  if (kind !== "multiOrg" && (opts.roleA || opts.roleB || pin !== "none")) fail("--role-a / --role-b / --pin apply to --kind multiOrg only");
  if (opts.blocked && !opts.org && !opts.role) fail("--blocked needs a membership row: pass --org (join) or --role");
  assertSafeTarget();
  if (!password()) fail(`${PASSWORD_VAR} is not set — the disposable customer's password comes from it`);
  await auth();
  const customer = await createDisposableCustomer(api, opts);
  console.log(JSON.stringify({ ...customer, passwordKey: PASSWORD_VAR }));
} else if (command === "delete") {
  const email = flag("email");
  if (!email) fail("delete needs --email <email>");
  if (!email.startsWith(DISPOSABLE_PREFIX)) fail(`refusing to delete ${email}: not a disposable customer (${DISPOSABLE_PREFIX}*)`);
  assertSafeTarget();
  await auth();
  const result = await deleteDisposableCustomer(api, { email });
  console.log(JSON.stringify(result.deleted ? result : { ...result, reason: "no such user (already deleted?)" }));
} else {
  assertSafeTarget();
  await auth();
  const maxAgeHours = Number(flag("max-age-hours", "2"));
  const dryRun = rest.includes("--dry-run");
  const result = await sweepDisposableCustomers(api, { maxAgeHours, dryRun, log: (m) => console.error(m) });
  console.log(JSON.stringify(result));
}
