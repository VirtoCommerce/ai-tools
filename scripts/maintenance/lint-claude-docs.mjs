#!/usr/bin/env node
/**
 * lint-claude-docs — the context-budget gate + the generalised doc-integrity ratchet.
 *
 *   npm run context:check        exit 1 on a budget breach or a ratchet regression, 2 if a source is unreadable
 *   npm run context:report       --json
 *
 * WHY. The 2026-09-07 audit measured 432K chars (~114K tokens) of always-loaded instructions, re-paid on
 * every turn AND every subagent dispatch, growing +59K chars/week with a deletion rate of ~0. PR 2 cut it to
 * ~110K. Nothing stops it growing back except this file. `.claude/rules/` is auto-loaded by the harness, so
 * the loading tier IS the directory — which is what makes the budget measurable.
 *
 * CHECKS
 *   BUDGET-001  CLAUDE.md + .claude/rules/*.md total chars  >  BUDGET.alwaysLoadedChars          (hard)
 *   BUDGET-002  any single line in those files              >  BUDGET.longestLineChars           (hard —
 *               a 30,459-char bullet is how CLAUDE.md hid 8K tokens in one "line")
 *   BUDGET-003  a SKILL.md body over ~5k tokens (Anthropic's verified Level-2 guidance)           (informational)
 *   BUDGET-004  a PROMPT FILE over BUDGET.promptBodyChars — commands, agents and SKILL.md, the set
 *               loaded WHOLE when invoked or dispatched                          (hard, per-file ratchet)
 *   DOC-002     `npm run <script>` with no such script in package.json                             (ratchet)
 *   DOC-003     a cited repo path that does not exist                                              (ratchet)
 *   DOC-004     a cited `file.md` … §Section with no such heading in that file                    (ratchet)
 *   DOC-006     a DERIVED count (suites / test cases / selection groups) transcribed into the
 *               always-loaded set, where it silently rots                                        (ratchet)
 *   DOC-007     a citation of the per-user memory directory — a `feedback_*` / `reference_*` /
 *               `project_*` slug, `MEMORY.md`, "in MEMORY". It resolves on one laptop only; product
 *               behaviour belongs in the kb, team rules in a tracked file (CLAUDE.md)             (ratchet)
 *   DOC-008     a relative Markdown link (`[text](../x.md)`) whose target does not exist, resolved from
 *               the citing file's own folder — the link a reader actually follows               (ratchet)
 *   DOC-009     a plugins/vc-test/ file that READS a `.claude/` path — a Markdown link resolving there
 *               or a backticked `.claude/…` token. The plugin must run on a project with no such tree  (ratchet)
 *   GOV-001     `node plugins/vc-governance/scripts/render-core.mjs --check` fails — the rendered rules core of a
 *               fixture policy is over its budget, or a rule mark names no catalogue row (vc-governance §15)   (hard)
 *   DOC-010     a plugins/vc-test/ file whose first line is `<!-- copy of .claude/<path>[ §<section>] … -->`
 *               and whose body has drifted from that source (the named section(s) only). Outbound references
 *               rewritten for the plugin do not count. The repository copy is canonical       (informational)
 *
 * SCOPE. CLAUDE.md, every .claude/**\/*.md and every plugins/**\/*.md; BUDGET-004 measures each plugin's
 * commands/, agents/ and skills/*\/SKILL.md beside .claude/'s. A plugin file's repo-root path also
 * resolves against its own plugin root, where an installed copy finds it. A path the plugin WRITES into a
 * client's project (`.claude/vc-secrets.local.json`) does not exist here and carries `doclint:may-not-exist`.
 *
 * DOC-002/003/004 generalise `scripts/qa-test/doclint.mjs` (which stays scoped to /qa-test and owns the
 * qa-test-specific DOC-001/005/006) to CLAUDE.md + every .claude/**\/*.md. They are RATCHETS, same shape as
 * CSV_LINT_BASELINE / XREF_BASELINE: the count may never GROW past BASELINE; shrinking it and lowering the
 * number is the burn-down. Exclusions are structural, not a hand list: a gitignored path (runtime artifact),
 * a placeholder (`SprintXX-XX`, `<slug>`, `*`), a prefix family (`npm run seed:`), a generic script name
 * that belongs to ANOTHER repo (`build`, `dev` in vc-frontend prose).
 */
import "../lib/sync-stdio.mjs"; // before any output: a piped stdout must not lose its tail to process.exit()
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const BUDGET = { alwaysLoadedChars: 80_000, longestLineChars: 2_500, skillBodyWarnChars: 19_000, promptBodyChars: 19_000 };

/**
 * B-55: every budget count must be checkout-invariant. A CRLF working copy (any Windows clone made
 * before the `.claude/** text eol=lf` pin, or one `git add --renormalize` hasn't reached) costs one
 * extra char per line versus the LF blob every budget and baseline is meant to describe — enough to
 * fail a gate on a file that has not changed by a byte, and enough to bank a baseline ~1 char/line
 * too generous. Normalize before counting so the number means the same thing on every machine.
 */
export const charCount = (s) => s.replace(/\r\n/g, '\n').length;

/**
 * BUDGET-004's per-file ratchet. Same shape and same doctrine as `.summary-baseline.json` and
 * XREF_BASELINE: a file NOT listed must be under budget, and a listed file may only SHRINK.
 *
 * Why a per-FILE map rather than a per-code count like BASELINE below: a single number lets a file
 * somebody shrank silently fund another file's growth, which is the one thing a size ratchet exists
 * to prevent. Measured 2026-09-11: 27 of 80 prompt files over budget, 352,404 chars of overage.
 *
 * Two rules make this a ratchet and not an exemption list, and both FAIL rather than warn:
 *   - an entry whose file is now UNDER budget must be DELETED ("graduated") — otherwise a file that
 *     shrank to 5K keeps a 71K licence to grow back.
 *   - an entry whose file no longer exists must be DELETED — a rename must not leave a licence behind.
 * Regenerate with `npm run context:check:baseline`; never hand-edit a number upward.
 */
export const PROMPT_BASELINE_PATH = 'scripts/maintenance/.prompt-size-baseline.json';

