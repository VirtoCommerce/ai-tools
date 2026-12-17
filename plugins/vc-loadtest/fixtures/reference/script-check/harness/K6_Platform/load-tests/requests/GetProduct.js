import { Request } from './_ParentRequest.js';

export class GetProduct extends Request {
    constructor() {
        super('GetProduct')
    }

    getVars(ctx){
        return {
            "id": ctx.productId,
            "storeId": ctx.conf.env.StoreId
        }
    }

    assertions(ctx) {
        this.checkStatusCode200(ctx);
        this.checkGraphqlErrors(ctx);
    }
}
