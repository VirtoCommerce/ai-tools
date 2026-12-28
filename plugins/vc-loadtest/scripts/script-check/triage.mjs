// scripts/script-check/triage.mjs — follow / finding / noise, by rule (spec §4.1a; D-017, D-019, D-025). PURE.
//
// The script follows what the application does WHEN IT WORKS CORRECTLY. Every difference the comparison found
// (diff.mjs, once per walk) and every misbehaviour the detectors see in the two walks of a group (walk.mjs) is put
// into one bin; nobody is asked:
//   follow   a change of a working application, seen in BOTH walks, every call of its user action answered without
//            an error (E1–E5), the action's business effect observed (not S3), and no detector on its operation —
//            changed on the sprint branch (fix.mjs) when it fits the script's mechanics, else journaled `applied:
//            false` with the reason (a call site in pages/, D-019)
//   finding  an error or a suspicious, wrong or illogical behaviour (detectors below), or a difference that missed
//            the bar — the script keeps its current form there; a finding that stops a user action blocks the full run
//   noise    images, fonts, statics, third-party hosts, CORS preflight — counted (walk.mjs), never judged
//
// Detectors (limits: DEFAULT_FINDING_LIMITS, overridden by model.json `script.findings`, a person's change):
//   E1 a first-party call answers outside 2xx/304        E2 a non-empty GraphQL `errors`, or the whole `data` null
//   E3 a cart/checkout answer carries validationErrors / errorCode (not the empty-cart state, O2)
//   E4 a network failure: no answer WITH a network failure text
//   E5 a console error the walk recorded in the action, tied to one of its calls (its URL, or the operation named)
//   S1 one action sends one operation with identical variables more than once           S2 a call storm vs the script
//   S3 the action's business effect is absent           S4 a mutation uses a platform id (GUID) the journey never received
//   S5 two answers disagree (itemsQuantity ≠ Σ line quantities — KB-38EBF91E; mini-cart ≠ cart in one action)
//   S6 the frontend's document fails the stand's schema or uses a @deprecated field
//   S7 the user's token goes to another host, or a mutation goes without authorization after sign-in
//   S8 a performed journey step sends no call            S9 a difference seen in one walk and not the other
//   F1 a call of an operation with variants matches no declared form (harness Rule 5, D-078; forms.mjs) — a new
//      variant or a value the declaration is too strict for: never merged into an existing series; it carries the
//      proposal (forms.mjs proposeVariant: the form that sets it apart) the agent names and wires as a critical change
//   H1 a constant variables() writes where the page sends another value (coverage.mjs) — followed, wiring: taken
//      from the earlier answer it equals, or decided with a reason
//   F2 a call matches two declared variants (one variant too many, or a form too loose); a declaration the plugin
//      cannot read is F2 too
// Observations (D-027, D-028) — reported with their context, never stop anything, never bar "follow":
//   O1 a requested root null with no `errors` (GraphQL's "no such object": an unconfigured menu, no cart yet)
//   O2 a cart-level validation error in `emptyCartCodes` on a cart the same answer shows with no lines (the
//      empty cart's state; a failed add-to-cart is S3)
//   O3 a call the page cancelled: no answer, no failure text or the browser's own abort text
// S4 and S7's "mutation without authorization" judge the user's session only: from sign-in to the start of the
// sign-out step; later calls are teardown (S7's foreign-host check still applies).
// A difference is followed only when no finding sits on its operation or its step's calls — but S1/S2 (how often) never
// hold a change of what the operation sends (COUNT_ONLY, CONTENT_KINDS).
// A finding stops the user action (and the cycle, before the full run) when it is E1–E5 on a call the action needs
// (not in `optionalOps`), or S3, S4, S5, S7, S8. A finding listed in model.json `script.accepted` (a person's) is
// followed instead and never stops. Highlighted, not a finding: a followed operation whose selection set grew by more
// than half (heavier), a call over `slowFactor`× its line's p95 and over `slowMinMs` in the one-user walk.

import { hardcodedMessage } from "./coverage.mjs";

