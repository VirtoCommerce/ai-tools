import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as m from "../vc-secrets.mjs";
import * as clients from "../clients.mjs";
import { stripComments, tmpDirs } from "../test-support.mjs";
import {
    launcherEnv, denyFs, scopedPaths, trustedStateFor, crossingReport, OAUTH_DECL, KV_PAT, withStubOnPath, NO_TRUST,
    withProcessEnv, withOwnRoot, namespaceCfg, namespaceOauthCfg, corruptTrustFile, namespaceStoreSeams, POSIX_STUB_ONLY,
} from "../test-fixtures.mjs";

test("cmdUnlock: must keep showing pinentry interactively — no --pinentry-mode reaches the gpg it runs", { skip: m.detectLocalBackend(process.platform, process.env) !== "gpg" && "needs gpg to be the backend this machine selects -- the stub on PATH stands in for it" }, async () => {
    const secretsHome = fs.mkdtempSync(path.join(os.tmpdir(), "vc-secrets-unlock-"));
    tmpDirs.push(secretsHome);
    const savedXdg = process.env.XDG_CONFIG_HOME;
    process.env.XDG_CONFIG_HOME = secretsHome;
    const cfg = { secrets: { "ado-pat": { backend: "local", scope: "user", home: "user" } } };
    const keyPath = m.keyToPath(m.keyFor("ado-pat", cfg.secrets["ado-pat"], cfg));
    fs.mkdirSync(path.dirname(keyPath), { recursive: true });
    fs.writeFileSync(keyPath, "ciphertext");
    const argsLog = path.join(secretsHome, "gpg-args.log");
    process.env.VC_SECRETS_UNLOCK_ARGS_LOG = argsLog;   // read only by the stub below, not by production code
    try {
        await withStubOnPath("gpg", "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$VC_SECRETS_UNLOCK_ARGS_LOG\"\nexit 0\n",
            () => m.cmdUnlock(cfg));
    } finally {
        process.env.XDG_CONFIG_HOME = savedXdg;
        delete process.env.VC_SECRETS_UNLOCK_ARGS_LOG;
    }
    const loggedArgs = fs.readFileSync(argsLog, "utf8").trim().split("\n");
    assert.ok(!loggedArgs.includes("--pinentry-mode"),
        "cmdUnlock is the ONLY place pinentry may appear; it must not cancel it");
    assert.deepEqual(loggedArgs, ["--quiet", "--decrypt", "-o", "/dev/null", keyPath]);
});

test("unlock finds the entries of a machine whose only stored material is a sign-in", async () => {
    // The failure this replaces: "no stored local secrets to unlock" on a machine that HAS
    // decryptable entries, leaving the cache unreadable and naming no way forward.
    const cfg = { secrets: {}, oauth: { ado: { scope: "user" } }, projectId: "p", files: {} };
    const targets = m.unlockTargets(cfg, () => true);
    assert.equal(targets.length, 2, "a sign-in is two entries: refresh and access");
    assert.deepEqual(targets.map((t) => t.name).sort(), ["oauth-ado-access", "oauth-ado-refresh"]);
});

test("unlock still finds ordinary local secrets, and prefers the current key over the legacy one", () => {
    const cfg = { secrets: { a: { backend: "local", scope: "user" } }, oauth: {}, projectId: "p", files: {} };
    assert.equal(m.unlockTargets(cfg, (f) => !/mcpw/.test(f)).length, 1);

    // With only one of the two paths present, either branch yields one target — so the line above
    // cannot see the preference its name claims. Present both; the assertion is WHICH one wins.
    const both = m.unlockTargets(cfg, () => true);
    assert.equal(both.length, 1);
    assert.equal(both[0].file, m.keyToPath(m.keyFor("a", cfg.secrets.a, cfg)));
    assert.equal(both[0].name, "a");
});

test("a keyvault secret is not an unlock target, since there is no local file to decrypt", () => {
    const cfg = { secrets: { a: { backend: "keyvault", scope: "user" } }, oauth: {}, projectId: "p", files: {} };
    assert.deepEqual(m.unlockTargets(cfg, () => true), []);
});

