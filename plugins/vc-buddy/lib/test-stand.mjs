// Tells the QA tools (a clone of ai-tools) about an environment made for one task: its addresses as an env file and its
// two logins in the clone's account store, both in the formats of that clone. Pure parts; bin/test-stand.mjs does the I/O.

/** `vcptcore-vcst1234` as an env name of the QA tools. */
export const envName = (branch) => branch.toLowerCase().replaceAll("-", "_");

export const envFile = ({ env, platform, storefront }) => `# ${env}: the test environment of one task. Written by vc-buddy; delete it with the environment.
ENV_RISK=test
FRONT_URL=${storefront}
BACK_URL=${platform}
ADMIN_URL=${platform}
ADMIN_SHELL_URL=${platform}/apps/admin-shell/#/login
STORE_ID=B2B-store
STOREFRONT_DOMAIN=${new URL(storefront).host}
`;

/** The store with this environment's admin and buyer; everybody else's accounts stay as they are. */
export function withAccounts(store, env, { admin, buyer }) {
  const base = store ?? { version: 2, master: "", shared: {}, accounts: {}, envs: {} };
  if (base.version !== 2) throw new Error("the QA account file is in an older format: npm run creds:migrate in the ai-tools clone converts it");
  const mine = base.envs?.[env] ?? {};
  return {
    ...base,
    envs: {
      ...base.envs,
      [env]: {
        ...mine,
        accounts: {
          ...mine.accounts,
          ADMIN: { login: admin.login, password: admin.password, vars: { login: ["ADMIN_EMAIL", "ADMIN"] } },
          USER: { login: buyer.login, password: buyer.password },
        },
      },
    },
  };
}

const PASSED = ["PASS", "PASS WITH NOTES"];
/** What a finished run says, without its QA vocabulary: enough to tell the operator and to start fixing. */
export function outcome(summary) {
  const verdict = String(summary?.verdict ?? "").replaceAll("_", " ").toUpperCase();
  const count = (v) => (Number.isFinite(v) ? v : null);
  return {
    result: PASSED.includes(verdict) ? "works" : { FAIL: "problems", BLOCKED: "could-not-check" }[verdict] ?? "unknown",
    checked: count(summary?.total_cases),
    passed: count(summary?.passed),
    failed: count(summary?.failed),
    notChecked: count(summary?.blocked),
    toFix: (summary?.to_fix ?? []).map(({ id, what, severity, report, repro }) => ({ id, what, severity, report, repro })),
    separateTickets: [...(summary?.bugs_filed ?? []), ...(summary?.suggested_tickets ?? [])],
    small: summary?.bugs_not_filed ?? [],
    page: summary?.report?.page_url ?? null,
    commented: Boolean(summary?.tracker?.comment_id),
    statusChanges: summary?.status_transitions ?? [],
  };
}
