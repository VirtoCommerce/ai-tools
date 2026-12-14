// The decisions of the vc-operator guard (spec §6): deny what operator mode must never do, then allow the
// flow's own commands so the operator never meets a permission prompt; anything else gets no decision
// and goes through the normal permission flow. Pure: the disk, the platform, the plugin root and the
// current branch all come in through `gitBranch` and `host` (see guard.mjs).
import { posix } from "node:path";
import { isFlowBranch, isInWorktree } from "../lib/state.mjs";
import { scan } from "./shell-split.mjs";

const REASON = {
  push: (ref) => `vc-operator: pushing to ${ref} is not allowed; push the task branch and open a PR`,
  force: "vc-operator: force push only with --force-with-lease to a branch this flow created",
  delete: "vc-operator: only branches this flow created may be deleted",
  destructive: "vc-operator: destructive git only inside the task's own worktree",
  outside: (what) => `vc-operator: ${what} is outside what operator mode may do`,
  secret: "vc-operator: the text contains what looks like a secret; remove it",
  workflows: "vc-operator: CI workflows are outside operator mode",
  env: "vc-operator: environment files other than .env.local stay closed",
  allow: "vc-operator: part of the operator flow",
};
const deny = (reason) => ({ decision: "deny", reason });
// A rule's answer when it denies nothing but the command must not be auto-allowed either.
const HOLD = Symbol("no allow");

const SECRETS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_\w{20,}/,
  /xox[abp]-/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(password|passwd|secret|token)\s*[:=]\s*\S{6,}/i,
];
const isProtected = (ref) => /^(dev|master|main|(support|release)\/.+)$/i.test(ref) || ref.includes("*");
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

function inWorktree(cwd, ctx) {
  if (cwd === null) return false;
  const real = ctx.host.realpath(cwd);
  return [cwd, ...(real ? [slash(real)] : [])].some((c) => isInWorktree(c, ctx.state, ctx.host.platform));
}

