// Fixture: the skeleton every journey shares (home → sign-in → body → sign-out), as harness v2's core/Journey.ts: a
// private pass the constructor binds to run, so the reader finds it by its call to this.body().
export abstract class Journey<P> {
  declare readonly run: () => void;
  constructor() { Object.defineProperty(this, 'run', { value: () => this.#pass() }); }
  #pass(): void {
    const p = this.pages();
    try {
      p.home.open();
      const signedIn = p.signIn.signIn();
      if (signedIn === 'refused') { return; }
      this.body(p);
    } finally {
      p.signIn.signOut();
    }
  }
}
