/**
 * override.mjs — the person's way back (spec G17): `~/.vc-governance/override.json`.
 *
 *   { "rules": { "<rule id>": "report" } }
 *
 * The only value an override may carry is `report`: it moves a rule from enforce to report on this machine while
 * a fix release travels. Anything else (`enforce`, `off`, a typo) is ignored with a warning — an override can only
 * loosen to report, never invent a mode. The agent cannot write the file (G11 lists `~/.vc-governance/**` as a
 * local file); every session's start message and governance-check show it, and SessionStart logs it (G16 shape:
 * rule ids that exist in the catalogue, never the file's text).
 *
 * Pinned rows (G17 pilot, G11): an override never reaches a floor row that this BUILD enforces — the G11 file rows,
 * the shell write onto a local file and the canaries. They are the self-protection that keeps this very file out of
 * the agent's reach; a row that could be switched off from `override.json` would protect nothing once the file is
 * written. The set is derived from the catalogue (`floor: true` and `mode: "enforce"`), never listed here; an entry
 * for a pinned row is ignored with a warning. A rule a POLICY moved to enforce stays overridable (the way back).
 *
 * One reader for every consumer (render-core, inject-rules, governance-check, the guards' context). Never throws.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { rules as catalogueRules } from "./catalogue.mjs";

export const OVERRIDE_FILE = "override.json";

/** The only mode an override may set (G17). */
export const OVERRIDE_MODE = "report";

/** The ids an override may not touch: floor rows this build enforces (derived from the catalogue rows). */
export function pinnedRuleIds(rows = catalogueRules()) {
  return new Set(rows.filter((r) => r.floor === true && r.mode === "enforce").map((r) => r.id));
}

/** `<govHome>/override.json`. */
export function overridePath(govHome) {
  return path.join(govHome, OVERRIDE_FILE);
}

/**
 * Read and validate the override.
 * @param {string} govHome
 * @param {{ruleIds?: Iterable<string>}} [o] the catalogue's rule ids; when given, unknown ids are dropped with a warning
 * @returns {{ override: {rules: Record<string, "report">} | null, warnings: string[], present: boolean,
 *   ignored: number, unknown: number, pinned: number }}
 *   `override` is null when the file is absent, unreadable, or sets no rule to report. `ignored` counts entries
 *   whose value is not `report`; `unknown` counts ids the catalogue does not hold (their text is never returned);
 *   `pinned` counts entries for a floor row this build enforces (pinnedRuleIds), which an override cannot lower.
 */
export function loadOverride(govHome, { ruleIds, pinned = pinnedRuleIds() } = {}) {
  const file = overridePath(govHome);
  const out = { override: null, warnings: [], present: false, ignored: 0, unknown: 0, pinned: 0 };
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return out;
  }
  out.present = true;
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    out.warnings.push(`${file} cannot be read as JSON — ignored`);
    return out;
  }
  if (!v || typeof v !== "object" || Array.isArray(v) || !v.rules || typeof v.rules !== "object" || Array.isArray(v.rules)) {
    out.warnings.push(`${file} has no "rules" object — ignored`);
    return out;
  }
  const known = ruleIds ? new Set(ruleIds) : null;
  const clean = {};
  for (const [id, mode] of Object.entries(v.rules)) {
    if (mode !== OVERRIDE_MODE) {
      out.ignored++;
      continue;
    }
    if (known && !known.has(id)) {
      out.unknown++;
      continue;
    }
    if (pinned.has(id)) {
      out.pinned++;
      continue;
    }
    clean[id] = OVERRIDE_MODE;
  }
  if (out.ignored) out.warnings.push(`${file}: ${out.ignored} entr${out.ignored === 1 ? "y" : "ies"} ignored — an override can only set "${OVERRIDE_MODE}"`);
  if (out.unknown) out.warnings.push(`${file}: ${out.unknown} rule id${out.unknown === 1 ? "" : "s"} unknown to this build — ignored`);
  if (out.pinned) out.warnings.push(`${file}: ${out.pinned} entr${out.pinned === 1 ? "y" : "ies"} ignored — the G11 file rows and the canaries are pinned to enforce (G17)`);
  if (Object.keys(clean).length) out.override = { rules: clean };
  return out;
}

/** The override in force, or null (render-core's and inject-rules' form). */
export function readOverride(govHome, opts) {
  return loadOverride(govHome, opts).override;
}
