#!/usr/bin/env node
// cloud/init.mjs — set /vc-start:cloud up on this machine. Idempotent; run it again after an update.
//
//   node cloud/init.mjs [portal|deploy]            report what is in place and what is missing; writes nothing
//   node cloud/init.mjs [portal|deploy] --write    also install the shims and add the declaration entries
//
// Two MCP servers, set up independently (no argument = both):
//   portal  vc-start-cloud   the VirtoCloud portal (create an environment); secret virtocloud-portal-key
//   deploy  vc-start-deploy  the deploy repository vc-deploy-dev (environment branches); secret
//                            vc-deploy-dev-read-token — a READ-ONLY GitHub token. Its writes go through `gh` on the
//                            person's own login, so it also checks `gh auth status`.
//
// What --write changes, and nothing else:
//   1. copies mcp-shim.mjs to ~/.claude/plugins/data/vc-start-ai-tools/<portal|deploy>-mcp.mjs (a stable path the
//      declaration can name across plugin updates; the file name says which server the shim starts);
//   2. adds to YOUR vc-secrets user declaration (~/.claude/vc-secrets.json) each server's secret
//      ({ backend: local }) and server entry. Only those keys: an entry that is already the same is left alone, a
//      different one is never overwritten (the script stops and says so), every other key of the file is kept as
//      it is, and a file that is not plain JSON is not touched.
// What it never does: store a secret (that is `vc-secrets set`, typed by the person, hidden prompt), sign gh in,
// or edit Claude Code's MCP config (it prints the `claude mcp add-json` line; vc-secrets' own rule is to print
// other tools' config rather than write it). No secret value ever passes through this script.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOME = os.userInfo().homedir;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(HOME, ".claude", "plugins", "data", "vc-start-ai-tools");
const DECL = path.join(HOME, ".claude", "vc-secrets.json");
const write = process.argv.includes("--write");

const PARTS = {
  portal: {
    server: "vc-start-cloud", secret: "virtocloud-portal-key", envVar: "VIRTOCLOUD_PORTAL_KEY", shim: "portal-mcp.mjs",
    what: "the VirtoCloud portal API key (portal.virtocommerce.cloud → your profile → API key)", firstTool: "portal_whoami",
  },
  deploy: {
    server: "vc-start-deploy", secret: "vc-deploy-dev-read-token", envVar: "VC_DEPLOY_READ_TOKEN", shim: "deploy-mcp.mjs",
    what: "a READ-ONLY fine-grained GitHub token on VirtoCommerce/vc-deploy-dev (Contents, Actions, Pull requests: read)", firstTool: "deploy_env_status",
  },
};
const picked = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const bad = picked.filter((p) => !PARTS[p]);
if (bad.length) {
  process.stdout.write(`unknown part ${bad.join(", ")}: expected portal, deploy or nothing (both)\n`);
  process.exit(2);
}
const parts = (picked.length ? picked : Object.keys(PARTS)).map((k) => ({ key: k, ...PARTS[k] }));

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const say = (s = "") => process.stdout.write(`${s}\n`);
const steps = [];

// vc-secrets: the launcher the MCP entries run. Its installer prints VC_SECRETS for settings.json; the documented
// default path is the fallback.
const launcher = [process.env.VC_SECRETS, path.join(HOME, ".claude", "plugins", "data", "vc-secrets-ai-tools", "vc-secrets-shim.mjs")]
  .find((p) => p && fs.existsSync(p));
if (!launcher) {
  say("vc-secrets: NOT INSTALLED — /plugin install vc-secrets@ai-tools, run its install skill, restart Claude Code, then run this again.");
  process.exit(2);
}
say(`vc-secrets: ${launcher}`);

// 1. The shims.
const shimSource = fs.readFileSync(path.join(HERE, "mcp-shim.mjs"), "utf8");
for (const p of parts) {
  const at = path.join(DATA, p.shim);
  const now = fs.existsSync(at) ? fs.readFileSync(at, "utf8") : null;
  if (now === shimSource) say(`shim ${p.server}: up to date (${at})`);
  else if (write) {
    fs.mkdirSync(DATA, { recursive: true });
    fs.writeFileSync(at, shimSource, { mode: 0o644 });
    say(`shim ${p.server}: ${now === null ? "installed" : "replaced"} (${at})`);
  } else steps.push(`install the ${p.server} shim (run this script with --write)`);
}

