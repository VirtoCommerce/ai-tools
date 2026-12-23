// scripts/script-check/coverage.mjs — the coverage walk and the hard-coded values (harness-rules.md §Values from
// answers, §The coverage walk; commands/loadtest-script.md §1a).
//
// The groups' walks follow each group's path, so they reach only the data that path happens to pick: a run with
// thousands of iterations picks every kind of product the catalogue holds, a walk picks one or two. Sprint 26-27's
// official run lost 21 % of its orders to PRODUCT_PACK_SIZE_LIMIT: the script added every product with quantity 1,
// and no walk had picked a product sold in packs. The COVERAGE walk is one more walk, of no VU group: it opens every
// kind of product the storefront has (simple, with variations, configurable, sold in packs or with a minimum
// quantity) and adds each to the cart, then checks out. Its HAR is read for two things only:
//   - the forms of each operation (forms.mjs): a variant only that data sends (F1), and which declared variants a
//     call still takes (so `unseen` / `replaceable` know the variant is alive);
//   - H1: every constant the script writes in a variables() (`quantity: 1`, `shipmentMethodCode: 'FixedRate'`) held
//     against what the page sends in every walk — the groups' and the coverage walk — and, where the page sends
//     another value, the field of an earlier answer that value comes from.
// It is never compared step by step against a group (no requestMap, no added or removed call, no S8), it is not in
// the dry-run, and it changes no group's steps, journeys or pauses: what it finds is wired inside the page that
// already sends the operation, for the data that needs it.
//
// Values are read in memory only (walk.mjs leafValues): an entry names paths and the answer's field, never a value.

/** The reserved name of the coverage walk's files: Coverage.walk1.har, Coverage.walk1.steps.json. */
export const COVERAGE_GROUP = "Coverage";

/**
 * The steps of the coverage walk, marked like a group's. A product kind the catalogue does not have is marked
 * `--missing` (then nothing is improvised for it). Every product step opens the product and adds it to the cart, as a
 * shopper would — through the quantity control the product page shows, never a typed quantity.
 */
export const COVERAGE_STEPS = Object.freeze([
  "init",
  "home",
  "sign-in",
  "simple product",
  "product with variations",
  "configurable product",
  "product sold in packs",
  "product with a minimum quantity",
  "cart",
  "checkout",
  "place order",
  "sign-out",
]);

/** What each product step is for: the walk plan prints it as the checklist. */
export const COVERAGE_HINTS = Object.freeze({
  "simple product": "a product with no variations and no configuration: open it, add it to the cart",
  "product with variations": "a product whose page offers variations: pick one that is not the default, add it",
  "configurable product": "a product the page configures (sections, options): pick a non-default option in each section, add it",
  "product sold in packs": "a product whose page steps the quantity by more than 1 (packSize > 1): add it with the page's own quantity",
  "product with a minimum quantity": "a product whose page starts the quantity above 1 (minQuantity > 1): add it with the page's own quantity",
  cart: "open the cart page (the header's cart link, not a typed URL)",
  checkout: "open the checkout: the shipment and the payment the page sets for this cart",
  "place order": "place the order: the coverage walk places an order on the stand, deleted by /loadtest-data with the rest",
});

const PRIMITIVE = (v) => typeof v === "number" || typeof v === "string" || typeof v === "boolean";
const same = (a, b) => String(a) === String(b);
/** Values that say nothing about where a value came from: everywhere in every answer. */
const TRIVIAL = (v) => v === true || v === false || v === "" || v === 0 || v === 1 || v === "0" || v === "1";

/** Every scalar leaf of an answer: [{ path (arrays as []), key, value }]. Pure. */
export function answerLeaves(data, prefix = "", out = [], depth = 0) {
  if (depth > 14 || data === null || data === undefined) return out;
  if (Array.isArray(data)) { for (const x of data) answerLeaves(x, `${prefix}[]`, out, depth + 1); return out; }
  if (typeof data === "object") { for (const [k, x] of Object.entries(data)) answerLeaves(x, prefix ? `${prefix}.${k}` : k, out, depth + 1); return out; }
  if (PRIMITIVE(data) && prefix) out.push({ path: prefix, key: prefix.replace(/\[\]/g, "").split(".").pop(), value: data });
  return out;
}

/** The leaves of an answer, read once per answer (every constant path of every later call asks again). */
const LEAVES = new WeakMap();
const leavesOf = (data) => {
  if (!data || typeof data !== "object") return [];
  if (!LEAVES.has(data)) LEAVES.set(data, answerLeaves(data));
  return LEAVES.get(data);
};

