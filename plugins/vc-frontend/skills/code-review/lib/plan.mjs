// The review plan: how many agents read what. One agent per unit would put about a hundred agents on
// a big change; each costs a full context of reading. So the units of one cluster share agents by the
// kind of work (behaviour needs judgement, rules is a checklist), and the agents are filled in order of
// what breaks worst until the mode's budget is used: first one correctness owner for the core of the
// change and every R3 cluster, then the specialist passes. The budget counts every agent the review
// starts, the map, seams and refutation included. What does not fit is listed, never silently
// skipped: the coverage report names it.

import {
  BEHAVIOUR_MAX_FILES,
  CORE_MIN_SHARE,
  CORE_MAX_CLUSTERS,
  LARGE_MAX_READERS,
  LARGE_READER_LINES,
  PLAN_BEHAVIOUR_LENSES,
  PLAN_BUDGET,
  PLAN_CONTRACT_LENSES,
  PLAN_FLOW_LENSES,
  PLAN_OVERHEAD,
  PLAN_RULES_LENSES,
  PLAN_RULES_PACK,
  SMALL_CLUSTER_FILES,
  TEST_LIKE,
  TIERS,
} from "./zones.mjs";

const KIND_ORDER = ["global", "behaviour", "flow", "consumers", "ui-kit", "styles", "contract", "rules", "trivial", "single", "mechanical"];
const tierN = (t) => TIERS.indexOf(t);
const maxTier = (us) => TIERS[Math.max(...us.map((u) => tierN(u.tier)))];

function agent(kind, us, extra = {}) {
  return {
    kind,
    lenses: [...new Set(us.map((u) => u.lens))],
    units: us.map((u) => u.id),
    files: [...new Set(us.flatMap((u) => u.files))],
    tier: maxTier(us),
    diffFiles: [...new Set(us.map((u) => u.diffFile))],
    ...extra,
  };
}

// Every cluster holding CORE_MIN_SHARE of the change's changed lines (added and deleted, any non-R0 file
// but tests and mechanical ones: a schema JSON or a deletion is what a PR is about as much as new code),
// the largest always, at most CORE_MAX_CLUSTERS. A share and not a running total: a cluster of 8% of
// a big PR is part of what it is for, however many larger clusters come before it.
export function coreClusters(clusters, files) {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const weight = (f) => (f && !TEST_LIKE.test(f.path) && !f.mechanical && f.tier !== "R0" && f.tier !== 0 ? f.added + f.deleted : 0);
  const sized = clusters.map((c) => ({ key: c.key, n: c.files.reduce((sum, p) => sum + weight(byPath.get(p)), 0) }));
  const total = sized.reduce((s, c) => s + c.n, 0);
  if (!total) return [];
  const ranked = sized.filter((x) => x.n).sort((a, b) => b.n - a.n || a.key.localeCompare(b.key));
  return ranked.filter((c, i) => i === 0 || c.n >= total * CORE_MIN_SHARE).slice(0, CORE_MAX_CLUSTERS).map((c) => c.key);
}

const clusterOfScope = (scope) => scope.replace(/^cluster /, "").replace(/ \(no flow\)$/, "");

