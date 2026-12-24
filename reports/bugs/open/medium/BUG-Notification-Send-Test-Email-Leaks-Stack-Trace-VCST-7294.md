# BUG: "Send test email" failure returns HTTP 200 and shows the full .NET exception and stack trace in the Backoffice

## Status: CONFIRMED
**Found by:** agent — regression REG-2026-12-10-1337
**Severity:** Medium · **Tracker:** VCST-7294 (Relates VCST-7225, VCST-7087, VCST-7207; Need hotfixes set)

## Summary
When a test email cannot be sent, `POST /api/notifications/{type}/templates/{language}/sharepreview` answers
**HTTP 200** with `isSuccess:false` and an `errorMessage` that holds the provider's whole exception chain:
26 `   at …` stack frames, a CI build source path, the Entra application id, trace and correlation ids.
The Backoffice renders it verbatim in an **Error** dialog. The regular send path strips the frames
(VCST-7087); the share-preview path does not.

## Environment
- Stand: vcptcore-qa (`TEST_ENV=vcptcore`), Backoffice, playwright-firefox
- Platform 3.1111.0 · VirtoCommerce.Notifications **3.1026.0**
- Precondition: the store's email sender cannot authenticate (here: an expired Entra client secret)

## Steps to reproduce
1. Backoffice → **More** → **Notifications** → **Notification list**, search `OrderCreate`.
2. Open **Notification on created order** (`OrderCreateEmailNotification`) → **Templates** → **default**.
3. Toolbar **Send test email** → in **Confirm share notification preview** click **Confirm**.

## Expected
- The dialog says the test email was not sent, with a short reason (one line, no stack frames, no ids).
- The response does not carry server internals (stack frames, source paths, application/tenant ids).
- Consistent with the regular send path, which already keeps only the text before the first stack frame.

## Actual
- `POST …/OrderCreateEmailNotification/templates/default/sharepreview` → **200**, `{isSuccess:false, errorMessage}`.
- `errorMessage`: 6,052 chars, 34 lines; starts `Failed to send message. Error Details: Azure.Identity.AuthenticationFailedException: ClientSecretCredential authentication failed:`; **26 lines start with `   at `**; 1 `.cs:line N` path (`/home/runner/work/…`); AADSTS7000215; Entra app id; 8 GUIDs.
- Dialog **Error** shows the whole text as one paragraph; **OK** closes it.
- No journal row is written for a share-preview send — the failure exists only in this response.
- Control: regular-path journal rows of the same day (`MfaSignInEmailNotification`, Confirmation) carry **0** frames.

![Error dialog](../../screenshots/Notification-Send-Test-Email-Leaks-Stack-Trace/sharepreview-error-dialog.png)
(GUIDs masked in the DOM before capture.)

## Layer Validation

| Layer | Result | Evidence |
|-------|--------|----------|
| 1. Storefront Frontend | N/A | admin-only endpoint |
| 2. Backend Admin | FAIL | `sharepreview-error-dialog.png` — raw exception chain in the Error dialog |
| 3. GraphQL xAPI | N/A | no xAPI counterpart |
| 4. Platform REST API | FAIL | `sharepreview` 200 + full `errorMessage` (HAR: firefox lane `session.har`, entry #186) |

**Owning layer:** Layer 4 — REST (`NotificationsController.SharePreview`); the Admin dialog only renders it.

## Root Cause Analysis
- `NotificationsController.cs:194-195` (tag 3.1026.0): `errorDetails = policyResult.FinalException?.Message.ToString();` → `ErrorMessage = $"Failed to send message. Error Details: {errorDetails}"`. Senders wrap provider errors in `SentNotificationException(ex)` whose message is `ex.ToString()`, stack trace included.
- `NotificationSender.GetSendError` (`NotificationSender.cs:160-175`, added by VCST-7087 #212) trims at the first stack frame and caps length — the share-preview action does not use it.
- VCST-7207 (#214, security hardening of notification sending) left this path as is.
- Same code in the two latest stable bundles: v15 Notifications 3.1009.3 (`NotificationsController.cs:163-164`), v16 3.1018.3 (`:186-187`).

## Related
- Found in REG-2026-12-10-1337 case NOTIF-001 (suite 057); re-observed 2026-12-11 during `/qa-test-lifecycle VCST-7225`.
- VCST-7087 — introduced the frame stripping on the regular send path.
- VCST-7207 — security review of notifications; this path not covered.

## Fix Routing (→ /qa-fix)

- **Owning layer:** Layer 4 — REST
- **Suggested repo:** VirtoCommerce/vc-module-notification
- **repoKind:** module
- **Ownership hint:** platform
- **Component / module:** Notifications — `NotificationsController.SharePreview`
- **RCA anchor:** `src/VirtoCommerce.NotificationsModule.Web/Controllers/NotificationsController.cs:194` `policyResult.FinalException?.Message.ToString()`
- **Routing confidence:** HIGH
- **Auto-fix labels:** withheld — information disclosure (security) is a Gate-0 bail
