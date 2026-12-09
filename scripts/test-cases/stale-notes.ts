/**
 * STALE-* — annotations in suite cases that outlive what they describe.
 *
 * A case collects notes: "known bug", "currently fails until VCST-1234 is fixed", a tag
 * `[EXCLUSIVE:appsettings X=true — a deploy and a restart]`. Nobody re-reads them once the bug is
 * fixed or the setting is deployed, and the case keeps saying something that is no longer true
 * (a run then skips or excuses a case that would now pass, or reports a bug nobody has).
 *
 *   STALE-A1  a note that says a bug is open cites a ticket that is Done or Cancelled   (needs Jira)
 *   STALE-A2  a note that says a bug is open cites no ticket at all                     (offline)
 *   STALE-B1  `[EXCLUSIVE:appsettings <Setting> …]` for a setting config/suite-requirements.json
 *             already declares as a deployConfig requirement of that suite                (offline)
 *   STALE-B2  … and that requirement is already met on the default stand's vc-deploy-dev
 *             manifest, so the tag is not only redundant but wrong                        (needs GitHub)
 *
 * Precision over recall: a note is matched by a handful of phrases that assert "this is open"
 * (not every mention of "workaround"), and a window that already says the ticket was closed, fixed
 * or repaired is a note that has been kept up to date, not a stale one.
 *
 * Findings are RATCHETED, not fixed here (one author per suite CSV): `.stale-notes-baseline.json`
 * lists the ones that existed when the rule landed, and only a NEW one fails. The baseline may only
 * shrink — `--update-baseline` drops entries that are gone, `--init` is the only way to create it.
 *
 * Without Jira credentials / a GitHub token the live rules are SKIPPED with a line saying so; the
 * offline rules (A2, B1) always run. `suites:lint` runs the offline half on every PR; the full run is
 * `npm run suites:stale-notes`.
 *
 * `--fix` repairs the one safe case — STALE-B2 (see `fixB2`); `--fix --dry-run` shows what it would do. Everything else is reported
 * and left to a person: a note is stale only if the fix is on the build under test, and that is not decidable here.
 *
 * Usage: npx tsx scripts/test-cases/stale-notes.ts [--offline] [--list] [--json] [--fix [--dry-run]] [--update-baseline | --init]
 */
import "../lib/sync-stdio.mjs";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseCsv } from "csv-parse/sync";
import type { Requirement } from "../regression/requirements.ts";

export type StaleCode = "STALE-A1" | "STALE-A2" | "STALE-B1" | "STALE-B2";
export interface StaleFinding {
  code: StaleCode;
  suite: string;
  caseId: string;
  /** A1: the ticket; B1/B2: the setting. Part of the baseline key so a second note is a second finding. */
  subject?: string;
  excerpt: string;
  /** B1/B2: the whole `[EXCLUSIVE:…]` tag as written (the excerpt is cut at 200 chars) — what `--fix` removes. */
  tag?: string;
  /** Human message, never part of the key. */
  message: string;
}
/** `<caseId>|<code>[:<subject>]` — the case ID alone, because IDs are globally unique and survive a suite split. */
export const findingKey = (f: Pick<StaleFinding, "code" | "caseId" | "subject">): string => `${f.caseId}|${f.code}${f.subject ? `:${f.subject}` : ""}`;

export const BASELINE_PATH = "scripts/test-cases/.stale-notes-baseline.json";
/** Rules a run without credentials cannot evaluate; their baseline entries are neither checked nor called stale then. */
export const LIVE_CODES: ReadonlySet<StaleCode> = new Set(["STALE-A1", "STALE-B2"]);

// ---------------------------------------------------------------------------------------------------------
// Rule A — a note that says a bug is open
// ---------------------------------------------------------------------------------------------------------

