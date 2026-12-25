// The decisions of the vc-buddy guard (spec §6): deny what operator mode must never do, then allow the
// flow's own commands so the operator never meets a permission prompt; anything else gets no decision
// and goes through the normal permission flow. Pure: the disk, the platform, the plugin root and the
// current branch all come in through `gitBranch` and `host` (see guard.mjs).
// The env-file rule closes direct reads and named paths; the content of a tracked env file (reached through
// `git grep`, `git log -p`, `git show <rev>` or the API) is outside what a name-based guard can protect.
import { posix } from "node:path";
import { isFlowBranch, isFlowWorktree, isInWorktree, isProtected } from "../lib/state.mjs";
import { DOTNET, GH, GH_API, GIT, GIT_MODES, parseOptions, V, YARN_BLOCKED, YARN_INSTALL } from "./allow-table.mjs";
import { scan } from "./shell-split.mjs";

const REASON = {
  push: (ref) => `vc-buddy: pushing to ${ref} is not allowed; push the task branch and open a PR`,
  force: "vc-buddy: force push only with --force-with-lease to a branch this flow created",
  delete: "vc-buddy: only branches this flow created may be deleted",
  destructive: "vc-buddy: destructive git only inside the task's own worktree",
  outside: (what) => `vc-buddy: ${what} is outside what operator mode may do`,
  secret: "vc-buddy: the text contains what looks like a secret; remove it",
  workflows: "vc-buddy: CI workflows are outside operator mode",
  env: "vc-buddy: environment files other than .env.local and .env.example stay closed",
  envGlob: "vc-buddy: environment files other than .env.local and .env.example stay closed; search the directory with a plain glob instead",
  plugin: "vc-buddy: the plugin's own files and its state are outside what operator mode may change",
  braces: "vc-buddy: shell brace expansion is outside what the guard reads; write the words out",
  beforeYes: "vc-buddy: the code review starts after the operator's yes to the result. Show it and ask the closing question (review.md, \"Before it starts\"), then, in the task's worktree, `state.mjs shown`. Nothing to see in this change: run it at once",
  beforeReview: "vc-buddy: this code has not been through the self-review, so it stays a Draft. Finish the review (review.md), or, after a small fix since then, read its diff yourself; then, in the task's worktree, `state.mjs reviewed`",
  readyWhere: "vc-buddy: run it from the task's worktree, `cd <worktree> && gh pr ready <number>`, so that the review of its code can be checked",
  questions: "vc-buddy: one question at a time (asking.md, \"How to ask\"). Ask the one everything else depends on, wait for the answer, then the next",
  allow: "vc-buddy: part of the operator flow",
};
const deny = (reason) => ({ decision: "deny", reason });
// A rule's answer when it denies nothing but the command must not be auto-allowed either.
const HOLD = Symbol("no allow");

// A value after `token:` counts unless it is a CSS custom property, a `var(…)` or a plain lower-case word:
// design-token prose ("token: `--vc-badge-size`", "token: primary") is not a secret. After `password` or
// `secret` any value counts.
const KEYED = /(password|passwd|secret|token)\s*[:=]\s*[`"']?([^\s`"']{6,})/gi;
const keyedSecret = {
  test: (text) => [...text.matchAll(KEYED)].some(([, key, raw]) => {
    const value = raw.replace(/[.,;:)]+$/, "");
    return value.length >= 6 && (!/^token$/i.test(key) || (!/^(--|var\()/i.test(value) && !/^[a-z]+(-[a-z]+)*$/.test(value)));
  }),
};
const SECRETS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_\w{20,}/,
  /xox[abp]-/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  keyedSecret,
];
const DANGEROUS_KEY = /^(alias\..+|remote\..+\.push|push\.default|core\.pager|core\.sshcommand|core\.hookspath)$/i;
const READERS = new Set(["cat", "type", "head", "tail", "less", "more", "get-content"]);
// Shell words that may stand before the command itself; a rule looks past them, the allow list does not.
const PREFIXES = new Set(["{", "}", "!", "if", "then", "else", "elif", "do", "while", "until", "time", "command", "exec", "nohup", "builtin", "env"]);
const CURRENT = Symbol("current branch");

// --- paths: `\` → `/`, absolute when POSIX-rooted or drive-rooted, joined without touching the disk ---

const slash = (p) => String(p).replace(/\\/g, "/");
const isAbsolute = (p) => /^(\/|[A-Za-z]:\/)/.test(p);
function join(base, p) {
  const rel = slash(p);
  if (isAbsolute(rel)) return posix.normalize(rel);
  if (base === null) return null;
  return posix.normalize(`${base}/${rel}`);
}

const fold = (p, host) => (host.platform === "win32" || host.platform === "darwin" ? p.toLowerCase() : p);
function within(path, root, host) {
  const [p, r] = [fold(slash(path), host), fold(slash(root), host).replace(/\/+$/, "")];
  return p === r || p.startsWith(`${r}/`);
}
// The real path of `path` through its deepest existing ancestor, so a link part-way down still counts.
function realOf(path, host) {
  let tail = "";
  for (let head = path; ; head = posix.dirname(head)) {
    const real = host.realpath(head);
    if (real !== null) return posix.join(slash(real), tail);
    if (posix.dirname(head) === head) return null;
    tail = posix.join(posix.basename(head), tail);
  }
}
// The plugin's clone of vc-deploy-dev, by its path as written or the real path it leads to. Git Bash on Windows
// writes C:\x as /c/x, which Node cannot resolve.
function inDeployClone(dir, ctx) {
  if (dir === null || !ctx.host.stateDir) return false;
  const path = ctx.host.platform === "win32" ? dir.replace(/^\/([A-Za-z])(?=\/|$)/, "$1:") : dir;
  const root = posix.join(slash(ctx.host.stateDir), "deploy");
  const [real, realRoot] = [realOf(path, ctx.host), realOf(root, ctx.host)];
  return within(path, root, ctx.host) || (real !== null && realRoot !== null && within(real, realRoot, ctx.host));
}
// A path inside the checkout of `dir`, both as written and as the real path it leads to.
function inRepo(path, dir, ctx) {
  if (path === null || dir === null) return false;
  const repo = ctx.host.repoRoot(dir);
  if (!repo || !within(path, repo.top, ctx.host)) return false;
  const [real, realTop] = [realOf(path, ctx.host), realOf(repo.top, ctx.host)];
  return real !== null && realTop !== null && within(real, realTop, ctx.host);
}

