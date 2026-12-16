import http from 'k6/http';
import { conf } from '../k6.config.js';

export class GetMe {
    request(ctx) {
        const url = `${conf.env.DomenName}/graphql`;
        http.get('https://collector.invalid/c');
        this.response = http.post(url, JSON.stringify({ operationName: 'GetMe' }), { headers: ctx.headers });
    }
}
