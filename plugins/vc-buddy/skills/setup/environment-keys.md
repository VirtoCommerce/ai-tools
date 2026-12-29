# Keys for creating test environments, once per computer

The operator can do all of this without a developer, except two rights only the team can give (step 1). You lead: one
step per message, in their language, wait for "done", check it yourself, then the next one. Do every step marked
**you** yourself. About fifteen minutes when the rights are there.

Keys are typed by the operator, in a terminal, at a hidden prompt. Never in the chat. A key pasted into the chat is not
used: ask them to revoke it where they made it and make a new one.

What is being set up, in plain words: a key to the Virto Cloud portal, where environments are created, and a GitHub
token that reads the settings of test environments. Both are stored in the computer's own password storage.

## 1. The two rights (you check, the team gives)

- **GitHub.** `gh api repos/VirtoCommerce/vc-deploy-dev --jq .permissions.push` prints `true`: fine.
- **The portal.** Ask: "Open https://portal.virtocommerce.cloud and sign in. Do you see Environments in the menu?" Accounts
  there are given out by the team; the operator cannot register one.

Something missing: one message for them to send to the devops team, with only the missing lines, then stop until they have it:

> Hi! I need to create test environments. Please give me:
> - write access to VirtoCommerce/vc-deploy-dev for the GitHub account <login>;
> - an account on portal.virtocommerce.cloud that can create environments in the vcptcore project.

## 2. The two plugins (operator)

Skip what the session's skill list already has (`vc-start:cloud`, `vc-secrets:doctor`). The operator types these in the
chat, one at a time:

```
/plugin marketplace update ai-tools
/plugin install vc-secrets@ai-tools
/plugin install vc-start@ai-tools
```

"Plugin not found" for `vc-start`: it is not published yet. Say so and stop; nothing on this computer fixes it.

Then a new session in the same folder. There the operator types `/vc-secrets:install`; it stores nothing yet.

**Linux only:** keys are kept encrypted with gpg. `gpg --list-secret-keys` prints nothing: the operator runs
`gpg --quick-generate-key "<their name>"` in a terminal and picks a passphrase.

## 3. Prepare the computer (you)

Load `vc-start:cloud` and follow its "Setup": run its `init.mjs`, say in one sentence what `--write` adds, and on a yes
run it with `--write`. Its **To do** list has the exact commands for steps 4 to 6 with this computer's paths. Give the
operator those, never commands from memory.

## 4. The portal key (operator)

1. Open https://portal.virtocommerce.cloud and sign in.
2. **Environments** in the main menu.
3. **API key** in the toolbar of the panel that opens.
4. **Generate** in the toolbar of the next panel, then copy the key.
5. In the terminal, the To do line that ends in `set virtocloud-portal-key`. It asks for the key: paste and press Enter.
   Nothing appears while pasting; that is how it should be.

The key can do what their portal account can. Before pressing Generate, when a key is already shown there, ask whether
something else uses it: a new one may replace it.

## 5. The GitHub token (operator)

It only reads, and vc-deploy-dev is a public repository, so a token with no extra permissions is enough and nobody
has to approve it.

1. Open this link, signed in to GitHub; the form is already filled in:
   https://github.com/settings/personal-access-tokens/new?name=vc-deploy-dev+read&description=Reads+test+environment+settings&expires_in=366
   (By hand: profile picture → **Settings** → **Developer settings** → **Personal access tokens** → **Fine-grained
   tokens** → **Generate new token**.)
2. **Resource owner**: their own account, not VirtoCommerce.
3. **Repository access**: leave the choice that covers public repositories only. **Permissions**: add nothing.
4. **Generate token**, then copy it. GitHub shows it once.
5. In the terminal, the To do line that ends in `set vc-deploy-dev-read-token`; paste, Enter.

It works for a year; then "401" from the deploy tools means: make a new one the same way.

## 6. Connect the tools (operator)

The two To do lines that start with `claude mcp add-json`, in the terminal, one at a time. They contain no keys.
"command not found: claude": the desktop app does not always bring the terminal command; it is installed as the official
page says, https://code.claude.com/docs/en/setup, then the lines are run again.

Then close the app completely and open it again.

## 7. Check (you)

Run `init.mjs` without `--write`: it says `Ready`. Then `portal_whoami` and `deploy_env_status` with any existing
`vcptcore-*` environment. Both answer: "Done, I can create test environments now. You won't need to do this again on this
computer."

| What you see | What it means |
|---|---|
| no `portal_*` or `deploy_*` tools | the app was not fully closed, or that server's key is not stored: `init.mjs` says which |
| 401 from the portal | the key was copied with a gap or replaced later: step 4 again |
| 401 from GitHub | the token expired or was copied badly: step 5 again |
| 403 from GitHub | usually the rate limit: wait an hour; if it stays, step 5 again |
| "decryption failed" (Linux) | the To do launcher with `unlock` instead of `set …`, in a terminal, once per computer session |
| the portal refuses `portal_plan` | the account may not create environments: the message in step 1 |
