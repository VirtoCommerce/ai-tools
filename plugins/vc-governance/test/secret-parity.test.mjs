// G21 parity (spec §15): catalogue/secret-patterns.json is the union of the five existing secret implementations.
// Every pattern each of them holds is read here — imported where the module exports it, extracted from the source
// text where it does not — and must be either covered (a realistic sample it matches is flagged by the catalogue
// with the expected id) or listed in the catalogue's notCovered with a reason. A new or changed implementation
// pattern fails this test until someone decides which. Samples are assembled from fragments at run time.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { scanText } from "../hooks/lib/secrets.mjs";

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = join(PLUGIN, "..", "..");
const CATALOGUE = JSON.parse(readFileSync(join(PLUGIN, "catalogue", "secret-patterns.json"), "utf8"));

const BRIDGE = "plugins/vc-init/bridge/redact.mjs";
const VCINIT = "plugins/vc-init/scripts/lib/redact.mjs";
const VCFIX = "plugins/vc-fix/hooks/redact.mjs";
const MIRROR = ".claude/hooks/redact.mjs";
const KB = "scripts/kb/core/secret-gate.mjs";
const UPSTREAM = "plugins/vc-fix/skills/vc-self-check/upstream-reduce.mjs";
const FILES = [BRIDGE, VCINIT, VCFIX, MIRROR, KB, UPSTREAM];

const text = (rel) => readFileSync(join(REPO, rel), "utf8");
const load = (rel) => import(pathToFileURL(join(REPO, rel)).href);

// ── extraction ────────────────────────────────────────────────────────────────────────────────────────────

/** Split a RegExp source at its top-level `|` (outside groups and classes). */
function splitAlternation(src) {
  const out = [];
  let depth = 0, inClass = false, cur = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") { cur += c + (src[i + 1] ?? ""); i++; continue; }
    if (inClass) { if (c === "]") inClass = false; cur += c; continue; }
    if (c === "[") inClass = true;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

const KEYWORDS_BEFORE_REGEX = new Set(["return", "typeof", "case", "in", "of", "new", "delete", "void", "throw", "yield", "await"]);

/** Every regex LITERAL in JavaScript source: comments, strings and template literals skipped, division told apart. */
function regexLiterals(src) {
  const out = [];
  let i = 0;
  let prev = ""; // last significant token: a punctuator character or a word
  const isWord = (c) => /[A-Za-z0-9_$]/.test(c);
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") { i = src.indexOf("\n", i); if (i < 0) break; continue; }
    if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i + 2); if (i < 0) break; i += 2; continue; }
    if (c === '"' || c === "'" || c === "`") {
      i++;
      while (i < src.length && src[i] !== c) i += src[i] === "\\" ? 2 : 1;
      i++;
      prev = "lit";
      continue;
    }
    if (/\s/.test(c)) { i++; continue; }
    if (isWord(c)) {
      let w = "";
      while (i < src.length && isWord(src[i])) w += src[i++];
      prev = w;
      continue;
    }
    if (c === "/") {
      const regexAllowed = prev === "" || /^[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || KEYWORDS_BEFORE_REGEX.has(prev);
      if (regexAllowed) {
        let j = i + 1, inClass = false, body = "";
        while (j < src.length) {
          const d = src[j];
          if (d === "\\") { body += d + src[j + 1]; j += 2; continue; }
          if (d === "\n") break;
          if (inClass) { if (d === "]") inClass = false; }
          else if (d === "[") inClass = true;
          else if (d === "/") break;
          body += d;
          j++;
        }
        j++;
        while (j < src.length && /[a-z]/.test(src[j])) j++;
        out.push(body);
        i = j;
        prev = "lit";
        continue;
      }
    }
    prev = c;
    i++;
  }
  return out;
}

