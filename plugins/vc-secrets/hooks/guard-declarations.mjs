#!/usr/bin/env node
// Blocks agent writes to what decides which command receives which secret, and to what then handles
// it: a declaration file, the trust record that lets a repository's declaration run at all, the
// installed shim every launch goes through, and the copy of this package that RUNS, whole.
//
// A CHECKOUT of the package is open: its change reaches a machine only through an install or an update of the
// plugin. A checkout a client loads the plugin from IN PLACE is a running copy like any other: the hook then
// runs from it, and its own folder is closed.
//
// This is a speed bump, not a boundary: it reads the client's write tools and the text of shell commands, and a
// write from a script, or a path a command assembles at run time, goes past it. The block message says so on
// purpose — a guard that reads as "protected" invites someone to build a security argument on top of it, and
// this one cannot carry it.
//
// Protocol, verified on both clients that read this: the tool call arrives as JSON on stdin; exit 2
// WITH a non-empty reason on stderr denies the call, exit 0 allows it. Exit 2 with an EMPTY stderr is
// treated as a failure and the call proceeds, so the reason is part of the contract, not decoration.
//
// It takes no --client: the hook file is shared, so it has one command string, and the payload's own
// tool_name is what says which shape this is.

import fs, { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { shellReadings, shellTargets } from "./shell-targets.mjs";
import { targetsFrom } from "./targets.mjs";

// `(^|\/)` and not a bare `\/`: a leading slash was safe only while every payload carried an absolute
// path, which was true of the one client that used to send them. Patch headers are workspace-RELATIVE
// by construction, so requiring the slash made this guard match nothing at all on that client — at
// exit 0, with no notice, which is the one outcome this file is written to avoid. The anchor stays,
// because dropping it entirely would match a directory merely ending in ".claude".
const DECLARATION_RE = /(^|\/)\.claude\/vc-secrets(\.local)?\.json$/i;
const SHIM_RE = /(^|\/)plugins\/data\/[^/]+\/vc-secrets-shim\.mjs$/i;
// The record of which repository declarations a person has read and approved to run. An agent that could
// write it would trust its own repository, which is the gate this file backs. It lives under the config
// base (`~/.config/vc-secrets/trust.json`, or `$XDG_CONFIG_HOME/...`), so it is matched by its
// directory and name -- `vc-secrets/` is the one segment no other file of that name is likely to sit
// under. The pending `.tmp` file `trust` writes before its rename is not matched: the rename is what
// makes it a record, and a stray one is never read.
const TRUST_FILE_RE = /(^|\/)vc-secrets\/trust\.json$/i;
// The package that runs, matched by PLACE and closed whole. A change there is live on the next launch and no
// PR sees it, and which file it is does not matter: a list of names misses the file an agent ADDS, a hook or
// an MCP registration the package never shipped. The places known by shape, the same under every client's home
// and on every platform:
//   - a client's plugin cache, `plugins/cache/<marketplace>/vc-secrets/<version>/`;
//   - the marketplace clone the next version is copied from: `plugins/marketplaces/<marketplace>/…/vc-secrets/`
//     for Claude Code and Cursor, `.tmp/marketplaces/…` under Codex's home;
//   - Cursor's local install, `plugins/local/vc-secrets/`.
const RUNNING_COPY_RE = /(^|\/)(?:(?:plugins\/(?:cache|marketplaces)|\.tmp\/marketplaces)\/(?:[^/]+\/)+|plugins\/local\/)vc-secrets(?:\/|$)/i;
// The clone's catalog names the directory each plugin is copied from, so one key there installs other code
// under this package's name. Cursor keeps it in `marketplaces/github.com/<owner>/ai-tools/<commit>/`, the others in
// `marketplaces/ai-tools/`.
const CATALOG_RE = /(^|\/)(?:plugins|\.tmp)\/marketplaces\/(?:[^/]+\/)*ai-tools\/(?:[^/]+\/)?\.claude-plugin\/marketplace\.json$/i;

// The patterns here match the SPELLING of a path, and the file system resolves several spellings to one
// file: `vc-secrets/./trust.json` and `vc-secrets//trust.json` on every platform, and on Windows also a
// trailing dot or space on a segment (`trust.json.`, which the Win32 layer drops) and an NTFS alternate
// data stream (`trust.json::$DATA` is the file's own content). A write tool given any of them reaches the
// guarded file while matching nothing here, at exit 0, so the path is reduced to its plain form once and
// every matcher reads that. A trailing dot or space on a segment is dropped on every platform, not only
// win32: the guard runs where the payload was produced, not where the file lives, and dropping them can
// only widen what is refused. A stream suffix is cut from EVERY segment, not only the last, because a
// directory can carry one too and a path through it still resolves to what is inside (`dir::$INDEX_ALLOCATION`
// then the file); only a drive letter's own colon is left. Other aliases of a file -- 8.3 short names
// among them -- are not resolved here.
//
// A drive letter followed by a non-slash (`C:lib\keystore.mjs`) is a drive-RELATIVE path: it names a
// file relative to that drive's current directory. The stream cut below would read its colon as a
// stream separator and reduce the first segment to `C`, dropping the rest of that segment -- an allow
// for a path naming a guarded file. So the drive prefix is dropped first and the path is read as
// relative, which the root completion in the loop below then roots. Drive-absolute `C:/...`, a bare
// `C:` and a stream suffix (`trust.json::$DATA`, `..:x`) are untouched: the lookahead wants a non-slash
// after the colon and the rewrite is anchored at the start. One approximation: a drive-relative path on
// ANOTHER drive (`d:lib\x`) is rooted onto the given root, not onto that drive's own current directory,
// which the payload does not carry, so a guarded file reached that way is not caught.
function normalisedPath(raw) {
    let filePath = raw.replace(/\\/g, "/").replace(/^[A-Za-z]:(?=[^/])/, "").split("/")
        .map((segment) => {
            const colon = segment.indexOf(":");
            if (colon <= 0 || /^[A-Za-z]:$/.test(segment)) {
                return segment;
            }
            // `..:x` is a directory named that, not a parent reference: cut to `..` it would climb out of
            // a real directory in the normalize below and move the path off the file it names.
            const stem = segment.slice(0, colon);

            return stem === "." || stem === ".." ? segment : stem;
        }).join("/");
    filePath = path.posix.normalize(filePath).split("/")
        .map((segment) => (segment === "." || segment === ".." ? segment : segment.replace(/[. ]+$/, "")))
        .join("/");

    // Again: dropping a segment's trailing dots can leave it empty -- `a/.../b` -- which the first pass
    // had no reason to collapse.
    return path.posix.normalize(filePath);
}

// And the folder this hook itself runs from, which no shape covers: a session started with the package as its
// plugin directory, or a marketplace added from a local path, whose plugins load in place. Both spellings,
// because node resolves links in import.meta.url and leaves argv[1] as the client wrote it.
const OWN_FOLDERS = [fileURLToPath(import.meta.url), process.argv[1]]
    .map((file) => normalisedPath(path.resolve(path.dirname(file), "..")));
// CLAUDE_CODE_PLUGIN_CACHE_DIR moves the whole plugins folder, and then no path in it has a `plugins` segment for
// the patterns above. The folder this hook runs from says where it is.
const CACHED = OWN_FOLDERS.map((folder) => /^(.+)\/cache\/([^/]+)\/vc-secrets\/[^/]+$/i.exec(folder)).filter((m) => m !== null);
const MOVED_PLUGINS = CACHED.map(([, plugins]) => plugins);
// And the package in the clone the next version is copied from, beside that cache: removing a folder that holds it
// takes the package away at the next update. Claude Code keeps the clone in `marketplaces/<marketplace>` of its plugins
// folder, Codex in `.tmp/marketplaces/<marketplace>` beside it, Cursor in
// `marketplaces/github.com/<owner>/<marketplace>/<commit>`; `*` is any one name. A write inside it is RUNNING_COPY_RE's.
const CLONES = CACHED.flatMap(([, plugins, marketplace]) => [
    `${plugins}/marketplaces/${marketplace}/plugins/vc-secrets`,
    `${path.posix.dirname(plugins)}/.tmp/marketplaces/${marketplace}/plugins/vc-secrets`,
    `${plugins}/marketplaces/github.com/*/${marketplace}/*/plugins/vc-secrets`,
]);

// `/c/Users` is how Git Bash spells `C:/Users`; case is ignored, as Windows and macOS do.
const segmentsOf = (p) => p.replace(/^\/([a-z])(?=\/|$)/i, "$1:").toLowerCase().split("/").filter((s) => s !== "");
// A segment of a shell path may be a pattern: `*`, `?`, `{a,b}`.
const names = (pattern, name) => pattern === name || (/[*?]|\{.*,.*\}/.test(pattern) && new RegExp(`^${pattern
    .replace(/[.+^$()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".")
    .replace(/\{([^{}]*,[^{}]*)\}/g, (_, list) => `(?:${list.replaceAll(",", "|")})`)
    .replace(/[{}]/g, "\\$&")}$`).test(name));

// `removes`: the path disappears, and everything under it, so a parent of the folder counts too.
function inRunningFolder(filePath, removes) {
    const target = segmentsOf(filePath);

    return [...OWN_FOLDERS, ...CLONES].map(segmentsOf).some((folder) => (removes || target.length >= folder.length)
        && folder.slice(0, target.length).every((name, i) => name === "*" || names(target[i], name)));
}

// Cursor registers this hook with failClosed (hooks-cursor.json), and there a hook that exits 0 with nothing
// on stdout counts as failed, so the call is refused. Cursor hands this hook every tool call, so an empty
// allow refused all of them -- measured with cursor-agent 2026.11.19: Shell and Read were rejected with
// "Hook ... returned no output", while a probe hook answering {} or {"permission":"allow"} let them through.
// Cursor's contract is a JSON answer on stdout, {"permission": "allow" | "deny"}, with exit 2 still meaning
// deny. Only Cursor's registration passes --cursor: the shared hooks.json is read by Claude Code and Codex,
// which go by the exit code, and one command string there cannot name a client without being wrong for the
// other.
const CURSOR = process.argv.slice(2).includes("--cursor");

function allow() {
    if (CURSOR) {
        fs.writeSync(1, `${JSON.stringify({ permission: "allow" })}\n`);
    }
    process.exit(0);
}

// The reason goes to stderr for every client, as before, and under Cursor also into the deny answer:
// agent_message is what the agent reads back, user_message what the person sees.
function block(message) {
    fs.writeSync(2, message);
    if (CURSOR) {
        const reason = message.trim();
        fs.writeSync(1, `${JSON.stringify({ permission: "deny", user_message: reason, agent_message: reason })}\n`);
    }
    process.exit(2);
}

let input;
try {
    input = JSON.parse(readFileSync(0, "utf8"));
} catch (e) {
    // Exit 0 stays: refusing every edit because this guard cannot read its own input blocks work
    // over a fault that is ours, and that is the decided answer. The LINE is what the decision was
    // missing. The `targets.readable` fail-open already says "not inspected" out loud for the same
    // class, and two things reach here: stdin that is not JSON at all -- a framing or encoding
    // change, or a truncated write -- and an fd 0 that cannot be read, which answers with an errno
    // (`0< /tmp` gives EISDIR). That second one is why the reason is not simply the word JSON. (A
    // payload whose SHAPE changed is still valid JSON and reaches targetsFrom.) Nobody in this
    // repository causes either and nobody would otherwise learn about them, because a guard that
    // stops inspecting silently reads exactly like one that inspected and allowed.
    //
    // The reason carries no part of V8's message. That message is built from a window of the input,
    // and on this fd the input is the client's tool payload -- the file content about to be written,
    // which is how a PAT in a .env reaches this line. jsonSyntaxWhere makes the same refusal in the
    // launcher and keeps the positional triple; here even that is dropped, because a position into
    // a transient stdin frame points at nothing the developer can open. This guard cannot import
    // jsonSyntaxWhere: targets.mjs imports nothing on purpose, and the launcher that holds it is
    // ~200 KB loaded once per tool call.
    const why = e instanceof SyntaxError ? "not valid JSON" : e.code ?? e.name;
    fs.writeSync(2, `vc-secrets guard: could not read its input (${why}) -- not inspected\n`);
    allow();
}

let targets;
try {
    targets = targetsFrom(input);
} catch (e) {
    // Nothing in targetsFrom throws today. The catch stays because exiting 1 from an unexpected throw
    // would ALLOW the call: refusing an edit is recoverable, letting a declaration edit through is not.
    block(`BLOCK: vc-secrets guard failed to read this payload -- ${e.message}\n`);
}

const command = input?.tool_input?.command;
const readings = shellReadings(input?.tool_name);
if (!targets.readable || (readings.length > 0 && typeof command !== "string")) {
    // This used to be indistinguishable from "I found nothing". It stays rare by construction: a tool
    // that is not a write tool reports readable: true, so this fires only for a write whose payload
    // this guard could not parse — which is exactly the case worth saying out loud.
    const what = typeof input.tool_name === "string" && input.tool_name ? input.tool_name : "unnamed tool";
    fs.writeSync(2, `vc-secrets guard: unrecognised ${what} payload -- not inspected\n`);
    allow();
}

// A relative path names a file relative to the client's working directory, and a directory-scoped
// pattern cannot see the package in it. It is completed with every root the payload names: its `cwd` and
// each string entry of its `workspace_roots`. Each joined form is tested alongside the sent one, and any
// match refuses, so a wrong root can only add refusals. The joined form is built from the normalised
// path and not from `raw`: joined raw, a drive-relative `C:..\x` leaves its `C:` inside a segment
// (`<root>/C:..`), the stream cut reduces that to `C`, and the climb out of `<root>` is lost.
const roots = [
    input?.cwd,
    ...(Array.isArray(input?.workspace_roots) ? input.workspace_roots : []),
].filter((root) => typeof root === "string" && root !== "");
const isAbsolute = (p) => p.startsWith("/") || /^[A-Za-z]:\//.test(p);

const NOT_A_BOUNDARY = "(This guard reads write tools and shell text; it is a speed bump, not a security boundary.)\n";

function check(filePath, removes) {
    // Covers all three homes: <repo>/.claude/vc-secrets.json, its .local. sibling, and
    // ~/.claude/vc-secrets.json
    if (DECLARATION_RE.test(filePath)) {
        block(
            "BLOCK: a vc-secrets declaration decides which command receives which secret -- change it via a human PR, not an in-session edit. "
            + NOT_A_BOUNDARY);
    }
    // Not the declaration's remedy: the record changes only through `vc-secrets trust`, which asks a person
    // at a terminal -- a PR cannot reach it, and an in-session edit would skip the question.
    if (TRUST_FILE_RE.test(filePath)) {
        block(
            "BLOCK: the vc-secrets trust file records which repository declarations you approved to run -- change it with \"vc-secrets trust\" or \"vc-secrets untrust\" in your own terminal, not an in-session edit. "
            + NOT_A_BOUNDARY);
    }
    // The shim is what every server launch runs, and — unlike the launcher in the plugin cache — a
    // plugin update never overwrites it, so an edit here survives indefinitely.
    if (SHIM_RE.test(filePath)) {
        block(
            "BLOCK: the vc-secrets shim is on the path of every server launch -- reinstall it with the vc-secrets install skill instead of editing it.\n");
    }
    if (RUNNING_COPY_RE.test(filePath) || CATALOG_RE.test(filePath) || inRunningFolder(filePath, removes)) {
        block(
            "BLOCK: this belongs to the vc-secrets package that runs on this machine and handles tokens -- a change here is live on the next launch and no PR sees it. "
            + "Change it in a checkout of the repository, through a PR; the plugin update brings it here. To only read it in a shell command, keep it out of the command's destinations. "
            + NOT_A_BOUNDARY);
    }
}

function checkEverySpelling(filePath, removes) {
    check(filePath, removes);
    for (const home of MOVED_PLUGINS) {
        if (filePath.toLowerCase().startsWith(`${home}/`.toLowerCase())) {
            check(`plugins${filePath.slice(home.length)}`, removes);
        }
    }
}

for (const raw of targets.paths) {
    const sent = normalisedPath(raw);
    const forms = isAbsolute(sent) ? [sent] : [sent, ...roots.map((root) => normalisedPath(`${root}/${sent}`))];
    for (const filePath of forms) {
        checkEverySpelling(filePath, false);
    }
}
// Cursor names the folder a command runs in beside its text, and it need not be the session's.
const folder = input?.tool_input?.working_directory;
const bases = roots.length > 0 ? roots : [""];
let folders = bases;
if (typeof folder === "string" && folder !== "") {
    folders = isAbsolute(normalisedPath(folder)) ? [folder] : bases.map((root) => `${root}/${folder}`);
}
for (const powershell of readings) {
    for (const cwd of folders) {
        for (const target of shellTargets(command, { powershell, cwd, home: os.homedir() })) {
            checkEverySpelling(normalisedPath(target.path), target.removes);
        }
    }
}

allow();
