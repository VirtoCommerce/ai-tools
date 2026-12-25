#!/usr/bin/env node
// plugins/vc-test/skills/ticket-context/lib/cli.mjs — the deterministic half of /ticket-context (design §5).
// Exit: 0 ok · 1 usage · 2 gate or schema failed · 3 could not run. stdout is one JSON object; no secret is printed.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { assertKey, cacheDir, isInside, newRunDir, outputRoot, removeRunDir, sweepStaleRuns } from "./paths.mjs";
import { loadLayeredEnv, resolveTestEnv } from "./env.mjs";
import { resolveProfile } from "./profile.mjs";
import { HostGoverned, bridgeRun, vcRun } from "./bridge.mjs";
import { replayRun } from "./replay.mjs";
import { jiraConnector } from "./connectors/jira.mjs";
import { azureBoardsConnector } from "./connectors/azure-boards.mjs";
import { githubConnector, searchKeyFor, searchOrgsFor } from "./connectors/github.mjs";
import { azurePrRefFromUrl, azureReposConnector, refWithNames } from "./connectors/azure-repos.mjs";
import { ProfileError, loadProfile } from "../../../lib/profile.mjs";
import { GAP_REASONS, GapError, SCHEMA, asGap, gap } from "./gap.mjs";
import { validateDef } from "./schema.mjs";
import { BASE_FIELDS, LINKED_FIELDS, attachLinkedComments, blindIssue, blindPrs, postedAfter, recencyOrder, withoutHidden } from "./jira.mjs";
import { AC_FIELD_NAME_RE, buildInventory, linkedOverCap, rankLinked, resolveFieldsByName, ticketFields } from "./inventory.mjs";
import { CAPS, envHosts, fetchPublicPage, htmlToText, planDownloads, safeName } from "./fetch.mjs";
import { exportFigmaItems, figmaToken } from "./figma.mjs";
import { extractFrames, extractGifFrames } from "./frames.mjs";
import { isHarText, loadSecretValues, scrubFile } from "./scrub.mjs";
import { CONTEXT_ONLY_REPOS, collectContextPr, collectPr, followCompanions, orderPrMeta, runLadder } from "./github.mjs";
import { checkDeployment, excludeArgs, mergeExcluded } from "./deploy.mjs";
import { bundleFile, freshnessKey, isIgnored, readCached, skillFingerprint, writeCache } from "./cache.mjs";
import { DOMAIN_RE, knownGround } from "./known.mjs";
import { CHANGE_PART_RE, OUT_FILES, checkAgentOutputs, compose, mergeChange } from "./compose.mjs";
import { checkBundle } from "./check-bundle.mjs";
import { acceptanceChanged, classifyPr, commentsAfter, outOfScopeKeys, readRoundRecord } from "./since.mjs";
import { extractAgentOutput, findAgentTranscript, readTranscript } from "./agent-output.mjs";
import { ANALYST_FILES, analystInputs, slimIssue } from "./analyst-input.mjs";

const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (n) => { const i = argv.indexOf(`--${n}`); return i > 0 ? argv[i + 1] : undefined; };
const has = (n) => argv.includes(`--${n}`);
const out = (o) => process.stdout.write(`${JSON.stringify(o, null, 2)}\n`);
const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const writeJson = (p, o) => writeFileSync(p, JSON.stringify(o, null, 2));
/** An output a model (or the runner) wrote: unparsable is a schema failure naming the file — the documented
 *  re-dispatch path (exit 2) — never a crash (exit 3). */
const readOutput = (dir, name, errors) => { try { return readJson(join(dir, name)); } catch { errors.push(`${name}: not valid JSON`); return undefined; } };
const USAGE = "usage: cli.mjs prepare <KEY> [--domain <slug>] [--fresh] [--before <iso>] [--hide <KEY,KEY>] [--since <round record>] | attach --prepare <p> --ref <ref> (--file <path> | --gap <reason> [--detail <text>]) | save --prepare <p> --agent <id> --as <file> | merge-change --prepare <p> | deploy --prepare <p> [--exclude <owner/repo#N> --reason <text>]... | known --prepare <p> | compose --prepare <p> | check --prepare <p> | finish --prepare <p> | abort --prepare <p> | redeploy <KEY> --bundle <p> [--exclude <owner/repo#N> --reason <text>]...";
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
function usage(msg) { console.error(`✗ ${msg}\n${USAGE}`); process.exit(1); }
// flag()/has() read only `--name value`: a `--before=<iso>` would be ignored and a blind prepare would run unblinded.
for (const a of argv) if (/^--[a-z-]+=/.test(a)) usage(`${a.split("=")[0]}: write \`${a.split("=")[0]} <value>\`, not \`=\``);
const root = outputRoot();
const ignored = (p) => isIgnored(root, p);
/** The profile for the steps after prepare (which already stopped on a missing one); null if it is gone since. */
const profileOrNull = () => { try { return loadProfile({ root }); } catch { return null; } };
// The host-governed route (U23): the replay transport of this pass, and the pass's end when something was unanswered.
let HOST = null;
class NeedsFetch extends Error {}
const MAX_PASSES = 8;
/** Where one host-governed run keeps its answers: client ticket and PR text, unscrubbed. Inside the ticket's cache only
 *  when git ignores it, else in tmp, so it never sits in a tracked folder. A run starts it empty (prepare without
 *  --raw) and removes it when it ends, however it ends: answers never serve a later run, and a pass count never
 *  outlives its run. */
