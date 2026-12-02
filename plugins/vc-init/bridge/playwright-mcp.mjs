/**
 * bridge/playwright-mcp.mjs — a Playwright MCP lane whose login passwords never touch a file.
 *
 * A browser agent types a password's NAME (`browser_type(text="ADMIN_PASSWORD")`) and Playwright MCP
 * types the value and masks it in every tool response. Playwright MCP takes those secrets only as a
 * dotenv FILE (`--secrets`, `PLAYWRIGHT_MCP_SECRETS_FILE`) or as `config.secrets` — so this runs the
 * pinned package's own CLI in this process and hands it `config.secrets` from memory.
 *
 * Where the passwords come from, lowest first (each later source wins a name it also has):
 *   - the project's test-account store, `test-accounts.local.json` (scripts/lib/test-accounts.mjs) — the default
 *     since vc-init 0.8.0: every non-production env's passwords as `NAME_<ENV>`, plus `MASTER_PASSWORD`, and — on a
 *     project with ONE env — that env's as the bare `NAME` too. Started straight from `.mcp.json`:
 *       npx -y -p @playwright/mcp@<pin> node ${VC_RUN} --playwright @playwright/mcp@<pin> <lane CLI args>
 *   - a project that has not moved to the store yet: its `.env.local` passwords for the lane's env;
 *   - option B (skills/project-init/lib/passwords.mjs): the vc-secrets server `playwright-<lane>.<env>`, declared by
 *     write-secrets-decl.mjs, runs the same command with `--vc-env <env>` and that env's vc-secrets passwords in its
 *     environment (`ADMIN_PASSWORD: secret:admin-password-<env>`, …).
 * The lane's env is `--vc-env`, else TEST_ENV, .env.test-env, the project's only env, `vcst`. Everything ends up only in
 * this process's memory — no `.env.playwright.local` is generated. An agent types NAME_<ENV> — a `--vc-env` server
 * holds its vc-secrets passwords under that name too (withEnvNames); the bare NAME works on a lane whose env cannot
 * change (a `--vc-env` server, a one-env project). At start the lane leaves a manifest of the names it holds
 * (writeLaneManifest: names + salted fingerprints, no value) in `.vc-fix/lanes/`, which a project hook reads. A production env (ENV_RISK=production) is
 * never held.
 * npx installs the pinned package and puts its `.bin` on PATH; the shim hands over to this file; this
 * file finds the package through PATH, checks its version against the pin, takes every `*PASSWORD` out
 * of the environment (the browser it starts inherits none) and runs the CLI exactly as
 * `@playwright/mcp/cli.js` does, with one addition: a `preAction` hook sets the `secrets` option, which
 * the CLI's config resolution maps to `config.secrets`. Every other flag (`--config`, `--output-dir`,
 * `--isolated`, …) keeps its CLI meaning.
 *
 *   Verified 2026-10-20 on 0.0.77 (Windows, Edge): the field received the value, the `browser_type`
 *   response read `fill(process.env['ADMIN_PASSWORD'])`, and a `browser_evaluate` returning the field
 *   printed `<secret>ADMIN_PASSWORD</secret>` — no value in any response, no file anywhere.
 *
 * A `--secrets` argument and PLAYWRIGHT_MCP_SECRETS_FILE are refused / dropped: they would put a file
 * back. Playwright MCP masks a typed password in its responses, not in the HAR the lane's `recordHar`
 * writes — the sign-in request's body holds the value — so this process, the one place that knows the
 * values, keeps that HAR's directory scrubbed (bridge/har-scrub.mjs): at start, after every HAR write
 * and at exit. The IPv4-first DNS hint gen-mcp gives the other servers through NODE_OPTIONS (#220) is set here
 * in-process, because vc-secrets refuses a NODE_OPTIONS key in a declaration.
 */
import { createHmac, randomBytes } from "node:crypto";
import dns from "node:dns";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, delimiter, join } from "node:path";
import { ENV_NAME_RE, currentEnv, envFilePasswords, isPasswordName } from "../skills/project-init/lib/passwords.mjs";
import { readStore, storeValues } from "../scripts/lib/test-accounts.mjs";
import { configArg, configHarPath, watchHarDirs } from "./har-scrub.mjs";
import { endLane, startLaneWatchdog } from "./lane-watchdog.mjs";

/** The envs a project names: every `.env.<env>` file in its root. Pure-ish (one directory read). */
export function projectEnvs(root, { list = readdirSync } = {}) {
  const NOT_AN_ENV = new Set(["local", "defaults", "backup", "master", "example", "template"]);
  let names = [];
  try { names = list(root); } catch { return []; }
  return names.map((f) => /^\.env\.([a-z0-9_]+)$/.exec(f)?.[1]).filter((e) => e && !NOT_AN_ENV.has(e) && e !== "test");
}

