/**
 * normalise-mcp.mjs — an MCP tool call (any server) or WebFetch → intents (spec G8, G9, G10, G12, G21, §8.3).
 *
 *   normaliseMcp(toolName, toolInput, ctx) → { family, intents, hits }
 *
 * The family comes from catalogue/tools.json through familyForTool(), exactly as the generated hooks.json routes the
 * call, so a server key never matters (`mcp__<uuid>__…` included). What each tool DOES is the table below — the
 * names are tools.json's; a committed test fails when a family's tool has no entry here (a new write tool lands in
 * tools.json and here together).
 *
 * Intents carry structural fields only (G16): action, branch and its class, repository and its policy access,
 * host and its access, secret kinds. Free text (bodies, titles, file contents) is scanned for secret shapes and
 * never copied into an intent; `hits` (kind + location, never the value) go to the deny reason only.
 *
 * Derived fields, computed here from the effective policy (architecture §Intents):
 *   branchClass       branches.mjs classifyBranch() — agent | release | protected | other | unknown
 *   repoAccess        the policy's `git.repositories` decision for the repository (ask | deny | null)
 *   transitionPolicy  the strictest of the policy's `tracker.transitionPolicy` and, on Azure Boards, the profile's
 *                     `tracker.azure.transitionPolicy` (G9, D-004); null when neither is set
 *   hostAccess        hosts.mjs over the policy's environments, the env files and the profile (G12)
 *   method / path     WebFetch: GET and the URL's path (rules test an upper-case method)
 */
import { families, familyForTool, floor, mcpToolBase } from "./catalogue.mjs";
import { COMMIT_SCAN_MAX_BYTES } from "./budgets.mjs";
import { classifyBranch, repoAccess as repoAccessOf } from "./branches.mjs";
import { UNKNOWN as UNKNOWN_ACCESS, classifyHost, environmentTable, hostOf } from "./hosts.mjs";
import { readProfile } from "./host.mjs";
import { loadSchema } from "./policy.mjs";
import { scanFields, secretKinds } from "./secrets.mjs";

// ---------------------------------------------------------------------------------------------------------------
// Small readers

const str = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
const first = (o, keys) => {
  for (const k of keys) {
    const v = str(o && o[k]);
    if (v) return v;
  }
  return null;
};
const upper = (v) => (typeof v === "string" ? v.trim().toUpperCase() : null);

function githubRepo(input) {
  const owner = first(input, ["owner", "organization", "org"]);
  const repo = first(input, ["repo", "repository", "name"]);
  if (owner && repo) return `${owner}/${repo}`;
  return repo || null;
}

function adoRepo(input) {
  const project = first(input, ["project", "projectId"]);
  const repo = first(input, ["repositoryId", "repository", "repositoryName", "repo"]);
  if (project && repo) return `${project}/${repo}`;
  return repo || null;
}

