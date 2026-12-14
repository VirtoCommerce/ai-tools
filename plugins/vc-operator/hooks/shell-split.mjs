// Shell-style tokeniser for the vc-operator guard. It splits a Bash command into its simple commands and
// tokenises each one, so a rule sees `git push origin dev` in `cd wt && git push origin dev` and does not
// see it inside a quoted commit message. Nothing is expanded: what the shell would compute or write out of
// sight (substitutions, variables, heredocs, a redirect into a file) is reported by hasHiddenEffects, and
// redirections are dropped from the tokens so `dev>/dev/null` still reads as `dev`.

const isExpansion = (c) => c !== undefined && /[A-Za-z0-9_{(@*#?$!'"-]/.test(c);

function scan(command) {
  const s = String(command);
  const segments = [];
  let tokens = [];
  let hidden = false;
  let i = 0;

  const endSegment = () => {
    if (tokens.length) segments.push(tokens);
    tokens = [];
  };

  // Copies a balanced (...) starting at s[i] === "(" into the word and moves past it.
  const balanced = () => {
    let depth = 0;
    let out = "";
    do {
      if (s[i] === "(") depth++;
      else if (s[i] === ")") depth--;
      out += s[i++];
    } while (i < s.length && depth > 0);
    return out;
  };

  const word = () => {
    let out = "";
    let quoted = false;
    while (i < s.length) {
      const c = s[i];
      if (c === "\\") {
        if (i + 1 < s.length && s[i + 1] !== "\n") out += s[i + 1];
        i += 2;
        quoted = true;
      } else if (c === "'") {
        const end = s.indexOf("'", i + 1);
        const stop = end < 0 ? s.length : end;
        out += s.slice(i + 1, stop);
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
        out += s[i++];
      }
    }
    return { out, quoted };
  };

  // At a redirection operator: consume it and its target; only a write to /dev/null or an fd stays visible.
  const redirect = () => {
    const first = s[i];
    if (s[i + 1] === "(") {
      hidden = true;
      i++;
      tokens.push(first + balanced());
      return;
    }
    let op = s[i++];
    while (i < s.length && "<>&|".includes(s[i])) op += s[i++];
    if (op.startsWith("<<")) hidden = true;
    while (s[i] === " " || s[i] === "\t") i++;
    const target = word().out;
    if (!op.includes(">")) return;
    const harmless = target === "/dev/null" || (op.endsWith("&") && /^(\d+|-)$/.test(target));
    if (!harmless) hidden = true;
  };

  while (i < s.length) {
    const c = s[i];
    if (c === "\n" || c === ";" || c === "(" || c === ")") {
      endSegment();
      i++;
    } else if (c === "&") {
      if (s[i + 1] === ">") {
        i++;
        redirect();
      } else {
        endSegment();
        i += s[i + 1] === "&" ? 2 : 1;
      }
    } else if (c === "|") {
      endSegment();
      i += s[i + 1] === "|" ? 2 : 1;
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
      else tokens.push(w.out);
    }
  }
  endSegment();
  return { segments, hidden };
}

export const splitCommands = (command) => scan(command).segments;

export const hasHiddenEffects = (command) => scan(command).hidden;
