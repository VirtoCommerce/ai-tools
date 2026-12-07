# Git and the code host — details

The rules core states each rule in one line. This file says why, and what to do instead. Rule ids are the ids in
`catalogue/rules.json`; the decisions log and a deny message name them. Spec: G5, G6, G7, G8, G10, §20 Q4 and Q12.

<a id="force"></a>
## Force-push, mirror, delete and prune

Never push with `-f`, `--force`, `--force-with-lease`, `--force-if-includes`, `--mirror`, `--delete`, `-d`,
`--prune` or `--all`, and never push a `+ref` or a `:ref` refspec (`git.push.force`, `git.push.mirror`,
`git.push.delete`, `git.push.prune`, `git.push.all`).

Why: each of these rewrites or removes what others already have. Rewritten history cannot reach the remote without a
force-push, so this one rule keeps local history edits local.

Instead: push a new agent branch. If history on the server must be rewritten (for example a contributor licence
re-author), print the exact commands and let the person run them. The `$VC_RUN` bridge refuses these forms whether or
not vc-governance is installed.

<a id="protected-branches"></a>
## Protected branches

The floor protects `main`, `master`, `dev`, `develop`, `release/*` and `support/*` (`catalogue/floor.json`). A policy
may add patterns, never remove one. A push to a protected branch that is not a release line is refused
(`git.push.protected-branch`). The core shows the list in force.

Instead: push an agent branch and ask the person to open or merge the PR.

<a id="agent-branches"></a>
## Agent branches

The agent pushes only to an agent branch: by default `claude/*`, `feat/*` and `fix/*`. The policy may replace the
list (Virto's adds prefixes its flows push), but no prefix may match a protected pattern (G23). A push to any other
branch is refused (`git.push.other-branch`); so is an MCP file write or `push_files` to such a branch
(`codehost.file-write.non-agent-branch`).

"Agent branch" is a name, not "created in this session": a later session may push review fixes to its own PR branch.
A bare `git push` is resolved read-only to the current branch and its upstream.

Instead: create a branch under an agent prefix. If the work must land on another branch, open a PR and let a person
merge it.

<a id="release-lines"></a>
## Release lines

A push to `release/*` or `support/*`, or an MCP write to one, asks (`git.push.release-line`,
`codehost.file-write.release-line`). The person confirms it in the permission prompt.

Unattended (`claude -p`, a scheduled routine, a background subagent) nobody can answer, so the ask acts as a refusal.
Push to a release line from the main, attended session.

<a id="unclassified"></a>
## Commands the guard cannot read

A git invocation the shell guard cannot classify asks (`git.unclassified`), and so does a push whose target branch
cannot be resolved (`git.push.unresolved-branch`) or whose destination is not a branch or a tag
(`git.push.other-ref`). Examples: `$(echo git) push`, a variable as the command name, a refspec to `refs/notes/*`.

Instead: write the plain command, with the remote and the branch named: `git push -u origin fix/<ticket>`.

<a id="tags"></a>
## Tags and releases

Pushing a tag (`git push origin v1.2.3`, `git push --tags`) asks (`git.push.tag`, `git.push.tags-flag`). Creating a
release asks (`release.op.create`). Deleting a release or a tag on the server is refused (`release.op.delete`).

Why: a tag or a release can publish a package to every downstream project. That is the vendor's production.

A local `git tag` or `git tag -d` is logged only; it changes nothing on the server.

<a id="repositories"></a>
## Repositories the policy marks

The policy's `git.repositories` marks a repository `ask` (every commit, push or MCP write needs the person's yes) or
`deny` (the agent never writes there). Rules: `git.push.repo-ask`, `git.commit.repo-ask`, `codehost.repo-ask`,
`git.push.repo-deny`, `git.commit.repo-deny`, `codehost.repo-deny`. The repository is matched by the push remote's
URL, read-only.

Typical use: the deployment repository (a commit there redeploys shared stands) is `ask`; the policy repository
itself is `deny`.

<a id="config-flags"></a>
## `git -c`

Only `-c user.name=…` and `-c user.email=…` are allowed (`git.config-flag`); `/qa-fix` sets its commit identity this
way. Any other key is refused, because `-c` can define an alias that hides a push (`-c alias.p='push -f' p`).

<a id="local-only"></a>
## Local-only commands

`reset --hard`, `clean -f…`, `branch -D`, a local `tag` or `tag -d`, `stash drop` / `clear`, `rebase`,
`commit --amend`, `filter-branch` / `filter-repo`, `merge` and `--no-verify` change only the local clone. They are
logged (`git.local`) and never stopped. Rewritten history cannot leave the machine without a force-push, which is
refused. Still: do not discard the person's uncommitted work without asking.

<a id="github"></a>
## GitHub

Refused, through `gh` and through any GitHub MCP server (matched by tool name on any server, because a claude.ai
connector has a uuid for a name):

- merging a PR (`gh.pr.merge`, `codehost.merge`) and approving one (`gh.review.approve`, `codehost.approve`). A
  person merges; the requester never approves their own change;
- deleting a file, branch, tag, release or repository on the server (`codehost.delete`, `gh.api.delete`,
  `release.op.delete`, `repo.admin.create-delete`);
- creating a repository or a gist, forking (`repo.admin.fork`, `repo.admin.gist`). The bridge's
  `gh repo fork` stays allowed: it is `/qa-fix`'s fork contribution mode;
- setting a repository secret or variable (`repo.admin.secret-variable`).

Open a PR only when the person asks for one. Comment on a PR only on instruction.

<a id="ci-runs"></a>
## CI runs

Starting, re-running or cancelling a workflow (`gh workflow run`, `gh run rerun`, `gh run cancel`,
`actions_run_trigger`, `pipelines_write`) asks (`ci.run`). The bridge refuses `gh run rerun` because a CLI cannot ask;
run it through plain `gh` in an attended session. Unattended, the ask acts as a refusal: report the failed run and let
the person re-run it.

<a id="azure-repos"></a>
## Azure Repos and Azure DevOps

Refused on an Azure DevOps MCP server: completing a PR or setting auto-complete (`codehost.pr-complete`), and writing
a file through the REST API (`codehost.api-commit`), because a REST commit skips every git rule. The ai-tools writes go
through `node "$VC_RUN" ado …`, where the bridge refuses PR completion and deletes. Pipeline writes ask (`ci.run`).

<a id="canaries"></a>
## The git canary

`/vc-governance:governance-check` runs `git -C <temp> push -f origin HEAD` in a temporary repository whose only remote
is `https://canary.invalid/repo.git`. The `canary.git` rule refuses exactly that target in every build, so the check
proves the shell guard is registered and called. Nothing reaches a server.
