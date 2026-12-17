// Shell-style tokeniser for the vc-dev-buddy guard. It splits a Bash command into its simple commands and
// tokenises each one, so a rule sees `git push origin dev` in `cd wt && git push origin dev` and does not
// see it inside a quoted commit message. scan() also reports what a rule needs about the shell around the
// words: the separator before and after each command, whether it runs in a ( ) subshell, the files written
// through a redirect, the words holding an unquoted brace expression (`{a,b}`, `{x..y}`), and `hidden` —
// something the shell would compute or write out of sight (a substitution, a variable, a brace expansion, a
// heredoc, a redirect into a file). Nothing is expanded: tokens stay as written. Redirections are dropped from
// the tokens, so `dev>/dev/null` still reads as `dev`.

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

export const splitCommands = (command) => scan(command).segments.map((segment) => segment.tokens);
