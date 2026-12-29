import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, deployments, digestText, kind, lyingOn, normalizePr, pinsOf, signal, statusText, waitingDays } from "./task-status.mjs";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const pr = (o) => ({
  repo: "VirtoCommerce/vc-frontend",
  number: 1,
  title: "feat(VCST-1): thing",
  url: "https://github.com/VirtoCommerce/vc-frontend/pull/1",
  state: "OPEN",
  draft: false,
  base: "dev",
  head: "feat/a",
  review: null,
  mergeState: "CLEAN",
  checks: { total: 5, failed: 0, running: 0 },
  threads: { total: 0, open: 0 },
  createdAt: "2026-12-16T09:00:00Z",
  readyAt: null,
  reviewedAt: null,
  deployedOn: [],
  ...o,
});
const status = (prs, lang = "en", extra = {}) => statusText({ key: "VCST-1", prs, lang, now: NOW, ...extra });

test("normalizePr counts failed and running checks, open threads and review timing", () => {
  const contexts = [
    { status: "COMPLETED", conclusion: "FAILURE" },
    { status: "IN_PROGRESS", conclusion: null },
    { status: "COMPLETED", conclusion: "SUCCESS" },
    { state: "PENDING" },
    { state: "ERROR" },
  ];
  const p = normalizePr({
    number: 7,
    state: "OPEN",
    repository: { nameWithOwner: "VirtoCommerce/vc-frontend" },
    reviewThreads: { nodes: [{ isResolved: true }, { isResolved: false }] },
    timelineItems: { nodes: [{ createdAt: "2026-12-10T00:00:00Z" }] },
    reviews: { nodes: [{ submittedAt: "2026-12-12T00:00:00Z" }] },
    commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] },
  });
  assert.deepEqual(p.checks, { total: 5, failed: 2, running: 2 });
  assert.deepEqual(p.threads, { total: 2, open: 1 });
  assert.equal(waitingDays(p, NOW), 4);
});

