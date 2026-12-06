// scripts/lib/history.mjs — the run history: the ONE module that knows where it lives (spec §2.4 [decided]).
//
// The history is the harness repository's `loadtest-history` branch, one folder per run, JSON files only
// (report.html stays a Jira attachment). Locally it is a git worktree of that branch at .vc-loadtest/history/
// inside the harness clone. Reading needs only that folder; refreshing it is `git-gh fetch` and writing is one
// local commit plus `git-gh push origin HEAD:loadtest-history` — both through the bridge's shared allowlist, no
// new rights, never a force-push (the branch rule forbids it, and nothing here asks for it). Move the history
// elsewhere and only this file changes.
//
// Layout on the branch:
//   lines/<line>/<runId>/run.json        the harness's run.json + the plugin's resetId and stand label
//   lines/<line>/<runId>/summary.json    as the harness wrote it
//   lines/<line>/<runId>/stand.json      the /loadtest-stand summary (deletions, sales per SKU)
//   lines/<line>/<runId>/signatures.json error signatures with classes (the report computes them)
//   lines/<line>/<runId>/verdict.json    the report's verdict, so a later run can tell clean runs from others
//   lines/<line>/pin.json                { runId } — the line's pinned baseline (/loadtest-report --pin)
// <line> is lineKey(run): the comparison key of §6.1 — profile, profile version, settings-file version, reset id.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Stop, outputRoot, readJson, vcRun, writeJson } from "./core.mjs";

export const BRANCH = "loadtest-history";
export const LEGACY_LINE = "legacy-sprint-closed";
const safe = (s) => String(s ?? "unknown").replace(/[^A-Za-z0-9._-]+/g, "_");

/**
 * The history line a run belongs to (§6.1): only runs with the same profile, profile version, settings-file
 * version and reset id are compared. A migrated legacy run carries `line` itself; a run without a reset id
 * (launched without /loadtest-stand) goes to its own `unknown` line.
 */
export function lineKey(run) {
  if (run.line) return safe(run.line);
  return [safe(run.profile), `pv-${safe(run.profileVersion)}`, `mv-${safe(run.modelVersion)}`, safe(run.resetId || "unknown")].join("__");
}

