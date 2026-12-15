import { Request } from './_ParentRequest.js';

export class GetMe extends Request {
    constructor() {
        super('GetMe')
    }

    getVars(ctx){
        return {}
    }
}
