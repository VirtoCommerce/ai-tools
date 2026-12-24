// scripts/script-check/schema.mjs — the script's documents against the stand's live schema (spec §4.1 step 3).
//
// The spec names `graphql-inspector validate`; the plugin uses the `graphql` package instead (a dependency in
// plugins/vc-loadtest/package.json): `buildClientSchema` over the stand's introspection, then `validate` with the
// specified rules (removed fields, unknown types and arguments, wrong variable types) and, separately,
// `NoDeprecatedCustomRule` (fields and arguments the schema marks deprecated — a warning, not a failure). That is
// what graphql-inspector's `validate` does underneath, without a second toolchain of ~40 packages in the plugin.
//
// Introspection comes from the storefront's /graphql (model.json environment.storefrontUrl — the endpoint the
// script itself calls), anonymously: no token is needed or sent. If the stand closes introspection (HTTP error,
// GraphQL errors, no __schema) or answers only part of it (a schema with no query root, one buildClientSchema
// refuses), the step is SKIPPED with a note and the rest of the check goes on (spec §4.1).
import { buildClientSchema, getIntrospectionQuery, NoDeprecatedCustomRule, parse, validate } from "graphql";

/**
 * Fetch the introspection result. Never throws: a closed or unreachable endpoint is { skipped: true, note }.
 * @param {string} storefrontUrl
 * @param {{ fetchImpl?: typeof fetch, timeoutMs?: number }} [opts]
 */
export async function fetchIntrospection(storefrontUrl, { fetchImpl = globalThis.fetch, timeoutMs = 60000 } = {}) {
  if (!storefrontUrl) return { skipped: true, note: "model.json has no environment.storefrontUrl — schema check skipped" };
  const url = `${String(storefrontUrl).replace(/\/+$/, "")}/graphql`;
  try {
    const r = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ operationName: "IntrospectionQuery", query: getIntrospectionQuery() }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { skipped: true, note: `introspection is closed on ${url} (HTTP ${r.status}) — schema check skipped` };
    const body = await r.json();
    if (!body || !body.data || !body.data.__schema) {
      const msg = body && body.errors && body.errors[0] ? body.errors[0].message : "no __schema in the answer";
      return { skipped: true, note: `introspection is closed on ${url} (${msg}) — schema check skipped` };
    }
    // A partial answer — a schema without its query root (seen live on platform 3.1119: "unknown type: Query") — is
    // as good as closed: there is no schema to validate against.
    const partial = schemaProblem(body.data);
    if (partial) return { skipped: true, note: `introspection on ${url} is partial (${partial}) — schema check skipped` };
    return { skipped: false, url, introspection: body.data };
  } catch (e) {
    return { skipped: true, note: `introspection on ${url} failed (${e.message}) — schema check skipped` };
  }
}

/** Why an introspection result cannot be built into a schema (a partial or broken answer), or null. Never throws. */
export function schemaProblem(data) {
  if (!data?.__schema?.queryType?.name) return "no query type";
  try {
    buildClientSchema(data);
    return null;
  } catch (e) {
    return String(e?.message || e).split("\n")[0].slice(0, 200);
  }
}

/** Accept { data: { __schema } }, { __schema } or a skipped result. */
function toSchema(introspection) {
  const data = introspection && introspection.data ? introspection.data : introspection;
  if (!data || !data.__schema) throw new Error("not an introspection result (no __schema)");
  return buildClientSchema(data);
}

/**
 * Validate documents. `docs` = { operationName: text }.
 * @returns {{ skipped: boolean, note?: string, valid?: boolean, documents: Array<{op, valid, errors: string[], deprecated: string[]}> }}
 */
export function validateDocuments(introspectionOrSkip, docs) {
  if (!introspectionOrSkip || introspectionOrSkip.skipped) {
    return { skipped: true, note: (introspectionOrSkip && introspectionOrSkip.note) || "no introspection — schema check skipped", documents: [] };
  }
  const raw = introspectionOrSkip.introspection || introspectionOrSkip;
  const problem = schemaProblem(raw && raw.data ? raw.data : raw);
  if (problem) return { skipped: true, note: `the introspection result cannot be built into a schema (${problem}) — schema check skipped`, documents: [] };
  const schema = toSchema(raw);
  const documents = [];
  for (const [op, text] of Object.entries(docs).sort(([a], [b]) => a.localeCompare(b))) {
    let ast;
    try {
      ast = parse(text);
    } catch (e) {
      documents.push({ op, valid: false, errors: [`syntax: ${e.message}`], deprecated: [] });
      continue;
    }
    const errors = validate(schema, ast).map((e) => e.message);
    const deprecated = validate(schema, ast, [NoDeprecatedCustomRule]).map((e) => e.message);
    documents.push({ op, valid: errors.length === 0, errors, deprecated });
  }
  return { skipped: false, valid: documents.every((d) => d.valid), documents };
}
