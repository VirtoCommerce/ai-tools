#!/usr/bin/env node
// scripts/init.mjs — /loadtest-init, the technical part. Run from the project folder (an empty one is fine).
//
//   node init.mjs --repo-url <url> --stand-url <url> --admin-login <login>
//
// - the code host is read from the repository URL by vc-init (GitHub or Azure Repos; anything else is refused);
// - no project-profile.json yet ⇒ vc-init writes a SHORT one for vc-loadtest (skills/project-init/profile-minimal.mjs:
//   the code host, its token axis, onboarding.complete false); an existing profile is left as it is;
// - vc-loadtest's settings go to the profile's `loadtest` block through vc-init's profile-set.mjs (vc-init is the
//   only writer of the profile);
// - the token for that host is declared in vc-secrets (vc-init write-secrets-decl.mjs --from-profile); the operator
//   stores it in a terminal with the command this prints. Before that, `vc-secrets has` (≥ 0.4.0) is asked whether
//   this project already holds it: a folder not trusted yet gets only `vc-secrets trust` ("needs-trust", and the
//   command runs init again after it); a stored token gets one question, keep it or overwrite it ("token-present").
//   No password or token passes through here: `has` answers yes/no and never reads the value.
//
// Prints one JSON report and exits 0; 2 = cannot go on — relay and stop (a dependency missing or too old: vc-init,
// its bridge, vc-secrets; an unreadable or newer profile; a session-login axis; a vc-init write that failed);
// 3 = an answer is refused (a bad repository URL, stand URL or login) — ask it again. Node built-ins only.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

class Stop extends Error {
  constructor(message, code = 3) {
    super(message);
    this.code = code;
  }
}

const root = resolve(process.env.VC_FIX_HOME || process.cwd());
const home = process.env.HOME || process.env.USERPROFILE || "";
/** The installed vc-init bridge (written by vc-init's install-bridge.mjs). */
const installedBridge = join(home, ".claude", "plugins", "data", "vc-init-ai-tools", "vc-run.mjs");

function parseFlags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith("--")) throw new Stop(`unexpected argument ${JSON.stringify(k)}`);
    const v = argv[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Stop(`${k} needs a value`);
    f[k.slice(2)] = v;
    i++;
  }
  return f;
}

/**
 * The stand URL → its origin, or null. https on a DNS name without a port; or a local copy of a stand on this
 * machine, http(s)://localhost:<port> / 127.0.0.1:<port>. Never an IP address elsewhere, never credentials,
 * never a path that is more than "/". Pure.
 */
export function standOrigin(raw) {
  let u;
  try {
    u = new URL(String(raw || "").trim());
  } catch {
    return null;
  }
  if (u.username || u.password || u.search || u.hash || !["", "/"].includes(u.pathname)) return null;
  const host = u.hostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") return u.port && /^https?:$/.test(u.protocol) ? u.origin : null;
  if (u.protocol !== "https:" || u.port) return null;
  if (/^\d+(\.\d+){3}$/.test(host) || host.startsWith("[")) return null;
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/.test(host) ? u.origin : null;
}

