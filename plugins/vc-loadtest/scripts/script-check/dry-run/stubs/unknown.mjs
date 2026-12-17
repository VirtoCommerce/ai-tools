// A module the dry-run has no stub for: the group fails here, naming it.
const name = new URL(import.meta.url).searchParams.get("module");
throw new Error(`the dry-run has no stub for ${name} — the script imports a module k6 runs and Node cannot`);