// Ratchet baseline — measured 2026-09-08 right after PR 2. Lower a number when you fix findings; never raise one.
// All three baselines were non-zero until 2026-09-08, and none of the three numbers meant what it said.
// Each rule was comparing a citation against the wrong thing, so each carried a mix of phantom findings
// and real ones — and the phantoms are what pinned the baseline, which in turn hid the real ones.
//   DOC-002 (4)  — every finding was a line SAYING the script does not exist ("`npm run model:lint` is
//                  not implemented, do not cite it as a gate"). Now declared with `doclint:may-not-exist`.
//   DOC-003 (43) — checked the backticked LABEL against the repo root instead of the link TARGET
//                  relative to the citing file. 30 were `reports/` artifacts that are ephemeral by
//                  policy (now DOC-003E, informational); 3 real broken links had been passing.
//   DOC-004 (18) — matched the first 25 characters of a citation that runs on into the sentence around
//                  it, so `§Effort routing records that the…` missed "## Effort routing, and why…".
//                  9 were phantom, 9 were genuinely stale citations and were repointed.
// 0 is the real number for all three, and a ratchet at 0 is the only one that catches the next one.
// DOC-007 was introduced 2026-09-30 at 292, lowered to 84 (#349) and brought to 0 the same day by the memory-ref cleanups.
// 0 is the only baseline that catches the next one — never raise it.
// DOC-008 and the plugins/ scope were added 2026-10-26: 15 broken relative links, 3 stale § citations and 23
// stale paths surfaced and were fixed in the same change, so it starts where the others are.
// DOC-009 was added 2026-10-27 (vc-test P2-5a) at the number below: the visual-axis reads deferred to P2-5c
// (three links) plus two backticked non-read mentions. It may only go down; P2-5c took it to the two mentions
// (floors.md:143, an exemption list, and change-map.md:23, a mind-map path the project may hold).
export const BASELINE = { 'DOC-002': 0, 'DOC-003': 0, 'DOC-004': 0, 'DOC-006': 0, 'DOC-007': 0, 'DOC-008': 0, 'DOC-009': 2 };

/**
 * DOC-007 — a pointer into the per-user memory directory. The slug families are the ones the harness
 * writes; `user_` is deliberately NOT one of them, because product error codes use it
 * (`user_is_locked_in_organization`). A generic mention (`feedback_*`) is policy text, not a citation,
 * and does not match: a slug needs at least two concrete words after the prefix, which also keeps
 * two-word identifiers such as a `project_name` template variable out.
 */
export const MEMORY_REF_RE = /\b(?:feedback|reference|project)_[a-z0-9]+(?:_[a-z0-9]+)+\b|\bMEMORY\.md\b|\bin MEMORY\b/g;
export function memoryRefs(line) {
  return [...String(line).matchAll(MEMORY_REF_RE)].map((m) => m[0]);
}

/** Codes reported for information but never ratcheted — see DOC-003E on `isEphemeralPath`. */
export const INFORMATIONAL = new Set(['DOC-003E', 'DOC-010']);

export const GENERIC_SCRIPTS = new Set(['build', 'dev', 'lint', 'test', 'start', 'typecheck', 'storybook', 'preview', 'format', 'install', 'serve', 'watch']);
export const PLACEHOLDER_RE = /XX|YYYY|NNN|<[^>]*>|\*|\{|Sprint-current|\.\.\.|…/;

export const posix = (p) => p.split(path.sep).join('/');

export function alwaysLoadedFiles(root = '.') {
  const rules = path.join(root, '.claude', 'rules');
  const list = ['CLAUDE.md'];
  if (fs.existsSync(rules)) for (const f of fs.readdirSync(rules).sort()) if (f.endsWith('.md')) list.push(`.claude/rules/${f}`);
  return list;
}

export function measureBudget(files, read = (f) => fs.readFileSync(f, 'utf8')) {
  const perFile = files.map((file) => {
    const s = read(file);
    let longest = 0;
    for (const l of s.split(/\r?\n/)) if (l.length > longest) longest = l.length;
    return { file, chars: charCount(s), longestLine: longest };
  });
  return { total: perFile.reduce((a, r) => a + r.chars, 0), longestLine: Math.max(0, ...perFile.map((r) => r.longestLine)), perFile };
}

export function isPlaceholderPath(p) { return PLACEHOLDER_RE.test(p); }

/**
 * A citation under `reports/` is EPHEMERAL by the repo's own retention policy
 * (`.claude/rules/reports.md` §9 — run folders are gitignored and pruned), and the reports tree was
 * pruned at HEAD. So "reports/regression/REG-2026-07-24-2121/ does not exist" is not a broken
 * reference the way a missing script is: it is a run id cited as PROVENANCE, and the reader is meant
 * to recognise it, not open it. Reported as DOC-003E (informational) rather than counted against the
 * DOC-003 ratchet — 30 of these were masking 13 real dangling paths and pinning the baseline at a
 * number no amount of fixing could reduce.
 */
export const isEphemeralPath = (p) => /^reports\//.test(p);

/**
 * Marker declaring that the paths and `npm run` scripts here name things that DO NOT EXIST YET.
 *
 * Some of this corpus is deliberately about absent artifacts — TIER.md's "Tier D — What's Missing"
 * table and its migration checklist, and the three places that say in as many words *"`npm run
 * model:lint` is not implemented, do not cite it as a gate"*. Every one of those was a DOC-002/003
 * finding, so the gate was reporting the corpus's most careful sentences as defects while the real
 * broken links sat under the same number. The prose already says it; this lets the linter read it.
 *
 * On a line: exempts that line. On its own line (a standalone HTML comment): exempts to the next
 * `## ` heading. Deliberately narrow — it suppresses existence checks only, never § or budget rules.
 */
export const MAY_NOT_EXIST = 'doclint:may-not-exist';

/**
 * A count that `config/test-suites.json` already knows, written into prose instead.
 *
 * `CLAUDE.md` §Where the rules live is explicit — *"Counts (suites, cases, agents…) are never
 * transcribed into prose — run the script that prints them"* — and the reason is measured: every
 * contradiction the 2026-09-07 audit found was in a fact that had been restated. The always-loaded
 * set is the worst place for one, because a wrong number there reaches every agent on every dispatch.
 *
 * Checked 2026-09-09, `.claude/rules/regression.md` claimed 126 suites (135), 4,155 test cases
 * (4,503) and 37 selection groups — three numbers, all stale, in the tier that costs the most, in a
 * file that told the reader two paragraphs later that the manifest was the source of truth. Prose
 * cannot be trusted to stay right; only a gate can.
 *
 * Deliberately narrow: it fires on a NUMBER adjacent to one of these nouns, not on every digit. A
 * count that happens to be correct today still fails — the defect is the transcription, not the
 * arithmetic, and a correct number is simply a stale one that has not rotted yet.
 *
 * Two exemptions, because a gate that cries wolf gets its baseline raised, which is the failure this
 * rule exists to prevent. Both describe a measurement of a PAST event, which cannot drift:
 *   - the line carries a date (`2026-09-09`) — that is this corpus's convention for a measured fact
 *   - the count is the M of an "N of M" proportion ("5 of 34 cases lost") — an outcome, not a size
 */
export const DERIVED_COUNT_RE =
  /\b(\d(?:[\d,]*\d)?)\s+(suites?|test cases?|selection groups?|groups?|agents?|skills?|commands?|cases?\b(?!\s*(?:sensitive|study)))/gi;
const PROPORTION_RE = /\d+\s+of\s+$/;
/** "up to 3 suites in parallel", "max 3 concurrent" — a BOUND on concurrency, not an inventory. */
const BOUND_RE = /(?:up to|at most|max(?:imum)?(?: of)?)\s+$/i;

/**
 * Is this DERIVED_COUNT_RE hit a live corpus claim, or the M of an "N of M" proportion?
 *
 * Two exemptions, both structural rather than guesses, and both about what the number DENOTES:
 * "5 of 34 cases lost" measures an outcome, and "up to 3 suites in parallel" is a bound on
 * concurrency. Neither is an inventory of the corpus, which is the only thing that drifts as suites
 * and agents are added.
 *
 * A date exemption was tried first and removed. Paragraphs here are single lines of up to 2,500
 * characters, so "there is a date somewhere on this line" let one dated clause exempt every count in
 * the paragraph — `126 suites (measured 2026-09-09) and 4,155 test cases` passed whole — and no
 * proximity window separates that from a genuinely dated measurement, because in both the date sits a
 * few characters from the number. The right answer was not a cleverer heuristic: prose in this tier
 * should not be writing counts at all, so the one sentence of mine that needed the exemption was
 * rewritten instead. `doclint:may-not-exist` remains the escape hatch for a real exception.
 */
export function isTranscribedCount(line, matchIndex) {
  const before = line.slice(0, matchIndex);
  return !PROPORTION_RE.test(before) && !BOUND_RE.test(before);
}

/** A markdown link target immediately following a backticked label: `` `label` ``](target). */
const LINK_RE = /^\]\(([^)\s]*)\)/;

