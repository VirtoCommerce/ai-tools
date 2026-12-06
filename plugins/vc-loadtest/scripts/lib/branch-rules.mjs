// scripts/lib/branch-rules.mjs — what a script-fix branch may change before it is dispatched (spec §3, §4.1 step 6).
//
// The debug smoke runs on the fix branch BEFORE any review, and the job receives the repository's secrets. So
// /loadtest-script changes only the script's documents and request classes, and loadtest-dispatch refuses a
// branch whose diff against main touches anything else — the workflow (.github/), the pipeline scripts, the
// image (Dockerfile*, docker-compose.yml) and the load model (a model change is always a question for a person).
// Stricter than the spec's deny-list on purpose: an allow-list of the two folders the check may edit. Pure.

export const SCRIPT_BRANCH_RE = /^loadtest\/script-[0-9]{2}-[0-9]{2}$/;
export const ALLOWED_PREFIXES = Object.freeze(["K6_Platform/load-tests/graphql/", "K6_Platform/load-tests/requests/"]);
/** Named in the refusal so the reason is the spec's, not a bare "not allowed". */
export const FORBIDDEN = Object.freeze([/^\.github\//, /(^|\/)pipeline\//, /(^|\/)Dockerfile[^/]*$/, /(^|\/)docker-compose\.ya?ml$/, /(^|\/)model\.json$/]);

/**
 * @param {Array<{filename: string, previous_filename?: string}>|string[]} files  the compare API's files (or names)
 * @returns {null | string}  null when the branch may run, else the refusal
 */
export function checkBranchDiff(files) {
  const names = (files || []).flatMap((f) => (typeof f === "string" ? [f] : [f.filename, f.previous_filename].filter(Boolean)));
  if (!names.length) return null;
  const forbidden = names.filter((n) => FORBIDDEN.some((re) => re.test(n)));
  if (forbidden.length) return `the branch changes ${forbidden.join(", ")} — the workflow, pipeline, image and model.json change only through a reviewed PR to main, never on a script-fix branch (spec §3)`;
  const outside = names.filter((n) => !ALLOWED_PREFIXES.some((p) => n.startsWith(p)));
  if (outside.length) return `the branch changes ${outside.join(", ")} — a script-fix branch may change only ${ALLOWED_PREFIXES.join(" and ")} (spec §3, §4.1)`;
  return null;
}
