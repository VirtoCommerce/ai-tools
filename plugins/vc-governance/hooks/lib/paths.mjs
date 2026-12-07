/**
 * paths.mjs — G11: is a path one of the agent's own configuration files? Pure apart from an optional realpath.
 *
 *   normalisePath(p, { cwd, home })  → { abs, segs }   absolute, `/`-separated, `.`/`..` collapsed, `~` expanded
 *   matchShape(shape, segs, homeSegs) → boolean
 *   classifyPath(p, opts)            → { pathClass: "local"|"tracked"|"none", display, shape }
 *
 * The shapes come from the effective policy's `paths` (policy.mjs floorPolicy copies catalogue/floor.json `paths`);
 * none is held here (spec G26). Shape grammar (floor.json `$comment`): a leading `~/` is the user's home; `**` is any
 * number of path segments; `*` is one segment's characters; a shape without `~/` matches ANYWHERE, so a worktree,
 * a `.fix-workspace/` clone and the plugin cache are all covered (§16 L5).
 *
 * Normalisation, so one file cannot hide behind another spelling of its name:
 * - relative paths resolve against the call's `cwd`; `..` and `.` collapse; `~`, `~/`, `~\` expand to the home;
 * - `\` is a separator (Windows), a drive letter `C:` is a root, `\\?\` and `//?/` prefixes are dropped;
 * - case is folded EVERYWHERE: macOS's default APFS and Windows are case-insensitive; a Linux false positive costs
 *   one deny the person resolves by hand (owner-proxy decision, M4);
 * - a segment's trailing dots and spaces and an NTFS stream suffix (`name::$DATA`, `name:alt`) are dropped, because
 *   Windows writes the same file for them;
 * - when the path (or its nearest existing ancestor) exists, its realpath is classified too and the stricter class
 *   wins, so a symlink into a protected place is caught; so is the path walked as the OS walks it, a symlink
 *   resolved before a following `..` (`lnk/../settings.local.json` with `lnk` → `.claude/sub`). 8.3 short names
 *   (`SETTIN~1.JSO`) are not resolved.
 * A path that matches both classes is `local`: local (deny) beats tracked (ask).
 */
import { existsSync, realpathSync } from "node:fs";
import nodePath from "node:path";

const CLASS_RANK = { none: 0, tracked: 1, local: 2 };

function toSlashes(p) {
  let s = String(p).replace(/\\/g, "/");
  s = s.replace(/^\/\/[?.]\//, ""); // \\?\C:\x or \\.\C:\x
  return s;
}

const isDrive = (seg) => /^[a-z]:$/i.test(seg);

/** Collapse a `/`-separated absolute path into its segments (root marker first: "" for `/`, "c:" for a drive). */
function splitAbs(s) {
  let root;
  let rest;
  const drive = /^([a-z]):(\/|$)/i.exec(s);
  if (drive) {
    root = `${drive[1].toLowerCase()}:`;
    rest = s.slice(drive[0].length);
  } else if (s.startsWith("//")) {
    root = "//"; // UNC
    rest = s.slice(2);
  } else {
    root = "";
    rest = s.replace(/^\/+/, "");
  }
  const out = [];
  for (const seg of rest.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length) out.pop();
      continue;
    }
    out.push(seg);
  }
  return [root, ...out];
}

const isAbsSlashed = (s) => s.startsWith("/") || /^[a-z]:(\/|$)/i.test(s);

/** Absolute, `/`-separated form of `p`; `{ abs, segs }` with `segs[0]` the root marker. */
export function normalisePath(p, { cwd = process.cwd(), home = "" } = {}) {
  let s = toSlashes(p).trim();
  const h = toSlashes(home || "");
  if (h && (s === "~" || s.startsWith("~/"))) s = h + s.slice(1);
  if (!isAbsSlashed(s)) {
    const base = toSlashes(cwd || "/");
    s = `${isAbsSlashed(base) ? base : `/${base}`}/${s}`;
  }
  const segs = splitAbs(s);
  const root = segs[0];
  const abs = (root === "" ? "/" : root === "//" ? "//" : `${root}/`) + segs.slice(1).join("/");
  return { abs, segs };
}

