// scripts/lib/platform-api.mjs — the Virto Commerce platform REST (and one xAPI query) client of `/loadtest-data`.
//
// Spec §5, §5.1 (in the ai-tools repository: docs/superpowers/specs/2026-12-02-vc-loadtest-design.md). The client
// speaks to ONE base URL through an INJECTABLE transport: the bridge tool (scripts/tools/stand.mjs) passes
// fetchTransport(BACK_URL) after checking the host against its pin; the reference cases (scripts/reference/stand.mjs)
// pass a mock stand. A transport receives only a PATH, never a URL, so nothing above it can aim a request elsewhere.
//
// Every request carries `mutating`: true only for a call that changes the stand (a delete, a stock write, a cart
// clear, an index start). Sign-in, searches and the xAPI query are POSTs that change
// nothing, so a transcript can prove "zero mutating calls" (spec §11a item 6).
//
// Request shapes were read from the module sources (vc-platform, vc-module-order/-cart/-inventory/-search/-assets/
// -catalog/-store, dev branch, 2026-12-06) and the knowledge base. A shape that neither confirmed
// is marked `UNCONFIRMED:` next to it — each is an acceptance-runbook check.
//
// Nothing here holds or prints a password: sign-in takes it as an argument and keeps only the bearer token.

/** A failed platform call: status + a short body excerpt (never a request body). */
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * The real transport: global fetch against `baseUrl` (https; http only for a loopback stand). `req` = { method, path, query?, json?, form?,
 * headers? } → { status, json, text }.
 */
export function fetchTransport(baseUrl, { timeoutMs = 120000 } = {}) {
  const base = new URL(baseUrl);
  // https only — except a loopback stand (the local copy, D-040), where nothing leaves the machine.
  const loopback = base.hostname === "localhost" || base.hostname === "127.0.0.1";
  if (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) throw new ApiError(`refusing ${base.protocol} — the stand is reached over https only (http only on localhost)`, 0);
  const origin = base.origin;
  return async (req) => {
    if (!req.path.startsWith("/") || req.path.startsWith("//")) throw new ApiError(`not a path: ${req.path}`, 0);
    const url = new URL(origin + req.path);
    for (const [k, v] of Object.entries(req.query || {})) {
      for (const one of Array.isArray(v) ? v : [v]) if (one !== undefined && one !== null) url.searchParams.append(k, String(one));
    }
    if (url.origin !== origin) throw new ApiError("the request left the pinned origin", 0);
    const headers = { Accept: "application/json", ...(req.headers || {}) };
    let body;
    if (req.json !== undefined) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(req.json);
    } else if (req.form) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(req.form).toString();
    }
    const res = await fetch(url, { method: req.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  };
}

/** A field read in either casing (REST answers in camelCase; some module payloads in PascalCase). */
const pick = (o, name) => (o == null ? undefined : o[name] ?? o[name[0].toUpperCase() + name.slice(1)]);

/** Network failures before a request is sent (tools/stand-whoami.mjs has the same list): nothing reached the stand. */
const NOT_SENT = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_CONNECT$|CERT_|ERR_TLS_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|UNABLE_TO_|FETCH_REFUSED$)/;

const chunks = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};


/**
 * @param {{ transport: Function, batch?: number, pageSize?: number }} opts
 */
