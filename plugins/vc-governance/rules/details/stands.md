# Stands — details

Shared environments the agent tests against. Rule ids are the ids in `catalogue/rules.json`. Spec: G12, §8.5.

## Access levels

Each stand has one access level. Sources, the strictest winning:

1. the policy's `environments` block (it can make a stand stricter, never laxer);
2. the project's env files: `ENV_RISK=production` or a production-looking name (`prod`, `production`, `prd`,
   `live`) makes it off-limits; `project-profile.json` `test.environments.<env>.writable: true` makes it test;
3. any other stand the project knows is read-mostly.

A stand's hosts are the hosts of its URL variables (`FRONT_URL`, `BACK_URL`, …) plus the hosts the policy lists.

| Access | You may |
|---|---|
| `test` | read, and create and delete your own test data |
| `read-mostly` | read; write only what the task needs, and say what you wrote |
| `off-limits` | nothing: no browsing, no request, no sign-in |

Name the stand before the first call and stay on it. A stand nobody lists is unknown: treat it as read-mostly and ask.

<a id="off-limits"></a>
## Off-limits stands

Opening, requesting or signing in to an off-limits host is refused: browser navigation by tool name on any server
(`stands.off-limits.browser`), the `WebFetch` tool, and `curl` / `wget` / `Invoke-WebRequest` in the shell, best
effort (`stands.off-limits.request`).

The guard reads URLs it can see. A script that builds a URL inside its own code is not seen; the rule still holds.
If a task seems to need an off-limits stand, stop and tell the person.

<a id="stand-writes"></a>
## Writes to stands

In this build, writes to test and read-mostly stands are only logged: an HTTP client in the shell with a write
method to a stand host (`stands.write`) and a seeder command (`stands.seed`). Browser clicks and typing are not
hooked, so a regression run starts no guard per step.

So the rule is yours: on a read-mostly stand, write only what the task needs. Never delete a catalog, an order or a
setting you did not create. Never remove a module. Never change a database, a search index or their configuration.

On a host-governed project (the client's own governance plugin), stands are read-mostly unless the profile's
`governance.stand.writable` says otherwise, and the host's rules win.

<a id="canaries"></a>
## The WebFetch and browser canaries

`/vc-governance:governance-check` fetches `https://governance-canary.invalid/` and opens it in the browser. The
`canary.webfetch` and `canary.browser` rules refuse exactly that host in every build, so the check proves the guard is registered and called. Nothing is sent.
