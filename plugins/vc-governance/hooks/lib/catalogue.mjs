/**
 * catalogue.mjs — loads catalogue/{rules,tools,floor}.json once, synchronously, relative to the plugin root.
 *
 * The catalogue is the only source of rule rows, tool names, branch lists and path shapes (spec G26); code reads
 * them from here and holds no copy. The MCP matcher form is built here too, so the hooks.json generator, the
 * guards' tool lookup and the drift test share one construction.
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The plugin root: hooks/lib/ → ../../ (never a write target). */
export const PLUGIN_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

const cache = new Map();

/** Read a catalogue JSON file once. `name` is the file's base name without `.json`. */
export function loadCatalogueFile(name, root = PLUGIN_ROOT) {
  const key = `${root}\0${name}`;
  if (!cache.has(key)) cache.set(key, JSON.parse(readFileSync(join(root, "catalogue", `${name}.json`), "utf8")));
  return cache.get(key);
}

/** The rule rows (catalogue/rules.json `rules`). */
export function rules() {
  return loadCatalogueFile("rules").rules;
}

/** The tool families (catalogue/tools.json `families`). */
export function families() {
  return loadCatalogueFile("tools").families;
}

/** The floor parameters (catalogue/floor.json). */
export function floor() {
  return loadCatalogueFile("floor");
}

/** A row by id, or undefined. */
export function ruleById(id) {
  return rules().find((r) => r.id === id);
}

const PLAIN_NAME = /^[A-Za-z0-9_]+$/;
const MCP_PREFIX = "^mcp__.+__";

/** The hook matcher string for one family (G8: MCP tools on any server). Throws on a name that is not plain. */
export function matcherFor(family) {
  const bad = family.tools.filter((t) => !PLAIN_NAME.test(t));
  if (bad.length) throw new Error(`catalogue/tools.json: tool name(s) not [A-Za-z0-9_]: ${bad.join(", ")}`);
  const alt = family.tools.join("|");
  switch (family.matcherStyle) {
    case "list":
      return alt;
    case "anchored":
      return `^(${alt})$`;
    case "mcp":
      return `${MCP_PREFIX}(${alt})$`;
    default:
      throw new Error(`catalogue/tools.json: unknown matcherStyle ${family.matcherStyle}`);
  }
}

/** The bare tool name of an MCP tool (`mcp__<server>__<name>` → `<name>`), or null for a non-MCP name. */
export function mcpToolBase(toolName) {
  const m = /^mcp__.+__([A-Za-z0-9_]+)$/.exec(String(toolName));
  return m ? m[1] : null;
}

/** The family name a tool call belongs to (as the generated matchers route it), or null. */
export function familyForTool(toolName, fams = families()) {
  const base = mcpToolBase(toolName);
  for (const [name, fam] of Object.entries(fams)) {
    if (fam.kind === "mcp") {
      if (base !== null && fam.tools.includes(base)) return name;
    } else if (fam.tools.includes(toolName)) {
      return name;
    }
  }
  return null;
}

/** Every intent type some family's guard may produce. */
export function knownIntentTypes(fams = families()) {
  return [...new Set(Object.values(fams).flatMap((f) => f.intents))].sort();
}

export const DECISIONS = Object.freeze(["deny", "ask", "log"]);
export const MODES = Object.freeze(["report", "enforce"]);
export const LEVELS = Object.freeze(["Base", "Managed", "Enforced"]);
const DETAIL = /^rules\/details\/(git|tracker|stands|publishing)\.md#[a-z0-9-]+$/;
const OPERATORS = new Set(["not", "nonEmpty", "some", "includes", "pattern"]);

function checkTest(test, where, errors) {
  if (test === null || typeof test !== "object" || Array.isArray(test)) return;
  const keys = Object.keys(test);
  if (!keys.length) errors.push(`${where}: empty test object`);
  for (const k of keys) {
    if (!OPERATORS.has(k)) errors.push(`${where}: unknown operator ${k}`);
    if (k === "not") checkTest(test.not, `${where}.not`, errors);
    if (k === "some") checkWhen(test.some, `${where}.some`, errors);
    if (k === "pattern") {
      try {
        new RegExp(test.pattern);
      } catch {
        errors.push(`${where}: invalid pattern`);
      }
    }
  }
}

function checkWhen(when, where, errors) {
  if (when === null || typeof when !== "object" || Array.isArray(when)) {
    errors.push(`${where}: when must be an object`);
    return;
  }
  for (const [field, test] of Object.entries(when)) checkTest(test, `${where}.${field}`, errors);
}

/** Structural check of rule rows against the contract; returns a list of error strings (empty = valid). */
export function validateRules(rows = rules(), fams = families()) {
  const errors = [];
  const ids = new Set();
  const intents = new Set(knownIntentTypes(fams));
  for (const r of rows) {
    const at = `rule ${r.id}`;
    if (!r.id || ids.has(r.id)) errors.push(`${at}: missing or duplicate id`);
    ids.add(r.id);
    if (!intents.has(r.intent)) errors.push(`${at}: intent ${r.intent} is produced by no tools.json family`);
    if (!DECISIONS.includes(r.decision)) errors.push(`${at}: decision ${r.decision}`);
    if (!MODES.includes(r.mode)) errors.push(`${at}: mode ${r.mode}`);
    if (typeof r.floor !== "boolean") errors.push(`${at}: floor must be boolean`);
    if (!LEVELS.includes(r.level)) errors.push(`${at}: level ${r.level}`);
    if (typeof r.message !== "string" || !r.message.trim()) errors.push(`${at}: message`);
    if (!DETAIL.test(r.detail || "")) errors.push(`${at}: detail ${r.detail}`);
    if (!/^G\d+$/.test(r.enforcedMark || "")) errors.push(`${at}: enforcedMark ${r.enforcedMark}`);
    checkWhen(r.when ?? {}, `${at}.when`, errors);
  }
  return errors;
}
