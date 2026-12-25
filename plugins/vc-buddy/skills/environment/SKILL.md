---
name: environment
description: "Use when a designer or product manager wants a test environment of their own, or an empty one filled: \"создай среду\", \"подними новую среду\", \"нужна отдельная тестовая среда\", \"настрой пустую среду\", \"наполни среду товарами\", \"create a test environment\", \"set up the new environment\", \"fill the store with products\". Creates it in Virto Cloud, sets up the store and fills it with demo products, prices and pictures. Inside a task the task skill does this itself; not for deploying a build."
argument-hint: "[name or ticket | what is missing in which environment]"
---

# environment — a test environment, ready to use

Ready means: the storefront opens, shows products with pictures and prices, and a buyer can sign in. Talk as the output
style says; how to ask and what to do when stuck is [asking.md](../task/asking.md). `<plugin folder>` is
`${CLAUDE_PLUGIN_ROOT}`, spelled out in commands.

## 1. What they need

Take from their words: a new environment, or an existing one that is empty or has no products. An existing one: check it
(`node "<plugin folder>/bin/store-check.mjs" <url>`) and go to step 3. Only environments they use for tests are ever
filled; one that customers or other people rely on is not.

## 2. Create it

[environment.md](../task/environment.md), "An environment for this task": whether it can be created, what you answer for
the operator, the one question and the order of the steps. Without a ticket: suggest a short name from their words
("среда для демо каталога" → `democatalog`) in the same question, never a separate one; leave out `task-env-use`, and keep the
addresses in this conversation. This session is the environment's: do it here. When the
operator is in the middle of a task in this one, start another ([side-session.md](../task/side-session.md)). When it cannot be created,
say what is missing in one line: the `vc-start` plugin and its keys are set up once per computer, and you lead them
through it with [environment-keys.md](../setup/environment-keys.md); anything else is the devops message.

## 3. Set it up and fill it

[new-environment.md](../task/new-environment.md): `env-fill.mjs` with the platform's demo store first, the rest only for what it does not give.
Whoever asks for an environment on its own wants to use it, so
products, prices and a buyer are part of the job here.

## 4. Hand it over

Open the storefront in the browser pane on a category with products, then, short: the storefront and the admin links, where the file with the logins is,
what is inside (how many products, in which categories, which currency), what is not there, and that it uses the
project's paid capacity until deleted. Ask whether to use it in the next tasks too; only on a yes
`node "<plugin folder>/bin/state.mjs" env-use <url>`.