/**
 * Whether `env` is a production stand: ENV_RISK=production in its own `.env.<env>`, or ENV_RISK_<ENV>=production in
 * `.env.local`. A lane never holds a production password (as the ai-tools repo's launcher, combinedEnvCandidates).
 */
export function isProductionEnv(root, env, { read = (p) => readFileSync(p, "utf8") } = {}) {
  const says = (file, key) => {
    try {
      return new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*["']?production["']?\\s*(?:#.*)?$`, "im").test(read(join(root, file)));
    } catch {
      return false;
    }
  };
  const pin = `ENV_RISK_${env.toUpperCase()}`;
  return says(`.env.${env}`, "ENV_RISK") || says(`.env.${env}`, pin) || says(".env.local", pin);
}

/**
 * The passwords a lane takes from the test-account store: every non-production env's (the store's own envs and the
 * project's `.env.<env>` ones) as NAME_<ENV>, and MASTER_PASSWORD. `bare`: the lane's env's also as the bare NAME —
 * only for a lane whose env cannot change under it (see runPlaywrightMcp). Passwords only — a login is no secret.
 * Empty without a store. Throws the store's own error on a malformed file.
 */
export function storeLaneSecrets(root, env, { read = readStore, envs = projectEnvs, production = isProductionEnv, bare = true } = {}) {
  const store = read(root);
  if (!store.exists) return {};
  const out = {};
  const passwordsOf = (e) => Object.entries(storeValues(store, e).values).filter(([k, v]) => v && isPasswordName(k));
  for (const e of new Set([...Object.keys(store.envs), ...envs(root)])) {
    if (production(root, e)) continue;
    for (const [k, v] of passwordsOf(e)) out[`${k}_${e.toUpperCase()}`] = v;
  }
  if (bare && env && !production(root, env)) for (const [k, v] of passwordsOf(env)) out[k] = v;
  if (store.master) out.MASTER_PASSWORD = store.master;
  return out;
}

/**
 * The vc-secrets passwords of a `--vc-env <env>` lane under both names: the bare NAME it is declared as and NAME_<ENV>,
 * the form every other lane and the project's browser rule use — so an agent that types NAME_<ENV> is understood on
 * every lane. Pure.
 */
export function withEnvNames(secrets, env) {
  const out = { ...secrets };
  if (!env) return out;
  const suffix = `_${env.toUpperCase()}`;
  for (const [k, v] of Object.entries(secrets)) if (!k.endsWith(suffix) && k !== "MASTER_PASSWORD") out[`${k}${suffix}`] = v;
  return out;
}

/** The lane's MCP server name (`playwright-chrome`) from its `--config` file (`mcp-playwright-chrome.config.json`), or null. Pure. */
export function laneNameFromArgs(args) {
  const m = /^mcp-(playwright-[a-z0-9-]+)\.config\.json$/.exec(basename(String(configArg(args) || "")));
  return m ? m[1] : null;
}

/** Where a running lane leaves its manifest (the ai-tools repo's scripts/lib/browser-secrets.mjs reads the same). */
export const LANES_DIR = join(".vc-fix", "lanes");

/**
 * Leave this lane's manifest — the names it holds and a salted fingerprint per value, never a value — in
 * `<root>/.vc-fix/lanes/<lane>-<pid>.json`, the format of the ai-tools repo's launcher (browser-secrets.mjs
 * writeLaneManifest), so a project's secret-token hook sees what this lane can type. `vcSecrets`: the names whose value
 * came from vc-secrets — a store that disagrees on one of them is not a stale lane. Returns the path, or null.
 */
export function writeLaneManifest(root, lane, secrets, { envs = [], vcSecrets = [], pid = process.pid } = {}) {
  const dir = join(root, LANES_DIR);
  mkdirSync(dir, { recursive: true });
  const salt = randomBytes(16).toString("hex");
  const fp = (v) => createHmac("sha256", salt).update(String(v)).digest("hex").slice(0, 24);
  const names = Object.fromEntries(Object.keys(secrets).sort().map((n) => [n, fp(secrets[n])]));
  const file = join(dir, `${lane}-${pid}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ lane, pid, startedAt: new Date().toISOString(), envs, salt, names, source: "vc-init", vcSecrets: [...vcSecrets].sort() }, null, 2)}\n`);
  renameSync(tmp, file);
  return file;
}

const SPEC_RE = /^@playwright\/mcp@(\d+\.\d+\.\d+(?:-[\w.]+)?)$/;

/** The pinned version of an `@playwright/mcp@<x.y.z>` spec, or null. Pure. */
export function pinnedVersion(spec) {
  return SPEC_RE.exec(String(spec || ""))?.[1] ?? null;
}

/**
 * The env of a `NAME_<ENV>` password key (a password name, then an env suffix — what an every-env lane server binds,
 * --vc-all-envs), lower-cased; null for any other key. Pure.
 */
export function suffixedEnv(k) {
  for (const { index } of String(k).matchAll(/_/g)) {
    const suffix = k.slice(index + 1);
    if (isPasswordName(k.slice(0, index)) && /^[A-Z0-9_]+$/.test(suffix)) return suffix.toLowerCase();
  }
  return null;
}

/**
 * Split the environment: the passwords to hand Playwright MCP, and the environment to keep. Every key
 * that mentions PASSWORD leaves the environment, suffixed ones (another env's) included; only bare
 * password names with a value become secrets — and, with `suffixed` (an every-env server), NAME_<ENV> ones. Pure.
 * @returns {{ secrets: Record<string,string>, env: Record<string,string>, dropped: string[] }}
 */
export function takePasswords(source, { suffixed = false } = {}) {
  const secrets = {};
  const env = {};
  const dropped = [];
  const isSuffixed = (k) => suffixedEnv(k) !== null;
  for (const [k, v] of Object.entries(source || {})) {
    if (/PASSWORD/i.test(k) || k.toUpperCase() === "PLAYWRIGHT_MCP_SECRETS_FILE") {
      dropped.push(k);
      if ((isPasswordName(k) || (suffixed && isSuffixed(k))) && typeof v === "string" && v.length) secrets[k] = v;
      continue;
    }
    env[k] = v;
  }
  return { secrets, env, dropped };
}

/**
 * The installed `@playwright/mcp` of exactly `version`, found through PATH: npx puts
 * `<cache>/node_modules/.bin` there, and the package sits at `.bin/../@playwright/mcp`. First match in
 * PATH order — npx prepends its own. Returns the package directory or null.
 */
export function findPackage(pathValue, version, { exists = existsSync, read = (p) => readFileSync(p, "utf8") } = {}) {
  for (const dir of String(pathValue || "").split(delimiter).filter(Boolean)) {
    const pkg = join(dir, "..", "@playwright", "mcp");
    const manifest = join(pkg, "package.json");
    if (!exists(manifest)) continue;
    try {
      if (JSON.parse(read(manifest)).version === version) return pkg;
    } catch {
      /* not a readable manifest — keep looking */
    }
  }
  return null;
}

/** Why these CLI args may not run here, or null. Pure. */
export function refusal(args) {
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) return "arguments must be strings";
  if (args.some((a) => a === "--secrets" || a.startsWith("--secrets="))) return "--secrets names a password file; the passwords come from vc-secrets here";
  if (args.some((a) => a === "--port" || a.startsWith("--port="))) return "--port would serve this lane over HTTP; it runs on stdio only";
  return null;
}

