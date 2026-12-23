// scripts/tools/guard.mjs — what every bridge-launched vc-loadtest tool checks first.
//
// The tools (today: dispatch, and stand with whoami only; stage 2 adds publish, stage 3 the rest of stand) run only as the inner side of vc-init's $VC_RUN bridge (VCST-6073):
// vc-secrets started them with their group's secrets, and the bridge handed them the pins of their trusted task
// declaration in VC_LOADTEST_PINS, after dropping whatever the caller had exported. Run any other way they refuse:
// without the bridge there are no pins, and without pins the tool would not know what it is allowed to touch.

export const EX = { OK: 0, FAILED: 1, SETUP: 2, REFUSED: 3 };

export function requirePins(tool) {
  if (process.env.VC_BRIDGE !== "1" || !process.env.VC_LOADTEST_PINS) {
    fail(`${tool} runs only through the bridge — node "$VC_RUN" ${tool} … (its pins come from the trusted vc-secrets task, written by /loadtest-init)`, EX.SETUP);
  }
  try {
    return JSON.parse(process.env.VC_LOADTEST_PINS);
  } catch {
    fail("VC_LOADTEST_PINS is not valid JSON", EX.SETUP);
  }
}

export function out(report, code = EX.OK) {
  process.stdout.write(`${JSON.stringify(report)}\n`);
  process.exit(code);
}

export function fail(error, code = EX.FAILED, extra = {}) {
  out({ status: code === EX.REFUSED ? "refused" : "error", error, ...extra }, code);
}

/** argv → { verb, flags } for the shapes the bridge already checked (allowlist.mjs LOADTEST_TOOLS). */
export function parseArgs(argv, bools = []) {
  const [verb, ...rest] = argv;
  const flags = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const eq = a.indexOf("=");
    const name = eq === -1 ? a : a.slice(0, eq);
    if (bools.includes(name)) flags[name] = true;
    else flags[name] = eq === -1 ? rest[++i] : a.slice(eq + 1);
  }
  return { verb, flags };
}
