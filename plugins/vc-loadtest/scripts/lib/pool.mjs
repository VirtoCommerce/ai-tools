// scripts/lib/pool.mjs — the account pool model.json names, in either shape of the harness (one reader for all).
//
// A harness from D-084 on keeps ONE pool every group draws from: top-level `accounts: { prefix, domain, ranges:
// [{ from, to }, …] }` (each VU walks its own stripe of it). An older harness — a client's may still be one — keeps a
// range per group: `groups.<G>.accounts: { prefix, domain, from, to }`. poolOf reads both and returns one shape, so no
// caller knows which harness it is reading. Pure; it names accounts, never a password.

const isText = (v) => typeof v === "string" && v.length > 0;
const isRange = (r) => r && Number.isInteger(r.from) && Number.isInteger(r.to) && r.from <= r.to;

/**
 * The pool a model's accounts come from: { prefix, domain, ranges, shared, group }. `shared` is true for the top-level
 * pool (then every group draws from it and `group` is null). In an older harness it is `group`'s own range — the
 * named group, else the first group that declares one. null when the model names no usable pool.
 */
export function poolOf(model, group) {
  const top = model && model.accounts;
  if (top !== undefined && top !== null) {
    if (!isText(top.prefix) || !isText(top.domain) || !Array.isArray(top.ranges) || !top.ranges.length || !top.ranges.every(isRange)) return null;
    return { prefix: top.prefix, domain: top.domain, ranges: top.ranges.map(({ from, to }) => ({ from, to })), shared: true, group: null };
  }
  const groups = (model && model.groups) || {};
  const name = group !== undefined ? group : Object.keys(groups).find((g) => groups[g] && groups[g].accounts);
  const a = name !== undefined && groups[name] ? groups[name].accounts : undefined;
  if (!a || !isText(a.prefix) || !isText(a.domain) || !Number.isInteger(a.from)) return null;
  return { prefix: a.prefix, domain: a.domain, ranges: [{ from: a.from, to: Number.isInteger(a.to) ? a.to : a.from }], shared: false, group: name };
}

/** The pool's first account, as a login. */
export const firstAccount = (pool) => `${pool.prefix}${pool.ranges[0].from}@${pool.domain}`;

/** The pool as one line: JmeterAccount1–500, 951–5000@yopmail.com. */
export const poolLabel = (pool) => `${pool.prefix}${pool.ranges.map((r) => (r.from === r.to ? `${r.from}` : `${r.from}–${r.to}`)).join(", ")}@${pool.domain}`;

/**
 * The walk account (D-032: one of the pool, nowhere else): the first account of the shared pool (D-084), or, in an
 * older harness, of the order-creating group's own range. Pure.
 */
export function walkAccount(model) {
  const entry = Object.entries((model && model.groups) || {}).find(([, g]) => g.orders === "creates") || Object.entries((model && model.groups) || {})[0];
  if (!entry) return null;
  const pool = poolOf(model, entry[0]);
  if (!pool) return null;
  return { group: entry[0], login: firstAccount(pool), pool: poolLabel(pool) };
}
