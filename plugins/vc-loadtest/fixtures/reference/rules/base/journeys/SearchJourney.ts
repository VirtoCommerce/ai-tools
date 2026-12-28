// Fixture: a journey of harness v2.
import { Journey } from '../core/Journey.ts';
import type { IterationContext } from '../core/Harness.ts';

export class SearchJourney extends Journey<any> {
  protected body(p: any, ctx: IterationContext): void {
    const m = ctx.config.methodology;
    for (let i = 0; i < m.search.requestsPerJourney; i++) {
      if (ctx.rng.chance(m.chance.openProductPage)) p.product.open('1');
    }
  }
}