function say(message) {
  process.stderr.write(`vc-run playwright: ${message}\n`);
}

/**
 * Run the lane. `argv` = [<spec>, ...CLI args]. Resolves once the server is up (it then lives on stdin).
 * @returns {Promise<number|undefined>}  an exit code when it could not start, else undefined
 */
export async function runPlaywrightMcp(argv) {
  const [spec, ...args] = argv;
  const version = pinnedVersion(spec);
  if (!version) {
    say(`the first argument must be the pinned package (@playwright/mcp@x.y.z), got ${JSON.stringify(spec)}`);
    return 64;
  }
  let env = null;
  // --vc-all-envs: the every-env server (write-secrets-decl.mjs) — vc-secrets hands every env's passwords as NAME_<ENV>.
  const allEnvs = args[0] === "--vc-all-envs";
  if (allEnvs) args.splice(0, 1);
  if (args[0] === "--vc-env") {
    env = args[1];
    args.splice(0, 2);
    if (!ENV_NAME_RE.test(String(env || ""))) {
      say(`--vc-env needs an environment name ([a-z0-9_]+), got ${JSON.stringify(env)}`);
      return 64;
    }
  }
  const why = refusal(args);
  if (why) {
    say(`refused — ${why}`);
    return 64;
  }
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
  const pkg = findPackage(process.env[pathKey], version);
  if (!pkg) {
    say(`@playwright/mcp@${version} is not on PATH — start this through npx -p @playwright/mcp@${version} (the vc-secrets declaration does)`);
    return 69;
  }
  const { secrets: fromVcSecrets, dropped } = takePasswords(process.env, { suffixed: allEnvs });
  for (const k of dropped) delete process.env[k];
  // The lane's env: --vc-env (a vc-secrets server's), else what the session resolves (a one-env project: that env).
  const root = process.cwd();
  const envs = projectEnvs(root);
  const laneEnv = env || currentEnv(root, envs);
  // Bare NAMEs only where the env cannot change under the lane: a --vc-env server, or a project with one env. Otherwise
  // a session that switches env (env:use, a command's env argument) would type the start env's password on another
  // stand — there, the agent types NAME_<ENV>.
  const bare = !!env || envs.length <= 1;
  let fromStore;
  try {
    fromStore = storeLaneSecrets(root, laneEnv, { bare });
  } catch (e) {
    // A vc-secrets lane takes every password from vc-secrets: a broken store must not keep it from starting.
    if (!env) {
      say(`cannot read the test-account store: ${e?.message || e}`);
      return 78;
    }
    say(`test-account store not read (${e?.message || e}) — this lane's passwords come from vc-secrets`);
    fromStore = {};
  }
  // A project that has not moved to the store keeps passwords in .env.local; the store beats it, vc-secrets beats both.
  let fromFile = {};
  try {
    fromFile = envFilePasswords(readFileSync(join(root, ".env.local"), "utf8"), laneEnv);
  } catch {
    /* no .env.local */
  }
  // The every-env server is handed every declared env's passwords: a production env's stay out, as in the store path.
  if (allEnvs) {
    for (const k of Object.keys(fromVcSecrets)) {
      const e = suffixedEnv(k);
      if (e && isProductionEnv(root, e)) {
        delete fromVcSecrets[k];
        say(`${k} not held: ${e} is a production env (ENV_RISK=production)`);
      }
    }
  }
  const vcSecrets = withEnvNames(fromVcSecrets, env);
  const secrets = { ...fromFile, ...fromStore, ...vcSecrets };
  if (!Object.keys(secrets).length) say("started without a password — the agent cannot log in on this lane: fill test-accounts.local.json (or, for vc-secrets lanes, vc-secrets doctor)");
  const lane = laneNameFromArgs(args);
  if (lane) {
    try {
      writeLaneManifest(root, lane, secrets, { envs: [...new Set([laneEnv, ...envs])].filter((e) => e && Object.keys(secrets).some((k) => k.endsWith(`_${e.toUpperCase()}`))).sort(), vcSecrets: Object.keys(vcSecrets) });
      process.on("exit", () => {
        try { rmSync(join(root, LANES_DIR, `${lane}-${process.pid}.json`), { force: true }); } catch { /* best effort */ }
      });
    } catch (e) {
      say(`lane manifest not written (${e?.message || e}) — a project hook that reads it will not see this lane's names`);
    }
  }
  return startPlaywrightMcp({ pkg, version, args, secrets, say });
}

