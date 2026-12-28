// Fixture (synthetic): operation classes in every shape the allowlist must accept.
import { GraphQLOperation, base, type InputForm } from './GraphQLOperation.ts';
import type { Scope } from '../core/types.ts';
import type { Basket, Item } from '../domain/types.ts';

type Maybe<T> = T | null | undefined;
export interface ListData { list?: Maybe<{ items?: Maybe<Array<{ id: string; slug: string; stock?: Maybe<{ ok?: boolean }>; price?: Maybe<{ amount?: number }> }>>; facets?: Maybe<Array<{ name?: string; values?: Maybe<Array<{ value?: string }>> }>> }> }
export interface BasketData { basket?: Maybe<{ id?: string; items?: Maybe<Array<Maybe<{ itemId?: string }>>> }> }

const SIZE = 16;
const filterOf = (s: Scope, part?: string) => `tree:${s.catalogId}${part ? `/${part}` : ''} price.${s.currencyCode}:(0 TO)`;
const snapshot = (b: BasketData['basket']): Basket => ({ id: b?.id, lines: (b?.items || []).length, ids: (b?.items || []).map((i) => i?.itemId).filter((id): id is string => !!id) });
const hasItems = { 'has items array': (d: ListData) => Array.isArray(d?.list?.items) };

export class ListByWord extends GraphQLOperation<{ word: string; page?: number }, Item[], ListData> {
  readonly form: InputForm = { filled: ['word'], empty: ['filter:family'] };
  constructor() { super('ListItems', 'Word', open('../graphql/ListItems.graphql')); }
  variables(i: { word: string; page?: number }, s: Scope) {
    return { storeId: s.storeId, word: i.word, filter: `${filterOf(s)} inStock:true`, first: SIZE, after: String((i.page ?? 0) * SIZE), sort: '' };
  }
  parse(d: ListData): Item[] {
    const items = (d.list!.items || []).map((p) => ({ id: p.id, slug: p.slug, isAvailable: p.stock?.ok !== false, price: p.price?.amount ?? 0 }));
    const outline = (d.list!.facets || []).find((f) => f.name === '__outline')?.values?.[0]?.value;
    return outline === undefined ? items : items.slice(0, SIZE);
  }
  checks() { return hasItems; }
}

export class AddToBasket extends GraphQLOperation<{ itemId: string; basketId?: string }, Basket, BasketData> {
  readonly logsCartValidation = true;
  constructor() { super('AddToBasket'); }
  variables(i: { itemId: string; basketId?: string }, s: Scope) {
    const b = base(s);
    const command: Record<string, unknown> = { storeId: b.storeId, items: [{ itemId: i.itemId, quantity: 1 }], ...(i.basketId ? { basketId: i.basketId } : {}) };
    if (i.basketId) command.sessionId = i.basketId;
    else { command.userId = b.userId; }
    return { command, skipQuery: false };
  }
  parse(d: BasketData) { return d?.basket ? snapshot(d.basket) : { lines: 0 }; }
  checks() { return { 'item in basket': (d: BasketData) => (d?.basket?.items || []).length > 0 && !!d.basket!.id, 'id is text': (d: BasketData) => typeof d?.basket?.id === 'string' || d?.basket?.id === undefined }; }
}

export class GetMe extends GraphQLOperation<void, { id: string }, { me?: { id?: string } }> {
  constructor() { super('GetMe'); }
  variables() { return {}; }
  parse(d: { me?: { id?: string } }) { return { id: d.me!.id! }; }
}
