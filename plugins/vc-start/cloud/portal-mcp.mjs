#!/usr/bin/env node
// cloud/portal-mcp.mjs — the stdio MCP server behind /vc-start:cloud. Node built-ins only.
//
// Started by `vc-secrets run vc-start-cloud`, which puts the portal key in VIRTOCLOUD_PORTAL_KEY; nothing
// else supplies it. The key goes to the portal host only (portal.mjs), never into a tool result, an error
// message or stderr. stdout belongs to the JSON-RPC transport: every diagnostic goes to stderr.
//
// One write, portal_create, and it takes only the code a portal_plan of THIS process returned within the
// last PLAN_TTL_MS. A plan is used once: the code is spent before the request goes out, so a create that got
// no answer is never sent twice — the caller checks portal_environments and plans again.

import { createHash, randomBytes } from "node:crypto";

import { makePortal, assertEnvName, newEnvironmentBody, PortalError } from "./portal.mjs";
import { pickBootImage } from "./boot-image.mjs";
import { serve, httpStatus, platformHealth, frontendRelease } from "./mcp-stdio.mjs";

const PROJECT = process.env.VIRTOCLOUD_PORTAL_PROJECT || "vcptcore";
const ENV_DOMAIN = "govirto.com";
const REGISTRY = "virtopaasregistrymain.azurecr.io";
const FRONTEND_APP = "FE";
const DB_PROVIDER = "AzureSQL Database";
const DEFAULT_PLAN = "B1";
const PLAN_TTL_MS = 30 * 60 * 1000;

const log = (...a) => process.stderr.write(`vc-start-cloud: ${a.join(" ")}\n`);
const plans = new Map();
let portalClient = null;
const portal = () => (portalClient ||= makePortal({ key: process.env.VIRTOCLOUD_PORTAL_KEY, project: PROJECT }));

// ---------------------------------------------------------------------------------------------------------
// Tools

const str = (description) => ({ type: "string", description });

/**
 * Is the name free? The portal's validate-name first: it applies the portal's own rules and sees every
 * environment, whoever the key's user is. Only when it does not answer, the environments this user can see.
 */
async function assertNameFree(p, name, suffix) {
  let v = null;
  try {
    v = await p.validateName(name);
  } catch (e) {
    if (!(e instanceof PortalError)) throw e;
  }
  if (v && v.isValid === false) {
    throw new PortalError(`the portal refuses the name ${name}: ${(v.errors || []).map((e) => e.errorMessage).join("; ") || JSON.stringify(v).slice(0, 200)}${suffix}`);
  }
  if (v && v.isValid === true) return "free (the portal's validate-name)";
  const { env } = await p.findEnvironment(name);
  if (env) throw new PortalError(`the portal already has an environment named ${name}${suffix}`);
  return "not among the environments this key's user can see (the portal's validate-name did not answer, so an environment the user was not given could still hold the name)";
}

/** The cluster a new environment goes to: the project's own region list, or the user's pick from it. */
function pickCluster(settings, cluster) {
  const regions = settings?.availableRegions || [];
  if (cluster) {
    if (regions.length && !regions.includes(cluster)) throw new PortalError(`cluster ${cluster} is not one the project offers (${regions.join(", ")})`);
    return cluster;
  }
  if (regions.length === 1) return regions[0];
  if (!regions.length) throw new PortalError(`the portal names no region for ${PROJECT} (client-settings availableRegions is empty): ask the user which cluster, and pass it as cluster`);
  throw new PortalError(`${PROJECT} offers several clusters (${regions.join(", ")}): ask the user which one, and pass it as cluster`);
}

