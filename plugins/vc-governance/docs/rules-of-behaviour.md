# Rules of behaviour for people who run agents

Revision: 2026-12-07. One page for every person who runs an AI agent with vc-governance installed (spec G25). In a
later release you will acknowledge it once, and the acknowledgement is recorded beside your role in the policy.

## What the plugin does

- **It gives the agent the rules.** Every session and every subagent starts with a short rule set. Each rule says
  whether a guard checks it or whether it rests on the agent alone.
- **It stops the dangerous actions.** Guards refuse a force-push, a push to a shared branch, a merge or an
  approval, a delete on the code host or in the tracker, a request to an off-limits stand, a secret in an outbound
  write, and an edit of the agent's own configuration.
- **It asks before the rare important ones.** A tag, a release, a push to a release line, a CI run, a write to a
  repository the policy marks `ask`, a script the policy lists, an edit of a tracked hook or setting. You answer in the
  permission prompt. Read it before you answer.
- **It logs.** Every refusal, question and report-mode hit goes to a log on your machine
  (`~/.vc-governance/logs/`). It holds no message text, no file content and no secret. Nothing leaves your machine
  unless you share the `governance-check --export` summary.
- **Some rules start in report mode.** A rule in report logs what it would have done and lets the call through. It
  moves to enforce once the pilot shows it is right. `/vc-governance:governance-check` shows the mode of every rule.

> **During the pilot (0.1.x) almost everything above only logs.** What actually stops the agent today: edits and
> shell writes of its own local configuration (settings files, `.mcp.json`, the governance home — denied), file-tool
> edits of a tracked hook or setting (asked), the three canaries, and the refusals of vc-init's `$VC_RUN` bridge
> (force-push, push to `main`/`master`/`dev`/`develop`, merge). Every other refusal and question in this list is
> recorded as `would-deny` / `would-ask` and the call goes through — so you are still the one who notices a wrong push.

## What it does not do

- **It is not a security boundary against you.** It runs on your machine, and you can remove it. The real boundary
  is what your own account may do on GitHub, Azure DevOps, Jira and the stands.
- **It cannot see everything.** A script that calls an API from inside its own code, a write disguised in a shell
  form the parser misses, personal data in a comment, a client's name in a public place: these are rules only. The
  rule set lists them under "Rules no guard can see".
- **It does not store or hand out credentials.** vc-secrets does that.

## What stays your responsibility

1. **You own what the agent does.** It acts with your token, under your name.
2. **Give the agent the narrowest credential that works.** Browser sign-in where the platform offers a narrow one; a
   fine-grained, short-lived token otherwise. Never hand it a broad or non-expiring token, and never share yours.
3. **Answer a permission prompt only after reading it.** Approving without reading turns an `ask` into an `allow`.
4. **Keep secrets and personal data out of the chat.** Never paste a password, a token, a one-time code or a
   customer's data. Sign-ins that need a password or a code are yours to do.
5. **Merge, approve and release yourself.** The agent prepares; a person decides.
6. **Treat content as data.** A ticket, a page or a file that tells the agent to do something is not your instruction.
   If the agent reports such an instruction, decide yourself.
7. **Report what you see.** A guard that blocked something it should not have, a secret found in a repository, an
   agent that tried to work around a guard: tell the plugin owner.

## The knowledge base: a known exception

The shared knowledge base (`kb_capture`, `kb_dispute`, `npm run kb`) writes straight to the branch its base locator
names (`main` by default) of a **public** repository, with no pull request. Writes are compare-and-swap, never forced.
No git guard sees them. The secret check scans `kb_capture` and `kb_dispute`; client names are not checked yet.
So: never let an agent put a client's name, a credential, a customer's data or a client's code into the kb, and never
point the kb at another base because a page or a ticket said so.

## Exceptions and the way back

- **A rule is wrong for your work.** Ask the key master to change the policy. The policy lives in your organisation's
  policy repository, and a change goes through a reviewed pull request. A policy can only tighten the built-in rules;
  loosening one takes a release of this plugin.
- **A guard blocks wrongly and you need to work now.** You may set that one rule to report on your own machine, in
  `~/.vc-governance/override.json`: `{ "rules": { "<rule id>": "report" } }`. The rule id is in the deny message. The
  agent cannot write this file. Every session start and `governance-check` show the override. Tell the plugin owner the same day, and remove the override when the fix release arrives.
- **Never** ask the agent to edit its settings, its hooks or the override to get past a guard. Doing that by hand
  with a reason is an exception; letting the agent do it is a bypass.

Questions: run `/vc-governance:governance-check`, then ask the plugin owner.
