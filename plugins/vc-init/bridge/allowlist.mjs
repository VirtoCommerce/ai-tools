/**
 * bridge/allowlist.mjs — what `node "$VC_RUN" <tool> …` may run. AUTHORITATIVE.
 *
 * The bridge is the only way a token reaches a process (VCST-6402): vc-secrets resolves the secret
 * and starts the bridge's INNER side with it, and the inner side runs the caller's command line. So
 * the caller — an agent's shell line — must not be able to turn that line into a token printer or a
 * token mailer. This file is the rule. The OUTER side checks it first, to fail fast with a readable
 * message; the INNER side checks it again, because the inner side is what holds the secret and the
 * argv reaches it through an environment variable the caller sets.
 *
 * What it can and cannot do: it stops the ordinary leaks — a command that prints the token
 * (`gh auth token`, `gh auth status --show-token`), one that sends it to a host the caller picks
 * (`gh api https://…`, `git push https://evil/…`, `ado.mjs --api-base …`), one that runs code the
 * caller chooses with the token in its environment (`gh extension`, `gh alias`, `git -c core.sshCommand=…`,
 * a repository hook). It is not a boundary against a process that is already running arbitrary code
 * as the user — that can read the credential store directly (vc-secrets README §Scope).
 *
 * Every function here is pure: argv in, { ok, reason } out.
 */

import { checkRunnerShape } from "./runner.mjs";

/** Tool → the vc-secrets task group whose secrets it receives. */
export const TOOL_GROUP = Object.freeze({
  gh: "github",
  "git-gh": "github",
  deliver: "github",
  ado: "ado",
  "git-ado": "ado",
  jira: "jira",
  onboard: "onboard",
  runner: "runner",
  // vc-loadtest (VCST-6073): one script each, with only its own group's secrets and the pins the trusted
  // declaration gives its task (parsePins). dispatch re-binds the stored github-pat, publish the jira-token;
  // only the stand's passwords are new secrets.
  "loadtest-dispatch": "loadtest-dispatch",
  "loadtest-stand": "loadtest",
  "loadtest-publish": "loadtest-publish",
});

/** The groups, i.e. the vc-secrets tasks `vc-init-<group>`. */
export const GROUPS = Object.freeze(["github", "ado", "jira", "onboard", "runner", "loadtest-dispatch", "loadtest", "loadtest-publish"]);

/** The vc-loadtest groups: the only ones whose task declaration carries pins, and that have no session route. */
export const LOADTEST_GROUPS = Object.freeze(["loadtest-dispatch", "loadtest", "loadtest-publish"]);

/** Hosts a git credential (and a URL argument) may name, per git tool. */
export const GIT_HOSTS = Object.freeze({
  "git-gh": ["github.com"],
  "git-ado": ["dev.azure.com", "*.visualstudio.com"],
});

/**
 * vc-init onboarding scripts the `onboard` group may launch (skills/project-init/<name>.mjs) — the
 * ones that call an API with a token. ensure-session.mjs is deliberately NOT here: it drives the
 * SESSION logins (`gh auth login --web`, `az login`), which must run without a token in the
 * environment (gh refuses to log in while GH_TOKEN is set), so /project-init runs it directly.
 */
export const ONBOARD_SCRIPTS = Object.freeze(["verify-access", "discover-repos", "discover-tracker", "derive-context"]);

/**
 * `gh` sub-commands, by top-level command. `null` = any sub-command (still subject to the flag rules).
 * Deliberately absent: `auth` (prints / manages the token), `extension` and `alias` (run code the
 * caller picks), `config`, `codespace`, `secret`, `ssh-key`, `gpg-key`, `repo clone` (clone through
 * `git-gh`, whose credential is host-pinned), `pr checkout` (runs git with gh's own credential helper),
 * and `pr merge` — the no-auto-merge rule (quality-gates §2) holds on this path too.
 */
const GH_COMMANDS = Object.freeze({
  pr: ["create", "view", "list", "checks", "comment", "edit", "ready", "diff", "status", "close", "reopen"],
  issue: ["create", "list", "view", "comment", "edit", "close", "reopen"],
  run: ["view", "list", "watch", "rerun", "download"],
  repo: ["view", "fork", "list"], // fork only with --clone=false and no --remote (checkGh)
  release: ["view", "list"],
  search: ["issues", "prs", "code", "repos", "commits"],
  workflow: ["view", "list"],
  label: ["list"],
  api: null,
});