test("unlock reports a count, since naming one entry reads as only that one being affected", { skip: m.detectLocalBackend(process.platform, process.env) !== "gpg" && "needs gpg to be the backend this machine selects -- cmdUnlock returns early on any other, and this test injects its own run rather than reaching a stub" }, async () => {
    const cfg = { secrets: { a: { backend: "local", scope: "user", home: "user" }, b: { backend: "local", scope: "user", home: "user" } },
        oauth: {}, projectId: "p", files: {} };
    const err = [];
    await m.cmdUnlock(cfg, { exists: () => true, run: async () => {}, write: (s) => err.push(s) });
    assert.match(err.join(""), /2 entries/);
});

test("cmdUnlock: with no exists injected, a keystore file that cannot be examined is an error", async (t) => {
    // No other unlock test reaches the default the verb runs with on a file it cannot stat. A default
    // of existsSync dropped that entry, so an unlock whose only entry it was reported nothing stored:
    // the wrong diagnosis for an entry that is there and could not be examined.
    // The backend is forced so the test runs on every platform: cmdUnlock returns early on any other.
    const cfg = { secrets: { a: { backend: "local", scope: "user", home: "user" } }, oauth: {}, projectId: "p", files: {} };
    denyFs(t, "statSync", m.keyToPath(m.keyFor("a", cfg.secrets.a, cfg)));
    const saved = process.env.VC_SECRETS_LOCAL_BACKEND;
    process.env.VC_SECRETS_LOCAL_BACKEND = "gpg";
    try {
        await assert.rejects(() => m.cmdUnlock(cfg, { run: async () => {}, write: () => {} }), /could not be examined/);
    } finally {
        if (saved === undefined) {
            delete process.env.VC_SECRETS_LOCAL_BACKEND;
        } else {
            process.env.VC_SECRETS_LOCAL_BACKEND = saved;
        }
    }
});

test("hardenSpawnEnv: win32 turns off the cwd lookup, and the sanitizer lets it through to children", () => {
    const env = {};
    assert.equal(m.hardenSpawnEnv(env, "win32"), env);
    assert.equal(env.NoDefaultCurrentDirectoryInExePath, "1");
    assert.equal(m.sanitizeEnv(env).NoDefaultCurrentDirectoryInExePath, "1");
});

test("hardenSpawnEnv: other platforms are left exactly as they were", () => {
    for (const platform of ["linux", "darwin"]) {
        assert.deepEqual(m.hardenSpawnEnv({ A: "b" }, platform), { A: "b" });
    }
});