/** A link target that leaves the repository: any URI scheme (`https:`, `mailto:`, and a Windows
 *  `C:` drive too) or a protocol-relative `//host/…`. */
const EXTERNAL_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

/**
 * What a citation actually points at.
 *
 * A backticked path inside a markdown link is a LABEL, and the link TARGET is what a reader follows.
 * `[`templates/test-model.md`](../templates/test-model.md)` in `.claude/commands/` resolves to
 * `.claude/templates/test-model.md` and is perfectly fine — checking the label against the repo root
 * reported it as dangling for as long as this rule existed. Returns `null` for a bare `#anchor` link,
 * which targets the citing file itself and names no path.
 */
export function citationTarget(label, rest) {
  const link = LINK_RE.exec(rest);
  // A citation linked to a URL makes no claim about a path in THIS repo — the backticked text is a
  // display label (`[`config/test-suites.json`](https://github.com/…/test-suites.json)`), and the
  // target is somewhere else entirely. Neither is checkable here, so check neither. Without this the
  // first external link added to `.claude/**` fails a gate now pinned at zero, which is precisely the
  // phantom-finding class this rule was rewritten to remove.
  if (link && (EXTERNAL_RE.test(link[1]) || link[1].startsWith('#'))) return null;
  const cited = (link ? link[1].split('#')[0] : label).replace(/\/$/, '');
  return cited || null;
}

