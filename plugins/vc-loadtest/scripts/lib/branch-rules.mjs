// scripts/lib/branch-rules.mjs — what a sprint branch may change before it is dispatched or pushed (D-051).
//
// The script update and the runs happen on `loadtest/sprint-<NN-NN>` before anything is merged, and the CI job gets
// the repository's secrets. So the plugin changes only the script and the sprint's report, and every launch and every
// push of the branch is refused when its diff against the base branch touches anything else:
//   allowed    K6_Platform/load-tests/graphql/, requests/, scenarios/, reports/<NN-NN>/ (this sprint only)
//   named      .github/, pipeline/, Dockerfile*, docker-compose*, model.json — the workflow, the image and the
//              methodology are a person's change, through a normal PR, so the refusal names them
// and the script's oracle may not be loosened: every `check(...)` call and every `assertions(...) { … }` body that
// the base branch's requests/*.js hold must still be in the branch's requests/*.js, unchanged (a multiset over all
// files, so a renamed request class keeps its checks). New checks are welcome. Pure.

export const SPRINT_BRANCH_RE = /^loadtest\/sprint-([0-9]{2}-[0-9]{2})$/;
export const SPRINT_RE = /^[0-9]{2}-[0-9]{2}$/;
export const LOAD_TESTS = "K6_Platform/load-tests/";
export const SCRIPT_PREFIXES = Object.freeze([`${LOAD_TESTS}graphql/`, `${LOAD_TESTS}requests/`, `${LOAD_TESTS}scenarios/`]);
export const REQUESTS_DIR = `${LOAD_TESTS}requests/`;
/** Named in the refusal so the reason is the spec's, not a bare "not allowed". */
export const FORBIDDEN = Object.freeze([/^\.github\//, /(^|\/)pipeline\//, /(^|\/)Dockerfile[^/]*$/, /(^|\/)docker-compose\.ya?ml$/, /(^|\/)model\.json$/]);

export const sprintBranch = (sprint) => `loadtest/sprint-${sprint}`;
export const sprintOfBranch = (branch) => (SPRINT_BRANCH_RE.exec(String(branch || "")) || [])[1] || null;
export const reportsPrefix = (sprint) => `${LOAD_TESTS}reports/${sprint}/`;

/** The paths a sprint branch may change: the script's three folders and this sprint's report folder. */
export function allowedPaths(sprint) {
  return [...SCRIPT_PREFIXES, ...(sprint ? [reportsPrefix(sprint)] : [])];
}

const isAllowed = (name, sprint) => allowedPaths(sprint).some((p) => name.startsWith(p));

/**
 * @param {Array<{filename: string, previous_filename?: string}>|string[]} files  the compare API's files (or names)
 * @param {string|null} sprint  NN-NN of the branch; its report folder is the only one it may write
 * @returns {null | string}  null when the branch may run or be pushed, else the refusal
 */
export function checkBranchDiff(files, sprint = null) {
  const names = (files || []).flatMap((f) => (typeof f === "string" ? [f] : [f.filename, f.previous_filename].filter(Boolean)));
  if (!names.length) return null;
  const forbidden = names.filter((n) => FORBIDDEN.some((re) => re.test(n)));
  if (forbidden.length) return `the branch changes ${forbidden.join(", ")} — the workflow, pipeline, image and model.json (the methodology) change only through a person's PR, never on a sprint branch (D-051)`;
  const outside = names.filter((n) => !isAllowed(n, sprint));
  if (outside.length) return `the branch changes ${outside.join(", ")} — a sprint branch may change only ${allowedPaths(sprint).join(", ")} (D-051)`;
  return null;
}

// ── the script's oracle: a check() is never removed or loosened ──

/** The source without `// …` and `/* … *\/` comments; string literals ('…', "…", `…`) kept as they are. */
export function stripComments(src) {
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); if (e === -1) break; i = e - 1; continue; }
    if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); if (e === -1) break; i = e + 1; out += " "; continue; }
    if (c === '"' || c === "'" || c === "`") {
      const start = i;
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      out += src.slice(start, i + 1);
      continue;
    }
    out += c;
  }
  return out;
}

/** The text from `open` (an index of "(" or "{") to its balanced close, strings skipped; null if never closed. */
function balanced(src, open) {
  const pair = { "(": ")", "{": "}" };
  const want = pair[src[open]];
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") {
      for (i++; i < src.length && src[i] !== c; i++) if (src[i] === "\\") i++;
      continue;
    }
    if (c === src[open]) depth++;
    else if (c === want && --depth === 0) return src.slice(open, i + 1);
  }
  return null;
}

const squash = (s) => s.replace(/\s+/g, " ").trim();

/**
 * The script's oracle in one requests/*.js source: every `check(...)` call (balanced parens) and every
 * `assertions(...) { ... }` method body (balanced braces), comments stripped first, whitespace collapsed to single
 * spaces — so a comment-only edit is not a change of the oracle.
 */
export function extractChecks(source) {
  const src = stripComments(String(source || ""));
  const out = [];
  for (const m of src.matchAll(/\bcheck\s*\(/g)) {
    const t = balanced(src, m.index + m[0].length - 1);
    out.push(squash(`check${t ?? "(<unbalanced>"}`));
  }
  for (const m of src.matchAll(/(^|[\s;}])assertions\s*\(([^)]*)\)\s*\{/g)) {
    const t = balanced(src, m.index + m[0].length - 1);
    out.push(squash(`assertions(${m[2]}) ${t ?? "{<unbalanced>"}`));
  }
  return out;
}

/**
 * Every oracle fragment on the base branch must appear in the branch (a multiset over ALL requests/*.js files).
 * @param {Record<string,string>} baseSources  the base branch's requests/*.js, path → text
 * @param {Record<string,string>} headSources  the branch's, path → text
 * @returns {null | string}  null when none is removed or changed, else the refusal
 */
export function checkOracle(baseSources, headSources) {
  const count = (sources) => {
    const m = new Map();
    for (const [path, text] of Object.entries(sources || {})) for (const c of extractChecks(text)) m.set(c, [...(m.get(c) || []), path]);
    return m;
  };
  const base = count(baseSources);
  const head = count(headSources);
  const lost = [];
  for (const [frag, paths] of base) {
    const have = (head.get(frag) || []).length;
    if (have < paths.length) lost.push(`${paths[0].split("/").pop()}: ${frag.length > 90 ? `${frag.slice(0, 90)}…` : frag}`);
  }
  return lost.length ? `the branch removes or changes ${lost.length} check(s) of the base branch's script — ${lost.slice(0, 5).join(" | ")}${lost.length > 5 ? ` and ${lost.length - 5} more` : ""}: the checks are the script's oracle, and a change the new behaviour would need there is a finding (D-052)` : null;
}

/** requests/*.js paths among a list of changed names (the files whose oracle must be compared). */
export const requestSources = (names) => (names || []).filter((n) => n.startsWith(REQUESTS_DIR) && n.endsWith(".js"));
