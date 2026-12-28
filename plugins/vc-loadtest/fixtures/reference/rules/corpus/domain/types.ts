// Fixture (synthetic): the domain types of a harness v2 sprint zone — types only.
export interface Item { id: string; slug: string; isAvailable: boolean; price: number }
export interface Basket { id?: string; lines: number; ids?: string[]; errors?: Array<{ code?: string; message?: string }> }
export type Kind = 'click' | 'add';