/**
 * git sub-commands for git-gh / git-ado. Anything that runs a checkout's own config-driven code is out —
 * `pull` too: its merge runs the repository's merge and filter drivers with the token in git's
 * environment. Fetch through the bridge, then merge or rebase with plain local git (no token).
 */
const GIT_COMMANDS = Object.freeze(["clone", "fetch", "push", "ls-remote"]);

/** git options that can run a command, rewrite config, or reach another host. */
const GIT_REFUSED_OPTIONS = [
  /^-c$/, /^-c./, /^--config(=|$)/, /^--config-env(=|$)/,
  /^--upload-pack(=|$)/, /^-u$/, /^--receive-pack(=|$)/, /^--exec(=|$)/,
  /^--template(=|$)/, /^--separate-git-dir(=|$)/, /^--git-dir(=|$)/, /^--work-tree(=|$)/,
  /^--namespace(=|$)/, /^--exec-path(=|$)/, /^--server-option(=|$)/, /^-o$/,
];

const ok = () => ({ ok: true, reason: "" });
const no = (reason) => ({ ok: false, reason });

/** Split `--flag=value` into its name; a bare value returns null. */
function flagName(arg) {
  if (!arg.startsWith("-")) return null;
  const eq = arg.indexOf("=");
  return eq === -1 ? arg : arg.slice(0, eq);
}

/** Does `host` match one of the patterns (`*.suffix` matches any subdomain of suffix)? */
export function hostAllowed(host, patterns) {
  const h = String(host || "").toLowerCase().replace(/\.$/, "");
  return patterns.some((p) => (p.startsWith("*.") ? h.endsWith(p.slice(1)) && h.length > p.length - 1 : h === p));
}

/**
 * A git argument that names a remote LOCATION must be an https URL on a pinned host with no
 * userinfo. `ok:true, url:false` for an argument that is not a location at all (a ref, a remote
 * name, a directory).
 */
export function checkGitLocation(arg, hosts) {
  const a = String(arg);
  if (/^[a-z][a-z0-9+.-]*::/i.test(a)) return no(`transport helper syntax "${a.split("::")[0]}::" is not allowed`);
  if (/^[\w.-]+@[\w.-]+:/.test(a)) return no("scp-style (ssh) remotes are not allowed — use the https URL");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(a)) return { ok: true, reason: "", url: false };
  let u;
  try {
    u = new URL(a);
  } catch {
    return no(`unparsable URL argument ${JSON.stringify(a)}`);
  }
  if (u.protocol !== "https:") return no(`only https remotes are allowed, got ${u.protocol}`);
  if (u.username || u.password) return no("a URL with credentials in it is not allowed — the bridge supplies them through the credential helper");
  if (!hostAllowed(u.hostname, hosts)) return no(`host ${u.hostname} is not one this tool may authenticate to (${hosts.join(", ")})`);
  return { ok: true, reason: "", url: true };
}

