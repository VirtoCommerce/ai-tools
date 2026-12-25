#!/usr/bin/env node
// Between a task and the QA tools' /qa-test, in a clone of ai-tools.
//   test-stand.mjs prepare <KEY> --qa <ai-tools clone>              the task's own environment (state.mjs task-env) → an env
//                                                                   the clone knows, with its logins; prints { env }
//   test-stand.mjs result <KEY> --qa <ai-tools clone> --env <env>   the last run's outcome in plain fields
//   test-stand.mjs forget <KEY> --qa <ai-tools clone>               removes what `prepare` wrote, before the environment is released
// Never prints a login or a password.
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readCredentials } from "../lib/env-fill.mjs";
import { readState, taskEnvironmentOf } from "../lib/state.mjs";
import { envFile, envName, outcome, withAccounts } from "../lib/test-stand.mjs";

const USAGE = "usage: test-stand.mjs prepare <KEY> --qa <clone> | result <KEY> --qa <clone> --env <env> | forget <KEY> --qa <clone>";
const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);

function writePrivate(file, text) {
  const tmp = `${file}.buddy.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, file);
}

// The env files of the shared environments are in git: this one must never join them by accident.
function hideFromGit(clone, name) {
  const path = execFileSync("git", ["-C", clone, "rev-parse", "--path-format=absolute", "--git-path", "info/exclude"], { encoding: "utf8" }).trim();
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (!text.split(/\r?\n/).includes(`/${name}`)) appendFileSync(path, `${text && !text.endsWith("\n") ? "\n" : ""}/${name}\n`);
}

let out;
try {
  const { positionals: [cmd, key], values: { qa, env } } = parseArgs({ allowPositionals: true, options: { qa: { type: "string" }, env: { type: "string" } } });
  if (!key || !qa || !["prepare", "result", "forget"].includes(cmd) || (cmd === "result" && !env)) throw new Error(USAGE);
  const clone = resolve(qa);
  if (!existsSync(join(clone, ".claude", "commands", "qa-test.md"))) throw new Error(`${clone} is not a clone of ai-tools`);
  const store = join(clone, "test-accounts.local.json");

  if (cmd === "result") {
    const dirs = execFileSync(process.execPath, [join("scripts", "env", "run-folder.mjs"), "dir", "--ticket", key, "--env", env], { cwd: clone, encoding: "utf8" });
    const folder = dirs.trim().split(/\r?\n/).pop().trim();
    const summary = readJson(join(folder, "summary.json"));
    out = summary ? { ok: true, folder, date: summary.date ?? null, ...outcome(summary) } : { ok: false, reason: "no finished run", folder };
  } else {
    const own = taskEnvironmentOf(key, readState());
    if (!own) throw new Error(`${key} has no environment of its own: a shared one is already known to the QA tools`);
    const name = envName(own.env);
    const file = join(clone, `.env.${name}`);
    if (cmd === "prepare") {
      const creds = readCredentials(own.env);
      if (!creds) throw new Error(`no saved logins for ${own.env}: it was not filled by env-fill.mjs`);
      hideFromGit(clone, `.env.${name}`);
      writeFileSync(file, envFile({ env: name, platform: own.url, storefront: own.storefront }));
      writePrivate(store, `${JSON.stringify(withAccounts(readJson(store), name, creds), null, 2)}\n`);
      out = { ok: true, env: name };
    } else {
      rmSync(file, { force: true });
      const all = readJson(store);
      if (all?.envs?.[name]) {
        delete all.envs[name];
        writePrivate(store, `${JSON.stringify(all, null, 2)}\n`);
      }
      out = { ok: true, forgotten: name };
    }
  }
} catch (err) {
  out = { ok: false, reason: String(err.stderr || err.message).trim() };
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
process.exitCode = out.ok ? 0 : 1;
