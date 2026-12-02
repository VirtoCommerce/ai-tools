# Platform run modes — what an agent does differently

From **platform 3.1108.0** (VCST-7103, vc-platform PR #3186 — merged 2026-12-02, not released when this was
written; 3.1107.0 and older do not have it) the platform picks a profile by `ASPNETCORE_ENVIRONMENT`:
`appsettings.Development.json` (convenience defaults) or `appsettings.Production.json` (secure defaults). The
platform facts live in the `kb`; this file holds only what an agent must DO.

**Development is a run mode, not "a developer's laptop".** Our stands are test environments and are expected to
run in Development. The mode is a property of the stand — never infer it from the host name — and a stand's own
environment variables override any key of either profile.

## In every mode

**One refused sign-in ⇒ stop and report; never retry.** Five failed attempts lock an account (15 minutes by
default) and the test accounts are shared, so one locked fixture blocks every session that uses it. A lane that
types the password NAME literally (the signing-in rules in `.claude/rules/vc-browser.md`) burns an attempt each
time. A fixture that answers "locked" or "password expired" is `BLOCKED` for the operator
(`npm run creds:verify -- <env>`), not a bug.

## On a Development-mode stand

Facts: `KB-A01F67CA` (read from source).

- Passwords never expire and the Backoffice keeps a session for 12 hours: a password-expiry or idle-timeout case
  is not reproducible here — mark it `SKIPPED` with the reason, never `PASS`.
- Asset and content public URLs default to `http://localhost:10645/…`. A non-local stand that did not override
  them serves broken asset links — an environment defect for the operator, not a product bug.
- EF SQL and HttpClient calls are no longer in the platform log; a debugging step that needs SQL asks for
  `Microsoft.EntityFrameworkCore.Database.Command` = `Information` on that stand.

## If a stand runs Production — including one with `ASPNETCORE_ENVIRONMENT` unset

ASP.NET Core treats an unset variable as **Production**, so a stand upgraded to 3.1108.0 without the variable gets
the secure defaults. Signs: Backoffice sign-out after 15 idle minutes, `/docs` and `/ui/graphiql` answering 404,
an emailed code at Backoffice sign-in, a long-unused fixture suddenly locked. Then ask `kb_ask` for the Production
profile (`KB-16B1F708` password, lockout and inactivity; `KB-34ABC975` Swagger and playground; `KB-49991AD7`
Backoffice idle sign-out; `KB-D948B3C5` upload blacklist), tell the operator the stand is in Production mode, and
treat each of those as environment state, not a finding. Switching a stand's mode or re-enabling Swagger is a
deploy change for the operator, never for an agent.