function rawHome(key) {
  const inCache = join(cacheDir(key, root), "raw");
  return ignored(inCache) ? inCache : join(tmpdir(), `ticket-context-raw-${key}`);
}
function rawDirOf(key) {
  const r = flag("raw");
  if (!has("raw")) return null;
  if (!r || r.startsWith("--")) usage("--raw needs the folder prepare printed as raw_dir");
  const dir = resolve(r);
  if (dir !== resolve(rawHome(key))) usage(`--raw must be the raw_dir prepare printed: ${rawHome(key)}`);
  mkdirSync(dir, { recursive: true });
  return dir;
}
const endHost = () => { if (HOST) rmSync(HOST.dir, { recursive: true, force: true }); };
/** Writes this pass's unanswered requests and ends it: exit 5, or exit 3 once the passes stop converging. */
function needsFetch() {
  const passFile = join(HOST.dir, "passes.json");
  let pass = 1;
  try { pass = JSON.parse(readFileSync(passFile, "utf8")).passes + 1; } catch { /* the first pass */ }
  if (pass > MAX_PASSES) { endHost(); out({ status: "no-tracker", gap: gap("ticket", "unreadable", `host fetch did not converge after ${MAX_PASSES} passes`) }); process.exit(3); }
  const requests = join(HOST.dir, "requests.json");
  writeJson(requests, HOST.run.pending);
  writeJson(passFile, { passes: pass });
  out({ status: "needs-fetch", requests_path: requests, pending: HOST.run.pending.length, pass });
  process.exit(5);
}
const prepPath = () => flag("prepare") ?? usage("--prepare <path to prepare.json> is required");

async function materialize(it, tracker, runDir, secrets) {
  const file = join(runDir, `att-${it.id}-${safeName(it.filename)}`);
  try { writeFileSync(file, await tracker.download(it.url)); } catch (e) { it.gap = asGap(it.ref, e); return; }
  if (["har", "log", "trace"].includes(it.kind)) {
    try {
      if (it.kind !== "har" && isHarText(readFileSync(file, "utf8"))) it.kind = "har"; // classified by content: a HAR saved as .json
      it.local_path = scrubFile(file, it.kind, secrets);
      it.scrubbed = true;
    }
    catch (e) { it.gap = gap(it.ref, "unreadable", `could not scrub: ${String(e.message).slice(0, 150)}`); }
    finally { rmSync(file, { force: true }); } // the raw file never outlives this function (S2)
    return;
  }
  if (it.kind === "video") {
    let r;
    try { r = extractFrames(file, join(runDir, `frames-${it.id}`), CAPS); }
    catch (e) { r = { gap: { reason: "unreadable", detail: `could not extract frames: ${String(e.message).slice(0, 150)}` } }; }
    finally { rmSync(file, { force: true }); } // the raw video never outlives this function (S3)
    if (r.gap) it.gap = gap(it.ref, r.gap.reason, r.gap.detail); else it.local_path = r.dir;
    return;
  }
  if (it.kind === "screenshot" || it.kind === "image") {
    // An animated GIF is a video (D4): its frames, or a tool-missing gap — never a finding from frame 1.
    let r = null;
    try { r = extractGifFrames(file, join(runDir, `frames-${it.id}`), CAPS); }
    catch (e) { r = { gap: { reason: "unreadable", detail: `could not read the GIF's frames: ${String(e.message).slice(0, 150)}` } }; }
    if (r) {
      rmSync(file, { force: true });
      it.kind = "video";
      it.animated_gif = true;
      if (r.gap) it.gap = gap(it.ref, r.gap.reason, r.gap.detail); else it.local_path = r.dir;
      return;
    }
  }
  it.local_path = file;
}

