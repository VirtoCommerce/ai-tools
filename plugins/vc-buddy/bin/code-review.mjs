#!/usr/bin/env node
// The vc-frontend plugin's code-review skill (review.md, "The skill and the script"). Without arguments prints its
// folder; with arguments runs its classify.mjs with them, in the current folder.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { codeReviewDir } from "../lib/code-review.mjs";

const dir = codeReviewDir(dirname(dirname(fileURLToPath(import.meta.url))));
const args = process.argv.slice(2);
if (!dir) {
  process.stderr.write("The vc-frontend plugin (0.5.0 or newer) is not installed: claude plugin install vc-frontend@ai-tools, then a new session.\n");
  process.exitCode = 1;
} else if (args.length) process.exitCode = spawnSync(process.execPath, [join(dir, "classify.mjs"), ...args], { stdio: "inherit" }).status ?? 1;
else process.stdout.write(`${dir}\n`);
