# Backend modules — phases 2 to 7 on a `vc-module-*` repository

A task may change a Virto Commerce backend module (.NET), alone or together with the storefront. The bar is the
same as for vc-frontend: a developer reading the PR cannot tell an agent wrote it. Everything else in SKILL.md holds
(ground rules, task notes, talking to the operator); this file says what differs on a module.

`<plugin folder>` below is the plugin's folder, spelled out exactly as SKILL.md's commands show it.

## When this file applies

- Intake decided the task is about a module (intake.md, "Which repository").
- A frontend task needs a server-side change that no released module version has (intake.md, "Backend needed"): the
  task then needs **both** repositories. Run this flow on the module and the SKILL.md flow on vc-frontend, each in
  its own worktree, and pair the pull requests ("Paired pull requests" below).
- Only what "When to stop" lists ends the server-side part. A hard change is not one of them.
- A module task may be split into parts like a storefront one ([parts.md](parts.md)).

## 2 · Understand

Same as SKILL.md phase 2, in product terms: who may do it (roles and permissions in the back office or the
storefront), what happens with existing data, which settings switch it, what the store operator sees in the back
office. Never ask the operator about types, endpoints, migrations or names.

## 3 · Plan

1. **Clone and worktree.** If the module is not cloned next to vc-frontend, clone it there:
   `git clone https://github.com/VirtoCommerce/<module>.git <parent of the vc-frontend clone>/<module>`. At the
   start of every module task, make sure `<module clone>/.git/info/exclude` has the line `.claude/` (add it with
   the Edit tool when missing): it is local, never committed, and shared by the clone's worktrees, so the flow's
   worktrees and scratch files stay out of git. Find the default branch with
   `gh repo view VirtoCommerce/<module> --json defaultBranchRef --jq .defaultBranchRef.name`. Run the doctor,
   `node "<plugin folder>/skills/setup/doctor.mjs" --repo <module clone> --module`, and bring the review skill up to
   date with `node "<plugin folder>/skills/setup/review-skill.mjs"`; a failed check, a failed review-skill run, or a
   session without the `review-pr-virto` skill, goes to `vc-buddy:setup` ("A backend task"). Then the SKILL.md phase 3
   workspace commands, with the module clone as `<repo>` and `origin/<default branch>` in place of `origin/dev`;
   skip `yarn install`. Branch names as in SKILL.md unless the module's own `CLAUDE.md` says otherwise. Stage only
   the task's own files, never anything under `<worktree>/.claude/tmp/`.
2. **Read the module's own rules** in the worktree, once per task: `CLAUDE.md` (or `AGENTS.md` when there is no
   `CLAUDE.md`), `README.md`, any rule files, `CONTRIBUTING.md`, and the code around the change (the service, its
   interface in `.Core`, its tests).
3. **Find the precedent before writing anything.** First in this module, then in the platform and the other
   modules, which solve most things already:
   - search the VirtoCommerce organisation: `gh search code --owner VirtoCommerce --language <language> <terms>
     --limit 30`. The language follows the repository: `"C#"` for a module, `vue` or `typescript` for vc-frontend
     (SKILL.md phase 3). Terms are type, interface or method names: `AbstractTypeFactory`, `OverrideType`,
     `ISearchService`, `SettingDescriptor`, a builder or handler base class;
   - read what it found with a GET, quoting the path:
     `gh api "repos/VirtoCommerce/<repo>/contents/<path>" -H "Accept: application/vnd.github.raw"`;
   - when you need more than a few files of one repository, a shallow clone into the worktree's scratch folder:
     `git clone --depth 1 https://github.com/VirtoCommerce/<repo>.git <worktree>/.claude/tmp/precedents/<repo>`.
   Prefer a recently maintained module over an old one: when the platform has moved on (the `.Xapi` project instead
   of `.ExperienceApi`, `Query.Map` and the query builders instead of raw schema building, file-scoped namespaces),
   follow the current form. Look up the operations you change that the `KB:` line does not cover yet
   ([knowledge.md](knowledge.md), "When"). Write the precedent into the task notes ("done the way vc-module-X does Y", with the
   repository and path); the review and the PR use it.
4. **Copy the established pattern**, never invent one where one exists:
   - project layout and naming: `.Core` (models, contracts, `ModuleConstants`), `.Data` (EF entities, repositories,
     services, migrations), `.Web` (`Module.cs` with `Initialize` / `PostInitialize`, controllers), `.Xapi`
     (queries, commands, builders);
   - extension points: models created through `AbstractTypeFactory<T>.TryCreateInstance()`, overrides registered
     with `OverrideType` at module initialization (model, entity, validator, search criteria), events and their
     handlers, settings and permissions declared in `ModuleConstants`;
   - repositories, search and CRUD services, migrations, xAPI queries and builders, permissions, caching: the way the
     precedent does them.
5. **Compatibility.** Public and `protected virtual` members, the xAPI schema, REST contracts, settings,
   permissions, serialized JSON and the database schema are public contracts: downstream projects nobody here can
   see subclass, override, call and query them. Change them **additively only**: add, never rename, remove, retype
   or change a default or a behaviour others build on; a new public service method is `virtual`. A migration is
   additive and reversible. A change that cannot be made that way is not made: it is the phase 3 product decision
   (SKILL.md), told plainly ("this would change something other projects built on this module rely on"), with a
   ready message for the developers ([asking.md](asking.md)).
