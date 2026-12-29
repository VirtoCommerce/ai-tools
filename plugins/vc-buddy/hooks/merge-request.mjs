#!/usr/bin/env node
// Stop hook: the operator merges only deployments (asking.md, "When only they can do it"). A last message that asks them
// to merge any other pull request is sent back once to be corrected. Silent otherwise, and on any error.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { logBlocked } from "../lib/journal.mjs";

const LINK = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/\d+/g;
const ASKS = /(?<!\p{L})(?<!не\s)(влей|влейте|слей|слейте|смержи|смержите|смерджи|смерджите|вмержи|вмержите|замержи|замержите)(?!\p{L})|\b(?:please merge|(?:could|can) you merge|merge (?:it|this) yourself)\b/iu;

// A message for the developers stands in a code block: it is theirs, not a request to the operator.
export function foreignMerge(text) {
  const paragraphs = String(text ?? "").replace(/```[\s\S]*?```/g, "").split(/\n\s*\n/);
  for (const p of paragraphs) {
    const other = [...p.matchAll(LINK)].map((m) => m[1]).find((repo) => repo.toLowerCase() !== "virtocommerce/vc-deploy-dev");
    if (other && ASKS.test(p)) return other;
  }
  return null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const input = JSON.parse(readFileSync(0, "utf8"));
    const repo = input.stop_hook_active ? null : foreignMerge(input.last_assistant_message);
    if (repo) {
      logBlocked(input.session_id, "foreign_merge");
      process.stdout.write(JSON.stringify({
        decision: "block",
        reason: `vc-buddy: you asked the operator to merge a pull request in ${repo}. They merge only deployments in VirtoCommerce/vc-deploy-dev; the developers merge the rest. Correct it in one or two sentences: nothing to merge there for them, and who does it (asking.md, "Who to go to").`,
      }));
    }
  } catch {
    // never in the way of the session
  }
}