export const DEFAULT_FINDING_LIMITS = Object.freeze({
  stormFactor: 2,
  stormMin: 2,
  heavierPct: 50,
  slowFactor: 3,
  slowMinMs: 2000,
  // Calls a user action does not need: an error there is a finding that does not stop the journey (§4.1a).
  optionalOps: ["GetProductRecommendations", "GetCustomerReviews", "CanLeaveFeedback", "GetRecentlyBrowsed", "GetSavedForLater", "GetPushMessages", "PushHistoricalEvent", "GetSearchHistory", "SaveSearchQuery", "WhiteLabelingSettings"],
  // Cart-level validation codes that describe an EMPTY cart (O2, D-028) — walk 2026-12-08, vcptcore-loadtest.
  emptyCartCodes: ["ALL_LINE_ITEMS_UNSELECTED"],
  // Variable keys whose ids come from configuration, not from an earlier answer (S4 skips them).
  correlationIgnore: ["storeId", "catalogId", "cultureName", "currencyCode", "currency", "language"],
});

export const STOPPING = Object.freeze(["S3", "S4", "S5", "S7", "S8"]);
const baseOf = (op) => String(op || "").replace(/_.*$/, "");
export const ERRORS = Object.freeze(["E1", "E2", "E3", "E4", "E5"]);
export const OBSERVATIONS = Object.freeze(["O1", "O2", "O3"]);
// How OFTEN the storefront calls an operation (S1 a repeat, S2 a storm) says nothing about WHAT it sends: those two
// never hold a change of the operation's document, variables or name (0.5.3 — the stale-script drill's M1 and M3:
// GetMenu's 12 calls per walk kept its changed document from being followed, GetShortCart's repeat in Group4 kept its
// dropped variable in every group). They still hold a change of the calls themselves (added, removed).
export const COUNT_ONLY = Object.freeze(["S1", "S2"]);
export const CONTENT_KINDS = Object.freeze(["selection-set-changed", "variables-changed", "renamed"]);
const CART_OP = /cart|checkout|order|shipment|payment|lineitem|item/i;
const PLATFORM_ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;

/** The limits in force: the plugin's defaults, then model.json script.findings. */
export function findingLimits(model) {
  const o = (model && model.script && model.script.findings) || {};
  return { ...DEFAULT_FINDING_LIMITS, ...o };
}

/** Effects by step kind (§4.1a); model.json `script.effects[<step>]` = { op, nonEmpty | has | grows } overrides. */
export const STEP_EFFECTS = Object.freeze([
  { when: /search|category page/i, kind: "items", what: "returns items" },
  { when: /product page/i, kind: "price", what: "returns the product with a price" },
  { when: /add to cart/i, kind: "cart-grows", what: "grows the cart" },
  { when: /place order|create order/i, kind: "order-number", what: "returns an order number" },
]);

// ── helpers over parsed answers (in memory only) ──

function deepFind(v, pred, out = [], depth = 0) {
  if (depth > 12 || v === null || v === undefined) return out;
  if (Array.isArray(v)) { for (const x of v) deepFind(x, pred, out, depth + 1); return out; }
  if (typeof v !== "object") return out;
  if (pred(v)) out.push(v);
  for (const x of Object.values(v)) deepFind(x, pred, out, depth + 1);
  return out;
}
const hasItems = (data) => deepFind(data, (o) => (Array.isArray(o.items) && o.items.length > 0) || (typeof o.totalCount === "number" && o.totalCount > 0)).length > 0;
const hasPrice = (data) => deepFind(data, (o) => ("price" in o && o.price !== null) || (Array.isArray(o.prices) && o.prices.length > 0)).length > 0;
const orderNumber = (data) => deepFind(data, (o) => typeof o.number === "string" && o.number.length > 0).length > 0;
/** A cart size in one answer: itemsQuantity, else the line count; null when the answer holds no cart. */
function cartSize(data) {
  const carts = deepFind(data, (o) => typeof o.itemsQuantity === "number" || Array.isArray(o.lineItems));
  if (!carts.length) return null;
  return Math.max(...carts.map((c) => (typeof c.itemsQuantity === "number" ? c.itemsQuantity : c.lineItems.length)));
}