// Inside a worktree of the flow by real paths on both sides: a link inside a worktree that leads to another
// checkout is not the worktree.
function inWorktree(cwd, ctx) {
  if (cwd === null) return false;
  const real = realOf(cwd, ctx.host);
  if (real === null) return false;
  const roots = ctx.state.worktrees.filter(isFlowWorktree).map((w) => realOf(slash(w), ctx.host)).filter(Boolean);
  return isInWorktree(real, { worktrees: roots }, ctx.host.platform);
}

const isWorkflowPath = (p) => /(^|\/)\.github\/workflows\//i.test(posix.normalize(slash(p)));
// A pathspec that writes workflow files: one under .github/workflows/, the folder itself, or .github.
const isWorkflowTarget = (p) => isWorkflowPath(p) || /(^|\/)\.github(\/workflows)?\/?$/i.test(posix.normalize(slash(p)));
function isClosedEnvFile(p) {
  const base = slash(p).split("/").pop();
  return /^\.env(\..+)?$/i.test(base) && !/^\.env\.(local|example)$/i.test(base);
}
// The path in a git word: `HEAD:.env` → `.env`, pathspec magic `:(top).env` / `:/.env` → `.env`.
function pathOf(token) {
  if (token.startsWith(":(")) return token.slice(token.indexOf(")") + 1);
  if (token.startsWith(":")) return token.replace(/^:[/!^]*/, "");
  return token.includes(":") ? token.slice(token.indexOf(":") + 1) : token;
}
// A git word naming a closed env file: a path, `rev:path`, pathspec magic, or a glob that can match one
// (the shell expands `.en?`, git expands a quoted `'.e*'`).
const GLOB = /[*?[{]/;
const namesClosedEnv = (token) =>
  isClosedEnvFile(token) || isClosedEnvFile(pathOf(token)) || (GLOB.test(pathOf(token)) && globReachesEnv(pathOf(token)));

// The words of `{a,b}` groups in a glob (`{**/,}.env` → `**/.env`, `.env`). Null past a few braces or words,
// which the caller takes as reaching an env file.
function expandBraces(glob) {
  if (glob.split("{").length > 5) return null;
  const out = [];
  const todo = [glob];
  while (todo.length) {
    const one = todo.pop();
    const open = one.indexOf("{");
    const commas = [];
    let depth = 0;
    let close = -1;
    for (let i = open; open >= 0 && i < one.length && close < 0; i++) {
      if (one[i] === "{") depth++;
      else if (one[i] === "}" && --depth === 0) close = i;
      else if (one[i] === "," && depth === 1) commas.push(i);
    }
    const cuts = [open, ...commas, close];
    if (close < 0) out.push(one);
    else for (let c = 0; c < cuts.length - 1; c++) todo.push(one.slice(0, open) + one.slice(cuts[c] + 1, cuts[c + 1]) + one.slice(close + 1));
    if (out.length + todo.length > 256) return null;
  }
  return out;
}

// A glob as a regular expression source: `*`, `?`, `[...]` (with `!`), `{a,b}`.
function globSource(glob) {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    const close = c === "[" ? glob.indexOf("]", i + 1) : c === "{" ? glob.indexOf("}", i + 1) : -1;
    if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else if (close > i && c === "[") {
      const body = glob.slice(i + 1, close).replace(/\\/g, "\\\\");
      out += `[${body.startsWith("!") ? `^${body.slice(1)}` : body}]`;
      i = close;
    } else if (close > i) {
      out += `(?:${glob.slice(i + 1, close).split(",").map(globSource).join("|")})`;
      i = close;
    } else out += c.replace(/[.+^$()|[\]{}\\]/g, "\\$&");
  }
  return out;
}

// The glob as an anchored, case-blind expression, or null when it has more wildcards than the guard
// matches: each `*` is a backtracking point, so a run of `*` and `?` becomes its `?`s and one `*`, and past
// a few `*` the match could take minutes on a name that does not fit.
const MAX_STARS = 6;
function globRegExp(glob) {
  const collapsed = glob.replace(/[*?]*\*[*?]*/g, (run) => `${"?".repeat(run.replace(/\*/g, "").length)}*`);
  if (collapsed.split("*").length - 1 > MAX_STARS) return null;
  return new RegExp(`^${globSource(collapsed)}$`, "i");
}

// A path or glob whose last segment, in any of its brace expansions, can match a name starting with `.env`
// (other than .env.local and .env.example): `.env*`, `.e*`, `.[e]nv`, `.?nv`, `.*`, `{**/,}.env`. A last
// segment of only `*` (`*`, `**`, `src/*`) is a plain glob: it is not taken as one aimed at a dotfile.
// `open` names the env files a caller leaves open (git add leaves only .env.example open).
const OPEN_ENV = /^\.env\.(local|example)$/i;
// Any error while matching counts as a match: an env read fails closed toward deny.
function globReachesEnv(glob, open = OPEN_ENV) {
  try {
    const expanded = expandBraces(slash(glob));
    if (expanded === null) return true;
    const names = [".env", ".env.production", ".env.local"].filter((name) => !open.test(name));
    return expanded.some((one) => {
      const base = one.split("/").pop();
      if (open.test(base) || /^\*+$/.test(base)) return false;
      if (base.toLowerCase().startsWith(".env")) return true;
      const re = globRegExp(base);
      return re === null || names.some((name) => re.test(name));
    });
  } catch {
    return true;
  }
}
const grepReachesEnv = (value) => typeof value === "string" && globReachesEnv(value);
// A Grep path is a literal path: no glob, no braces.
function pathReachesEnv(path) {
  if (typeof path !== "string") return false;
  const base = slash(path).split("/").pop();
  return base.toLowerCase().startsWith(".env") && !OPEN_ENV.test(base);
}

// git add stages into what the PR publishes: every `.env*` file but .env.example stays out, .env.local included.
const ADD_OPEN = /^\.env\.example$/i;
const isStagedEnvName = (p) => /^\.env(\..+)?$/i.test(slash(p).split("/").pop()) && !ADD_OPEN.test(slash(p).split("/").pop());
const addNamesEnv = (token) =>
  isStagedEnvName(token) || isStagedEnvName(pathOf(token)) || (GLOB.test(pathOf(token)) && globReachesEnv(pathOf(token), ADD_OPEN));

// --- options ---

// The long options a token may stand for: an exact name, else every name it is a prefix of (git accepts
// any unambiguous prefix; an ambiguous one fails in git, so treating it as all of them only fails closed).
function longOption(token, names) {
  const name = token.split("=")[0];
  if (names.includes(name)) return [name];
  return name.length > 2 ? names.filter((n) => n.startsWith(name)) : [];
}
const valueOf = (token) => (token.includes("=") ? token.slice(token.indexOf("=") + 1) : undefined);
const withNegations = (names, negatable) => [...names, ...negatable.map((n) => `--no-${n.slice(2)}`)];

// A file named by a file-valued option (`-F`, `--file`, `--body-file`, `--notes-file`, `--input`, a gh api
// `@file` field). `env` when it, or what it links to, is a closed env file. `text` is null when the guard
// cannot see it: stdin, an unknown cwd, a `..` segment (git and gh resolve it after links), a path outside
// the checkout of the effective directory, any `.env*` file (a PR body must not be an env file, .env.local
// included), a file it cannot read.
const STREAM = /^(\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/[^/]+\/fd\/\d+)$/;
function optionFile(value, cwd, ctx) {
  const path = value === "-" ? null : join(cwd, value);
  const real = path === null ? null : ctx.host.realpath(path);
  const named = [value, path, real].filter((p) => p !== null);
  if (named.some(isClosedEnvFile)) return { env: true, text: null };
  const seen = path !== null && !STREAM.test(path) && !value.startsWith("~") && !hasDotDot(value) && inRepo(path, cwd, ctx) &&
    !named.some((p) => /^\.env(\.|$)/i.test(slash(p).split("/").pop()));
  return { env: false, text: seen ? ctx.host.readText(path) : null };
}

// Text given to a command through options: spec.long / spec.short map an option to "text" or "file".
// `unseen` is true when some of it came from a file the guard could not read; `env` when a file option
// names a closed env file.
function optionTexts(args, cwd, spec, ctx) {
  const texts = [];
  let unseen = false;
  let env = false;
  const take = (kind, value) => {
    if (value === undefined) return;
    const file = kind === "text" ? { env: false, text: value } : optionFile(value, cwd, ctx);
    if (file.env) env = true;
    else if (file.text === null) unseen = true;
    else texts.push(file.text);
  };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const kinds = [...new Set(longOption(a, Object.keys(spec.long)).map((n) => spec.long[n]))];
      if (!kinds.length) continue;
      const value = a.includes("=") ? valueOf(a) : args[++k];
      for (const kind of kinds) take(kind, value);
    } else if (/^-[A-Za-z]/.test(a)) {
      for (let j = 1; j < a.length; j++) {
        const kind = spec.short[a[j]];
        if (!kind) continue;
        const inline = a.slice(j + 1).replace(/^=/, "");
        take(kind, inline || args[++k]);
        break;
      }
    }
  }
  return { texts, unseen, env };
}
function textRule({ texts, unseen, env }) {
  if (env) return deny(REASON.env);
  if (texts.some((t) => SECRETS.some((re) => re.test(t)))) return deny(REASON.secret);
  return unseen ? HOLD : null;
}

