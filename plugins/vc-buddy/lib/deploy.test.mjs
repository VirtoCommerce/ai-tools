import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { bindTaskEnvironment, statePath } from "./state.mjs";
import {
  artifactOf,
  behind,
  compareCore,
  deploysOnPush,
  envFromUrl,
  environmentCheck,
  pinnedBy,
  prOfBuild,
  sameModuleTwice,
  isSchemaFile,
  isTypesFile,
  typesState,
  pickBuilds,
  pinModule,
  pinTheme,
  pinnedModules,
  pinPlatform,
  requiredModules,
  requiredPlatform,
  storefrontUrl,
  targetEnvironment, mergeWay,
} from "./deploy.mjs";

const P = "https://vc3prerelease.blob.core.windows.net/packages/";

test("artifactOf reads the last build link: theme or module", () => {
  assert.equal(artifactOf("no link"), null);
  assert.deepEqual(artifactOf(`old ${P}vc-theme-b2b-vue-2.64.0-pr-1-aa.zip\n### Artifact URL:\n${P}vc-theme-b2b-vue-2.65.0-pr-2783-9327b9be.zip`), {
    kind: "theme",
    url: `${P}vc-theme-b2b-vue-2.65.0-pr-2783-9327b9be.zip`,
    file: "vc-theme-b2b-vue-2.65.0-pr-2783-9327b9be.zip",
    version: "2.65.0-pr-2783-9327b9be",
  });
  const mod = artifactOf(`Artifact URL: ${P}VirtoCommerce.Catalog_3.1056.0-pr-925-f2e5.zip`);
  assert.equal(mod.kind, "module");
  assert.equal(mod.id, "VirtoCommerce.Catalog");
  assert.equal(mod.version, "3.1056.0-pr-925-f2e5");
});

test("compareCore compares release numbers only", () => {
  assert.equal(compareCore("3.1056.0-pr-925", "3.1058.0"), -1);
  assert.equal(compareCore("3.1058.0-pr-1", "3.1058.0"), 0);
  assert.equal(compareCore("3.1100.0", "3.999.0"), 1);
  assert.equal(compareCore("x", "3.1.0"), null);
});

const manifest = (blob, releases) =>
  `${JSON.stringify(
    {
      ManifestVersion: "2.0",
      Sources: [
        { Name: "AzureBlob", Container: "packages", ServiceUri: "https://vc3prerelease.blob.core.windows.net", Modules: blob },
        { Name: "GithubReleases", ModuleSources: [], Modules: releases },
      ],
    },
    null,
    2,
  )}\n`;

test("pinModule moves a module to a build and back to a release", () => {
  const start = manifest([], [{ Id: "VirtoCommerce.Catalog", Version: "3.1058.0" }, { Id: "VirtoCommerce.Store", Version: "3.1020.0" }]);
  const built = pinModule(start, "VirtoCommerce.Catalog", { file: "VirtoCommerce.Catalog_3.1059.0-pr-9-ab.zip" });
  assert.equal(built.reformatted, false);
  const pins = pinnedModules(JSON.parse(built.text));
  assert.deepEqual(pins.get("VirtoCommerce.Catalog"), { version: "3.1059.0-pr-9-ab", from: "build", blob: "VirtoCommerce.Catalog_3.1059.0-pr-9-ab.zip" });
  assert.equal(pins.get("VirtoCommerce.Store").version, "3.1020.0");

  const again = pinModule(built.text, "VirtoCommerce.Catalog", { file: "VirtoCommerce.Catalog_3.1059.0-pr-9-cd.zip" });
  assert.equal(JSON.parse(again.text).Sources[0].Modules.length, 1);

  const back = pinModule(again.text, "VirtoCommerce.Catalog", { version: "3.1058.0" });
  assert.deepEqual(pinnedModules(JSON.parse(back.text)).get("VirtoCommerce.Catalog"), { version: "3.1058.0", from: "release" });
  assert.equal(JSON.parse(back.text).Sources[0].Modules.length, 0);
});

test("pinModule adds an AzureBlob source when the manifest has none, and flags a reformat", () => {
  const text = JSON.stringify({ Sources: [{ Name: "GithubReleases", Modules: [] }] });
  const r = pinModule(text, "VirtoCommerce.X", { file: "VirtoCommerce.X_3.1.0-pr-1.zip" });
  assert.equal(r.reformatted, true);
  assert.equal(JSON.parse(r.text).Sources[0].Name, "AzureBlob");
});

