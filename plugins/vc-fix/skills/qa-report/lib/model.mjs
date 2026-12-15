// One adapter per pipeline's MACHINE record → one ReportModel, so a template never reads a
// pipeline's own file shape and a comment is derived, never re-typed. Case `notes` are dropped
// here on purpose: they carry account emails and fixture detail (reference.md §Sources).
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { join, basename, dirname } from "node:path";
import { imageSize, embedWidth } from "./image-size.mjs";

export class SourceError extends Error {}

export const VERDICTS = {
  test: ["PASS", "PASS_WITH_NOTES", "FAIL", "BLOCKED"],
  fix: ["VERIFIED", "VERIFIED_WITH_NOTES", "FIX_INCOMPLETE", "NEW_REGRESSION", "INTERMITTENT", "BLOCKED"],
  regression: ["GO", "CONDITIONAL_GO", "NO_GO"],
  smoke: ["GO", "CONDITIONAL_GO", "NO_GO"],
};
const TONE = {
  PASS: "pass", VERIFIED: "pass", GO: "pass",
  PASS_WITH_NOTES: "notes", VERIFIED_WITH_NOTES: "notes", CONDITIONAL_GO: "notes", NEW_REGRESSION: "notes",
  FAIL: "fail", FIX_INCOMPLETE: "fail", INTERMITTENT: "fail", NO_GO: "fail",
  BLOCKED: "blocked",
};
const ICON = { pass: "✅", notes: "⚠️", fail: "❌", blocked: "⛔" };
const EXTRA_KEYS = ["title", "lede", "rows", "areas", "questions", "notTested", "context", "shots"];

export function readJson(p) {
  try { return JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, "")); }
  catch (e) { throw new SourceError(`cannot read ${p}: ${e.message}`); }
}

function verdictOf(kind, raw) {
  const v = String(raw ?? "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (!VERDICTS[kind].includes(v)) {
    throw new SourceError(`${kind}: verdict "${raw ?? ""}" is not one of ${VERDICTS[kind].join(" | ")}`);
  }
  const tone = TONE[v];
  return { kind, verdict: v, verdictLabel: v.replace(/_/g, " "), tone, icon: ICON[tone] };
}

/** Deployed facts win over declared ones — the build a reader cares about is the one that ran. */
export function buildLine(build) {
  if (!build) return "unknown";
  if (typeof build === "string") return build;
  const parts = [];
  const live = build.deployed?.platform && build.deployed.platform !== "UNKNOWN" ? build.deployed.platform : null;
  const platform = live ?? build.platform;
  if (platform) parts.push(`platform ${platform}`);
  if (build.theme) parts.push(`theme ${build.theme}`);
  const mods = { ...(build.relevant_modules ?? {}), ...(build.deployed?.relevant_modules ?? {}) };
  for (const [name, v] of Object.entries(mods)) parts.push(`${name} ${v}`);
  if (build.pr_build) parts.push(`PR build ${build.pr_build}`);
  return parts.join(" · ") || "unknown";
}

const empty = () => ({ rows: [], areas: [], questions: [], notTested: [], context: [], shots: [], lede: "", issues: [], failures: null, beforeAfter: [], notFiled: [], toFix: [], suggested: [] });

// An operator override (summary.json `operator_verdict` { value, reason, by, at }) becomes the verdict shown,
// and the comment says so beside the generated one — a silent swap would hide that a person decided it.
function operatorOf(s, generated) {
  const o = s.operator_verdict;
  if (o == null) return null;
  if (!String(o.reason ?? "").trim()) throw new SourceError("summary.json operator_verdict needs a `reason`: an override no one can explain is not a verdict");
  const v = verdictOf("test", o.value);
  return { ...v, operator: { label: v.verdictLabel, generated: generated.verdictLabel, reason: String(o.reason).replace(/\s+/g, " ").trim(), by: o.by ?? "", at: o.at ?? "" } };
}

