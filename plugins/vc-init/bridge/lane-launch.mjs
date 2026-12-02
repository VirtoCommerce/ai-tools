/**
 * bridge/lane-launch.mjs — start a Playwright lane from the first vc-secrets server that comes up, and say why when
 * none does.
 *
 * A vc-secrets server starts only when every secret it declares is set, and before this the bridge ran exactly one —
 * so one unset password (any env's, on a server that holds several) ended the lane before its first byte, and the
 * client showed CONNECTION_CLOSED with the reason only in a log nobody reads. Here the outer side of the bridge:
 *
 *   - tries the candidates in order (bridge/run.mjs: every env's server first, then the current env's). The client's
 *     first messages are kept until a candidate answers, and replayed to the next one when it dies first — a server
 *     that ends before writing a byte to stdout never started (vc-secrets resolves secrets before it spawns anything);
 *   - a candidate silent for VC_LANE_START_TIMEOUT_S (default 180 s: npx's first install fits) is killed and counts as
 *     not started; once the client has closed stdin, no further candidate is started;
 *   - once a candidate has answered, it is the lane: stdin and stdout go straight through, and its exit code is ours;
 *   - when none answers, it serves a minimal MCP server itself: `initialize` succeeds, and the only tool,
 *     `lane_unavailable`, says what failed (the candidates' own error lines: a secret not set, a declaration not
 *     trusted). The agent reads the reason in its tool list instead of a dead connection.
 *
 * Only the candidates' stderr lines are quoted, capped; vc-secrets and the bridge never print a value there.
 */
import { spawn } from "node:child_process";

const REASON_CAP = 1500;

/** How long a candidate may take to answer — npx's first install included: VC_LANE_START_TIMEOUT_S (default 180, 0 = no limit). */
export function startTimeout(value = process.env.VC_LANE_START_TIMEOUT_S) {
  const n = Number(value);
  return value === undefined || value === "" || !Number.isFinite(n) || n < 0 ? 180_000 : n * 1000;
}

/** The last error lines of a candidate's stderr, for the reason. Pure. */
export function stderrReason(text, cap = 600) {
  const lines = String(text || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out = lines.slice(-6).join(" | ");
  return out.length > cap ? `…${out.slice(-cap)}` : out;
}

/**
 * The fallback server's reply to one JSON-RPC message, or null for a notification. Pure.
 * @param {object} msg  a parsed JSON-RPC message
 * @param {string} reason  why the lane is not available
 */
export function unavailableReply(msg, reason) {
  if (!msg || typeof msg !== "object" || msg.id === undefined || msg.id === null) return null;
  const ok = (result) => ({ jsonrpc: "2.0", id: msg.id, result });
  switch (msg.method) {
    case "initialize":
      return ok({
        protocolVersion: msg.params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "vc-run-lane-unavailable", version: "1.0.0" },
        instructions: `This Playwright lane did not start. ${reason}`,
      });
    case "tools/list":
      return ok({ tools: [{ name: "lane_unavailable", description: `This Playwright lane did not start. ${reason}`, inputSchema: { type: "object", properties: {} } }] });
    case "tools/call":
      return ok({ content: [{ type: "text", text: `This Playwright lane did not start. ${reason}` }], isError: true });
    case "ping":
      return ok({});
    default:
      return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `This Playwright lane did not start. ${reason}` } };
  }
}

/** Serve `unavailableReply` over newline-delimited JSON-RPC: `pending` (already read) first, then `stdin`. */
export function serveUnavailable(reason, { pending = [], stdin = process.stdin, stdout = process.stdout, ended = false } = {}) {
  const text = reason.length > REASON_CAP ? `${reason.slice(0, REASON_CAP)}…` : reason;
  let buf = "";
  const feed = (chunk) => {
    buf += String(chunk);
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      const reply = unavailableReply(msg, text);
      if (reply) stdout.write(`${JSON.stringify(reply)}\n`);
    }
  };
  for (const c of pending) feed(c);
  if (ended) { feed("\n"); return Promise.resolve(0); }
  return new Promise((done) => {
    stdin.on("data", feed);
    stdin.on("end", () => done(0));
    stdin.on("close", () => done(0));
  });
}

/**
 * Run the first candidate that answers; serve `lane_unavailable` when none does.
 * @param {Array<{ label: string, command?: string, args?: string[], refused?: string }>} candidates  in order; one
 *        with `refused` is not started and only adds its reason
 * @param {{ spawnFn?: Function, stdin?: any, stdout?: any, stderr?: any, say?: (m: string) => void, hint?: string }} [io]
 * @returns {Promise<number>}  the exit code
 */
