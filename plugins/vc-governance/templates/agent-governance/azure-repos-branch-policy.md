# Protecting the policy repository on Azure Repos

Azure Repos has no `CODEOWNERS` file. The same control (spec §8.2) is a branch policy on the default branch, set by a
project or repository administrator in **Project settings → Repositories → `<this repository>` → Policies → Branch
policies → `<default branch>`**:

1. **Require a minimum number of reviewers:** on, minimum **1**.
   - **Allow requestors to approve their own changes:** **off**.
   - **Prohibit the most recent pusher from approving their own changes:** **on**.
   - **When new changes are pushed:** **Reset all approval votes** (does not reset votes to reject or wait).
2. **Automatically included reviewers:** add a group holding exactly the key master and the deputy.
   - **Path filter:** `/*`.
   - **Required** (not optional).
   - **Allow requestors to approve their own changes:** off.
3. **Bypass:** in **Repositories → `<this repository>` → Security**, set **Bypass policies when completing pull requests**
   and **Bypass policies when pushing** to *Not set* or *Deny* for every group and user, Project Administrators and
   Project Collection Administrators included.
4. **Force push and deletion:** in the same Security page, set **Force push (rewrite history, delete branches and tags)**
   to *Deny* for every group that has read or contribute access.
5. **Access:** everyone who runs an agent gets **Read** on this repository and nothing more.

Check: open a pull request from a test branch as a person who is neither the key master nor the deputy, approve it
yourself — it must stay blocked; add a commit after the group's approval — the approval must be reset.
