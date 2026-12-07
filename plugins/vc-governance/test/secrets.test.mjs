// G21 secret check (spec §15 "Secret-check tests"). Every sample below is ASSEMBLED FROM FRAGMENTS at run
// time: no line of this file matches a catalogue pattern, and the last test proves it for the whole plugin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  loadPatterns, scanText, scanFields, scanDiff, scanCommit, describeHits, secretKinds, GIT_ARGS,
} from "../hooks/lib/secrets.mjs";
import { COMMIT_SCAN_MAX_BYTES, COMMIT_SCAN_MAX_MS } from "../hooks/lib/budgets.mjs";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(PLUGIN, "..", "..");
const j = (...parts) => parts.join("");
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");

/**
 * Per catalogue id: `secret` is the value a hit must never echo, `pos` the text it sits in, `neg` a look-alike
 * that must not be flagged at all. A catalogue entry without a row here fails the coverage test.
 */
const SAMPLES = {
  "github-token-classic": () => { const s = j("gh", "p_") + "A1b2C3d4".repeat(4); return { secret: s, pos: `export GH=${s} now`, neg: j("gh", "p_") + "short1" }; },
  "github-token-fine-grained": () => { const s = j("github", "_pat_") + "11AB".repeat(6) + "_" + "x9".repeat(10); return { secret: s, pos: `rotate ${s}`, neg: j("github", "_pat_") + "abc" }; },
  "gitlab-token": () => { const s = j("gl", "pat-") + "Ab1-".repeat(6); return { secret: s, pos: `token: ${s}`, neg: j("gl", "pat-") + "short" }; },
  "slack-token": () => { const s = j("xo", "xb-") + "1234-5678-abcd"; return { secret: s, pos: `slack ${s}`, neg: j("xo", "xb-") + "12" }; },
  "slack-webhook-url": () => { const s = "Xy1".repeat(8); return { secret: s, pos: j("https://hooks.", "slack.com/services/") + "T0000/B0000/" + s, neg: `see ${j("https://hooks.", "slack.com/services/")} for setup` }; },
  "stripe-secret-key": () => { const s = j("sk", "_live_") + "4eC39HqLyjWDarjt"; return { secret: s, pos: `key=${s}`, neg: j("ma", "sk_test_") + "abcdefghijk" }; },
  "stripe-webhook-secret": () => { const s = j("wh", "sec_") + "abcd1234efgh5678"; return { secret: s, pos: `secret ${s}`, neg: j("wh", "sec_") + "abc" }; },
  "npm-token": () => { const s = j("np", "m_") + "a1B2c3D4e5".repeat(3) + "f6G7h8"; return { secret: s, pos: `//registry/:_authToken ${s}`, neg: j("np", "m_") + "a1B2c3D4e5".repeat(3) + "f6G7h" }; },
  "aws-access-key-id": () => { const s = j("AK", "IA") + "ABCDEFGH23456789"; return { secret: s, pos: `aws ${s}`, neg: j("AK", "IA") + "abcdefgh23456789" }; },
  "google-api-key": () => { const s = j("AI", "za") + "Sy" + "A1b2C3d4E5".repeat(3) + "f6G"; return { secret: s, pos: `key ${s}`, neg: j("AI", "za") + "short" }; },
  "postman-api-key": () => { const s = j("PM", "AK-") + "0123456789abcdef-0123"; return { secret: s, pos: `postman ${s}`, neg: j("PM", "AK-") + "123" }; },
  "atlassian-api-token": () => { const s = j("ATA", "TT3") + "xFfGF0" + "Ab1_".repeat(10); return { secret: s, pos: `jira ${s}`, neg: j("ATA", "TT3") + "short" }; },
  jwt: () => {
    const s = [j("ey", "J") + "hbGciOiJIUzI1NiJ9", j("ey", "J") + "zdWIiOiIxMjM0In0", "abcDEF123_-xyz"].join(".");
    return { secret: s, pos: `cookie ${s}`, neg: j("ey", "J") + "0aGVtZSI6ImRhcmsifQ" }; // base64 of a JSON object, no dots
  },
  "private-key-block": () => { const s = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"; return { secret: s, pos: [j("-----BEGIN ", "RSA PRIVATE", " KEY-----"), s].join("\n"), neg: j("-----BEGIN ", "PUBLIC", " KEY-----") }; },
  "azure-devops-pat": () => { const s = "abcdefghijklmnopqrstuvwxyz234567".repeat(2).slice(0, 52); return { secret: s, pos: `pat ${s}`, neg: `pat ${s.slice(0, 51)}` }; },
  "azure-ad-client-secret": () => { const s = j("abc", "8", "Q", "~") + "Ab1.-_~x".repeat(4); return { secret: s, pos: `client ${s}`, neg: j("abc8", "Q", "~") + "short" }; },
  "azure-storage-account-key": () => { const s = "Ab1+".repeat(21) + "=="; return { secret: s, pos: j("DefaultEndpointsProtocol=https;AccountName=acct;", "Account", "Key=") + s, neg: j("Account", "Key=") + "{{STORAGE_KEY}}" }; },
  "azure-shared-access-key": () => { const s = "Ab1/".repeat(11) + "="; return { secret: s, pos: j("Endpoint=sb://ns.example.com/;", "SharedAccess", "Key=") + s, neg: j("SharedAccess", "Key=") + "<key>" }; },
  "azure-sas-signature": () => { const s = "AbC1%2B".repeat(5) + "%3D"; return { secret: s, pos: j("https://acct.example.com/c/b?sv=2022-11-02&", "si", "g=") + s, neg: j("const ", "si", "g=") + "computeSignature(x)" }; },
  "connection-string-url-password": () => {
    const s = "S3cr3tValue";
    return { secret: s, pos: j("postgres", "://app:", s, "@db.example.com:5432/x"), neg: j("postgres", "://app:", "$", "{PGPASS}", "@db.example.com/x ", "redis", "://user:", "password", "@cache.example.com") };
  },
  "connection-string-password": () => {
    const s = "S3cr3t!x";
    const head = "Server=db.example.com;Database=shop;User ID=app;";
    return { secret: s, pos: j(head, "Pass", "word=", s, ";"), neg: j(head, "Pass", "word=", "{{DB_PASSWORD}};") };
  },
  "bearer-token": () => { const s = "abcDEF123456ghiJKL789012"; return { secret: s, pos: j("Authorization: Bear", "er ", s), neg: "Bearer token authentication is required" }; },
  "basic-auth-credential": () => { const s = b64(j("svc-agent", ":", "Xy7pQ2rT9w")); return { secret: s, pos: j("Authorization: Bas", "ic ", s), neg: "Basic authentication is required" }; },
  "authorization-header-credential": () => { const s = "abc123DEF456ghi789JKL0"; return { secret: s, pos: j("Authorization", ": ", s), neg: j("Authorization", ": ", "<token>") }; },
  "aspnet-auth-cookie": () => { const s = "CfDJ8" + "Ab1_-".repeat(6); return { secret: s, pos: j(".AspNetCore.", "Identity.Application=", s), neg: j(".AspNetCore.", "Culture=", "c%3Den") }; },
};

const noValue = (hits, secret) => {
  const text = JSON.stringify(hits) + describeHits(hits);
  assert.ok(!text.includes(secret), "a hit or its message carries the secret value");
};

test("every catalogue pattern has a positive and a negative sample", () => {
  const ids = loadPatterns().map((p) => p.id);
  assert.deepEqual(ids.filter((id) => !SAMPLES[id]), [], "catalogue ids without samples");
  assert.deepEqual(Object.keys(SAMPLES).filter((id) => !ids.includes(id)), [], "samples for ids the catalogue lacks");
});

for (const [id, build] of Object.entries(SAMPLES)) {
  test(`${id}: positive sample is flagged with its kind and line, never its value`, () => {
    const { secret, pos } = build();
    const hits = scanText(`first line\n${pos}`, { location: "body" });
    const mine = hits.filter((h) => h.id === id);
    assert.equal(mine.length, 1, `${id} not flagged`);
    assert.equal(mine[0].location, "body:2");
    assert.equal(mine[0].kind, loadPatterns().find((p) => p.id === id).kind);
    assert.deepEqual(Object.keys(mine[0]).sort(), ["id", "kind", "location"]);
    noValue(hits, secret);
  });
  test(`${id}: negative sample is not flagged`, () => {
    const { neg } = build();
    assert.deepEqual(scanText(neg), []);
  });
}

test("near misses: a `~` in prose or a path is not an Entra secret; a short auth cookie is not flagged", () => {
  const body = "Ab1.-_~x".repeat(4); // 32 characters of the secret's own class
  const nearMisses = [
    "see ~/projects and the Q~ marker in the notes",              // a `~` in prose and in a home path
    j("C:/build/abc8", "Q", "~/", body),                          // the `/` of a path breaks the run
    j("abc8", "Q", "~", body.slice(0, 30)),                        // 30 after the marker: below the 31 floor
    j("abc8", "Q", "~", body, "Ab1.-_~"),                          // 39 after the marker: over the 34 ceiling
    j("abcd8", "Q", "~", body),                                    // four characters before the digit, not three
    j(".AspNetCore.", "Identity.Application=", "CfDJ8", "Ab1_-".repeat(2), "Ab1_"), // 19-character value
  ];
  for (const s of nearMisses) assert.deepEqual(scanText(s), [], "a near miss was flagged");
});

test("catalogue flags never carry g or y, and the patterns compile once", () => {
  const a = loadPatterns();
  assert.equal(loadPatterns(), a);
  for (const p of a) assert.ok(!p.re.global && !p.re.sticky, p.id);
});

test("scanFields locates a hit by field path and skips keys", () => {
  const { secret, pos } = SAMPLES["github-token-classic"]();
  const hits = scanFields({ title: "fix", body: `line\n${pos}`, labels: ["a"], [secret]: "key is not text" }, { location: "mcp" });
  assert.deepEqual(hits, [{ id: "github-token-classic", kind: "GitHub token", location: "mcp.body:2" }]);
  assert.deepEqual(secretKinds(hits), ["GitHub token"]);
});

test("a very long line is still scanned to its end", () => {
  const { secret, pos } = SAMPLES["aws-access-key-id"]();
  const hits = scanText("x ".repeat(60_000) + pos);
  assert.equal(hits.length, 1);
  noValue(hits, secret);
});

// ── diffs ──────────────────────────────────────────────────────────────────────────────────────────────────
const tok = () => SAMPLES["github-token-classic"]();

test("scanDiff reads only added lines and reports the new-file line number", () => {
  const { secret, pos } = tok();
  const diff = [
    "diff --git a/src/a.mjs b/src/a.mjs",
    "index 111..222 100644",
    "--- a/src/a.mjs",
    "+++ b/src/a.mjs",
    "@@ -3,2 +10,3 @@ ctx",
    `-old ${pos}`,
    ` context ${pos}`,
    "+clean added",
    `+added ${pos}`,
    `-gone ${pos}`,
  ].join("\n");
  const hits = scanDiff(diff);
  assert.deepEqual(hits, [{ id: "github-token-classic", kind: "GitHub token", location: "src/a.mjs:12" }]);
  noValue(hits, secret);
});

test("scanDiff: headers are not content, a `++` added line is", () => {
  const { pos } = tok();
  const name = pos.replace(/\s+/g, "_");
  const header = [`diff --git a/${name} b/${name}`, "new file mode 100644", "--- /dev/null", `+++ b/${name}`, "@@ -0,0 +1 @@", "+nothing here"].join("\n");
  assert.deepEqual(scanDiff(header), []);
  const plusplus = ["diff --git a/x.md b/x.md", "--- a/x.md", "+++ b/x.md", "@@ -1,0 +1,1 @@", `+++ ${pos}`].join("\n");
  assert.deepEqual(scanDiff(plusplus).map((h) => h.location), ["x.md:1"]);
});

test("scanDiff skips binary files and resumes at the next file", () => {
  const { pos } = tok();
  const diff = [
    "diff --git a/img.png b/img.png",
    "Binary files a/img.png and b/img.png differ",
    `+${pos}`,
    "diff --git a/blob.bin b/blob.bin",
    "GIT binary patch",
    "literal 12",
    `+${pos}`,
    "diff --git a/c.txt b/c.txt",
    "--- a/c.txt",
    "+++ b/c.txt",
    "@@ -1 +1 @@",
    "-a",
    `+${pos}`,
  ].join("\n");
  assert.deepEqual(scanDiff(diff).map((h) => h.location), ["c.txt:1"]);
});

test("scanDiff: -U0 hunks with omitted counts", () => {
  const { pos } = tok();
  const diff = ["diff --git a/k b/k", "--- a/k", "+++ b/k", "@@ -4 +4 @@", "-x", `+${pos}`, "@@ -9,0 +10,2 @@", "+y", `+${pos}`].join("\n");
  assert.deepEqual(scanDiff(diff).map((h) => h.location), ["k:4", "k:11"]);
});

// ── commits ────────────────────────────────────────────────────────────────────────────────────────────────
const diffOf = (file, line) => ["diff --git a/" + file + " b/" + file, "--- a/" + file, "+++ b/" + file, "@@ -0,0 +1 @@", "+" + line].join("\n");

test("scanCommit staged: the cached diff, read-only args, budgets from budgets.mjs", async () => {
  const { secret, pos } = tok();
  const calls = [];
  const git = (args, opts) => { calls.push({ args, opts }); return diffOf("a.txt", pos); };
  const res = await scanCommit({ git, repoDir: "/repo" });
  assert.equal(res.tooLarge, false);
  assert.deepEqual(res.hits.map((h) => h.location), ["a.txt:1"]);
  assert.deepEqual(calls.map((c) => c.args), [GIT_ARGS.staged]);
  assert.deepEqual(GIT_ARGS.staged.slice(0, 3), ["diff", "--cached", "--no-color"]);
  assert.ok(GIT_ARGS.staged.includes("-U0"));
  assert.equal(calls[0].opts.cwd, "/repo");
  assert.equal(calls[0].opts.maxBytes, COMMIT_SCAN_MAX_BYTES);
  assert.ok(calls[0].opts.timeoutMs <= COMMIT_SCAN_MAX_MS && calls[0].opts.timeoutMs > 0);
  noValue(res.hits, secret);
});

test("scanCommit paths: diff HEAD -- paths, untracked read whole, binary untracked skipped", async () => {
  const { secret, pos } = tok();
  const calls = [];
  const git = (args) => {
    calls.push(args);
    if (args[0] === "ls-files") return "new.txt\u0000bin.dat\u0000";
    return { stdout: Buffer.from(diffOf("tracked.mjs", `const t = "${pos}";`)) };
  };
  const files = { "new.txt": Buffer.from(`one\ntwo ${pos}\n`), "bin.dat": Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(pos)]) };
  const readFile = (abs) => files[relative("/repo", abs)];
  const res = await scanCommit({ git, repoDir: "/repo", mode: "paths", paths: ["tracked.mjs", "new.txt", "bin.dat"], readFile });
  assert.deepEqual(res.hits.map((h) => h.location).sort(), ["new.txt:2", "tracked.mjs:1"]);
  assert.deepEqual(calls[0], [...GIT_ARGS.head, "--", "tracked.mjs", "new.txt", "bin.dat"]);
  assert.deepEqual(calls[1], [...GIT_ARGS.untracked, "--", "tracked.mjs", "new.txt", "bin.dat"]);
  noValue(res.hits, secret);
});

