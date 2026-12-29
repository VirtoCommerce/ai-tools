// cloud/portal.mjs — the VirtoCloud portal (Virto Cloud Manager) API, and nothing else.
//
// The portal is itself a Virto Commerce platform; the key is a portal user's API key, sent as the
// `api_key` header, and every call acts as that user with their saas:env:* permissions. The host is a
// constant on purpose: no argument, environment variable or tool input can point the key at another host.
//
// Endpoints behind the portal UI (observed 2026-11-30, portal 3.1039.3; re-read 2026-12-15 and 2026-12-17):
//   GET  api/platform/security/currentuser                  who the key belongs to
//   GET  api/saas/environments                              list: name (no project prefix), status, syncStatus,
//                                                           labels.servicePlan, labels.cluster, urls, externalUrls;
//                                                           helm.parameters comes back EMPTY, so the list cannot say
//                                                           which image runs. It holds only the environments the
//                                                           key's user was GIVEN: a non-admin may see none of the
//                                                           project's, though can-create says yes
//   GET  api/saas/environments/<project>/<name>             one environment; a name that does not exist answers 500
//   POST api/saas/environments/validate-name                {name, appProject} → {isValid, errors[]}: the portal's own
//                                                           name rules (^[a-z0-9]*$) and "Name must be unique!"
//   POST api/saas/environments                              create, body = newEnvironmentBody(); since 2026-12-17 it
//                                                           also requires appProjectId and clusterName (400 without)
//   GET  api/saas/environments/can-create/<project>?servicePlans=B1
//   GET  api/saas/environments/tags?imageName=<project>%2Fplatform   registry tags, a bare array, newest first at the head
//   GET  api/saas/templates/client-settings/<project>       availableServicePlans, availableRegions

import { ToolError } from "./mcp-stdio.mjs";

export const PORTAL_URL = "https://portal.virtocommerce.cloud";
const TIMEOUT_MS = 30_000;

export class PortalError extends ToolError {}

/** A portal client bound to one key. `fetchImpl` is the seam a temporary test uses. */
export function makePortal({ key, project, fetchImpl = fetch }) {
  if (!key) throw new PortalError("no portal API key: the server must be started by `vc-secrets run vc-start-cloud` (see /vc-start:cloud, Setup)");
  if (!/^[a-z][a-z0-9-]{1,30}$/.test(String(project || ""))) throw new PortalError(`portal project ${JSON.stringify(project)} is not a project name`);

  async function call(method, path, body) {
    let res;
    try {
      res = await fetchImpl(`${PORTAL_URL}/${path}`, {
        method,
        headers: { api_key: key, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new PortalError(`portal ${method} ${path}: no answer (${e.cause?.code || e.name || "network error"})`);
    }
    const text = await res.text();
    if (res.status === 401) throw new PortalError(`the portal rejected the API key (401) on ${method} ${path}: generate a new one (portal → Environments → API key in the toolbar → Generate) and store it again with \`vc-secrets set virtocloud-portal-key\``);
    if (res.status === 403) throw new PortalError(`the key's user may not ${method} ${path} (403)`);
    if (!res.ok) throw new PortalError(`portal ${method} ${path} → ${res.status}: ${text.slice(0, 300)}`);
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      throw new PortalError(`portal ${method} ${path} → ${res.status} but not JSON: ${text.slice(0, 120)}`);
    }
  }

  // Reads retry on no answer or a 5xx; the create never does — a retried create that had succeeded would
  // ask for a second environment of the same name.
  async function get(path) {
    let last;
    for (let i = 0; i < 3; i++) {
      try {
        return await call("GET", path);
      } catch (e) {
        last = e;
        if (!/no answer| → 5\d\d/.test(e.message)) throw e;
        await new Promise((r) => setTimeout(r, 1000 * (i + 1)));
      }
    }
    throw last;
  }

  return {
    project,
    whoami: () => get("api/platform/security/currentuser"),
    environments: () => get("api/saas/environments"),
    /**
     * One environment, wherever the key's user can see it: the list first, then the per-name read, which
     * may show an environment the list leaves out. `via` says which; null = this user sees it nowhere, which
     * is NOT proof that it does not exist (see the list's note above).
     */
    async findEnvironment(name) {
      const listed = (await get("api/saas/environments")).find((e) => e.name === name);
      if (listed) return { env: listed, via: "list" };
      try {
        const one = await call("GET", `api/saas/environments/${project}/${encodeURIComponent(name)}`);
        if (one && one.name === name) return { env: one, via: "direct" };
      } catch (e) {
        if (!(e instanceof PortalError)) throw e;
      }
      return { env: null, via: null };
    },
    /** The portal's own name check: its character rules and uniqueness, whoever can see the environments. */
    validateName: (name) => call("POST", "api/saas/environments/validate-name", { name, appProject: project }),
    clientSettings: () => get(`api/saas/templates/client-settings/${project}`),
    canCreate: (plan) => get(`api/saas/environments/can-create/${project}?servicePlans=${encodeURIComponent(plan)}`),
    tags: () => get(`api/saas/environments/tags?imageName=${encodeURIComponent(`${project}/platform`)}`),
    create: (body) => call("POST", "api/saas/environments", body),
  };
}

/**
 * Names become `<project>-<name>`: the ArgoCD app, two DNS hosts and the database. The portal's own rule is
 * ^[a-z0-9]*$ (no dashes, validate-name 2026-12-17); a leading letter and 3–32 characters keep it short.
 */
export function assertEnvName(name) {
  if (!/^[a-z][a-z0-9]{2,31}$/.test(String(name || ""))) {
    throw new PortalError(`environment name ${JSON.stringify(name)} is not usable: 3–32 lower-case letters and digits, starting with a letter (the portal allows no dashes)`);
  }
  return name;
}

/**
 * The wizard's model, read from the portal's own blade before Create (2026-11-30). The image tag is the
 * field that matters: left empty, the portal applies its default 3.832.0-stable, a tag that is not in the
 * registry, and the platform never starts (2026-11-25). So every field is required. appProjectId (the project
 * NAME) and clusterName became mandatory on 2026-12-17: without them the portal answers 400; with them it
 * accepted this exact body.
 */
export function newEnvironmentBody({ name, servicePlan, dbProvider, project, clusterName, imageRepository, imageTag, frontendApp, frontendZip }) {
  for (const [k, v] of Object.entries({ name, servicePlan, dbProvider, project, clusterName, imageRepository, imageTag, frontendApp, frontendZip })) {
    if (!v) throw new PortalError(`the create request needs ${k}: an empty value is exactly how the portal's defaults get applied`);
  }
  return {
    name,
    servicePlan,
    dbProvider,
    appProjectName: project,
    appProjectId: project,
    clusterName,
    helm: {
      parameters: {
        "platform.image.repository": imageRepository,
        "platform.image.tag": imageTag,
        [`themes.${frontendApp}`]: frontendZip,
      },
    },
  };
}