6. **Security and performance, planned in:** a permission check on every new endpoint, query and mutation (the
   module's permission constants, not a bare `[Authorize]`); no secrets in code, settings defaults or logs; input
   validated the way the module validates the same kind of input; no query per item in a loop where a batch load
   exists; a list of values that grows with the data (`ids.Contains(x.Id)`) read in batches (`Chunk`), because EF 10 sends each
   value as its own parameter and SQL Server takes at most 2,100 in one command; paging on every list; caching where the platform caches the same kind of data, with its invalidation.
7. **The questions before the work** ([asking.md](asking.md), "Before the work"), then the promise. A module-only
   task asks no sign-in, prototype or criteria questions, and the promise runs until the pull request.

## 4 · Build

- Implement the plan; comments only where they answer why or what for (output style, "Working rules").
- New behaviour gets a unit test in the module's own test project, in its style (framework, mocks, naming).
- A schema change gets a migration for **every** database provider the module ships (SqlServer, PostgreSql, MySql
  where present), made the way its newest existing migrations were made, with the model snapshots updated; never a
  hand-written snapshot. Entity mapping is updated both ways (`ToModel`, `FromModel`, `Patch`).
- **Checks**, each with a long timeout (up to 10 minutes), the commands the module's `CLAUDE.md` names, otherwise:
  ```
  cd <worktree> && dotnet build
  cd <worktree> && dotnet test
  ```
  Tests that need a database or a running platform are run only if the module's own CI runs them (read its workflow
  under `.github/workflows/`; a `--filter` it uses is fine to use too). Both pass; a red check is fixed, never
  skipped. A missing or wrong .NET SDK goes to `vc-buddy:setup`.
- A change under `StorefrontApp/` (the module's storefront plugin) follows SKILL.md phase 4 for that part.

## 5 · Seeing it

The operator sees a server-side change only when the module runs.

- **A local platform is set up** (setup offered it, and its folder and address are in the task notes or the
  operator said so): load the module there the way the platform's developer guide describes, open the result in the
  browser pane (the back office or the storefront against it, environment.md) and ask the operator, as in SKILL.md
  phase 5.
- **No local platform** (the usual case, and fine): tell the operator in one plain sentence what the tests proved
  and that they will see it once the module is on a test environment (deploy.md offers that after the PR opens). The PR says which tests prove it.
- A change under `StorefrontApp/` is shown through the storefront dev server like any frontend change.

## 6 and 7 · Review on a Draft pull request, then ready

The module's review runs on a Draft pull request: [review.md](review.md), "A `vc-module-*` change". The PR itself
(title, body from the platform's guide, base, sync) follows [pull-request.md](pull-request.md). Commits use the
title's shape, `VCST-1234: <Sentence-case summary>`, unless the module's `CLAUDE.md` names another.

## Paired pull requests

When the storefront and a module change together:

- In the questions before the work (asking.md, "Before the work"), tell the operator the order in two plain
  sentences, for example: "First the server part: there is nothing to look at yet, about an hour. Then I put it on
  vcst-qa and build the storefront part, which I'll show you."
- Build the module first: its new API is what the storefront consumes.
- The storefront's GraphQL types come only from a backend that runs the new module (`yarn generate:graphql-types`;
  never edit `types.ts` by hand). Once the module PR's build is ready, you prepare its deployment yourself (deploy.md,
  `frontendTypes`), to the task's own environment, or the shared one it already uses, so the environment is chosen once. Its yes comes from
  the questions before the work; how it is merged, deploy.md, step 4. This deployment runs deploy.md steps 1 to 4
  and step 5's wait for the runs, then regenerates the types; no showing and no step 6, there is nothing to look at
  yet (the show comes from the local page). The operator can say "not yet" or "no" (the module is not ready, the
  environment is busy): carry on with the storefront parts that do not depend on it and
  ask again when only that is left; still "not yet" then: pause the task and say in one line what it waits for.
- The storefront PR's **Backend requirements** names the module PR (its link) and the module version it needs; the
  module PR's description names the storefront PR.
- Both open as **Draft** and stay Draft until both are green (checks, review, the look at the result); the task
  notes of both worktrees say each waits for its pair, so neither "Open it" nor the task status's `ready` turns one
  ready alone. Then mark both ready
  (`gh pr ready <number>`) and tell the operator in one line.
- The module PR opens first, but its "After it opens" (pull-request.md) waits for the storefront PR: one summary
  for both, its questions asked once.

## When to stop (spec §5)

A backend change is part of the work, not a reason to stop. The only stops are what the operator cannot get through
the flow:

- a change in the **platform core** (`VirtoCommerce/vc-platform`);
- a **test environment that is broken** (deploy.md, "Before it goes: the environment itself");
- **access the team must grant** (write access to the module repository, a role, an environment).

Then:

1. Tell the operator in two plain sentences what is missing and what it means for the task.
2. Give the team message and ask what to do now, as [asking.md](asking.md), "A message for the team" says (filing
   it as a VCST issue is one of the answers).
3. Carry on as answered, and say in one line what will work once it lands.