test("scanCommit all: no paths, every untracked file; staged+paths adds the cached diff", async () => {
  const { pos } = tok();
  const seen = [];
  const git = (args) => { seen.push(args.join(" ")); return args[0] === "ls-files" ? "" : diffOf(args.includes("--cached") ? "s.txt" : "w.txt", pos); };
  const all = await scanCommit({ git, repoDir: "/r", mode: "all", readFile: () => Buffer.alloc(0) });
  assert.deepEqual(all.hits.map((h) => h.location), ["w.txt:1"]);
  assert.deepEqual(seen, [GIT_ARGS.head.join(" "), GIT_ARGS.untracked.join(" ")]);
  const both = await scanCommit({ git, repoDir: "/r", mode: "staged+paths", paths: ["w.txt"], readFile: () => Buffer.alloc(0) });
  assert.deepEqual(both.hits.map((h) => h.location).sort(), ["s.txt:1", "w.txt:1"]);
});

test("scanCommit without a HEAD reads the index and the work tree", async () => {
  const { pos } = tok();
  const seen = [];
  const git = (args) => {
    seen.push(args.join(" "));
    if (args.includes("HEAD")) throw Object.assign(new Error("fatal: bad revision"), { code: 128 });
    return args[0] === "ls-files" ? "" : diffOf("first.txt", pos);
  };
  const res = await scanCommit({ git, repoDir: "/r", mode: "paths", paths: ["first.txt"], readFile: () => Buffer.alloc(0) });
  assert.equal(res.tooLarge, false);
  assert.deepEqual(res.hits.map((h) => h.location), ["first.txt:1"]);
  assert.ok(seen.some((s) => s.startsWith(GIT_ARGS.staged.join(" "))) && seen.some((s) => s.startsWith(GIT_ARGS.worktree.join(" "))));
});

