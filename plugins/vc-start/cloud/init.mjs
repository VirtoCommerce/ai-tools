#!/usr/bin/env node
// cloud/init.mjs — set /vc-start:cloud up on this machine. Idempotent; run it again after an update.
//
//   node cloud/init.mjs            report what is in place and what is missing; writes nothing
//   node cloud/init.mjs --write    also install the shim and add the two declaration entries
//
// What --write changes, and nothing else:
//   1. copies portal-mcp-shim.mjs to ~/.claude/plugins/data/vc-start-ai-tools/portal-mcp.mjs (a stable path
//      the declaration can name across plugin updates);
//   2. adds to YOUR vc-secrets user declaration (~/.claude/vc-secrets.json) the secret `virtocloud-portal-key`
//      ({ backend: local }) and the server `vc-start-cloud`. Only these two keys: an existing entry that is
//      already the same is left alone, a different one is never overwritten (the script stops and says so),
//      every other key of the file is kept as it is, and a file that is not plain JSON is not touched.
// What it never does: store the key (that is `vc-secrets set`, typed by the person, hidden prompt), or edit
// Claude Code's MCP config (it prints the `claude mcp add-json` line; vc-secrets' own rule is to print other
// tools' config rather than write it). The key's value never passes through this script.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HOME = os.userInfo().homedir;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SECRET = "virtocloud-portal-key";
const SERVER = "vc-start-cloud";
const SHIM = path.join(HOME, ".claude", "plugins", "data", "vc-start-ai-tools", "portal-mcp.mjs");
const DECL = path.join(HOME, ".claude", "vc-secrets.json");
const write = process.argv.includes("--write");

const wantSecret = { backend: "local" };
const wantServer = { command: "node", args: [SHIM], env: { VIRTOCLOUD_PORTAL_KEY: `secret:${SECRET}` } };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const say = (s = "") => process.stdout.write(`${s}\n`);
const steps = [];

// vc-secrets: the launcher the MCP entry will run. Its installer prints VC_SECRETS for settings.json; the
// documented default path is the fallback.
const launcher = [process.env.VC_SECRETS, path.join(HOME, ".claude", "plugins", "data", "vc-secrets-ai-tools", "vc-secrets-shim.mjs")]
  .find((p) => p && fs.existsSync(p));
if (!launcher) {
  say("vc-secrets: NOT INSTALLED — /plugin install vc-secrets@ai-tools, run its install skill, restart Claude Code, then run this again.");
  process.exit(2);
}
say(`vc-secrets: ${launcher}`);

// 1. The shim.
const shimSource = fs.readFileSync(path.join(HERE, "portal-mcp-shim.mjs"), "utf8");
const shimNow = fs.existsSync(SHIM) ? fs.readFileSync(SHIM, "utf8") : null;
if (shimNow === shimSource) say(`shim: up to date (${SHIM})`);
else if (write) {
  fs.mkdirSync(path.dirname(SHIM), { recursive: true });
  fs.writeFileSync(SHIM, shimSource, { mode: 0o644 });
  say(`shim: ${shimNow === null ? "installed" : "replaced"} (${SHIM})`);
} else steps.push("install the shim (run this script with --write)");

// 2. The declaration.
let decl = { schemaVersion: 1 };
let declText = null;
if (fs.existsSync(DECL)) {
  declText = fs.readFileSync(DECL, "utf8");
  try {
    decl = JSON.parse(declText);
  } catch {
    say(`declaration: ${DECL} is not plain JSON (comments?) — not touched. Add these two entries by hand:`);
    say(JSON.stringify({ secrets: { [SECRET]: wantSecret }, servers: { [SERVER]: wantServer } }, null, 2));
    process.exit(2);
  }
}
const haveSecret = decl.secrets?.[SECRET];
const haveServer = decl.servers?.[SERVER];
for (const [what, have, want] of [[`secret "${SECRET}"`, haveSecret, wantSecret], [`server "${SERVER}"`, haveServer, wantServer]]) {
  if (have !== undefined && !same(have, want)) {
    say(`declaration: ${DECL} already has a different ${what} — not overwritten. It is:\n${JSON.stringify(have, null, 2)}\nexpected:\n${JSON.stringify(want, null, 2)}`);
    process.exit(2);
  }
}
if (haveSecret && haveServer) say(`declaration: up to date (${DECL})`);
else if (write) {
  const next = { ...decl, schemaVersion: decl.schemaVersion ?? 1, secrets: { ...decl.secrets, [SECRET]: wantSecret }, servers: { ...decl.servers, [SERVER]: wantServer } };
  const tmp = `${DECL}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(DECL), { recursive: true });
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: declText === null ? 0o600 : fs.statSync(DECL).mode & 0o777 });
  fs.renameSync(tmp, DECL);
  say(`declaration: added ${[!haveSecret && `secret "${SECRET}"`, !haveServer && `server "${SERVER}"`].filter(Boolean).join(" and ")} to ${DECL}`);
} else steps.push(`add the secret and the server to ${DECL} (run this script with --write)`);

// 3. Is the key stored? `has` (vc-secrets >= 0.4.0) answers without reading it.
const has = spawnSync(process.execPath, [launcher, "has", SECRET], { encoding: "utf8", timeout: 30_000 });
let stored = "unknown";
try {
  stored = JSON.parse(String(has.stdout).trim().split("\n").pop()).present;
} catch {
  // no JSON line: a refusal (undeclared yet) or a vc-secrets older than 0.4.0
}
const setCmd = `node "${launcher}" set ${SECRET}`;
if (stored === true) say("key: stored");
else if (stored === false) steps.push(`store the portal API key — in a terminal, not in chat (hidden prompt): ${setCmd}`);
else if (haveSecret || write) {
  const why = String(has.stderr || "").trim().split("\n").pop();
  if (/usage: vc-secrets/.test(has.stderr || "")) {
    say("vc-secrets is older than 0.4.0 (no `has`): update it, restart Claude Code, run this again.");
    process.exit(2);
  }
  steps.push(`could not tell whether the key is stored (${why || "no answer"}); if it is not: ${setCmd}`);
} else steps.push(`then store the portal API key in a terminal: ${setCmd}`);

// 4. The MCP entry: printed, never written.
const mcp = JSON.stringify({ command: "node", args: [launcher, "run", SERVER] });
const listed = spawnSync("claude", ["mcp", "get", SERVER], { encoding: "utf8", timeout: 30_000 });
if (listed.status === 0 && String(listed.stdout).includes(SERVER)) say(`MCP server: ${SERVER} is registered`);
else steps.push(`register the MCP server, in a terminal: claude mcp add-json --scope user ${SERVER} '${mcp}'`);

say("");
if (!steps.length) say(`Ready. In a new Claude Code session the ${SERVER} tools (portal_whoami, …) are available; the vc-secrets doctor skill checks the launch.`);
else {
  say("To do:");
  steps.forEach((s, i) => say(`  ${i + 1}. ${s}`));
  say(`  ${steps.length + 1}. restart Claude Code, then call portal_whoami`);
}
