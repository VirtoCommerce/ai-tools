#!/usr/bin/env node
// cloud/mcp-shim.mjs — installed by init.mjs as ~/.claude/plugins/data/vc-start-ai-tools/portal-mcp.mjs,
// …/deploy-mcp.mjs and (for the optional write task) …/deploy-write.mjs. Its own file name says what it starts:
// cloud/<that name> of the plugin.
//
// The vc-secrets declaration names a command line, and the plugin's own path changes with every version
// (~/.claude/plugins/cache/ai-tools/vc-start/<version>/). So the declaration names this file at a stable path,
// and it finds the CURRENT install at every start: the newest vc-start@ai-tools in Claude Code's install
// registry, else the newest one in this marketplace's plugin cache. A same-named plugin from another
// marketplace is a different publisher's code and is never run. Copied alone, so it imports nothing local.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MARKETPLACE = "ai-tools";
const PLUGIN = "vc-start";
const SERVERS = { "portal-mcp.mjs": "vc-start-cloud", "deploy-mcp.mjs": "vc-start-deploy", "deploy-write.mjs": "vc-start-deploy-write" };
const SELF = path.basename(fileURLToPath(import.meta.url));
const ENTRY = path.join("cloud", SELF);
const HOME = os.userInfo().homedir;

const fail = (m) => {
  fs.writeSync(2, `${SERVERS[SELF] || "vc-start"}: ${m}\n`);
  process.exit(69);
};
if (!SERVERS[SELF]) fail(`this shim is installed as ${SELF}; init installs it as ${Object.keys(SERVERS).join(" or ")}`);
const entryIn = (dir) => (typeof dir === "string" && dir && fs.existsSync(path.join(dir, ENTRY)) ? path.join(dir, ENTRY) : null);
const key = (v) => String(v || "").split("-")[0].split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : -1));
const newer = (a, b) => {
  const [x, y] = [key(a.version), key(b.version)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  return String(a.lastUpdated || "") > String(b.lastUpdated || "");
};
const newest = (rs) => rs.reduce((best, r) => (newer(r, best) ? r : best), rs[0]);

let found = [];
try {
  const reg = JSON.parse(fs.readFileSync(path.join(HOME, ".claude", "plugins", "installed_plugins.json"), "utf8"));
  found = (reg?.plugins?.[`${PLUGIN}@${MARKETPLACE}`] || []).filter((r) => r && entryIn(r.installPath));
} catch {
  // no registry: the cache walk below
}
if (!found.length) {
  const dir = path.join(HOME, ".claude", "plugins", "cache", MARKETPLACE, PLUGIN);
  try {
    found = fs.readdirSync(dir).map((v) => ({ version: v, installPath: path.join(dir, v) })).filter((r) => entryIn(r.installPath));
  } catch {
    // nothing installed
  }
}
if (!found.length) fail(`${PLUGIN}@${MARKETPLACE} is not installed: /plugin install ${PLUGIN}@${MARKETPLACE}, then run its init again`);

const entry = entryIn(newest(found).installPath);
let mod;
try {
  mod = await import(pathToFileURL(entry).href);
} catch (e) {
  fail(`cannot load ${entry}: ${e.message}`);
}
if (typeof mod.main !== "function") fail(`${entry} exports no main(): this shim is newer than the plugin, update ${PLUGIN}`);
await mod.main();
