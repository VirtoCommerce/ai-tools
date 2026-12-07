/**
 * modes.mjs — a rule's effective mode (spec G17, G23). Pure.
 *
 * Order: the build default (the row's `mode`) → the policy's `modes[id]`, which may move `report` → `enforce`
 * only → the person's `~/.vc-governance/override.json` `{ "rules": { "<id>": "report" } }`, the way back.
 *
 * A policy can never lower a mode. Rejecting a policy that TRIES to set a floor row to report is policy.mjs's
 * job (G23: the whole policy is refused); this function ignores any downgrade regardless, so a policy that slips
 * past validation still cannot weaken a rule.
 */

/** @returns {{mode: "report"|"enforce", source: "build"|"policy"|"override"}} */
export function explainMode(row, { policyModes, policy, override } = {}) {
  let mode = row.mode === "enforce" ? "enforce" : "report";
  let source = "build";
  const pm = policyModes ?? (policy && policy.modes) ?? null;
  if (mode === "report" && pm && typeof pm === "object" && pm[row.id] === "enforce") {
    mode = "enforce";
    source = "policy";
  }
  const ov = override && typeof override === "object" ? (override.rules && typeof override.rules === "object" ? override.rules : override) : null;
  if (ov && ov[row.id] === "report" && mode !== "report") {
    mode = "report";
    source = "override";
  }
  return { mode, source };
}

/** The effective mode, `report` or `enforce`. */
export function effectiveMode(row, opts) {
  return explainMode(row, opts).mode;
}

/** The decision a row produces in a mode: in report, deny → would-deny and ask → would-ask (log stays log). */
export function effectiveDecision(decision, mode) {
  if (mode !== "report") return decision;
  if (decision === "deny") return "would-deny";
  if (decision === "ask") return "would-ask";
  return decision;
}
