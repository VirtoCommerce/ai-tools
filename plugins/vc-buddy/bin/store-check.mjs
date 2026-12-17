#!/usr/bin/env node
// Whether a backend has a store the local storefront can open: asks the platform the same boot question the
// storefront asks (pageContext for the dev server's domain, which falls back to the platform's default store).
//   node store-check.mjs <backend url>   → { state: "ok" | "no-store" | "unreachable", storeId, detail }
// Exit 0 ok, 1 no store, 3 unreachable. Read-only.
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const QUERY = 'query { pageContext(domain: "localhost:3000") { store { storeId storeName } } }';

export function verdict(status, body) {
  let json = null;
  try {
    json = JSON.parse(body);
  } catch {
    // not JSON: an HTML error page, a proxy
  }
  const store = json?.data?.pageContext?.store;
  if (store?.storeId) return { state: "ok", storeId: store.storeId, detail: store.storeName ?? "" };
  const error = json?.errors?.[0];
  // A platform without the store answers with a null reference in the page context handler, or an empty store.
  if (json && (json.data?.pageContext === null || json.data?.pageContext?.store === null || /NULL_REFERENCE/.test(error?.extensions?.code ?? "")))
    return { state: "no-store", storeId: null, detail: error?.message ?? "the platform has no store for this storefront" };
  return { state: "unreachable", storeId: null, detail: error?.message ?? `HTTP ${status}` };
}

export async function checkStore(url, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(new URL("/graphql", url).href, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: QUERY }),
      signal: AbortSignal.timeout(30000),
    });
    return verdict(res.status, await res.text());
  } catch (err) {
    return { state: "unreachable", storeId: null, detail: String(err.message) };
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  const url = process.argv[2];
  const r = url ? await checkStore(url) : { state: "unreachable", storeId: null, detail: "usage: store-check.mjs <backend url>" };
  process.stdout.write(`${JSON.stringify(r)}\n`);
  process.exitCode = { ok: 0, "no-store": 1 }[r.state] ?? 3;
}
