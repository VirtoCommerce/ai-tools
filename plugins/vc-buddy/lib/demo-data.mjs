// Demo products for a new test environment, read from another test storefront: the category tree for the catalog tools'
// setup_catalog, the product rows for save_products, and the main pictures. Pure parts; bin/demo-data.mjs does the I/O.
const TYPES = { SHORT_TEXT: "short_text", LONG_TEXT: "long_text", NUMBER: "number", INTEGER: "integer", BOOLEAN: "boolean", DATE_TIME: "date_time" };
const SCOPES = { PRODUCT: "product", VARIATION: "variation" };
// setup_catalog takes this many properties in a call.
const MOST_PROPERTIES = 50;
const TEST_DATA = /\b(test|qa|autotest|dummy|do not (use|delete))\b|AGENT-TEST|test[_-]/i;

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const categoriesOf = (p) => (p.breadcrumbs ?? []).filter((b) => b.typeName === "Category").map((b) => clean(b.title));

export function priceOf(price, currency) {
  const list = price?.list?.amount;
  if (!(list > 0)) return null;
  const sale = price.sale?.amount;
  return { ...(currency === "USD" ? {} : { currency }), list, ...(sale > 0 && sale < list ? { sale } : {}) };
}

export function usable(p) {
  const path = categoriesOf(p);
  return Boolean(p.code && p.price?.list?.amount > 0 && p.images?.length && path.length && !p.isConfigurable && !p.masterVariation)
    && ![p.name, ...path].some((t) => TEST_DATA.test(t) || t.includes(">"));
}

// Whole categories rather than single products from everywhere: a category page needs several products to look real.
export function pick(products, count) {
  const groups = new Map();
  for (const p of new Map(products.filter(usable).map((x) => [x.code, x])).values()) {
    const path = categoriesOf(p).join(" > ");
    groups.set(path, [...(groups.get(path) ?? []), p]);
  }
  const share = Math.max(4, Math.ceil(count / 5));
  return [...groups.values()].sort((a, b) => b.length - a.length).flatMap((g) => g.slice(0, share)).slice(0, count);
}

function valuesOf(properties) {
  const all = new Map();
  for (const x of properties ?? []) {
    if (!TYPES[x.propertyValueType] || !SCOPES[x.propertyType] || !/^\w+$/.test(x.name) || x.value === null || x.value === "" || TEST_DATA.test(x.name)) continue;
    const seen = all.get(x.name) ?? { ...x, values: [] };
    if (!seen.values.includes(x.value)) seen.values.push(x.value);
    all.set(x.name, seen);
  }
  return all;
}

const fileOf = (url) => decodeURIComponent(new URL(url).pathname.split("/").pop()).replace(/[^\w.-]/g, "_");

/** What the tools take: `categories` for setup_catalog, `rows` for save_products, `images` to download and upload. */
export function build(products, { currency = "USD" } = {}) {
  const items = products.flatMap((p) => [{ item: p }, ...(p.variations ?? []).filter((v) => v.code && v.code !== p.code).map((v) => ({ item: v, parent: p }))])
    .map((x) => ({ ...x, path: categoriesOf(x.parent ?? x.item), values: valuesOf(x.item.properties) }));

  const properties = new Map();
  for (const { path, values } of items) {
    for (const [name, x] of values) {
      const key = `${path[0]}\n${name}`;
      const known = properties.get(key) ?? { root: path[0], name, label: clean(x.label), type: TYPES[x.propertyValueType], scope: SCOPES[x.propertyType], used: 0, many: false };
      known.used += 1;
      known.many ||= x.values.length > 1 || x.multivalue;
      properties.set(key, known);
    }
  }
  const kept = [...properties.values()].sort((a, b) => b.used - a.used).slice(0, MOST_PROPERTIES);
  const find = (root, name) => kept.find((x) => x.root === root && x.name === name);

  const categories = [];
  for (const { path } of items) {
    let level = categories;
    for (const name of path) {
      let node = level.find((c) => c.name === name);
      if (!node) level.push(node = { name, children: [] });
      level = node.children;
    }
  }
  for (const root of categories) {
    root.properties = kept.filter((x) => x.root === root.name).map((x) => ({
      name: x.name, ...(x.label && x.label !== x.name ? { display_name: x.label } : {}), type: x.type,
      ...(x.many ? { multivalue: true } : {}), ...(x.scope === "variation" ? { applies_to: "variation" } : {}),
    }));
  }

  const images = [];
  const rows = items.map(({ item, parent, path, values }) => {
    const picture = item.images?.[0]?.url;
    const file = picture ? fileOf(picture) : null;
    if (file) images.push({ sku: item.code, url: picture, file });
    const own = [...values].filter(([name]) => find(path[0], name)).map(([name, x]) => [name, find(path[0], name).many ? x.values : x.values[0]]);
    const description = clean(item.description?.content);
    const price = priceOf(item.price, currency);
    return {
      sku: item.code, name: clean(item.name), category: path.join(" > "),
      ...(parent ? { parent_sku: parent.code } : {}), ...(description ? { description } : {}),
      ...(own.length ? { properties: Object.fromEntries(own) } : {}),
      active: true, buyable: true, ...(price ? { price } : {}), stock: [{ quantity: 100 }], ...(file ? { images: [file] } : {}),
    };
  });
  return { categories, rows, images };
}

/** Prices for the products an environment already has: matched by id, else by SKU. */
export function priceRows(target, source, currency = "USD") {
  const byId = new Map(source.map((p) => [p.id, p]));
  const bySku = new Map(source.map((p) => [p.code, p]));
  return target.flatMap((p) => {
    const price = priceOf((byId.get(p.id) ?? bySku.get(p.code))?.price, currency);
    return price ? [{ sku: p.code, price }] : [];
  });
}