const subjectOf = (p) => p.replace(/__snapshots__\//, "").replace(/\.snap$/, "").replace(/\.(test|spec)(-d)?\.(ts|tsx|js)$/, "");

// One cluster's behaviour into agents of at most BEHAVIOUR_MAX_FILES files: each test right after the
// file it tests, then the sequence cut into even parts, so a part reads its code with its tests.
function packBehaviour(key, us, core) {
  const testUnits = us.filter((u) => u.lens === "tests");
  const codeFiles = [...new Set(us.filter((u) => u.lens !== "tests").flatMap((u) => u.files))];
  const tests = [...new Set(testUnits.flatMap((u) => u.files))];
  const bySubject = new Map();
  for (const t of tests) bySubject.set(subjectOf(t), [...(bySubject.get(subjectOf(t)) ?? []), t]);
  const seq = [];
  for (const p of codeFiles) {
    seq.push(p);
    const subject = p.replace(/\.(ts|tsx|js|vue)$/, "");
    seq.push(...(bySubject.get(subject) ?? []));
    bySubject.delete(subject);
  }
  seq.push(...[...bySubject.values()].flat());
  const parts = Math.max(1, Math.ceil(seq.length / BEHAVIOUR_MAX_FILES));
  const size = Math.ceil(seq.length / parts);
  const chunks = [...Array(parts)].map((_, i) => seq.slice(i * size, (i + 1) * size)).filter((c) => c.length);
  return chunks.map((chunk, i) => {
    const mine = new Set(chunk);
    const a = agent("behaviour", us.filter((u) => u.files.some((p) => mine.has(p))), { cluster: chunks.length > 1 ? `${key} (${i + 1}/${chunks.length})` : key, core: core.includes(key) });
    return { ...a, files: chunk };
  });
}

// Small clusters of one tier into agents of at most BEHAVIOUR_MAX_FILES files, largest first.
function packSmall(small) {
  const groups = [...small].map(([key, us]) => ({ key, us, tier: maxTier(us), files: new Set(us.flatMap((u) => u.files)).size }));
  groups.sort((a, b) => tierN(b.tier) - tierN(a.tier) || b.files - a.files || a.key.localeCompare(b.key));
  const out = [];
  let pack = [];
  const flush = () => {
    if (pack.length) out.push(agent("behaviour", pack.flatMap((g) => g.us), { cluster: pack.map((g) => g.key).join(" + "), core: false }));
    pack = [];
  };
  for (const g of groups) {
    const files = pack.reduce((n, x) => n + x.files, 0);
    if (pack.length && (pack[0].tier !== g.tier || files + g.files > BEHAVIOUR_MAX_FILES)) flush();
    pack.push(g);
  }
  flush();
  return out;
}

// Flow agents that read the same files ask their questions in one pass.
function mergeSameFiles(agents) {
  const byFiles = new Map();
  for (const a of agents) {
    const key = [...a.files].sort().join("\n");
    const prev = byFiles.get(key);
    if (!prev) byFiles.set(key, a);
    else byFiles.set(key, { ...prev, lenses: [...new Set([...prev.lenses, ...a.lenses])], units: [...prev.units, ...a.units], tier: maxTier([prev, a]), diffFiles: [...new Set([...prev.diffFiles, ...a.diffFiles])] });
  }
  return [...byFiles.values()];
}

// XL: agents built from the units.
function largeAgents(units, core) {
  const real = units.filter((u) => u.id);
  const out = [];
  const global = real.filter((u) => u.kind === "global");
  // architecture and design read the same condensed view, so one agent runs both.
  if (global.length) out.push({ ...agent("global", global), diffFiles: [global[0].diffFile] });
  // Behaviour: one cluster per agent. A flow lens's files that no flow joins ride along with their
  // cluster's behaviour agent; with no such agent they get their own.
  const behaviour = new Map();
  for (const u of real.filter((x) => PLAN_BEHAVIOUR_LENSES.includes(x.lens))) {
    const key = clusterOfScope(u.scope);
    behaviour.set(key, [...(behaviour.get(key) ?? []), u]);
  }
  const flows = [];
  for (const u of real.filter((x) => x.kind === "flow")) {
    const key = / \(no flow\)$/.test(u.scope) ? clusterOfScope(u.scope) : null;
    if (key && behaviour.has(key)) behaviour.get(key).push(u);
    else flows.push(agent("flow", [u]));
  }
  out.push(...mergeSameFiles(flows));
  // Small clusters outside the core share agents by tier; the rest get theirs, cut to size.
  const small = new Map();
  for (const [key, us] of behaviour) {
    const files = new Set(us.flatMap((u) => u.files)).size;
    if (core.includes(key) || files > SMALL_CLUSTER_FILES) out.push(...packBehaviour(key, us, core));
    else small.set(key, us);
  }
  out.push(...packSmall(small));
  out.push(...real.filter((u) => u.kind === "consumers").map((u) => agent("consumers", [u])));
  out.push(...real.filter((u) => u.lens === "ui-kit").map((u) => agent("ui-kit", [u])));
  // Styles of R2 and R3 files (tokens, presets, the kit, global styles) is judgement about how a value
  // spreads through presets, dark mode and forks: the session's model. The rest of the rules work,
  // R1 styles included, is checklist work for the cheaper one.
  const rulesUnits = real.filter((u) => PLAN_RULES_LENSES.includes(u.lens));
  const heavyStyles = (u) => u.lens === "styles" && tierN(u.tier) >= tierN("R2");
  out.push(...rulesAgents(rulesUnits.filter(heavyStyles), "styles"));
  out.push(...rulesAgents(rulesUnits.filter((u) => !heavyStyles(u))));
  out.push(...real.filter((u) => u.lens === "trivial").map((u) => agent("trivial", [u])));
  return out;
}

// Rules: the units of one cluster together, then up to PLAN_RULES_PACK clusters and files of one
// tier per agent, biggest first.
function rulesAgents(units, kind = "rules") {
  const byCluster = new Map();
  for (const u of units) {
    const key = clusterOfScope(u.scope);
    byCluster.set(key, [...(byCluster.get(key) ?? []), u]);
  }
  const groups = [...byCluster.values()].map((us) => ({ us, tier: maxTier(us), files: new Set(us.flatMap((u) => u.files)).size }));
  groups.sort((a, b) => tierN(b.tier) - tierN(a.tier) || b.files - a.files);
  const out = [];
  let pack = [];
  const flush = () => {
    if (pack.length) out.push(agent(kind, pack.flatMap((g) => g.us)));
    pack = [];
  };
  for (const g of groups) {
    const files = pack.reduce((n, x) => n + x.files, 0);
    if (pack.length && (pack[0].tier !== g.tier || pack.length >= PLAN_RULES_PACK.clusters || files + g.files > PLAN_RULES_PACK.files)) flush();
    pack.push(g);
  }
  flush();
  return out;
}

// Priority: a correctness owner before any second opinion. The global view and the core's behaviour,
// then R3 behaviour, then the R3 specialist passes (flows, consumers, kit), then the same for R2,
// rules of R3 and R2, then R1, then R0 and the trivial sweep.
export function rank(a) {
  if (a.kind === "global" || (a.kind === "behaviour" && a.core)) return 0;
  if (a.kind === "trivial" || a.tier === "R0") return 9;
  if (a.kind === "rules") return a.tier === "R1" ? 8 : 6;
  if (a.kind === "styles") return a.tier === "R3" ? 2 : 5;
  const behaviour = a.kind === "behaviour";
  if (a.tier === "R3") return behaviour ? 1 : 2;
  if (a.tier === "R2") return behaviour ? 3 : a.kind === "flow" ? 4 : 5;
  return 7;
}

// The model and effort each agent runs on. The correctness owners and the passes every finding goes
// through (map, seams, refute, the global view) reason: the session's model. A second opinion on
// files a planned behaviour agent already reads (flows, consumers, kit, styles), and behaviour outside
// the core and R3 of a large change, run on Sonnet. A flow holding code no planned behaviour agent
// reads (its owner fell over budget) is that code's only reader, so it reasons on the session's model. Rules is checklist work: Sonnet at low effort,
// except R2 and R3 styles, where a value spreads through presets, dark mode and forks. Trivial and
// mechanical are a sweep: Haiku, at its default effort. S and M have one correctness owner each.
const OWNER = { model: "inherit", effort: "high" };
const SECOND = { model: "sonnet", effort: "high" };
export function grade(a, mode, unowned = false) {
  if (a.kind === "trivial" || a.kind === "mechanical") return { model: "haiku", effort: null };
  if (a.kind === "rules") return a.lenses?.includes("styles") && tierN(a.tier) >= tierN("R2") ? SECOND : { model: "sonnet", effort: "low" };
  if (a.kind === "flow") return unowned ? OWNER : SECOND;
  if (["consumers", "ui-kit", "styles"].includes(a.kind)) return SECOND;
  if (a.kind === "behaviour" && mode === "XL" && !a.core && a.tier !== "R3") return SECOND;
  return OWNER;
}

// S: one agent, every chosen lens. M and L: one agent per kind of work that has a lens; tests are read once,
// with the code they test. In L the behaviour is split between readers and each agent gets a diff of its own.
function smallAgents(mode, chosen, files, tier, clusters) {
  if (!chosen.length) return [];
  const live = files.filter((f) => !f.mechanical);
  const all = live.map((f) => f.path);
  const code = live.filter((f) => !TEST_LIKE.test(f.path) && f.tier !== "R0" && f.tier !== 0).map((f) => f.path);
  const make = (kind, lenses, paths, extra = {}) => ({ kind, lenses, units: ["full"], files: paths, tier, diffFiles: ["full.diff"], ...extra });
  if (mode === "S") return [make("single", chosen, all)];
  const behaviour = chosen.filter((l) => PLAN_BEHAVIOUR_LENSES.includes(l) || PLAN_FLOW_LENSES.includes(l));
  const contract = chosen.filter((l) => PLAN_CONTRACT_LENSES.includes(l));
  const rules = chosen.filter((l) => !behaviour.includes(l) && !contract.includes(l));
  const read = live.filter((f) => code.includes(f.path) || f.zone === "tests");
  const parts = mode === "L" ? readers(read, clusters) : [read.map((f) => f.path)];
  const part = (i) => (parts.length > 1 ? { cluster: `part ${i + 1} of ${parts.length}` } : {});
  return [
    ...parts.map((paths, i) => make("behaviour", behaviour, paths, { core: true, ...part(i) })),
    make("contract", contract, code),
    make("rules", rules, rules.includes("trivial") || rules.includes("ui") ? all.filter((p) => code.includes(p) || !read.some((f) => f.path === p)) : code),
  ].filter((a) => a.lenses.length && a.files.length);
}

// The files in cluster order, a test right after its subject, cut into parts of about equal changed lines.
// Files of one cluster call each other, so they stay with one reader as far as the cut allows.
export function readers(files, clusters) {
  const size = (f) => f.added + f.deleted;
  const total = files.reduce((n, f) => n + size(f), 0);
  const count = Math.min(LARGE_MAX_READERS, Math.max(1, Math.ceil(total / LARGE_READER_LINES)), files.length);
  const order = new Map(clusters.flatMap((c, i) => c.files.map((p) => [subjectOf(p).replace(/\.(ts|tsx|js|vue)$/, ""), i])));
  const keyed = files.map((f) => ({ f, key: subjectOf(f.path).replace(/\.(ts|tsx|js|vue)$/, "") }));
  keyed.sort((a, b) => (order.get(a.key) ?? 1e9) - (order.get(b.key) ?? 1e9) || a.key.localeCompare(b.key));
  const parts = [...Array(count)].map(() => []);
  let seen = 0;
  for (const { f } of keyed) {
    parts[Math.min(count - 1, Math.floor((seen + size(f) / 2) / ((total || 1) / count)))].push(f.path);
    seen += size(f);
  }
  return parts.filter((p) => p.length);
}

// A change with no code to review: one cheap agent looks at a representative of each repeated edit, one at
// the changed tests. Generated files, versions, docs and translations start nobody.
function gateAgents(gate, mechanicalGroups, files, tier) {
  const reps = mechanicalGroups.flatMap((g) => (g.representative ? [g.representative] : []));
  const tests = files.filter((f) => f.zone === "tests" && !f.mechanical).map((f) => f.path);
  const out = [];
  if (reps.length) out.push({ kind: "mechanical", lenses: [], units: ["mechanical"], files: reps, tier, diffFiles: ["full.diff"] });
  if (tests.length) out.push({ kind: "trivial", lenses: ["trivial"], units: ["full"], files: tests, tier, diffFiles: ["full.diff"] });
  return out;
}

// mode: { id }; chosen: lens ids that run; units: buildUnits output or null; clusters, files: as in
// the result; tier: the change's tier; gates: reviewGates output; budget: every agent, overhead included.
export function reviewPlan({ mode, chosen, units, files, clusters = [], tier, budget = null, gates = [], mechanicalGroups = [] }) {
  const total = budget ?? PLAN_BUDGET[mode.id];
  const gate = gates.find((g) => g.id === "no-review");
  const overheadKinds = gate ? [] : PLAN_OVERHEAD[mode.id] ?? [];
  const overhead = overheadKinds.slice(0, Math.max(0, total - 1)).map((kind) => ({ kind, ...grade({ kind }, mode.id) }));
  const cap = Math.max(1, total - overhead.length);
  const core = coreClusters(clusters, files);
  const built = gate ? gateAgents(gate, mechanicalGroups, files, tier) : units ? largeAgents(units, core) : smallAgents(mode.id, chosen, files, tier, clusters);
  const ordered = built
    .map((a, i) => ({ a, i }))
    .sort((x, y) => rank(x.a) - rank(y.a) || KIND_ORDER.indexOf(x.a.kind) - KIND_ORDER.indexOf(y.a.kind) || tierN(y.a.tier) - tierN(x.a.tier) || y.a.files.length - x.a.files.length || x.i - y.i)
    .map((x) => x.a);
  const kept = ordered.slice(0, cap);
  const dropped = ordered.slice(cap).map((a) => ({ ...a, ...grade(a, mode.id), reason: "over budget" }));
  // Code a planned behaviour agent reads; a file the result does not know counts as code.
  const owned = new Set(kept.filter((a) => a.kind === "behaviour").flatMap((a) => a.files));
  const byPath = new Map(files.map((f) => [f.path, f]));
  const needsOwner = (p) => !owned.has(p) && !TEST_LIKE.test(p) && !byPath.get(p)?.mechanical && byPath.get(p)?.tier !== "R0" && byPath.get(p)?.tier !== 0;
  const agents = kept.map((a, i) => ({ id: `a${i + 1}`, ...a, ...grade(a, mode.id, a.kind === "flow" && a.files.some(needsOwner)) }));
  // With one behaviour reader there are no seams between readers to check.
  const needed = overhead.filter((o) => o.kind !== "seams" || agents.filter((a) => a.kind !== "contract" && a.kind !== "rules").length > 1);
  if (mode.id === "L" && !gate) for (const a of agents) a.diffFiles = [`${a.id}.diff`];
  return { mode: mode.id, budget: total, core, agents, overhead: needed, dropped };
}

export function planLine(plan) {
  const units = plan.dropped.reduce((n, d) => n + d.units.length, 0);
  const core = plan.core.length ? `; core: ${plan.core.join(", ")}` : "";
  const extra = plan.overhead.length ? ` + ${plan.overhead.map((o) => o.kind).join(", ")}` : "";
  const byModel = new Map();
  for (const a of [...plan.agents, ...plan.overhead]) byModel.set(a.model, (byModel.get(a.model) ?? 0) + 1);
  const models = ["inherit", "sonnet", "haiku"].filter((m) => byModel.has(m)).map((m) => `${byModel.get(m)} on ${m === "inherit" ? "the session's model" : m}`).join(", ");
  return `Plan: ${plan.agents.length} review agent(s)${extra} = ${plan.agents.length + plan.overhead.length} of budget ${plan.budget}${core}; ${units} unit(s) over budget${units ? ", listed in coverage" : ""}. Models: ${models}.`;
}