async function prepare() {
  const key = argv[1];
  try { assertKey(key); } catch (e) { usage(e.message); }
  // S3: a run dir a crashed or STOPped run left behind (either shape) goes first, before any cache return.
  try { sweepStaleRuns(key, { root }); } catch { /* a failed sweep never blocks the run; the next prepare retries */ }
  const domain = flag("domain") ?? null; // part of the freshness key: known ground differs per domain
  if (domain !== null && !DOMAIN_RE.test(domain)) usage("--domain must be a slug: letters, digits, '-' or '_'");
  // A blind prepare (U67): nothing posted after `before`, and no link to a `hide` key, reaches the bundle.
  const before = flag("before") ?? null;
  if (has("before") && (!before || before.startsWith("--"))) usage("--before needs an ISO-8601 instant, e.g. 2026-10-22T10:17:38Z"); // a typo must never fall back to a normal run
  // An explicit offset (Z or ±hh:mm): a bare date or a local time is read in the machine's zone, so one cutoff would mean two instants.
  if (before !== null && (!ISO_INSTANT.test(before) || Number.isNaN(Date.parse(before)))) usage("--before must be an ISO-8601 instant with an offset (Z or ±hh:mm), e.g. 2026-10-22T10:17:38Z");
  const hideRaw = flag("hide");
  if (has("hide") && !hideRaw) usage("--hide needs a comma-separated list of ticket keys");
  if (has("hide") && before === null) usage("--hide needs --before: a blind run has a cutoff, or it is not blind"); // fail closed
  const hide = (hideRaw ?? "").split(",").map((k) => k.trim()).filter(Boolean);
  for (const k of hide) try { assertKey(k); } catch (e) { usage(`--hide: ${e.message}`); }
  const benchmark = before ? { before, hide } : null;
  // A round-N delta read (P2-2, rounds.md): only what changed since the round record's build and closedAt. Never cached.
  const sinceArg = flag("since") ?? null;
  if (has("since") && (!sinceArg || sinceArg.startsWith("--"))) usage("--since needs the round record's path, e.g. <RUN_DIR>/rounds/round-1.json");
  if (has("since") && has("before")) usage("--since is a round-N delta read and --before a blind run: not both");
  let since = null;
  if (has("since")) try { since = readRoundRecord(sinceArg, root); } catch (e) { usage(e.message); }
  // U19: no profile is a STOP, never the native-platform defaults; a host-governed project reads through the host's
  // MCP servers (P1d-3), so nothing is read here.
  let raw;
  let profile;
  try { raw = loadProfile({ root }); profile = resolveProfile(raw); } catch (e) {
    if (!(e instanceof ProfileError)) throw e;
    out({ status: "no-profile", detail: e.message });
    process.exit(3);
  }
  try { assertKey(key, profile.keyFormat); } catch (e) { usage(e.message); }
  // U23: a host-governed project is read in passes through the host's MCP servers. Without --raw, say where the passes
  // keep their answers and which servers answer; nothing is read here.
  const rawDir = rawDirOf(key);
  if (profile.governed && !rawDir) {
    const home = rawHome(key);
    rmSync(home, { recursive: true, force: true });
    out({ status: "host-governed", raw_dir: home, servers: profile.servers, tool_prefixes: profile.toolPrefixes, detail: "read in passes: prepare --raw <raw_dir>, a fetch agent answering each needs-fetch through these servers" });
    process.exit(4);
  }
  const run = rawDir ? (HOST = { dir: rawDir, run: replayRun({ dir: rawDir }) }).run : bridgeRun;
  const testEnv = loadLayeredEnv(root, key, raw);
  // §7, U20: every tracker read is a $VC_RUN launch; this process holds no token.
  const noTracker = (reason, detail) => { endHost(); out({ status: "no-tracker", gap: gap("ticket", reason, detail) }); process.exit(3); };
  if (!profile.trackerBase) noTracker("no-credential", "project-profile.json has no tracker.baseUrl (Jira) or tracker.azure.apiBase (Azure Boards) — run /project-init --check");
  if (!rawDir && !vcRun()) noTracker("no-credential", "VC_RUN is not set — run /project-init");
  const tracker = profile.tracker === "azure" ? azureBoardsConnector({ profile, key, root, run }) : jiraConnector({ base: profile.trackerBase, key, root, run });
  const gaps = [];
  // The first reads answer "can the tracker be read at all": a refusal there is `no-tracker`, one JSON object like a
  // missing VC_RUN, never a stack line. HostGoverned is no GapError and keeps its own exit 4 (the top-level catch).
  // In a host pass an unanswered first read is not a refusal: the pass ends and asks for it (NeedsFetch).
  const firstRead = (p) => p.catch((e) => { if (HOST?.run.pending.length) throw new NeedsFetch(); if (e instanceof GapError) noTracker(e.reason, e.detail); throw e; });

  // A host's servers may have no read for the site-wide field list (the Atlassian MCP offers only per-project
  // metadata): that is not "the tracker cannot be read" — the issue read below still decides that.
  let fieldsGap = null;
  const allFields = await firstRead(tracker.fields().catch((e) => {
    if (!HOST || !(e instanceof GapError) || HOST.run.pending.length) throw e;
    fieldsGap = gap("ac_fields", e.reason, `${e.detail} — ACs are read from description and comments`);
    return [];
  }));
  const acFields = resolveFieldsByName(allFields, profile.fieldMap.acceptanceCriteria, AC_FIELD_NAME_RE);
  const linkFields = resolveFieldsByName(allFields, profile.fieldMap.prototype, /prototype/i);
  if (fieldsGap) gaps.push(fieldsGap);
  else if (!acFields.length) gaps.push(gap("ac_fields", "not-found", "no custom field named 'Acceptance' or 'Acceptance criteria' and no tracker.fieldMap.acceptanceCriteria — ACs are read from description and comments"));
  // Comments past the first page are paged in before the inventory and ticket.json see the issue; any unread rest is a gap.
  const issue = blindIssue(await firstRead(tracker.issue(key, [...BASE_FIELDS, ...acFields.map((f) => f.id), ...linkFields.map((f) => f.id)], { gaps })), benchmark ?? {});
  const remote = await tracker.remoteLinks(key).catch((e) => { gaps.push(asGap("remotelinks", e)); return []; });
  const linkedPrs = await tracker.linkedPrs(issue).catch((e) => { gaps.push(asGap("dev-status", e)); return { urls: [], refs: [] }; });
  const devPrUrls = linkedPrs.urls;
  const inv = buildInventory({ issue, remoteLinks: remote, trackerBase: tracker.base, acFieldIds: acFields.map((f) => f.id), linkFieldIds: linkFields.map((f) => f.id), devPrUrls });
  inv.items = withoutHidden(inv.items, hide); // U67: once, whichever path (remote link, key in a text) made the ticket item
  const secrets = loadSecretValues(root); // after loadLayeredEnv, so FIGMA_TOKEN from any layer is in it
  const tf = ticketFields(issue, acFields.map((f) => f.id), secrets);
  gaps.push(...tf.gaps);

  let epic = null;
  let siblings = [];
  const parent = issue.fields.parent;
  if (parent?.key) {
    epic = { key: parent.key, title: parent.fields?.summary ?? "" };
    if (!since) siblings = withoutHidden((await tracker.siblings(parent.key, key).catch((e) => { gaps.push(asGap("siblings", e)); return []; }))
      .map((s) => ({ key: s.key, title: s.fields?.summary ?? "", status: s.fields?.status?.name ?? null, done: s.fields?.status?.statusCategory?.key === "done" })), hide); // a hidden known-bug ticket under the same epic is not a sibling to a blind run
  }

  // A delta read reads no linked issue, attachment, page or design: only the ticket, its PRs and the record's bugs.
  let linked = since ? [] : inv.items.filter((i) => i.kind === "ticket" && !i.gap);
  // D12: over the cap, the cap keeps the right ones — ranked by relation, then most recently updated first.
  // The dates cost one search, made only when there is something to drop.
  if (linked.length > CAPS.linkedIssues) {
    const order = await recencyOrder(tracker, linked.map((i) => i.key), gaps);
    linked = rankLinked(linked, { parentKey: issue.fields.parent?.key ?? null, subtaskKeys: (issue.fields.subtasks ?? []).map((t) => t.key), order });
  }
  const linkedJson = new Map();
  const linkedFresh = [];
  const filedLater = new Set(); // U67: a linked issue created after the cutoff did not exist for a blind run
  for (const [n, it] of linked.entries()) {
    if (n >= CAPS.linkedIssues) { it.gap = linkedOverCap(it, n, CAPS.linkedIssues); continue; }
    let j;
    try { j = await tracker.issue(it.key, LINKED_FIELDS); } catch (e) { it.gap = asGap(it.ref, e); continue; }
    if (postedAfter(j.fields?.created, before)) { filedLater.add(it); continue; }
    // A developer's resolution note on a sub-task ("fixed in <sha>", "by design") lives in its comments, not its fields.
    const c = await attachLinkedComments(tracker, j, it.ref, { gaps, secrets, before });
    linkedJson.set(it.key, j);
    linkedFresh.push(`${j.key}@${j.fields?.updated}@${c}`);
  }
  if (filedLater.size) { inv.items = inv.items.filter((i) => !filedLater.has(i)); linked = linked.filter((i) => !filedLater.has(i)); }

  const orgs = profile.orgs;
  // §7, U20: every GitHub read is a $VC_RUN `gh api` GET. The platform upstream is always GitHub, so GitHub PRs a
  // ticket names are read on an Azure Repos project too; there the client's own PRs come from the tracker (below).
  const gh = githubConnector({ run });
  const searchKey = searchKeyFor(profile, key);
  const searchOrgs = searchOrgsFor(profile);
  if (!searchKey && searchOrgs.length) gaps.push(gap("change.search", "not-found", "the profile names no tracker.crossLinkToken, so GitHub was not searched for this work item"));
  const ladder = await runLadder({ gh, key: searchKey ?? key, orgs: searchKey ? searchOrgs : [], explicitRefs: inv.prRefs, gaps });
  let prMeta = [];
  for (const r of ladder.refs) {
    try { prMeta.push({ ...r, meta: await gh.pr(r.owner, r.repo, r.number) }); } catch (e) { prMeta.push({ ...r, gap: asGap(`pr:${r.ref}`, e) }); }
  }
  // Azure Repos (§7): the client's PRs are the work item's own pull-request links, or Azure PR URLs the ticket names
  // (those leave the inventory: a PR is change surface, not a page to fetch). Rung 1 — they are explicitly linked.
  const az = profile.codeHost === "azure-repos" ? azureReposConnector({ key, root, run }) : null;
  if (az) {
    // Keyed by PR id: a link names the project and repository by id, a URL by name, and get-pr reads by id alone.
    const azRefs = new Map(linkedPrs.refs.map((r) => [r.number, r]));
    inv.items = inv.items.filter((it) => { const r = it.url && azurePrRefFromUrl(it.url); if (r && !azRefs.has(r.number)) azRefs.set(r.number, r); return !r; });
    for (const r of azRefs.values()) {
      try {
        const meta = await az.pr(r.owner, r.repo, r.number);
        prMeta.push({ ...refWithNames(r, meta.names), rung: 1, host: "azure-repos", meta });
      } catch (e) { prMeta.push({ ...r, rung: 1, host: "azure-repos", gap: asGap(`pr:${r.ref}`, e) }); }
    }
    ladder.ladder.push({ rung: "work-item", found: azRefs.size });
    if (azRefs.size && ladder.rung == null) ladder.rung = 1;
  }
  // U67: a PR opened after the cutoff did not exist for a blind run — dropped before its body can name companions,
  // and the key search's hits with it (`later_prs`); the rung is the highest one a kept PR came from.
  if (benchmark) {
    ({ prMeta, sameKey: ladder.sameKey } = blindPrs(prMeta, ladder.sameKey, before));
    ladder.rung = prMeta.reduce((m, p) => (p.rung != null && (m == null || p.rung > m) ? p.rung : m), null);
  }
  orderPrMeta(prMeta);
  // Named companions, one hop (github.mjs): appended after the ladder's PRs, so they take only the cap left over.
  const companions = blindPrs(await followCompanions({ gh, prMeta, orgs, gaps }), [], before).prMeta;
  ladder.ladder.push({ rung: "companion", found: companions.length });
  prMeta.push(...companions);

  const fk = freshnessKey({ ticketUpdated: issue.fields.updated, domain, skill: skillFingerprint(),
    prShas: prMeta.map((p) => `${p.ref}@${p.meta?.head?.sha ?? "?"}@${p.meta?.state ?? "?"}@${p.meta?.merged_at ?? ""}`),
    linkedUpdated: linkedFresh, env: testEnv, benchmark });
  // One cached bundle per env: its deployment facts are that stand's, and two envs must not evict each other. A blind
  // bundle has its own name (bundleFile), so a benchmark never evicts, or is served as, the normal one.
  const cachedFile = join(cacheDir(key, root), bundleFile(testEnv, benchmark));
  if (!since && !has("fresh") && !HOST?.run.pending.length && readCached(cachedFile, fk)) { endHost(); out({ status: "cached", bundle_path: cachedFile }); return; }

  const { dir: runDir, inProject } = newRunDir(key, { root, ignored });
  try {
    const ticketJson = join(runDir, "ticket.json");
    // A delta read keeps only the comments posted after the round closed; the inventory above saw them all (rung 1).
    const kept = since ? commentsAfter(issue, since.record.closedAt) : issue;
    writeJson(ticketJson, kept);
    // The analysts read the ticket as plain text (analyst-input.mjs); ticket.json stays raw for rounds.mjs.
    const ticketSlim = join(runDir, "ticket.slim.json");
    writeJson(ticketSlim, slimIssue(kept, { acFields, secrets, gaps }));
    for (const it of linked) if (linkedJson.has(it.key)) { it.local_path = join(runDir, `issue-${it.key}.json`); writeJson(it.local_path, slimIssue(linkedJson.get(it.key), { secrets, ref: it.ref, gaps })); }
    if (since) inv.items = [];

    // An attachment the agent cannot read is never downloaded: its outcome is recorded without the bytes.
    for (const it of inv.items) if (it.ref.startsWith("attachment:") && it.kind === "other" && !it.gap) {
      it.gap = gap(it.ref, "unreadable", "not a format the agent can read — not downloaded; ask for a PDF, an image or text");
    }
    const plan = planDownloads(inv.items.filter((i) => i.ref.startsWith("attachment:")), CAPS);
    for (const [ref, g] of plan.gaps) inv.items.find((i) => i.ref === ref).gap = g;
    for (const it of plan.toFetch) await materialize(it, tracker, runDir, secrets);

    const privateHosts = new Set([...envHosts(root), new URL(tracker.base).hostname, "github.com", "api.github.com"]);
    let pages = 0;
    const figma = figmaToken(); // FIGMA_TOKEN after the layered loader; never printed
    const figmaItems = [];
    for (const it of inv.items.filter((i) => i.ref.startsWith("link:") && !i.gap)) {
      if (it.kind === "confluence") {
        const id = /\/pages\/(\d+)/.exec(it.url)?.[1];
        if (!id) { it.gap = gap(it.ref, "unreadable", "no page id in the Confluence URL"); continue; }
        try {
          const page = await tracker.page(id);
          it.local_path = join(runDir, `confluence-${id}.txt`);
          writeFileSync(it.local_path, htmlToText(page.body?.storage?.value ?? "").slice(0, CAPS.pageTextBytes));
        } catch (e) { it.gap = asGap(it.ref, e); }
      } else if (it.kind === "external") {
        try { it.local_path = (await fetchPublicPage(it.url, join(runDir, `page-${++pages}.txt`), { privateHosts })).path; } catch (e) { it.gap = asGap(it.ref, e); }
      } else if (it.kind === "figma" && figma) figmaItems.push(it);
      else it.needs_connector = true; // loom · figma without FIGMA_TOKEN · claude-design — step 1 of SKILL.md
    }
    if (figmaItems.length) {
      // The PNGs share CAPS.ticketBytes with the attachments (counted at their declared size by planDownloads).
      const budget = CAPS.ticketBytes - plan.toFetch.reduce((n, i) => n + Number(i.size ?? 0), 0);
      gaps.push(...(await exportFigmaItems(figmaItems, { token: figma, runDir, budget })).gaps);
    }

    const prs = [];
    // P5: the cap is for CHANGE SURFACE. Product PRs come first (rung 1 first, then newest first) and only they count; a context-only
    // PR (ai-tools, vc-deploy-dev) gets its metadata only — no files, no diff — and never pushes a product PR over the cap.
    let product = 0;
    for (const p of prMeta) {
      const contextOnly = CONTEXT_ONLY_REPOS.includes(p.repo.toLowerCase());
      const base = { ref: p.ref, repo: `${p.owner}/${p.repo}`, number: p.number, rung: p.rung ?? null, ...(p.found_via ? { found_via: p.found_via } : {}), context_only: contextOnly };
      // A PR that could not be read (lookup 404, access denied, network) is no change surface, so it takes no cap slot.
      if (p.gap) { prs.push({ ...base, ...(since ? { delta: null } : {}), gap: p.gap }); continue; }
      // --since: this PR against the record's build — unchanged (no diff read, no cap slot), changed, or new.
      const d = since ? classifyPr(p, since.record.build) : null;
      const tag = d ? { delta: d.delta } : {};
      if (contextOnly) {
        try { prs.push({ ...collectContextPr(p, base, runDir, ladder.sameKey), ...tag }); } catch (e) { prs.push({ ...base, ...tag, gap: asGap(`pr:${p.ref}`, e) }); }
        continue;
      }
      if (d?.delta === "unchanged") {
        const merged_at = p.meta.merged_at ?? null;
        prs.push({ ...base, state: p.meta.state, merged: !!merged_at, merged_at, created_at: p.meta.created_at ?? null, head_sha: p.meta.head?.sha ?? null,
          meta_path: null, files_path: null, diff_path: null, reviews_path: null, checks_path: null, gaps: [], delta: "unchanged" });
        continue;
      }
      if (product++ >= CAPS.prs) {
        prs.push({ ...base, state: p.meta.state, merged: !!p.meta.merged_at, head_sha: p.meta.head?.sha ?? null, ...tag,
          gap: gap(`pr:${p.ref}`, "over-cap", `more than ${CAPS.prs} product PRs; rung 1 first, then the most recent, then the companions they name`) });
        continue;
      }
      try {
        const entry = await collectPr(p.host === "azure-repos" ? az : gh, p, runDir, { sameKey: ladder.sameKey, before, from: d?.from ?? null });
        if (p.host === "azure-repos") entry.gaps.push(...az.diffGaps(p.repo, p.number)); // files Azure's diff could not show
        prs.push({ ...entry, ...tag });
      } catch (e) { prs.push({ ...base, ...tag, gap: asGap(`pr:${p.ref}`, e) }); }
    }

    // --since: each out-of-scope bug the round filed, read for its status (one read each; a failure is a gap).
    let delta = null;
    if (since) {
      const bugStatus = [];
      for (const k of outOfScopeKeys(since.record)) {
        try { assertKey(k, profile.keyFormat); } catch { gaps.push(gap(`bug:${String(k).slice(0, 40)}`, "unreadable", "the round record names no valid ticket key for this bug")); continue; }
        try { bugStatus.push({ key: k, status: (await tracker.issue(k, ["status"])).fields?.status?.name ?? null }); }
        catch (e) { gaps.push(asGap(`bug:${k}`, e)); bugStatus.push({ key: k, status: null }); }
      }
      // The round's bundle copy holds the description and AC text that round tested; unreadable is "changed", said as a gap.
      // It also holds the operator's earlier "not deployed on purpose" decisions, which this round's deploy keeps.
      let changed = true, excluded = [];
      try {
        const prev = readJson(resolve(root, String(since.record.bundle)));
        changed = acceptanceChanged(tf.fields, prev);
        excluded = Array.isArray(prev.deploy?.excluded) ? prev.deploy.excluded : [];
      }
      catch { gaps.push(gap("delta.acceptance", "unreadable", `the round's bundle copy ${String(since.record.bundle).slice(0, 120)} could not be read: acceptance treated as changed`)); }
      const rel = relative(root, since.path);
      delta = { since: !rel.startsWith("..") && !isAbsolute(rel) ? rel.split(sep).join("/") : since.path, closed_at: since.record.closedAt,
        comments: kept.fields?.comment?.comments?.length ?? 0, acceptance_changed: changed, bug_status: bugStatus, excluded };
    }

    if (HOST?.run.pending.length) throw new NeedsFetch(); // the run folder goes in the catch below
    endHost();
    const prepared = { schema: "ticket-context-prepare/1", ticket: key, env: testEnv, tracker: profile.tracker, ...(HOST ? { fetched_via: "host" } : {}), project_type: profile.projectType, domain, run_dir: runDir, run_dir_in_project: inProject,
      fetched_at: new Date().toISOString(), ticket_updated: issue.fields.updated, freshness_key: since ? null : fk, fields: tf.fields, ticket_json: ticketJson,
      ...(benchmark ? { benchmark } : {}), ...(delta ? { delta } : {}), ac_fields: acFields, link_fields: linkFields, epic, siblings, inventory: inv.items, prs, rung: ladder.rung, ladder: ladder.ladder, gaps };
    // One input per analyst mode, beside prepare.json under a fixed name: the agent reads its own, never prepare.json.
    for (const [mode, input] of Object.entries(analystInputs(prepared, { ticketSlim, schema: SCHEMA }))) writeJson(join(runDir, ANALYST_FILES[mode]), input);
    const prepPathOut = join(runDir, "prepare.json");
    writeJson(prepPathOut, { ...prepared, ticket_slim: ticketSlim });
    const count = (v) => prs.filter((p) => p.delta === v).length;
    out({ status: "prepared", prepare_path: prepPathOut, run_dir: runDir, run_dir_in_project: inProject, inventory: inv.items.length, prs: prs.length,
      rung: ladder.rung, needs_connector: inv.items.filter((i) => i.needs_connector).map((i) => i.ref), gaps: gaps.length,
      ...(delta ? { delta: { unchanged: count("unchanged"), changed: count("changed"), new: count("new"), comments: delta.comments, acceptance_changed: delta.acceptance_changed, bugs: delta.bug_status.length } } : {}) });
  } catch (e) {
    try { removeRunDir(runDir, root); } catch { /* the original failure is the one to report */ }
    throw e;
  }
}

