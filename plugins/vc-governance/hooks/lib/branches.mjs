/**
 * branches.mjs — G7: the class of a branch name under the effective policy. Pure, shared by every normaliser.
 *
 *   classifyBranch(name, git) → "release" | "protected" | "agent" | "other" | "unknown"
 *
 * `git` is the effective policy's `git` block (policy.mjs effectiveContext().policy.git, or floorPolicy()):
 * `protectedBranches`, `releaseLines`, `agentBranchPrefixes`. No list lives here (spec G26).
 *
 * Order: a release line first (it is also protected, and asks instead of denying, §20 Q12), then the other
 * protected patterns, then an agent prefix; anything else is `other`. An empty or unreadable name is `unknown`
 * (G5: could not resolve ⇒ the rule asks). Names compare without case (D-009: the bridge does the same), and a
 * `*` matches any characters, `/` included — the stricter reading, as policy.mjs prefixCanMatch uses.
 */

const HEADS = /^refs\/heads\//i;

/** The branch name without `refs/heads/`; null for anything that is not a plain branch name. */
export function branchName(ref) {
  if (typeof ref !== "string") return null;
  const s = ref.trim().replace(HEADS, "");
  if (!s || /^refs\//i.test(s) || /\s/.test(s)) return null;
  return s;
}

const globCache = new Map();
/** `true` when `name` matches the glob `pattern` (`*` = any run of characters, case-insensitive). */
export function globMatch(pattern, name) {
  let re = globCache.get(pattern);
  if (!re) {
    const src = String(pattern).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
    re = new RegExp(`^${src}$`, "i");
    globCache.set(pattern, re);
  }
  return re.test(name);
}

/** The G7 class of a branch name. */
export function classifyBranch(ref, git = {}) {
  const name = branchName(ref);
  if (!name) return "unknown";
  const list = (v) => (Array.isArray(v) ? v : []);
  if (list(git.releaseLines).some((p) => globMatch(p, name))) return "release";
  if (list(git.protectedBranches).some((p) => globMatch(p, name))) return "protected";
  const lower = name.toLowerCase();
  if (list(git.agentBranchPrefixes).some((p) => typeof p === "string" && p && lower.startsWith(p.toLowerCase()) && lower.length > p.length)) return "agent";
  return "other";
}

/**
 * The policy's decision for a repository (`git.repositories`: `"ask"` | `"deny"`), or null. `repo` is
 * `owner/name` (or `project/name` on Azure Repos); keys compare without case.
 */
export function repoAccess(repo, git = {}) {
  if (typeof repo !== "string" || !repo) return null;
  const map = git.repositories && typeof git.repositories === "object" ? git.repositories : {};
  const want = repo.toLowerCase();
  for (const [k, v] of Object.entries(map)) if (k.toLowerCase() === want) return v;
  return null;
}
