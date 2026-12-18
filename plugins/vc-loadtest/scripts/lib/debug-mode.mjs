// scripts/lib/debug-mode.mjs — whether a dispatch may go, and with which debug input (knowledge/harness-rules.md §Debug
// mode). Pure: the bridge tool (tools/dispatch.mjs) reads the workflow and the model, this decides.

/**
 * Whether a workflow file declares an input `name`: a key one level under `inputs:` (on.workflow_dispatch.inputs),
 * before the jobs. Indentation decides, so a key of the same name deeper (an input's own field) does not count. Pure.
 */
export function declaresInput(workflowText, name) {
  const lines = String(workflowText || "").split(/\njobs\s*:/)[0].split("\n");
  const at = lines.findIndex((l) => /^\s+inputs\s*:\s*(#.*)?$/.test(l));
  if (at === -1) return false;
  const indent = (l) => l.length - l.trimStart().length;
  const own = indent(lines[at]);
  let child = null;
  for (const l of lines.slice(at + 1)) {
    if (!l.trim() || /^\s*#/.test(l)) continue;
    if (indent(l) <= own) break;
    if (child === null) child = indent(l);
    if (indent(l) === child && new RegExp(`^\\s+${name}\\s*:`).test(l)) return true;
  }
  return false;
}

/** Whether a workflow file declares the input debugMode. */
export const declaresDebugInput = (workflowText) => declaresInput(workflowText, "debugMode");

/**
 * The launch a dispatch started, found by its run-name among the workflow's runs (GitHub API objects, newest first),
 * and whether it runs the checked sha. Pure.
 * @returns {{ found: false } | { found: true, id: number, url: string, headSha: string, ok: boolean }}
 */
export function startedRun(runs, runId, sha) {
  const r = (runs || []).find((x) => x && x.display_title === `loadtest ${runId}`);
  if (!r) return { found: false };
  return { found: true, id: r.id, url: r.html_url, headSha: r.head_sha, ok: r.head_sha === sha };
}

/**
 * @param {{ debug: boolean, sprint: string|null, profile: string, profileDebug: boolean, workflowText: string|null }} input
 *   debug: the caller asked for --debug; sprint: the ref's NN-NN (null for the default branch).
 * @returns {{ refused: string } | { input: boolean, debug: boolean }}  input: send `-f debugMode=true`
 */
export function dispatchDebug({ debug, sprint, profile, profileDebug, workflowText }) {
  if (!debug) {
    if (!sprint) return { refused: "a run without --debug is an official run, and an official run starts only from a sprint branch" };
    if (profileDebug) return { refused: `a run without --debug is an official run, and ${profile} is a debug profile` };
    return { input: false, debug: false };
  }
  if (declaresDebugInput(workflowText)) return { input: true, debug: true };
  if (profileDebug) return { input: false, debug: true }; // the profile's own flag sends it to the debug index, as before
  return { refused: `the run workflow does not declare the input debugMode at this sha (the harness change is not merged yet) — a ${profile} run cannot go to the debug index; only a debug profile (smoke) runs now` };
}