test("parts are named by what they change: FE, BE with the module, tests", () => {
  assert.deepEqual(kind("VirtoCommerce/vc-frontend"), { side: "fe" });
  assert.deepEqual(kind("VirtoCommerce/vc-module-x-cart"), { side: "be", label: "x-cart" });
  assert.deepEqual(kind("VirtoCommerce/vc-platform"), { side: "be", label: "platform" });
  assert.deepEqual(kind("VirtoCommerce/vc-test-automation-framework"), { side: "tests" });
  const { text } = status(
    [
      pr({ number: 1, repo: "VirtoCommerce/vc-module-x-cart" }),
      pr({ number: 2, head: "feat/b" }),
      pr({ number: 3, head: "feat/c", base: "feat/b", createdAt: "2026-12-16T10:00:00Z" }),
    ],
    "ru",
  );
  assert.match(text, /\*\*BE часть \(x-cart\) — на ревью\*\*/);
  assert.match(text, /\*\*FE часть 1 — на ревью\*\*/);
  assert.match(text, /\*\*FE часть 2 — на ревью\*\*/);
  assert.match(text, /стоит на: (\[)?FE часть 1/);
  assert.doesNotMatch(text, /проверки прошли|замечаний нет/);
});

test("the first line after the title names the most urgent move", () => {
  const broken = pr({ number: 2, head: "b", checks: { total: 5, failed: 2, running: 0 }, createdAt: "2026-12-16T10:00:00Z" });
  const asked = pr({ number: 1, threads: { total: 3, open: 1 } });
  assert.equal(status([asked, broken]).turn, "On me now: fix 2 failed checks in the FE part 2.");
  assert.equal(status([asked]).turn, "On me now: answer 1 open comment in the FE part.");
  assert.equal(status([pr({ createdAt: "2026-12-13T09:00:00Z" })]).turn, "The reviewer's move: the FE part waits for a review, 3 days now.");
  assert.equal(status([pr({ state: "MERGED" })]).turn, "Everything is merged.");
  assert.equal(status([pr({ draft: true, title: "[DO NOT MERGE] GA build" })]).turn, "Nothing to do now: the open pull requests are builds for checking, not for merging.");
  assert.equal(status([]).turn, "No pull requests for this task yet.");
});

test("each part says in plain words what it needs", () => {
  const hint = (o) => status([pr(o)], "ru").text.match(/→ (.*)/)[1];
  assert.equal(hint({ draft: true }), "черновик, но выглядит готовым: проверки прошли, открытых замечаний нет — можно отдавать на ревью");
  assert.equal(hint({ draft: true, checks: { total: 5, failed: 1, running: 0 } }), "черновик, и проверки упали: сначала починить их");
  assert.equal(hint({ title: "[DO NOT MERGE] build", checks: { total: 5, failed: 1, running: 0 } }), "сборка для проверки, вливать её не будут");
  assert.equal(hint({ mergeState: "DIRTY" }), "конфликт с dev: пока его не разрешить, влить нельзя");
  assert.equal(hint({ review: "APPROVED" }), "вольют, когда задачу проверят целиком");
  assert.equal(hint({ createdAt: "2026-12-13T09:00:00Z" }), "ждёт ревью уже 3 дня, никто пока не начал");
  assert.equal(hint({ createdAt: "2026-12-10T09:00:00Z", reviewedAt: "2026-12-11T09:00:00Z" }), "после последнего ревью прошло 5 дней, следующего пока нет");
  assert.equal(hint({}), "отдано на ревью сегодня");
});

test("a review waiting for days becomes a suggestion with a message for the team", () => {
  const { text, offers } = status([pr({ number: 2780, url: "https://github.com/VirtoCommerce/vc-frontend/pull/2780", title: "feat(VCST-1): new configurator", createdAt: "2026-12-13T09:00:00Z" })], "ru");
  assert.equal(offers, 1);
  assert.match(text, /➡️ \*\*Что дальше:\*\* отправь команде сообщение \(сам я писать не могу\):\n\n1\. Попросить разработчиков посмотреть: FE часть \(ждёт 3 дня\)\. Сообщение для их чата:/);
  assert.match(text, /   ```text\n   Привет! Посмотрите, пожалуйста, «new configurator» — ждёт ревью уже 3 дня\.\n   https:\/\/github\.com\/VirtoCommerce\/vc-frontend\/pull\/2780\n   Спасибо!\n   ```/);
  assert.equal(status([pr({})]).offers, 0);
  const quiet = status([pr({ threads: { total: 4, open: 0 } })], "ru").text;
  assert.doesNotMatch(quiet, /замечани|проверки прошли/);
  assert.match(status([pr({ threads: { total: 4, open: 1 }, checks: { total: 9, failed: 0, running: 3 } })], "ru").text, /   проверки идут \(готово 6 из 9\) · 4 замечания, открыто 1/);
});

test("Russian plurals agree with the number", () => {
  const turn = (n) => status([pr({ checks: { total: 30, failed: n, running: 0 } })], "ru").turn;
  assert.equal(turn(1), "Сейчас за мной: FE часть — починить 1 упавшую проверку.");
  assert.equal(turn(3), "Сейчас за мной: FE часть — починить 3 упавшие проверки.");
  assert.equal(turn(11), "Сейчас за мной: FE часть — починить 11 упавших проверок.");
  assert.equal(turn(21), "Сейчас за мной: FE часть — починить 21 упавшую проверку.");
});

test("the lamp is red for broken, yellow for waiting on someone, green when fine", () => {
  assert.equal(signal(pr({ mergeState: "DIRTY" }), NOW), "🔴");
  assert.equal(signal(pr({ threads: { total: 1, open: 1 } }), NOW), "🟡");
  assert.equal(signal(pr({ createdAt: "2026-12-13T09:00:00Z" }), NOW), "🟡");
  assert.equal(signal(pr({ draft: true }), NOW), "⚪");
  assert.equal(signal(pr({ title: "[DO NOT MERGE] x", checks: { total: 5, failed: 2, running: 0 } }), NOW), "⚪");
  assert.equal(signal(pr({}), NOW), "🟢");
});

test("a PR whose base is another PR's head in the same repository is stacked on it", () => {
  const a = pr({ number: 1, head: "feat/a" });
  const b = pr({ number: 2, head: "feat/b", base: "feat/a" });
  const other = pr({ number: 3, repo: "VirtoCommerce/vc-module-x", head: "feat/x", base: "feat/a" });
  const under = lyingOn([a, b, other]);
  assert.equal(under.get(b), a);
  assert.equal(under.has(other), false);
});

test("merged parts fold into one line grouped by repository", () => {
  const { text } = status([
    pr({ number: 1, state: "MERGED", repo: "VirtoCommerce/vc-module-order", url: "https://x/1" }),
    pr({ number: 2, state: "MERGED", repo: "VirtoCommerce/vc-module-order", url: "https://x/2", head: "b" }),
    pr({ number: 3, state: "MERGED", url: "https://x/3", head: "c" }),
  ]);
  assert.match(text, /✅ Already merged: BE part \(order\) \[#1\]\(https:\/\/x\/1\), \[#2\]\(https:\/\/x\/2\) · FE part \[#3\]\(https:\/\/x\/3\)$/m);
});

test("deployment PRs become environments, newest per environment, and are not listed as parts", () => {
  const dep = (env, n, state, at) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: n, head: `VCST-1-${env}-deployment${n > 10 ? `-${n}` : ""}`, state, createdAt: at, url: `https://d/${n}` });
  const prs = [pr({}), dep("vcst-qa", 5, "CLOSED", "2026-12-01"), dep("vcst-qa", 11, "MERGED", "2026-12-03"), dep("vcst-dev", 6, "OPEN", "2026-12-02")];
  assert.deepEqual(
    deployments(prs, "VCST-1").map((e) => `${e.env}:${e.state}`),
    ["vcst-dev:OPEN", "vcst-qa:MERGED"],
  );
  const { text } = status(prs);
  assert.match(text, /🚀 See it on: \[vcst-qa\]\(https:\/\/d\/11\)$/m);
  assert.doesNotMatch(text, /🚀.*vcst-dev/);
  assert.doesNotMatch(text, /deploy-dev #/);
});

test("titles lose the conventional prefix and the key, and cannot break the markdown", () => {
  assert.equal(cleanTitle("feat(VCST-12): reorder button"), "reorder button");
  assert.equal(cleanTitle("[VCST-12] reorder button"), "reorder button");
  const { text } = status([pr({ title: "fix: a [link](http://evil) *bold*" })]);
  assert.match(text, /«a \\\[link\\\]\(http:\/\/evil\) \\\*bold\\\*»/);
});

test("a ready deploy plan is a suggestion, so is FE types behind a module's schema, and a tested task names what follows", () => {
  const fe = pr({ number: 2780, url: "https://fe/2780" });
  const be = pr({ number: 162, repo: "VirtoCommerce/vc-module-x-cart", url: "https://be/162", review: "APPROVED" });
  const deploy = {
    env: null,
    suggested: "vcst-qa",
    ready: true,
    builds: [{ pr: "https://be/162", kind: "module" }, { pr: "https://fe/2780", kind: "theme" }],
    frontendTypes: [{ pr: "https://be/162", fe: "https://fe/2780", state: "notYet" }],
  };
  const { text } = status([fe, be], "ru", { deploy });
  assert.match(text, /Подтянуть FE часть к изменениям BE части \(x-cart\): фронт о них ещё не знает\./);
  assert.match(text, /Выкатить на тестовую среду: BE часть \(x-cart\), FE часть\./);
  assert.match(status([fe, be], "ru", { deploy: { ...deploy, frontendTypes: [{ ...deploy.frontendTypes[0], state: "stale" }] } }).text, /BE часть \(x-cart\) поменялась после того, как под неё обновили фронт/);
  const quiet = status([fe, be], "ru", { deploy: { ...deploy, ready: false, frontendTypes: [] } }).text;
  assert.doesNotMatch(quiet, /Выкатить|Подтянуть/);
  const tested = status([fe, be], "ru", { jira: { status: "Tested" }, deploy: { ...deploy, ready: false, frontendTypes: [] } }).text;
  assert.match(tested, /Задача проверена: команда вливает и выпускает BE часть \(x-cart\)\. Когда выйдет релиз, скажи мне — поставлю его на среду и обновлю под него фронт/);
  assert.match(tested, /задача проверена — можно вливать/);
});

test("a failed check is named, and one that fails on the base branch too is not the task's to fix", () => {
  const failing = pr({ checks: { total: 6, failed: 1, running: 0 }, failedChecks: [{ name: "ci", onBase: null }] });
  let { text } = status([failing], "ru");
  assert.match(text, /   упали \[проверки\]\(https:\/\/github\.com\/VirtoCommerce\/vc-frontend\/pull\/1\/checks\)\n/);
  assert.doesNotMatch(text, /«ci»/);
  assert.match(text, /Делаю сам, от тебя ничего не нужно:\n- чиню упавшие проверки: FE часть\./);
  ({ text } = status([{ ...failing, failedChecks: [{ name: "ci", onBase: "failure" }] }], "ru"));
  assert.match(text, /та же проверка падает и на dev: дело не в этой задаче/);
  assert.doesNotMatch(text, /чиню упавшие проверки/);
});

test("a story is one line per subtask: its parts as links with a word each, and the ones not started", () => {
  const tasks = [
    { key: "VCST-2", title: "[xAPI] Orders: search by SKU", status: "In review" },
    { key: "VCST-3", title: "[vc-frontend] Orders: quick reorder", status: "In progress" },
    { key: "VCST-4", title: "[vc-frontend] Orders: theme styles", status: "In progress" },
  ];
  const prs = [
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "https://x/62", task: "VCST-2", checks: { total: 3, failed: 1, running: 0 } }),
    pr({ number: 10, url: "https://f/10", task: "VCST-3", createdAt: "2026-12-16T09:00:00Z" }),
    pr({ number: 11, url: "https://f/11", task: "VCST-3", head: "feat/b", base: "dev", draft: true, createdAt: "2026-12-16T10:00:00Z" }),
  ];
  const { text } = statusText({ key: "VCST-1", jira: { title: "Reorder" }, prs, lang: "ru", now: NOW, tasks, deploys: {} });
  assert.match(text, /\*\*Подзадачи:\*\* задачу в Jira разбили на 3 куска, каждый делается отдельно\.\n\n1\. Search by SKU \(VCST-2\) — 🔴 \[BE часть \(x-order\)\]\(https:\/\/x\/62\) упали проверки\n2\. Quick reorder \(VCST-3\) — 🟢 \[FE часть 1\]\(https:\/\/f\/10\) на ревью, ⚪ \[FE часть 2\]\(https:\/\/f\/11\) черновик, готов к ревью\n3\. Theme styles \(VCST-4\) — не начата$/m);
  assert.doesNotMatch(text, /###|---|→|стоит на|Jira: In review/);
  assert.match(text, /- перевожу из черновика в ревью: FE часть 2 в подзадаче 2/);
});

test("the summary up front says in a line what is going on", () => {
  const waiting = pr({ createdAt: "2026-12-13T09:00:00Z" });
  assert.match(status([waiting], "ru").text, /👉 \*\*Коротко:\*\* Всё в порядке, ждём ревью — уже 3 дня, стоит напомнить команде/);
  assert.match(status([pr({ createdAt: "2026-12-16T09:00:00Z" })], "ru").text, /\*\*Коротко:\*\* Всё в порядке, ждём ревью\n/);
  const failing = pr({ number: 2, url: "u2", repo: "VirtoCommerce/vc-module-x-cart", checks: { total: 3, failed: 1, running: 0 }, failedChecks: [{ name: "ci" }] });
  const draft = pr({ number: 3, url: "u3", draft: true });
  const { text } = status([failing, draft], "ru");
  assert.match(text, /\*\*Коротко:\*\*\n- Падают проверки — BE часть \(x-cart\): выясняю, в чём дело, и чиню\n- Готово к ревью — FE часть: отправляю/);
});

test("a deployment to an environment where the operator merged before asks them to merge it, with no team message", () => {
  const deployPr = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 7281, url: "https://github.com/VirtoCommerce/vc-deploy-dev/pull/7281", head: "VCST-1-qa-deployment", state: "OPEN" });
  const plan = { ready: true, builds: [{ pr: "u1", kind: "theme" }], suggested: "qa" };
  const { text } = status([pr({ url: "u1", review: null }), deployPr], "ru", { deploy: plan, merges: ["qa"] });
  assert.match(text, /Влей обновление qa, чтобы задача попала на среду: \[выкатка\]\(https:\/\/github\.com\/VirtoCommerce\/vc-deploy-dev\/pull\/7281\)/);
  assert.doesNotMatch(text, /отправь разработчикам|Привет! Влейте/);
});