/** A backticked label that names a repo-root path: DOC-003 owns that link (citationTarget checks its target). */
const ROOT_LABEL_RE = /^`(?:\.claude|scripts|ci|config|docs|regression|reports|test-data|templates|plugins)\//;
const MD_LINK_RE = /\[([^\]]*)\]\(([^)\s]+)\)/g;

/**
 * DOC-008's input: every RELATIVE link target on a line that a reader would follow — `[`../../rules/x.md`](…)`,
 * `[close-out](../qa-test/close-out.md#…)`, `[`template.md`](template.md)`. DOC-003 only ever looked at backticked
 * paths that start at a repo root, so a link written relative to its own file was never resolved: 21 such links
 * in a skill moved into `plugins/vc-test/` dangled (one silently resolving to `plugins/CLAUDE.md`) with every gate
 * green. External, anchor-only and root-absolute links are not relative; a repo-root label is DOC-003's.
 */
export function relativeLinkTargets(line) {
  const out = [];
  // Link SYNTAX quoted in a code span (`![alt](path)`, "write [text](path)") is an example, not a link a reader follows.
  const prose = line.replace(/`[^`]*\]\([^`]*`/g, '');
  for (const m of prose.matchAll(MD_LINK_RE)) {
    const [, label, target] = m;
    if (EXTERNAL_RE.test(target) || target.startsWith('#') || target.startsWith('/')) continue;
    if (ROOT_LABEL_RE.test(label)) continue;
    const t = target.split('#')[0].replace(/\/$/, '');
    if (t) out.push(t);
  }
  return out;
}

/**
 * The citation as a path from the repo ROOT, whichever way it was written.
 *
 * Classification must not depend on that choice: `reports/regression/REG-…` and
 * `../../reports/regression/REG-…` name the same pruned run folder, and only the first was being
 * recognised as ephemeral — so the same citation counted against the zeroed DOC-003 ratchet or not
 * depending on how the author happened to write the link.
 */
export function citedFromRoot(file, cited) {
  if (!cited.startsWith('.')) return cited;
  return posix(path.normalize(path.join(path.dirname(file), cited)));
}

/** Does a citation resolve — from the repo root, or relative to the file it is written in? Both are
 *  legitimate ways to write one, and DOC-004 has always accepted both. */
export function pathResolves(file, cited, exists = fs.existsSync) {
  // Inside a plugin, `scripts/…` / `knowledge/…` name the PLUGIN's own copy (plugins/CLAUDE.md: a plugin carries
  // its own), so its root is a third legitimate base.
  const plugin = /^plugins\/[^/]+\//.exec(posix(file))?.[0];
  return exists(cited) || exists(posix(path.normalize(path.join(path.dirname(file), cited)))) || (!!plugin && exists(posix(path.join(plugin, cited))));
}

export function classifyScript(name, scripts) {
  if (scripts[name]) return 'ok';
  if (name.endsWith(':')) return 'prefix-family';
  if (GENERIC_SCRIPTS.has(name)) return 'generic-other-repo';
  return 'missing';
}

export function isGitIgnored(p, root = '.') {
  // `-v` rather than `-q`, because exit 0 alone is not proof of a real rule. Some git builds match a
  // BLANK .gitignore line against any directory-shaped path and report it as a match with an EMPTY
  // pattern: measured on git 2.55.0.windows.5, where `check-ignore -q 'anything/'` exits 0 in this repo
  // (attributed to .gitignore:159, a blank line) but exits 1 in a fresh one. The caller probes
  // `cited + '/'` for every unresolved citation, so that turned EVERY dangling path into 'ignored' --
  // DOC-003 reported 0 findings corpus-wide on Windows while CI on Linux reported 31. A gate that
  // cannot fail on half the team machines is worse than no gate, because it is trusted.
  // Output format is `<source>:<line>:<pattern>` then a TAB then `<pathname>`. An empty pattern field
  // is not a rule, so it is not a match.
  try {
    const out = execFileSync('git', ['check-ignore', '-v', '--', p], { cwd: root, encoding: 'utf8' });
    return out.split(/\r?\n/).some((l) => {
      const m = /:\d+:([^\t]*)\t/.exec(l);
      return !!m && m[1].trim() !== '';
    });
  } catch (e) { return false; }  // status 1 = not ignored; git absent = treat as not ignored (finding stands)
}

export function ratchet(counts, baseline) {
  const over = Object.entries(counts).filter(([k, n]) => n > (baseline[k] ?? 0)).map(([k, n]) => ({ code: k, count: n, baseline: baseline[k] ?? 0 }));
  return { ok: over.length === 0, over };
}

export const norm = (s) => s.toLowerCase().replace(/[`*_"]/g, '').trim();

/**
 * Does a `file.md §Heading` citation name one of that file's headings?
 *
 * A citation is written INSIDE a sentence, so the text after `§` runs on into prose the author never
 * meant as part of the heading: *"`SKILL.md` §Effort routing records that the…"* names the heading
 * "Effort routing, and why the budget line sits where it does". The old rule compared the first 25
 * characters of the whole run-on against each heading, which failed on every citation of that shape —
 * 9 of the 18 findings this rule carried were the corpus's own correct citations.
 *
 * So: match the citation's leading WORDS against a heading, longest first, and stop at two. The floor
 * is what keeps the rule honest — truncating further would let `§Atlassian / Admin SSO` match the
 * heading "Atlassian / JIRA setup" on the word "Atlassian" alone, hiding a citation that really is
 * stale. Punctuation does not count toward those two words for the same reason ("Atlassian /" is one
 * word, not two). A single-word citation is matched whole: it was never truncated, so nothing is lost.
 *
 * The match must land on a word boundary, so `§Assertion STRENGTH` cannot pass on the heading
 * "Assertions". Returns the prefix that matched, or null.
 */
export function headingMatch(headings, cited) {
  // `§Assertions + §Measurable UI vocabulary` names TWO headings, so verify both — a compound citation
  // whose second half is stale is exactly as broken as one whose first half is.
  const parts = String(cited).split(/\s*\+\s*§/);
  if (parts.length > 1) {
    const hit = parts.map((p) => headingMatchOne(headings, p));
    return hit.every(Boolean) ? hit.join(' + ') : null;
  }
  return headingMatchOne(headings, cited);
}

function headingMatchOne(headings, cited) {
  const toks = norm(cited).split(/\s+/).filter(Boolean);
  const isWord = (w) => /[a-z0-9]/.test(w);
  const boundary = (h, c) => h.startsWith(c) && (h.length === c.length || !/[a-z0-9]/.test(h[c.length]));
  const floor = toks.length === 1 ? 1 : 2;
  for (let n = toks.length; n >= floor; n--) {
    const cand = toks.slice(0, n).join(' ').replace(/[^a-z0-9)\]]+$/, '');
    if (cand.length < 3 || toks.slice(0, n).filter(isWord).length < floor) continue;
    if (headings.some((h) => boundary(h, cand))) return cand;
  }
  return null;
}

// A nested git worktree (`.claude/worktrees/<name>/`, created by EnterWorktree) is a full second
// checkout of this repo at another revision. Its docs are NOT this tree's docs: linting them reports
// findings nobody can act on here — they belong to that branch — and one abandoned worktree can put
// every ratchet over baseline and hold the gate red for everyone. Skip them structurally.
const SKIP_DIRS = new Set(['worktrees', 'node_modules']);

export function walkMd(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      out.push(...walkMd(p));
    } else if (e.name.endsWith('.md')) out.push(posix(p));
  }
  return out;
}

/**
 * BUDGET-004's scope: the prompt files loaded WHOLE when invoked or dispatched.
 *
 * A skill's SUPPORTING files are deliberately NOT here. Progressive disclosure is what they are for,
 * so a large supporting file is the architecture working rather than failing — whereas a command, an
 * agent definition and a SKILL.md are each paid in full the moment they are reached. Nor is
 * `.claude/knowledge/**`: that is reference data read by lookup (business-logic.md alone is 386K
 * chars), and a body cap on a lookup table would be a category error.
 */
export function promptFiles(root = '.') {
  // A plugin's commands, agents and SKILL.md are loaded whole exactly as the repo's are, and a skill moved into a
  // plugin must not leave the budget's reach on the way.
  const pluginsDir = path.join(root, 'plugins');
  const plugins = fs.existsSync(pluginsDir) ? fs.readdirSync(pluginsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `plugins/${e.name}`) : [];
  const bases = ['.claude', ...plugins];
  const out = [];
  for (const base of bases) {
    for (const kind of ['commands', 'agents', 'skills']) {
      const abs = path.join(root, base, kind);
      if (!fs.existsSync(abs)) continue;
      for (const p of walkMd(abs)) {
        if (kind === 'skills' && path.basename(p) !== 'SKILL.md') continue;   // supporting files: see above
        out.push(posix(path.relative(root, p)));
      }
    }
  }
  return out.sort();
}

/**
 * Compare every prompt file against the budget and the ratchet baseline.
 * Returns `{ over, breaches }` — `over` is every file above budget (reported), `breaches` is the
 * subset that FAILS the build, each with the reason a reader can act on.
 */
export function checkPromptBudget(files, baseline, read = (f) => fs.readFileSync(f, 'utf8'), exists = fs.existsSync) {
  const limit = BUDGET.promptBodyChars;
  const over = [], breaches = [];
  for (const file of files) {
    const chars = charCount(read(file));
    const allowed = baseline[file];
    if (chars > limit) {
      over.push({ file, chars, allowed: allowed ?? null });
      if (allowed === undefined) breaches.push({ file, chars, reason: `over budget (${chars.toLocaleString()} > ${limit.toLocaleString()}) and not in the baseline — a new prompt is born under budget` });
      else if (chars > allowed) breaches.push({ file, chars, reason: `GREW ${chars.toLocaleString()} > its baseline ${allowed.toLocaleString()} — a listed file may only shrink` });
    } else if (allowed !== undefined) {
      breaches.push({ file, chars, reason: `GRADUATED to ${chars.toLocaleString()} (under ${limit.toLocaleString()}) — delete its baseline entry, or it keeps a licence to grow back` });
    }
  }
  const known = new Set(files);
  for (const file of Object.keys(baseline)) {
    if (known.has(file)) continue;
    breaches.push({ file, chars: null, reason: exists(file) ? 'stale baseline entry — the file is no longer a prompt file in scope' : 'stale baseline entry — the file no longer exists' });
  }
  return { over: over.sort((a, b) => b.chars - a.chars), breaches: breaches.sort((a, b) => a.file.localeCompare(b.file)) };
}

/**
 * DOC-009 — what a `plugins/vc-test/` file READS from `.claude/`.
 *
 * vc-test is installed into a project that has no `.claude/` tree of ours, so a prompt that links
 * `../../.claude/rules/x.md` sends the agent to a file that is not there. COUNTED: a Markdown link whose
 * target resolves into `.claude/`, and a backticked token that starts `.claude/` (or `../…/.claude/`).
 * NOT counted: the copy-source header (`<!-- copy of .claude/… -->`), text inside `(in this repository: …)`
 * (a mark for a reader of THIS repository, not a read — unless it holds a Markdown link, which still counts), anything under a `docs/` folder (human rationale),
 * and a code comment outside `harness/` (history, not a read). A link whose label is a backticked path counts
 * once. In `harness/*.mjs` only comment text is scanned, and a bare `.claude/…` token counts there (and in a
 * `.json` value) because a comment or a data value is rarely backticked.
 * Not caught (the same limit as DOC-008): reference-style links, autolinks, titled links and angle-bracket targets.
 * Nor a repository-only document named WITHOUT its `.claude/` prefix (`test-design-techniques.md` §1a was one), an
 * `npm run` script only this repository has, or a path string in `lib/*.mjs` code: a clean DOC-009 is not proof
 * that the plugin reads nothing outside itself.
 */
const DOC009_ROOT = 'plugins/vc-test';
const THIS_REPO_MARK_RE = /\(in this repository:[^)]*\)/g;
const COPY_HEADER_RE = /<!--\s*copy of \.claude\//;
const BACKTICK_CLAUDE_RE = /`((?:\.\.\/)*\.claude\/[^`]*)`/g;
const BARE_CLAUDE_RE = /(?:^|[\s"'(])((?:\.\.\/)*\.claude\/[\w.\/<>*-]*)/g;
const LINK_ANY_RE = /\[[^\]]*\]\(([^)\s]*)\)/g;

/** The `.claude/` reads on one line of `file` (repo-relative, posix). `mode`: 'md' | 'json' | 'comment'. */
export function claudeReadsOnLine(file, line, mode = 'md') {
  if (COPY_HEADER_RE.test(line)) return [];
  // A mark that holds a Markdown link (`](`) is not exempt: a real link inside it is still a read.
  let rest = line.replace(THIS_REPO_MARK_RE, (m) => (m.includes('](') ? m : ''));
  const out = [];
  if (mode === 'md') {
    // Link SYNTAX quoted in a code span is an example, not a link a reader follows.
    // Whole code spans, paired left to right: only a span that CONTAINS link syntax is dropped, so a real link
    // between two spans survives and a backticked label (`[`x`](t)`) is not a span with `](` inside.
    rest = rest.replace(/`[^`]*`/g, (s) => (s.includes('](') ? '' : s));
    for (const m of rest.matchAll(LINK_ANY_RE)) {
      const t = m[1].split('#')[0];
      if (!t || EXTERNAL_RE.test(t) || t.startsWith('/')) continue;
      const abs = posix(path.normalize(path.join(path.dirname(file), t)));
      if (abs.startsWith('.claude/') || t.startsWith('.claude/')) out.push(t);
    }
    rest = rest.replace(LINK_ANY_RE, '');   // the label of a link already counted must not count again
  }
  for (const m of rest.matchAll(BACKTICK_CLAUDE_RE)) out.push(m[1]);
  if (mode !== 'md') for (const m of rest.replace(BACKTICK_CLAUDE_RE, '').matchAll(BARE_CLAUDE_RE)) out.push(m[1]);
  return out;
}