test("scanCommit tooLarge: over the byte budget, over the time budget, a killed git, a big untracked file", async () => {
  const big = await scanCommit({ git: () => "+".repeat(200), repoDir: "/r", budgets: { maxBytes: 100 } });
  assert.deepEqual(big, { hits: [], tooLarge: true });

  let clock = 0;
  const slow = await scanCommit({ git: () => { clock += 4_000; return ""; }, repoDir: "/r", now: () => clock });
  assert.equal(slow.tooLarge, true, "a read longer than the time budget");

  const killed = await scanCommit({ git: () => { throw Object.assign(new Error("timeout"), { code: "ETIMEDOUT" }); }, repoDir: "/r" });
  assert.equal(killed.tooLarge, true);
  const flagged = await scanCommit({ git: () => ({ stdout: "", tooLarge: true }), repoDir: "/r" });
  assert.equal(flagged.tooLarge, true);

  const huge = await scanCommit({
    git: (args) => (args[0] === "ls-files" ? "huge.log\u0000" : ""),
    repoDir: "/r", mode: "all", budgets: { maxBytes: 50 }, readFile: () => Buffer.alloc(80, 0x61),
  });
  assert.equal(huge.tooLarge, true);
});

test("scanCommit keeps hits found before the budget ran out, and rethrows other git failures", async () => {
  const { pos } = tok();
  const res = await scanCommit({
    git: (args) => (args.includes("--cached") ? diffOf("a.txt", pos) : (() => { throw Object.assign(new Error("x"), { code: "ENOBUFS" }); })()),
    repoDir: "/r", mode: "staged+paths", paths: ["b.txt"],
  });
  assert.equal(res.tooLarge, true);
  assert.deepEqual(res.hits.map((h) => h.location), ["a.txt:1"]);
  await assert.rejects(scanCommit({ git: () => { throw new Error("git not found"); }, repoDir: "/r" }), /git not found/);
  await assert.rejects(scanCommit({ git: () => "", repoDir: "/r", mode: "paths" }), /needs paths/);
});

