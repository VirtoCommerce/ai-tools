# Platform run modes — Production vs Development, and what each changes for an agent

From **platform 3.1108.0** (vc-platform `fa9e9176d`, VCST-7103, PR #3186 — merged 2026-12-02, **not released
yet** when this was written; 3.1107.0 and older do not have it) the platform ships two environment profiles,
picked by `ASPNETCORE_ENVIRONMENT`: `appsettings.Production.json` (secure defaults) and
`appsettings.Development.json` (convenience defaults). The platform's own facts live in the `kb` — this file holds
only what an agent must DO differently. Ask the base, do not restate it here:

| Fact | kb entry |
|---|---|
| Production: password, lockout, 90-day inactivity lock, MFA default, sign-in log | `KB-16B1F708` |
| Production: Swagger and GraphQL playground off | `KB-34ABC975` |
| Production: Backoffice signs out after 15 idle minutes | `KB-49991AD7` |
| Production: Assets refuses executable and server-side file types | `KB-D948B3C5` |
| Development: no password expiry, 12-hour Backoffice session, loopback OAuth, quieter logs | `KB-A01F67CA` |

All five were read from source (`method: source`). The first agent to see one on a live stand `kb_confirm`s it.

## The mode is a property of the stand, not of the machine

**Development is a run mode, not "a developer's laptop".** A shared stand may run in Development, and a local
platform may run in Production. Never infer the mode from the host name. The recommended mode for local work is
Development. Either profile is only a set of defaults: a stand's own environment variables override any key.

**How to tell which profile a stand runs:** ask the operator, or read the stand's deployment config. A
side effect (`/docs` answering 404) is a hint, not proof — a stand can switch Swagger back on in Production.

## What changes for an agent on a Production-mode stand

1. **Five wrong passwords lock the account for 30 minutes.** The test accounts are shared, so one locked fixture
   blocks every session that uses it. After **one** refused sign-in, stop and report; never retry with a
   variation. A lane that types the password NAME literally (see the signing-in rules in `.claude/rules/vc-browser.md`) burns
   an attempt each time.
2. **An account nobody signed in to for 90 days is locked by a daily job**, storefront customers included. A
   fixture that used to work and now answers "locked" is an environment state, not a product bug: report it as
   `BLOCKED`, run `npm run creds:verify -- <env>`, and ask the operator to unlock it. Do not file a bug.
3. **Passwords expire after 180 days.** An expired fixture is sent to the change-password page — expected, not a
   defect (BL-AUTH-018 governs which sign-ins enforce it).
4. **A new password needs at least 12 characters and a digit, and none of the last 4 may be reused.** The
   repo's `generatePassword()` (20 characters, every class) passes. A case that changes a password and later
   restores the old one fails on purpose here — rotate to a new value instead, and record it with the store
   (`.claude/knowledge/execution/test-accounts.md`).
5. **The Backoffice signs you out after 15 minutes without activity.** A long Admin SPA run that pauses (a
   dispatch, a long script) comes back to the sign-in page. Sign in again and carry on; it is not a finding.
6. **Swagger (`/docs`) and the GraphQL playground (`/ui/graphiql`) are off.** Call the REST and GraphQL endpoints
   directly with a token. If a task needs the UIs, the stand's environment config must enable them
   (`VirtoCommerce__Swagger__Enable=true`, `VirtoCommerce__GraphQLPlayground__Enable=true`) — that is a deploy
   change for the operator, never something an agent switches.
7. **Where the MFA module is installed, a Backoffice sign-in asks for an emailed code.** An agent cannot read the
   mailbox: report `BLOCKED` with "MFA code required" and ask the operator, unless the task provides a route to
   the code.
8. **Assets refuses `.exe`, `.ps1`, `.aspx`, `.php` and the rest of the blacklist.** An upload case with one of
   those extensions expects a refusal on this mode, not a success.

## What changes on a Development-mode stand

- Passwords never expire and the Backoffice keeps a session for 12 hours, so expiry and idle-timeout cases are
  not reproducible here — run them on a Production-mode stand or mark them `SKIPPED` with the reason.
- None of the Production hardening applies: a lockout, inactivity or password-policy case that passes here
  proves nothing about Production.
- Asset and content public URLs default to `http://localhost:10645/…`. A non-local stand in Development mode
  that did not override them serves broken image links — an environment defect to report to the operator, not a
  product bug.
- EF SQL and HttpClient calls are no longer in the platform log; a debugging step that relied on them needs
  `Microsoft.EntityFrameworkCore.Database.Command` set to `Information` on that stand.