/** The comment text of one `.mjs` line, or null when the line carries none. */
function commentOf(line) {
  const t = line.trim();
  if (/^(\/\/|\/\*|\*)/.test(t)) return line;
  const i = line.search(/\s\/\/\s/);
  return i >= 0 ? line.slice(i) : null;
}

function walkVcTest(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && e.name !== 'docs') walkVcTest(p, out); }
    else out.push(posix(p));
  }
  return out;
}

/** Every DOC-009 finding under `<root>/plugins/vc-test`. Findings are `{ code, file, line, detail }`, `file` relative to `root`. */
export function vcTestClaudeReads(root = '.') {
  const base = path.join(root, DOC009_ROOT);
  if (!fs.existsSync(base)) return [];
  const findings = [];
  for (const abs of walkVcTest(base)) {
    const file = posix(path.relative(root, abs));
    const mode = file.endsWith('.md') ? 'md' : file.endsWith('.json') ? 'json'
      : (/^plugins\/vc-test\/harness\/[^/]+\.mjs$/.test(file) ? 'comment' : null);
    if (!mode) continue;
    fs.readFileSync(abs, 'utf8').split(/\r?\n/).forEach((l, i) => {
      const text = mode === 'comment' ? commentOf(l) : l;
      if (text == null) return;
      for (const t of claudeReadsOnLine(file, text, mode)) findings.push({ code: 'DOC-009', file, line: i + 1, detail: `a vc-test file reads a .claude/ path: ${t} — copy it into the plugin, point at a plugin mechanism, or mark it "(in this repository: …)"` });
    });
  }
  return findings;
}

