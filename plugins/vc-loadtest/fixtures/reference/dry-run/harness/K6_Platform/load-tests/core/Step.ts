// Fixture: the step tracker of harness v2 (D-070) — every client reports each request to it.
export class StepTracker {
  private current?: string;
  constructor(readonly group: string) {}

  run<T>(name: string, fn: () => T): T {
    this.current = name;
    try { return fn(); } finally { this.current = undefined; }
  }

  request(operation: string): void { void operation; }
}
