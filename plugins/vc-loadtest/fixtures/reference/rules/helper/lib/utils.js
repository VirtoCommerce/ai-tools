import { sleep } from 'k6';
import { model } from '../k6.config.js';

if (!__ENV.LOADTEST_ACCOUNT_PASSWORD) {
    throw new Error("LOADTEST_ACCOUNT_PASSWORD is not set");
}

export class Utils {
    static sleep(min, max) {
        return sleep(min + Math.floor(Math.random() * (max - min + 1)));
    }

    static getCredentials(funcName = "default") {
        const { prefix, domain, from } = model.groups[funcName].accounts;
        return { username: `${prefix}${from}@${domain}`, password: __ENV.LOADTEST_ACCOUNT_PASSWORD };
    }

    static think(name) {
        return this.sleep(1, 2);
    }

    static randomChoice(arr) {
        return arr[Math.floor(Math.random() * arr.length)];
    }
}
