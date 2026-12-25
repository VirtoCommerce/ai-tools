import assert from "node:assert/strict";
import { test } from "node:test";
import { agentBriefs } from "../../plugins/vc-frontend/skills/code-review/lib/briefs.mjs";
import { contractCheck, localeChecks } from "../../plugins/vc-frontend/skills/code-review/lib/checks.mjs";
import { kitComponents } from "../../plugins/vc-frontend/skills/code-review/lib/context.mjs";
import { reviewDepth } from "../../plugins/vc-frontend/skills/code-review/lib/depth.mjs";
import { changeMode, reviewGates } from "../../plugins/vc-frontend/skills/code-review/lib/huge.mjs";
import { readers, reviewPlan } from "../../plugins/vc-frontend/skills/code-review/lib/plan.mjs";
import { suggestLenses } from "../../plugins/vc-frontend/skills/code-review/lib/report.mjs";

// texts: { path: [before, after] } → the classified files and a reader over both versions.
function change(texts) {
  const files = Object.entries(texts).map(([path, [before, after]]) => {
    const [was, now] = [before.split("\n"), after.split("\n")];
    return { path, status: before ? "M" : "A", added: now.filter((l) => !was.includes(l)).length, deleted: was.filter((l) => l && !now.includes(l)).length, addedText: now, addedLines: now.map((_, i) => i + 1), consumers: [], external: [], tier: 1 };
  });
  return { files, read: { base: (p) => texts[p][0], head: (p) => texts[p][1] } };
}
const depth = (texts) => {
  const { files, read } = change(texts);
  return reviewDepth(files, read);
};
const vue = (...body) => ["<template>", ...body, "</template>"].join("\n");
const many = (count, text) => Array.from({ length: count }, (_, i) => `${text}${i};`).join("\n");
const file = (path, extra = {}) => ({ path, tier: 1, zone: null, added: 10, deleted: 0, status: "M", consumers: [], external: [], reasons: [], ...extra });
const NO_HUGE = { on: false };

test("a moved button is a small change", () => {
  const button = '  <VcButton @click="go">Go</VcButton>';
  const d = depth({ "client-app/shared/cart/components/summary.vue": [vue(button, "  <Total />"), vue("  <Total />", button)] });
  assert.equal(d.level, "small");
  assert.deepEqual(d.raised, {});
});

const planOf = (d, files) => reviewPlan({ mode: changeMode(d, NO_HUGE), chosen: ["trivial"], units: null, files, tier: "R0", gates: reviewGates(d) });

test("translations, dependencies and pinned versions get one cheap reader", () => {
  for (const [path, before, after] of [["locales/de.json", '"a": "x"', '"a": "y"'], ["package.json", '"vue": "3"', '"vue": "4"'], [".github/workflows/ci.yml", "uses: a/b@1", "uses: a/b@2"]]) {
    const { files, read } = change({ [path]: [before, after] });
    const d = reviewDepth(files, read);
    assert.equal(d.level, "light", path);
    const plan = planOf(d, files);
    assert.deepEqual(plan.agents.map((a) => [a.kind, a.model, a.files]), [["light", "sonnet", [path]]]);
    assert.equal(plan.overhead.length, 0);
  }
});

test("a release number and generated files start no agent", () => {
  const files = [file("package.json", { tier: 0, zone: "build-version" }), file("client-app/api/graphql/types.ts", { zone: "generated", mechanical: "generated" })];
  const d = reviewDepth(files, { base: () => "", head: () => "" });
  assert.equal(d.level, "none");
  assert.equal(planOf(d, files).agents.length, 0);
});

test("a changed workflow step gets a reviewer", () => {
  const d = depth({ ".github/workflows/ci.yml": ["", "run: npm test"] });
  assert.equal(d.level, "small");
  assert.equal(d.has.behaviour, true);
});

test("money raises a short change, two lines of it do not", () => {
  const path = "client-app/shared/cart/composables/useTotals.ts";
  assert.equal(depth({ [path]: ["", many(12, "const total")] }).level, "normal");
  assert.equal(depth({ [path]: ["", many(2, "const total")] }).level, "small");
});

test("access and store settings raise a change of any size", () => {
  assert.equal(depth({ "client-app/pages/a.vue": [vue("  <p />"), vue('  <p v-html="text" />')] }).level, "normal");
  assert.equal(depth({ "client-app/config/settings_data.json": ['"x": false', '"x": true'] }).level, "normal");
});

test("a long change is large, a huge one keeps its own procedure", () => {
  const d = depth({ "client-app/pages/a.ts": ["", many(700, "const x")] });
  assert.equal(changeMode(d, NO_HUGE).id, "L");
  assert.equal(changeMode(d, { on: true, reason: "" }).id, "XL");
});