test("pinTheme swaps the URL in place", () => {
  const text = '{\n    "URL": "https://a/x-1.zip"\n}\n';
  assert.equal(pinTheme(text, "https://b/y-2.zip"), '{\n    "URL": "https://b/y-2.zip"\n}\n');
});

test("behind lists modules the storefront needs newer than the environment has", () => {
  const need = requiredModules(
    JSON.parse(manifest([], [{ Id: "A", Version: "3.10.0" }, { Id: "B", Version: "3.5.0" }])),
    JSON.parse(manifest([], [{ Id: "A", Version: "3.12.0" }])),
  );
  assert.equal(need.get("A").version, "3.12.0");
  const env = pinnedModules(JSON.parse(manifest([], [{ Id: "A", Version: "3.11.0" }, { Id: "B", Version: "3.5.0" }])));
  assert.deepEqual(behind(need, env), [{ id: "A", need: "3.12.0", blob: undefined, have: "3.11.0" }]);
  assert.deepEqual(behind(need, env, new Map([["A", "3.12.0-pr-1"]])), []);
  assert.deepEqual(behind(new Map([["C", { version: "1.0.0" }]]), env), [{ id: "C", need: "1.0.0", blob: undefined, have: null }]);
});

test("requiredPlatform takes the higher version; pinPlatform sets version and image tag", () => {
  assert.equal(requiredPlatform({ PlatformVersion: "3.1097.0" }, { PlatformVersion: "3.1111.0" }, null), "3.1111.0");
  const text = pinPlatform('{"PlatformVersion":"3.1.0","PlatformImageTag":"3.1.0"}', "3.2.0");
  assert.deepEqual(JSON.parse(text), { PlatformVersion: "3.2.0", PlatformImageTag: "3.2.0" });
});

test("deploysOnPush reads the push trigger's branch globs", () => {
  const wf = (branches) => `name: x\n\non:\n  workflow_dispatch:\n  push:\n    paths:\n      - 'theme/**'\n${branches}\njobs:\n  a:\n`;
  assert.equal(deploysOnPush(wf("    branches: \n      - 'vcst-*'"), "vcst-qa"), true);
  assert.equal(deploysOnPush(wf("    branches: \n      - 'vcst-*'"), "vcptcore-qa1"), false);
  assert.equal(deploysOnPush(wf("    branches: [vcptcore-qa1, virtostart]"), "virtostart"), true);
  assert.equal(deploysOnPush(wf(""), "anything"), true);
  assert.equal(deploysOnPush("on:\n  workflow_dispatch:\n", "vcst-qa"), false);
  assert.equal(deploysOnPush(null, "vcst-qa"), false);
});

test("storefrontUrl finds the storefront host", () => {
  assert.equal(storefrontUrl("a: https://vcst-qa-storefront.govirto.com/ucp/mcp"), "https://vcst-qa-storefront.govirto.com/");
  assert.equal(storefrontUrl("  storefront:\n  - host: vcst-demo-storefront.govirto.com\n"), "https://vcst-demo-storefront.govirto.com/", "a bare host: line counts too");
  assert.equal(storefrontUrl("  - host: front-vcptcore-key1.example.com\n"), "https://front-vcptcore-key1.example.com/", "a new environment's host");
  assert.equal(storefrontUrl("nothing"), null);
});

test("an environment address names its vc-deploy-dev branch", () => {
  assert.equal(envFromUrl("https://vcst-qa.govirto.com"), "vcst-qa");
  assert.equal(envFromUrl("https://vcst-qa-storefront.govirto.com/"), "vcst-qa");
  assert.equal(envFromUrl("https://vcptcore-qa1-platform.govirto.com"), "vcptcore-qa1");
  assert.equal(envFromUrl("https://front-vcptcore-key1.example.com"), "vcptcore-key1");
  assert.equal(envFromUrl("not a url"), null);
  assert.equal(envFromUrl(undefined), null);
});

const tp = (o) => ({ repo: "VirtoCommerce/vc-frontend", state: "OPEN", title: "feat(VCST-1): x", base: "dev", head: "a", createdAt: "2026-12-01", build: { kind: "theme" }, ...o, url: `u/${o.n}` });

