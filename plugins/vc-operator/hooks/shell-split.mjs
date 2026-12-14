// Shell-style tokeniser for the vc-operator guard. It splits a Bash command into its simple commands and
// tokenises each one, so a rule sees `git push origin dev` in `cd wt && git push origin dev` and does not
// see it inside a quoted commit message. scan() also reports what a rule needs about the shell around the
// words: the separator before and after each command, whether it runs in a ( ) subshell, the files written
// through a redirect, the words holding an unquoted brace expression (`{a,b}`, `{x..y}`), and `hidden` —
// something the shell would compute or write out of sight (a substitution, a variable, a brace expansion, a
// heredoc, a redirect into a file). Tokens stay as written; expandWords() gives the words the shell would make
// of brace expressions. Redirections are dropped from the tokens, so `dev>/dev/null` still reads as `dev`.

const isExpansion = (c) => c !== undefined && /[A-Za-z0-9_{(@*#?$!'"-]/.test(c);

/**
 * @returns {{ segments: Array<{ tokens: string[], braced: number[], prev: string | null, next: string | null,
 *   subshell: boolean }>, hidden: boolean, writes: string[] }}
 */
export function scan(command) {
  const s = String(command);
  const segments = [];
  const writes = [];
  let tokens = [];
  let braced = [];
  let hidden = false;
  let depth = 0;
  let startDepth = 0;
  let prev = null;
  let i = 0;

  const endSegment = (sep) => {
    if (tokens.length) segments.push({ tokens, braced, prev, next: sep, subshell: startDepth > 0 });
    tokens = [];
    braced = [];
    prev = sep;
  };
  const push = (token, brace = false) => {
    if (!tokens.length) startDepth = depth;
    if (brace) braced.push(tokens.length);
    tokens.push(token);
  };

  // Copies a balanced (...) starting at s[i] === "(" and moves past it.
  const balanced = () => {
    let level = 0;
    let out = "";
    do {
      if (s[i] === "(") level++;
      else if (s[i] === ")") level--;
      out += s[i++];
    } while (i < s.length && level > 0);
    return out;
  };

  // `bare` holds the word's unquoted characters, a quoted or escaped one as \0, to find brace expressions.
  const word = () => {
    let out = "";
    let bare = "";
    let quoted = false;
    while (i < s.length) {
      const c = s[i];
      if (c === "\\") {
        if (i + 1 < s.length && s[i + 1] !== "\n") out += s[i + 1];
        bare += "\0";
        i += 2;
        quoted = true;
      } else if (c === "'") {
        const end = s.indexOf("'", i + 1);
        const stop = end < 0 ? s.length : end;
        out += s.slice(i + 1, stop);
        bare += "\0";
        i = stop + 1;
        quoted = true;
      } else if (c === '"') {
        i++;
        quoted = true;
        while (i < s.length && s[i] !== '"') {
          if (s[i] === "\\" && i + 1 < s.length && '"\\$`\n'.includes(s[i + 1])) {
            if (s[i + 1] !== "\n") out += s[i + 1];
            i += 2;
            continue;
          }
          if (s[i] === "`" || (s[i] === "$" && isExpansion(s[i + 1]))) hidden = true;
          out += s[i++];
        }
        bare += "\0";
        i++;
      } else if (c === "`") {
        hidden = true;
        const end = s.indexOf("`", i + 1);
        const stop = end < 0 ? s.length : end;
        out += s.slice(i, stop + 1);
        i = stop + 1;
      } else if (c === "$" && isExpansion(s[i + 1])) {
        hidden = true;
        out += s[i++];
        if (s[i] === "(") out += balanced();
      } else if (/\s/.test(c) || ";&|<>()".includes(c)) {
        break;
      } else {
        bare += c;
        out += s[i++];
      }
    }
    const brace = hasBraceExpression(bare);
    if (brace) hidden = true;
    return { out, quoted, brace };
  };

  // At a redirection operator: consume it and its target; a write to anything but /dev/null or an fd is
  // recorded and makes the command hidden.
  const redirect = () => {
    const first = s[i];
    if (s[i + 1] === "(") {
      hidden = true;
      i++;
      push(first + balanced());
      return;
    }
    let op = s[i++];
    while (i < s.length && "<>&|".includes(s[i])) op += s[i++];
    if (op.startsWith("<<")) hidden = true;
    while (s[i] === " " || s[i] === "\t") i++;
    const target = word().out;
    if (!op.includes(">")) return;
    if (target === "/dev/null" || (op.endsWith("&") && /^(\d+|-)$/.test(target))) return;
    hidden = true;
    writes.push(target);
  };

  while (i < s.length) {
    const c = s[i];
    if (c === "\n" || c === ";") {
      endSegment(c);
      i++;
    } else if (c === "(") {
      endSegment(c);
      depth++;
      i++;
    } else if (c === ")") {
      endSegment(c);
      depth = Math.max(0, depth - 1);
      i++;
    } else if (c === "&") {
      if (s[i + 1] === ">") {
        i++;
        redirect();
      } else {
        const sep = s[i + 1] === "&" ? "&&" : "&";
        endSegment(sep);
        i += sep.length;
      }
    } else if (c === "|") {
      const sep = s[i + 1] === "|" ? "||" : "|";
      endSegment(sep);
      i += sep.length;
    } else if (c === " " || c === "\t" || c === "\r") {
      i++;
    } else if (c === "<" || c === ">") {
      redirect();
    } else if (c === "#") {
      while (i < s.length && s[i] !== "\n") i++;
    } else {
      const start = i;
      const w = word();
      if (i === start) i++;
      if (!w.quoted && /^\d+$/.test(w.out) && (s[i] === "<" || s[i] === ">")) redirect();
      else push(w.out, w.brace);
    }
  }
  endSegment(null);
  return { segments, hidden, writes };
}

// A `{…}` holding a `,` or `..` at its own level, the forms bash and zsh expand into several words.
function hasBraceExpression(bare) {
  const open = [];
  for (let i = 0; i < bare.length; i++) {
    const c = bare[i];
    if (c === "{") open.push(false);
    else if (c === "}" && open.length) {
      if (open.pop()) return true;
    } else if (open.length && (c === "," || (c === "." && bare[i + 1] === "."))) open[open.length - 1] = true;
  }
  return false;
}

// The words of `{a,b}` groups and `{x..y}` sequences (`{**/,}.env` → `**/.env`, `.env`); a group with
// neither loses its braces. Iterative, so no input can exhaust the stack; null past a cap on length, steps
// or words.
export function expandBraces(glob, cap = 256) {
  if (glob.length > 4096 && glob.includes("{")) return null;
  const out = [];
  const todo = [glob];
  for (let steps = 0; todo.length; steps++) {
    if (steps > cap * 4 || todo.length + out.length > cap * 4) return null;
    const one = todo.pop();
    const g = firstGroup(one);
    if (g === null) {
      if (out.push(one) > cap) return null;
      continue;
    }
    const cuts = [g.open, ...g.commas, g.close];
    const items = g.commas.length
      ? cuts.slice(0, -1).map((c, n) => one.slice(c + 1, cuts[n + 1]))
      : sequence(one.slice(g.open + 1, g.close), cap);
    if (items === null) return null;
    // Pushed last-first, so the words come out in the shell's order.
    for (const item of items.reverse()) todo.push(one.slice(0, g.open) + item + one.slice(g.close + 1));
  }
  return out;
}

// The first `{` that has a matching `}`, with the commas at its own level.
function firstGroup(one) {
  for (let open = one.indexOf("{"); open >= 0; open = one.indexOf("{", open + 1)) {
    const commas = [];
    let depth = 0;
    for (let i = open; i < one.length; i++) {
      if (one[i] === "{") depth++;
      else if (one[i] === "}" && --depth === 0) return { open, close: i, commas };
      else if (one[i] === "," && depth === 1) commas.push(i);
    }
  }
  return null;
}

// `{1..5}`, `{a..e}`, with an optional step; any other body stands for itself. Null past the cap.
function sequence(body, cap) {
  const m = body.match(/^(-?\d+|[A-Za-z])\.\.(-?\d+|[A-Za-z])(?:\.\.(-?\d+))?$/);
  if (!m || /\d/.test(m[1]) !== /\d/.test(m[2])) return [body];
  const numeric = /\d/.test(m[1]);
  const [from, to] = numeric ? [Number(m[1]), Number(m[2])] : [m[1].charCodeAt(0), m[2].charCodeAt(0)];
  const step = Math.abs(Number(m[3] ?? 1)) || 1;
  if (Math.abs(to - from) / step >= cap) return null;
  const items = [];
  for (let v = from; from <= to ? v <= to : v >= to; v += from <= to ? step : -step)
    items.push(numeric ? String(v) : String.fromCharCode(v));
  return items;
}

// The words the shell makes of a segment's tokens: each braced token becomes its expansions. Null when one
// expands past the cap.
export function expandWords({ tokens, braced }) {
  const words = [];
  for (let k = 0; k < tokens.length; k++) {
    const expanded = braced.includes(k) ? expandBraces(tokens[k]) : [tokens[k]];
    if (expanded === null) return null;
    words.push(...expanded);
  }
  return words;
}

export const splitCommands = (command) => scan(command).segments.map((segment) => segment.tokens);
