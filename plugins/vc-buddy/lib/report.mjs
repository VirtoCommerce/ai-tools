// Pure parts of the task report (bin/report.mjs): how much of the code sent to review was redone, and the report's text.
import { isBot } from "./review.mjs";
import { STEPS } from "./journal.mjs";

// Lines nobody writes by hand, and translations: they would drown the number.
export const isWritten = (path) =>
  !/(^|\/)(locales?|Localizations?)\/|(^|\/)(yarn\.lock|package-lock\.json|backend-packages\.json)$|\.(snap|svg|png|jpg|webp)$|\/api\/graphql\/types\.ts$|\/contract\/index\.d\.ts$|\/Migrations\/.*\.Designer\.cs$|ModelSnapshot\.cs$/i.test(path);

// The line numbers a `git diff -U0 --no-prefix` adds, by file.
export function addedLines(diff) {
  const files = new Map();
  let file = null;
  let inHeader = false;
  for (const line of diff.split("\n")) {
    if (line.startsWith("diff --git ")) inHeader = true;
    else if (inHeader && line.startsWith("+++ ")) {
      const path = line.slice(4).replace(/\t$/, "");
      file = path === "/dev/null" || !isWritten(path) ? null : path;
    } else if (line.startsWith("@@ ")) {
      inHeader = false;
      const m = line.match(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/);
      if (!file || !m) continue;
      const set = files.get(file) ?? new Set();
      for (let i = 0; i < Number(m[2] ?? 1); i++) set.add(Number(m[1]) + i);
      if (set.size) files.set(file, set);
    }
  }
  return files;
}

// `git blame --porcelain` as line number → commit.
export function blameLines(porcelain) {
  const at = new Map();
  for (const line of porcelain.split("\n")) {
    const m = line.match(/^([0-9a-f]{40}) \d+ (\d+)/);
    if (m) at.set(Number(m[2]), m[1]);
  }
  return at;
}

// The commit that removed a line last seen in `oid`: the next one on the branch, a real commit before a merge.
// Null when only a merge follows: the line went away with someone else's work on the base branch.
export function removedBy(oid, revParents) {
  const next = revParents.filter(([, ...parents]) => parents.includes(oid));
  return next.find((c) => c.length === 2)?.[0] ?? null;
}

const people = (pr) => (pr.reviews?.nodes ?? []).filter((r) => !isBot(r.author) && r.author?.login !== pr.author?.login && r.submittedAt).sort((a, b) => Date.parse(a.submittedAt) - Date.parse(b.submittedAt));
export const firstReview = (pr) => people(pr)[0] ?? null;

