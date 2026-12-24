// scripts/lib/lane-check.mjs — start the script update's browser lane once, as Claude Code would, and see it work.
//
// The lane (`playwright-chrome` in .mcp.json → `vc-secrets run playwright-chrome.loadtest`) is an MCP server over stdio.
// This speaks just enough MCP to prove what /loadtest-script needs: the server starts through vc-secrets (trusted, its
// secret resolved), it received the pool password (vc-init's bridge says "started without a password" otherwise), and
// its browser opens the storefront. No sign-in is made: the pool password is proven by the API sign-in, and every
// extra attempt on a shared account counts toward its lockout. Nothing a page or the lane says is returned, except
// the page title and vc-secrets' or the bridge's own last line on a failure.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The lane's .mcp.json entry, or null. */
export function laneEntry(root, name) {
  try {
    const e = JSON.parse(readFileSync(join(root, ".mcp.json"), "utf8")).mcpServers?.[name];
    return e && typeof e.command === "string" && Array.isArray(e.args) ? e : null;
  } catch {
    return null;
  }
}

/**
 * Start the lane, open `url`, close the browser, stop the lane: { ok: true|false, detail }. Never throws.
 * `timeoutMs` bounds the whole check (a first start may download nothing, but the browser itself takes seconds).
 */
export async function checkLane(root, name, url, timeoutMs = 120_000) {
  const entry = laneEntry(root, name);
  if (!entry) return { ok: false, detail: `.mcp.json has no ${name} entry — run /loadtest-init again` };
  if (!existsSync(root)) return { ok: false, detail: "the project folder is gone" };
  return new Promise((resolve) => {
    let settled = false;
    let out = "";
    let err = "";
    let next = 0;
    const waiters = new Map();
    const child = spawn(entry.command, entry.args, { cwd: root, stdio: ["pipe", "pipe", "pipe"], env: process.env, windowsHide: true });
    const lastErr = () => err.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !/belongs to none of/.test(l)).pop() || "";
    const finish = (r) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.stdin.end();
        child.kill();
      } catch {
        // already gone
      }
      resolve(r);
    };
    const timer = setTimeout(() => finish({ ok: false, detail: `the browser lane did not answer within ${Math.round(timeoutMs / 1000)} s${lastErr() ? ` (${lastErr()})` : ""}` }), timeoutMs);
    child.on("error", (e) => finish({ ok: false, detail: `the browser lane did not start (${e.code || e.message})` }));
    // A lane that closes its input while it still runs must not crash init with EPIPE.
    child.stdin.on("error", (e) => finish({ ok: false, detail: `the browser lane closed its input (${e.code || e.message})${lastErr() ? `: ${lastErr()}` : ""}` }));
    const send = (msg) => {
      if (!settled && child.stdin.writable) child.stdin.write(`${JSON.stringify(msg)}\n`);
    };
    // "close", not "exit": only then has the last stderr chunk (vc-secrets' reason for refusing) been read.
    child.on("close", (c) => finish({ ok: false, detail: `the browser lane stopped (exit ${c})${lastErr() ? `: ${lastErr()}` : ""}` }));
    child.stderr.on("data", (d) => {
      err += d;
    });
    child.stdout.on("data", (d) => {
      out += d;
      let i;
      while ((i = out.indexOf("\n")) >= 0) {
        const line = out.slice(0, i);
        out = out.slice(i + 1);
        let m = null;
        try {
          m = JSON.parse(line);
        } catch {
          m = null;
        }
        if (m && waiters.has(m.id)) {
          waiters.get(m.id)(m);
          waiters.delete(m.id);
        }
      }
    });
    const call = (method, params) => new Promise((res) => {
      const id = ++next;
      waiters.set(id, res);
      send({ jsonrpc: "2.0", id, method, params });
    });
    (async () => {
      const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "vc-loadtest-init", version: "1" } });
      if (init.error) return finish({ ok: false, detail: `the browser lane refused to start: ${init.error.message}` });
      send({ jsonrpc: "2.0", method: "notifications/initialized" });
      if (/started without a password/.test(err)) return finish({ ok: false, detail: "the browser lane started without the pool password — check vc-secrets (trust, loadtest-account-password)" });
      const nav = await call("tools/call", { name: "browser_navigate", arguments: { url } });
      const text = (nav.result?.content || []).map((c) => (typeof c.text === "string" ? c.text : "")).join("\n");
      if (nav.error || nav.result?.isError) {
        // Playwright MCP opens an error with a "### Error" header: the message is the first line after it.
        const why = nav.error?.message || text.split("\n").find((l) => l.trim() && !/^#+\s/.test(l.trim())) || "an error";
        return finish({ ok: false, detail: `the browser lane started, but its browser could not open the storefront: ${why.slice(0, 200)}` });
      }
      await Promise.race([call("tools/call", { name: "browser_close", arguments: {} }), new Promise((r) => setTimeout(r, 5000))]);
      if (/started without a password/.test(err)) return finish({ ok: false, detail: "the browser lane started without the pool password — check vc-secrets (trust, loadtest-account-password)" });
      const title = (text.match(/Page Title:\s*([^\n]*)/) || [])[1];
      finish({ ok: true, detail: `the browser lane starts with the pool password and opens the storefront${title ? ` («${title.trim().slice(0, 80)}»)` : ""}` });
    })().catch((e) => finish({ ok: false, detail: `the browser lane check failed: ${e?.message || e}` }));
  });
}
