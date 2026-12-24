// scripts/lib/sign-in.mjs — the record of refused sign-ins on the stand.
//
// Five failed sign-ins lock a shared account (the stand's admin, a pool account used by everyone). So a sign-in the
// stand turned down is written down the moment it happens — by the bridge tool that made it (tools/stand.mjs), not at
// the end of init, which a timeout may cut short — and nothing signs in with that account again until the operator
// has stored the right password and asks for a retry of that account (`/loadtest-init --retry-sign-in <id>`). A sign-in
// whose answer never came (a timeout after the request went out) counts the same: the stand may have counted it. The
// tool checks the record before every sign-in, whoever calls it. A record holds no secret: the check id, the host, the
// user name, when.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { firstAccount, poolOf } from "./pool.mjs";

export const REFUSED = join(".vc-loadtest", "sign-in-refused.json");

/** The stored password each sign-in uses. */
export const SIGN_IN_SECRET = Object.freeze({ admin: "loadtest-admin-password", pool: "loadtest-account-password" });

/**
 * The pool account a check signs in with: the first account of the shared pool (D-084), or, in an older harness, of
 * model.json's first group; null when none is named.
 */
export function poolUser(model) {
  const pool = poolOf(model, Object.keys(model?.groups || {})[0]);
  return pool ? firstAccount(pool) : null;
}

/** The record: { list } — or { broken } when it exists but cannot be read, which counts as a refusal for everyone. */
function read(root) {
  let text;
  try {
    text = readFileSync(join(root, REFUSED), "utf8");
  } catch (e) {
    return e?.code === "ENOENT" ? { list: [] } : { broken: e?.code || "unreadable" };
  }
  try {
    const r = JSON.parse(text);
    if (!Array.isArray(r.refused)) return { broken: "not a refusal record" };
    return { list: r.refused.filter((e) => e && SIGN_IN_SECRET[e.id] && typeof e.host === "string" && typeof e.user === "string") };
  } catch {
    return { broken: "not valid JSON" };
  }
}

function write(root, list) {
  const file = join(root, REFUSED);
  if (!list.length) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  const text = `${JSON.stringify({ refused: list }, null, 2)}\n`;
  const tmp = `${file}.${process.pid}`;
  try {
    writeFileSync(tmp, text);
    renameSync(tmp, file);
  } catch {
    // A rename another program blocks (Windows): write in place; a second failure throws, and the caller sends nothing more.
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      // the temp file stays; harmless
    }
    writeFileSync(file, text);
  }
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** The refusals on record for these accounts on this host (`users`: check id → user name). */
export function refusedFor(root, host, users) {
  const r = read(root);
  // An unreadable record fails closed: every account counts as refused until a person fixes or deletes the file.
  if (r.broken) return Object.entries(users).filter(([, user]) => user).map(([id, user]) => ({ id, host, user, at: `record unreadable: ${r.broken}`, outcome: "unknown" }));
  return r.list.filter((e) => same(e.host, host) && users[e.id] && same(users[e.id], e.user));
}

/** Record the outcome of one sign-in: a refusal is added (replacing an older one), a success removes it. */
export function markSignIn(root, { id, host, user, refused, unknown = false, reason }) {
  const r = read(root);
  if (r.broken) throw new Error(`${REFUSED} cannot be read (${r.broken}) — fix or delete it`);
  const rest = r.list.filter((e) => !(e.id === id && same(e.host, host) && same(e.user, user)));
  write(root, refused ? [...rest, { id, host, user: String(user).toLowerCase(), at: new Date().toISOString(), ...(unknown ? { outcome: "unknown" } : {}), ...(typeof reason === "string" && reason ? { reason: reason.slice(0, 200) } : {}) }] : rest);
}

/**
 * Any refusal on record for this kind of sign-in (`id`: admin / pool) on this host, whichever account: the pool's
 * accounts share one password, so one refused pool account stops every pool sign-in until the operator's retry.
 */
export function anyRefused(root, host, id) {
  const r = read(root);
  if (r.broken) return { id, host, user: "*", at: `record unreadable: ${r.broken}`, outcome: "unknown" };
  return r.list.find((e) => e.id === id && same(e.host, host)) || null;
}
