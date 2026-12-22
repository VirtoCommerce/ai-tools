#!/usr/bin/env node
// scripts/init.mjs — /loadtest-init, the technical part. Run from the project folder (an empty one is fine).
//
//   node init.mjs --repo-url <url> --stand-url <url> --admin-login <login> [--run-workflow <f.yml>]
//
// One command, re-run after every operator step: each run goes as far as it can and stops at the first step that
// needs the operator, so a re-run picks up where the last one stopped. No password or token passes through here —
// the operator stores them in a terminal; `vc-secrets has` (≥ 0.4.0) only says whether one is stored.
//
//   1. settings: the code host is read from the repository URL by vc-init (GitHub or Azure Repos); no
//      project-profile.json yet ⇒ vc-init writes a SHORT one; vc-loadtest's block goes through vc-init's
//      profile-set.mjs (vc-init is the only writer of the profile); the code token is declared in vc-secrets;
//   2. trust (needs-trust), then the code token only when `has` says it is not stored (needs-secrets) — the clone needs it;
//   3. the clone: the harness repository's default branch into this folder through the bridge (git-gh / git-ado);
//      an empty repository or one without a harness stops here (generating a harness is not built yet), and so does
//      Azure Repos (running the load on Azure Pipelines is not built yet);
//   4. from the clone: the workflow that runs the load (asked only when the clone does not tell), the default branch
//      (runs start from it or from a sprint branch), the stand name (model.json environment.name), the stand host;
//      the browser lane of the script update (vc-loadtest D-060): config/mcp-playwright-chrome.config.json with recordHar
//      and the .mcp.json entry `vc-secrets run playwright-chrome.loadtest`, both kept out of git (.git/info/exclude);
//      vc-init declares vc-loadtest's tasks with those pins and the lane bound to loadtest-account-password
//      (write-secrets-decl --loadtest, vc-init ≥ 0.14.0) → trust again (needs-trust);
//   5. the stand's passwords (loadtest-admin-password, loadtest-account-password) (needs-secrets);
//   6. the check: what is still missing for the later commands — reported, never written (ready / incomplete).
//
// Every report carries `secrets`: each secret init needs, its purpose and whether it is stored; the command asks once
// per stored secret whether to keep it or overwrite it (`setCommands`).
//
// Exit 0 with a report; 1 = stopped on what the repository holds (no harness, Azure Repos); 2 = cannot go on —
// relay and stop (a dependency missing or too old, an unreadable profile, a session-login axis, a failed write);
// 3 = an answer is refused (a bad repository URL, stand URL, login or workflow) — ask it again. Node built-ins only.
import { parseManifestUrl } from "./lib/stand-versions.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkLane as startLane } from "./lib/lane-check.mjs";
import { SIGN_IN_SECRET, markSignIn, poolUser } from "./lib/sign-in.mjs";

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
  if (host === "localhost" || host === "127.0.0.1") return u.port && u.protocol === "http:" ? u.origin : null;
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

/**
 * The clone leaves out history files over this size (the harness's own files are far smaller; old load results and
 * archives are not). Commits are all fetched: the script update needs the merge-base with the default branch.
 */
const BLOB_LIMIT = "1m";
const TOO_OLD = "this vc-init does not know vc-loadtest yet — update vc-init (≥ 0.14.0) and restart Claude Code";

/** Where the harness keeps its settings, relative to the clone's root. */
const MODEL = join("K6_Platform", "load-tests", "model.json");

/** The script update's browser lane (D-060): its config, its vc-secrets server, the .mcp.json name. */
export const LANE = Object.freeze({ mcpName: "playwright-chrome", server: "playwright-chrome.loadtest", config: join("config", "mcp-playwright-chrome.config.json"), har: "./test-results/chrome/har/session.har" });

/** The lane config: Chromium, isolated, a HAR of every walk (har-scrub masks the sign-in body in it). Pure. */
export function laneConfig() {
  return {
    browser: {
      browserName: "chromium",
      isolated: true,
      launchOptions: { headless: false },
      contextOptions: { viewport: { width: 1920, height: 1080 }, locale: "en-US", recordHar: { path: LANE.har, content: "embed" } },
    },
    outputDir: "./test-results/chrome",
  };
}

/** .mcp.json with the lane entry added or replaced; every other server kept as it is. Pure. */
export function withLaneEntry(mcp, vcSecretsShim) {
  const base = mcp && typeof mcp === "object" ? mcp : {};
  return { ...base, mcpServers: { ...(base.mcpServers || {}), [LANE.mcpName]: { type: "stdio", command: "node", args: [vcSecretsShim, "run", LANE.server] } } };
}

/** The lines .git/info/exclude must hold so the lane and the run folders never show up in the harness's git. */
export const EXCLUDED = Object.freeze([".mcp.json", "config/mcp-playwright-chrome.config.json", "test-results/", ".vc-fix/", ".vc-loadtest/"]);

/** The stand's two passwords: what each is for (shown to the operator) — the stand task binds both (vc-init). */
const STAND_SECRETS = Object.freeze([
  { name: "loadtest-admin-password", purpose: "the stand admin's password (the admin login above)" },
  { name: "loadtest-account-password", purpose: "the password of the load accounts in model.json (the pool k6 signs in with)" },
]);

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