/** Phrases that assert a defect is OPEN. Strong = enough to demand a ticket key (A2). */
const OPEN_BUG_STRONG: RegExp[] = [
  // `Known_Issue:` is a structured label some rows carry, not a claim about a ticket: only the prose form counts.
  /\bknown[\s_-]*(?:bug|defect|fail(?:ure)?|issue(?!:))\b/gi,
  /\bcurrently\s+(?:fails?|failing|broken)\b/gi,
  // A negative test "is expected to fail" by design; only phrasings that blame the build count.
  /\bexpected\s+to\s+fail\s+(?:until|today|on\s+(?:this|the|a)\s+(?:current\s+)?(?:build|stand|version)|per\b|because)/gi,
  /\bEXPECTED\s+(?:TO\s+)?FAIL\b/g,
  /\b(?:fails?|failing|stays?\s+(?:red|blocked)|blocked)\s+(?:until|while|pending)\b[^.\n]{0,80}?\b(?:fix(?:ed)?|deployed|merged|released|resolved)\b/gi,
  /\buntil\s+(?:\S+\s+){0,6}?(?:is|are|gets?|has\s+been)?\s*(?:fixed|deployed|merged|released)\b/gi,
  /\bpending\s+(?:the\s+)?(?:VCST-\d+\s+)?fix\b/gi,
  /\b(?:still|not\s+yet)\s+(?:unfixed|not\s+fixed)\b/gi,
  /\bunfixed\b/gi,
];
/** Weaker: counts only when a ticket key sits next to it (A1) — a bare "workaround" is usually a test technique. */
const OPEN_BUG_WEAK: RegExp[] = [/\bworkaround\b/gi, /\btemporar(?:y|ily)\b[^.\n]{0,40}\b(?:until|bug|defect)\b/gi];

/** A window that already records the outcome is an updated note, not a stale one. */
// Not bare "fixed"/"resolved": "FAILS until X is fixed" is the stale-prone note itself. Not "Corrected:" either: that is the author's change log.
const RESOLVED_RE = /\b(?:closed|no longer|works as designed|won'?t fix|not a bug|rejected|cancell?ed|(?:was|been|already|since)\s+(?:fixed|resolved)|(?:fixed|resolved)\s+(?:in|by|on|with|since)\b|now\s+(?:passes|works))\b/i;
/** A key that only names who last touched the case (`Corrected: VCST-5707`, `Synced: …`, `Test Model VCST-5707`) is not the bug the note is about. */
const AUTHOR_KEY_BEFORE = /(?:Corrected|Synced|Repaired|Promoted|Demoted|Test Model|Authored|Created|Re-?based|Catches)\b[:\s]*(?:by\s+)?$/i;
/** Negated / conditional readings that are not a claim: "if the bug is known …", "not a known issue". */
const NOT_A_CLAIM_RE = /\b(?:no|not a|not|never|without a|unless a|if a|if the)\s+known[\s_-]*(?:bug|issue|defect)/i;
/** A key cited as the source of a requirement (`{SPEC} (VCST-6237 AC-15)`) is a spec reference, not the defect. */
const PROVENANCE_KEY_BEFORE = /\{(?:SPEC|DOC|BL|OBSERVED|HYPOTHESIS)\}\s*\($/;
/** The note is about a key only when it sits this close to the phrase (characters). */
const MAX_KEY_DISTANCE = 90;
const KEY_RE = /\bVCST-\d{3,6}\b/g;

const WINDOW = 160;

export interface Note { excerpt: string; keys: string[]; /** The key closest to the phrase: the one the note is about. */ nearest?: string; strong: boolean; /** Keys anywhere in the same cell: a note whose ticket is cited a sentence away is not keyless. */ cellKeys: string[] }

/** The notes in one cell: every phrase match with the sentence-ish window around it and the keys inside it. */
export function extractNotes(cell: string): Note[] {
  const out: Note[] = [];
  const seen = new Set<string>();
  const scan = (patterns: RegExp[], strong: boolean) => {
    for (const re of patterns) {
      for (const m of cell.matchAll(new RegExp(re.source, re.flags))) {
        const at = m.index ?? 0;
        // The window stops at a paragraph break or a sentence end followed by a capital / bracket ("3.1." or "e.g." do not cut it).
        const BREAK = /\n\n| \| |[.;]\s+(?=[A-Z[])/g;
        const from0 = Math.max(0, at - WINDOW), to0 = Math.min(cell.length, at + m[0].length + WINDOW);
        let from = from0, to = to0;
        for (const x of cell.slice(from0, at).matchAll(BREAK)) from = from0 + (x.index ?? 0) + x[0].length;
        const nx = cell.slice(at + m[0].length, to0).search(BREAK);
        if (nx >= 0) to = at + m[0].length + nx;
        const win = cell.slice(from, to).replace(/\s+/g, " ").trim();
        if (RESOLVED_RE.test(win) || NOT_A_CLAIM_RE.test(win)) continue;
        const keys = [...new Set(win.match(KEY_RE) ?? [])];
        let nearest: string | undefined, best = Infinity;
        for (const x of cell.slice(from, to).matchAll(KEY_RE)) {
          if (AUTHOR_KEY_BEFORE.test(cell.slice(Math.max(0, from + (x.index ?? 0) - 24), from + (x.index ?? 0)))) continue;
          if (PROVENANCE_KEY_BEFORE.test(cell.slice(Math.max(0, from + (x.index ?? 0) - 16), from + (x.index ?? 0)))) continue;
          const d = Math.abs(from + (x.index ?? 0) - at);
          if (d < best && d <= MAX_KEY_DISTANCE) { best = d; nearest = x[0]; }
        }
        if (seen.has(win)) continue;
        seen.add(win);
        out.push({ excerpt: win.length > 200 ? win.slice(0, 199) + "…" : win, keys, nearest, strong, cellKeys: [...new Set(cell.match(KEY_RE) ?? [])] });
      }
    }
  };
  scan(OPEN_BUG_STRONG, true);
  scan(OPEN_BUG_WEAK, false);
  return out;
}

/** The note columns: everything but the ID and the executable Steps' machine text is scanned; the keys and phrases decide. */
const SKIP_COLUMNS = new Set(["ID"]);

export interface CaseNotes { suite: string; caseId: string; notes: (Note & { column: string })[]; exclusive: { tag: string; setting: string | null }[] }

const EXCLUSIVE_TAG = /\[EXCLUSIVE:([^\]]+)\]/g;
/** `Authorization:EnablePersistentStorageTokenValidation=true`, `Payments__X__Y` → the `__` form, lower-cased. */
export const normSetting = (s: string): string => s.replace(/:/g, "__").replace(/[=,;)\].]+$/, "").toLowerCase();
const SETTING_IN_TAG = /\b(?:appsettings|app settings|appsetting)\s+([A-Za-z][A-Za-z0-9]*(?:(?::|__)[A-Za-z0-9]+)+)/i;

