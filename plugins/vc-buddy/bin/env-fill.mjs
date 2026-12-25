#!/usr/bin/env node
// Fills a new, empty test environment: the demo store with products and prices, an admin and a buyer, the search index.
//   env-fill.mjs <platform url> <storefront url>
// Prints { ok, name, credentials, ... } without passwords: they are in the file `credentials` names, in the plugin's data
// folder, for the operator to open. Run it again after a failure: it goes on where it stopped. Exit 0 ready, 1 not.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { credentialsFile, fill, isReady, readCredentials, Stop, target } from "../lib/env-fill.mjs";

const page = (name, c) => `# ${name}

| | Address | Login | Password |
|---|---|---|---|
| Storefront (buyer) | ${c.storefront} | ${c.buyer.login} | \`${c.buyer.password}\` |
| Back office (admin) | ${c.platform} | ${c.admin.login} | \`${c.admin.password}\` |

Only on this computer. The script reads the block below when it runs again:

\`\`\`json
${JSON.stringify(c)}
\`\`\`
`;

let out;
try {
  const [platformUrl, storefrontUrl] = process.argv.slice(2);
  if (!platformUrl || !storefrontUrl) throw new Stop("usage: env-fill.mjs <platform url> <storefront url>");
  const { name, platform, storefront } = target(platformUrl, storefrontUrl);
  const file = credentialsFile(name);
  mkdirSync(dirname(file), { recursive: true });
  const result = await fill({
    platform, storefront, saved: readCredentials(name),
    save: (c) => writeFileSync(file, page(name, c), { mode: 0o600 }),
    say: (line) => process.stderr.write(`${line}\n`),
  });
  out = { ok: isReady(result), name, platform, storefront, credentials: file, ...result };
} catch (err) {
  out = { ok: false, reason: err instanceof Stop ? err.message : `${err.message}${err.cause?.code ? ` (${err.cause.code})` : ""}` };
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
process.exitCode = out.ok ? 0 : 1;
