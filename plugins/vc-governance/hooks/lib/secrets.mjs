/**
 * hooks/lib/secrets.mjs — G21: nothing that looks like a secret leaves through a write.
 *
 * The shapes live in catalogue/secret-patterns.json (the union of the five existing implementations, held to it
 * by test/secret-parity.test.mjs); this file holds no pattern of its own. They are compiled once per process.
 *
 * A hit is { id, kind, location } and NEVER carries the matched value: the deny message, the decisions log and
 * every caller see the kind and where it is, so the secret does not travel into a second place while being
 * reported (spec G21, §15 "Secret-check tests").
 *
 * Three entry points:
 *   scanText(text, { location })   any outbound text — a PR body, a comment, a kb claim; location "<label>:<line>"
 *   scanDiff(diffText)             a unified diff — ONLY the lines it adds, so a literal already in the history
 *                                  does not block a later change to the same file; binary files are skipped
 *   scanCommit({ git, repoDir, mode, paths, budgets })
 *                                  what a `git commit` will contain, read through an injected read-only `git`;
 *                                  over the byte or time budget it stops and returns tooLarge (the guard asks)
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { COMMIT_SCAN_MAX_BYTES, COMMIT_SCAN_MAX_MS } from "./budgets.mjs";

const CATALOGUE = new URL("../../catalogue/secret-patterns.json", import.meta.url);

/** A line longer than this is scanned in overlapping windows, so one minified line cannot make a scan quadratic. */
const WINDOW = 32 * 1024;
const OVERLAP = 2 * 1024;
/** Bytes looked at to call an untracked file binary (git's own heuristic: a NUL in the first 8000). */
const BINARY_SNIFF = 8000;

let compiled = null;

/** The catalogue's patterns, compiled once: [{ id, kind, re }]. Throws on a malformed catalogue (the guard fails closed). */
export function loadPatterns() {
  if (compiled) return compiled;
  const cat = JSON.parse(readFileSync(CATALOGUE, "utf8"));
  if (!Array.isArray(cat.patterns) || cat.patterns.length === 0) throw new Error("secret-patterns.json: no patterns");
  const seen = new Set();
  compiled = Object.freeze(cat.patterns.map((p) => {
    if (!p.id || !p.kind || typeof p.regex !== "string") throw new Error(`secret-patterns.json: incomplete entry ${p.id ?? "?"}`);
    if (seen.has(p.id)) throw new Error(`secret-patterns.json: duplicate id ${p.id}`);
    seen.add(p.id);
    const flags = p.flags ?? "";
    // A global or sticky RegExp keeps lastIndex between .test() calls and silently skips matches.
    if (/[gy]/.test(flags)) throw new Error(`secret-patterns.json: ${p.id} flags must not contain g or y`);
    return Object.freeze({ id: p.id, kind: p.kind, re: new RegExp(p.regex, flags) });
  }));
  return compiled;
}

/** The ids of the patterns `line` matches. */
function lineHits(line) {
  const pats = loadPatterns();
  const ids = new Set();
  if (line.length <= WINDOW) {
    for (const p of pats) if (p.re.test(line)) ids.add(p);
    return ids;
  }
  for (let at = 0; at < line.length; at += WINDOW - OVERLAP) {
    const part = line.slice(at, at + WINDOW);
    for (const p of pats) if (p.re.test(part)) ids.add(p);
    if (at + WINDOW >= line.length) break;
  }
  return ids;
}

