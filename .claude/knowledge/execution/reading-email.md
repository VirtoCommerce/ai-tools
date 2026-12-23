# Reading an email the platform sent — code, link or body

A case that needs what an email SAYS (an OTP or MFA code, a reset / confirmation / invite link, the rendered
text) reads it through ONE helper, never off `POST /api/notifications/journal` directly:

- script: `createEmailReader({ api })` from [`scripts/lib/email-inbox.mjs`](../../../scripts/lib/email-inbox.mjs)
  → `readCode` · `readLink` · `readMatch` · `readEmail` · `journalRecords`
- case step (a command): `npm run email -- code|link|extract|body|record --to <email> --type <NotificationType> [--after <ISO>] [--exclude <id,id>]`
  — one JSON object on stdout; exit `0` found · `1` nothing arrived in time · `2` usage/config · `3` the journal redacts content here
- MFA fixtures: `readLatestMfaCode` (`scripts/seed-data/auth/mfa-fixtures.mjs`) already goes through it
- the inbox itself, not one email (what arrived, from whom, its links): `npm run mail:read [-- --to <email>] [--last <n>] [--html]` — the env's mailbox whatever `EMAIL_SOURCE` says

## Why — VCST-7087

From VirtoCommerce.Notifications **3.1022.0** (platform 3.1107.0) and **3.1018.3** (Stable 16 hotfix) the
journal keeps the *fact* of a message, not its content: `Body` / `Message` is `[REDACTED] content-ref:{id}`
(`isContentRedacted: true`), `SearchInBody` is ignored, and the content is deleted once the email is
delivered (kept at most 60 min for sensitive types after a failed send, unreadable either way). A code or
link is then readable only where the email was **delivered**: a test mailbox (an SMTP sink) the stand sends to.
Observed on vcptcore_qa1: kb `KB-1414B5EB`.

## A token in the email

- **In a link** (reset password, confirm email, invitation): `npm run email -- link --to <email> --type <Type> --match <path regex> --param token`
  → `value` is the token, `params` every parameter of that link (`userId`, `email`, `organizationId` …), `link` the whole URL.
  The parameter name is case-insensitive (VC writes both `token` and `Token`), `&amp;` in the HTML is decoded, and each
  value is percent-decoded **once** with `+` kept — a URL parser that turns `+` into a space breaks an Identity token.
  Pass the token on as it comes out (to an API body as-is; into a URL re-encoded), never re-typed or trimmed.
- **In the text** ("your key: …"): `npm run email -- extract --to <email> --type <Type> --pattern '<regex with one capture group>'`.
- A step that needs the whole link (open it in the browser) uses `link` without `--param`.

## Where it reads from — per env, never in the case

| `EMAIL_SOURCE` (`.env.<env>`, default in `.env.defaults`) | Reads | Use on |
|---|---|---|
| `journal` | the journal body | stands below Notifications 3.1022.0 / 3.1018.3. On a redacted row the helper **throws `EmailContentRedacted`** (CLI exit 3) instead of waiting out its timeout |
| `mailbox` | a test mailbox: `MAILBOX_KIND` names the adapter (`MAILBOX_KINDS` in `email-inbox.mjs`: `mailpit`, its REST API; `imap`, any IMAP inbox over TLS — `MAILBOX_URL=imaps://host[:993][/folder]`, e.g. the Ethereal inbox of vcptcore and vcst, whose stores send from `STORE_SENDER_EMAIL`, which seeding keeps), `MAILBOX_URL` its address, Basic auth from `MAILBOX_USER` / `MAILBOX_PASSWORD` (`.env.local` or vc-secrets), `MAILBOX_QUERY` extra search terms in the sink's own syntax (e.g. a tag on a shared sink) | a stand whose SMTP sends to that mailbox |

With an admin token and a `--type`, the mailbox backend first asks the journal's **metadata** which
notification it is (recipient + type + after → subject, createdDate, status, sendDate). It waits until that row
is `Sent`, then takes the mailbox message to that recipient with that subject received closest to its sendDate —
so a second code sent seconds later cannot hand back the first one's mail. Two sends under ~2 s apart to one
recipient are not told apart: space them, or read each before triggering the next. So no subject text is written into our code, and
`id` stays the journal row id a case keeps in its already-read list. Without a token: the newest message to
the recipient after `--after`.

**Any test mailbox works once it has an adapter** — a `search` and a `fetch` returning one shape (`MAILBOX_ADAPTERS`). A new sink is a new adapter, checked against the real sink before a case relies on it; cases and callers never change.

A sink the stand sends to takes **every** recipient, `@example.com` included: test accounts keep their
addresses. A public disposable inbox (yopmail and the like) is not a sink: it needs the stand to deliver to the
internet, has no API, and makes a test account's codes readable by anyone.

## Writing the step

- Name the source, not the endpoint: `[ACT] read the sign-in code for <email> (npm run email -- code --to <email> --type OtpSignInEmailNotification --after <t0>)`,
  never "POST /api/notifications/journal … the 6 digits inside `<strong>`".
- Take `--after` before the action that sends, and pass the ids already read as `--exclude` — two codes to one
  recipient in one case are told apart by these, not by sleeping.
- A missing email is `BLOCKED` with the CLI's JSON (it lists the journal rows it saw: status `Error` = the stand
  could not send), never `FAIL` of the feature under test — unless the case asserts that the email is sent.

## What the journal still proves

Status, recipient, subject, type, language, tenant, dates and counts are not redacted: a case that asserts a
message was **raised** (exactly one per return, none on a refusal) keeps the journal as its oracle —
`npm run email -- record`. A case that asserts what the email **says** reads the mailbox body; on a
redacting stand the journal half of it asserts only that the body is the `[REDACTED]` marker and holds no secret.

## Which cases still read the journal body

Count, don't transcribe: `grep -ril "notifications/journal" regression/suites` and look for `<strong>`, `body`,
`readLatestMfaCode` in the matching rows.