test("runCli hardens the spawn environment of this very process before it dispatches anything", () => {
    // The two halves are tested alone -- hardenSpawnEnv's result above, the resolver's cwd rule in its
    // own tests -- and nothing else exercises the call between them: it runs once, from the entry point,
    // against the real process.env, which a test cannot reach without launching a CLI. So the wiring is
    // pinned on the source, comments stripped and the call required in full, because a comment naming it
    // or a call on a copy of the env would each leave the win32 cwd lookup open. The order matters too:
    // hardened after dispatch, the first spawn has already happened.
    const body = stripComments(m.runCli.toString());
    const hardened = body.indexOf("hardenSpawnEnv(process.env, process.platform)");
    const dispatched = body.search(/\bmain\(argv\b/);
    assert.ok(hardened >= 0, "runCli must call hardenSpawnEnv(process.env, process.platform)");
    assert.ok(dispatched > hardened, "and before main(argv) dispatches");
});

test("applyKeystrokes: typing, backspace, control chars, paste with terminator", () => {
    let s = { value: "" };
    s = m.applyKeystrokes(s, "ab");
    s = m.applyKeystrokes(s, "\u007f");           // backspace
    assert.deepEqual(s, { value: "a", done: false, cancelled: false });
    s = m.applyKeystrokes(s, "bc-PASTED\r");      // paste arrives as ONE chunk incl. CR
    assert.deepEqual(s, { value: "abc-PASTED", done: true, cancelled: false });
    assert.equal(m.applyKeystrokes({ value: "x" }, "\u0003").cancelled, true);   // Ctrl-C
    assert.equal(m.applyKeystrokes({ value: "" }, "\u0007").value, "", "control chars ignored");
});

test("emitConfig: the JSON client's body is pasteable AS IS — no comment stripping", () => {
    // .mcp.json and ~/.claude.json are strict JSON. If the body needs a filter before it parses, then
    // pasting the thing this verb printed corrupts the file it was printed for.
    const cfg = { secrets: {}, servers: { github: { env: { GITHUB_TOKEN: "secret:gh" } } } };
    const { body } = m.emitConfig(cfg, "claude-code");
    const parsed = JSON.parse(body);
    assert.equal(parsed.mcpServers.github.command, "node");
    assert.equal(parsed.mcpServers.github.args[0], "${VC_SECRETS}");
    assert.deepEqual(parsed.mcpServers.github.args.slice(1), ["run", "github"]);
});

test("emitConfig: no secret name and no secret value can reach either channel", () => {
    const cfg = { secrets: { gh: { backend: "local" } }, servers: { github: { env: { GITHUB_TOKEN: "secret:gh" } } } };
    const { body, notes } = m.emitConfig(cfg, "claude-code");
    const all = body + notes.join("\n");
    assert.ok(!all.includes("GITHUB_TOKEN"), "no env var name");
    assert.ok(!all.includes("secret:gh"), "no reference");
});

test("emitConfig: the TOML client gets a table per server", () => {
    const { body } = m.emitConfig({ secrets: {}, servers: { github: {} } }, "codex");
    assert.match(body, /^\[mcp_servers\.github\]$/m);
    assert.match(body, /^command = "node"$/m);
    // JSON.stringify emits no space after the comma.
    assert.match(body, /^args = \["[^"]+","run","github"\]$/m);
});

test("emitConfig: a dotted server name is quoted in the TOML table header", () => {
    // LAUNCHABLE_NAME_RE allows dots on purpose. Unquoted, `azure.mcp` becomes the nested table
    // mcp_servers -> azure -> mcp and the client never sees the server, with no error anywhere.
    const { body } = m.emitConfig({ secrets: {}, servers: { "azure.mcp": {} } }, "codex");
    assert.match(body, /^\[mcp_servers\."azure\.mcp"\]$/m);
});

test("emitConfig: a client whose floor is unknown says so rather than saying nothing", () => {
    const { notes } = m.emitConfig({ secrets: {}, servers: { github: {} } }, "cursor");
    assert.ok(notes.some((n) => n.includes("version floor not established")));
});

test("emitConfig: no entry claims to depend on one client being installed, because the shim no longer does", () => {
    // The fork's honest fallback carried a note saying the emitted path "requires Claude Code on this
    // machine". Generalising the shim's resolution made that false, and a false caveat is worse than
    // no caveat: it tells the developer this widening exists for that the entry cannot work for them,
    // and they would believe it — the sentence reads like a limitation somebody measured.
    for (const name of clients.clientNames()) {
        const { notes } = m.emitConfig({ secrets: {}, servers: { github: {} } }, name);
        assert.ok(!notes.some((n) => /requires Claude Code/.test(n)), `${name}: no false dependency claim`);
    }
});

test("emitConfig: the verify line names a real path, never a client-config placeholder", () => {
    // launcherRef is a token the CLIENT expands inside its own config file. Spliced into a shell line
    // it is not a path: measured, `bash -c 'echo node "${env:VC_SECRETS}" doctor'` prints `node  doctor`
    // — bash reads it as substring expansion of an unset $env and yields the empty string. So the
    // instruction becomes `node "" doctor`, silently, on the client whose floor is also unknown.
    for (const name of clients.clientNames()) {
        const verify = m.emitConfig({ secrets: {}, servers: { github: {} } }, name)
            .notes.find((n) => n.startsWith("then verify with:"));
        assert.ok(verify, `${name}: a verify line exists`);
        assert.doesNotMatch(verify, /\$\{/, `${name}: no unexpanded placeholder in a shell instruction`);
        assert.match(verify, /vc-secrets-shim\.mjs|vc-secrets\.mjs/, `${name}: it names the launcher`);
    }
});

test("a declaration path carrying ESC reaches neither doctor's WARN lines nor the failure line raw", () => {
    // Loading warnings and errors embed the declaration file's path, a directory name somebody chose; an
    // ESC in it is a terminal command wherever it is printed.
    const spoofed = "/tmp/repo\u001b[2K\rcommand: true/.claude/vc-secrets.json";
    const cfg = { ...m.loadConfig(scopedPaths({ user: { servers: {} } })), warnings: [`${spoofed}: unknown key "x" ignored`] };
    const report = crossingReport(cfg);
    const warn = report.find((l) => l.startsWith("WARN"));
    assert.ok(warn, report.join("\n"));
    assert.doesNotMatch(warn, /[\u0000-\u001f\u007f-\u009f]/, "no control byte in the WARN line");
    assert.ok(warn.includes("/tmp/repo?[2K?command: true/.claude/vc-secrets.json: unknown key"), warn);

    // The failure line stays ONE physical line -- the probe classifies a refusal by the last stderr line --
    // with a real line ending folded to a space, and every other control byte flattened.
    const line = m.failureLine(new m.VcSecretsError(`${spoofed}: not valid JSON\nsecond line\r\n   third`));
    assert.equal(line, "vc-secrets: /tmp/repo?[2K?command: true/.claude/vc-secrets.json: not valid JSON second line third\n");
    assert.equal(line.split("\n").length, 2, "one line and its terminator");
    assert.equal(m.failureLine("plain string"), "vc-secrets: plain string\n", "a thrown non-error is still one line");
    // U+2028 and U+2029 are line ends to the probe's line match, and forTerminal does not flatten them.
    const lineSep = String.fromCodePoint(0x2028);
    const paraSep = String.fromCodePoint(0x2029);
    assert.equal(m.failureLine(new Error(`/repo${lineSep}x: not valid JSON${paraSep}tail`)),
        "vc-secrets: /repo x: not valid JSON tail\n", "folded like a newline, so the probe still reads one launcher line");
});

test("set, login and logout: the in-process refusal is the same rule, for X's namespace claimed by Y", async () => {
    const x = namespaceOauthCfg();
    const y = namespaceOauthCfg();
    assert.equal(x.projectId, y.projectId);
    assert.notEqual(x.projectRoot, y.projectRoot);
    const seams = namespaceStoreSeams();
    const refused = (e) => {
        assert.ok(e instanceof m.VcSecretsError);
        assert.match(e.message, /is stored in namespace "proj-x", which this repository declares, and this checkout is not trusted/);

        return true;
    };
    const state = trustedStateFor(x);
    await assert.rejects(() => m.cmdSet("pat", namespaceCfg({ projectId: "proj-x" }), { trustState: state }), refused);
    await assert.rejects(() => m.cmdLogin("ado", y, { ...seams.login, trustState: state }), refused);
    await assert.rejects(() => m.cmdLogout("ado", y, { ...seams.logout, trustState: state }), refused);
    assert.deepEqual(seams.calls, [], "X's sign-in was neither replaced nor removed");
    // The control, so the refusals above are not the fixture failing for another reason.
    await m.cmdLogout("ado", x, { ...seams.logout, trustState: state });
    assert.equal(seams.calls.filter((call) => call.startsWith("remove ")).length, 2);
});

async function unlockRun(cfg, { trustState = null, extraEnv = {} } = {}) {
    const checked = [];
    const decrypted = [];
    const out = [];
    await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "gpg", GPG_TTY: "/dev/null", ...extraEnv }, () => m.cmdUnlock(cfg, {
        exists: (file) => { checked.push(file); return true; },
        run: async (spec) => { decrypted.push(spec.args.at(-1)); },
        write: (text) => out.push(text),
        ...(trustState === null ? {} : { trustState }),
    }));

    return { checked, decrypted, out: out.join("") };
}

function unlockCfg() {
    return m.loadConfig(withOwnRoot(scopedPaths({
        user: { secrets: { mine: { backend: "local" } } },
        project: { projectId: "proj-x", secrets: { pat: { backend: "local" } }, oauth: { ado: OAUTH_DECL } },
    })));
}

const keyFilesIn = (cfg, files) => files.filter((file) => file.includes(`${m.KEY_PREFIX}-proj-x-`) || file.includes("proj-x"));

test("unlock: a repository's namespace is neither checked nor decrypted in a checkout that is not trusted for it, and says so",
    async () => {
        const cfg = unlockCfg();
        const result = await unlockRun(cfg, { trustState: NO_TRUST });
        assert.deepEqual(keyFilesIn(cfg, result.checked), [], `no existence check in the claimed namespace:\n${result.checked.join("\n")}`);
        assert.deepEqual(keyFilesIn(cfg, result.decrypted), []);
        assert.ok(result.checked.some((file) => file.includes("mine")), "the person's own entry is still checked");
        assert.equal(result.decrypted.length, 1);
        assert.ok(result.out.includes('SKIP secret "pat" not checked -- this checkout is not trusted for namespace "proj-x"\n'), result.out);
        assert.ok(result.out.includes('SKIP oauth "ado" not checked -- this checkout is not trusted for namespace "proj-x"\n'), result.out);
        assert.match(result.out, /gpg agent warmed \(1 entry\)/);
    });

test("unlock: once the checkout is trusted for the namespace, the repository's entries are checked and decrypted as before", async () => {
    const cfg = unlockCfg();
    const result = await unlockRun(cfg, { trustState: trustedStateFor(cfg) });
    assert.doesNotMatch(result.out, /SKIP/);
    assert.equal(keyFilesIn(cfg, result.checked).length > 0, true);
    assert.equal(result.decrypted.length, 4, "mine, pat, and the sign-in's refresh and access");
    assert.match(result.out, /gpg agent warmed \(4 entries\)/);

    // A recorded root with another project's id is not trusted for THIS one.
    const claimed = trustedStateFor(cfg);
    claimed.repositories[cfg.projectRoot].projectId = "proj-y";
    const changed = await unlockRun(cfg, { trustState: claimed });
    assert.deepEqual(keyFilesIn(cfg, changed.checked), []);
    assert.match(changed.out, /SKIP secret "pat" not checked/);
});

test("unlock: an unreadable trust file counts as not trusted, is named once, and the repository's entries are not touched", async () => {
    const cfg = unlockCfg();
    const env = launcherEnv();
    const file = corruptTrustFile(env);
    const result = await unlockRun(cfg, { extraEnv: { HOME: env.HOME, USERPROFILE: env.USERPROFILE, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME } });
    assert.equal(result.out.split(file).length - 1, 1, `the file is named once:\n${result.out}`);
    assert.deepEqual(keyFilesIn(cfg, result.checked), []);
    assert.match(result.out, /SKIP secret "pat" not checked/);
});

test("unlock: a config with nothing in a repository's namespace never reads the trust file, whatever it holds", async () => {
    const env = launcherEnv();
    corruptTrustFile(env);
    const seam = { HOME: env.HOME, USERPROFILE: env.USERPROFILE, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME };
    const userOnly = m.loadConfig(scopedPaths({ user: { secrets: { mine: { backend: "local" } }, oauth: { ado: OAUTH_DECL } } }));
    const quiet = m.loadConfig(withOwnRoot(scopedPaths({
        user: { secrets: { mine: { backend: "local" } } }, project: { projectId: "proj-x", secrets: { kv: KV_PAT } } })));
    for (const [what, cfg] of [["a user-only config", userOnly], ["a repository that declares nothing in its namespace", quiet]]) {
        const result = await unlockRun(cfg, { extraEnv: seam });
        assert.doesNotMatch(result.out, /trust|SKIP/i, `${what}: ${result.out}`);
        assert.ok(result.decrypted.length >= 1, what);
    }
});

// `set` on the Keychain, with the value read by this process and written through the seams cmdSet takes.
// The real `security` must stay unreachable: a correct cmdSet never spawns it, because `run` is injected,
// and the stub standing first on PATH is what turns a regression into a failure here instead of a write to
// the machine's Keychain or a prompt on its terminal.
function withKeychainOnly(fn) {
    return withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "keychain", USER: "u" },
        () => withStubOnPath("security", "#!/bin/sh\nexit 97\n", fn));
}

