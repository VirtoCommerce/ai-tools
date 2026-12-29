// Fills a new test environment and makes its two accounts: the platform's demo store, an admin and a buyer with
// passwords of their own, the store's address, the search index, and a check of the result. bin/env-fill.mjs runs it.
// It works only on an environment nobody has set up: the platform's documented first account still opens it, or this
// script's own saved passwords do. Passwords go into the credentials it returns and saves, never into its messages.
import { randomInt } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { statePath } from "./state.mjs";

export const DEMO = "B2B Sample Store";
const FIRST = { user: "admin", password: "store" };
const BUYER = { user: "b2badmin", email: "b2badmin@test.com" };
const STORE = "B2B-store";
const INDEXES = ["Category", "Product", "Member", "CustomerOrder", "ContentFile", "Pages"];

export class Stop extends Error {}

export const credentialsFile = (name) => join(dirname(statePath()), "environments", `${name}.md`);
export function readCredentials(name) {
  const file = credentialsFile(name);
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8").match(/```json\n([\s\S]+?)\n```/)?.[1] ?? "null") : null;
}

const LOCAL = /^(localhost|127\.0\.0\.1)$/;
/** Only a new environment of the vcptcore project, or a platform on this computer: never a customer's or a shared one. */
export function target(platform, storefront) {
  const p = new URL(platform);
  const s = new URL(storefront);
  const own = (n) => [`front-${n}`, `${n}-front`, `${n}-storefront`].map((x) => `${x}.govirto.com`);
  const local = LOCAL.test(p.hostname) && LOCAL.test(s.hostname);
  const name = p.hostname.match(/^(vcptcore-[a-z0-9]+)\.govirto\.com$/)?.[1];
  if (!local && (!name || p.protocol !== "https:" || s.protocol !== "https:" || !own(name).includes(s.hostname))) throw new Stop(`${p.host} is not an environment this script may fill: only https://vcptcore-<name>.govirto.com with its own storefront`);
  return { name: name ?? `local-${p.port || 80}`, platform: p.origin, storefront: s.origin };
}