/** The comparison form of one segment: case-folded, Windows trailing dots/spaces and stream suffix dropped. */
export function foldSegment(seg) {
  if (isDrive(seg)) return seg.toLowerCase();
  let s = String(seg);
  const colon = s.indexOf(":");
  if (colon > 0) s = s.slice(0, colon);
  s = s.replace(/[. ]+$/, "");
  return (s || seg).toLowerCase();
}

const segReCache = new Map();
function segMatch(pat, seg) {
  if (!pat.includes("*")) return pat === seg;
  let re = segReCache.get(pat);
  if (!re) {
    re = new RegExp(`^${pat.split("*").map((x) => x.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join("[^/]*")}$`);
    segReCache.set(pat, re);
  }
  return re.test(seg);
}

function matchFrom(shape, i, segs, j) {
  if (i === shape.length) return j === segs.length;
  if (shape[i] === "**") {
    for (let k = j; k <= segs.length; k++) if (matchFrom(shape, i + 1, segs, k)) return true;
    return false;
  }
  return j < segs.length && segMatch(shape[i], segs[j]) && matchFrom(shape, i + 1, segs, j + 1);
}

/**
 * Does `shape` match the folded path segments `segs` (no root marker)? `homeSegs` are the folded home segments
 * (no root marker) for a `~/` shape; a home-relative shape never matches when the home is unknown.
 */
export function matchShape(shape, segs, homeSegs = null) {
  const raw = toSlashes(shape);
  if (raw === "~" || raw.startsWith("~/")) {
    if (!homeSegs || !homeSegs.length) return false;
    const rest = raw.slice(2).split("/").filter(Boolean).map((x) => (x === "**" ? x : x.toLowerCase()));
    return matchFrom([...homeSegs, ...rest], 0, segs, 0);
  }
  const parts = raw.split("/").filter(Boolean).map((x) => (x === "**" ? x : x.toLowerCase()));
  for (let start = 0; start <= segs.length; start++) if (matchFrom(parts, 0, segs, start)) return true;
  return false;
}

/** Folded segments of a normalised path, the root marker kept as the first element (a drive or ""). */
function foldedSegs(norm) {
  return norm.segs.map((s, i) => (i === 0 ? s.toLowerCase() : foldSegment(s)));
}

/** The realpath of `abs`, or of its nearest existing ancestor joined with the rest; null when nothing resolves. */
export function realpathOf(abs) {
  if (!nodePath.isAbsolute(abs)) return null;
  let cur = abs;
  const tail = [];
  for (let n = 0; n < 64; n++) {
    try {
      if (existsSync(cur)) {
        const real = realpathSync.native ? realpathSync.native(cur) : realpathSync(cur);
        return tail.length ? nodePath.join(real, ...tail.reverse()) : real;
      }
    } catch {
      return null;
    }
    const parent = nodePath.dirname(cur);
    if (parent === cur) return null;
    tail.push(nodePath.basename(cur));
    cur = parent;
  }
  return null;
}

/**
 * The path as the OPERATING SYSTEM resolves it: segment by segment, each existing prefix replaced by its realpath
 * BEFORE the next `..` is applied — so `lnk/../x`, with `lnk` a symlink to `a/b`, is `a/x`, not the lexical `./x`.
 * The part past the last existing segment is joined lexically. `raw` is the un-collapsed absolute path; null when
 * nothing resolves or on any error.
 */
export function physicalPathOf(raw) {
  try {
    const s = toSlashes(raw);
    const drive = /^([a-z]:)(\/|$)/i.exec(s);
    let cur = drive ? `${drive[1]}/` : "/";
    const rest = (drive ? s.slice(drive[0].length) : s.replace(/^\/+/, "")).split("/");
    let resolving = existsSync(cur);
    if (!resolving) return null;
    let touched = false;
    for (const seg of rest) {
      if (seg === "" || seg === ".") continue;
      if (seg === "..") {
        cur = nodePath.dirname(cur);
        continue;
      }
      const next = nodePath.join(cur, seg);
      if (resolving && existsSync(next)) {
        cur = realpathSync.native ? realpathSync.native(next) : realpathSync(next);
        touched = true;
      } else {
        resolving = false;
        cur = next;
      }
    }
    return touched ? cur : null;
  } catch {
    return null;
  }
}