function setSeams(value) {
    const seen = { asked: [], specs: [], commands: [] };
    const prompt = async (question) => {
        seen.asked.push(question);

        return value;
    };
    const run = async (spec, { stdinValue } = {}) => {
        seen.specs.push(spec);
        seen.commands.push(spec.stdinCommand ? spec.stdinCommand(stdinValue) : null);
    };

    return { seen, seams: { prompt, run } };
}

function userSecretCfg() {
    return m.loadConfig(scopedPaths({ user: { secrets: { tok: { backend: "local" } } } }));
}

test("set on the keychain: a 190-character value is stored whole, through security -i on stdin and never argv", POSIX_STUB_ONLY, async (t) => {
    // The Keychain's own prompt silently cuts what is typed at 128 characters, and `set` said "stored" for
    // a truncated token that the service then refused. The value is read here and written the way migrate
    // and the doctor's probe write: the whole command on stdin.
    t.mock.method(process.stderr, "write", () => true);
    const value = "0123456789".repeat(19);
    assert.equal(value.length, 190);
    const cfg = userSecretCfg();
    const { seen, seams } = setSeams(value);
    await withKeychainOnly(() => m.cmdSet("tok", cfg, seams));

    assert.deepEqual(seen.asked, ['value for "tok" (hidden): ']);
    assert.equal(seen.specs.length, 1);
    const [spec] = seen.specs;
    assert.ok(!spec.interactive, "no spec that inherits the terminal and prompts there is run");
    assert.equal(spec.cmd, "security");
    assert.deepEqual(spec.args, ["-i"]);
    assert.ok(spec.args.every((arg) => !arg.includes("0123456789")), "no part of the value is in argv");
    assert.equal(seen.commands[0],
        `add-generic-password -U -a "u" -s "${m.keyFor("tok", cfg.secrets.tok, cfg)}" -w "${value}"\n`);
});

