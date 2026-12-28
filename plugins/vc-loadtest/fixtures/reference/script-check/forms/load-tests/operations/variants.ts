// Fixture: two operations with variants (harness Rule 5). Search: one document, three input forms. Cat: two documents.
import { GraphQLOperation, type InputForm } from './GraphQLOperation.ts';

export class SearchPhrase extends GraphQLOperation<{ query: string }> {
  readonly form: InputForm = { filled: ['query'] };
  constructor() { super('Search', 'Phrase', open('../graphql/Search.graphql')); }
  variables(i: { query: string }) { return { query: i.query, first: 16 }; }
}

export class SearchBlock extends GraphQLOperation<void> {
  readonly form: InputForm = { empty: ['query', 'first'] };
  constructor() { super('Search', 'Block', open('../graphql/Search.graphql')); }
  variables() { return { query: null, first: null }; }
}

export class SearchFamily extends GraphQLOperation<{ id: string }> {
  readonly form: InputForm = { filled: ['sort', 'filter.ids[]'], empty: ['query'] };
  constructor() { super('Search', 'Family', open('../graphql/Search.graphql')); }
  variables(i: { id: string }) { return { sort: 'name:asc', filter: { ids: [i.id] }, first: 50 }; }
}

export class CatInfo extends GraphQLOperation<{ id: string }> {
  constructor() { super('Cat', 'Info'); }
  variables(i: { id: string }) { return { id: i.id }; }
}

export class CatTree extends GraphQLOperation<void> {
  constructor() { super('Cat', 'Tree', open('../graphql/Cat_Tree.graphql')); }
  variables() { return {}; }
}

export class GetMe extends GraphQLOperation<void> {
  constructor() { super('GetMe'); }
  variables() { return {}; }
}