test("a draft whose checks have not started is not sent for review", () => {
  const { text, doing } = status([pr({ draft: true, checks: { total: 0, failed: 0, running: 0 } })], "ru");
  assert.match(text, /черновик, проверки ещё не запускались/);
  assert.equal(doing.some((d) => d.what === "ready"), false);
});

test("a deployment already waiting for its merge is pushed, not offered again", () => {
  const deployPr = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 7281, url: "d7281", head: "VCST-1-qa-deployment", state: "OPEN" });
  const plan = { ready: true, builds: [{ pr: "u1", kind: "theme" }], suggested: "qa" };
  const { text } = status([pr({ url: "u1", review: null }), deployPr], "ru", { deploy: plan });
  assert.match(text, /Влей обновление qa, чтобы задача попала на среду: .*Если GitHub не даёт, отправь разработчикам:/);
  assert.match(text, /```text\n   Привет! Влейте, пожалуйста, выкатку на qa — хочу проверить задачу на среде\.\n   d7281\n/);
  assert.doesNotMatch(text, /Выкатить на тестовую среду/);
});

test("a deployment carrying an older build than the part's newest is updated, not sent for a merge", () => {
  const dep = (pins) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 7281, url: "d7281", head: "VCST-1-qa-deployment", state: "OPEN", pins });
  const plan = { ready: true, builds: [{ pr: "u1", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-2785-08dc-08dc66a0.zip" }], suggested: "qa" };
  const part = pr({ url: "u1", review: null });
  const stale = status([part, dep(["vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"])], "ru", { deploy: plan }).text;
  assert.match(stale, /В выкатке на qa старая сборка: заменю её на новую/);
  assert.match(stale, /Делаю сам, от тебя ничего не нужно:\n- обновляю выкатку на qa: в ней старая сборка — FE часть; когда откроется новая, попрошу её влить\./);
  assert.doesNotMatch(stale, /Влейте|Влей обновление/);
  const building = status([part, dep(["vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"])], "ru", { deploy: { ...plan, ready: false } }).text;
  assert.match(building, /➡️ \*\*Что дальше:\*\* пока ничего не нужно: новая сборка ещё собирается, потом обновлю выкатку на qa\./);
  const fresh = status([part, dep(["vc-theme-b2b-vue-2.65.0-pr-2785-08dc-08dc66a0.zip"])], "ru", { deploy: plan }).text;
  assert.match(fresh, /Влей обновление qa, чтобы задача попала на среду: .*Если GitHub не даёт, отправь разработчикам:/);
});

test("keys, the checks of a failed PR and stacked-on parts are links, and blocks are apart", () => {
  const a = pr({ number: 10, url: "https://github.com/o/r/pull/10", draft: true });
  const b = pr({ number: 11, url: "https://github.com/o/r/pull/11", head: "feat/b", base: "feat/a", createdAt: "2026-12-16T10:00:00Z",
    checks: { total: 2, failed: 1, running: 0 }, failedChecks: [{ name: "ci", url: "https://github.com/o/r/actions/runs/1" }] });
  const { text } = status([a, b], "ru", { jira: { title: "T", url: "https://jira.example/browse/VCST-1" } });
  assert.match(text, /^\*\*\[VCST-1\]\(https:\/\/jira\.example\/browse\/VCST-1\) — T\*\*/);
  assert.match(text, /упали \[проверки\]\(https:\/\/github\.com\/o\/r\/pull\/11\/checks\)/);
  assert.match(text, /стоит на: \[FE часть 1\]\(https:\/\/github\.com\/o\/r\/pull\/10\)/);
  assert.match(text, /можно отдавать на ревью\n\n🔴/);
});

test("the plain sentence on what the task does stands in for the Jira title", () => {
  const jira = { title: "Configurable products: new product page configurator: new look, long option lists", about: "Новый вид конфигуратора на странице товара", url: "https://jira.example/browse/VCST-1" };
  const { text } = status([pr({})], "ru", { jira });
  assert.match(text, /^\*\*\[VCST-1\]\(https:\/\/jira\.example\/browse\/VCST-1\) — Новый вид конфигуратора на странице товара\*\*/);
  assert.doesNotMatch(text, /Configurable products/);
});

test("approval is read from the reviews when the repository gives no decision, and approved is not yet mergeable", () => {
  const p = normalizePr({ number: 273, state: "OPEN", repository: { nameWithOwner: "VirtoCommerce/vc-test-automation-framework" }, reviewDecision: null, latestReviews: { nodes: [{ state: "APPROVED" }] } });
  assert.equal(p.review, "APPROVED");
  assert.equal(normalizePr({ number: 1, state: "OPEN", repository: { nameWithOwner: "o/r" }, latestReviews: { nodes: [{ state: "APPROVED" }, { state: "CHANGES_REQUESTED" }] } }).review, "CHANGES_REQUESTED");
  const { text } = status([pr({ review: "APPROVED" })], "ru");
  assert.match(text, /Всё одобрено: дальше задачу проверяют целиком на тестовой среде, потом вливают/);
  assert.doesNotMatch(text, /можно вливать|Напомнить команде/);
});

test("each part is told in one plain line when the agent wrote one", () => {
  const p = pr({ url: "https://github.com/VirtoCommerce/vc-module-x-cart/pull/162", repo: "VirtoCommerce/vc-module-x-cart", number: 162, title: "feat(VCST-1): Add optionsPrice to the configured line item" });
  const { text } = status([p], "ru", { jira: { about: "Цена опций", parts: { [p.url]: "считает цену выбранных опций в корзине" } } });
  assert.match(text, /\[vc-module-x-cart #162\]\([^)]+\) — считает цену выбранных опций в корзине/);
  assert.doesNotMatch(text, /optionsPrice/);
});

test("the status says who moves next and what the operator does", () => {
  const today = pr({ createdAt: "2026-12-16T09:00:00Z" });
  assert.match(status([today], "ru").text, /➡️ \*\*Что дальше:\*\* делать ничего не нужно, ждём ревью\. Если за 2 дня никто не посмотрит, статус задачи предложит сообщение команде\./);
  assert.match(status([pr({ createdAt: "2026-12-13T09:00:00Z" })], "ru").text, /Что дальше:\*\* отправь команде сообщение \(сам я писать не могу\):/);
  assert.match(status([pr({ draft: true })], "ru").text, /Что дальше:\*\*\n\nДелаю сам, от тебя ничего не нужно:\n- перевожу из черновика в ревью/);
  assert.match(status([pr({ review: "APPROVED" })], "ru").text, /Что дальше:\*\* всё одобрено, могу протестировать задачу целиком: скажи «запускай тестирование»\./);
  const t = status([today], "ru").text;
  assert.ok(t.indexOf("Коротко") < t.indexOf("Что дальше"));
  assert.equal(t.match(/Что дальше/g).length, 1);
  assert.doesNotMatch(t, /Предлагаю/);
  const end = status([pr({ draft: true })], "ru").text;
  assert.ok(end.lastIndexOf("➡️") > end.lastIndexOf("FE часть — черновик"), "the next step closes the status");
});

test("storefront autotests failing while the task's tests part is open are expected, not a fix", () => {
  const fe = pr({ number: 2780, url: "https://github.com/VirtoCommerce/vc-frontend/pull/2780", checks: { total: 9, failed: 2, running: 0 },
    failedChecks: [{ name: "auto-tests / tests (mysql, opensearch)" }, { name: "auto-tests / auto-tests-result" }] });
  const tests = pr({ repo: "VirtoCommerce/vc-test-automation-framework", number: 273, url: "u273", review: "APPROVED" });
  const { text } = status([fe, tests], "ru");
  assert.match(text, /Автотесты падают — FE часть: так и должно быть, пока не вольют новые тесты задачи/);
  assert.match(text, /→ автотесты ждут новых тестов задачи: их вольют вместе с задачей, тогда проверки пройдут/);
  assert.doesNotMatch(text, /чиню|🔴|упали \[проверки\]/);
  assert.match(text, /Ждёт ревью — FE часть/);
  const lint = { ...fe, failedChecks: [{ name: "lint" }, { name: "auto-tests / auto-tests-result" }] };
  assert.match(status([lint, tests], "ru").text, /чиню упавшие проверки: FE часть/);
  assert.match(status([fe], "ru").text, /чиню упавшие проверки: FE часть/);
});

test("while checks still run, an expected autotest failure is said once and the count shows the running checks", () => {
  const fe = pr({ number: 2780, url: "https://github.com/VirtoCommerce/vc-frontend/pull/2780", checks: { total: 19, failed: 1, running: 6 },
    failedChecks: [{ name: "auto-tests / tests (postgres, opensearch)" }] });
  const tests = pr({ repo: "VirtoCommerce/vc-test-automation-framework", number: 273, url: "u273", review: "APPROVED" });
  const { text } = status([fe, tests], "ru");
  assert.match(text, /проверки идут \(готово 13 из 19\)/);
  assert.doesNotMatch(text, /упало 1 из 19|Проверки ещё идут — FE часть/);
  assert.match(text, /Ждёт ревью — FE часть/);
  assert.match(text, /➡️ \*\*Что дальше:\*\* делать ничего не нужно, ждём ревью/);
});

test("every combination of part states ends in one next step, with nothing undefined in the text", () => {
  const variants = [];
  for (const draft of [false, true])
    for (const review of [null, "APPROVED", "CHANGES_REQUESTED"])
      for (const failed of [0, 1])
        for (const running of [0, 1])
          for (const open of [0, 1])
            for (const mergeState of ["CLEAN", "DIRTY", "BEHIND"])
              for (const created of ["2026-12-16T09:00:00Z", "2026-12-10T09:00:00Z"])
                variants.push({ draft, review, checks: { total: 5, failed, running }, threads: { total: open, open }, mergeState, createdAt: created,
                  failedChecks: failed ? [{ name: running ? "lint" : "auto-tests / tests (mysql, opensearch)" }] : [] });
  const tests = pr({ repo: "VirtoCommerce/vc-test-automation-framework", number: 9, url: "u9", head: "t" });
  for (const v of variants)
    for (const extra of [[], [tests]])
      for (const lang of ["ru", "en"]) {
        const { text } = status([pr(v), ...extra], lang);
        const label = JSON.stringify({ v, tests: extra.length, lang });
        assert.equal((text.match(/➡️/g) ?? []).length, 1, label);
        assert.ok(text.lastIndexOf("➡️") > text.lastIndexOf("→"), `the next step closes it: ${label}`);
        assert.doesNotMatch(text, /undefined|null|NaN|\[object/, label);
        const short = text.slice(text.indexOf("👉"), text.indexOf("\n\n", text.indexOf("👉")));
        assert.match(short, lang === "ru" ? /FE часть|Всё в порядке|Всё одобрено/ : /FE part|All fine|Everything is approved/, `the summary covers the open part: ${label}`);
      }
});

test("a subtask not started says what it waits for, or that it can start on top of the parts it builds on", () => {
  const be = pr({ number: 63, repo: "VirtoCommerce/vc-module-x-order", url: "https://be/63", task: "VCST-3", checks: { total: 5, failed: 1, running: 0 } });
  const fe1 = pr({ number: 2784, url: "https://fe/2784", task: "VCST-4", head: "a" });
  const fe2 = pr({ number: 2785, url: "https://fe/2785", task: "VCST-4", head: "b", base: "a", draft: true, createdAt: "2026-12-16T10:00:00Z" });
  const tasks = [
    { key: "VCST-1", title: "Orders" },
    { key: "VCST-3", title: "Data", needs: [] },
    { key: "VCST-4", title: "Quick reorder", needs: [] },
    { key: "VCST-5", title: "Order by item", needs: ["VCST-3", "VCST-4"] },
    { key: "VCST-6", title: "Mercury", needs: ["VCST-4", "VCST-5"], waits: ["проверку дизайна в Mercury"] },
    { key: "VCST-7", title: "Later" },
  ];
  const { text } = status([be, fe1, fe2], "ru", { tasks, key: "VCST-1" });
  assert.match(text, /^3\. Order by item \(VCST-5\) — не начата, можно начинать: код подзадач 1 и 2, на который она опирается, уже есть$/m);
  assert.match(text, /^4\. Mercury \(VCST-6\) — не начата, ждёт подзадачу 3 и проверку дизайна в Mercury$/m);
  assert.match(text, /^5\. Later \(VCST-7\) — не начата$/m);
  assert.match(text, /Можно начинать подзадачу 3: то, на что она опирается, уже готово/);
  assert.match(text, /Начать подзадачу 3 «Order by item»: построю её поверх: FE часть 2 в подзадаче 2; BE часть \(x-order\) в подзадаче 1 выкачу на тестовую среду, как только починю её сборку, чтобы новый фронт сразу работал с её данными\./);
  assert.doesNotMatch(text, /Начать подзадачу 4/);
});

test("safe moves on the task's own pull requests are done without asking; only the operator's choices are asked", () => {
  const failing = pr({ number: 2, url: "u2", repo: "VirtoCommerce/vc-module-x-cart", checks: { total: 3, failed: 1, running: 0 }, failedChecks: [{ name: "ci" }] });
  const behind = pr({ number: 4, url: "u4", review: "APPROVED", mergeState: "BEHIND" });
  const plan = { ready: true, builds: [{ pr: "u2", kind: "module" }], suggested: "qa" };
  const { text, doing, offers } = status([failing, behind], "ru", { deploy: plan });
  assert.deepEqual(doing.map((d) => [d.what, d.prs]), [["fix", ["u2"]], ["update", ["u4"]]]);
  assert.equal(offers, 1);
  assert.match(text, /➡️ \*\*Что дальше:\*\*\n\nДелаю сам:\n- чиню упавшие проверки: BE часть \(x-cart\);\n- подтягиваю dev: FE часть\.\n\nОт тебя: решения, спрошу по одному:\n\n1\. Выкатить на тестовую среду/);
  assert.doesNotMatch(text, /Починить|Подтянуть dev/);
  const en = status([failing, behind], "en", { deploy: plan }).text;
  assert.match(en, /I'm doing these myself:\n- fixing the failed checks in the BE part \(x-cart\);\n- updating the FE part from dev\.\n\nFrom you: decisions, I'll ask one at a time:/);
});

test("a draft stacked on an open part is not sent for review on its own", () => {
  const a = pr({ number: 10, url: "https://github.com/o/r/pull/10", head: "feat/a" });
  const b = pr({ number: 11, url: "https://github.com/o/r/pull/11", head: "feat/b", base: "feat/a", draft: true, createdAt: "2026-12-16T10:00:00Z" });
  const { text, doing } = status([a, b], "ru");
  assert.deepEqual(doing, []);
  assert.match(text, /→ черновик, пока не вольют: FE часть 1; потом уйдёт на ревью/);
  assert.doesNotMatch(text, /Готово к ревью|перевожу/);
});

test("subtasks ready for a test environment are one deployment offer", () => {
  const tasks = [{ key: "VCST-2", title: "A" }, { key: "VCST-3", title: "B" }];
  const prs = [
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "x62", task: "VCST-2" }),
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 63, url: "x63", task: "VCST-3", head: "feat/c" }),
  ];
  const deploys = { "VCST-2": { ready: true, builds: [{ pr: "x62" }] }, "VCST-3": { ready: true, builds: [{ pr: "x63" }], suggested: "qa" } };
  const { text, offers } = statusText({ key: "VCST-1", jira: { title: "S" }, prs, lang: "ru", now: NOW, tasks, deploys });
  assert.equal(offers, 1);
  assert.equal(text.match(/Выкатить на тестовую среду/g).length, 1);
  assert.match(text, /Выкатить на тестовую среду: BE часть \(x-order\) в подзадаче 1, BE часть \(x-order\) в подзадаче 2\. Сборки готовы, проверки прошли\. В прошлый раз была qa/);
});

test("one deployment of the whole story is recognised for every subtask it carries", () => {
  const tasks = [{ key: "VCST-2", title: "A" }, { key: "VCST-3", title: "B" }];
  const prs = [
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "x62", task: "VCST-2" }),
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 63, url: "x63", task: "VCST-3", head: "feat/c" }),
    pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-1-qa-deployment", pins: ["VirtoCommerce.XOrder_3.1.0-pr-62-a.zip"] }),
  ];
  const plans = (file62, file63) => ({
    "VCST-2": { ready: true, builds: [{ pr: "x62", id: "VirtoCommerce.XOrder", file: file62 }] },
    "VCST-3": { ready: true, builds: [{ pr: "x63", id: "VirtoCommerce.XOrder", file: file63 }] },
  });
  const fresh = statusText({ key: "VCST-1", jira: { title: "S" }, prs, lang: "ru", now: NOW, tasks, deploys: plans("VirtoCommerce.XOrder_3.1.0-pr-62-a.zip", "VirtoCommerce.XOrder_3.1.0-pr-62-a.zip") });
  assert.equal(fresh.text.match(/Влей обновление/g).length, 1);
  assert.doesNotMatch(fresh.text, /Выкатить на тестовую среду/);
  const stale = statusText({ key: "VCST-1", jira: { title: "S" }, prs, lang: "ru", now: NOW, tasks, deploys: plans("VirtoCommerce.XOrder_3.1.0-pr-62-b.zip", "VirtoCommerce.XOrder_3.1.0-pr-63-c.zip") });
  // Subtask 2's older x-order build is replaced; subtask 3 builds the same module in another pull request, so it is
  // not pushed into that deployment: one environment runs one build of a module.
  assert.deepEqual(stale.doing.map((d) => [d.what, d.prs, d.deployment]), [["deployStale", ["x62"], "d9"]]);
  assert.doesNotMatch(stale.text, /Влей обновление/);
  assert.equal(stale.text.match(/В выкатке на qa старая сборка/g).length, 1);
});

test("a deployment's pins are read from the storefront URL and the modules' blob names", () => {
  const diff = `+  "URL": "https://x.blob.core.windows.net/packages/vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"
-  "URL": "https://x.blob.core.windows.net/packages/old.zip"
+          "BlobName": "VirtoCommerce.XOrder_3.1022.0-pr-63-4ca9.zip"
           "BlobName": "VirtoCommerce.XCart_3.1052.0-pr-162-792c.zip"`;
  assert.deepEqual(pinsOf(diff), ["vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip", "VirtoCommerce.XOrder_3.1022.0-pr-63-4ca9.zip"]);
});

test("the digest is facts per task with full names, and no next step", () => {
  const failing = pr({ number: 2, url: "u2", repo: "VirtoCommerce/vc-module-x-cart", checks: { total: 3, failed: 1, running: 0 }, failedChecks: [{ name: "ci" }] });
  const long = "Новый вид конфигуратора на странице товара: длинные списки опций с фильтрами и выбор количества";
  const a = status([failing], "ru", { jira: { title: "Cart", about: long, url: "https://j/VCST-1", status: "In review" } }).digest;
  const waiting = pr({ createdAt: "2026-12-13T09:00:00Z", url: "u9" });
  const b = statusText({ key: "VCST-9", jira: { about: "Подсветка зоны", url: "https://j/VCST-9" }, prs: [waiting], lang: "ru", now: NOW }).digest;
  const c = statusText({ key: "VCST-5", jira: { about: "Новая задача" }, prs: [], lang: "ru", now: NOW }).digest;
  const { text } = digestText({ items: [a, b, c], lang: "ru" });
  assert.match(text, new RegExp(`^\\*\\*Твои задачи:\\*\\* 3 в работе\\.\\n\\n1\\. 🔴 \\[${long}\\]\\(https://j/VCST-1\\) \\(VCST-1\\) · Jira: In review\\n   - Падают проверки — BE часть \\(x-cart\\)\\n`));
  assert.match(text, /2\. 🟡 \[Подсветка зоны\]\(https:\/\/j\/VCST-9\) \(VCST-9\)\n   - На ревью 3 дня — FE часть/);
  assert.match(text, /3\. ⚪ Новая задача \(VCST-5\)\n   - PR пока нет$/);
  assert.doesNotMatch(text, /➡️|Что дальше|чиню|Делаю сам|От тебя|…/);
  assert.match(digestText({ items: [], lang: "ru" }).text, /Задач в работе у тебя нет/);
});

