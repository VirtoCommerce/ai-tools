// Fixture: a loop of methodology.search.requestsPerJourney passes, a guard (not drawn), a `|| !chance` continue and a
// nested chance; the search page called with its two default steps.
import { Journey } from '../core/Journey.ts';
export class ShopJourney extends Journey<unknown> {
  protected pages(ctx: unknown) { return { home: new HomePage(ctx), signIn: new SignIn(ctx), search: new SearchPage(ctx), product: new ProductPage(ctx), cart: new CartPage(ctx) }; }
  protected body(p: any, ctx: any): void {
    const m = ctx.config.methodology;
    for (let i = 0; i < m.search.requestsPerJourney; i++) {
      const products = p.search.find('bolt');
      if (!products) { p.cart.clear(); return; }
      if (!products.length || !ctx.rng.chance(m.chance.openProductPage)) continue;
      const opened = p.product.open(products[0]);
      if (opened && ctx.rng.chance(m.chance.addProductToCart)) p.cart.add(opened);
    }
  }
}