export function fromQaTest(path) {
  const s = readJson(path);
  const est = s.ac_analysis?.ac_dod_estimate ?? {};
  const c1 = s.regression?.c1;
  const generated = verdictOf("test", s.verdict);
  return {
    ...empty(), ...(operatorOf(s, generated) ?? { ...generated, operator: null }),
    // An acceptance criterion is shown by what it says, its id only as a citation (VCST-7005).
    rows: (s.ac_rows ?? []).map(r => ({ id: r.id ?? "", text: r.title ? `${r.title} (${r.id})` : String(r.id ?? ""),
      result: r.result ?? "", evidence: r.reason ?? (r.rows ?? []).join(", ") })),
    ticket: s.ticket ?? null, title: s.ticket ?? "", runLabel: s.path ? `path ${s.path}` : "",
    env: s.environment ?? "", build: buildLine(s.build), date: s.date ?? "",
    counts: { total: s.total_cases ?? 0, passed: s.passed ?? 0, failed: s.failed ?? 0, blocked: s.blocked ?? 0, notRun: 0 },
    lines: {
      // ONE line, and EMPTY when neither half has a number. "n/a - none stated" is two
      // non-answers occupying a line a reader has to read before learning nothing.
      AC_DOD: [
        est.ac_coverage_pct == null ? null : `${est.ac_coverage_pct}% of acceptance conditions carry evidence`,
        est.dod_total ? `DoD ${est.dod_met ?? 0}/${est.dod_total}` : null,
      ].filter(Boolean).join(" · "),
      // The reader's question is "did anything else break", so lead with a percentage.
      // Suite ids are internal routing and belong on the page, not in a tracker comment.
      REGRESSION: c1?.run_id
        ? `${c1.pass_rate == null ? "?" : `${Math.round(c1.pass_rate * 100)}%`}`
          + `${c1.passed != null && c1.ids != null ? ` (${c1.passed} of ${c1.ids} cases)` : ""}`
          + ` — ${c1.run_id}`
        : `not run${c1?.skipped_reason ? ` — ${c1.skipped_reason}` : ""}`,
      BL: (s.business_rules_verified ?? []).join(", ") || "none",
      // No machine record carries the account a run signed in as, so this is the caller's to --set;
      // unset, the row is left out rather than printing "not recorded" on every comment.
      AS_USER: "",
      NEW_CASES: s.new_cases_authored
        ? `${s.new_cases_authored} authored`
        : "none — the existing suites already cover this",
      RELEASE_GATE: "not assessed",
      RELEASE_NOTE: s.release?.fragment ? `${(s.release.layers ?? []).join("/")} — ${s.release.fragment}`
        : `none — ${s.release?.refusal ?? "not resolved"}`,
    },
    // `title` is what the row is ABOUT; a key alone makes the reader open the ticket to find out.
    bugs: (s.bugs_filed ?? []).map(b => bugEntry(
      b.key, b.title ?? "", b.severity ?? "", (b.relationship ?? "").replace(/\s+(?:of\s+)?[A-Z]+-\d+$/, ""))),
    // An in-scope finding is the ticket's own unfinished work, not a tracker item: one row each, and
    // `status` only once a re-test round has re-run it ("still failing at round 2", "green on <PR>").
    toFix: (s.to_fix ?? []).map((t, i) => ({
      id: t.id ?? `F-${i + 1}`, what: String(t.what ?? "").replace(/\s+/g, " ").trim() || "(untitled)",
      severity: t.severity ?? "", ref: t.ref ?? "", status: t.status ?? "open", report: t.report ?? "",
      repro: t.repro ?? null,
      // `blocking: false` = fix it in this ticket, but it does not hold the verdict (an operator decision).
      blocking: t.blocking !== false,
      impact: String(t.repro?.impact ?? "").replace(/\s+/g, " ").trim(),
      repo: String(t.repro?.repo ?? "").replace(/\s+/g, " ").trim(),
    })),
    // Proposed to the operator and not created (unanswered or skipped): still named, never dropped.
    suggested: (s.suggested_tickets ?? []).map(t => ({
      type: t.type ?? "Bug", what: String(t.what ?? "").replace(/\s+/g, " ").trim() || "(untitled)", severity: t.severity ?? "",
    })),
    // The schema says `summary`/`report`; live artifacts write `draft` and often no summary at all.
    // Read both and fall back to the file name, because a blank row is worse than a terse one.
    // One identifier per row, never two: with no `summary` the title WAS the file name, so printing
    // the path beside it duplicated ~70 chars. The draft is recoverable from the severity folder
    // plus the name, and the page carries the full path.
    notFiled: (s.bugs_not_filed ?? []).map(b => {
      const path = b.report ?? b.draft ?? "";
      return b.summary
        ? { severity: b.severity ?? "Low", title: b.summary, path }
        : { severity: b.severity ?? "Low", title: path ? basename(path, ".md") : "(untitled)", path: "" };
    }),
    evidence: s.screenshots ?? "", imageRoot: dirname(path), pageUrl: s.report?.page_url ?? null,
  };
}