const SETS = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnpqrstuvwxyz", "23456789", "-_!"];
/** Every kind of character a password policy may ask for, none that look alike. */
export function newPassword(length = 18) {
  const any = SETS.join("");
  const chars = [...SETS, ...Array(length - SETS.length).fill(any)].map((set) => set[randomInt(set.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

/**
 * @param saved the credentials a run before this one saved, or null
 * @param save called with the credentials before each password is set, so that none is ever lost
 */
export async function fill({ platform, storefront, saved, save, say = () => {}, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const creds = saved ?? { platform, storefront, admin: { login: FIRST.user, password: newPassword() }, buyer: { login: BUYER.email, password: newPassword() } };

  async function send(url, init = {}) {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(60000), ...init });
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // an empty answer or a proxy's page
    }
    return { status: res.status, body };
  }
  const signIn = async (origin, username, password, more = {}) => {
    const r = await send(`${origin}/connect/token`, { method: "POST", body: new URLSearchParams({ grant_type: "password", username, password, ...more }) });
    if (r.status >= 500) throw new Stop(`the platform answers ${r.status} to a sign-in: it is not ready yet, run this again later`);
    return r.body?.access_token ?? null;
  };

  let token = null;
  async function api(method, path, body) {
    for (let again = false; ; again = true) {
      const r = await send(platform + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      if (r.status === 401 && !again) {
        await secureAdmin();
        continue;
      }
      if (r.status >= 400) throw new Stop(`${method} ${path.split("?")[0]} answered ${r.status}`);
      return r.body;
    }
  }
  const accepted = (r, what) => {
    if (r?.succeeded === false) throw new Stop(`${what}: ${JSON.stringify(r.errors ?? [])}`);
  };

  // The import brings an admin record of its own, so the first password works again after it and this runs twice.
  // A new password each time: the platform refuses one the account has had before.
  async function secureAdmin() {
    const first = await signIn(platform, FIRST.user, FIRST.password);
    if (first) {
      creds.admin.password = newPassword();
      save(creds);
      token = first;
      accepted(await api("POST", `/api/platform/security/users/${FIRST.user}/changepassword`, { oldPassword: FIRST.password, newPassword: creds.admin.password }), "the admin password was refused");
    }
    token = await signIn(platform, creds.admin.login, creds.admin.password);
    if (!token) throw new Stop("the saved admin password no longer opens this environment: somebody has changed it");
  }

  async function follow(id, what) {
    for (let i = 0; i < 300; i++) {
      await sleep(3000);
      const n = (await api("POST", "/api/platform/pushnotifications", { ids: [id], start: 0, count: 1 }))?.notifyEvents?.[0];
      if (i % 5 === 4 && n?.description) say(`${what}: ${n.description}`);
      if (n?.finished) return n;
    }
    throw new Stop(`${what} has not finished in 15 minutes: run this again, it goes on from here`);
  }

  // Before the first change: an environment this script has not begun must be untouched.
  const demo = await send(`${platform}/api/platform/sampledata/state`);
  if (!["Undefined", "Processing", "Completed"].includes(demo.body)) throw new Stop(`this platform cannot install the demo store (HTTP ${demo.status})`);
  if (!saved) {
    token = await signIn(platform, FIRST.user, FIRST.password);
    if (!token) throw new Stop("somebody has already set an admin password here, so this environment is not new: nothing was changed");
    const stores = await api("POST", "/api/stores/search", { take: 1 });
    if (demo.body !== "Undefined" || stores.totalCount > 0) throw new Stop("this environment already has a store or demo data: nothing was changed");
  }

  say("admin password");
  await secureAdmin();

  if (demo.body === "Undefined") {
    say("demo store");
    const started = await api("POST", `/api/platform/sampledata/import?name=${encodeURIComponent(DEMO)}`);
    if (!started?.id) throw new Stop(`the platform offers no "${DEMO}"`);
    const done = await follow(started.id, "demo store");
    if (done.errorCount) throw new Stop(`the demo store came with errors: ${JSON.stringify(done.errors).slice(0, 600)}`);
  } else if (demo.body === "Processing") {
    say("demo store: already on its way");
    for (let i = 0; (await send(`${platform}/api/platform/sampledata/state`)).body === "Processing"; i++) {
      if (i > 300) throw new Stop("the demo store has not finished in 15 minutes: run this again, it goes on from here");
      await sleep(3000);
    }
  }
  await secureAdmin();

  // The demo accounts come with passwords everybody can look up.
  say("accounts");
  const { users = [] } = await api("POST", "/api/platform/security/users/search", { take: 100 });
  if (!users.some((u) => u.userName === BUYER.user)) throw new Stop("the demo store came without its buyer");
  save(creds);
  for (const u of users.filter((x) => x.userName !== FIRST.user)) {
    const password = u.userName === BUYER.user ? creds.buyer.password : newPassword(24);
    accepted(await api("POST", `/api/platform/security/users/${encodeURIComponent(u.userName)}/resetpassword`, { newPassword: password, forcePasswordChangeOnNextSignIn: false }), `the password of ${u.userName} was refused`);
  }

  say("store address");
  const store = await api("GET", `/api/stores/${STORE}`);
  if (store.url !== storefront || store.secureUrl !== storefront) await api("PUT", "/api/stores", { ...store, url: storefront, secureUrl: storefront });

  // Without this the back office opens on its first-run wizard instead of the workspace.
  const step = await api("GET", "/api/platform/settings/VirtoCommerce.SetupStep");
  if (step.value !== "workspace") await api("POST", "/api/platform/settings", [{ ...step, value: "workspace" }]);

  say("search index");
  const known = new Set((await api("GET", "/api/search/indexes")).map((x) => x.documentType));
  const job = await api("POST", "/api/search/indexes/index", INDEXES.filter((t) => known.has(t)).map((documentType) => ({ documentType, deleteExistingIndex: true })));
  const index = await follow(job.id, "search index");

  say("check");
  const query = `{ products(storeId: "${STORE}", currencyCode: "USD", cultureName: "en-US", first: 20) { totalCount items { images { url } price { list { amount } } } } }`;
  const seen = (await send(`${platform}/graphql`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }) })).body?.data?.products;
  const items = seen?.items ?? [];
  const front = await send(storefront).then((r) => r.status === 200, () => false);
  return {
    ...(index.errorCount ? { indexErrors: JSON.stringify(index.errors).slice(0, 600) } : {}),
    products: seen?.totalCount ?? 0,
    withPriceAndPicture: `${items.filter((p) => p.price?.list?.amount > 0 && p.images?.length).length} of the first ${items.length}`,
    adminSignsIn: Boolean(await signIn(platform, creds.admin.login, creds.admin.password)),
    firstPasswordClosed: !(await signIn(platform, FIRST.user, FIRST.password)),
    buyerSignsIn: Boolean(await signIn(platform, creds.buyer.login, creds.buyer.password, { storeId: STORE })),
    storefrontAnswers: front,
  };
}

export const isReady = (r) => r.products > 0 && !r.indexErrors && r.adminSignsIn && r.firstPasswordClosed && r.buyerSignsIn;
