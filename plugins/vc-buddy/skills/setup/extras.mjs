// What Buddy uses besides the tools every task needs: other skills and the QA clone. Read from the disk only. A missing
// one never makes the machine "not ready"; the setup skill says what to do about each.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const read = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};
const older = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split(/[.-]/).slice(0, 3).map(Number));
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && !(x[i] > y[i]);
};

/** @param {{ home: string, repo: string, qa?: string }} where `repo`: the vc-frontend clone; `qa`: the ai-tools clone when it is elsewhere */
export function extras({ home, repo, qa }) {
  const installed = read(join(home, ".claude", "plugins", "installed_plugins.json"))?.plugins ?? {};
  // A plugin installed for one project works only in that folder.
  const lacks = (name, min, folder) => {
    const versions = (installed[`${name}@ai-tools`] ?? []).filter((x) => x.scope === "user" || (x.projectPath && folder && resolve(x.projectPath) === resolve(folder))).map((x) => x.version);
    if (!versions.length) return `plugin ${name} is not installed`;
    return versions.every((v) => older(v, min)) ? `plugin ${name} ${versions[0]} is older than ${min}` : null;
  };
  const line = (id, problems, ready) => {
    const found = problems.filter(Boolean);
    return { id, ok: !found.length, detail: found.length ? found.join("; ") : ready };
  };

  const clone = [qa, join(dirname(repo), "ai-tools"), join(home, "vc", "ai-tools")].filter(Boolean).find((d) => existsSync(join(d, ".claude", "commands", "qa-test.md")));
  const lanes = Object.keys(read(join(clone ?? "", ".mcp.json"))?.mcpServers ?? {});
  return [
    line("storefront-review", [lacks("vc-frontend", "0.5.0", repo)], "code-review of the vc-frontend plugin"),
    line("module-review", [!existsSync(join(home, ".claude", "skills", "review-pr-virto", "SKILL.md")) && "skill review-pr-virto is not linked"], "review-pr-virto"),
    line("own-environment", [lacks("vc-start", "0.2.0", repo), lacks("vc-secrets", "0.4.0", repo)], "plugins installed; the keys show when an environment is planned"),
    line("full-testing", clone
      ? [
          !existsSync(join(clone, "node_modules")) && "npm ci was not run in the clone",
          lacks("vc-test", "0.17.1", clone), lacks("vc-fix", "0.21.0", clone), lacks("vc-init", "0.15.0", clone),
          !["playwright-chrome", "playwright-edge", "playwright-firefox"].every((l) => lanes.includes(l)) && "/project-init was not run in the clone: no browser lanes",
        ]
      : ["no ai-tools clone"], existsSync(join(clone ?? "", "test-accounts.local.json")) ? clone : `${clone}; only for a task's own environment: no team test accounts`),
  ];
}
