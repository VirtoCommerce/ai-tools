#!/usr/bin/env node
// scripts/tools/stand-whoami.mjs — `loadtest-stand whoami` (started by tools/stand.mjs, the bridge tool).
//
//   node "$VC_RUN" loadtest-stand whoami [--json]
//
// Signs in on the PINNED stand host only (VC_LOADTEST_PINS.host, written by /loadtest-init into the trusted vc-secrets
// task), each sign-in tried ONCE — a refused password is reported, never retried (five failures lock a shared account):
//   - admin: the profile's admin login with LOADTEST_ADMIN_PASSWORD → /connect/token, then the current user;
//   - pool: the first account of model.json's pool (lib/pool.mjs) with LOADTEST_ACCOUNT_PASSWORD → /connect/token with the
//     store, then `me` over GraphQL — the sign-in the storefront and k6 make;
//   - storefront: model.json's storefront URL answers a GET (no credential is sent there: its host is not pinned).
// The passwords arrive from vc-secrets through the bridge; nothing here prints them, a token or a response body.
// Each check is printed as its own JSON line ({"check": …}) the moment it is known, and a refused sign-in is written to
// the refusal record (lib/sign-in.mjs) at once: a timeout that kills this tool or init loses neither.
// The other verbs the bridge knows (check, cleanup, restore, …) belong to stage 3 and are not built yet.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { markSignIn, poolUser, refusedFor } from "../lib/sign-in.mjs";
import { EX, fail, out, parseArgs, requirePins } from "./guard.mjs";

const MODEL = join("K6_Platform", "load-tests", "model.json");
const TIMEOUT = 20_000;

const pins = requirePins("loadtest-stand");
const { verb } = parseArgs(process.argv.slice(2), ["--json"]);
if (verb !== "whoami") fail(`loadtest-stand ${verb}: not built yet — this vc-loadtest has only whoami`, EX.REFUSED);
if (!pins.host) fail("the trusted task lacks the stand host pin — run /loadtest-init again, then vc-secrets trust", EX.SETUP);

const root = process.cwd();
const readJson = (p) => {
  try {
    return JSON.parse(readFileSync(join(root, p), "utf8"));
  } catch {
    return null;
  }
};
const profile = readJson("project-profile.json");
const model = existsSync(join(root, MODEL)) ? readJson(MODEL) : null;
const adminLogin = profile?.loadtest?.stand?.adminLogin;
if (!adminLogin) fail("project-profile.json has no loadtest.stand.adminLogin — run /loadtest-init", EX.SETUP);
if (!model) fail(`${MODEL} is missing or not valid JSON`, EX.SETUP);

const origin = /^(localhost|127\.0\.0\.1):\d+$/.test(pins.host) ? `http://${pins.host}` : `https://${pins.host}`;

/** fetch with a timeout; { status, json } or { error }. The body is parsed, never returned whole. */
async function call(url, init = {}) {
  try {
    const r = await fetch(url, { ...init, redirect: init.redirect || "manual", signal: AbortSignal.timeout(TIMEOUT) });
    let json = null;
    try {
      json = await r.json();
    } catch {
      json = null;
    }
    return { status: r.status, json };
  } catch (e) {
    // A TypeError with no code is fetch refusing before it sends (a blocked port, a bad URL).
    return { error: e?.cause?.code || (e?.name === "TypeError" ? "FETCH_REFUSED" : e?.name) || "network error" };
  }
}

/** Network failures that happen before the request is sent: nothing reached the stand, so nothing is recorded. */
const NOT_SENT = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT|UND_ERR_CONNECT$|CERT_|ERR_TLS_|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT|UNABLE_TO_|FETCH_REFUSED$)/;

/**
 * One password sign-in on the pinned host: { token } or { why, refused } — `why` the status and the server's error code
 * only; `refused` when the server turned the credentials down (400/401), which the caller must not try again.
 */