test("the top of a stack is deployed, with the task's modules; merged, closed and test-only PRs are not", () => {
  const { picked, skipped } = pickBuilds([
    tp({ n: 1, head: "a" }),
    tp({ n: 2, head: "b", base: "a", createdAt: "2026-12-02" }),
    tp({ n: 3, head: "c", base: "b", createdAt: "2026-12-03" }),
    tp({ n: 4, repo: "VirtoCommerce/vc-module-x-cart", build: { kind: "module" } }),
    tp({ n: 5, repo: "VirtoCommerce/vc-module-x-api", state: "MERGED" }),
    tp({ n: 6, repo: "VirtoCommerce/vc-test-automation-framework", build: null }),
    tp({ n: 7, title: "[DO NOT MERGE] GA build", head: "z" }),
  ]);
  assert.deepEqual(picked.map((p) => p.url), ["u/3", "u/4"]);
  assert.match(skipped.find((x) => x.pr === "u/1").why, /stacked under u\/3/);
  assert.match(skipped.find((x) => x.pr === "u/2").why, /stacked under u\/3/);
  assert.match(skipped.find((x) => x.pr === "u/5").why, /merged/);
  assert.match(skipped.find((x) => x.pr === "u/6").why, /nothing to deploy/);
  assert.match(skipped.find((x) => x.pr === "u/7").why, /not meant to be merged/);
});

test("of independent parts in one repository the newest is deployed; a part with no build yet still counts", () => {
  const { picked, skipped } = pickBuilds([tp({ n: 1, head: "a" }), tp({ n: 2, head: "b", createdAt: "2026-12-05", build: null })]);
  assert.deepEqual(picked.map((p) => p.url), ["u/2"]);
  assert.match(skipped[0].why, /one build per repository/);
});

test("the FE part's types are behind a module PR that changes the schema after them, or never caught up", () => {
  assert.ok(isSchemaFile("src/VirtoCommerce.XCart.Core/Schemas/ConfigurationLineItemType.cs"));
  assert.ok(isSchemaFile("src/X/queries/cart.graphql"));
  assert.ok(!isSchemaFile("src/VirtoCommerce.XCart.Core/Models/ExpConfigurationLineItem.cs"));
  assert.ok(isTypesFile("client-app/core/api/graphql/types.ts"));
  assert.ok(isTypesFile("client-app/modules/quotes/api/graphql/types.ts"));
  assert.equal(typesState({ schemaAt: null, typesAt: null }), "none");
  assert.equal(typesState({ schemaAt: "2026-12-15T12:00:00Z", typesAt: null }), "notYet");
  assert.equal(typesState({ schemaAt: "2026-12-15T12:00:00Z", typesAt: "2026-12-15T13:00:00Z" }), "inSync");
  assert.equal(typesState({ schemaAt: "2026-12-16T09:00:00Z", typesAt: "2026-12-15T13:00:00Z" }), "stale");
});

test("prOfBuild reads the pull request a build was made from", () => {
  assert.equal(prOfBuild("3.1022.0-pr-63-4ca9 (blob)"), 63);
  assert.equal(prOfBuild("https://x/packages/vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"), 2785);
  assert.equal(prOfBuild("3.1021.0 (release)"), null);
});

test("pinnedBy names the storefront and the modules a deployment diff sets", () => {
  const diff = `+  "URL": "https://x/packages/vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"
+          "BlobName": "VirtoCommerce.XOrder_3.1022.0-pr-63-4ca9.zip"
+          "Id": "VirtoCommerce.Orders",
           "BlobName": "VirtoCommerce.XCart_3.1052.0-pr-162-792c.zip"`;
  assert.deepEqual(pinnedBy(diff), ["theme", "VirtoCommerce.XOrder", "VirtoCommerce.Orders"]);
});

test("sameModuleTwice finds two builds of one module in one deployment", () => {
  assert.deepEqual(sameModuleTwice([{ id: "X", pr: "a" }, { id: "Y", pr: "b" }, { id: "X", pr: "c" }]), [{ id: "X", prs: ["a", "c"] }]);
  assert.deepEqual(sameModuleTwice([{ id: "X", pr: "a" }]), []);
});

test("environmentCheck: a dead storefront or a failed deploy run is down; others' deployments and builds are named", () => {
  const changes = [
    { file: "theme/artifact.json", from: "https://x/packages/vc-theme-b2b-vue-2.65.0-pr-2780-f0fd.zip", to: "t" },
    { file: "backend/packages.json", module: "VirtoCommerce.XOrder", from: "3.1022.0-pr-63-4ca9 (blob)", to: "m" },
    { file: "backend/packages.json", module: "VirtoCommerce.Cart", from: "3.1.0-pr-9-a (blob)", to: "3.2.0 (release)", align: true },
  ];
  const others = [{ url: "d1", parts: ["VirtoCommerce.XOrder"] }, { url: "d2", parts: ["VirtoCommerce.Store"] }];
  const r = environmentCheck({ live: true, runs: { theme: { status: "completed", conclusion: "success" } }, others, changes, ownPrs: [63] });
  assert.equal(r.down, false);
  assert.equal(r.collides, true);
  assert.deepEqual(r.others.map((o) => o.overlap), [["VirtoCommerce.XOrder"], []]);
  assert.deepEqual(r.replaces, [{ what: "theme", pr: 2780 }]);
  assert.equal(environmentCheck({ live: false }).down, true);
  assert.equal(environmentCheck({ runs: { backend: { status: "completed", conclusion: "failure", url: "r" } } }).down, true);
  assert.equal(environmentCheck({ runs: { backend: { status: "in_progress", conclusion: "" } } }).down, false);
});