/** An admin login: a user name or an e-mail — no spaces, no control characters. Pure. */
export function validLogin(raw) {
  const s = String(raw || "").trim();
  return /^[^\s"'`\\]{1,128}$/.test(s) ? s : null;
}

/** The bridge this session uses: $VC_RUN when set, else the installed one. */
function bridgePath() {
  const p = process.env.VC_RUN || installedBridge;
  if (!existsSync(p)) throw new Stop(`the vc-init bridge is not installed (${p}) — install the vc-init plugin (/plugin install vc-init@ai-tools), restart Claude Code and run /loadtest-init again`, 2);
  return p;
}

/** What the bridge resolves: vc-init's install root and the vc-secrets shim. */
function where(bridge) {
  const r = spawnSync(process.execPath, [bridge, "--where"], { cwd: root, encoding: "utf8" });
  let w = null;
  try {
    w = JSON.parse(r.stdout);
  } catch {
    w = null;
  }
  if (r.status !== 0 || !w?.vcInit) throw new Stop(`the vc-init bridge did not answer (${(r.stderr || r.stdout || "").trim().slice(0, 200)}) — reinstall vc-init and restart Claude Code`, 2);
  if (!w.vcSecretsPresent || !w.vcSecrets) throw new Stop("vc-secrets is not installed — /plugin install vc-secrets@ai-tools, restart Claude Code and run /loadtest-init again", 2);
  return w;
}

const TOO_OLD = "this vc-init does not know vc-loadtest yet — update vc-init (≥ 0.12.0) and restart Claude Code";

/**
 * Stop before anything is written when the vc-secrets the shim runs has no `has` (older than 0.4.0): the stored-token
 * question would otherwise never be asked, silently. Asked without a name, a vc-secrets that knows the verb lists it
 * in its usage line; one that does not, does not. A plugin loaded with --plugin-dir is never range-checked, so this
 * is the check that holds there too.
 */
function requireHas(shim) {
  const r = spawnSync(process.execPath, [shim, "has"], { cwd: root, encoding: "utf8", timeout: 30_000 });
  const err = String(r.stderr || "");
  if (/usage: vc-secrets <[^>]*\bhas\b/.test(err)) return;
  // Only a usage line without `has` means "too old"; a shim that did not start, timed out or broke says so itself.
  if (/usage: vc-secrets </.test(err)) {
    throw new Stop("this vc-secrets is too old for vc-loadtest (it has no `has`) — update vc-secrets (≥ 0.4.0) and restart Claude Code", 2);
  }
  const last = err.trim().split("\n").pop() || (r.error ? (r.error.code || r.error.message) : `exit ${r.status}`);
  throw new Stop(`vc-secrets did not answer (${last.slice(0, 300)}) — check it with the vc-secrets doctor skill`, 2);
}

/**
 * write-secrets-decl's --github-mcp value: the project's own `servers.github` entry when its declaration has one
 * (kept as it is), else "none" (vc-loadtest adds no GitHub MCP server).
 */
function githubMcpArg() {
  try {
    const gh = JSON.parse(readFileSync(join(root, ".claude", "vc-secrets.local.json"), "utf8"))?.servers?.github;
    if (gh && typeof gh === "object") return JSON.stringify(gh);
  } catch {
    // no declaration yet, or one write-secrets-decl itself will refuse
  }
  return "none";
}

/** Run one of vc-init's onboarding scripts in the project folder: its JSON report and the exit code. */
function vcInit(vcInitRoot, name, args) {
  const r = spawnSync(process.execPath, [join(vcInitRoot, "skills", "project-init", name), ...args], { cwd: root, encoding: "utf8", env: { ...process.env, VC_FIX_HOME: root } });
  let out = null;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    out = null;
  }
  return { code: r.status ?? 1, out, text: (r.stderr || r.stdout || "").trim() };
}