async function signIn(username, password, extra = {}) {
  if (!password) return { why: "the password did not arrive from vc-secrets" };
  // No offline_access: a check needs no refresh token, and the stand would store one per run.
  const body = new URLSearchParams({ grant_type: "password", username, password, ...extra });
  const r = await call(`${origin}/connect/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" }, body });
  // Sent, but no answer (a timeout, a reset): the stand may have counted a failure, so it counts as one.
  if (r.error) return { why: r.error, ...(NOT_SENT.test(r.error) ? {} : { refused: true, unknown: true }) };
  if (r.status === 200 && typeof r.json?.access_token === "string") return { token: r.json.access_token };
  // The platform's machine code (`code`) says what happened; only login_failed (or no code at all) may be a wrong
  // password, and only that is recorded as a refusal. A stand in Production mode answers login_failed for a locked
  // account too, so the operator is told it can be either. Any other code (two_factor_required — the password was
  // accepted, MFA is on —, user_is_locked_out, user_cannot_login_in_store, password_expired, …) is a stand setting, not
  // the stored password: it is reported with the stand's own reason and not recorded.
  const desc = typeof r.json?.error_description === "string" ? r.json.error_description.replace(/\s+/g, " ").trim().slice(0, 200) : "";
  const vcCode = typeof r.json?.code === "string" ? r.json.code : null;
  const errorText = typeof r.json?.error === "string" ? `: ${r.json.error}${vcCode ? ` / ${vcCode}` : ""}${desc ? ` — ${desc}` : ""}` : "";
  const refused = r.json?.error === "invalid_grant" && (!vcCode || vcCode === "login_failed");
  return { why: `HTTP ${r.status}${errorText}`, refused, ...(vcCode ? { code: vcCode } : {}), ...(desc ? { reason: desc } : {}) };
}

const checks = [];
/**
 * Each check also carries its number (`n`): the bridge masks a stand password wherever it appears in the output, and a
 * password such as "admin" or "store" would rewrite the id itself — the number is what init reads.
 */
const NUM = Object.freeze({ admin: 1, pool: 2, storefront: 3 });
const add = (id, ok, detail, refused = false, unknown = false, code = null) => {
  const c = { n: NUM[id] || 0, id, ok, detail, ...(refused ? { refused: true } : {}), ...(unknown ? { unknown: true } : {}), ...(code ? { code } : {}) };
  checks.push(c);
  process.stdout.write(`${JSON.stringify({ check: c })}\n`);
};
/** One sign-in's outcome into the refusal record: a refusal added, a success cleared; anything else left as it was. */
const record = (id, user, s) => {
  if (s.token || s.refused) markSignIn(root, { id, host: pins.host, user, refused: !s.token, unknown: !!s.unknown, reason: s.reason });
};
/** A refusal on record for this account: report it and send nothing (init clears it for `--retry-sign-in <id>`). */
const onRecord = (id, user) => {
  const e = refusedFor(root, pins.host, { [id]: user })[0];
  if (!e) return false;
  const broken = String(e.at).startsWith("record unreadable");
  checks.push({ n: NUM[id], id, ok: false, refused: true, onRecord: true, ...(broken ? { broken: true } : e.outcome === "unknown" ? { unknown: true } : {}), detail: `${user}: not tried — its last sign-in on ${pins.host} (${e.at}) ${e.outcome === "unknown" ? "got no answer, or the record cannot be read" : `was refused${e.reason ? ` (${e.reason})` : ""}`}` });
  process.stdout.write(`${JSON.stringify({ check: checks[checks.length - 1] })}\n`);
  return true;
};
const done = () => out({ status: checks.every((c) => c.ok) ? "ok" : "failed", host: pins.host, checks }, checks.every((c) => c.ok) ? EX.OK : EX.FAILED);
// Whatever happens below, the checks made so far are reported: a sign-in already sent must not read as "did not run".
process.on("uncaughtException", (e) => { add("error", false, `whoami stopped: ${e?.message || e}`); done(); });
process.on("unhandledRejection", (e) => { add("error", false, `whoami stopped: ${e?.message || e}`); done(); });

// Admin.
if (!onRecord("admin", adminLogin)) {
  const s = await signIn(adminLogin, process.env.LOADTEST_ADMIN_PASSWORD);
  record("admin", adminLogin, s);
  if (!s.token) add("admin", false, `admin ${adminLogin} could not sign in on ${pins.host} (${s.why}${s.unknown ? ": no answer, the stand may have counted it" : ""})`, s.refused, s.unknown, s.code);
  else {
    const me = await call(`${origin}/api/platform/security/currentuser`, { headers: { authorization: `Bearer ${s.token}`, accept: "application/json" } });
    if (me.status === 200 && me.json?.userName) add("admin", true, `admin ${me.json.userName} signed in on ${pins.host}${me.json.isAdministrator ? " (administrator)" : ""}`);
    else add("admin", false, `admin ${adminLogin} got a token, but the current user did not answer (${me.error || `HTTP ${me.status}`})`);
  }
}

// Pool account.
{
  const user = poolUser(model);
  const storeId = model.environment?.storeId;
  if (!user || typeof storeId !== "string" || !storeId) add("pool", false, "model.json names no pool account (accounts, or groups.*.accounts in an older harness) or no environment.storeId");
  else if (!onRecord("pool", user)) {
    const s = await signIn(user, process.env.LOADTEST_ACCOUNT_PASSWORD, { storeId });
    record("pool", user, s);
    if (!s.token) add("pool", false, `pool account ${user} could not sign in on ${pins.host} (${s.why}${s.unknown ? ": no answer, the stand may have counted it" : ""})`, s.refused, s.unknown, s.code);
    else {
      const me = await call(`${origin}/graphql`, {
        method: "POST",
        headers: { authorization: `Bearer ${s.token}`, "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ query: "{ me { userName } }" }),
      });
      const name = me.json?.data?.me?.userName;
      if (me.status === 200 && name) add("pool", true, `pool account ${name} signed in (store ${storeId})`);
      else add("pool", false, `pool account ${user} got a token, but GraphQL me did not answer (${me.error || `HTTP ${me.status}`})`);
    }
  }
}

// Storefront: a GET, no credential.
{
  const url = model.environment?.storefrontUrl;
  if (typeof url !== "string" || !/^https?:\/\//.test(url) || !URL.canParse(url)) add("storefront", false, "model.json has no valid environment.storefrontUrl");
  else {
    const r = await call(url, { redirect: "follow", headers: { accept: "text/html" } });
    if (r.status >= 200 && r.status < 400) add("storefront", true, `storefront ${new URL(url).host} answers (HTTP ${r.status})`);
    else add("storefront", false, `storefront ${new URL(url).host} does not answer (${r.error || `HTTP ${r.status}`})`);
  }
}

done();
