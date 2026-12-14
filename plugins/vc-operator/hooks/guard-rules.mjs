// The decisions of the vc-operator guard (spec §6): deny what operator mode must never do, then allow the
// flow's own commands so the operator never meets a permission prompt; anything else gets no decision
// and goes through the normal permission flow. Reads only the file a commit or PR body names and the
// real path of a cwd; the current branch comes from the gitBranch callback.
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { isFlowBranch, isInWorktree } from "../lib/state.mjs";
import { hasHiddenEffects, splitCommands } from "./shell-split.mjs";

const REASON = {
  push: (ref) => `vc-operator: pushing to ${ref} is not allowed; push the task branch and open a PR`,
  force: "vc-operator: force push only with --force-with-lease to a branch this flow created",
  delete: "vc-operator: only branches this flow created may be deleted",
  destructive: "vc-operator: destructive git only inside the task's own worktree",
  gh: (sub) => `vc-operator: ${sub} is outside what operator mode may do`,
  secret: "vc-operator: the text contains what looks like a secret; remove it",
  workflows: "vc-operator: CI workflows are outside operator mode",
  env: "vc-operator: environment files other than .env.local stay closed",
  allow: "vc-operator: part of the operator flow",
};
const deny = (reason) => ({ decision: "deny", reason });

const SECRETS = [
  /ghp_[A-Za-z0-9]{20,}/,
  /github_pat_\w{20,}/,
  /xox[abp]-/,
  /AKIA[0-9A-Z]{16}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /(password|passwd|secret|token)\s*[:=]\s*\S{6,}/i,
];
const PROTECTED = /^(dev|master|main|(support|release)\/.+)$/i;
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
const fold = (p) => (process.platform === "win32" || process.platform === "darwin" ? p.toLowerCase() : p);

function inWorktree(cwd, state) {
  if (cwd === null) return false;
  const candidates = [cwd];
  try {
    candidates.push(slash(realpathSync.native(cwd)));
  } catch {
    // a cwd that does not exist is compared as written
  }
  return candidates.some((c) => isInWorktree(c, state));
}

function readText(path) {
  if (path === null) return "";
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
}

const isWorkflowPath = (p) => /(^|\/)\.github\/workflows\//i.test(posix.normalize(slash(p)));
function isClosedEnvFile(p) {
  const base = slash(p).split("/").pop();
  return /^\.env(\..+)?$/i.test(base) && !/^\.env\.(local|example)$/i.test(base);
}

// --- commands ---

function commandOf(tokens) {
  let k = 0;
  while (k < tokens.length && (PREFIXES.has(tokens[k]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[k]))) k++;
  if (k >= tokens.length) return null;
  const name = slash(tokens[k]).split("/").pop().toLowerCase().replace(/\.exe$/, "");
  return { name, args: tokens.slice(k + 1) };
}

function cd(cwd, args) {
  const [dir] = args.filter((a) => a !== "--");
  if (dir === undefined) return slash(homedir());
  if (dir === "-") return null;
  if (dir === "~" || dir.startsWith("~/")) return join(slash(homedir()), dir.slice(2) || ".");
  return join(cwd, dir);
}

// Text given to a command through options: spec.long / spec.short map an option to "text" or "file".
function optionTexts(args, cwd, spec) {
  const texts = [];
  const take = (kind, value) => {
    if (value === undefined) return;
    if (kind === "text") texts.push(value);
    else if (value !== "-") texts.push(readText(join(cwd, value)));
  };
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") break;
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const kind = spec.long[eq < 0 ? a : a.slice(0, eq)];
      if (kind) take(kind, eq < 0 ? args[++k] : a.slice(eq + 1));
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
  return texts;
}
const secretIn = (texts) => (texts.some((t) => SECRETS.some((re) => re.test(t))) ? deny(REASON.secret) : null);

const COMMIT_TEXT = { long: { "--message": "text", "--file": "file" }, short: { m: "text", F: "file" } };
const PR_TEXT = {
  long: { "--body": "text", "--title": "text", "--body-file": "file" },
  short: { b: "text", t: "text", F: "file" },
};

