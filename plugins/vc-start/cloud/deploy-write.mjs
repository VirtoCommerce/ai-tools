#!/usr/bin/env node
// cloud/deploy-write.mjs — the vc-secrets task vc-start-deploy-write: the deploy server's write path when gh
// cannot write. Started per operation by `vc-secrets task vc-start-deploy-write` (through the shim), which puts
// the write token in VC_DEPLOY_WRITE_TOKEN; this process is the only one that ever holds it.
//
// Reads ONE request from stdin, { op, args }, and prints ONE JSON line on stdout: { ok: true, result } or
// { ok: false, error }. The operations are deploy/github.mjs's makeWriteCore: who, newEnvBranch, changePr —
// fixed repository, environment branches only, the three environment files only, a new branch refused if it
// exists, a pull request refused if the environment branch moved. No other operation, path or repository is
// reachable through the input, and the token never appears in the output.

import { makeWriteCore, tokenApi } from "./deploy/github.mjs";

const OPS = ["who", "newEnvBranch", "changePr"];

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin) {
    text += chunk;
    if (text.length > 4 << 20) throw new Error("request larger than 4 MiB");
  }
  return text;
}

export async function main() {
  const token = process.env.VC_DEPLOY_WRITE_TOKEN;
  let reply;
  try {
    const { op, args } = JSON.parse(await readStdin());
    if (!OPS.includes(op)) throw new Error(`unknown operation ${JSON.stringify(op)}`);
    const core = makeWriteCore(tokenApi(token), { carrier: "token" });
    reply = { ok: true, result: await core[op](args || {}) };
  } catch (e) {
    reply = { ok: false, error: String(e.message || e).split(token || "\u0000").join("[token]") };
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`);
}
