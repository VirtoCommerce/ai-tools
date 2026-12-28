// Fixture (synthetic): a journey and the journeys' index.
import { Journey, type Skip } from '../core/Journey.ts';
import type { Harness, IterationContext } from '../core/Harness.ts';
import { ShopPage } from '../pages/ShopPage.ts';

type Pages = { shop: ShopPage };

export class ShopJourney extends Journey<Pages> {
  protected pages(ctx: IterationContext): Pages { return { shop: new ShopPage(ctx) }; }

  protected body(p: Pages, ctx: IterationContext): void | Skip {
    const { methodology: m, keywords } = ctx.config;
    for (let i = 0; i < m.search.requestsPerJourney; i++) {
      const items = p.shop.find({ word: ctx.rng.pick(keywords) as string });
      if (!items.length || !ctx.rng.chance(m.chance.openProductPage)) continue;
      const item = ctx.rng.pick(items);
      if (!item) return { skip: 'nothing found' };
      if (ctx.rng.chance(m.chance.addProductToCart)) p.shop.add(item);
    }
  }
}

export function journeys(h: Harness): Record<string, { run(): void }> {
  const out: Record<string, { run(): void }> = { Group1: new ShopJourney(h, 'Group1') };
  const missing = Object.keys(h.config.model.groups).filter((g) => !out[g]);
  if (missing.length) throw new Error(`no journey for ${missing.join(', ')} in journeys/index.ts`);
  return out;
}
