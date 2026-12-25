## Documentation — VCST-7225: Default MFA mode for new users, globally and per store

### What's new
You can now choose the multi-factor authentication (MFA) mode every new user gets: **Off**, **Enabled** or **Required**.
Set it once for the whole platform, and override it per store. A store's own value wins over the global one.
It works in every store MFA mode, so in an **AdminManaged** store new accounts can start as **Required**.
The old store setting that turned MFA on for new users is gone; the new store setting replaces it.
The sign-in code email gets a sender even when the store has no email address.
Shipped in: virtocommerce.mfa@3.1011.0-pr-20-2dfc · platform@3.1111.0

### How to set it up
- **Global default** — **Settings** › **Platform** › **Security** › **Default MFA mode for new users**: `Off` (the default), `Enabled` or `Required`.
- **Store default** — **Stores** › your store › **Settings** widget › **Store** › **Security** › **Default MFA mode for new users**: `Use global setting` (the default), `Off`, `Enabled` or `Required`.
- Stores that used the removed "enable MFA for new users" setting: set their **Default MFA mode for new users** to `Enabled`.
- The new user's mode asks for the code only where the store's **Multi-factor authentication** mode is **AdminManaged** or **CustomerChoice**.

!!! note
    The default is applied once, when the account is created. Existing users keep the mode they have.

### How it works

#### Set the global default
1. Click **Settings** in the main menu.
2. Type `MFA mode for new users` in the search field. **Platform** › **Security** shows **Default MFA mode for new users**.
3. Open the list and select **Required**.

![The global setting and its three values](../../tickets/VCST-7225/vcptcore/screenshots/doc-1-global-options.png)

4. Click **Save** in the toolbar. The setting now reads **Required**.

![The global setting saved as Required](../../tickets/VCST-7225/vcptcore/screenshots/doc-2-global-required.png)

![Walkthrough: set the global default](../../tickets/VCST-7225/vcptcore/screenshots/doc-global-default.gif)

#### Override it for one store
1. Click **Stores** in the main menu and open the store, for example **Electronics**.
2. Click the **Settings** widget, then type `MFA mode for new users` in the search field.
3. Open **Default MFA mode for new users** and select **Off**. **Use global setting** follows the global value.

![The store setting and its four values](../../tickets/VCST-7225/vcptcore/screenshots/doc-3-store-options.png)

4. Click **OK**, then **Save** in the store's toolbar.

![The store blade with its Save button](../../tickets/VCST-7225/vcptcore/screenshots/doc-4-store-save.png)

![Walkthrough: override the default for a store](../../tickets/VCST-7225/vcptcore/screenshots/doc-store-default.gif)

#### See the mode a new user gets
With the global default **Required** and **Electronics** set to **Off**:

1. Click **Security** › **Users** › **Add**, fill in **Login**, **Email** and the password, and click **Create**. This account has no store.
2. The account opens. Its **Multi-factor authentication** widget reads **Required**: the global default applies.

![A user created without a store gets Required](../../tickets/VCST-7225/vcptcore/screenshots/doc-5-nostore-user-required.png)

3. Open **Contacts**, add a contact, click its **Accounts** widget › **Add**, pick the **Electronics** store and create the account.
4. Its **Multi-factor authentication** widget reads **Off**: the store's value wins over the global one.

![A user created in Electronics gets the store's Off](../../tickets/VCST-7225/vcptcore/screenshots/doc-6-store-user-off.png)

![Walkthrough: the mode two new users get](../../tickets/VCST-7225/vcptcore/screenshots/doc-new-users.gif)

The same default applies however the account is created: storefront sign-up (personal or company), a Backoffice invitation, **Security** › **Add** and **Contacts** › **Accounts** › **Add**.
A user without a store, or with a store the platform cannot find, gets the global default. `Off` stores no mode.

#### Who sends the sign-in code
The code email takes its sender from, in order: the store's admin email, the store's email, the sender saved on the **MFA sign-in** email notification, and finally the platform's default sender (`Notifications:DefaultSender`).
A notification sender saved as an empty value counts as none, so the code still goes out from the default sender.


Not documented: the Backoffice sign-in code's sender (not run: it needs the global **Multi-factor authentication** switch on); emailed-code entry after sign-up (the stand has no readable mailbox); first sign-in through Google (not run); the error logged when the mode cannot be set (not tested); translated option labels (the values show untranslated in every language, as the store MFA mode values already do).
Verified on vcptcore-qa · run VCST-7225/vcptcore · verdict PASS WITH NOTES · captured 2026-12-11 · versions run

Sources: https://docs.virtocommerce.org/platform/user-guide/mfa/enabling-mfa · https://docs.virtocommerce.org/platform/user-guide/mfa/overview · VirtoCommerce/vc-module-mfa#20
