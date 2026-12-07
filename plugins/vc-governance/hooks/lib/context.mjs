/**
 * context.mjs — the `ctx` a guard builds once per hook run (architecture §Policy in a call):
 *   { policy, policySource, source, warnings, override, build, now, cwd, projectDir, home, govHome, env, session, git }
 *
 * policy.mjs `effectiveContext()` decides which policy is in force (G22, G23); this module adds the person's
 * override (G17: `<govHome>/override.json` `{ "rules": { "<id>": "report" } }`), the build version, the clock and
 * the log's policy reference. Every input is injectable (tests set HOME and VC_GOVERNANCE_HOME to temp dirs and
 * pass `now` and `git`); nothing here writes.
 *
 * `git` is the read-only lookup object of git-read.mjs when a caller passes one (the shell guard); the MCP and
 * file guards need none, and log.mjs falls back to its own read-only `git rev-parse` for the project id.
 */
import os from "node:os";
import { rules } from "./catalogue.mjs";
import { loadOverride } from "./override.mjs";
import { effectiveContext, governanceHome, pluginVersion } from "./policy.mjs";

/**
 * Build the context for one hook input.
 * @param {object} input the PreToolUse stdin object (`cwd`, `session_id`, …)
 * @param {{env?: object, now?: number|Date, git?: object, home?: string, govHome?: string}} [opts]
 */
export function loadContext(input = {}, opts = {}) {
  const env = opts.env || process.env;
  const home = opts.home || env.HOME || env.USERPROFILE || os.homedir();
  const govHome = opts.govHome || governanceHome({ ...env, HOME: home });
  const projectDir = env.CLAUDE_PROJECT_DIR || (typeof input.cwd === "string" && input.cwd) || process.cwd();
  const cwd = (typeof input.cwd === "string" && input.cwd) || projectDir;
  const now = opts.now ?? Date.now();
  const eff = effectiveContext({ cwd, projectDir, home, govHome, env, now });
  const ov = loadOverride(govHome, { ruleIds: rules().map((r) => r.id) });
  const override = ov.override;
  const warnings = [...eff.warnings, ...ov.warnings];
  const src = eff.source || { kind: "floor" };
  return {
    policy: eff.policy,
    source: src,
    policySource: { source: src.kind === "cache" ? src.url ?? null : "floor", commit: src.commit ?? null },
    warnings,
    override,
    build: pluginVersion(),
    now,
    cwd,
    projectDir,
    home,
    govHome,
    env,
    session: typeof input.session_id === "string" ? input.session_id : null,
    git: opts.git ?? null,
  };
}
