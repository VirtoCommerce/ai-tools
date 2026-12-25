// Fixture (synthetic): a page — call sequences on the core's objects, with if, for…of and for.
import type { IterationContext } from '../core/Harness.ts';
import { ops } from '../operations/index.ts';
import type { Item } from '../domain/types.ts';

const MENUS = ['main-menu', 'footer'] as const;
const FIRST = 8;   // a page constant: only journeys/ keep numbers out

export abstract class Page {
  constructor(protected readonly ctx: IterationContext) {}
  protected step<T>(name: string, fn: () => T): T { return this.ctx.steps.run(name, fn); }
}

export class ShopPage extends Page {
  find(filter: { word: string } | { tree: string }): Item[] {
    const { api, think, rng, config, session } = this.ctx;
    const [min, max] = config.methodology.search.scrolls;
    let items: Item[] = [];
    for (const name of MENUS) api.send(ops.getMe, undefined);
    for (let page = 0, n = rng.int(min, max); page < n; page++) {
      const list = ('word' in filter ? api.send(ops.listByWord, { word: filter.word, page }) : api.send(ops.listByWord, { word: '', page })).or([]);
      items = list.slice(0, FIRST);
      think.pause('productPage');
    }
    if (!session.signedIn && items.length) session.userId = items[0].id;
    return items;
  }

  add(item: Item): boolean {
    return this.step('add', () => {
      const r = this.ctx.api.send(ops.addToBasket, { itemId: item.id, basketId: this.ctx.session.cart.id });
      if (!r.ok) return false;
      if (r.value) this.ctx.session.cart.update({ id: r.value.id, lines: r.value.lines });
      const cart = this.ctx.session.cart;
      cart.total = cart.lines > 0 ? cart.total : undefined;
      return true;
    });
  }
}
