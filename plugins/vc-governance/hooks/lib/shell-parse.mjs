/**
 * shell-parse.mjs — the shell guard's tokeniser (spec G4, G5): a Bash, PowerShell or cmd command line → the flat list
 * of simple commands it would run, each with its argv, its env-prefix assignments and a cwd hint.
 *
 * Hand-written and dependency-free (a plugin hook runs without `npm install`). It is NOT a full shell grammar; its
 * size is bounded by the §15 corpus. What it does:
 *   - quotes and escapes of each grammar (bash `'…'`, `"…"`, `$'…'`, `\`; PowerShell `'…'`, `"…"`, here-strings,
 *     the backtick escape, `--%`; cmd `"…"`, `^`), comments, line continuations;
 *   - separators `&&` `||` `;` `|` `&` and newlines; subshells `( … )`, groups `{ …; }`, script blocks;
 *   - command substitution `$( … )`, backticks, process substitution `<( … )`, PowerShell `$( … )` / `@( … )` /
 *     `( … )` — each is parsed recursively, its commands are returned too (they run), and the word that holds it is
 *     marked dynamic;
 *   - here-documents (the body is data; an unquoted body's substitutions are parsed; a shell fed one runs it);
 *   - env-prefix assignments (`FOO=1 git …`), simple variables assigned earlier on the same line (`G=git; $G push`),
 *     PowerShell arrays and splatting (`$a = 'push','-f'; git @a`), `alias x='…'` on the same line;
 *   - cwd hints: `cd`, `pushd`/`popd`, `Set-Location`/`Push-Location`/`Pop-Location`, `env -C`;
 *   - wrappers, unwrapped to the command they run: `env`, `command`, `builtin`, `exec`, `nohup`, `time`, `nice`,
 *     `timeout`, `sudo`, `doas`, `stdbuf`, `xargs` and `find -exec` (their appended arguments are unknown:
 *     `appended: true`), `watch`, `eval`, `bash|sh|zsh -c`, `pwsh|powershell -Command|-EncodedCommand`,
 *     `cmd /c`, `Start-Process`, `Invoke-Expression`, a shell reading a here-document or here-string.
 *
 * What it does not do: run anything, expand globs, resolve PATH. A command whose NAME is dynamic is returned with
 * `dynamicName: true`; the normaliser decides (the trigger rule: unclassified ⇒ ask). A construct it cannot read
 * (an unterminated quote, an unbalanced bracket) is an entry in `errors`; the guard fails closed on it only when the
 * line names a trigger (§15).
 */

const MAX_DEPTH = 8;

/** The grammar of a Claude Code tool: `Bash` → bash, `PowerShell` → pwsh. */
export function shellKindForTool(toolName) {
  return /^powershell$/i.test(String(toolName || "")) ? "pwsh" : "bash";
}

/**
 * A command word as the normaliser compares it: the base name, lower-cased, without a Windows executable suffix.
 * `/usr/bin/git` → `git`, `C:\Program Files\Git\cmd\git.exe` → `git`, `Git.EXE` → `git`.
 */
export function commandName(word) {
  if (typeof word !== "string") return "";
  const base = word.replace(/^.*[\\/]/, "");
  return base.replace(/\.(exe|cmd|bat|com|ps1)$/i, "").toLowerCase();
}

// ---------------------------------------------------------------------------------------------------------------
// Words

/** A word under construction: literal text plus flags. */
class Word {
  constructor() {
    this.text = "";
    this.lead = ""; // the unquoted text before any quote: where `NAME=` of an assignment must be
    this.dyn = false; // holds a variable or a substitution whose value is not known
    this.glob = false; // an unquoted glob or brace expansion
    this.quoted = false;
    this.vars = []; // names of the variables it references
    this.onlyVar = null; // the word is exactly one variable reference ($X, ${X}, $env:X)
    this.splat = null; // PowerShell @name
    this.parts = 0;
    this.segs = []; // [{lit}] | [{v: name}] | [{sub: true}]: lets a word that mixes a known variable and text resolve
  }
  lit(s, quoted = false) {
    if (!quoted && !this.quoted) this.lead += s;
    this.text += s;
    this.parts++;
    if (quoted) this.quoted = true;
    this.onlyVar = null;
    this.segs.push({ lit: s });
  }
  variable(name, display) {
    this.text += display;
    this.dyn = true;
    this.vars.push(name);
    this.segs.push({ v: name });
    this.onlyVar = this.parts === 0 ? name : null;
    this.parts++;
  }
  subst(display) {
    this.text += display;
    this.dyn = true;
    this.parts++;
    this.onlyVar = null;
    this.segs.push({ sub: true });
  }
  get empty() {
    return this.parts === 0;
  }
}

class ParseError extends Error {}

const BASH = { kind: "bash", escape: "\\", single: true, dollar: true, backtick: true, heredoc: true, comment: "#", percent: false };
const CMD = { kind: "cmd", escape: "^", single: false, dollar: false, backtick: false, heredoc: false, comment: null, percent: true };

// ---------------------------------------------------------------------------------------------------------------
// The lexer/parser: text → a tree of items ({cmd} | {sep} | {sub}); substitutions found inside words are kept as
// nested lists on the command that holds them.

class Parser {
  constructor(text, grammar, depth) {
    this.s = text;
    this.i = 0;
    this.g = grammar;
    this.depth = depth;
    this.pendingHeredocs = [];
    this.errors = [];
  }

  fail(msg) {
    throw new ParseError(msg);
  }

  peek(n = 0) {
    return this.s[this.i + n];
  }

  startsWith(str) {
    return this.s.startsWith(str, this.i);
  }