function effectOf(step, calls, before, model) {
  const ov = model && model.script && model.script.effects && model.script.effects[step];
  if (ov) {
    const own = calls.filter((c) => c.graphql && (!ov.op || c.operationName === ov.op) && c.data);
    if (ov.nonEmpty) return { ok: own.some((c) => deepFind(c.data, (o) => Array.isArray(o[ov.nonEmpty]) && o[ov.nonEmpty].length > 0).length), what: `${ov.op || "a call"} returns a non-empty ${ov.nonEmpty} (model.json)` };
    if (ov.has) return { ok: own.some((c) => deepFind(c.data, (o) => ov.has in o && o[ov.has] !== null).length), what: `${ov.op || "a call"} returns ${ov.has} (model.json)` };
    if (ov.grows) return { ok: own.some((c) => deepFind(c.data, (o) => typeof o[ov.grows] === "number" && o[ov.grows] > (before[ov.grows] ?? 0)).length), what: `${ov.grows} grows (model.json)` };
  }
  const rule = STEP_EFFECTS.find((r) => r.when.test(step));
  if (!rule) return null;
  const data = calls.filter((c) => c.graphql && c.data).map((c) => c.data);
  if (rule.kind === "items") return { ok: data.some(hasItems), what: rule.what };
  if (rule.kind === "price") return { ok: calls.some((c) => /product/i.test(c.operationName || "") && c.data && hasPrice(c.data)), what: rule.what };
  if (rule.kind === "order-number") return { ok: calls.some((c) => c.opType === "mutation" && /order/i.test(c.operationName || "") && c.data && orderNumber(c.data)), what: rule.what };
  if (rule.kind === "cart-grows") {
    const sizes = data.map(cartSize).filter((n) => n !== null);
    return { ok: sizes.length > 0 && Math.max(...sizes) > (before.cart ?? 0), what: rule.what };
  }
  return null;
}

/** S5 inside one answer, and between the mini-cart and the cart in one action. */
function contradictions(calls) {
  const out = [];
  for (const c of calls) {
    if (!c.data) continue;
    for (const cart of deepFind(c.data, (o) => typeof o.itemsQuantity === "number" && Array.isArray(o.lineItems) && o.lineItems.every((l) => l && typeof l.quantity === "number"))) {
      const sum = cart.lineItems.reduce((a, l) => a + l.quantity, 0);
      if (cart.lineItems.length && sum !== cart.itemsQuantity) out.push({ call: c, message: `${c.operationName}: itemsQuantity ${cart.itemsQuantity} but the lines add up to ${sum}` });
    }
  }
  const last = (re) => [...calls].reverse().find((c) => re.test(c.operationName || "") && c.data && cartSize(c.data) !== null);
  const mini = last(/ShortCart/i);
  const full = last(/FullCart/i);
  if (mini && full && cartSize(mini.data) !== cartSize(full.data)) out.push({ call: full, message: `the mini-cart says ${cartSize(mini.data)} item(s), the cart ${cartSize(full.data)}` });
  return out;
}

const isFirstParty = (c, hosts) => hosts.has(c.host);

/**
 * The detectors over ONE walk. Returns findings { detector, group, walk, step, op, message, evidence: [call ids] }.
 * `stepsOf(walk)` gives the step instances; `before.cart` tracks the cart across steps for S3.
 */
