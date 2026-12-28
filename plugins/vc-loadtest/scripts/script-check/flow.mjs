// scripts/script-check/flow.mjs — the user's path of every group, read from the harness's own code: which steps a visit
// goes through, where the user chooses (a `rng.chance(methodology.chance.<key>)` in a journey) and with what
// probability, and which part repeats (a loop of the journey). The report draws it (report-flow.mjs).
//
// Read, never run: the TypeScript compiler API parses journeys/, pages/ and core/Journey.ts, and a small walker follows
// the calls a journey makes to its pages (`p.<page>.<method>(…)`), each page method to its `this.step('<name>', …)` and
// `think.pause('<key>')`, and the skeleton of core/Journey.ts run() (home → sign-in → body → sign-out). A branch that
// only leaves the visit (`if (!x) return …`, `continue` with no chance in it) is an error path and is not drawn.
//
// It knows the shapes the harness uses, not every program: when its code takes a shape the reader does not draw, when
// a chance in the journey's code is not on the drawing, or when the steps it read differ from the group's steps in
// model.json, the group falls back to model.json's step list, in order, with a note — never a wrong drawing. Pure: files
// and the model in, the flows out.
import { loadTs } from "../lib/sprint-grammar.mjs";

/** The question each choice asks, for the chance keys the harness has; any other key is spelled from its name. */
const QUESTIONS = Object.freeze({
  openProductPage: "Opens a product?",
  addProductToCart: "Adds it to the cart?",
  searchShare: "Looks by keyword search?",
});
const words = (key) => String(key).replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
export const question = (key) => QUESTIONS[key] || `${words(key).replace(/^./, (c) => c.toUpperCase())}?`;
/** The question a condition of the code asks, in plain words, for the conditions the harness has (read positively, a
 * leading `!` already off); any other is asked in the code's own words. Keyed by the bare expression, as the harness
 * writes it (`if (order)` in ReorderJourney: the account has an order to open): a journey that uses one of these names
 * for something else is asked these words too, so a new meaning gets a new name in the harness, not a new entry here. */
const CONDITIONS = Object.freeze({
  "products.length": "Products found?",
  opened: "Product page opened?",
  order: "Has an order?",
});

/**
 * @typedef {{ s: string } | { loop: string, test?: "end", items: Item[] } | { q: string, key: string|null, code?: string, b: Array<{ p: number|null, label: string, items: Item[], exit?: string }> }} Item
 */

/**
 * The flow of every group in model.groups.
 * @param {{ files: Record<string, string>, model: object }} input  files keyed by their path under load-tests/
 *   (journeys/…, pages/…, core/Journey.ts)
 * @returns {{ groups: Record<string, { items: Item[], derived: boolean, note: string|null, pauses: Record<string, string[]> }> }}
 */
export function deriveFlows({ files, model }) {
  const groups = Object.keys((model && model.groups) || {});
  const out = { groups: {} };
  const linear = (g, note) => ({ items: [...new Set(model.groups[g].steps || [])].map((s) => ({ s })), derived: false, note, pauses: {} });
  const ts = loadTs();
  if (!ts) {
    for (const g of groups) out.groups[g] = linear(g, "the TypeScript compiler could not be loaded: the steps are shown in model order, without choices and repeats");
    return out;
  }
  let reader;
  try {
    reader = new Reader(ts, files || {}, model);
  } catch (e) {
    for (const g of groups) out.groups[g] = linear(g, `the harness code could not be read (${e.message}): the steps are shown in model order`);
    return out;
  }
  for (const g of groups) {
    try {
      const f = reader.group(g);
      const read = new Set(stepsOf(f.items));
      const declared = new Set(model.groups[g].steps || []);
      const extra = [...read].filter((s) => !declared.has(s));
      const missing = [...declared].filter((s) => !read.has(s));
      if (extra.length || missing.length) {
        const why = [extra.length && `the code has ${extra.map((s) => `«${s}»`).join(", ")} that model.json does not list`, missing.length && `model.json lists ${missing.map((s) => `«${s}»`).join(", ")} that the code was not seen to reach`].filter(Boolean).join("; ");
        out.groups[g] = { ...linear(g, `the path read from the code does not match model.json (${why}): the steps are shown in model order`), pauses: f.pauses };
      } else out.groups[g] = { items: f.items, derived: true, note: null, pauses: f.pauses };
    } catch (e) {
      out.groups[g] = linear(g, `${e.message}: the steps are shown in model order`);
    }
  }
  return out;
}

/** Every step name an item list reaches, in order (repeats kept). */
export function stepsOf(items) {
  return (items || []).flatMap((i) => (i.s ? [i.s] : i.loop ? stepsOf(i.items) : (i.b || []).flatMap((b) => stepsOf(b.items))));
}

const UNKNOWN = Symbol("unknown");