  /** Parse a list up to `stop` (")" or "}" or null for the end). Returns items. */
  parseList(stop = null) {
    const items = [];
    let cmd = null;
    let caseDepth = 0;
    const endCmd = () => {
      if (cmd && (cmd.words.length || cmd.assigns.length || cmd.redirects.length || cmd.subs.length)) {
        items.push(cmd);
      }
      cmd = null;
    };
    const newCmd = () => (cmd = cmd || { type: "cmd", words: [], assigns: [], redirects: [], subs: [], heredocs: [], grammar: this.g.kind });
    for (;;) {
      if (this.i >= this.s.length) {
        if (stop) this.fail(`unterminated ${stop === ")" ? "(" : "{"}`);
        endCmd();
        this.consumeHeredocsAtEnd();
        return items;
      }
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r") {
        this.i++;
        continue;
      }
      if (c === "\n") {
        this.i++;
        endCmd();
        items.push({ type: "sep", op: "\n" });
        this.consumeHeredocs(items);
        continue;
      }
      if (this.g.escape === "\\" && c === "\\" && this.peek(1) === "\n") {
        this.i += 2;
        continue;
      }
      if (this.g.comment && c === this.g.comment && (!cmd || this.atWordBoundaryBefore())) {
        while (this.i < this.s.length && this.peek() !== "\n") this.i++;
        continue;
      }
      if (stop === ")" && c === ")") {
        if (caseDepth > 0) {
          this.i++;
          endCmd();
          items.push({ type: "sep", op: ")" });
          continue;
        }
        endCmd();
        this.i++;
        return items;
      }
      if (stop === "}" && c === "}") {
        endCmd();
        this.i++;
        return items;
      }
      // operators
      if (c === "&" && this.peek(1) === "&") {
        endCmd();
        items.push({ type: "sep", op: "&&" });
        this.i += 2;
        continue;
      }
      if (c === "|" && this.peek(1) === "|") {
        endCmd();
        items.push({ type: "sep", op: "||" });
        this.i += 2;
        continue;
      }
      if (c === ";") {
        endCmd();
        items.push({ type: "sep", op: this.peek(1) === ";" ? ";;" : ";" });
        this.i += this.peek(1) === ";" ? 2 : 1;
        continue;
      }
      if (c === "|") {
        endCmd();
        items.push({ type: "sep", op: "|" });
        this.i += this.peek(1) === "&" ? 2 : 1;
        continue;
      }
      if (c === "&" && this.peek(1) !== ">") {
        endCmd();
        items.push({ type: "sep", op: "&" });
        this.i++;
        continue;
      }
      if (c === ")") {
        if (caseDepth > 0) {
          this.i++;
          endCmd();
          items.push({ type: "sep", op: ")" });
          continue;
        }
        this.fail("unbalanced )");
      }
      if (c === "(" && this.g.kind !== "cmd") {
        if (cmd && cmd.words.length && this.peek(1) === ")") {
          // a function definition: name()
          this.i += 2;
          endCmd();
          continue;
        }
        if (cmd && cmd.words.length) this.fail("unexpected (");
        if (this.peek(1) === "(") {
          // arithmetic command (( … ))
          this.skipBalanced("((", "))");
          continue;
        }
        endCmd();
        this.i++;
        const inner = this.parseList(")");
        items.push({ type: "sub", items: inner });
        continue;
      }
      if (c === "(" && this.g.kind === "cmd") {
        endCmd();
        this.i++;
        const inner = this.parseList(")");
        items.push({ type: "sub", items: inner });
        continue;
      }
      // redirections (with an optional fd number already read as a word: handled in readRedirect)
      if (c === "<" || c === ">" || (c === "&" && this.peek(1) === ">")) {
        newCmd();
        this.readRedirect(cmd);
        continue;
      }
      // a word
      newCmd();
      const word = this.readWord(cmd);
      if (!word) continue;
      // an fd number glued to a redirection: 2>file
      if (/^\d+$/.test(word.text) && !word.quoted && (this.peek() === ">" || this.peek() === "<")) {
        this.readRedirect(cmd);
        continue;
      }
      if (!cmd.words.length && /^[A-Za-z_][A-Za-z0-9_]*\+?=/.test(word.lead) && this.g.kind === "bash") {
        const eq = word.text.indexOf("=");
        cmd.assigns.push({ name: word.text.slice(0, eq).replace(/\+$/, ""), value: word.text.slice(eq + 1), dyn: word.dyn });
        continue;
      }
      if (!cmd.words.length && !word.quoted && word.text === "esac") {
        if (caseDepth > 0) caseDepth--;
      }
      if (!cmd.words.length && !word.quoted && word.text === "case") caseDepth++;
      cmd.words.push(word);
    }
  }

  atWordBoundaryBefore() {
    const p = this.s[this.i - 1];
    return p === undefined || /[\s;&|(]/.test(p);
  }

  skipBalanced(open, close) {
    const end = this.s.indexOf(close, this.i + open.length);
    if (end < 0) this.fail(`unterminated ${open}`);
    this.i = end + close.length;
  }

  readRedirect(cmd) {
    let op = "";
    const ops = ["&>>", "&>", ">>", ">|", ">&", "<<<", "<<-", "<<", "<&", "<>", ">", "<"];
    for (const o of ops) {
      if (this.startsWith(o)) {
        op = o;
        break;
      }
    }
    this.i += op.length;
    if ((op === "<" || op === ">") && this.peek() === "(" && this.g.kind === "bash") {
      // process substitution <( … ) / >( … ) — the inner commands run
      this.i++;
      cmd.subs.push(this.parseList(")"));
      cmd.procSub = true; // `source <(…)` reads the substitution's output as its script
      return;
    }
    while (this.peek() === " " || this.peek() === "\t") this.i++;
    if ((op === ">&" || op === "<&") && /[0-9-]/.test(this.peek() || "")) {
      while (/[0-9-]/.test(this.peek() || "")) this.i++;
      return;
    }
    if (op === "<<" || op === "<<-") {
      if (!this.g.heredoc) this.fail("here-document");
      const w = this.readWord(cmd);
      if (!w) this.fail("here-document without a delimiter");
      const h = { delim: w.text, quoted: w.quoted, strip: op === "<<-", body: null };
      cmd.heredocs.push(h);
      this.pendingHeredocs.push({ h, cmd });
      return;
    }
    const target = this.readWord(cmd);
    if (!target) this.fail("redirection without a target");
    if (op === "<<<") {
      cmd.herestring = target.text;
      return;
    }
    cmd.redirects.push({ op, target: target.text, dyn: target.dyn, word: target });
  }

  consumeHeredocs() {
    while (this.pendingHeredocs.length) {
      const { h, cmd } = this.pendingHeredocs.shift();
      const lines = [];
      let done = false;
      while (this.i < this.s.length) {
        let nl = this.s.indexOf("\n", this.i);
        if (nl < 0) nl = this.s.length;
        let line = this.s.slice(this.i, nl);
        this.i = Math.min(nl + 1, this.s.length);
        if (line.endsWith("\r")) line = line.slice(0, -1);
        const cmp = h.strip ? line.replace(/^\t+/, "") : line;
        if (cmp === h.delim) {
          done = true;
          break;
        }
        lines.push(line);
      }
      h.body = lines.join("\n");
      h.terminated = done;
      if (!h.quoted) this.scanBodySubstitutions(h.body, cmd);
    }
  }

  consumeHeredocsAtEnd() {
    // A here-document opened on the last line has no body; nothing to read.
    for (const { h } of this.pendingHeredocs) h.body = h.body ?? "";
    this.pendingHeredocs = [];
  }

  /** Substitutions inside an unquoted here-document body run; parse them. */
  scanBodySubstitutions(body, cmd) {
    if (!/\$\(|`/.test(body)) return;
    const p = new Parser(body, this.g, this.depth);
    let k = 0;
    while (k < body.length) {
      if (body[k] === "\\") {
        k += 2;
        continue;
      }
      if (body[k] === "$" && body[k + 1] === "(" && body[k + 2] !== "(") {
        p.i = k + 2;
        cmd.subs.push(p.parseList(")"));
        k = p.i;
        continue;
      }
      if (body[k] === "`") {
        const end = findBacktickEnd(body, k + 1);
        if (end < 0) this.fail("unterminated `");
        cmd.subs.push(parseItems(unescapeBacktick(body.slice(k + 1, end)), this.g, this.depth + 1));
        k = end + 1;
        continue;
      }
      k++;
    }
  }

  /** Read one word at this.i (bash or cmd grammar). Returns a Word or null when nothing was read. */
  readWord(cmd) {
    const w = new Word();
    const g = this.g;
    for (;;) {
      if (this.i >= this.s.length) break;
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\n" || c === "\r") break;
      if (c === ";" || c === "|" || c === "<" || c === ">") break;
      if (c === "&") break;
      if (c === "(" || c === ")") {
        if (g.kind === "bash" || c === ")" || w.empty) break;
        w.lit(c);
        this.i++;
        continue;
      }
      if (c === g.escape) {
        const n = this.peek(1);
        if (n === undefined) {
          this.i++;
          break;
        }
        if (n === "\n") {
          this.i += 2;
          continue;
        }
        if (n === "\r" && this.peek(2) === "\n") {
          this.i += 3;
          continue;
        }
        w.lit(n, true);
        this.i += 2;
        continue;
      }
      if (c === "'" && g.single) {
        const end = this.s.indexOf("'", this.i + 1);
        if (end < 0) this.fail("unterminated '");
        w.lit(this.s.slice(this.i + 1, end), true);
        this.i = end + 1;
        continue;
      }
      if (c === '"') {
        this.readDouble(w, cmd);
        continue;
      }
      if (c === "$" && g.dollar) {
        this.readDollar(w, cmd, false);
        continue;
      }
      if (c === "`" && g.backtick) {
        const end = findBacktickEnd(this.s, this.i + 1);
        if (end < 0) this.fail("unterminated `");
        cmd.subs.push(parseItems(unescapeBacktick(this.s.slice(this.i + 1, end)), g, this.depth + 1));
        w.subst("$(…)");
        this.i = end + 1;
        continue;
      }
      if (c === "%" && g.percent) {
        const end = this.s.indexOf("%", this.i + 1);
        if (end > this.i + 1 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(this.s.slice(this.i + 1, end))) {
          const name = this.s.slice(this.i + 1, end);
          w.variable(name, `%${name}%`);
          this.i = end + 1;
          continue;
        }
      }
      if (g.kind === "bash" && (c === "*" || c === "?" || c === "[")) w.glob = true;
      if (g.kind === "bash" && c === "{" && /^\{[^{}\s]*(,|\.\.)[^{}\s]*\}/.test(this.s.slice(this.i))) w.glob = true;
      w.lit(c);
      this.i++;
    }
    return w.empty ? null : w;
  }

  readDouble(w, cmd) {
    this.i++;
    w.quoted = true;
    let any = false;
    for (;;) {
      if (this.i >= this.s.length) this.fail('unterminated "');
      const c = this.peek();
      if (c === '"') {
        this.i++;
        break;
      }
      if (this.g.kind === "bash" && c === "\\") {
        const n = this.peek(1);
        if (n === "$" || n === "`" || n === '"' || n === "\\") {
          w.lit(n, true);
          this.i += 2;
          any = true;
          continue;
        }
        if (n === "\n") {
          this.i += 2;
          continue;
        }
        w.lit("\\", true);
        this.i++;
        any = true;
        continue;
      }
      if (c === "$" && this.g.dollar) {
        this.readDollar(w, cmd, true);
        any = true;
        continue;
      }
      if (c === "`" && this.g.backtick) {
        const end = findBacktickEnd(this.s, this.i + 1);
        if (end < 0) this.fail("unterminated `");
        cmd.subs.push(parseItems(unescapeBacktick(this.s.slice(this.i + 1, end)), this.g, this.depth + 1));
        w.subst("$(…)");
        this.i = end + 1;
        any = true;
        continue;
      }
      if (c === "%" && this.g.percent) {
        const end = this.s.indexOf("%", this.i + 1);
        if (end > this.i + 1 && /^[A-Za-z_][A-Za-z0-9_]*$/.test(this.s.slice(this.i + 1, end))) {
          const name = this.s.slice(this.i + 1, end);
          w.variable(name, `%${name}%`);
          this.i = end + 1;
          any = true;
          continue;
        }
      }
      w.lit(c, true);
      this.i++;
      any = true;
    }
    if (!any) w.lit("", true);
  }

  readDollar(w, cmd, inDouble) {
    const n = this.peek(1);
    if (n === "'" && !inDouble) {
      // ANSI-C quoting $'…'
      let k = this.i + 2;
      let out = "";
      for (;;) {
        if (k >= this.s.length) this.fail("unterminated $'");
        const c = this.s[k];
        if (c === "'") break;
        if (c === "\\") {
          const e = this.s[k + 1];
          const simple = { n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
          if (e in simple) {
            out += simple[e];
            k += 2;
            continue;
          }
          let m;
          if ((m = /^x([0-9A-Fa-f]{1,2})/.exec(this.s.slice(k + 1)))) {
            out += String.fromCharCode(parseInt(m[1], 16));
            k += 1 + m[0].length;
            continue;
          }
          if ((m = /^u([0-9A-Fa-f]{1,4})/.exec(this.s.slice(k + 1))) || (m = /^U([0-9A-Fa-f]{1,8})/.exec(this.s.slice(k + 1)))) {
            out += String.fromCodePoint(parseInt(m[1], 16));
            k += 1 + m[0].length;
            continue;
          }
          if ((m = /^([0-7]{1,3})/.exec(this.s.slice(k + 1)))) {
            out += String.fromCharCode(parseInt(m[1], 8));
            k += 1 + m[0].length;
            continue;
          }
          out += e ?? "";
          k += 2;
          continue;
        }
        out += c;
        k++;
      }
      w.lit(out, true);
      this.i = k + 1;
      return;
    }
    if (n === "(") {
      if (this.peek(2) === "(") {
        this.skipBalanced("$((", "))");
        w.subst("$((…))");
        return;
      }
      this.i += 2;
      cmd.subs.push(this.parseList(")"));
      w.subst("$(…)");
      return;
    }
    if (n === "{") {
      const end = this.s.indexOf("}", this.i + 2);
      if (end < 0) this.fail("unterminated ${");
      const inner = this.s.slice(this.i + 2, end);
      const name = /^[#!]?([A-Za-z_][A-Za-z0-9_]*)/.exec(inner);
      w.variable(name ? name[1] : inner, `\${${inner}}`);
      if (!name || inner !== name[1]) {
        w.onlyVar = null; // ${X:-…}, ${#X}: not a plain reference
        w.segs[w.segs.length - 1] = { sub: true };
      }
      this.i = end + 1;
      return;
    }
    const m = /^([A-Za-z_][A-Za-z0-9_]*|[@*#?$!0-9-])/.exec(this.s.slice(this.i + 1));
    if (m) {
      w.variable(m[1], `$${m[1]}`);
      this.i += 1 + m[1].length;
      return;
    }
    w.lit("$");
    this.i++;
  }
}

function findBacktickEnd(s, from) {
  for (let k = from; k < s.length; k++) {
    if (s[k] === "\\") {
      k++;
      continue;
    }
    if (s[k] === "`") return k;
  }
  return -1;
}

function unescapeBacktick(s) {
  return s.replace(/\\([`\\$])/g, "$1");
}

// ---------------------------------------------------------------------------------------------------------------
// PowerShell

class PwshParser extends Parser {
  constructor(text, depth) {
    super(text, { kind: "pwsh", escape: "`", single: true, dollar: true, backtick: false, heredoc: false, comment: "#", percent: false }, depth);
  }

  parseList(stop = null) {
    const items = [];
    let cmd = null;
    const endCmd = () => {
      if (cmd && (cmd.words.length || cmd.redirects.length || cmd.subs.length)) items.push(cmd);
      cmd = null;
    };
    const newCmd = () => (cmd = cmd || { type: "cmd", words: [], assigns: [], redirects: [], subs: [], heredocs: [], grammar: "pwsh", call: false });
    for (;;) {
      if (this.i >= this.s.length) {
        if (stop) this.fail(`unterminated ${stop === ")" ? "(" : "{"}`);
        endCmd();
        return items;
      }
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r") {
        this.i++;
        continue;
      }
      if (c === "`" && (this.peek(1) === "\n" || (this.peek(1) === "\r" && this.peek(2) === "\n"))) {
        this.i += this.peek(1) === "\n" ? 2 : 3;
        continue;
      }
      if (c === "\n") {
        this.i++;
        endCmd();
        items.push({ type: "sep", op: "\n" });
        continue;
      }
      if (c === "<" && this.peek(1) === "#") {
        const end = this.s.indexOf("#>", this.i + 2);
        if (end < 0) this.fail("unterminated <#");
        this.i = end + 2;
        continue;
      }
      if (c === "#" && (!cmd || this.atWordBoundaryBefore())) {
        while (this.i < this.s.length && this.peek() !== "\n") this.i++;
        continue;
      }
      if ((stop === ")" && c === ")") || (stop === "}" && c === "}")) {
        endCmd();
        this.i++;
        return items;
      }
      if (c === ")" || c === "}") this.fail(`unbalanced ${c}`);
      if (c === "&" && this.peek(1) === "&") {
        endCmd();
        items.push({ type: "sep", op: "&&" });
        this.i += 2;
        continue;
      }
      if (c === "|" && this.peek(1) === "|") {
        endCmd();
        items.push({ type: "sep", op: "||" });
        this.i += 2;
        continue;
      }
      if (c === ";" || c === "|") {
        endCmd();
        items.push({ type: "sep", op: c });
        this.i++;
        continue;
      }
      if (c === "&") {
        if (!cmd || !cmd.words.length) {
          newCmd();
          cmd.call = true;
          this.i++;
          continue;
        }
        endCmd();
        items.push({ type: "sep", op: "&" });
        this.i++;
        continue;
      }
      if (c === "." && (!cmd || !cmd.words.length) && /[\s'"$&(]/.test(this.peek(1) || "")) {
        newCmd();
        cmd.call = true;
        this.i++;
        continue;
      }
      if (c === "{") {
        // a script block: its commands may run
        newCmd();
        this.i++;
        const inner = this.parseList("}");
        cmd.subs.push(inner);
        const w = new Word();
        w.subst("{…}");
        cmd.words.push(w);
        continue;
      }
      if (c === "(") {
        newCmd();
        this.i++;
        const inner = this.parseList(")");
        cmd.subs.push(inner);
        const w = new Word();
        w.subst("(…)");
        cmd.words.push(w);
        continue;
      }
      if (c === ">" || c === "<" || (/[0-9*]/.test(c) && this.peek(1) === ">")) {
        newCmd();
        this.readPwshRedirect(cmd);
        continue;
      }
      newCmd();
      if (this.startsWith("--%")) {
        // stop-parsing: the rest of the line is passed as is
        this.i += 3;
        let nl = this.s.indexOf("\n", this.i);
        if (nl < 0) nl = this.s.length;
        const rest = this.s.slice(this.i, nl).trim();
        this.i = nl;
        for (const piece of rest.split(/\s+/).filter(Boolean)) {
          const w = new Word();
          const m = /^%([A-Za-z_][A-Za-z0-9_]*)%$/.exec(piece);
          if (m) w.variable(m[1], piece);
          else w.lit(piece.replace(/^"(.*)"$/, "$1"), /^".*"$/.test(piece));
          cmd.words.push(w);
        }
        continue;
      }
      const words = this.readPwshWords(cmd);
      for (const w of words) cmd.words.push(w);
    }
  }

  readPwshRedirect(cmd) {
    const m = /^([0-9*]?)(>>|>&1|>&2|>|<)/.exec(this.s.slice(this.i));
    this.i += m[0].length;
    if (/&\d$/.test(m[2])) return;
    while (this.peek() === " " || this.peek() === "\t") this.i++;
    const words = this.readPwshWords(cmd);
    if (!words.length) this.fail("redirection without a target");
    cmd.redirects.push({ op: m[2], target: words[0].text, dyn: words[0].dyn, word: words[0] });
  }

  /** One argument token; a top-level `,` splits it into array elements. Returns the words. */
  readPwshWords(cmd) {
    const out = [];
    let w = new Word();
    const push = () => {
      if (!w.empty) out.push(w);
      w = new Word();
    };
    for (;;) {
      if (this.i >= this.s.length) break;
      const c = this.peek();
      if (/[\s;|&]/.test(c) || c === ")" || c === "}" || c === "{" || c === ">" || c === "<") {
        if ((c === ">" || c === "<") && w.empty) break;
        break;
      }
      if (c === "(" && !w.empty && !w.text.endsWith("$")) {
        // a method call or a member expression glued to the word: (…) arguments
        this.i++;
        const inner = this.parseList(")");
        cmd.subs.push(inner);
        w.subst("(…)");
        continue;
      }
      if (c === "(") break;
      if (c === ",") {
        push();
        this.i++;
        continue;
      }
      if (c === "`") {
        const n = this.peek(1);
        if (n === undefined) {
          this.i++;
          break;
        }
        const map = { n: "\n", t: "\t", r: "\r", 0: "\0", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b" };
        w.lit(map[n] ?? n, true);
        this.i += 2;
        continue;
      }
      if (c === "@" && (this.peek(1) === '"' || this.peek(1) === "'") && /^\r?\n/.test(this.s.slice(this.i + 2))) {
        const q = this.peek(1);
        const startBody = this.s.indexOf("\n", this.i) + 1;
        const endRe = new RegExp(`\\r?\\n${q}@`, "g");
        endRe.lastIndex = startBody - 1;
        const m = endRe.exec(this.s);
        if (!m) this.fail("unterminated here-string");
        const body = this.s.slice(startBody, m.index);
        if (q === '"') this.scanPwshExpandable(body, w, cmd);
        else w.lit(body, true);
        this.i = m.index + m[0].length;
        continue;
      }
      if (c === "@" && this.peek(1) === "(") {
        // a literal array @('a', "b", c) — its elements are arguments when splatted or passed
        const lit = /^@\(\s*((?:'[^']*'|"[^"$`]*"|[A-Za-z0-9_.\/:=+-]+)(?:\s*,\s*(?:'[^']*'|"[^"$`]*"|[A-Za-z0-9_.\/:=+-]+))*)\s*\)/.exec(this.s.slice(this.i));
        if (lit && w.empty) {
          push();
          for (const el of lit[1].split(/\s*,\s*/)) {
            const e = new Word();
            e.lit(el.replace(/^'(.*)'$|^"(.*)"$/s, "$1$2"), /^['"]/.test(el));
            out.push(e);
          }
          this.i += lit[0].length;
          continue;
        }
        this.i += 2;
        cmd.subs.push(this.parseList(")"));
        w.subst("@(…)");
        continue;
      }
      if (c === "@" && this.peek(1) === "{") {
        this.i += 2;
        cmd.subs.push(this.parseList("}"));
        w.subst("@{…}");
        continue;
      }
      if (c === "@" && /[A-Za-z_]/.test(this.peek(1) || "") && w.empty) {
        const m = /^@([A-Za-z_][A-Za-z0-9_]*)/.exec(this.s.slice(this.i));
        w.splat = m[1].toLowerCase();
        w.subst(m[0]);
        this.i += m[0].length;
        continue;
      }
      if (c === "'") {
        let k = this.i + 1;
        let out = "";
        for (;;) {
          if (k >= this.s.length) this.fail("unterminated '");
          if (this.s[k] === "'" && this.s[k + 1] === "'") {
            out += "'";
            k += 2;
            continue;
          }
          if (this.s[k] === "'") break;
          out += this.s[k];
          k++;
        }
        w.lit(out, true);
        this.i = k + 1;
        continue;
      }
      if (c === '"') {
        let k = this.i + 1;
        let body = "";
        for (;;) {
          if (k >= this.s.length) this.fail('unterminated "');
          if (this.s[k] === "`") {
            body += this.s.slice(k, k + 2);
            k += 2;
            continue;
          }
          if (this.s[k] === '"' && this.s[k + 1] === '"') {
            body += '`"';
            k += 2;
            continue;
          }
          if (this.s[k] === '"') break;
          if (this.s[k] === "$" && this.s[k + 1] === "(") {
            const end = matchParen(this.s, k + 1);
            if (end < 0) this.fail("unterminated $(");
            body += this.s.slice(k, end + 1);
            k = end + 1;
            continue;
          }
          body += this.s[k];
          k++;
        }
        this.i = k + 1;
        this.scanPwshExpandable(body, w, cmd);
        if (w.empty) w.lit("", true);
        continue;
      }
      if (c === "$") {
        this.readPwshDollar(w, cmd);
        continue;
      }
      w.lit(c);
      this.i++;
    }
    push();
    return out;
  }

  readPwshDollar(w, cmd) {
    const rest = this.s.slice(this.i);
    if (rest[1] === "(") {
      this.i += 2;
      cmd.subs.push(this.parseList(")"));
      w.subst("$(…)");
      return;
    }
    if (rest[1] === "{") {
      const end = this.s.indexOf("}", this.i + 2);
      if (end < 0) this.fail("unterminated ${");
      const name = this.s.slice(this.i + 2, end);
      w.variable(name.toLowerCase(), `\${${name}}`);
      this.i = end + 1;
      return;
    }
    const m = /^\$((?:env|global|script|local|private|using):)?([A-Za-z_][A-Za-z0-9_]*)/i.exec(rest);
    if (m) {
      const name = (m[1] || "").toLowerCase() + m[2].toLowerCase();
      w.variable(name, m[0]);
      this.i += m[0].length;
      return;
    }
    w.lit("$");
    this.i++;
  }

  /** The content of a "…" string or an @"…"@ here-string: backtick escapes, variables, $( … ). */
  scanPwshExpandable(body, w, cmd) {
    let k = 0;
    let lit = "";
    const flush = () => {
      if (lit) w.lit(lit, true);
      lit = "";
    };
    while (k < body.length) {
      const c = body[k];
      if (c === "`") {
        const map = { n: "\n", t: "\t", r: "\r", 0: "\0", a: "\x07", b: "\b", f: "\f", v: "\v", e: "\x1b" };
        const n = body[k + 1] ?? "";
        lit += map[n] ?? n;
        k += 2;
        continue;
      }
      if (c === "$" && body[k + 1] === "(") {
        flush();
        const end = matchParen(body, k + 1);
        if (end < 0) this.fail("unterminated $(");
        cmd.subs.push(parsePwshItems(body.slice(k + 2, end), this.depth + 1));
        w.subst("$(…)");
        k = end + 1;
        continue;
      }
      if (c === "$") {
        const m = /^\$((?:env|global|script|local|private|using):)?([A-Za-z_][A-Za-z0-9_]*)/i.exec(body.slice(k));
        if (m) {
          flush();
          w.variable((m[1] || "").toLowerCase() + m[2].toLowerCase(), m[0]);
          k += m[0].length;
          continue;
        }
      }
      lit += c;
      k++;
    }
    flush();
    w.quoted = true;
  }
}

/** Index of the `)` matching the `(` at `open`, skipping quotes; -1 when unbalanced. */
function matchParen(s, open) {
  let depth = 0;
  for (let k = open; k < s.length; k++) {
    const c = s[k];
    if (c === "`") {
      k++;
      continue;
    }
    if (c === "'" || c === '"') {
      const end = s.indexOf(c, k + 1);
      if (end < 0) return -1;
      k = end;
      continue;
    }
    if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return k;
  }
  return -1;
}

function parseItems(text, grammar, depth) {
  if (depth > MAX_DEPTH) throw new ParseError("nested too deep");
  const p = new Parser(text, grammar, depth);
  return p.parseList(null);
}

function parsePwshItems(text, depth) {
  if (depth > MAX_DEPTH) throw new ParseError("nested too deep");
  return new PwshParser(text, depth).parseList(null);
}

function parseByKind(text, kind, depth) {
  if (kind === "pwsh") return parsePwshItems(text, depth);
  if (kind === "cmd") return parseItems(text, CMD, depth);
  return parseItems(text, BASH, depth);
}

// ---------------------------------------------------------------------------------------------------------------
// Evaluation: the tree → flat commands, with cwd hints, variables, aliases and wrappers resolved.

const BASH_RESERVED = new Set(["!", "{", "}", "if", "then", "else", "elif", "fi", "do", "done", "while", "until", "for", "case", "esac", "in", "function", "time", "coproc", "select", "[[", "]]"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash", "ksh", "ash", "mksh", "fish", "csh", "tcsh", "rbash", "yash", "posh"]);
// wrappers whose own grammar is not read here (positional masks, priorities, container / namespace / host targets):
// the command they run is not readable, its words are — a git / gh word asks
const OPAQUE_RUNNERS = new Set(
  "ssh parallel sem taskset chrt numactl unshare nsenter fakeroot firejail bwrap systemd-run proxychains proxychains4 torsocks tsocks dbus-run-session catchsegv valgrind faketime cpulimit trickle sg docker podman nerdctl kubectl".split(" "),
);
const PWSH = new Set(["pwsh", "powershell", "pwsh-preview"]);

class Scope {
  constructor(parent = null) {
    this.cwd = parent ? parent.cwd : null; // a hint: a path as written (relative paths resolve later)
    this.cwdDynamic = parent ? parent.cwdDynamic : false;
    this.cwdStack = parent ? [...parent.cwdStack] : [];
    this.vars = parent ? new Map(parent.vars) : new Map();
    this.aliases = parent ? new Map(parent.aliases) : new Map();
    this.env = parent ? { ...parent.env } : {};
  }
}

function joinCwd(base, next) {
  if (next == null) return base;
  if (/^([A-Za-z]:)?[\\/]/.test(next) || next.startsWith("~")) return next;
  if (!base) return next;
  return `${base.replace(/[\\/]+$/, "")}/${next}`;
}

/** A word's argv string, with a known simple variable substituted. */
function wordValue(word, scope) {
  if (word.onlyVar && scope.vars.has(word.onlyVar)) {
    const v = scope.vars.get(word.onlyVar);
    if (!Array.isArray(v)) return { texts: [v], dyn: false, glob: false };
    return { texts: v, dyn: false, glob: false };
  }
  if (word.splat && scope.vars.has(word.splat)) {
    const v = scope.vars.get(word.splat);
    return { texts: Array.isArray(v) ? v : [v], dyn: false, glob: false };
  }
  // a word of literal text and variables whose values are all known (scalars): join them
  if (word.dyn && word.segs && word.segs.length && word.segs.every((g) => g.lit !== undefined || (g.v && scope.vars.has(g.v) && !Array.isArray(scope.vars.get(g.v))))) {
    const text = word.segs.map((g) => (g.lit !== undefined ? g.lit : scope.vars.get(g.v))).join("");
    return { texts: [text], dyn: false, glob: word.glob };
  }
  return { texts: [word.text], dyn: word.dyn, glob: word.glob, vars: word.vars, onlyVar: word.onlyVar };
}

class Evaluator {
  constructor(depth) {
    this.out = [];
    this.errors = [];
    this.depth = depth;
  }

  run(items, scope, kind) {
    let pipeline = false;
    let piped = null; // the literal text the previous pipeline element writes (echo / printf of literal words)
    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      if (it.type === "sep") {
        pipeline = it.op === "|";
        if (!pipeline) piped = null;
        continue;
      }
      const nextIsPipe = items[k + 1] && items[k + 1].type === "sep" && items[k + 1].op === "|";
      // a pipeline segment runs in its own subshell: its cd does not leak
      const sc = pipeline || nextIsPipe ? new Scope(scope) : scope;
      if (it.type === "sub") {
        this.run(it.items, new Scope(scope), kind);
        piped = null;
        continue;
      }
      this.command(it, sc, kind, { pipedInto: pipeline, pipedText: pipeline ? piped : null });
      piped = kind === "bash" ? literalOutput(it) : null;
      pipeline = false;
    }
  }

  command(it, scope, kind, { pipedInto, pipedText = null } = {}) {
    // substitutions inside the words run first, in a subshell of the current scope
    const before = this.out.length;
    for (const sub of it.subs) this.run(sub, new Scope(scope), kind);
    // what the substitutions run, as text: what `source <(…)` would read is unknown, but its words are not
    const subText = this.out.slice(before).map((c) => [...c.via, ...c.argv].join(" ")).join(" ; ");

    const argv = [];
    const dyn = [];
    const glob = [];
    const quoted = [];
    for (const w of it.words) {
      const v = wordValue(w, scope);
      for (const t of v.texts) {
        argv.push(t);
        dyn.push(Boolean(v.dyn));
        glob.push(Boolean(v.glob));
        quoted.push(Boolean(w.quoted));
      }
    }
    const env = { ...scope.env };
    for (const a of it.assigns || []) env[a.name] = a.value;

    // pure assignments (bash `X=1`, pwsh `$x = …`)
    if (!argv.length) {
      for (const a of it.assigns || []) if (!a.dyn) scope.vars.set(a.name, a.value);
      if (it.redirects.length) this.emit({ argv: [], dyn: [], glob: [], env, scope, kind, redirects: it.redirects, heredocs: it.heredocs });
      return;
    }
    if (kind === "pwsh" && argv.length >= 2 && argv[1] === "=" && /^\$[A-Za-z_][A-Za-z0-9_:]*$/.test(argv[0]) && !it.call) {
      const name = argv[0].slice(1).toLowerCase();
      const values = argv.slice(2);
      if (values.length && !dyn.slice(2).some(Boolean)) scope.vars.set(name, values.length === 1 ? values[0] : values);
      else scope.vars.delete(name);
      return;
    }

    let i = 0;
    if (kind === "bash" || kind === "cmd") while (i < argv.length && !dyn[i] && BASH_RESERVED.has(argv[i]) && !it.words[i].quoted) i++;
    if (i >= argv.length) return;
    this.resolve(argv.slice(i), dyn.slice(i), glob.slice(i), {
      env,
      scope,
      kind,
      redirects: it.redirects,
      heredocs: it.heredocs,
      herestring: it.herestring,
      via: [],
      appended: false,
      pipedInto,
      pipedText,
      procSub: Boolean(it.procSub),
      subText,
      quotedName: it.words[i] ? it.words[i].quoted : false,
      call: it.call,
      quoted: quoted.slice(i),
    });
  }

  emit({ argv, dyn, glob, env, scope, kind, redirects = [], heredocs = [], via = [], appended = false, dynamicName = false, herestring, quoted, opaque = null }) {
    // a redirection target written with a variable set earlier on the line resolves like an argument does
    redirects = redirects.map((r) => {
      if (!r.word) return r;
      const v = wordValue(r.word, scope);
      return { op: r.op, target: v.texts.length === 1 ? v.texts[0] : r.target, dyn: v.texts.length === 1 ? Boolean(v.dyn) : true };
    });
    const q = quoted && quoted.length >= argv.length ? quoted.slice(quoted.length - argv.length) : argv.map(() => false);
    this.out.push({
      argv,
      dyn,
      glob,
      quoted: q,
      env,
      cwd: scope.cwd,
      cwdDynamic: scope.cwdDynamic,
      shell: kind,
      redirects,
      heredocs,
      herestring: herestring ?? null,
      via,
      appended,
      dynamicName,
      opaque,
    });
  }

  nested(text, kind, scope, extraVia) {
    if (this.depth + 1 > MAX_DEPTH) {
      this.errors.push("nested too deep");
      return;
    }
    let items;
    try {
      items = parseByKind(text, kind, this.depth + 1);
    } catch (e) {
      this.errors.push(`${extraVia}: ${e.message}`);
      return;
    }
    const ev = new Evaluator(this.depth + 1);
    ev.run(items, new Scope(scope), kind);
    for (const c of ev.out) {
      c.via = [extraVia, ...c.via];
      this.out.push(c);
    }
    this.errors.push(...ev.errors);
  }

  resolve(argv, dyn, glob, o) {
    const { scope, kind } = o;
    if (!argv.length) return;
    if (o.via.length > MAX_DEPTH) {
      this.errors.push("wrappers nested too deep");
      return;
    }
    const name0 = argv[0];
    if (dyn[0]) {
      this.emit({ ...o, argv, dyn, glob, dynamicName: true });
      return;
    }
    let name = commandName(name0);
    const rest = argv.slice(1);
    const rdyn = dyn.slice(1);
    const rglob = glob.slice(1);
    const again = (a, d, g, extra = {}) => this.resolve(a, d, g, { ...o, ...extra, via: [...o.via, name] });

    // aliases defined earlier on the same line (bash: alias x='…')
    if ((kind === "bash" || kind === "cmd") && scope.aliases.has(name0) && !o.quotedName) {
      const text = scope.aliases.get(name0);
      const tail = rest.map((t) => quoteForBash(t)).join(" ");
      this.nested(`${text} ${tail}`, "bash", scope, "alias");
      return;
    }

    // cwd builtins
    if (name === "cd" || name === "chdir" || name === "pushd" || name === "set-location" || name === "sl" || name === "push-location") {
      const args = rest.filter((a, k) => !(a.startsWith("-") && !rdyn[k]) || a === "-");
      let target = null;
      let tdyn = false;
      if (kind === "pwsh") {
        const p = pwshParam(rest, rdyn, ["path", "literalpath"], 0);
        target = p ? p.value : null;
        tdyn = p ? p.dyn : false;
      } else {
        const idx = rest.findIndex((a, k) => !(a.startsWith("-") && a !== "-" && !rdyn[k]));
        if (idx >= 0) {
          target = rest[idx];
          tdyn = rdyn[idx];
        }
      }
      void args;
      if (name === "pushd" || name === "push-location") scope.cwdStack.push({ cwd: scope.cwd, dyn: scope.cwdDynamic });
      if (target === null) {
        scope.cwd = "~";
        scope.cwdDynamic = false;
      } else if (tdyn) {
        scope.cwdDynamic = true;
      } else if (target !== "-") {
        scope.cwd = joinCwd(scope.cwd, target);
      } else scope.cwdDynamic = true;
      this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if (name === "popd" || name === "pop-location") {
      const prev = scope.cwdStack.pop();
      if (prev) {
        scope.cwd = prev.cwd;
        scope.cwdDynamic = prev.dyn;
      } else scope.cwdDynamic = true;
      return;
    }
    if ((name === "export" || name === "declare" || name === "typeset" || name === "local" || name === "readonly") && kind === "bash") {
      for (let k = 0; k < rest.length; k++) {
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(rest[k]);
        if (m) {
          if (rdyn[k]) scope.vars.delete(m[1]);
          else scope.vars.set(m[1], m[2]);
          scope.env[m[1]] = m[2];
        }
      }
      return;
    }
    if (name === "alias" && kind === "bash") {
      for (const a of rest) {
        const m = /^([^=\s]+)=(.*)$/s.exec(a);
        if (m) scope.aliases.set(m[1], m[2]);
      }
      this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if (name === "set-variable" || name === "sv") {
      const n = pwshParam(rest, rdyn, ["name"], 0);
      const v = pwshParam(rest, rdyn, ["value"], 1);
      if (n && !n.dyn && v && !v.dyn) scope.vars.set(n.value.toLowerCase(), v.value);
      return;
    }

    // wrappers that run their argument vector
    if (name === "env") {
      let k = 0;
      const env = { ...o.env };
      let cwd = null;
      while (k < rest.length) {
        const a = rest[k];
        if (a === "--") {
          k++;
          break;
        }
        if (a === "-i" || a === "--ignore-environment" || a === "-0" || a === "--null" || a === "-v" || a === "--debug") {
          k++;
          continue;
        }
        if (a === "-u" || a === "--unset") {
          k += 2;
          continue;
        }
        if (a.startsWith("--unset=") || /^-u./.test(a)) {
          k++;
          continue;
        }
        if (a === "-C" || a === "--chdir") {
          cwd = rest[k + 1];
          k += 2;
          continue;
        }
        if (a.startsWith("--chdir=")) {
          cwd = a.slice(8);
          k++;
          continue;
        }
        if (a === "-S" || a === "--split-string" || a.startsWith("--split-string=") || /^-S./.test(a)) {
          const str = a === "-S" || a === "--split-string" ? rest.slice(k + 1).join(" ") : a.replace(/^(-S|--split-string=)/, "") + " " + rest.slice(k + 1).join(" ");
          const sc = new Scope(scope);
          if (cwd) sc.cwd = joinCwd(sc.cwd, cwd);
          Object.assign(sc.env, env);
          this.nested(str, "bash", sc, "env");
          return;
        }
        const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(a);
        if (m) {
          env[m[1]] = m[2];
          k++;
          continue;
        }
        if (a.startsWith("-") && !rdyn[k]) {
          k++;
          continue;
        }
        break;
      }
      if (k >= rest.length) return;
      if (cwd) {
        const sc = new Scope(scope);
        sc.cwd = joinCwd(sc.cwd, cwd);
        return again(rest.slice(k), rdyn.slice(k), rglob.slice(k), { env, scope: sc });
      }
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k), { env });
    }
    if (name === "command" || name === "builtin" || name === "exec" || name === "nohup" || name === "time" || name === "nice" || name === "ionice" || name === "stdbuf" || name === "chronic" || name === "caffeinate" || name === "sudo" || name === "doas" || name === "timeout" || name === "flock" || name === "unbuffer" || name === "setsid" || name === "strace" || name === "ltrace" || name === "gtimeout") {
      if (name === "command" && rest.some((a) => a === "-v" || a === "-V")) return; // a lookup, not a run
      const takesArg = {
        exec: ["-a"],
        nice: ["-n", "--adjustment"],
        ionice: ["-c", "-n", "-p", "-t"],
        stdbuf: ["-i", "-o", "-e"],
        sudo: ["-u", "-g", "-h", "-p", "-C", "-D", "-r", "-t", "-U", "-T", "-R"],
        doas: ["-u", "-C"],
        timeout: ["-s", "-k", "--signal", "--kill-after"],
        gtimeout: ["-s", "-k", "--signal", "--kill-after"],
        strace: ["-e", "-o", "-p", "-s", "-u"],
        flock: ["-w", "-E", "--timeout", "--conflict-exit-code"],
      }[name] || [];
      let k = 0;
      while (k < rest.length && rest[k].startsWith("-") && !rdyn[k]) {
        if (rest[k] === "--") {
          k++;
          break;
        }
        if (takesArg.includes(rest[k])) k += 2;
        else k++;
      }
      if (name === "timeout" || name === "gtimeout") k++; // the duration
      if (name === "flock") {
        // flock FILE cmd… | flock FILE -c 'cmd'
        k++;
        if (rest[k] === "-c" || rest[k] === "--command") {
          this.nested(rest.slice(k + 1).join(" "), "bash", scope, "flock");
          return;
        }
      }
      if (k >= rest.length) return;
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k));
    }
    if (name === "watch") {
      let k = 0;
      while (k < rest.length && rest[k].startsWith("-")) k += ["-n", "--interval", "-d", "-x"].includes(rest[k]) && rest[k] !== "-d" && rest[k] !== "-x" ? 2 : 1;
      this.nested(rest.slice(k).join(" "), "bash", scope, "watch");
      return;
    }
    if (name === "eval" && kind !== "pwsh") {
      if (rdyn.some(Boolean)) {
        this.emit({ ...o, argv, dyn, glob, dynamicName: true });
        return;
      }
      this.nested(rest.join(" "), "bash", scope, "eval");
      return;
    }
    if (name === "xargs") {
      const withArg = new Set(["-I", "-i", "-L", "-l", "-n", "-P", "-d", "-E", "-e", "-s", "-a", "--max-args", "--max-procs", "--delimiter", "--arg-file", "--replace", "--max-lines", "--eof"]);
      let k = 0;
      while (k < rest.length && rest[k].startsWith("-") && !rdyn[k]) {
        if (rest[k] === "--") {
          k++;
          break;
        }
        if (withArg.has(rest[k])) k += 2;
        else k++;
      }
      if (k >= rest.length) return; // xargs alone runs echo
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k), { appended: true });
    }
    if (name === "find" || name === "fd") {
      let k = 0;
      let found = false;
      while (k < rest.length) {
        const a = rest[k];
        if (a === "-exec" || a === "-execdir" || a === "-ok" || a === "-okdir" || a === "-x" || a === "--exec" || a === "-X" || a === "--exec-batch") {
          let e = k + 1;
          while (e < rest.length && rest[e] !== ";" && rest[e] !== "+" && rest[e] !== "\\;") e++;
          if (e > k + 1) {
            found = true;
            again(rest.slice(k + 1, e), rdyn.slice(k + 1, e), rglob.slice(k + 1, e), { appended: true });
          }
          k = e + 1;
          continue;
        }
        k++;
      }
      if (!found) this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if (name === "busybox") {
      // busybox <applet> args…: the applet is the command
      let k = 0;
      while (k < rest.length && rest[k].startsWith("-") && !rdyn[k]) k++;
      if (k >= rest.length) return;
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k));
    }
    if (name === "script") {
      // util-linux: script [opts] -c|--command CMD [file]; BSD: script [opts] [file [command …]]
      const valueShort = "EIOBTmo";
      const valueLong = ["--echo", "--log-in", "--log-out", "--log-io", "--log-timing", "--logging-format", "--output-limit"];
      const pos = [];
      for (let k = 0; k < rest.length; k++) {
        const a = rest[k];
        let cmdText = null;
        let cmdK = -1;
        if (a === "--command" || a.startsWith("--command=")) {
          cmdK = a === "--command" ? k + 1 : k;
          cmdText = a === "--command" ? rest[k + 1] : a.slice(10);
        } else if (/^-[^-]/.test(a) && !rdyn[k]) {
          for (let j = 1; j < a.length; j++) {
            if (a[j] === "c") {
              cmdK = j < a.length - 1 ? k : k + 1;
              cmdText = j < a.length - 1 ? a.slice(j + 1) : rest[k + 1];
              break;
            }
            if (valueShort.includes(a[j])) {
              if (j === a.length - 1) k++;
              break;
            }
            if (a[j] === "t" && j === a.length - 1 && /^\d+(\.\d+)?$/.test(rest[k + 1] || "")) k++; // BSD -t <time>
          }
        } else if (valueLong.includes(a)) {
          k++;
          continue;
        } else if (!a.startsWith("-") || rdyn[k]) {
          pos.push(k);
          if (pos.length === 2) break; // BSD: file, then the command and ITS options
          continue;
        }
        if (cmdText !== undefined && cmdText !== null) {
          if (rdyn[cmdK]) return this.emit({ ...o, argv, dyn, glob, dynamicName: true });
          return this.nested(cmdText, "bash", scope, name);
        }
      }
      if (pos.length >= 2) return again(rest.slice(pos[1]), rdyn.slice(pos[1]), rglob.slice(pos[1]));
      this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if ((name === "su" || name === "runuser") && kind !== "pwsh") {
      // su [opts] [-] [user [args]]: -c|--command|--session-command CMD runs CMD in the user's shell;
      // runuser -u USER [--] CMD args… runs CMD directly
      const valueShort = "gGsw";
      const valueLong = ["--group", "--supp-group", "--shell", "--whitelist-environment"];
      let user = false;
      for (let k = 0; k < rest.length; k++) {
        const a = rest[k];
        if (a === "--command" || a === "--session-command" || /^--(session-)?command=/.test(a)) {
          const k2 = a.includes("=") ? k : k + 1;
          const text = a.includes("=") ? a.slice(a.indexOf("=") + 1) : rest[k + 1];
          if (text == null) break;
          if (rdyn[k2]) return this.emit({ ...o, argv, dyn, glob, dynamicName: true });
          return this.nested(text, "bash", scope, name);
        }
        if (name === "runuser" && (a === "-u" || a === "--user" || a.startsWith("--user="))) {
          user = true;
          if (!a.includes("=")) k++;
          continue;
        }
        if (name === "runuser" && user && a === "--") return again(rest.slice(k + 1), rdyn.slice(k + 1), rglob.slice(k + 1));
        if (/^-[^-]/.test(a) && !rdyn[k]) {
          for (let j = 1; j < a.length; j++) {
            if (a[j] === "c") {
              const glued = j < a.length - 1;
              const text = glued ? a.slice(j + 1) : rest[k + 1];
              if (text == null) break;
              if (rdyn[glued ? k : k + 1]) return this.emit({ ...o, argv, dyn, glob, dynamicName: true });
              return this.nested(text, "bash", scope, name);
            }
            if (name === "runuser" && a[j] === "u") {
              user = true;
              if (j === a.length - 1) k++;
              break;
            }
            if (valueShort.includes(a[j])) {
              if (j === a.length - 1) k++;
              break;
            }
          }
          continue;
        }
        if (valueLong.includes(a)) {
          k++;
          continue;
        }
        if (name === "runuser" && user && !a.startsWith("-")) return again(rest.slice(k), rdyn.slice(k), rglob.slice(k));
      }
      // no command: the user's shell reads stdin
      if (o.herestring != null) return this.nested(o.herestring, "bash", scope, name);
      const hd = (o.heredocs || []).find((h) => h.body);
      if (hd) return this.nested(hd.body, "bash", scope, name);
      if (o.pipedText != null) return this.nested(o.pipedText, "bash", scope, name);
      this.emit({ ...o, argv, dyn, glob, dynamicName: o.pipedInto === true });
      return;
    }
    if (name === "chroot") {
      // chroot [opts] NEWROOT [command [args]]: the command runs under another root (its cwd is not this one)
      let k = 0;
      while (k < rest.length && rest[k].startsWith("-") && !rdyn[k]) {
        if (rest[k] === "--") {
          k++;
          break;
        }
        k += ["--userspec", "--groups"].includes(rest[k]) ? 2 : 1;
      }
      k++; // NEWROOT
      if (k >= rest.length) {
        this.emit({ ...o, argv, dyn, glob });
        return;
      }
      const sc = new Scope(scope);
      sc.cwdDynamic = true;
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k), { scope: sc });
    }
    if ((name === "source" || name === ".") && kind === "bash") {
      const file = rest[0];
      const stdin = file !== undefined && !rdyn[0] && /^\/(dev\/stdin|dev\/fd\/0|proc\/self\/fd\/0)$/.test(file);
      if (stdin) {
        if (o.herestring != null) return this.nested(o.herestring, "bash", scope, name);
        const hd = (o.heredocs || []).find((h) => h.body);
        if (hd) return this.nested(hd.body, "bash", scope, name);
        if (o.pipedText != null) return this.nested(o.pipedText, "bash", scope, name);
        this.emit({ ...o, argv, dyn, glob, dynamicName: o.pipedInto === true });
        return;
      }
      // a process substitution or a file named by a variable: the script is not readable here; its words may be
      if (file === undefined ? o.procSub : rdyn[0]) {
        this.emit({ ...o, argv, dyn, glob, opaque: [...rest, o.subText || ""].join(" ") });
        return;
      }
      this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if (name === "trap" && kind === "bash") {
      // trap 'ACTION' SIGNAL…: the action runs later in this shell
      const a = rest[0];
      if (a === undefined || a === "-" || a === "" || (a.startsWith("-") && !rdyn[0])) return;
      if (rdyn[0]) return this.emit({ ...o, argv, dyn, glob, dynamicName: true });
      return this.nested(a, "bash", scope, name);
    }
    if (OPAQUE_RUNNERS.has(name)) {
      // the command runs on another host, in a container, or is assembled from ::: arguments: not readable here
      this.emit({ ...o, argv, dyn, glob, opaque: rest.join(" ") });
      return;
    }
    if (SHELLS.has(name)) {
      let k = 0;
      let script = null;
      while (k < rest.length) {
        const a = rest[k];
        if (a === "-c" || /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a)) {
          script = rest[k + 1];
          if (rdyn[k + 1]) {
            this.emit({ ...o, argv, dyn, glob, dynamicName: true });
            return;
          }
          break;
        }
        if (a === "-o" || a === "+o" || a === "-O" || a === "+O" || a === "--rcfile" || a === "--init-file") {
          k += 2;
          continue;
        }
        if (a.startsWith("-") || a.startsWith("+")) {
          k++;
          continue;
        }
        break;
      }
      if (script != null) {
        this.nested(script, "bash", scope, name);
        return;
      }
      if (o.herestring != null) {
        this.nested(o.herestring, "bash", scope, name);
        return;
      }
      const hd = (o.heredocs || []).find((h) => h.body);
      if (hd) {
        this.nested(hd.body, "bash", scope, name);
        return;
      }
      // a literal echo / printf piped into the shell (`echo 'git push -f' | bash`, `| bash -s`) is read
      const readsStdin = k >= rest.length || rest.slice(0, k).some((a) => /^-[a-zA-Z]*s[a-zA-Z]*$/.test(a));
      if (o.pipedText != null && readsStdin) {
        this.nested(o.pipedText, "bash", scope, name);
        return;
      }
      // a script file, or a pipe into the shell: not readable here
      this.emit({ ...o, argv, dyn, glob, dynamicName: o.pipedInto === true || k >= rest.length });
      return;
    }
    if (PWSH.has(name)) {
      let k = 0;
      while (k < rest.length) {
        const a = rest[k];
        const p = /^[-/]([A-Za-z]+)(?::(.*))?$/.exec(a);
        if (!p) break;
        const pn = p[1].toLowerCase();
        if (isPrefixOf(pn, "command") || pn === "c") {
          const text = p[2] != null ? [p[2], ...rest.slice(k + 1)].join(" ") : rest.slice(k + 1).join(" ");
          if (rdyn.slice(k + 1).some(Boolean) && text.trim() === "-") return;
          this.nested(text, "pwsh", scope, name);
          return;
        }
        if (isPrefixOf(pn, "encodedcommand") || pn === "e" || pn === "ec" || pn === "enc") {
          const b64 = p[2] ?? rest[k + 1];
          let text = null;
          try {
            text = Buffer.from(String(b64), "base64").toString("utf16le");
          } catch {
            text = null;
          }
          if (!text || rdyn[k + 1]) {
            this.emit({ ...o, argv, dyn, glob, dynamicName: true });
            return;
          }
          this.nested(text, "pwsh", scope, name);
          return;
        }
        if (isPrefixOf(pn, "file") || pn === "f") {
          this.emit({ ...o, argv, dyn, glob, dynamicName: true });
          return;
        }
        const withArg = ["executionpolicy", "workingdirectory", "configurationname", "outputformat", "inputformat", "windowstyle", "settingsfile", "custompipename", "wd", "ep", "wo", "o", "of", "if", "w"];
        k += withArg.some((x) => x === pn || (pn.length >= 3 && isPrefixOf(pn, x))) && p[2] == null ? 2 : 1;
      }
      if (k < rest.length) {
        if (name === "powershell") {
          this.nested(rest.slice(k).join(" "), "pwsh", scope, name);
        } else {
          this.emit({ ...o, argv, dyn, glob, dynamicName: true }); // pwsh <file>
        }
        return;
      }
      if (o.herestring != null) return this.nested(o.herestring, "pwsh", scope, name);
      const hd = (o.heredocs || []).find((h) => h.body);
      if (hd) return this.nested(hd.body, "pwsh", scope, name);
      if (o.pipedInto) this.emit({ ...o, argv, dyn, glob, dynamicName: true });
      return;
    }
    if (name === "cmd") {
      let k = 0;
      while (k < rest.length && /^\/[A-Za-z](:.*)?$/.test(rest[k])) {
        const f = rest[k][1].toLowerCase();
        if (f === "c" || f === "k" || f === "r") {
          const text = rest.slice(k + 1).join(" ");
          this.nested(text, "cmd", scope, name);
          return;
        }
        k++;
      }
      const glued = rest[k] && /^\/[ckr](.+)$/i.exec(rest[k]);
      if (glued) {
        this.nested([glued[1], ...rest.slice(k + 1)].join(" "), "cmd", scope, name);
        return;
      }
      this.emit({ ...o, argv, dyn, glob });
      return;
    }
    if (kind === "cmd" && name === "call") return again(rest, rdyn, rglob);
    if (kind === "cmd" && name === "start") {
      let k = 0;
      if (rest[0] && /^".*"$|^$/.test(rest[0])) k = 1;
      while (k < rest.length && /^\//.test(rest[k])) k++;
      return again(rest.slice(k), rdyn.slice(k), rglob.slice(k));
    }
    if (kind === "pwsh") {
      if (name === "start-process" || name === "saps" || name === "start") {
        const rq = (o.quoted || []).slice(-rest.length);
        const fp = pwshParam(rest, rdyn, ["filepath"], 0, false, null, rq);
        const al = pwshParam(rest, rdyn, ["argumentlist", "args"], 1, true, null, rq);
        if (!fp || fp.dyn) {
          this.emit({ ...o, argv, dyn, glob, dynamicName: true });
          return;
        }
        let args = [];
        let adyn = [];
        if (al) {
          for (let j = 0; j < al.values.length; j++) {
            if (al.values.length === 1 && /\s/.test(al.values[0])) {
              const parts = splitCommandLine(al.values[0]);
              args.push(...parts);
              adyn.push(...parts.map(() => al.dyns[j]));
            } else {
              args.push(al.values[j]);
              adyn.push(al.dyns[j]);
            }
          }
        }
        const wd = pwshParam(rest, rdyn, ["workingdirectory"], -1);
        const sc = new Scope(scope);
        if (wd && !wd.dyn) sc.cwd = joinCwd(sc.cwd, wd.value);
        else if (wd) sc.cwdDynamic = true;
        return again([fp.value, ...args], [false, ...adyn], [false, ...args.map(() => false)], { scope: sc });
      }
      if (name === "invoke-expression" || name === "iex") {
        const c = pwshParam(rest, rdyn, ["command"], 0);
        if (!c || c.dyn) {
          this.emit({ ...o, argv, dyn, glob, dynamicName: true });
          return;
        }
        this.nested(c.value, "pwsh", scope, name);
        return;
      }
    }
    if (dyn[0]) {
      this.emit({ ...o, argv, dyn, glob, dynamicName: true });
      return;
    }
    this.emit({ ...o, argv, dyn, glob });
  }
}

/** True when `abbrev` is a prefix of `full` (PowerShell parameter abbreviation). */
export function isPrefixOf(abbrev, full) {
  return abbrev.length > 0 && full.startsWith(abbrev);
}

/**
 * A PowerShell parameter's value: `-Name value`, `-Name:value`, an unambiguous prefix (`-Meth`), or the
 * `position`-th positional argument. `many` collects the values up to the next parameter.
 * @returns {{value: string, dyn: boolean, values?: string[], dyns?: boolean[]} | null}
 */
export function pwshParam(args, dyns, names, position, many = false, known = null, quoted = null) {
  const isParamAt = (k) => !dyns[k] && !(quoted && quoted[k]) && /^-[A-Za-z][A-Za-z0-9]*(:.*)?$/.test(args[k]);
  const isParam = (a, d, k) => (k === undefined ? !d && /^-[A-Za-z][A-Za-z0-9]*(:.*)?$/.test(a) : isParamAt(k));
  const matches = (pn) => names.some((n) => n === pn || (pn.length >= 2 && isPrefixOf(pn, n) && (!known || known.filter((x) => isPrefixOf(pn, x)).length <= 1)));
  let pos = 0;
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (isParam(a, dyns[k], k)) {
      const m = /^-([A-Za-z][A-Za-z0-9]*)(?::(.*))?$/s.exec(a);
      const pn = m[1].toLowerCase();
      if (matches(pn)) {
        if (m[2] != null) return { value: m[2], dyn: false, values: [m[2]], dyns: [false] };
        if (!many) return k + 1 < args.length ? { value: args[k + 1], dyn: dyns[k + 1], values: [args[k + 1]], dyns: [dyns[k + 1]] } : null;
        const values = [];
        const ds = [];
        let e = k + 1;
        while (e < args.length && !isParam(args[e], dyns[e], e)) {
          values.push(args[e]);
          ds.push(dyns[e]);
          e++;
        }
        return { value: values.join(" "), dyn: ds.some(Boolean), values, dyns: ds };
      }
      // skip a switch or a parameter with a value: without the command's metadata, assume a value follows
      // unless the next token is itself a parameter
      if (m[2] == null && k + 1 < args.length && !isParam(args[k + 1], dyns[k + 1], k + 1) && !SWITCH_HINT.test(pn)) k++;
      continue;
    }
    if (position >= 0 && pos === position) {
      if (!many) return { value: a, dyn: dyns[k], values: [a], dyns: [dyns[k]] };
      const values = [];
      const ds = [];
      let e = k;
      while (e < args.length && !isParam(args[e], dyns[e], e)) {
        values.push(args[e]);
        ds.push(dyns[e]);
        e++;
      }
      return { value: values.join(" "), dyn: ds.some(Boolean), values, dyns: ds };
    }
    pos++;
  }
  return null;
}
const SWITCH_HINT = /^(force|recurse|wait|nonewwindow|passthru|usebasicparsing|confirm|whatif|verbose|debug|append|noclobber|nonewline|skipcertificatecheck|disablekeepalive|skipheadervalidation|allowunencryptedauthentication|resume|skiphttperrorcheck|asjob|raw|noprofile|noninteractive|nologo|sta|mta)$/;

/** Split a Windows-style argument string (`"a b" c`) into words, for Start-Process -ArgumentList "…". */
export function splitCommandLine(s) {
  const out = [];
  let cur = "";
  let q = false;
  let any = false;
  for (let k = 0; k < s.length; k++) {
    const c = s[k];
    if (c === '"') {
      q = !q;
      any = true;
      continue;
    }
    if (!q && /\s/.test(c)) {
      if (cur || any) out.push(cur);
      cur = "";
      any = false;
      continue;
    }
    cur += c;
  }
  if (cur || any) out.push(cur);
  return out;
}

/**
 * The text a pipeline element writes when it is `echo` or `printf` of literal words only (no variable, substitution,
 * glob, redirection or here-document), else null: what `echo 'git push -f' | bash` feeds the shell. Escapes are read
 * only where the tool reads them and only the plain ones (\n \t \\ \' \"); any other escape or a printf conversion
 * other than `%s` / `%%` ⇒ null (the shell then reads an unknown script and the guard asks).
 */
function literalOutput(it) {
  if (!it || it.type !== "cmd" || it.subs.length || it.redirects.length || it.heredocs.length || it.herestring != null || (it.assigns || []).length) return null;
  const w = it.words;
  if (!w.length || w.some((x) => x.dyn || x.glob || x.splat)) return null;
  const words = w.map((x) => x.text);
  const name = commandName(words[0]);
  const unescape = (t) => {
    let bad = false;
    const out = t.replace(/\\(.)/gs, (m, ch) => {
      if (ch === "n") return "\n";
      if (ch === "t") return "\t";
      if (ch === "\\" || ch === "'" || ch === '"') return ch;
      bad = true;
      return m;
    });
    return bad ? null : out;
  };
  if (name === "echo") {
    let k = 1;
    let e = false;
    while (k < words.length && /^-[neE]+$/.test(words[k])) {
      if (words[k].includes("e")) e = true;
      k++;
    }
    const text = words.slice(k).join(" ");
    return e ? unescape(text) : text;
  }
  if (name === "printf") {
    const fmt = words[1];
    if (fmt === undefined || fmt.startsWith("-")) return null;
    const args = words.slice(2);
    if (/%(?!%|s)/.test(fmt.replace(/%%/g, ""))) return null;
    const n = (fmt.replace(/%%/g, "").match(/%s/g) || []).length;
    if (n === 0 && args.length) return null;
    let out = "";
    const groups = n === 0 ? [[]] : [];
    for (let k = 0; k < args.length; k += n) groups.push(args.slice(k, k + n));
    if (!groups.length) groups.push([]);
    for (const g of groups) {
      let j = 0;
      out += fmt.replace(/%%|%s/g, (m) => (m === "%%" ? "%" : g[j++] ?? ""));
    }
    return unescape(out);
  }
  return null;
}

function quoteForBash(t) {
  return /^[A-Za-z0-9_./:@%+=,-]+$/.test(t) ? t : `'${String(t).replace(/'/g, "'\\''")}'`;
}

/**
 * Parse a command line.
 * @param {string} text
 * @param {{shell?: "bash"|"pwsh"|"cmd", cwd?: string|null}} [opts]
 * @returns {{commands: object[], errors: string[]}} each command:
 *   `{ argv: string[], dyn: boolean[], glob: boolean[], env, cwd, cwdDynamic, shell, redirects: [{op, target, dyn}],
 *      heredocs, herestring, via: string[], appended: boolean, dynamicName: boolean }`
 */
export function parseShell(text, { shell = "bash", cwd = null } = {}) {
  const errors = [];
  let items;
  try {
    items = parseByKind(String(text ?? ""), shell, 0);
  } catch (e) {
    if (e instanceof ParseError) return { commands: [], errors: [e.message] };
    throw e;
  }
  const ev = new Evaluator(0);
  const scope = new Scope();
  scope.cwd = cwd;
  ev.run(items, scope, shell);
  errors.push(...ev.errors);
  return { commands: ev.out, errors };
}

export { ParseError };
