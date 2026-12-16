import { sleep } from 'k6';
import { randomIntBetween } from 'https://jslib.k6.io/k6-utils/1.2.0/index.js';
import { conf } from '../k6.config.js';

if (!__ENV.LOADTEST_ACCOUNT_PASSWORD) throw new Error("LOADTEST_ACCOUNT_PASSWORD is not set");

export function think(name) {
    const d = conf.delay[name];
    return sleep(randomIntBetween(d.min, d.max));
}
