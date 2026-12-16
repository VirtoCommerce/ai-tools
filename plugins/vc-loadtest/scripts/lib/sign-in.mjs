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

export const REFUSED = join(".vc-loadtest", "sign-in-refused.json");

/** The stored password each sign-in uses. */
export const SIGN_IN_SECRET = Object.freeze({ admin: "loadtest-admin-password", pool: "loadtest-account-password" });

/** The pool account a check signs in with: the first account of model.json's first group; null when none is named. */
export function poolUser(model) {
  const a = Object.values(model?.groups || {})[0]?.accounts;
  return typeof a?.prefix === "string" && typeof a?.domain === "string" && Number.isInteger(a?.from) ? `${a.prefix}${a.from}@${a.domain}` : null;
}

function read(root) {
  try {
    const r = JSON.parse(readFileSync(join(root, REFUSED), "utf8"));
    return Array.isArray(r.refused) ? r.refused.filter((e) => e && SIGN_IN_SECRET[e.id] && typeof e.host === "string" && typeof e.user === "string") : [];
  } catch {
    return [];
  }
}

function write(root, list) {
  const file = join(root, REFUSED);
  if (!list.length) {
    if (existsSync(file)) unlinkSync(file);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}`;
  writeFileSync(tmp, `${JSON.stringify({ refused: list }, null, 2)}\n`);
  renameSync(tmp, file);
}

/** The refusals on record for these accounts on this host (`users`: check id → user name). */
export function refusedFor(root, host, users) {
  return read(root).filter((e) => e.host === host && users[e.id] === e.user);
}

/** Record the outcome of one sign-in: a refusal is added (replacing an older one), a success removes it. */
export function markSignIn(root, { id, host, user, refused, unknown = false }) {
  const rest = read(root).filter((e) => !(e.id === id && e.host === host && e.user === user));
  write(root, refused ? [...rest, { id, host, user, at: new Date().toISOString(), ...(unknown ? { outcome: "unknown" } : {}) }] : rest);
}