/** upstream-reduce.mjs keeps TOKENISH private: read its String.raw alternatives out of the source. */
function tokenishAlternatives(src) {
  const block = /const TOKENISH = new RegExp\(\s*\[([\s\S]*?)\]\.join\("\|"\)/.exec(src);
  assert.ok(block, `${UPSTREAM}: the TOKENISH block was not found — the parity test must be taught where it went`);
  const alts = [...block[1].matchAll(/String\.raw`([^`]*)`/g)].map((m) => m[1]);
  assert.ok(alts.length > 0, `${UPSTREAM}: TOKENISH has no String.raw alternatives`);
  return alts;
}

/** Every pattern of every implementation: { file, key, match(sample) }. key = RegExp source, or fn:<name>. */
async function implementationPatterns() {
  const out = [];
  const re = (file, r) => {
    const fresh = new RegExp(r.source, r.flags.replace(/[gy]/g, ""));
    out.push({ file, key: r.source, match: (s) => fresh.test(s) });
  };

  // bridge/redact.mjs: value-based. It must export no pattern; its regex literals are read from the source.
  const bridge = await load(BRIDGE);
  for (const [name, v] of Object.entries(bridge)) {
    const isPattern = v instanceof RegExp || (Array.isArray(v) && v.flat(2).some((x) => x instanceof RegExp));
    assert.ok(!isPattern, `${BRIDGE} exports a pattern (${name}): read it here like the others`);
  }
  for (const body of regexLiterals(text(BRIDGE))) {
    const r = new RegExp(body);
    out.push({ file: BRIDGE, key: body, match: (s) => r.test(s) });
  }

  for (const file of [VCINIT, VCFIX, MIRROR]) {
    const m = await load(file);
    assert.ok(Array.isArray(m.REDACTIONS), `${file}: REDACTIONS export missing`);
    assert.ok(m.SECRET_PREFIX_RE instanceof RegExp, `${file}: SECRET_PREFIX_RE export missing`);
    for (const [r] of m.REDACTIONS) re(file, r);
    for (const alt of splitAlternation(m.SECRET_PREFIX_RE.source)) re(file, new RegExp(alt, m.SECRET_PREFIX_RE.flags));
  }

  const kb = await load(KB);
  assert.ok(Array.isArray(kb.TOKEN_SHAPES), `${KB}: TOKEN_SHAPES export missing`);
  const fnNames = new Set();
  for (const [name, shape] of kb.TOKEN_SHAPES) {
    if (shape instanceof RegExp) { re(KB, shape); continue; }
    assert.equal(typeof shape?.test, "function", `${KB}: TOKEN_SHAPES ${name} is neither a RegExp nor a { test }`);
    assert.ok(!fnNames.has(name), `${KB}: two function shapes named ${name} — key them apart here`);
    fnNames.add(name);
    out.push({ file: KB, key: `fn:${name}`, match: (s) => shape.test(s) });
  }

  for (const alt of tokenishAlternatives(text(UPSTREAM))) re(UPSTREAM, new RegExp(alt));
  return out;
}

// ── samples ───────────────────────────────────────────────────────────────────────────────────────────────
const j = (...p) => p.join("");
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");
const SAMPLE = {
  gh: () => `x ${j("gh", "p_")}${"A1b2C3d4".repeat(4)} y`,
  ghFine: () => `x ${j("github", "_pat_")}${"11AB".repeat(6)}_${"x9".repeat(10)} y`,
  gitlab: () => `x ${j("gl", "pat-")}${"Ab1-".repeat(6)} y`,
  slack: () => `x ${j("xo", "xb-")}1234-5678-abcd y`,
  slackHook: () => j("https://hooks.", "slack.com/services/", "T0000/B0000/", "Xy1".repeat(8)),
  stripe: () => `x ${j("sk", "_live_")}4eC39HqLyjWDarjt y`,
  whsec: () => `x ${j("wh", "sec_")}abcd1234efgh5678 y`,
  npm: () => `x ${j("np", "m_")}${"a1B2c3D4e5".repeat(3)}f6G7h8 y`,
  aws: () => `x ${j("AK", "IA")}ABCDEFGH23456789 y`,
  google: () => `x ${j("AI", "za")}Sy${"A1b2C3d4E5".repeat(3)}f6G y`,
  postman: () => `x ${j("PM", "AK-")}0123456789abcdef-0123 y`,
  jwt: () => `x ${[j("ey", "J") + "hbGciOiJIUzI1NiJ9", j("ey", "J") + "zdWIiOiIxMjM0In0", "abcDEF123_-xyz"].join(".")} y`,
  pemBlock: () => [j("-----BEGIN ", "RSA PRIVATE", " KEY-----"), "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", j("-----END ", "RSA PRIVATE", " KEY-----")].join("\n"),
  pemHead: () => [j("-----BEGIN ", "PRIVATE", " KEY-----"), "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC"].join("\n"),
  adoPat: () => `x ${"abcdefghijklmnopqrstuvwxyz234567".repeat(2).slice(0, 52)} y`,
  storage: () => j("AccountName=acct;", "Account", "Key=", "Ab1+".repeat(21), "=="),
  sas: () => j("https://acct.example.com/c/b?sv=2022-11-02&", "si", "g=", "AbC1%2B".repeat(5), "%3D"),
  urlPassword: () => j("postgres", "://app:", "S3cr3tValue", "@db.example.com:5432/x"),
  bearer: () => j("Authorization: Bear", "er ", "abcDEF123456ghiJKL789012"),
  basic: () => j("Authorization: Bas", "ic ", b64(j("svc-agent", ":", "Xy7pQ2rT9w"))),
  authRaw: () => j("Authorization", ": ", "abc123DEF456ghi789JKL0"),
  cookie: () => j(".AspNetCore.", "Identity.Application=", "CfDJ8", "Ab1_-".repeat(6)),
};

/**
 * Covered implementation patterns: RegExp source (or fn:<name>) → [catalogue id, sample]. A pattern in neither
 * this table nor the catalogue's notCovered fails the parity test.
 */
const COVERED = new Map([
  // vc-init scripts/lib/redact.mjs, vc-fix hooks/redact.mjs and its .claude/ copy — REDACTIONS
  [String.raw`\b([a-z][\w+.-]*:\/\/)([^\s:@/]*):[^\s@/]+@`, ["connection-string-url-password", SAMPLE.urlPassword]],
  [String.raw`-----BEGIN[^-]*PRIVATE KEY-----[\s\S]*?-----END[^-]*PRIVATE KEY-----`, ["private-key-block", SAMPLE.pemBlock]],
  [String.raw`-----BEGIN[^-]*PRIVATE KEY-----[ \t]*\r?\n?(?:(?:proc-type|dek-info):[^\r\n]*\r?\n?|[A-Za-z0-9+/=]{16,}[ \t]*\r?\n?|[ \t]*\r?\n)*`, ["private-key-block", SAMPLE.pemHead]],
  [String.raw`\b(authorization)\b"?\s*[:=]\s*"?(?:(?:bearer|basic|digest|negotiate|ntlm)\s+)?\S+`, ["bearer-token", SAMPLE.bearer]],
  [String.raw`\b(bearer|basic|digest|negotiate|ntlm)\s+\S+`, ["bearer-token", SAMPLE.bearer]],
  [String.raw`\beyJ[A-Za-z0-9._-]{16,}`, ["jwt", SAMPLE.jwt]],
  [String.raw`\bgh[pousr]_[A-Za-z0-9]{20,}\b`, ["github-token-classic", SAMPLE.gh]],
  [String.raw`\bgithub_pat_[A-Za-z0-9_]{20,}\b`, ["github-token-fine-grained", SAMPLE.ghFine]],
  [String.raw`\bAKIA[0-9A-Z]{16}\b`, ["aws-access-key-id", SAMPLE.aws]],
  [String.raw`\bglpat-[A-Za-z0-9_-]{20,}`, ["gitlab-token", SAMPLE.gitlab]],
  [String.raw`\bxox[baprs]-[A-Za-z0-9-]{10,}`, ["slack-token", SAMPLE.slack]],
  [String.raw`\bsig=[^&\s]+`, ["azure-sas-signature", SAMPLE.sas]],
  [String.raw`\b[rs]k_(?:live|test)_[A-Za-z0-9]{10,}\b`, ["stripe-secret-key", SAMPLE.stripe]],
  [String.raw`\bwhsec_[A-Za-z0-9]{10,}\b`, ["stripe-webhook-secret", SAMPLE.whsec]],
  [String.raw`\bnpm_[A-Za-z0-9]{36}\b`, ["npm-token", SAMPLE.npm]],
  [String.raw`https:\/\/hooks\.slack\.com\/services\/\S+`, ["slack-webhook-url", SAMPLE.slackHook]],
  // ... SECRET_PREFIX_RE, one alternative each
  [String.raw`gh[pousr]_[A-Za-z0-9]{16,}`, ["github-token-classic", SAMPLE.gh]],
  [String.raw`github_pat_[A-Za-z0-9_]{16,}`, ["github-token-fine-grained", SAMPLE.ghFine]],
  [String.raw`glpat-[A-Za-z0-9_-]{16,}`, ["gitlab-token", SAMPLE.gitlab]],
  [String.raw`xox[baprs]-[A-Za-z0-9-]{10,}`, ["slack-token", SAMPLE.slack]],
  [String.raw`[rs]k_(?:live|test)_[A-Za-z0-9]{10,}`, ["stripe-secret-key", SAMPLE.stripe]],
  [String.raw`whsec_[A-Za-z0-9]{10,}`, ["stripe-webhook-secret", SAMPLE.whsec]],
  [String.raw`npm_[A-Za-z0-9]{36}`, ["npm-token", SAMPLE.npm]],
  [String.raw`AKIA[0-9A-Z]{16}`, ["aws-access-key-id", SAMPLE.aws]],
  [String.raw`eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*`, ["jwt", SAMPLE.jwt]],
  [String.raw`PMAK-[A-Za-z0-9-]{10,}`, ["postman-api-key", SAMPLE.postman]],
  // scripts/kb/core/secret-gate.mjs — TOKEN_SHAPES
  [String.raw`\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}\b`, ["github-token-classic", SAMPLE.gh]],
  [String.raw`\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b`, ["jwt", SAMPLE.jwt]],
  [String.raw`\b(?:Bearer|Token)\s+(?=[A-Za-z._~+/-]*\d)[A-Za-z0-9._~+/-]{20,}=*`, ["bearer-token", SAMPLE.bearer]],
  ["fn:bearer", ["basic-auth-credential", SAMPLE.basic]],
  [String.raw`\.AspNetCore\.(?:Identity\.Application|Cookies|Session|Antiforgery\.[A-Za-z0-9_-]+)=[A-Za-z0-9_-]{20,}`, ["aspnet-auth-cookie", SAMPLE.cookie]],
  [String.raw`\bAuthorization\s*:\s*["']?(?!(?:Bearer|Basic|Token|Digest|Negotiate)\b)(?![{<@])(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{20,}`, ["authorization-header-credential", SAMPLE.authRaw]],
  [String.raw`\b(?:[a-z2-7]{52}|[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4})\b`, ["azure-devops-pat", SAMPLE.adoPat]],
  [String.raw`(?:^|[?&;]|&amp;)sig=[A-Za-z0-9%+/=]{20,}`, ["azure-sas-signature", SAMPLE.sas]],
  [String.raw`\bAccountKey=[A-Za-z0-9+/]{40,}={0,2}`, ["azure-storage-account-key", SAMPLE.storage]],
  [String.raw`-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----`, ["private-key-block", SAMPLE.pemHead]],
  [String.raw`\b(?:AKIA|ASIA)[0-9A-Z]{16}\b`, ["aws-access-key-id", SAMPLE.aws]],
  // plugins/vc-fix/skills/vc-self-check/upstream-reduce.mjs — TOKENISH (gh/glpat/xox alternatives are shared above)
  [String.raw`sk_(?:live|test)_[A-Za-z0-9]{10,}`, ["stripe-secret-key", SAMPLE.stripe]],
  [String.raw`github_pat_[A-Za-z0-9_]{20,}`, ["github-token-fine-grained", SAMPLE.ghFine]],
  [String.raw`AIza[A-Za-z0-9_-]{16,}`, ["google-api-key", SAMPLE.google]],
  [String.raw`AKIA[0-9A-Z]{12,}`, ["aws-access-key-id", SAMPLE.aws]],
  [String.raw`eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}`, ["jwt", SAMPLE.jwt]],
]);