/**
 * Start the pinned package's own CLI in this process with `secrets` ({ NAME: value }) as `config.secrets`, keeping the
 * lane's HAR scrubbed of their values. Shared by `runPlaywrightMcp` (vc-secrets) and a project's own launcher that
 * reads its passwords elsewhere (ai-tools: scripts/lanes/playwright-lane.mjs, the test-account store). `pkg`: the
 * package directory (`findPackage`); `args` must pass `refusal`. Resolves once the server is up.
 * @returns {Promise<undefined>}
 */
export async function startPlaywrightMcp({ pkg, version, args, secrets, say: tell = say }) {
  // The lane's HAR holds the sign-in request: take the values (and any password-named field) out of it.
  const har = configHarPath(configArg(args) || "", process.cwd());
  if (har) {
    watchHarDirs([har], {
      secrets: Object.values(secrets),
      onResult: (file, r) => {
        if (r.status === "scrubbed") tell(`masked ${r.masked} secret value(s) in ${file}`);
        else if (r.status === "error") tell(`could not scrub ${file}: ${r.error}`);
      },
    });
  }
  try {
    dns.setDefaultResultOrder("ipv4first");
  } catch {
    /* Node without the API — the default order is fine */
  }
  // A lane does not outlive its session: it ends itself when the process above it is gone or when nothing has used it
  // for VC_LANE_IDLE_HOURS (bridge/lane-watchdog.mjs). Watching starts before the server so the idle clock covers the
  // whole life of the lane.
  startLaneWatchdog({ tell, onExpire: () => endLane() });
  // The package's own cli.js, plus the hook. Resolved from the package so it gets ITS playwright-core.
  const req = createRequire(join(pkg, "package.json"));
  const { program } = req("playwright-core/lib/utilsBundle");
  const { tools } = req("playwright-core/lib/coreBundle");
  const p = program.version(`Version ${version}`).name("Playwright MCP");
  tools.decorateMCPCommand(p, version);
  p.hook("preAction", (cmd) => {
    cmd.setOptionValue("secrets", secrets);
  });
  await program.parseAsync([process.argv[0], "playwright-mcp", ...args]);
  return undefined;
}
