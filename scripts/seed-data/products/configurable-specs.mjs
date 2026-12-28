/**
 * scripts/seed-data/configurable-specs.mjs
 *
 * SINGLE SOURCE OF TRUTH for the configurable-product test fixtures — pure data, NO side
 * effects, so both the seeder (seed-configurable.mjs) and the drift-guard validator
 * (validate-configurable-data.mjs) import it. The seeder creates these on the platform and
 * writes runtime GUIDs to aliases.<env>.json; test-data/products/configurable-products.csv
 * mirrors the business fields (name/slug/price/…) for @td() resolution and carries NO GUIDs.
 *
 * Section options: Product sections list `{ name, price, … }` (an option PRODUCT is created per entry);
 * Text sections may list predefined `{ text }` presets (no product).
 */
export const SPECS = [
  // ---------- base family (date 20260518, catalog SEED-Configurables) ----------
  { csvId: 'CFG-012', family: 'base', name: 'AGENT-TEST-Config-Bike', code: 'AGENT-TEST-CFG-012', basePrice: 100,
    sections: [
      { key: 'A', name: 'Choose Upgrade', type: 'Product', isRequired: false,
        options: [{ name: 'Basic Seat', price: 15 }, { name: 'Premium Seat', price: 45 }, { name: 'Racing Seat', price: 95 }] },
    ] },
  { csvId: 'CFG-013', family: 'base', name: 'AGENT-TEST-Config-Laptop', code: 'AGENT-TEST-CFG-013', basePrice: 999,
    sections: [
      { key: 'A', name: 'RAM', type: 'Product', isRequired: true,
        options: [{ name: '8GB', price: 0 }, { name: '16GB', price: 100 }, { name: '32GB', price: 250 }] },
      { key: 'B', name: 'Storage', type: 'Product', isRequired: true,
        options: [{ name: '256GB SSD', price: 0 }, { name: '512GB SSD', price: 75 }, { name: '1TB SSD', price: 150 }] },
    ] },
  { csvId: 'CFG-014', family: 'base', name: 'AGENT-TEST-Config-Sale-Bike', code: 'AGENT-TEST-CFG-014', basePrice: 250, salePrice: 200,
    sections: [
      { key: 'A', name: 'Handlebars', type: 'Product', isRequired: false,
        options: [{ name: 'Standard', price: 50, salePrice: 40 }, { name: 'Drop Bar', price: 100, salePrice: 80 }] },
    ] },
  { csvId: 'CFG-015', family: 'base', name: 'AGENT-TEST-Config-OOS-Bike', code: 'AGENT-TEST-CFG-015', basePrice: 120,
    sections: [
      { key: 'A', name: 'Frame Color', type: 'Product', isRequired: true,
        options: [
          { name: 'Red', price: 0, stock: 10 }, { name: 'Blue', price: 0, stock: 5 },
          { name: 'Ltd Black', price: 50, stock: 0 }, // OOS option — the point of CFG-015
          { name: 'Silver', price: 25, stock: 8 },
        ] },
    ] },
  { csvId: 'CFG-016', family: 'base', name: 'AGENT-TEST-Config-Checkout-Bike', code: 'AGENT-TEST-CFG-016', basePrice: 150,
    sections: [
      { key: 'A', name: 'Wheels', type: 'Product', isRequired: true,
        options: [{ name: 'Standard', price: 0 }, { name: 'Sport', price: 50 }] },
    ] },
  { csvId: 'CFG-017', family: 'base', name: 'AGENT-TEST-Ring-Txt-Cfg', code: 'AGENT-TEST-CFG-017', basePrice: 150,
    sections: [
      { key: 'A', name: 'Engraving Text', type: 'Text', isRequired: true, allowCustomText: true, maxLength: 30, options: [] },
    ] },
  { csvId: 'CFG-018', family: 'base', name: 'AGENT-TEST-Config-Custom-Jersey', code: 'AGENT-TEST-CFG-018', basePrice: 50,
    sections: [
      { key: 'A', name: 'Size', type: 'Product', isRequired: true,
        options: [{ name: 'Small', price: 0 }, { name: 'Medium', price: 0 }, { name: 'Large', price: 5 }] },
    ] },
  { csvId: 'CFG-019', family: 'base', name: 'AGENT-TEST-Config-Gift-Box', code: 'AGENT-TEST-CFG-019', basePrice: 50,
    sections: [
      { key: 'A', name: 'Gift Message', type: 'Text', isRequired: false, allowCustomText: true, maxLength: 100, options: [] },
    ] },
  { csvId: 'CFG-020', family: 'base', name: 'AGENT-TEST-Config-Phone-Case', code: 'AGENT-TEST-CFG-020', basePrice: 30,
    sections: [
      { key: 'A', name: 'Case Style', type: 'Product', isRequired: true,
        options: [{ name: 'Clear', price: 0 }, { name: 'Matte', price: 5 }, { name: 'Gloss', price: 8 }] },
      { key: 'B', name: 'Accessories', type: 'Product', isRequired: false,
        options: [{ name: 'Ring', price: 10 }, { name: 'Stand', price: 12 }] },
      { key: 'C', name: 'Custom Name', type: 'Text', isRequired: false, allowCustomText: true, maxLength: 20, options: [] },
    ] },
  { csvId: 'CFG-021', family: 'base', name: 'AGENT-TEST-Config-Custom-Bike', code: 'AGENT-TEST-CFG-021', basePrice: 500,
    sections: [
      { key: 'A', name: 'Frame', type: 'Product', isRequired: true,
        options: [{ name: 'Aluminum', price: 0 }, { name: 'Carbon', price: 200 }, { name: 'Steel', price: 50 }] },
      { key: 'B', name: 'Wheels', type: 'Product', isRequired: true,
        options: [{ name: 'Standard', price: 0 }, { name: 'Sport', price: 75 }, { name: 'Pro', price: 150 }] },
      { key: 'C', name: 'Seat', type: 'Product', isRequired: false,
        options: [{ name: 'Basic', price: 0 }, { name: 'Comfort', price: 30 }, { name: 'Racing', price: 60 }] },
    ] },
  // VCST-5735 (/compare v2). The compare table keys its configuration rows `config:<label>`, so two
  // sections that SHARE a display label are the only shape that can show one row overwriting the
  // other. Nothing in the corpus had it: all 22 pre-existing specs carry distinct section names, so
  // the collision was unreachable however many configurables a case put side by side. The two
  // sections are deliberately given DIFFERENT option sets and prices — same label, different
  // content — because identical content would make the two rows indistinguishable even when the
  // implementation is correct, and the case could not tell a collapse from a coincidence.
  { csvId: 'CFG-033', family: 'base', name: 'AGENT-TEST-CFG-Dup-Section-Label', code: 'AGENT-TEST-CFG-033', basePrice: 140,
    sections: [
      { key: 'A', name: 'Finish', type: 'Product', isRequired: true,
        options: [{ name: 'Exterior Matte', price: 0 }, { name: 'Exterior Gloss', price: 15 }] },
      { key: 'B', name: 'Finish', type: 'Product', isRequired: false,
        options: [{ name: 'Interior Walnut', price: 25 }, { name: 'Interior Oak', price: 40 }] },
    ] },
  { csvId: 'CFG-FILE', family: 'base', name: 'AGENT-TEST-Config-FileUpload', code: 'AGENT-TEST-CFG-FILE', basePrice: 80,
    // File-attachment fixture — backs CFG-GQL-055b (VCST-5173 configurationSection type:"File").
    sections: [
      { key: 'A', name: 'Design Upload', type: 'File', isRequired: false, options: [] },
    ] },

  // ---------- conditional family (date 20260519, catalog SEED-Configurables-Cascades) ----------
  { csvId: 'CFG-022', family: 'conditional', name: 'AGENT-TEST-Config-Conditional-Bike', code: 'AGENT-TEST-CFG-022', basePrice: 300,
    sections: [
      { key: 'A', name: 'Frame Type', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Aluminum', price: 0 }, { name: 'Carbon', price: 200 }, { name: 'Steel', price: 50 }] },
      { key: 'B', name: 'Wheel Set', type: 'Product', isRequired: false, dependsOn: 'A',
        options: [{ name: 'Standard', price: 25 }, { name: 'Sport', price: 75 }] },
      { key: 'D', name: 'Frame Color', type: 'Product', isRequired: false, dependsOn: 'A',
        options: [{ name: 'Black', price: 10 }, { name: 'Red', price: 15 }] },
      { key: 'C', name: 'Tire Type', type: 'Product', isRequired: false, dependsOn: 'B',
        options: [{ name: 'Slick', price: 20 }, { name: 'Knobby', price: 35 }] },
    ] },
  { csvId: 'CFG-023', family: 'conditional', name: 'AGENT-TEST-Wedding-Cake-Cond', code: 'AGENT-TEST-CFG-023', basePrice: 81,
    sections: [
      { key: 'Base', name: 'Base', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Top White Bottom White', price: 0 }, { name: 'Top White Bottom Cream', price: 5 }, { name: 'Top Cream Bottom Cream', price: 10 }] },
      { key: 'Creme', name: 'Creme', type: 'Product', isRequired: false, dependsOn: 'Base',
        options: [{ name: 'Buttercreme Peach and Blue', price: 12 }, { name: 'Buttercreme Vanilla', price: 8 }] },
      { key: 'Message', name: 'Message', type: 'Product', isRequired: false, dependsOn: 'Creme',
        options: [{ name: 'Standard Message Tag', price: 12 }, { name: 'Premium Message Tag', price: 20 }] },
      { key: 'Text', name: 'Custom text required', type: 'Text', isRequired: true, dependsOn: 'Message', allowCustomText: true, maxLength: 100, options: [] },
      { key: 'Image', name: 'Image', type: 'File', isRequired: false, dependsOn: 'Message', options: [] },
    ] },
  { csvId: 'CFG-024', family: 'conditional', name: 'AGENT-TEST-Text-Driven-Cond', code: 'AGENT-TEST-CFG-024', basePrice: 200,
    sections: [
      { key: 'A', name: 'Engraving Line 1', type: 'Text', isRequired: true, dependsOn: null, allowCustomText: true, maxLength: 60, options: [] },
      { key: 'B', name: 'Style Pack', type: 'Product', isRequired: false, dependsOn: 'A',
        options: [{ name: 'Classic', price: 30 }, { name: 'Modern', price: 45 }] },
      { key: 'C', name: 'Accessory', type: 'Product', isRequired: false, dependsOn: 'B',
        options: [{ name: 'Bag', price: 20 }, { name: 'Case', price: 25 }] },
    ] },
  { csvId: 'CFG-025', family: 'conditional', name: 'AGENT-TEST-File-Driven-Cond', code: 'AGENT-TEST-CFG-025', basePrice: 180,
    sections: [
      { key: 'A', name: 'Design Upload', type: 'File', isRequired: true, dependsOn: null, options: [] },
      { key: 'B', name: 'Finish Type', type: 'Product', isRequired: false, dependsOn: 'A',
        options: [{ name: 'Matte', price: 15 }, { name: 'Gloss', price: 20 }] },
      { key: 'C', name: 'Notes', type: 'Text', isRequired: false, dependsOn: 'B', allowCustomText: true, maxLength: 200, options: [] },
    ] },
  { csvId: 'CFG-026', family: 'conditional', name: 'AGENT-TEST-Req-File-Child', code: 'AGENT-TEST-CFG-026', basePrice: 150,
    sections: [
      { key: 'A', name: 'Service Plan', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Basic', price: 0 }, { name: 'Premium', price: 50 }] },
      { key: 'B', name: 'ID Proof', type: 'File', isRequired: true, dependsOn: 'A', options: [] },
    ] },
  { csvId: 'CFG-027', family: 'conditional', name: 'AGENT-TEST-Two-Req-Siblings', code: 'AGENT-TEST-CFG-027', basePrice: 120,
    sections: [
      { key: 'A', name: 'Bundle Choice', type: 'Product', isRequired: false, dependsOn: null,
        options: [{ name: 'Bundle A', price: 40 }, { name: 'Bundle B', price: 60 }] },
      { key: 'B', name: 'Size', type: 'Product', isRequired: true, dependsOn: 'A',
        options: [{ name: 'Small', price: 0 }, { name: 'Medium', price: 5 }, { name: 'Large', price: 10 }] },
      { key: 'C', name: 'Color', type: 'Product', isRequired: true, dependsOn: 'A',
        options: [{ name: 'Black', price: 0 }, { name: 'White', price: 0 }, { name: 'Red', price: 5 }] },
    ] },
  { csvId: 'CFG-028', family: 'conditional', name: 'AGENT-TEST-Deep-4-Level-Chain', code: 'AGENT-TEST-CFG-028', basePrice: 300,
    sections: [
      { key: 'A', name: 'Level A', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Opt1', price: 20 }, { name: 'Opt2', price: 40 }] },
      { key: 'B', name: 'Level B', type: 'Product', isRequired: false, dependsOn: 'A', options: [{ name: 'Opt1', price: 10 }] },
      { key: 'C', name: 'Level C', type: 'Product', isRequired: false, dependsOn: 'B', options: [{ name: 'Opt1', price: 10 }] },
      { key: 'D', name: 'Level D', type: 'Product', isRequired: false, dependsOn: 'C', options: [{ name: 'Opt1', price: 10 }] },
      { key: 'E', name: 'Level E', type: 'Product', isRequired: false, dependsOn: 'D', options: [{ name: 'Opt1', price: 10 }] },
    ] },
  { csvId: 'CFG-029', family: 'conditional', name: 'AGENT-TEST-Req-Child-Opt-Parent', code: 'AGENT-TEST-CFG-029', basePrice: 100,
    sections: [
      { key: 'A', name: 'Add Extras', type: 'Product', isRequired: false, dependsOn: null,
        options: [{ name: 'Extra A', price: 25 }, { name: 'Extra B', price: 35 }] },
      { key: 'B', name: 'Extra Type', type: 'Product', isRequired: true, dependsOn: 'A',
        options: [{ name: 'Standard', price: 0 }, { name: 'Premium', price: 15 }] },
    ] },

  // ---------- default family (date 20260527, catalog SEED-Configurables-Default) ----------
  { csvId: 'CFG-030', family: 'default', name: 'AGENT-TEST-CFG-Default-Flat', code: 'AGENT-TEST-CFG-030', basePrice: 100,
    sections: [
      { key: 'A', name: 'Frame Material', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Aluminum', price: 0 }, { name: 'Carbon', price: 200, default: true }, { name: 'Steel', price: 50 }] },
    ] },
  { csvId: 'CFG-031', family: 'default', name: 'AGENT-TEST-CFG-Default-Cond', code: 'AGENT-TEST-CFG-031', basePrice: 150,
    sections: [
      { key: 'A', name: 'Base Choice', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Standard', price: 0, default: true }, { name: 'Deluxe', price: 80 }] },
      { key: 'B', name: 'Add-on', type: 'Product', isRequired: false, dependsOn: 'A',
        options: [{ name: 'Warranty', price: 25, default: true }, { name: 'Case', price: 15 }] },
    ] },

  // ---------- bike family (date 20260527, shares SEED-Configurables-Default) ----------
  { csvId: 'CFG-032', family: 'bike', name: 'AGENT-TEST-CFG-Bike-Flat', code: 'AGENT-TEST-CFG-032', basePrice: 350,
    sections: [
      { key: 'A', name: 'Select one', type: 'Product', isRequired: false, dependsOn: null,
        options: [
          { name: 'Rear wheel, 26", double-wall rim, motorized', price: 88, quantity: 2 },
          { name: '200CC 250CC 4-Stroke Engine Motor', price: 225, quantity: 1 },
          { name: 'Seat', price: 15, quantity: 1 },
          { name: 'Pedals', price: 14, quantity: 1 },
        ] },
    ] },

  // ---------- checklist family (VCST-6027, shares the unified AGENT-TEST-SEED-Configurables catalog) ----------
  // The "Price and delivery" checklist renders one row per VISIBLE section: Done (green
  // `{name} — {value}`, clamped to 2 lines), Required (red, link per type: Text / File / Product),
  // Optional (yellow, "Review"). CFG-023..033 each cover ONE required type, so no page showed all
  // three red link variants at once, and no label was long enough to overflow 2 lines — the clamp
  // was unfalsifiable (SECOND RULE: equal-on-both-sides data). This spec exists to make both
  // decidable; the contract is CHECKLIST_CONTRACT below, enforced by td:validate:cfg.
  //  - LAY: required root Product with NO default, and EVERY option label long. Option order is NOT
  //    controllable: options carry no display order, and on vcst 2026-10-06 both REST and
  //    productConfiguration returned them in neither spec nor creation order. So "make the long one
  //    first" cannot be guaranteed — making all of them long guarantees whichever option lands
  //    selected on load overflows 2 lines. The two differ, so the Done label changes per selection.
  //  - TXT / PHO: required root Text / File — the other two red link variants.
  //  - FIL: required Product revealed by LAY (does a revealed required Product show its link?). All of
  //    its options are SHORT: a Done FIL row is the unclamped contrast to the clamped LAY row.
  //  - ICE / DEC / MSG / ART: optional Product / Product / Text(presets+custom) / File (yellow rows);
  //    ART's section NAME is the long one (an Optional row clamps on the name alone).
  { csvId: 'CFG-034', family: 'checklist', name: 'AGENT-TEST-CFG-Checklist-All-Types', code: 'AGENT-TEST-CFG-034', basePrice: 60,
    sections: [
      { key: 'LAY', name: 'Layers', type: 'Product', isRequired: true, dependsOn: null,
        options: [
          { name: 'Layers Top Chocolate Ganache with Hazelnut Praline / Bottom Dark Chocolate Sponge with Raspberry Coulis', price: 18 },
          { name: 'Layers Top Vanilla Bean Mousse with Salted Caramel Crunch / Bottom Almond Joconde Sponge with Apricot Glaze', price: 14 },
        ] },
      { key: 'TXT', name: 'Text', type: 'Text', isRequired: true, dependsOn: null, allowCustomText: true, maxLength: 50, options: [] },
      { key: 'PHO', name: 'Photo for the cake topper', type: 'File', isRequired: true, dependsOn: null, options: [] },
      { key: 'FIL', name: 'Filling', type: 'Product', isRequired: true, dependsOn: 'LAY',
        options: [{ name: 'Strawberry Jam', price: 6 }, { name: 'Lemon Curd', price: 8 }] },
      { key: 'ICE', name: 'Icing', type: 'Product', isRequired: false, dependsOn: null,
        options: [{ name: 'Buttercream', price: 5 }, { name: 'Fondant', price: 9 }] },
      { key: 'DEC', name: 'Decoration', type: 'Product', isRequired: false, dependsOn: null,
        options: [{ name: 'Fresh Berries', price: 7 }, { name: 'Sugar Flowers', price: 11 }] },
      { key: 'MSG', name: 'Message', type: 'Text', isRequired: false, dependsOn: null, allowCustomText: true, maxLength: 100,
        options: [{ text: 'Happy Birthday!' }, { text: 'Congratulations!' }] },
      { key: 'ART', name: 'AGENT-TEST Additional printed artwork for the box lid and the ribbon card', type: 'File', isRequired: false, dependsOn: null, options: [] },
    ] },
  // ---------- long-list family (VCST-7308, shares the unified AGENT-TEST-SEED-Configurables catalog) ----------
  // vc-frontend PR 2780 renders a Product section with >= 10 options as a TABLE: search (all words, over
  // the option name AND its visible product-property values), a Filters dialog with one group per
  // option-product property that takes several values (values OR-ed inside a group, groups AND-ed,
  // counts follow the search and the OTHER groups) plus a Price group (Included / Extra cost) when
  // both kinds exist, chips + "Reset filters", columns sortable naturally (localeCompare numeric) with
  // Included = 0, and the CHOSEN option kept in its normal position even when it does not match.
  // Every pre-existing spec has <= 4 options per section, so none of that was reachable.
  // Discrimination (SECOND RULE) — each property splits the 20 rows unevenly (no two values of one
  // property share a count, so a count bound to the wrong value is visible), one Brand+Rim pair
  // narrows to a known non-zero count and another yields zero; the search terms hit DIFFERENT row sets
  // through DIFFERENT fields (name only / brand only / size only); priced options are all distinct; a
  // "9" vs "10" name pair sorts differently naturally vs lexically; the default (chosen) option matches
  // neither combo nor the name term, so its pinned row is observable. LONG_LIST_CONTRACT below
  // states these, `longListFacts()` derives what a case asserts, td:validate:cfg enforces both.
  // STATED LIMIT: the $0 options tie on a price sort (Included = 0), and option order is not
  // controllable (KB-A1498A0F) — so the order INSIDE the Included block is undefined; only the first
  // priced row, the last row and the descending first row are facts.
  { csvId: 'CFG-035', family: 'longlist', name: 'AGENT-TEST-CFG-Long-Option-List', code: 'AGENT-TEST-CFG-035', basePrice: 400,
    sections: [
      { key: 'TYR', name: 'Tyre', type: 'Product', isRequired: true, dependsOn: null,
        optionProperties: ['Brand', 'Rim', 'Size'],
        options: [
          { name: 'Trail Grip 9', price: 0, props: { Brand: 'Maxxis', Rim: '29', Size: '2.4' } },
          { name: 'Trail Grip 10', price: 42, props: { Brand: 'Maxxis', Rim: '29', Size: '2.6' } },
          { name: 'Gravel Dash', price: 18, props: { Brand: 'Schwalbe', Rim: '27.5', Size: '2.25' } },
          { name: 'Gravel Dash Pro', price: 27, props: { Brand: 'Schwalbe', Rim: '29', Size: '2.35' } },
          { name: 'Gravel King Lite', price: 0, props: { Brand: 'Continental', Rim: '27.5', Size: '2.4' } },
          { name: 'Mud Claw', price: 31, props: { Brand: 'Maxxis', Rim: '26', Size: '2.4' } },
          { name: 'Mud Claw Plus', price: 46, props: { Brand: 'Maxxis', Rim: '27.5', Size: '2.6' } },
          { name: 'Rock Hopper', price: 24, props: { Brand: 'Continental', Rim: '29', Size: '2.35' } },
          { name: 'Rock Hopper SG', price: 37, props: { Brand: 'Continental', Rim: '29', Size: '2.4' } },
          { name: 'Sand Rider', price: 55, props: { Brand: 'Vittoria', Rim: '27.5', Size: '2.6' } },
          { name: 'Sand Rider XC', price: 49, props: { Brand: 'Vittoria', Rim: '29', Size: '2.35' } },
          { name: 'Desert Fox', price: 21, default: true, props: { Brand: 'Vittoria', Rim: '27.5', Size: '2.4' } },
          { name: 'Root Biter', price: 0, props: { Brand: 'Schwalbe', Rim: '26', Size: '2.35' } },
          { name: 'Root Biter EXO', price: 33, props: { Brand: 'Schwalbe', Rim: '27.5', Size: '2.4' } },
          { name: 'Fast Line', price: 15, props: { Brand: 'Maxxis', Rim: '29', Size: '2.25' } },
          { name: 'Fast Line TR', price: 28, props: { Brand: 'Maxxis', Rim: '27.5', Size: '2.35' } },
          { name: 'Ridge Runner', price: 0, props: { Brand: 'Maxxis', Rim: '26', Size: '2.35' } },
          { name: 'Cloud Tread', price: 40, props: { Brand: 'Schwalbe', Rim: '29', Size: '2.4' } },
          { name: 'Storm Edge', price: 12, props: { Brand: 'Continental', Rim: '26', Size: '2.25' } },
          { name: 'Scorpion Line', price: 64, props: { Brand: 'Pirelli', Rim: '29', Size: '2.6' } },
        ] },
      // A short optional Product section (<= 3 options) — the same page also renders TILES.
      { key: 'VLV', name: 'Valve', type: 'Product', isRequired: false, dependsOn: null,
        options: [{ name: 'Presta Valve', price: 6 }, { name: 'Schrader Valve', price: 4 }] },
    ],
    // What the cases drive (inputs) — every COUNT/ROW they assert is derived by longListFacts().
    longList: {
      section: 'TYR',
      search: { byName: 'Gravel', byBrand: 'Vittoria', bySize: '2.25' },
      narrowCombo: { Brand: ['Maxxis'], Rim: ['29'] },
      zeroCombo: { Brand: ['Pirelli'], Rim: ['26'] },
      // A filter applied on top of a search (Reset filters keeps the search): it must narrow, not empty.
      searchThenFilter: { search: 'byBrand', filters: { Rim: ['27.5'] } },
      naturalPair: ['Trail Grip 9', 'Trail Grip 10'],
    } },
  // ---------- stand-in family (2026-10-13, OPT-IN: `--group standin`) ----------
  // AGENT-TEST stand-ins for the env-native CFG_* fixtures suite 050i consumes (CFG_HOODIE,
  // CFG_REQUIRED_FILE_HOODIE, CFG_OFFROAD_BIKE, CFG_WEDDING_CAKE_CONDITIONS,
  // CFG_VARIATION_CAKE). Those aliases name products that exist only on vcst (some no longer even
  // there), so every other env resolved them to an empty id (REG-2026-10-13-W2, suite 050i).
  // (CFG_FILE_HOODIE needs none: it is bound to the seeder-owned CFG-FILE since VCST-6081.)
  // Each stand-in reproduces the CONTRACT its alias notes + the consuming cases state — section
  // names/types/required/dependsOn and the prices the cases assert on. `aliasOverlay` names the alias
  // and the runtime fields the seeder writes to aliases.<env>.json; `aliasPrices` maps the alias's
  // static price fields (aliases.json) to spec arithmetic, which the drift guard checks.
  //
  // OPT-IN because a default run would also write these overlays on vcst, whose curated aliases
  // point at its native products. Seed them where the native product is absent.
  //
  // Discrimination (SECOND RULE): every Product option is priced and the prices differ, because the
  // option order a section returns is not controllable (kb KB-A1498A0F) and the cases pick
  // `options.0` — a $0 first option would make "deselect lowers the price" undecidable. The sale
  // stand-in keeps list != sale; the variation stand-in keeps var1 != var2, both > 0.
  { csvId: 'CFG-SI-HOODIE', family: 'standin', name: 'AGENT-TEST-CFG-SI-Plain-Hoodie', code: 'AGENT-TEST-CFG-SI-HOODIE', basePrice: 54,
    // Plain Physical product — NO configuration (productConfiguration → 0 sections; cart line → 0 configurationItems).
    aliasOverlay: { alias: 'CFG_HOODIE', fields: { id: 'product' } },
    sections: [] },
  { csvId: 'CFG-SI-REQ-FILE-HOODIE', family: 'standin', name: 'AGENT-TEST-CFG-SI-Req-File-Hoodie', code: 'AGENT-TEST-CFG-SI-REQ-FILE-HOODIE', basePrice: 300, salePrice: 250,
    aliasOverlay: { alias: 'CFG_REQUIRED_FILE_HOODIE', fields: { productId: 'product', fileSectionId: 'section:A' } },
    aliasPrices: { listPrice: 'basePrice', lineItemListPrice: 'basePrice', salePrice: 'salePrice', xapiActualPrice: 'salePrice' },
    sections: [
      { key: 'A', name: 'only File req', type: 'File', isRequired: true, options: [] },
    ] },
  { csvId: 'CFG-SI-OFFROAD-BIKE', family: 'standin', name: 'AGENT-TEST-CFG-SI-Offroad-Bike', code: 'AGENT-TEST-CFG-SI-OFFROAD-BIKE', basePrice: 650,
    aliasOverlay: { alias: 'CFG_OFFROAD_BIKE', fields: { productId: 'product' } },
    aliasPrices: { basePrice: 'basePrice' },
    sections: [
      { key: 'P', name: 'product', type: 'Product', isRequired: false,
        options: [{ name: 'Pedals', price: 10 }, { name: 'Seat', price: 15 }, { name: 'Rear wheel', price: 30 }, { name: 'Engine Motor', price: 55 }] },
      // REQUIRED Text, maxLength 5 (tight boundary) + presets; one preset is longer than maxLength on
      // purpose — maxLength binds custom input only (alias notes).
      { key: 'T', name: 'Text1', type: 'Text', isRequired: true, allowCustomText: true, maxLength: 5,
        options: [{ text: 'TEST_QA' }, { text: 'Try add text more than 5' }, { text: 'New12' }, { text: 'Hi' }] },
    ] },
  { csvId: 'CFG-SI-WEDDING-CAKE', family: 'standin', name: 'AGENT-TEST-CFG-SI-Wedding-Cake-Conditions', code: 'AGENT-TEST-CFG-SI-CAKE', basePrice: 79,
    aliasOverlay: { alias: 'CFG_WEDDING_CAKE_CONDITIONS', fields: { productId: 'product' } },
    aliasPrices: { basePrice: 'basePrice' },
    sections: [
      { key: 'Base', name: 'Base', type: 'Product', isRequired: true, dependsOn: null,
        options: [{ name: 'Top White Bottom White', price: 9 }, { name: 'Top Choc Bottom Choc', price: 14 }] },
      { key: 'Creme', name: 'Creme', type: 'Product', isRequired: false, dependsOn: 'Base',
        options: [{ name: 'Buttercreme Peach', price: 7 }, { name: 'Buttercreme Blue', price: 7.5 }, { name: 'Buttercreme Vanilla', price: 8 }, { name: 'Buttercreme Mocha', price: 9 }] },
      { key: 'Message', name: 'Message', type: 'Product', isRequired: false, dependsOn: 'Creme',
        options: [{ name: 'Standard Message Tag', price: 2 }, { name: 'Premium Message Tag', price: 12 }] },
      { key: 'Text', name: 'Custom text required', type: 'Text', isRequired: true, dependsOn: 'Message', allowCustomText: true, maxLength: 50, options: [] },
      { key: 'Image', name: 'Image', type: 'File', isRequired: false, dependsOn: 'Message', options: [] },
    ] },
  { csvId: 'CFG-SI-VARIATION-CAKE', family: 'standin', name: 'AGENT-TEST-CFG-SI-Variation-Cake', code: 'AGENT-TEST-CFG-SI-VARIATION-CAKE', basePrice: 100,
    // Real product variations (mainProductId = this parent) back the Variation section, whose options[]
    // stay EMPTY — the backend resolves a Variation option by the variation's productId (alias notes,
    // CFG-GQL-033..036). Preview with var1 = basePrice + var1.price.
    variations: [{ key: 'var1', name: 'AGENT-TEST-CFG-SI-Variation-Cake 1', price: 120 }, { key: 'var2', name: 'AGENT-TEST-CFG-SI-Variation-Cake 2', price: 200 }],
    aliasOverlay: { alias: 'CFG_VARIATION_CAKE', fields: { productId: 'product', variationSectionId: 'section:V', textSectionId: 'section:T', var1Id: 'variation:var1', var2Id: 'variation:var2' } },
    aliasPrices: { basePrice: 'basePrice', var1Price: 'variation:var1', var2Price: 'variation:var2', expectedPreviewListPrice_var1: 'basePrice+variation:var1', expectedPreviewListPrice_var2: 'basePrice+variation:var2' },
    sections: [
      { key: 'V', name: 'Variation section 1', type: 'Variation', isRequired: false, options: [] },
      { key: 'T', name: 'Text section 2', type: 'Text', isRequired: false, allowCustomText: true, maxLength: 100, options: [] },
    ] },
];

/** Families a default (no --group / --only) seed run skips — see the stand-in block above. */
export const OPT_IN_FAMILIES = ['standin'];

/**
 * Resolve an `aliasPrices` expression against its spec (PURE): 'basePrice' | 'salePrice' |
 * 'variation:<key>' | '<a>+<b>'. Shared by the drift guard so the arithmetic lives in one place.
 */
export function specPrice(spec, expr) {
  return String(expr).split('+').reduce((sum, term) => {
    const t = term.trim();
    if (t.startsWith('variation:')) return sum + Number((spec.variations || []).find((v) => v.key === t.slice(10))?.price ?? NaN);
    return sum + Number(spec[t] ?? NaN);
  }, 0);
}

/**
 * Non-vacuity contract for CFG-034 (VCST-6027 checklist). Thresholds, not values: the guard fails
 * when the data stops being able to tell a right checklist from a wrong one — e.g. the long label is
 * shortened (clamp no longer observable), a required type disappears (its red link variant cannot be
 * seen), or LAY gains a default (the "no default → which option is picked" question goes away).
 */
export const CHECKLIST_CONTRACT = { csvId: 'CFG-034', longOptionMin: 90, longSectionNameMin: 70, shortOptionMax: 30, minOptions: 2 };

/** Pure: returns a list of contract violations for a spec (empty = discriminating). */
export function checklistContractProblems(spec, c = CHECKLIST_CONTRACT) {
  const out = [];
  if (!spec) return [`${c.csvId}: spec missing`];
  const secs = spec.sections || [];
  const root = (s) => !s.dependsOn;
  for (const t of ['Product', 'Text', 'File']) {
    if (!secs.some((s) => s.type === t && s.isRequired && root(s))) out.push(`no REQUIRED root ${t} section — its red link variant is unobservable`);
    if (!secs.some((s) => s.type === t && !s.isRequired)) out.push(`no OPTIONAL ${t} section — the yellow row is unobservable for ${t}`);
  }
  // Option order is not controllable on the platform, so the long-label property is asserted on EVERY
  // option of the required root Product (order-independent), never on "the first" one.
  const reqProduct = secs.find((s) => s.type === 'Product' && s.isRequired && root(s));
  if (reqProduct) {
    const opts = reqProduct.options || [];
    if (opts.length < c.minOptions) out.push(`${reqProduct.name}: ${opts.length} option(s), needs >= ${c.minOptions}`);
    if (opts.some((o) => o.default)) out.push(`${reqProduct.name}: has a default option — must have none`);
    const short = opts.filter((o) => (o.name || '').length < c.longOptionMin);
    if (short.length) out.push(`${reqProduct.name}: option(s) under ${c.longOptionMin} chars (${short.map((o) => o.name).join(', ')}) — the one selected on load may not overflow 2 lines`);
    if (new Set(opts.map((o) => o.name)).size !== opts.length) out.push(`${reqProduct.name}: duplicate option names — the Done label would not change per selection`);
  }
  const dep = secs.find((s) => s.type === 'Product' && s.isRequired && s.dependsOn && secs.some((p) => p.key === s.dependsOn));
  if (!dep) out.push('no REQUIRED dependent Product section (revealed required row unobservable)');
  else if ((dep.options || []).length < c.minOptions || (dep.options || []).some((o) => (o.name || '').length > c.shortOptionMax)) out.push(`${dep.name}: needs >= ${c.minOptions} options all <= ${c.shortOptionMax} chars — the unclamped Done contrast row`);
  if (!secs.some((s) => (s.name || '').length >= c.longSectionNameMin)) out.push(`no section name >= ${c.longSectionNameMin} chars`);
  const names = secs.map((s) => s.name);
  if (new Set(names).size !== names.length) out.push('duplicate section names — rows would be indistinguishable');
  return out;
}

// ── CFG-035 long option list (VCST-7308) ─────────────────────────────────────
/** Display name of a long-list option product (the seeder creates it under this name). */
export const longListOptionName = (opt) => `AGENT-TEST-${opt.name}`;

/** Non-vacuity thresholds for CFG-035 — the guard fails when the data stops discriminating. */
export const LONG_LIST_CONTRACT = { csvId: 'CFG-035', tableThreshold: 10, minOptions: 20, minPropertyValues: 3, minIncluded: 2, minPriced: 2, maxTileOptions: 3 };

const PRICE_GROUP = 'Price';
const naturalCompare = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });
const asNumber = (v) => { const n = typeof v === 'string' && v.trim() === '' ? NaN : Number(v); return Number.isFinite(n) ? n : undefined; };
/** Storefront value order (vc-frontend configurationOptions.ts compareValues): numbers numerically, text naturally. */
const compareValues = (a, b) => { const x = asNumber(a), y = asNumber(b); return x !== undefined && y !== undefined ? x - y : naturalCompare(a, b); };
const isIncluded = (o) => !(Number(o.price) > 0);
const priceValue = (o) => (isIncluded(o) ? 'included' : 'extra');
const groupValue = (o, group) => (group === PRICE_GROUP ? priceValue(o) : o.props?.[group]);
/** All words, over the option name and its property values (configurationOptions.ts matchesSearch). */
const matchesSearch = (o, term) => {
  const hay = [longListOptionName(o), ...Object.values(o.props || {})].join(' ').toLowerCase();
  return String(term || '').toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};
/** Values OR-ed inside a group, groups AND-ed (configurationOptions.ts matchesFilters). */
const matchesFilters = (o, filters) => Object.entries(filters || {}).every(([g, vals]) => !vals.length || vals.includes(groupValue(o, g)));

/**
 * The facts a CFG-035 case asserts, DERIVED from the spec with the storefront's own rules (PURE) —
 * aliases.json CFG_LONG_LIST carries them as literals and td:validate:cfg fails if they drift from this.
 */
export function longListFacts(spec) {
  const ll = spec.longList;
  const sec = spec.sections.find((s) => s.key === ll.section);
  const opts = sec.options;
  const names = (rows) => rows.map(longListOptionName);
  const chosen = opts.find((o) => o.default);
  const filterCounts = {};
  const filterValueOrder = {};
  for (const g of [...sec.optionProperties, PRICE_GROUP]) {
    const counts = {};
    for (const o of opts) { const v = groupValue(o, g); counts[v] = (counts[v] || 0) + 1; }
    filterCounts[g] = counts;
    filterValueOrder[g] = g === PRICE_GROUP ? ['included', 'extra'] : Object.keys(counts).sort(compareValues);
  }
  const combo = (filters) => {
    const rows = opts.filter((o) => matchesFilters(o, filters));
    const chosenMatches = !!chosen && rows.includes(chosen);
    return { filters, count: rows.length, rows: names(rows).sort(naturalCompare), chosenMatches, visibleRows: rows.length + (chosen && !chosenMatches ? 1 : 0) };
  };
  const search = {};
  for (const [k, term] of Object.entries(ll.search)) {
    const rows = opts.filter((o) => matchesSearch(o, term));
    const chosenMatches = !!chosen && rows.includes(chosen);
    search[k] = { term, count: rows.length, rows: names(rows).sort(naturalCompare), chosenMatches, visibleRows: rows.length + (chosen && !chosenMatches ? 1 : 0) };
  }
  const stf = ll.searchThenFilter;
  const stfRows = stf ? opts.filter((o) => matchesSearch(o, ll.search[stf.search]) && matchesFilters(o, stf.filters)) : [];
  const searchThenFilter = stf ? { term: ll.search[stf.search], searchCount: search[stf.search].count, filters: stf.filters, count: stfRows.length } : null;
  const priced = opts.filter((o) => !isIncluded(o)).sort((a, b) => a.price - b.price);
  const byName = names(opts).sort(naturalCompare);
  return {
    sectionName: sec.name,
    sectionRequired: sec.isRequired,
    optionCount: opts.length,
    propertyNames: [...sec.optionProperties],
    chosen: chosen ? longListOptionName(chosen) : null,
    chosenPrice: chosen ? Number(chosen.price) : null,
    filterCounts,
    filterValueOrder,
    narrowCombo: combo(ll.narrowCombo),
    zeroCombo: combo(ll.zeroCombo),
    search,
    searchThenFilter,
    priceSort: {
      includedCount: opts.length - priced.length,
      ascFirstPriced: longListOptionName(priced[0]), ascFirstPricedPrice: priced[0].price,
      ascLast: longListOptionName(priced.at(-1)), descFirst: longListOptionName(priced.at(-1)), maxPrice: priced.at(-1).price,
    },
    nameSort: { ascFirst: byName[0], descFirst: byName.at(-1), descSecond: byName.at(-2) },
    tileSection: spec.sections.filter((s) => s.key !== ll.section && s.type === 'Product').map((s) => ({ name: s.name, options: s.options.length }))[0] || null,
  };
}

/** Pure: contract violations for CFG-035 (empty = the data can tell a right table from a wrong one). */
export function longListContractProblems(spec, c = LONG_LIST_CONTRACT) {
  if (!spec?.longList) return [`${c.csvId}: spec or its longList block missing`];
  const out = [];
  const ll = spec.longList;
  const sec = spec.sections.find((s) => s.key === ll.section);
  if (!sec || sec.type !== 'Product' || !sec.isRequired) return [`section ${ll.section}: must be a REQUIRED Product section`];
  const opts = sec.options || [];
  if (opts.length < Math.max(c.minOptions, c.tableThreshold)) out.push(`${sec.name}: ${opts.length} options, needs >= ${Math.max(c.minOptions, c.tableThreshold)} (table threshold ${c.tableThreshold})`);
  const nm = opts.map((o) => o.name);
  if (new Set(nm).size !== nm.length) out.push(`${sec.name}: duplicate option names`);
  for (const p of sec.optionProperties || []) {
    const missing = opts.filter((o) => !String(o.props?.[p] ?? '').trim()).map((o) => o.name);
    if (missing.length) out.push(`${p}: no value on ${missing.join(', ')}`);
    const counts = {};
    for (const o of opts) counts[o.props?.[p]] = (counts[o.props?.[p]] || 0) + 1;
    const vals = Object.values(counts);
    if (vals.length < c.minPropertyValues) out.push(`${p}: ${vals.length} distinct values, needs >= ${c.minPropertyValues}`);
    if (new Set(vals).size !== vals.length) out.push(`${p}: two values share a count (${JSON.stringify(counts)}) — a count bound to the wrong value would pass`);
    if (opts.some((o) => nm.some((n) => n.toLowerCase().includes(String(o.props?.[p]).toLowerCase())))) out.push(`${p}: a value also appears inside an option name — search by ${p} is not field-specific`);
  }
  const included = opts.filter(isIncluded), priced = opts.filter((o) => !isIncluded(o));
  if (included.length < c.minIncluded) out.push(`only ${included.length} $0 (Included) option(s), needs >= ${c.minIncluded}`);
  if (priced.length < c.minPriced) out.push(`only ${priced.length} priced option(s), needs >= ${c.minPriced}`);
  const pp = priced.map((o) => Number(o.price));
  if (new Set(pp).size !== pp.length) out.push('priced options share a price — the price sort order is ambiguous');
  const defaults = opts.filter((o) => o.default);
  if (defaults.length !== 1) out.push(`${defaults.length} default options — exactly one chosen option is needed to observe the pin`);
  const [a, b] = ll.naturalPair || [];
  if (!nm.includes(a) || !nm.includes(b)) out.push(`naturalPair ${a} / ${b} not both options`);
  else if (Math.sign(naturalCompare(a, b)) === Math.sign(a < b ? -1 : a > b ? 1 : 0)) out.push(`naturalPair ${a} / ${b} sorts the same naturally and lexically`);
  const f = longListFacts(spec);
  if (!(f.narrowCombo.count > 0)) out.push('narrowCombo yields 0 rows');
  for (const [g, vals] of Object.entries(ll.narrowCombo)) for (const v of vals) if (!(f.narrowCombo.count < f.filterCounts[g]?.[v])) out.push(`narrowCombo does not narrow below ${g}=${v} alone`);
  if (f.zeroCombo.count !== 0) out.push(`zeroCombo yields ${f.zeroCombo.count} rows, needs 0`);
  for (const [g, vals] of Object.entries(ll.zeroCombo)) for (const v of vals) if (!(f.filterCounts[g]?.[v] > 0)) out.push(`zeroCombo value ${g}=${v} matches nothing on its own — the zero is not a combination effect`);
  if (f.narrowCombo.chosenMatches || f.zeroCombo.chosenMatches) out.push('the chosen option matches a combo — its pinned row is not observable there');
  const field = (term, where) => opts.filter((o) => matchesSearch(o, term)).every((o) => where(o, term.toLowerCase()));
  const inName = (o, t) => o.name.toLowerCase().includes(t);
  const { byName, byBrand, bySize } = ll.search;
  if (!field(byName, (o, t) => inName(o, t))) out.push(`search "${byName}" does not match by name only`);
  if (!field(byBrand, (o, t) => !inName(o, t) && String(o.props.Brand).toLowerCase().includes(t))) out.push(`search "${byBrand}" does not match by brand only`);
  if (!field(bySize, (o, t) => !inName(o, t) && String(o.props.Size).toLowerCase().includes(t))) out.push(`search "${bySize}" does not match by size only`);
  const sets = Object.values(f.search).map((s) => s.rows.join('|'));
  if (Object.values(f.search).some((s) => s.count < 2)) out.push('a search term matches fewer than 2 rows');
  if (new Set(sets).size !== sets.length) out.push('two search terms hit the same row set — the field is not decidable');
  if (f.search.byName.chosenMatches) out.push('the name search matches the chosen option — its pin is not observable');
  if (!Object.values(f.search).some((s) => s.chosenMatches)) out.push('no search term matches the chosen option — the "no extra row" branch is never observed');
  if (f.search.byName.rows.includes(f.priceSort.ascFirstPriced)) out.push('the first priced option matches the name search — "stays listed although it does not match" is vacuous');
  if (!f.searchThenFilter) out.push('searchThenFilter missing');
  else if (!(f.searchThenFilter.count > 0 && f.searchThenFilter.count < f.searchThenFilter.searchCount)) out.push(`searchThenFilter gives ${f.searchThenFilter.count} of ${f.searchThenFilter.searchCount} rows — it must narrow the search without emptying it`);
  const tiles = spec.sections.filter((s) => s.key !== ll.section && s.type === 'Product');
  if (tiles.some((s) => s.options.length > c.maxTileOptions)) out.push(`a short section has > ${c.maxTileOptions} options — it would not render as tiles`);
  return out;
}

/**
 * The CFG_LONG_LIST alias facts — longListFacts() flattened so every leaf resolves through a dotted
 * @td() path (filter values such as "27.5" cannot be object KEYS: the resolver splits on "."), lists
 * joined with " | " in the order the storefront shows them. PURE. td:validate:cfg deep-compares the
 * alias's `facts` against this, so the literals in aliases.json can never drift from the spec.
 */
export function longListAliasFacts(spec) {
  const f = longListFacts(spec);
  const join = (a) => a.join(' | ');
  const filters = (o) => Object.entries(o).map(([g, v]) => `${g}=${v.join('/')}`).join(' + ');
  const combo = (c) => ({ filters: filters(c.filters), count: c.count, rows: join(c.rows), chosenMatches: c.chosenMatches, visibleRows: c.visibleRows });
  return {
    sectionName: f.sectionName,
    optionCount: f.optionCount,
    propertyNames: join(f.propertyNames),
    chosen: f.chosen,
    chosenPrice: f.chosenPrice,
    filterDialog: Object.fromEntries(Object.entries(f.filterValueOrder).map(([g, vals]) => [g, join(vals.map((v) => `${v} (${f.filterCounts[g][v]})`))])),
    narrowCombo: combo(f.narrowCombo),
    zeroCombo: combo(f.zeroCombo),
    search: Object.fromEntries(Object.entries(f.search).map(([k, s]) => [k, { term: s.term, count: s.count, rows: join(s.rows), chosenMatches: s.chosenMatches, visibleRows: s.visibleRows }])),
    searchThenFilter: f.searchThenFilter ? { term: f.searchThenFilter.term, filters: filters(f.searchThenFilter.filters), count: f.searchThenFilter.count } : null,
    priceSort: { ...f.priceSort },
    nameSort: { ...f.nameSort },
    tileSectionName: f.tileSection?.name ?? null,
    tileSectionOptions: f.tileSection?.options ?? null,
  };
}
