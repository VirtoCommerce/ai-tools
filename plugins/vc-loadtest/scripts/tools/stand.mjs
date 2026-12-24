#!/usr/bin/env node
// scripts/tools/stand.mjs — the `loadtest-stand` bridge tool (the path vc-init's bridge starts, bridge/run.mjs).
//
//   node "$VC_RUN" loadtest-stand whoami [--json]                      the access check /loadtest-init runs
//   node "$VC_RUN" loadtest-stand <check|sales|cleanup|clear-carts|restock|reindex> …   /loadtest-data (stand-verbs.mjs)
//
// Runs ONLY as the inner side of the bridge: each verb's own module checks the pins and reads the passwords.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const isMain = (() => {
  try {
    return !!process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) {
  if (process.argv[2] === "whoami") await import("./stand-whoami.mjs");
  else await (await import("./stand-verbs.mjs")).main();
}