/**
 * DOC-010 — copy drift. A `plugins/vc-test/` file opening with `<!-- copy of .claude/<path>[ §<section>] — keep in step … -->`
 * is a copy the plugin carries for a client with no `.claude/` tree; the repository file stays canonical until
 * someone re-syncs it. Nothing else notices when the two part, so this compares them.
 *
 * COMPARED: the copy's body (header line dropped) against the whole source, or — when the header names `§N` / `§N, §M`
 * (optionally `(Parent heading)` to say which numbered family) — against those sections only, each running to the next
 * heading of its own or a higher level. A source H1 the copy also carries is kept in the comparison. The bracketed name
 * is matched as a PREFIX of a heading's text and the numbered section is then looked for from that heading on, so a
 * section's own title works too (`§5 (Live-Verification Policy)`); a title the heading does not start with is `§N not found`.
 * NOT a difference: CRLF vs LF, blank lines, a lone `---` line, and an outbound reference rewritten for the plugin. A
 * reference is a Markdown link (compared as its text), a backticked path-like token (it holds a `/` or ends in a file
 * extension) or a backticked "`name` skill" — each is dropped from both sides, together with the "this repository's" /
 * "(in this repository: …)" scaffolding and the "the" / "of" / "," left dangling around it. So a path edited INSIDE such a
 * token is not seen: the check is for drifted prose, not for drifted citations.
 * A changed hunk reports once per paired line (copy side); a line only the copy has, or only the source has, reports once.
 */
const DOC010_ROOT = 'plugins/vc-test';
const COPY_OF_RE = /^<!--\s*copy of (\.claude\/\S+?)(?:\s+(§.*?))?\s+—\s*keep in step/;

/** One line, normalised for comparison. */
const REF_PATH_RE = /(?:\bthe\s+)?`(?:[^`\s]*\/[^`\s]*|[^`\s]*\.(?:md|mjs|ts|js|json|csv|ya?ml|cs))`(?:\s+skill\b)?/gi;
const REF_SKILL_RE = /(?:\bthe\s+)?`[^`]+`\s+skill\b/gi;
export function normaliseCopyLine(l) {
  return l.replace(/\r/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\(in this repository:\s*([^)]*)\)/gi, '$1')
    .replace(/\bthis repository's\s+/gi, '')
    .replace(REF_PATH_RE, '').replace(REF_SKILL_RE, '')
    .replace(/\(\s*(?:(?:of|and|,)\s*)*\)/g, '')
    .replace(/,\s*\)/g, ')').replace(/\(\s*,\s*/g, '(')
    .replace(/\s+(?:of|and)(?=\s*[).,;:]|\s*$)/g, '')
    .replace(/\s+([).,;:])/g, '$1')
    .replace(/\s+/g, ' ').trim();
}

