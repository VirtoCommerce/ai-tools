// scripts/script-check/resume.mjs — whether `begin` continues the sprint's open check or opens a new one (0.5.7, D-085).
//
// A check is the walks, triage, fix, dry-run, smoke attempts and PR of one pass over the storefront. Before 0.5.7 every
// `begin` opened a new one, so a new Claude session (or a plugin update) walked the storefront again — placing real
// orders — and got three fresh smoke attempts. Now `begin` continues the open check while it still describes the
// branch, and opens a new one only when asked (`--new`) or when the check no longer can be continued.

/** The phases a check goes through, in order of the cycle; the last four end it. */
export const PHASES = Object.freeze(["walking", "triaged", "fixed", "smoking", "passed", "blocked-product", "blocked-smoke", "blocked-secret"]);
/** The phases whose later verbs still read the check's HARs. */
const READS_HARS = Object.freeze(["triaged", "fixed", "smoking", "blocked-secret"]);

/**
 * @param {object} input
 * @param {object} input.prev       state.script before this `begin` ({} when none)
 * @param {string} input.sprint     NN-NN asked for
 * @param {{branch: string, sha: string, created: boolean}} input.branch   what beginSprint found
 * @param {boolean} input.fresh     `begin --new`
 * @param {boolean} input.harDir    the check's HAR folder exists
 * @param {string[]} input.saved    the HARs saved in it (`<Group>.walk<N>.har`)
 * @param {string[]} input.groups   the groups the walk covers (share > 0)
 * @param {string[]} input.extraWalks  walks of no group still to be saved (the coverage walk: `Coverage.walk1`)
 * @param {number} input.maxAttempts
 * @returns {{ resume: false, reason: string|null } | { resume: true, phase: string, next: string, walksMissing?: string[], staleRemoved?: string[], attempts?: {used: number, failed: number, max: number, running: string|null}, pr?: object|null }}
 */
export function openCheck({ prev = {}, sprint, branch, fresh = false, harDir = false, saved = [], groups = [], extraWalks = [], maxAttempts = 3 }) {
  if (fresh) return { resume: false, reason: "asked for a new check (--new)" };
  if (!prev.checkId || prev.sprint !== sprint || prev.branch !== branch.branch) return { resume: false, reason: null };
  // The check describes a branch head: a branch created anew, or moved by someone else, is not the one it checked.
  if (branch.created) return { resume: false, reason: `${branch.branch} was cut anew — the open check ${prev.checkId} was of a branch that is gone` };
  if (prev.sha !== branch.sha) return { resume: false, reason: `${branch.branch} is at ${short(branch.sha)}, the open check ${prev.checkId} recorded ${short(prev.sha)} — it moved since` };
  if (!PHASES.includes(prev.phase)) return { resume: false, reason: `the open check is in an unknown phase ${JSON.stringify(prev.phase)}` };
  // The steps between the walks and the smoke's verdict read the check's HARs (triage, fix's compare.json, dry-run):
  // without them only the walks can go on. An ended check (passed, blocked) needs only the journal for report and pr.
  if (!harDir && READS_HARS.includes(prev.phase)) return { resume: false, reason: `the open check's HARs (test-results/${prev.checkId}/har) are gone` };

  const out = { resume: true, phase: prev.phase };
  const attempts = (prev.attempts || []).filter((a) => a.status !== "discarded" && a.status !== "blocked-secret");
  const running = attempts.find((a) => a.status === "running");
  const summary = { used: attempts.length, failed: attempts.filter((a) => a.status === "failed").length, max: maxAttempts, running: running ? running.runId : null };
  const pr = prev.pr || null;
  const dryRunAtHead = prev.dryRun && prev.dryRun.pass && !prev.dryRun.dirty && prev.dryRun.sha === prev.sha;
  switch (prev.phase) {
    case "walking": {
      // The groups' two walks each, and the coverage walk (extraWalks: one, coverage.mjs).
      const missing = [...groups.flatMap((g) => [1, 2].map((n) => `${g}.walk${n}`)), ...extraWalks].filter((w) => !saved.includes(`${w}.har`));
      // A walk cut off before its HAR was saved left its step marks (and console errors): walked again, they would be
      // read with the new ones and give its calls to the steps of the old walk — `begin` removes them.
      const stale = missing.flatMap((w) => [`${w}.steps.json`, `${w}.console.json`]).filter((f) => saved.includes(f));
      return { ...out, walksMissing: missing, ...(stale.length ? { staleRemoved: stale } : {}), next: missing.length ? `walk only what is missing (${missing.join(", ")}), then triage` : "every walk is saved: triage" };
    }
    case "triaged": return { ...out, next: "fix (and wire what triage names), then dry-run" };
    case "fixed": return { ...out, next: dryRunAtHead ? "smoke" : "dry-run, then smoke" };
    case "smoking": return { ...out, attempts: summary, next: running ? `smoke — attempt ${running.n} (${running.runId}) is in CI: wait for it, never launch another` : `smoke — read the last attempt's reasons first (${summary.failed} of ${maxAttempts} failed)` };
    case "blocked-secret": return { ...out, attempts: summary, next: "the operator sets the smoke's secret (the reasons of the last attempt), then smoke" };
    case "passed": return { ...out, attempts: summary, pr, next: pr ? `nothing left: PR #${pr.number} is open — begin --new for a fresh check of the storefront` : "report, commit it (fix --commit-only --message \"report\"), then pr" };
    default: return { ...out, pr, next: pr ? `nothing left: ${prev.phase}, PR #${pr.number} carries the report — begin --new to walk and check again` : "report, commit it (fix --commit-only --message \"report\"), then pr" };
  }
}

const short = (sha) => String(sha || "?").slice(0, 10);
