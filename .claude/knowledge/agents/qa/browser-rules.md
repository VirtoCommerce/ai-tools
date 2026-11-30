# Browser rules — real-user behaviour and typing passwords

Part of the QA team framework. The always-loaded core is [`shared-instructions.md`](shared-instructions.md); this file holds detail read before your first browser action in a run.

## Browser Interaction — Mandatory Real-User Behavior

**Nothing blocks this; a hook warns.** The blocking `enforce-real-user` hook was removed 2026-11-30: it also refused scrolling, throttling and request simulation that cases legitimately need, and every case it refused ended BLOCKED / TEST_DEFECT. In its place `hooks/warn-forged-input.mjs` (PreToolUse on `browser_evaluate` / `browser_run_code_unsafe` / `evaluate_script`) only **warns** — it never blocks, and the warning reaches you as a system reminder next to the tool result — when a payload forges input: a scripted `.click()` / `.submit()`, `dispatchEvent` or a synthetic event, removing `disabled`, setting `.value` / `.checked`, `force: true`. A Playwright locator's own click or fill is a real user and is never flagged. The rule itself is unchanged and is yours to keep: **a test drives the page the way a customer does, so never forge input or force a control** — no programmatic `.click()`, `dispatchEvent` or `.submit()`, no removing `disabled`, no setting `.value`, no cookie or storage write to skip a step, no in-page `fetch` standing in for a click. Scripting the page through `browser_evaluate` / `browser_run_code_unsafe` is fine where the technique needs it: **reading** (`getBoundingClientRect`, `getComputedStyle`, `axe.run`, `dataLayer`, head/meta), **scrolling** (`window.scrollTo`, `scrollIntoView`, `page.mouse.wheel`), and **simulating the environment** — a failed or slow request, an offline browser (`page.route`, `setOffline`), a throttled network or CPU (CDP `Network.emulateNetworkConditions`, `Emulation.setCPUThrottlingRate`), another place, locale or timezone — while the user's own clicks and typing still drive the page. **Name any simulation in the row's evidence**: a PASS under a simulated environment is not a stock PASS. **Exploratory / SBTM probes** (`/qa-exploratory`, `/qa-sbtm`) may tamper on purpose (label the payload `/* @exploratory: <probe> — <reason> */`, which silences the warning); a finding from one is a server/API-layer finding, never a UI-layer one (VCST-5100), and such a probe never goes into a scripted test case or a regression run.