function attach() {
  const p = prepPath();
  const prep = readJson(p);
  const ref = flag("ref") ?? usage("--ref is required");
  const it = prep.inventory.find((i) => i.ref === ref);
  if (!it) usage(`no inventory item ${ref}`);
  if (!it.needs_connector) usage(`${ref} is not a connector-only item`);
  const file = flag("file");
  const reason = flag("gap");
  if (file) {
    const abs = resolve(file);
    if (!existsSync(abs) || ![prep.run_dir, join(root, ".design-source")].some((d) => isInside(d, abs))) usage(`--file must exist under the run dir or .design-source/: ${abs}`);
    it.local_path = abs;
    delete it.gap;
  } else if (reason) {
    if (!GAP_REASONS.includes(reason)) usage(`--gap must be one of ${GAP_REASONS.join(", ")}`);
    it.gap = gap(ref, reason, flag("detail"));
  } else usage("attach needs --file or --gap");
  writeJson(p, prep);
  out({ status: "attached", ref, local_path: it.local_path ?? null, gap: it.gap ?? null });
}

/** Step 2: an analyst's returned JSON, read from its own transcript and written verbatim — never retyped. */
function save() {
  const prep = readJson(prepPath());
  const agent = flag("agent") ?? usage("--agent <id> is required (the id its hand-back names)");
  const name = flag("as") ?? usage("--as <file> is required");
  const allowed = [OUT_FILES.ticket, OUT_FILES.materials, OUT_FILES.change];
  if (!allowed.includes(name) && !CHANGE_PART_RE.test(name)) usage(`--as must be ${allowed.join(", ")} or change.<n>.out.json`);
  let transcript;
  try { transcript = findAgentTranscript(agent); } catch (e) { usage(e.message); }
  if (!transcript) { out({ status: "not-found", agent }); process.exit(3); }
  const text = extractAgentOutput(readTranscript(transcript));
  if (text === null) { out({ status: "no-json", agent, detail: "the agent's last message is not one JSON object — re-dispatch it" }); process.exit(2); }
  writeFileSync(join(prep.run_dir, name), `${text}\n`);
  out({ status: "saved", file: name, bytes: text.length });
}