export function detectWalk(walk, { model, limits, firstPartyHosts, scriptCounts = {}, orderFound = null }) {
  const hosts = new Set(firstPartyHosts.map((h) => String(h).toLowerCase()));
  const emptyCodes = new Set(limits.emptyCartCodes || []);
  const ignore = new Set(limits.correlationIgnore || []);
  const out = [];
  const add = (detector, step, call, message, extra = {}) => out.push({ detector, group: walk.group, walk: walk.walk, step, op: (call && call.operationName) || null, message, evidence: call ? [call.id] : [], ...extra });
  const stepName = (i) => (walk.steps[i] ? walk.steps[i].step : walk.steps.length ? walk.steps[0].step : "(no step marks)");
  const byStep = new Map();
  for (const c of walk.calls) {
    const i = Math.max(0, c.stepIndex);
    if (!byStep.has(i)) byStep.set(i, []);
    byStep.get(i).push(c);
  }
  const seenIds = new Set();
  let signedIn = false;
  const before = { cart: 0 };
  const signOutAt = walk.steps.findIndex((s) => /sign-?out|log ?out/i.test(s.step));
  for (let i = 0; i < Math.max(walk.steps.length, 1); i++) {
    const step = stepName(i);
    const mark = walk.steps[i] || {};
    const calls = byStep.get(i) || [];
    if (/sign-in|log ?in/i.test(step) && !mark.missing) signedIn = true;
    // S8: a performed step that sent nothing (a missing page is a followed removal, never S8). Not when the previous
    // performed step already sent this step's calls: one UI action did both (Enter in the search box opens the results).
    if (walk.steps.length && !mark.missing && !calls.some((c) => c.graphql)) {
      const expected = (((model.groups[walk.group] || {}).requestMap || {})[step] || []).filter((op) => !/^(Token|Logout)$/.test(op));
      let prev = i - 1;
      while (prev >= 0 && walk.steps[prev] && walk.steps[prev].missing) prev--;
      const prevOps = new Set((byStep.get(prev) || []).filter((c) => c.graphql).map((c) => baseOf(c.operationName)));
      // …nor when the NEXT performed step sent them: a mark set a moment before the page's first call (init and home
      // are one page load; the call left after the home mark) — the same action, not a step that sent nothing.
      let next = i + 1;
      while (next < walk.steps.length && walk.steps[next] && walk.steps[next].missing) next++;
      const nextOps = new Set((byStep.get(next) || []).filter((c) => c.graphql).map((c) => baseOf(c.operationName)));
      const merged = (prev >= 0 && expected.some((op) => prevOps.has(baseOf(op)))) || (next < walk.steps.length && expected.some((op) => nextOps.has(baseOf(op))));
      if (expected.length && !merged) add("S8", step, null, `${step}: the step was done in the UI but sent no GraphQL call (the script sends ${expected.length})`);
    }
    const inSession = signOutAt < 0 || i < signOutAt;
    for (const c of calls) {
      if (!isFirstParty(c, hosts)) {
        if (c.hasAuth) add("S7", step, c, `the user's token goes to ${c.host}`);
        continue;
      }
      if (c.cancelled) { add("O3", step, c, `${c.operationName || c.url}: cancelled by the page (no answer)`); continue; }
      if (c.transportError) add("E4", step, c, `${c.operationName || c.url}: ${c.transportError}`);
      else if (c.status !== null && !(c.status >= 200 && c.status < 300) && c.status !== 304) add("E1", step, c, `${c.operationName || c.url} answered ${c.status}`);
      if (c.graphql) {
        if ((c.errors || []).length || c.dataNull) add("E2", step, c, `${c.operationName}: ${(c.errors || []).length ? `GraphQL errors ${[...new Set(c.errors)].join(", ")}` : "data is null"}`);
        else if ((c.nullRoots || []).length) add("O1", step, c, `${c.operationName}: ${c.nullRoots.join(", ")} null, no errors`);
        if (CART_OP.test(c.operationName || "") && ((c.validationErrors || 0) > 0 || (c.errorCodes || []).length)) {
          const empty = c.data ? cartSize(c.data) === 0 : false;
          const state = (c.validations || []).filter((v) => empty && v.objectType === "ShoppingCart" && emptyCodes.has(v.code));
          const real = (c.validations ? c.validations.length : c.validationErrors || 0) - state.length;
          if (state.length) add("O2", step, c, `${c.operationName}: an empty cart answers ${[...new Set(state.map((v) => v.code))].join(", ")}`);
          if (real > 0 || (c.errorCodes || []).length) add("E3", step, c, `${c.operationName}: ${real} validation error(s)${(c.errorCodes || []).length ? ` (${[...new Set(c.errorCodes)].join(", ")})` : ""}`);
        }
        if (c.opType === "mutation" && signedIn && inSession && !c.hasAuth) add("S7", step, c, `${c.operationName}: a mutation without authorization after sign-in`);
        if (c.opType === "mutation" && inSession) {
          // Only platform ids (GUIDs, with or without dashes) correlate: a region or country code ("AK") comes from a
          // dictionary, not from an answer of the journey.
          const missing = (c.idsUsed || []).filter((v) => PLATFORM_ID.test(v) && !seenIds.has(v));
          const keys = Object.keys(c.variables || {});
          if (missing.length && !keys.every((k) => ignore.has(k))) add("S4", step, c, `${c.operationName}: uses ${missing.length} id(s) no earlier answer of the journey carried`);
        }
        for (const v of c.idsAnswered || []) seenIds.add(v);
      }
    }
    // E5: a console error tied to a call of this step (its URL, or its operation named in the text).
    for (const e of (walk.console || []).filter((x) => Math.max(0, x.stepIndex) === i)) {
      const tied = calls.find((c) => (e.url && String(e.url).replace(/\?.*$/, "") === c.url) || (c.operationName && String(e.text || "").includes(c.operationName)));
      if (tied) add("E5", step, tied, `console error on ${tied.operationName || tied.url}: ${String(e.text || "").split("\n")[0].slice(0, 120)}`);
    }
    // S1: the same operation with identical variables more than once in one action.
    const dup = new Map();
    for (const c of calls.filter((x) => x.graphql)) {
      const k = `${c.operationName}|${c.varsHash}`;
      dup.set(k, [...(dup.get(k) || []), c]);
    }
    for (const list of dup.values()) if (list.length > 1) out.push({ detector: "S1", group: walk.group, walk: walk.walk, step, op: list[0].operationName, message: `${list[0].operationName} sent ${list.length}× with identical variables in one action`, evidence: list.map((c) => c.id) });
    // S3: the business effect.
    if (!mark.missing && calls.length) {
      const eff = effectOf(step, calls, before, model);
      if (eff && !eff.ok) add("S3", step, calls.find((c) => c.graphql) || calls[0], `${step}: no call failed, but the action's effect is absent — it ${eff.what} in a working application`);
      if (eff && eff.ok && /place order|create order/i.test(step) && orderFound === false) add("S3", step, calls[0], `${step}: an order number came back, but the platform API does not find that order`);
    }
    for (const x of contradictions(calls)) add("S5", step, x.call, x.message);
    const sizes = calls.filter((c) => c.data).map((c) => cartSize(c.data)).filter((n) => n !== null);
    if (sizes.length) before.cart = sizes[sizes.length - 1];
  }
  // S2: a call storm against the script, per group.
  const counts = {};
  for (const c of walk.calls.filter((x) => x.graphql && isFirstParty(x, hosts))) counts[c.operationName] = (counts[c.operationName] || 0) + 1;
  for (const [op, n] of Object.entries(counts)) {
    const s = scriptCounts[op] || 0;
    if (s > 0 && n > limits.stormFactor * s && n >= s + limits.stormMin) {
      const ev = walk.calls.filter((c) => c.operationName === op);
      out.push({ detector: "S2", group: walk.group, walk: walk.walk, step: stepName(Math.max(0, ev[0].stepIndex)), op, message: `${op}: ${n}× in the walk against ${s}× in the script`, evidence: ev.map((c) => c.id) });
    }
  }
  return out;
}