test("a story in the digest says how its subtasks stand", () => {
  const tasks = [{ key: "VCST-2", title: "A", needs: [] }, { key: "VCST-3", title: "B", needs: ["VCST-2"] }, { key: "VCST-4", title: "C", needs: ["VCST-3"] }];
  const prs = [pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "x62", task: "VCST-2" })];
  const d = statusText({ key: "VCST-1", jira: { about: "История" }, prs, lang: "ru", now: NOW, tasks, deploys: {} }).digest;
  assert.deepEqual(d.facts.slice(0, 3), ["Подзадачи: в работе 1, не начато 2", "Можно начинать подзадачу 2: то, на что она опирается, уже готово", "Подзадача 3 ждёт подзадачу 2"]);
});
test("subtasks building the same module are separate deployments, and builds already on an environment are not offered", () => {
  const tasks = [{ key: "VCST-2", title: "A" }, { key: "VCST-3", title: "B" }, { key: "VCST-4", title: "C" }];
  const prs = [
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "x62", task: "VCST-2" }),
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 63, url: "x63", task: "VCST-3", head: "feat/c" }),
    pr({ repo: "VirtoCommerce/vc-module-order", number: 519, url: "o519", task: "VCST-4", head: "feat/d" }),
  ];
  const deploys = {
    "VCST-2": { ready: true, builds: [{ pr: "x62", id: "VirtoCommerce.XOrder", file: "X_62.zip" }] },
    "VCST-3": { ready: true, builds: [{ pr: "x63", id: "VirtoCommerce.XOrder", file: "X_63.zip" }] },
    "VCST-4": { ready: true, builds: [{ pr: "o519", id: "VirtoCommerce.Orders", file: "O_519.zip" }] },
  };
  const apart = statusText({ key: "VCST-1", jira: { title: "S" }, prs, lang: "ru", now: NOW, tasks, deploys });
  assert.equal(apart.text.match(/Выкатить на тестовую среду/g).length, 2);
  assert.match(apart.text, /Выкатить на тестовую среду: BE часть \(x-order\) в подзадаче 1, BE часть \(order\) в подзадаче 3\./);
  assert.match(apart.text, /отдельная выкатка/);
  const merged = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-3-qa-deployment", state: "MERGED", pins: ["X_63.zip"] });
  const there = statusText({ key: "VCST-1", jira: { title: "S" }, prs: [...prs, merged], lang: "ru", now: NOW, tasks, deploys });
  assert.equal(there.text.match(/Выкатить на тестовую среду/g).length, 1);
  assert.doesNotMatch(there.text, /в подзадаче 2\. Сборки/);
});