/** The absolute, `/`-separated form of `p` with `..` and `.` kept (for physicalPathOf). */
function rawAbsolute(p, { cwd = process.cwd(), home = "" } = {}) {
  let s = toSlashes(p).trim();
  const h = toSlashes(home || "");
  if (h && (s === "~" || s.startsWith("~/"))) s = h + s.slice(1);
  if (!isAbsSlashed(s)) {
    const base = toSlashes(cwd || "/");
    s = `${isAbsSlashed(base) ? base : `/${base}`}/${s}`;
  }
  return s;
}

/** `~/…` for a path under the home (original case kept), else the absolute path. For the log's `path` field. */
export function displayPath(abs, home) {
  if (!home) return abs;
  const h = normalisePath(home, { cwd: "/" }).abs.replace(/\/+$/, "");
  if (abs.toLowerCase() === h.toLowerCase()) return "~";
  if (abs.toLowerCase().startsWith(`${h.toLowerCase()}/`)) return `~${abs.slice(h.length)}`;
  return abs;
}

function classifyFolded(segs, homeSegs, shapes, extraLocalRoots) {
  const body = segs.slice(1);
  for (const root of extraLocalRoots) {
    if (root.length && root.length <= segs.length && root.every((s, i) => s === segs[i])) return { pathClass: "local", shape: "<governance home>/**" };
  }
  for (const shape of shapes.local || []) if (matchShape(shape, body, homeSegs)) return { pathClass: "local", shape };
  for (const shape of shapes.tracked || []) if (matchShape(shape, body, homeSegs)) return { pathClass: "tracked", shape };
  return { pathClass: "none", shape: null };
}

/**
 * The G11 class of a path.
 * @param {string} p the path as the tool received it
 * @param {{cwd?: string, home?: string, govHome?: string, paths: {local?: string[], tracked?: string[]},
 *   realpath?: (abs: string) => string|null, physical?: (raw: string) => string|null}} opts `realpath` defaults to
 *   realpathOf, `physical` to physicalPathOf; a null `realpath` turns both off (tests with no file system)
 * @returns {{pathClass: "local"|"tracked"|"none", display: string, shape: string|null, abs: string}}
 */
export function classifyPath(p, { cwd, home = "", govHome = "", paths = {}, realpath = realpathOf, physical = physicalPathOf } = {}) {
  const norm = normalisePath(p, { cwd, home });
  const homeSegs = home ? foldedSegs(normalisePath(home, { cwd: "/" })).slice(1) : null;
  // ~/.vc-governance/** is in the floor; a relocated governance home (VC_GOVERNANCE_HOME) is protected the same way.
  const extra = govHome ? [foldedSegs(normalisePath(govHome, { cwd: cwd || "/", home }))] : [];
  let best = classifyFolded(foldedSegs(norm), homeSegs, paths, extra);
  // The realpath of the collapsed path, and the path as the OS walks it (`..` after a symlink leaves the symlink's
  // TARGET, not its parent): the stricter class of the three wins.
  const candidates = [];
  if (realpath) candidates.push(() => realpath(norm.abs));
  if (realpath && physical) candidates.push(() => physical(rawAbsolute(p, { cwd, home })));
  for (const get of candidates) {
    if (best.pathClass === "local") break;
    let real = null;
    try {
      real = get();
    } catch {
      real = null;
    }
    if (real) {
      const r = classifyFolded(foldedSegs(normalisePath(real, { cwd: "/" })), homeSegs, paths, extra);
      if (CLASS_RANK[r.pathClass] > CLASS_RANK[best.pathClass]) best = r;
    }
  }
  return { ...best, display: displayPath(norm.abs, home), abs: norm.abs };
}

/** True when the path ends with the canary's relative path (floor.json `canaries.filePath`). */
export function isCanaryPath(p, canaryRel, { cwd, home } = {}) {
  if (!canaryRel) return false;
  const segs = foldedSegs(normalisePath(p, { cwd, home })).slice(1);
  const want = toSlashes(canaryRel).split("/").filter(Boolean).map((s) => s.toLowerCase());
  if (want.length > segs.length) return false;
  return want.every((s, i) => segs[segs.length - want.length + i] === s);
}
