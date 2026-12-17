// k6/metrics stub: the metrics exist and take samples; nothing is reported.
class Metric { constructor(name) { this.name = name; } add() {} }
export class Trend extends Metric {}
export class Rate extends Metric {}
export class Counter extends Metric {}
export class Gauge extends Metric {}
export default { Trend, Rate, Counter, Gauge };