/** Step 2 with one CHANGE dispatch per product PR: change.<n>.out.json (each saved verbatim) → change.out.json. */
function mergeChangeCmd() {
  const prep = readJson(prepPath());
  const names = readdirSync(prep.run_dir).filter((n) => CHANGE_PART_RE.test(n))
    .sort((a, b) => Number(CHANGE_PART_RE.exec(a)[1]) - Number(CHANGE_PART_RE.exec(b)[1]));
  if (!names.length) { console.error("✗ no change.<n>.out.json in the run dir — save each CHANGE output first"); process.exit(3); }
  const parseErrors = [];
  const parts = names.map((name) => ({ name, out: readOutput(prep.run_dir, name, parseErrors) }));
  if (parseErrors.length) { out({ status: "schema-failed", errors: parseErrors }); process.exit(2); }
  const { errors, merged } = mergeChange(parts);
  if (errors.length) { out({ status: "schema-failed", errors }); process.exit(2); }
  writeJson(join(prep.run_dir, OUT_FILES.change), merged);
  out({ status: "merged", parts: names.length, prs: merged.prs.length });
}

// The operator's decision that a PR is not deployed on purpose (`--exclude <ref> --reason <text>`, repeatable). It is
// kept in deploy.json (and so in the bundle's `deploy.excluded[]`); a later deploy keeps the earlier decisions — in
// the same run folder from its deploy.json, and on a round-N delta read from the round's bundle copy (prepare.json
// `delta.excluded`): a fresh run folder has no deploy.json, and the excluded PR read NOT DEPLOYED again (VCST-7005).
function exclusions(refs, earlier) {
  const { errors, excluded } = excludeArgs(argv, refs);
  if (errors.length) usage(errors.join("; "));
  return mergeExcluded(earlier ?? [], excluded);
}