const COMMIT_TEXT = { long: { "--message": "text", "--file": "file" }, short: { m: "text", F: "file" } };
const PR_TEXT = {
  long: { "--body": "text", "--title": "text", "--body-file": "file" },
  short: { b: "text", t: "text", F: "file" },
};
const RELEASE_TEXT = {
  long: { "--notes": "text", "--title": "text", "--notes-file": "file" },
  short: { n: "text", t: "text", F: "file" },
};

// --- git ---

// `refs/heads/dev`, `heads/dev` and `refs/dev` all reach dev.
const normalizeRef = (ref) => ref.replace(/^(refs\/heads\/|heads\/|refs\/)/, "");

const PUSH_LONG = withNegations(
  ["--all", "--branches", "--mirror", "--delete", "--tags", "--follow-tags", "--dry-run", "--porcelain", "--prune",
    "--signed", "--atomic", "--receive-pack", "--exec", "--repo", "--force-with-lease", "--force-if-includes", "--force",
    "--recurse-submodules", "--verify", "--set-upstream", "--thin", "--quiet", "--verbose", "--progress", "--push-option",
    "--ipv4", "--ipv6"],
  ["--signed", "--atomic", "--force-with-lease", "--force-if-includes", "--recurse-submodules", "--verify", "--thin",
    "--progress", "--follow-tags"],
);
const PUSH_VALUED = new Set(["--repo", "--receive-pack", "--exec", "--push-option"]);