const notCoveredFor = (file, key) => CATALOGUE.notCovered.find((n) => n.source.includes(file) && n.pattern === key);

// ── tests ─────────────────────────────────────────────────────────────────────────────────────────────────
test("the catalogue names the five implementations, and every source it cites exists", () => {
  assert.deepEqual([...CATALOGUE.implementations].sort(), [...FILES].sort());
  for (const f of FILES) assert.ok(existsSync(join(REPO, f)), `${f} is gone — update the catalogue and this test`);
  for (const p of CATALOGUE.patterns) {
    assert.ok(p.source.length > 0, `${p.id}: no source`);
    for (const s of p.source) assert.ok(s === "spec:G21" || FILES.includes(s), `${p.id}: unknown source ${s}`);
  }
});

test("the vc-fix redactor and its .claude/ copy hold the same patterns", async () => {
  const a = await load(VCFIX);
  const b = await load(MIRROR);
  assert.deepEqual(b.REDACTIONS.map(([r]) => r.toString()), a.REDACTIONS.map(([r]) => r.toString()));
  assert.equal(b.SECRET_PREFIX_RE.toString(), a.SECRET_PREFIX_RE.toString());
});

test("every implementation pattern is covered by the catalogue or listed in notCovered", async () => {
  const pats = await implementationPatterns();
  assert.ok(pats.length > 40, `only ${pats.length} implementation patterns read — the extraction broke`);
  const missing = [];
  for (const p of pats) {
    if (notCoveredFor(p.file, p.key)) continue;
    const covered = COVERED.get(p.key);
    if (!covered) { missing.push(`${p.file}: ${p.key}`); continue; }
    const [id, build] = covered;
    const sample = build();
    assert.ok(p.match(sample), `${p.file}: the sample for ${id} no longer matches ${p.key} — rebuild the sample`);
    const ids = scanText(sample).map((h) => h.id);
    assert.ok(ids.includes(id), `${p.file}: ${p.key} matches a sample the catalogue does not flag as ${id} (got ${ids.join(", ") || "nothing"})`);
  }
  assert.deepEqual(missing, [], "implementation patterns the catalogue lacks: add a catalogue entry with samples, or a notCovered entry with its reason");
});