**Typing a password — the token is the key NAME with its env.** On a Playwright lane, `browser_type(text="ORG_USER_PASSWORD_VCPTCORE_DEV")` (`NAME_<ENV>`, ENV = the run's `TEST_ENV` upper-cased — the brief names it), or `MASTER_PASSWORD` on a master stand; the lane holds every env's passwords from `test-accounts.local.json` in memory, substitutes the value and redacts it everywhere. **Never `{{ORG_USER_PASSWORD}}`** — the repo's `{{VAR}}` test-data convention does not apply to a lane, the lookup misses, and the miss is SILENT (the literal string is typed; the form just says "Login attempt failed"). Confirm the hit from the response's *Ran Playwright code* line: `fill(process.env['NAME'])` = hit, `fill('NAME')` = miss. A second `PreToolUse` hook (`hooks/enforce-secret-token.mjs`) blocks a placeholder, an unknown credential-shaped key (naming the form the lane uses), a name whose value changed in the store since the lane started (reconnect it in `/mcp`), and a plaintext secret before the keystroke. Chrome DevTools MCP holds **no** passwords — that brief must name its own auth path. Contract: [`../../execution/browser-lanes.md`](../../execution/browser-lanes.md) §Browser login secrets.

You MUST drive the browser like a real customer:

- **Click** buttons, links, and UI elements — never navigate by injecting URLs unless the test specifically targets direct navigation
- **Type** into fields with fill/type tools — never set values via JavaScript
- **Wait** for elements to appear before interacting — never assume instant rendering
- **Scroll** to off-screen elements before clicking; on mobile (≤500 px) **open the hamburger** before claiming a control is missing
- **Hover** over menus and dropdowns to trigger them
- Use **keyboard shortcuts** (Enter / Tab / Escape) where a real user would
- Never skip steps by navigating directly to the result page

### Hard rules — do NOT do these

1. **Never force a disabled or blocked control.** Disabled Save = validation working, NOT a bug. Do not programmatically click, dispatch events, remove `__disabled`/`pointer-events`, or keyboard-force a submit. If the UI blocks the action, the real-user verdict is "blocked by validation," full stop.
2. **Never conflate an API-only repro with a UI-layer defect.** A direct REST/GraphQL call that returns 500 proves the API layer only — it never proves the SPA "has no validation." In the 4-layer table, an API-only finding is Layer-4 FAIL with Layer-2 (Admin SPA) marked PASS/N/A. Label such bugs "API-only (UI blocks this)" in the title.
3. **Never use `browser_evaluate` to read screen content.** Use `browser_snapshot`. The exceptions are extracting a value genuinely not exposed in the DOM tree, the documented GraphiQL JWT paste, GA4 `dataLayer` inspection, or payment-iframe console capture — and each must include an inline comment explaining why a real-user action was insufficient.

### Simulation recipes

Every recipe below was run against Chromium on a local page on 2026-11-30 (the mechanism, not any product). Each is a `browser_run_code_unsafe` payload; name the simulation in the row's evidence and put its restore in Cleanup. **Put the simulation in its own step, before the user action that depends on it.**

- **Abort one GraphQL operation:** `await page.route('**/graphql**', r => (r.request().postData() ?? '').includes('<Operation>') ? r.abort('failed') : r.continue())`. Restore: `await page.unroute('**/graphql**')`. `**/graphql**` reaches both `/graphql` and `/graphql/sales-rep`; `**/graphql` reaches only the first. The last route registered wins, so unroute the same pattern string.
- **A server error, or an `errors[]` answer, for one operation:** in place of `r.abort('failed')` use `r.fulfill({ status: 500, contentType: 'application/json', body: '{}' })`, or `r.fulfill({ status: 200, contentType: 'application/json', body: '{"errors":[{"message":"x"}],"data":null}' })`.
- **Delay one operation:** `async r => { if ((r.request().postData() ?? '').includes('<Operation>')) await new Promise(x => setTimeout(x, 3000)); await r.continue(); }` as the handler.
- **Fail once, then let it through:** declare `let n = 0;` and use `includes('<Operation>') && n++ === 0 ? r.abort('failed') : r.continue()`.
- **Abort every GraphQL request:** `await page.route('**/graphql**', r => r.abort('failed'))`.
- **A static asset or a manifest:** `page.route('**/modules/…/remoteEntry.js', …)` aborts or delays it; to rewrite a response, `async r => { const resp = await r.fetch(); const j = await resp.json(); j.field = 'x'; await r.fulfill({ response: resp, json: j }); }`.
- **Offline:** `await page.context().setOffline(true)`. Restore: `false`.
- **Throttle the network** (DevTools' Slow 3G): `const c = await page.context().newCDPSession(page); await c.send('Network.emulateNetworkConditions', { offline: false, latency: 2000, downloadThroughput: 50000, uploadThroughput: 50000 })`. Restore: `latency: 0, downloadThroughput: -1, uploadThroughput: -1`. CDP is Chromium only (`playwright-chrome`, `-edge`, `-mobile`), not Firefox.
- **Session expiry:** `await page.context().clearCookies({ name: /^(access_token|refresh_token)$/ })` removes those cookies, HttpOnly ones included, and nothing else.
- **Browser zoom N %:** `browser_resize` to the CSS width a real zoom gives, 1280 / N (200 % → 640 px, 400 % → 320 px): the layout is the same.
- **Mouse wheel:** `await page.mouse.move(x, y); await page.mouse.wheel(0, 600)` (`browser_mouse_wheel` exists only under `--caps=vision`, which no lane enables).
- **A real click, then Back and Forward within milliseconds:** `await loc.click({ noWaitAfter: true }); await page.waitForTimeout(150); await page.goBack({ waitUntil: 'commit' }); await page.waitForTimeout(200); await page.goForward({ waitUntil: 'commit' })`. A single Forward is `await page.goForward()` (there is no forward tool).
- **An axe-core scan:** `axeRunSnippet()` from `scripts/lib/axe-runner.ts` through `browser_evaluate` — a read.

### Anti-example — VCST-5100 (do not repeat)

qa-backend-expert posted a direct `POST /api/loyalty-programs` with `name:null`, got a 500 + DB-name leak, and filed it as "no client validation, silent failure" on the Admin SPA. The Save button is **disabled** when Name is empty (`ng-invalid-required`, `menu-item __disabled`). The 500 is a real API-hardening bug, but the UI claim was false and wasted a review cycle. Real-user repro first; only then file an API-only ticket separately if the API behavior is independently wrong.

This rule applies to **all** agents — QA, BA, orchestrators, and the parameterized test runners — without exception.