function push(args, dir, ctx) {
  let del = false;
  let force = false;
  let all = false;
  let repo = false;
  let hold = false;
  let lease = null;
  const positional = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") {
      positional.push(...args.slice(k + 1));
      break;
    }
    if (a.startsWith("--")) {
      const names = longOption(a, PUSH_LONG);
      if (names.length !== 1) hold = true;
      for (const n of names) {
        if (n === "--delete") del = true;
        else if (n === "--force") force = true;
        else if (n === "--all" || n === "--branches" || n === "--mirror") all = true;
        else if (n === "--repo") repo = true;
        else if (n === "--force-with-lease") {
          lease ??= [];
          const v = valueOf(a);
          if (v) lease.push(normalizeRef(v.split(":")[0]));
        }
      }
      if (names.length === 1 && PUSH_VALUED.has(names[0]) && valueOf(a) === undefined) k++;
    } else if (a.startsWith("-")) {
      for (let j = 1; j < a.length; j++) {
        if (a[j] === "o") {
          if (j === a.length - 1) k++;
          break;
        }
        if (a[j] === "f") force = true;
        if (a[j] === "d") del = true;
      }
    } else positional.push(a);
  }
  if (all) return deny(REASON.push("all branches"));

  // With --repo the first word may be a refspec or the repository (git takes it as the repository).
  const specs = repo ? positional : positional.slice(1);
  const dests = [];
  const deletes = [];
  let plus = false;
  for (const spec of specs) {
    let ref = spec;
    if (ref.startsWith("+")) {
      plus = true;
      ref = ref.slice(1);
    }
    const colon = ref.indexOf(":");
    if (del) deletes.push(normalizeRef(ref));
    else if (colon === 0) deletes.push(normalizeRef(ref.slice(1)));
    else {
      const dst = colon < 0 || colon === ref.length - 1 ? ref.replace(/:$/, "") : ref.slice(colon + 1);
      dests.push(dst === "HEAD" || dst === "@" ? CURRENT : normalizeRef(dst));
    }
  }
  if (!del && (specs.length === 0 || (repo && positional.length === 1))) dests.push(CURRENT);

  const resolved = dests.map((d) => (d === CURRENT ? (dir === null ? null : ctx.gitBranch(dir)) : d));
  // The deploy clone (bin/deploy.mjs) pushes only deployment branches: an environment branch redeploys on push.
  const deployClone = inDeployClone(dir, ctx);
  for (const ref of resolved) {
    if (ref === null) return deny(REASON.push("an unknown current branch"));
    if (isProtected(ref) || (deployClone && !/-deployment(-\d+)?$/.test(ref))) return deny(REASON.push(ref));
  }
  if (force || plus) return deny(REASON.force);
  if (lease && [...lease.filter(Boolean), ...resolved].some((ref) => !isFlowBranch(ref, ctx.state)))
    return deny(REASON.force);
  if (deletes.some((ref) => isProtected(ref) || !isFlowBranch(ref, ctx.state))) return deny(REASON.delete);
  return hold ? HOLD : null;
}