/** A bridge tool in the project folder (the token stays in the bridge): exit code and output. */
function vcRun(bridge, args, timeout = 120_000) {
  const r = spawnSync(process.execPath, [bridge, ...args], { cwd: root, encoding: "utf8", timeout });
  // vc-secrets' note on which install it uses is not the answer: the last other line is, stderr's first.
  const last = (t) => String(t || "").trim().split("\n").filter((l) => l.trim() && !/^vc-secrets: this directory belongs to none of/.test(l)).pop();
  return { code: r.status ?? 1, stdout: r.stdout || "", text: last(r.stderr) || last(r.stdout) || (r.error ? r.error.message : "") };
}

/** git in the folder, without a token (local operations only). */
function git(args) {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (r.status !== 0) throw new Stop(`git ${args[0]} failed: ${(r.stderr || r.stdout).trim().split("\n").pop()}`, 2);
  return r.stdout.trim();
}

/**
 * The stand host pin: the hostname of an https stand; `localhost:<port>` / `127.0.0.1:<port>` for a local copy.
 * standOrigin has already refused anything else. Pure.
 */
export function standPin(origin) {
  const u = new URL(origin);
  return (u.hostname === "localhost" || u.hostname === "127.0.0.1") ? `${u.hostname}:${u.port}` : u.hostname.toLowerCase();
}

/** The workflow that runs the load: inputs profile + runId, run-name "loadtest …". */
export function proposeWorkflows(dir) {
  const wf = join(dir, ".github", "workflows");
  const files = existsSync(wf) ? readdirSync(wf).filter((f) => /\.ya?ml$/.test(f)).sort() : [];
  const text = (f) => readFileSync(join(wf, f), "utf8");
  return {
    run: files.filter((f) => /^\s+profile:/m.test(text(f)) && /^\s+runId:/m.test(text(f)) && /run-name:\s*loadtest /.test(text(f))),
    all: files,
  };
}

/**
 * The repository's default branch, read through the bridge (the token stays there); null for one with no branch.
 * `shape` is vc-init's own PIN_SHAPES.base: a name the dispatch task could not pin stops here, before the clone.
 */
function defaultBranch(bridge, repo, shape) {
  const tool = repo.host === "azure-repos" ? "git-ado" : "git-gh";
  const ls = vcRun(bridge, [tool, "ls-remote", "--symref", repo.url, "HEAD"]);
  if (ls.code !== 0) throw new Stop(`cannot read ${repo.url} through the bridge (${tool}): ${ls.text} — check the token's access to the repository`, 2);
  const branch = /^ref:\s+refs\/heads\/(\S+)\s+HEAD/m.exec(ls.stdout)?.[1] || null;
  if (branch && !shape.test(branch)) throw new Stop(`the repository's default branch ${JSON.stringify(branch)} cannot be a run's base (a loadtest/… branch or an unusual name) — make another branch the default one in the repository settings`, 2);
  return branch;
}

/**
 * Bring the harness repository into this folder through the bridge (the token stays in the bridge). The folder already
 * holds .claude/ and project-profile.json, so it is `git init` + fetch + checkout of the default branch, not `git
 * clone`; the ignore lines vc-init put in a local .gitignore move to .git/info/exclude (vc-init ≥ 0.13.0 reads them
 * there, below `marker`), so no tracked file of the harness is changed. `branch` is the default branch
 * (defaultBranch). Resumable: a clone stopped after `git init` (a failed fetch) is finished by the next run — each
 * step is skipped when it is already done.
 */
