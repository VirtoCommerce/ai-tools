// k6/execution stub: one VU, its first iteration, at the start of the test.
export default {
  instance: { currentTestRunDuration: 0, iterationsCompleted: 0, vusActive: 1 },
  vu: { idInTest: 1, idInInstance: 1, iterationInInstance: 0, iterationInScenario: 0 },
  scenario: { name: "dry-run", iterationInTest: 0, startTime: 0 },
  test: { abort(reason) { throw new Error(`exec.test.abort(${reason ?? ""})`); } },
};