function checkGh(args) {
  const [cmd, sub] = args;
  if (!cmd) return no("gh needs a command");
  if (!(cmd in GH_COMMANDS)) return no(`gh ${cmd} is not allowed through the bridge (allowed: ${Object.keys(GH_COMMANDS).join(", ")})`);
  const subs = GH_COMMANDS[cmd];
  if (subs && !subs.includes(sub)) return no(`gh ${cmd} ${sub ?? ""} is not allowed through the bridge (allowed: ${subs.join(", ")})`.replace(/\s+\(/, " ("));
  // gh's parser also reads combined shorthands — booleans first, then one value flag taking the rest
  // (`-iXPOST`, `-ifbase=main`, `-wRhost/o/r`). Which letter is boolean differs per command (`-f` is
  // --fill on `pr create`, a field on `api`), so only a token whose FIRST letter is a value flag of
  // this command may carry an attached value; any other combination is refused.
  const valueShorts = cmd === "api" ? GH_API_VALUE_SHORTS : "R";
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (/^-[A-Za-z][^=]/.test(a) && !valueShorts.includes(a[1])) {
      return no(`gh short flags combined in "${a}" are not allowed through the bridge — write each flag separately`);
    }
  }
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    const name = flagName(a);
    if (name === "--hostname") return no("gh --hostname is not allowed — the token is for github.com only");
    if (name === "--show-token") return no("gh --show-token is not allowed");
    // A short flag takes its value attached too (`-Rhost/owner/repo`), as gh parses it.
    const attachedR = /^-R[^=]/.test(a) ? a.slice(2) : null;
    if (name === "--repo" || name === "-R" || attachedR !== null) {
      const v = attachedR !== null ? attachedR : a.includes("=") ? a.slice(a.indexOf("=") + 1) : args[i + 1];
      if (typeof v === "string" && v.split("/").length > 2 && !/^github\.com\//i.test(v)) {
        return no(`gh ${name} ${v}: a HOST/OWNER/REPO form must name github.com`);
      }
    }
  }
  if (cmd === "repo" && sub === "fork") {
    // --clone / --remote make gh run git with ITS OWN credential helper — the reason `repo clone` and
    // `pr checkout` are out. Clone through git-gh instead.
    if (!args.includes("--clone=false")) return no("gh repo fork needs --clone=false through the bridge — clone the fork with git-gh");
    if (args.some((a) => /^--(remote|remote-name)(=|$)/.test(a) && a !== "--remote=false")) return no("gh repo fork --remote is not allowed through the bridge — add the remote with plain git");
  }
  if (cmd === "api") {
    const endpoint = ghApiEndpoint(args.slice(1));
    if (endpoint === null) return no("gh api needs an endpoint");
    if (/:\/\//.test(endpoint)) return no("gh api takes a path on api.github.com, not a full URL");
    const write = ghApiWrite(args.slice(1), endpoint);
    if (write) return no(write);
  }
  return ok();
}

/**
 * GraphQL read queries the bridge admits (vc-test B8). A document must be BYTE-EQUAL to one of these, and
 * its fields are exactly `query` plus that query's variables. The one v1 entry is the review-thread count
 * `/ticket-context` reads (`lib/github.mjs` unresolvedThreads); the REST API has no field for it. The two
 * copies change together — allowlist.test.mjs fails when they differ.
 */
export const PINNED_GRAPHQL = Object.freeze({
  reviewThreads: Object.freeze({
    query: "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){reviewThreads(first:100){nodes{isResolved}}}}}",
    variables: Object.freeze(["o", "r", "n"]),
  }),
});

/** gh api flags that take a value (the next argument, unless written as --flag=value). */
/** gh api's one-letter flags that take a value (-i is its only boolean shorthand). */
const GH_API_VALUE_SHORTS = "XFfHqtp";
const GH_API_VALUE_FLAGS = new Set(["-X", "--method", "-F", "--field", "-f", "--raw-field", "-H", "--header", "--input", "-q", "--jq", "-t", "--template", "--cache", "-p", "--preview", "--hostname"]);

/** The first positional argument of `gh api …` — its endpoint — or null. */
/**
 * `gh api` reads only. A write through it would sidestep the sub-command allowlist above (`gh pr merge`
 * is `PUT repos/…/pulls/<n>/merge`), and every write the plugins make has a gh command of its own.
 * GraphQL is out because a mutation is a POST to the same endpoint as a query — except a PINNED_GRAPHQL
 * read, checked byte for byte (checkPinnedGraphql). Field and input flags
 * switch gh to POST unless the method is set to GET explicitly. Returns the refusal, or null. Pure.
 */
export function ghApiWrite(rest, endpoint) {
  if (/^\/?graphql$/i.test(endpoint)) return checkPinnedGraphql(rest);
  let method = null;
  let body = false;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const name = flagName(a);
    const value = () => (a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[i + 1]);
    if (name === "-X" || name === "--method") method = String(value() || "").toUpperCase();
    else if (/^-X./.test(a)) method = a.slice(2).toUpperCase();
    else if (["-f", "-F", "--field", "--raw-field", "--input"].includes(name)) body = true;
    // gh also takes a short flag's value attached: `-fbase=main`, `-Fx=@file`.
    else if (/^-[fF]./.test(a)) body = true;
  }
  if (method && method !== "GET") return `gh api --method ${method} is not allowed through the bridge — gh api reads only; use the gh command for the write`;
  if (body && method !== "GET") return "gh api with -f/-F/--field/--input sends a POST — not allowed through the bridge (add --method GET for query parameters)";
  return null;
}

/**
 * `gh api graphql …` is admitted only as a PINNED_GRAPHQL read: one `query` field byte-equal to a pinned
 * query, each of its variables exactly once, optionally `--jq`. No other flag (a method, a header, an
 * input file), no second positional, and no value starting with `@` (gh reads that file and posts it).
 * Returns the refusal, or null. Pure.
 */