function pushLine(out, seen, line, location) {
  for (const p of lineHits(line)) {
    const key = `${p.id}\u0000${location}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ id: p.id, kind: p.kind, location });
  }
}

/**
 * Scan free text. Each hit names the line ("<location>:<n>", 1-based), never the value.
 * @param {unknown} text
 * @param {{ location?: string }} [opts]
 * @returns {{ id: string, kind: string, location: string }[]}
 */
export function scanText(text, { location = "text" } = {}) {
  const out = [];
  const seen = new Set();
  const lines = String(text ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) pushLine(out, seen, lines[i], `${location}:${i + 1}`);
  return out;
}

/** The architecture's name for scanText. */
export const scan = scanText;

/**
 * Scan every string inside a tool input (MCP bodies, titles, file contents), each located by its field path
 * ("<location>.body:3"). Keys are not scanned: they are the tool's schema, not the agent's text.
 */
export function scanFields(value, { location = "input" } = {}) {
  const out = [];
  const walk = (v, path, depth) => {
    if (depth > 32 || v == null) return;
    if (typeof v === "string") { out.push(...scanText(v, { location: path })); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`, depth + 1)); return; }
    if (typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`, depth + 1);
  };
  walk(value, location, 0);
  return out;
}

/** "b/dir/file" or "\"b/dir/fi le\"" → "dir/file"; "/dev/null" stays. */
function diffPath(raw) {
  let p = raw.trim().replace(/\t.*$/, "");
  if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
  return p.replace(/^[ab]\//, "");
}

/**
 * Scan the lines a unified diff ADDS. A `+` line inside a hunk is added even when its content starts with "++";
 * the `+++ b/<path>` header outside a hunk is not. Removed and context lines, and binary files, are not read.
 * Location: "<path>:<line in the new file>".
 * @param {string|Buffer} diffText
 */
export function scanDiff(diffText) {
  const out = [];
  const seen = new Set();
  const lines = String(diffText ?? "").split(/\r?\n/);
  let file = null;
  let binary = false;
  let newLine = 0;
  let remOld = 0;
  let remNew = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (remOld > 0 || remNew > 0) {
      const c = line.charAt(0);
      if (c === "+") { pushLine(out, seen, line.slice(1), `${file ?? "diff"}:${newLine}`); newLine++; remNew--; continue; }
      if (c === "-") { remOld--; continue; }
      if (c === " ") { newLine++; remOld--; remNew--; continue; }
      if (c === "\\") continue; // "\ No newline at end of file"
      remOld = 0; // a malformed hunk ends here; read the line as a header
      remNew = 0;
    }
    if (line.startsWith("diff --git ")) {
      const b = line.lastIndexOf(" b/");
      file = b > 0 ? diffPath(line.slice(b + 1)) : file;
      binary = false;
      continue;
    }
    if (line.startsWith("Binary files ") || line === "GIT binary patch") { binary = true; continue; }
    if (binary) continue;
    if (line.startsWith("+++ ")) { const p = diffPath(line.slice(4)); if (p !== "/dev/null") file = p; continue; }
    if (line.startsWith("--- ")) continue;
    const h = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (h) {
      remOld = h[1] === undefined ? 1 : Number(h[1]);
      newLine = Number(h[2]);
      remNew = h[3] === undefined ? 1 : Number(h[3]);
      continue;
    }
    // A bare `+` line outside any hunk (a hand-made diff): read it as added, the fail-safe direction.
    if (line.startsWith("+") && !line.startsWith("+++")) pushLine(out, seen, line.slice(1), `${file ?? "diff"}:${i + 1}`);
  }
  return out;
}

/** The read-only git invocations scanCommit makes (exported so a stub or a reviewer can see them). */
export const GIT_ARGS = Object.freeze({
  staged: ["diff", "--cached", "--no-color", "--no-ext-diff", "-U0"],
  head: ["diff", "HEAD", "--no-color", "--no-ext-diff", "-U0"],
  worktree: ["diff", "--no-color", "--no-ext-diff", "-U0"],
  untracked: ["ls-files", "--others", "--exclude-standard", "-z"],
});

class TooLarge extends Error {}

const isTooLargeError = (e) =>
  e instanceof TooLarge || e?.tooLarge === true || e?.code === "ETIMEDOUT" || e?.code === "ENOBUFS" || e?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" || e?.killed === true;

function defaultReadFile(abs, { maxBytes }) {
  const st = lstatSync(abs);
  // A symlink is committed as its target PATH, not the target's content; anything but a regular file has no text.
  if (!st.isFile()) return Buffer.alloc(0);
  if (st.size > maxBytes) throw new TooLarge();
  return readFileSync(abs);
}

/**
 * Scan what a `git commit` will contain.
 *
 * mode:
 *   "staged"       a plain `git commit`                 → the staged diff
 *   "all"          `git commit -a`                      → `git diff HEAD` + untracked files read whole
 *   "paths"        `git commit <paths>`                 → `git diff HEAD -- <paths>` + untracked under <paths>
 *   "staged+paths" `git add <paths> && git commit`      → the staged diff + the "paths" reading; `trackedPaths`
 *                  (`git add -u [<paths>]`) add `git diff HEAD -- <trackedPaths>` without their untracked files
 * A repository with no commit yet reads `--cached` + the work tree instead of `HEAD`.
 *
 * @param {object} a
 * @param {(args: string[], opts: { cwd: string, maxBytes: number, timeoutMs: number }) => string|Buffer|{stdout: string|Buffer, tooLarge?: boolean}|Promise<any>} a.git
 *        read-only git runner; throws on a non-zero exit, or with code ETIMEDOUT / ENOBUFS (or tooLarge: true) over budget
 * @param {string} a.repoDir
 * @param {"staged"|"all"|"paths"|"staged+paths"} [a.mode]
 * @param {string[]} [a.paths]
 * @param {string[]} [a.trackedPaths]   "staged+paths" only: pathspecs whose tracked changes alone are staged
 * @param {{ maxBytes?: number, maxMs?: number }} [a.budgets]   defaults: budgets.mjs
 * @param {(abs: string, opts: { maxBytes: number }) => Buffer} [a.readFile]   untracked-file reader (stubbable)
 * @param {() => number} [a.now]
 * @returns {Promise<{ hits: {id: string, kind: string, location: string}[], tooLarge: boolean }>}
 */
export async function scanCommit({ git, repoDir, mode = "staged", paths = [], trackedPaths = [], budgets = {}, readFile = defaultReadFile, now = Date.now } = {}) {
  if (typeof git !== "function") throw new TypeError("scanCommit: git runner required");
  const maxBytes = budgets.maxBytes ?? COMMIT_SCAN_MAX_BYTES;
  const maxMs = budgets.maxMs ?? COMMIT_SCAN_MAX_MS;
  const start = now();
  let total = 0;
  const hits = [];
  const seen = new Set();
  const add = (list) => {
    for (const h of list) {
      const k = `${h.id}\u0000${h.location}`;
      if (!seen.has(k)) { seen.add(k); hits.push(h); }
    }
  };
  const left = () => ({ bytes: maxBytes - total, ms: maxMs - (now() - start) });
  const charge = (bytes) => {
    total += bytes;
    const l = left();
    if (l.bytes < 0 || l.ms < 0) throw new TooLarge();
  };
  const run = async (args) => {
    const l = left();
    if (l.ms <= 0) throw new TooLarge();
    const res = await git(args, { cwd: repoDir, maxBytes: Math.max(0, l.bytes), timeoutMs: Math.max(1, l.ms) });
    if (res && typeof res === "object" && !Buffer.isBuffer(res)) {
      if (res.tooLarge) throw new TooLarge();
      return toText(res.stdout, charge);
    }
    return toText(res, charge);
  };
  const withPaths = (args, list = paths) => (list.length ? [...args, "--", ...list] : args);
  const diffAgainstHead = async (list = paths) => {
    try {
      return [await run(withPaths(GIT_ARGS.head, list))];
    } catch (e) {
      if (isTooLargeError(e)) throw e;
      // No HEAD yet (first commit): index + work tree against nothing.
      return [await run(withPaths(GIT_ARGS.staged, list)), await run(withPaths(GIT_ARGS.worktree, list))];
    }
  };
  const untracked = async () => {
    const list = (await run(withPaths(GIT_ARGS.untracked))).split("\u0000").filter(Boolean);
    for (const rel of list) {
      const l = left();
      if (l.ms <= 0) throw new TooLarge();
      const buf = readFile(join(repoDir, rel), { maxBytes: Math.max(0, l.bytes) });
      charge(buf.length);
      if (buf.subarray(0, BINARY_SNIFF).includes(0)) continue;
      add(scanText(buf.toString("utf8"), { location: rel }));
    }
  };

  try {
    if (mode === "staged" || mode === "staged+paths") add(scanDiff(await run(GIT_ARGS.staged)));
    if (mode === "staged+paths" && trackedPaths.length) for (const d of await diffAgainstHead(trackedPaths)) add(scanDiff(d));
    if (mode === "staged+paths" && trackedPaths.length && paths.length === 0) {
      // `git add -u && git commit`: the tracked reading above is all
    } else if (mode === "all" || mode === "paths" || mode === "staged+paths") {
      if (mode !== "all" && paths.length === 0) throw new TypeError(`scanCommit: mode ${mode} needs paths`);
      for (const d of await diffAgainstHead()) add(scanDiff(d));
      await untracked();
    } else if (mode !== "staged") {
      throw new TypeError(`scanCommit: unknown mode ${mode}`);
    }
  } catch (e) {
    if (isTooLargeError(e)) return { hits, tooLarge: true };
    throw e;
  }
  return { hits, tooLarge: false };
}

function toText(v, charge) {
  if (v == null) return "";
  const bytes = Buffer.isBuffer(v) ? v.length : Buffer.byteLength(String(v));
  charge(bytes);
  return Buffer.isBuffer(v) ? v.toString("utf8") : String(v);
}

/** The distinct kinds of a hit list, for the publish intent's secretKinds[]. */
export function secretKinds(hits) {
  return [...new Set(hits.map((h) => h.kind))];
}

/** One line for a deny reason: kinds and locations, never values. */
export function describeHits(hits, { max = 5 } = {}) {
  const shown = hits.slice(0, max).map((h) => `${h.kind} at ${h.location}`);
  const more = hits.length > max ? ` and ${hits.length - max} more` : "";
  return `${shown.join("; ")}${more}`;
}
