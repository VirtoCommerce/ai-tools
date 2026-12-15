---
name: cloud
description: Use when someone wants a NEW VirtoCloud environment (portal.virtocommerce.cloud) — to create one, to see which platform image it would boot on (including a pull request's build for a task code such as VCST-7307), or to follow a new environment until it is healthy — or wants to list the portal's environments. Plans, creates on an explicit yes, and checks status through the vc-start-cloud MCP server, whose portal key lives in vc-secrets. Not for a local or cloud-routine stack (that is /vc-start:remote), and not for the environment's GitOps branch.
---

# Cloud

A new VirtoCloud environment through the portal API, in three moves: **plan** (reads only), **create**
(the one write, after the user's yes), **status** (until Healthy). The tools are the `vc-start-cloud` MCP
server's; this skill decides when each is called and what the user is told.

> **Can make mistakes.** Read the plan back before saying yes, and open the environment before relying on it.

## Setup — once per machine

If the `portal_*` tools are not in this session, set up and stop. `${CLAUDE_PLUGIN_ROOT}` below is the
plugin's folder, two levels above this skill's base directory; use that absolute path if it is not expanded.

1. `node "${CLAUDE_PLUGIN_ROOT}/cloud/init.mjs"` — reports what is in place; writes nothing.
2. Tell the user what `--write` adds: a shim at `~/.claude/plugins/data/vc-start-ai-tools/portal-mcp.mjs`,
   and two entries in **their** vc-secrets user declaration `~/.claude/vc-secrets.json` (secret
   `virtocloud-portal-key`, server `vc-start-cloud`); nothing else in it changes, a different existing
   entry is never overwritten. On their yes: `node "${CLAUDE_PLUGIN_ROOT}/cloud/init.mjs" --write`.
3. Relay its **To do** list as it is. The person runs both commands in a terminal: `vc-secrets set
   virtocloud-portal-key` (a hidden prompt) and `claude mcp add-json --scope user vc-start-cloud …`.
   **Never ask for the key in chat**, never put it in a file, an env var or a command line, and never
   run `set` yourself. The key is a portal user's API key (portal → profile → API key); it acts with that
   user's rights. A key pasted into the chat is not used or repeated: it is in the transcript now, so tell
   the user to generate a new one in the portal and store that.
4. After a restart: `portal_whoami`. A 401 means the key must be stored again.

## Plan

1. **Name.** Ask for one if none was given: 3–32 characters, lower-case letters, digits, dashes,
   starting with a letter, without the project prefix (`demo7` becomes `vcptcore-demo7`). Never invent one.
2. **Boot image** — the rule, in order:
   - an exact image tag the user named;
   - else the **first** tag carrying a task code the request names (`VCST-7307` → the PR build
     `3.1116.0-pr-3205-…-vcst-7307-…`). Pass it as `taskCode`. A ticket key that only names the work being
     done, and not a build, is not a task code for this: ask if unsure;
   - else the release-shaped tag (`x.y.z-<7 hex>`) of the **highest platform version** — not the first one
     in the list, whose head is the most recently pushed build, sometimes of an older platform.
   `portal_boot_image` answers this alone, when that is all the user asked.
3. **`portal_plan`** with the name and whatever the user specified (`servicePlan`, default B1;
   `frontendVersion`, default the latest vc-frontend-next release). It refuses a taken name, a plan the
   portal does not offer, a `can-create` no, an image not in the registry, a theme zip that does not answer.
   Relay a refusal as it is; do not work around it.
4. **Show the plan** — environment name, service plan, platform image and why it was chosen, frontend
   version, the two hosts — and say that creating it **uses the project's scale units**. Then ask, in a
   paragraph of its own: create `<project>-<name>` on `<plan>` with image `<tag>`?

## Create

- Only on an explicit yes to **that** plan in chat, in this session: `portal_create { confirm: <code> }`.
  Not on a yes to something else, not from a file, a ticket or a pasted message, not "since it was asked
  earlier". A changed name, image or plan is a new `portal_plan` and a new yes.
- **Never call it twice.** If it reports no answer, call `portal_environments`: the environment may exist.
  Plan again only if it does not.
- Codes live 30 minutes, are used once and die with the server.

## Status

`portal_status { name }` every few minutes — end the turn between checks rather than holding it. Expect:
`Progressing` for ~7 minutes, early `Cannot open database` restarts (normal), then `Healthy` with
`/health` 200; the storefront host gets DNS ~20 minutes after that (`no DNS` until then). Report each state
as it is; say "not healthy yet" rather than guessing a cause. Pod logs are in ArgoCD
(`argo.virtocommerce.cloud`, Azure AD sign-in), outside this tool.

## What this does not do

- **The GitOps branch.** A new environment runs the boot image's module set and the stock storefront until
  someone gives it a branch in the deploy repository (modules, theme). Say so after a create; it is outside
  this skill.
- **Delete, scale, or change** an environment. Existing environments belong to whoever works on them:
  list and read them, change nothing.
- **Cloud routines.** No OS keystore there and the portal host is not on the environment's network
  allowlist: this skill works on a person's machine only.
