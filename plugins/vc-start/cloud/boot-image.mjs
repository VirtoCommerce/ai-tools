// cloud/boot-image.mjs — which platform image a new environment starts on. Pure: tags in, a choice out.
//
// The portal can start only an image that is already in the registry, and it lists the registry's tags
// (`api/saas/environments/tags`): a bare array with no dates, newest first at the head (2026-12-15: the
// first entries were 3.1115 / 3.1116; deeper down the order is not monotonic). There is no plain release tag
// like `3.1113.0`; a tag is one of
//   <x.y.z>-<7 hex>                    a deploy-repo environment branch's build (the hex is that commit)
//   <x.y.z>-alpha.<n>-dev-<sha>-<sha>  a dev build
//   <x.y.z>-pr-<n>-<…>-vcst-<n>-<…>    a pull request's build, carrying its task code
//
// The rule, in this order:
//   1. a tag named explicitly — it must be in the list;
//   2. else, when a task code is given (VCST-7307), the FIRST tag in list order that carries it;
//   3. else the release-shaped tag (<x.y.z>-<7 hex>) of the HIGHEST platform version; among several builds
//      of that version, the first in list order (the most recently pushed).
// A task code no tag carries falls through to 3, and the answer says so.
//
// Why not simply the first release-shaped tag: the head of the list is the most recently PUSHED build, not
// the highest version. On 2026-12-15 the first one was 3.1114.0-858c6b5, with 3.1115.0-92aa51b right after
// it — a branch of an older platform had pushed last. (Decided 2026-12-15: highest platform unless told otherwise.)

const RELEASE_RE = /^\d+\.\d+\.\d+-[0-9a-f]{7}$/;
const TASK_RE = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

export const isReleaseTag = (t) => RELEASE_RE.test(String(t));
export const platformOf = (t) => String(t).split("-")[0];

/** a > b for x.y.z platform versions. */
const higher = (a, b) => {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
};

/** The tag carries the task code as a whole token: `vcst-7307` matches, `vcst-73070` does not. */
export function carriesTaskCode(tag, code) {
  const c = String(code).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${c}(?![0-9])`, "i").test(String(tag));
}

/**
 * @param {string[]} tags   the portal's list, in the order it returned
 * @param {{ imageTag?: string, taskCode?: string }} ask
 * @returns {{ tag: string|null, platform: string|null, rule: "explicit"|"task-code"|"highest-release"|"none", why: string, alsoMatching?: string[] }}
 */
export function pickBootImage(tags, { imageTag, taskCode } = {}) {
  const list = Array.isArray(tags) ? tags.map(String) : [];
  if (imageTag) {
    if (!list.includes(imageTag)) {
      return { tag: null, platform: null, rule: "explicit", why: `${imageTag} is not in the registry's tag list (${list.length} tags): the portal would start an image it cannot pull` };
    }
    return { tag: imageTag, platform: platformOf(imageTag), rule: "explicit", why: "named explicitly; it is in the registry" };
  }
  let note = "";
  if (taskCode) {
    if (!TASK_RE.test(taskCode)) {
      return { tag: null, platform: null, rule: "task-code", why: `${JSON.stringify(taskCode)} is not a task code (expected e.g. VCST-7307)` };
    }
    const hits = list.filter((t) => carriesTaskCode(t, taskCode));
    if (hits.length) {
      return { tag: hits[0], platform: platformOf(hits[0]), rule: "task-code", why: `the first of ${hits.length} tag(s) carrying ${taskCode.toUpperCase()}`, alsoMatching: hits.slice(1) };
    }
    note = `no tag carries ${taskCode.toUpperCase()}; `;
  }
  let best = null;
  for (const t of list) if (isReleaseTag(t) && (!best || higher(platformOf(t), platformOf(best)))) best = t;
  if (!best) return { tag: null, platform: null, rule: "none", why: `${note}no release-shaped tag (<x.y.z>-<7 hex>) in ${list.length} tags` };
  const builds = list.filter((t) => isReleaseTag(t) && platformOf(t) === platformOf(best)).length;
  return { tag: best, platform: platformOf(best), rule: "highest-release", why: `${note}the highest platform among release-shaped tags; the first of its ${builds} build(s) in the registry's list` };
}