function clone(bridge, repo, branch, marker) {
  const tool = repo.host === "azure-repos" ? "git-ado" : "git-gh";
  if (existsSync(join(root, ".git", "index.lock"))) throw new Stop(`.git/index.lock is left from an interrupted git command in this folder — make sure no git runs here, delete that file, then /loadtest-init again`, 2);
  if (headExists()) return restoreCheckout(bridge, tool, branch);
  if (!existsSync(join(root, ".git"))) git(["init", "-q"]);
  const excl = join(root, ".git", "info", "exclude");
  const exclText = existsSync(excl) ? readFileSync(excl, "utf8") : "";
  if (!exclText.split(/\r?\n/).some((l) => l.trim() === marker)) {
    const ignore = join(root, ".gitignore");
    const lines = existsSync(ignore) ? readFileSync(ignore, "utf8") : "";
    mkdirSync(dirname(excl), { recursive: true });
    writeFileSync(excl, `${exclText}\n${marker}\n.vc-loadtest/\n${lines}`);
    if (existsSync(ignore)) unlinkSync(ignore);
  }
  if (spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" }).status !== 0) git(["remote", "add", "origin", repo.url]);
  const ref = `+refs/heads/${branch}:refs/remotes/origin/${branch}`;
  const fetch = vcRun(bridge, [tool, "-C", root, "fetch", `--filter=blob:limit=${BLOB_LIMIT}`, "origin", ref], 1_800_000);
  if (fetch.code !== 0) throw new Stop(`fetch of ${branch} failed: ${fetch.text}`, 2);
  let r = checkout(branch);
  if (r.kind === "missing-object") {
    // A file of the branch is over the limit, and plain git cannot fetch it (the token stays in the bridge): fetch
    // everything, as a clone without the filter would.
    spawnSync("git", ["-C", root, "config", "--unset", "remote.origin.partialclonefilter"], { encoding: "utf8" });
    const full = vcRun(bridge, [tool, "-C", root, "fetch", "--refetch", "origin", ref], 1_800_000);
    if (full.code !== 0) throw new Stop(`fetch of ${branch} failed: ${full.text}`, 2);
    r = checkout(branch);
  }
  if (!r.ok) throw new Stop(`checkout of ${branch} failed: ${r.err}`, 2);
  git(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"]);
  return branch;
}

/** git's own words for a blob the filtered fetch left out (lazy fetching is off). */
const MISSING_OBJECT = /promisor|lazy fetching|unable to read|missing (blob|object)|could not fetch/i;

/**
 * Check out the fetched default branch: { ok } or { ok: false, kind, err } — kind "missing-object" when a file it needs
 * was left out by the fetch filter (lazy fetching is off: plain git has no token, so it would only fail, or ask for
 * one). A checkout an earlier run cut short leaves HEAD unborn and part of the tree on disk as untracked files: those
 * that are byte for byte the branch's own are removed and the checkout is tried again; any other file in the way stops.
 */
function checkout(branch) {
  const run = () => spawnSync("git", ["-C", root, "checkout", "-q", "-b", branch, "--track", `origin/${branch}`],
    { encoding: "utf8", env: { ...process.env, GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" } });
  let r = run();
  if (r.status !== 0 && /would be overwritten/.test(r.stderr || "") && clearPartialCheckout(branch)) r = run();
  if (r.status === 0) return { ok: true };
  spawnSync("git", ["-C", root, "branch", "-q", "-D", branch], { encoding: "utf8" });
  const err = /would be overwritten/.test(r.stderr || "")
    ? "files in this folder stand where the harness's own go, and differ from them — move them away, or run /loadtest-init in an empty folder"
    : (r.stderr || "").trim().split("\n").pop() || `exit ${r.status}`;
  return { ok: false, kind: MISSING_OBJECT.test(r.stderr || "") ? "missing-object" : "other", err };
}

/**
 * Remove the untracked files an interrupted checkout of `branch` wrote — only those whose content is the branch's own
 * blob (`git hash-object` against `ls-tree`). False when nothing was removed, or a file in the way differs (it is the
 * operator's then, and the checkout stops on it).
 */
function clearPartialCheckout(branch) {
  const tree = spawnSync("git", ["-C", root, "ls-tree", "-r", "-z", `origin/${branch}`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (tree.status !== 0) return false;
  const entries = tree.stdout.split("\0").filter(Boolean).map((l) => {
    const tab = l.indexOf("\t");
    const [, type, sha] = l.slice(0, tab).split(" ");
    return { type, sha, path: l.slice(tab + 1) };
  }).filter((e) => e.type === "blob" && existsSync(join(root, e.path)));
  if (!entries.length) return false;
  const hashed = spawnSync("git", ["-C", root, "hash-object", "--stdin-paths"], { input: `${entries.map((e) => e.path).join("\n")}\n`, encoding: "utf8" });
  if (hashed.status !== 0) return false;
  const shas = hashed.stdout.trim().split("\n");
  if (shas.length !== entries.length) return false;
  // git writes a file in place, so the one a kill cut short is a leading part of its blob: that one is ours too.
  // Compared with the content as checkout writes it (smudge and end-of-line filters applied), not the raw blob.
  const cutShort = (e) => {
    const blob = spawnSync("git", ["-C", root, "cat-file", "--filters", `origin/${branch}:${e.path}`], { maxBuffer: 256 * 1024 * 1024, env: { ...process.env, GIT_NO_LAZY_FETCH: "1" } });
    if (blob.status !== 0) return false;
    const have = readFileSync(join(root, e.path));
    return have.length < blob.stdout.length && blob.stdout.subarray(0, have.length).equals(have);
  };
  if (entries.some((e, k) => shas[k] !== e.sha && !cutShort(e))) return false;
  for (const e of entries) unlinkSync(join(root, e.path));
  return true;
}

/**
 * The script update's browser lane in this folder (D-060): the lane config with recordHar, the .mcp.json entry, and the
 * exclude lines that keep both (and the run folders) out of the harness's git. Idempotent: a file already right is not
 * rewritten. The vc-secrets server itself is vc-init's (write-secrets-decl --loadtest).
 */
function writeLane(vcSecretsShim) {
  const cfgPath = join(root, LANE.config);
  const cfgText = `${JSON.stringify(laneConfig(), null, 2)}\n`;
  if (!existsSync(cfgPath) || readFileSync(cfgPath, "utf8") !== cfgText) {
    mkdirSync(dirname(cfgPath), { recursive: true });
    writeFileSync(cfgPath, cfgText);
  }
  const mcpPath = join(root, ".mcp.json");
  let mcp = {};
  if (existsSync(mcpPath)) {
    try {
      mcp = JSON.parse(readFileSync(mcpPath, "utf8"));
    } catch (e) {
      throw new Stop(`.mcp.json is not valid JSON (${e.message}) — fix or delete it, then run /loadtest-init again`, 2);
    }
  }
  const next = `${JSON.stringify(withLaneEntry(mcp, vcSecretsShim), null, 2)}\n`;
  if (!existsSync(mcpPath) || readFileSync(mcpPath, "utf8") !== next) writeFileSync(mcpPath, next);
  const excl = join(root, ".git", "info", "exclude");
  const have = existsSync(excl) ? readFileSync(excl, "utf8") : "";
  const lines = have.split(/\r?\n/).map((l) => l.trim());
  const missing = EXCLUDED.filter((l) => !lines.includes(l));
  if (missing.length) {
    mkdirSync(dirname(excl), { recursive: true });
    writeFileSync(excl, `${have.replace(/\n?$/, "\n")}${missing.join("\n")}\n`);
  }
}

/** What the readiness table says about the lane: declared by vc-init, its config records a HAR, .mcp.json runs it. */
function checkLane(declared) {
  const ok = [];
  const problems = [];
  if ((declared?.servers || []).includes(LANE.server)) ok.push(`the browser lane ${LANE.server} is declared (it types the pool password by name, LOADTEST_ACCOUNT_PASSWORD)`);
  else problems.push(`vc-init did not declare the browser lane ${LANE.server} — update vc-init (≥ 0.14.0), then /loadtest-init again`);
  let cfg = null;
  try { cfg = JSON.parse(readFileSync(join(root, LANE.config), "utf8")); } catch { cfg = null; }
  if (cfg?.browser?.contextOptions?.recordHar?.path) ok.push(`${LANE.config.replace(/\\/g, "/")} records a HAR of every walk`);
  else problems.push(`${LANE.config.replace(/\\/g, "/")} has no recordHar — the script update needs the walk's HAR`);
  let mcp = null;
  try { mcp = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8")); } catch { mcp = null; }
  if ((mcp?.mcpServers?.[LANE.mcpName]?.args || []).includes(LANE.server)) ok.push(`.mcp.json starts ${LANE.mcpName} through vc-secrets (after a restart)`);
  else problems.push(`.mcp.json has no ${LANE.mcpName} entry for ${LANE.server}`);
  return { ok, problems };
}

/** A `.git` with no commit checked out yet: a clone that stopped after `git init` (a failed fetch). */
function unfinishedClone(repoUrl) {
  if (!headExists()) return true;
  // The branch was checked out, but the checkout stopped part way (an interrupted run): the harness's own files are
  // tracked at HEAD and missing from the folder. Only in a clone of the harness's own repository.
  const origin = spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" });
  const norm = (u) => u.trim().replace(/\.git$/, "").toLowerCase();
  if (origin.status !== 0 || norm(origin.stdout) !== norm(repoUrl)) return false;
  return !existsSync(join(root, MODEL)) && spawnSync("git", ["-C", root, "cat-file", "-e", `HEAD:${MODEL.replace(/\\/g, "/")}`], { encoding: "utf8" }).status === 0;
}

/** HEAD of THIS folder's own repository — never of a work tree it sits inside (git walks up past the folder). */
function headExists() {
  if (!existsSync(join(root, ".git"))) return false;
  const top = spawnSync("git", ["-C", root, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  const real = (p) => {
    try {
      return realpathSync.native(p);
    } catch {
      return resolve(p);
    }
  };
  if (top.status !== 0 || real(top.stdout.trim()) !== real(root)) return false;
  return spawnSync("git", ["-C", root, "rev-parse", "--verify", "-q", "HEAD"], { encoding: "utf8" }).status === 0;
}

/** The files tracked at HEAD that are missing from the folder (read from HEAD, not the index, which may be gone). */
function missingFiles() {
  const r = spawnSync("git", ["-C", root, "ls-tree", "-r", "-z", "--name-only", "HEAD"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return r.status === 0 ? r.stdout.split("\0").filter((f) => f && !existsSync(join(root, f))) : [];
}

/**
 * Finish a checkout an earlier run left part way: write back, from HEAD, the tracked files missing from the folder —
 * only those, as literal paths on stdin (no length limit, no pathspec magic), so no file the operator changed is
 * touched. A file the filtered fetch left out cannot be fetched by plain git (no token): then, and only then,
 * everything is fetched through the bridge, as in clone().
 */
function restoreCheckout(bridge, tool, branch) {
  if (existsSync(join(root, ".git", "index.lock"))) throw new Stop(`.git/index.lock is left from an interrupted git command in this folder — make sure no git runs here, delete that file, then /loadtest-init again`, 2);
  const files = missingFiles();
  if (!files.length) return branch;
  // With the index gone, rebuild it from HEAD first: restoring a few paths into an empty index would stage every other
  // tracked file as deleted.
  if (!existsSync(join(root, ".git", "index"))) git(["read-tree", "HEAD"]);
  const put = () => spawnSync("git", ["-C", root, "restore", "--source=HEAD", "--worktree", "--pathspec-from-file=-", "--pathspec-file-nul"],
    { input: `${files.join("\0")}\0`, encoding: "utf8", env: { ...process.env, GIT_LITERAL_PATHSPECS: "1", GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0" } });
  let r = put();
  if (r.status === 0) return branch;
  if (!MISSING_OBJECT.test(r.stderr || "")) throw new Stop(`writing back the harness files missing from this folder failed: ${(r.stderr || "").trim().split("\n").pop()}`, 2);
  spawnSync("git", ["-C", root, "config", "--unset", "remote.origin.partialclonefilter"], { encoding: "utf8" });
  // The branch HEAD is on (a sprint branch, maybe), not only the default one.
  const on = spawnSync("git", ["-C", root, "symbolic-ref", "-q", "--short", "HEAD"], { encoding: "utf8" }).stdout.trim() || branch;
  const full = vcRun(bridge, [tool, "-C", root, "fetch", "--refetch", "origin", `+refs/heads/${on}:refs/remotes/origin/${on}`], 1_800_000);
  if (full.code !== 0) throw new Stop(`fetch of ${on} failed: ${full.text}`, 2);
  r = put();
  if (r.status !== 0) throw new Stop(`the harness files missing from this folder could not be written back from git (${(r.stderr || "").trim().split("\n").pop()}) — move the folder away and run /loadtest-init in an empty one`, 2);
  return branch;
}

/** The secrets init needs, with whether each is stored — `has`, never the value. */
function secretStates(shim, list) {
  return list.map(({ name, purpose }) => ({ name, purpose, ...tokenStored(shim, name) }));
}

/**
 * What a run still misses in model.json and on GitHub: reported, never written. The stand's own settings
 * (cleanup.allow, stockFloor) are checked by the stand-preparation stage when it ships, not here.
 */
function check(bridge, repo, model, workflow) {
  const ok = [];
  const problems = [];
  const sprint = model.sprint;
  const th = sprint ? model.thresholds?.[sprint] : null;
  if (!sprint) problems.push("model.json has no `sprint` — the harness names the current sprint there");
  else if (!th || JSON.stringify(th).includes("null")) problems.push(`model.json thresholds for ${sprint} are not derived yet — sprint runs refuse to start until a person derives and approves them`);
  else ok.push(`model.json: thresholds for ${sprint}`);
  if (repo.host !== "github") return { ok, problems };
  const perm = vcRun(bridge, ["gh", "api", `repos/${repo.name}`, "--jq", ".permissions.push"]);
  if (perm.code === 0 && perm.stdout.trim() === "true") ok.push(`the GitHub token can push to ${repo.name} (the sprint branches)`);
  else problems.push(`the GitHub token cannot push to ${repo.name}${perm.code !== 0 ? ` (${perm.text})` : ""} — the sprint cycle pushes loadtest/sprint-NN-NN`);
  const st = vcRun(bridge, ["gh", "api", `repos/${repo.name}/actions/workflows/${workflow}`, "--jq", ".state"]);
  if (st.code === 0 && st.stdout.trim() === "active") ok.push(`workflow ${workflow} (runs the load) is active on GitHub`);
  else problems.push(`workflow ${workflow} (runs the load) is not readable or not active on GitHub${st.code !== 0 ? ` (${st.text})` : ` (${st.stdout.trim()})`} — the token needs Actions access`);
  return { ok, problems };
}

/**
 * `--suggest`: the answers this folder already holds (project-profile.json's loadtest block), for the form to offer as
 * options. Only the three non-secret values; null for each one missing.
 */
function suggest() {
  let lt = null;
  try {
    lt = JSON.parse(readFileSync(join(root, "project-profile.json"), "utf8")).loadtest || null;
  } catch {
    lt = null;
  }
  const str = (v) => (typeof v === "string" && v ? v : null);
  emit({ status: "suggest", repoUrl: str(lt?.repo?.url), standUrl: str(lt?.stand?.url), adminLogin: str(lt?.stand?.adminLogin), deployManifest: str(lt?.stand?.deployManifest) });
}

/**
 * The secrets the run workflow reads (`secrets.X` and `secrets['X']`, comment lines skipped), against the repository's
 * and the organization's secrets (names only, through the bridge; GitHub keeps names upper-case). A name in neither is
 * `null`, not a failure: it may be an environment secret, which this check does not list.
 */
function repoSecrets(bridge, repo, workflow) {
  const wf = join(root, ".github", "workflows", workflow);
  const text = (existsSync(wf) ? readFileSync(wf, "utf8") : "").split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
  const names = [...new Set([...text.matchAll(/secrets(?:\.([A-Za-z0-9_]+)|\[\s*['"]([A-Za-z0-9_]+)['"]\s*\])/g)].map((m) => (m[1] || m[2]).toUpperCase()))]
    .filter((n) => n !== "GITHUB_TOKEN").sort();
  if (!names.length) return { id: "repo-secrets", ok: true, detail: `${workflow} reads no secret` };
  const listed = (path) => {
    const r = vcRun(bridge, ["gh", "api", path, "--paginate", "--jq", ".secrets[].name"]);
    return r.code === 0 ? new Set(r.stdout.split("\n").map((x) => x.trim().toUpperCase()).filter(Boolean)) : { error: r.text };
  };
  const own = listed(`repos/${repo.name}/actions/secrets`);
  if (own.error) return { id: "repo-secrets", ok: null, detail: `the repository secrets were not checked: the token cannot list them (${own.error})` };
  const org = listed(`repos/${repo.name}/actions/organization-secrets`);
  const lack = names.filter((n) => !own.has(n) && !(org instanceof Set && org.has(n)));
  return lack.length
    ? { id: "repo-secrets", ok: null, detail: `${workflow} reads ${lack.join(", ")}, not found among the repository${org instanceof Set ? " or organization" : ""} secrets — add ${lack.length > 1 ? "them" : "it"} in the repository settings, unless an environment holds ${lack.length > 1 ? "them" : "it"}` }
    : { id: "repo-secrets", ok: true, detail: `the repository holds every secret ${workflow} reads (${names.join(", ")})` };
}

/**
 * The live checks of a ready setup, each { id, ok: true | false | null, detail } (null = could not be checked, not a
 * problem): this folder can write its run folders; the repository holds every secret the run workflow reads (names
 * only, through the bridge); the stand's admin and a pool account sign in, and the storefront answers (`who`: the
 * loadtest-stand bridge tool's whoami, already run by main — the passwords stay in it, each sign-in tried once).
 */
function liveChecks(bridge, repo, workflow, who) {
  const live = [];
  try {
    const dir = join(root, "test-results");
    mkdirSync(dir, { recursive: true });
    const probe = join(dir, `.write-check-${process.pid}`);
    writeFileSync(probe, "");
    unlinkSync(probe);
    live.push({ id: "folder", ok: true, detail: "this folder can write its run folders (test-results/)" });
  } catch (e) {
    live.push({ id: "folder", ok: false, detail: `this folder cannot write test-results/ (${e.code || e.message})` });
  }
  if (repo.host === "github") live.push(repoSecrets(bridge, repo, workflow));
  // One JSON line per check, printed as each is known: what arrived before a timeout still counts. The check is told by
  // its number, never its id: the bridge masks a stand password anywhere in the output, ids included.
  const ID = { 1: "admin", 2: "pool", 3: "storefront" };
  const seen = new Map();
  for (const line of who.stdout.split("\n")) {
    let j = null;
    try {
      j = JSON.parse(line);
    } catch {
      j = null;
    }
    if (j?.check && ID[j.check.n]) seen.set(ID[j.check.n], j.check);
  }
  for (const [id, c] of seen) {
    // A sign-in skipped because a refusal is on record was not checked: null, with the secret to store and retry.
    if (c.onRecord) {
      const next = c.broken ? "fix or delete .vc-loadtest/sign-in-refused.json, then /loadtest-init"
        : c.unknown ? `check that the stand answers, then /loadtest-init --retry-sign-in ${id}`
          : `the password is wrong or the account is locked — check the lock first, then store the right ${SIGN_IN_SECRET[id]} and /loadtest-init --retry-sign-in ${id}`;
      live.push({ id, ok: null, secret: SIGN_IN_SECRET[id], onRecord: true, ...(c.broken ? { broken: true } : c.unknown ? { unknown: true } : { refused: true }), detail: `${c.detail} — ${next}` });
    } else live.push({ id, ok: c.ok === true, detail: c.detail, ...(c.refused ? { refused: true, secret: SIGN_IN_SECRET[id] } : {}), ...(c.unknown ? { unknown: true } : {}), ...(c.code ? { code: c.code } : {}) });
  }
  if (seen.size < 3) {
    live.push({ id: "stand", ok: false, detail: `the sign-ins on the stand may have run, but did not all report: ${who.text || `exit ${who.code}`}` });
  }
  return live;
}

async function main() {
  if (process.argv.slice(2).join(" ") === "--suggest") return suggest();
  const f = parseFlags(process.argv.slice(2));
  const retrySignIn = f["retry-sign-in"] === undefined ? [] : String(f["retry-sign-in"]).split(",").map((x) => x.trim());
  if (retrySignIn.some((id) => !SIGN_IN_SECRET[id])) throw new Stop(`--retry-sign-in takes ${Object.keys(SIGN_IN_SECRET).join(" or ")} (comma-separated): the account whose password the operator has just stored`);
  for (const k of ["repo-url", "stand-url", "admin-login"]) if (!f[k]) throw new Stop(`--${k} is required`);
  const stand = standOrigin(f["stand-url"]);
  if (!stand) throw new Stop("the stand URL must be https://<host> (a DNS name, no port, no path), or http://localhost:<port> for a local copy of a stand");
  const adminLogin = validLogin(f["admin-login"]);
  if (!adminLogin) throw new Stop("the admin login must be a user name or an e-mail, without spaces or quotes");
  // Optional (D-098): the link to the stand's vc-package.json, for the stand check's versions and the updated manifest.
  // Not given ⇒ the stored link is kept; «none» ⇒ cleared ("" — profile-set's --merge is a deep merge, so a left-out key
  // would keep the old link).
  const manifestGiven = f["deploy-manifest"] !== undefined;
  const manifestArg = !manifestGiven || f["deploy-manifest"] === "none" ? null : String(f["deploy-manifest"]);
  if (manifestArg && !parseManifestUrl(manifestArg)) throw new Stop("the stand's deploy manifest must be a link to its vc-package.json: https://github.com/<owner>/<repo>/blob/<branch>/<path>, or https://dev.azure.com/<org>/<project>/_git/<repo>?path=<path>&version=GB<branch> — or none");
  const standBlock = { url: null, adminLogin, ...(manifestGiven ? { deployManifest: manifestArg || "" } : {}) };

  const bridge = bridgePath();
  const w = where(bridge);
  requireHas(w.vcSecrets);
  const decl = join(w.vcInit, "skills", "project-init", "write-secrets-decl.mjs");
  if (!existsSync(join(w.vcInit, "skills", "project-init", "profile-minimal.mjs")) || !existsSync(decl) || !readFileSync(decl, "utf8").includes("--loadtest") || !readFileSync(decl, "utf8").includes("LOADTEST_LANE")) throw new Stop(TOO_OLD, 2);

  // 0. The plugins' npm dependencies (vc-loadtest needs graphql and typescript for the script update): vc-init's install-deps
  // installs the missing ones for every installed plugin of the marketplace; Claude Code installs none itself.
  const deps = spawnSync(process.execPath, [join(w.vcInit, "skills", "project-init", "install-deps.mjs")], { cwd: root, encoding: "utf8", timeout: 600_000 });
  if (deps.status !== 0) throw new Stop(`installing the plugins' npm dependencies failed: ${(deps.stderr || deps.stdout || "").trim().split("\n").pop()} — check the network and npm, then /loadtest-init again`, 2);

  // Nothing can be stored for this folder yet when it holds no vc-secrets declarations (its namespace is new). Every
  // untrusted run gets trust alone; the next run asks `has`, and a token already stored gets its own «use or
  // overwrite» question — `set` is never given for a token nobody checked.
  const firstSetup = !existsSync(join(root, ".claude", "vc-secrets.local.json"));
  // 1. Settings: the code host and the short profile (vc-init decides both), vc-loadtest's block, the code token.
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
  const setBlock = (block) => {
    const set = vcInit(w.vcInit, "profile-set.mjs", ["--merge", `loadtest=${JSON.stringify(block)}`]);
    if (set.code !== 0) throw new Stop(`vc-init did not write the settings: ${set.out?.error || set.text}`, 2);
  };
  standBlock.url = stand;
  setBlock({ repo, stand: standBlock });
  // vc-loadtest needs no GitHub MCP server, but a project onboarded by /project-init may declare one: keep that entry
  // exactly as it is ("none" would delete it). No --loadtest here: tasks declared by an earlier run are kept.
  const declare = (extra = []) => {
    const d = vcInit(w.vcInit, "write-secrets-decl.mjs", ["--from-profile", "--github-mcp", githubMcpArg(), "--shim", bridge, ...extra]);
    if (d.code !== 0 || !d.out) throw new Stop(`vc-init did not write the vc-secrets declarations: ${d.text}`, 2);
    return d.out;
  };
  let declared = declare();

  const shim = w.vcSecrets;
  const codeSecret = {
    name: axis === "github" ? "github-pat" : "ado-pat",
    purpose: axis === "github"
      ? "a GitHub token with read and write access to the repository's code and Actions workflows"
      : "an Azure DevOps PAT with Code: Read & write on that repository",
  };
  const trustStep = `cd "${root}" && node "${shim}" trust`;
  const setCommand = (name) => `cd "${root}" && node "${shim}" set ${name}`;
  const base = {
    repo: { host: repo.host === "github" ? "GitHub" : "Azure Repos", url: repo.url },
    stand: standBlock,
    profile: created
      ? "project-profile.json written: a short profile for vc-loadtest (other plugins ask for /project-init)"
      : "project-profile.json existed: only its loadtest block changed",
    declarations: declared.path,
    bridge,
  };
  // `secrets`: each with stored true | false | "unknown" (+ vc-secrets' reason); setCommands: how to (over)write one.
  const report = (status, extra, code = 0) => emit({ status, ...base, ...extra }, code);
  const needs = (secrets, steps, extra = {}) => report(steps.length === 1 && steps[0] === trustStep ? "needs-trust" : "needs-secrets", {
    secrets: secrets.map(({ name, purpose, stored, reason, why }) => ({ name, purpose, stored, ...(reason ? { reason } : {}), ...(why ? { why } : {}) })),
    setCommands: Object.fromEntries(secrets.map((s) => [s.name, setCommand(s.name)])),
    operatorSteps: steps,
    ...extra,
  });
  // A secret vc-secrets could not answer for (a trust file it cannot read, a refusal): `set` would refuse for the
  // same reason, so printing it helps nobody — stop with vc-secrets' own words. "store" and "keyvault" go on to `set`.
  const unreadable = (s) => s.stored === "unknown" && (s.reason === "trust-unreadable" || s.reason === null);

  // 2. trust, then the code token — the clone needs it.
  const [code] = secretStates(shim, [codeSecret]);
  // Untrusted, vc-secrets cannot say whether the token is stored: trust first, then the next run asks `has` and gives
  // `set` only for a token that is not there. On a first setup the folder's namespace is new (each project folder keeps
  // its own secrets), so the answer is known — `newFolder` lets the command say so instead of "could not check".
  if (code.stored === "unknown" && code.reason === "untrusted") return needs([code], [trustStep], firstSetup ? { newFolder: true } : {});
  if (unreadable(code)) throw new Stop(`vc-secrets could not say whether ${code.name} is stored: ${code.why || "no answer"}`, 2);
  if (code.stored !== true) return needs([code], [...(declared.trustNeeded ? [trustStep] : []), setCommand(code.name)]);

  // 3. The clone (once): the folder becomes the harness's working copy. The default branch is read on every run — it
  // is the `base` a run may start from, and a re-run may find the folder on a sprint branch.
  const { PIN_SHAPES } = await import(pathToFileURL(join(w.vcInit, "bridge", "allowlist.mjs")).href);
  const { LOADTEST_EXCLUDE_MARKER: marker } = await import(pathToFileURL(join(w.vcInit, "skills", "project-init", "lib", "gitignore.mjs")).href);
  if (!PIN_SHAPES?.base || !marker) {
    const lacks = [!PIN_SHAPES?.base && "PIN_SHAPES.base (bridge/allowlist.mjs)", !marker && "LOADTEST_EXCLUDE_MARKER (skills/project-init/lib/gitignore.mjs)"].filter(Boolean).join(" and ");
    throw new Stop(`this vc-init lacks ${lacks}, which vc-loadtest needs — install the released vc-init ≥ 0.13.0 (a pre-release build of 0.13.0 may lack it) and restart Claude Code`, 2);
  }
  const branch = defaultBranch(bridge, repo, PIN_SHAPES.base);
  if (!branch) return report("no-harness", { secrets: [code], message: "the repository has no branches: there is no harness to set up yet. Generating a harness for a client is a separate part, not built yet" }, 1);
  if (existsSync(join(root, ".git"))) {
    const origin = spawnSync("git", ["-C", root, "remote", "get-url", "origin"], { encoding: "utf8" }).stdout.trim();
    // No origin AND no commit is a clone stopped right after `git init`; anything else is someone else's checkout.
    const ours = origin ? origin.replace(/\.git$/, "").toLowerCase() === repo.url.replace(/\.git$/, "").toLowerCase() : !headExists();
    if (!ours) throw new Stop(`this folder is already a git checkout of ${origin || "a local repository with no remote"}, not ${repo.url} — run /loadtest-init in an empty folder`, 2);
  }
  if (!existsSync(join(root, ".git")) || unfinishedClone(repo.url)) clone(bridge, repo, branch, marker);
  if (!existsSync(join(root, MODEL))) return report("no-harness", { secrets: [code], message: `the repository holds no harness yet (no ${MODEL.replace(/\\/g, "/")}). Generating a harness for a client is a separate part, not built yet` }, 1);
  if (repo.host !== "github") return report("stopped", { secrets: [code], error: "Azure Repos: the harness is cloned, but running the load on Azure Pipelines is not built yet" }, 1);

  // 4. From the clone: the run workflow, the default branch, the stand name, the host → vc-loadtest's tasks with their pins.
  let model;
  try {
    model = JSON.parse(readFileSync(join(root, MODEL), "utf8"));
  } catch (e) {
    throw new Stop(`${MODEL} is not valid JSON (${e.message}) — fix it in the harness repository`, 2);
  }
  const found = proposeWorkflows(root);
  if (f["run-workflow"] !== undefined) {
    if (!PIN_SHAPES.workflow.test(f["run-workflow"])) throw new Stop("--run-workflow must be a workflow file name (*.yml)");
    if (!found.all.includes(f["run-workflow"])) throw new Stop(`--run-workflow ${f["run-workflow"]}: no such file in .github/workflows of the clone (it has: ${found.all.join(", ") || "none"}) — ask the operator again`);
  }
  const workflow = f["run-workflow"] || (found.run.length === 1 ? found.run[0] : null);
  if (!workflow) {
    return report("needs-workflow", {
      candidates: found.run.length ? found.run : found.all,
      message: "the clone does not tell which workflow file runs the load — ask the operator, then re-run with --run-workflow <file>",
    }, 3);
  }
  const standName = typeof model.environment?.name === "string" && model.environment.name ? model.environment.name : null;
  if (standName) setBlock({ stand: { name: standName } });
  const pins = { repo: repo.name, workflow, base: branch, host: standPin(stand) };
  // The browser lane first: vc-init builds the lane server from this config (recordHar) when it declares.
  writeLane(w.vcSecrets);
  declared = declare(["--loadtest", JSON.stringify(pins)]);
  if (declared.trustNeeded) {
    // The stand's passwords were declared by this same write: one terminal round for trust and every missing password.
    const pw = secretStates(shim, STAND_SECRETS);
    const toSet = pw.filter((x) => x.stored !== true && !unreadable(x));
    return needs([code, ...pw], [trustStep, ...toSet.map((x) => setCommand(x.name))], { pins });
  }

  // 5. The stand's passwords.
  const passwords = secretStates(shim, STAND_SECRETS);
  const bad = passwords.find(unreadable);
  if (bad) throw new Stop(`vc-secrets could not say whether ${bad.name} is stored: ${bad.why || "no answer"}`, 2);
  if (passwords.some((s) => s.stored === "unknown" && s.reason === "untrusted")) return needs([code, ...passwords], [trustStep]);
  const missing = passwords.filter((s) => s.stored !== true);
  if (missing.length) return needs([code, ...passwords], missing.map((s) => setCommand(s.name)));

  // 6. The check: the settings, then the live checks (repository secrets, sign-ins on the stand, this folder). The
  // stand task runs first: vc-secrets refuses an untrusted one before it signs in anywhere, and a declaration written
  // by an interrupted run was never trusted even though this run did not change it.
  // A refusal on record makes the tool skip that account (it reads the record itself, whoever calls it); the operator
  // lifts it for the one account whose password they have just stored.
  const users = { admin: adminLogin, pool: poolUser(model) };
  try {
    for (const id of retrySignIn) if (users[id]) markSignIn(root, { id, host: pins.host, user: users[id], refused: false });
  } catch (e) {
    throw new Stop(e.message, 2);
  }
  const who = vcRun(bridge, ["loadtest-stand", "whoami", "--json"], 300_000);
  if (who && /is not trusted|changed since you trusted|run "vc-secrets trust"/.test(who.text)) return needs([code, ...passwords], [trustStep], { pins });
  const { ok, problems } = check(bridge, repo, model, workflow);
  const lane = checkLane(declared);
  ok.push(...lane.ok);
  problems.push(...lane.problems);
  const live = liveChecks(bridge, repo, workflow, who);
  // The browser lane of the script update, started once as Claude Code would start it (no sign-in: see lane-check.mjs).
  const front = model.environment?.storefrontUrl;
  if (typeof front === "string" && /^https?:\/\//.test(front) && URL.canParse(front)) live.push({ id: "browser", ...(await startLane(root, LANE.mcpName, front)) });
  else live.push({ id: "browser", ok: null, detail: "the browser lane was not checked: model.json has no valid environment.storefrontUrl" });
  // A sign-in not tried again (a refusal is on record) is not a pass either.
  for (const c of live) if (c.ok === false || c.onRecord) problems.push(c.detail);
  const secrets = [code, ...passwords].map(({ name, purpose, stored }) => ({ name, purpose, stored }));
  return report(problems.length ? "incomplete" : "ready", {
    secrets,
    setCommands: Object.fromEntries(secrets.map((s) => [s.name, setCommand(s.name)])),
    pins,
    standName,
    operatorSteps: [],
    ok,
    problems,
    live,
    restart: "restart Claude Code once, so its sessions see the bridge and the declarations",
    next: problems.length ? null : "/loadtest <NN-NN>",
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
  const why = String(r.stderr || "").trim().split("\n").filter((l) => !/^vc-secrets: this directory belongs to none of/.test(l)).pop()?.replace(/^vc-secrets:\s*/, "").slice(0, 400) || "";
  return { stored: "unknown", reason, why: why || (r.error ? `vc-secrets did not answer (${r.error.code || r.error.message})` : null) };
}

function emit(report, code = 0) {
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exit(code);
}

main().catch((e) => {
  emit({ status: "stopped", error: e instanceof Stop ? e.message : `unexpected: ${e?.message || e}` }, e instanceof Stop ? e.code : 2);
});
