// k6/http stub: answers each request from the sprint's HAR (GraphQL by operationName and the document's root fields —
// one operation name may carry two documents —, in the order the walks saw the answers, the last one repeated), a
// sign-in with a stub token (no password is needed or sent), a sign-out with 200. A request with no answer in the HAR
// is recorded and answered with an error; more than the limit is recorded, then stops the iteration. Each GraphQL
// request's form is recorded once per (tag name, filled paths) — the names of the filled paths, never a value — for
// dry-run.mjs to match against the variant forms (forms.mjs, Rule 5).
import { filledPaths } from "../../forms.mjs";
import { DryRunStop, S } from "./state.mjs";

/** The root fields (or aliases) of a GraphQL document's first operation, sorted: "category" vs "childCategories". */
export function rootFields(query) {
  const q = String(query || "").replace(/#[^\n]*/g, "");
  let i = q.search(/\b(query|mutation|subscription)\b|\{/);
  if (i === -1) return "";
  let depth = 0;
  for (; i < q.length && q[i] !== "{"; i++) if (q[i] === "(") { for (depth = 1, i++; i < q.length && depth; i++) depth += q[i] === "(" ? 1 : q[i] === ")" ? -1 : 0; i--; }
  const fields = [];
  depth = 0;
  for (; i < q.length; i++) {
    const c = q[i];
    if (c === '"') { for (i++; i < q.length && q[i] !== '"'; i++) if (q[i] === "\\") i++; continue; }
    if (c === "{") { depth++; continue; }
    if (c === "}") { if (--depth === 0) break; continue; }
    if (c === "(") { let d = 1; for (i++; i < q.length && d; i++) d += q[i] === "(" ? 1 : q[i] === ")" ? -1 : 0; i--; continue; }
    if (depth === 1 && /[A-Za-z_]/.test(c)) {
      const m = /^([A-Za-z_]\w*)(\s*:\s*[A-Za-z_]\w*)?/.exec(q.slice(i));
      if (q.slice(Math.max(0, i - 3), i) !== "...") fields.push(m[1]);
      i += m[0].length - 1;
    }
  }
  return [...new Set(fields)].sort().join(",");
}

const res = (status, body) => ({ status, body, error: status ? "" : "dry-run: no answer", error_code: 0, headers: {}, cookies: {}, timings: { duration: 1, connecting: 0, waiting: 1, sending: 0, receiving: 0, blocked: 0 }, json() { return JSON.parse(body); } });

function answer(method, url, body, params) {
  const s = S();
  s.requests++;
  if (s.requests > s.max) {
    // Recorded here, before the throw: the journey catches it as a failure and sign-out sends again (D-076).
    const msg = `more than ${s.max} requests in one iteration — the journey loops`;
    if (!s.overflow) { s.overflow = msg; s.errors.push(msg); }
    throw new DryRunStop(msg);
  }
  const u = String(url);
  const path = u.replace(/^[a-z]+:\/\/[^/]+/i, "").split("?")[0];
  if (/\/connect\/token$/.test(path)) { s.lastOp = "Token"; return res(200, JSON.stringify({ access_token: "dry-run-token", token_type: "Bearer", expires_in: 3600 })); }
  if (/\/revoke\/token$/.test(path)) { s.lastOp = "Logout"; return res(200, ""); }
  if (/\/graphql$/.test(path)) {
    let op = null;
    let fields = "";
    try {
      const b = JSON.parse(typeof body === "string" ? body : JSON.stringify(body));
      op = b.operationName;
      fields = rootFields(b.query);
      const name = (params && params.tags && params.tags.name) || op;
      const filled = filledPaths(b.variables || {});
      const key = `${name}|${filled.join(",")}`;
      if (!s.forms[key]) s.forms[key] = { name, operationName: op, query: String(b.query || ""), filled };
    } catch { op = null; }
    s.lastOp = op;
    s.ops.push(op);
    const all = (op && s.responses[op]) || [];
    const same = all.filter((a) => a.fields === fields);
    const list = same.length ? same : all;
    if (list.length) {
      const key = `${op}|${same.length ? fields : "*"}`;
      const i = s.cursor[key] || 0;
      s.cursor[key] = i + 1;
      return res(200, list[Math.min(i, list.length - 1)].text);
    }
    s.missing.add(op || "a GraphQL request without operationName");
    return res(200, JSON.stringify({ data: null, errors: [{ message: `dry-run: no answer for ${op} in the HAR` }] }));
  }
  s.lastOp = `${method} ${path}`;
  s.missing.add(`${method} ${path}`);
  return res(404, "");
}

export const get = (url) => answer("GET", url, null);
export const post = (url, body, params) => answer("POST", url, body, params);
export const put = (url, body, params) => answer("PUT", url, body, params);
export const patch = (url, body, params) => answer("PATCH", url, body, params);
export const del = (url, body, params) => answer("DELETE", url, body, params);
export const head = (url) => answer("HEAD", url, null);
export const options = (url) => answer("OPTIONS", url, null);
export const request = (method, url, body, params) => answer(String(method).toUpperCase(), url, body, params);
export const batch = (reqs) => (Array.isArray(reqs) ? reqs : Object.values(reqs)).map((r) => (Array.isArray(r) ? answer(r[0], r[1], r[2], r[3]) : answer(r.method || "GET", r.url, r.body, r.params)));
export default { get, post, put, patch, del, head, options, request, batch };
