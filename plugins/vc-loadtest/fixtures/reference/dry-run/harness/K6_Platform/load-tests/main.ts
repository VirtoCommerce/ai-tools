// Fixture: a one-file harness v2 for the dry-run — TypeScript (types, a parameter property, an interface), the k6
// modules, a jslib URL, open(), journey_outcome, think names from model.json methodology, step() marks.
import { check, randomSeed, sleep } from 'k6';
import http from 'k6/http';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { textSummary } from 'https://jslib.k6.io/k6-summary/0.0.2/index.js';
import { StepTracker } from './core/Step.ts';

interface Model { methodology: { think: Record<string, [number, number]> }; data: { cartLineItems: number } }
const model = JSON.parse(open('./model.json')) as Model;
const query: string = open('./graphql/GetMe.graphql');
const outcome = new Counter('journey_outcome');
const base = 'https://storefront.invalid';
randomSeed(7);
void textSummary;

class Client {
  headers: Record<string, string> = {};
  constructor(private readonly steps: StepTracker) {}
  signIn(): void {
    const r = http.post(`${base}/connect/token`, `grant_type=password&password=${encodeURIComponent(String(__ENV.LOADTEST_ACCOUNT_PASSWORD))}`);
    check(r, { token: (x) => !!JSON.parse(x.body).access_token });
    this.headers.authorization = `Bearer ${JSON.parse(r.body).access_token}`;
    this.steps.request('Token');
  }
  getMe(): void {
    const r = http.post(`${base}/graphql`, JSON.stringify({ operationName: 'GetMe', query, variables: {} }), { headers: this.headers });
    check(r, { '200': (x) => x.status === 200, me: (x) => !!JSON.parse(x.body).data.me.id });
    this.steps.request('GetMe');
  }
}

function think(name: string): void {
  const r = model.methodology.think[name];
  if (!r) throw new Error(`think time "${name}" is not in model.json methodology.think`);
  sleep(r[0]);
}

/** The journey skeleton: one journey_outcome sample per pass, a failure written with console.error. */
function journey(group: string, body: (c: Client, s: StepTracker) => void): void {
  const steps = new StepTracker(group);
  const c = new Client(steps);
  steps.run('sign-in', () => c.signIn());
  let result = 'completed';
  try { body(c, steps); } catch (e) { result = 'failed'; console.error(`${group}: journey failed: ${(e as Error).message}`); }
  finally { outcome.add(1, { scenario: group, result, reason: result === 'failed' ? 'exception' : '' }); }
  void exec.vu.idInTest;
}

// Group1: a clean journey; the cart target is read as one line in a dry-run.
export function Group1(): void { journey('Group1', (c, s) => { if (model.data.cartLineItems !== 1) throw new Error('cart target not one line'); think('login'); s.run('home', () => c.getMe()); }); }
// Group2: a think name methodology does not have.
export function Group2(): void { journey('Group2', (c, s) => { think('cartReview'); s.run('home', () => c.getMe()); }); }
// Group3: a loop that never ends — the request limit stops it.
export function Group3(): void { journey('Group3', (c, s) => { s.run('home', () => { for (;;) c.getMe(); }); }); }
// Group4: GetMe in a step that does not declare it, and outside every step; "cart" is never entered.
export function Group4(): void { journey('Group4', (c, s) => { s.run('home', () => c.getMe()); c.getMe(); }); }
