// The option tables of the vc-dev-buddy guard's allow list (spec §6) and the parser that reads arguments
// by them: pure data and one pure function, no disk, no platform. guard-rules.mjs adds the positional
// rules beside them.

// Option tables of the allow list. Each maps an option, exactly as written (no abbreviations), to F (no
// value), V (a value: the next token, `=value`, or attached to a short option) or O (an optional value,
// only as `=value` or attached). An option outside its table means no allow.
const F = "flag";
export const V = "value";
const O = "optional";

// Splits args by a table: `ok` is false when an option is not in it; values of known options are kept
// out of `words`; an unknown option takes no value, so the token after it stays a word (fails closed).
export function parseOptions(args, table, { numeric = false } = {}) {
  const words = [];
  const values = [];
  const afterDash = [];
  let ok = true;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "--") {
      afterDash.push(...args.slice(k + 1));
      break;
    }
    if (a === "-" || !a.startsWith("-")) words.push(a);
    else if (numeric && /^-\d+$/.test(a)) values.push(["-<n>", a.slice(1)]);
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = eq < 0 ? a : a.slice(0, eq);
      const kind = table[name];
      if (!kind || (kind === F && eq >= 0)) ok = false;
      else if (eq >= 0) values.push([name, a.slice(eq + 1)]);
      else values.push([name, kind === V ? args[++k] : undefined]);
    } else {
      for (let j = 1; j < a.length; j++) {
        const name = `-${a[j]}`;
        const kind = table[name];
        if (!kind) {
          ok = false;
          break;
        }
        if (kind === F) {
          values.push([name, undefined]);
          continue;
        }
        const attached = a.slice(j + 1).replace(/^=/, "");
        values.push([name, attached || (kind === V ? args[++k] : undefined)]);
        break;
      }
    }
  }
  return { ok, words, values, afterDash };
}

export const GIT = {
  status: { "-s": F, "--short": F, "-b": F, "--branch": F, "--porcelain": O, "-u": O, "--untracked-files": O },
  diff: { "--stat": F, "--name-only": F, "--name-status": F, "--cached": F, "--staged": F, "-U": O, "--unified": V,
    "--color": O, "--no-color": F, "--check": F, "-w": F, "--ignore-all-space": F, "--word-diff": O, "--merge-base": F },
  log: { "--oneline": F, "-n": V, "--max-count": V, "--format": V, "--pretty": O, "--graph": F, "--decorate": O,
    "--stat": F, "--name-only": F, "--name-status": F, "-p": F, "--patch": F, "--follow": F, "--since": V, "--until": V,
    "--author": V, "--grep": V, "--first-parent": F, "--merges": F, "--no-merges": F, "--reverse": F, "--date": V },
  show: { "--stat": F, "--name-only": F, "--name-status": F, "--format": V, "--pretty": O, "--oneline": F, "-U": O,
    "--no-patch": F, "-s": F },
  fetch: { "--prune": F, "-p": F, "--tags": F, "--all": F, "--quiet": F, "-q": F },
  pull: { "--ff-only": F, "--rebase": F, "--no-rebase": F },
  add: { "-A": F, "--all": F, "-u": F, "--update": F, "-N": F, "--intent-to-add": F },
  commit: { "-m": V, "--message": V, "-F": V, "--file": V, "-a": F, "--all": F },
  push: { "-u": F, "--set-upstream": F },
  switch: { "-c": V, "--create": V },
  checkout: { "-b": V },
  restore: { "--staged": F, "-S": F, "--source": V, "-s": V },
  branch: { "-a": F, "-r": F, "-v": F, "--list": F, "--show-current": F, "--merged": F, "--no-merged": F, "-d": F },
  rebase: { "--continue": F, "--abort": F, "--skip": F, "--onto": V },
  "rev-parse": { "--abbrev-ref": F, "--show-toplevel": F, "--short": O, "--verify": F, "--git-dir": F,
    "--is-inside-work-tree": F },
  "merge-base": { "--is-ancestor": F },
  "ls-files": { "--others": F, "-o": F, "--exclude-standard": F, "--modified": F, "-m": F, "--deleted": F, "-d": F,
    "--cached": F, "-c": F },
  "cat-file": { "-t": F, "-s": F, "-e": F, "-p": F },
  blame: { "-L": V, "-w": F },
  grep: { "-n": F, "-i": F, "-l": F, "-w": F, "-e": V, "-F": F, "-E": F, "-c": F, "--count": F },
};
// Subcommands whose first word picks a mode with its own table.
export const GIT_MODES = {
  worktree: { add: { "-b": V }, list: {}, prune: {} },
  stash: { push: { "-u": F, "-m": V }, list: {}, show: {}, pop: {}, apply: {} },
  remote: { "get-url": {}, show: {} },
};

