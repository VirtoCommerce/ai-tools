// cloud/mcp-stdio.mjs — the JSON-RPC side both /vc-start:cloud servers share: one message per line on
// stdin/stdout, initialize, ping, tools/list, tools/call. stdout belongs to the transport; diagnostics go to
// stderr. A tool throws ToolError for an answer meant for the user (returned as isError text); anything else
// is logged to stderr with its stack and returned as "unexpected error".

import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";

export class ToolError extends Error {}

export const PLUGIN_VERSION = JSON.parse(readFileSync(new URL("../.claude-plugin/plugin.json", import.meta.url), "utf8")).version;

/**
 * @param {{ name: string, instructions: string, tools: Record<string, { description: string, inputSchema: object, run: (args: object) => Promise<unknown> }> }} server
 */
export function serve({ name, instructions, tools }) {
  const log = (m) => process.stderr.write(`${name}: ${m}\n`);
  const send = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

  async function handle({ id, method, params }) {
    if (method === "initialize") {
      return send({ jsonrpc: "2.0", id, result: {
        protocolVersion: params?.protocolVersion || "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name, version: PLUGIN_VERSION },
        instructions,
      } });
    }
    if (method === "ping") return send({ jsonrpc: "2.0", id, result: {} });
    if (method === "tools/list") {
      return send({ jsonrpc: "2.0", id, result: { tools: Object.entries(tools).map(([n, t]) => ({ name: n, description: t.description, inputSchema: t.inputSchema })) } });
    }
    if (method === "tools/call") {
      const tool = tools[params?.name];
      if (!tool) return send({ jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool ${params?.name}` } });
      try {
        const out = await tool.run(params.arguments || {});
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] } });
      } catch (e) {
        const known = e instanceof ToolError;
        if (!known) log(`${params.name}: ${e.stack || e.message}`);
        return send({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: known ? e.message : `unexpected error: ${e.message}` }], isError: true } });
      }
    }
    if (id !== undefined) send({ jsonrpc: "2.0", id, error: { code: -32601, message: `method not found: ${method}` } });
  }

  const rl = createInterface({ input: process.stdin });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
    }
    handle(msg).catch((e) => log(`handler: ${e.message}`));
  });
  rl.on("close", () => process.exit(0));
}

/** HTTP status of a public URL, or a short reason when nothing answered. Never sends a credential. */
export async function httpStatus(url, { method = "GET", redirect = "manual", timeoutMs = 20_000 } = {}) {
  try {
    const r = await fetch(url, { method, redirect, signal: AbortSignal.timeout(timeoutMs) });
    return r.status;
  } catch (e) {
    const c = String(e.cause?.code || e.cause?.message || e.message);
    return /ENOTFOUND|getaddrinfo/i.test(c) ? "no DNS" : `no answer (${c.slice(0, 60)})`;
  }
}

/** A platform's /health, read anonymously: { code, checks?, healthy } */
export async function platformHealth(baseUrl) {
  try {
    const r = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(20_000) });
    const out = { code: r.status, healthy: false };
    if (r.ok) {
      out.checks = Object.fromEntries(Object.entries(await r.json()).map(([k, v]) => [k, v?.Status ?? v]));
      out.healthy = Object.values(out.checks).every((s) => s === "Healthy");
    }
    return out;
  } catch (e) {
    return { code: /ENOTFOUND|getaddrinfo/i.test(String(e.cause?.code || e.message)) ? "no DNS" : `no answer (${String(e.cause?.code || e.name).slice(0, 60)})`, healthy: false };
  }
}

const FRONTEND_REPO = "VirtoCommerce/vc-frontend-next";

/** A vc-frontend-next release (latest, or a tag) and its zip, read anonymously from GitHub. */
export async function frontendRelease(version) {
  const path = version ? `releases/tags/${encodeURIComponent(version)}` : "releases/latest";
  const r = await fetch(`https://api.github.com/repos/${FRONTEND_REPO}/${path}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "vc-start-cloud" },
    signal: AbortSignal.timeout(20_000),
  });
  if (r.status === 404) throw new ToolError(`${FRONTEND_REPO} has no release ${version || "(latest)"}`);
  if (!r.ok) throw new ToolError(`GitHub answered ${r.status} for ${FRONTEND_REPO} ${path} (anonymous reads are limited to 60 an hour)`);
  const rel = await r.json();
  const v = rel.tag_name;
  const asset = (rel.assets || []).find((a) => /^vc-frontend-next-.*\.zip$/i.test(a.name));
  const zip = asset ? asset.browser_download_url : `https://github.com/${FRONTEND_REPO}/releases/download/${v}/vc-frontend-next-${v}.zip`;
  return { version: v, zip, published: rel.published_at };
}
