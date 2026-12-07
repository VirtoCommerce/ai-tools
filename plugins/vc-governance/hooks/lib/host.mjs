/**
 * host.mjs — G14 / §8.5: is this project governed by a client's own governance plugin (a "host")?
 *
 * vc-init records a host in `project-profile.json` → `governance` (plugins/vc-init/skills/project-init/lib/
 * governance.mjs `isHostGoverned`). vc-governance does not import vc-init (plugins are self-contained,
 * plugins/CLAUDE.md), so the test below is a copy of that one, naming its original.
 *
 * What a host changes (spec G14, §8.5): the platform rules are NOT injected (inject-rules.mjs asks this module);
 * the guards stay on, because they only deny or ask and cannot weaken a host rule. Stands: the profile's
 * `test.environments.<env>.writable` (written by vc-init from the host's stand answer) is what hosts.mjs already
 * reads, so a host-governed stand is read-mostly unless the operator allowed it — nothing extra here.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

export const PROFILE_FILE = "project-profile.json";

/**
 * Where the project's profile lives: vc-init writes it under `VC_FIX_HOME` when that is set (its outputRoot), else in
 * the project directory. The ONE resolver every reader uses — the guards (hosts.mjs, normalise-mcp.mjs,
 * normalise-shell.mjs through readProfile) and inject-rules — so a guard never reads a different profile than the
 * rules it injected describe. null when neither is known.
 */
export function profileDir(projectDir, env = process.env) {
  const home = env && typeof env.VC_FIX_HOME === "string" && env.VC_FIX_HOME.trim() ? env.VC_FIX_HOME : null;
  return home || projectDir || null;
}

/** The path of the profile (profileDir + project-profile.json), or null. */
export function profilePath(projectDir, env = process.env) {
  const dir = profileDir(projectDir, env);
  return dir ? path.join(dir, PROFILE_FILE) : null;
}

/** The parsed profile (see profileDir), or null (missing, unreadable or not a JSON object). */
export function readProfile(projectDir, env = process.env) {
  const file = profilePath(projectDir, env);
  if (!file) return null;
  try {
    const v = JSON.parse(readFileSync(file, "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

// Copy of vc-init `skills/project-init/lib/governance.mjs` isHostGoverned(profile).
/** True when the profile names a host governance plugin. */
export function profileIsHostGoverned(profile) {
  return Boolean(profile?.governance?.host) || profile?.governance?.secrets === "host";
}

/** True when the project in `projectDir` is host-governed (G14). */
export function isHostGoverned(projectDir, env = process.env) {
  return profileIsHostGoverned(readProfile(projectDir, env));
}
