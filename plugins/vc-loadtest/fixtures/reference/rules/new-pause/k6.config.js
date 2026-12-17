import { canonical } from "./lib/model.js";

// A trimmed copy of the harness's k6.config.js: the parts the zone rules judge.
export const model = JSON.parse(open("./model.json"));
const env = model.environment;
const timeout = '200s';

function scenarios() {
    return { Group1: { executor: "per-vu-iterations", exec: "Group1", vus: 1, iterations: 1 } };
}

function thresholds() {
    return { "http_req_duration{phase:plateau}": ["max>=0"] };
}

export const conf = {
    debug: false,
    env: { DomenName: env.storefrontUrl, StoreId: env.storeId },
    probability: {  // %
        openProductPage: 80,
        addProductToCart: 15
    },
    search: { countSearchRequests: 10 },
    order: { cartLineItemsQuantity: model.data.cartLineItems },
    logValidationErrors: [
        'CreateOrderFromCart',
        'AddOrUpdateCartShipment_UpdateAddress'
    ],
    delay: {
        login: {
            min: 1,
            max: 3
        },
        productPage: { min: 3, max: 5 },
        cartReview: { // the cart page is open → the user reads it (estimate, not measured)
            min: 3,
            max: 6
        }
    },
    options: { scenarios: scenarios(), thresholds: thresholds() },
    timeout,
    headers: {
        'accept': '*/*',
        'origin': env.storefrontUrl,
        'referer': `${env.storefrontUrl}/`
    }
}
