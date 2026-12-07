#!/usr/bin/env node
/**
 * inject-rules.mjs — SessionStart / SubagentStart: puts the rendered rules core in the model's context (spec G3).
 *
 *   node inject-rules.mjs session     registered for SessionStart
 *   node inject-rules.mjs subagent    registered for SubagentStart
 *
 * The event comes from argv (set per registration in hooks.json, so a manual run cannot produce the wrong form);
 * stdin's `hook_event_name` must agree. Output:
 *   {"hookSpecificOutput":{"hookEventName":"SessionStart"|"SubagentStart","additionalContext":"<core>"},
 *    "systemMessage":"vc-governance: …"}          (systemMessage: SessionStart only)
 *
 * SessionStart also deletes expired decision logs (G16) and runs the policy fetch through vc-secrets (G22) before it
 * reads the policy in force; a subagent reads the cache only. The subagent copy leaves out the setup section.
 *
 * Fails OPEN (G3): this registration carries no `onFailure: block`, and any error — unreadable stdin, an event
 * mismatch, a render failure, a core over CONTEXT_CAP_CHARS — injects no rules and exits 0, telling the person in a
 * `systemMessage` only (no context, no decision). A session that cannot start is worse than one without rules.
 *
 * Host-governed project (G14, §8.5): when `project-profile.json` names a host governance plugin, the host's rules
 * win and this hook prints nothing at all. The guards stay on; so does the policy fetch they read.
 *
 * Exits inside the stdout write callback, so the JSON is never cut at the pipe buffer (§16 L2).
 */
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The plugin's own modules, imported inside the try: a missing or broken module must fail open, never crash the
 * hook before it can say so.
 */
async function loadDeps() {
  const [budgets, hookIo, log, policy, fetchLaunch, render, overrideLib] = await Promise.all([
    import("./lib/budgets.mjs"),
    import("./lib/hook-io.mjs"),
    import("./lib/log.mjs"),
    import("./lib/policy.mjs"),
    import("./lib/fetch-launch.mjs"),
    import("../scripts/render-core.mjs"),
    import("./lib/override.mjs"),
  ]);
  return {
    CONTEXT_CAP_CHARS: budgets.CONTEXT_CAP_CHARS,
    readInput: hookIo.readInput,
    pruneLogs: log.pruneLogs,
    appendEvent: log.appendEvent,
    loadRules: policy.loadRules,
    effectiveContext: policy.effectiveContext,
    findPointer: policy.findPointer,
    governanceHome: policy.governanceHome,
    launchFetch: fetchLaunch.launchFetch,
    loadOverride: overrideLib.loadOverride,
    renderCore: render.renderCore,
  };
}

/** argv[2] → the hook event it is registered for. */
export const EVENTS = Object.freeze({ session: "SessionStart", subagent: "SubagentStart" });

const PROFILE_FILE = "project-profile.json";

/**
 * Copy of vc-init `skills/project-init/lib/governance.mjs` isHostGoverned (plugins are self-contained,
 * plugins/CLAUDE.md): a profile that names a host governance plugin, or keeps secrets in the host's wrapper.
 */
export function isHostGoverned(profile) {
  return Boolean(profile?.governance?.host) || profile?.governance?.secrets === "host";
}

/**
 * The project's profile, where vc-init writes it (`VC_FIX_HOME`, else the project directory); null when absent.
 * Same resolution as lib/host.mjs readProfile; kept here because this hook imports nothing statically (fail open).
 */
export function readProfile(projectDir, env = process.env) {
  const dir = env.VC_FIX_HOME || projectDir;
  if (!dir) return null;
  try {
    return JSON.parse(readFileSync(path.join(dir, PROFILE_FILE), "utf8"));
  } catch {
    return null;
  }
}

function failOpenMessage(cls) {
  return `vc-governance: the rules were not injected (${cls}); the guards still run. Run /vc-governance:governance-check.`;
}

