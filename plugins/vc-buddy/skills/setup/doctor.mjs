#!/usr/bin/env node
// Machine readiness probe for the vc-buddy plugin. Prints one JSON object, always exits 0.
// Usage: node doctor.mjs [--repo <path>] [--module] [--qa <ai-tools clone>]
// `extras`: the other skills Buddy uses and the QA clone; a missing one never makes `ok` false.
// --module: the repo is a vc-module-* clone; the Node toolchain checks (corepack, yarn, deps) are skipped.
import { execFileSync, execSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { extras } from "./extras.mjs";

const TIMEOUT_MS = 10_000;
const DEFAULT_SLUG = "VirtoCommerce/vc-frontend";
const isWin = process.platform === "win32";

const args = process.argv.slice(2);
const repoFlag = args.indexOf("--repo");
const repoValue = repoFlag >= 0 ? args[repoFlag + 1] : undefined;
const repo = repoValue && !repoValue.startsWith("--") ? repoValue : join(homedir(), "vc", "vc-frontend");
const withModule = args.includes("--module");
const qa = args.includes("--qa") ? args[args.indexOf("--qa") + 1] : undefined;

/** Runs a command; returns { ok, out } (plus err on failure). Never throws. */
function run(cmd, cmdArgs, cwd) {
  try {
    const opts = {
      cwd,
      encoding: "utf8",
      timeout: TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    };
    // npm shims (corepack, yarn) are .cmd files on Windows and need a shell; pass one quoted string there.
    const out = isWin
      ? execSync([cmd, ...cmdArgs].map((a) => `"${String(a).replaceAll('"', '\\"')}"`).join(" "), opts)
      : execFileSync(cmd, cmdArgs, opts);
    return { ok: true, out: String(out).trim() };
  } catch (e) {
    return { ok: false, out: String(e?.stdout ?? e?.message ?? "").trim(), err: String(e?.stderr ?? "") };
  }
}

const checks = [];
const add = (id, ok, detail) => checks.push({ id, ok: Boolean(ok), detail: String(detail ?? "") });
const firstLine = (s) => s.split(/\r?\n/)[0] ?? "";

try {
  const hasRepo = existsSync(join(repo, ".git"));
  const cwd = hasRepo ? repo : undefined;

  const git = run("git", ["--version"]);
  add("git", git.ok, git.ok ? firstLine(git.out) : "git not found");

  const node = run("node", ["--version"]);
  const major = Number(/^v?(\d+)/.exec(node.out)?.[1] ?? 0);
  add("node22", node.ok && major >= 22, node.ok ? node.out : "node not found");

  if (!withModule) {
    const corepack = run("corepack", ["--version"]);
    add("corepack", corepack.ok, corepack.ok ? corepack.out : "corepack not found");

    const yarn = run("yarn", ["--version"], cwd);
    add("yarn", yarn.ok, yarn.ok ? yarn.out : "yarn not available");
  }

  const gh = run("gh", ["--version"]);
  add("gh", gh.ok, gh.ok ? firstLine(gh.out) : "gh not found");

  const auth = gh.ok ? run("gh", ["auth", "status"]) : { ok: false, out: "" };
  add("gh-auth", auth.ok, auth.ok ? "signed in" : "not signed in");

  let slug = DEFAULT_SLUG;
  let originOk = false;
  if (hasRepo) {
    const origin = run("git", ["remote", "get-url", "origin"], repo);
    if (origin.ok) {
      const m = /github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i.exec(origin.out);
      if (m) {
        slug = `${m[1]}/${m[2]}`;
        originOk = m[1].toLowerCase() === "virtocommerce";
      }
    }
  }

  let access = { ok: false, out: "" };
  if (gh.ok && auth.ok) access = run("gh", ["api", `repos/${slug}`, "--jq", ".permissions.push"]);
  add("gh-access", access.ok && access.out === "true", `${slug}: push=${access.out || "unknown"}`);

  const mkcert = run("mkcert", ["-version"]);
  add("mkcert", mkcert.ok, mkcert.ok ? mkcert.out : "mkcert not found");

  add("clone", hasRepo && originOk, hasRepo ? `${repo} (${slug})` : `no clone at ${repo}`);

  if (!withModule) add("deps", existsSync(join(repo, "node_modules", ".yarn-state.yml")), join(repo, "node_modules"));

  if (withModule) {
    // Run in the module clone so a global.json SDK pin is honoured.
    const dotnet = run("dotnet", ["--version"], cwd);
    const pinned = /Requested SDK version:\s*(\S+)/.exec(`${dotnet.out}\n${dotnet.err ?? ""}`)?.[1];
    const missing = pinned ? `SDK ${pinned} (global.json) not installed` : "dotnet not found";
    add("dotnet", dotnet.ok, dotnet.ok ? dotnet.out : missing);
  }
} catch (e) {
  const expected = withModule
    ? ["git", "node22", "gh", "gh-auth", "gh-access", "mkcert", "clone", "dotnet"]
    : ["git", "node22", "corepack", "yarn", "gh", "gh-auth", "gh-access", "mkcert", "clone", "deps"];
  for (const id of expected) {
    if (!checks.some((c) => c.id === id)) add(id, false, `not checked: ${e?.message ?? e}`);
  }
}

process.stdout.write(`${JSON.stringify({ ok: checks.every((c) => c.ok), checks, extras: extras({ home: homedir(), repo, qa }) }, null, 2)}\n`);
process.exit(0);