// 2. The declaration.
let decl = { schemaVersion: 1 };
let declText = null;
const want = Object.fromEntries(parts.map((p) => [p.key, {
  secret: { backend: "local" },
  server: { command: "node", args: [path.join(DATA, p.shim)], env: { [p.envVar]: `secret:${p.secret}` } },
}]));
if (fs.existsSync(DECL)) {
  declText = fs.readFileSync(DECL, "utf8");
  try {
    decl = JSON.parse(declText);
  } catch {
    say(`declaration: ${DECL} is not plain JSON (comments?) — not touched. Add these entries by hand:`);
    say(JSON.stringify({ secrets: Object.fromEntries(parts.map((p) => [p.secret, want[p.key].secret])), servers: Object.fromEntries(parts.map((p) => [p.server, want[p.key].server])) }, null, 2));
    process.exit(2);
  }
}
const missing = [];
for (const p of parts) {
  for (const [kind, name, have, w] of [["secret", p.secret, decl.secrets?.[p.secret], want[p.key].secret], ["server", p.server, decl.servers?.[p.server], want[p.key].server]]) {
    if (have === undefined) missing.push({ kind, name, value: w });
    else if (!same(have, w)) {
      say(`declaration: ${DECL} already has a different ${kind} "${name}" — not overwritten. It is:\n${JSON.stringify(have, null, 2)}\nexpected:\n${JSON.stringify(w, null, 2)}`);
      process.exit(2);
    }
  }
}
if (!missing.length) say(`declaration: up to date (${DECL})`);
else if (write) {
  const next = { ...decl, schemaVersion: decl.schemaVersion ?? 1, secrets: { ...decl.secrets }, servers: { ...decl.servers } };
  for (const m of missing) next[m.kind === "secret" ? "secrets" : "servers"][m.name] = m.value;
  const tmp = `${DECL}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(DECL), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: declText === null ? 0o600 : fs.statSync(DECL).mode & 0o777 });
  fs.renameSync(tmp, DECL);
  say(`declaration: added ${missing.map((m) => `${m.kind} "${m.name}"`).join(", ")} to ${DECL}`);
} else steps.push(`add ${missing.map((m) => `${m.kind} "${m.name}"`).join(", ")} to ${DECL} (run this script with --write)`);
const declared = (p) => write || (decl.secrets?.[p.secret] !== undefined);

// 3. Are the secrets stored? `has` (vc-secrets >= 0.4.0) answers without reading them.
for (const p of parts) {
  const has = spawnSync(process.execPath, [launcher, "has", p.secret], { encoding: "utf8", timeout: 30_000 });
  let stored = "unknown";
  try {
    stored = JSON.parse(String(has.stdout).trim().split("\n").pop()).present;
  } catch {
    // no JSON line: a refusal (undeclared yet) or a vc-secrets older than 0.4.0
  }
  const setCmd = `node "${launcher}" set ${p.secret}`;
  if (stored === true) say(`${p.secret}: stored`);
  else if (stored === false) steps.push(`store ${p.what} — in a terminal, not in chat (hidden prompt): ${setCmd}`);
  else if (declared(p)) {
    if (/usage: vc-secrets/.test(has.stderr || "")) {
      say("vc-secrets is older than 0.4.0 (no `has`): update it, restart Claude Code, run this again.");
      process.exit(2);
    }
    const why = String(has.stderr || "").trim().split("\n").pop();
    steps.push(`could not tell whether ${p.secret} is stored (${why || "no answer"}); if it is not: ${setCmd}`);
  } else steps.push(`then store ${p.what} in a terminal: ${setCmd}`);
}

// 4. gh, for the deploy writes: signed in on its own (keyring) login, the way the server runs it.
if (parts.some((p) => p.key === "deploy")) {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  const st = spawnSync("gh", ["auth", "status", "--hostname", "github.com"], { encoding: "utf8", timeout: 30_000, env });
  if (st.error?.code === "ENOENT") steps.push("install the GitHub CLI (gh): the deploy writes go through it");
  else if (st.status !== 0) steps.push("sign the GitHub CLI in (`gh auth login`) as an account with write on VirtoCommerce/vc-deploy-dev — without it the deploy tools only read");
  else say("gh: signed in (write access is checked on each write)");
}

// 5. The MCP entries: printed, never written.
for (const p of parts) {
  const listed = spawnSync("claude", ["mcp", "get", p.server], { encoding: "utf8", timeout: 30_000 });
  if (listed.status === 0 && String(listed.stdout).includes(p.server)) say(`MCP server: ${p.server} is registered`);
  else steps.push(`register the MCP server, in a terminal: claude mcp add-json --scope user ${p.server} '${JSON.stringify({ command: "node", args: [launcher, "run", p.server] })}'`);
}

say("");
if (!steps.length) say(`Ready. In a new Claude Code session the ${parts.map((p) => p.server).join(" and ")} tools are available; the vc-secrets doctor skill checks the launch.`);
else {
  say("To do:");
  steps.forEach((s, i) => say(`  ${i + 1}. ${s}`));
  say(`  ${steps.length + 1}. restart Claude Code, then call ${parts.map((p) => p.firstTool).join(" / ")}`);
}
