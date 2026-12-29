# Phase 1 — take the task

Jira is reached only through the Atlassian connector (tools named like `getJiraIssue`, `searchJiraIssuesUsingJql`,
`editJiraIssue`, `transitionJiraIssue`, `createJiraIssue`), Figma only through the Figma connector. If a connector is
not connected, ask the operator to connect it in the app's connector settings ([asking.md](asking.md)); never read
Jira or Figma some other way. Everything you write to Jira is in **English**, whatever language the operator uses.

## Resuming

As soon as the ticket key is known (a link, or a ticket picked from the search), look for
`<repo>/.claude/worktrees/<KEY>` in the frontend clone and, when the ticket or notes name a module, in that module's
clone (a task in parts: part 1's folder, whose notes name the current part). If it exists, the task is resuming: read
`<worktree>/.claude/tmp/task-notes.md` and jump to the stage it records, in the current part's worktree. An
`Env:` line names the task's own environment; `state.mjs task-env <KEY>` has it too. Tell the
operator first, in one or two sentences, where the task stands and what comes next ("The PR is in review and has
two comments; one is about the button text and needs your choice"). Skip
re-reading the ticket, the phase 2 questions and the split offer; sync the branch once per pull-request.md, "Staying
in sync". Otherwise carry on below.

When the operator asks to continue without naming the task, run `node "<plugin folder>/bin/state.mjs" flow`, read
the task notes of the worktrees it lists, and offer those tasks (key and one-line summary) as answers; a pick
continues as above.

## A Jira link

1. Take the key from the link (`VCST-1234`).
2. Read the **whole** issue: all fields with their names (the field list `*all`, names expanded), not the default
   set. VCST keeps the acceptance criteria in a custom field named like "Acceptance Criteria"; find it by its name.
   Read the summary, description, acceptance criteria, comments, linked issues (a parent, a "blocked by"), and the
   attachments the connector shows. If a screenshot attached to the ticket matters and you cannot see it, ask the
   operator to paste it into the chat.
3. Figma links in the description, comments or attachments: open each through the Figma connector (the frame's
   screenshot and design context). A Figma file you cannot open is a missing access ([asking.md](asking.md)).
   Claude Design prototypes (`claude.ai/artifact/…`, `claude.ai/design/…` links): open each in the browser pane at
   the state the ticket points to (the link's `#…` part, or the steps it names); when claude.ai shows its sign-in page
   there, ask the operator to sign in to claude.ai there with their own account, then carry on. Look at every state the
   task touches and write each in the task notes as `Design: <link> — <state> — <what it shows>`: layout, spacing,
   colours, texts, states. A prototype is the designer's intent made with AI, not a spec: the ticket's text wins
   where they differ, and what looks like a slip (a colour outside the theme, a hand-built control instead of a kit
   one) is a product question for the operator, not something to copy. Comparing the built page with the prototype
   side by side is asked before the work ([asking.md](asking.md), "Before the work") and done by visual-check at
   phase 5. Asked in two or three short plain lines: what, how long, what they get. "Сравнить страницу с прототипом из Claude Design? Открою их рядом и
   сверю отступы, цвета и состояния, займёт минут 5–10. Покажу, где отличается, и поправлю." Without a yes,
   visual-check runs without the prototype.
4. Continue with "Taking the ticket".

## Plain words

1. First ask whether a ticket already exists: it may have been filed and forgotten. Search open VCST issues that look
   like the same task, for example
   `project = VCST AND statusCategory != Done AND text ~ "<two or three key words>" ORDER BY updated DESC`, and offer
   up to four as answers ("VCST-1234: <summary>"), plus "None of these: it's new" and "I have a link". A ticket picked
   or linked continues as "A Jira link".
2. No ticket: keep going with phase 2 on the operator's words, screenshots and Figma links, and file the ticket at the
   end of phase 2 ("Filing a ticket"), before any branch exists.

## Filing a ticket

- Project VCST. The issue type follows the task: a defect is **Bug**; anything else is **Story** (new behaviour a
  user sees) or **Task** (everything else), whichever the project offers. Read the project's issue types and each
  type's required fields from Jira's create metadata at run time; never assume them.
- Fill the required fields from the conversation. Ask the operator only for content you cannot know, in product
  terms ("Which release should this go into?"), with your recommendation.
- Summary and description in English, in the team's shape: a **Bug** has steps, actual and expected; a **Story**
  has what the user gets and the acceptance criteria from phase 2; a **Task** has what changes, why, and when it is
  done. No environment address, account or customer name: the public PR links to it.
- The operator's screenshots belong on the ticket. If the connector cannot attach files, open the new ticket in the
  browser pane (environment.md, "The browser pane") and ask in one sentence: "Please drag your screenshot onto the ticket I just opened."
- Tell the operator in one line: "I filed VCST-1234 for this: <summary>." Then "Taking the ticket".

## Taking the ticket

The ticket follows the work. At the start:

- Find who the operator is in Jira (the connector's current-user info).
- **Unassigned, or already the operator's:** assign it to the operator and move it to **In Progress** (read the
  issue's available transitions and take the one that leads to In Progress; if it is already there, do nothing),
  and add the label `ai-factory` to it (keep its other labels): the factory's tasks are counted by it.
- **Assigned to someone else:** change nothing on it without asking. Ask: "This ticket is assigned to <name>. Shall I
  take it over for you?" (recommend "Yes" only when the conversation shows the operator owns the work). On "no",
  leave the ticket exactly as it is, no transition either, and carry on with the work.
- A Jira edit or transition refused for lack of rights is a missing access: say so plainly and give the developers'
  message ([asking.md](asking.md)); the work itself carries on.
- Moving the ticket to **In Review** is never automatic: pull-request.md asks.
- Never edit, comment on or transition someone else's ticket (including a linked one) without asking first.

## Which repository

vc-frontend unless the task is clearly about a backend module: it names a `vc-module-*` repository, or the change is
in server behaviour, the platform's back office, or a module's own storefront plugin (`StorefrontApp/`). When unsure,
it is vc-frontend: the storefront is what the operator sees. A module task follows [backend.md](backend.md); a task
that needs both repositories runs both flows (SKILL.md, "Backend modules"). With the repository decided, phase 0
(SKILL.md) runs the doctor.

## Backend needed

A frontend task needs a backend change when it asks for data or an action the storefront's API does not offer: a
field, a filter, a query or mutation, a rule the server must enforce, or a module change.

- **Spot it early (here):** note any data or action the task needs that the storefront does not show or do today.
- **Settle it in phase 3, from the code, before telling the operator anything:** look for the field, query or
  mutation in the generated GraphQL types (`client-app/core/api/graphql/types.ts` and
  `client-app/modules/*/api/graphql/types.ts`). They are generated from the backend, so a name missing there is a
  strong sign; before concluding, check whether a released version of the module already serves it (its repository
  and releases on GitHub, read with `gh`). Never invent the API, mock its data or fake it on the client: that is the
  workaround asking.md forbids.
- **A released module version already has it:** the task stays frontend-only, nothing to escalate.
  1. Raise that module's version in `backend-packages.json` to the release that serves it (only that entry).
  2. Make sure the chosen environment runs that version: regenerate the types with the repository's own command
     (`yarn generate:graphql-types`, which reads `APP_BACKEND_URL` from `.env.local`) and check that the field now
     appears. It never appears by editing `types.ts` by hand (the repository's `data-graphql.md` rule). If it does not
     appear, the environment runs an older version: ask the operator for an environment that has it, or give them the
     developers' message asking for the update ([asking.md](asking.md)). Commit the regenerated file as the command
     wrote it; if it changed far more than that module's part, say so in the PR's Description.
  3. Fill the PR's **Backend requirements** with the module and version.
- **When no released version has it:** the task no longer stops here. The module changes too, in the same task:
  find which module owns the data or action (the module whose xAPI serves the nearest existing query or type), and
  run [backend.md](backend.md) on it next to the storefront flow (SKILL.md, "Backend modules"). Only backend.md,
  "When to stop" ends that part, and then as it says. The PR's **Backend requirements** names the module PR or the
  missing piece.
