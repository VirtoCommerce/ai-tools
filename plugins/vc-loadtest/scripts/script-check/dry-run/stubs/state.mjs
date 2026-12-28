// The dry-run's shared record (one group, one iteration), kept on globalThis so every stub and the child see one.
export const S = () => globalThis.__dryRun;

/** Thrown when an iteration sends more requests than the limit: the scenario is looping. */
export class DryRunStop extends Error {}
