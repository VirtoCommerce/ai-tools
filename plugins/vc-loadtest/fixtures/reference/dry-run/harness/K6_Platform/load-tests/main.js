import { check } from 'k6';
import http from 'k6/http';
import { Trend } from 'k6/metrics';
import { conf } from './k6.config.js';
import { think } from './lib/utils.js';

const query = open(import.meta.resolve('./graphql/GetMe.graphql'));
const durations = new Trend('fixture_duration');
const ctx = { headers: {} };

function signIn() {
    const r = http.post(`${conf.env.DomenName}/connect/token`, `grant_type=password&password=${encodeURIComponent(__ENV.LOADTEST_ACCOUNT_PASSWORD)}`);
    check(r, { token: (x) => !!JSON.parse(x.body).access_token });
    ctx.headers.authorization = `Bearer ${JSON.parse(r.body).access_token}`;
}

function getMe() {
    const r = http.post(`${conf.env.DomenName}/graphql`, JSON.stringify({ operationName: 'GetMe', query, variables: {} }), { headers: ctx.headers });
    durations.add(r.timings.duration);
    check(r, { '200': (x) => x.status === 200, me: (x) => !!JSON.parse(x.body).data.me.id });
}

// Group1: a clean journey.
export function Group1() {
    signIn();
    think('login');
    getMe();
}

// Group2: a pause k6.config.js does not have.
export function Group2() {
    signIn();
    think('cartReview');
    getMe();
}

// Group3: a loop that never ends — the request limit stops it.
export function Group3() {
    signIn();
    for (;;) getMe();
}
