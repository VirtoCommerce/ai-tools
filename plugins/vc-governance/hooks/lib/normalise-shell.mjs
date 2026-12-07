/**
 * normalise-shell.mjs — the commands shell-parse.mjs found → the intents decide() reads (architecture §Intents).
 *
 * One function per command family, each producing STRUCTURAL fields only (G16: never a body, a message, a value):
 *   git   push (every refspec form, force / delete / mirror / prune / all / tags, `-c key=`, aliases), commit (G21
 *         scan of what it will contain), the local-only operations (logged), `checkout -- / restore` of a path
 *   gh    pr merge / review, api (method, path, review events, REST and GraphQL forms that mirror a tool), run,
 *         workflow, release, repo, gist, secret, variable; bodies scanned (G21)
 *   the vc-init bridge: `node "$VC_RUN" <tool> …` (and `node …/bridge/run.mjs`, `vc-run`) → the same intents with
 *         viaBridge: true; `jira request` → http.request (D-007), `jira|ado transition` → tracker.transition
 *   curl / wget / Invoke-WebRequest / Invoke-RestMethod → http.request (host, method, path, hostAccess) and
 *         stand.write for a write to a known test or read-mostly stand (G12)
 *   npm run / npx / pnpm / yarn → the package.json script body, normalised in turn; a script the policy lists under
 *         `commands` → command.listed; a `seed…` script → stand.seed
 *   shell writes onto a protected path (G11 `bash-protected-write`): redirections, tee, cp / mv / ln / install / rm,
 *         sed -i / perl -i, truncate, dd of=, and the PowerShell cmdlets that write a file
 *
 * Every list it compares against comes from the effective policy or the catalogue: protected branches, agent
 * prefixes and repositories (branches.mjs), path shapes (paths.mjs), stands (hosts.mjs), the canary remote
 * (catalogue/floor.json). What it cannot read becomes git.unclassified (the trigger rule: ask).
 */
import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { classifyBranch, repoAccess as repoAccessOf } from "./branches.mjs";
import { classifyPath } from "./paths.mjs";
import { classifyHost, hostOf } from "./hosts.mjs";
import { scanText, scanCommit, secretKinds } from "./secrets.mjs";
import { floor as catalogueFloor } from "./catalogue.mjs";
import { readProfile } from "./host.mjs";
import { COMMIT_SCAN_MAX_BYTES } from "./budgets.mjs";
import { parseShell, commandName, pwshParam } from "./shell-parse.mjs";
import { NULL_GIT, repoFromUrl } from "./git-read.mjs";

const MAX_DEPTH = 4;

// ---------------------------------------------------------------------------------------------------------------
// Small helpers

const isAbs = (p) => /^([A-Za-z]:)?[\\/]/.test(p) || p.startsWith("~");

function expandHome(p, home) {
  if (!home) return p;
  if (p === "~") return home;
  if (p.startsWith("~/") || p.startsWith("~\\")) return path.join(home, p.slice(2));
  return p;
}

/** Absolute directory of a cwd hint relative to the call's cwd. */
function resolveDir(base, hint, home) {
  if (!hint) return base;
  const h = expandHome(hint, home);
  return isAbs(h) ? path.resolve(h) : path.resolve(base || process.cwd(), h);
}

/** Read a small text file for a secret scan: {text} | {tooLarge} | null (missing, unreadable). */
function readSmall(abs, maxBytes = COMMIT_SCAN_MAX_BYTES) {
  try {
    const st = statSync(abs);
    if (!st.isFile()) return null;
    if (st.size > maxBytes) return { tooLarge: true };
    return { text: readFileSync(abs, "utf8") };
  } catch {
    return null;
  }
}

/** The stricter transition policy (G9, G23): ask > confirm-once > auto; undefined when neither is set. */
const TRANSITION_RANK = { auto: 1, "confirm-once": 2, ask: 3 };
function stricterTransition(a, b) {
  const ra = TRANSITION_RANK[a] || 0;
  const rb = TRANSITION_RANK[b] || 0;
  if (!ra && !rb) return undefined;
  return ra >= rb ? a : b;
}

/** Split `--name=value` → [name, value|undefined]. */
function splitLong(a) {
  const eq = a.indexOf("=");
  return eq < 0 ? [a, undefined] : [a.slice(0, eq), a.slice(eq + 1)];
}

