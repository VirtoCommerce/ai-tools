// The harness's canonical form (lib/model.js), as the version hashes use it: sorted keys, no whitespace, "_" keys out.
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