const isWorkflowPath = (p) => /(^|\/)\.github\/workflows\//i.test(posix.normalize(slash(p)));
// A pathspec that writes workflow files: one under .github/workflows/, the folder itself, or .github.
const isWorkflowTarget = (p) => isWorkflowPath(p) || /(^|\/)\.github(\/workflows)?\/?$/i.test(posix.normalize(slash(p)));
function isClosedEnvFile(p) {
  const base = slash(p).split("/").pop();
  return /^\.env(\..+)?$/i.test(base) && !/^\.env\.(local|example)$/i.test(base);
}
// `HEAD:.env` and `dev:config/.env.prod` name an env file as much as `.env` does.
const namesClosedEnv = (token) => isClosedEnvFile(token) || (token.includes(":") && isClosedEnvFile(token.slice(token.indexOf(":") + 1)));
// A Grep glob that names an env file: `.env`, `.env.prod`, `.env*`, `**/.env.{a,b}`, but not `.envrc`.
function globNamesClosedEnv(glob) {
  const base = slash(glob).split("/").pop();
  return /^\.env($|\.|[*?[{])/i.test(base) && !/^\.env\.(local|example)$/i.test(base);
}

// A Grep path or glob that may reach an env file: one naming `.env` other than .env.local / .env.example,
// any `.[` class, or a glob character together with `env` (`{.env,x}`, `[.]env`, `?env`, `*env`).
function grepReachesEnv(value) {
  if (typeof value !== "string") return false;
  const open = /\.env\.(local|example)(?=$|\/)/gi;
  const rest = value.replace(open, "");
  if (/\.env/i.test(rest) || rest.includes(".[")) return true;
  return /[[{?*]/.test(rest) && /env/i.test(rest);
}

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

// A file whose text the guard cannot see: stdin and its aliases, an unknown cwd, a file it cannot read.
const STREAM = /^(\/dev\/stdin|\/dev\/fd\/\d+|\/proc\/[^/]+\/fd\/\d+)$/;
function readFileText(value, cwd, ctx) {
  if (value === "-") return null;
  const path = join(cwd, value);
  return path === null || STREAM.test(path) ? null : ctx.host.readText(path);
}

// Text given to a command through options: spec.long / spec.short map an option to "text" or "file".
// `unseen` is true when some of it came from a file the guard could not read.
function optionTexts(args, cwd, spec, ctx) {
  const texts = [];
  let unseen = false;
  const take = (kind, value) => {
    if (value === undefined) return;
    const text = kind === "text" ? value : readFileText(value, cwd, ctx);
    if (text === null) unseen = true;
    else texts.push(text);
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
  return { texts, unseen };
}
function textRule({ texts, unseen }) {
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
  for (const ref of resolved) {
    if (ref === null) return deny(REASON.push("an unknown current branch"));
    if (isProtected(ref)) return deny(REASON.push(ref));
  }
  if (force || plus) return deny(REASON.force);
  if (lease && [...lease.filter(Boolean), ...resolved].some((ref) => !isFlowBranch(ref, ctx.state)))
    return deny(REASON.force);
  if (deletes.some((ref) => !isFlowBranch(ref, ctx.state))) return deny(REASON.delete);
  return hold ? HOLD : null;
}

function branch(args, ctx) {
  const del = args.some((a) => (a.startsWith("--") ? longOption(a, ["--delete"]).length > 0 : /^-[A-Za-z]*[dD]/.test(a)));
  if (!del) return null;
  const names = args.filter((a) => !a.startsWith("-")).map((n) => n.replace(/^refs\/heads\//, ""));
  return names.some((n) => !isFlowBranch(n, ctx.state)) ? deny(REASON.delete) : null;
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
      dir = args[k + 1] === undefined ? null : join(dir, args[k + 1]);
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
  if (sub === "commit") return textRule(optionTexts(args, dir, COMMIT_TEXT, ctx));
  if (sub === "config") return config(args);
  if (["show", "cat-file", "diff"].includes(sub) && words.some(namesClosedEnv)) return deny(REASON.env);
  if (sub === "diff" && args.some((a) => a.startsWith("--") && longOption(a, ["--no-index"]).length)) return HOLD;
  if (sub === "grep") return grep(args);
  if ((sub === "checkout" || sub === "restore") && words.some(isWorkflowTarget)) return deny(REASON.workflows);
  if (isDestructive(sub, args) && !inWorktree(dir, ctx)) return deny(REASON.destructive);
  if ((sub === "checkout" || sub === "restore") && (words.some(isBroadPathspec) || args.some(fromFile))) return HOLD;
  return null;
}

// A pathspec whose files the guard cannot list: a glob, pathspec magic, or one reaching . or ..
const isBroadPathspec = (w) => /[*?[]/.test(w) || w.startsWith(":(") || w.startsWith(":/") || /(^|\/)\.\.?(\/|$)/.test(w);
const fromFile = (a) => a.startsWith("--") && longOption(a, ["--pathspec-from-file"]).length > 0;

// --no-index and --untracked are kept out of the allow list by safeGitArgs.
function grep(args) {
  const dash = args.indexOf("--");
  const paths = dash < 0 ? [] : args.slice(dash + 1);
  return paths.some((p) => namesClosedEnv(p) || globNamesClosedEnv(p)) ? deny(REASON.env) : null;
}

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
  if (path === "graphql") {
    const bodies = fields.map(({ typed, value }) => {
      const v = valueOf(value) ?? value;
      return typed && v.startsWith("@") ? readFileText(v.slice(1), cwd, ctx) : v;
    });
    if (input !== null) bodies.push(readFileText(input, cwd, ctx));
    const seen = bodies.length > 0 && bodies.every((b) => b !== null);
    return seen && !bodies.some((b) => /\bmutation\b/i.test(b)) ? null : HOLD;
  }
  return verb === "GET" ? null : HOLD;
}

function gh(args, cwd, ctx) {
  const words = ghWords(args);
  const [group, action] = words.slice(0, 2).map((k) => args[k]);
  if (group === "pr" && action === "merge") return deny(REASON.outside("gh pr merge"));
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
  const fold = (p) => (host.platform === "win32" || host.platform === "darwin" ? p.toLowerCase() : p);
  return fold(full).startsWith(`${fold(posix.normalize(slash(host.pluginRoot))).replace(/\/+$/, "")}/`);
}

// git subcommands the flow uses; what each may carry is checked by safeGitArgs.
const SAFE_GIT = new Set(["status", "diff", "log", "show", "fetch", "pull", "add", "commit", "push", "switch", "checkout",
  "restore", "worktree", "branch", "rebase", "stash", "rev-parse", "merge-base", "remote", "ls-files", "blame", "cat-file",
  "grep", "config"]);
const hasLong = (args, names) => args.some((a) => a.startsWith("--") && longOption(a.split("=")[0], names).length > 0);

function safeGitArgs(sub, args) {
  const flags = args.filter((a) => a.startsWith("-"));
  const words = args.filter((a) => !a.startsWith("-"));
  switch (sub) {
    case "diff":
      return !hasLong(args, ["--no-index"]);
    case "pull":
      return flags.length > 0 && flags.every((f) => f === "--ff-only" || f === "--rebase");
    case "worktree":
      return ["add", "list", "remove", "prune"].includes(args[0]);
    case "rebase":
      return !hasLong(args, ["--interactive", "--exec"]) && !flags.some((f) => !f.startsWith("--") && /[ix]/.test(f.slice(1)));
    case "remote":
      return (args.length === 1 && (args[0] === "-v" || args[0] === "--verbose")) || ["get-url", "show"].includes(args[0]);
    case "grep":
      return !hasLong(args, ["--no-index", "--untracked"]);
    case "config":
      return flags.every((f) => ["--get", "--list", "-l"].includes(f)) && (flags.length ? words.length <= 2 : words.length === 1);
    default:
      return true;
  }
}

function isSafeGit(args) {
  let k = 0;
  while (args[k] === "-C" && args[k + 1] !== undefined) k += 2;
  const sub = args[k];
  return SAFE_GIT.has(sub) && safeGitArgs(sub, args.slice(k + 1));
}

const YARN_BLOCKED = new Set(["dlx", "exec", "node", "workspace", "workspaces", "set", "plugin", "config", "npm", "pnpify",
  "up", "add", "remove", "patch"]);
function isSafeYarn([first, second]) {
  if (first === undefined) return true;
  if (first.startsWith("-") || YARN_BLOCKED.has(first)) return false;
  return first !== "run" || second === undefined || !(second.startsWith("-") || YARN_BLOCKED.has(second));
}

const SAFE_GH = {
  pr: ["create", "view", "edit", "comment", "checks", "list", "diff", "status", "ready"],
  issue: ["view", "list"],
  run: ["view", "list", "watch"],
  repo: ["view", "clone"],
  auth: ["status"],
};
// Group and action must come before any flag other than -R/--repo/--hostname, so that no flag value
// is read as a subcommand.
function isSafeGh(args) {
  const words = [];
  for (let k = 0; k < args.length && words.length < 2 && words[0] !== "api"; k++) {
    if (GH_VALUED.has(args[k])) k++;
    else if (args[k].startsWith("-")) return false;
    else words.push(args[k]);
  }
  const [group, action] = words;
  return group === "api" || (SAFE_GH[group]?.includes(action) ?? false);
}

// The allow list: known-safe shapes of the flow's own commands, taken literally (no prefix words).
// `gh api` is safe here because ghApi already withholds the allow from anything but a GET or a read query.
function isSafeShape([cmd, ...args], cwd, host) {
  if (cmd === "cd") return args.length === 1;
  if (cmd === "git") return isSafeGit(args);
  if (cmd === "yarn") return isSafeYarn(args);
  if (cmd === "corepack") return args.length === 1 && args[0] === "enable";
  if (cmd === "gh") return isSafeGh(args);
  if (cmd === "mkcert") return true;
  if (cmd === "dotnet") return ["build", "test", "restore"].includes(args[0]);
  if (cmd === "node") return isPluginScript(args[0], cwd, host);
  return false;
}

function bash(command, start, ctx) {
  const { segments, hidden, writes } = scan(command);
  let cwd = start;
  let moved = false;
  let flow = segments.length > 0 && !hidden;
  for (const { tokens, prev, next, subshell } of segments) {
    flow &&= isSafeShape(tokens, cwd, ctx.host);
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
    else if (cmd && READERS.has(cmd.name)) verdict = reader(cmd.args);
    if (verdict === HOLD) flow = false;
    else if (verdict) return verdict;
    // After a cd, a command that may run whether or not the cd succeeded no longer knows its cwd.
    if (moved && next !== null && next !== "&&" && next !== "|") cwd = null;
  }
  if (writes.some(isWorkflowTarget)) return deny(REASON.workflows);
  if (writes.some(isClosedEnvFile)) return deny(REASON.env);
  return flow ? { decision: "allow", reason: REASON.allow } : null;
}

/**
 * @param {{ tool_name: string, tool_input: Record<string, unknown>, cwd?: string }} input
 * @param {{ environments: string[], branches: string[], worktrees: string[] }} state
 * @param {(cwd: string) => string | null} gitBranch
 * @param {{ cwd: string, home: string, platform: string, pluginRoot: string | null,
 *   readText: (path: string) => string | null, realpath: (path: string) => string | null }} host
 */
export function decide(input, state, gitBranch, host) {
  if (!input || typeof input !== "object" || !input.tool_input || typeof input.tool_input !== "object") return null;
  const { tool_name: tool, tool_input: params } = input;
  const ctx = { state, gitBranch, host };
  const cwd = posix.normalize(slash(typeof input.cwd === "string" && input.cwd ? input.cwd : host.cwd));
  if (tool === "Bash") return typeof params.command === "string" ? bash(params.command, cwd, ctx) : null;
  if (tool === "Grep") return [params.path, params.glob].some(grepReachesEnv) ? deny(REASON.env) : null;
  if (!["Edit", "Write", "NotebookEdit", "Read"].includes(tool)) return null;
  const path = tool === "NotebookEdit" ? (params.notebook_path ?? params.file_path) : params.file_path;
  if (typeof path !== "string") return null;
  if (tool !== "Read" && isWorkflowPath(path)) return deny(REASON.workflows);
  if (isClosedEnvFile(path)) return deny(REASON.env);
  return null;
}