test("environmentCheck: the task's own builds are matched by repository, not by number alone", () => {
  const changes = [{ file: "theme/artifact.json", from: "https://x/packages/vc-theme-b2b-vue-2.65.0-pr-63-f0fd.zip", to: "t" }];
  const other = environmentCheck({ live: true, changes, ownPrs: [{ repo: "VirtoCommerce/vc-module-x-order", number: 63 }] });
  assert.deepEqual(other.replaces, [{ what: "theme", pr: 63 }], "x-order #63 is not the storefront's #63");
  const mine = environmentCheck({ live: true, changes, ownPrs: [{ repo: "VirtoCommerce/vc-frontend", number: 63 }] });
  assert.deepEqual(mine.replaces, []);
});

test("a task deploys to its own environment by default, to a shared one when chosen, never to another task's", () => {
  const bound = [{ key: "KEY-1", env: "vcptcore-key1" }, { key: "KEY-2", env: "vcptcore-key2" }];
  assert.deepEqual(targetEnvironment({ bound, keys: ["key-1"] }), { env: "vcptcore-key1", own: true, stop: null });
  assert.deepEqual(targetEnvironment({ bound, keys: ["KEY-1"], env: "vcst-qa" }), { env: "vcst-qa", own: false, stop: null });
  assert.match(targetEnvironment({ bound, keys: ["KEY-1"], env: "vcptcore-key2" }).stop, /another task, KEY-2/);
  assert.match(targetEnvironment({ bound, keys: ["KEY-3"], env: "vcptcore-key2" }).stop, /another task, KEY-2/);
  assert.deepEqual(targetEnvironment({ bound, keys: ["KEY-3", "KEY-2"] }), { env: "vcptcore-key2", own: true, stop: null }, "a story's subtask shares its environment");
  assert.deepEqual(targetEnvironment({ bound, keys: ["KEY-3"] }), { env: null, own: false, stop: null });
  assert.deepEqual(targetEnvironment({}), { env: null, own: false, stop: null });
});

test("plan and prepare refuse another task's environment before reading GitHub", () => {
  const dir = mkdtempSync(join(tmpdir(), "vc-buddy-deploy-"));
  try {
    const env = { ...process.env, VC_BUDDY_DATA: dir };
    bindTaskEnvironment({ key: "KEY-2", env: "vcptcore-key2", url: "https://b.example", storefront: "https://front-b.example" }, statePath(env));
    const cli = fileURLToPath(new URL("../bin/deploy.mjs", import.meta.url));
    for (const cmd of ["plan", "prepare"]) {
      const r = spawnSync(process.execPath, [cli, cmd, "--key", "KEY-1", "--env", "vcptcore-key2"], { env, encoding: "utf8" });
      assert.equal(r.status, 1, r.stderr);
      assert.match(JSON.parse(r.stdout).stop, /another task, KEY-2/);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("merge-way tells an ordinary merge from a blocked one the operator may or may not pass", () => {
  assert.equal(mergeWay({ mergeable: "MERGEABLE", state: "CLEAN" }), "plain");
  assert.equal(mergeWay({ mergeable: "MERGEABLE", state: "BLOCKED", bypasses: ["always", "pull_requests_only"] }), "bypass");
  assert.equal(mergeWay({ mergeable: "MERGEABLE", state: "BLOCKED", admin: true }), "bypass");
  assert.equal(mergeWay({ mergeable: "MERGEABLE", state: "BLOCKED", bypasses: ["always", "never"] }), "team");
  assert.equal(mergeWay({ mergeable: "MERGEABLE", state: "BLOCKED" }), "team");
  assert.equal(mergeWay({ mergeable: "CONFLICTING", state: "DIRTY" }), "conflict");
  assert.equal(mergeWay({ mergeable: "UNKNOWN", state: "UNKNOWN" }), "unknown");
});
