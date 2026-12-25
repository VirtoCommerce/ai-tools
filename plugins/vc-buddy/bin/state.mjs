#!/usr/bin/env node
// CLI over lib/state.mjs for skills:
//   env | env-use <url> | branch-add <name> | worktree-add <path> | flow
//   deploy-merged <env> <deployment PR url>: remembers <env> when the signed-in GitHub user merged that pull request
//   deploy-merges: the environments where the operator merged a deployment themselves (JSON list)
//   task-env [<KEY>]: the test environment created for the task (JSON, null when it has none), or every task's
//   task-env-use <KEY> <env branch> <platform url> <storefront url>: remembers the environment created for the task
//   task-env-release <KEY>: forgets it, once a person deleted it in the portal
//   shown: in the task's worktree, the operator said yes to the result, or there is nothing to see
//   reviewed: in the task's worktree, the self-review ended on the current commit
import { execFileSync } from "node:child_process";
import { mark } from "../lib/gates.mjs";
import { addBranch, addWorktree, bindTaskEnvironment, readState, releaseTaskEnvironment, taskEnvironmentOf, useDeployMerge, useEnvironment } from "../lib/state.mjs";

const USAGE = "usage: state.mjs env | env-use <url> | branch-add <name> | worktree-add <path> | flow | deploy-merged <env> <PR url> | deploy-merges | task-env [<KEY>] | task-env-use <KEY> <env> <url> <storefront url> | task-env-release <KEY> | shown | reviewed";
const [cmd, arg, arg2, arg3, arg4] = process.argv.slice(2);
const needArg = (v = arg) => {
  if (!v) throw new Error(`${cmd} needs an argument`);
  return v;
};
const gh = (...a) => execFileSync("gh", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

try {
  if (cmd === "env") console.log(JSON.stringify(readState().environments));
  else if (cmd === "deploy-merges") console.log(JSON.stringify(readState().deployMerges));
  else if (cmd === "flow") {
    const { branches, worktrees } = readState();
    console.log(JSON.stringify({ branches, worktrees }));
  } else if (cmd === "env-use") useEnvironment(needArg());
  else if (cmd === "branch-add") addBranch(needArg());
  else if (cmd === "worktree-add") addWorktree(needArg());
  else if (cmd === "task-env") console.log(JSON.stringify(arg ? taskEnvironmentOf(arg, readState()) : readState().taskEnvironments));
  else if (cmd === "task-env-use") console.log(JSON.stringify(bindTaskEnvironment({ key: needArg(), env: needArg(arg2), url: needArg(arg3), storefront: needArg(arg4) })));
  else if (cmd === "task-env-release") console.log(JSON.stringify(releaseTaskEnvironment(needArg())));
  else if (cmd === "shown" || cmd === "reviewed") console.log(JSON.stringify(mark(process.cwd(), cmd)));
  else if (cmd === "deploy-merged") {
    const env = needArg();
    const merger = gh("pr", "view", needArg(arg2), "--json", "mergedBy", "--jq", ".mergedBy.login // empty");
    const me = gh("api", "user", "--jq", ".login");
    const theirs = Boolean(merger) && merger.toLowerCase() === me.toLowerCase();
    if (theirs) useDeployMerge(env);
    console.log(JSON.stringify({ env, mergedBy: merger || null, operatorMerges: theirs || readState().deployMerges.includes(env) }));
  } else throw new Error(USAGE);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
