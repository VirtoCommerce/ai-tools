// plugins/vc-test/skills/qa-test-strategy/lib/floors.mjs — the floors F1–F15, computed from the /ticket-context bundle.
// R2 of the /qa-test redesign: a floor is a gate rule, never a model judgment. This script reads signals; it
// never chooses a risk. F9 (doubt ⇒ the floor applies) is built in: a signal that cannot be read fires its floor.
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadRegistry } from "../../../lib/strategy-artifacts.mjs";
import { shapeOf } from "../../../lib/route.mjs";

// The tracker's names for P0/P1 come from project-profile.json `tracker.p0p1Priorities` (an array of names); with no
// profile entry, this default (Jira's Highest/High plus the P0/P1/Blocker/Critical spellings). A name not listed reads as P2+.
const P01_DEFAULT = ["p0", "p1", "highest", "high", "blocker", "critical"];
// The project root a repo-relative path resolves against: VC_FIX_HOME, else the cwd (plugins/CLAUDE.md outputRoot) — never
// a path derived from this file, which sits in the plugin install.
const projectRoot = () => resolve(process.env.VC_FIX_HOME || process.cwd());
// qa-design/visual-axis.md §1 source 1 — a rendering file.
const VISUAL = /\.(vue|scss|css|html)$|\/Scripts\/.*\.html$|\/icons?\/|design-tokens?|_tokens?\.scss$/i; // not a bare "token": TokenService.cs is not a rendering file
// floors.md F8 — the change IS the design system (the `ui-kit` class).
const UI_KIT = /client-app\/ui-kit\/|_ui-kit-tokens\.scss$|\/_colors\.scss$|\/_dark\.scss$|\/preflight\.scss$|client-app\/assets\/presets\/[^/]+\.json$|\.storybook\/|storybook-styles\/|\.stories\./i;
// F4 — revenue-critical flows, matched on names only (paths, operations, endpoints, settings, components, domains),
// never on prose. No word boundary: `shopping_cart.vue`, `CartController`, `addItemToCart` are revenue flows too.
// "order" needs a non-letter before it or a camelCase join (`OrdersModule`, `CustomerOrder`), so `border` is not one.
const REVENUE = [/cart|checkout|payments?|pric(?:e|es|ing)|quotes?/i, /(?<![A-Za-z])orders?/i, /(?<=[a-z])Orders?/];
// A partly-read PR diff (github.mjs: a truncated diff, files over cap, patches GitHub withheld). Only these: a
// `pr:<ref>:endpoints|settings|hidden_behaviour|threads` gap is the CHANGE agent's field note about a diff it read.
const PARTIAL = /^pr:([^:]+)(?::[^:]+)*:(diff|patches|files)$/;
// F10 — B2B org context (test-model redesign §5).
const ORG = /organizationId|organization_id|xapi:my_organization|my_organization|\/organizations?\b|sales-rep|salesrep|loginOnBehalf|CanImpersonate|impersonat/i;
// F13 — the change checks a PERMISSION. Role names are a project's own (a client renames or adds roles), so a role name or
// an AC actor is never a signal; the platform's permission checks are. Case-sensitive on purpose: `XApiPermissions.CanX`
// and `Permissions.Approve` are permissions, `permissions.ts` / `permissions.length` are not. Grounded in vc-platform
// (`PermissionAuthorizationRequirement`, `…AuthorizationHandler`, `AuthorizeAsync`, `HasGlobalPermission`) and vc-frontend
// (`checkPermissions(XApiPermissions.…)`, `$can($permissions.xApi.…)`).
export const ACCESS_GUARD = /\[Authorize\b|Permissions?\.[A-Z]\w*|\$permissions\.|\bHasGlobalPermission\b|\b[Cc]heckPermissions?\(|\$can\(|Authoriz(?:ation)?(?:Handler|Requirement)\b|\bAuthorizeAsync\b/;
const F13_REQUIRES = ["a risk with Source floor:F13 whose account is deny:<permission> <KEY|P-n> — the KEY chosen by the permissions it holds on the stand, never by its role name (floors.md §15)"];
// F11 — configuration (test-model redesign §5a, layers 1–3).
const CONFIG = /ModuleConstants\.Settings|settingsManager|SettingsManager|store\.settings|\$cfg\./;
// F11 — a settings entry is the CHANGE agent's prose; only a named key is a signal. A dotted PascalCase key
// (`Return.NotifyOrganizationEmail`), not inside a path and not a package id followed by its version
// (`VirtoCommerce.Return 3.1002.0`). A CSS custom property (`--vc-…`) is a theme key, not a setting.
const SETTING_KEY = /(?<![\w./$@-])[A-Z][A-Za-z0-9]*(?:\.[A-Z][A-Za-z0-9]*)+(?!\w)(?![\w.]*\s+v?\d+\.\d)/;
const CSS_VAR = /--[\w-]+/g;
// F14 — a security ticket, or the read diff hands a client value to an interpreter (security-abuse-cases.md T7/T8).
// The ticket signal is the tracker's own triage — a `security` label, or a summary that opens with "Security" /
// "[Security]" — never a word anywhere in the prose. The sink list is case-sensitive API names: raw SQL, a file path,
// a process, an HTML-to-PDF renderer, an AngularJS/Vue expression or raw-HTML sink, a link built from the request.
const SECURITY_LABEL = /^security$/i;
const SECURITY_TITLE = /^\s*\[?security\b/i;
export const SINK = /\bFromSqlRaw\b|\bExecuteSqlRaw\w*|\bSqlQueryRaw\b|\bSqlCommand\b|\bPath\.Combine\b|\bFile\.(?:Open|Read)\w*|\bProcess\.Start\b|wkhtmltopdf|\bHtmlToPdf\w*|\$compile\b|\$interpolate\b|\$parse\(|\bv-html\b|\binnerHTML\b|\bRequest\.Host\b|X-Forwarded-Host|\breturnUrl\b/;
const F14_REQUIRES = ["a risk with technique SEC, Source carrying floor:F14 — its cases picked by security-abuse-cases.md's four questions"];
// F15 — the change moves what a storefront user can do through a GraphQL (xAPI) operation, rendering file or not. A
// backend-only rule change (which payment methods are offered, who may order) changes the user's task as surely as a
// .vue edit, and F3 sees only rendering files. Reads only what was read, like F14: an unread diff fires F3 on doubt.
const F15_REQUIRES = ["visual lane", "a risk with technique VISUAL:USER, Source carrying floor:F15 — one user task from the ACs, done as its persona with its account (qa-design/visual-axis.md §2a)"];
// An entry that says nothing changed ("No feature flags added or changed") is never a signal, for any floor.
const NEGATIVE = /^\s*no\s/i;

// What a fired floor puts into the strategy (floors.md). None names the test model itself: it runs if and only if a
// risk has technique MODEL (test-model redesign M9), so F2/F10/F11 require their own MODEL risk, Source carrying `floor:<id>` (M10).
const F1_REQUIRES = ["exploratory", "MODEL on a High/Critical risk with a {HYPOTHESIS} oracle (M1)"];
const F2_REQUIRES = ["a purpose risk with technique MODEL, Source carrying floor:F2", "exploratory"];

const floor = (id, fired, signal, requires = []) => ({ id, fired, signal, requires: fired ? requires : [] });

// The Artifacts rows a fired floor needs RUN (check-strategy clause 6), and the capability each row needs in this
// install (vc-test spec §5.2: what the install cannot run is a named SKIP, never a doubt).
export const ARTIFACTS_FOR = { F1: ["Exploratory"], F2: ["Exploratory"], F3: ["Visual lane"], F8: ["Visual lane"], F15: ["Visual lane"],
  F5: ["Coverage triage + regression"], F12: ["Exploratory"] };
// Only a probe that ran says a tool is missing: the MCP list capabilities.mjs was given (`mcp`; a 0.4.0 file has only
// its `mcp:<name>` keys), else null — unprobed reads as available, so the row stays required.
const probedMcp = (c) => {
  if (Array.isArray(c.mcp)) return c.mcp.map(String);
  const named = Object.keys(c).filter((k) => k.startsWith("mcp:") && c[k] === true).map((k) => k.slice(4));
  return named.length ? named : null;
};
// A browser row needs one of the lanes plan-run draws it from (lib/artifacts.json): Exploratory is a scenario, so the
// scenario template's browser pool; the visual lane its own. Matching any "playwright" name instead passed a server
// plan-run then refuses (playwright-mobile, the Playwright plugin's own), so the gate required a row the run could not plan.
const REGISTRY = loadRegistry();
const SCENARIO_LANES = REGISTRY.artifacts.find((e) => e.id === "scenario").proofs.browser.lanes;
const VISUAL_LANES = REGISTRY.artifacts.find((e) => e.id === "visual").lanes;
const lacksLane = (c, lanes) => {
  const keys = lanes.map((l) => `mcp:${l.slice("browser:".length)}`);
  return probedMcp(c) && !keys.some((k) => c[k]) ? `one of ${keys.join(", ")}` : null;
};
export const ARTIFACT_NEEDS = {
  Exploratory: (c) => lacksLane(c, SCENARIO_LANES),
  "Visual lane": (c) => lacksLane(c, VISUAL_LANES),
  "Coverage triage + regression": (c) => (c.scripts?.["regression-select"] === false ? "regression-select" : null),
  // Not an Artifacts row: F8's PIXEL risk (PIXEL_REQUIREMENT). Unprobed (no `pixel` key) is not unavailable.
  PIXEL: (c) => (!c.pixel ? null : !c.pixel.engine ? "pixel-engine (the vc-frontend plugin's visual/)"
    : !c.pixel.checkouts?.length ? "a front checkout (the project root or .fix-workspace/<repo>)" : null),
};
export const PIXEL_REQUIREMENT = "VISUAL:PIXEL risk";

/**
 * "Unavailable is not doubt" (§5.2), only when the caller passes capabilities.json. F5 fired on doubt only because the
 * install has no regression corpus becomes `skipped`; any other fired floor stays fired and lists, as `unavailable`,
 * the required rows this install cannot run (the strategy may SKIP those rows, naming them in Out of scope).
 */
function applyCapabilities(floors, bundle, caps) {
  const lookupGaps = (bundle.gaps ?? []).filter((g) => (g.where.startsWith("known.regression:select") || g.where.startsWith("known.tc:scope"))
    && g.where !== "known.tc:scope.observables"); // a name the step could not pass on is not a lookup that ran
  // A lookup that ran and failed is doubt whatever capabilities.json says: only "not declared" is unavailability.
  const ranAndFailed = lookupGaps.some((g) => g.reason !== "not-available-in-install");
  // No domain (or a dropped observable) kept tc:scope from looking: doubt, unless tc:scope is missing as well.
  const scopeDoubt = (bundle.gaps ?? []).some((g) => g.where === "known.domain" || g.where === "known.tc:scope.observables");
  const noScope = caps.scripts?.["tc-scope"] === false || lookupGaps.some((g) => g.where === "known.tc:scope" && g.reason === "not-available-in-install");
  const noCorpus = !ranAndFailed && (!scopeDoubt || noScope) && (lookupGaps.length > 0 || caps.scripts?.["regression-select"] === false);
  return floors.map((f) => {
    if (!f.fired) return f;
    if (f.id === "F5" && /^doubt:/.test(f.signal) && !(bundle.known?.cases_at_risk ?? []).length && noCorpus) {
      return { ...f, fired: false, skipped: "regression-select", signal: `not available in this install: regression-select (${f.signal})`, requires: [] };
    }
    const needed = [...(ARTIFACTS_FOR[f.id] ?? []), ...(f.requires.includes(PIXEL_REQUIREMENT) ? ["PIXEL"] : [])];
    const unavailable = needed.map((artifact) => ({ artifact, capability: ARTIFACT_NEEDS[artifact]?.(caps) ?? null })).filter((u) => u.capability);
    return unavailable.length ? { ...f, unavailable } : f;
  });
}

/** A non-Bug ticket whose change has the technical-change shape — the same test route.mjs uses to route it. */
const isRefactor = (bundle, fields) => !!bundle.change && String(fields.type ?? "").toLowerCase() !== "bug"
  && shapeOf(bundle).shape === "technical-change";

/** A PR closed without merge never shipped: it is not change surface (check-bundle counts it out the same way). */
export const isAbandoned = (p) => p.state === "closed" && p.merged === false;

export function computeFloors(bundle, { domainMapText = null, p01Names = P01_DEFAULT, changeMap = null, capabilities = null } = {}) {
  const result = baseFloors(bundle, { domainMapText, p01Names, changeMap });
  return capabilities ? { ...result, floors: applyCapabilities(result.floors, bundle, capabilities) } : result;
}

function baseFloors(bundle, { domainMapText, p01Names, changeMap }) {
  const fields = bundle.fields ?? {};
  const p01 = new Set(p01Names.map((n) => String(n).toLowerCase()));
  const prs = (bundle.change?.prs ?? []).filter((p) => !p.context_only && !p.gap && !isAbandoned(p));
  const paths = prs.flatMap((p) => Object.values(p.layers ?? {}).flat());
  const settingsOf = (p) => (p.settings ?? []).filter((s) => typeof s === "string" && !NEGATIVE.test(s));
  const surface = [
    ...paths, ...prs.flatMap((p) => [...(p.operations ?? []), ...(p.endpoints ?? []), ...settingsOf(p),
      ...(p.hotspots ?? []).flatMap((h) => [h.source, h.risk]), ...(p.claims ?? []).map((c) => c.text)]),
  ].join("\n");
  const gaps = bundle.gaps ?? [];
  // A change-search gap (`change`, `change.*`; not `change.deployed`, which is the deploy check) means a PR may be
  // missing: doubt even beside a read PR. Only "searched and found nothing" with no product PR is "not fired".
  const changeGap = gaps.find((g) => (g.where === "change" || g.where.startsWith("change.")) && g.where !== "change.deployed"
    && (prs.length || g.reason !== "not-found"));
  // A whole-PR gap (where `pr:<ref>`, also on the PR entry as `gap`) is an unread part of the diff, even beside a read PR.
  const gappedPr = (bundle.change?.prs ?? []).find((p) => !p.context_only && p.gap && !isAbandoned(p));
  // A part of a product PR's diff not read (truncated diff, files over cap, patches withheld): doubt too.
  const contextRefs = new Set((bundle.change?.prs ?? []).filter((p) => p.context_only || isAbandoned(p)).map((p) => `${p.repo}#${p.number}`.toLowerCase()));
  const partial = gaps.find((g) => { const m = PARTIAL.exec(g.where); return m && !contextRefs.has(m[1].toLowerCase()); });
  const unreadReason = gappedPr ? gappedPr.gap.reason : changeGap ? `${changeGap.where}: ${changeGap.reason}`
    : partial ? `${partial.where}: ${partial.reason}` : null;
  const diffUnread = unreadReason ? `doubt: diff not read (${unreadReason})` : null;
  const noPr = !prs.length ? "no product PR" : null;
  // F3, F10, F11: the positive signal, from what WAS read, comes first and fires with its own signal; doubt fires
  // only when nothing read matched AND part of the diff is unread; "not fired" needs the whole diff read.
  const diffFloor = (id, positive, none, requires) => positive ? floor(id, true, positive, requires)
    : diffUnread ? floor(id, true, diffUnread, requires)
    : floor(id, false, noPr ?? none);

  const pri = fields.priority;
  const f1 = pri == null ? floor("F1", true, "doubt: no priority in the bundle", F1_REQUIRES)
    : floor("F1", p01.has(pri.toLowerCase()), `priority ${pri}${p01.has(pri.toLowerCase()) ? " (P0/P1)" : ""}; the High/Critical-risk half is checked on the register`, F1_REQUIRES);

  const noType = fields.type == null;
  const isStory = /^story$/i.test(fields.type ?? "");
  const dm = bundle.known?.domain_map ?? {};
  const f2 = noType ? floor("F2", true, "doubt: no type in the bundle", F2_REQUIRES)
    : !isStory ? floor("F2", false, `type ${fields.type}, not a Story`)
    : dm.state !== "PRESENT" || domainMapText == null ? floor("F2", true, `doubt: domain map ${dm.state ?? "unknown"} — purpose not readable`, F2_REQUIRES)
    : floor("F2", /\*\*Purpose:[^*]*UNDECLARED/i.test(domainMapText), "domain map §1 Purpose", F2_REQUIRES);

  const visualPaths = paths.filter((p) => VISUAL.test(p));
  const f3 = diffFloor("F3", visualPaths.length ? `rendering files: ${visualPaths.slice(0, 3).join(", ")}` : null,
    "no rendering file in the diff", ["visual lane"]);

  const revenueText = [...paths, ...prs.flatMap((p) => [...(p.operations ?? []), ...(p.endpoints ?? []), ...settingsOf(p)]),
    ...(fields.components ?? []), ...[].concat(bundle.domains_guess?.value ?? [])].join("\n");
  const rev = REVENUE.map((re) => revenueText.match(re)).find(Boolean);
  const f4 = floor("F4", !!rev, rev ? `revenue-critical: ${rev[0]}` : "no revenue-critical flow named", ["no risk on it below Medium"]);

  const atRisk = bundle.known?.cases_at_risk ?? [];
  // A failed lookup of the suite set is doubt (F9): the cases at risk were never read.
  // So is a `known.domain` gap: without a domain, tc:scope never ran over the suites.
  const failedLookup = gaps.find((g) => g.where === "known.domain" || g.where.startsWith("known.tc:scope") || g.where.startsWith("known.regression:select"));
  const f5 = atRisk.length > 0 ? floor("F5", true, `${atRisk.length} suite(s) at risk: ${atRisk.slice(0, 5).map((c) => c.suite).join(", ")}`, ["coverage triage + regression after the staleness check"])
    : failedLookup ? floor("F5", true, `doubt: ${failedLookup.where} (${failedLookup.reason})`, ["coverage triage + regression after the staleness check"])
    // A refactor (route.mjs `shapeOf`: every refactor signal resolves) has no ACs to aim a checklist at: the regression
    // over its blast radius IS its test, so "0 suites at risk by path" is a lookup to widen, not a clean result.
    : isRefactor(bundle, fields) ? floor("F5", true, "refactor (technical-change shape) with 0 suite(s) at risk by path: the blast radius is looked up, not assumed empty",
      ["coverage triage + regression after the staleness check", "tc:scope --domain widening; still no suite ⇒ Out of scope names the refactor's missing regression"])
    : floor("F5", false, "0 suite(s) at risk", ["coverage triage + regression after the staleness check"]);

  const notDeployed = (bundle.blockers ?? []).filter((b) => /^NOT DEPLOYED:/.test(b));
  const f6 = floor("F6", notDeployed.length > 0, notDeployed[0] ?? "no NOT DEPLOYED blocker", ["BLOCKED before any browser opens"]);

  const f7 = noType ? floor("F7", true, "doubt: no type in the bundle", ["F5 on"])
    : floor("F7", /^review task$/i.test(fields.type), `type ${fields.type}`, ["oracles from the diff only", "F5 on"]);

  const kit = paths.filter((p) => UI_KIT.test(p));
  // PIXEL never takes a new surface (it has no base build): a ui-kit path every PR that lists it ADDS (the bundle's
  // `added`, from the files API) asks for no PIXEL risk. A PR without that list reads as modifying — fails closed.
  const sameFile = (a, b) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
  const addedBy = (p, path) => Array.isArray(p.added) && p.added.some((a) => sameFile(String(a), path));
  const existing = kit.filter((path) => prs.some((p) => Object.values(p.layers ?? {}).flat().includes(path) && !addedBy(p, path)));
  // Fails closed on what was NOT read; a ui-kit path in the part that was read still fires it.
  const f8 = kit.length ? floor("F8", true, `ui-kit files: ${kit.slice(0, 3).join(", ")}${existing.length ? "" : " (all added: a new surface, no PIXEL)"}`,
    ["visual lane", "token audit", ...(existing.length ? [PIXEL_REQUIREMENT] : [])])
    : floor("F8", false, diffUnread ? `${diffUnread} — F8 fails closed` : "no ui-kit file");

  const org = surface.match(ORG);
  const f10 = diffFloor("F10", org ? `org context: ${org[0]}` : null, "no org context in the diff surface", ["an org-context risk with technique MODEL, Source carrying floor:F10"]);
  const hb = (bundle.change?.hidden_behaviour ?? []).filter((r) => r.answer === "yes" && /feature-flags|default-values/.test(r.item));
  // Every entry, the "No …" ones included: "No longer defaults to true: Return.SendNotifications" still names a key.
  const key = prs.flatMap((p) => (p.settings ?? []).filter((x) => typeof x === "string")).map((s) => s.replace(CSS_VAR, " ").match(SETTING_KEY)).find(Boolean);
  const read = surface.match(CONFIG);
  const f11 = diffFloor("F11", key ? `setting: ${key[0]}` : hb.length ? `hidden behaviour: ${hb.map((r) => r.item).join(", ")}` : read ? `setting read: ${read[0]}` : null,
    "no setting key, setting read or feature-flags/default-values row", ["a configuration risk with technique MODEL, Source carrying floor:F11", "stand values in Inputs"]);

  // F12 reads vc-test's layer-0 change map, only when the caller passes one (vc-test spec U47). Doubt fires it (F9): a
  // map with no hotspots list, or a hotspot with no zone, may hide a significant one.
  const spots = changeMap?.hotspots;
  const zoneOf = (h) => (typeof h?.zone === "string" && h.zone.trim()) || null;
  const zoned = Array.isArray(spots) ? spots.filter((h) => zoneOf(h)?.toLowerCase() !== "none") : [];
  const f12req = ["exploratory on the significant-zone hotspots"];
  const f12 = !changeMap ? floor("F12", false, "no change map (vc-test layer 0 did not run)")
    : !Array.isArray(spots) ? floor("F12", true, "doubt: the change map has no hotspots list", f12req)
    : floor("F12", zoned.length > 0, zoned.length ? `significant-zone hotspots: ${zoned.slice(0, 5).map((h) => `${h?.id ?? "?"} (${zoneOf(h) ?? "no zone — doubt"})`).join(", ")}`
      : "no hotspot in a significant zone", f12req);

  const perm = prs.flatMap(settingsOf).find((s) => /permission/i.test(s));
  const guard = surface.match(ACCESS_GUARD);
  const accessSpots = Array.isArray(spots) ? spots.filter((h) => zoneOf(h)?.toLowerCase() === "access").map((h) => h?.id ?? "?") : [];
  const f13signal = perm ? `permission: ${perm.slice(0, 60)}` : guard ? `access guard: ${guard[0]}`
    : accessSpots.length ? `access hotspot: ${accessSpots.slice(0, 5).join(", ")}` : null;
  // On doubt no permission is known: Out of scope naming F13 answers it (clause 15b), never an invented deny risk.
  const f13 = diffFloor("F13", f13signal, "no access check in the diff surface", f13signal ? F13_REQUIRES
    : ["a floor:F13 deny: risk if the unread diff checks access, else Out of scope naming F13 and the unread diff (clause 15b)"]);

  // F14 reads only positive signals, like F4: a security label or title, or a sink in the read diff. It never fires on
  // doubt — an unread diff already fires F10/F11/F13, and SEC's own trigger (T1–T9) still applies through the technique guide.
  const secLabel = (fields.labels ?? []).find((l) => SECURITY_LABEL.test(String(l)));
  const secTitle = SECURITY_TITLE.test(fields.summary ?? "");
  const sink = surface.match(SINK);
  const f14 = floor("F14", !!(secLabel || secTitle || sink), secLabel ? `label: ${secLabel}` : secTitle ? "summary opens with Security"
    : sink ? `sink in the diff: ${sink[0]}` : "no security label or title, no sink in the read diff", F14_REQUIRES);

  const ops = [...new Set(prs.flatMap((p) => (p.operations ?? []).filter((o) => typeof o === "string")))];
  const f15 = floor("F15", ops.length > 0, ops.length ? `storefront operation(s): ${ops.slice(0, 3).join(", ")}`
    : "no GraphQL operation in the read diff", F15_REQUIRES);

  return { product_prs: prs.length, floors: [f1, f2, f3, f4, f5, f6, f7, f8,
    floor("F9", false, "doubt rule — applied inside every floor above"), f10, f11, f12, f13, f14, f15] };
}

/** A JSON file, or one line naming the file and the reason, then exit 2 — never a stack trace. */
export function readJsonOrExit(path, script) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch (e) {
    console.error(`${script}: cannot read ${path} (${e.code ?? e.message})`);
    process.exit(2);
  }
}
/** capabilities.json, or exit 2 when it is not an object (`null`, a list) or its `mcp` / `scripts` have the wrong shape:
 *  a malformed file must not read as "nothing available". */
export function readCapabilitiesOrExit(path, script) {
  const c = readJsonOrExit(path, script);
  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  if (isObj(c) && (c.mcp === undefined || Array.isArray(c.mcp)) && (c.scripts === undefined || isObj(c.scripts))) return c;
  console.error(`${script}: ${path} is not a capabilities object (capabilities.mjs output)`);
  process.exit(2);
}
/** The domain map a bundle names, or null when it has none or the file is gone (F2 then fires on doubt). The path is
 *  repo-relative: tried against the working directory, then against this skill's repo, so any cwd gets one answer. */
export function domainMapTextOf(bundle) {
  const dmPath = bundle?.known?.domain_map?.path;
  if (!dmPath) return null;
  const hit = (isAbsolute(dmPath) ? [dmPath] : [resolve(projectRoot(), dmPath), resolve(dmPath)]).find((p) => existsSync(p));
  return hit ? readFileSync(hit, "utf8") : null;
}
/** `tracker.p0p1Priorities` from project-profile.json (VC_FIX_HOME or cwd), else the default names. */
export function p01NamesOf() {
  const file = resolve(process.env.VC_FIX_HOME || process.cwd(), "project-profile.json");
  try { const names = JSON.parse(readFileSync(file, "utf8"))?.tracker?.p0p1Priorities; if (Array.isArray(names) && names.length) return names; } catch { /* no profile ⇒ default */ }
  return P01_DEFAULT;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--bundle");
  if (i < 0 || !process.argv[i + 1]) { console.error("usage: floors.mjs --bundle <bundle.json> [--change-map <change-map.json>] [--capabilities <capabilities.json>]"); process.exit(1); }
  const bundle = readJsonOrExit(process.argv[i + 1], "floors.mjs");
  const m = process.argv.indexOf("--change-map");
  const changeMap = m < 0 ? null : (readJsonOrExit(process.argv[m + 1], "floors.mjs") ?? {}); // a `null` file is a map in doubt
  const c = process.argv.indexOf("--capabilities");
  const capabilities = c < 0 ? null : readCapabilitiesOrExit(process.argv[c + 1], "floors.mjs");
  console.log(JSON.stringify(computeFloors(bundle, { domainMapText: domainMapTextOf(bundle), p01Names: p01NamesOf(), changeMap, capabilities }), null, 2));
}