test("set on the keychain: an empty value is refused and nothing is spawned", POSIX_STUB_ONLY, async () => {
    const cfg = userSecretCfg();
    const { seen, seams } = setSeams("");
    await withKeychainOnly(() => assert.rejects(() => m.cmdSet("tok", cfg, seams), /empty value -- nothing stored/));
    assert.deepEqual(seen.specs, []);
});

test("set on the keychain: a value over the command-line limit is refused with the size error and nothing is written", POSIX_STUB_ONLY, async () => {
    const cfg = userSecretCfg();
    const { seen, seams } = setSeams("x".repeat(m.SECURITY_LINE_LIMIT));
    await withKeychainOnly(() => assert.rejects(() => m.cmdSet("tok", cfg, seams), (e) => {
        assert.ok(e instanceof m.VcSecretsError);
        assert.match(e.message, /^value too large for the keychain: entry "vc-secrets:user:tok" needs \d+ bytes on one command line; limit 4095$/);

        return true;
    }));
    assert.deepEqual(seen.specs, [], "refused before anything was spawned, so no security -i waits on a stdin that never comes");
});

test("set on the keychain: a value with a line ending is refused, not handed to security in argv", POSIX_STUB_ONLY, async () => {
    // The prompt cannot produce one -- Enter ends it -- but the builder has an argv fallback for exactly such a
    // value, and `set` must not reach it: argv is readable by every process on the machine while the write runs.
    const cfg = userSecretCfg();
    const { seen, seams } = setSeams("line1\nline2");
    await withKeychainOnly(() => assert.rejects(() => m.cmdSet("tok", cfg, seams), /line ending/));
    assert.deepEqual(seen.specs, []);
});

