import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanTitle, deployments, kind, lyingOn, normalizePr, signal, statusText, waitingDays } from "./task-status.mjs";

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
  assert.equal(status([asked, broken]).turn, "The author's move: fix 2 failed checks in the FE part 2.");
  assert.equal(status([asked]).turn, "The author's move: answer 1 open comment in the FE part.");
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
  assert.match(text, /➡️ \*\*Что дальше:\*\* отправь команде сообщение \(сам я писать не могу\):\n\n1\. Попросить команду посмотреть: FE часть \(ждёт 3 дня\)\. Сообщение, которое можно отправить:/);
  assert.match(text, /   ```text\n   Привет! Посмотрите, пожалуйста, «new configurator» — ждёт ревью уже 3 дня\.\n   https:\/\/github\.com\/VirtoCommerce\/vc-frontend\/pull\/2780\n   Спасибо!\n   ```/);
  assert.equal(status([pr({})]).offers, 0);
  const quiet = status([pr({ threads: { total: 4, open: 0 } })], "ru").text;
  assert.doesNotMatch(quiet, /замечани|проверки прошли/);
  assert.match(status([pr({ threads: { total: 4, open: 1 }, checks: { total: 9, failed: 0, running: 3 } })], "ru").text, /   проверки идут \(готово 6 из 9\) · 4 замечания, открыто 1/);
});

test("Russian plurals agree with the number", () => {
  const turn = (n) => status([pr({ checks: { total: 30, failed: n, running: 0 } })], "ru").turn;
  assert.equal(turn(1), "Ход автора: FE часть — починить 1 упавшую проверку.");
  assert.equal(turn(3), "Ход автора: FE часть — починить 3 упавшие проверки.");
  assert.equal(turn(11), "Ход автора: FE часть — починить 11 упавших проверок.");
  assert.equal(turn(21), "Ход автора: FE часть — починить 21 упавшую проверку.");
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
  assert.match(text, /🚀 Test environments: \[vcst-dev\]\(https:\/\/d\/6\) — deployment waits for a merge, \[vcst-qa\]\(https:\/\/d\/11\) — deployed/);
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
  assert.match(tested, /Задача проверена: команда вливает и выпускает BE часть \(x-cart\)\. Как только выйдет релиз, поставлю его на среду и обновлю под него фронт/);
  assert.match(tested, /задача проверена — можно вливать/);
});

test("a failed check is named, and one that fails on the base branch too is not the task's to fix", () => {
  const failing = pr({ checks: { total: 6, failed: 1, running: 0 }, failedChecks: [{ name: "ci", onBase: null }] });
  let { text } = status([failing], "ru");
  assert.match(text, /   упали \[проверки\]\(https:\/\/github\.com\/VirtoCommerce\/vc-frontend\/pull\/1\/checks\)\n/);
  assert.doesNotMatch(text, /«ci»/);
  assert.match(text, /Починить упавшие проверки: FE часть\./);
  ({ text } = status([{ ...failing, failedChecks: [{ name: "ci", onBase: "failure" }] }], "ru"));
  assert.match(text, /та же проверка падает и на dev: дело не в этой задаче/);
  assert.doesNotMatch(text, /Починить упавшие проверки/);
});