/** The start message (G17, G22, G23): what is in force, why a fetch failed, warnings, the override. */
function startMessage({ source, warnings, fetch, override }) {
  const parts = [];
  if (source.kind === "cache") {
    parts.push(`policy ${source.url}${source.commit ? ` @ ${String(source.commit).slice(0, 12)}` : ""}${source.stale ? " (cache older than the stale limit)" : ""}`);
  } else {
    parts.push("the built-in floor is in force");
  }
  if (fetch && !["fetched", "no-pointer"].includes(fetch.status)) parts.push(`policy fetch: ${fetch.status} — ${fetch.message}`);
  for (const w of warnings || []) parts.push(w);
  const ids = override?.rules ? Object.keys(override.rules) : [];
  if (ids.length) parts.push(`local override: ${ids.join(", ")} set to report (~/.vc-governance/override.json)`);
  return `vc-governance: ${[...new Set(parts)].join("; ")}.`;
}

/**
 * Compute the hook output. Never throws.
 * @param {object} o
 * @param {string} o.mode          argv[2]: "session" | "subagent"
 * @param {string} [o.stdinText]   replaces stdin (tests)
 * @param {object} [o.env]         default process.env
 * @param {Function} [o.fetch]     replaces fetch-launch.mjs launchFetch (tests)
 * @returns {Promise<object|null>} the JSON to print, or null to print nothing
 */
export async function buildOutput({ mode, stdinText, env = process.env, fetch } = {}) {
  const event = EVENTS[mode];
  if (!event) return { systemMessage: failOpenMessage(`unknown registration "${String(mode).slice(0, 20)}"`) };
  try {
    const { CONTEXT_CAP_CHARS, readInput, pruneLogs, appendEvent, loadRules, effectiveContext, findPointer, governanceHome, launchFetch, loadOverride, renderCore } = await loadDeps();
    const runFetch = fetch || launchFetch;
    const r = readInput(stdinText === undefined ? {} : { text: stdinText });
    if (!r.ok) return { systemMessage: failOpenMessage(r.error) };
    const input = r.input;
    if (input.hook_event_name !== undefined && input.hook_event_name !== event) {
      return { systemMessage: failOpenMessage("event mismatch") };
    }
    const home = env.HOME || env.USERPROFILE || os.homedir();
    const govHome = governanceHome({ ...env, HOME: home });
    const projectDir = env.CLAUDE_PROJECT_DIR || input.cwd || null;
    const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : projectDir;

    let fetched = null;
    if (event === "SessionStart") {
      pruneLogs({ home: govHome });
      const found = (cwd && findPointer(cwd, null, { home })) || (projectDir && findPointer(projectDir, projectDir, { home })) || null;
      if (found?.pointer) fetched = await runFetch({ pointer: found.pointer, home, govHome, env });
    }

    if (isHostGoverned(readProfile(projectDir, env))) return null;

    const ctx = effectiveContext({ cwd, projectDir, home, govHome, env });
    const ov = loadOverride(govHome, { ruleIds: (loadRules() || []).map((r) => r.id) });
    const override = ov.override;
    if (event === "SessionStart" && ov.present) {
      // G17: the override is logged — rule ids and counts only (G16), never the file's text.
      appendEvent(
        {
          env: { ...env, VC_GOVERNANCE_HOME: govHome },
          cwd,
          projectDir,
          session: typeof input.session_id === "string" ? input.session_id : null,
          policySource: { source: ctx.source.kind === "cache" ? ctx.source.url ?? null : "floor", commit: ctx.source.commit ?? null },
        },
        { event: "override", rules: override ? Object.keys(override.rules) : [], ignored: ov.ignored, unknown: ov.unknown, pinned: ov.pinned ?? 0 },
      );
    }
    const text = renderCore(ctx.policy, {
      variant: event === "SubagentStart" ? "subagent" : "session",
      source: ctx.source,
      fetch: fetched,
      override,
      projectDir,
    });
    if (text.length > CONTEXT_CAP_CHARS) return { systemMessage: failOpenMessage(`rules core ${text.length} chars > ${CONTEXT_CAP_CHARS}`) };
    const out = { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
    if (event === "SessionStart") out.systemMessage = startMessage({ source: ctx.source, warnings: [...(ctx.warnings || []), ...ov.warnings], fetch: fetched, override });
    return out;
  } catch (e) {
    return { systemMessage: failOpenMessage(e?.code || e?.name || "error") };
  }
}

async function main() {
  let out = null;
  try {
    out = await buildOutput({ mode: process.argv[2] });
  } catch {
    out = null;
  }
  if (!out) {
    process.exit(0);
    return;
  }
  process.stdout.write(`${JSON.stringify(out)}\n`, () => process.exit(0));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(() => process.exit(0));
}
