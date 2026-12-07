# agent-governance

This repository holds the agent policy for every code repository of the organisation: `policy.json`
(`virto-agent-governance/1`, schema in the vc-governance plugin: `schema/policy.schema.json`). The vc-governance plugin
reads the server's copy of it at the start of every Claude Code session and applies it on top of its built-in floor.

The policy can only **tighten** the floor. It may add protected branches, replace the agent branch prefixes (never with
one that can name a protected branch or a release line), mark repositories `ask` or `deny`, list scripts that ask,
make an environment stricter, and move rules from report to enforce. It cannot switch a floor rule off, remove a
protected branch or make a stand laxer: a policy that tries is refused as a whole, and the floor applies. Loosening the
floor takes a release of the plugin.

No secrets in this repository — only coordinates and decisions.

## Who may change it

- **Key master** and **deputy** are the code owners (`CODEOWNERS`, or the required reviewer group on Azure Repos). Every
  change is a pull request that one of them approves; the key master's own change needs the deputy.
- **Everyone who runs an agent** gets **read** access only, and nothing more. The agent itself can never change the
  policy: its token reads this one repository and nothing else.

## Set it up (the key master, once, about an hour)

1. Create a **private** repository from this template.
2. Protect the default branch:
   - **GitHub:** Settings → Rules → Rulesets → New ruleset → *Import a ruleset* → `github-ruleset.json`. It requires a
     pull request with a code owner's review, approval of the most recent push by someone other than its pusher,
     dismissal of earlier approvals on a new push, blocks force-push and deletion, and has no bypass list (admins
     included). Importing a ruleset needs an admin of the repository. On a private repository rulesets and required
     code-owner reviews need GitHub Team or Enterprise; on GitHub Free they cannot be enforced. The plugin
     cannot see a repository's protection, so nothing warns about it: the key master checks it.
   - **Azure Repos:** follow `azure-repos-branch-policy.md`.
3. Replace the placeholders in `CODEOWNERS` with the handles of the key master and the deputy.
4. Fill in `policy.json` (the template uses `example.com` values) and merge it through a reviewed pull request.
5. Give everyone who runs an agent read access.

## Point a code repository at it (once per code repository)

Commit `.claude/vc-governance.json` in the code repository, through a reviewed pull request: <!-- doclint:may-not-exist -->

```json
{ "policy": { "url": "https://github.com/example-org/agent-governance", "ref": "main", "path": "policy.json" } }
```

`url` is the https URL of this repository (`https://github.com/<owner>/<repo>`, or
`https://dev.azure.com/<org>/<project>/_git/<repo>`); `ref` is the branch to read (omit it for the default branch);
`path` defaults to `policy.json`. The agent asks before it changes this file.

## Each person, once per machine (minutes)

The fetch runs as a vc-secrets task declared in your **user** declaration file, `~/.claude/vc-secrets.json`, so no
repository can change what it runs. `/vc-governance:governance-check` prints the exact block for your machine; its shape:

```json
{
  "secrets": { "vc-governance-policy-token": { "backend": "local" } },
  "tasks": {
    "vc-governance-policy": {
      "command": "node",
      "args": ["<your home>/.vc-governance/bin/fetch-policy.mjs"],
      "env": { "VC_GOVERNANCE_POLICY_TOKEN": "secret:vc-governance-policy-token" }
    }
  }
}
```

Then store the token yourself, in a terminal: `vc-secrets set vc-governance-policy-token`.

- **GitHub:** a fine-grained personal access token with **Contents: read** on this repository only, at most 90 days,
  separate from any token used for code repositories.
- **Azure Repos:** the Entra sign-in vc-secrets performs, with the Code (read) scope.

## What a session shows

The start message names the policy in force (its revision and commit) or says that the built-in floor is in force, and
why a fetch failed: `no vc-secrets` (the launcher was not found), `no token` (nothing stored), `no access` (the token does
not cover this repository), `offline` (network error or timeout), `invalid` (the plugin refused the policy — the last
fetched one stays in force), or a cache older than 7 days.