// ── no committed file carries a secret shape ──────────────────────────────────────────────────────────────
/**
 * The existing suites whose literal samples M5 rewrote into run-time fragments (spec G21, last sentence). The
 * committed unit corpus only shrinks (CLAUDE.md), so a suite deleted later is skipped, not an error.
 */
const REWRITTEN = [
  "plugins/vc-init/bridge/git-credential.test.mjs",
  "plugins/vc-init/bridge/redact.test.mjs",
  "plugins/vc-init/bridge/run.test.mjs",
  "plugins/vc-secrets/lib/config.test.mjs",
  "plugins/vc-secrets/lib/doctor.test.mjs",
  "plugins/vc-secrets/lib/util.test.mjs",
  "scripts/unit/deliver-extract.test.mjs",
  "scripts/unit/deliver-offer.test.mjs",
  "scripts/unit/deliver-where-parity.test.mjs",
  "scripts/unit/gen-mcp-evidence.test.mjs",
  "scripts/unit/gen-mcp-secret-hygiene.test.mjs",
  "scripts/unit/kb-log-fields.test.mjs",
  "scripts/unit/kb-push.test.mjs",
  "scripts/unit/kb-secret-gate.test.mjs",
  "scripts/unit/kb-who.test.mjs",
  "scripts/unit/redact.test.mjs",
  "scripts/unit/session-telemetry.test.mjs",
  "scripts/unit/upstream-reduce.test.mjs",
  "scripts/unit/verify-access-mcp-hygiene.test.mjs",
];

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git") continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else yield p;
  }
}

test("no file under plugins/vc-governance/, and none of the rewritten suites, matches a catalogue pattern", () => {
  const files = [...walk(PLUGIN), ...REWRITTEN.map((r) => join(REPO, r)).filter((f) => existsSync(f))];
  const hits = [];
  for (const f of files) {
    const buf = readFileSync(f);
    if (buf.subarray(0, 8000).includes(0)) continue;
    hits.push(...scanText(buf.toString("utf8"), { location: relative(REPO, f) }));
  }
  assert.deepEqual(hits.map((h) => `${h.kind} at ${h.location}`), []);
});