test("set: a repository's secret is asked for and written only in a checkout trusted for its namespace", POSIX_STUB_ONLY, async (t) => {
    // The child-process controls for the trust gate cannot reach the write any more: a spawned `set` has no
    // terminal to read the value from. This is the in-process control -- the same gate, with the seams.
    t.mock.method(process.stderr, "write", () => true);
    const cfg = namespaceCfg({ projectId: "proj-x" });
    const refused = setSeams("a-value");
    await withKeychainOnly(() => assert.rejects(() => m.cmdSet("pat", cfg, { ...refused.seams, trustState: NO_TRUST }), /this checkout is not trusted/));
    assert.deepEqual(refused.seen.asked, [], "no value is asked for a namespace this checkout has not earned");
    assert.deepEqual(refused.seen.specs, []);

    const trusted = setSeams("a-value");
    await withKeychainOnly(() => m.cmdSet("pat", cfg, { ...trusted.seams, trustState: trustedStateFor(cfg) }));
    assert.equal(trusted.seen.specs.length, 1);
    assert.match(trusted.seen.commands[0], /-s "vc-secrets:proj-x:pat" -w "a-value"\n$/);
});

// --- has: the presence question never carries the value ---------------------------------------------
test("has: the keychain and Credential Manager queries ask for presence and can print no value", () => {
    const key = "vc-secrets:proj-x:pat";
    const keychain = m.buildLocalPresence("keychain", key, { USER: "u" });
    assert.equal(keychain.cmd, "security");
    assert.deepEqual(keychain.args, ["find-generic-password", "-a", "u", "-s", key]);
    assert.ok(!keychain.args.includes("-w") && !keychain.args.includes("-g"), "-w and -g are the flags that print the password");
    assert.equal(keychain.captureStdout, true, "the attributes it prints must not reach the JSON line");

    const wcm = m.buildLocalPresence("wcm", key, {});
    assert.equal(wcm.extraEnv.VC_SECRETS_NAME, key);
    assert.doesNotMatch(m.PS_CRED_EXISTS, /\[Console\]::Out|Write-Output|Write-Host|CredentialBlob/,
        "the script writes nothing to stdout and never touches the blob");
    assert.match(m.PS_CRED_EXISTS, /CredFree\(\$ptr\)/);
    assert.match(m.PS_CRED_EXISTS, /if\(\$e -eq 1168\)\{ exit 3 \}/);

    assert.throws(() => m.buildLocalPresence("gpg", key, {}), /a gpg entry is a file/);
    assert.throws(() => m.buildLocalPresence("keychain", "not a key", { USER: "u" }));
});