export function checkPinnedGraphql(rest) {
  const FIELD = ["-f", "-F", "--field", "--raw-field"];
  let query = null;
  const vars = new Map();
  let positional = 0;
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const name = flagName(a);
    if (name === null) {
      if (++positional > 1) return `gh api graphql: unexpected argument ${JSON.stringify(a)}`;
      continue;
    }
    if (/^-[fF]./.test(a)) return "gh api graphql: write each field as its own flag (-f name=value)";
    if (name === "--jq" || name === "-q") {
      if (!a.includes("=")) i++;
      continue;
    }
    if (!FIELD.includes(name)) return `gh api graphql: ${name} is not allowed with a pinned query`;
    const field = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[++i];
    const eq = typeof field === "string" ? field.indexOf("=") : -1;
    if (eq < 1) return `gh api graphql: ${name} needs name=value`;
    const [key, value] = [field.slice(0, eq), field.slice(eq + 1)];
    if (value.startsWith("@")) return `gh api graphql: a field value read from a file (${key}=@…) is not allowed`;
    if (key === "query") {
      if (query !== null) return "gh api graphql: query given twice";
      query = value;
    } else {
      if (vars.has(key)) return `gh api graphql: variable ${key} given twice`;
      vars.set(key, value);
    }
  }
  if (query === null) return "gh api graphql needs -f query=<a pinned read query>";
  const pinned = Object.values(PINNED_GRAPHQL).find((p) => p.query === query);
  if (!pinned) return "gh api graphql: the query is not a pinned read query (vc-init PINNED_GRAPHQL) — graphql is allowed only for those";
  for (const k of vars.keys()) if (!pinned.variables.includes(k)) return `gh api graphql: ${JSON.stringify(k)} is not a variable of the pinned query`;
  for (const k of pinned.variables) if (!vars.has(k)) return `gh api graphql: missing variable ${k}`;
  return null;
}

export function ghApiEndpoint(rest) {
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a.startsWith("-")) {
      if (!a.includes("=") && GH_API_VALUE_FLAGS.has(a)) i++;
      continue;
    }
    return a;
  }
  return null;
}

function checkGit(tool, args) {
  const hosts = GIT_HOSTS[tool];
  let i = 0;
  while (args[i] === "-C") {
    if (args[i + 1] === undefined) return no("git -C needs a directory");
    i += 2;
  }
  const cmd = args[i];
  if (!GIT_COMMANDS.includes(cmd)) return no(`git ${cmd ?? "(nothing)"} is not allowed through the bridge (allowed: ${GIT_COMMANDS.join(", ")}; global options: -C <dir> only)`);
  for (const a of args.slice(i + 1)) {
    // `-u` is --upload-pack (runs a command) for clone/fetch, but --set-upstream for push.
    if (a === "-u" && cmd === "push") continue;
    if (GIT_REFUSED_OPTIONS.some((re) => re.test(a))) return no(`git option ${a.split("=")[0]} is not allowed through the bridge`);
    const loc = checkGitLocation(a, hosts);
    if (!loc.ok) return loc;
  }
  return ok();
}