const stripHeads = (ref) => ref.replace(/^refs\/heads\//, "");

function push(args, dir, state, gitBranch) {
  let del = false;
  let force = false;
  let all = false;
  let lease = null;
  const positional = [];
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") {
      positional.push(...args.slice(k + 1));
      break;
    }
    if (a === "--delete") del = true;
    else if (a === "--force") force = true;
    else if (a === "--all" || a === "--branches" || a === "--mirror") all = true;
    else if (a === "--force-with-lease") lease ??= [];
    else if (a.startsWith("--force-with-lease=")) (lease ??= []).push(a.slice(19).split(":")[0]);
    else if (["--repo", "--receive-pack", "--exec", "--push-option", "-o"].includes(a)) k++;
    else if (a.startsWith("--")) continue;
    else if (/^-[A-Za-z]+$/.test(a)) {
      if (a.includes("f")) force = true;
      if (a.includes("d")) del = true;
      if (a.endsWith("o")) k++;
    } else positional.push(a);
  }

  const dests = [];
  const deletes = [];
  let plus = false;
  for (const spec of positional.slice(1)) {
    let ref = spec;
    if (ref.startsWith("+")) {
      plus = true;
      ref = ref.slice(1);
    }
    const colon = ref.indexOf(":");
    if (del) deletes.push(stripHeads(ref));
    else if (colon === 0) deletes.push(stripHeads(ref.slice(1)));
    else {
      const dst = colon < 0 || colon === ref.length - 1 ? ref.replace(/:$/, "") : ref.slice(colon + 1);
      dests.push(dst === "HEAD" || dst === "@" ? CURRENT : stripHeads(dst));
    }
  }
  if (!del && !positional.slice(1).length) {
    if (all) return deny(REASON.push("all branches"));
    dests.push(CURRENT);
  }

  const resolved = dests.map((d) => (d === CURRENT ? (dir === null ? null : gitBranch(dir)) : d));
  for (const ref of resolved) {
    if (ref === null) return deny(REASON.push("an unknown current branch"));
    if (PROTECTED.test(ref) || ref.includes("*")) return deny(REASON.push(ref));
  }
  if (force || plus) return deny(REASON.force);
  if (lease && [...lease.filter(Boolean), ...resolved].some((ref) => !isFlowBranch(ref, state)))
    return deny(REASON.force);
  if (deletes.some((ref) => !isFlowBranch(ref, state))) return deny(REASON.delete);
  return null;
}

function branch(args, state) {
  const del = args.some((a) => a === "--delete" || /^-[A-Za-z]*[dD][A-Za-z]*$/.test(a));
  if (!del) return null;
  const names = args.filter((a) => !a.startsWith("-")).map(stripHeads);
  return names.some((n) => !isFlowBranch(n, state)) ? deny(REASON.delete) : null;
}

const WHOLE_TREE = new Set([".", "./", ":/"]);
function isDestructive(sub, args) {
  if (sub === "reset") return args.includes("--hard");
  if (sub === "clean") return args.some((a) => a === "--force" || /^-[A-Za-z]*f[A-Za-z]*$/.test(a));
  if (sub === "checkout" || sub === "restore") return args.some((a) => WHOLE_TREE.has(a));
  return false;
}

function git(args, cwd, state, gitBranch) {
  let dir = cwd;
  let k = 0;
  while (k < args.length && args[k].startsWith("-")) {
    const a = args[k];
    if (a === "-C") dir = join(dir, args[k + 1] ?? ".");
    if (["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--config-env", "--super-prefix"].includes(a)) k += 2;
    else k++;
  }
  const sub = args[k];
  const rest = args.slice(k + 1);
  if (sub === "push") return push(rest, dir, state, gitBranch);
  if (sub === "branch") return branch(rest, state);
  if (sub === "commit") return secretIn(optionTexts(rest, dir, COMMIT_TEXT));
  if (isDestructive(sub, rest) && !inWorktree(dir, state)) return deny(REASON.destructive);
  return null;
}

const API_VALUE_FLAGS = new Set(["-H", "--header", "-q", "--jq", "-t", "--template", "--hostname", "--cache", "-p", "--preview"]);
const API_FIELD_FLAGS = new Set(["-f", "-F", "--field", "--raw-field", "--input"]);

