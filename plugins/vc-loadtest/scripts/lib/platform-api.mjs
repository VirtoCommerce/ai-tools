// scripts/lib/platform-api.mjs — the Virto Commerce platform REST (and one xAPI query) client of `/loadtest-stand`.
//
// Spec §5, §5.1 (in the ai-tools repository: docs/superpowers/specs/2026-12-02-vc-loadtest-design.md). The client
// speaks to ONE base URL through an INJECTABLE transport: the bridge tool (scripts/tools/stand.mjs) passes
// fetchTransport(BACK_URL) after checking the host against its pin; the reference cases (scripts/reference/stand.mjs)
// pass a mock stand. A transport receives only a PATH, never a URL, so nothing above it can aim a request elsewhere.
//
// Every request carries `mutating`: true only for a call that changes the stand (a delete, a stock write, a cart
// clear, an upload, an export/import/index start). Sign-in, searches and the xAPI query are POSTs that change
// nothing, so a transcript can prove "zero mutating calls" (spec §11a item 6).
//
// Request shapes were read from the module sources (vc-platform, vc-module-order/-cart/-inventory/-search/-assets/
// -catalog/-store/-backup-restore, dev branch, 2026-12-06) and the knowledge base. A shape that neither confirmed
// is marked `UNCONFIRMED:` next to it — each is an acceptance-runbook check.
//
// Nothing here holds or prints a password: sign-in takes it as an argument and keeps only the bearer token.
import { inflateRawSync } from "node:zlib";

/** A failed platform call: status + a short body excerpt (never a request body). */
export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

/**
 * The real transport: global fetch against `baseUrl` (https only). `req` = { method, path, query?, json?, form?,
 * multipart?, headers?, raw? } → { status, json, text, bytes }.
 */
export function fetchTransport(baseUrl, { timeoutMs = 120000 } = {}) {
  const base = new URL(baseUrl);
  if (base.protocol !== "https:") throw new ApiError(`refusing ${base.protocol} — the stand is reached over https only`, 0);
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
    } else if (req.multipart) {
      const fd = new FormData();
      fd.append("file", new Blob([req.multipart.bytes], { type: "application/zip" }), req.multipart.name);
      body = fd;
    }
    const res = await fetch(url, { method: req.method, headers, body, redirect: "manual", signal: AbortSignal.timeout(timeoutMs) });
    if (req.raw) return { status: res.status, bytes: Buffer.from(await res.arrayBuffer()) };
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

const chunks = (arr, n) => {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
};

/** A field read in either casing (the export JSON's casing is unconfirmed; REST answers in camelCase). */
const pick = (o, name) => (o == null ? undefined : o[name] ?? o[name[0].toUpperCase() + name.slice(1)]);

/**
 * @param {{ transport: Function, batch?: number, pageSize?: number }} opts
 */
