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
//   stores it in a terminal with the command this prints. No password or token passes through here.
//
// Prints one JSON report and exits 0; 2 = a dependency is missing (vc-init, its bridge, vc-secrets);
// 3 = an answer is refused (a bad URL or login). Node built-ins only.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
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
  return /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host) ? u.origin : null;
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

  // 1. The repository → the code host, and the short profile when there is none (vc-init decides both).
  const min = vcInit(w.vcInit, "profile-minimal.mjs", ["--for", "loadtest", "--repo-url", f["repo-url"]]);
  if (min.code !== 0 || !min.out?.repo) {
    if (min.out?.status === "refused" && /--for/.test(min.out.error || "")) throw new Stop("this vc-init does not know vc-loadtest yet — update vc-init (≥ 0.12.0) and restart Claude Code", 2);
    throw new Stop(min.out?.error || min.text || "vc-init could not read the repository URL", min.code === 2 ? 2 : 3);
  }
  const repo = min.out.repo;
  const created = min.out.status === "created";

  // An existing profile may say this host's token is a session login (gh-cli / az-login), not a stored PAT:
  // vc-loadtest needs a PAT, and changing the profile's auth is /project-init's.
  const axis = repo.host === "github" ? "github" : "ado";
  if (!created && min.out.auth && min.out.auth.mode !== "pat") {
    throw new Stop(`project-profile.json records ${axis === "github" ? "GitHub" : "Azure DevOps"} access as "${min.out.auth.mode || "not used"}", not a stored token — run /project-init and choose a PAT for it, then /loadtest-init again`, 3);
  }

  // 2. vc-loadtest's block, through vc-init's profile-set (the only writer).
  const block = { repo, stand: { url: stand, adminLogin } };
  const set = vcInit(w.vcInit, "profile-set.mjs", ["--merge", `loadtest=${JSON.stringify(block)}`]);
  if (set.code !== 0) throw new Stop(`vc-init did not write the settings: ${set.out?.error || set.text}`, set.code === 2 ? 2 : 3);

  // 3. The token's declaration for that host — the bridge this session runs with is the one the task starts.
  const decl = vcInit(w.vcInit, "write-secrets-decl.mjs", ["--from-profile", "--github-mcp", "none", "--shim", bridge]);
  if (decl.code !== 0 || !decl.out) throw new Stop(`vc-init did not declare the token: ${decl.text}`, 3);

  const secret = axis === "github" ? "github-pat" : "ado-pat";
  const scope = axis === "github"
    ? "a GitHub token with read and write access to the repository's code and Actions workflows"
    : "an Azure DevOps PAT with Code: Read & write on that repository";
  const shim = w.vcSecrets;
  emit({
    status: "ready-for-token",
    repo: { host: repo.host === "github" ? "GitHub" : "Azure Repos", url: repo.url },
    stand: { url: stand, adminLogin },
    profile: created
      ? "project-profile.json written: a short profile for vc-loadtest (other plugins ask for /project-init)"
      : "project-profile.json existed: only its loadtest block changed",
    declarations: decl.out.path,
    bridge,
    token: { secret, scope },
    operatorSteps: [
      `cd "${root}" && node "${shim}" set ${secret}`,
      ...(decl.out.trustNeeded ? [`cd "${root}" && node "${shim}" trust`] : []),
    ],
  });
}

function emit(report, code = 0) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(code);
}

try {
  main();
} catch (e) {
  if (e instanceof Stop) emit({ status: "stopped", error: e.message }, e.code);
  throw e;
}