const TOOLS = {
  portal_whoami: {
    description: "Who the stored portal key belongs to, and which portal project the server works in. Read-only. Use it first: a 401 here means the key must be stored again.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const me = await portal().whoami();
      return { portal: "https://portal.virtocommerce.cloud", project: PROJECT, userName: me.userName, isAdministrator: !!me.isAdministrator, permissions: (me.permissions || []).filter((p) => /^saas:/.test(p)) };
    },
  },

  portal_environments: {
    description: "Every environment the portal lists for the key's user: name, status, sync status, service plan, cluster, created date and URLs. Read-only. The list holds only the environments that user was given, so a non-admin may see few or none of the project's; it is not proof that an environment is absent. The portal does not say which platform image an environment runs.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    async run() {
      const list = await portal().environments();
      return list.map((e) => ({ name: e.name, status: e.status || null, syncStatus: e.syncStatus || null, servicePlan: e.labels?.servicePlan || null, cluster: e.labels?.cluster || null, created: e.created || null, urls: e.urls || [], externalUrls: e.externalUrls || [] }));
    },
  },

  portal_boot_image: {
    description: "Which platform image tag a new environment would boot on, from the registry's tag list in the portal. Rule: imageTag if given (must be in the list); else the first tag carrying taskCode (e.g. VCST-7307) if given; else the release-shaped tag (x.y.z-<7 hex>) of the highest platform version, the first of its builds in list order. Read-only.",
    inputSchema: { type: "object", properties: { imageTag: str("an exact tag, when the user named one"), taskCode: str("a task code the user's request names, e.g. VCST-7307") }, additionalProperties: false },
    async run({ imageTag, taskCode } = {}) {
      const tags = await portal().tags();
      const pick = pickBootImage(tags, { imageTag, taskCode });
      return { ...pick, imageName: `${PROJECT}/platform`, tagsInRegistry: tags.length, headOfList: tags.slice(0, 5) };
    },
  },

  portal_plan: {
    description: "Check that a new environment can be created and compose the exact create request, without creating anything: the portal's validate-name accepts the name, the service plan is offered, the cluster is the project's, the portal's can-create says yes, the boot image is chosen, and the vc-frontend-next release zip answers 200. Returns a confirmation code valid 30 minutes in this server process; show the plan to the user and wait for an explicit yes before portal_create.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: str(`the environment name without the project prefix: 3–32 lower-case letters and digits, no dashes; the hosts become ${PROJECT}-<name>.${ENV_DOMAIN} and front-${PROJECT}-<name>.${ENV_DOMAIN}`),
        servicePlan: str(`a service plan the portal offers; default ${DEFAULT_PLAN}`),
        cluster: str("the cluster, only when the project offers more than one (portal_plan then says which)"),
        imageTag: str("an exact platform image tag, when the user named one"),
        taskCode: str("a task code the user's request names, e.g. VCST-7307"),
        frontendVersion: str("a vc-frontend-next release tag; default the latest release"),
      },
      additionalProperties: false,
    },
    async run({ name, servicePlan, cluster, imageTag, taskCode, frontendVersion }) {
      assertEnvName(name);
      const p = portal();
      const plan = servicePlan || DEFAULT_PLAN;
      const nameCheck = await assertNameFree(p, name, ": pick another name, or check it with portal_status");
      const settings = await p.clientSettings();
      const offered = settings?.availableServicePlans || [];
      if (!offered.includes(plan)) throw new PortalError(`service plan ${plan} is not offered (${offered.join(", ") || "none listed"})`);
      const clusterName = pickCluster(settings, cluster);
      const can = await p.canCreate(plan);
      if (!can?.canCreate) throw new PortalError(`the portal says no environment can be created on ${plan} now (scale units?): ${JSON.stringify(can).slice(0, 300)}`);
      const boot = pickBootImage(await p.tags(), { imageTag, taskCode });
      if (!boot.tag) throw new PortalError(`no boot image: ${boot.why}`);
      const fe = await frontendRelease(frontendVersion);
      const zipStatus = await httpStatus(fe.zip, { method: "HEAD", redirect: "follow" });
      if (zipStatus !== 200) throw new PortalError(`the vc-frontend-next ${fe.version} zip answers ${zipStatus}: ${fe.zip}`);
      const request = newEnvironmentBody({
        name, servicePlan: plan, dbProvider: DB_PROVIDER, project: PROJECT, clusterName,
        imageRepository: `${REGISTRY}/${PROJECT}/platform`, imageTag: boot.tag, frontendApp: FRONTEND_APP, frontendZip: fe.zip,
      });
      const code = createHash("sha256").update(JSON.stringify(request)).update(randomBytes(8)).digest("hex").slice(0, 8).toUpperCase();
      const expires = Date.now() + PLAN_TTL_MS;
      plans.set(code, { request, expires });
      return {
        code, expiresAt: new Date(expires).toISOString(), created: false,
        environment: `${PROJECT}-${name}`, nameCheck, servicePlan: plan, cluster: clusterName, dbProvider: DB_PROVIDER,
        platformImage: `${PROJECT}/platform:${boot.tag}`, platformVersion: boot.platform, bootImageRule: boot.rule, bootImageWhy: boot.why,
        frontend: { version: fe.version, zip: fe.zip, published: fe.published },
        hosts: { platform: `https://${PROJECT}-${name}.${ENV_DOMAIN}`, storefront: `https://front-${PROJECT}-${name}.${ENV_DOMAIN}` },
        request,
        next: "Nothing is created yet. Show this plan to the user; on an explicit yes call portal_create with this code. Creating uses the project's scale units.",
      };
    },
  },

  portal_create: {
    description: "THE ONLY WRITE: create the environment a portal_plan of this session composed, by its confirmation code. Call it only after the user said yes to that plan in chat. Never call it twice for one plan: if it reports no answer, check portal_environments, and plan again only if the environment is absent.",
    inputSchema: { type: "object", required: ["confirm"], properties: { confirm: str("the code portal_plan returned") }, additionalProperties: false },
    async run({ confirm }) {
      const key = String(confirm || "").toUpperCase();
      const entry = plans.get(key);
      if (!entry) throw new PortalError(`no plan with code ${JSON.stringify(confirm)} in this server process (codes live 30 minutes, are used once and do not survive a restart): run portal_plan again`);
      plans.delete(key);
      if (Date.now() > entry.expires) throw new PortalError("that plan is older than 30 minutes: run portal_plan again");
      const { name, servicePlan } = entry.request;
      const p = portal();
      await assertNameFree(p, name, ": nothing was sent");
      const can = await p.canCreate(servicePlan);
      if (!can?.canCreate) throw new PortalError(`the portal no longer allows a ${servicePlan} environment: nothing was sent`);
      log(`creating ${PROJECT}-${name}`);
      await p.create(entry.request);
      let found = { env: null, via: null };
      for (let i = 0; i < 5 && !found.env; i++) {
        found = await p.findEnvironment(name);
        if (!found.env) await new Promise((r) => setTimeout(r, 2000));
      }
      const { env, via } = found;
      return {
        created: true, environment: `${PROJECT}-${name}`, visibleInPortal: !!env, via, status: env?.status || null, syncStatus: env?.syncStatus || null,
        note: env ? undefined : "The portal accepted the request, but the key's user does not see the environment yet: the portal shows a user only the environments they were given. portal_status still checks its hosts directly.",
        next: "Follow it with portal_status every few minutes. The platform is usually Healthy in ~7 minutes, and early 'Cannot open database' restarts are normal; the storefront host gets DNS about 20 minutes after that.",
      };
    },
  },

  portal_status: {
    description: "How one environment is doing: the portal's status and sync status (when the key's user can see it), the platform's /health checks, and whether the storefront host answers. The hosts are checked even when the portal shows the user nothing, since it lists only the environments a user was given. Read-only; the environment's hosts are called without any key.",
    inputSchema: { type: "object", required: ["name"], properties: { name: str("the environment name without the project prefix") }, additionalProperties: false },
    async run({ name }) {
      assertEnvName(name);
      const { env, via } = await portal().findEnvironment(name);
      const platform = `https://${PROJECT}-${name}.${ENV_DOMAIN}`;
      const storefront = `https://front-${PROJECT}-${name}.${ENV_DOMAIN}`;
      const health = await platformHealth(platform);
      const front = await httpStatus(storefront);
      const hostUp = typeof health.code === "number";
      return {
        // true: the portal shows it, or its platform host answers. null: neither — absent, or minutes old, or
        // not given to this user; never a confident "does not exist".
        exists: env || hostUp ? true : null, environment: `${PROJECT}-${name}`, visibleInPortal: !!env, via,
        note: env ? undefined : hostUp
          ? "The key's user does not see this environment in the portal (it lists only environments a user was given), but its platform host answers, so it exists."
          : "The key's user does not see this environment and its platform host has no answer yet: it does not exist, or it was created minutes ago, or it exists but was not given to this user.",
        status: env?.status || null, syncStatus: env?.syncStatus || null,
        servicePlan: env?.labels?.servicePlan || null, cluster: env?.labels?.cluster || null, created: env?.created || null,
        platform: { url: platform, health },
        storefront: { url: storefront, status: front, note: front === "no DNS" ? "the storefront host gets DNS about 20 minutes after the platform is healthy" : undefined },
      };
    },
  },
};

export function main() {
  serve({
    name: "vc-start-cloud",
    instructions: "VirtoCloud portal tools of /vc-start:cloud. portal_create is the only write and needs a portal_plan code the user approved in chat.",
    tools: TOOLS,
  });
}
