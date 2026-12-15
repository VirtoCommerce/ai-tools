// plugins/vc-test/skills/qa-test-strategy/lib/check-strategy.mjs — the script half of SKILL.md §Gate. Reads the LAST
// "## Round N" section of test-strategy.md and checks it against the bundle, computing the floors itself from that
// bundle (never a floors file a doer hands it). The clauses that need judgment (7 project-risk mitigations,
// 9 observable exit criteria) stay the model's inline check.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ARTIFACT_NEEDS, ARTIFACTS_FOR, computeFloors, domainMapTextOf, isAbandoned, p01NamesOf, PIXEL_REQUIREMENT, readCapabilitiesOrExit, readJsonOrExit } from "./floors.mjs";
import { fixturesOf } from "../../../lib/strategy-artifacts.mjs";

const CAP = 120; // lines per round section (D9)
// A lane that opens no browser, by its leading word. Every other lane counts toward the three of agents.md §Parallel
// Execution — an unrecognised name (`msedge`, `Lane A`) counts, so a new browser name can never slip past clause 8.
const NON_BROWSER_LANE = /^(?:(?:api|rest|graphql|xapi|scripts?|node|cli|shell|unit|newman|postman|none|skip)\b|n\/a\b|[—–-]\s*$)/i;
const lastRound = (md) => { const i = md.lastIndexOf("\n## Round "); return i < 0 ? "" : md.slice(i + 1); };
// A heading counts only as the template writes it: a renamed one ("### Risk register") is missing, never matched.
const HEADING = (h) => new RegExp(`^### ${h}[ \\t]*$`, "m");
const block = (sec, heading) => { const m = new RegExp(`^### ${heading}[ \\t]*\\n([\\s\\S]*?)(?=\\n### |(?![\\s\\S]))`, "m").exec(sec); return m ? m[1] : ""; };
const REQUIRED = [["Risks", 4], ["Approach per risk", 4], ["Artifacts", 6], ["Out of scope", 2]]; // heading, the clause that reads it
// A table line that is not a separator (`|---|`, `|:--|--:|` alike); the first one left is the header row.
const rows = (text) => text.split("\n").filter((l) => /^\|/.test(l) && !/^[\s|:-]+$/.test(l)).map((l) => l.split("|").slice(1, -1).map((c) => c.trim())).slice(1);
// No floor maps to "Test model": the model runs if and only if a risk has technique MODEL (6e, M9), and the floors
// that used to force it now force a MODEL risk instead (MODEL_RISK_FOR; F1's half is 6c). ARTIFACTS_FOR lives in
// floors.mjs, beside the capability each row needs (vc-test spec §5.2).
// A fired floor here needs its OWN risk: Source carries the token `floor:<id>`, technique is MODEL (M10). A risk carries
// at most one such token. A fixed token, not a bare id, so a passing mention of "F10" in prose never counts.
const MODEL_RISK_FOR = { F2: "a purpose", F10: "an org-context", F11: "a configuration" };
// Clause 15: a test-user KEY, guest, spec (a committed .spec's own sign-in), deny:<permission> <KEY|P-n>, or P-n (floors.md §15).
// Exported so `rounds.mjs append` decides "has an account" exactly as the gate does.
export const ACCOUNT = /^(?:[A-Z][A-Z0-9_]*|guest|spec|P-?\d+|deny:\S+\s+(?:[A-Z][A-Z0-9_]*|P-?\d+))$/;
/** The account is the lane cell's LAST `·` segment (a `·` inside the agent part is not misread); none with fewer than 3. */
export const accountOf = (lane) => { const parts = String(lane).split("·").map((p) => p.trim()); return parts.length >= 3 ? parts.at(-1) : ""; };
/** A row clause 15a never asks an account of: a `SKIP` lane or a BLOCKED row runs nothing; a TBD cell is clause 14's. */
export const accountExempt = (lane) => /^skip\b/i.test(String(lane).trim()) || /\bBLOCKED\b/.test(lane) || String(lane).includes("TBD — strategy agent");
/** The lane cell names a valid account (several joined by `+`). */
export const hasAccount = (lane) => { const acc = accountOf(lane); return !!acc && acc.split("+").every((p) => ACCOUNT.test(p.trim())); };
// Clause 12 (U59): a hotspot whose risk text says the code holds state — a limiter, a counter, a cache, a lockout — is
// only decided on the stand if the stand's scale (instances, replicas, restarts) is part of the question.
export const STATE_HOTSPOT = /\b(limit(?:er|s)?|attempts?|counter|throttl\w*|rate[- ]?limit\w*|cach(?:e|ed|ing)|lockout|locked out|in[- ]memory|session state)\b/i;
// Clause 11a/11b (U57, U58): what a project risk must not carry. A code anchor counts only in product source: a path
// under the project's own data, config, tooling or reports is about the run's world, which is what a project risk is.
const CODE_ANCHOR = /(?<![\w./-])([\w./-]+)\.(?:cs|ts|tsx|vue|js|mjs|json|graphql|cshtml|html):\d+\b/g;
const NOT_PRODUCT = /(?:^|\/)(?:test-data|config|scripts|reports|regression|ci|\.claude)\/|(?:^|\/)\.env/;
const SUSPICION_ID = /\bH-\d+\b/; // a hotspot id; S-n is a scenario (clause 13), which a project risk may name
// Held state stated as a fact about the product (U58's own example: "the limit is in memory per instance"). Only the
// explicit forms: "cached" alone is also how a stand's CDN is described, so the rest of 11a is the verifier's.
const HELD_STATE = /\b(?:in[- ]memory|per[- ](?:instance|replica|pod))\b|\b(?:limit(?:er)?|counter|lockout|throttl\w*|rate[- ]?limit\w*|session(?: state)?)\s+(?:is|are)\s+(?:held|kept|stored|reset|shared|scoped|cached)\b/i;
const productAnchor = (item) => [...item.matchAll(CODE_ANCHOR)].find((m) => !NOT_PRODUCT.test(m[1]))?.[0];
const RISK_REF = /\bR-?\d+\b/;
// A VISUAL risk names the instrument that decides it (floors.md §VISUAL; a visual row with no instrument is "look at
// it", which decides nothing): `VISUAL:<instrument>[,<instrument>…]`, e.g. `VISUAL:DESIGN,PIXEL`. Only the technique
// cell's leading token list is read (`FLOW, DT, VISUAL:PIXEL`); prose after it ("FLOW (not VISUAL)") is no token.
// Case-insensitive, so `visual:pixel` is that token and a lowercase `visual` cannot slip past clause 4. Clauses 4 and 6
// both read a technique through techniqueTokens(), so they never disagree on what it names.
export const INSTRUMENTS = ["PIXEL", "DESIGN", "PROBE", "CONTENT", "USER"];
const TOKEN = new RegExp(`\\s*([a-z][\\w-]*)(?::([^\\s,·()|]+(?:,[^\\s,·()|]+|\\s*,\\s*(?:${INSTRUMENTS.join("|")})\\b)*))?`, "iy");
const TOKEN_SEP = /\s*[,·+/]\s*/y;
// An instrument after anything but a comma (`VISUAL:DESIGN PIXEL`) would drop out of the list unseen: it is `stray`.
const STRAY = new RegExp(`^\\s*[^,\\w\\s]?\\s*(${INSTRUMENTS.join("|")})\\b`, "i");
export function techniqueTokens(raw) {
  const cell = String(raw).replace(/`/g, ""); // a backticked `VISUAL` is still the token
  const tokens = [];
  for (let i = 0; ;) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(cell);
    if (!m) break;
    const stray = m[2] === undefined ? null : STRAY.exec(cell.slice(TOKEN.lastIndex))?.[1]?.toUpperCase() ?? null;
    tokens.push({ name: m[1].toUpperCase(), instruments: m[2] === undefined ? null : m[2].split(/\s*,\s*/).map((s) => s.toUpperCase()), stray });
    TOKEN_SEP.lastIndex = TOKEN.lastIndex;
    if (!TOKEN_SEP.test(cell)) break;
    i = TOKEN_SEP.lastIndex;
  }
  return tokens;
}
const instrumentsOf = (technique) => techniqueTokens(technique).filter((t) => t.name === "VISUAL").flatMap((t) => t.instruments ?? []);
const NOT_IN_INSTALL = /^SKIP\s*—\s*not available in this install/i;
const WEAKENING = /record(?:s|ed|ing)?\b[^.·]*\bobserved|instead of assert|no PASS\/FAIL|never FAIL|not asserted/i;
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function checkStrategy(md, bundle, { domainMapText = null, p01Names, changeMap = null, changeMapPath = null, capabilities = null } = {}) {
  if (bundle?.schema !== "ticket-context/1") return { round: 0, errors: ["0: bundle is not a ticket-context/1 bundle"] };
  md = String(md).replace(/\r\n?/g, "\n"); // a CRLF checkout (core.autocrlf) reads the same as the LF file
  const floors = computeFloors(bundle, { domainMapText, changeMap, capabilities, ...(p01Names ? { p01Names } : {}) });
  const errors = [];
  const sec = lastRound(md);
  const head = /^## Round (\d+)/.exec(sec);
  const round = head ? Number(head[1]) : 0;
  if (!head) return { round, errors: ["1: no '## Round N' section"] };
  if (round > 3) errors.push(`1: round ${round} — a fourth round is refused (D6)`);
  for (const [h, clause] of REQUIRED) if (!HEADING(h).test(sec)) errors.push(`${clause}: no '### ${h}' heading — the gate reads the template's headings only`);

  const levelOf = (s) => { const m = /^\W*(critical|high|medium|low)\b/i.exec(s); return m ? m[1].toLowerCase() : null; };
  const risks = rows(block(sec, "Risks")).map(([r, what, source, , level]) => ({ r, what, source: source ?? "", level: levelOf(level ?? "") }));
  const approach = rows(block(sec, "Approach per risk")).map(([r, technique, oracle, layer, lane, effort]) => ({ r, technique: technique ?? "", oracle: oracle ?? "", lane: lane ?? "", effort: effort ?? "" }));
  const artifacts = new Map(rows(block(sec, "Artifacts")).map(([name, decision]) => [name, decision ?? ""]));
  const outOfScope = block(sec, "Out of scope");
  const cited = risks.map((x) => x.source).join("\n") + "\n" + outOfScope;

  for (const ac of bundle.acs ?? []) if (!new RegExp(`\\b${ac.id}\\b`).test(cited)) errors.push(`2: ${ac.id} maps to no risk and is not out of scope`);
  // A hotspot is `owner/repo:path:line`; SKILL.md and the template cite it as `path:line`, so either form counts.
  for (const p of (bundle.change?.prs ?? []).filter((x) => !x.context_only && !x.gap && !isAbandoned(x)))
    for (const h of p.hotspots ?? []) {
      const short = String(h.source).replace(/^[^:]*:/, "");
      if (!cited.includes(h.source) && !cited.includes(short)) errors.push(`3: hotspot ${h.source} maps to no risk and is not out of scope`);
    }

  if (HEADING("Risks").test(sec) && !risks.length) errors.push("4: the Risks table has no data rows");
  for (const x of risks) if (x.level === null) errors.push(`4: ${x.r} Level is not Critical/High/Medium/Low`);
  const registered = new Set(risks.map((x) => x.r));
  for (const x of risks) {
    const a = approach.find((y) => y.r === x.r);
    if (!a) { errors.push(`4: ${x.r} has no approach row`); continue; }
    if (!a.technique || !a.oracle || !a.lane) errors.push(`4: ${x.r} approach row lacks a technique, oracle or lane`);
    if (!/^\W*(low|medium|high)\b/i.test(a.effort)) errors.push(`4: ${x.r} effort "${a.effort}" is not low|medium|high`);
    for (const t of techniqueTokens(a.technique).filter((y) => y.name === "VISUAL")) {
      if (!t.instruments) errors.push(`4: ${x.r} technique VISUAL names no instrument — VISUAL:<${INSTRUMENTS.join("|")}>, several comma-separated: VISUAL:DESIGN,PIXEL (floors.md §VISUAL)`);
      else if (t.stray) errors.push(`4: ${x.r} technique VISUAL:${t.instruments.join(",")} is followed by ${t.stray} without a comma — several instruments are one comma-separated token: VISUAL:DESIGN,PIXEL`);
      else for (const i of t.instruments.filter((y) => !INSTRUMENTS.includes(y))) errors.push(`4: ${x.r} technique VISUAL names "${i}", not an instrument — ${INSTRUMENTS.join(", ")}; several are comma-separated: VISUAL:DESIGN,PIXEL`);
    }
    // USER is the vs. USER axis: only vc-test:ui-ux-expert loads qa-design and its personas, so another agent in the cell
    // would run the task as a functional check with no persona — the gap this instrument exists to close.
    if (instrumentsOf(a.technique).includes("USER") && !NOT_IN_INSTALL.test(a.lane) && !/\bui-ux-expert\b/.test(a.lane))
      errors.push(`4: ${x.r} takes VISUAL:USER but its lane cell names no ui-ux-expert — the vs. USER axis and its personas run only there (visual-axis.md §2a)`);
  }
  for (const a of approach) if (!registered.has(a.r)) errors.push(`4: approach row ${a.r} names no registered risk`);
  for (const a of approach) if (/\{HYPOTHESIS\}/.test(a.oracle) && !/\b(EXPLORE|MODEL)\b/.test(a.technique)) errors.push(`5: ${a.r} decides on a {HYPOTHESIS} oracle`);

  const firedLine = (/^Floors fired:([^\n]*)/m.exec(sec)?.[1] ?? "").split(/not fired:/i)[0];
  const fired = floors.floors.filter((f) => f.fired).map((f) => f.id);
  const running = (name) => /^RUN\b/i.test((artifacts.get(name) ?? "").trim());
  const isModel = (r) => /\bMODEL\b/.test(approach.find((a) => a.r === r)?.technique ?? "");
  const isSec = (r) => /\bSEC\b/.test(approach.find((a) => a.r === r)?.technique ?? "");
  const names = (x, id) => new RegExp(`\\bfloor:${id}\\b`).test(x.source);
  // vc-test (a change map is given) runs no regression (vc-test spec U7, §5.3): F5 then asks for the cases at risk and
  // the follow-up in Out of scope (6h), not for the regression row.
  const vcTest = changeMap !== null;
  const requiredFor = (id) => (vcTest && id === "F5" ? [] : ARTIFACTS_FOR[id] ?? []);
  // §5.2, only with capabilities: a row this install cannot run may read `SKIP — not available in this install: <cap>`
  // when Out of scope names it; a skipped floor is named on the Floors line's `skipped:` part and in Out of scope.
  const unavailable = new Map(capabilities ? Object.entries(ARTIFACT_NEEDS).map(([a, need]) => [a, need(capabilities)]).filter(([, cap]) => cap) : []);
  const skippedFor = (name) => unavailable.has(name) && /^SKIP\s*—\s*not available in this install/i.test((artifacts.get(name) ?? "").trim());
  const unnamed = new Set(); // a row reported once, whichever clause (6 or 6b) reached it first
  const satisfied = (id, name) => {
    if (running(name)) return true;
    if (!skippedFor(name)) return false;
    if (!new RegExp(escapeRe(name), "i").test(outOfScope) && !unnamed.has(name)) {
      unnamed.add(name);
      errors.push(`6s: ${id} needs '${name}', which is SKIP — not available in this install (${unavailable.get(name)}), but Out of scope does not name it`);
    }
    return true;
  };
  for (const id of fired) {
    if (!new RegExp(`\\b${id}\\b`).test(firedLine)) errors.push(`6: ${id} fired but is not on the 'Floors fired:' line`);
    for (const name of requiredFor(id)) if (!satisfied(id, name)) errors.push(`6: ${id} fired but '${name}' is not RUN (SKIP, N/A, missing or other)`);
    if (MODEL_RISK_FOR[id] && !risks.some((x) => names(x, id) && isModel(x.r)))
      errors.push(`6: ${id} fired but no risk carries floor:${id} in its Source with technique MODEL (${MODEL_RISK_FOR[id]} risk, M10)`);
    if (id === "F14" && !risks.some((x) => names(x, id) && isSec(x.r)))
      errors.push("6: F14 fired but no risk carries floor:F14 in its Source with technique SEC (security-abuse-cases.md)");
    if (id === "F15" && !risks.some((x) => names(x, id) && instrumentsOf(approach.find((a) => a.r === x.r)?.technique ?? "").includes("USER")))
      errors.push("6: F15 fired but no risk carries floor:F15 in its Source with technique VISUAL:USER — one user task done as its persona (visual-axis.md §2a)");
  }
  const skippedLine = /^Floors fired:[^\n]*?\bskipped:([^\n]*)/m.exec(sec)?.[1] ?? "";
  for (const f of floors.floors.filter((x) => x.skipped)) {
    if (!new RegExp(`\\b${f.id}\\b[^·]*${escapeRe(f.skipped)}`).test(skippedLine)) errors.push(`6s: ${f.id} is skipped (${f.skipped}) but not on the 'Floors fired:' line's skipped part`);
    if (!new RegExp(`\\b${f.id}\\b`).test(outOfScope)) errors.push(`6s: ${f.id} is skipped but Out of scope does not name it`);
  }
  // F8 on an EXISTING ui-kit surface needs a PIXEL risk (a design-system change moves components the ticket never
  // names); a purely added surface has no base, so floors.mjs lists the requirement only for the former. With
  // capabilities, an install that cannot run PIXEL keeps the risk, its Lane reads `SKIP — not available in this
  // install: <cap>`, and Out of scope names PIXEL — 6s, as for an unavailable Artifacts row.
  const pixelRows = approach.filter((a) => instrumentsOf(a.technique).includes("PIXEL"));
  const pixelCap = capabilities ? ARTIFACT_NEEDS.PIXEL(capabilities) : null;
  for (const a of pixelRows.filter((y) => NOT_IN_INSTALL.test(y.lane))) {
    if (!pixelCap) errors.push(`6s: ${a.r} PIXEL is SKIP — not available in this install, but ${!capabilities ? "no --capabilities was given" : !capabilities.pixel ? "capabilities.json has no `pixel` (the install was not probed for it)" : "this install can run PIXEL"}`);
    else if (!/\bPIXEL\b/.test(outOfScope)) errors.push(`6s: ${a.r} PIXEL is SKIP — not available in this install (${pixelCap}), but Out of scope does not name PIXEL`);
  }
  if (floors.floors.some((f) => f.id === "F8" && f.requires.includes(PIXEL_REQUIREMENT)) && !pixelRows.length)
    errors.push("6: F8 fired on an existing ui-kit surface but no risk has a VISUAL technique naming PIXEL — a design-system change moves components the ticket never names");
  const high = risks.filter((x) => x.level === "high" || x.level === "critical");
  if (high.length && !satisfied("6b", "Exploratory")) errors.push(`6b: ${high.map((x) => x.r).join(", ")} High/Critical ⇒ Exploratory runs (F1)`);
  for (const x of high) { const a = approach.find((y) => y.r === x.r); if (a && /\{HYPOTHESIS\}/.test(a.oracle) && !isModel(x.r)) errors.push(`6c: ${x.r} High/Critical on {HYPOTHESIS} needs MODEL (M1)`); }
  if (fired.includes("F6") && !/Deployed:\s*NO\b/.test(sec)) errors.push("6d: F6 fired but the header does not say 'Deployed: NO'");
  // 6n: a PR the operator excluded from the stand (bundle deploy.excluded[], ticket-context `deploy --exclude`) is no
  // blocker, so the strategy says it instead: one Out of scope line naming the PR and "not deployed on purpose".
  for (const e of bundle.deploy?.excluded ?? []) {
    if (!outOfScope.split("\n").some((l) => l.toLowerCase().includes(String(e.pr).toLowerCase()) && /not deployed on purpose/i.test(l)))
      errors.push(`6n: ${e.pr} is excluded from the stand on purpose (${String(e.reason).slice(0, 60)}) but no Out of scope line says '${e.pr} — not deployed on purpose — <reason>'`);
  }
  const modelRisks = risks.filter((x) => isModel(x.r)).map((x) => x.r);
  // Under vc-test the scenarios, not a model file, carry a MODEL risk (B18): 6e's "RUN" half becomes clause 13.
  if (!vcTest && modelRisks.length && !running("Test model")) errors.push(`6e: ${modelRisks.join(", ")} technique MODEL ⇒ Test model is RUN (M9)`);
  if (!modelRisks.length && running("Test model")) errors.push("6e: Test model is RUN but no risk has technique MODEL — SKIP — no MODEL risk (M9)");
  // 6g: F12 reads a file the caller passes, so the header names it and the gate must be given the same one — otherwise
  // leaving --change-map off the gate would turn F12 off unseen.
  const cm = /^Change map:[ \t]*(.*)$/m.exec(sec)?.[1].trim() ?? "";
  const named = cm && !/^none\b/i.test(cm) ? cm : null;
  if (named && !changeMapPath) errors.push(`6g: the header names change map ${named} but the gate was not given it (--change-map)`);
  else if (!named && changeMapPath) errors.push(`6g: the gate was given --change-map ${changeMapPath} but no 'Change map:' line names it`);
  else if (named && resolve(named) !== resolve(changeMapPath)) errors.push(`6g: the header names change map ${named}, the gate was given ${changeMapPath}`);
  if (vcTest && running("Coverage triage + regression")) errors.push("6h: 'Coverage triage + regression' is RUN, but regression is not run by vc-test (U7) — SKIP it and list the cases at risk in Out of scope");
  if (vcTest && fired.includes("F5") && !/\/qa-regression\b/.test(outOfScope)) errors.push("6h: F5 fired under vc-test (U7) — Out of scope lists the cases at risk, their residual risk and the follow-up `/qa-regression <suites>`");
  // The list itself, not just the command: every suite the bundle puts at risk is named in Out of scope (stale ones too —
  // they are at risk, they only never run). F5 fired on doubt has no list; Out of scope then names the failed lookup.
  if (vcTest && fired.includes("F5"))
    for (const s of new Set((bundle.known?.cases_at_risk ?? []).map((c) => c?.suite).filter(Boolean).map(String)))
      if (!new RegExp(`(?<!\\w)${s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\w)`).test(outOfScope)) errors.push(`6h: suite ${s} is at risk (known.cases_at_risk) but Out of scope does not name it`);
  for (const x of risks) {
    const own = [...Object.keys(MODEL_RISK_FOR), "F13"].filter((id) => names(x, id));
    if (own.length > 1) errors.push(`6f: ${x.r} carries ${own.map((id) => `floor:${id}`).join(" and ")} — one floor, one risk (M10)`);
  }

  // An API, script or `none` lane takes no slot; every other lane does (agents.md §Parallel Execution).
  const lanes = new Set(approach.map((a) => a.lane.split("·")[0].trim()).filter((l) => l && !NON_BROWSER_LANE.test(l)));
  if (lanes.size > 3 && !/^Lanes sequenced:/m.test(sec)) errors.push(`8: ${lanes.size} browser lanes and no 'Lanes sequenced:' line`);
  // 11 (U57, U58), every strategy: a project risk is about the project — the stand, the data, the tooling. Product
  // behaviour is a product risk with its own row and check (11a), and an AC/doc value is never lowered to "record what
  // was seen" (11b). An item starts the line or follows a `·` or a sentence end, so "P95 2s" inside an item is no item.
  const projectLine = /^Project risks:(.*)$/m.exec(sec)?.[1] ?? "";
  const projectItems = projectLine.split(/(?:·|(?<=[.;]))\s*(?=P-?\d+\b)/).map((t) => t.trim()).filter((t) => /^P-?\d+\b/.test(t));
  const projectIds = new Set(projectItems.map((t) => /^P-?\d+/.exec(t)[0].replace("-", ""))); // clause 15c reads the same items
  for (const item of projectItems) {
    const id = /^P-?\d+/.exec(item)[0];
    const anchor = productAnchor(item) ?? SUSPICION_ID.exec(item)?.[0] ?? HELD_STATE.exec(item)?.[0];
    if (anchor) errors.push(`11a: ${id} describes product behaviour (${anchor}) — a product risk with its own check, not a project risk (U58)`);
    const ref = RISK_REF.exec(item)?.[0];
    if (ref && WEAKENING.test(item)) errors.push(`11b: ${id} lowers how ${ref} is decided — the AC/doc value stays the oracle (U57)`);
  }
  // 12 (U59): only vc-test has a change map. Covered = a SCALE risk cites the hotspot's id or path:line, or Out of scope
  // names it on a "single instance" line.
  if (vcTest) {
    const scaleText = risks.filter((x) => /\bSCALE\b/.test(approach.find((a) => a.r === x.r)?.technique ?? "")).map((x) => `${x.what} ${x.source}`).join("\n");
    const singleInstance = outOfScope.split("\n").filter((l) => /single[- ]instance/i.test(l)).join("\n");
    const cites = (text, id, at) => new RegExp(`(?<![\\w-])${escapeRe(id)}(?![\\w-])`).test(text) || (at !== "" && text.includes(at));
    const uncovered = (changeMap?.hotspots ?? []).filter((h) => STATE_HOTSPOT.test(String(h.risk ?? ""))).filter((h) => {
      const at = String(h.source ?? "").replace(/^[^:]*:/, "");
      return !(cites(scaleText, String(h.id), at) || cites(singleInstance, String(h.id), at));
    });
    if (uncovered.length) errors.push(`12: ${uncovered.map((h) => h.id).join(", ")} hold state but no SCALE risk cites them (U59)`);
  }
  // 13 (B18, U62): only vc-test lists scenarios. Each cites a registered risk in its Why-likely cell (the writer adds the
  // R-n after the risks exist), its Class is one of U60's six, and every MODEL risk is cited by at least one scenario.
  if (vcTest) {
    if (!HEADING("Scenarios").test(sec)) errors.push("13: no Scenarios table — a vc-test strategy is the scenario list (U62)");
    const scenarios = rows(block(sec, "Scenarios")).map(([s, cls, , , why]) => ({ s: s ?? "", cls: cls ?? "", why: why ?? "" })).filter((x) => x.s);
    const citedBy = new Set();
    for (const x of scenarios) {
      const refs = [...x.why.matchAll(new RegExp(RISK_REF.source, "g"))].map((m) => m[0].replace("-", ""));
      refs.forEach((r) => citedBy.add(r));
      if (!refs.length) errors.push(`13: ${x.s} cites no risk`);
      for (const r of refs) if (!registered.has(r)) errors.push(`13: ${x.s} cites ${r}, which is not a registered risk`);
      const c = Number(/^\W*(\d+)\b/.exec(x.cls)?.[1]);
      if (!(c >= 1 && c <= 6)) errors.push(`13: ${x.s} Class "${x.cls}" is not 1–6`);
    }
    for (const r of modelRisks) if (!citedBy.has(r)) errors.push(`13: ${r} (MODEL) has no scenario`);
  }
  // 14 (P2-2, rounds.md §Round N in vc-test): a vc-test round ≥ 2 — a change map, or the vc-test-only Scenarios table —
  // re-runs the ticket's prior bugs. `rounds.mjs append` writes a `### Prior bugs` table; each PB row names a risk of the
  // round whose Level is not below the bug's Severity. In any round, no `TBD — strategy agent` line append left remains.
  if (round >= 2 && (vcTest || HEADING("Scenarios").test(sec))) {
    if (!HEADING("Prior bugs").test(sec)) errors.push("14: round ≥ 2 has no '### Prior bugs' table — `rounds.mjs append` writes it");
    const RANK = ["low", "medium", "high", "critical"];
    for (const [pb, , severity, , , r] of rows(block(sec, "Prior bugs")).filter((c) => /^PB-\d+$/.test(c[0] ?? ""))) {
      const want = levelOf(severity ?? "");
      const id = (RISK_REF.exec(r ?? "")?.[0] ?? "").replace("-", "");
      const risk = risks.find((x) => x.r === id);
      if (!want) errors.push(`14: ${pb} Severity "${severity ?? ""}" is not Critical/High/Medium`);
      if (!risk) errors.push(`14: ${pb} names no risk of the round ("${r ?? ""}")`);
      else if (want && risk.level && RANK.indexOf(risk.level) < RANK.indexOf(want)) errors.push(`14: ${pb} is ${severity}, but ${risk.r}'s Level is ${risk.level} — a prior bug's risk is never below its severity`);
    }
  }
  // 16 (vc-test): a `### Shared fixtures` table, when there is one, is something plan-run.mjs can place — each F-n once,
  // provided by `seeder <name>`, `live-discover` or `create once`, used by ids this round has (S-n, PB-n, ac-checks), no
  // two rows for the same state. Whether two scenarios need one state that no F-n covers is judgment: the verifier's.
  if (vcTest && HEADING("Shared fixtures").test(sec)) {
    const have = new Set([...rows(block(sec, "Scenarios")).map((c) => c[0]), ...rows(block(sec, "Prior bugs")).map((c) => c[0]), "ac-checks"].filter(Boolean));
    const seen = new Map();
    for (const f of fixturesOf(sec)) {
      const state = f.state.trim().toLowerCase().replace(/\s+/g, " ");
      if (seen.has(f.f)) errors.push(`16: ${f.f} is listed twice`);
      else if ([...seen.values()].includes(state) && state) errors.push(`16: ${f.f} states the same data state as another row — one fixture per state`);
      seen.set(f.f, state);
      if (!/^(?:seeder\s+\S|live-discover\b|create once\b)/i.test(f.provided.trim())) errors.push(`16: ${f.f} Provided by "${f.provided}" is not 'seeder <name>', 'live-discover' or 'create once'`);
      if (!f.users.length) errors.push(`16: ${f.f} Used by names no S-n, PB-n or ac-checks`);
      for (const u of f.users) if (!have.has(u)) errors.push(`16: ${f.f} names ${u}, which is no scenario, prior bug or ac-checks of this round`);
    }
  }
  // 15, every strategy: the account each risk is checked as — the LAST `·` segment of the lane cell (floors.md §15,
  // accountOf). A `none · ac-checks` row is not exempt: the AC run calls as the account (accountExempt).
  for (const a of approach) {
    if (accountExempt(a.lane)) continue;
    const acc = accountOf(a.lane);
    if (!acc) { errors.push(`15a: ${a.r} lane cell has no account — add '· <KEY | guest | deny:<permission> <KEY|P-n> | P-n>' (floors.md §15)`); continue; }
    const accs = acc.split("+").map((p) => p.trim()); // several actors on one risk: ORG_USER + ORG_ADMIN
    const bad = accs.find((p) => !ACCOUNT.test(p));
    if (bad !== undefined) { errors.push(`15a: ${a.r} account "${bad}" is not KEY, guest, spec, deny:<permission> <KEY|P-n> or P-n (several joined by +)`); continue; }
    for (const p of accs.map((x) => /\bP-?\d+$/.exec(x)?.[0].replace("-", "")).filter(Boolean))
      if (!projectIds.has(p)) errors.push(`15c: ${a.r} account names ${p}, which is not on the 'Project risks:' line`);
  }
  // 15b: F13 fired on its own signal ⇒ a floor:F13 `deny:` risk. Fired only on doubt (part of the diff unread) no permission
  // is known, so Out of scope naming F13 and what was unread answers it instead of an invented deny risk.
  const f13 = floors.floors.find((f) => f.id === "F13");
  const accountsOf = (r) => accountOf(approach.find((a) => a.r === r)?.lane ?? "").split("+").map((p) => p.trim());
  const denyRisk = risks.some((x) => names(x, "F13") && accountsOf(x.r).some((p) => p.startsWith("deny:")));
  // The Out-of-scope answer is one line naming F13 AND what was not read — a bare "F13 — n/a" records nothing.
  const doubtAnswered = /^doubt:/.test(f13?.signal ?? "") && outOfScope.split("\n").some((l) => /\bF13\b/.test(l) && /unread|not read|truncat|over[- ]?cap|withheld|diff/i.test(l));
  if (f13?.fired && !denyRisk && !doubtAnswered)
    errors.push(`15b: F13 fired (${f13.signal.slice(0, 60)}) but no risk carries floor:F13 with a deny:<permission> account${/^doubt:/.test(f13.signal) ? " — or one Out-of-scope line naming F13 and the unread diff" : ""}`);
  const tbd = sec.split("\n").filter((l) => l.includes("TBD — strategy agent"));
  if (tbd.length) errors.push(`14: ${tbd.length} line(s) still read 'TBD — strategy agent' (first: ${tbd[0].trim().slice(0, 80)})`);
  const lines = sec.trimEnd().split("\n").length;
  if (lines > CAP) errors.push(`10: round section is ${lines} lines (cap ${CAP})`);
  return { round, errors };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? null : process.argv[i + 1]; };
  if (!arg("strategy") || !arg("bundle")) { console.error("usage: check-strategy.mjs --strategy <md> --bundle <json> [--change-map <json>] [--capabilities <json>]"); process.exit(1); }
  let md;
  try { md = readFileSync(arg("strategy"), "utf8"); } catch (e) { console.error(`check-strategy.mjs: cannot read ${arg("strategy")} (${e.code ?? e.message})`); process.exit(2); }
  const bundle = readJsonOrExit(arg("bundle"), "check-strategy.mjs");
  const changeMapPath = arg("change-map") || null;
  const changeMap = changeMapPath ? (readJsonOrExit(changeMapPath, "check-strategy.mjs") ?? {}) : null; // a `null` file is a map in doubt
  const capabilities = arg("capabilities") ? readCapabilitiesOrExit(arg("capabilities"), "check-strategy.mjs") : null;
  const res = checkStrategy(md, bundle, { domainMapText: domainMapTextOf(bundle), p01Names: p01NamesOf(), changeMap, changeMapPath, capabilities });
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.errors.length ? 1 : 0);
}