test("a story with several storefront parts: the part stacked on the earlier one carries it", () => {
  const tasks = [{ key: "VCST-2", title: "A" }, { key: "VCST-3", title: "B" }];
  const fe10 = pr({ number: 10, url: "f10", task: "VCST-2" });
  const fe11 = pr({ number: 11, url: "f11", task: "VCST-3", head: "feat/b", base: "feat/a" });
  const plans = {
    "VCST-2": { ready: true, builds: [{ pr: "f10", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-10-a.zip" }] },
    "VCST-3": { ready: true, builds: [{ pr: "f11", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-11-b.zip" }] },
  };
  const dep = (state) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-1-qa-deployment", state, pins: ["vc-theme-b2b-vue-2.65.0-pr-11-b.zip"], storefront: "https://qa-storefront.example/" });
  const open = statusText({ key: "VCST-1", jira: { title: "S" }, prs: [fe10, fe11, dep("OPEN")], lang: "ru", now: NOW, tasks, deploys: plans });
  assert.equal(open.doing.filter((d) => d.what === "deployStale").length, 0, "not stale: subtask 2's storefront is in subtask 3's");
  assert.equal(open.text.match(/Влей обновление qa/g).length, 1);
  const merged = statusText({ key: "VCST-1", jira: { title: "S" }, prs: [fe10, fe11, dep("MERGED")], lang: "ru", now: NOW, tasks, deploys: plans });
  assert.doesNotMatch(merged.text, /Выкатить на тестовую среду/, "nothing offered again: both are on the environment");
  assert.match(merged.digest.facts.join("\n"), /Посмотреть можно на: \[qa\]\(https:\/\/qa-storefront\.example\/\)/);
});

test("a deployment holding another task's build of the module is not ours to replace", () => {
  const dep = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-1-qa-deployment", pins: ["VirtoCommerce.XOrderExtensions_1.0.0-pr-5-a.zip"] });
  const be = pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "x62" });
  const plan = { ready: true, builds: [{ pr: "x62", id: "VirtoCommerce.XOrder", file: "VirtoCommerce.XOrder_3.1.0-pr-62-a.zip" }] };
  const { doing } = status([be, dep], "ru", { deploy: plan });
  assert.equal(doing.filter((d) => d.what === "deployStale").length, 0);
});

test("the summary promises only the move the agent makes", () => {
  const both = pr({ url: "u1", mergeState: "DIRTY", checks: { total: 3, failed: 1, running: 0 }, failedChecks: [{ name: "ci" }] });
  const a = status([both], "ru");
  assert.deepEqual(a.doing.map((d) => d.what), ["conflict"]);
  assert.doesNotMatch(a.text, /выясняю, в чём дело, и чиню/);
  const draft = pr({ url: "u2", draft: true, waitsTests: true });
  const b = status([draft], "ru");
  assert.equal(b.doing.length, 0);
  assert.doesNotMatch(b.text, /отправляю/);
});

test("a task that could not be read stays in the digest", () => {
  const { text } = digestText({ items: [{ key: "VCST-5", title: "Новая задача", url: "https://j/VCST-5", error: true }], lang: "ru" });
  assert.match(text, /1 в работе\.\n\n1\. ❔ \[Новая задача\]\(https:\/\/j\/VCST-5\) \(VCST-5\)\n   - Не получилось прочитать её PR/);
});

test("a deployment of the lower part of a stack is stale once the part on top has a build", () => {
  const lower = pr({ number: 10, url: "f10" });
  const top = pr({ number: 11, url: "f11", head: "feat/b", base: "feat/a" });
  const be = pr({ repo: "VirtoCommerce/vc-module-x-cart", number: 5, url: "x5" });
  const dep = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-1-qa-deployment", pins: ["vc-theme-b2b-vue-2.65.0-pr-10-a.zip", "VirtoCommerce.XCart_3.1.0-pr-5-a.zip"] });
  const plan = { ready: true, builds: [{ pr: "f11", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-11-b.zip" }, { pr: "x5", id: "VirtoCommerce.XCart", file: "VirtoCommerce.XCart_3.1.0-pr-5-a.zip" }] };
  const { doing } = status([lower, top, be, dep], "ru", { deploy: plan });
  assert.deepEqual(doing.map((d) => [d.what, d.prs, d.parts, d.key]), [["deployStale", ["f11"], ["f11", "x5"], "VCST-1"]], "the replacement keeps the module it held");
});

test("branches that point at each other do not hang the status", () => {
  const a = pr({ number: 10, url: "f10", head: "feat/a", base: "feat/b" });
  const b = pr({ number: 11, url: "f11", head: "feat/b", base: "feat/a" });
  const dep = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-1-qa-deployment", pins: ["vc-theme-b2b-vue-2.65.0-pr-10-a.zip"] });
  const plan = { ready: true, builds: [{ pr: "f11", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-11-b.zip" }] };
  assert.ok(status([a, b, dep], "ru", { deploy: plan }).text);
});

test("an open deployment whose parts are merged since still gets its line in what next", () => {
  const tasks = [{ key: "VCST-2", title: "A" }];
  const merged = pr({ number: 10, url: "f10", task: "VCST-2", state: "MERGED" });
  const dep = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 9, url: "d9", head: "VCST-2-qa-deployment", pins: ["vc-theme-b2b-vue-2.65.0-pr-10-a.zip"] });
  const { text } = statusText({ key: "VCST-1", jira: { title: "S" }, prs: [merged, dep], lang: "ru", now: NOW, tasks, deploys: {} });
  assert.match(text, /Влей обновление qa, чтобы задача попала на среду: .*Если GitHub не даёт, отправь разработчикам:/);
});