const NEEDS_PAIR = ["VERIFIED", "VERIFIED_WITH_NOTES", "NEW_REGRESSION"];

export function fromVerifyFix(path) {
  const s = readJson(path);
  const v = verdictOf("fix", s.verdict);
  const pairs = (s.before_after ?? []).map(p => ({ check: p.check ?? "", before: p.before ?? "", after: p.after ?? "" }));
  if (!pairs.length && NEEDS_PAIR.includes(v.verdict)) {
    throw new SourceError(`fix: ${v.verdict} needs before_after[] — a fix is proven by a RED→GREEN pair (qa-verify-fix Step 2A)`);
  }
  const shots = (s.before_after ?? []).flatMap(p => [p.before_shot, p.after_shot]).filter(Boolean);
  return {
    ...empty(), ...v,
    ticket: s.ticket ?? null, title: s.ticket ?? "", runLabel: "",
    env: s.environment ?? "", build: buildLine(s.build), date: s.date ?? "",
    counts: { total: s.checklist_total ?? 0, passed: s.checklist_passed ?? 0, failed: s.checklist_failed ?? 0, blocked: 0, notRun: 0 },
    lines: {
      STR: s.str_result ?? "n/a",
      BASELINE: s.baseline_reproduction ?? "n/a",
      BL: (s.business_rules_verified ?? []).join(", ") || "none",
    },
    beforeAfter: pairs, shots,
    // Each side effect carries its DISPOSITION, like /qa-test's findings do. A bare string is the
    // legacy shape and has none, so the cell says `not recorded` rather than reading as "not filed":
    // a finding nobody triaged must not be indistinguishable from one deliberately left alone.
    issues: [...(s.regression_issues ?? []), ...(s.side_effects ?? [])].map(x => {
      if (typeof x === "string") return { what: x, severity: "", ticket: "not recorded" };
      const what = x?.summary ?? x?.title ?? x?.check ?? "(unspecified)";
      return { what, severity: x?.severity ?? "", ticket: x?.ticket || x?.why || "not recorded" };
    }),
    bugs: (s.bugs_filed ?? []).map(b => typeof b === "string" ? bugEntry(b, "") 
      : bugEntry(b.key ?? "", b.title ?? "", b.severity ?? "")),
    evidence: s.artifacts ?? "", imageRoot: dirname(path), pageUrl: s.evidence_artifact ?? null,
  };
}

export function readRunSuites(runDir) {
  if (!existsSync(runDir)) throw new SourceError(`run folder not found: ${runDir}`);
  const files = readdirSync(runDir).filter(f => /^suite-.*results.*\.json$/.test(f));
  if (!files.length) throw new SourceError(`no suite-*-results.json in ${runDir}`);
  const bySuite = new Map();
  for (const f of files) {
    const full = join(runDir, f);
    const raw = readJson(full);
    const id = String(raw.suiteId ?? f.replace(/^suite-|-results.*$/g, ""));
    const cases = Array.isArray(raw.testCases) ? raw.testCases : [];
    const mtime = statSync(full).mtimeMs;
    const prev = bySuite.get(id);
    if (!prev || cases.length > prev.cases.length || (cases.length === prev.cases.length && mtime > prev.mtime)) {
      bySuite.set(id, { id, name: raw.suiteName ?? id, env: raw.environment ?? "", startedAt: raw.startedAt ?? "",
        completedAt: String(raw.completedAt ?? "").trim(), cases, mtime });
    }
  }
  const suites = [...bySuite.values()].sort((a, b) => a.id.localeCompare(b.id));
  const open = suites.filter(s => !s.completedAt).map(s => s.id);
  if (open.length) {
    throw new SourceError(`suite ${open.join(", ")} has no completedAt — the run is not consolidated; finish it (qa-regression Step 6) before reporting`);
  }
  return suites;
}