export function launchFirst(candidates, { spawnFn = spawn, stdin = process.stdin, stdout = process.stdout, stderr = process.stderr, say = () => {}, hint = "", startTimeoutMs = startTimeout() } = {}) {
  return new Promise((done) => {
    const pending = [];
    const reasons = [];
    let child = null;
    let committed = false;
    let stdinEnded = false;
    let finished = false;
    const finish = (code) => { if (!finished) { finished = true; done(code); } };

    const onData = (chunk) => {
      if (!committed) pending.push(chunk);
      if (child?.stdin && !child.stdin.destroyed) child.stdin.write(chunk);
    };
    const onEnd = () => {
      stdinEnded = true;
      if (child?.stdin && !child.stdin.destroyed) child.stdin.end();
    };
    stdin.on("data", onData);
    stdin.on("end", onEnd);

    const forward = (sig) => () => { try { child?.kill(sig); } catch { /* already gone */ } };
    const onInt = forward("SIGINT");
    const onTerm = forward("SIGTERM");
    process.on("SIGINT", onInt);
    process.on("SIGTERM", onTerm);
    const unhook = () => { process.off("SIGINT", onInt); process.off("SIGTERM", onTerm); };

    const next = (i) => {
      if (i >= candidates.length) {
        stdin.off("data", onData);
        stdin.off("end", onEnd);
        unhook();
        const reason = `${reasons.join(" ")}${hint ? ` ${hint}` : ""}`.trim() || "No lane server could be started.";
        say(`no lane server started — serving lane_unavailable: ${reason}`);
        serveUnavailable(reason, { pending, stdin, stdout, ended: stdinEnded }).then(finish);
        return;
      }
      const c = candidates[i];
      if (c.refused) { reasons.push(`${c.label}: ${c.refused}.`); next(i + 1); return; }
      let errText = "";
      try {
        child = spawnFn(c.command, c.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
      } catch (e) {
        reasons.push(`${c.label}: cannot start (${e?.message || e}).`);
        next(i + 1);
        return;
      }
      child.stdin.on("error", () => { /* the child went away; its exit decides what happens next */ });
      // A candidate that neither answers nor exits (a pinentry dialog nobody sees, a hung Key Vault read) is given up on.
      let timedOut = false;
      const proc = child;
      const timer = startTimeoutMs > 0 ? setTimeout(() => {
        if (committed) return;
        timedOut = true;
        try { proc.kill("SIGTERM"); } catch { /* already gone */ }
        setTimeout(() => { try { proc.kill("SIGKILL"); } catch { /* already gone */ } }, 5000).unref?.();
      }, startTimeoutMs) : null; // not unref'd: it is the one thing waiting while a silent candidate holds no handle
      for (const c2 of pending) child.stdin.write(c2);
      if (stdinEnded) child.stdin.end();
      child.stderr.on("data", (d) => {
        stderr.write(d);
        if (!committed) errText = (errText + String(d)).slice(-4000);
      });
      child.stdout.on("data", (d) => {
        if (!committed) {
          committed = true;
          if (timer) clearTimeout(timer);
          pending.length = 0;
          if (i > 0) say(`${c.label} started instead (${reasons.join(" ")})`);
        }
        stdout.write(d);
      });
      child.on("error", (e) => { errText += `\n${e?.message || e}`; });
      child.on("close", (code) => {
        if (committed) {
          // The lane is gone: let go of stdin, or its listener keeps this process (and the client's connection) alive.
          stdin.off("data", onData);
          stdin.off("end", onEnd);
          try { stdin.pause?.(); stdin.destroy?.(); } catch { /* already closed */ }
          unhook();
          finish(code ?? 0);
          return;
        }
        if (timer) clearTimeout(timer);
        reasons.push(timedOut
          ? `${c.label} did not answer within ${Math.round(startTimeoutMs / 1000)} s (VC_LANE_START_TIMEOUT_S)${errText ? `: ${stderrReason(errText)}` : ""}.`
          : `${c.label} did not start${errText ? `: ${stderrReason(errText)}` : ` (exit ${code})`}.`);
        child = null;
        // The client has gone: starting the next server would only launch a browser nobody reads.
        next(stdinEnded ? candidates.length : i + 1);
      });
    };
    next(0);
  });
}