function checkAdo(args) {
  const [cmd] = args;
  if (!cmd || !/^[a-z][a-z-]*$/.test(cmd)) return no("ado needs a command (ado.mjs <command> …)");
  for (let i = 1; i < args.length; i++) {
    const name = flagName(args[i]);
    if (name === "--api-base") {
      const v = args[i].includes("=") ? args[i].slice(args[i].indexOf("=") + 1) : args[i + 1];
      let host = "";
      try {
        host = new URL(String(v)).hostname;
      } catch {
        /* host stays "" */
      }
      if (!/^https:/i.test(String(v)) || !hostAllowed(host, GIT_HOSTS["git-ado"])) {
        return no("ado --api-base must be an https URL on dev.azure.com or *.visualstudio.com");
      }
    }
    if (name === "--org" || name === "--project") {
      const v = args[i].includes("=") ? args[i].slice(args[i].indexOf("=") + 1) : args[i + 1];
      if (typeof v === "string" && /[/@:?#\\]/.test(v)) return no(`ado ${name} must be a bare name, got ${JSON.stringify(v)}`);
    }
  }
  return ok();
}

function checkJira(args) {
  const [cmd] = args;
  if (!cmd || !/^[a-z][a-z-]*$/.test(cmd)) return no("jira needs a command (jira.mjs <command> …)");
  if (args.some((a) => ["--base-url", "--host", "--url"].includes(flagName(a)))) {
    return no("jira's host is pinned to the profile's tracker.baseUrl — it cannot be passed on the command line");
  }
  return ok();
}

function checkDeliver(args) {
  for (let i = 0; i < args.length; i++) {
    if (flagName(args[i]) === "--repo") {
      const v = args[i].includes("=") ? args[i].slice(args[i].indexOf("=") + 1) : args[i + 1];
      if (!/^VirtoCommerce\/[\w.-]+$/.test(String(v ?? ""))) return no("deliver --repo must be a VirtoCommerce/* repository");
    }
  }
  return ok();
}

function checkOnboard(args) {
  const [script] = args;
  if (!ONBOARD_SCRIPTS.includes(script)) return no(`onboard runs one of: ${ONBOARD_SCRIPTS.join(", ")}`);
  return ok();
}

/**
 * vc-loadtest tools: a verb, then only the flags that verb takes, each value matching its shape. The caller
 * never names WHERE the tool acts — no repository, workflow, host or URL: those are the task's pins
 * (parsePins), so an agent's command line can only choose among what the operator trusted.
 */
const RE = Object.freeze({
  profile: /^[a-z][a-z0-9-]{0,40}$/,
  runId: /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
  // A branch name — not HEAD, not a refs/ path, no component starting with "." or ending in ".lock", no final ".". Which ones a run
  // may start from is the task's business (checkPinnedRef): the harness's default branch (the `base` pin, written by
  // /loadtest-init from the clone) or a sprint branch loadtest/sprint-<NN-NN>.
  ref: /^(?!HEAD$)(?!refs\/)(?!.*(?:^|\/)\.)(?!.*\.lock(?:\/|$))(?!.*\.$)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\/$)[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/,
  sprintRef: /^loadtest\/sprint-[0-9]{2}-[0-9]{2}$/,
  sha: /^[0-9a-f]{40}$/,
  // Tightens only (0 < f <= 1): a run can be made to fail on purpose (§11a item 3), never loosened.
  factor: /^(0\.(?=\d*[1-9])\d{1,4}|1(\.0{1,4})?)$/,
  int: /^[0-9]{1,7}$/,
  issueKey: /^[A-Z][A-Z0-9]{0,15}-[0-9]{1,8}$/,
  project: /^[A-Z][A-Z0-9]{0,15}$/,
  sprint: /^[0-9]{2}-[0-9]{2}$/,
  digits: /^[0-9]{1,20}$/,
});
/** A path the tool reads or writes: relative, inside the cwd — never absolute, never `..`, never a URL. */
export function isRelPath(v) {
  const s = String(v ?? "");
  if (!s || s.length > 300 || /[\0\r\n]/.test(s)) return false;
  if (/^[\\/]/.test(s) || /^[A-Za-z]:/.test(s) || /:\/\//.test(s) || s.startsWith("~")) return false;
  return !s.split(/[\\/]/).some((seg) => seg === "..");
}
/** The run folders a loadtest tool may read from or write to — never `.env.local`, the account store or `.git/`. */
export const RUN_DIRS = Object.freeze(["test-results/", ".vc-loadtest/"]);
export function isRunPath(v) {
  const s = String(v ?? "").replace(/\\/g, "/");
  return isRelPath(s) && RUN_DIRS.some((d) => s.startsWith(d) && s.length > d.length);
}
const runPath = { test: isRunPath };
const BOOL = null;
/** tool → verb → flag → value shape (null = a boolean flag) ; `required` lists the flags a verb needs. */
export const LOADTEST_TOOLS = Object.freeze({
  "loadtest-dispatch": {
    run: { flags: { "--profile": RE.profile, "--run-id": RE.runId, "--ref": RE.ref, "--sha": RE.sha, "--threshold-factor": RE.factor, "--debug": BOOL, "--json": BOOL }, required: ["--profile", "--run-id", "--ref", "--sha"],
      // A threshold factor is for a smoke only (§11a item 3): it never touches a judged run. --debug only sends the run
      // to the debug index; the tool decides when a run may go without it (vc-loadtest harness-rules.md §Debug mode).
      together: (seen, values) => (seen.has("--threshold-factor") && values["--profile"] !== "smoke" ? "--threshold-factor is allowed only with --profile smoke" : null) },
  },
  // No --model: the stand script reads the harness's own load-tests/model.json, where the cleanup permission a
  // person wrote lives (§5.1) — a caller must not be able to point it at another file.
  "loadtest-stand": {
    whoami: { flags: { "--json": BOOL }, required: [] },
    check: { flags: { "--profile": RE.profile, "--state-dir": runPath, "--out": runPath, "--unattended": BOOL, "--json": BOOL }, required: [] },
    sales: { flags: { "--state-dir": runPath, "--out": runPath, "--json": BOOL }, required: [] },
    cleanup: { flags: { "--profile": RE.profile, "--state-dir": runPath, "--out": runPath, "--approved-orders": RE.int, "--unattended": BOOL, "--dry-run": BOOL, "--json": BOOL }, required: [],
      // A count a person approved in chat cannot come with an unattended run (§5.1: unattended ⇒ NO-GO).
      together: (seen) => (seen.has("--unattended") && seen.has("--approved-orders") ? "--approved-orders (a person's yes) cannot be combined with --unattended" : null) },
    "clear-carts": { flags: { "--state-dir": runPath, "--out": runPath, "--dry-run": BOOL, "--json": BOOL }, required: [] },
    restore: { flags: { "--golden": runPath, "--state-dir": runPath, "--out": runPath, "--json": BOOL }, required: ["--golden"] },
    restock: { flags: { "--profile": RE.profile, "--state-dir": runPath, "--out": runPath, "--dry-run": BOOL, "--json": BOOL }, required: [] },
    reindex: { flags: { "--out": runPath, "--json": BOOL }, required: [] },
    golden: { flags: { "--out": runPath, "--json": BOOL }, required: ["--out"] },
  },
  "loadtest-publish": {
    "find-issue": { flags: { "--project": RE.project, "--sprint": RE.sprint, "--json": BOOL }, required: ["--project", "--sprint"] },
    comment: { flags: { "--key": RE.issueKey, "--body-file": runPath, "--comment-id": RE.digits, "--run-id": RE.runId, "--json": BOOL }, required: ["--key", "--body-file"] },
    attach: { flags: { "--key": RE.issueKey, "--file": runPath, "--json": BOOL }, required: ["--key", "--file"] },
  },
});

/**
 * The values of a loadtest command's run-folder flags (`--out`, `--state-dir`, `--golden`, `--body-file`, `--file`), for
 * a command line checkArgv has accepted. isRunPath judges them as strings only; the inner side (run.mjs runPathEscape)
 * resolves each through symlinks before the tool starts. Pure.
 */
export function runPathValues(tool, args) {
  const verbs = LOADTEST_TOOLS[tool];
  const [verb, ...rest] = args;
  const spec = verbs && Object.prototype.hasOwnProperty.call(verbs, verb) ? verbs[verb] : null;
  if (!spec) return [];
  const values = [];
  for (let i = 0; i < rest.length; i++) {
    const name = flagName(rest[i]);
    const shape = name !== null && Object.prototype.hasOwnProperty.call(spec.flags, name) ? spec.flags[name] : undefined;
    if (shape === BOOL || shape === undefined) continue;
    const value = rest[i].includes("=") ? rest[i].slice(rest[i].indexOf("=") + 1) : rest[++i];
    if (shape === runPath) values.push(value);
  }
  return values;
}

function checkLoadtest(tool, args) {
  const verbs = LOADTEST_TOOLS[tool];
  const [verb, ...rest] = args;
  if (!verb || !Object.prototype.hasOwnProperty.call(verbs, verb)) return no(`${tool} needs one of: ${Object.keys(verbs).join(", ")}`);
  const { flags, required, together } = verbs[verb];
  if (rest.some((a) => /:\/\//.test(a))) return no(`${tool}: a URL argument is not allowed — the tool's target is pinned in its trusted declaration`);
  const seen = new Set();
  const values = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    const name = flagName(a);
    if (name === null) return no(`${tool} ${verb}: unexpected argument ${JSON.stringify(a)}`);
    if (["--repo", "-R", "--workflow", "--host", "--url", "--base-url", "--api-base", "--pin"].includes(name)) {
      return no(`${tool}: ${name} is not allowed — repository, workflow and host are pins of the trusted declaration`);
    }
    if (!Object.prototype.hasOwnProperty.call(flags, name)) return no(`${tool} ${verb}: unknown flag ${name} (allowed: ${Object.keys(flags).join(", ")})`);
    if (seen.has(name)) return no(`${tool} ${verb}: ${name} given twice`);
    seen.add(name);
    const shape = flags[name];
    if (shape === BOOL) {
      if (a.includes("=")) return no(`${tool} ${verb}: ${name} takes no value`);
      continue;
    }
    const value = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[++i];
    if (typeof value !== "string" || value.startsWith("-") || !shape.test(value)) return no(`${tool} ${verb}: ${name} has an invalid value ${JSON.stringify(value ?? "")}${shape === runPath ? ` (files only under ${RUN_DIRS.join(" or ")})` : ""}`);
    values[name] = value;
  }
  for (const r of required) if (!seen.has(r)) return no(`${tool} ${verb}: ${r} is required`);
  const clash = together ? together(seen, values) : null;
  if (clash) return no(`${tool} ${verb}: ${clash}`);
  return ok();
}

/** The shape of each pin value. */
export const PIN_SHAPES = Object.freeze({
  repo: /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/(?!\.\.?$)[A-Za-z0-9._-]{1,100}$/,
  workflow: /^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.ya?ml$/,
  // The harness's default branch, read from the clone by /loadtest-init (vc-loadtest D-043) — never a sprint branch.
  base: /^(?!loadtest\/)(?!HEAD$)(?!refs\/)(?!.*(?:^|\/)\.)(?!.*\.lock(?:\/|$))(?!.*\.$)(?!.*\.\.)(?!.*\/\/)(?!.*@\{)(?!.*\/$)[A-Za-z0-9][A-Za-z0-9._\/-]{0,99}$/,
  // A DNS name whose last label has a letter (never a bare IP address) — or a loopback stand with its port,
  // `localhost:<port>` / `127.0.0.1:<port>` (vc-loadtest D-040: the local copy of a stand; nothing leaves the machine).
  host: /^(?:(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z0-9-]*[a-z])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?|(?:localhost|127\.0\.0\.1):(?:[1-9]\d{0,3}|[1-5]\d{4}|6[0-4]\d{3}|65[0-4]\d{2}|655[0-2]\d|6553[0-5]))$/,
});
const PINS_OF = Object.freeze({ "loadtest-dispatch": ["repo", "workflow", "base"], loadtest: ["host"], "loadtest-publish": [] });

/**
 * The pins a loadtest task declaration carries after `--inner <group>`: `--pin repo=<owner/name>`, `--pin
 * workflow=<file>.yml` (the workflow that runs the load), `--pin base=<branch>` (the harness's default branch, read
 * from the clone — not an operator's choice, so not a test mode), `--pin host=<hostname>`. They exist only in the
 * trusted declaration —
 * the caller cannot reach this argv — and the inner side hands them to the script itself (VC_LOADTEST_PINS).
 * Any other group takes no argument here. Pure.
 * @returns {{ ok: true, pins: object|null } | { ok: false, reason: string }}
 */
export function parsePins(group, rest = []) {
  if (!LOADTEST_GROUPS.includes(group)) {
    return rest.length ? no(`the ${group} task takes no argument after --inner ${group}`) : { ok: true, reason: "", pins: null };
  }
  const pins = { repo: null, workflow: null, base: null, host: null };
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] !== "--pin") return no(`--inner ${group}: unexpected argument ${JSON.stringify(rest[i])}`);
    const v = rest[++i];
    const eq = typeof v === "string" ? v.indexOf("=") : -1;
    if (eq < 1) return no(`--inner ${group}: --pin needs key=value`);
    const [key, value] = [v.slice(0, eq), v.slice(eq + 1)];
    if (!PINS_OF[group].includes(key)) {
      // A declaration from before vc-init 0.13.0 pinned workflow.run / workflow.export-es and no base.
      const stale = group === "loadtest-dispatch" && key.startsWith("workflow.") ? " — this declaration is from an older vc-loadtest: run /loadtest-init again, then vc-secrets trust" : "";
      return no(`--inner ${group}: the pin ${JSON.stringify(key)} does not belong to this group (allowed: ${PINS_OF[group].join(", ") || "none"})${stale}`);
    }
    if (!PIN_SHAPES[key].test(value)) return no(`--inner ${group}: the pin ${key}=${JSON.stringify(value)} is malformed`);
    if (pins[key] !== null) return no(`--inner ${group}: the pin ${key} is given twice`);
    pins[key] = value;
  }
  if (group === "loadtest-dispatch" && (!pins.repo || !pins.workflow || !pins.base)) {
    return no("the loadtest-dispatch task needs --pin repo=<owner/name>, --pin workflow=<file>.yml and --pin base=<default branch>");
  }
  if (group === "loadtest" && !pins.host) return no("the loadtest task needs --pin host=<stand host>");
  return { ok: true, reason: "", pins };
}

/**
 * Whether a checked loadtest command starts from a branch its task allows: a dispatch `run` only from the pinned
 * `base` (the harness's default branch) or a sprint branch loadtest/sprint-<NN-NN>. checkArgv judged the shape; this
 * needs the trusted pins, so the inner side calls it. Pure.
 */
export function checkPinnedRef(tool, args, pins) {
  // Not judged here: whether --sha is on --ref. That needs the repository; vc-loadtest's dispatch script checks it
  // (the sha must be the head of the ref it dispatches) before it starts the workflow.
  if (tool !== "loadtest-dispatch") return ok();
  const [verb, ...rest] = args;
  if (verb !== "run") return ok();
  let ref = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === "--ref") ref = rest[i + 1];
    else if (rest[i].startsWith("--ref=")) ref = rest[i].slice("--ref=".length);
  }
  if (ref !== null && (ref === pins?.base || RE.sprintRef.test(ref))) return ok();
  return no(`loadtest-dispatch run: --ref ${JSON.stringify(ref ?? "")} is neither the harness's default branch (${pins?.base ?? "no base pin"}) nor a sprint branch loadtest/sprint-<NN-NN>`);
}

