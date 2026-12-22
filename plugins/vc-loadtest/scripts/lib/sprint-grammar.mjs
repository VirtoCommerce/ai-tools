// scripts/lib/sprint-grammar.mjs — the code rules of the sprint zone as an ALLOWLIST (D-071, knowledge/harness-rules.md
// §The sprint zone's code).
//
// A changed .ts/.js file of operations/, domain/, pages/ or journeys/ is parsed with the TypeScript compiler API and its
// WHOLE syntax tree is walked: every node must be of a kind and a shape this module lists, every name must be one the
// file declares or one of a few globals, and every property name must not be one of the names that reach a constructor,
// a prototype, the core's sender or a secret. Anything else is refused, naming the file, the line and the node kind: a
// person's PR. Fail closed: a file that does not parse, a kind nobody listed, or a `typescript` that cannot be loaded
// refuses. Types are never walked (they do not run). Pure: a text in, refusals out.
import { createRequire } from "node:module";

let TS = undefined;
/** The plugin's own `typescript` (package.json pins it), or null when it cannot be loaded. */
export function loadTs() {
  if (TS !== undefined) return TS;
  try {
    const mod = createRequire(import.meta.url)("typescript");
    TS = mod && typeof mod.createSourceFile === "function" && /^5\./.test(String(mod.version)) ? mod : null;
  } catch {
    TS = null;
  }
  return TS;
}

/** open() reads only a GraphQL document of graphql/, as a literal. */
const OPEN_ARG = /^\.\.\/graphql\/[A-Za-z0-9_]+\.graphql$/;
/** Globals the sprint zone may name, and how. Every other global (__ENV, globalThis, eval, Function, Reflect, require,
 * console, JSON, …) is simply not declared, so it is refused. */
const GLOBAL_VALUES = new Set(["undefined", "NaN", "Infinity"]);
const GLOBAL_CALLS = new Set(["String", "Number", "Boolean"]);
const GLOBAL_MEMBERS = Object.freeze({ Array: ["isArray"], Object: ["keys", "values"], Math: ["min", "max", "floor", "ceil", "round", "abs"] });
const GLOBAL_NEW = new Set(["Error"]);
const ALLOWED_GLOBALS = new Set([...GLOBAL_VALUES, ...GLOBAL_CALLS, ...Object.keys(GLOBAL_MEMBERS), ...GLOBAL_NEW, "open"]);
/** Property names never written or read in the sprint zone: the way to the Function constructor and to prototypes,
 * a call with another `this`, the core's own sender and the storefront's address, and the secrets a session holds. */
export const BANNED_NAMES = new Set([
  "constructor", "prototype", "__proto__", "__defineGetter__", "__defineSetter__", "__lookupGetter__", "__lookupSetter__",
  "caller", "callee", "arguments", "call", "apply", "bind",
  "storefrontUrl", "post",
  "account", "accounts", "password", "headers", "authorization", "token", "accessToken", "authorize", "pool", "pools",
]);
/** The core's configuration: never on the left of an assignment (the core freezes it too). */
const CONFIG_NAMES = new Set(["config", "env", "model", "methodology", "profile", "thresholds", "groups", "versions", "phases", "keywords", "data"]);
/** The values the sprint zone may import from core/: the base class a journey extends. Every other core value (LoadConfig,
 * AuthClient, ApiClient, Harness, …) would let a branch build its own config and client around a real session. */
const CORE_VALUES = new Set(["Journey"]);

/** k6 reads only .ts as TypeScript (.mts and .cts as JavaScript, measured on k6 1.3.0), so only .ts is parsed as TS. */
const isTsPath = (p) => /\.ts$/.test(p);
const isCodeSpec = (p) => /\.(m?js|cjs|ts)$/.test(p);
const dirOf = (p) => p.slice(0, p.lastIndexOf("/") + 1);
function joinPath(dir, rel) {
  const out = [];
  for (const x of `${dir}${rel}`.split("/")) { if (x === "..") out.pop(); else if (x !== "." && x !== "") out.push(x); }
  return out.join("/");
}

/**
 * The refusals of one sprint-zone code file under the allowlist.
 * @param {string} path      the full path (K6_Platform/load-tests/…)
 * @param {string} text      the file's text on the branch
 * @param {{ loadTests: string, importable: string[], think?: string[]|null, journeys?: boolean }} opts
 *   loadTests: the harness folder prefix; importable: the full path prefixes an import may land in; think: methodology.think names (null = unreadable); journeys: the file is a journey
 * @returns {string[]}
 */