export function readCaseNotes(suite: string, csvText: string): CaseNotes[] {
  let rows: Record<string, string>[];
  try {
    rows = parseCsv(csvText.replace(/^﻿/, ""), { columns: true, skip_empty_lines: true, relax_column_count: true, relax_quotes: true });
  } catch { return []; }
  const out: CaseNotes[] = [];
  for (const r of rows) {
    const caseId = (r.ID ?? "").trim();
    if (!caseId) continue;
    const notes: CaseNotes["notes"] = [];
    for (const [column, cell] of Object.entries(r)) {
      if (SKIP_COLUMNS.has(column) || !cell) continue;
      for (const n of extractNotes(cell)) notes.push({ ...n, column });
    }
    const exclusive: CaseNotes["exclusive"] = [];
    for (const m of (r.Preconditions ?? "").matchAll(EXCLUSIVE_TAG)) {
      const s = SETTING_IN_TAG.exec(m[1])?.[1];
      if (s) exclusive.push({ tag: m[0], setting: normSetting(s) });
    }
    if (notes.length || exclusive.length) out.push({ suite, caseId, notes, exclusive });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// The offline rules
// ---------------------------------------------------------------------------------------------------------

export interface Declared { suite: string; r: Requirement }

/** deployConfig rows of config/suite-requirements.json whose `name` ends in the setting's `__` form. */
export function matchingRequirement(declared: Declared[], suite: string, setting: string): Declared | undefined {
  return declared.find((d) => d.suite === suite && d.r.kind === "deployConfig" && d.r.name.toLowerCase().endsWith(setting));
}

export function offlineFindings(cases: CaseNotes[], declared: Declared[]): StaleFinding[] {
  const out: StaleFinding[] = [];
  for (const c of cases) {
    const seen = new Set<string>();
    for (const n of c.notes) {
      // A1 is the live rule; the offline one is a strong note with no key at all in its window.
      if (!n.strong || n.keys.length > 0 || n.cellKeys.length > 0) continue;
      if (seen.size) break; // one finding per case: the first keyless note is the one to read
      seen.add(n.excerpt);
      out.push({ code: "STALE-A2", suite: c.suite, caseId: c.caseId, excerpt: n.excerpt, message: `says a defect is open but cites no VCST- ticket — add the key, or remove the note if it is no longer true` });
    }
    for (const e of c.exclusive) {
      if (!e.setting) continue;
      const hit = matchingRequirement(declared, c.suite, e.setting);
      if (!hit) continue;
      const named = (hit.r.cases ?? []).includes(c.caseId);
      out.push({ code: "STALE-B1", suite: c.suite, caseId: c.caseId, subject: e.setting, tag: e.tag, excerpt: e.tag.length > 200 ? e.tag.slice(0, 199) + "…" : e.tag,
        message: `${e.tag.slice(0, 60)}… restates ${hit.r.name}, which config/suite-requirements.json already declares for suite ${c.suite}${named ? " and names this case" : " (this case is not in its cases[] — add it)"}; the pre-flight owns that check, so the tag is redundant — but dropping it also takes the case out of the exclusive wave (\`regression:plan --exclusive\`), so decide that on a stand that lacks the setting` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// The live rules (graceful when they cannot run)
// ---------------------------------------------------------------------------------------------------------

export interface TicketState { key: string; status: string; category: string; type: string }
export interface Skipped { rule: string; why: string }

/** Ticket types a "known bug" note is not about (a release or epic is not a defect). */
const NOT_DEFECT_TYPE = /release|epic|sprint/i;
export const isClosedState = (t: TicketState): boolean => t.category.toLowerCase() === "done" || /cancel|reject|won'?t|obsolete|duplicate/i.test(t.status);

export function liveTicketFindings(cases: CaseNotes[], states: Map<string, TicketState>): StaleFinding[] {
  const out: StaleFinding[] = [];
  for (const c of cases) {
    const seen = new Set<string>();
    for (const n of c.notes) for (const k of n.nearest ? [n.nearest] : []) {
      const t = states.get(k);
      if (!t || NOT_DEFECT_TYPE.test(t.type) || !isClosedState(t)) continue;
      if (seen.has(k)) continue; // one finding per case and ticket: the first note is the one to read
      seen.add(k);
      out.push({ code: "STALE-A1", suite: c.suite, caseId: c.caseId, subject: k, excerpt: n.excerpt,
        message: `${k} is ${t.status}${/cancel/i.test(t.status) ? " — a \"known bug\" note on a cancelled ticket means nothing" : " — re-check whether the case still expects the defect"}` });
    }
  }
  return out;
}

/** `{ ok, states }` or the reason the Jira lookup was skipped. One JQL per 150 keys, never one call per case. */
export async function lookupTickets(keys: string[]): Promise<{ states: Map<string, TicketState> } | Skipped> {
  const { loadEnv } = await import("../lib/load-env.mjs");
  try { loadEnv(); } catch { /* a missing layer is the same as missing credentials */ }
  const missing = ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN"].filter((v) => !process.env[v]);
  if (missing.length) return { rule: "STALE-A1", why: `no Jira credentials (${missing.join(", ")} not set in .env.local) — closed-ticket check skipped` };
  if (!keys.length) return { states: new Map() };
  // Not scripts/lib/jira-search.ts: it imports config.js, which exits when the test accounts are missing — and a CI job
  // with a Jira token but no test accounts must still get its answer (or its skip line), never a dead process.
  const base = (process.env.JIRA_BASE_URL ?? "").replace(/\/+$/, "");
  const auth = "Basic " + Buffer.from(`${process.env.JIRA_EMAIL}:${process.env.JIRA_API_TOKEN}`).toString("base64");
  const states = new Map<string, TicketState>();
  type Page = { issues: { key: string; fields: { status?: { name?: string; statusCategory?: { name?: string } }; issuetype?: { name?: string } } }[]; nextPageToken?: string };
  /** One JQL over `batch`, every page. `null` = Jira refused the query with a 400; any other failure throws. */
  const query = async (batch: string[]): Promise<Map<string, TicketState> | null> => {
    const got = new Map<string, TicketState>();
    let next: string | undefined;
    do {
      const res = await fetch(`${base}/rest/api/3/search/jql`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ jql: `key in (${batch.join(",")})`, fields: ["status", "issuetype"], maxResults: 150, ...(next ? { nextPageToken: next } : {}) }) });
      if (res.status === 400) return null;
      if (!res.ok) throw new Error(`Jira ${res.status}`);
      const page = (await res.json()) as Page;
      for (const it of page.issues) got.set(it.key, { key: it.key, status: it.fields.status?.name ?? "?", category: it.fields.status?.statusCategory?.name ?? "", type: it.fields.issuetype?.name ?? "" });
      next = page.nextPageToken;
    } while (next);
    return got;
  };
  try {
    for (let i = 0; i < keys.length; i += 150) {
      const batch = keys.slice(i, i + 150);
      const got = await query(batch);
      if (got) { for (const [k, t] of got) states.set(k, t); continue; }
      // Jira rejects the WHOLE `key in (…)` for one unknown or invisible key (same fallback as scripts/knowledge/bl-fresh.ts
      // `decisionsFor`): retry key by key, so one typo or deleted ticket costs only its own answer, not the whole rule.
      // A key Jira still refuses stays out of `states` — the caller reports it as unseen.
      for (const k of batch) {
        const one = await query([k]);
        if (one) for (const [kk, t] of one) states.set(kk, t);
      }
    }
  } catch (e) { return { rule: "STALE-A1", why: `Jira lookup failed (${(e as Error).message.slice(0, 120)}) — closed-ticket check skipped` }; }
  return { states };
}

/** B2: which `STALE-B1` requirements the default stand's deploy manifest already satisfies. */
export async function metOnStand(b1: StaleFinding[], declared: Declared[]): Promise<{ met: StaleFinding[] } | Skipped> {
  if (!b1.length) return { met: [] };
  try {
    const { resolveEnvCoords } = await import("../deploy/lib/env.ts");
    const { readDeployYml, meets } = await import("../regression/requirements.ts");
    const { loadEnv } = await import("../lib/load-env.mjs");
    try { loadEnv(); } catch { /* see lookupTickets */ }
    const env = process.env.TEST_ENV || "vcst";
    const yml = await readDeployYml(resolveEnvCoords(env));
    if (!(yml instanceof Map)) return { rule: "STALE-B2", why: `${yml.unknown} — stand check skipped` };
    const met: StaleFinding[] = [];
    for (const f of b1) {
      const d = matchingRequirement(declared, f.suite, f.subject!);
      if (!d) continue;
      const present = yml.has(d.r.name);
      if (meets(d.r, yml.get(d.r.name), present)) met.push({ ...f, code: "STALE-B2", message: `${d.r.name} = ${JSON.stringify(yml.get(d.r.name))} on the ${env} deploy manifest — the requirement is already met, so the tag excludes the case from parallel waves for nothing` });
    }
    return { met };
  } catch (e) { return { rule: "STALE-B2", why: `stand check could not run (${(e as Error).message.slice(0, 120)})` }; }
}

// ---------------------------------------------------------------------------------------------------------
// Baseline (a ratchet: only NEW findings fail; the file only ever shrinks)
// ---------------------------------------------------------------------------------------------------------

export interface Baseline { _meta?: unknown; entries: string[] }

export function loadBaseline(root: string): Baseline | null {
  const p = join(root, BASELINE_PATH);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as Baseline) : null;
}

export interface Verdict { fresh: StaleFinding[]; gone: string[]; known: number }
/**
 * `evaluated` = the codes this run could compute; a baseline entry of any other code is not judged.
 * `unseen` = ticket keys the Jira lookup could not resolve (deleted, moved, not visible to this token): a STALE-A1 entry
 * for one of them was not re-checked, so it is not "gone" — otherwise `--update-baseline` would drop it and the same note
 * would come back as NEW once the ticket resolves again, with no way to re-baseline it.
 */
export function judge(findings: StaleFinding[], baseline: Baseline, evaluated: ReadonlySet<StaleCode>, unseen: ReadonlySet<string> = new Set()): Verdict {
  const have = new Set(baseline.entries);
  const now = new Set(findings.map(findingKey));
  const codeOf = (k: string) => k.split("|")[1].split(":")[0] as StaleCode;
  const subjectOf = (k: string) => k.split("|")[1].split(":").slice(1).join(":");
  return {
    fresh: findings.filter((f) => !have.has(findingKey(f))),
    gone: baseline.entries.filter((k) => !now.has(k) && evaluated.has(codeOf(k)) && !(codeOf(k) === "STALE-A1" && unseen.has(subjectOf(k)))),
    known: findings.filter((f) => have.has(findingKey(f))).length,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Corpus + CLI
// ---------------------------------------------------------------------------------------------------------

export function loadDeclared(root: string): Declared[] {
  const p = join(root, "config/suite-requirements.json");
  if (!existsSync(p)) return [];
  const j = JSON.parse(readFileSync(p, "utf8")) as { suites: Record<string, Requirement[]> };
  return Object.entries(j.suites).flatMap(([suite, rs]) => rs.map((r) => ({ suite, r })));
}

export function corpusCases(root: string): CaseNotes[] {
  const manifest = JSON.parse(readFileSync(join(root, "config/test-suites.json"), "utf8")) as { suites: { id: string; file: string }[] };
  const out: CaseNotes[] = [];
  for (const s of manifest.suites) {
    const f = join(root, s.file);
    if (existsSync(f)) out.push(...readCaseNotes(s.id, readFileSync(f, "utf8")));
  }
  return out;
}

export interface Run { findings: StaleFinding[]; evaluated: Set<StaleCode>; skipped: Skipped[]; cases: number; tickets: number; unseen: Set<string> }

/** The skip line for tickets Jira would not resolve: informational — the rule still ran for every other ticket. */
const PARTIAL_A1 = "STALE-A1 (partial)";
// ---------------------------------------------------------------------------------------------------------
// --fix: the one case that is safe to do by machine
// ---------------------------------------------------------------------------------------------------------

export interface FixResult { fixed: string[]; skipped: string[] }

/**
 * STALE-B2 only: the stand already meets the requirement, so `[EXCLUSIVE:appsettings …]` keeps the case out of the
 * parallel waves for nothing. Drops the tag from the case's Preconditions and names the case in the requirement's
 * `cases[]` (the pre-flight then owns the check). Raw-text edits, so the rest of the CSV is byte-for-byte unchanged, and
 * every write is re-parsed: a suite whose row or column counts moved, or whose tag is still there, is put back.
 * NOT done here, on purpose: B1 alone (without B2 the tag also decides which cases the exclusive wave runs on a stand that
 * lacks the setting — a human call), A1 (a closed ticket is stale only if the fix is on the build under test) and A2
 * (the key has to be found).
 */
export function fixB2(root: string, b2: StaleFinding[], opts: { dryRun?: boolean } = {}): FixResult {
  const res: FixResult = { fixed: [], skipped: [] };
  const manifest = JSON.parse(readFileSync(join(root, "config/test-suites.json"), "utf8")) as { suites: { id: string; file: string }[] };
  const reqPath = join(root, "config/suite-requirements.json");
  const declared = loadDeclared(root);
  let req = readFileSync(reqPath, "utf8");
  const reqOrig = req;
  const bySuite = new Map<string, StaleFinding[]>();
  for (const f of b2) if (f.tag) bySuite.set(f.suite, [...(bySuite.get(f.suite) ?? []), f]);
  const written: [string, string][] = [];
  for (const [suite, fs] of bySuite) {
    const file = manifest.suites.find((x) => x.id === suite)?.file;
    if (!file) { fs.forEach((f) => res.skipped.push(`${f.caseId}: suite ${suite} is not in the manifest`)); continue; }
    const path = join(root, file);
    const before = readFileSync(path, "utf8");
    let text = before;
    for (const tag of new Set(fs.map((f) => f.tag!))) {
      const mine = fs.filter((f) => f.tag === tag);
      const present = text.split(tag).length - 1;
      if (present !== mine.length) { mine.forEach((f) => res.skipped.push(`${f.caseId}: the tag occurs ${present}x in ${file} but is a finding in ${mine.length} case(s) — a copy outside Preconditions; edit by hand`)); continue; }
      text = text.split(tag + " ").join("").split(tag).join("");
    }
    if (text === before) continue;
    const rows = (t: string) => { try { return parseCsv(t.replace(/^﻿/, ""), { skip_empty_lines: true, relax_column_count: true, relax_quotes: true }) as string[][]; } catch { return null; } };
    const a = rows(before), b = rows(text);
    const sameShape = !!a && !!b && a.length === b.length && a.every((r, i) => r.length === b[i].length);
    const tagsGone = fs.every((f) => !readCaseNotes(suite, text).find((c) => c.caseId === f.caseId)?.exclusive.some((e) => e.tag === f.tag));
    if (!sameShape || !tagsGone) { fs.forEach((f) => res.skipped.push(`${f.caseId}: the edit would change ${file}'s shape or leave the tag — nothing written`)); continue; }
    for (const f of fs) {
      const d = matchingRequirement(declared, suite, f.subject!);
      if (d && !(d.r.cases ?? []).includes(f.caseId)) {
        const next = addCaseToRequirement(req, suite, d.r.name, f.caseId);
        if (next) req = next; else { res.skipped.push(`${f.caseId}: tag dropped but could not add it to ${d.r.name}'s cases[] — add it by hand`); }
      }
      res.fixed.push(f.caseId);
    }
    written.push([path, text]);
  }
  if (!opts.dryRun) {
    for (const [p, t] of written) writeFileSync(p, t);
    if (req !== reqOrig) { JSON.parse(req); writeFileSync(reqPath, req); }
  }
  return res;
}

/** Append `caseId` to the `cases` array of the one-line requirement `name` in suite block `suite`; null when the shape is not the expected one. */
export function addCaseToRequirement(json: string, suite: string, name: string, caseId: string): string | null {
  const start = json.indexOf(`"${suite}": [`);
  if (start < 0) return null;
  const end = json.indexOf("\n    ]", start);
  if (end < 0) return null;
  const block = json.slice(start, end);
  const line = block.split("\n").find((l) => l.includes(`"name": "${name}"`));
  if (!line) return null;
  const nl = line.replace(/("cases": \[)([^\]]*)\]/, (_m, a: string, b: string) => `${a}${b.trim() ? `${b}, ` : ""}"${caseId}"]`);
  if (nl === line) return null;
  return json.slice(0, start) + block.replace(line, nl) + json.slice(end);
}

/**
 * The offline half as a synchronous gate, for `suites:lint` (which CI runs on every PR, with no Jira and no GitHub token):
 * a NEW keyless note or a NEW redundant `[EXCLUSIVE:appsettings …]` tag is returned in `fresh`. Baselined live findings
 * (A1, B2) are not looked at — this run cannot see them.
 */
export function offlineGate(root: string): { fresh: StaleFinding[]; known: number; gone: number; noBaseline: boolean } {
  const baseline = loadBaseline(root);
  const findings = offlineFindings(corpusCases(root), loadDeclared(root));
  if (!baseline) return { fresh: findings, known: 0, gone: 0, noBaseline: true };
  const v = judge(findings, baseline, new Set<StaleCode>(["STALE-A2", "STALE-B1"]));
  return { fresh: v.fresh, known: v.known, gone: v.gone.length, noBaseline: false };
}

export async function runStaleNotes(root: string, opts: { offline: boolean }): Promise<Run> {
  const cases = corpusCases(root);
  const declared = loadDeclared(root);
  const findings = offlineFindings(cases, declared);
  const evaluated = new Set<StaleCode>(["STALE-A2", "STALE-B1"]);
  const skipped: Skipped[] = [];
  let tickets = 0;
  const unseen = new Set<string>();
  if (opts.offline) {
    skipped.push({ rule: "STALE-A1", why: "--offline" }, { rule: "STALE-B2", why: "--offline" });
    return { findings, evaluated, skipped, cases: cases.length, tickets, unseen };
  }
  const keys = [...new Set(cases.flatMap((c) => c.notes.flatMap((n) => n.keys)))].sort();
  const look = await lookupTickets(keys);
  if ("states" in look) {
    evaluated.add("STALE-A1");
    tickets = look.states.size;
    findings.push(...liveTicketFindings(cases, look.states));
    const unknown = keys.filter((k) => !look.states.has(k));
    for (const k of unknown) unseen.add(k);
    if (unknown.length) skipped.push({ rule: PARTIAL_A1, why: `${unknown.length} key(s) not resolved by Jira (deleted, moved or not visible to this token; their baselined notes are left alone):${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? "…" : ""}` });
  } else skipped.push(look);
  const stand = await metOnStand(findings.filter((f) => f.code === "STALE-B1"), declared);
  if ("met" in stand) { evaluated.add("STALE-B2"); findings.push(...stand.met); } else skipped.push(stand);
  return { findings, evaluated, skipped, cases: cases.length, tickets, unseen };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const root = process.cwd();
  const run = await runStaleNotes(root, { offline: argv.includes("--offline") });
  const byCode = (c: StaleCode) => run.findings.filter((f) => f.code === c).length;
  const summary = (["STALE-A1", "STALE-A2", "STALE-B1", "STALE-B2"] as StaleCode[]).filter((c) => run.evaluated.has(c)).map((c) => `${c} ${byCode(c)}`).join(" · ");

  if (argv.includes("--json")) { console.log(JSON.stringify({ evaluated: [...run.evaluated], skipped: run.skipped, findings: run.findings }, null, 2)); return; }
  if (argv.includes("--list")) for (const f of run.findings) console.log(`${f.code} ${f.suite}/${f.caseId}${f.subject ? ` ${f.subject}` : ""}: ${f.excerpt}`);

  if (argv.includes("--fix")) {
    const dry = argv.includes("--dry-run");
    if (!run.evaluated.has("STALE-B2")) { console.error(`[stale-notes] --fix does STALE-B2 only and it did not run (${run.skipped.find((k) => k.rule === "STALE-B2")?.why ?? "unknown"}) — nothing changed`); process.exit(1); }
    const r = fixB2(root, run.findings.filter((f) => f.code === "STALE-B2"), { dryRun: dry });
    console.log(`[stale-notes] --fix${dry ? " (dry run)" : ""}: ${r.fixed.length} case(s) ${dry ? "would be " : ""}fixed${r.fixed.length ? ` — ${r.fixed.join(", ")}` : ""}; ${r.skipped.length} left`);
    for (const m of r.skipped) console.log(`  left: ${m}`);
    const manual = run.findings.filter((f) => f.code !== "STALE-B2" && !(f.code === "STALE-B1" && run.findings.some((g) => g.code === "STALE-B2" && g.caseId === f.caseId))).length;
    console.log(`[stale-notes] ${manual} other finding(s) are not auto-fixable (A1/A2, B1 without B2) — see ${"`"}review-criteria.md${"`"} §Stale notes`);
    if (!dry && r.fixed.length) console.log("[stale-notes] now run `npm run suites:stale-notes -- --update-baseline` and `npm run suites:lint`");
    return;
  }

  let baseline = loadBaseline(root);
  const keys = [...new Set(run.findings.map(findingKey))].sort();
  if (argv.includes("--init")) {
    if (baseline) { console.error("[stale-notes] --init refused: the baseline exists and may only shrink (use --update-baseline)"); process.exit(1); }
    if (run.skipped.some((x) => x.rule !== PARTIAL_A1)) { console.error("[stale-notes] --init needs every rule to run (Jira credentials + GitHub token, no --offline) — a baseline written without them would miss the live findings"); process.exit(1); }
    writeFileSync(join(root, BASELINE_PATH), JSON.stringify({ _meta: { what: "stale-note findings that existed when STALE-* landed (scripts/test-cases/stale-notes.ts). A ratchet: only NEW findings fail; this list may only shrink — `npm run suites:stale-notes -- --update-baseline` drops entries that are gone and never adds one.", created: new Date().toISOString().slice(0, 10) }, entries: keys }, null, 2) + "\n");
    console.log(`[stale-notes] baseline written: ${keys.length} entries`);
    return;
  }
  if (!baseline) { console.error(`[stale-notes] no ${BASELINE_PATH} — run \`npm run suites:stale-notes -- --init\` once, with Jira credentials and a GitHub token`); process.exit(1); }
  const v = judge(run.findings, baseline, run.evaluated, run.unseen);

  if (argv.includes("--update-baseline")) {
    const keep = baseline.entries.filter((k) => !v.gone.includes(k));
    writeFileSync(join(root, BASELINE_PATH), JSON.stringify({ ...baseline, entries: keep }, null, 2) + "\n");
    console.log(`[stale-notes] baseline shrunk ${baseline.entries.length} → ${keep.length}`);
    baseline = { ...baseline, entries: keep };
  }

  console.log(`[suites:stale-notes] ${run.cases} case(s) with notes · ${summary} · ${v.known} baselined`);
  for (const s of run.skipped) console.log(`[suites:stale-notes] skipped ${s.rule}: ${s.why}`);
  if (v.gone.length && !argv.includes("--update-baseline")) console.log(`[suites:stale-notes] ${v.gone.length} baselined finding(s) are gone — \`npm run suites:stale-notes -- --update-baseline\` shrinks the baseline`);
  if (v.fresh.length) {
    console.error(`[suites:stale-notes] FAIL — ${v.fresh.length} NEW stale note(s) (not in ${BASELINE_PATH}):`);
    for (const f of v.fresh) console.error(`  ${f.code} ${f.suite}/${f.caseId}: ${f.message}\n      "${f.excerpt}"`);
    console.error(`Fix the note in the case (one author per suite CSV). Never add the finding to the baseline — it only shrinks.`);
    process.exit(1);
  }
}

const isCli = !!process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) main().catch((e) => { console.error(`[suites:stale-notes] ${(e as Error).message}`); process.exit(3); });
