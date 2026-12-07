/**
 * decide.mjs — intents + context → the verdict a guard prints (spec G26, G17). Pure: no I/O, no clock.
 *
 * Every catalogue row whose `intent` equals an intent's `type` and whose `when` matches is collected. Each match
 * gets its effective mode (modes.mjs); a report-mode match becomes would-deny / would-ask and prints nothing. The
 * strictest ENFORCED decision wins, deny > ask; `log` never prints. Ties go to the earlier catalogue row, so the
 * result is deterministic. Everything matched is returned for the log.
 *
 * One exception to "no I/O": on a canary call, selftest-crash.mjs may end the process on purpose when the person
 * armed governance-check's crash switch (G4 onFailure check); without its variable it reads nothing.
 */

import { rules as catalogueRules } from "./catalogue.mjs";
import { effectiveDecision, explainMode } from "./modes.mjs";
import { crashIfArmed } from "./selftest-crash.mjs";

const regexCache = new Map();
function regex(src) {
  if (!regexCache.has(src)) regexCache.set(src, new RegExp(src));
  return regexCache.get(src);
}

function isEmpty(v) {
  if (v === undefined || v === null || v === "") return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v).length === 0;
  return false;
}

/** One field test against one value (see catalogue/rules.json `$comment` for the DSL). */
export function testValue(test, value) {
  if (Array.isArray(test)) return test.includes(value);
  if (test === null || typeof test !== "object") return value === test;
  for (const [op, arg] of Object.entries(test)) {
    switch (op) {
      case "not":
        if (testValue(arg, value)) return false;
        break;
      case "nonEmpty":
        if (isEmpty(value) === Boolean(arg)) return false;
        break;
      case "some":
        if (!Array.isArray(value) || !value.some((el) => el !== null && typeof el === "object" && matchWhen(arg, el))) return false;
        break;
      case "includes":
        if (!Array.isArray(value) || !value.includes(arg)) return false;
        break;
      case "pattern":
        if (typeof value !== "string" || !regex(arg).test(value)) return false;
        break;
      default:
        throw new Error(`vc-governance catalogue: unknown when operator ${op}`);
    }
  }
  return true;
}

/** A `when` conjunction against an object. An empty or absent `when` matches. */
export function matchWhen(when, obj) {
  if (!when) return true;
  for (const [field, test] of Object.entries(when)) {
    if (!testValue(test, obj == null ? undefined : obj[field])) return false;
  }
  return true;
}

const RANK = { deny: 2, ask: 1 };

/**
 * @param {object[]} intents normaliser output: `{type, ...structuralFields}`
 * @param {{policy?: object, override?: object, rules?: object[]}} [ctx] `rules` replaces the catalogue (tests)
 * @returns {{emit: "deny"|"ask"|null, reason: string,
 *   matches: {id: string, decision: string, mode: string, effective: string, modeSource: string, intent: object}[]}}
 */
export function decide(intents, ctx = {}) {
  crashIfArmed(intents);
  const rows = ctx.rules ?? catalogueRules();
  const matches = [];
  let winner = null;
  let winnerRank = 0;
  for (const intent of intents || []) {
    if (!intent || typeof intent.type !== "string") continue;
    for (const row of rows) {
      if (row.intent !== intent.type || !matchWhen(row.when, intent)) continue;
      const { mode, source } = explainMode(row, { policy: ctx.policy, override: ctx.override });
      const effective = effectiveDecision(row.decision, mode);
      matches.push({ id: row.id, decision: row.decision, mode, effective, modeSource: source, intent });
      const rank = RANK[effective] ?? 0;
      if (rank > winnerRank) {
        winner = row;
        winnerRank = rank;
      }
    }
  }
  return {
    emit: winner ? (winnerRank === 2 ? "deny" : "ask") : null,
    reason: winner ? `${winner.message} [vc-governance ${winner.id}]` : "",
    matches,
  };
}