export function remarkFiles(prs) {
  const n = new Map();
  for (const pr of prs) {
    for (const t of pr.reviewThreads?.nodes ?? []) {
      const by = t.comments?.nodes?.[0]?.author;
      if (!by || isBot(by) || by.login === pr.author?.login) continue;
      n.set(t.path, (n.get(t.path) ?? 0) + 1);
    }
  }
  return [...n].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

const sum = (xs) => (xs.length && xs.every((x) => typeof x === "number") ? xs.reduce((a, b) => a + b, 0) : null);
const earliest = (xs) => xs.filter(Boolean).sort()[0] ?? null;
const percent = (part, whole) => (typeof part === "number" && whole ? Math.round((part / whole) * 100) : null);

// The report's numbers: the pull requests (graphql nodes), their metrics (lib/metrics.mjs), the rework of each and the
// journal's numbers (or null).
export function reportFacts({ key, prs, metrics, rework, journal }) {
  const first = sum(rework.map((r) => r.lines));
  const redone = sum(rework.map((r) => r.reworked));
  const open = prs.some((p) => p.state === "OPEN");
  return {
    ticket: key,
    prs: prs.map((p) => p.url),
    outcome: open ? null : prs.some((p) => p.state === "MERGED") ? "merged" : "closed",
    buddy_version: journal?.buddy ?? null,
    model: journal?.model ?? null,
    first_pr_at: earliest(prs.map((p) => p.createdAt)),
    first_review_at: earliest(prs.map((p) => firstReview(p)?.submittedAt)),
    last_merge_at: open ? null : (prs.map((p) => p.mergedAt).filter(Boolean).sort().at(-1) ?? null),
    first_version_lines: first,
    rework_percent: percent(redone, first),
    rework_by_others_percent: percent(sum(rework.map((r) => r.byOthers)), redone),
    lines_added_after_review: sum(rework.map((r) => r.addedLater)),
    remarks: sum(metrics.map((m) => m.threads)),
    review_rounds: metrics.length ? Math.max(...metrics.map((m) => m.reviewRounds)) : null,
    ci_failed_commits: sum(metrics.map((m) => m.failedCommits)),
    self_review: journal?.review ?? null,
    questions_to_operator: journal?.questions ?? null,
    minutes: journal?.steps ?? null,
    minutes_worked: journal?.minutesWorked ?? null,
    minutes_by_clock: journal?.minutesByClock ?? null,
    promised_minutes: journal?.promisedMinutes ?? null,
    tokens: journal?.tokens ?? null,
    cost_usd: journal?.costUsd == null ? null : Math.round(journal.costUsd * 100) / 100,
  };
}

const hoursBetween = (a, b) => (a && b ? (Date.parse(b) - Date.parse(a)) / 3600e3 : null);
const span = (h) => (h === null ? "—" : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`);
const show = (x, unit = "") => (x === null || x === undefined ? "—" : `${x.toLocaleString("en-US")}${unit}`);
const yaml = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? `{ ${Object.entries(v).map(([k, x]) => `${k}: ${x ?? null}`).join(", ")} }` : JSON.stringify(v ?? null));
const STEP_NAMES = { planning: "Planning", building: "Building", showing: "Showing the result", self_review: "Self-review", pull_request: "Pull request", remarks: "Answering remarks", deployment: "Test environment", testing: "Full test" };

// The report as a file. `shared`: the copy for the public repository, without what the task cost.
export function reportText(f, { files = [], shared = false } = {}) {
  const facts = shared ? { ...f, tokens: null, cost_usd: null } : f;
  const row = (name, value) => `| ${name} | ${value} |`;
  const r = f.self_review;
  return [
    "---",
    "# Written by the script. null: not known.",
    ...Object.entries(facts).map(([k, v]) => `${k}: ${yaml(v)}`),
    "---",
    "",
    `# Task report · ${f.ticket}`,
    "",
    `PRs: ${f.prs.join(", ")}`,
    "",
    "## Numbers",
    "",
    "| | |",
    "|---|---|",
    row("Rework after the first review", f.rework_percent === null ? "—" : `${f.rework_percent}% of ${show(f.first_version_lines)} lines`),
    row("Rework committed by others", show(f.rework_by_others_percent, "%")),
    row("Lines added after the first review", show(f.lines_added_after_review)),
    row("Review remarks", show(f.remarks)),
    row("Review rounds", show(f.review_rounds)),
    row("Commits with failed CI", show(f.ci_failed_commits)),
    row("First PR to the first review", span(hoursBetween(f.first_pr_at, f.first_review_at))),
    row("First PR to the last merge", span(hoursBetween(f.first_pr_at, f.last_merge_at))),
    row("Self-review", r ? `${r.rounds} rounds: ${r.found} found, ${r.fixed} fixed, ${r.dropped} dropped` : "—"),
    row("Questions asked with buttons", show(f.questions_to_operator)),
    ...(shared ? [] : [row("Tokens and cost at API prices", f.tokens === null ? "—" : `${show(Math.round(f.tokens / 1e6))}M, ${f.cost_usd === null ? "—" : `$${f.cost_usd}`}`)]),
    "",
    "## Time by step",
    "",
    "The agent at work; waiting for people and CI is left out.",
    "",
    "| Step | Minutes |",
    "|---|---|",
    ...STEPS.map((s) => row(STEP_NAMES[s], show(f.minutes?.[s]))),
    row("**All steps, all sessions added up**", show(f.minutes_worked)),
    row("**By the clock**", show(f.minutes_by_clock)),
    row("Promised before the work", show(f.promised_minutes)),
    "",
    "## Where the remarks landed",
    "",
    ...(files.length ? ["| File | Remarks |", "|---|---|", ...files.map(([p, n]) => row(p ? `\`${p}\`` : "—", n))] : ["None."]),
    "",
  ].join("\n");
}

// The first lines of a report back as numbers, for the trend in the metrics.
export function reportNumbers(text) {
  const pick = (name) => {
    const m = text.match(new RegExp(`^${name}: (-?\\d+(?:\\.\\d+)?)$`, "m"));
    return m ? Number(m[1]) : null;
  };
  return { rework: pick("rework_percent"), others: pick("rework_by_others_percent"), mergedAt: text.match(/^last_merge_at: "([\d:.TZ-]+)"$/m)?.[1] ?? null };
}
