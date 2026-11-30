#!/usr/bin/env node
// PreToolUse hook — enforces real-user browser interaction.
//
// Blocks MCP browser evaluation tools (browser_evaluate, browser_run_code_unsafe,
// evaluate_script) unless the JS payload matches a documented exception. Wired
// via the plugin manifest hooks/hooks.json (PreToolUse, ${CLAUDE_PLUGIN_ROOT}) so
// it ships with the plugin; a per-machine .claude/settings.json entry may also
// point here. Both matchers take ANY MCP server name (`^mcp__.+__…$`): a
// plugin-provided browser server is namespaced `mcp__plugin_<plugin>_<server>__…`,
// which the old `mcp__playwright-(chrome|…)__` matcher never fired on. Source of rule: knowledge/agents/qa/shared-instructions.md
// §"Browser Interaction — Mandatory Real-User Behavior". Rationale: a real user
// cannot click a disabled control, so forcing one proves nothing.

import { readFileSync } from "node:fs";

const ALLOWED_PATTERNS = [
  // GraphiQL JWT paste — CodeMirror doesn't sync with browser_fill/type for
  // ~1800-char tokens; canonical workaround in graphiql-interaction.md.
  /execCommand\(\s*['"]insertText['"]/,
  // GA4 verification — dataLayer / gtag are JS-only side effects, no UI surface.
  /\b(window\.)?dataLayer\b/,
  /\bgtag\s*\(/,
  // Cross-origin iframe inspection (Skyflow / CyberSource payment frames).
  /document\.querySelector(All)?\(\s*['"][^'"]*iframe/,
  // Read-only layout / a11y measurement — /qa-design (and formerly suite 048b
  // Layout Stability, removed 2026-07-25). These snippets only READ geometry &
  // computed style (no clicks, no typing, no forced controls, no page-state
  // mutation), so they don't violate the real-user rule — they were simply never
  // allowlisted, which used to block the whole layout-stability suite.
  // Canonical source: scripts/lib/measure-layout.ts
  // (LAYOUT_SNIPPETS + spacing/alignment/overflow/touch-target/rect/FOUC audits).
  /window\.__layoutAudit\b/, // CLS observer install/read
  /['"]layout-shift['"]/, // PerformanceObserver CLS
  /\bgetBoundingClientRect\s*\(/, // rect snapshots, overflow, alignment, touch targets
  /\bgetComputedStyle\s*\(/, // spacing, contrast, focus-indicator, overflow audits
  /\bdocument\.fonts\b/, // FOUC / font-swap readiness
  /\b(naturalWidth|naturalHeight)\b/, // image aspect-ratio audit (BL-UI-010)
  // Read-only axe-core a11y scan — /qa-accessibility (ui-ux-expert). The canonical
  // axeRunSnippet() from scripts/lib/axe-runner.ts self-loads axe-core and calls
  // window.axe.run() to READ WCAG violations; no clicks, typing, or page-state
  // mutation — same read-only spirit as the layout/measurement exceptions above.
  // Previously blocked, forcing a per-run /* @allow-eval */ sentinel on every audit.
  /\baxe\.run\s*\(/, // axe-core scan invocation
  /\bwindow\.axe\b/, // axe global presence/self-load check
  /['"]axe-core['"]/, // axe-core CDN/local script injection
  // Read-only SEO <head> inspection — PreRender/SEO verification (VCST-5108).
  // These snippets only READ document head meta/link/JSON-LD to compare the
  // hydrated SPA's SEO output against the prerendered snapshot. No clicks,
  // typing, or page-state mutation — same read-only spirit as the layout/a11y
  // and payment-iframe exceptions above.
  /\bdocument\.title\b/, // final hydrated <title>
  /meta\[name=['"]robots['"]\]/, // robots index/noindex check
  /link\[rel=['"]canonical['"]\]/, // canonical URL check
  /script\[type=['"]application\/ld\+json['"]\]/, // JSON-LD Product schema
  // Open Graph / Twitter card tags, added 2026-09-07. The set above covered every
  // <head> element the SEO cases assert EXCEPT a bare `meta[property="og:*"]` read,
  // so a case whose only head-dependent oracle is og:url (suite 001 CAT-049) could
  // not be written honestly: the sole way past this allowlist was to pad the
  // evaluate call with an unrelated document.title read purely to match a pattern,
  // which is the bypass this hook's own block message forbids. Same read-only
  // spirit as its siblings — a property-scoped meta selector cannot click, type,
  // or mutate page state.
  //
  // MIRROR NOTE: this file ships TWICE — `.claude/hooks/` and `plugins/vc-fix/hooks/`
  // — and BOTH copies are registered (`.claude/settings.json` and
  // `plugins/vc-fix/hooks/hooks.json`). Hooks are AND-gated, so the STALE copy denies
  // whatever the fresh one allows. Patching one side left the other 6 weeks behind and
  // silently blocked the very case the allowlist entry was added for — measured on
  // suite 001 CAT-049 in run REG-2026-09-07-2225. Any change here must land in both
  // files, in the same commit. NOTHING ENFORCES THIS ANY MORE: `mirror:check` held the two
  // copies byte-identical until it was removed on 2026-09-19, so a one-sided patch now drifts
  // silently — exactly the failure the measured incident above describes.
  /meta\[property=['"](?:og|twitter):[a-z:_-]+['"]\]/i, // og:/twitter: card tags
  // Explicit opt-in for UI-FIX / DEBUG DOM experiments. A layout/CSS fix often
  // can't be proven without trying the corrected DOM/CSS live (e.g. move a node,
  // toggle a class) and re-measuring. Including this sentinel in the payload is a
  // deliberate "I am debugging/validating a fix, not running a test" declaration.
  // NOT for test runs — a test must drive real user actions (click/type), never a
  // scripted mutation. Pair with a read-only measure (measure-layout.ts) to prove
  // the result numerically. Convention: `/* @allow-eval: <one-line reason> */`.
  /@allow-eval\b/,
  // Explicit opt-in for EXPLORATORY / SBTM probes (/qa-exploratory, /qa-sbtm —
  // skills/qa-sbtm/modern-web-attack-surface.md). Those charters use the page as an
  // attack tool on purpose: strip a `disabled` attribute, replay a fetch with a
  // tampered body, read `window.__APOLLO_CLIENT__`. The question they ask is whether
  // the SERVER holds, so a finding from such a probe is a server/API-layer finding,
  // never a UI-layer one (VCST-5100). NOT for scripted test cases or regression runs.
  // Convention: `/* @exploratory: <charter or probe id> — <one-line reason> */`.
  /@exploratory\b/,
];

// WebAuthn virtual authenticator — passkey testing (VCST-6121). A passkey ceremony
// needs an authenticator, and the only one a browser lane can have is Chrome's
// virtual one, set up over CDP (`page.context().newCDPSession(page)` →
// `WebAuthn.addVirtualAuthenticator`). That emulates the DEVICE, not the user: the
// ceremony itself is still driven by real clicks on the page. So the payload passes
// only when it sends WebAuthn domain commands AND touches the page in no other way —
// a pattern in ALLOWED_PATTERNS would let any payload that merely mentions one through.
const WEBAUTHN_CDP =
  /['"]WebAuthn\.(?:enable|disable|addVirtualAuthenticator|removeVirtualAuthenticator|addCredential|getCredential|getCredentials|removeCredential|clearCredentials|setUserVerified|setAutomaticPresenceSimulation|setResponseOverrideBits|setCredentialProperties)['"]/;
const PAGE_ACTION =
  /\.(?:click|dblclick|fill|type|press|pressSequentially|check|uncheck|selectOption|setInputFiles|dispatchEvent|tap|hover|focus|evaluate|evaluateHandle|\$eval|\$\$eval|goto|reload|setContent|route|addInitScript|exposeFunction|exposeBinding)\s*\(|\b(?:removeAttribute|setAttribute|innerHTML|outerHTML)\b|\.disabled\s*=|['"](?:Runtime|DOM|Input|Page|Network|Fetch|Emulation)\./;

// --- Allowed by what the payload DOES, not by what it mentions (2026-11-06) -------------------
// The allow-list above names reads one by one, so every new read-only probe (a class list, a
// Swiper instance's lock state, a walk of document.styleSheets) was blocked until someone added
// a regex — and a test lane had no way to time real input or print to PDF at all. Measured on
// VCST-6529: S-4's resize/click burst ran as single MCP calls ~570 ms apart, S-5/S-8 had to fall
// back on the debug-only @allow-eval, and S-10's paged-media print stayed BLOCKED. The rule this
// hook enforces is "no forged user input, no forced control"; the three gates below allow
// exactly what keeps that rule.

// 1. A browser_evaluate / evaluate_script payload that changes nothing. Any synthetic input,
//    member assignment, DOM / CSSOM / storage write, navigation, network call or dynamic code
//    makes it a mutation, and the payload falls through to the allow-list as before.
const DOM_MUTATION = new RegExp(
  [
    String.raw`\.(?:click|dblclick|focus|blur|submit|requestSubmit|reset|select|showModal|showPopover|hidePopover|togglePopover|close)\s*\(`,
    String.raw`\b(?:dispatchEvent|fireEvent|initEvent|new\s+(?:Mouse|Keyboard|Pointer|Touch|Input|Focus|Submit|Custom)?Event)\b`,
    String.raw`\b(?:setAttribute|removeAttribute|toggleAttribute|setAttributeNS|removeAttributeNS)\b`,
    String.raw`\b(?:appendChild|insertBefore|removeChild|replaceChild|replaceChildren|replaceWith|insertAdjacent\w*|createElement|createElementNS|cloneNode|attachShadow)\b`,
    String.raw`\.(?:append|prepend|before|after|remove|add|toggle|replace|setProperty|removeProperty|insertRule|deleteRule|replaceSync|setItem|removeItem|clear|assign|reload|pushState|replaceState|open|write|writeln|execCommand|slideNext|slidePrev|slideTo|update|destroy|init|play|pause)\s*\(`,
    String.raw`\b(?:fetch|XMLHttpRequest|sendBeacon|WebSocket|EventSource|eval|Function|import|setTimeout|setInterval|requestAnimationFrame|postMessage)\s*\(`,
    // any member or index assignment, compound assignment or ++/-- on a member
    String.raw`(?:[\w$\])]\.[\w$]+|\])\s*(?:[-+*/%&|^]|\*\*|<<|>>>?|\?\?|&&|\|\|)?=(?!=)`,
    String.raw`(?:\+\+|--)\s*[\w$]+(?:\.[\w$]+)+|[\w$]+(?:\.[\w$]+)+\s*(?:\+\+|--)`,
    String.raw`\b(?:document\.cookie|location|document\.designMode)\s*=(?!=)`,
  ].join("|"),
);

// 1a. Scrolling (2026-11-30). A real user scrolls, and a scroll cannot put the page in a state a user
//     could not reach: it forges no input, unlocks no control and writes nothing. It was in
//     DOM_MUTATION only because it is a method call, which blocked the `[SCROLL]` step the case
//     template itself prescribes. The scroll calls and `scrollTop`/`scrollLeft` assignments are
//     neutralised BEFORE the mutation test, so what is left of the payload is still judged:
//     `window.scrollTo(0, 0); el.click()` stays blocked on the click, not allowed on the scroll.
const SCROLL_CALL =
  /(?:\.\s*(?:scrollTo|scrollBy|scroll|scrollIntoView|scrollIntoViewIfNeeded)|\b(?:scrollTo|scrollBy))\s*\(/g;
const SCROLL_ASSIGN = /\.\s*scroll(?:Top|Left)\s*(?:[-+*/%]|\*\*)?=(?!=)/g;
const withoutScrolling = (js) => js.replace(SCROLL_CALL, "(").replace(SCROLL_ASSIGN, " ");

// 2. A browser_run_code_unsafe payload that drives the page only through Playwright's own input
//    and capture APIs (locator actions with their actionability checks, page.mouse / keyboard /
//    touchscreen, setViewportSize, waitFor*, screenshot, pdf, emulateMedia). Those send trusted
//    browser input, exactly what browser_click / browser_resize do one call at a time — so a
//    timed burst or a real paged-media print is still a real user. Anything that runs page JS,
//    forces past actionability, talks to the API behind the UI or forges identity is not.
//    `.fetch(` as a METHOD (route.fetch — re-issue the intercepted request) is not the bare
//    `fetch(` that calls the API behind the UI, so only a bare or window.-qualified one is refused.
const PW_FORBIDDEN =
  /\.(?:evaluate|evaluateHandle|evaluateAll|\$eval|\$\$eval|addInitScript|addScriptTag|addStyleTag|exposeFunction|exposeBinding|setContent|dispatchEvent|setExtraHTTPHeaders|addCookies|clearCookies|setHTTPCredentials)\s*\(|\bforce\s*:\s*true\b|\.request\.|\brequest\s*\.\s*(?:get|post|put|patch|delete|fetch)\s*\(|(?<![\w$.])(?:fetch|eval|Function|require|import)\s*\(|\b(?:window|globalThis|self)\s*\.\s*(?:fetch|eval|Function)\s*\(|\bprocess\.|\bchild_process\b|\bfs\./;
const PW_PAGE_CODE = /\bpage\b/;

// 2a. Environment simulation in a test lane (2026-11-30). What a case needs when the question is "what
//     does the UI do when the NETWORK / DEVICE / PLACE is not the stock one": a failed or slow
//     request, offline, a throttled network or CPU, another geolocation or permission. That emulates
//     the ENVIRONMENT, not the user — the same line the WebAuthn exception draws — and the user's
//     own clicks still drive the page. Before this, `route`/`setOffline`/`newCDPSession` were
//     forbidden outright, and every case that needed one ended BLOCKED/TEST_DEFECT (85 ledger rows,
//     sprint-26-22 .. stable-16). It is allowed only when ALL of these hold:
//       - the payload declares `/* @simulate: <what> */`, so a PASS under a simulated environment is
//         never mistaken for a stock one (the same marker section 3 uses for CSS/token injection);
//       - it uses the simulation primitives below and nothing in PW_FORBIDDEN (no evaluate, no
//         injected script, no page.request / fetch, no forced click, no cookie or header write);
//       - it does not tamper with the OUTGOING request (`postData:` in route.continue): a request
//         the UI would never send is a server-layer probe, which is `@exploratory`'s business;
//       - a CDP session sends only the emulation commands in SIM_CDP — a session is otherwise a
//         way to run any CDP command, input forging included.
//     `unroute` only removes a mock, so it needs no declaration.
const PW_SIMULATION_API =
  /\.(?:route|routeFromHAR|routeWebSocket|setOffline|setGeolocation|grantPermissions|clearPermissions|newCDPSession)\s*\(/;
const SIM_CDP = new Set([
  // network conditions: latency, throughput, offline, blocked URLs, cache
  "Network.enable",
  "Network.disable",
  "Network.emulateNetworkConditions",
  "Network.setBlockedURLs",
  "Network.setCacheDisabled",
  "Network.clearBrowserCache",
  "Network.setUserAgentOverride",
  // CPU, device, locale, place, media
  "Emulation.setCPUThrottlingRate",
  "Emulation.setTimezoneOverride",
  "Emulation.setLocaleOverride",
  "Emulation.setGeolocationOverride",
  "Emulation.clearGeolocationOverride",
  "Emulation.setUserAgentOverride",
  "Emulation.setDeviceMetricsOverride",
  "Emulation.clearDeviceMetricsOverride",
  "Emulation.setTouchEmulationEnabled",
  "Emulation.setEmulatedMedia",
  "Emulation.setEmulatedVisionDeficiency",
]);
function simulationOnly(js) {
  if (/\bpostData\s*:/.test(js)) return false;
  if (/\bnewCDPSession\s*\(/.test(js)) {
    const commands = [...js.matchAll(/['"]([A-Z][A-Za-z]*\.[A-Za-z]+)['"]/g)].map((m) => m[1]);
    if (commands.length === 0 || !commands.every((c) => SIM_CDP.has(c))) return false;
  }
  return true;
}

// 3. Environment simulation, declared: a scenario whose technique is "what if a fork / plugin /
//    preset ships this CSS or token" may inject that stylesheet or set that token, marked
//    `/* @simulate: <what is simulated> */` so a reviewer can tell a simulated-environment result
//    from a stock one. It may change the page's STYLE and attributes; it may never forge input or
//    unlock a control — those still need a real click on what the stand renders. (This is the
//    browser_evaluate half of the marker. In browser_run_code_unsafe the same marker unlocks the
//    network / device simulation primitives of 2a — see allowedByBehaviour.)
const SIMULATE = /@simulate\s*:\s*\S/;
const FORGED_INPUT =
  /\.(?:click|dblclick|submit|requestSubmit)\s*\(|\b(?:dispatchEvent|fireEvent|initEvent)\b|\bnew\s+(?:Mouse|Keyboard|Pointer|Touch|Input|Submit)Event\b|\.(?:value|checked|selected|disabled|readOnly)\s*=(?!=)|removeAttribute\s*\(\s*['"](?:disabled|readonly|aria-disabled|inert)['"]|\b(?:fetch|XMLHttpRequest|sendBeacon)\s*\(/;

function allowedByBehaviour(toolName, js) {
  if (!js.trim()) return false;
  if (/__browser_run_code_unsafe$/.test(toolName)) {
    // Playwright code: its own input / capture / scroll APIs always; environment simulation only
    // when declared and limited to the primitives of 2a. The `@simulate` marker no longer waves
    // ANY run-code payload through (it used to let `page.evaluate(...)` pass when it held no
    // forged click) — it now unlocks exactly the simulation primitives, and nothing else.
    if (!PW_PAGE_CODE.test(js) || PW_FORBIDDEN.test(js)) return false;
    if (!PW_SIMULATION_API.test(js)) return true;
    return SIMULATE.test(js) && simulationOnly(js);
  }
  if (SIMULATE.test(js) && !FORGED_INPUT.test(js)) return true;
  return !DOM_MUTATION.test(withoutScrolling(js));
}

const BLOCK_MESSAGE = [
  "BLOCKED by real-user interaction rule.",
  "",
  "You attempted to call a browser evaluate/run-code tool with a payload that does more than",
  "read, scroll, drive real input or simulate the environment. Prefer the real-user MCP tools:",
  "browser_click, browser_type, browser_fill_form, browser_press_key (PageDown / End / Space",
  "scroll), browser_hover, browser_snapshot, browser_wait_for.",
  "",
  "Why this is enforced:",
  "  - A disabled Save button = validation working, NOT a bug (VCST-5100 lesson).",
  "  - An API-only repro is NOT a UI-layer defect.",
  "  - Tests must validate the user experience, not just an end state.",
  "  - Forcing a blocked control manufactures false positives that waste review cycles.",
  "",
  "Allowed by what the payload does:",
  "  - browser_evaluate / evaluate_script that only READS: no synthetic input, no member",
  "    assignment, no DOM / CSSOM / storage write, no navigation, no network, no eval.",
  "  - SCROLLING, in either tool: window.scrollTo / scrollBy, el.scrollIntoView, el.scrollTop =",
  "    (evaluate), page.mouse.wheel / locator.scrollIntoViewIfNeeded (run_code). A scroll next to",
  "    a click or a write is judged on the click or the write.",
  "  - browser_run_code_unsafe that drives the page only through Playwright input and capture",
  "    (locator actions, page.mouse / keyboard, setViewportSize, waitFor*, screenshot, pdf,",
  "    emulateMedia, unroute) — no evaluate, addScriptTag/StyleTag, force:true, page.request.",
  "  - /* @simulate: <what> */ in browser_run_code_unsafe — simulate the ENVIRONMENT, never the",
  "    user: page.route / context.route (abort, fulfill, delay then continue, route.fetch),",
  "    setOffline, setGeolocation, grantPermissions, and a CDP session that sends only",
  "    Network.emulateNetworkConditions / setBlockedURLs / setCacheDisabled and",
  "    Emulation.setCPUThrottlingRate / setTimezoneOverride / setLocaleOverride / setGeolocation- /",
  "    setDeviceMetricsOverride / setEmulatedMedia. NOT even then: evaluate, addInitScript,",
  "    addScriptTag, force:true, page.request / fetch, cookie or header writes, route.continue",
  "    with postData:, any other CDP command. Name the simulation in the row's evidence.",
  "  - /* @simulate: <what> */ in browser_evaluate — inject the CSS / token a fork, plugin or",
  "                                 preset would ship; may restyle the page, may never click,",
  "                                 submit, set .value or unlock a disabled control.",
  "",
  "Documented auto-allow exceptions (regex match on the JS payload):",
  "  - execCommand('insertText')  — GraphiQL JWT paste into CodeMirror",
  "  - dataLayer / gtag()         — GA4 verification (JS-only side effect)",
  "  - querySelector('iframe...') — cross-origin payment frame inspection",
  "  - getBoundingClientRect / getComputedStyle / __layoutAudit /",
  "    PerformanceObserver('layout-shift') / document.fonts / naturalWidth",
  "                                 — read-only layout & a11y measurement (/qa-design)",
  "  - axe.run / window.axe / 'axe-core'",
  "                                 — read-only axe-core WCAG scan (/qa-accessibility)",
  "  - /* @allow-eval: <reason> */  — explicit opt-in for a UI-FIX / DEBUG DOM",
  "                                 experiment (move/toggle a node to validate a fix live),",
  "                                 NOT for test runs. Re-measure to prove the result.",
  "  - /* @exploratory: <charter> — <reason> */",
  "                               — explicit opt-in for an exploratory / SBTM probe",
  "                                 (DevTools-as-attack-tool, tampered replay). Findings are",
  "                                 server/API-layer only, never a UI defect. NOT for test runs.",
  "  - CDP 'WebAuthn.*' commands only (virtual authenticator for passkey tests) —",
  "                                 allowed when the payload does nothing else to the page.",
  "",
  "If your case fits an exception but was blocked, refine the regex in",
  "hooks/enforce-real-user.mjs (do not bypass — extend the allowlist).",
  "",
  "Rule source: knowledge/agents/qa/shared-instructions.md §Browser Interaction",
  "A disabled control means validation is working — do not force it; drive the real UI.",
].join("\n");

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function extractJs(input) {
  if (!input || typeof input !== "object") return "";
  return String(
    input.function ?? input.code ?? input.expression ?? input.script ?? ""
  );
}

try {
  const raw = readStdin();
  if (!raw.trim()) {
    process.exit(0);
  }

  const event = JSON.parse(raw);
  const toolName = String(event.tool_name || "");

  // Defense in depth: the matcher in settings.json already filters, but
  // re-check here so the script is safe to run unconditionally.
  if (
    !/__(browser_evaluate|browser_run_code_unsafe|evaluate_script)$/.test(
      toolName,
    )
  ) {
    process.exit(0);
  }

  const jsCode = extractJs(event.tool_input);
  if (allowedByBehaviour(toolName, jsCode)) {
    process.exit(0);
  }
  if (WEBAUTHN_CDP.test(jsCode) && !PAGE_ACTION.test(jsCode)) {
    process.exit(0);
  }
  for (const pat of ALLOWED_PATTERNS) {
    if (pat.test(jsCode)) {
      process.exit(0);
    }
  }

  process.stdout.write(
    JSON.stringify({
      decision: "block",
      reason: BLOCK_MESSAGE,
    }),
  );
  process.exit(0);
} catch (err) {
  // Fail open on hook errors — log to stderr and let the call through rather
  // than blocking legitimate work because of a hook bug.
  process.stderr.write(
    `enforce-real-user hook error: ${err?.message ?? err}\n`,
  );
  process.exit(0);
}
