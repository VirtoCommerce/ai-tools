# The environment — backend, dev server, sign-in, settings

Used from phase 3 (choosing the backend) and phase 5 (showing the result). No environment address ships in the
plugin, and none ever goes into a commit, a branch name, a PR or a Jira ticket: vc-frontend and ai-tools are public.

## Choosing the backend (once per task, before the first run)

1. Read what the operator used before:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" env
   ```
   It prints a JSON list of addresses, the last used first.
2. Ask which backend this task should use: the remembered addresses as answers, the last one first and recommended,
   plus "Another one". With nothing remembered, ask for the address of the backend they test on (a link that starts
   with `https://`). If they do not know it, that is a missing access: give them the developers' message
   ([asking.md](asking.md)).
3. Remember the choice:
   ```
   node "${CLAUDE_PLUGIN_ROOT}/bin/state.mjs" env-use <url>
   ```
   If it refuses the address (not an http or https link), ask again in plain words.
4. Write `<worktree>/.env.local` with the Write tool, one line:
   ```
   APP_BACKEND_URL=<url>
   ```
   Git ignores this file; it never gets committed. Touch no other `.env*` file.

Switching backends mid-task: repeat the steps above and restart the dev server.

## Certificates (before the worktree's first `yarn dev` or unit-test run)

The dev server serves https with a local certificate kept in the folder's `.certificates/`. A new worktree would make
its own, which the computer does not trust yet. Share one certificate across all worktrees:

- If the main clone has `<repo>/.certificates/`, copy the whole folder (authority and certificate together, never one
  file alone) into the worktree before the first run:
  `cp -R <repo>/.certificates <repo>/.claude/worktrees/<KEY>/.certificates`.
- If it has none yet, the worktree's first run creates one and the computer asks once to trust it. Warn the operator
  first: "Your computer will ask whether to trust a local certificate. This is safe and only for your own machine:
  please confirm." Afterwards copy the worktree's `.certificates` folder to `<repo>/.certificates`, so later
  worktrees reuse it and the question never comes back.

## Dev server, one per worktree

- Port: the first free one from 3100 upward. Start it in the background (the Bash tool's background mode) with
  `--strictPort`, so a busy port fails at once instead of moving silently:
  ```
  cd <repo>/.claude/worktrees/<KEY> && yarn dev --port 3100 --strictPort
  ```
  If the output says the port is in use, try 3101, then 3102, and so on. Wait until the output shows the local
  address, then use `https://localhost:<port>`. Write the port into the task notes.
- Reuse the same server for the whole task. If it stopped, start it again on the same port. Restart it after
  changing `.env.local` or installing dependencies.
- A failure in its output (a build error, the backend unreachable) is yours to fix or explain; tell the operator only
  what it means for them, in one sentence ("The test store does not answer right now; I'll try again in a few
  minutes.").
- Stop it when the task is finished (SKILL.md, "Finishing").

## Signing in

You never type a password. When a page needs a signed-in user, open it in the browser pane and ask: "Please sign in
here with the test account you use for this store, then tell me." The pane keeps the sign-in for later runs on the
same environment. A role the task needs (for example a B2B organization admin) that their account does not have is a
missing access: ask for it with the developers' message ([asking.md](asking.md)); never fake the role in the code.

## Environment settings

When the feature is invisible without a store or module setting:

1. Explain in one or two plain sentences what you will switch, where, and why, and that the environment is shared
   when it is: "To show the new filter I need to turn on 'Product filters' in the test store's settings. Other people
   use this store too, so I'll ask you to switch it back when we're done. May I?"
2. Change it **only after a yes**, and change nothing else. Use the platform's tools when they are connected,
   otherwise the platform's admin pages in the browser pane (sign-in as above).
3. Write what you changed and its old value into the task notes.
4. When the task no longer needs it, ask whether to switch it back, and do so on a yes.

A setting you are not allowed to change (no rights, or the operator says no) is a missing access, not a reason to
fake the setting in the code. If the feature depends on a setting, the PR's **Settings** section names it and its
default.
