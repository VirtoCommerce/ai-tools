# The whole task tested

A full test of the finished task by the QA team's own flow, `/qa-test` of the ai-tools repository: its risks, the
storefront and the back office, what the change could have broken next to it. It ends with a verdict, a comment in the
ticket and the ticket's documentation. It is long and heavy, so it runs once the task is finished, never as a
way to see how something behaves.

## When

- **Offered once**, when every pull request of the task is approved, its checks are green and no comment is open (the task
  status says "everything is approved"). In a story: a subtask when all of its own are.
- **Asked for directly**, about the whole task or feature: "запускай тестирование", "протестируй всю задачу", "протестируй фичу
  целиком", "отдай в тестирование", "run the QA". No approvals are needed then. When the review still goes on, say it in the
  question: "Ревью ещё идёт: если после него код изменится, тестировать придётся ещё раз."
- **Not this:** "проверь, как работает фильтр", "протестируй кнопку на мобильном", "а что будет, если…". One behaviour you look at yourself in
  the browser pane and answer in a minute. The walk through the ticket's criteria after a deployment (deploy.md, step 6) is not
  this either.
- **Unclear** ("протестируй" and nothing else): one question: "Быстро посмотреть самому, что мы поменяли, или запустить полное
  тестирование задачи?"

A task without a ticket cannot go there: offer the walk through what was agreed instead.

## Before the question (quiet)

1. **Can it run here?** `node "<plugin folder>/skills/setup/doctor.mjs"`, its `extras`, the line `full-testing`. Not ready: one line with what is
   missing and the offer to set it up ([testing-setup.md](../setup/testing-setup.md)), or the message for the QA team below. Never
   test the task yourself in its place and call it tested.
2. **Is the task on an environment?** Every part's newest build, the task's own environment first: deploy.md's `status`. Not there: the
   deployment comes first (deploy.md), and its question says that the testing follows.
3. **The environment for the QA tools.** The task's own one:
   `node "<plugin folder>/bin/test-stand.mjs" prepare <KEY> --qa <ai-tools clone>` prints `env`. A shared one is known there already: its name with
   `_` for `-` (`vcst-qa` is `vcst`); `npm run env:check` in the clone with `TEST_ENV=<env>` confirms it.
4. **Which round.** At most three full tests per task, the QA flow's own limit. After the third, a person decides what is next.

## The one question

Everything the run would ask on the way is asked here, once, in plain words:

> Запустить полное тестирование задачи на <среда>? Это часа полтора-три, пойдёт в соседней сессии, можно заниматься другим. По итогам
> сам напишу результат и документацию в тикет и переведу его в Tested или верну в работу. Найду ошибки не из этой задачи, заведу на
> них отдельные тикеты. Рекомендую да.

Options: "Yes, run it", "Yes, but nothing in Jira", "Not now". The time comes from the journal when it knows better
(`journal.mjs step testing`). The ticket is not the operator's: say whose it is in the same question. The yes covers exactly the
things named in it, this round only.

## Running it

A session of its own ([side-session.md](side-session.md)), with two differences: `cwd` is the ai-tools clone, and the brief is:

- "Read `.claude/commands/qa-test.md` and follow it for `<KEY> <env> --yes`";
- the answers given in advance, word for word from the operator's choice, in the form that file's "Answers given in advance"
  has: `comment`, `status`, `separate tickets`, `docs`: yes or no each; `lifecycle`: later;
- what it may want to know: the pull requests, the ticket's acceptance criteria as agreed with the operator, what was decided on the
  way and differs from the ticket's text, what is known not to work and why, where the test data is;
- anything else that needs a person is asked there in one short plain question in the operator's language, about the shop and not about
  testing; a technical choice it makes itself;
- it changes no code, opens no pull request and deploys nothing: fixing is this session's work;
- its last message is one plain line: works, problems found, or could not be checked and why.

Say it started, with the link. Meanwhile push nothing to the task's pull requests and deploy nothing to that environment: the test
would be about another build. The operator wants a change now: stop that session first.

## What the operator hears

`node "<plugin folder>/bin/test-stand.mjs" result <KEY> --qa <ai-tools clone> --env <env>`, then its `folder`'s `verdict.md` for the why. That text
is for testers: never pass it on, and none of its words (round, lane, risk R-1, fixture, verdict, P2). Say what a shopper or a store
manager meets, the worst first, no more than five, each with a link to the page:

> Протестировал задачу целиком: 24 проверки, 22 прошли.
> ❌ Скидка пропадает, если вернуться из корзины назад. Чиню.
> ❌ На телефоне кнопка «Сохранить» уходит под клавиатуру. Чиню.
> Результат в тикете: <ссылка>. Починю и проверю ещё раз, около часа.

- **`works`:** say so in two lines, with what was not checked if anything was. What follows is deploy.md, "After the task is tested":
  merging is the team's.
- **`problems`:** each of `toFix` is this task's bug and yours. See it with your own eyes first; one you cannot reproduce goes
  back with what you saw, not into the code. One that contradicts what the operator decided is a product question for them. Fix (SKILL.md, phase 4),
  review the fixes ([review.md](review.md), "after the review"), push, and tell the reviewers what changed: their approval was for
  the code before it. Then deploy the new build and ask for the next full test, in one line. `small`: fix the cheap ones in the
  same go, name the rest.
- **`could-not-check`:** what was in the way, in plain words. An environment, a build or data: fix it yourself and run it again; no new question
  when the yes was for this same build. An access: the message for whoever gives it.
- **`unknown`, or no result:** the run stopped half-way. Open its session, say in one line why, and offer to go on.

Problems not from this task are in `separateTickets`: one line with their links, nothing to do about them here.

Write into the task notes: `Tested: <date> <env> <result> <folder>`. Journal: `journal.mjs step testing` when it starts.

## A message for the QA team

When it cannot run on this computer and the operator does not want to set it up, in English:

> <KEY> (<one-line summary>) is ready for testing on <env>: <storefront link>. Pull requests: <links>.

It goes to the QA team's chat. The task then waits for the ticket's status, as the task status shows it.