test("has: only the backend's own 'not found' is absence; any other failure of the store is 'unknown'", async () => {
    const failing = (toolExitCode) => async () => {
        throw Object.assign(new m.VcSecretsError(`tool exited ${toolExitCode}`), { toolExitCode });
    };
    const key = "vc-secrets:user:tok";
    assert.equal(await m.entryPresent("keychain", key, { env: { USER: "u" }, run: async () => "" }), true);
    assert.equal(await m.entryPresent("keychain", key, { env: { USER: "u" }, run: failing(44) }), false);
    assert.equal(await m.entryPresent("wcm", key, { env: {}, run: failing(3) }), false);
    await assert.rejects(() => m.entryPresent("keychain", key, { env: { USER: "u" }, run: failing(51) }), /exited 51/);
    await assert.rejects(() => m.entryPresent("wcm", key, { env: {}, run: failing(1) }), /exited 1/);

    const cfg = userSecretCfg();
    for (const [run, present, exitCode, reason] of [[failing(51), "unknown", 2, "store"], [failing(44), false, 1], [async () => "", true, 0]]) {
        const err = [];
        const outcome = await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "keychain", USER: "u" },
            () => m.cmdHas("tok", cfg, { run, write: (s) => err.push(s) }));
        assert.deepEqual(outcome, { result: { name: "tok", scope: "user", present, ...(reason ? { reason } : {}) }, exitCode });
        assert.equal(err.length, present === "unknown" ? 1 : 0, err.join(""));
    }
});