export function grammarRefusals(path, text, { loadTests, importable, think = null, journeys = false }) {
  const short = path.startsWith(loadTests) ? path.slice(loadTests.length) : path;
  const ts = loadTs();
  if (!ts) return [`${short}: the TypeScript compiler (the plugin's pinned typescript 5) cannot be loaded, so the file cannot be read against the allowlist — refused (run npm install in the plugin)`];
  const kindName = kindNames(ts);
  const sf = ts.createSourceFile(path, String(text), ts.ScriptTarget.ES2022, true, isTsPath(path) ? ts.ScriptKind.TS : ts.ScriptKind.JS);
  const out = [];
  const lineOf = (n) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;
  const refuse = (n, what) => out.push(`${short}:${lineOf(n)}: ${what} — refused in the sprint zone (its code is read against an allowlist; anything else is a person's PR)`);
  const notListed = (n) => refuse(n, `${kindName[n.kind] || n.kind} is not in the allowlist`);
  if (/\.(mts|cts)$/.test(path)) return [`${short}: a .mts/.cts file — k6 reads it as JavaScript while TypeScript reads it as TypeScript, so the allowlist would judge another program than the one that runs — refused in the sprint zone (.ts or .js only)`];
  if (sf.parseDiagnostics && sf.parseDiagnostics.length) {
    const d = sf.parseDiagnostics[0];
    return [`${short}:${sf.getLineAndCharacterOfPosition(d.start || 0).line + 1}: does not parse (${ts.flattenDiagnosticMessageText(d.messageText, " ")}) — refused in the sprint zone`];
  }

  // ── HTML-like comments ──
  // `<!--` and `-->` are comments when a file is run as a Script (not as a module, which k6 1.3.0 does): code outside a
  // string, a template or a comment that spells one would read as another program there. Refused wherever it is code.
  {
    const hits = [...String(text).matchAll(/<!--|-->/g)].map((m) => m.index);
    if (hits.length) {
      const LITERALS = new Set([ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail, ts.SyntaxKind.RegularExpressionLiteral]);
      const code = [];
      const visit = (n) => {
        if (n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode) return; // a comment
        const kids = n.getChildren(sf);
        if (!kids.length) { if (!LITERALS.has(n.kind)) code.push([n.getStart(sf), n.end]); return; }
        for (const k of kids) visit(k);
      };
      visit(sf);
      for (const at of hits) {
        if (code.some(([a, b]) => at >= a && at < b)) out.push(`${short}:${sf.getLineAndCharacterOfPosition(at).line + 1}: ${String(text).startsWith("<!--", at) ? "<!--" : "-->"} outside a string or a comment (an HTML-like comment when run as a script) — refused in the sprint zone (its code is read against an allowlist; anything else is a person's PR)`);
      }
    }
  }

  // ── names ──
  const scopes = [];
  let loopHeader = 0;
  const lookup = (name) => { for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name); return null; };
  /** An identifier spelled with \u escapes reads as another name than it shows. */
  const plain = (id) => { if (id.getText(sf) !== ts.idText(id)) { refuse(id, `the name ${ts.idText(id)} spelled in \\u escapes`); return false; } return true; };
  const propName = (n, where) => {
    if (!n) return;
    if (ts.isIdentifier(n)) { if (plain(n) && BANNED_NAMES.has(ts.idText(n))) refuse(n, `the property name ${ts.idText(n)} (${where})`); return; }
    if (ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) { if (BANNED_NAMES.has(n.text)) refuse(n, `the property name ${n.text} (${where})`); return; }
    if (ts.isComputedPropertyName(n)) { refuse(n, "a computed name [ … ] (its name can be built at run time)"); return; }
    if (ts.isPrivateIdentifier(n)) { refuse(n, "a #private name"); return; }
    notListed(n);
  };
  function bindNames(name, kind, into) {
    if (ts.isIdentifier(name)) {
      if (!plain(name)) return;
      const t = ts.idText(name);
      if (ALLOWED_GLOBALS.has(t)) refuse(name, `a binding named ${t} (a global the allowlist names)`);
      into.set(t, kind);
      return;
    }
    if (ts.isObjectBindingPattern(name)) {
      for (const el of name.elements) {
        if (el.propertyName) propName(el.propertyName, "destructured");
        else if (ts.isIdentifier(el.name)) propName(el.name, "destructured");
        bindNames(el.name, kind, into);
      }
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      for (const el of name.elements) {
        if (ts.isOmittedExpression(el)) continue;
        bindNames(el.name, kind, into);
      }
      return;
    }
    notListed(name);
  }
  /** The value names a statement list declares directly (block scoping; `var` is refused where it appears). */
  function declareStatements(stmts, into) {
    for (const s of stmts) {
      if (ts.isVariableStatement(s)) {
        const kind = s.declarationList.flags & ts.NodeFlags.Const ? "const" : s.declarationList.flags & ts.NodeFlags.Let ? "let" : "var";
        for (const d of s.declarationList.declarations) bindNames(d.name, kind === "const" && ts.isIdentifier(d.name) && isPlainLiteral(d.initializer) ? "literal" : kind, into);
      // A function without a body (an overload signature) declares nothing: esbuild removes it, so `function __ENV(): any;`
      // would leave __ENV the global at run time. Only the implementation binds the name.
      } else if (((ts.isFunctionDeclaration(s) && s.body) || ts.isClassDeclaration(s)) && s.name) bindNames(s.name, ts.isClassDeclaration(s) ? "class" : "function", into);
      else if (ts.isImportDeclaration(s) && s.importClause && !s.importClause.isTypeOnly) {
        const c = s.importClause;
        if (c.name) bindNames(c.name, "import", into);
        const nb = c.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) bindNames(nb.name, "namespace", into);
        if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) if (!e.isTypeOnly) bindNames(e.name, "import", into);
      }
    }
  }
  /** An object literal of named keys only (no spread): Object.values() of it gives back only what the file put in it. */
  const isPlainLiteral = (init) => { const e = init && skipTypes(init); return !!e && ts.isObjectLiteralExpression(e) && e.properties.every((p) => ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)); };
  const withScope = (fill, body) => { const m = new Map(); fill(m); scopes.push(m); try { body(); } finally { scopes.pop(); } };

  /** Local name → the name it is imported as (import { GraphQLOperation as Op } → Op: GraphQLOperation). A class name
   * declared in the file is its own; the classes of the file that extend the operation base are collected as walked. */
  const importedAs = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause || st.importClause.isTypeOnly) continue;
    const nb = st.importClause.namedBindings;
    if (nb && ts.isNamedImports(nb)) for (const e of nb.elements) if (!e.isTypeOnly) importedAs.set(ts.idText(e.name), (e.propertyName || e.name).text);
  }
  const operationClasses = new Set();

  // ── modifiers ──
  const OK_MODS = new Set([ts.SyntaxKind.ExportKeyword, ts.SyntaxKind.AbstractKeyword, ts.SyntaxKind.ReadonlyKeyword, ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ProtectedKeyword, ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.OverrideKeyword]);
  const mods = (n) => { for (const m of n.modifiers || []) if (!OK_MODS.has(m.kind)) refuse(m, `the modifier ${ts.isDecorator(m) ? "@decorator" : kindName[m.kind]}`); };

  // ── imports ──
  /** A value import or re-export from core/: only a named CORE_VALUES class (the rest of core is reached through the context). */
  function coreValues(n) {
    if (!ts.isStringLiteral(n.moduleSpecifier) || !joinPath(dirOf(path), n.moduleSpecifier.text).startsWith(`${loadTests}core/`)) return;
    const what = (x) => refuse(x, `${x === n ? "a value" : `the value ${x.text}`} of core/ (only ${[...CORE_VALUES].join(", ")} is imported from core/ as a value; every other core class is the core's own)`);
    const named = (els) => { for (const e of els) if (!e.isTypeOnly && !CORE_VALUES.has((e.propertyName || e.name).text)) what(e.propertyName || e.name); };
    if (ts.isImportDeclaration(n)) {
      const c = n.importClause;
      if (!c || c.isTypeOnly) return;
      if (c.name) what(n);
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) what(n);
      if (c.namedBindings && ts.isNamedImports(c.namedBindings)) named(c.namedBindings.elements);
      return;
    }
    if (n.isTypeOnly) return;
    if (!n.exportClause || !ts.isNamedExports(n.exportClause)) { what(n); return; }
    named(n.exportClause.elements);
  }
  function spec(n, s) {
    if (!ts.isStringLiteral(s)) { notListed(s); return; }
    coreValues(n);
    const v = s.text;
    if (n.attributes || n.assertClause) refuse(n, "an import with attributes");
    if (v === "k6" || v.startsWith("k6/")) refuse(n, `imports ${v} — the sprint zone never imports a k6 module (the core sends, measures and sleeps)`);
    else if (/^[a-z][a-z0-9+.-]*:/i.test(v)) refuse(n, `imports ${v} — no URL or built-in module in the sprint zone`);
    else if (!v.startsWith(".")) refuse(n, `imports the package ${v} — the sprint zone imports only relative paths`);
    // The path is read here as plain segments; a %-escape or a backslash could be read otherwise by k6's URL resolver.
    else if (!/^[A-Za-z0-9_./-]+$/.test(v)) refuse(n, `imports ${v} — an import path of letters, digits, _ . / - only (no %-escape or backslash)`);
    else if (!isCodeSpec(v)) refuse(n, `imports ${v} — the sprint zone imports only code files (.ts, .js), the ones its code rules read`);
    else if (!importable.some((p) => joinPath(dirOf(path), v).startsWith(p))) refuse(n, `imports ${v} — the sprint zone imports only from operations/, domain/, pages/, journeys/ and core/`);
  }

  // ── statements ──
  /** A `using` or `await using` declaration list (NodeFlags.Using is set for both; fail closed if this TS has no flag). */
  const isUsing = (l) => (typeof ts.NodeFlags.Using === "number" ? (l.flags & ts.NodeFlags.Using) !== 0 : /^\s*(await\s+)?using\b/.test(l.getText(sf)));
  function statement(s) {
    switch (s.kind) {
      case ts.SyntaxKind.ImportDeclaration: mods(s); spec(s, s.moduleSpecifier); return;
      case ts.SyntaxKind.ExportDeclaration: {
        mods(s);
        if (s.moduleSpecifier) spec(s, s.moduleSpecifier);
        else if (s.exportClause && ts.isNamedExports(s.exportClause) && !s.isTypeOnly) {
          for (const e of s.exportClause.elements) {
            if (e.isTypeOnly) continue;
            const local = e.propertyName || e.name;
            // export { "a" as b }: a string names no binding of the file (and is not an identifier to look up).
            if (!ts.isIdentifier(local)) refuse(local, "a string export name (export { 'a' as b })");
            else ident(local);
          }
        }
        return;
      }
      case ts.SyntaxKind.InterfaceDeclaration: case ts.SyntaxKind.TypeAliasDeclaration: mods(s); return; // types do not run
      case ts.SyntaxKind.ClassDeclaration: classDecl(s); return;
      case ts.SyntaxKind.FunctionDeclaration: mods(s); fn(s); return;
      case ts.SyntaxKind.VariableStatement: {
        mods(s);
        const l = s.declarationList;
        // `await using` is flagged Const|Using: the Using bit refuses it (and `using`) before Const could admit it.
        if (isUsing(l) || !(l.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) { refuse(s, "a var or using declaration (const and let only)"); return; }
        for (const d of l.declarations) { binding(d.name); if (d.initializer) expr(d.initializer); }
        return;
      }
      case ts.SyntaxKind.ExpressionStatement: expr(s.expression); return;
      case ts.SyntaxKind.Block: block(s.statements); return;
      case ts.SyntaxKind.IfStatement: expr(s.expression); statement(s.thenStatement); if (s.elseStatement) statement(s.elseStatement); return;
      case ts.SyntaxKind.ForStatement: withScope((m) => { if (s.initializer && ts.isVariableDeclarationList(s.initializer)) for (const d of s.initializer.declarations) bindNames(d.name, "let", m); }, () => {
        loopHeader++;
        if (s.initializer) { if (ts.isVariableDeclarationList(s.initializer)) { if (isUsing(s.initializer) || !(s.initializer.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) refuse(s, "a var or using declaration (const and let only)"); for (const d of s.initializer.declarations) { binding(d.name); if (d.initializer) expr(d.initializer); } } else expr(s.initializer); }
        if (s.condition) expr(s.condition);
        if (s.incrementor) expr(s.incrementor);
        loopHeader--;
        statement(s.statement);
      }); return;
      case ts.SyntaxKind.ForOfStatement: withScope((m) => { if (ts.isVariableDeclarationList(s.initializer)) for (const d of s.initializer.declarations) bindNames(d.name, "const", m); }, () => {
        if (s.awaitModifier) refuse(s, "for await");
        if (ts.isVariableDeclarationList(s.initializer)) { if (isUsing(s.initializer) || !(s.initializer.flags & (ts.NodeFlags.Const | ts.NodeFlags.Let))) refuse(s, "a var or using declaration (const and let only)"); for (const d of s.initializer.declarations) binding(d.name); } else target(s.initializer);
        loopHeader++; expr(s.expression); loopHeader--;
        statement(s.statement);
      }); return;
      case ts.SyntaxKind.WhileStatement: loopHeader++; expr(s.expression); loopHeader--; statement(s.statement); return;
      case ts.SyntaxKind.ReturnStatement: if (s.expression) expr(s.expression); return;
      case ts.SyntaxKind.BreakStatement: case ts.SyntaxKind.ContinueStatement: if (s.label) refuse(s, "a labelled jump"); return;
      case ts.SyntaxKind.ThrowStatement:
        if (!(ts.isNewExpression(s.expression) && ts.isIdentifier(s.expression.expression) && ts.idText(s.expression.expression) === "Error" && !lookup("Error"))) refuse(s, "a throw of anything but new Error(…)");
        else expr(s.expression);
        return;
      case ts.SyntaxKind.SwitchStatement: expr(s.expression); withScope((m) => { for (const c of s.caseBlock.clauses) declareStatements(c.statements, m); }, () => { for (const c of s.caseBlock.clauses) { if (ts.isCaseClause(c)) expr(c.expression); for (const x of c.statements) statement(x); } }); return;
      case ts.SyntaxKind.EmptyStatement: return;
      default: notListed(s);
    }
  }
  const block = (stmts) => withScope((m) => declareStatements(stmts, m), () => { for (const x of stmts) statement(x); });
  /** A declared name: only its destructuring keys and defaults are judged here (the names were bound by the scope). */
  function binding(name) {
    if (ts.isIdentifier(name)) { plain(name); return; }
    for (const el of name.elements) {
      if (ts.isOmittedExpression(el)) continue;
      if (el.propertyName) propName(el.propertyName, "destructured");
      else if (ts.isObjectBindingPattern(name) && ts.isIdentifier(el.name)) propName(el.name, "destructured");
      if (el.initializer) expr(el.initializer);
      binding(el.name);
    }
  }

  // ── functions and classes ──
  function fn(f) {
    if (f.asteriskToken) refuse(f, "a generator");
    if ((f.modifiers || []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)) refuse(f, "an async function");
    if (!f.body) return; // an overload or an abstract method: a type
    withScope((m) => { for (const p of f.parameters) bindNames(p.name, "param", m); }, () => {
      for (const p of f.parameters) {
        for (const mod of p.modifiers || []) if (!OK_MODS.has(mod.kind)) refuse(mod, `the modifier ${kindName[mod.kind]}`);
        // A parameter property (constructor(public x)) is a class member too: its name is a property name.
        if ((p.modifiers || []).length) propName(p.name, "a parameter property");
        binding(p.name); if (p.initializer) expr(p.initializer);
      }
      if (ts.isBlock(f.body)) block(f.body.statements);
      else expr(f.body);
    });
  }
  /** A class member named after the core's configuration (`config = …`) writes that name on the instance. */
  const configMember = (n, where) => { const t = n && (ts.isIdentifier(n) ? ts.idText(n) : ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) ? n.text : null); if (t !== null && CONFIG_NAMES.has(t)) refuse(n, `${where} named ${t} (the core's configuration)`); };
  /** `return <expr>` in a constructor replaces the instance (a subclass's fields would land on that object). */
  function constructorReturns(body) {
    const visit = (n) => {
      if (ts.isFunctionLike(n) || ts.isClassLike(n)) return; // their own returns
      if (ts.isReturnStatement(n) && n.expression) refuse(n, "a return of a value in a constructor");
      ts.forEachChild(n, visit);
    };
    ts.forEachChild(body, visit);
  }
  function classDecl(c) {
    mods(c);
    let operation = false;
    for (const h of c.heritageClauses || []) {
      if (h.token !== ts.SyntaxKind.ExtendsKeyword) continue; // implements: a type
      for (const t of h.types) {
        if (!ts.isIdentifier(t.expression)) { refuse(t, "extends something other than a declared or imported class name"); continue; }
        ident(t.expression);
        const k = lookup(ts.idText(t.expression));
        // Only a class name: a const holding a class (const Op = GraphQLOperation) would hide which class it is.
        if (k && !["import", "class"].includes(k)) refuse(t.expression, `extends ${ts.idText(t.expression)}, a ${k} (a declared or imported class name only)`);
        // The operation base under its imported name (import { GraphQLOperation as Op }), or a class of the file that
        // extends it: its constructor's super() is read as an operation's too.
        if (ts.idText(t.expression) === "GraphQLOperation" || importedAs.get(ts.idText(t.expression)) === "GraphQLOperation" || operationClasses.has(ts.idText(t.expression))) operation = true;
      }
    }
    if (operation && c.name) operationClasses.add(ts.idText(c.name));
    for (const m of c.members) {
      switch (m.kind) {
        case ts.SyntaxKind.PropertyDeclaration:
          mods(m);
          propName(m.name, "a class member");
          configMember(m.name, "a class member");
          if (m.initializer) {
            if (ts.isIdentifier(m.name) && ts.idText(m.name) === "form") formLiteral(m.initializer);
            else expr(m.initializer);
          }
          break;
        case ts.SyntaxKind.Constructor:
          mods(m);
          if (operation && m.body) superShape(m.body);
          if (m.body) constructorReturns(m.body);
          for (const p of m.parameters) if ((p.modifiers || []).length) configMember(p.name, "a parameter property");
          fn(m);
          break;
        case ts.SyntaxKind.MethodDeclaration:
          mods(m);
          propName(m.name, "a method");
          if (m.questionToken) refuse(m, "an optional method");
          fn(m);
          break;
        case ts.SyntaxKind.IndexSignature: case ts.SyntaxKind.SemicolonClassElement: break;
        default: notListed(m);
      }
    }
  }
  /** An operation's constructor: super('<Name>'[, '<Sub>'[, open('../graphql/<f>.graphql')]]) — literals only. */
  function superShape(body) {
    const visitCalls = (n) => {
      if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.SuperKeyword) {
        n.arguments.forEach((a, k) => {
          const ok = ts.isStringLiteral(a) || (k === 2 && ts.isCallExpression(a) && ts.isIdentifier(a.expression) && ts.idText(a.expression) === "open");
          if (!ok) refuse(a, "an operation's super() takes string literals and open('../graphql/<f>.graphql') only");
        });
      }
      ts.forEachChild(n, visitCalls);
    };
    visitCalls(body);
  }
  /** readonly form = { filled?: ['…'], empty?: ['…'] }: the plugin reads it from the text (harness Rule 5). */
  function formLiteral(init) {
    const e = skipTypes(init);
    const ok = ts.isObjectLiteralExpression(e) && e.properties.every((p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ["filled", "empty"].includes(ts.idText(p.name))
      && ts.isArrayLiteralExpression(p.initializer) && p.initializer.elements.every((x) => ts.isStringLiteral(x)));
    if (!ok) refuse(init, "an operation's form is a literal { filled?: ['…'], empty?: ['…'] }");
  }
  const skipTypes = (e) => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression; return e; };

  // ── expressions ──
  function ident(id) {
    if (!plain(id)) return;
    const t = ts.idText(id);
    if (lookup(t)) return;
    if (GLOBAL_VALUES.has(t)) return;
    if (ALLOWED_GLOBALS.has(t)) { refuse(id, `${t} used otherwise than the allowlist names it (${GLOBAL_CALLS.has(t) ? `${t}(…)` : GLOBAL_NEW.has(t) ? `throw new ${t}(…)` : t === "open" ? "open('../graphql/<Name>.graphql')" : `${t}.${GLOBAL_MEMBERS[t].join("|")}`})`); return; }
    refuse(id, `the name ${t}, which the file does not declare (a global is not reachable from the sprint zone)`);
  }
  /** The left side of an assignment, ++ or --: a let/param name, or a member chain off one (or off this) outside the config. */
  function target(t) {
    const e = skipTypes(t);
    if (ts.isIdentifier(e)) {
      const k = lookup(ts.idText(e));
      if (k && !["let", "param"].includes(k)) refuse(e, `an assignment to ${ts.idText(e)} (a ${k})`);
      // undefined = 1, NaN++: a global value the file may read is never written.
      if (!k && GLOBAL_VALUES.has(ts.idText(e))) refuse(e, `an assignment to the global ${ts.idText(e)}`);
      ident(e);
      return;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const names = [];
      let r = e;
      while (ts.isPropertyAccessExpression(r) || ts.isNonNullExpression(r) || ts.isParenthesizedExpression(r)) { if (ts.isPropertyAccessExpression(r)) names.push(r.name); r = r.expression; }
      if (r.kind === ts.SyntaxKind.ThisKeyword) { /* this.… */ } else if (ts.isIdentifier(r)) {
        const k = lookup(ts.idText(r));
        // Math.ceil = …, Object.keys = …, Array.isArray = …: a global the core shares (options, validateModel, ApiClient).
        if (!k) refuse(r, `an assignment into the global ${ts.idText(r)} (the sprint zone reads its listed members, never writes one)`);
        if (k && ["import", "namespace", "class", "function"].includes(k)) refuse(r, `an assignment into ${ts.idText(r)} (a ${k})`);
        if (CONFIG_NAMES.has(ts.idText(r))) refuse(r, `an assignment into ${ts.idText(r)} (the core's configuration)`);
      } else { refuse(t, "an assignment to a member of anything but a declared name or this"); }
      for (const n of names) if (ts.isIdentifier(n) && CONFIG_NAMES.has(ts.idText(n))) refuse(n, `an assignment into .${ts.idText(n)} (the core's configuration)`);
      expr(e);
      return;
    }
    refuse(t, "an assignment to anything but a name or a member chain (no destructuring or computed target)");
  }
  const ASSIGN = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.PlusEqualsToken, ts.SyntaxKind.MinusEqualsToken, ts.SyntaxKind.AsteriskEqualsToken, ts.SyntaxKind.SlashEqualsToken, ts.SyntaxKind.PercentEqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken, ts.SyntaxKind.QuestionQuestionEqualsToken]);
  const BINARY = new Set([
    ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.LessThanToken, ts.SyntaxKind.GreaterThanToken, ts.SyntaxKind.LessThanEqualsToken, ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.InKeyword, ts.SyntaxKind.InstanceOfKeyword,
  ]);
  const UNARY = new Set([ts.SyntaxKind.ExclamationToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.PlusToken]);

  function expr(e) {
    switch (e.kind) {
      case ts.SyntaxKind.Identifier: ident(e); return;
      case ts.SyntaxKind.StringLiteral: case ts.SyntaxKind.NoSubstitutionTemplateLiteral: case ts.SyntaxKind.TrueKeyword: case ts.SyntaxKind.FalseKeyword: case ts.SyntaxKind.NullKeyword: case ts.SyntaxKind.ThisKeyword: return;
      case ts.SyntaxKind.NumericLiteral:
        if (journeys && e.text !== "0" && e.text !== "1") refuse(e, `the number ${e.text} in a journey — every count, chance and limit comes from model.json methodology`);
        // Outside journeys/ too, a loop's bound is never a number of the file (a page looping send() would multiply load).
        else if (loopHeader > 0 && e.text !== "0" && e.text !== "1") refuse(e, `the number ${e.text} in a loop's header — a loop's bound comes from model.json methodology or the data`);
        return;
      case ts.SyntaxKind.TemplateExpression: for (const sp of e.templateSpans) expr(sp.expression); return; // its ${…} is code, walked like any other
      case ts.SyntaxKind.ParenthesizedExpression: case ts.SyntaxKind.AsExpression: case ts.SyntaxKind.SatisfiesExpression: case ts.SyntaxKind.NonNullExpression: case ts.SyntaxKind.TypeAssertionExpression: case ts.SyntaxKind.TypeOfExpression: case ts.SyntaxKind.VoidExpression:
        expr(e.expression); return;
      case ts.SyntaxKind.PropertyAccessExpression: {
        propName(e.name, "a member");
        const o = e.expression;
        if (ts.isIdentifier(o) && GLOBAL_MEMBERS[ts.idText(o)] && !lookup(ts.idText(o)) && plain(o)) {
          if (ts.idText(o) === "Object" && e.name.text === "values") refuse(e, "Object.values taken as a value (it is called directly, on a const object literal of the file)");
          else if (!GLOBAL_MEMBERS[ts.idText(o)].includes(e.name.text)) refuse(e, `${ts.idText(o)}.${e.name.text} (only ${GLOBAL_MEMBERS[ts.idText(o)].map((x) => `${ts.idText(o)}.${x}`).join(", ")})`);
          return;
        }
        if (o.kind === ts.SyntaxKind.SuperKeyword) return;
        expr(o); return;
      }
      case ts.SyntaxKind.ElementAccessExpression: {
        // x[0] (an integer literal) only; the one other shape is a truth test !obj[key] (handled under ! below).
        const a = e.argumentExpression;
        if (!(ts.isNumericLiteral(a) && /^\d+$/.test(a.text))) { refuse(e, "a computed member access x[…] whose key is not an integer literal (its name can be built at run time)"); return; }
        expr(e.expression); return;
      }
      case ts.SyntaxKind.CallExpression: call(e); return;
      case ts.SyntaxKind.NewExpression: {
        if (e.typeArguments) { typeArgs(e); return; }
        const c = e.expression;
        if (ts.isIdentifier(c) && GLOBAL_NEW.has(ts.idText(c)) && !lookup(ts.idText(c))) { plain(c); }
        else if (ts.isIdentifier(c) && ["import", "class"].includes(lookup(ts.idText(c)))) { plain(c); }
        else if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && lookup(ts.idText(c.expression)) === "namespace") { plain(c.expression); propName(c.name, "a member"); }
        else refuse(e, "new of anything but an imported or declared class (or Error)");
        for (const a of e.arguments || []) expr(a);
        return;
      }
      case ts.SyntaxKind.ObjectLiteralExpression:
        for (const p of e.properties) {
          if (ts.isPropertyAssignment(p)) { propName(p.name, "an object key"); expr(p.initializer); }
          else if (ts.isShorthandPropertyAssignment(p)) { propName(p.name, "an object key"); if (p.objectAssignmentInitializer) refuse(p, "a shorthand default outside a pattern"); ident(p.name); }
          else if (ts.isSpreadAssignment(p)) expr(p.expression);
          else notListed(p);
        }
        return;
      case ts.SyntaxKind.ArrayLiteralExpression: for (const x of e.elements) if (!ts.isOmittedExpression(x)) expr(x); return;
      case ts.SyntaxKind.SpreadElement: expr(e.expression); return;
      case ts.SyntaxKind.ArrowFunction: fn(e); return;
      case ts.SyntaxKind.ConditionalExpression: expr(e.condition); expr(e.whenTrue); expr(e.whenFalse); return;
      case ts.SyntaxKind.BinaryExpression: {
        const op = e.operatorToken.kind;
        if (ASSIGN.has(op)) { target(e.left); expr(e.right); return; }
        if (!BINARY.has(op)) { refuse(e, `the operator ${ts.tokenToString(op) || kindName[op]}`); return; }
        expr(e.left); expr(e.right); return;
      }
      case ts.SyntaxKind.PrefixUnaryExpression: {
        const op = e.operator;
        if (op === ts.SyntaxKind.PlusPlusToken || op === ts.SyntaxKind.MinusMinusToken) { target(e.operand); return; }
        if (!UNARY.has(op)) { refuse(e, `the operator ${ts.tokenToString(op)}`); return; }
        // !obj[key]: a truth test of a declared object by a declared name — the value never leaves the test.
        const o = skipTypes(e.operand);
        if (op === ts.SyntaxKind.ExclamationToken && ts.isElementAccessExpression(o) && ts.isIdentifier(o.expression) && ts.isIdentifier(o.argumentExpression) && lookup(ts.idText(o.expression)) && lookup(ts.idText(o.argumentExpression))) {
          ident(o.expression); ident(o.argumentExpression); return;
        }
        expr(e.operand); return;
      }
      case ts.SyntaxKind.PostfixUnaryExpression: target(e.operand); return;
      default: notListed(e);
    }
  }

  /** f<T>(x) / new C<T>(x): TypeScript reads T as a type (never walked) while k6 reads `f < T > (x)` as comparisons and
   * evaluates T — `0 < __ENV.X > ('m')` would test a secret bit by bit. Type arguments in an expression are refused. */
  const typeArgs = (e) => refuse(e, "type arguments in a call or new f<T>(…) (k6 reads `f < T > (…)` as comparisons and runs T)");
  function call(e) {
    if (e.typeArguments) { typeArgs(e); return; }
    const c = e.expression;
    if (c.kind === ts.SyntaxKind.ImportKeyword) { refuse(e, "a dynamic import()"); return; }
    if (c.kind === ts.SyntaxKind.SuperKeyword) { for (const a of e.arguments) expr(a); return; }
    if (ts.isIdentifier(c) && !lookup(ts.idText(c)) && plain(c)) {
      const t = ts.idText(c);
      if (t === "open") {
        const a = e.arguments;
        if (!(a.length === 1 && ts.isStringLiteral(a[0]) && OPEN_ARG.test(a[0].text))) refuse(e, `open(${a.map((x) => x.getText(sf)).join(", ")}) — open() reads only '../graphql/<Name>.graphql' in the sprint zone`);
        return;
      }
      if (GLOBAL_CALLS.has(t)) { for (const a of e.arguments) expr(a); return; }
    }
    if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression) && ts.idText(c.expression) === "Object" && !lookup("Object") && ts.isIdentifier(c.name) && ts.idText(c.name) === "values") {
      // Object.values() reads every value of an object without naming its keys: only of a const object literal the file built.
      const a = e.arguments;
      if (!(a.length === 1 && ts.isIdentifier(a[0]) && lookup(ts.idText(a[0])) === "literal")) refuse(e, `Object.values(${a.map((x) => x.getText(sf)).join(", ")}) — only of a const object literal of the file (without ...spread), never of a core object`);
      for (const x of a) expr(x);
      return;
    }
    if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.name)) {
      const m = ts.idText(c.name);
      if (m === "pause") {
        const a = e.arguments;
        if (!(a.length === 1 && ts.isStringLiteral(a[0]))) refuse(e, `pause(${a.map((x) => x.getText(sf)).join(", ")}) — think.pause() takes the name of a methodology.think entry as a string literal`);
        else if (think && !think.includes(a[0].text)) refuse(e, `think.pause('${a[0].text}') — model.json methodology.think has no ${a[0].text} (a new pause is added there, critical: load)`);
      }
      if (m === "chance") {
        const a = e.arguments;
        const arg = a.length === 1 ? skipTypes(a[0]) : null;
        const ok = arg && ts.isPropertyAccessExpression(arg) && ((ts.isPropertyAccessExpression(arg.expression) && ts.isIdentifier(arg.expression.name) && ts.idText(arg.expression.name) === "chance") || (ts.isIdentifier(arg.expression) && ts.idText(arg.expression) === "chance"));
        if (!ok) refuse(e, `chance(${a.map((x) => x.getText(sf)).join(", ")}) — rng.chance() takes a methodology.chance value, never a number`);
      }
    }
    expr(c);
    for (const a of e.arguments) expr(a);
  }

  withScope((m) => declareStatements(sf.statements, m), () => { for (const s of sf.statements) statement(s); });
  return [...new Set(out)];
}

let KIND_NAMES = null;
function kindNames(ts) {
  if (KIND_NAMES) return KIND_NAMES;
  KIND_NAMES = {};
  for (const [name, v] of Object.entries(ts.SyntaxKind)) if (typeof v === "number" && !/^(First|Last)/.test(name) && !(v in KIND_NAMES)) KIND_NAMES[v] = name;
  return KIND_NAMES;
}
