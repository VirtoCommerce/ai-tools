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

const PROFILE_FILE = "project-profile.json";

/** The parsed profile of `projectDir`, or null (missing, unreadable or not JSON). */
export function readProfile(projectDir) {
  if (!projectDir) return null;
  try {
    const v = JSON.parse(readFileSync(path.join(projectDir, PROFILE_FILE), "utf8"));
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
export function isHostGoverned(projectDir) {
  return profileIsHostGoverned(readProfile(projectDir));
}
