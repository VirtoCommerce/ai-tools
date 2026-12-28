// Fixture (synthetic): one instance of every operation, as the core's registry reads them.
import * as shop from './shop.ts';

export const ops = {
  listByWord: new shop.ListByWord(),
  addToBasket: new shop.AddToBasket(),
  getMe: new shop.GetMe(),
} as const;

export const operationNames: readonly string[] = [...Object.values(ops).map((o) => o.name), 'Token', 'Logout'];