function deploy() {
  const prep = readJson(prepPath());
  const file = join(prep.run_dir, OUT_FILES.deploy);
  let earlier = [];
  if (existsSync(file)) { try { earlier = readJson(file).excluded ?? []; } catch { earlier = []; } }
  const excluded = exclusions(prep.prs.map((p) => p.ref), mergeExcluded(prep.delta?.excluded ?? [], earlier));
  const d = checkDeployment({ root, key: prep.ticket, prs: prep.prs, env: prep.env ?? null, since: prep.fetched_at ?? null, excluded });
  writeJson(file, d);
  out({ status: "deploy-checked", chain_deployed: d.chain_deployed, blockers: d.blockers, excluded: d.excluded });
}

function known() {
  if (has("domain")) usage("--domain is given to prepare (it is part of the cache key); known reads it from prepare.json");
  const prep = readJson(prepPath());
  const changeFile = join(prep.run_dir, OUT_FILES.change);
  let operations = [];
  const extra = [];
  if (existsSync(changeFile)) {
    // A malformed CHANGE output means no observables, said as a gap — never a crash of this step.
    try {
      const c = readJson(changeFile);
      if (!Array.isArray(c?.prs)) throw new Error("no prs[]");
      const list = (v) => (Array.isArray(v) ? v : []);
      operations = [...new Set(c.prs.flatMap((x) => [...list(x?.operations), ...list(x?.endpoints)]))];
    } catch { extra.push(gap("known.observables", "unreadable", "change.out.json is not valid CHANGE output — no operations or endpoints passed to tc:scope")); }
  }
  const k = knownGround({ root, key: prep.ticket, domain: prep.domain ?? undefined, prs: prep.prs, operations, runDir: prep.run_dir, benchmark: prep.benchmark ?? null, profile: profileOrNull() });
  k.gaps.push(...extra);
  writeJson(join(prep.run_dir, OUT_FILES.known), k);
  out({ status: "known", domain_map: k.known.domain_map.state, bl: k.known.bl.length, cases_at_risk: k.known.cases_at_risk.length, prior_runs: k.known.prior_runs.length, gaps: k.gaps.length });
}

