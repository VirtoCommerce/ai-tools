// Fixture pages: a step name from a literal, from a default parameter, from a constant object, decided statically.
abstract class Page {
  protected step<T>(name: string, fn: () => T): T { return fn(); }
}
const DEFAULT_STEPS = { typed: 'keyword search', results: 'search results page' };
export class HomePage extends Page { open(): void { this.step('home', () => 1); } }
export class SignIn extends Page {
  signIn() { this.ctx.think.pause('login'); return this.step('sign-in', () => 'signed-in'); }
  signOut(): void { this.step('sign-out', () => 1); }
}
export class SearchPage extends Page {
  find(keyword: string, steps = DEFAULT_STEPS) {
    const typed = () => { this.ctx.think.pause('searchSubmit'); };
    if (steps.typed === steps.results) return this.step(steps.typed, () => { typed(); return []; });
    this.step(steps.typed, typed);
    return this.step(steps.results, () => []);
  }
}
export class ProductPage extends Page { open(x: unknown) { const o = this.step('product page', () => x); this.ctx.think.pause('productPage'); return o; } }
export class CartPage extends Page {
  clear(): void { this.step('clear cart', () => 1); }
  add(x: unknown) { return this.step('add to cart', () => x); }
}