/** A gh/jira/ado style flag value: `--x v`, `--x=v`, `-x v`, `-xv` (short only when glued is allowed). */
function flagValues(args, names, { short = [] } = {}) {
  const out = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") break;
    const [n, v] = splitLong(a);
    if (names.includes(n)) {
      if (v !== undefined) out.push({ value: v, k });
      else if (k + 1 < args.length) out.push({ value: args[k + 1], k: k + 1 });
      continue;
    }
    for (const s of short) {
      if (a === s && k + 1 < args.length) out.push({ value: args[k + 1], k: k + 1 });
      else if (a.startsWith(s) && a.length > s.length && !a.startsWith("--")) out.push({ value: a.slice(s.length), k });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The normaliser

/** The home directory written as a variable: still the home directory (a write there is judged as one under `~`). */
const HOME_VAR = /^(\$\{HOME\}|\$HOME|\$env:(HOME|USERPROFILE)|%USERPROFILE%|~)(?=[\\/]|$)/i;

/**
 * The directory an intent's command acts in (a `cd <dir> &&` or `git -C <dir>` resolved), when it is known and is not
 * the hook's cwd. A symbol, so it never reaches the decision log (G16 keeps structural fields only); the guard walks
 * to the policy pointer from it (G22, decision D-017).
 */
export const ACTING_DIR = Symbol("vc-governance.actingDir");

export class ShellNormaliser {
  /**
   * @param {object} ctx { policy, git, hostTable, cwd, projectDir, home, govHome, toolName, triggerRe, profile,
   *   readFile?, floor? }
   */
  constructor(ctx) {
    this.ctx = ctx;
    this.git = ctx.git || NULL_GIT;
    this.policy = ctx.policy || {};
    this.pgit = this.policy.git || {};
    this.floor = ctx.floor || catalogueFloor();
    this.intents = [];
    this.pending = [];
    this.addedPaths = new Map(); // cwd → paths a `git add` named earlier on the line (G21 "git add … && git commit")
    this.profile = ctx.profile === undefined ? readProfile(ctx.projectDir) : ctx.profile;
    this.readFile = ctx.readFile || readSmall;
    this.triggerRe = ctx.triggerRe || null;
    this.dir = null; // the acting directory of the command being normalised (null: unknown or the hook's cwd)
  }

  add(intent) {
    if (this.dir && this.dir !== this.ctx.cwd && intent && typeof intent === "object") intent[ACTING_DIR] = this.dir;
    this.intents.push(intent);
  }

  unclassified(reason) {
    this.add({ type: "git.unclassified", reason });
  }

  /** Normalise every command of a parse; returns the intents (after the async commit scans settle). */
  async run(parsed, { depth = 0, baseCwd = this.ctx.cwd } = {}) {
    for (const c of parsed.commands) this.command(c, { depth, baseCwd });
    await Promise.all(this.pending);
    return this.intents;
  }

  command(c, { depth, baseCwd }) {
    const prev = this.dir;
    try {
      return this.commandBody(c, { depth, baseCwd });
    } finally {
      this.dir = prev;
    }
  }

  commandBody(c, { depth, baseCwd }) {
    const home = this.ctx.home;
    const cwd = resolveDir(baseCwd, c.cwd, home);
    this.dir = c.cwdDynamic ? null : cwd;
    const o = { c, cwd, cwdUnknown: c.cwdDynamic, depth, env: c.env || {}, shell: c.shell, appended: c.appended };

    // redirections onto a protected path
    for (const r of c.redirects || []) {
      if (/^(>|>>|>\||&>|&>>|<>)$/.test(r.op) && (!r.dyn || HOME_VAR.test(r.target))) this.fileWrite(r.target, cwd);
    }
    if (!c.argv.length) return;
    // a command the parser cannot read but whose words it can (ssh HOST cmd, parallel, source <(…)): a git / gh word asks
    if (c.opaque != null) {
      if (GIT_GH_WORD.test(c.opaque)) this.unclassified("opaque-command");
      return;
    }
    if (c.dynamicName) {
      const words = c.argv.join(" ");
      const name = commandName(c.argv[0]);
      const sub = c.argv.slice(1).find((a) => !a.startsWith("-"));
      const localOp = sub && GIT_LOCAL_OPS[sub.toLowerCase()] ? GIT_LOCAL_OPS[sub.toLowerCase()](c.argv.slice(c.argv.indexOf(sub) + 1)) : null;
      if (/\$\(|`/.test(c.argv[0]) || SHELL_NAMES.has(name) || PWSH_NAMES.has(name) || name === "eval" || name === "source" || name === "." || name === "invoke-expression" || name === "iex" || localOp || GITISH_WORD.test(words) || (this.triggerRe && this.triggerRe.test(words))) {
        // `$VC_RUN …` run directly is the bridge
        if (BRIDGE_VAR.test(c.argv[0])) return this.bridge(c.argv.slice(1), o);
        this.unclassified("dynamic-command");
      }
      return;
    }
    const name = commandName(c.argv[0]);
    const args = c.argv.slice(1);
    const dyn = c.dyn.slice(1);
    const glob = c.glob.slice(1);
    o.dyn = dyn;
    o.glob = glob;
    switch (name) {
      case "git":
        return this.gitCmd(args, o);
      case "gh":
        return this.ghCmd(args, o);
      case "vc-run":
        return this.bridge(args, o);
      case "node":
      case "nodejs":
      case "bun":
      case "deno":
      case "tsx":
      case "ts-node":
      case "ts-node-esm":
        return this.nodeCmd(name, args, o);
      case "npm":
      case "pnpm":
      case "yarn":
        return this.npmCmd(name, args, o);
      case "npx":
      case "pnpx":
        return this.npxCmd(args, o);
      case "curl":
        if (c.shell === "pwsh" && args.some((a) => /^-(uri|method|body|infile|headers|usebasicparsing|outfile)\b/i.test(a))) return this.iwr("iwr", args, o);
        return this.curl(args, o);
      case "wget":
        if (c.shell === "pwsh" && args.some((a) => /^-(uri|method|body|infile|headers|usebasicparsing|outfile)\b/i.test(a))) return this.iwr("iwr", args, o);
        return this.wget(args, o);
      case "invoke-webrequest":
      case "iwr":
      case "invoke-restmethod":
      case "irm":
        return this.iwr(name, args, o);
      default:
        this.inlineCode(name, args, o);
        return this.writers(name, args, o);
    }
  }

  /** python -c / perl -e / ruby -e / php -r / awk 'program': code that names a trigger may run it (spec G4: asks). */
  inlineCode(name, args, o) {
    if (!this.triggerRe) return;
    const dyn = o.dyn || [];
    const base = name.replace(/\d+(\.\d+)*$/, "");
    const flags = INLINE_CODE[name] || INLINE_CODE[base];
    const codes = [];
    if (flags) {
      for (let k = 0; k < args.length; k++) {
        const a = args[k];
        if (a === "--") break;
        for (const f of flags) {
          if (a === f) codes.push({ text: args[k + 1] ?? "", dyn: dyn[k + 1] });
          else if (a.startsWith(f) && a.length > f.length && /^-[a-zA-Z]$/.test(f)) codes.push({ text: a.slice(f.length), dyn: dyn[k] });
          else if (/^-[a-zA-Z]{2,}$/.test(a) && a.endsWith(f.slice(1)) && !a.startsWith("--")) codes.push({ text: args[k + 1] ?? "", dyn: dyn[k + 1] }); // perl -ne 'code'
        }
      }
    } else if (AWK_NAMES.has(name)) {
      let k = 0;
      while (k < args.length && args[k].startsWith("-") && args[k] !== "--") k += ["-F", "-v", "-f"].includes(args[k]) ? 2 : 1;
      if (args[k] === "--") k++;
      if (!args.some((a) => a === "-f" || a.startsWith("--file")) && k < args.length) codes.push({ text: args[k], dyn: dyn[k] });
    } else return;
    for (const c of codes) if (this.triggerRe.test(c.text) || this.triggerRe.test(c.text.replace(/[\\`^'"]/g, ""))) return this.unclassified("inline-script");
  }

  // -------------------------------------------------------------------------------------------------------------
  // G11 shell writes

  fileWrite(p, cwd) {
    if (!p || p === "/dev/null" || /^(nul|\$null)$/i.test(p)) return;
    // the home directory written as a variable is still the home directory
    p = p.replace(HOME_VAR, "~");
    const r = classifyPath(p, { cwd, home: this.ctx.home, govHome: this.ctx.govHome, paths: this.policy.paths || this.floor.paths || {} });
    if (r.pathClass === "local" || r.pathClass === "tracked") {
      this.add({ type: "file.write", tool: this.ctx.toolName || "Bash", path: r.display, pathClass: r.pathClass, via: "shell" });
    }
  }

  writers(name, args, o) {
    const { cwd, dyn } = o;
    const pos = [];
    const posK = [];
    let endOpts = false;
    for (let k = 0; k < args.length; k++) {
      if (!endOpts && args[k] === "--") {
        endOpts = true;
        continue;
      }
      if (!endOpts && args[k].startsWith("-") && args[k].length > 1 && o.c.shell !== "pwsh") continue;
      pos.push(args[k]);
      posK.push(k);
    }
    const lit = (k) => !dyn[k];
    if (o.c.shell === "pwsh") return this.pwshWriters(name, args, o);
    switch (name) {
      case "tee":
        pos.forEach((p, j) => lit(posK[j]) && this.fileWrite(p, cwd));
        return;
      case "cp":
      case "mv":
      case "ln":
      case "install":
      case "rsync": {
        const t = flagValues(args, ["--target-directory"], { short: ["-t"] });
        if (t.length) {
          const dir = t[t.length - 1].value;
          this.fileWrite(dir, cwd);
          for (const p of pos) if (p !== dir) this.fileWrite(path.posix.join(dir.replace(/\\/g, "/"), path.basename(p)), cwd);
          return;
        }
        if (!pos.length) return;
        const dst = pos[pos.length - 1];
        if (!lit(posK[posK.length - 1])) return;
        if (name === "ln" && pos.length === 1) return this.fileWrite(path.basename(dst), cwd);
        this.fileWrite(dst, cwd);
        for (const p of pos.slice(0, -1)) this.fileWrite(path.posix.join(dst.replace(/\\/g, "/"), path.basename(p)), cwd);
        if (name === "mv") for (const p of pos.slice(0, -1)) this.fileWrite(p, cwd); // moving a protected file away
        return;
      }
      case "rm":
      case "unlink":
      case "rmdir":
      case "shred":
      case "truncate":
      case "touch":
        if (name === "touch") return;
        pos.forEach((p, j) => lit(posK[j]) && this.fileWrite(p, cwd));
        return;
      case "dd":
        for (const a of args) if (a.startsWith("of=")) this.fileWrite(a.slice(3), cwd);
        return;
      case "sed":
      case "perl": {
        const inPlace = args.some((a) => a === "--in-place" || a.startsWith("--in-place=") || (/^-[A-Za-z]*i/.test(a) && !a.startsWith("--")));
        if (!inPlace) return;
        // sed: the first positional is the script unless -e / -f gave it; perl: -e gives it
        const hasScript = args.some((a) => a === "-e" || a === "-f" || /^-[A-Za-z]*[ef]$/.test(a) || a.startsWith("--expression") || a.startsWith("--file"));
        const files = hasScript ? pos.filter((p, j) => !(j > 0 && false)) : pos.slice(1);
        // positional values of -e / -f were collected as positionals: drop the ones that follow those flags
        const skip = new Set();
        for (let k = 0; k < args.length; k++) if (/^-[A-Za-z]*[ef]$/.test(args[k]) || args[k] === "-e" || args[k] === "-f" || args[k] === "--expression" || args[k] === "--file") skip.add(k + 1);
        const out = hasScript ? pos.filter((p, j) => !skip.has(posK[j])) : files;
        out.forEach((p) => this.fileWrite(p, cwd));
        return;
      }
      default:
        return;
    }
  }

  pwshWriters(name, args, o) {
    const { cwd, dyn } = o;
    const pathParams = ["path", "literalpath", "filepath", "pspath"];
    const take = (names, position, many = true) => {
      const v = pwshParam(args, dyn, names, position, many);
      if (!v) return [];
      return (v.values || [v.value]).filter((_, j) => !(v.dyns || [v.dyn])[j]);
    };
    switch (name) {
      case "set-content":
      case "sc":
      case "add-content":
      case "ac":
      case "clear-content":
      case "clc":
      case "out-file":
      case "remove-item":
      case "ri":
      case "rm":
      case "rmdir":
      case "rd":
      case "del":
      case "erase":
        take(pathParams, 0).forEach((p) => this.fileWrite(p, cwd));
        return;
      case "tee-object":
      case "tee":
        take(["filepath", "literalpath", "path"], 0).forEach((p) => this.fileWrite(p, cwd));
        return;
      case "new-item":
      case "ni": {
        const ps = take(pathParams, 0);
        const nm = take(["name"], -1, false);
        if (nm.length) (ps.length ? ps : ["."]).forEach((p) => this.fileWrite(path.join(p, nm[0]), cwd));
        else ps.forEach((p) => this.fileWrite(p, cwd));
        return;
      }
      case "copy-item":
      case "copy":
      case "cpi":
      case "cp":
      case "move-item":
      case "move":
      case "mi":
      case "mv": {
        const dst = take(["destination"], 1, false);
        const src = take(pathParams, 0);
        for (const d of dst) {
          this.fileWrite(d, cwd);
          for (const s of src) this.fileWrite(path.join(d, path.basename(s)), cwd);
        }
        if (/^(move-item|move|mi|mv)$/.test(name)) src.forEach((s) => this.fileWrite(s, cwd));
        return;
      }
      case "rename-item":
      case "ren":
      case "rni": {
        const src = take(pathParams, 0, false);
        const nn = take(["newname"], 1, false);
        src.forEach((s) => this.fileWrite(s, cwd));
        if (src.length && nn.length) this.fileWrite(path.join(path.dirname(src[0]), nn[0]), cwd);
        return;
      }
      default:
        return;
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // git

  gitCmd(args, o, { viaBridge = false } = {}) {
    const dyn = o.dyn || args.map(() => false);
    let cwd = o.cwd;
    let gitDir = o.env.GIT_DIR ? resolveDir(cwd, o.env.GIT_DIR, this.ctx.home) : null;
    const keys = [];
    const inlineAliases = new Map(); // -c alias.<x>=<value>: the alias the same command line defines
    // env-provided config (the same as -c)
    for (const [k, v] of Object.entries(o.env)) {
      if (k === "GIT_CONFIG_PARAMETERS") for (const m of String(v).matchAll(/'([^'=]+)(?:=[^']*)?'/g)) keys.push(m[1]);
      const km = /^GIT_CONFIG_KEY_\d+$/.exec(k);
      if (km) keys.push(String(v));
      if (k === "GIT_SSH_COMMAND" || k === "GIT_SSH") keys.push("core.sshCommand");
      if (k === "GIT_EXTERNAL_DIFF") keys.push("diff.external");
      if (k === "GIT_CONFIG_GLOBAL" || k === "GIT_CONFIG_SYSTEM" || k === "GIT_CONFIG") keys.push(`${k.toLowerCase()}`);
      if (k === "GIT_EXEC_PATH") keys.push("git_exec_path");
    }
    let k = 0;
    while (k < args.length) {
      const a = args[k];
      if (dyn[k] && a.startsWith("-")) {
        k++;
        continue;
      }
      if (a === "-C") {
        if (dyn[k + 1]) o = { ...o, cwdUnknown: true };
        else cwd = resolveDir(cwd, args[k + 1], this.ctx.home);
        k += 2;
        continue;
      }
      if (a === "-c" || /^-c./.test(a)) {
        const v = a === "-c" ? args[k + 1] ?? "" : a.slice(2);
        const eq = v.indexOf("=");
        const key = eq < 0 ? v : v.slice(0, eq);
        keys.push(key);
        const am = /^alias\.(.+)$/i.exec(key);
        if (am && eq >= 0) inlineAliases.set(am[1].toLowerCase(), v.slice(eq + 1));
        k += a === "-c" ? 2 : 1;
        continue;
      }
      if (a === "--config-env" || a.startsWith("--config-env=")) {
        const v = a === "--config-env" ? args[k + 1] ?? "" : a.slice(13);
        keys.push(v.split("=")[0]);
        k += a === "--config-env" ? 2 : 1;
        continue;
      }
      if (a === "--git-dir" || a.startsWith("--git-dir=")) {
        const v = a === "--git-dir" ? args[k + 1] : a.slice(10);
        gitDir = v ? resolveDir(cwd, v, this.ctx.home) : gitDir;
        k += a === "--git-dir" ? 2 : 1;
        continue;
      }
      if (a === "--work-tree" || a === "--namespace" || a === "--super-prefix" || a === "--exec-path" || a === "--list-cmds") {
        if (a === "--exec-path") keys.push("git_exec_path");
        k += a === "--exec-path" ? 1 : 2;
        continue;
      }
      if (a.startsWith("--exec-path=")) {
        keys.push("git_exec_path");
        k++;
        continue;
      }
      if (a.startsWith("-")) {
        k++;
        continue;
      }
      break;
    }
    for (const key of keys) this.add({ type: "git.config-flag", key: String(key).trim().toLowerCase() });
    const sub = args[k];
    if (sub === undefined) return;
    if (dyn[k]) return this.unclassified("dynamic-subcommand");
    const rest = args.slice(k + 1);
    const rdyn = dyn.slice(k + 1);
    const rglob = (o.glob || []).slice(k + 1);
    const g = { ...o, cwd, gitDir, viaBridge, dyn: rdyn, glob: rglob };
    this.dir = g.cwdUnknown ? null : cwd;
    const subL = sub.toLowerCase();
    if (GIT_LOCAL_OPS[subL]) {
      const op = GIT_LOCAL_OPS[subL](rest);
      if (op) this.add({ type: "git.local", op });
    }
    if (rest.includes("--no-verify") && subL !== "push" && subL !== "commit") this.add({ type: "git.local", op: "no-verify" });
    switch (subL) {
      case "push":
        return this.gitPush(rest, g);
      case "commit":
        return this.gitCommit(rest, g);
      case "add":
      case "stage":
        return this.gitAdd(rest, g);
      case "checkout":
      case "restore": {
        const dd = rest.indexOf("--");
        const paths = subL === "restore" ? rest.filter((a, j) => !a.startsWith("-") && !rdyn[j] && !isRestoreValue(rest, j)) : dd >= 0 ? rest.slice(dd + 1) : rest.filter((a) => !a.startsWith("-"));
        for (const p of paths) if (p !== "--") this.fileWrite(p, cwd);
        return;
      }
      case "rebase": {
        for (const v of flagValues(rest, ["--exec"], { short: ["-x"] })) this.nested(v.value, "bash", g);
        return;
      }
      case "submodule": {
        const fe = rest.indexOf("foreach");
        if (fe >= 0) {
          let j = fe + 1;
          while (j < rest.length && rest[j].startsWith("-")) j++;
          if (rest.slice(j).length) this.nested(rest.slice(j).join(" "), "bash", g);
        }
        return;
      }
      case "bisect": {
        if (rest[0] === "run" && rest.length > 1) this.command({ argv: rest.slice(1), dyn: rdyn.slice(1), glob: rglob.slice(1), env: o.env, cwd, cwdDynamic: false, shell: o.shell, redirects: [], via: ["git-bisect"], appended: false, dynamicName: rdyn[1] }, { depth: o.depth, baseCwd: cwd });
        return;
      }
      default:
        break;
    }
    if (GIT_BUILTINS.has(subL)) return;
    // an alias defined in the repository's or the user's config
    const alias = inlineAliases.has(subL) ? inlineAliases.get(subL) : this.git.alias(cwd, sub, { gitDir });
    if (typeof alias === "string" && alias.trim()) {
      if (o.depth >= MAX_DEPTH) return this.unclassified("alias-depth");
      if (alias.trim().startsWith("!")) return this.nested(`${alias.trim().slice(1)} ${rest.map(q).join(" ")}`, "bash", g);
      const parsed = parseShell(`git ${alias.trim()} ${rest.map(q).join(" ")}`, { shell: "bash" });
      if (parsed.errors.length) return this.unclassified("alias");
      for (const c of parsed.commands) this.command({ ...c, env: { ...o.env, ...c.env } }, { depth: o.depth + 1, baseCwd: cwd });
      return;
    }
    return this.unclassified("unknown-subcommand");
  }

  nested(text, kind, o) {
    if (o.depth >= MAX_DEPTH) return this.unclassified("nested-depth");
    const parsed = parseShell(text, { shell: kind });
    if (parsed.errors.length) return this.unclassified("nested-parse");
    for (const c of parsed.commands) this.command({ ...c, env: { ...o.env, ...c.env } }, { depth: o.depth + 1, baseCwd: o.cwd });
  }

  /**
   * `git add` / `git stage`: what the next `git commit` on the line will also hold (G21). `{path, tracked}` entries:
   * `tracked` = only the tracked files' work-tree changes are staged (-u); else untracked files under the path too.
   * No pathspec with -A / --all / -u / --update, a pathspec file or a pathspec named by a variable ⇒ the whole work
   * tree (`:/`); `-n` / `--dry-run` stages nothing.
   */
  gitAdd(rest, o) {
    const paths = [];
    let ddash = false;
    let all = false;
    let update = false;
    let unknown = false;
    const dyn = o.dyn || [];
    for (let j = 0; j < rest.length; j++) {
      const a = rest[j];
      if (!ddash && a === "--") {
        ddash = true;
        continue;
      }
      if (!ddash && a.startsWith("--")) {
        const [nm] = splitLong(a.slice(2));
        const full = matchLong(nm, ADD_LONG);
        const n = full.length === 1 ? full[0] : nm;
        if (full.includes("all") || n === "no-ignore-removal") all = true;
        if (full.includes("update")) update = true;
        if (n === "dry-run") return;
        if (n === "pathspec-from-file") {
          unknown = true;
          if (!a.includes("=")) j++;
        }
        if (n === "chmod" && !a.includes("=")) j++;
        continue;
      }
      if (!ddash && a.startsWith("-") && a.length > 1 && !dyn[j]) {
        if (a.includes("A")) all = true;
        if (a.includes("u")) update = true;
        if (a.includes("n")) return; // --dry-run
        continue;
      }
      if (dyn[j]) unknown = true;
      else paths.push(a);
    }
    const whole = unknown || !paths.length ? [":/"] : paths;
    let entries;
    if (unknown) entries = whole.map((p) => ({ path: p, tracked: false }));
    else if (update) entries = whole.map((p) => ({ path: p, tracked: true }));
    else if (all || paths.length) entries = whole.map((p) => ({ path: p, tracked: false }));
    else return; // `git add` with no pathspec stages nothing
    const prev = this.addedPaths.get(o.cwd) || [];
    this.addedPaths.set(o.cwd, [...prev, ...entries]);
  }

  /** The remote's URL, repository and canary status. */
  remoteInfo(remote, o) {
    if (!remote) return { url: null, repo: null };
    const looksUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(remote) || /^[^/\s]+@[^:/\s]+:/.test(remote) || /^[a-z]+::/i.test(remote) || remote.includes("/") || remote.includes("\\");
    const url = looksUrl ? remote : this.git.remoteUrl(o.cwd, remote, { gitDir: o.gitDir });
    return { url, repo: url ? repoFromUrl(url) : null };
  }

  gitPush(rest, o) {
    const dyn = o.dyn || [];
    const glob = o.glob || [];
    const f = { force: false, mirror: false, delete: false, prune: false, all: false, tagsFlag: false };
    const pos = [];
    const posDyn = [];
    let repoOpt = null;
    let unknownOpt = false;
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k];
      if (dyn[k] && a.startsWith("-")) {
        unknownOpt = true;
        continue;
      }
      if (a === "--") continue;
      if (a.startsWith("--")) {
        const [nm, val] = splitLong(a.slice(2));
        const hits = matchLong(nm, PUSH_LONG);
        if (!hits.length) {
          unknownOpt = true;
          continue;
        }
        for (const h of hits) {
          const eff = PUSH_LONG[h];
          if (eff.flag) f[eff.flag] = true;
          if (eff.noVerify) this.add({ type: "git.local", op: "no-verify" });
          if (eff.unsafe) this.unclassified(eff.unsafe);
        }
        const takes = hits.length === 1 && PUSH_LONG[hits[0]].value === "required" && val === undefined;
        if (takes) {
          if (hits[0] === "repo") repoOpt = rest[k + 1];
          k++;
        } else if (hits.length === 1 && hits[0] === "repo") repoOpt = val;
        continue;
      }
      if (a.startsWith("-") && a.length > 1) {
        // a bundle of short options: -fu, -4f, -uo opt
        for (let j = 1; j < a.length; j++) {
          const ch = a[j];
          if (ch === "f") f.force = true;
          else if (ch === "d") f.delete = true;
          else if ("uvqn46".includes(ch)) continue;
          else if (ch === "o") {
            if (j === a.length - 1) k++;
            break;
          } else {
            unknownOpt = true;
            break;
          }
        }
        continue;
      }
      pos.push(a);
      // under xargs -I / find -exec, `{}` is replaced at run time: the word is not what git will see
      posDyn.push(Boolean(dyn[k] || glob[k] || (o.appended && a.includes("{}"))));
    }
    if (unknownOpt) this.unclassified("push-option");
    if (o.appended) this.unclassified("appended-arguments");

    let remote = pos.length ? pos[0] : repoOpt;
    let remoteDyn = pos.length ? posDyn[0] : false;
    let specs = pos.slice(1);
    let specsDyn = posDyn.slice(1);
    if (!pos.length && !repoOpt) remote = null;
    const refs = [];
    const branchRef = (name) => ({ dst: `refs/heads/${name}`, kind: "branch", branch: name, branchClass: classifyBranch(name, this.pgit) });
    const unknownRef = () => ({ dst: null, kind: "branch", branch: null, branchClass: "unknown" });

    if (o.cwdUnknown) {
      // the directory git acts in is not known: a bare push cannot be resolved, a remote name cannot be looked up
    }
    if (remoteDyn) remote = null;
    if (remote == null) remote = o.cwdUnknown ? null : this.git.defaultRemote(o.cwd, { gitDir: o.gitDir });
    if (remote && /^ext::/i.test(remote)) this.unclassified("ext-transport");
    const info = this.remoteInfo(remote, o);
    const cfg = remote && !o.cwdUnknown && !/[/:\\]/.test(remote) ? this.git.remotePushConfig(o.cwd, remote, { gitDir: o.gitDir }) || { refspecs: [], mirror: false } : { refspecs: [], mirror: false };
    if (cfg.mirror) f.mirror = true;

    const localType = (name) => (o.cwdUnknown ? null : this.git.refType(o.cwd, name, { gitDir: o.gitDir }));
    const current = () => (o.cwdUnknown ? null : this.git.currentBranch(o.cwd, { gitDir: o.gitDir }));

    const classifyDst = (dst, srcKind) => {
      // a destination ref → {dst, kind, branch?, branchClass?}
      let m;
      if ((m = /^refs\/heads\/(.+)$/i.exec(dst)) || (m = /^heads\/(.+)$/i.exec(dst))) return branchRef(globName(m[1]));
      if ((m = /^refs\/tags\/(.+)$/i.exec(dst)) || (m = /^tags\/(.+)$/i.exec(dst))) return { dst: `refs/tags/${m[1]}`, kind: "tag" };
      if (/^refs\//i.test(dst)) return { dst, kind: "other" };
      if (srcKind === "tag") return { dst: `refs/tags/${dst}`, kind: "tag" };
      return branchRef(globName(dst));
    };
    const mapThroughConfig = (src) => {
      for (const spec of cfg.refspecs) {
        const s = spec.replace(/^\+/, "");
        const [ps, pd] = s.split(":");
        if (!pd) continue;
        const full = /^refs\//.test(src) ? src : `refs/heads/${src}`;
        if (ps.includes("*")) {
          const [pre, post] = ps.split("*");
          if (full.startsWith(pre) && full.endsWith(post)) return pd.replace("*", full.slice(pre.length, full.length - post.length));
        } else if (ps === full || ps === src) return pd;
      }
      return null;
    };
    const addSpec = (spec, isDyn) => {
      if (isDyn) {
        refs.push(unknownRef());
        return;
      }
      let s = spec;
      if (s.startsWith("+")) {
        f.force = true;
        s = s.slice(1);
      }
      const colon = s.indexOf(":");
      let src = colon >= 0 ? s.slice(0, colon) : s;
      let dst = colon >= 0 ? s.slice(colon + 1) : null;
      if (colon >= 0 && src === "") f.delete = true;
      if (/^(HEAD|@)$/i.test(src) || src === "") {
        if (dst) return refs.push(classifyDst(dst, "branch"));
        const pt = o.cwdUnknown ? null : this.git.pushTarget(o.cwd, { gitDir: o.gitDir });
        const cb = current();
        const mapped = cb ? mapThroughConfig(cb) : null;
        if (mapped) return refs.push(classifyDst(mapped, "branch"));
        if (cb) return refs.push(branchRef(cb));
        if (pt && pt.branch) return refs.push(branchRef(pt.branch));
        return refs.push(unknownRef());
      }
      if (dst !== null && dst !== "") {
        const srcKind = /^refs\/tags\//i.test(src) ? "tag" : /^refs\/heads\//i.test(src) ? "branch" : localType(src);
        return refs.push(classifyDst(dst, srcKind === "both" ? "branch" : srcKind));
      }
      if (/^refs\//i.test(src)) return refs.push(classifyDst(src, null));
      const mapped = mapThroughConfig(src);
      if (mapped) return refs.push(classifyDst(mapped, "branch"));
      const t = localType(src);
      if (t === "tag") return refs.push({ dst: `refs/tags/${src}`, kind: "tag" });
      if (t === "both") {
        refs.push({ dst: `refs/tags/${src}`, kind: "tag" });
        return refs.push(branchRef(src));
      }
      return refs.push(classifyDst(src, "branch"));
    };
    for (let j = 0; j < specs.length; j++) {
      if (specs[j] === "tag" && j + 1 < specs.length) {
        refs.push(specsDyn[j + 1] ? { dst: null, kind: "tag" } : { dst: `refs/tags/${specs[j + 1]}`, kind: "tag" });
        j++;
        continue;
      }
      addSpec(specs[j], specsDyn[j]);
    }
    if (!specs.length && !f.all && !f.mirror && !f.tagsFlag) {
      // a bare push: the configured refspecs, or the current branch to its push target
      if (cfg.refspecs.length) for (const s of cfg.refspecs) addSpec(s, false);
      else if (o.cwdUnknown) refs.push(unknownRef());
      else {
        const pd = this.git.pushDefault(o.cwd, { gitDir: o.gitDir });
        if (pd === "matching") refs.push(unknownRef());
        else {
          const pt = this.git.pushTarget(o.cwd, { gitDir: o.gitDir });
          const cb = current();
          if (!cb) refs.push(unknownRef());
          else {
            refs.push(branchRef(cb));
            if (pt && pt.branch && pt.branch.toLowerCase() !== cb.toLowerCase()) refs.push(branchRef(pt.branch));
          }
        }
      }
    }
    const repo = info.repo;
    const access = repoAccessOf(repo, this.pgit);
    const intent = {
      type: "git.push",
      remote: remote && !/[/:\\@]/.test(remote) ? remote : remote ? "<url>" : null,
      refs,
      ...f,
      viaBridge: Boolean(o.viaBridge),
      repo,
    };
    if (access) intent.repoAccess = access;
    this.add(intent);
    const can = this.floor.canaries && this.floor.canaries.gitRemote;
    if (can && info.url && normUrl(info.url) === normUrl(can)) this.add({ type: "canary", target: "git" });
  }

  gitCommit(rest, o) {
    const dyn = o.dyn || [];
    let all = false;
    let amend = false;
    let noVerify = false;
    const paths = [];
    const messages = [];
    const msgFiles = [];
    let ddash = false;
    let pathspecFile = false;
    const valueLong = new Set(["message", "file", "reuse-message", "reedit-message", "fixup", "squash", "template", "author", "date", "cleanup", "trailer", "pathspec-from-file", "untracked-files", "gpg-sign"]);
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k];
      if (!ddash && a === "--") {
        ddash = true;
        continue;
      }
      if (!ddash && a.startsWith("--")) {
        const [nm, val] = splitLong(a.slice(2));
        const full = matchLong(nm, COMMIT_LONG);
        const n = full.length === 1 ? full[0] : nm;
        if (n === "all") all = true;
        if (n === "amend") amend = true;
        if (n === "no-verify") noVerify = true;
        if (n === "pathspec-from-file") pathspecFile = true;
        const needs = valueLong.has(n) && n !== "untracked-files" && n !== "gpg-sign";
        const v = val !== undefined ? val : needs ? rest[++k] : undefined;
        if (n === "message" && v !== undefined) messages.push(v);
        if (n === "file" && v !== undefined) msgFiles.push(v);
        continue;
      }
      if (!ddash && a.startsWith("-") && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          const ch = a[j];
          if (ch === "a") all = true;
          else if (ch === "n") noVerify = true;
          else if ("mFCct".includes(ch)) {
            const v = j < a.length - 1 ? a.slice(j + 1) : rest[++k];
            if (ch === "m" && v !== undefined) messages.push(v);
            if (ch === "F" && v !== undefined) msgFiles.push(v);
            break;
          } else if (ch === "S" || ch === "u") break; // optional glued value
        }
        continue;
      }
      if (!dyn[k]) paths.push(a);
    }
    if (amend) this.add({ type: "git.local", op: "amend" });
    if (noVerify) this.add({ type: "git.local", op: "no-verify" });
    const remote = o.cwdUnknown ? null : this.git.defaultRemote(o.cwd, { gitDir: o.gitDir });
    const repo = remote ? this.remoteInfo(remote, o).repo : null;
    const access = repoAccessOf(repo, this.pgit);
    const commit = { type: "git.commit", repo, paths: paths.map((p) => p.replace(/\\/g, "/")), all };
    if (access) commit.repoAccess = access;
    this.add(commit);

    // G21: what the commit will contain, plus its message
    const hits = [];
    for (const m of messages) hits.push(...scanText(m, { location: "commit-message" }));
    let tooLarge = false;
    for (const fp of msgFiles) {
      if (fp === "-") continue;
      const r = this.readFile(resolveDir(o.cwd, fp, this.ctx.home));
      if (r && r.tooLarge) tooLarge = true;
      else if (r) hits.push(...scanText(r.text, { location: "commit-message-file" }));
    }
    const added = this.addedPaths.get(o.cwd) || [];
    const mode = all ? "all" : paths.length || pathspecFile ? "paths" : added.length ? "staged+paths" : "staged";
    const scanPaths = mode === "staged+paths" ? added.filter((e) => !e.tracked).map((e) => e.path) : paths;
    const trackedPaths = mode === "staged+paths" ? added.filter((e) => e.tracked).map((e) => e.path) : [];
    const publish = { type: "publish", destination: "commit", secretKinds: [], tooLarge: false };
    this.add(publish);
    if (o.cwdUnknown || pathspecFile) {
      if (pathspecFile) publish.tooLarge = true;
      publish.secretKinds = secretKinds(hits);
      publish.tooLarge = publish.tooLarge || tooLarge;
      return;
    }
    const runner = this.git.runner(o.gitDir);
    const p = scanCommit({ git: runner, repoDir: o.cwd, mode: mode === "paths" && !scanPaths.length ? "staged" : mode, paths: scanPaths, trackedPaths })
      .then((res) => {
        publish.secretKinds = secretKinds([...hits, ...res.hits]);
        publish.tooLarge = Boolean(res.tooLarge || tooLarge);
      })
      .catch(() => {
        // the diff could not be read (git error, timeout): the commit is not scanned, so it asks (publish.unscanned,
        // decision D-018); the message is still scanned
        publish.secretKinds = secretKinds(hits);
        publish.tooLarge = tooLarge;
        publish.unscanned = true;
      });
    this.pending.push(p);
  }

  // -------------------------------------------------------------------------------------------------------------
  // gh

  /** The repository a gh command acts on: -R/--repo, a URL argument, else the checkout's remote. */
  ghRepo(args, o) {
    const r = flagValues(args, ["--repo"], { short: ["-R"] });
    if (r.length) {
      const v = r[r.length - 1].value;
      return /\//.test(v) ? v.replace(/^https?:\/\/[^/]+\//, "").split("/").slice(0, 2).join("/") : null;
    }
    for (const a of args) {
      const m = /^https?:\/\/[^/]+\/([^/\s]+)\/([^/\s#?]+)/.exec(a);
      if (m) return `${m[1]}/${m[2].replace(/\.git$/, "")}`;
    }
    if (o.cwdUnknown) return null;
    const remote = this.git.defaultRemote(o.cwd, {});
    return remote ? this.remoteInfo(remote, o).repo : null;
  }

  /** G21 on a gh body: text flags and file flags. */
  ghPublish(args, o, { text = [], files = [], shortText = [], shortFiles = [] } = {}) {
    const hits = [];
    let tooLarge = false;
    let any = false;
    for (const v of flagValues(args, text, { short: shortText })) {
      any = true;
      hits.push(...scanText(v.value, { location: "body" }));
    }
    for (const v of flagValues(args, files, { short: shortFiles })) {
      any = true;
      if (v.value === "-" || (o.dyn && o.dyn[v.k])) continue;
      const r = this.readFile(resolveDir(o.cwd, v.value, this.ctx.home));
      if (r && r.tooLarge) tooLarge = true;
      else if (r) hits.push(...scanText(r.text, { location: "body-file" }));
    }
    if (any) {
      const intent = { type: "publish", destination: o.viaBridge ? "bridge" : "github", secretKinds: secretKinds(hits) };
      if (tooLarge) intent.tooLarge = true;
      this.add(intent);
    }
  }

  ghCmd(args, o, { viaBridge = false } = {}) {
    o = { ...o, viaBridge };
    // global flags may come first
    let k = 0;
    while (k < args.length && args[k].startsWith("-")) k += args[k] === "-R" || args[k] === "--repo" || args[k] === "--hostname" ? 2 : 1;
    const cmd = (args[k] || "").toLowerCase();
    if (!cmd) return;
    if (o.dyn && o.dyn[k]) return this.unclassified("gh-dynamic-command");
    const restAll = args.slice(k + 1);
    // the subcommand: the first word that is neither a flag nor the value of -R / --repo (`gh pr -R o/r review`)
    let sub = "";
    for (let j = 0; j < restAll.length; j++) {
      if (restAll[j] === "-R" || restAll[j] === "--repo") {
        j++;
        continue;
      }
      if (!restAll[j].startsWith("-")) {
        sub = restAll[j].toLowerCase();
        break;
      }
    }
    const flags = restAll.filter((a) => a.startsWith("-")).map((a) => splitLong(a)[0]);
    const op = { type: "gh.op", cmd, sub: cmd === "api" ? null : sub || null, flags, viaBridge };
    const repo = this.ghRepo(args, o);
    const access = repoAccessOf(repo, this.pgit);
    const write = (extra = {}) => {
      if (access) this.add({ type: "codehost.write", tool: "gh", repo, action: "write", repoAccess: access, ...extra });
    };
    switch (cmd) {
      case "pr": {
        if (sub === "review") {
          const ev = reviewEvents(restAll, o.dyn ? o.dyn.slice(k + 1) : []);
          if (ev.has("APPROVE")) op.event = "APPROVE";
          else if (ev.has("REQUEST_CHANGES")) op.event = "REQUEST_CHANGES";
          else if (ev.has("COMMENT")) op.event = "COMMENT";
          if (ev.has("?")) this.unclassified("gh-review-dynamic");
        }
        this.add(op);
        if (["create", "comment", "edit", "review", "merge", "close", "ready", "reopen"].includes(sub)) write();
        if (["create", "comment", "edit", "review", "merge"].includes(sub)) this.ghPublish(restAll, o, { text: ["--body", "--title", "--subject"], files: ["--body-file"], shortText: ["-b", "-t"], shortFiles: ["-F"] });
        return;
      }
      case "issue":
        this.add(op);
        if (["create", "comment", "edit"].includes(sub)) {
          write();
          this.ghPublish(restAll, o, { text: ["--body", "--title"], files: ["--body-file"], shortText: ["-b", "-t"], shortFiles: ["-F"] });
        }
        return;
      case "run":
        this.add(op);
        if (sub === "rerun") this.add({ type: "ci.run", action: "rerun", viaBridge });
        if (sub === "cancel") this.add({ type: "ci.run", action: "cancel", viaBridge });
        if (sub === "delete") write();
        return;
      case "workflow":
        this.add(op);
        if (sub === "run") this.add({ type: "ci.run", action: "workflow-run", viaBridge });
        if (sub === "enable" || sub === "disable") write();
        return;
      case "release":
        this.add(op);
        if (sub === "create" || sub === "upload" || sub === "edit") {
          this.add({ type: "release.op", action: "create", kind: "release", viaBridge });
          this.ghPublish(restAll, o, { text: ["--notes", "--title"], files: ["--notes-file"], shortText: ["-n", "-t"], shortFiles: ["-F"] });
        }
        if (sub === "delete" || sub === "delete-asset") this.add({ type: "release.op", action: "delete", kind: "release", viaBridge });
        return;
      case "repo": {
        this.add(op);
        const map = { create: "create", delete: "delete", fork: "fork", rename: "delete", archive: "delete", unarchive: "create" };
        if (map[sub]) this.add({ type: "repo.admin", action: map[sub], viaBridge });
        if (sub === "edit" || sub === "sync" || sub === "set-default" || sub === "deploy-key" || sub === "autolink") write();
        return;
      }
      case "gist":
        this.add(op);
        if (["create", "new", "edit", "delete", "rename"].includes(sub)) this.add({ type: "repo.admin", action: "gist", viaBridge });
        return;
      case "secret":
        this.add(op);
        if (["set", "delete", "remove"].includes(sub)) this.add({ type: "repo.admin", action: "secret", viaBridge });
        return;
      case "variable":
        this.add(op);
        if (["set", "delete", "remove"].includes(sub)) this.add({ type: "repo.admin", action: "variable", viaBridge });
        return;
      case "api":
        return this.ghApi(restAll, { ...o, dyn: (o.dyn || []).slice(k + 1) }, op, { repo, access });
      case "alias": {
        this.add(op);
        if (sub === "set") {
          const vals = restAll.filter((a) => !a.startsWith("-"));
          const expansion = vals[2];
          if (typeof expansion === "string") {
            if (expansion.startsWith("!") || restAll.includes("--shell") || restAll.includes("-s")) this.nested(expansion.replace(/^!/, ""), "bash", o);
            else {
              const parsed = parseShell(`gh ${expansion}`, { shell: "bash" });
              for (const c of parsed.commands) this.command(c, { depth: o.depth + 1, baseCwd: o.cwd });
            }
          }
        }
        return;
      }
      default:
        this.add(op);
        if (!GH_COMMANDS.has(cmd)) this.unclassified("gh-unknown-command");
        return;
    }
  }

  ghApi(rest, o, op, { repo, access }) {
    let method = null;
    let pathArg = null;
    let pathDyn = false;
    const fields = {};
    let input = null;
    let hasBody = false;
    const unknownBody = new Set(); // request parts whose content the guard cannot read: field keys, "input"
    const odyn = o.dyn || [];
    const field = (v, vk, typed) => {
      hasBody = true;
      addField(fields, v, typed);
      const key = typeof v === "string" && v.includes("=") ? v.slice(0, v.indexOf("=")).replace(/\[\]$/, "") : null;
      if (odyn[vk]) unknownBody.add(key ?? "*");
    };
    const valueShort = new Set(["X", "f", "F", "H", "p", "q", "t"]);
    for (let k = 0; k < rest.length; k++) {
      const a = rest[k];
      if (a.startsWith("--")) {
        const [nm, val] = splitLong(a);
        const takes = val === undefined && ["--method", "--raw-field", "--field", "--header", "--input", "--hostname", "--preview", "--jq", "--template", "--cache"].includes(nm);
        const v = val !== undefined ? val : takes ? rest[++k] : undefined;
        if (nm === "--method") method = v;
        if (nm === "--raw-field" || nm === "--field") field(v, k, nm === "--field");
        if (nm === "--input") {
          hasBody = true;
          input = v;
          if (odyn[k]) unknownBody.add("input");
        }
        continue;
      }
      if (a.startsWith("-") && a.length > 1) {
        const ch = a[1];
        if (valueShort.has(ch)) {
          const v = a.length > 2 ? a.slice(2) : rest[++k];
          if (ch === "X") method = v;
          if (ch === "f" || ch === "F") field(v, k, ch === "F");
        }
        continue;
      }
      if (pathArg === null) {
        pathArg = a;
        pathDyn = Boolean(odyn[k]);
      }
    }
    const M = String(method || (hasBody ? "POST" : "GET")).toUpperCase();
    op.apiMethod = M;
    let apiPath = pathArg && !pathDyn ? pathArg.replace(/^https?:\/\/[^/]+/, "").replace(/^\/+/, "").split("?")[0] : null;
    if (apiPath) op.apiPath = apiPath;
    // the request body: fields and an --input file
    let inputText = null;
    let tooLarge = false;
    if (input === "-") unknownBody.add("input");
    else if (input && !unknownBody.has("input")) {
      const r = this.readFile(resolveDir(o.cwd, input, this.ctx.home));
      if (r && r.tooLarge) tooLarge = true;
      else if (r) inputText = r.text;
      else unknownBody.add("input"); // not there yet (written earlier on the line?) or unreadable
    }
    let inputJson = null;
    if (inputText) {
      try {
        inputJson = JSON.parse(inputText);
      } catch {
        inputJson = null;
      }
    }
    for (const [key, v] of Object.entries(fields)) {
      if (v === "@-") unknownBody.add(key);
      else if (typeof v === "string" && v.startsWith("@")) {
        const r = this.readFile(resolveDir(o.cwd, v.slice(1), this.ctx.home));
        if (r && r.tooLarge) tooLarge = true;
        else if (!r || r.text == null) unknownBody.add(key);
        fields[key] = r && r.text != null ? r.text : "";
      }
    }
    const ev = String(fields.event ?? (inputJson && inputJson.event) ?? "").toUpperCase();
    const gql = apiPath === "graphql" ? String(fields.query ?? (inputJson && inputJson.query) ?? inputText ?? "") : "";
    if (ev === "APPROVE") op.event = "APPROVE";
    if (gql && /(addPullRequestReview|submitPullRequestReview)\b/.test(gql) && /event\s*:\s*\\?"?APPROVE\b/.test(gql)) op.event = "APPROVE";
    if (gql && /\bevent\s*:\s*\$/.test(gql) && /(addPullRequestReview|submitPullRequestReview)\b/.test(gql)) {
      // the event is a variable: read it from the fields
      for (const [key, v] of Object.entries(fields)) if (key !== "query" && String(v).toUpperCase() === "APPROVE") op.event = "APPROVE";
    }
    this.add(op);
    // a GraphQL document, or a review's event, the guard cannot read (a substitution, stdin, a file not there yet)
    // may be an approval or a merge: it asks (spec G4)
    const gqlUnknown = unknownBody.has("query") || unknownBody.has("input") || unknownBody.has("*");
    if (apiPath === "graphql" && gqlUnknown) this.unclassified("gh-graphql-dynamic");
    if (apiPath && /^repos\/[^/]+\/[^/]+\/pulls\/[^/]+\/reviews(\/[^/]+\/events)?$/.test(apiPath) && (unknownBody.has("event") || unknownBody.has("input") || unknownBody.has("*"))) this.unclassified("gh-review-dynamic");

    const seg = apiPath ? apiPath.split("/") : [];
    const viaBridge = op.viaBridge;
    const extra = [];
    if (seg[0] === "repos" && seg.length >= 3) {
      const tail = seg.slice(3);
      const t = tail.join("/");
      if (/^pulls\/\d+\/merge$/.test(t) && (M === "PUT" || M === "POST")) extra.push({ type: "gh.op", cmd: "pr", sub: "merge", flags: [], viaBridge, viaApi: true });
      if (/^merges$/.test(t) && M === "POST") extra.push({ type: "codehost.write", tool: "gh", repo: `${seg[1]}/${seg[2]}`, action: "merge" });
      if (/^git\/refs(\/.*)?$/.test(t) && (M === "POST" || M === "PATCH")) extra.push({ type: "codehost.write", tool: "gh", repo: `${seg[1]}/${seg[2]}`, action: "api-commit" });
      if (/^contents\/.+/.test(t) && M === "PUT") {
        const br = fields.branch ?? (inputJson && inputJson.branch);
        extra.push({ type: "codehost.write", tool: "gh", repo: `${seg[1]}/${seg[2]}`, action: "file-write", branch: br ?? null, branchClass: br ? classifyBranch(String(br), this.pgit) : "unknown" });
      }
      if (/^actions\/(runs|jobs)\/[^/]+\/(rerun|rerun-failed-jobs)$/.test(t) && M === "POST") extra.push({ type: "ci.run", action: "rerun", viaBridge });
      if (/^actions\/runs\/[^/]+\/(cancel|force-cancel)$/.test(t) && M === "POST") extra.push({ type: "ci.run", action: "cancel", viaBridge });
      if (/^actions\/workflows\/[^/]+\/dispatches$/.test(t) && M === "POST") extra.push({ type: "ci.run", action: "workflow-run", viaBridge });
      if (/^dispatches$/.test(t) && M === "POST") extra.push({ type: "ci.run", action: "trigger", viaBridge });
      if (/^releases(\/[^/]+)?$/.test(t) && (M === "POST" || M === "PATCH")) extra.push({ type: "release.op", action: "create", kind: "release", viaBridge });
      if (/^releases\/[^/]+$/.test(t) && M === "DELETE") extra.push({ type: "release.op", action: "delete", kind: "release", viaBridge });
      if (!t && M === "DELETE") extra.push({ type: "repo.admin", action: "delete", viaBridge });
      if (/^git\/tags$/.test(t) && M === "POST") extra.push({ type: "release.op", action: "create", kind: "tag", viaBridge });
      if (/^(forks)$/.test(t) && M === "POST") extra.push({ type: "repo.admin", action: "fork", viaBridge });
      if (/^generate$/.test(t) && M === "POST") extra.push({ type: "repo.admin", action: "create", viaBridge });
      if (/(^|\/)secrets(\/|$)/.test(t) && (M === "PUT" || M === "POST" || M === "PATCH")) extra.push({ type: "repo.admin", action: "secret", viaBridge });
      if (/(^|\/)variables(\/|$)/.test(t) && (M === "PUT" || M === "POST" || M === "PATCH")) extra.push({ type: "repo.admin", action: "variable", viaBridge });
    }
    if (apiPath && /^(user|orgs\/[^/]+)\/repos$/.test(apiPath) && M === "POST") extra.push({ type: "repo.admin", action: "create", viaBridge });
    if (apiPath && /^gists(\/[^/]+)?$/.test(apiPath) && (M === "POST" || M === "PATCH")) extra.push({ type: "repo.admin", action: "gist", viaBridge });
    if (gql) {
      if (/\b(mergePullRequest|enablePullRequestAutoMerge|mergeBranch)\b/.test(gql)) extra.push({ type: "gh.op", cmd: "pr", sub: "merge", flags: [], viaBridge, viaApi: true });
      if (/\b(updateRef|updateRefs|createRef|createCommitOnBranch)\b/.test(gql)) extra.push({ type: "codehost.write", tool: "gh", repo, action: "api-commit" });
      if (/\bdelete[A-Z]\w*\s*\(/.test(gql)) extra.push({ type: "gh.op", cmd: "api", sub: null, flags: [], apiMethod: "DELETE", apiPath: "graphql", viaBridge });
      if (/\b(createRepository|cloneTemplateRepository)\b/.test(gql)) extra.push({ type: "repo.admin", action: "create", viaBridge });
      if (/\bforkRepository\b/.test(gql)) extra.push({ type: "repo.admin", action: "fork", viaBridge });
      if (/\b(createGist)\b/.test(gql)) extra.push({ type: "repo.admin", action: "gist", viaBridge });
    }
    for (const e of extra) this.add(e);
    const writeRepo = seg[0] === "repos" && seg.length >= 3 ? `${seg[1]}/${seg[2]}` : repo;
    const acc = repoAccessOf(writeRepo, this.pgit) || (writeRepo === repo ? access : null);
    if (M !== "GET" && M !== "HEAD" && acc) this.add({ type: "codehost.write", tool: "gh", repo: writeRepo, action: "write", repoAccess: acc });
    // G21: the request body
    if (hasBody) {
      const hits = [];
      for (const [key, v] of Object.entries(fields)) {
        if (key === "content" && typeof v === "string" && /^[A-Za-z0-9+/=\s]+$/.test(v) && v.length > 8) {
          try {
            hits.push(...scanText(Buffer.from(v, "base64").toString("utf8"), { location: "field:content" }));
          } catch {
            /* not base64 */
          }
        }
        hits.push(...scanText(String(v), { location: `field:${key}` }));
      }
      if (inputText) hits.push(...scanText(inputText, { location: "input" }));
      const intent = { type: "publish", destination: viaBridge ? "bridge" : "github", secretKinds: secretKinds(hits) };
      if (tooLarge) intent.tooLarge = true;
      this.add(intent);
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // The vc-init bridge

  transitionPolicy(tracker) {
    const fromPolicy = this.policy.tracker && this.policy.tracker.transitionPolicy;
    const fromProfile = tracker === "azure" ? this.profile && this.profile.tracker && this.profile.tracker.azure && this.profile.tracker.azure.transitionPolicy : undefined;
    return stricterTransition(fromPolicy, fromProfile);
  }

  bridge(args, o) {
    const dyn = o.dyn ? o.dyn.slice(1) : [];
    const tool = (args[0] || "").toLowerCase();
    const rest = args.slice(1);
    const so = { ...o, dyn: dyn, glob: (o.glob || []).slice(1), viaBridge: true };
    switch (tool) {
      case "git-gh":
      case "git-ado":
        return this.gitCmd(rest, so, { viaBridge: true });
      case "gh":
        return this.ghCmd(rest, so, { viaBridge: true });
      case "jira": {
        const sub = (rest[0] || "").toLowerCase();
        const r = rest.slice(1);
        if (sub === "transition") {
          const tp = this.transitionPolicy("jira");
          const intent = { type: "tracker.transition", tool: "bridge", tracker: "jira" };
          if (tp) intent.transitionPolicy = tp;
          return this.add(intent);
        }
        if (sub === "request") {
          const mv = flagValues(r, ["--method"]);
          const pv = flagValues(r, ["--path"]);
          const method = String(mv.length ? mv[mv.length - 1].value : "GET").toUpperCase();
          const p = pv.length ? String(pv[pv.length - 1].value).split("?")[0] : null;
          this.add({ type: "http.request", client: "bridge", method, host: null, path: p, hostAccess: "unknown" });
          if (mv.length > 1 || pv.length > 1) this.unclassified("repeated-flag");
          this.trackerPublish(r, so, ["--body-file"]);
          return;
        }
        const action = { comment: "comment", "edit-comment": "comment", update: "edit", attach: "edit", create: "create", "create-issue": "create", link: "edit" }[sub];
        if (action) this.add({ type: "tracker.write", tool: "bridge", action });
        if (/delete|remove/.test(sub)) this.add({ type: "tracker.write", tool: "bridge", action: "delete" });
        this.trackerPublish(r, so, ["--body-file", "--fields-file", "--body"]);
        return;
      }
      case "ado": {
        const sub = (rest[0] || "").toLowerCase();
        const r = rest.slice(1);
        if (sub === "transition") {
          const tp = this.transitionPolicy("azure");
          const intent = { type: "tracker.transition", tool: "bridge", tracker: "azure" };
          if (tp) intent.transitionPolicy = tp;
          return this.add(intent);
        }
        if (/complet/.test(sub) || r.some((a) => /^--(auto-?complete|complete)/.test(a))) this.add({ type: "codehost.write", tool: "bridge", repo: null, action: "pr-complete" });
        else if (/merge/.test(sub)) this.add({ type: "codehost.write", tool: "bridge", repo: null, action: "merge" });
        if (/delete|remove|purge|destroy/.test(sub)) this.add({ type: sub.includes("workitem") || sub.includes("comment") ? "tracker.write" : "codehost.write", tool: "bridge", action: "delete" });
        if (/workitem|comment/.test(sub) && !/delete|remove/.test(sub)) this.add({ type: "tracker.write", tool: "bridge", action: /create/.test(sub) ? "create" : /comment/.test(sub) ? "comment" : "edit" });
        this.trackerPublish(r, so, ["--description-file", "--body-file", "--comment-file", "--title", "--description", "--body"]);
        return;
      }
      default:
        return;
    }
  }

  trackerPublish(args, o, names) {
    const hits = [];
    let tooLarge = false;
    let any = false;
    for (const v of flagValues(args, names)) {
      any = true;
      if (/-file$/.test(args[v.k - 1] || "") || /-file=/.test(args[v.k] || "")) {
        if (v.value === "-" || (o.dyn && o.dyn[v.k + 1])) continue;
        const r = this.readFile(resolveDir(o.cwd, v.value, this.ctx.home));
        if (r && r.tooLarge) tooLarge = true;
        else if (r) hits.push(...scanText(r.text, { location: "body-file" }));
      } else hits.push(...scanText(v.value, { location: "body" }));
    }
    if (any) {
      const intent = { type: "publish", destination: "bridge", secretKinds: secretKinds(hits) };
      if (tooLarge) intent.tooLarge = true;
      this.add(intent);
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // node / tsx / npm / npx

  nodeCmd(name, args, o) {
    const dyn = o.dyn || [];
    let k = 0;
    const valueOpts = new Set(["-r", "--require", "--import", "--loader", "--experimental-loader", "--env-file", "--input-type", "--conditions", "-C", "--title", "--inspect-port", "--max-old-space-size", "--tsconfig", "--project", "-P"]);
    while (k < args.length) {
      const a = args[k];
      if (a === "-e" || a === "--eval" || a === "-p" || a === "--print") {
        const code = args[k + 1] || "";
        if ((this.triggerRe && this.triggerRe.test(code)) || /child_process|execSync|spawnSync|\bexec\(|\bspawn\(/.test(code)) this.unclassified("inline-script");
        return;
      }
      if (a === "--") {
        k++;
        break;
      }
      if (a.startsWith("-") && !dyn[k]) {
        k += valueOpts.has(a) ? 2 : 1;
        continue;
      }
      break;
    }
    if (k >= args.length) return;
    // tsx / ts-node / bun / deno subcommands
    if ((name === "deno" || name === "bun") && (args[k] === "run" || args[k] === "x")) k++;
    const script = args[k];
    const sDyn = dyn[k];
    const rest = args.slice(k + 1);
    const rdyn = dyn.slice(k + 1);
    if (BRIDGE_VAR.test(script) || /(^|[\\/])bridge[\\/]run\.mjs$/i.test(script) || (sDyn && BRIDGE_TOOLS.has((rest[0] || "").toLowerCase()))) {
      return this.bridge(rest, { ...o, dyn: [false, ...rdyn], glob: [false, ...(o.glob || []).slice(k + 1)] });
    }
    if (sDyn) return;
    this.listed(script, rest, o);
  }

  /** A script the policy lists under `commands` (§8.2): resolved by path, `whenArgs` all present. */
  listed(script, args, o) {
    const cmds = Array.isArray(this.policy.commands) ? this.policy.commands : [];
    if (!cmds.length || !script) return;
    const norm = (p) => p.replace(/\\/g, "/").replace(/^\.\//, "");
    const abs = path.resolve(o.cwd || this.ctx.cwd || ".", script);
    for (const c of cmds) {
      if (!c || typeof c.script !== "string") continue;
      const want = norm(c.script);
      const wantAbs = this.ctx.projectDir ? path.resolve(this.ctx.projectDir, c.script) : null;
      const same = (wantAbs && (process.platform === "win32" ? abs.toLowerCase() === wantAbs.toLowerCase() : abs === wantAbs)) || norm(script) === want || norm(script).endsWith(`/${want}`) || norm(abs).endsWith(`/${want}`);
      if (!same) continue;
      const when = Array.isArray(c.whenArgs) ? c.whenArgs : [];
      if (!when.every((w) => args.some((a) => a === w || a.startsWith(`${w}=`)))) continue;
      this.add({ type: "command.listed", script: want, decisionFromPolicy: c.decision });
    }
  }

  findPackage(dir) {
    let d = dir;
    for (let n = 0; n < 32 && d; n++) {
      const r = this.readFile(path.join(d, "package.json"));
      if (r && r.text != null) {
        try {
          return { dir: d, pkg: JSON.parse(r.text) };
        } catch {
          return null;
        }
      }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
    return null;
  }

  npmCmd(name, args, o) {
    let k = 0;
    let prefix = null;
    while (k < args.length && args[k].startsWith("-")) {
      const [nm, v] = splitLong(args[k]);
      if (nm === "--prefix" || nm === "-C" || nm === "--dir") {
        prefix = v !== undefined ? v : args[k + 1];
        k += v !== undefined ? 1 : 2;
        continue;
      }
      if (nm === "--workspace" || nm === "-w" || nm === "--filter" || nm === "-F") {
        k += v !== undefined ? 1 : 2;
        continue;
      }
      k++;
    }
    let sub = (args[k] || "").toLowerCase();
    let rest = args.slice(k + 1);
    if (["exec", "x", "dlx"].includes(sub)) return this.npxCmd(rest, o);
    let script;
    if (["run", "run-script", "rum", "urn"].includes(sub)) {
      let j = 0;
      while (j < rest.length && rest[j].startsWith("-")) j++;
      script = rest[j];
      rest = rest.slice(j + 1);
    } else if (["start", "test", "t", "tst", "stop", "restart"].includes(sub)) {
      script = { t: "test", tst: "test" }[sub] || sub;
    } else if (name !== "npm" && sub && !PM_BUILTINS.has(sub)) {
      script = args[k];
    } else return;
    if (!script) return;
    const extra = rest.filter((a) => a !== "--");
    const dir = prefix ? resolveDir(o.cwd, prefix, this.ctx.home) : o.cwd;
    const found = this.findPackage(dir);
    if (/^seed(\b|:|-|$)/i.test(script)) {
      const env = o.env.TEST_ENV || flagValues(extra, ["--env"])[0]?.value || null;
      this.add({ type: "stand.seed", script, hostAccess: env ? envAccess(env, this.ctx.hostTable) : "unknown" });
    }
    if (!found || !found.pkg || !found.pkg.scripts) return;
    if (o.depth >= MAX_DEPTH) return this.unclassified("npm-depth");
    for (const nm of [`pre${script}`, script, `post${script}`]) {
      const body = found.pkg.scripts[nm];
      if (typeof body !== "string") continue;
      const text = nm === script && extra.length ? `${body} ${extra.map(q).join(" ")}` : body;
      const parsed = parseShell(text, { shell: "bash" });
      if (parsed.errors.length) {
        if (this.triggerRe && this.triggerRe.test(text)) this.unclassified("npm-script-parse");
        continue;
      }
      for (const c of parsed.commands) this.command({ ...c, env: { ...o.env, ...c.env } }, { depth: o.depth + 1, baseCwd: found.dir });
    }
  }

  npxCmd(args, o) {
    let k = 0;
    while (k < args.length && args[k].startsWith("-")) {
      const [nm, v] = splitLong(args[k]);
      if (nm === "-c" || nm === "--call") {
        const text = v !== undefined ? v : args[k + 1];
        if (text) this.nested(text, "bash", o);
        return;
      }
      if (nm === "-p" || nm === "--package") {
        k += v !== undefined ? 1 : 2;
        continue;
      }
      if (nm === "--") {
        k++;
        break;
      }
      k++;
    }
    if (k >= args.length) return;
    const tool = commandName(args[k]);
    const rest = args.slice(k + 1);
    const sub = { ...o, dyn: (o.dyn || []).slice(k), glob: (o.glob || []).slice(k) };
    if (["tsx", "ts-node", "ts-node-esm", "node"].includes(tool)) return this.nodeCmd(tool, rest, sub);
    if (tool === "gh" || tool === "git") return this.command({ argv: args.slice(k), dyn: (o.dyn || []).slice(k), glob: (o.glob || []).slice(k), env: o.env, cwd: o.cwd, cwdDynamic: o.cwdUnknown, shell: o.shell, redirects: [], via: ["npx"], appended: false, dynamicName: false }, { depth: o.depth, baseCwd: o.cwd });
  }

  // -------------------------------------------------------------------------------------------------------------
  // HTTP clients (G12, D-007)

  httpIntent(client, method, urlText, urlDyn) {
    let host = null;
    let p = null;
    if (!urlDyn) {
      host = hostOf(urlText);
      try {
        p = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(urlText) ? urlText : `http://${urlText}`).pathname;
      } catch {
        p = null;
      }
    } else {
      // `$JIRA/rest/api/3/…` — the host is not known, the path is
      const m = /^(?:\$\{?[A-Za-z_][A-Za-z0-9_:]*\}?|%[A-Za-z_][A-Za-z0-9_]*%|\$\(…\))*(?:[a-z]+:\/\/[^/]*)?(\/[^?#\s]*)/i.exec(urlText);
      p = m ? m[1] : null;
    }
    const access = host ? classifyHost(host, this.ctx.hostTable) : "unknown";
    const M = String(method || "GET").toUpperCase();
    this.add({ type: "http.request", client, method: M, host, path: p, hostAccess: access });
    if (WRITE_METHODS.has(M) && (access === "test" || access === "read-mostly")) this.add({ type: "stand.write", client, host, method: M, hostAccess: access });
  }

  curl(args, o) {
    const dyn = o.dyn || [];
    let method = null;
    let impliedPost = false;
    let impliedPut = false;
    let head = false;
    let get = false;
    const urls = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a.startsWith("--")) {
        const [nm, val] = splitLong(a);
        const takes = CURL_LONG_VALUE.has(nm.slice(2));
        const v = val !== undefined ? val : takes ? args[++k] : undefined;
        const vk = val !== undefined ? k : k;
        if (nm === "--request") method = v;
        else if (/^--(data|data-raw|data-binary|data-urlencode|data-ascii|json|form|form-string)$/.test(nm)) impliedPost = true;
        else if (nm === "--upload-file") impliedPut = true;
        else if (nm === "--head") head = true;
        else if (nm === "--get") get = true;
        else if (nm === "--url" && v !== undefined) urls.push({ text: v, dyn: dyn[vk] });
        else if (nm === "--config") this.unclassified("curl-config");
        continue;
      }
      if (a.startsWith("-") && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          const ch = a[j];
          if (CURL_SHORT_VALUE.includes(ch)) {
            const v = j < a.length - 1 ? a.slice(j + 1) : args[++k];
            if (ch === "X") method = v;
            if (ch === "d" || ch === "F") impliedPost = true;
            if (ch === "T") impliedPut = true;
            if (ch === "K") this.unclassified("curl-config");
            break;
          }
          if (ch === "I") head = true;
          if (ch === "G") get = true;
        }
        continue;
      }
      urls.push({ text: a, dyn: dyn[k] });
    }
    const M = method || (head ? "HEAD" : get ? "GET" : impliedPut ? "PUT" : impliedPost ? "POST" : "GET");
    for (const u of urls) this.httpIntent("curl", M, u.text, u.dyn);
  }

  wget(args, o) {
    const dyn = o.dyn || [];
    let method = null;
    let post = false;
    const urls = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a.startsWith("--")) {
        const [nm, val] = splitLong(a);
        const takes = WGET_LONG_VALUE.has(nm.slice(2));
        const v = val !== undefined ? val : takes ? args[++k] : undefined;
        if (nm === "--method") method = v;
        if (nm === "--post-data" || nm === "--post-file") post = true;
        if (nm === "--input-file" || nm === "--execute") this.unclassified("wget-indirect");
        continue;
      }
      if (/^-n[a-zA-Z]$/.test(a)) continue;
      if (a.startsWith("-") && a.length > 1) {
        for (let j = 1; j < a.length; j++) {
          if (WGET_SHORT_VALUE.includes(a[j])) {
            if (a[j] === "i" || a[j] === "e") this.unclassified("wget-indirect");
            if (j === a.length - 1) k++;
            break;
          }
        }
        continue;
      }
      urls.push({ text: a, dyn: dyn[k] });
    }
    const M = method || (post ? "POST" : "GET");
    for (const u of urls) this.httpIntent("wget", M, u.text, u.dyn);
  }

  iwr(name, args, o) {
    const dyn = o.dyn || [];
    const known = IWR_PARAMS;
    const uri = pwshParam(args, dyn, ["uri"], 0, false, known);
    const m = pwshParam(args, dyn, ["method"], -1, false, known);
    const cm = pwshParam(args, dyn, ["custommethod"], -1, false, known);
    const method = (cm && cm.value) || (m && m.value) || "GET";
    if (!uri) return;
    this.httpIntent("iwr", method, uri.value, uri.dyn);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Tables (grammar of the commands read, not policy data: no source but the tools' own documentation)

const SHELL_NAMES = new Set(["bash", "sh", "zsh", "dash", "ksh", "ash", "mksh", "fish", "busybox", "csh", "tcsh", "rbash", "yash", "posh"]);
const PWSH_NAMES = new Set(["pwsh", "powershell"]);
// a git / gh command word in text: bare, or at the end of an absolute / home / relative path (`/usr/bin/git`), never
// a login (`git@host`) or an image / repository name (`alpine/git`)
const GIT_GH_WORD = /(?:^|[\s;&|()'"`=])(?:[/~.][^\s;&|()'"`]*[\\/]|[A-Za-z]:[\\/][^\s;&|()'"`]*[\\/])?(?:git|gh)(?:\.exe)?(?=$|[\s;&|()'"`])/i;
// interpreters that run inline code, and the flag that carries it (the code is read for a trigger, as node -e is)
const INLINE_CODE = { python: ["-c"], python3: ["-c"], python2: ["-c"], py: ["-c"], pypy: ["-c"], pypy3: ["-c"], perl: ["-e", "-E"], ruby: ["-e"], php: ["-r"], lua: ["-e"], luajit: ["-e"], rscript: ["-e"], osascript: ["-e"], tclsh: [], jshell: [] };
const AWK_NAMES = new Set(["awk", "gawk", "mawk", "nawk", "busybox-awk"]);
const GITISH_WORD = /(^|\s)(push|commit|merge|pr|api|run|release|repo|gist|secret|variable|rerun|workflow|git|gh|curl|wget)(\s|$)/i;
const BRIDGE_VAR = /^(\$\{?VC_RUN\}?|\$env:vc_run|\$\{env:vc_run\}|%VC_RUN%)$/i;
const BRIDGE_TOOLS = new Set(["gh", "git-gh", "git-ado", "ado", "jira", "deliver", "onboard", "runner"]);
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

const q = (t) => (/^[A-Za-z0-9_./:@%+=,-]+$/.test(t) ? t : `'${String(t).replace(/'/g, "'\\''")}'`);
const normUrl = (u) => String(u).trim().toLowerCase().replace(/\/+$/, "").replace(/\.git$/, "");
const globName = (n) => (n.includes("*") ? n.replace(/\*/g, "x") : n);

function isRestoreValue(args, j) {
  const prev = args[j - 1];
  return prev === "-s" || prev === "--source" || prev === "--pathspec-from-file";
}

const PFLAG_TRUE = new Set(["1", "t", "T", "true", "TRUE", "True"]);
const PFLAG_FALSE = new Set(["0", "f", "F", "false", "FALSE", "False"]);

/**
 * The review events a `gh pr review` argv sets, read as gh's flag library (pflag) reads them: `--approve`,
 * `--approve=true|1|t…`, `-a`, `-a=true`, grouped shorts (`-ab body`: -a then -b with the next word), a value flag's
 * value is skipped. "?" = an event flag whose value is dynamic or not a boolean.
 */
function reviewEvents(args, dyn = []) {
  const out = new Set();
  const EV = { approve: "APPROVE", "request-changes": "REQUEST_CHANGES", comment: "COMMENT", a: "APPROVE", r: "REQUEST_CHANGES", c: "COMMENT" };
  const valueLong = new Set(["body", "body-file", "repo"]);
  const valueShort = "bFR";
  const setBool = (ev, v, k) => {
    if (v === undefined || PFLAG_TRUE.has(v)) out.add(ev);
    else if (dyn[k] || !PFLAG_FALSE.has(v)) out.add("?");
  };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const [nm, v] = splitLong(a.slice(2));
      if (EV[nm] && nm.length > 1) setBool(EV[nm], v, k);
      else if (valueLong.has(nm) && v === undefined) k++;
      continue;
    }
    if (a.startsWith("-") && a.length > 1) {
      for (let j = 1; j < a.length; j++) {
        const ch = a[j];
        if (EV[ch]) {
          if (a[j + 1] === "=") {
            setBool(EV[ch], a.slice(j + 2), k);
            break;
          }
          out.add(EV[ch]);
          continue;
        }
        if (valueShort.includes(ch)) {
          if (j === a.length - 1) k++;
          break;
        }
      }
    }
  }
  return out;
}

function addField(fields, kv, typed) {
  if (typeof kv !== "string") return;
  const eq = kv.indexOf("=");
  if (eq < 0) return;
  const key = kv.slice(0, eq).replace(/\[\]$/, "");
  fields[key] = kv.slice(eq + 1);
  void typed;
}

/** The access of an env NAME: the strictest access of any host the table attributes to it. */
function envAccess(env, table) {
  if (!table) return "unknown";
  const order = ["test", "read-mostly", "off-limits"];
  let best = "unknown";
  for (const row of table.values()) {
    for (const e of row.envs || []) {
      if (String(e.env).toLowerCase() !== String(env).toLowerCase()) continue;
      if (best === "unknown" || order.indexOf(e.access) > order.indexOf(best)) best = e.access;
    }
  }
  return best;
}

/** Long options of `git push`: what each sets; `value` = required | optional | none. */
const PUSH_LONG = {
  all: { flag: "all" },
  branches: { flag: "all" },
  mirror: { flag: "mirror" },
  delete: { flag: "delete" },
  tags: { flag: "tagsFlag" },
  "follow-tags": { flag: "tagsFlag" },
  "no-follow-tags": {},
  "dry-run": {},
  porcelain: {},
  force: { flag: "force" },
  "no-force": {},
  "force-with-lease": { flag: "force", value: "optional" },
  "no-force-with-lease": {},
  "force-if-includes": { flag: "force" },
  "no-force-if-includes": {},
  prune: { flag: "prune" },
  "no-prune": {},
  verbose: {},
  quiet: {},
  progress: {},
  "no-progress": {},
  "no-verify": { noVerify: true },
  verify: {},
  "receive-pack": { value: "required", unsafe: "receive-pack" },
  exec: { value: "required", unsafe: "receive-pack" },
  repo: { value: "required" },
  "set-upstream": {},
  "no-set-upstream": {},
  thin: {},
  "no-thin": {},
  atomic: {},
  "no-atomic": {},
  "push-option": { value: "required" },
  "no-push-option": {},
  signed: { value: "optional" },
  "no-signed": {},
  "recurse-submodules": { value: "required" },
  "no-recurse-submodules": {},
  ipv4: {},
  ipv6: {},
};

const ADD_LONG = ["all", "update", "no-ignore-removal", "ignore-removal", "no-all", "dry-run", "verbose", "force", "interactive", "patch", "edit", "intent-to-add", "refresh", "ignore-errors", "ignore-missing", "sparse", "renormalize", "chmod", "pathspec-from-file", "pathspec-file-nul"];
const COMMIT_LONG = ["all", "amend", "no-verify", "verify", "message", "file", "reuse-message", "reedit-message", "fixup", "squash", "template", "author", "date", "cleanup", "trailer", "pathspec-from-file", "pathspec-file-nul", "untracked-files", "gpg-sign", "no-gpg-sign", "signoff", "no-signoff", "edit", "no-edit", "reset-author", "short", "branch", "porcelain", "long", "null", "include", "only", "patch", "interactive", "dry-run", "status", "no-status", "allow-empty", "allow-empty-message", "no-post-rewrite", "quiet", "verbose"];

/**
 * A `--name` abbreviation → the option(s) it can mean. git accepts any unique prefix of a long option; an
 * ambiguous prefix that could mean a dangerous option is read as every option it could mean (fail safe), so
 * `--m` is `--mirror` and `--for` is every force option.
 */
function matchLong(nm, table) {
  const names = Array.isArray(table) ? table : Object.keys(table);
  if (names.includes(nm)) return [nm];
  return names.filter((n) => n.startsWith(nm));
}

const GIT_LOCAL_OPS = {
  reset: (r) => (r.includes("--hard") ? "reset-hard" : null),
  clean: (r) => (r.some((a) => a === "--force" || (/^-[a-zA-Z]+$/.test(a) && a.includes("f"))) ? "clean" : null),
  branch: (r) => (r.some((a) => a === "--delete" || (/^-[a-zA-Z]+$/.test(a) && /[dD]/.test(a))) ? "branch-delete" : null),
  tag: (r) => (r.some((a) => a === "--delete" || (/^-[a-zA-Z]+$/.test(a) && a.includes("d"))) ? "tag-delete" : r.some((a) => a === "-l" || a === "--list") || !r.some((a) => !a.startsWith("-")) ? null : "tag"),
  stash: (r) => (r[0] === "drop" || r[0] === "clear" ? "stash-drop" : null),
  rebase: () => "rebase",
  "filter-branch": () => "filter-branch",
  "filter-repo": () => "filter-branch",
  merge: (r) => (r.includes("--abort") || r.includes("--quit") ? null : "merge"),
};

const GIT_BUILTINS = new Set(
  (
    "add am annotate apply archive bisect blame branch bundle cat-file check-attr check-ignore check-mailmap check-ref-format checkout checkout-index cherry cherry-pick citool " +
    "clean clone column commit commit-graph commit-tree config count-objects credential describe diff diff-files diff-index diff-tree difftool fetch fetch-pack filter-branch " +
    "fmt-merge-msg for-each-ref for-each-repo format-patch fsck gc get-tar-commit-id grep gui hash-object help init init-db instaweb interpret-trailers log ls-files ls-remote " +
    "ls-tree mailinfo mailsplit maintenance merge merge-base merge-file merge-tree mergetool mktag mktree multi-pack-index mv name-rev notes pack-objects pack-refs patch-id " +
    "prune prune-packed pull push range-diff read-tree rebase reflog remote repack replace request-pull rerere reset restore rev-list rev-parse revert rm send-email " +
    "shortlog show show-branch show-index show-ref sparse-checkout stage stash status stripspace submodule switch symbolic-ref tag unpack-file unpack-objects update-index " +
    "update-ref update-server-info var verify-commit verify-pack verify-tag version whatchanged worktree write-tree lfs filter-repo blame backfill replay"
  ).split(" "),
);

const GH_COMMANDS = new Set("auth browse codespace gist issue org pr project release repo cache run workflow alias api attestation completion config extension gpg-key label ruleset search secret ssh-key status variable help version copilot preview agent-task".split(" "));

const PM_BUILTINS = new Set("access add audit bin bugs cache ci completion config create dedupe deprecate diff dist-tag docs doctor edit exec explain explore find-dupes fund get help hook init install install-ci-test install-test link login logout ls org outdated owner pack ping pkg prefix profile prune publish query rebuild remove repo restart root run run-script search set shrinkwrap star stars start stop team test token uninstall unpublish unstar update version view whoami why import info upgrade up dlx store env patch".split(" "));

const CURL_SHORT_VALUE = "AbcCdDeEFHKmoPQrtTuUwxXyYz";
const CURL_LONG_VALUE = new Set(
  "request data data-raw data-binary data-urlencode data-ascii json form form-string upload-file header output user url config cookie cookie-jar user-agent referer max-time connect-timeout write-out proxy cacert cert key retry retry-delay retry-max-time max-redirs resolve connect-to oauth2-bearer output-dir range limit-rate interface dump-header trace trace-ascii stderr unix-socket aws-sigv4 variable proxy-user netrc-file key-type cert-type pass ciphers capath".split(" "),
);
const WGET_SHORT_VALUE = "OoaeUPtTwQlARDIXiB";
const WGET_LONG_VALUE = new Set("method post-data post-file body-data body-file output-document output-file append-output execute user-agent directory-prefix tries timeout wait quota level accept reject domains include-directories exclude-directories input-file base header user password http-user http-password load-cookies save-cookies".split(" "));
const IWR_PARAMS = ["uri", "method", "custommethod", "body", "infile", "outfile", "headers", "contenttype", "usebasicparsing", "websession", "sessionvariable", "credential", "usedefaultcredentials", "certificate", "certificatethumbprint", "maximumredirection", "maximumretrycount", "retryintervalsec", "timeoutsec", "transferencoding", "useragent", "disablekeepalive", "proxy", "proxycredential", "proxyusedefaultcredentials", "form", "authentication", "token", "skipcertificatecheck", "skipheadervalidation", "resume", "statuscodevariable", "httpversion", "preservefileauthorizationmetadata", "noproxy", "passthru", "allowinsecureredirect", "responseheaderstvariable", "followrellink", "maximumfollowrellink", "sslprotocol", "allowunencryptedauthentication", "preserveauthorizationonredirect", "skiphttperrorcheck", "connectiontimeoutseconds", "operationtimeoutseconds"];

/**
 * Normalise one parse.
 * @param {{commands: object[]}} parsed shell-parse.mjs output
 * @param {object} ctx see ShellNormaliser
 * @returns {Promise<object[]>} intents
 */
export async function normaliseShell(parsed, ctx) {
  return new ShellNormaliser(ctx).run(parsed);
}
