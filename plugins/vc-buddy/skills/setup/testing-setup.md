# Full testing, once per computer

What the QA flow needs here so that Buddy can start it itself. You do all of it except what is marked **operator**: one
step per message, in their language, with a check after each. About twenty minutes, most of it downloads. The doctor's
`extras`, line `full-testing`, says what is missing: do only that. The QA team's own, longer guide is `docs/onboarding.md` in the clone.

1. **The clone**, next to vc-frontend: `git clone https://github.com/VirtoCommerce/ai-tools.git <parent of the vc-frontend clone>/ai-tools`, then
   `cd <clone> && npm ci` and `cd <clone> && npx playwright install chromium firefox`. The third browser is Microsoft Edge,
   installed like any program (setup's section 2 has the rules for installers).
2. **The plugins** (operator, in a session opened in the clone; one line at a time):
   ```
   /plugin marketplace update ai-tools
   /plugin install vc-init@ai-tools
   /plugin install vc-fix@ai-tools
   /plugin install vc-test@ai-tools
   ```
   Then they close and reopen the session there.
3. **The project setup** (operator, in the same session): `/project-init`. It asks for the tracker and the keys and says what to type in
   a terminal; a key never goes into the chat. It writes the browsers' and the tracker's settings.
4. **Test accounts.** For a task with an environment of its own nothing is needed: Buddy passes its logins on. For the shared
   environments the QA team has one file, `test-accounts.local.json`, for the clone's folder. The message for them, in English:

   > Hi! I'd like to run /qa-test on my computer. Could you share test-accounts.local.json with me through the team's secret store?

   They put it into the clone themselves. It holds passwords: never open it, never ask for it in the chat.
5. **Check:** the doctor again. `full-testing` ok: "Готово. Когда задача будет одобрена, предложу её протестировать."

A step that fails twice: say which one in a sentence, give the message for the QA team ([testing.md](../task/testing.md), the
end), and go on with the task. It never holds a task.