export function createPlatformApi({ transport, batch = 50, pageSize = 100 }) {
  let token = null;
  // The admin token's source: a function the CALLER owns (scripts/tools/stand.mjs keeps the credentials in its own
  // closure), so nothing printable here holds a password. Called again once when the platform answers 401.
  let renew = null;

  async function call(req, { ok = [200, 201, 204], as } = {}) {
    const admin = as === undefined;
    let attempt = 0;
    let renewed = false;
    for (;;) {
      const bearer = admin ? token : as;
      const headers = { ...(req.headers || {}) };
      if (bearer) headers.Authorization = `Bearer ${bearer}`;
      let res;
      try {
        res = await transport({ ...req, headers, mutating: !!req.mutating });
      } catch (e) {
        if (!req.mutating && attempt++ < 2) continue;
        throw new ApiError(`${req.method} ${req.path}: ${e.message}`, 0);
      }
      if (ok.includes(res.status)) return res;
      // An expired admin token (a long cleanup or wait outlives it): sign in once more and repeat the call. A 401 on
      // a mutating call means the call was not authorised, so it did not happen and is safe to repeat.
      if (res.status === 401 && admin && renew && !renewed) {
        renewed = true;
        token = await renew();
        if (token) continue;
      }
      if (!req.mutating && res.status >= 500 && attempt++ < 2) continue;
      const excerpt = (res.text || "").replace(/\s+/g, " ").slice(0, 160);
      throw new ApiError(`${req.method} ${req.path} → ${res.status}${excerpt ? `: ${excerpt}` : ""}`, res.status);
    }
  }

  const api = {
    /** Admin sign-in: POST /connect/token grant_type=password (as K6_Platform/pipeline/get-installed-version.ps1). */
    async signIn(username, password) {
      return api.useAdmin(async () => (await api.tokenFor(username, password)).token ?? null);
    },
    /** Sign in as the admin through `getToken` (async () => token | null), kept for one renewal on a 401. */
    async useAdmin(getToken) {
      renew = getToken;
      token = await getToken();
      return token !== null;
    },
    /**
     * ONE password sign-in, never repeated here (five failures lock a shared account): the transport is called directly,
     * so neither a network error nor a 5xx is retried. → { token } | { refused, unknown?, why, code?, reason? }:
     * `refused` = the caller must record it and not try again — the server turned the password down (invalid_grant with
     * no code or login_failed), or the request was sent and no answer came (`unknown`: the stand may have counted it).
     * Any other answer (two_factor_required, user_cannot_login_in_store, a 5xx, …) is a stand matter, not the stored
     * password: not a refusal. The same classification as tools/stand-whoami.mjs. Not stored. A storefront customer
     * signs in the way the harness does (requests/Token.js): with the store id and scope offline_access — without
     * the store id the pool's accounts were refused on vcptcore-loadtest (2026-12-08, 20 of 20) while k6 signed in.
     */
    async tokenFor(username, password, { storeId } = {}) {
      const form = storeId ? { grant_type: "password", scope: "offline_access", username, password, storeId } : { grant_type: "password", username, password };
      let res;
      try {
        res = await transport({ method: "POST", path: "/connect/token", form, headers: {}, mutating: false });
      } catch (e) {
        const code = e?.cause?.code || (e?.name === "TypeError" ? "FETCH_REFUSED" : e?.name) || "network error";
        return NOT_SENT.test(code) ? { why: code } : { refused: true, unknown: true, why: `${code}: no answer, the stand may have counted it` };
      }
      if (res.status === 200 && typeof res.json?.access_token === "string") return { token: res.json.access_token };
      const vcCode = typeof res.json?.code === "string" ? res.json.code : null;
      const desc = typeof res.json?.error_description === "string" ? res.json.error_description.replace(/\s+/g, " ").trim().slice(0, 200) : "";
      const refused = res.json?.error === "invalid_grant" && (!vcCode || vcCode === "login_failed");
      return { refused, why: `HTTP ${res.status}${typeof res.json?.error === "string" ? `: ${res.json.error}${vcCode ? ` / ${vcCode}` : ""}` : ""}`, ...(vcCode ? { code: vcCode } : {}), ...(desc ? { reason: desc } : {}) };
    },

    /** GET /api/platform/diagnostics/systeminfo → { platformVersion, modules: [{ id, version }] }. */
    async systemInfo() {
      const { json } = await call({ method: "GET", path: "/api/platform/diagnostics/systeminfo" });
      return {
        platformVersion: pick(json, "platformVersion") ?? null,
        modules: (pick(json, "installedModules") || []).map((m) => ({ id: pick(m, "id"), version: pick(m, "version") })),
      };
    },

    /** GET /api/platform/settings/{name} → its value (the default when unset); null when the setting is unknown. */
    async setting(name) {
      const res = await call({ method: "GET", path: `/api/platform/settings/${encodeURIComponent(name)}` }, { ok: [200, 204, 404] });
      if (res.status !== 200 || !res.json) return null;
      return res.json.value ?? res.json.defaultValue ?? null;
    },

    /**
     * Every security user whose userName matches `keyword` (POST /api/platform/security/users/search; the keyword
     * matches userName, not email — KB-9560787E). Paged.
     * UNCONFIRMED: the platform's maximum `take` for this search (pageSize 100 is used to stay under any cap).
     */
    async searchUsers(keyword) {
      const users = [];
      for (let skip = 0; ; skip += pageSize) {
        const { json } = await call({ method: "POST", path: "/api/platform/security/users/search", json: { keyword, skip, take: pageSize } });
        const page = json?.users ?? json?.results ?? [];
        for (const u of page) users.push({ id: u.id, userName: u.userName, email: u.email ?? null });
        if (page.length < pageSize || users.length >= (json?.totalCount ?? 0)) break;
      }
      return users;
    },

    /**
     * Orders in `storeId` of the given security-user ids (CustomerId = the user id, spec §5.1), in batches.
     * take 0 counts only. POST /api/order/customerOrders/search { storeIds, customerIds, take, skip, responseGroup }.
     * UNCONFIRMED: responseGroup "WithItems" returns line items with productId + quantity (the order module's
     * CustomerOrderResponseGroup); without it the orders would come back with no items — cleanup refuses that (ORDER_ITEMS_MISSING)
     * rather than skip the stock wait and call an empty release complete.
     * `since` (ISO time, model.json stand.ordersBaselineAt) keeps only orders created at or after it — criteria
     * startDate, which the order search applies to CreatedDate (checked live 2026-12-08: 0 of 7079 after "now").
     */
    async countOrders(storeId, customerIds, { since = null } = {}) {
      let total = 0;
      for (const ids of chunks(customerIds, batch)) {
        const { json } = await call({ method: "POST", path: "/api/order/customerOrders/search", json: { storeIds: [storeId], customerIds: ids, take: 0, skip: 0, ...(since ? { startDate: since } : {}) } });
        total += json?.totalCount ?? 0;
      }
      return total;
    },
    /**
     * Every order of the store created at or after `since`, whoever placed it, with its items (the caller keeps only the
     * pool's): one search instead of one per batch of the pool's ~4 500 accounts. POST /api/order/customerOrders/search
     * { storeIds, startDate, take, skip, responseGroup: "WithItems" }.
     */
    async ordersSince(storeId, since) {
      const orders = [];
      for (let skip = 0; ; skip += pageSize) {
        const { json } = await call({ method: "POST", path: "/api/order/customerOrders/search", json: { storeIds: [storeId], startDate: since, take: pageSize, skip, responseGroup: "WithItems" } });
        const page = json?.results ?? [];
        for (const o of page) {
          orders.push({
            id: o.id, number: o.number ?? null, storeId: o.storeId ?? null, customerId: o.customerId ?? null, createdDate: o.createdDate ?? null,
            items: (o.items || []).map((i) => ({ productId: i.productId, quantity: Number(i.quantity) || 0 })),
          });
        }
        if (page.length < pageSize) break;
      }
      return orders;
    },
    async listOrders(storeId, customerIds, { since = null } = {}) {
      const orders = [];
      for (const ids of chunks(customerIds, batch)) {
        for (let skip = 0; ; skip += pageSize) {
          const { json } = await call({ method: "POST", path: "/api/order/customerOrders/search", json: { storeIds: [storeId], customerIds: ids, take: pageSize, skip, responseGroup: "WithItems", ...(since ? { startDate: since } : {}) } });
          const page = json?.results ?? [];
          for (const o of page) {
            orders.push({
              id: o.id, number: o.number ?? null, storeId: o.storeId ?? null, customerId: o.customerId ?? null, createdDate: o.createdDate ?? null,
              items: (o.items || []).map((i) => ({ productId: i.productId, quantity: Number(i.quantity) || 0 })),
            });
          }
          if (page.length < pageSize) break;
        }
      }
      return orders;
    },
    /**
     * Hard-delete ONE order: DELETE /api/order/customerOrders?ids=<id>. 204 = deleted or already gone (the controller
     * skips an unknown id); 403 = refused (spec §5.1: one id per request, so a refusal names its order).
     */
    async deleteOrder(id) {
      const res = await call({ method: "DELETE", path: "/api/order/customerOrders", query: { ids: id }, mutating: true }, { ok: [200, 204, 403] });
      return res.status === 403 ? "refused" : "deleted";
    },

    /**
     * Product ids of the catalog's stock-tracked products, from the DB (not the index, which may be the broken part):
     * POST /api/catalog/listentries { catalogId, searchInChildren, searchInVariations, onlyWithTrackingInventory }.
     * UNCONFIRMED: the result array is `listEntries` with `type: "product"`, and onlyWithTrackingInventory filters
     * products (CatalogListEntrySearchCriteria has the field).
     */
    async trackedProductIds(catalogId) {
      const ids = [];
      for (let skip = 0; ; skip += pageSize) {
        const { json } = await call({ method: "POST", path: "/api/catalog/listentries", json: { catalogId, searchInChildren: true, searchInVariations: true, onlyWithTrackingInventory: true, skip, take: pageSize } });
        const page = json?.listEntries ?? json?.results ?? [];
        for (const e of page) if (String(e.type || "").toLowerCase() === "product") ids.push(e.id);
        if (page.length < pageSize) break;
      }
      return ids;
    },
    /**
     * Which of `productIds` track inventory: POST /api/catalog/products/plenty?respGroup=ItemInfo → trackInventory.
     * UNCONFIRMED: ItemInfo carries trackInventory.
     */
    async trackedAmong(productIds) {
      const tracked = new Set();
      for (const ids of chunks(productIds, batch)) {
        const { json } = await call({ method: "POST", path: "/api/catalog/products/plenty", query: { respGroup: "ItemInfo" }, json: ids });
        for (const p of json || []) if (p.trackInventory !== false) tracked.add(p.id);
      }
      return tracked;
    },

    /** The store's main warehouse: GET /api/stores/{id} → mainFulfillmentCenterId. */
    async mainWarehouse(storeId) {
      const { json } = await call({ method: "GET", path: `/api/stores/${encodeURIComponent(storeId)}` });
      return json?.mainFulfillmentCenterId ?? null;
    },

    /**
     * Inventory records of the products, every warehouse: POST /api/inventory/search { productIds, take }.
     * Returns [{ id, productId, fulfillmentCenterId, inStockQuantity, reservedQuantity, record }].
     */
    async inventories(productIds) {
      const out = [];
      for (const ids of chunks(productIds, batch)) {
        for (let skip = 0; ; skip += pageSize) {
          const { json } = await call({ method: "POST", path: "/api/inventory/search", json: { productIds: ids, skip, take: pageSize } });
          const page = json?.results ?? [];
          for (const r of page) out.push({ id: r.id ?? null, productId: r.productId, fulfillmentCenterId: r.fulfillmentCenterId, inStockQuantity: Number(r.inStockQuantity) || 0, reservedQuantity: Number(r.reservedQuantity) || 0, record: r });
          if (page.length < pageSize) break;
        }
      }
      return out;
    },
    /**
     * Write ABSOLUTE stock: PUT /api/inventory/plenty with full InventoryInfo objects (read-modify-write).
     * `writes` = [{ record?: <existing record>, productId, fulfillmentCenterId, inStockQuantity }].
     * UNCONFIRMED: plenty creates a record for a product with none in that warehouse.
     */
    async setStock(writes) {
      for (const part of chunks(writes, batch)) {
        const body = part.map((w) => ({ ...(w.record || {}), productId: w.productId, fulfillmentCenterId: w.fulfillmentCenterId, inStockQuantity: w.inStockQuantity }));
        await call({ method: "PUT", path: "/api/inventory/plenty", json: body, mutating: true });
      }
      return writes.length;
    },

    /**
     * Carts of the users in the store that hold items: POST /api/carts/search { storeId, customerIds, hasLineItems }.
     * Returns [{ id, customerId, name, type, itemsCount }].
     */
    async cartsWithItems(storeId, customerIds) {
      const carts = [];
      for (const ids of chunks(customerIds, batch)) {
        for (let skip = 0; ; skip += pageSize) {
          const { json } = await call({ method: "POST", path: "/api/carts/search", json: { storeId, customerIds: ids, hasLineItems: true, skip, take: pageSize } });
          const page = json?.results ?? [];
          for (const c of page) carts.push({ id: c.id, customerId: c.customerId, name: c.name ?? null, type: c.type ?? null, itemsCount: c.itemsCount ?? (c.items || []).length });
          if (page.length < pageSize) break;
        }
      }
      return carts;
    },
    /** Remove every item, keep the cart (spec §5.1): DELETE /api/carts/{id}/items. */
    async clearCart(cartId) {
      await call({ method: "DELETE", path: `/api/carts/${encodeURIComponent(cartId)}/items`, mutating: true });
    },

    /**
     * POST /api/platform/pushnotifications { ids, take } → [{ id, finished, errorCount, errors, downloadUrl }].
     * Push notifications live in memory per instance (spec §5.1), so an id may be invisible from the answering
     * instance: callers treat "not seen" as unknown, never as done.
     * UNCONFIRMED: PushNotificationSearchResult lists them under `notifyEvents`.
     */
    async notifications(ids) {
      const { json } = await call({ method: "POST", path: "/api/platform/pushnotifications", json: { ids, take: ids.length || 1 } });
      return (json?.notifyEvents ?? json?.results ?? []).map((n) => ({
        id: n.id, finished: n.finished ?? null, errorCount: n.errorCount ?? (n.errors || []).length, errors: n.errors || [], downloadUrl: n.downloadUrl ?? null,
      }));
    },

    /**
     * Rebuild the product index: POST /api/search/indexes/index [{ documentType: "Product", deleteExistingIndex: false }]
     * → IndexProgressPushNotification (id). GET /api/search/indexes → [{ documentType, lastIndexationDate }].
     */
    async startIndex(documentType) {
      const { json } = await call({ method: "POST", path: "/api/search/indexes/index", mutating: true, json: [{ documentType, deleteExistingIndex: false }] });
      return json?.id ?? null;
    },
    async indexStates() {
      const { json } = await call({ method: "GET", path: "/api/search/indexes" });
      return (json || []).map((s) => ({ documentType: s.documentType, lastIndexationDate: s.lastIndexationDate ?? null, count: s.indexedDocumentsCount ?? null }));
    },

    /**
     * The scenarios' own search (K6_Platform/load-tests/graphql/SearchProducts.graphql + requests/SearchProducts.js
     * filter), as the account `accountToken` signed in: first 16 in-stock products for `query`.
     */
    async xapiSearch({ accountToken, storeId, userId, cultureName, currencyCode, catalogId, query }) {
      const gql = "query LoadtestStandCheck($storeId: String!, $userId: String!, $currencyCode: String!, $cultureName: String, $filter: String, $first: Int, $query: String) { products(storeId: $storeId, userId: $userId, currencyCode: $currencyCode, cultureName: $cultureName, filter: $filter, first: $first, query: $query) { totalCount items { id availabilityData { isInStock availableQuantity } } } }";
      const filter = `category.subtree:${catalogId} price.${currencyCode}:(0 TO) inStock_variations:true`;
      const { json } = await call({ method: "POST", path: "/graphql", json: { query: gql, variables: { storeId, userId, currencyCode, cultureName, filter, first: 16, query } } }, { as: accountToken });
      if (json?.errors?.length) throw new ApiError(`xAPI products: ${json.errors[0].message}`, 200);
      const p = json?.data?.products;
      return { totalCount: p?.totalCount ?? 0, items: (p?.items || []).map((i) => ({ id: i.id, isInStock: !!i.availabilityData?.isInStock, availableQuantity: Number(i.availabilityData?.availableQuantity) || 0 })) };
    },
  };
  return api;
}
