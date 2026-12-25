#!/usr/bin/env node
// Writes the task journal (lib/journal.mjs). The session is the one that runs the command.
//   task <KEY>                 the ticket this session works on from now on
//   step <name>                a step begins; prints how long it usually takes: { usual: { minutes, tasks } }
//   review <round> <found> <fixed> <dropped>   a self-review round ended
//   promise <minutes>          what the operator was told before the work
//   pr <url>                   the pull request goes to people: remembers its commit
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { append, makeEvent, readSessions, sessionHash, usualMinutes } from "../lib/journal.mjs";

const [cmd, ...a] = process.argv.slice(2);
try {
  const args = { task: { key: a[0] }, step: { step: a[0] }, review: { round: a[0], found: a[1], fixed: a[2], dropped: a[3] }, promise: { minutes: a[0] }, pr: { url: a[0] } }[cmd];
  if (!args) throw new Error("usage: journal.mjs task <KEY> | step <name> | review <round> <found> <fixed> <dropped> | promise <minutes> | pr <url>");
  if (cmd === "pr") args.head = execFileSync("gh", ["pr", "view", String(a[0]), "--json", "headRefOid", "--jq", ".headRefOid"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  if (cmd === "task") args.buddy = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;
  append(process.env.CLAUDE_CODE_SESSION_ID, makeEvent(cmd, args));
  if (cmd === "step") {
    const sessions = readSessions();
    const mine = sessions.find((s) => s.id === sessionHash(process.env.CLAUDE_CODE_SESSION_ID));
    console.log(JSON.stringify({ ok: true, usual: usualMinutes(a[0], sessions, mine?.events.filter((e) => e.type === "task").at(-1)?.key) }));
  } else console.log(JSON.stringify({ ok: true }));
} catch (e) {
  // The journal never stops the task: say what went wrong and leave it.
  console.log(JSON.stringify({ ok: false, error: String(e.stderr || e.message).trim().slice(0, 300) }));
}
