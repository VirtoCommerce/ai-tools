// Fixture: a journey whose steps differ from model.json (it never reaches «add to cart»): drawn in model order.
import { Journey } from '../core/Journey.ts';
export class OddJourney extends Journey<unknown> {
  protected pages(ctx: unknown) { return { home: new HomePage(ctx), signIn: new SignIn(ctx), product: new ProductPage(ctx) }; }
  protected body(p: any): void { p.product.open(1); }
}
