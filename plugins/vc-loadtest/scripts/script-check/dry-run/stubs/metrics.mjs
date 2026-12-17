// k6/metrics stub: the metrics exist and take samples; nothing is reported. The journey_outcome samples (harness v2:
// one per journey — completed, skipped or failed, with a reason) are kept, the dry-run judges them.
import { S } from "./state.mjs";

class Metric {
  constructor(name) { this.name = name; }
  add(value, tags) { if (this.name === "journey_outcome") S().outcomes.push({ scenario: tags?.scenario ?? null, result: tags?.result ?? null, reason: tags?.reason ?? "" }); }
}
export class Trend extends Metric {}
export class Rate extends Metric {}
export class Counter extends Metric {}
export class Gauge extends Metric {}
export default { Trend, Rate, Counter, Gauge };
