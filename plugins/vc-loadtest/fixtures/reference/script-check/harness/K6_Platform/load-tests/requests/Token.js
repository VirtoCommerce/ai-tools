import { Request } from './_ParentRequest.js';

export class Token extends Request {
    constructor() {
        super('Token', '', 'http')
    }
}
