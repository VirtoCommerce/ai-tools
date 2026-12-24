// jslib jsonpath stub: imported by some request classes, used by none (the harness research, B3). A call fails the
// group with a clear reason rather than an answer this stub would have to invent.
const no = (fn) => () => { throw new Error(`jsonpath.${fn}() is not available in a dry-run`); };
export default { query: no("query"), value: no("value"), paths: no("paths"), nodes: no("nodes") };