const statusOf = s => {
  const v = String(s ?? "").toUpperCase();
  if (v.startsWith("PASS")) return "passed";
  if (v.startsWith("FAIL")) return "failed";
  if (v.startsWith("BLOCK")) return "blocked";
  return "notRun";
};

export function fromRun(runDir, kind, verdict, ticket = null) {
  const v = verdictOf(kind, verdict);
  const suites = readRunSuites(runDir);
  const counts = { total: 0, passed: 0, failed: 0, blocked: 0, notRun: 0 };
  const failures = [];
  const rows = suites.map(s => {
    const c = { passed: 0, failed: 0, blocked: 0, notRun: 0 };
    for (const tc of s.cases) {
      const st = statusOf(tc.status);
      c[st]++;
      if (st === "failed" || st === "blocked") {
        failures.push({ id: String(tc.id ?? ""), title: String(tc.title ?? ""), result: st === "failed" ? "FAIL" : "BLOCKED", suite: s.id });
      }
    }
    for (const k of Object.keys(c)) counts[k] += c[k];
    counts.total += s.cases.length;
    return { id: s.id, text: s.name, result: c.failed ? "FAIL" : c.blocked ? "BLOCKED" : c.passed > 0 ? "PASS" : "NOT_RUN", evidence: `${c.passed}/${s.cases.length}` };
  });
  const evaluated = counts.total - counts.notRun;
  const runLabel = basename(runDir.replace(/[\\/]+$/, ""));
  return {
    ...empty(), ...v,
    ticket, title: runLabel, runLabel,
    env: suites[0]?.env ?? "", build: "", date: (suites[0]?.startedAt ?? "").slice(0, 10),
    counts,
    lines: {
      SUITES: suites.map(s => s.id).join(", "),
      PASS_RATE: evaluated ? `${Math.round((counts.passed / evaluated) * 100)}%` : "n/a",
      GATES: "see the report page",
    },
    rows, failures, bugs: [],
    evidence: runDir, imageRoot: runDir, pageUrl: null,
  };
}

// The COMMENT's header answers "where, on what, as whom". A machine-written env/build string
// carries its explanation in parentheses, which is page material: strip the asides and collapse
// the whitespace. This is a structural removal, never a mid-line cut — the renderer's whole
// doctrine is that it fails loudly rather than truncating. Applied to the ENV and BUILD header
// lines in templateData ONLY: in a finding's text a parenthesis is content ("shows $0 (expected
// $10)"), so bug titles and side effects are never compacted. The page shows every string in full.
export const compact = (v) => String(v ?? "").replace(/\s*\([^()]*\)/g, "").replace(/\s+/g, " ").trim();

// A bug key alone makes the reader open the ticket to find out whether it matters. Every kind
// that lists filed bugs shows what each one is ABOUT; `label` and `ref` are built here so the
// templates need no conditional (the engine has no nested sections): `ref` carries the relation
// in parentheses only when there is one, never `KEY ()`.
export function bugEntry(key, what = "", severity = "", relation = "") {
  const w = String(what ?? "").replace(/\s+/g, " ").trim();
  return { key, what: w, severity, relation, label: w ? `${key} — ${w}` : key, ref: relation ? `${key} (${relation})` : key };
}

const SHAPES = { rows: "{ id, text, result, evidence }", areas: "{ area, cases, result }", notTested: "{ item, reason }", context: "{ label, value }" };