const keyOf = (f) => `${f.detector}|${f.group}|${f.step}|${f.op || ""}`;
const diffKey = (d) => `${d.group}|${d.kind}|${d.op || (d.ops || []).join(",")}|${d.header || ""}|${(d.added || []).join(",")}|${(d.removed || []).join(",")}`;

/** Does a model.json `script.accepted` entry cover this finding? */
export function acceptedBy(model, f) {
  return ((model && model.script && model.script.accepted) || []).find((a) => a && a.detector === f.detector && (!a.op || a.op === f.op) && (!a.group || a.group === f.group) && (!a.step || a.step === f.step)) || null;
}

/** Is the finding one that stops its user action (and the cycle, §4.1a)? */
export function stopsJourney(f, limits) {
  if (STOPPING.includes(f.detector)) return true;
  if (ERRORS.includes(f.detector)) return !(limits.optionalOps || []).includes(f.op) && !!f.op;
  return false;
}

/** The steps an operation's calls fall in, over both walks. */
function stepsOfOp(walks, op) {
  const out = new Set();
  for (const w of walks) for (const c of w.calls) if (c.operationName === op) out.add(w.steps[Math.max(0, c.stepIndex)]?.step || "(no step marks)");
  return [...out];
}

/**
 * The whole triage of a check.
 * @param {{ model, walks: Record<string, object[]>, diffs: Record<string, object[][]>, scriptCounts?: Record<string, Record<string, number>>,
 *           schemaWalk?: Array<{op, valid, errors, deprecated}>, firstPartyHosts: string[], orderFound?: Record<string, boolean[]>,
 *           baselineP95?: Record<string, number>, scriptSelections?: Record<string, number>, walkSelections?: Record<string, number> }} input
 * @returns {{ entries: object[], stops: boolean, noise: Record<string, number>, independence: Record<string,string> }}
 */
