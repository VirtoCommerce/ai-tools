// scripts/lib/debug-mode.mjs — whether a dispatch may go, and with which debug input (knowledge/harness-rules.md §Debug
// mode). Pure: the bridge tool (tools/dispatch.mjs) reads the workflow and the model, this decides.

/** Whether a workflow file declares the input debugMode (under on.workflow_dispatch.inputs, before the jobs). */
export function declaresDebugInput(workflowText) {
  const head = String(workflowText || "").split(/\njobs\s*:/)[0];
  return /\n\s+inputs\s*:[\s\S]*\n\s+debugMode\s*:/.test(head);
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