test("a file the reviewer raised makes a small change a normal one", () => {
  assert.equal(changeMode({ level: "small", why: "" }, NO_HUGE).id, "S");
  assert.equal(changeMode({ level: "small", why: "" }, NO_HUGE, 1).id, "M");
});

test("browser checks follow what changed", () => {
  assert.deepEqual(depth({ "client-app/pages/a.vue": [vue("  <p />"), vue('  <VcInput v-model="a" />')] }).browser, ["look", "keyboard"]);
});

test("a change of looks alone asks for no behaviour lens, reordered statements do", () => {
  const { files, read } = change({ "client-app/pages/a.vue": [vue('  <p class="mb-2" />'), vue('  <p class="mb-3" />')] });
  const looks = reviewDepth(files, read);
  const lenses = suggestLenses({ files, tier: 1, tokens: [], matchedRules: [], depth: looks });
  assert.equal(lenses.find((l) => l.id === "correctness").recommended, false);
  assert.equal(depth({ "client-app/pages/a.ts": ["one();\ntwo();", "two();\none();"] }).has.behaviour, true);
});

test("a large change is split between readers, every file has one, and no finding path is dropped", () => {
  const files = [
    ...Array.from({ length: 8 }, (_, i) => file(`client-app/shared/x${i % 2}/f${i}.ts`, { added: 300 })),
    file("client-app/shared/x0/f0.test.ts", { tier: 0, zone: "tests", added: 50 }),
  ];
  const clusters = ["x0", "x1"].map((key) => ({ key, files: files.filter((f) => f.tier && f.path.includes(key)).map((f) => f.path) }));
  const plan = reviewPlan({ mode: { id: "L" }, chosen: ["correctness", "tests", "reuse", "conventions"], units: null, files, clusters, tier: "R2" });
  const behaviour = plan.agents.filter((a) => a.kind === "behaviour");
  assert.equal(behaviour.length, 4);
  assert.deepEqual(behaviour.flatMap((a) => a.files).sort(), files.map((f) => f.path).sort());
  assert.ok(behaviour.some((a) => a.files.includes("client-app/shared/x0/f0.ts") && a.files.includes("client-app/shared/x0/f0.test.ts")));
  assert.equal(plan.dropped.length, 0);
  assert.ok(plan.agents.length + plan.overhead.length <= plan.budget);
  assert.equal(new Set(plan.agents.map((a) => a.diffFiles[0])).size, plan.agents.length);
});

test("one long file has one reader and no seams", () => {
  const files = [file("client-app/a.ts", { added: 2000 })];
  assert.deepEqual(readers(files, []), [["client-app/a.ts"]]);
  assert.deepEqual(reviewPlan({ mode: { id: "L" }, chosen: ["correctness"], units: null, files, tier: "R1" }).overhead.map((o) => o.kind), ["refute"]);
});

test("English copied into another locale and a locale left out are named", () => {
  const { files } = change({ "locales/en.json": ["", '"a": "Add to cart",\n"b": "Email"'], "locales/de.json": ["", '"a": "Add to cart",\n"b": "Email"'], "locales/fr.json": ["", '"a": "Ajouter au panier"'] });
  const hits = localeChecks(files, () => ["locales/en.json", "locales/de.json", "locales/fr.json", "locales/es.json"]);
  assert.deepEqual(hits.map((h) => [h.check, h.path, h.text]), [
    ["locale-in-english", "locales/de.json", '"a": "Add to cart",'],
    ["locale-left-out", "locales/en.json", "locales/es.json"],
  ]);
});

test("a changed plugin export without a new contract is named", () => {
  const exports = new Set(["client-app/core/a.ts"]);
  assert.equal(contractCheck([file("client-app/core/a.ts")], exports).length, 1);
  assert.equal(contractCheck([file("client-app/core/a.ts"), file("client-app/core-api/contract/index.d.ts")], exports).length, 0);
});

test("the reviewer who looks for reuse gets the list of kit components", () => {
  const kit = kitComponents(["client-app/ui-kit/components/organisms/table/vc-table.vue", "client-app/ui-kit/components/atoms/icon/vc-icon.stories.ts", "client-app/shared/a/vc-b.vue"]);
  assert.deepEqual(kit, { organisms: ["VcTable"] });
  const f = { ...file("client-app/shared/account/list.vue"), status: "A", added: 90, deleted: 0, reasons: [], consumers: [], external: [] };
  const agent = (id, lenses) => ({ id, kind: id, lenses, files: [f.path], diffFiles: ["full.diff"], model: "inherit" });
  const briefs = agentBriefs({ files: [f], kit, plan: { agents: [agent("a1", ["reuse"]), agent("a2", ["styles"])] } }, []);
  assert.match(briefs.get("a1"), /organisms: VcTable/);
  assert.doesNotMatch(briefs.get("a2"), /## The kit/);
});
