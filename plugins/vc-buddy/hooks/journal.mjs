#!/usr/bin/env node
// Stop and SessionEnd hook: keeps the session's work time, questions, agents, tokens and cost beside its task journal.
// Does nothing in a session that has no journal; never blocks and never prints.
import { readFileSync } from "node:fs";
import { collect } from "../lib/journal.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8"));
  collect(input.session_id, input.transcript_path);
} catch {
  // the journal is never in the way of the session
}