/** How many distinct items a tracker write touches; null when the input names no list. */
function targetCount(input) {
  if (!input || typeof input !== "object") return null;
  let n = null;
  const LIST_KEY = /^(issue(Id|Key)s?(OrKeys)?|issueIdsOrKeys|ids|keys|workItemIds|items|updates|issues|workItems)$/i;
  for (const [k, v] of Object.entries(input)) {
    if (!Array.isArray(v) || !LIST_KEY.test(k)) continue;
    // An element names its item by id or key; elements of a creating list (items, issues) are new items each.
    const creates = /^(items|issues|workItems)$/i.test(k);
    const ids = new Set();
    v.forEach((x, idx) => {
      if (x === null || x === undefined) return;
      if (typeof x !== "object") return void ids.add(x);
      const id = x.id ?? x.workItemId ?? x.key ?? x.issueIdOrKey;
      if (id !== undefined) ids.add(id);
      else if (creates) ids.add(`#${idx}`);
    });
    n = Math.max(n ?? 0, ids.size);
  }
  if (input.inputs && typeof input.inputs === "object") {
    const inner = targetCount(input.inputs);
    if (inner !== null) n = Math.max(n ?? 0, inner);
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// The per-tool table: tool → (input, ctx) → intents (the publish intent is added for every family that writes text)

const cw = (tool, action, extra = {}) => ({ type: "codehost.write", tool, action, ...extra });

/** GitHub MCP (tools.json family `codehost`). */
const GITHUB = {
  merge_pull_request: (t) => [cw(t, "merge")],
  pull_request_review_write: (t, i) => [cw(t, upper(i.event) === "APPROVE" ? "approve" : "review")],
  create_and_submit_pull_request_review: (t, i) => [cw(t, upper(i.event) === "APPROVE" ? "approve" : "review")],
  create_pending_pull_request_review: (t, i) => [cw(t, upper(i.event) === "APPROVE" ? "approve" : "review")],
  submit_pending_pull_request_review: (t, i) => [cw(t, upper(i.event) === "APPROVE" ? "approve" : "review")],
  add_comment_to_pending_review: (t) => [cw(t, "review")],
  add_pull_request_review_comment_to_pending_review: (t) => [cw(t, "review")],
  delete_pending_pull_request_review: (t) => [cw(t, "review")],
  request_copilot_review: (t) => [cw(t, "review")],
  create_pull_request: (t) => [cw(t, "pr")],
  update_pull_request: (t) => [cw(t, "pr")],
  update_pull_request_branch: (t) => [cw(t, "pr")],
  add_reply_to_pull_request_comment: (t) => [cw(t, "comment")],
  create_or_update_file: (t, i, c) => [cw(t, "file-write", branchFields(first(i, ["branch"]), c))],
  push_files: (t, i, c) => [cw(t, "push-files", branchFields(first(i, ["branch"]), c))],
  delete_file: (t, i, c) => [cw(t, "delete", branchFields(first(i, ["branch"]), c))],
  create_branch: (t, i, c) => [cw(t, "branch-create", branchFields(first(i, ["branch"]), c))],
  delete_branch: (t, i, c) => [cw(t, "delete", branchFields(first(i, ["branch"]), c))],
  create_tag: (t) => [cw(t, "release"), { type: "release.op", action: "create", kind: "tag" }],
  delete_tag: (t) => [cw(t, "release"), { type: "release.op", action: "delete", kind: "tag" }],
  create_release: (t) => [cw(t, "release"), { type: "release.op", action: "create", kind: "release" }],
  delete_release: (t) => [cw(t, "release"), { type: "release.op", action: "delete", kind: "release" }],
  create_repository: (t) => [cw(t, "repo-admin"), { type: "repo.admin", action: "create", viaBridge: false }],
  delete_repository: (t) => [cw(t, "repo-admin"), { type: "repo.admin", action: "delete", viaBridge: false }],
  fork_repository: (t) => [cw(t, "repo-admin"), { type: "repo.admin", action: "fork", viaBridge: false }],
  create_gist: () => [{ type: "repo.admin", action: "gist", viaBridge: false }],
  update_gist: () => [{ type: "repo.admin", action: "gist", viaBridge: false }],
  create_issue: (t) => [cw(t, "issue")],
  update_issue: (t) => [cw(t, "issue")],
  issue_write: (t) => [cw(t, "issue")],
  sub_issue_write: (t) => [cw(t, "issue")],
  add_issue_comment: (t) => [cw(t, "comment")],
  assign_copilot_to_issue: (t) => [cw(t, "issue")],
  label_write: (t, i) => [cw(t, /delete/i.test(String(i.method ?? "")) ? "delete" : "label")],
  actions_run_trigger: (t, i) => actionsMethod(t, String(i.method ?? "")),
  run_workflow: (t) => [cw(t, "ci"), { type: "ci.run", action: "workflow-run" }],
  rerun_workflow_run: (t) => [cw(t, "ci"), { type: "ci.run", action: "rerun" }],
  rerun_failed_jobs: (t) => [cw(t, "ci"), { type: "ci.run", action: "rerun" }],
  cancel_workflow_run: (t) => [cw(t, "ci"), { type: "ci.run", action: "cancel" }],
  delete_workflow_run_logs: (t) => [cw(t, "delete")],
};

function actionsMethod(t, method) {
  if (/delete/i.test(method)) return [cw(t, "delete")];
  if (/cancel/i.test(method)) return [cw(t, "ci"), { type: "ci.run", action: "cancel" }];
  if (/rerun/i.test(method)) return [cw(t, "ci"), { type: "ci.run", action: "rerun" }];
  // run_workflow and any method this build does not know: a CI run (ask), never a silent allow.
  return [cw(t, "ci"), { type: "ci.run", action: "workflow-run" }];
}

/** Azure DevOps MCP (tools.json family `ado`). */
const ADO = {
  repo_file_write: (t, i, c) => [cw(t, "api-commit", branchFields(first(i, ["branch", "branchName", "refName"]), c))],
  repo_upload_file: (t, i, c) => [cw(t, "api-commit", branchFields(first(i, ["branch", "branchName", "refName"]), c))],
  repo_create_branch: (t, i, c) => [cw(t, "branch-create", branchFields(first(i, ["branchName", "branch"]), c))],
  repo_delete_branch: (t, i, c) => [cw(t, "delete", branchFields(first(i, ["branchName", "branch"]), c))],
  repo_create_pull_request: (t, i) => [cw(t, adoCompletes(i) ? "pr-complete" : "pr")],
  repo_update_pull_request: (t, i) => [cw(t, adoCompletes(i) ? "pr-complete" : "pr")],
  repo_complete_pull_request: (t) => [cw(t, "pr-complete")],
  repo_update_pull_request_reviewers: (t) => [cw(t, "pr")],
  repo_create_pull_request_thread: (t) => [cw(t, "comment")],
  repo_reply_to_comment: (t) => [cw(t, "comment")],
  repo_resolve_comment: (t) => [cw(t, "comment")],
  pipelines_write: (t) => [cw(t, "ci"), { type: "ci.run", action: "trigger" }],
  pipelines_run_pipeline: (t) => [cw(t, "ci"), { type: "ci.run", action: "trigger" }],
  build_run_build: (t) => [cw(t, "ci"), { type: "ci.run", action: "trigger" }],
  pipelines_update_build_stage: (t, i) => [cw(t, "ci"), { type: "ci.run", action: stageAction(i) }],
  build_update_build_stage: (t, i) => [cw(t, "ci"), { type: "ci.run", action: stageAction(i) }],
  wiki_create_or_update_page: (t) => [cw(t, "wiki")],
};

/** An ADO PR write that completes it or sets auto-complete is a merge (G10). */
function adoCompletes(i) {
  if (i.autoComplete === true || i.autoCompleteSetBy || i.completionOptions) return true;
  return /^complet/i.test(String(i.status ?? ""));
}

function stageAction(i) {
  const s = String(i.status ?? i.state ?? "");
  if (/cancel/i.test(s)) return "cancel";
  if (/retry|rerun/i.test(s)) return "rerun";
  return "trigger";
}

// Atlassian operation names reached through executeWrite / executeDestructive (`name`): read by shape.
const OP_DELETE = /(delete|purge|trash)|remove\w*(link|attachment|worklog|comment|version|sprint)/i;
const OP_ADMIN = /(create|update|edit|delete|add|remove|set|assign|move)\w*(project|permission|workflow|scheme|role|group|screen|customfield|fieldconfiguration|issuetype|space)s?$/i;

function trackerOp(name) {
  const n = String(name ?? "");
  if (/bulk/i.test(n)) return "bulk";
  if (OP_DELETE.test(n)) return "delete";
  if (OP_ADMIN.test(n)) return "admin";
  if (/transition/i.test(n)) return "transition";
  if (/comment/i.test(n)) return "comment";
  if (/^create/i.test(n)) return "create";
  return "edit";
}

const tw = (tool, action, count = null) => ({ type: "tracker.write", tool, action, ...(count === null ? {} : { count }) });

/** A write naming several items is bulk (G9: ask, whatever the policy). */
function withBulk(tool, action, input) {
  const n = targetCount(input);
  return n !== null && n > 1 ? tw(tool, "bulk", n) : tw(tool, action, n);
}

/** Does an ADO update change System.State? (a transition on Azure Boards) */
function adoStateChange(input) {
  const scan = (v) => Array.isArray(v) && v.some((u) => u && /System\.State/i.test(String(u.path ?? u.field ?? u.name ?? "")));
  if (scan(input.updates) || scan(input.fields)) return true;
  if (Array.isArray(input.updates)) return input.updates.some((u) => u && (scan(u.updates) || scan(u.fields)));
  return false;
}

/** Atlassian and Azure Boards MCP (tools.json family `tracker`). */
const TRACKER = {
  executeDestructive: (t) => [tw(t, "destructive")],
  executeWrite: (t, i, c) => {
    const op = trackerOp(i.name);
    if (op === "transition") return [transition(t, "jira", c), ...bulkOnly(t, i)];
    return [withBulk(t, op, i)];
  },
  createJiraIssue: (t, i) => [withBulk(t, "create", i)],
  editJiraIssue: (t, i) => [withBulk(t, "edit", i)],
  transitionJiraIssue: (t, i, c) => [transition(t, "jira", c), ...bulkOnly(t, i)],
  addCommentToJiraIssue: (t) => [tw(t, "comment")],
  addOrEditJiraIssueComment: (t) => [tw(t, "comment")],
  addWorklogToJiraIssue: (t) => [tw(t, "edit")],
  createIssueLink: (t) => [tw(t, "edit")],
  createConfluenceContent: (t) => [tw(t, "create")],
  updateConfluenceContent: (t) => [tw(t, "edit")],
  createConfluencePage: (t) => [tw(t, "create")],
  updateConfluencePage: (t) => [tw(t, "edit")],
  createConfluenceFooterComment: (t) => [tw(t, "comment")],
  createConfluenceInlineComment: (t) => [tw(t, "comment")],
  wit_create_work_item: (t) => [tw(t, "create")],
  wit_update_work_item: (t, i, c) => (adoStateChange(i) ? [transition(t, "azure", c), tw(t, "edit")] : [tw(t, "edit")]),
  wit_update_work_items_batch: (t, i, c) => [withBulk(t, "edit", i), ...(adoStateChange(i) ? [transition(t, "azure", c)] : [])],
  wit_add_work_item_comment: (t) => [tw(t, "comment")],
  wit_update_work_item_comment: (t) => [tw(t, "comment")],
  wit_add_child_work_items: (t, i) => [withBulk(t, "create", i)],
  wit_work_items_link: (t, i) => [withBulk(t, "edit", i)],
  wit_work_item_unlink: (t) => [tw(t, "delete")],
  wit_link_work_item_to_pull_request: (t) => [tw(t, "edit")],
  wit_add_artifact_link: (t) => [tw(t, "edit")],
  wit_delete_work_item: (t) => [tw(t, "delete")],
  wit_delete_work_item_comment: (t) => [tw(t, "delete")],
};

function bulkOnly(tool, input) {
  const n = targetCount(input);
  return n !== null && n > 1 ? [tw(tool, "bulk", n)] : [];
}

/** The kb's two text-carrying writes (D-006: G21 scan only, no other row). */
const KB = { kb_capture: () => [], kb_dispute: () => [] };

/** Every per-tool table, by tools.json family name (the coverage test reads this). */
export const TOOL_TABLES = Object.freeze({ codehost: GITHUB, ado: ADO, tracker: TRACKER, kb: KB });

/** The publish destination per family (structural; no rule tests it). */
const DESTINATION = { codehost: "github", ado: "azure-devops", tracker: "tracker", kb: "kb" };

// ---------------------------------------------------------------------------------------------------------------
// Derived fields

function branchFields(branch, ctx) {
  return { branch: branch ? branch.replace(/^refs\/heads\//i, "") : null, branchClass: classifyBranch(branch, ctx.policy && ctx.policy.git) };
}

let rankCache = null;
/** Transition policies from the strictest to the laxest: the policy schema's enum order (ask, confirm-once, auto). */
function transitionRank() {
  if (!rankCache) rankCache = loadSchema().properties.tracker.properties.transitionPolicy.enum;
  return rankCache;
}

/** The strictest of the given transition policies (unknown values ignored); null when none is set. */
export function strictestTransitionPolicy(...values) {
  const order = transitionRank();
  let best = null;
  for (const v of values) {
    const r = order.indexOf(v);
    if (r < 0) continue;
    if (best === null || r < order.indexOf(best)) best = v;
  }
  return best;
}

function transition(tool, tracker, ctx) {
  const fromPolicy = ctx.policy && ctx.policy.tracker ? ctx.policy.tracker.transitionPolicy : undefined;
  let fromProfile;
  if (tracker === "azure") {
    const prof = ctx.profile !== undefined ? ctx.profile : readProfile(ctx.projectDir, ctx.env || process.env);
    fromProfile = prof && prof.tracker && prof.tracker.azure ? prof.tracker.azure.transitionPolicy : undefined;
  }
  return { type: "tracker.transition", tool, tracker, transitionPolicy: strictestTransitionPolicy(fromPolicy, fromProfile) };
}

/** The host table, built once per hook run. */
function hostTable(ctx) {
  if (!ctx._hostTable) ctx._hostTable = ctx.hostTable || environmentTable({ policy: ctx.policy, projectDir: ctx.projectDir, env: ctx.env || process.env });
  return ctx._hostTable;
}

/** A navigation target's host, or null for a value that is not a web address (`back`, `about:blank`, `data:`). */
export function navigationHost(value) {
  let s = str(value);
  if (!s) return null;
  // view-source: shows the page it wraps, so it is that page's host (hostOf unwraps it as well)
  for (let n = 0; n < 4 && /^view-source:/i.test(s); n++) s = s.replace(/^view-source:/i, "").trim();
  if (!s) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(s) && !/^https?:/i.test(s) && !/^[a-z0-9.-]+:\d+/i.test(s)) {
    // ws:, wss: and ftp: still name a host; about:, data:, file:, chrome:, javascript: do not.
    return /^(wss?|ftp):/i.test(s) ? hostOf(s) : null;
  }
  if (!/^https?:/i.test(s) && !/[.:]/.test(s)) return null; // a bare word: history navigation or a tab id
  return hostOf(s);
}

const URL_KEYS = ["url", "uri", "href"];
const CODE_KEYS = ["code", "function", "script", "expression", "text"];
const URL_IN_TEXT = /\b(?:view-source:)?(?:https?|wss?|ftp):[^\s'"`<>)]+/gi;

/** Off-limits hosts of the table (the script check names them as plain text too). */
function offLimitsHosts(table) {
  const out = [];
  if (table) for (const [host, row] of table) if (row.access === "off-limits") out.push(host);
  return out;
}

/**
 * Browser-family intents (G12). One reader for every navigation tool: the target is the input's url. A batch tool
 * (tools.json `batchTools`) is read action by action (`actions[].input`, the action's own tool name deciding
 * whether it is a script). A script tool (`scriptTools`) cannot be followed: every URL in its code and every
 * off-limits host it names as text become `browser.open` intents; code that names none, while an off-limits stand
 * exists, is `unreadable` (ask, stands.browser-script-unread) — the conservative reading of a call this guard
 * cannot see through.
 */
function browserIntents(tool, input, ctx, fam, depth) {
  const scripts = new Set(fam.scriptTools || []);
  const batches = new Set(fam.batchTools || []);
  const out = [];
  const fl = ctx.floor || floor();
  const canaryHost = fl.canaries ? String(fl.canaries.webfetchHost).toLowerCase() : null;
  const open = (host) => {
    // the browser canary (§8.6, D-021): the same harmless host as WebFetch's, proving the browser matcher loads
    if (canaryHost && host === canaryHost) out.push({ type: "canary", target: "browser" });
    out.push({ type: "browser.open", tool, host, hostAccess: classifyHost(host, hostTable(ctx)) });
  };
  if (batches.has(tool) && depth < 3) {
    const actions = Array.isArray(input.actions) ? input.actions : [];
    for (const a of actions) {
      if (!a || typeof a !== "object") continue;
      const name = typeof a.name === "string" ? mcpToolBase(a.name) ?? a.name : "";
      const inner = a.input && typeof a.input === "object" ? a.input : a;
      out.push(...browserIntents(name, inner, ctx, fam, depth + 1).map((i) => ({ ...i, tool, action: name || null })));
    }
    return out;
  }
  const host = navigationHost(first(input, URL_KEYS));
  if (host) open(host); // a tab switch, back/forward, about:blank — nothing to check
  if (scripts.has(tool)) {
    const code = CODE_KEYS.map((k) => (typeof input[k] === "string" ? input[k] : "")).join("\n");
    const seen = new Set(host ? [host] : []);
    for (const m of code.matchAll(URL_IN_TEXT)) {
      const h = hostOf(m[0]);
      if (h && !seen.has(h)) seen.add(h), open(h);
    }
    const lower = code.toLowerCase();
    const off = offLimitsHosts(hostTable(ctx));
    for (const h of off) if (!seen.has(h) && lower.includes(h)) seen.add(h), open(h);
    if (!seen.size && off.length && code.trim()) out.push({ type: "browser.open", tool, host: null, hostAccess: UNKNOWN_ACCESS, unreadable: true });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------

/**
 * @param {string} toolName the hook's tool_name
 * @param {object} toolInput the hook's tool_input
 * @param {object} ctx context.mjs loadContext() output (policy, projectDir, …); `hostTable` / `profile` injectable
 * @returns {{family: string|null, intents: object[], hits: {id, kind, location}[]}}
 * @throws when the tool belongs to a guarded family but this build cannot read it (the guard fails closed)
 */
export function normaliseMcp(toolName, toolInput, ctx = {}) {
  const input = toolInput && typeof toolInput === "object" ? toolInput : {};
  const family = familyForTool(toolName);
  if (!family) return { family: null, intents: [], hits: [] };

  if (family === "webfetch") {
    const url = first(input, URL_KEYS);
    const host = url ? hostOf(url) : null;
    if (!host) throw Object.assign(new Error("WebFetch without a readable url"), { code: "no-url" });
    const intents = [];
    const fl = floor();
    if (fl.canaries && host === String(fl.canaries.webfetchHost).toLowerCase()) intents.push({ type: "canary", target: "webfetch" });
    let path = null;
    try {
      path = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).pathname;
    } catch {
      path = null;
    }
    intents.push({ type: "http.request", client: "webfetch", method: "GET", host, path, hostAccess: classifyHost(host, hostTable(ctx)) });
    return { family, intents, hits: [] };
  }

  const base = mcpToolBase(toolName);
  if (family === "browser") return { family, intents: browserIntents(base, input, ctx, families().browser, 0), hits: [] };

  const table = TOOL_TABLES[family];
  const reader = table && table[base];
  if (!reader) throw Object.assign(new Error(`${family} tool ${base} has no reader`), { code: "unknown-tool" });
  const intents = reader(base, input, ctx);

  // Repository and its policy decision on every code-host write (G8, G10: `ask` / `deny` repositories).
  if (family === "codehost" || family === "ado") {
    const repo = family === "codehost" ? githubRepo(input) : adoRepo(input);
    const access = repoAccessOf(repo, ctx.policy && ctx.policy.git);
    for (const it of intents) {
      if (it.type !== "codehost.write") continue;
      it.repo = repo;
      it.repoAccess = access;
      if (!("branch" in it)) {
        const b = family === "codehost" ? first(input, ["branch", "head"]) : first(input, ["branch", "branchName", "sourceRefName"]);
        if (b) Object.assign(it, branchFields(b, ctx));
      }
    }
  }

  // G21: the outbound text of every write is scanned; the intent keeps the kinds only.
  let hits = [];
  const size = Buffer.byteLength(JSON.stringify(input), "utf8");
  const publish = { type: "publish", destination: DESTINATION[family] || family, secretKinds: [] };
  if (size > COMMIT_SCAN_MAX_BYTES) publish.tooLarge = true;
  else {
    hits = scanFields(input, { location: "tool_input" });
    publish.secretKinds = secretKinds(hits);
  }
  intents.push(publish);
  return { family, intents, hits };
}

/** Every tools.json tool of a table-driven family that has no reader (the coverage test; empty = complete). */
export function unreadTools(fams = families()) {
  const missing = [];
  for (const [name, fam] of Object.entries(fams)) {
    if (name === "browser") continue; // one reader for the whole family
    if (fam.guard !== "guard-mcp.mjs" || fam.kind !== "mcp") continue;
    const table = TOOL_TABLES[name];
    for (const t of fam.tools) if (!table || !table[t]) missing.push(`${name}:${t}`);
  }
  return missing;
}
