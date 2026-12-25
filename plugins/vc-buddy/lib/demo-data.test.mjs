import assert from "node:assert/strict";
import { test } from "node:test";
import { build, pick, priceRows, usable } from "./demo-data.mjs";

const crumbs = (...path) => ["Catalog", ...path].map((title, k) => ({ title, typeName: k ? "Category" : "Catalog" }));
const prop = (name, value, more = {}) => ({ name, label: name, multivalue: false, propertyType: "PRODUCT", propertyValueType: "SHORT_TEXT", value, ...more });
const product = (code, more = {}) => ({
  id: `id-${code}`, code, name: `Bolt ${code}`, breadcrumbs: crumbs("Bolts", "Flange"), images: [{ url: `https://x.test/a/${code}%20one.png` }],
  properties: [], price: { list: { amount: 10 }, sale: { amount: 10 } }, variations: [], ...more,
});

test("only products a shopper could buy and that do not look like test data are taken", () => {
  assert.ok(usable(product("A")));
  for (const bad of [{ price: null }, { images: [] }, { breadcrumbs: crumbs() }, { isConfigurable: true }, { masterVariation: { id: "m" } }, { name: "AGENT-TEST bolt" }, { breadcrumbs: crumbs("QA stuff") }])
    assert.ok(!usable(product("A", bad)), JSON.stringify(bad));
});

test("products come as whole categories, each SKU once", () => {
  const many = Array.from({ length: 20 }, (_, k) => product(`A${k}`));
  const few = Array.from({ length: 5 }, (_, k) => product(`B${k}`, { breadcrumbs: crumbs("Wine") }));
  const picked = pick([...many, ...many, ...few], 10);
  assert.equal(new Set(picked.map((p) => p.code)).size, picked.length);
  assert.deepEqual(new Set(picked.map((p) => p.breadcrumbs.at(-1).title)), new Set(["Flange", "Wine"]));
});

test("rows name what the catalog tools take, and every property they use is set up", () => {
  const { categories, rows, images } = build([product("A", {
    price: { list: { amount: 10 }, sale: { amount: 8 } },
    properties: [prop("USE", "Home"), prop("USE", "Work"), prop("Empty", null), prop("Shade", "Red", { propertyValueType: "COLOR" }), prop("Bad name", "x")],
    variations: [{ code: "A-1", name: "Bolt A small", images: [], properties: [prop("SIZE", "S", { propertyType: "VARIATION", label: "Size" })], price: { list: { amount: 5 }, sale: { amount: 5 } } }],
  })]);
  assert.deepEqual(rows[0], { sku: "A", name: "Bolt A", category: "Bolts > Flange", properties: { USE: ["Home", "Work"] }, active: true, buyable: true, price: { list: 10, sale: 8 }, stock: [{ quantity: 100 }], images: ["A_one.png"] });
  assert.deepEqual(rows[1], { sku: "A-1", name: "Bolt A small", category: "Bolts > Flange", parent_sku: "A", properties: { SIZE: "S" }, active: true, buyable: true, price: { list: 5 }, stock: [{ quantity: 100 }] });
  assert.deepEqual(categories, [{
    name: "Bolts", children: [{ name: "Flange", children: [] }],
    properties: [{ name: "USE", type: "short_text", multivalue: true }, { name: "SIZE", display_name: "Size", type: "short_text", applies_to: "variation" }],
  }]);
  assert.deepEqual(images.map((i) => i.sku), ["A"]);
});

test("prices are matched by id, then by SKU, and never invented", () => {
  const target = [{ id: "id-A", code: "other-sku" }, { id: "new", code: "B" }, { id: "none", code: "C" }];
  assert.deepEqual(priceRows(target, [product("A"), product("B")], "EUR"), [
    { sku: "other-sku", price: { currency: "EUR", list: 10 } }, { sku: "B", price: { currency: "EUR", list: 10 } },
  ]);
});
