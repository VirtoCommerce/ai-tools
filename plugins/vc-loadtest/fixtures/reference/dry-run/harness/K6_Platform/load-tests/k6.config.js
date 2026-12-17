// A one-file harness for the dry-run's reference cases: the k6 modules, a jslib URL, open() and conf.delay.
export const model = JSON.parse(open("./model.json"));
export const conf = {
    env: { DomenName: model.environment.storefrontUrl },
    order: { cartLineItemsQuantity: 3 },
    delay: { login: { min: 1, max: 2 } },
};