export function createPlatformApi({ transport, batch = 50, pageSize = 100 }) {
  let token = null;

  async function call(req, { ok = [200, 201, 204], as = token } = {}) {
    const headers = { ...(req.headers || {}) };
    if (as) headers.Authorization = `Bearer ${as}`;
    let attempt = 0;
    for (;;) {
      let res;
      try {
        res = await transport({ ...req, headers, mutating: !!req.mutating });
      } catch (e) {
        if (!req.mutating && attempt++ < 2) continue;
        throw new ApiError(`${req.method} ${req.path}: ${e.message}`, 0);
      }
      if (ok.includes(res.status)) return res;
      if (!req.mutating && res.status >= 500 && attempt++ < 2) continue;
      const excerpt = (res.text || "").replace(/\s+/g, " ").slice(0, 160);
      throw new ApiError(`${req.method} ${req.path} → ${res.status}${excerpt ? `: ${excerpt}` : ""}`, res.status);
    }
  }

  const api = {
    /** Admin sign-in: POST /connect/token grant_type=password (as K6_Platform/pipeline/get-installed-version.ps1). */
    async signIn(username, password) {
      token = await api.tokenFor(username, password);
      return token !== null;
    },
    /** A token for any account, or null when the platform refuses it (400/401). Not stored. */
    async tokenFor(username, password) {
      const res = await call({ method: "POST", path: "/connect/token", form: { grant_type: "password", username, password } }, { ok: [200, 400, 401], as: null });
      return res.status === 200 && res.json?.access_token ? res.json.access_token : null;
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
     * CustomerOrderResponseGroup); without it the release sum would be empty and the stock wait would time out.
     */
    async countOrders(storeId, customerIds) {
      let total = 0;
      for (const ids of chunks(customerIds, batch)) {
        const { json } = await call({ method: "POST", path: "/api/order/customerOrders/search", json: { storeIds: [storeId], customerIds: ids, take: 0, skip: 0 } });
        total += json?.totalCount ?? 0;
      }
      return total;
    },
    async listOrders(storeId, customerIds) {
      const orders = [];
      for (const ids of chunks(customerIds, batch)) {
        for (let skip = 0; ; skip += pageSize) {
          const { json } = await call({ method: "POST", path: "/api/order/customerOrders/search", json: { storeIds: [storeId], customerIds: ids, take: pageSize, skip, responseGroup: "WithItems" } });
          const page = json?.results ?? [];
          for (const o of page) {
            orders.push({
              id: o.id, number: o.number ?? null, storeId: o.storeId ?? null, customerId: o.customerId ?? null,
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
     * Blobs in a folder whose name matches: GET /api/assets?folderUrl=&keyword= → [{ name, url }].
     * UNCONFIRMED: BlobEntrySearchResult lists them under `results` with `name`.
     */
    async listAssets(folderUrl, keyword) {
      const { json } = await call({ method: "GET", path: "/api/assets", query: { folderUrl, keyword } });
      return (json?.results ?? []).map((b) => ({ name: b.name, url: b.url ?? null }));
    },
    /** Multipart upload: POST /api/assets?folderUrl=<folder> (spec §5.1). */
    async uploadAsset(folderUrl, name, bytes) {
      const { json } = await call({ method: "POST", path: "/api/assets", query: { folderUrl }, multipart: { name, bytes }, mutating: true });
      return (Array.isArray(json) ? json : []).map((b) => ({ name: b.name, url: b.url ?? null }));
    },

    /** GET /api/platform/export/manifest/new — export must carry it, or the job fails (KB-8AD383A4). */
    async newExportManifest() {
      return (await call({ method: "GET", path: "/api/platform/export/manifest/new" })).json;
    },
    /**
     * Start the golden export (spec §5): POST /api/platform/export { modules: ["VirtoCommerce.Inventory"],
     * exportManifest, passwordProtect: false, handle*: false } → { notification, password }.
     * passwordProtect:false: the ZIP holds stock numbers only, and a password would need a third secret in the stand
     * task (KB-0B4DAD09: a protected backup restores only with the one-time password from this response).
     */
    async startExport(exportManifest, modules) {
      const { json } = await call({ method: "POST", path: "/api/platform/export", mutating: true, json: { modules, exportManifest, passwordProtect: false, handleSecurity: false, handleSettings: false, handleDynamicProperties: false, handleBinaryData: false } });
      return { notificationId: json?.notification?.id ?? null, encrypted: !!json?.password };
    },
    /** GET /api/platform/export/download/{fileName} → the ZIP bytes. */
    async downloadExport(fileName) {
      const res = await call({ method: "GET", path: `/api/platform/export/download/${encodeURIComponent(fileName)}`, raw: true });
      return res.bytes;
    },
    /** GET /api/platform/export/manifest/load?fileUrl=backups/<name> (relative path — KB-17EB4A63). */
    async loadManifest(fileUrl) {
      return (await call({ method: "GET", path: "/api/platform/export/manifest/load", query: { fileUrl } })).json;
    },
    /** POST /api/platform/import { fileUrl, exportManifest, modules, every other section off } → notification id. */
    async startImport(fileUrl, exportManifest, modules) {
      const { json } = await call({ method: "POST", path: "/api/platform/import", mutating: true, json: { fileUrl, exportManifest, modules, handleSecurity: false, handleSettings: false, handleDynamicProperties: false, handleBinaryData: false } });
      return json?.id ?? null;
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

// ── the golden ZIP's inventory, read locally (no stand call) ──

/**
 * The entries of a ZIP (stored or deflated; sizes from the central directory, so data descriptors are fine).
 * Node built-ins only. Throws on an encrypted entry: the golden is exported unencrypted (startExport).
 */
export function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a ZIP (no end of central directory)");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt ZIP central directory");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & 1) throw new Error(`ZIP entry ${name} is encrypted — export the golden ZIP with passwordProtect:false`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    if (method !== 0 && method !== 8) throw new Error(`ZIP entry ${name}: compression method ${method} is not supported`);
    entries.set(name, method === 0 ? Buffer.from(raw) : inflateRawSync(raw));
  }
  return entries;
}

/**
 * The golden stock: Map "<productId>|<fulfillmentCenterId>" → inStockQuantity, from the Inventory module's entry
 * ({ "FulfillmentCenters": [...], "Inventories": [...] } — vc-module-inventory InventoryExportImport.DoExportAsync).
 * UNCONFIRMED: the entry is named "<module id>.json" ("VirtoCommerce.Inventory.json", as KB-8AD383A4 shows for
 * PageBuilder) and its property casing; both casings are read and any entry whose name holds "Inventory" is taken.
 */
export function goldenStock(zipBytes) {
  const entries = readZip(zipBytes);
  const name = [...entries.keys()].find((n) => /virtocommerce\.inventory\.json$/i.test(n)) || [...entries.keys()].find((n) => /inventory/i.test(n) && /\.json$/i.test(n));
  if (!name) throw new Error(`the golden ZIP has no Inventory entry (entries: ${[...entries.keys()].join(", ")})`);
  const doc = JSON.parse(entries.get(name).toString("utf8").replace(/^﻿/, ""));
  const rows = pick(doc, "inventories") || [];
  const stock = new Map();
  for (const r of rows) stock.set(`${pick(r, "productId")}|${pick(r, "fulfillmentCenterId")}`, Number(pick(r, "inStockQuantity")) || 0);
  return { entry: name, stock };
}