test("a story explains its subtasks, gives each a numbered section, and lists the ones not started", () => {
  const tasks = [
    { key: "VCST-2", title: "[xAPI] Orders: search by SKU", status: "In review" },
    { key: "VCST-3", title: "[vc-frontend] Orders: quick reorder", status: "In progress" },
    { key: "VCST-4", title: "[vc-frontend] Orders: theme styles", status: "In progress" },
  ];
  const prs = [
    pr({ repo: "VirtoCommerce/vc-module-x-order", number: 62, url: "u62", task: "VCST-2", draft: true }),
    pr({ number: 10, url: "u10", task: "VCST-3", draft: true, createdAt: "2026-12-16T09:00:00Z" }),
    pr({ number: 11, url: "u11", task: "VCST-3", head: "feat/b", base: "feat/a", draft: true, createdAt: "2026-12-16T10:00:00Z" }),
  ];
  const { text } = statusText({ key: "VCST-1", jira: { title: "Reorder" }, prs, lang: "ru", now: NOW, tasks, deploys: {} });
  assert.match(text, /Задачу в Jira разбили на 3 подзадачи — каждая отдельный кусок работы\. PR есть в 2\.\nЕщё не начаты:\n- 3\. «Theme styles» \(VCST-4\)$/m);
  assert.match(text, /---\n\n### Подзадача 1 из 3: Search by SKU\nVCST-2 · Jira: In review/);
  assert.match(text, /### Подзадача 2 из 3: Quick reorder[\s\S]*FE часть 1 — черновик[\s\S]*FE часть 2 — черновик/);
  assert.match(text, /Перевести из черновика в ревью: BE часть \(x-order\) в подзадаче 1, FE часть 1 в подзадаче 2, FE часть 2 в подзадаче 2/);
  assert.ok(text.indexOf("Подзадача 1") < text.indexOf("x-order #62") && text.indexOf("x-order #62") < text.indexOf("Подзадача 2"));
});

test("the summary up front says in a line what is going on", () => {
  const waiting = pr({ createdAt: "2026-12-13T09:00:00Z" });
  assert.match(status([waiting], "ru").text, /👉 \*\*Коротко:\*\* Всё в порядке, ждём ревью — уже 3 дня, стоит напомнить команде/);
  assert.match(status([pr({ createdAt: "2026-12-16T09:00:00Z" })], "ru").text, /\*\*Коротко:\*\* Всё в порядке, ждём ревью\n/);
  const failing = pr({ number: 2, url: "u2", repo: "VirtoCommerce/vc-module-x-cart", checks: { total: 3, failed: 1, running: 0 }, failedChecks: [{ name: "ci" }] });
  const draft = pr({ number: 3, url: "u3", draft: true });
  const { text } = status([failing, draft], "ru");
  assert.match(text, /\*\*Коротко:\*\*\n- Падают проверки — BE часть \(x-cart\): разберусь[^\n]*\n- Можно отдавать на ревью — FE часть/);
});

test("a deployment already waiting for its merge is pushed, not offered again", () => {
  const deployPr = pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 7281, url: "d7281", head: "VCST-1-qa-deployment", state: "OPEN" });
  const plan = { ready: true, builds: [{ pr: "u1", kind: "theme" }], suggested: "qa" };
  const { text } = status([pr({ url: "u1", review: null }), deployPr], "ru", { deploy: plan });
  assert.match(text, /Выкатка на qa ждёт мержа: попросить команду влить её/);
  assert.match(text, /```text\n   Привет! Влейте, пожалуйста, выкатку на qa — хочу проверить задачу на среде\.\n   d7281\n/);
  assert.doesNotMatch(text, /Выкатить на тестовую среду/);
});

test("a deployment carrying an older build than the part's newest is updated, not sent for a merge", () => {
  const dep = (pins) => pr({ repo: "VirtoCommerce/vc-deploy-dev", number: 7281, url: "d7281", head: "VCST-1-qa-deployment", state: "OPEN", pins });
  const plan = { ready: true, builds: [{ pr: "u1", kind: "theme", file: "vc-theme-b2b-vue-2.65.0-pr-2785-08dc-08dc66a0.zip" }], suggested: "qa" };
  const part = pr({ url: "u1", review: null });
  const stale = status([part, dep(["vc-theme-b2b-vue-2.65.0-pr-2785-2210-22100a8e.zip"])], "ru", { deploy: plan }).text;
  assert.match(stale, /Выкатка на qa устарела: в ней старая сборка/);
  assert.match(stale, /Обновить выкатку на qa: в ней старая сборка — FE часть, а в PR уже есть новые изменения\. Заменю её, потом попросим команду влить\./);
  assert.doesNotMatch(stale, /Влейте|ждёт мержа/);
  const building = status([part, dep(["old.zip"])], "ru", { deploy: { ...plan, ready: false } }).text;
  assert.match(building, /➡️ \*\*Что дальше:\*\* пока ничего не нужно: новая сборка ещё собирается, потом обновлю выкатку на qa\./);
  const fresh = status([part, dep(["vc-theme-b2b-vue-2.65.0-pr-2785-08dc-08dc66a0.zip"])], "ru", { deploy: plan }).text;
  assert.match(fresh, /Выкатка на qa ждёт мержа: попросить команду влить её/);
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
  assert.match(status([today], "ru").text, /➡️ \*\*Что дальше:\*\* делать ничего не нужно, ждём ревью\. Если за 2 дня никто не посмотрит, подготовлю сообщение команде\./);
  assert.match(status([pr({ createdAt: "2026-12-13T09:00:00Z" })], "ru").text, /Что дальше:\*\* отправь команде сообщение \(сам я писать не могу\):/);
  assert.match(status([pr({ draft: true })], "ru").text, /Что дальше:\*\* скажи «да» — сделаю по порядку, или назови номер:\n\n1\. /);
  assert.match(status([pr({ review: "APPROVED" })], "ru").text, /Что дальше:\*\* проверить задачу целиком: скажи, и я выкачу её на тестовую среду\./);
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
  assert.doesNotMatch(text, /Починить|🔴|упали \[проверки\]/);
  assert.match(text, /Ждёт ревью — FE часть/);
  const lint = { ...fe, failedChecks: [{ name: "lint" }, { name: "auto-tests / auto-tests-result" }] };
  assert.match(status([lint, tests], "ru").text, /Починить упавшие проверки: FE часть/);
  assert.match(status([fe], "ru").text, /Починить упавшие проверки: FE часть/);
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
  assert.match(text, /^- 3\. «Order by item» \(VCST-5\) — можно начинать: опирается на подзадачи 1 и 2, их код уже есть$/m);
  assert.match(text, /^- 4\. «Mercury» \(VCST-6\) — ждёт подзадачу 3 и проверку дизайна в Mercury$/m);
  assert.match(text, /^- 5\. «Later» \(VCST-7\)$/m);
  assert.match(text, /Можно начинать подзадачу 3: то, на что она опирается, уже готово/);
  assert.match(text, /Начать подзадачу 3 «Order by item»: построю её поверх: FE часть 2 в подзадаче 2; BE часть \(x-order\) в подзадаче 1 выкачу на тестовую среду, как только починю её сборку, чтобы новый фронт сразу работал с её данными\./);
  assert.doesNotMatch(text, /Начать подзадачу 4/);
});
