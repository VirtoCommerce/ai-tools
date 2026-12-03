// bridge/lane-launch.mjs: the first lane server that answers is the lane; the client's first messages reach it even
// when an earlier one died first; when none answers, the agent gets a tool that names the reason — never a silent
// closed connection.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { launchFirst, startTimeout, unavailableReply } from "./lane-launch.mjs";

/** A fake child: `script(child, input)` decides what it does with what it is sent. */
function fakeSpawn(scripts, log) {
  let n = 0;
  return () => {
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.kill = () => {};
    const script = scripts[n++];
    let input = "";
    child.stdin.on("data", (d) => { input += d; log.push([n, String(d)]); script(child, input); });
    setImmediate(() => script(child, input));
    return child;
  };
}
const die = (msg) => (child, input) => {
  if (child.done) return;
  child.done = true;
  child.stderr.write(`${msg}\n`);
  setImmediate(() => child.emit("close", 1));
};
const answer = (child, input) => {
  if (!input.includes("\n") || child.done) return;
  child.done = true;
  child.stdout.write('{"jsonrpc":"2.0","id":1,"result":{}}\n');
  child.stdout.end();
  setImmediate(() => child.emit("close", 0));
};

test("the first server that answers is the lane, and it gets what the client sent before", async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const log = [];
  let out = "";
  stdout.on("data", (d) => { out += d; });
  const said = [];
  const run = launchFirst([{ label: "all", command: "x", args: [] }, { label: "qa", command: "x", args: [] }],
    { spawnFn: fakeSpawn([die('vc-secrets: secret "admin-password-vcst" not set'), answer], log), stdin, stdout, stderr: new PassThrough(), say: (m) => said.push(m) });
  stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
  assert.equal(await run, 0);
  assert.match(out, /"id":1/);
  assert.ok(log.some(([n, d]) => n === 2 && d.includes("initialize")), "the second server got the replayed initialize");
  assert.match(said.join(" "), /qa started instead.*admin-password-vcst/);
});

test("when no server answers, the lane serves lane_unavailable with the reason", async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  let out = "";
  stdout.on("data", (d) => { out += d; });
  const run = launchFirst([{ label: "all", command: "x", args: [] }, { label: "qa", refused: "not declared" }],
    { spawnFn: fakeSpawn([die('vc-secrets: secret "admin-password-qa" not set -- run "vc-secrets set admin-password-qa"')], []), stdin, stdout, stderr: new PassThrough(), hint: "Then reconnect." });
  stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}\n');
  await new Promise((r) => setTimeout(r, 20));
  stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n{"jsonrpc":"2.0","id":2,"method":"tools/list"}\n');
  stdin.end();
  assert.equal(await run, 0);
  const replies = out.trim().split("\n").map((l) => JSON.parse(l));
  assert.equal(replies.length, 2);
  assert.equal(replies[0].result.protocolVersion, "2025-06-18");
  const tool = replies[1].result.tools[0];
  assert.equal(tool.name, "lane_unavailable");
  assert.match(tool.description, /admin-password-qa" not set/);
  assert.match(tool.description, /qa: not declared/);
  assert.match(tool.description, /Then reconnect\./);
});

test("the fallback replies: a call is an error result, a notification gets nothing, an unknown method an error", () => {
  assert.equal(unavailableReply({ jsonrpc: "2.0", method: "notifications/initialized" }, "r"), null);
  assert.equal(unavailableReply({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "x" } }, "r").result.isError, true);
  assert.equal(unavailableReply({ jsonrpc: "2.0", id: 4, method: "resources/list" }, "r").error.code, -32601);
});

test("when the lane that answered exits, the bridge lets go of stdin, so it exits too", async () => {
  const stdin = new PassThrough();
  const run = launchFirst([{ label: "all", command: "x", args: [] }],
    { spawnFn: fakeSpawn([answer], []), stdin, stdout: new PassThrough(), stderr: new PassThrough() });
  stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
  assert.equal(await run, 0);
  assert.equal(stdin.listenerCount("data"), 0, "no stdin listener keeps the process alive");
  assert.ok(stdin.destroyed);
});

test("a candidate that never answers is killed after the start timeout and the next one runs", async () => {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const killed = [];
  const hang = (child) => { child.kill = (sig) => { killed.push(sig); if (!child.done) { child.done = true; setImmediate(() => child.emit("close", null)); } }; };
  const said = [];
  const run = launchFirst([{ label: "all", command: "x", args: [] }, { label: "qa", command: "x", args: [] }],
    { spawnFn: fakeSpawn([hang, answer], []), stdin, stdout, stderr: new PassThrough(), say: (m) => said.push(m), startTimeoutMs: 30 });
  stdin.write('{"jsonrpc":"2.0","id":1,"method":"initialize"}\n');
  assert.equal(await run, 0);
  assert.deepEqual(killed.slice(0, 1), ["SIGTERM"]);
  assert.match(said.join(" "), /qa started instead.*all did not answer within 0 s/);
  assert.equal(startTimeout(undefined), 180000);
  assert.equal(startTimeout("0"), 0);
  assert.equal(startTimeout("abc"), 180000);
});

test("once the client has closed stdin, no further candidate is started", async () => {
  const stdin = new PassThrough();
  let spawned = 0;
  const spawnFn = (...a) => { spawned++; return fakeSpawn([die("secret not set")], [])(...a); };
  const run = launchFirst([{ label: "all", command: "x", args: [] }, { label: "qa", command: "x", args: [] }],
    { spawnFn, stdin, stdout: new PassThrough(), stderr: new PassThrough() });
  stdin.end();
  assert.equal(await run, 0);
  assert.equal(spawned, 1);
});