function composeCmd() {
  const prep = readJson(prepPath());
  if (prep.delta) usage("this prepare.json is a --since delta read (no attachments, pages or linked issues): it is never composed into a bundle");
  const outs = {};
  const parseErrors = [];
  for (const [k, f] of Object.entries(OUT_FILES)) {
    const fp = join(prep.run_dir, f);
    if (existsSync(fp)) outs[k] = readOutput(prep.run_dir, f, parseErrors);
    else if (k !== "kb") { console.error(`✗ missing ${f} in the run dir — run the step that writes it`); process.exit(3); }
  }
  if (parseErrors.length) { out({ status: "schema-failed", errors: parseErrors }); process.exit(2); }
  const errors = checkAgentOutputs(outs);
  if (errors.length) { out({ status: "schema-failed", errors }); process.exit(2); }
  const bp = join(prep.run_dir, "bundle.json");
  writeJson(bp, compose(prep, outs));
  out({ status: "composed", bundle_path: bp });
}

function gate(prep) {
  const bundle = readJson(join(prep.run_dir, "bundle.json"));
  // The env prepare resolved (it read the profile's declared one), so the secret set is the one prepare scrubbed with;
  // an env-layer FIGMA_TOKEN is in it here too.
  if (prep.env) process.env.TEST_ENV = prep.env;
  loadLayeredEnv(root, prep.ticket);
  return { bundle, errors: checkBundle(bundle, prep, { secrets: loadSecretValues(root) }) };
}

