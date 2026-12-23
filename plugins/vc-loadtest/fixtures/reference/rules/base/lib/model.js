// The harness's version helpers (lib/model.js), as the version hashes use them: the canonical form (sorted keys, no
// whitespace, "_" keys out) and what modelVersion hashes (harness v2: groups, methodology and data together).
export function canonical(value) {
  return JSON.stringify(strip(value));
}
function strip(v) {
  if (Array.isArray(v)) return v.map(strip);
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v).sort()) if (!k.startsWith("_")) out[k] = strip(v[k]);
    return out;
  }
  return v;
}
export function modelVersionInput(model) {
  if (!model || !model.methodology) return model && model.groups;
  return { groups: model.groups, methodology: model.methodology, data: model.data };
}