export function applyExtras(m, extra = {}, sets = {}) {
  const unknown = Object.keys(extra).filter(k => !EXTRA_KEYS.includes(k));
  if (unknown.length) throw new SourceError(`--extra: unknown key(s) ${unknown.join(", ")} — allowed: ${EXTRA_KEYS.join(", ")}`);
  const list = k => {
    if (extra[k] == null) return m[k];
    if (!Array.isArray(extra[k])) throw new SourceError(`--extra: "${k}" must be an array`);
    const shape = SHAPES[k];
    if (shape) extra[k].forEach((e, i) => {
      if (e === null || typeof e !== "object" || Array.isArray(e)) {
        throw new SourceError(`--extra: "${k}"[${i}] must be an object ${shape}, got ${Array.isArray(e) ? "an array" : e === null ? "null" : typeof e}`);
      }
    });
    return extra[k];
  };
  const out = { ...m, rows: list("rows"), areas: list("areas"), questions: list("questions"), notTested: list("notTested"), context: list("context"),
    shots: [...m.shots, ...(extra.shots ?? [])], lines: { ...m.lines } };
  if (extra.title) out.title = String(extra.title);
  if (extra.lede) out.lede = String(extra.lede);
  for (const [k, v] of Object.entries(sets)) {
    if (!(k in m.lines)) throw new SourceError(`--set ${k}: not a line of a ${m.kind} report (${Object.keys(m.lines).join(", ")})`);
    out.lines[k] = v;
  }
  return out;
}

// D7. The lede is the only slot no machine record can supply, so it is the only one validated here
// rather than defaulted. Called after applyExtras, because --lede and --extra.lede are both legal doors.
export function requireLede(m, ledeMax) {
  const s = String(m.lede ?? "").trim().replace(/\s+/g, " ");
  if (!s) {
    throw new SourceError(
      `a ${m.kind} comment needs a lede: one to three sentences saying what happened, not the counts in words. ` +
      `Pass --lede "<text>" or set "lede" in --extra.`);
  }
  if (s.length > ledeMax) {
    throw new SourceError(`--lede is ${s.length} chars, over this template's lede_max of ${ledeMax}. Shorten the sentences; the renderer will not cut them.`);
  }
  return { ...m, lede: s };
}