function check() {
  const { errors } = gate(readJson(prepPath()));
  out({ status: errors.length ? "gate-failed" : "gate-passed", errors });
  process.exit(errors.length ? 2 : 0);
}

function finish() {
  const prep = readJson(prepPath());
  const { bundle, errors } = gate(prep);
  if (errors.length) { out({ status: "gate-failed", errors }); process.exit(2); }
  const name = bundleFile(prep.env, prep.benchmark ?? null); // no env: a prepare.json from before the env was recorded
  const target = join(cacheDir(prep.ticket, root), name);
  const c = writeCache(root, target, bundle, ignored);
  const final = c.cached ? target : join(tmpdir(), `ticket-context-${prep.ticket}-${name}`);
  if (!c.cached) writeJson(final, bundle);
  removeRunDir(prep.run_dir, root);
  out({ status: "done", bundle_path: final, cached: c.cached, ...(c.cached ? {} : { reason: c.reason }) });
}

/** Every STOP after prepare: the run dir (raw client data) is deleted now, not left for the 24 h sweep. */
function abort() {
  const dir = dirname(resolve(prepPath())); // prepare.json sits at the run dir's root
  removeRunDir(dir, root); // refuses anything that is not a run dir of this skill
  out({ status: "aborted", run_dir: dir });
}

function redeploy() {
  // A deployed.json counts only when written after this redeploy began: the cached bundle's fetched_at is an earlier
  // round's, and a file from that round describes another build.
  const started = new Date().toISOString();
  const key = argv[1];
  try { assertKey(key); } catch (e) { usage(e.message); }
  const bp = flag("bundle") ?? usage("--bundle is required");
  const b = readJson(bp);
  // A bundle cached before hotspots/claims existed (fix wave 2, 2026-10-13) has no such keys on its PRs. They
  // default to [] — "none recorded" — so an old bundle still validates; the schema itself is not loosened.
  for (const p of b.change?.prs ?? []) { p.hotspots ??= []; p.claims ??= []; }
  // Likewise `fields` (2026-10-14): empty values, so an old bundle validates and floors.mjs reads them as doubt.
  b.fields ??= { summary: "", type: null, status: null, priority: null, components: [], labels: [], fix_versions: [], description: "", acceptance: "" };
  // Script values only: compose took repo, number, state, merged and gap from prepare, never from an agent.
  const excluded = exclusions(b.change.prs.map((p) => `${p.repo}#${p.number}`), b.deploy?.excluded);
  const d = checkDeployment({ root, key, prs: b.change.prs.map((p) => ({ ref: `${p.repo}#${p.number}`, number: p.number, state: p.state, merged: p.merged,
    context_only: p.context_only, gap: p.gap })), env: resolveTestEnv(root), since: started, excluded });
  const byRef = new Map(d.prs.map((r) => [r.ref, r]));
  for (const p of b.change.prs) {
    const r = byRef.get(`${p.repo}#${p.number}`);
    if (r) Object.assign(p, { artifact: r.artifact, deployed: r.deployed, deployed_reason: r.deployed_reason });
  }
  b.change.chain_deployed = d.chain_deployed;
  b.blockers = [...b.blockers.filter((l) => !/^(NOT DEPLOYED|DEPLOYMENT UNKNOWN): /.test(l)), ...d.blockers];
  if (d.excluded.length) b.deploy = { excluded: d.excluded };
  const errors = validateDef(b, SCHEMA, "bundle");
  if (errors.length) { out({ status: "schema-failed", errors }); process.exit(2); }
  writeJson(bp, b);
  out({ status: "redeployed", bundle_path: bp, chain_deployed: d.chain_deployed, blockers: d.blockers, excluded: d.excluded });
}

const commands = { prepare, attach, save, "merge-change": mergeChangeCmd, deploy, known, compose: composeCmd, check, finish, abort, redeploy };
if (!commands[cmd]) usage(cmd ? `unknown command "${cmd}"` : "no command");
try { await commands[cmd](); } catch (e) {
  if (e instanceof NeedsFetch || (HOST?.run.pending.length && !(e instanceof HostGoverned))) needsFetch();
  if (e instanceof HostGoverned) { out({ status: "host-governed", detail: "the bridge reports a host-governed project (P1d-3); nothing more was read" }); process.exit(4); }
  endHost(); // a run that crashed with nothing pending is over
  console.error(`✗ ticket-context ${cmd} could not run: ${String(e?.message ?? e).slice(0, 300)}`);
  process.exit(3);
}