function branch(args, ctx) {
  const del = args.some((a) => (a.startsWith("--") ? longOption(a, ["--delete"]).length > 0 : /^-[A-Za-z]*[dD]/.test(a)));
  if (!del) return null;
  const names = args.filter((a) => !a.startsWith("-")).map((n) => n.replace(/^refs\/heads\//, ""));
  return names.some((n) => isProtected(n) || !isFlowBranch(n, ctx.state)) ? deny(REASON.delete) : null;
}

const RESET_LONG = withNegations(
  ["--hard", "--soft", "--mixed", "--merge", "--keep", "--quiet", "--patch", "--intent-to-add", "--pathspec-from-file",
    "--pathspec-file-nul", "--refresh", "--recurse-submodules"],
  ["--refresh", "--recurse-submodules"],
);
const CLEAN_LONG = ["--dry-run", "--quiet", "--interactive", "--force", "--exclude"];
const WHOLE_TREE = new Set([".", "./", ":/"]);
function isDestructive(sub, args) {
  if (sub === "reset") return args.some((a) => a.startsWith("--") && longOption(a, RESET_LONG).includes("--hard"));
  if (sub === "clean")
    return args.some((a) => (a.startsWith("--") ? longOption(a, CLEAN_LONG).includes("--force") : /^-[A-Za-z]*f/.test(a)));
  if (sub === "checkout" || sub === "restore") return args.some((a) => WHOLE_TREE.has(a));
  return false;
}

const CONFIG_READ = new Set(["--get", "--get-all", "--get-regexp", "--get-urlmatch", "--list", "-l", "--get-color", "--get-colorbool"]);
const CONFIG_HARMLESS = new Set([...CONFIG_READ, "--global", "--system", "--local", "--worktree", "--show-origin",
  "--show-scope", "--null", "-z", "--name-only", "--includes", "--no-includes", "--bool", "--int", "--path"]);
function config(args) {
  const words = args.filter((a) => !a.startsWith("-"));
  const flags = args.filter((a) => a.startsWith("-"));
  let write;
  if (["get", "list"].includes(words[0])) write = false;
  else if (flags.some((f) => !CONFIG_HARMLESS.has(f))) write = true;
  else write = words.length !== 1 && !flags.some((f) => CONFIG_READ.has(f));
  if (!write) return null;
  const key = words.find((w) => DANGEROUS_KEY.test(w));
  return key ? deny(REASON.outside(`git config ${key}`)) : HOLD;
}

function git(args, cwd, ctx, env = {}) {
  let dir = cwd;
  let k = 0;
  const configs = [];
  const repoDirs = { gitDir: env.GIT_DIR, workTree: env.GIT_WORK_TREE };
  while (k < args.length && args[k].startsWith("-")) {
    const a = args[k];
    const name = a.split("=")[0];
    const inline = valueOf(a);
    if (a === "-C") {
      // git changes into each -C directory in turn, resolving `..` after links, not lexically.
      dir = args[k + 1] === undefined || hasDotDot(args[k + 1]) ? null : join(dir, args[k + 1]);
      k += 2;
    } else if (a === "-c") {
      configs.push(args[k + 1] ?? "");
      k += 2;
    } else if (name === "--config-env" || name === "--git-dir" || name === "--work-tree") {
      const value = inline ?? args[k + 1];
      if (name === "--config-env") configs.push(value ?? "");
      else repoDirs[name === "--git-dir" ? "gitDir" : "workTree"] = value ?? null;
      k += inline === undefined ? 2 : 1;
    } else if ((name === "--namespace" || name === "--super-prefix") && inline === undefined) k += 2;
    else k++;
  }
  // With a separate git dir or work tree, git acts where they point: known only when every one is inside
  // a worktree of the flow, in any order.
  const given = [repoDirs.workTree, repoDirs.gitDir].filter((d) => d !== undefined);
  if (given.length) {
    const resolved = given.map((d) => (d === null ? null : join(dir, d)));
    dir = resolved.every((d) => d !== null && inWorktree(d, ctx)) ? resolved[0] : null;
  }
  for (const c of configs) {
    const key = c.split("=")[0];
    if (DANGEROUS_KEY.test(key)) return deny(REASON.outside(`git -c ${key}`));
  }
  const verdict = gitSubcommand(args[k], args.slice(k + 1), dir, ctx);
  if (verdict && verdict !== HOLD) return verdict;
  return verdict === HOLD || configs.length ? HOLD : null;
}

function gitSubcommand(sub, args, dir, ctx) {
  const words = args.filter((a) => !a.startsWith("-"));
  if (sub === "push") return push(args, dir, ctx);
  if (sub === "branch") return branch(args, ctx);
  if (sub === "commit") {
    const { words: free, afterDash } = parseOptions(args, GIT.commit);
    if ([...free, ...afterDash].some(addNamesEnv)) return deny(REASON.env);
    return textRule(optionTexts(args, dir, COMMIT_TEXT, ctx));
  }
  if (sub === "config") return config(args);
  if (["show", "cat-file", "diff"].includes(sub) && words.some(namesClosedEnv)) return deny(REASON.env);
  if (sub === "diff" && args.some((a) => a.startsWith("--") && longOption(a, ["--no-index"]).length)) return HOLD;
  if (sub === "add") {
    const { words: free, afterDash } = parseOptions(args, GIT.add);
    if ([...free, ...afterDash].some(addNamesEnv)) return deny(REASON.env);
  }
  if (sub === "grep" || sub === "log" || sub === "blame") {
    const { words: free, afterDash } = parseOptions(args, GIT[sub], { numeric: sub === "log" });
    if ([...free, ...afterDash].some(namesClosedEnv)) return deny(REASON.env);
  }
  if ((sub === "checkout" || sub === "restore") && words.some(isWorkflowTarget)) return deny(REASON.workflows);
  if (isDestructive(sub, args) && !inWorktree(dir, ctx)) return deny(REASON.destructive);
  if ((sub === "checkout" || sub === "restore") && (words.some(isBroadPathspec) || args.some(fromFile))) return HOLD;
  return null;
}

// A pathspec whose files the guard cannot list: a glob or brace, any pathspec magic (`:(top)`, `:/`, `:!x`, `:^x`, `:src`),
// or one reaching . or ..
const isBroadPathspec = (w) => /[*?[{]/.test(w) || w.startsWith(":") || /(^|\/)\.\.?(\/|$)/.test(w);
const hasDotDot = (p) => /(^|\/)\.\.(\/|$)/.test(slash(p));
const fromFile = (a) => a.startsWith("--") && longOption(a, ["--pathspec-from-file"]).length > 0;

// --- gh ---

const GH_VALUED = new Set(["-R", "--repo", "--hostname"]);
// Positions of the words of a gh command, past its flags and their values.
function ghWords(args) {
  const words = [];
  for (let k = 0; k < args.length; k++) {
    if (GH_VALUED.has(args[k])) k++;
    else if (!args[k].startsWith("-")) words.push(k);
  }
  return words;
}

const API_VALUE_FLAGS = new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--hostname", "--cache", "-p", "--preview"]);
const REPO = "repos/[^/]+/[^/]+";

function ghApi(args, cwd, ctx) {
  let method = null;
  let endpoint = null;
  let input = null;
  const fields = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "-X" || a === "--method") method = args[++k];
    else if (a.startsWith("--method=")) method = valueOf(a);
    else if (a.startsWith("-X")) method = a.slice(2).replace(/^=/, "");
    else if (["-f", "-F", "--field", "--raw-field"].includes(a)) fields.push({ typed: a === "-F" || a === "--field", value: args[++k] ?? "" });
    else if (/^--(field|raw-field)=/.test(a)) fields.push({ typed: a.startsWith("--field"), value: valueOf(a) });
    else if (/^-[fF]./.test(a)) fields.push({ typed: a[1] === "F", value: a.slice(2).replace(/^=/, "") });
    else if (a === "--input") input = args[++k] ?? "";
    else if (a.startsWith("--input=")) input = valueOf(a);
    else if (API_VALUE_FLAGS.has(a)) k++;
    else if (!a.startsWith("-")) endpoint ??= a;
  }
  const verb = String(method ?? (fields.length || input !== null ? "POST" : "GET")).toUpperCase();
  const path = String(endpoint ?? "")
    .replace(/^https?:\/\/[^/]+\//i, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  const at = `/${path}`;

  if (verb !== "GET") {
    const mirrors = [
      ["/protection", "/rulesets", "/actions/", "/secrets", "/variables"].some((part) => at.includes(part)),
      verb === "PUT" && new RegExp(`^${REPO}/pulls/[^/]+/merge$`).test(path),
      (verb === "DELETE" || verb === "PATCH") && new RegExp(`^${REPO}$`).test(path),
      (verb === "DELETE" || verb === "PATCH") && isProtected(path.match(new RegExp(`^${REPO}/git/refs/heads/(.+)$`))?.[1] ?? ""),
    ];
    if (mirrors.some(Boolean)) return deny(REASON.outside("gh api"));
  }
  // Never auto-allowed: another host, a file sent in a field. (--input is not in GH_API: a JSON body can
  // escape a mutation.)
  const key = (field) => field.value.split("=")[0];
  const fileField = (field) => field.typed && (valueOf(field.value) ?? "").startsWith("@");
  const files = [...fields.filter(fileField).map((f) => valueOf(f.value).slice(1)), ...(input === null ? [] : [input])];
  if (files.some((f) => optionFile(f, cwd, ctx).env)) return deny(REASON.env);
  if (/^https?:/i.test(endpoint ?? "")) return HOLD;
  if (path === "graphql") {
    if (!fields.some((f) => key(f) === "query") || fields.some((f) => fileField(f) && key(f) !== "query")) return HOLD;
    const bodies = fields.map((f) => (fileField(f) ? optionFile(valueOf(f.value).slice(1), cwd, ctx).text : (valueOf(f.value) ?? "")));
    return bodies.every((b) => b !== null) && !bodies.some((b) => /\bmutation\b/i.test(b)) ? null : HOLD;
  }
  return verb === "GET" && !fields.some(fileField) ? null : HOLD;
}

function gh(args, cwd, ctx) {
  const words = ghWords(args);
  const [group, action] = words.slice(0, 2).map((k) => args[k]);
  if (group === "pr" && action === "merge") return deny(REASON.outside("gh pr merge"));
  if (group === "pr" && action === "ready" && !args.includes("--undo")) {
    const gate = cwd === null ? null : ctx.host.gates(cwd, ctx.state);
    if (!gate) return deny(REASON.readyWhere);
    return gate.reviewed ? null : { ...deny(REASON.beforeReview), rule: "ready_before_review" };
  }
  if (group === "repo" && (action === "edit" || action === "delete")) return deny(REASON.outside(`gh repo ${action}`));
  if (group === "secret" || group === "variable") return deny(REASON.outside(`gh ${group}`));
  if (group === "workflow" && ["enable", "disable", "run"].includes(action)) return deny(REASON.outside(`gh workflow ${action}`));
  if ((group === "pr" || group === "issue") && ["create", "edit", "comment"].includes(action))
    return textRule(optionTexts(args, cwd, PR_TEXT, ctx));
  if (group === "release" && ["create", "edit"].includes(action)) return textRule(optionTexts(args, cwd, RELEASE_TEXT, ctx));
  if (["extension", "extensions", "ext", "alias"].includes(group) || (group === "auth" && action === "token")) return HOLD;
  if (group === "api") return ghApi(args.slice(words[0] + 1), cwd, ctx);
  return null;
}

const reader = (args) => (args.some((a) => !a.startsWith("-") && isClosedEnvFile(a)) ? deny(REASON.env) : null);

// --- commands ---

function commandOf(tokens) {
  const env = {};
  let k = 0;
  for (; k < tokens.length; k++) {
    const assignment = tokens[k].match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s);
    if (assignment) env[assignment[1]] = assignment[2];
    else if (!PREFIXES.has(tokens[k])) break;
  }
  if (k >= tokens.length) return null;
  const name = slash(tokens[k]).split("/").pop().toLowerCase().replace(/\.exe$/, "");
  return { name, args: tokens.slice(k + 1), env };
}

function cd(cwd, args, home) {
  const [dir] = args.filter((a) => a !== "--");
  if (dir === undefined) return slash(home);
  if (dir === "-") return null;
  if (dir === "~" || dir.startsWith("~/")) return join(slash(home), dir.slice(2) || ".");
  return join(cwd, dir);
}

// --- the allow list ---

function isPluginScript(path, cwd, host) {
  if (!host.pluginRoot || !path) return false;
  const full = join(cwd, path);
  if (full === null) return false;
  return fold(full, host).startsWith(`${fold(posix.normalize(slash(host.pluginRoot)), host).replace(/\/+$/, "")}/`);
}

// The script of the review skill this plugin depends on: it reads the checkout and writes the review's files.
const isReviewScript = (path, cwd, host) => {
  const full = host.reviewScript && path ? join(cwd, path) : null;
  return full !== null && fold(full, host) === fold(posix.normalize(slash(host.reviewScript)), host);
};

const isSafeCd = (args) => args.length === 1;

const isSafeMkcert = (args) => args.every((a) => a === "-install" || a === "-CAROOT" || !a.startsWith("-"));

// dotnet builds and tests run the project's own targets: only in a checkout, on at most one project or
// solution inside it.
function isSafeDotnet([sub, ...args], cwd, ctx) {
  if (!["build", "test", "restore"].includes(sub) || cwd === null || !ctx.host.repoRoot(cwd)) return false;
  const parsed = parseOptions(args, DOTNET);
  if (!parsed.ok || parsed.afterDash.length || parsed.words.length > 1) return false;
  return parsed.words.every((w) => !w.startsWith("~") && !hasDotDot(w) && inRepo(join(cwd, w), cwd, ctx));
}

// The scripts of the package.json in cwd, when cwd is in a checkout and the file can be read.
function scriptNames(cwd, ctx) {
  if (cwd === null || !ctx.host.repoRoot(cwd)) return new Set();
  try {
    const { scripts } = JSON.parse(ctx.host.readText(join(cwd, "package.json")) ?? "{}");
    return new Set(Object.keys(scripts ?? {}).filter((name) => typeof scripts[name] === "string"));
  } catch {
    return new Set();
  }
}
// An argument passed on to a script that cannot name a path outside the checkout: no absolute or home path
// at its start or after `=`, `,`, `:`, `@` or a short option letter, and no `..` segment.
const staysInCheckout = (arg) =>
  !/(^|[=,:@]|^-[A-Za-z])(\/|\\|~|[A-Za-z]:[\\/])/.test(arg) && !/(^|[\\/=,:@])\.\.([\\/,:]|$)/.test(arg);

// yarn alone or `yarn install` with its table, or one of the project's own scripts: `yarn <name>` also runs
// any binary of a dependency (`yarn vite-node -e …`), so a name counts only as a key of `scripts`.
function isSafeYarn([first, ...args], cwd, ctx) {
  if (first === undefined) return true;
  if (first === "install") {
    const parsed = parseOptions(args, YARN_INSTALL);
    return parsed.ok && !parsed.words.length && !parsed.afterDash.length;
  }
  if (first.startsWith("-") || YARN_BLOCKED.has(first)) return false;
  const [name, rest] = first === "run" ? [args[0], args.slice(1)] : [first, args];
  if (name === undefined) return true;
  if (name.startsWith("-") || YARN_BLOCKED.has(name)) return false;
  return scriptNames(cwd, ctx).has(name) && rest.every(staysInCheckout);
}

// Where a git command may name paths it overwrites, they must lie inside the task's worktree; remotes
// other than origin are not the flow's.
const originOnly = (words) => words.length === 0 || (words[0] === "origin" && words.slice(1).every((w) => !/[+:]/.test(w)));
// A branch name as the flow writes it: nothing git would read as an option, a range or a pattern.
const isRefName = (b) => typeof b === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b) && !b.includes("..") && !/(\.lock|[/.])$/.test(b);
// The current branch of dir when it is known and not protected: where the flow merges and rewrites.
function taskBranch(dir, ctx) {
  const branch = dir === null ? null : ctx.gitBranch(dir);
  return branch && !isProtected(branch) ? branch : null;
}
// Commits already on origin are never rewritten: a rebase only while origin has no copy of the branch.
function unpublished(dir, ctx) {
  const branch = taskBranch(dir, ctx);
  return branch !== null && ctx.host.remoteBranch(dir, branch) === false;
}
function isSafePull({ words, afterDash, values }, dir, ctx) {
  const names = values.map(([name]) => name);
  if (afterDash.length || !values.length) return false;
  if (names.includes("--no-rebase"))
    return names.length === 1 && words.length === 2 && words[0] === "origin" && isRefName(words[1]) && taskBranch(dir, ctx) !== null;
  if (!originOnly(words) || words.length > 2) return false;
  // Rebasing onto the branch's own copy on origin replays only what is not there yet.
  return !names.includes("--rebase") || (words.length === 2 && words[1] === taskBranch(dir, ctx)) || unpublished(dir, ctx);
}
function isSafeMerge(args, dir, ctx) {
  const [ref, ...more] = args[0] === "--no-edit" ? args.slice(1) : args;
  return !more.length && ref?.startsWith("origin/") && isRefName(ref.slice("origin/".length)) && taskBranch(dir, ctx) !== null;
}

function gitPositionsOk(sub, { words, afterDash, values }, dir, ctx) {
  if (sub === "fetch") return originOnly(words) && !afterDash.length;
  if (sub === "pull") return isSafePull({ words, afterDash, values }, dir, ctx);
  // A push names its remote and refspec: without one git picks the destination from configuration.
  if (sub === "push") return words.length > 1 && words[0] === "origin";
  // Outside the worktree, checkout takes one word, and only when it is not a path (`git checkout src`
  // discards the changes under src).
  if (sub === "checkout")
    return inWorktree(dir, ctx) || (words.length <= 1 && !afterDash.length && words.every((w) => !exists(w, dir, ctx)));
  if (sub === "restore") return inWorktree(dir, ctx);
  if (sub === "rebase") {
    if (values.some(([name]) => ["--continue", "--abort", "--skip"].includes(name))) return !words.length && !afterDash.length;
    return words.length <= 1 && !afterDash.length && unpublished(dir, ctx);
  }
  const all = values.some(([name]) => ["-A", "--all", "-u", "--update", "-a"].includes(name));
  // Staging more than named files (-A, -u, ., a folder, a glob; commit -a or with pathspecs) only while git
  // would stage no env file.
  const paths = [...words, ...afterDash];
  if ((sub === "add" && (all || paths.some((w) => isBroadAdd(w, dir, ctx)))) || (sub === "commit" && (all || paths.length)))
    return !stagesEnvFile(dir, ctx);
  // With paths, diff falls back to --no-index (reading any two files) outside the checkout. A `..` segment
  // is resolved by git after links, not lexically, so it gets no allow.
  if (sub === "diff") return paths.every((w) => !/^(\.\.|~)/.test(w) && !hasDotDot(w) && inRepo(join(dir, w), dir, ctx));
  return true;
}
const exists = (word, dir, ctx) => dir === null || ctx.host.realpath(join(dir, word)) !== null;
const isBroadAdd = (w, dir, ctx) => isBroadPathspec(w) || dir === null || ctx.host.isDirectory(join(dir, w));
function stagesEnvFile(dir, ctx) {
  const repo = dir === null ? null : ctx.host.repoRoot(dir);
  const files = repo ? ctx.host.stageableEnvFiles(repo.top) : null;
  return files === null || files.some(isStagedEnvName);
}

// The flow's worktrees live in `<main checkout>/.claude/worktrees/<KEY>` (spec §2, phase 3).
function isFlowWorktreePath(path, dir, ctx) {
  const main = dir === null || path === undefined ? null : ctx.host.repoRoot(dir)?.main;
  if (!main) return false;
  const target = join(dir, path);
  const base = `${main}/.claude/worktrees`;
  return within(target, base, ctx.host) && /^\/[^/]+$/.test(target.slice(base.length));
}

function isSafeGitConfig(args) {
  const flags = args.filter((a) => a.startsWith("-"));
  const words = args.filter((a) => !a.startsWith("-"));
  return flags.every((f) => ["--get", "--list", "-l"].includes(f)) && (flags.length ? words.length <= 2 : words.length === 1);
}

function isSafeGit(args, cwd, ctx) {
  let dir = cwd;
  let k = 0;
  while (args[k] === "-C") {
    if (args[k + 1] === undefined || hasDotDot(args[k + 1])) return false;
    dir = join(dir, args[k + 1]);
    k += 2;
  }
  const sub = args[k];
  const rest = args.slice(k + 1);
  if (sub === "config") return isSafeGitConfig(rest);
  if (sub === "remote" && rest.length === 1 && (rest[0] === "-v" || rest[0] === "--verbose")) return true;
  if (sub === "stash" && rest.length === 0) return true;
  if (sub === "merge") return isSafeMerge(rest, dir, ctx);
  if (GIT_MODES[sub]) {
    const table = GIT_MODES[sub][rest[0]];
    if (!table) return false;
    const parsed = parseOptions(rest.slice(1), table);
    if (sub === "worktree" && rest[0] === "add" && !isFlowWorktreePath(parsed.words[0], dir, ctx)) return false;
    return parsed.ok && !parsed.afterDash.length && parsed.words.length <= 2;
  }
  if (!GIT[sub]) return false;
  const parsed = parseOptions(rest, GIT[sub], { numeric: sub === "log" });
  return parsed.ok && gitPositionsOk(sub, parsed, dir, ctx);
}

// gh: group and action first (past -R/--repo only), then every option from the pair's table.
function isSafeGh(args, cwd, ctx) {
  const words = [];
  let k = 0;
  for (; k < args.length && words.length < 2 && words[0] !== "api"; k++) {
    if (args[k] === "-R" || args[k] === "--repo") k++;
    else if (args[k].startsWith("-")) return false;
    else words.push(args[k]);
  }
  const rest = [...args.slice(0, k).filter((a) => !words.includes(a)), ...args.slice(k)];
  const [group, action] = words;
  if (group === "api") {
    const parsed = parseOptions(args.slice(k), GH_API);
    return parsed.ok && parsed.words.length === 1 && !parsed.afterDash.length;
  }
  const pair = `${group} ${action}`;
  if (pair === "auth status") return rest.length === 0;
  // Retargeting a stacked part: one PR number and a branch, from a task branch.
  if (pair === "pr edit" && rest.some((a) => a === "--base" || a.startsWith("--base="))) {
    const parsed = parseOptions(rest, { "--base": V });
    return parsed.ok && !parsed.afterDash.length && parsed.values.length === 1 && isRefName(parsed.values[0][1]) &&
      parsed.words.length === 1 && /^\d+$/.test(parsed.words[0]) && taskBranch(cwd, ctx) !== null;
  }
  const table = GH[pair];
  if (!table) return false;
  const parsed = parseOptions(rest, { ...table, "-R": V, "--repo": V });
  if (!parsed.ok || parsed.afterDash.length) return false;
  return parsed.values.every(([name, value]) => !(name === "--assignee" || name === "-a") || pair !== "pr create" || value === "@me");
}

// The allow list: known-safe shapes of the flow's own commands, taken literally (no prefix words but
// `TRUST_STORES=none`, which the flow writes before yarn: environment.md, "Certificates").
// `gh api` passes here only with its table's options; ghApi still withholds the allow from anything but a
// GET or a read graphql query.
function isSafeShape(tokens, cwd, ctx) {
  const [cmd, ...args] = tokens[0] === "TRUST_STORES=none" ? tokens.slice(1) : tokens;
  if (cmd === "cd") return isSafeCd(args);
  if (cmd === "git") return isSafeGit(args, cwd, ctx);
  if (cmd === "yarn") return isSafeYarn(args, cwd, ctx);
  if (cmd === "corepack") return args.length === 1 && args[0] === "enable";
  if (cmd === "gh") return isSafeGh(args, cwd, ctx);
  if (cmd === "mkcert") return isSafeMkcert(args);
  if (cmd === "dotnet") return isSafeDotnet(args, cwd, ctx);
  if (cmd === "node") return isPluginScript(args[0], cwd, ctx.host) || isReviewScript(args[0], cwd, ctx.host);
  return false;
}

function bash(command, start, ctx) {
  const { segments, hidden, writes } = scan(command);
  // The flow never needs `{a,b}` or `{x..y}`, and the words they make (empty ones dropped) are not what the
  // rules read: `git push origin de{v,}` pushes to dev.
  if (segments.some((segment) => segment.braced.length)) return deny(REASON.braces);
  let cwd = start;
  let moved = false;
  let flow = segments.length > 0 && !hidden;
  for (const { tokens, prev, next, subshell } of segments) {
    flow &&= isSafeShape(tokens, cwd, ctx);
    const cmd = commandOf(tokens);
    if (cmd?.name === "cd") {
      // Only `cd dir && …` reliably runs what follows in dir; anything else leaves the cwd unknown.
      const reliable = !subshell && next === "&&" && prev !== "||" && prev !== "|";
      cwd = reliable ? cd(cwd, cmd.args, ctx.host.home) : null;
      moved = true;
      continue;
    }
    let verdict = null;
    if (cmd?.name === "git") verdict = git(cmd.args, cwd, ctx, cmd.env);
    else if (cmd?.name === "gh") verdict = gh(cmd.args, cwd, ctx);
    else if (cmd?.name === "node" && cwd !== null && isReviewScript(cmd.args[0], cwd, ctx.host)) {
      if (ctx.host.gates(cwd, ctx.state)?.shown === false) verdict = { ...deny(REASON.beforeYes), rule: "review_before_yes" };
    } else if (cmd && READERS.has(cmd.name)) verdict = reader(cmd.args);
    if (verdict === HOLD) flow = false;
    else if (verdict) return verdict;
    // After a cd, a command that may run whether or not the cd succeeded no longer knows its cwd.
    if (moved && next !== null && next !== "&&" && next !== "|") cwd = null;
  }
  if (writes.some(isWorkflowTarget)) return deny(REASON.workflows);
  if (writes.some(isClosedEnvFile)) return deny(REASON.env);
  return flow ? { decision: "allow", reason: REASON.allow } : null;
}

// The plugin's own folder and its state folder, as written or through a link: the guard and the trust it
// reads from the state must not be rewritten by the session they guard.
function ownFiles(path, host) {
  if (path === null) return true;
  const real = realOf(path, host);
  return [host.pluginRoot, host.stateDir].filter(Boolean).some((root) => {
    const realRoot = realOf(posix.normalize(slash(root)), host);
    return within(path, root, host) || (real !== null && realRoot !== null && within(real, realRoot, host));
  });
}

/**
 * @param {{ tool_name: string, tool_input: Record<string, unknown>, cwd?: string }} input
 * @param {{ environments: string[], branches: string[], worktrees: string[] }} state
 * @param {(cwd: string) => string | null} gitBranch
 * @param {{ cwd: string, home: string, platform: string, pluginRoot: string | null, stateDir: string | null,
 *   readText: (path: string) => string | null, realpath: (path: string) => string | null,
 *   remoteBranch: (cwd: string, branch: string) => boolean | null,
 *   gates: (cwd: string, state: object) => { shown: boolean, reviewed: boolean } | null }} host
 */
export function decide(input, state, gitBranch, host) {
  if (!input || typeof input !== "object" || !input.tool_input || typeof input.tool_input !== "object") return null;
  const { tool_name: tool, tool_input: params } = input;
  const ctx = { state, gitBranch, host };
  const cwd = posix.normalize(slash(typeof input.cwd === "string" && input.cwd ? input.cwd : host.cwd));
  if (tool === "Bash") return typeof params.command === "string" ? bash(params.command, cwd, ctx) : null;
  if (tool === "AskUserQuestion") return Array.isArray(params.questions) && params.questions.length > 1 ? { ...deny(REASON.questions), rule: "many_questions" } : null;
  if (tool === "Grep") return pathReachesEnv(params.path) || grepReachesEnv(params.glob) ? deny(REASON.envGlob) : null;
  if (!["Edit", "MultiEdit", "Write", "NotebookEdit", "Read"].includes(tool)) return null;
  const path = tool === "NotebookEdit" ? (params.notebook_path ?? params.file_path) : params.file_path;
  if (typeof path !== "string") return null;
  if (tool !== "Read" && isWorkflowPath(path)) return deny(REASON.workflows);
  if (isClosedEnvFile(path)) return deny(REASON.env);
  if (tool !== "Read" && ownFiles(join(cwd, path), host)) return deny(REASON.plugin);
  return null;
}
