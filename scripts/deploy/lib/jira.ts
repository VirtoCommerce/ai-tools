// scripts/deploy/lib/jira.ts — Jira reads for the deploy and hotfix tools: vc-secrets through the vc-init bridge
// (`node "$VC_RUN" jira request …`, pinned to the profile's tracker.baseUrl), else JIRA_EMAIL + JIRA_API_TOKEN.

import { bridgeError, hasBridge, vcRun, warnFallback } from './github.ts';

function jiraAuth(): string | null {
  const email = process.env.JIRA_EMAIL, token = process.env.JIRA_API_TOKEN;
  if (!email || !token) return null;
  return 'Basic ' + Buffer.from(`${email}:${token}`).toString('base64');
}
/** Is there any Jira credential? */
export const canReadJira = (): boolean => hasBridge() || jiraAuth() !== null;

/** One Jira GET (`path` from `/rest/…`). `hint` ends the error when no credential worked. */
export async function jiraGet(path: string, hint = ''): Promise<any> {
  const auth = jiraAuth();
  const tail = hint ? `, or ${hint}` : '';
  if (hasBridge()) {
    try { return JSON.parse(await vcRun(['jira', 'request', '--method', 'GET', '--path', path])); }
    catch (e) {
      if (!auth) throw new Error(`Jira read failed through $VC_RUN (${path}): ${bridgeError(e)} — fix the bridge (/project-init --check), set JIRA_API_TOKEN in .env.local${tail}.`);
      warnFallback('Jira read', e);
    }
  }
  if (!auth) throw new Error(`Tracker creds missing — store the Jira token in vc-secrets with /project-init, or set JIRA_EMAIL + JIRA_API_TOKEN in .env.local (same account)${tail}.`);
  const base = (process.env.JIRA_BASE_URL || 'https://virtocommerce.atlassian.net').replace(/\/$/, '');
  const res = await fetch(`${base}${path}`, { headers: { Authorization: auth, Accept: 'application/json', 'User-Agent': 'vc-deploy' } });
  if (!res.ok) throw new Error(`JIRA ${path} → ${res.status} ${res.statusText}`);
  return res.json();
}