test("no stale entry: every notCovered entry and every COVERED key still exists in an implementation", async () => {
  const pats = await implementationPatterns();
  const keys = new Set(pats.map((p) => p.key));
  for (const n of CATALOGUE.notCovered) {
    assert.ok(n.reason && n.reason.length > 20, `notCovered ${n.pattern}: give the reason`);
    for (const f of n.source) {
      assert.ok(FILES.includes(f), `notCovered ${n.pattern}: unknown source ${f}`);
      const present = pats.some((p) => p.file === f && p.key === n.pattern) || (!n.pattern.startsWith("fn:") && text(f).includes(n.pattern));
      assert.ok(present, `notCovered ${n.pattern} is no longer in ${f} — remove it`);
    }
  }
  assert.deepEqual([...COVERED.keys()].filter((k) => !keys.has(k)), [], "COVERED rows for patterns no implementation holds any more");
});

test("notCovered rows: a reason, a known disposition, and never also covered", () => {
  const known = Object.keys(CATALOGUE.dispositions ?? {});
  assert.ok(known.length > 0, "the catalogue declares no dispositions");
  const catalogueRegex = new Set(CATALOGUE.patterns.map((p) => p.regex));
  for (const n of CATALOGUE.notCovered) {
    assert.equal(typeof n.reason, "string", `notCovered ${n.pattern}: reason missing`);
    assert.ok(n.reason.trim().length > 0, `notCovered ${n.pattern}: reason is empty`);
    assert.ok(known.includes(n.disposition), `notCovered ${n.pattern}: disposition ${JSON.stringify(n.disposition)} is missing or not one of ${known.join(", ")}`);
    assert.ok(!COVERED.has(n.pattern), `${n.pattern} is both covered and in notCovered — pick one`);
    assert.ok(!catalogueRegex.has(n.pattern), `${n.pattern} is both a catalogue pattern and in notCovered — pick one`);
  }
  const keys = CATALOGUE.notCovered.map((n) => n.pattern);
  assert.deepEqual(keys.filter((k, i) => keys.indexOf(k) !== i), [], "a pattern listed twice in notCovered");
});

test("the extraction helpers read what they claim", () => {
  assert.deepEqual(splitAlternation(String.raw`a|(b|c)|[|]|\||d`), ["a", "(b|c)", "[|]", String.raw`\|`, "d"]);
  const src = 'const a = b / c; // x /y/\nconst r = /ab\\/c[/]/gi; s.replace(/=+$/, "/not/"); return /z/;';
  assert.deepEqual(regexLiterals(src), [String.raw`ab\/c[/]`, "=+$", "z"]);
});