export function triage({ model, walks, diffs, scriptCounts = {}, schemaWalk = [], forms = null, firstPartyHosts, orderFound = {}, baselineP95 = {}, scriptSelections = {}, walkSelections = {}, hardcoded = [] }) {
  const limits = findingLimits(model);
  const entries = [];
  const noise = {};
  const independence = {};
  // 1. the detectors, per walk; one finding per detector/group/step/op, its evidence from every walk that saw it.
  const findings = new Map();
  for (const [group, ws] of Object.entries(walks)) {
    independence[group] = ws.length >= 2 ? (ws[0].account && ws[1].account && ws[0].account !== ws[1].account ? "two accounts" : "context-only (one account configured)") : "one walk only";
    for (const w of ws) {
      for (const [k, n] of Object.entries(w.noise || {})) noise[k] = (noise[k] || 0) + n;
      for (const f of detectWalk(w, { model, limits, firstPartyHosts, scriptCounts: scriptCounts[group] || {}, orderFound: (orderFound[group] || [])[w.walk - 1] ?? null })) {
        const k = keyOf(f);
        const prev = findings.get(k);
        if (prev) { prev.evidence.push(...f.evidence); prev.walks = [...new Set([...prev.walks, f.walk])]; } else findings.set(k, { ...f, walks: [f.walk] });
      }
    }
  }
  for (const d of schemaWalk || []) {
    if (!d.valid) findings.set(`S6|*|*|${d.op}`, { detector: "S6", group: d.group || null, step: null, op: d.op, message: `the frontend's ${d.op} does not validate against the stand's schema: ${(d.errors || []).join("; ")}`, evidence: [], walks: [] });
    else if ((d.deprecated || []).length) findings.set(`S6|*|*|${d.op}`, { detector: "S6", group: d.group || null, step: null, op: d.op, message: `the frontend's ${d.op} uses deprecated ${d.deprecated.join(", ")}`, evidence: [], walks: [] });
  }
  // The variant forms (F1, F2): one finding per group, operation and form, with the walks that saw it.
  for (const [detector, list] of [["F1", (forms && forms.unmatched) || []], ["F2", (forms && forms.ambiguous) || []]]) {
    for (const u of list) {
      const what = `${u.operationName} sent with ${u.filled || "no filled variable"}`;
      const message = detector === "F1"
        ? `${what} matches no variant the harness declares (Rule 5) — a new variant, or a form too strict: a decision, the series stays as it is`
        : `${what} matches ${u.variants.join(" and ")} — two variants the walk cannot tell apart: narrow a form or merge the variants`;
      findings.set(`${detector}|${u.group}|${u.step}|${u.operationName}|${u.filled}`, { detector, group: u.group, step: u.step, op: u.operationName, message, evidence: u.evidence, walks: u.walks, ...(u.proposal ? { proposal: u.proposal } : {}) });
    }
  }
  for (const err of (forms && forms.errors) || []) findings.set(`F2|*|*|${err}`, { detector: "F2", group: null, step: null, op: null, message: `a variant's form cannot be read: ${err}`, evidence: [], walks: [] });
  // 2. the differences: seen in both walks? the bar of §4.1a?
  const byKey = new Map();
  for (const [group, perWalk] of Object.entries(diffs)) {
    perWalk.forEach((list, wi) => {
      for (const d of list || []) {
        if (d.fixability === "note") continue;
        const k = diffKey(d);
        if (!byKey.has(k)) byKey.set(k, { d, walks: new Set() });
        byKey.get(k).walks.add(wi + 1);
      }
    });
    void group;
  }
  const findingList = [...findings.values()];
  for (const { d, walks: seen } of byKey.values()) {
    const groupWalks = walks[d.group] || [];
    const op = d.op || (d.ops || [])[0] || null;
    const steps = op ? stepsOfOp(groupWalks, op) : [];
    const base = { kind: d.kind, group: d.group, step: steps[0] || null, op, message: d.message, walksSeen: [...seen].sort(), fixability: d.fixability, fix: d.fix || null, difference: d };
    if (groupWalks.length >= 2 && seen.size < 2) { entries.push({ ...base, bin: "finding", detector: "S9", message: `${d.message} — seen in walk ${[...seen].join(", ")} only, not reproduced`, stopsJourney: false }); continue; }
    if (groupWalks.length < 2) { entries.push({ ...base, bin: "finding", detector: "S9", message: `${d.message} — only one walk of ${d.group}; a change is followed only when two walks show it`, stopsJourney: false }); continue; }
    // The bar: no error in the action's calls, its effect observed, no detector on the operation.
    const blockers = findingList.filter((f) => !OBSERVATIONS.includes(f.detector) && !(COUNT_ONLY.includes(f.detector) && CONTENT_KINDS.includes(d.kind)) && f.group === d.group && (steps.includes(f.step) && (ERRORS.includes(f.detector) || f.detector === "S3") || (f.op && (f.op === op || f.op === d.from))));
    const unaccepted = blockers.filter((f) => !acceptedBy(model, f));
    if (unaccepted.length) { entries.push({ ...base, bin: "finding", detector: unaccepted[0].detector, message: `not followed: ${d.message} — ${unaccepted.map((f) => `${f.detector} ${f.message}`).join("; ")}`, stopsJourney: false }); continue; }
    entries.push({ ...base, bin: "follow", detector: null, stopsJourney: false });
  }
  // 3. the findings themselves.
  for (const f of findingList) {
    const acc = acceptedBy(model, f);
    if (acc) entries.push({ bin: "follow", detector: f.detector, accepted: true, group: f.group, step: f.step, op: f.op, message: `accepted in model.json (${acc.reason || "by a person"}): ${f.message}`, evidence: f.evidence, walksSeen: f.walks, stopsJourney: false });
    else entries.push({ bin: "finding", detector: f.detector, group: f.group, step: f.step, op: f.op, message: f.message, evidence: f.evidence, walksSeen: f.walks, stopsJourney: stopsJourney(f, limits), ...(f.proposal ? { proposal: f.proposal } : {}) });
  }
  // 3a. H1 (coverage.mjs): a constant of variables() the page sends otherwise — followed: wired from the answer it
  // comes from (harness-rules.md §Values from answers), or decided with the reason it stays.
  for (const h of hardcoded || []) {
    const at = (h.callers || [])[0] || {};
    entries.push({ bin: "follow", detector: "H1", kind: "hardcoded-value", fixability: "wiring", group: at.group || h.groups[0] || null, step: at.step || null, op: h.op, message: hardcodedMessage(h), evidence: h.evidence, walksSeen: h.walks || h.groups, stopsJourney: false });
  }
  // 4. highlights (§4.1a: not findings): heavier followed operations, slow calls.
  const highlights = [];
  for (const e of entries.filter((x) => x.bin === "follow" && x.kind === "selection-set-changed")) {
    const a = scriptSelections[e.op];
    const b = walkSelections[e.op];
    if (a && b && (b - a) / a * 100 > limits.heavierPct) highlights.push({ kind: "heavier", op: e.op, group: e.group, step: e.step, message: `${e.op}: the selection set grew from ${a} to ${b} fields (+${Math.round((b - a) / a * 100)} %)` });
  }
  for (const ws of Object.values(walks)) for (const w of ws) for (const c of w.calls) {
    const p = baselineP95[c.operationName];
    if (p && c.timeMs && c.timeMs > limits.slowFactor * p && c.timeMs > limits.slowMinMs) highlights.push({ kind: "slow", op: c.operationName, group: w.group, step: w.steps[Math.max(0, c.stepIndex)]?.step || null, message: `${c.operationName}: ${Math.round(c.timeMs)} ms in the one-user walk, ${limits.slowFactor}× its line's p95 ${Math.round(p)} ms`, evidence: [c.id] });
  }
  // A stable order, so the same walks always give the same journal.
  const order = { follow: 0, finding: 1 };
  entries.sort((a, b) => order[a.bin] - order[b.bin] || String(a.group).localeCompare(String(b.group)) || String(a.step).localeCompare(String(b.step)) || String(a.op).localeCompare(String(b.op)) || String(a.detector).localeCompare(String(b.detector)) || String(a.kind).localeCompare(String(b.kind)));
  return { entries, stops: entries.some((e) => e.bin === "finding" && e.stopsJourney), noise, independence, highlights, limits };
}