const GH_READ = { "--json": V, "--jq": V, "-q": V };
const GH_TEXT = { "--title": V, "-t": V, "--body": V, "-b": V, "--body-file": V, "-F": V };
const GH_COMMENT = { "--body": V, "-b": V, "--body-file": V, "-F": V };
export const GH = {
  "pr create": { ...GH_TEXT, "--base": V, "-B": V, "--head": V, "-H": V, "--draft": F, "-d": F, "--label": V, "-l": V,
    "--assignee": V, "-a": V },
  "pr view": { ...GH_READ, "--comments": F, "-c": F },
  "pr checks": { ...GH_READ, "--watch": F, "--required": F },
  "pr list": { ...GH_READ, "--state": V, "-s": V, "--limit": V, "-L": V, "--author": V, "-A": V, "--base": V, "-B": V,
    "--head": V, "-H": V, "--label": V, "-l": V, "--search": V, "-S": V },
  "pr diff": { "--name-only": F, "--patch": F, "--color": V },
  "pr status": { ...GH_READ },
  "pr edit": { ...GH_TEXT, "--add-label": V, "--remove-label": V },
  "pr comment": GH_COMMENT,
  "pr ready": {},
  "issue view": { ...GH_READ, "--comments": F, "-c": F },
  "issue list": { ...GH_READ, "--state": V, "-s": V, "--limit": V, "-L": V, "--label": V, "-l": V, "--assignee": V,
    "-a": V, "--author": V, "-A": V, "--search": V, "-S": V },
  "issue create": GH_TEXT,
  "issue edit": GH_TEXT,
  "issue comment": GH_COMMENT,
  "run view": { ...GH_READ, "--log": F, "--log-failed": F, "--job": V, "-j": V },
  "run list": { ...GH_READ, "--limit": V, "-L": V, "--branch": V, "-b": V, "--workflow": V, "-w": V, "--status": V, "-s": V },
  "run watch": { "--exit-status": F, "--interval": V, "-i": V },
  "run rerun": { "--failed": F, "--job": V, "-j": V },
  "repo view": { ...GH_READ },
  "search code": { ...GH_READ, "--extension": V, "--filename": V, "--language": V, "--limit": V, "-L": V, "--match": V,
    "--owner": V, "--size": V },
};
export const GH_API = { "-X": V, "--method": V, "-f": V, "--raw-field": V, "-F": V, "--field": V, "-q": V, "--jq": V,
  "--paginate": F, "-i": F, "--include": F, "--silent": F, "-H": V, "--header": V };

export const YARN_BLOCKED = new Set(["dlx", "exec", "node", "workspace", "workspaces", "set", "plugin", "config", "npm", "pnpify",
  "up", "add", "remove", "patch", "create", "link", "unlink", "constraints", "stage", "cache", "version", "init", "rebuild",
  "dedupe", "unplug", "upgrade-interactive", "pack", "patch-commit"]);
export const YARN_INSTALL = { "--immutable": F, "--mode": V, "--check-cache": F };

export const DOTNET = { "-c": V, "--configuration": V, "--no-restore": F, "--filter": V, "-v": V };