function ghApi(args) {
  let method = null;
  let fields = false;
  let endpoint = null;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "-X" || a === "--method") method = args[++k];
    else if (a.startsWith("--method=")) method = a.slice(9);
    else if (/^-X./.test(a)) method = a.slice(2);
    else if (API_FIELD_FLAGS.has(a)) {
      fields = true;
      k++;
    } else if (/^(--(field|raw-field|input)=|-[fF].)/.test(a)) fields = true;
    else if (API_VALUE_FLAGS.has(a)) k++;
    else if (!a.startsWith("-")) endpoint ??= a;
  }
  const verb = String(method ?? (fields ? "POST" : "GET")).toUpperCase();
  const path = `/${endpoint ?? ""}`.toLowerCase();
  const guarded = path.includes("/protection") || path.includes("/rulesets") || path.includes("/actions/");
  return guarded && verb !== "GET" ? deny(REASON.gh("gh api")) : null;
}

function gh(args, cwd) {
  const [group, action] = args;
  if (group === "pr" && action === "merge") return deny(REASON.gh("gh pr merge"));
  if (group === "pr" && ["create", "edit", "comment"].includes(action)) return secretIn(optionTexts(args.slice(2), cwd, PR_TEXT));
  if (group === "repo" && (action === "edit" || action === "delete")) return deny(REASON.gh(`gh repo ${action}`));
  if (group === "secret" || group === "variable") return deny(REASON.gh(`gh ${group}`));
  if (group === "workflow" && ["enable", "disable", "run"].includes(action)) return deny(REASON.gh(`gh workflow ${action}`));
  if (group === "api") return ghApi(args.slice(1));
  return null;
}

const reader = (args) => (args.some((a) => !a.startsWith("-") && isClosedEnvFile(a)) ? deny(REASON.env) : null);

// --- the allow list: every segment must be one of the flow's own commands, taken literally ---

function isPluginScript(path, cwd) {
  const root = process.env.CLAUDE_PLUGIN_ROOT;
  if (!root || !path) return false;
  const full = join(cwd, path);
  if (full === null) return false;
  return fold(full).startsWith(`${fold(posix.normalize(slash(root))).replace(/\/+$/, "")}/`);
}

function isFlowCommand([cmd, first], length, cwd) {
  if (["git", "yarn", "corepack", "gh", "mkcert"].includes(cmd)) return true;
  if (cmd === "dotnet") return ["build", "test", "restore"].includes(first);
  if (cmd === "cd") return length === 2;
  if (cmd === "node") return isPluginScript(first, cwd);
  return false;
}

function bash(command, start, state, gitBranch) {
  const segments = splitCommands(command);
  let cwd = start;
  let flow = segments.length > 0 && !hasHiddenEffects(command);
  for (const tokens of segments) {
    flow &&= isFlowCommand(tokens, tokens.length, cwd);
    const cmd = commandOf(tokens);
    if (!cmd) continue;
    if (cmd.name === "cd") {
      cwd = cd(cwd, cmd.args);
      continue;
    }
    let verdict = null;
    if (cmd.name === "git") verdict = git(cmd.args, cwd, state, gitBranch);
    else if (cmd.name === "gh") verdict = gh(cmd.args, cwd);
    else if (READERS.has(cmd.name)) verdict = reader(cmd.args);
    if (verdict) return verdict;
  }
  return flow ? { decision: "allow", reason: REASON.allow } : null;
}

export function decide(input, state, gitBranch) {
  if (!input || typeof input !== "object" || !input.tool_input || typeof input.tool_input !== "object") return null;
  const { tool_name: tool, tool_input: params } = input;
  const cwd = posix.normalize(slash(typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd()));
  if (tool === "Bash") return typeof params.command === "string" ? bash(params.command, cwd, state, gitBranch) : null;
  if (!["Edit", "Write", "NotebookEdit", "Read"].includes(tool)) return null;
  const path = tool === "NotebookEdit" ? (params.notebook_path ?? params.file_path) : params.file_path;
  if (typeof path !== "string") return null;
  if (tool !== "Read" && isWorkflowPath(path)) return deny(REASON.workflows);
  if (isClosedEnvFile(path)) return deny(REASON.env);
  return null;
}
