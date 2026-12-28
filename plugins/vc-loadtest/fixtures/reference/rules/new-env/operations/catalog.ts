// Fixture: two operation classes of harness v2.
import { GraphQLOperation } from './GraphQLOperation.ts';
import type { Scope } from '../core/types.ts';

export class GetMe extends GraphQLOperation<void, { id: string }> {
  constructor() { super('GetMe'); }
  variables() { return { token: __ENV.LOADTEST_ACCOUNT_PASSWORD }; }
  checks() { return { 'has user id': (d: any) => !!d?.me?.id }; }
}

export class GetProduct extends GraphQLOperation<{ id: string }> {
  constructor() { super('GetProduct'); }
  variables(i: { id: string }, s: Scope) { return { storeId: s.storeId, id: i.id }; }
  checks() { return { 'has product': (d: any) => !!d?.product }; }
}
