#!/usr/bin/env node
// Demo data for a new test environment, read from another test storefront's /graphql as an anonymous visitor.
//   products <source url> [--count 30] [--query <words>]   → categories.json, products.json and the pictures
//   prices <source url> --for <target url>                 → products.json with prices for the target's own products
// Both: [--store B2B-store] [--currency USD]. Prints the folder and what is in it; hooks/file-hook.mjs sends the files.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { build, pick, priceRows } from "../lib/demo-data.mjs";
import { demoDataDir } from "../hooks/file-hook.mjs";

const PRICE = "price { list { amount } sale { amount } }";
const PROPS = "properties { name label multivalue propertyType propertyValueType value }";
const FULL = `id code name isConfigurable masterVariation { id } breadcrumbs { title typeName } images { url } description { content } ${PROPS} ${PRICE}
  variations { code name images { url } ${PROPS} ${PRICE} }`;
// The platform takes requests up to 1 MB by default, and base64 makes a picture a third bigger.
const LARGEST_IMAGE = 700 * 1024;

async function ask(url, query, variables) {
  const res = await fetch(new URL("/graphql", url), {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30000),
  });
  const body = await res.json().catch(() => null);
  if (!body?.data?.products) throw new Error(`${new URL(url).host}: ${body?.errors?.[0]?.message ?? `HTTP ${res.status}`}`);
  return body.data.products;
}
const page = (url, { store, currency }, fields, first, after, extra = {}) => ask(url,
  `query($s: String!, $c: String, $f: Int, $a: String, $q: String, $ids: [String]) { products(storeId: $s, cultureName: "en-US", currencyCode: $c, first: $f, after: $a, query: $q, productIds: $ids) { totalCount items { ${fields} } } }`,
  { s: store, c: currency, f: first, a: String(after), ...extra });

const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, k) => list.slice(k * size, (k + 1) * size));

async function download(images, dir) {
  const missing = [];
  for (const batch of chunks(images, 8)) {
    await Promise.all(batch.map(async (image) => {
      try {
        const res = await fetch(image.url, { signal: AbortSignal.timeout(30000) });
        const bytes = Buffer.from(await res.arrayBuffer());
        if (!res.ok || !/^image\/(jpeg|png|gif|webp)/.test(res.headers.get("content-type") ?? "") || bytes.length > LARGEST_IMAGE) throw new Error("not usable");
        mkdirSync(join(dir, image.sku), { recursive: true });
        writeFileSync(join(dir, image.sku, image.file), bytes);
      } catch {
        missing.push(image);
      }
    }));
  }
  return missing;
}

try {
  const { positionals: [cmd, source], values: o } = parseArgs({
    allowPositionals: true,
    options: { count: { type: "string", default: "30" }, query: { type: "string" }, for: { type: "string" }, store: { type: "string", default: "B2B-store" }, currency: { type: "string", default: "USD" } },
  });
  if (!source || !["products", "prices"].includes(cmd) || (cmd === "prices" && !o.for)) throw new Error("usage: demo-data.mjs products <source url> [--count 30] [--query <words>] | prices <source url> --for <target url>  [--store B2B-store] [--currency USD]");
  const dir = join(demoDataDir(), cmd);
  let result;
  let files = {};
  if (cmd === "products") {
    const count = Math.min(Number(o.count) || 30, 200);
    const extra = o.query ? { q: o.query } : {};
    const { totalCount } = await page(source, o, "id", 1, 0, extra);
    const starts = [...new Set(Array.from({ length: 8 }, (_, k) => Math.floor((Math.min(totalCount, 9000) * k) / 8)))];
    const pages = await Promise.all(starts.map((a) => page(source, o, FULL, 50, a, extra)));
    const { categories, rows, images } = build(pick(pages.flatMap((p) => p.items), count), { currency: o.currency });
    if (!rows.length) throw new Error("no product with a price and a picture found there: try another --query or another environment");
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    const missing = await download(images, dir);
    for (const m of missing) delete rows.find((r) => r.sku === m.sku).images;
    files = { "categories.json": categories, "products.json": rows };
    result = { products: rows.filter((r) => !r.parent_sku).length, variations: rows.filter((r) => r.parent_sku).length, categories: [...new Set(rows.map((r) => r.category))], images: rows.filter((r) => r.images).map((r) => ({ sku: r.sku, image_file: join(dir, r.sku, r.images[0]) })) };
  } else {
    const { totalCount } = await page(o.for, o, "id", 1, 0);
    const pagesOf = (n) => Array.from({ length: Math.ceil(Math.min(n, 5000) / 50) }, (_, k) => k * 50);
    const target = [];
    for (const batch of chunks(pagesOf(totalCount), 6)) target.push(...(await Promise.all(batch.map((a) => page(o.for, o, "id code", 50, a)))).flatMap((p) => p.items));
    const known = [];
    for (const batch of chunks(chunks(target.map((p) => p.id), 50), 6)) known.push(...(await Promise.all(batch.map((ids) => page(source, o, `id code ${PRICE}`, 50, 0, { ids })))).flatMap((p) => p.items));
    const rows = priceRows(target, known, o.currency);
    if (!rows.length) throw new Error("that environment has no prices for these products");
    mkdirSync(dir, { recursive: true });
    files = { "products.json": rows };
    result = { products: target.length, priced: rows.length };
  }
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), `${JSON.stringify(content, null, 1)}\n`);
  console.log(JSON.stringify({ ok: true, folder: dir, ...result }));
} catch (e) {
  console.log(JSON.stringify({ ok: false, error: e.message }));
  process.exitCode = 1;
}