/**
 * Check a whole bridge command line.
 * @param {string} tool  one of TOOL_GROUP's keys
 * @param {string[]} args
 * @returns {{ ok: boolean, reason: string }}
 */
export function checkArgv(tool, args) {
  if (!Object.prototype.hasOwnProperty.call(TOOL_GROUP, tool)) {
    return no(`unknown tool ${JSON.stringify(tool)} (known: ${Object.keys(TOOL_GROUP).join(", ")})`);
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) return no("arguments must be strings");
  if (args.some((a) => a.includes("\0"))) return no("an argument holds a NUL byte");
  // A body or a comment legitimately spans lines (gh, ado, jira); a git argument or a script name never does.
  if (["git-gh", "git-ado", "onboard", "deliver", "runner", ...Object.keys(LOADTEST_TOOLS)].includes(tool) && args.some((a) => /[\r\n]/.test(a))) {
    return no("an argument holds a line break");
  }
  switch (tool) {
    case "gh": return checkGh(args);
    case "git-gh":
    case "git-ado": return checkGit(tool, args);
    case "ado": return checkAdo(args);
    case "jira": return checkJira(args);
    case "deliver": return checkDeliver(args);
    case "onboard": return checkOnboard(args);
    case "runner": return checkRunnerShape(args);
    case "loadtest-dispatch":
    case "loadtest-stand":
    case "loadtest-publish": return checkLoadtest(tool, args);
    default: return no(`unknown tool ${tool}`);
  }
}

/**
 * `playwright <lane>` — the outer side of a Playwright MCP lane (option B). It holds no secret and only
 * names which declared vc-secrets server to run, so its one argument is a lane name and nothing else:
 * the lane's CLI flags live in the trusted declaration, never on this command line.
 */
export function checkPlaywright(args) {
  if (!Array.isArray(args) || args.length !== 1 || typeof args[0] !== "string") return no("playwright takes exactly one argument, the lane (chrome, firefox, edge, …)");
  if (!/^[a-z0-9]+$/.test(args[0])) return no(`a lane name is lowercase letters and digits, got ${JSON.stringify(args[0])}`);
  return ok();
}

/** The group a tool belongs to, or null. */
export function groupOf(tool) {
  return Object.prototype.hasOwnProperty.call(TOOL_GROUP, tool) ? TOOL_GROUP[tool] : null;
}

/**
 * May the INNER side for `group` run `tool`? A task holds only its own group's secrets, except
 * `onboard`, which holds every axis's — and runs only the onboarding scripts. A caller that points
 * VC_RUN_ARGV at another group's tool from inside a task is refused, so a task can never be used to
 * hand one axis's token to another axis's tool.
 */
export function toolInGroup(tool, group) {
  return groupOf(tool) === group;
}
