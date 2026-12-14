#!/usr/bin/env node
// CLI over lib/state.mjs for skills: env | env-use <url> | branch-add <name> | worktree-add <path> | flow
import { addBranch, addWorktree, readState, useEnvironment } from "../lib/state.mjs";

const USAGE = "usage: state.mjs env | env-use <url> | branch-add <name> | worktree-add <path> | flow";
const [cmd, arg] = process.argv.slice(2);
const needArg = () => {
  if (!arg) throw new Error(`${cmd} needs an argument`);
  return arg;
};

try {
  if (cmd === "env") console.log(JSON.stringify(readState().environments));
  else if (cmd === "flow") {
    const { branches, worktrees } = readState();
    console.log(JSON.stringify({ branches, worktrees }));
  } else if (cmd === "env-use") useEnvironment(needArg());
  else if (cmd === "branch-add") addBranch(needArg());
  else if (cmd === "worktree-add") addWorktree(needArg());
  else throw new Error(USAGE);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
