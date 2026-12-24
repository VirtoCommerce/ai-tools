#!/usr/bin/env node
// PreToolUse hook — BLOCKS a raw call to the catalog bulk delete, `POST /api/catalog/listentries/delete`.
//
// WHY. That endpoint deletes EVERY entry in scope when its `objectIds` is empty or missing — and a body of the wrong
// shape (`{ listEntries: [...] }`, `{ ids: [...] }`) is the same as a missing one. Nothing in such a request looks
// wrong, and the server answers as if it deleted one product. 2026-12-21 12:09 UTC: a test-runner subagent cleaning up
// ONE fixture product sent `{ listEntries: [{ id, type: 'product' }] }` from a scratch script and deleted all 879
// categories and 5314 products of every catalog on vcst (the stand needed a database restore). The repo already had
// the guard — `deleteListEntries` in scripts/lib/seed-common.mjs refuses an empty or malformed id list — but an ad-hoc
// script never reached it, and a prompt rule would not have either: the agent wrote the request itself.
//
// WHAT IT BLOCKS. A Bash / PowerShell command, or a Write / Edit / MultiEdit, with a code line (not a comment) that
// names `listentries/delete` — also when the same text calls `deleteListEntries(` elsewhere. Only seed-common.mjs
// (the guard) and this hook are exempt. The check is on the text, so it catches a heredoc scratch script, an
// inline `node -e`, curl and Invoke-RestMethod alike. It does not look at the body: any raw call is refused, because a
// body that looks right to the author is exactly how the incident happened.
//
// WHAT TO DO INSTEAD (the message says it too): delete products with `DELETE /api/catalog/products?ids=…` and
// categories with `DELETE /api/catalog/categories?ids=…` — an empty `ids` there deletes nothing — or import
// `deleteListEntries(ids, 'CatalogProduct' | 'Category', { via })` from scripts/lib/seed-common.mjs.
//
// Fails open: a hook error lets the call through (a broken guard must not stop all shell work), and says so on stderr.
import { readFileSync } from 'node:fs';

const RAW = /listentries\/delete/i;
// The guard's own implementation and this hook may name the endpoint in code; nothing else may.
const OWNERS = /(^|[\\/])(scripts[\\/]lib[\\/]seed-common\.mjs|\.claude[\\/]hooks[\\/]block-catalog-wipe\.mjs)$/;
// A comment line may name it (the seeders explain why they use the helper); a code line may not, even beside a
// deleteListEntries( call — the mention of the helper used to clear the whole text.
const COMMENT = /^\s*(\/\/|\/\*|\*|#)/;

function texts(tool, input = {}) {
  switch (tool) {
    case 'Bash':
    case 'PowerShell':
      return [input.command];
    case 'Write':
      return [input.content];
    case 'Edit':
      return [input.new_string];
    case 'MultiEdit':
      return (input.edits ?? []).map((e) => e?.new_string);
    default:
      return [];
  }
}

try {
  const event = JSON.parse(readFileSync(0, 'utf8'));
  if (OWNERS.test(String(event.tool_input?.file_path ?? ''))) process.exit(0);
  const text = texts(event.tool_name ?? '', event.tool_input).filter((t) => typeof t === 'string').join('\n');
  if (!text.split(/\r?\n/).some((line) => RAW.test(line) && !COMMENT.test(line))) process.exit(0);
  const reason =
    'Blocked: a raw call to POST /api/catalog/listentries/delete. With an empty or missing objectIds — and a body of ' +
    'any other shape, e.g. { listEntries: [...] } or { ids: [...] } — it deletes EVERY product and category in scope ' +
    '(2026-12-21: one fixture cleanup wiped the whole vcst catalog). Delete by id instead: ' +
    'DELETE /api/catalog/products?ids=<id>&ids=<id> and DELETE /api/catalog/categories?ids=<id> (an empty ids deletes ' +
    'nothing), or call deleteListEntries(ids, "CatalogProduct" | "Category", { via }) from scripts/lib/seed-common.mjs, ' +
    'which refuses an empty or malformed id list.';
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } }));
  process.exit(0);
} catch (err) {
  process.stderr.write(`block-catalog-wipe hook error: ${err?.message ?? err}\n`);
  process.exit(0);
}