// The "What to fix" table: ONE row per To-fix finding — what is broken (and why it matters), how to
// reproduce it, expected → actual, and where to fix it — so the whole comment reads in one screen.
// A check is named by its TITLE (`found_by`), never an internal id (C-74, MCP-044). Cells hold line
// breaks as `<br>`, which each dialect turns into its own (wiki `\\`, HTML <br/>). Emitted as RAW rows
// (`{{{.}}}`), so every value is escaped here with the engine's own `cell` rules.
// "Evidence": an optional response snippet per To-fix row (`repro.snippet` = { caption, lang, text }) —
// the server's own answer as confirmation, shown as a code block under the table. RAW lines; the text is
// copied verbatim inside a fence (each dialect renders it as code, never as Markdown).
function snippetLines(toFix) {
  const out = [];
  for (const t of toFix) {
    const sn = t.repro?.snippet;
    if (!sn || typeof sn.text !== "string" || !sn.text.trim()) continue;
    const cap = String(sn.caption ?? "").replace(/\s+/g, " ").replace(/\|/g, "/").trim();
    out.push(`**${t.id}**${cap ? ` — ${cap}` : ""}`, "```" + String(sn.lang ?? "").replace(/\W/g, ""),
      ...sn.text.replace(/\r\n/g, "\n").replace(/```/g, "'''").trimEnd().split("\n"), "```", "");
  }
  return out;
}

function fixRows(toFix) {
  const v = s => String(s ?? "").replace(/\s*\r?\n\s*/g, " ").replace(/\|/g, "/").replace(/\{\{|\}\}/g, x => `${x[0]} ${x[1]}`).trim();
  return toFix.map(t => {
    const r = t.repro && typeof t.repro === "object" ? t.repro : {};
    const what = [v(t.what), r.impact ? `_${v(r.impact)}_` : "", t.blocking === false ? "*Not a blocker for this ticket*" : ""].filter(Boolean).join("<br>");
    const steps = (Array.isArray(r.steps) ? r.steps : []).map((x, i) => `${i + 1}. ${v(x)}`);
    const found = (Array.isArray(r.found_by) ? r.found_by : []).map(v).filter(Boolean);
    const how = [...steps, ...found.map(x => `Check: ${x}`)].join("<br>") || (t.ref ? v(t.ref) : "—");
    const exp = [r.expected ? `✅ ${v(r.expected)}` : "", r.actual ? `❌ ${v(r.actual)}` : ""].filter(Boolean).join("<br>") || "—";
    const where = [v(r.repo), v(r.file || r.where)].filter(Boolean).join("<br>") || "—";
    return `| ${v(t.id)} | ${what} | ${how} | ${exp} | ${where} |`;
  });
}

// The verdict panel's headline and the closing "Next step" — derived from the verdict and the To-fix
// count, so the reader sees in one line whether the ticket can go on and what has to happen first.
function verdictText(m) {
  // Only blocking rows count toward "must be fixed before … can pass"; a non-blocking row still shows in the table.
  const blocking = (m.toFix ?? []).filter(x => x.blocking !== false);
  const n = blocking.length;
  const t = m.ticket ?? "the ticket";
  // Rows are in priority order, not id order, so a range ("F-1…F-4") would misname them: list the ids.
  const ids = blocking.map(x => x.id).join(", ");
  switch (m.verdict) {
    case "FAIL": return {
      ALERT: "danger",
      HEADLINE: n ? `Not ready — ${n} defect${n > 1 ? "s" : ""} must be fixed before ${t} can pass` : `Not ready — ${t} failed testing`,
      NEXT_STEP: n ? `Fix ${ids}, then move the ticket to Ready for test. QA re-runs the checks named in the table.` : "Fix the failures below and send the ticket back to QA.",
    };
    case "BLOCKED": return { ALERT: "warning", HEADLINE: `Blocked — testing of ${t} could not finish`, NEXT_STEP: "Remove the blocker named above; QA resumes testing." };
    case "PASS_WITH_NOTES": return { ALERT: "note", HEADLINE: `Passed with notes — ${t} can go on`, NEXT_STEP: n ? `Fix ${ids} in this ticket or a follow-up.` : "No action needed in this ticket." };
    default: return { ALERT: "success", HEADLINE: `Passed — ${t} can go on`, NEXT_STEP: "No action needed in this ticket." };
  }
}

export function templateData(m, dialect = "markdown") {
  return {
    ICON: m.icon, VERDICT_LABEL: m.verdictLabel, LEDE: m.lede, TICKET: m.ticket ?? "", RUN_ID: m.runLabel ?? "",
    OPERATOR_LINE: m.operator ? `Verdict: ${m.operator.label} (operator) — generated: ${m.operator.generated}, because ${m.operator.reason}` : null,
    ENV: compact(m.env), BUILD: compact(m.build), DATE: m.date ?? "",
    TOTAL: m.counts.total, PASSED: m.counts.passed, FAILED: m.counts.failed, BLOCKED: m.counts.blocked, NOT_RUN: m.counts.notRun,
    ...m.lines,
    AREAS: m.areas ?? [], QUESTIONS: m.questions ?? [], BUGS: m.bugs, TO_FIX: m.toFix ?? [], SUGGESTED: m.suggested ?? [], NOT_FILED: m.notFiled, BEFORE_AFTER: m.beforeAfter, ISSUES: m.issues, FAILURES: m.failures ?? [],
    // An empty side-effect table means "looked, found nothing" only when the run got that far.
    ISSUES_NONE: m.verdict === "BLOCKED" ? "Not checked — the verification was blocked" : "Nothing found nearby",
    FIX_ROWS: fixRows(m.toFix ?? []),
    SNIPPETS: snippetLines(m.toFix ?? []),
    ...verdictText(m),
    // Each shot is embedded at its own width, capped at MAX_IMAGE_WIDTH: a fixed width upscales a narrow element shot.
    SHOTS: dialect === "wiki" ? m.shots.map(s => ({ name: basename(s), width: embedWidth(imageSize(join(m.imageRoot ?? ".", s))) })) : [],
    PAGE_URL: m.pageUrl ?? null,
  };
}