test("has: in an untrusted checkout the repository's secret is 'unknown' before the store is asked", async () => {
    const cfg = namespaceCfg({ projectId: "proj-x" });
    const asked = [];
    const run = async (spec) => { asked.push(spec); };
    const err = [];
    const refused = await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "keychain", USER: "u" },
        () => m.cmdHas("pat", cfg, { trustState: NO_TRUST, run, write: (s) => err.push(s) }));
    assert.deepEqual(refused, { result: { name: "pat", scope: "project", present: "unknown", reason: "untrusted" }, exitCode: 2 });
    assert.deepEqual(asked, [], "no keystore call for a namespace this checkout has not earned");
    assert.match(err.join(""), /this checkout is not trusted -- /);

    const trusted = await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "keychain", USER: "u" },
        () => m.cmdHas("pat", cfg, { trustState: trustedStateFor(cfg), run, write: () => {} }));
    assert.equal(trusted.exitCode, 0);
    assert.equal(asked.length, 1);
    assert.ok(asked[0].args.includes("vc-secrets:proj-x:pat"));
});

test("has: on gpg an entry file that cannot be examined is 'unknown', never 'absent'", async (t) => {
    const cfg = userSecretCfg();
    const env = launcherEnv();
    await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "gpg", HOME: env.HOME, USERPROFILE: env.USERPROFILE, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME }, async () => {
        denyFs(t, "statSync", m.keyToPath("vc-secrets:user:tok", process.env));
        const err = [];
        const outcome = await m.cmdHas("tok", cfg, { write: (s) => err.push(s) });
        assert.deepEqual(outcome, { result: { name: "tok", scope: "user", present: "unknown", reason: "store" }, exitCode: 2 });
        assert.match(err.join(""), /could not be examined \(EACCES\)/);
    });
});

test("has: a misconfigured backend is a refusal with exit 2 and no JSON line, not an 'unknown' answer", async (t) => {
    const cfg = userSecretCfg();
    const out = [];
    const real = fs.writeSync;
    t.mock.method(fs, "writeSync", (fd, ...rest) => (fd === 1 ? out.push(rest[0]) : real(fd, ...rest)));
    await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "bogus" }, async () => {
        await assert.rejects(() => m.cmdHas("tok", cfg, { run: async () => "", write: () => {} }), /VC_SECRETS_LOCAL_BACKEND="bogus"/);
        await assert.rejects(() => m.mainHas("tok", { cfg, run: async () => "", write: () => {} }),
            (e) => e instanceof m.VcSecretsError && e.exitCode === 2);
    });
    assert.deepEqual(out, [], "nothing on stdout");
});

test("has: a stdout that cannot be written exits 2, never 1 -- 1 is the answer 'not stored'", async (t) => {
    const cfg = userSecretCfg();
    const real = fs.writeSync;
    t.mock.method(fs, "writeSync", (fd, ...rest) => {
        if (fd === 1) {
            throw Object.assign(new Error("EPIPE: broken pipe, write"), { code: "EPIPE" });
        }

        return real(fd, ...rest);
    });
    await withProcessEnv({ VC_SECRETS_LOCAL_BACKEND: "keychain", USER: "u" }, () => assert.rejects(
        () => m.mainHas("tok", { cfg, run: async () => "", write: () => {} }),
        (e) => e instanceof m.VcSecretsError && e.exitCode === 2 && /EPIPE/.test(e.message)));
});