const git = (cwd, args) => {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { code: r.status ?? 1, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
};

/** The default remote side: fetch and push through the $VC_RUN bridge (git-gh, host-pinned credential). */
export const bridgeRemote = {
  // Does the branch exist on origin? `ls-remote` exits 0 either way; the answer is whether it printed the ref.
  exists: (root) => {
    const r = vcRun(["git-gh", "-C", root, "ls-remote", "--heads", "origin", BRANCH]);
    return { code: r.code, exists: r.code === 0 && r.stdout.includes(`refs/heads/${BRANCH}`), stderr: r.stderr };
  },
  // An explicit refspec: a single-branch clone would otherwise never create refs/remotes/origin/<branch>.
  fetch: (root) => vcRun(["git-gh", "-C", root, "fetch", "origin", `+refs/heads/${BRANCH}:refs/remotes/origin/${BRANCH}`]),
  push: (dir) => vcRun(["git-gh", "-C", dir, "push", "origin", `HEAD:${BRANCH}`]),
};

export class History {
  /** @param {{ root?: string, remote?: { fetch(root): {code,stderr}, push(dir): {code,stderr} } }} opts */
  constructor({ root = outputRoot(), remote = bridgeRemote } = {}) {
    this.root = root;
    this.dir = join(root, ".vc-loadtest", "history");
    this.remote = remote;
  }

  /** Bring the local worktree up to the remote branch (or create the branch's first commit locally). */
  sync() {
    // A failed lookup is never read as "no history": that would start an orphan branch whose push is then
    // rejected, and judge a run against an empty line.
    const probe = this.remote.exists(this.root);
    if (probe.code !== 0) throw new Stop(`cannot reach origin to look for ${BRANCH}: ${(probe.stderr || "").trim().split("\n").pop()}`);
    const remoteExists = probe.exists;
    if (remoteExists) {
      const fetched = this.remote.fetch(this.root);
      if (fetched.code !== 0) throw new Stop(`fetching ${BRANCH} failed: ${(fetched.stderr || "").trim().split("\n").pop()}`);
    }
    if (!existsSync(join(this.dir, ".git"))) {
      mkdirSync(join(this.root, ".vc-loadtest"), { recursive: true });
      const add = remoteExists
        ? git(this.root, ["worktree", "add", "-B", BRANCH, this.dir, `origin/${BRANCH}`])
        : git(this.root, ["worktree", "add", "--orphan", "-b", BRANCH, this.dir]);
      if (add.code !== 0) throw new Stop(`cannot create the history worktree at ${this.dir}: ${add.err}`);
    } else if (remoteExists) {
      // Fast-forward only: the history is append-only, and a local commit not yet pushed stays on top.
      const ff = git(this.dir, ["merge", "--ff-only", `origin/${BRANCH}`]);
      if (ff.code !== 0) {
        const rebase = git(this.dir, ["rebase", `origin/${BRANCH}`]);
        if (rebase.code !== 0) {
          git(this.dir, ["rebase", "--abort"]);
          throw new Stop(`the local history diverged from origin/${BRANCH} and does not rebase cleanly — resolve it in ${this.dir} by hand`);
        }
      }
    }
    return { remoteExists };
  }

  lines() {
    const base = join(this.dir, "lines");
    return existsSync(base) ? readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort() : [];
  }

  /** Every run of a line, oldest first (by startedAt, then runId), each with whatever files it has. */
  runs(line) {
    const base = join(this.dir, "lines", safe(line));
    if (!existsSync(base)) return [];
    return readdirSync(base, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => this.readFolder(join(base, d.name)))
      .filter((r) => r.run)
      .sort((a, b) => String(a.run.startedAt || "").localeCompare(String(b.run.startedAt || "")) || String(a.run.runId).localeCompare(String(b.run.runId)));
  }

  readFolder(dir) {
    const f = (n) => readJson(join(dir, n));
    return { dir, run: f("run.json"), summary: f("summary.json"), stand: f("stand.json"), signatures: f("signatures.json"), verdict: f("verdict.json") };
  }

  /** The folder of one run id, whatever line it is in, or null. */
  find(runId) {
    for (const line of this.lines()) {
      const dir = join(this.dir, "lines", line, safe(runId));
      if (existsSync(join(dir, "run.json"))) return { line, ...this.readFolder(dir) };
    }
    return null;
  }

  pinned(line) {
    return readJson(join(this.dir, "lines", safe(line), "pin.json"))?.runId ?? null;
  }

  pin(line, runId) {
    if (!this.runs(line).some((r) => r.run.runId === runId)) throw new Stop(`run ${runId} is not in the history line ${line}`, 3);
    writeJson(join(this.dir, "lines", safe(line), "pin.json"), { runId, pinnedAt: new Date().toISOString() });
  }

  /** Write (or overwrite) a run's files into its line. `files`: { "run.json": obj, … } — JSON only. */
  write(run, files) {
    const dir = join(this.dir, "lines", lineKey(run), safe(run.runId));
    mkdirSync(dir, { recursive: true });
    for (const [name, value] of Object.entries(files)) {
      if (!/^[a-z-]+\.json$/.test(name)) throw new Stop(`history keeps JSON files only, not ${name} (spec §2.4)`, 3);
      if (value !== undefined && value !== null) writeFileSync(join(dir, name), `${JSON.stringify(value, null, 1)}\n`);
    }
    return dir;
  }

  /** One local commit of everything changed, then a push to the branch. Nothing to commit ⇒ nothing pushed. */
  commitAndPush(message) {
    git(this.dir, ["add", "-A"]);
    let committed = false;
    if (git(this.dir, ["diff", "--cached", "--quiet"]).code !== 0) {
      const c = git(this.dir, ["-c", "user.name=vc-loadtest", "-c", "user.email=vc-loadtest@users.noreply.github.com", "commit", "-q", "-m", message]);
      if (c.code !== 0) throw new Stop(`history commit failed: ${c.err}`);
      committed = true;
    }
    // Push whenever the local branch is ahead — a commit whose earlier push failed goes out with the next call.
    const hasRemote = git(this.dir, ["rev-parse", "--verify", "-q", `refs/remotes/origin/${BRANCH}`]).code === 0;
    const ahead = hasRemote ? Number(git(this.dir, ["rev-list", "--count", `origin/${BRANCH}..HEAD`]).out || 0) : git(this.dir, ["rev-parse", "--verify", "-q", "HEAD"]).code === 0 ? 1 : 0;
    if (!ahead) return { committed, pushed: false };
    const p = this.remote.push(this.dir);
    if (p.code !== 0) throw new Stop(`history push to ${BRANCH} failed (the local commit is kept; the next run retries): ${(p.stderr || "").trim().split("\n").pop()}`);
    return { committed, pushed: true, sha: git(this.dir, ["rev-parse", "HEAD"]).out };
  }
}