class Reader {
  constructor(ts, files, model) {
    this.ts = ts;
    this.model = model;
    this.sources = new Map();
    for (const [path, text] of Object.entries(files)) {
      if (!/\.ts$/.test(path)) continue;
      this.sources.set(path, ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS));
    }
    // Every class of the files, by name: its declaration, the file's module constants and its base class.
    this.classes = new Map();
    for (const sf of this.sources.values()) {
      const consts = this.constants(sf);
      for (const st of sf.statements) {
        if (!ts.isClassDeclaration(st) || !st.name) continue;
        const ext = (st.heritageClauses || []).find((h) => h.token === ts.SyntaxKind.ExtendsKeyword);
        const base = ext && ext.types[0] && ts.isIdentifier(ext.types[0].expression) ? ext.types[0].expression.text : null;
        const methods = new Map();
        for (const m of st.members) if (ts.isMethodDeclaration(m) && m.name && (ts.isIdentifier(m.name) || ts.isPrivateIdentifier(m.name)) && m.body) methods.set(m.name.text, m);
        this.classes.set(st.name.text, { decl: st, consts, base, methods, file: sf.fileName });
      }
    }
    this.journeyOf = this.groupClasses();
  }

  /** Top-level `const X = <literal>` of a file, evaluated. */
  constants(sf) {
    const ts = this.ts;
    const env = new Map();
    for (const st of sf.statements) {
      if (!ts.isVariableStatement(st)) continue;
      for (const d of st.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) {
          const v = this.value(d.initializer, env);
          if (v !== UNKNOWN) env.set(d.name.text, v);
        }
      }
    }
    return env;
  }

  /** The value of a constant expression (strings, numbers, object literals, names of constants), or UNKNOWN. */
  value(node, env) {
    const ts = this.ts;
    if (!node) return UNKNOWN;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isNumericLiteral(node)) return Number(node.text);
    if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
    if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node) || (ts.isSatisfiesExpression && ts.isSatisfiesExpression(node))) return this.value(node.expression, env);
    if (ts.isIdentifier(node)) return env && env.has(node.text) ? env.get(node.text) : UNKNOWN;
    if (ts.isObjectLiteralExpression(node)) {
      const o = {};
      for (const p of node.properties) {
        if (ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) {
          const v = this.value(p.initializer, env);
          if (v === UNKNOWN) return UNKNOWN;
          o[p.name.text] = v;
        } else if (ts.isShorthandPropertyAssignment(p)) {
          const v = this.value(p.name, env);
          if (v === UNKNOWN) return UNKNOWN;
          o[p.name.text] = v;
        } else return UNKNOWN;
      }
      return o;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const o = this.value(node.expression, env);
      return o !== UNKNOWN && o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, node.name.text) ? o[node.name.text] : UNKNOWN;
    }
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken;
      const ne = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken;
      if (eq || ne) {
        const a = this.value(node.left, env);
        const b = this.value(node.right, env);
        if (a === UNKNOWN || b === UNKNOWN) return UNKNOWN;
        return eq ? a === b : a !== b;
      }
    }
    return UNKNOWN;
  }

  /** journeys/index.ts: `Group1: new SearchJourney(h, 'Group1')` → Group1 → SearchJourney. */
  groupClasses() {
    const ts = this.ts;
    const out = new Map();
    // journeys/index.ts maps the groups; without it, any journeys/ file that does.
    const index = this.sources.has("journeys/index.ts") ? ["journeys/index.ts"] : [...this.sources.keys()].filter((p) => /^journeys\//.test(p));
    for (const path of index) {
      const sf = this.sources.get(path);
      const visit = (n) => {
        if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && n.initializer && ts.isNewExpression(n.initializer) && ts.isIdentifier(n.initializer.expression)) {
          out.set(n.name.text, n.initializer.expression.text);
        }
        ts.forEachChild(n, visit);
      };
      visit(sf);
    }
    return out;
  }

  method(className, name) {
    for (let c = this.classes.get(className), guard = 0; c && guard < 10; c = this.classes.get(c.base), guard++) {
      if (c.methods.has(name)) return { m: c.methods.get(name), owner: c };
    }
    return null;
  }

  /** The flow of one group: the skeleton of the journey's run() with its body() spliced in. */
  group(g) {
    const cls = this.journeyOf.get(g);
    if (!cls) throw new Error(`journeys/ names no journey for ${g}`);
    const pagesM = this.method(cls, "pages");
    const bodyM = this.method(cls, "body");
    const runM = this.skeleton(cls);
    if (!pagesM || !bodyM || !runM) throw new Error(`${cls} has no ${!pagesM ? "pages()" : !bodyM ? "body()" : "method that calls this.body()"} the reader can follow`);
    const pages = this.pageMap(pagesM.m);
    const pauses = {};
    this.drawn = new Set();
    this.walkedFiles = new Set();
    const ctx = { pages, pauses, consts: this.classes.get(cls).consts, body: null, cls };
    ctx.body = this.list(bodyM.m.body.statements, ctx, "body");
    const items = this.list(runM.m.body.statements, ctx, "top");
    if (!ctx.bodyUsed) throw new Error(`the reader did not find where ${cls}'s run() calls body()`);
    // Every mention of `chance` in the code this group runs must sit inside a chance the drawing shows: one in a helper,
    // a catch, an alias, an element access, a page or a sibling journey's export would otherwise vanish from the page.
    // Scanned: every journeys/ file, the journey's base classes' files and the files of the pages it walked — whole
    // files, minus the classes of the OTHER groups' journeys (their chances are theirs).
    const files = new Set([...this.sources.keys()].filter((f) => /^(journeys|pages)\//.test(f)));
    for (let c = this.classes.get(cls), guard = 0; c && guard < 10; c = this.classes.get(c.base), guard++) files.add(c.file);
    for (const f of this.walkedFiles) files.add(f);
    const chain = new Set();
    for (let c = cls, guard = 0; c && guard < 10; c = this.classes.get(c) && this.classes.get(c).base, guard++) chain.add(c);
    const others = [...this.journeyOf.values()].filter((n) => !chain.has(n)).map((n) => this.classes.get(n)).filter(Boolean).map((c) => c.decl);
    const inside = (n, d) => d.pos <= n.pos && n.end <= d.end && d.getSourceFile() === n.getSourceFile();
    for (const f of files) {
      const stray = this.chanceWords(this.sources.get(f)).find((n) => !others.some((d) => inside(n, d)) && ![...this.drawn].some((d) => inside(n, d)));
      if (stray) throw new Error(`a chance the drawing does not show (${f}, line ${lineOf(stray)})`);
    }
    return { items: tidy(items), pauses: Object.fromEntries(Object.entries(pauses).map(([k, v]) => [k, [...v]])) };
  }

  /** The pass every journey shares: the method of the class or its bases that calls `this.body(…)` (run(), #pass(), …). */
  skeleton(className) {
    const ts = this.ts;
    const callsBody = (m) => {
      let hit = false;
      const visit = (n) => {
        if (hit) return;
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.kind === ts.SyntaxKind.ThisKeyword && n.expression.name.text === "body") { hit = true; return; }
        ts.forEachChild(n, visit);
      };
      visit(m.body);
      return hit;
    };
    for (let c = this.classes.get(className), guard = 0; c && guard < 10; c = this.classes.get(c.base), guard++) {
      for (const [name, m] of c.methods) if (name !== "body" && callsBody(m)) return { m, owner: c };
    }
    return null;
  }

  /** pages(): `return { home: new HomePage(ctx), … }` → home → HomePage. */
  pageMap(m) {
    const ts = this.ts;
    const map = new Map();
    const visit = (n) => {
      if (ts.isPropertyAssignment(n) && (ts.isIdentifier(n.name) || ts.isStringLiteral(n.name)) && ts.isNewExpression(n.initializer) && ts.isIdentifier(n.initializer.expression)) map.set(n.name.text, n.initializer.expression.text);
      ts.forEachChild(n, visit);
    };
    visit(m.body);
    if (!map.size) throw new Error("pages() builds no page the reader can follow");
    return map;
  }

  /**
   * A statement list of a journey → items. `where` is the list's place, which an exit of a choice must match:
   * "top" (the body or the skeleton: `return` ends the visit), "loop" (a loop's own body: `continue` / `break`), or
   * "nested" (any other block: a chance exit there leaves more than the list, which the drawing cannot show).
   */
  list(statements, ctx, where = "nested") {
    const out = [];
    const sts = [...statements];
    for (let i = 0; i < sts.length; i++) {
      const st = sts[i];
      const r = this.statement(st, ctx, sts.slice(i + 1), where);
      out.push(...r.items);
      if (r.consumedRest) break;
    }
    return out;
  }

  statement(st, ctx, rest, where) {
    const ts = this.ts;
    const none = { items: [] };
    // A bare block or a try is its own list: a chance exit inside it would also skip what follows it.
    if (ts.isBlock(st)) return { items: this.list(st.statements, ctx, "nested") };
    if (ts.isTryStatement(st)) return { items: [...this.list(st.tryBlock.statements, ctx, "nested"), ...(st.finallyBlock ? this.list(st.finallyBlock.statements, ctx, "nested") : [])] };
    if (ts.isIfStatement(st)) return this.ifStatement(st, ctx, rest, where);
    if (ts.isForStatement(st) || ts.isWhileStatement(st) || ts.isDoStatement(st) || ts.isForOfStatement(st) || ts.isForInStatement(st)) {
      const head = ts.isForStatement(st) ? [st.initializer, st.condition, st.incrementor] : [st.expression];
      for (const h of head.filter(Boolean)) if (this.pageCallIn(h, ctx)) throw new Error(`a page call in a loop's header (line ${lineOf(h)}): the reader does not draw it`);
      if (ts.isForStatement(st)) this.noChoiceIn([st.initializer, st.incrementor].filter(Boolean), ctx);
      const label = this.loopLabel(st);
      const cond = ts.isForStatement(st) ? st.condition || st : st.expression;
      const onChance = this.chanceCalls(cond).length > 0;
      // The drawing writes the loop's condition where the code checks it: a do-while's in the loop's end symbol.
      return { items: [{ loop: label, ...(onChance ? { key: true } : {}), ...(ts.isDoStatement(st) ? { test: "end" } : {}), items: this.list(ts.isBlock(st.statement) ? st.statement.statements : [st.statement], ctx, "loop") }] };
    }
    if (ts.isContinueStatement(st) || ts.isBreakStatement(st) || ts.isThrowStatement(st) || ts.isEmptyStatement(st)) return none;
    if (ts.isExpressionStatement(st) || ts.isVariableStatement(st) || ts.isReturnStatement(st)) return { items: this.calls(st, ctx) };
    if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) return none;
    throw new Error(`a ${ts.SyntaxKind[st.kind]} in a journey the reader does not follow (line ${lineOf(st)})`);
  }

  /** Does a branch only leave (return / continue / break as its last statement)? */
  exits(st) {
    const ts = this.ts;
    if (!st) return false;
    if (ts.isBlock(st)) return st.statements.length > 0 && this.exits(st.statements[st.statements.length - 1]);
    return ts.isReturnStatement(st) || ts.isContinueStatement(st) || ts.isBreakStatement(st) || ts.isThrowStatement(st);
  }

  /** Every `<x>.chance(<y>.chance.<key>)` call under a node. */
  chanceCalls(node) {
    const ts = this.ts;
    const out = [];
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "chance") {
        const a = n.arguments[0];
        out.push({ call: n, key: n.arguments.length === 1 && ts.isPropertyAccessExpression(a) && ts.isPropertyAccessExpression(a.expression) && a.expression.name.text === "chance" ? a.name.text : null });
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
  }

  /**
   * The chance of a condition, in the shapes the reader draws: `chance(k)`, `!chance(k)`, `A && chance(k)` and
   * `A || !chance(k)` (A holding no chance), each optionally in parentheses. null when there is none; any other shape
   * (two chances, `!(A && chance)`, `chance(k) === false`, a chance not read from methodology.chance) throws, so the
   * group falls back to model order instead of a drawing with the branches swapped.
   */
  chance(cond) {
    const ts = this.ts;
    this.noRawChance(cond);
    const all = this.chanceCalls(cond);
    if (!all.length) return null;
    const refuse = (why) => { throw new Error(`a chance in a condition the reader does not draw (${why}, line ${lineOf(cond)})`); };
    if (all.length > 1) refuse("more than one chance");
    if (!all[0].key) refuse("not read from methodology.chance");
    const strip = (n) => { while (ts.isParenthesizedExpression(n)) n = n.expression; return n; };
    const isCall = (n) => strip(n) === all[0].call;
    const isNot = (n) => { const x = strip(n); return ts.isPrefixUnaryExpression(x) && x.operator === ts.SyntaxKind.ExclamationToken && isCall(x.operand); };
    const c = strip(cond);
    const op = ts.isBinaryExpression(c) ? c.operatorToken.kind : null;
    const out = (negated, shape, with_) => { this.drawn.add(all[0].call); return { key: all[0].key, negated, shape, ...(with_ ? { with: with_ } : {}) }; };
    if (isCall(c)) return out(false, "plain");
    if (isNot(c)) return out(true, "plain");
    // `A && chance(k)`, `A || !chance(k)`: A is the code's own condition, drawn as a choice of its own (`with`).
    if (op === ts.SyntaxKind.AmpersandAmpersandToken && isCall(c.right)) return out(false, "and", c.left);
    if (op === ts.SyntaxKind.BarBarToken && isNot(c.right)) return out(true, "or", c.left);
    return refuse("its shape");
  }

  /** A chance or a page choice where the reader cannot draw it (a variable, an argument, a ternary…) throws. */
  noChoiceIn(nodes, ctx) {
    for (const n of nodes) {
      const c = this.chanceCalls(n);
      if (c.length) throw new Error(`a chance outside an if or loop condition (line ${lineOf(c[0].call)}): the reader cannot draw that choice`);
      this.noRawChance(n);
    }
  }

  /** `<x>.chance.<key>` read other than as the argument of `.chance()` (e.g. `rng.next() * 100 < m.chance.k`) throws. */
  noRawChance(node) {
    const ts = this.ts;
    const visit = (n) => {
      if (ts.isPropertyAccessExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "chance") {
        const p = n.parent;
        const asArg = p && ts.isCallExpression(p) && ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === "chance" && p.arguments[0] === n;
        if (!asArg) throw new Error(`methodology.chance.${n.name.text} is read outside a chance() call (line ${lineOf(n)}): the reader cannot draw that choice`);
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  }

  /** Does a branch leave from anywhere but its last statement (inside a try, a nested if, …)? Loops and functions inside
   * it keep their own continue/break/return. */
  innerExit(branch) {
    const ts = this.ts;
    const sts = ts.isBlock(branch) ? [...branch.statements] : [branch];
    if (sts.length && this.exits(sts[sts.length - 1]) && !ts.isBlock(sts[sts.length - 1])) sts.pop();
    let hit = false;
    const visit = (n, inLoop) => {
      if (hit) return;
      if (ts.isFunctionLike(n)) return;
      // A guard inside the branch (an if without a chance, one arm leaving) is an error path, not drawn anyway; an if
      // whose two arms both leave does leave the branch.
      if (ts.isIfStatement(n) && !this.chanceCalls(n.expression).length) {
        const t = this.exits(n.thenStatement);
        const e = this.exits(n.elseStatement);
        if (t && e) { hit = true; return; }
        if (t) { if (n.elseStatement) visit(n.elseStatement, inLoop); return; }
        if (e) { visit(n.thenStatement, inLoop); return; }
      }
      if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) { hit = true; return; }
      if ((ts.isContinueStatement(n) || ts.isBreakStatement(n)) && !inLoop) { hit = true; return; }
      const loop = ts.isForStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isSwitchStatement(n);
      ts.forEachChild(n, (c) => visit(c, inLoop || loop));
    };
    for (const st of sts) visit(st, false);
    return hit;
  }

  /**
   * Every node that names `chance` (an identifier, a property or binding name, a 'chance' string key) or a key of
   * methodology.chance as a string ('openProductPage' handed to a helper that rolls it). Types are skipped: they do
   * not run.
   */
  chanceWords(node) {
    const ts = this.ts;
    const keys = new Set(Object.keys((this.model && this.model.methodology && this.model.methodology.chance) || {}));
    const out = [];
    const visit = (n) => {
      if (ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) || ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
      if ((ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) && n.text === "chance") out.push(n);
      else if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) && (n.text === "chance" || keys.has(n.text))) out.push(n);
      ts.forEachChild(n, visit);
    };
    if (node) visit(node);
    return out;
  }

  /** A page call anywhere under a node. */
  pageCallIn(node, ctx) {
    const ts = this.ts;
    let hit = false;
    const v = (x) => {
      if (hit) return;
      if (ts.isCallExpression(x) && ts.isPropertyAccessExpression(x.expression) && ts.isPropertyAccessExpression(x.expression.expression) && ts.isIdentifier(x.expression.expression.expression) && ctx.pages.has(x.expression.expression.name.text)) { hit = true; return; }
      ts.forEachChild(x, v);
    };
    v(node);
    return hit;
  }

  ifStatement(st, ctx, rest, where) {
    const ts = this.ts;
    const ch = this.chance(st.expression);
    const pre = this.calls(st.expression, ctx, ch ? ch.shape : null);
    const thenExits = this.exits(st.thenStatement);
    const elseExits = this.exits(st.elseStatement);
    const block = (s) => (s ? this.list(ts.isBlock(s) ? s.statements : [s], ctx) : []);
    if (ch) {
      const p = probability(this.model, ch.key);
      const q = p == null ? null : 100 - p;
      if (ch.shape === "or" && !thenExits) throw new Error(`\`… || !chance\` without an exit (line ${lineOf(st)}): the reader does not draw it`);
      for (const b of [st.thenStatement, st.elseStatement]) if (b && this.innerExit(b)) throw new Error(`a chance branch that leaves from inside a try or a nested if (line ${lineOf(b)}): the reader cannot draw where the user goes`);
      if (thenExits && elseExits) throw new Error(`a chance whose two branches both leave (line ${lineOf(st)}): the reader does not draw it`);
      if (thenExits || elseExits) {
        // A branch that only leaves (`if (… || !chance(k)) continue;`, `if (chance(k)) return;`, `else continue;`):
        // the other branch goes on with the rest of the list, so the rest belongs to that branch only. The exit must
        // leave exactly this list, or the drawing would send the user into steps the exit skips.
        const leaving = thenExits ? st.thenStatement : st.elseStatement;
        const last = lastOf(leaving, ts);
        // A throw is never drawn: whether sign-out still runs depends on the skeleton's try/finally.
        if (ts.isThrowStatement(last)) throw new Error(`a chance branch that throws (line ${lineOf(last)}): the reader does not draw where the user goes`);
        const fits = ts.isReturnStatement(last) ? where === "top" || where === "body" : where === "loop";
        if (!fits) throw new Error(`a chance whose exit leaves more than its block (line ${lineOf(last)}): the reader cannot draw where the user goes`);
        const word = where === "body" && ts.isReturnStatement(last) ? "skips to sign-out" : exitWord(last, ts);
        const leaves = block(leaving);
        const other = thenExits ? st.elseStatement : st.thenStatement;
        const goesOn = [...block(other), ...this.list(rest, ctx, where)];
        // The chance is true on the then-branch, unless negated.
        const thenTrue = !ch.negated;
        const thenB = thenExits ? { items: leaves, word } : { items: goesOn };
        const elseB = thenExits ? { items: goesOn } : { items: leaves, word };
        const trueB = thenTrue ? thenB : elseB;
        const falseB = thenTrue ? elseB : thenB;
        const c = choice(ch.key, [{ p, yes: true, ...trueB }, { p: q, ...falseB }]);
        if (!ch.with) return { items: [...pre, c], consumedRest: true };
        // `if (A || !chance(k)) <exit>`: A true leaves at once, A false goes to the chance. Any other mix of a condition
        // and a chance with an exit would repeat the steps that go on: drawn as the chance alone, as before 0.6.1.
        if (ch.shape !== "or" || !thenExits) return { items: [...pre, c], consumedRest: true };
        return { items: [...pre, codeChoice(ch.with, ts, { items: leaves, word }, { items: [c] })], consumedRest: true };
      }
      const yes = ch.negated ? block(st.elseStatement) : block(st.thenStatement);
      const no = ch.negated ? block(st.thenStatement) : block(st.elseStatement);
      const c = choice(ch.key, [{ p, items: yes, yes: true }, { p: q, items: no }]);
      if (!ch.with) return { items: [...pre, c] };
      // `if (A && chance(k)) …`: A false skips the chance. With an else, A false would repeat the else's steps: drawn as
      // the chance alone, as before 0.6.1.
      if (ch.shape !== "and" || block(st.elseStatement).length) return { items: [...pre, c] };
      return { items: [...pre, codeChoice(ch.with, ts, { items: [c] }, { items: [] })] };
    }
    // A loop's own exit on a condition of the code (`if (!products.length) continue;`, `… break;`) is a normal way
    // through — nothing found, the next pass — and is drawn: the rest of the loop goes on the other branch.
    const leaving = thenExits ? st.thenStatement : elseExits ? st.elseStatement : null;
    const last = leaving && lastOf(leaving, ts);
    if (leaving && !(thenExits && elseExits) && where === "loop" && (ts.isContinueStatement(last) || ts.isBreakStatement(last)) && !last.label && !this.innerExit(leaving)) {
      this.noChoiceIn([leaving], ctx);
      const out = { items: block(leaving), word: exitWord(last, ts) };
      const on = { items: [...block(thenExits ? st.elseStatement : st.thenStatement), ...this.list(rest, ctx, where)] };
      return { items: [...pre, codeChoice(st.expression, ts, thenExits ? out : on, thenExits ? on : out)], consumedRest: true };
    }
    // A guard that leaves the visit (`return { skip }`, a failure): an error path, not drawn — but a choice inside it
    // would be lost, so it must hold none.
    if (thenExits) { this.noChoiceIn([st.thenStatement], ctx); return { items: [...pre, ...block(st.elseStatement)] }; }
    if (elseExits) { this.noChoiceIn([st.elseStatement], ctx); return { items: [...pre, ...block(st.thenStatement)] }; }
    const t = block(st.thenStatement);
    const e = block(st.elseStatement);
    // A condition of the code (no chance) that opens steps on one side or both is a choice too, asked in the code's own
    // words and without a probability: drawn as one more step, the user would always take it (`if (order) open(order)`).
    if (t.length || e.length) return { items: [...pre, codeChoice(st.expression, ts, { items: t }, { items: e })] };
    return { items: pre };
  }

  /**
   * What a loop repeats, in words. «Repeats N times» only for exactly `<i> < <methodology number>`; the cart filling up
   * to the profile's lines when one `&&` part is `….cart.lines < <name>`; a chance as such; else the condition's text.
   */
  loopLabel(st) {
    const ts = this.ts;
    const cond = ts.isForStatement(st) || ts.isWhileStatement(st) || ts.isDoStatement(st) ? (st.condition || st.expression) : st.expression;
    if (!cond) return "Repeats";
    const text = cond.getText().replace(/\s+/g, " ");
    if (ts.isForOfStatement(st) || ts.isForInStatement(st)) { this.noRawChance(cond); if (this.chanceCalls(cond).length) throw new Error(`a chance in a loop's list (line ${lineOf(cond)})`); return `Repeats for each of ${text}`; }
    const ch = this.chance(cond);
    if (ch) {
      if (ch.shape !== "plain") throw new Error(`a loop on a chance and something else (line ${lineOf(cond)}): the reader does not draw it`);
      const p = probability(this.model, ch.key);
      return `${ts.isDoStatement(st) ? "Runs once, then repeats" : "Repeats"} while the user chooses to${p == null ? "" : ` (${ch.negated ? 100 - p : p}% each time)`}`;
    }
    const parts = [];
    const split = (n) => {
      while (ts.isParenthesizedExpression(n)) n = n.expression;
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) { split(n.left); split(n.right); } else parts.push(n);
    };
    split(cond);
    for (const part of parts) {
      const m = /\.cart\.lines\s*<\s*([A-Za-z_$][\w$]*)$/.exec(part.getText().replace(/\s+/g, " "));
      if (!m) continue;
      const name = m[1];
      const dflt = this.model && this.model.data && typeof this.model.data[name] === "number" ? this.model.data[name] : null;
      const per = Object.entries((this.model && this.model.profiles) || {}).filter(([, p]) => p && typeof p[name] === "number" && p[name] !== dflt).map(([k, p]) => `${p[name]} in the ${k} run`);
      if (dflt == null && !per.length) break;
      return `Repeats until the cart holds ${dflt != null ? `${dflt} product lines${per.length ? ` (${per.join(", ")})` : ""}` : per.join(", ")}`;
    }
    const c = parts.length === 1 ? parts[0] : null;
    if (c && ts.isBinaryExpression(c) && c.operatorToken.kind === ts.SyntaxKind.LessThanToken && ts.isIdentifier(c.left) && ts.isPropertyAccessExpression(c.right)) {
      const chain = c.right.getText().replace(/\s+/g, "").split(".");
      const meth = (this.model && this.model.methodology) || {};
      for (let k = 1; k < chain.length; k++) {
        if (chain[k] === "chance" || chain[k] === "think") break;     // percentages and pauses are not counts
        const v = chain.slice(k).reduce((o, x) => (o && typeof o === "object" ? o[x] : undefined), meth);
        if (typeof v === "number") return `Repeats ${v} times`;
      }
    }
    return `Repeats while ${text}`;
  }

  /**
   * The page calls of an expression or statement, in source order, each expanded to its steps. `chanceShape` is set
   * when the node is an if condition whose chance was read: then only the part before the chance may call a page.
   * A ternary, or `&&` / `||` / `??` with a page call on its right, is a choice the reader cannot draw: it throws.
   */
  calls(node, ctx, chanceShape = null) {
    const ts = this.ts;
    if (!chanceShape) this.noChoiceIn([node], ctx);
    const out = [];
    const hasPage = (n) => this.pageCallIn(n, ctx);
    const visit = (n) => {
      // A page call inside a local function or a callback runs where it is called, as often as it is called.
      if (ts.isFunctionLike(n) && hasPage(n)) throw new Error(`a page call inside a function or callback (line ${lineOf(n)}): the reader cannot draw when it runs`);
      if (ts.isConditionalExpression(n) && (hasPage(n.whenTrue) || hasPage(n.whenFalse))) throw new Error(`a page call inside a ?: (line ${lineOf(n)}): the reader cannot draw that choice`);
      if (ts.isBinaryExpression(n) && [ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(n.operatorToken.kind) && hasPage(n.right)) {
        throw new Error(`a page call on the right of ${n.operatorToken.getText()} (line ${lineOf(n)}): the reader cannot draw when it runs`);
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const callee = n.expression;
        // this.body(…) in run(): the journey's own part.
        if (callee.expression.kind === ts.SyntaxKind.ThisKeyword && callee.name.text === "body") {
          if (!ctx.body) throw new Error("body() is called before it is read");
          ctx.bodyUsed = true;
          out.push(...ctx.body);
          return;
        }
        // this.<helper>(…) of the journey: its steps and choices are not read, so it is refused.
        if (callee.expression.kind === ts.SyntaxKind.ThisKeyword && callee.name.text !== "pages" && this.method(ctx.cls, callee.name.text)) {
          throw new Error(`the journey calls its own ${callee.name.text}() (line ${lineOf(n)}): the reader follows only body() and the pages`);
        }
        // p.<page>.<method>(…)
        if (ts.isPropertyAccessExpression(callee.expression) && ts.isIdentifier(callee.expression.expression) && ctx.pages.has(callee.expression.name.text)) {
          n.arguments.forEach(visit);
          const page = ctx.pages.get(callee.expression.name.text);
          const args = n.arguments.map((a) => this.value(a, ctx.consts));
          for (const s of this.pageSteps(page, callee.name.text, args, ctx.pauses)) out.push({ s });
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return out;
  }

  /** The step names one page method opens, in order; its pauses go to ctx.pauses of the step they wait around. */
  pageSteps(className, methodName, args, pauses) {
    const steps = [];
    const waiting = [];
    const sink = {
      step: (name) => {
        steps.push(name);
        for (const k of waiting.splice(0)) (pauses[name] ||= new Set()).add(k);
      },
      count: () => steps.length,
      pause: (k) => { if (steps.length) (pauses[steps[steps.length - 1]] ||= new Set()).add(k); else waiting.push(k); },
    };
    this.walkMethod(className, methodName, args, sink, 0);
    for (const k of waiting.splice(0)) if (steps.length) (pauses[steps[steps.length - 1]] ||= new Set()).add(k);
    return steps;
  }

  walkMethod(className, methodName, args, sink, depth) {
    const ts = this.ts;
    if (depth > 6) return;
    const found = this.method(className, methodName);
    if (!found) throw new Error(`${className}.${methodName}() is not in pages/`);
    const { m, owner } = found;
    this.walkedFiles.add(owner.file);
    const word = this.chanceWords(m.body)[0];
    if (word) throw new Error(`${className}.${methodName}() makes a chance itself (line ${lineOf(word)}): the reader draws a choice only in a journey`);
    const env = new Map(owner.consts);
    m.parameters.forEach((p, i) => {
      if (!ts.isIdentifier(p.name)) return;
      const v = args[i] !== undefined && args[i] !== UNKNOWN ? args[i] : p.initializer ? this.value(p.initializer, env) : UNKNOWN;
      if (v !== UNKNOWN) env.set(p.name.text, v);
    });
    // A local `const f = () => {…}` is walked where it is called (or handed to step()), not where it is written.
    const local = new Map();
    const fnBody = (a) => (a && ts.isIdentifier(a) && local.has(a.text) ? local.get(a.text) : null);
    const visit = (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
        local.set(n.name.text, n.initializer.body);
        return;
      }
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && local.has(n.expression.text)) {
        n.arguments.forEach(visit);
        const body = local.get(n.expression.text);
        local.delete(n.expression.text);                 // no recursion through a local function
        visit(body);
        local.set(n.expression.text, body);
        return;
      }
      if (ts.isIfStatement(n)) {
        const c = this.value(n.expression, env);
        visit(n.expression);
        if (c === true) visit(n.thenStatement);
        else if (c === false) { if (n.elseStatement) visit(n.elseStatement); }
        else {
          const before = sink.count();
          visit(n.thenStatement);
          const inThen = sink.count() - before;
          if (inThen && this.exits(n.thenStatement)) throw new Error(`${className}.${methodName}() opens a step and leaves on a condition the reader cannot decide (line ${lineOf(n)})`);
          if (n.elseStatement) {
            visit(n.elseStatement);
            if (inThen && sink.count() - before > inThen) throw new Error(`${className}.${methodName}() opens one step or another on a condition the reader cannot decide (line ${lineOf(n)})`);
          }
        }
        // `if (a === b) return this.step(a…)` decided statically: what follows the return is not reached.
        if (c === true && this.exits(n.thenStatement)) throw STOP;
        return;
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const callee = n.expression;
        const name = callee.name.text;
        const onThis = callee.expression.kind === ts.SyntaxKind.ThisKeyword;
        if (onThis && name === "step" && n.arguments.length >= 1) {
          const v = this.value(n.arguments[0], env);
          sink.step(v === UNKNOWN ? `?${n.arguments[0].getText()}` : String(v));
          for (const a of n.arguments.slice(1)) { const b = fnBody(a); visit(b || a); }
          return;
        }
        if (name === "pause" && n.arguments.length >= 1 && ts.isStringLiteral(n.arguments[0])) { sink.pause(n.arguments[0].text); return; }
        if (onThis && this.method(className, name)) {
          n.arguments.forEach(visit);
          this.walkMethod(className, name, n.arguments.map((a) => this.value(a, env)), sink, depth + 1);
          return;
        }
      }
      ts.forEachChild(n, visit);
    };
    try {
      for (const st of m.body.statements) visit(st);
    } catch (e) {
      if (e !== STOP) throw e;
    }
  }
}

const STOP = Symbol("stop");
const lineOf = (n) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
const lastOf = (s, ts) => (ts.isBlock(s) ? s.statements[s.statements.length - 1] : s);
/** What an empty branch's exit does to the visit. */
const exitWord = (last, ts) => (last && ts.isContinueStatement(last) ? "next pass" : last && ts.isBreakStatement(last) ? "leaves the loop" : "ends the visit");

function probability(model, key) {
  const v = model && model.methodology && model.methodology.chance && model.methodology.chance[key];
  return typeof v === "number" && v >= 0 && v <= 100 ? v : null;
}

/** A choice with its branch labels: `80% · yes`, or the branch's first step when the two branches start differently. */
function choice(key, branches) {
  const firsts = branches.map((b) => stepsOf(b.items)[0] || null);
  const distinct = firsts.every(Boolean) && new Set(firsts).size === firsts.length;
  return {
    q: question(key),
    key,
    ...(branches.some((b) => b.word) ? { leaves: true } : {}),
    b: branches.map((b, i) => ({
      p: b.p,
      label: `${b.p == null ? "" : `${b.p}% · `}${distinct ? firsts[i] : b.items.length || !b.word ? (b.yes ? "yes" : "no") : b.word}${b.word && b.items.length && b.word !== "next pass" ? `, then ${b.word}` : ""}`,
      items: b.items,
      // Where the branch goes once its steps are done, when that is not the next step: the drawing routes it there.
      ...(b.word ? { exit: b.word } : {}),
    })),
  };
}

/**
 * A condition of the code (no chance): a choice with no probability, asked in plain words when CONDITIONS has them and
 * in the code's own words otherwise; `code` keeps the code's text. A leading `!` is read off the question so it is
 * asked positively (`!products.length` → «Products found?», its answers swapped).
 * `onTrue` / `onFalse`: the items taken when the condition holds / fails, each with its exit word when it leaves. The
 * branch that goes on is drawn first, straight down.
 */
function codeChoice(expr, ts, onTrue, onFalse) {
  let e = expr, negated = false;
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.ExclamationToken) { negated = true; e = e.operand; }
  const text = e.getText().replace(/\s+/g, " ");
  // The positive question's «yes» is the condition holding, or failing when it was negated.
  const yes = negated ? onFalse : onTrue, no = negated ? onTrue : onFalse;
  const branch = (b, word) => ({ p: null, label: b.word && !b.items.length ? `${word} · ${b.word}` : b.word ? `${word}, then ${b.word}` : word, items: b.items, ...(b.word ? { exit: b.word } : {}) });
  const bs = [branch(yes, "yes"), branch(no, "no")];
  if (bs[0].exit && !bs[1].exit) bs.reverse();
  return { q: CONDITIONS[text] || `${text}?`, key: null, code: text, b: bs };
}

/**
 * Drop empty loops and choices whose branches reach no step (a choice of nothing draws nothing) — but never one that
 * holds a chance: a chance whose branches open no step decides something later (a flag, a mode, a counter) that the
 * reader cannot draw, so the group falls back instead of losing the choice.
 */
function tidy(items) {
  const out = [];
  for (const i of items) {
    if (i.s) out.push(i);
    else if (i.loop) {
      const inner = tidy(i.items);
      if (inner.length) out.push({ loop: i.loop, ...(i.test ? { test: i.test } : {}), items: inner });
      else if (i.key) throw new Error(`a loop on a chance that opens no step («${i.loop}»): it decides something the reader cannot draw`);
    } else {
      const b = i.b.map((x) => ({ ...x, items: tidy(x.items) }));
      if (b.some((x) => x.items.length) || i.leaves) out.push({ ...i, b });
      else if (i.key) throw new Error(`a chance whose branches open no step («${i.q}»): it decides something later the reader cannot draw`);
    }
  }
  return out;
}