/** The lines of the `§N` section of `lines`, or null. `scope` names a parent heading the number lives under. */
export function sectionLines(lines, num, scope) {
  const level = (l) => /^(#{1,6})\s/.exec(l)?.[1].length ?? 0;
  let fence = false;
  const heads = [];   // { i, level, text }
  lines.forEach((l, i) => {
    if (/^\s*```/.test(l)) { fence = !fence; return; }
    if (!fence && level(l)) heads.push({ i, level: level(l), text: norm(l.replace(/^#+\s+/, '')) });
  });
  const endOf = (h) => { const n = heads.find((x) => x.i > h.i && x.level <= h.level); return n ? n.i : lines.length; };
  let lo = 0, hi = lines.length;
  if (scope) {
    const parent = heads.find((h) => h.text.startsWith(norm(scope)));
    if (!parent) return null;
    lo = parent.i; hi = endOf(parent);
  }
  const numRe = new RegExp(`^${String(num).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\.|\\s|$)`);
  const h = heads.find((x) => x.i >= lo && x.i < hi && numRe.test(x.text));
  return h ? lines.slice(h.i, endOf(h)) : null;
}

/** Diff two normalised line arrays; returns hunks `{ a: [idx…], b: [idx…], at }` (`at` = index in b where an a-only hunk sits). */
export function lineHunks(a, b) {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const hunks = []; let i = 0, j = 0, cur = null;
  const flush = () => { if (cur) { hunks.push(cur); cur = null; } };
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { flush(); i++; j++; continue; }
    cur ??= { a: [], b: [], at: j };
    if (j < m && (i >= n || L[i][j + 1] >= L[i + 1][j])) cur.b.push(j++); else cur.a.push(i++);
  }
  flush();
  return hunks;
}

/** Every DOC-010 finding under `<root>/plugins/vc-test`, `file` = the copy, relative to `root`. */
export function vcTestCopyDrift(root = '.') {
  const base = path.join(root, DOC010_ROOT);
  if (!fs.existsSync(base)) return [];
  const findings = [];
  for (const abs of walkVcTest(base)) {
    const file = posix(path.relative(root, abs));
    if (!file.endsWith('.md')) continue;
    const raw = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n');
    const hm = COPY_OF_RE.exec(raw[0] || '');
    if (!hm) continue;
    const src = hm[1], spec = hm[2] || '';
    const srcAbs = path.join(root, src);
    const at = (line, detail) => findings.push({ code: 'DOC-010', file, line, detail: `differs from ${src}${spec ? ' ' + spec : ''} — ${detail}` });
    if (!fs.existsSync(srcAbs)) { at(1, 'the source file does not exist'); continue; }
    const srcLines = fs.readFileSync(srcAbs, 'utf8').replace(/\r\n/g, '\n').split('\n');
    let want = srcLines;
    if (spec) {
      const scope = /\(([^)]+)\)/.exec(spec)?.[1];
      const nums = [...spec.matchAll(/§\s*(\d+[a-z]?)/g)].map((x) => x[1]);
      const parts = [];
      for (const k of nums) {
        const sec = sectionLines(srcLines, k, scope);
        if (!sec) { at(1, `§${k} not found as a heading in the source`); continue; }
        parts.push(...sec);
      }
      const h1 = srcLines[0]?.startsWith('# ') ? srcLines[0] : null;
      const firstBody = raw.slice(1).find((l) => l.trim());
      want = h1 && firstBody && normaliseCopyLine(firstBody) === normaliseCopyLine(h1) ? [h1, ...parts] : parts;
    }
    const keep = (l) => l !== '' && l !== '---';
    const A = [], B = [], bLine = [];
    want.forEach((l) => { const t = normaliseCopyLine(l); if (keep(t)) A.push(t); });
    raw.forEach((l, i) => { if (i === 0) return; const t = normaliseCopyLine(l); if (keep(t)) { B.push(t); bLine.push(i + 1); } });
    for (const h of lineHunks(A, B)) {
      const pairs = Math.min(h.a.length, h.b.length);
      for (let k = 0; k < pairs; k++) at(bLine[h.b[k]], `source: "${A[h.a[k]].slice(0, 70)}"`);
      for (const j of h.b.slice(pairs)) at(bLine[j], 'a line the source does not have');
      for (const i of h.a.slice(pairs)) at(bLine[Math.min(h.at, bLine.length - 1)] ?? 1, `the copy lacks the source line "${A[i].slice(0, 70)}"`);
    }
  }
  return findings;
}

export function lint(root = '.') {
  const cwd = process.cwd(); process.chdir(root);
  try {
    // plugins/ too: a plugin's prompts and docs are read the same way, and a file moved there must not leave the gate.
    const files = ['CLAUDE.md', ...walkMd('.claude'), ...(fs.existsSync('plugins') ? walkMd('plugins') : [])].filter((f) => fs.existsSync(f));
    // DOC-006 applies to the ALWAYS-LOADED tier only. A count in a knowledge file is read by the one
    // step that needs it and can be corrected there; the same count in `.claude/rules/` is paid, and
    // believed, by every agent on every dispatch.
    const alwaysLoaded = new Set(alwaysLoadedFiles('.'));
    const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8')).scripts || {};
    const findings = [];
    const add = (code, file, line, detail) => findings.push({ code, file, line, detail });
    const PATH_RE = /`((?:\.claude|scripts|ci|config|docs|regression|reports|test-data|templates|plugins)\/[A-Za-z0-9._/\-*]+)`/g;
    const SEC_RE = /`((?:\.\.\/)*[A-Za-z0-9._/\-]+\.md)`[^§\n]{0,14}§ ?([^`.,;)|\n]{3,60})/g;
    const headings = new Map();
    const headsOf = (f) => {
      if (!headings.has(f)) {
        // A numbered step heading ("### 6. Verify, then consolidate") is also matched without its
        // number, so a citation can name the step by its title and survive a renumbering — a
        // number-only `§6` is skipped below and would catch nothing.
        try { headings.set(f, fs.readFileSync(f, 'utf8').split(/\r?\n/).filter((l) => /^#{1,6} /.test(l))
          .map((l) => norm(l.replace(/^#+ /, '')))
          // The trailing dot is required: "6. Verify" and "1–2. Context" are steps, "2026-09 incidents" is not.
          .flatMap((h) => { const t = h.replace(/^\d+[a-z]?(?:[.–-]\d+)*\.\s+/, ''); return t !== h && t ? [h, t] : [h]; })); }
        catch { headings.set(f, null); }
      }
      return headings.get(f);
    };
    const ignoredCache = new Map();
    const ignored = (p) => { if (!ignoredCache.has(p)) ignoredCache.set(p, isGitIgnored(p)); return ignoredCache.get(p); };

    for (const f of files) {
      const lines = fs.readFileSync(f, 'utf8').split(/\r?\n/);
      let sectionExempt = false;
      lines.forEach((l, i) => {
        const marked = l.includes(MAY_NOT_EXIST);
        if (marked && /^\s*<!--/.test(l)) sectionExempt = true;
        else if (/^## /.test(l)) sectionExempt = false;
        const exempt = marked || sectionExempt;
        if (!exempt) for (const m of l.matchAll(/npm run ([a-z][a-z0-9:-]*)/g)) if (classifyScript(m[1], pkg) === 'missing') add('DOC-002', f, i + 1, `npm run ${m[1]} — no such script`);
        // After `exempt`, so `doclint:may-not-exist` is an escape hatch here too. On a ratchet pinned
        // at zero, a rule with no way out turns one unusual-but-correct sentence into a blocked PR.
        if (!exempt && alwaysLoaded.has(f)) {
          for (const m of l.matchAll(DERIVED_COUNT_RE)) {
            if (!isTranscribedCount(l, m.index)) continue;
            add('DOC-006', f, i + 1, `derived count transcribed: "${m[1]} ${m[2]}" — print it with the script that derives it (npm run suites:lint, or ls .claude/{agents,skills,commands})`);
          }
        }
        if (!exempt) for (const ref of memoryRefs(l)) add('DOC-007', f, i + 1, `private-memory citation: ${ref} — product behaviour goes to the kb (kb_capture), team rules to a tracked file`);
        for (const m of l.matchAll(PATH_RE)) {
          if (exempt) break;
          const label = m[1].replace(/\/$/, '');
          const cited = citationTarget(label, l.slice(m.index + m[0].length));
          if (!cited) continue;
          if (isPlaceholderPath(label) || pathResolves(f, cited) || ignored(cited) || ignored(cited + '/')) continue;
          const detail = `cited path does not exist: ${cited === label ? label : `${label} → ${cited}`}`;
          add(isEphemeralPath(citedFromRoot(f, cited)) ? 'DOC-003E' : 'DOC-003', f, i + 1, detail);
        }
        for (const t of relativeLinkTargets(l)) {
          if (exempt) break;
          if (isPlaceholderPath(t)) continue;
          const abs = posix(path.normalize(path.join(path.dirname(f), t)));
          if (fs.existsSync(abs) || ignored(abs) || ignored(abs + '/')) continue;
          add(isEphemeralPath(abs) ? 'DOC-003E' : 'DOC-008', f, i + 1, `relative link does not resolve from ${path.posix.dirname(f)}: ${t}`);
        }
        for (const m of l.matchAll(SEC_RE)) {
          let t = m[1];
          if (!/^(\.claude|docs|scripts|ci|config)\//.test(t)) t = posix(path.normalize(path.join(path.dirname(f), t)));
          const hs = headsOf(t);
          if (!hs) continue;                                      // DOC-003 owns a missing file
          const q = norm(m[2]);
          if (q.length < 3 || /^\d/.test(q)) continue;            // numbered anchors (§1a, §5.0) are checked by doclint's stricter form
          if (!headingMatch(hs, m[2])) add('DOC-004', f, i + 1, `§${m[2].trim()} not found as a heading in ${t}`);
        }
      });
    }
    findings.push(...vcTestClaudeReads('.'));
    findings.push(...vcTestCopyDrift('.'));
    const budget = measureBudget(alwaysLoadedFiles('.'));
    const skillsOver = walkMd('.claude/skills').filter((p) => path.basename(p) === 'SKILL.md')
      .map((p) => ({ file: p, chars: charCount(fs.readFileSync(p, 'utf8')) })).filter((r) => r.chars > BUDGET.skillBodyWarnChars).sort((a, b) => b.chars - a.chars);
    const counts = {}; for (const x of findings) counts[x.code] = (counts[x.code] || 0) + 1;
    for (const k of Object.keys(BASELINE)) counts[k] = counts[k] || 0;
    counts['DOC-010'] = counts['DOC-010'] || 0;   // informational, but always printed: 0 is the answer a maintainer wants
    // DOC-003E is reported, never ratcheted: report artifacts are ephemeral BY POLICY, so its count
    // moves with what has been pruned rather than with anything an author did wrong.
    const ratcheted = Object.fromEntries(Object.entries(counts).filter(([k]) => !INFORMATIONAL.has(k)));
    const promptBaseline = fs.existsSync(PROMPT_BASELINE_PATH) ? JSON.parse(fs.readFileSync(PROMPT_BASELINE_PATH, 'utf8')) : {};
    const prompts = checkPromptBudget(promptFiles('.'), promptBaseline);
    return { files: files.length, budget, skillsOver, prompts, promptBaseline, findings, counts, ratchet: ratchet(ratcheted, BASELINE) };
  } finally { process.chdir(cwd); }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const asJson = argv.includes('--json'), warnOnly = argv.includes('--warn-only');
  const updateBaseline = argv.includes('--update-baseline');
  let r;
  try { r = lint('.'); } catch (e) { console.error(`context:check — cannot read a source: ${e.message}`); process.exit(2); }
  if (updateBaseline) {
    // Record ONLY what is genuinely over budget. A file under the limit never gets an entry, so the
    // ratchet tightens by itself as files shrink — re-baselining can never hand out a new licence.
    const next = Object.fromEntries(r.prompts.over.map((p) => [p.file, p.chars]).sort((a, b) => a[0].localeCompare(b[0])));
    fs.writeFileSync(PROMPT_BASELINE_PATH, JSON.stringify(next, null, 2) + '\n');
    const total = Object.values(next).reduce((a, c) => a + c - BUDGET.promptBodyChars, 0);
    console.log(`context:check — wrote ${PROMPT_BASELINE_PATH}: ${Object.keys(next).length} prompt file(s) over ${BUDGET.promptBodyChars.toLocaleString()}, ${total.toLocaleString()} chars of overage`);
    process.exit(0);
  }
  const budgetBreach = [];
  if (r.budget.total > BUDGET.alwaysLoadedChars) budgetBreach.push(`BUDGET-001 always-loaded set is ${r.budget.total.toLocaleString()} chars > ${BUDGET.alwaysLoadedChars.toLocaleString()}`);
  if (r.budget.longestLine > BUDGET.longestLineChars) budgetBreach.push(`BUDGET-002 longest line is ${r.budget.longestLine.toLocaleString()} chars > ${BUDGET.longestLineChars.toLocaleString()}`);
  for (const b of r.prompts.breaches) budgetBreach.push(`BUDGET-004 ${b.file} — ${b.reason}`);
  // GOV-001: the vc-governance rules core renders within budget for every fixture policy (its own checker decides).
  const govCore = 'plugins/vc-governance/scripts/render-core.mjs';
  if (fs.existsSync(govCore)) {
    const g = spawnSync(process.execPath, [govCore, '--check'], { encoding: 'utf8' });
    if (g.status !== 0) budgetBreach.push(`GOV-001 ${govCore} --check failed:\n${(g.stdout + g.stderr).trim().split('\n').filter((l) => !l.startsWith('ok ')).join('\n')}`);
  }
  if (asJson) { console.log(JSON.stringify({ ...r, budgetBreach, BUDGET, BASELINE }, null, 2)); }
  else {
    console.log(`context:check — always-loaded set ${r.budget.total.toLocaleString()} / ${BUDGET.alwaysLoadedChars.toLocaleString()} chars (~${Math.round(r.budget.total / 3.8).toLocaleString()} tokens per turn and per dispatch); longest line ${r.budget.longestLine.toLocaleString()} / ${BUDGET.longestLineChars.toLocaleString()}`);
    for (const p of r.budget.perFile) console.log(`   ${String(p.chars).padStart(7)}  ${p.file}`);
    if (r.skillsOver.length) console.log(`   [Informational] BUDGET-003 ${r.skillsOver.length} SKILL.md bodies over ~5k tokens: ${r.skillsOver.map((s) => `${path.basename(path.dirname(s.file))} (${(s.chars / 3800).toFixed(1)}k)`).join(', ')}`);
    {
      const debt = r.prompts.over.reduce((a, p) => a + p.chars - BUDGET.promptBodyChars, 0);
      console.log(`   BUDGET-004 prompt bodies over ${BUDGET.promptBodyChars.toLocaleString()}: ${r.prompts.over.length} of ${promptFiles('.').length} (commands + agents + SKILL.md); ${debt.toLocaleString()} chars of overage, ${r.prompts.breaches.length} breach(es)`);
    }
    for (const b of budgetBreach) console.error(`   ** ${b} **`);
    for (const k of Object.keys(r.counts).sort()) {
      if (k === 'DOC-010') {
        console.log(`   [Informational] DOC-010: ${r.counts[k]} — vc-test knowledge copies that differ from their .claude/ source (the repository copy is canonical)`);
        for (const x of r.findings.filter((y) => y.code === k)) console.log(`      ${x.file}:${x.line}  ${x.detail}`);
        continue;
      }
      if (INFORMATIONAL.has(k)) { console.log(`   [Informational] ${k}: ${r.counts[k]} — ephemeral report artifacts cited as provenance (pruned by policy, not broken references)`); continue; }
      console.log(`   ${k}: ${r.counts[k]} (baseline ${BASELINE[k] ?? 0})${r.counts[k] > (BASELINE[k] ?? 0) ? '  ** OVER BASELINE **' : ''}`);
    }
    for (const o of r.ratchet.over) for (const x of r.findings.filter((y) => y.code === o.code).slice(0, 12)) console.log(`      ${x.file}:${x.line}  ${x.detail}`);
    if (r.ratchet.over.length) console.log(`   (showing up to 12 per code; run with --json for all)`);
  }
  const red = budgetBreach.length > 0 || !r.ratchet.ok;
  process.exit(red && !warnOnly ? 1 : 0);
}