function main() {
  const f = parseFlags(process.argv.slice(2));
  for (const k of ["repo-url", "stand-url", "admin-login"]) if (!f[k]) throw new Stop(`--${k} is required`);
  const stand = standOrigin(f["stand-url"]);
  if (!stand) throw new Stop("the stand URL must be https://<host> (a DNS name, no port, no path), or http://localhost:<port> for a local copy of a stand");
  const adminLogin = validLogin(f["admin-login"]);
  if (!adminLogin) throw new Stop("the admin login must be a user name or an e-mail, without spaces or quotes");

  const bridge = bridgePath();
  const w = where(bridge);
  requireHas(w.vcSecrets);

  // 1. The repository → the code host, and the short profile when there is none (vc-init decides both).
  if (!existsSync(join(w.vcInit, "skills", "project-init", "profile-minimal.mjs"))) throw new Stop(TOO_OLD, 2);
  const min = vcInit(w.vcInit, "profile-minimal.mjs", ["--for", "loadtest", "--repo-url", f["repo-url"]]);
  if (min.code !== 0 || !min.out?.repo) {
    if (min.out?.status === "refused" && /--for/.test(min.out.error || "")) throw new Stop(TOO_OLD, 2);
    // Only a refused repository URL is an answer to ask again (exit 3); a newer schema or an unreadable profile is not.
    if (min.out?.status === "refused") throw new Stop(min.out.error || "vc-init could not read the repository URL", 3);
    throw new Stop(`vc-init could not read or write project-profile.json: ${min.out?.error || min.text || `exit ${min.code}`}`, 2);
  }
  const repo = min.out.repo;
  const created = min.out.status === "created";

  // An existing profile may say this host's token is a session login (gh-cli / az-login), not a stored PAT:
  // vc-loadtest needs a PAT, and changing the profile's auth is /project-init's.
  const axis = repo.host === "github" ? "github" : "ado";
  if (!created && min.out.auth && min.out.auth.mode !== "pat") {
    throw new Stop(`project-profile.json records ${axis === "github" ? "GitHub" : "Azure DevOps"} access as "${min.out.auth.mode || "not used"}", not a stored token — run /project-init and choose a PAT for it, then /loadtest-init again`, 2);
  }

  // 2. vc-loadtest's block, through vc-init's profile-set (the only writer). The values are checked above, so a
  //    refusal here is never an answer to ask again.
  const block = { repo, stand: { url: stand, adminLogin } };
  const set = vcInit(w.vcInit, "profile-set.mjs", ["--merge", `loadtest=${JSON.stringify(block)}`]);
  if (set.code !== 0) throw new Stop(`vc-init did not write the settings: ${set.out?.error || set.text}`, 2);

  // 3. The token's declaration for that host — the bridge this session runs with is the one the task starts.
  //    vc-loadtest needs no GitHub MCP server, but a project onboarded by /project-init may declare one: keep that
  //    entry exactly as it is ("none" would delete it and break the project's .mcp.json server).
  const decl = vcInit(w.vcInit, "write-secrets-decl.mjs", ["--from-profile", "--github-mcp", githubMcpArg(), "--shim", bridge]);
  if (decl.code !== 0 || !decl.out) throw new Stop(`vc-init did not declare the token: ${decl.text}`, 2);

  const secret = axis === "github" ? "github-pat" : "ado-pat";
  const scope = axis === "github"
    ? "a GitHub token with read and write access to the repository's code and Actions workflows"
    : "an Azure DevOps PAT with Code: Read & write on that repository";
  const shim = w.vcSecrets;
  // 4. Is that token already stored for THIS project? Three outcomes, in the order the operator meets them:
  //    - not trusted yet (`has` reason "untrusted"): `has` cannot look, and `set` would refuse too — so the only
  //      step is `vc-secrets trust`; the command runs init again after it, and only then asks about the token;
  //    - stored (true): the command asks once whether to keep it (operatorSteps) or overwrite it (replaceSteps);
  //    - not stored (false), or "unknown" for another reason (a store that did not answer, a trust file that cannot
  //      be read): the `set` command, with no question.
  //    trustNeeded (a launchable in the declaration changed) still adds `trust` ahead of `set` where it applies.
  const { stored, reason, why } = tokenStored(shim, secret);
  const trustStep = `cd "${root}" && node "${shim}" trust`;
  const setStep = `cd "${root}" && node "${shim}" set ${secret}`;
  const trustSteps = decl.out.trustNeeded ? [trustStep] : [];
  const needsTrust = stored === "unknown" && reason === "untrusted";
  // A trust file vc-secrets cannot read, or a `has` refusal with no JSON line: `set` would refuse for the same
  // reason, so printing it helps nobody — stop with vc-secrets' own words. ("store" and "keyvault" go on to `set`:
  // a cold gpg agent is the usual "store", and `set` asks for the passphrase itself.)
  if (stored === "unknown" && (reason === "trust-unreadable" || reason === null)) {
    throw new Stop(`vc-secrets could not say whether ${secret} is stored: ${why || "no answer"}`, 2);
  }
  emit({
    status: needsTrust ? "needs-trust" : (stored === true ? "token-present" : "ready-for-token"),
    repo: { host: repo.host === "github" ? "GitHub" : "Azure Repos", url: repo.url },
    stand: { url: stand, adminLogin },
    profile: created
      ? "project-profile.json written: a short profile for vc-loadtest (other plugins ask for /project-init)"
      : "project-profile.json existed: only its loadtest block changed",
    declarations: decl.out.path,
    bridge,
    // reason / why: vc-secrets' own reason for "unknown" — a closed code and its one-line detail (names and paths,
    // never a value).
    token: { secret, scope, stored, ...(reason ? { reason } : {}), ...(why ? { why } : {}) },
    // token-present: what is left when the stored token is kept (possibly nothing); replaceSteps overwrite it.
    operatorSteps: needsTrust ? [trustStep] : (stored === true ? trustSteps : [...trustSteps, setStep]),
    ...(stored === true ? { replaceSteps: [...trustSteps, setStep] } : {}),
  });
}

/**
 * `vc-secrets has <secret>` in the project folder (vc-secrets ≥ 0.4.0, checked by requireHas): { stored: true |
 * false | "unknown", reason, why }. It answers from the store without reading the value, and only in a checkout
 * trusted for the project's namespace. Anything but a well-formed true/false is "unknown": `reason` is vc-secrets'
 * closed code ("untrusted", "trust-unreadable", "keyvault", "store"; null for a refusal with no JSON line) and `why`
 * the last line it wrote to stderr. Never throws.
 */
function tokenStored(shim, secret) {
  const r = spawnSync(process.execPath, [shim, "has", secret], { cwd: root, encoding: "utf8", timeout: 30_000 });
  let a = null;
  try {
    a = JSON.parse(String(r.stdout || "").trim().split("\n").pop());
  } catch {
    a = null; // no JSON line: a refusal
  }
  if (a?.name === secret && (a.present === true || a.present === false)) return { stored: a.present, reason: null, why: null };
  const reason = a?.name === secret && typeof a.reason === "string" ? a.reason : null;
  const why = String(r.stderr || "").trim().split("\n").pop().replace(/^vc-secrets:\s*/, "").slice(0, 400);
  return { stored: "unknown", reason, why: why || (r.error ? `vc-secrets did not answer (${r.error.code || r.error.message})` : null) };
}

function emit(report, code = 0) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(code);
}

try {
  main();
} catch (e) {
  emit({ status: "stopped", error: e instanceof Stop ? e.message : `unexpected: ${e?.message || e}` }, e instanceof Stop ? e.code : 2);
}
