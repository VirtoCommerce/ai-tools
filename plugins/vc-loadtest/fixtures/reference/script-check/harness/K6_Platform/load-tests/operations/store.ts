// Synthetic reference fixture (harness v2): the operation classes the script side reads variables() from.
import { GraphQLOperation } from './GraphQLOperation.ts';
import type { Scope } from '../core/types.ts';

export class GetMe extends GraphQLOperation<void, { userId: string }> {
  constructor() { super('GetMe'); }
  variables() { return {}; }
  checks() { return { 'has user id': (d: any) => !!d?.me?.id }; }
}

export class GetProduct extends GraphQLOperation<{ id: string }> {
  constructor() { super('GetProduct'); }
  variables(i: { id: string }, s: Scope): Record<string, unknown> {
    return {
      "id": i.id,
      "storeId": s.storeId,
    };
  }
}