/**
 * H1 — the constants the script writes against the values the page sends.
 *
 * For every operation class with a constant in its variables() (script-files.mjs classConstants) and every walk call
 * of that class (its variant by form, else its operation): the values the page sent at the constant's path. When the
 * page sent another value in at least one call:
 *   - `source`: the field of an earlier answer of the same walk (`<Operation>.<path>`) whose value equals what the
 *     page sent in EVERY call that differs, and that also agrees where the page sent the constant itself — ranked by
 *     how many calls it agrees on, then a field of the same name, then the nearest answer before the call;
 *   - no source, and the page always sent the same other value: the storefront changed the constant (`changed`);
 *   - no source, and the values vary: the value depends on the data, from a source the triage cannot see (`varies`).
 * A path the page never sends is not judged here (the comparison of shapes, diff.mjs, owns it).
 *
 * @param {{ constants: Record<string, {operationName, constants: Record<string, any>}>, walks: Array<{group, walk, calls}>, variantOf: (call) => string|null }} input
 * @returns {Array<{ op, operationName, path, constant, sent: number, differ: number, kind: "source"|"changed"|"varies", source: string|null, alternatives: string[], groups: string[], walks: string[], evidence: string[] }>}
 */
export function detectHardcoded({ constants, walks, variantOf }) {
  const out = [];
  // Every call of each class, with the answers before it in its walk.
  const byOp = new Map();
  for (const w of walks) {
    const calls = (w.calls || []).filter((c) => c.graphql);
    calls.forEach((c, i) => {
      const op = (variantOf && variantOf(c)) || c.operationName;
      if (!op || !constants[op]) return;
      if (!byOp.has(op)) byOp.set(op, []);
      byOp.get(op).push({ call: c, before: calls.slice(0, i), group: w.group, walk: w.walk });
    });
  }
  for (const [op, def] of Object.entries(constants)) {
    const seen = byOp.get(op) || [];
    if (!seen.length) continue;
    for (const [path, constant] of Object.entries(def.constants)) {
      const sent = seen.filter((s) => s.call.values && s.call.values[path] && s.call.values[path].length);
      if (!sent.length) continue;
      const differ = sent.filter((s) => s.call.values[path].some((v) => !same(v, constant)));
      if (!differ.length) continue;
      // Candidate sources: fields of earlier answers (in the same walk). On a differing call a field must hold EVERY
      // value that differs from the constant (one leaf per array item, under the same path), none of them trivial; on
      // a call that sent the constant it must hold the constant (agreement, for the ranking only).
      const score = new Map();
      const leafKey = String(path).replace(/\[\]/g, "").split(".").pop();
      const consider = (s, wantDiffer) => {
        const all = s.call.values[path];
        const values = wantDiffer ? all.filter((v) => !same(v, constant)) : all;
        if (wantDiffer && values.some(TRIVIAL)) return;
        const found = new Map();
        s.before.forEach((b, bi) => {
          for (const l of leavesOf(b.data)) {
            if (!values.some((v) => same(v, l.value))) continue;
            const k = `${b.operationName}.${l.path}`;
            const near = s.before.length - bi;
            const f = found.get(k) || { near, key: l.key, hit: new Set() };
            if (near < f.near) f.near = near;
            for (const v of values) if (same(v, l.value)) f.hit.add(String(v));
            found.set(k, f);
          }
        });
        for (const [k, f] of found) {
          if (!values.every((v) => f.hit.has(String(v)))) continue;
          const e = score.get(k) || { agree: 0, differ: 0, near: 0, sameKey: f.key === leafKey };
          e.agree++;
          if (wantDiffer) e.differ++;
          e.near += f.near;
          score.set(k, e);
        }
      };
      for (const s of sent) consider(s, differ.includes(s));
      const ranked = [...score.entries()]
        .filter(([, e]) => e.differ === differ.length)
        .sort(([, a], [, b]) => b.agree - a.agree || Number(b.sameKey) - Number(a.sameKey) || a.near - b.near)
        .map(([k]) => k);
      const otherValues = new Set(differ.flatMap((s) => s.call.values[path].filter((v) => !same(v, constant)).map(String)));
      const kind = ranked.length ? "source" : otherValues.size === 1 && differ.length === sent.length ? "changed" : "varies";
      out.push({
        op, operationName: def.operationName, path, constant: typeof constant, sent: sent.length, differ: differ.length, kind,
        source: ranked[0] || null, alternatives: ranked.slice(1, 4),
        groups: [...new Set(differ.map((s) => s.group))].sort(),
        walks: [...new Set(differ.map((s) => `${s.group}.walk${s.walk}`))].sort(),
        evidence: differ.map((s) => s.call.id).slice(0, 20),
      });
    }
  }
  return out.sort((a, b) => a.op.localeCompare(b.op) || a.path.localeCompare(b.path));
}

/** The journal message of an H1 result (paths and fields, never a value). Pure. */
export function hardcodedMessage(h) {
  const where = `${h.op}: variables() writes a constant at ${h.path}`;
  const seen = `the page sent another value in ${h.differ} of ${h.sent} call(s)${h.groups.length ? ` (${h.groups.join(", ")})` : ""}`;
  if (h.kind === "source") return `${where}; ${seen}, equal to ${h.source} of an earlier answer${h.alternatives.length ? ` (also: ${h.alternatives.join(", ")})` : ""} — take it from that answer`;
  if (h.kind === "changed") return `${where}; ${seen}, always the same other value — the storefront changed it: follow it`;
  return `${where}; ${seen}, and it varies with no earlier answer holding it — find where the page takes it (VirtoOZ, the storefront's source) before you wire it`;
}
