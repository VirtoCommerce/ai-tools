// Which paths a shell command writes: the part of guard-declarations.mjs that reads Bash and PowerShell text.
//
// The answer is the DESTINATION of each writing verb and redirect, never "a writing verb somewhere and the
// path somewhere else": `cp <guarded file> /tmp` and `grep -rn "rm -rf" <guarded folder>` only read, and a
// guard that refuses reads gets switched off.
//
// This is a speed bump, not a boundary. It reads text, so a path assembled at run time, a write from a Node
// or Python script, names read from a pipe and a substitution inside double quotes go past it. Do not build a
// security argument on this file, and do not grow it into a shell: add a verb or a spelling when a real command
// was missed.

import { posix as path } from "node:path";

// The tools that carry a shell command in `command`, by client: Claude Code sends Bash, PowerShell and Monitor,
// Codex sends Bash whatever shell runs it, Cursor sends Shell.
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "Monitor", "Shell"]);

// Which grammars the text of a tool call is read in: `true` is PowerShell. On Windows only the tool named
// PowerShell says which shell it is -- Codex starts PowerShell there and still calls it Bash -- so any other
// name is read both ways. None for a tool that is not a shell.
function shellReadings(toolName, platform = process.platform) {
    if (!SHELL_TOOLS.has(toolName)) {
        return [];
    }
    if (toolName === "PowerShell") {
        return [true];
    }

    return platform === "win32" ? [false, true] : [false];
}

// In POSIX form, absolute when `cwd` is, with `//`, `/./` and `..` resolved as text (no file system, so no symlinks).
// A drive is a root, not a folder name: `..` stops at `C:/` as it stops at `/`.
function resolvePath(raw, cwd) {
    const p = raw.replace(/\\/g, "/");
    const full = /^(\/|[a-z]:)/i.test(p) ? p : `${(cwd || "").replace(/\\/g, "/")}/${p}`;
    const drive = /^[a-z]:(?=\/)/i.exec(full)?.[0] ?? "";

    return drive + path.normalize(full.slice(drive.length));
}

// Splits a command text into simple commands: { words, redirects }, where a redirect is the file an output
// goes to. Quotes are removed, comments and heredoc bodies dropped. `{ open: true }` and `{ close: true }`
// mark a Bash subshell, whose `cd` ends with it.
function split(text, powershell) {
    const escape = powershell ? "`" : "\\";
    const out = [];
    const heredocs = [];
    let words = [];
    let redirects = [];
    let word = null;
    let role = "word"; // what the next word is: a word, the target of `>`, or the source of `<`
    let i = 0;

    const endWord = () => {
        if (word !== null) {
            if (role === "out") {
                redirects.push(word);
            } else if (role === "word") {
                words.push(word);
            }
            word = null;
            role = "word";
        }
    };
    const endCommand = () => {
        endWord();
        role = "word";
        if (words.length > 0 || redirects.length > 0) {
            out.push({ words, redirects });
        }
        words = [];
        redirects = [];
    };
    const add = (s) => {
        word = (word ?? "") + s;
    };

    while (i < text.length) {
        const c = text[i];
        const next = text[i + 1];
        if (c === escape && next !== undefined) {
            if (/[\r\n]/.test(next)) {
                i += next === "\r" ? 3 : 2;
                continue;
            }
            add(next);
            i += 2;
        } else if (powershell && c === "@" && /["']/.test(next ?? "")) {
            const end = text.indexOf(`\n${next}@`, i);
            add("");
            i = end < 0 ? i + 2 : end + 3;
        } else if (c === "'") {
            const end = text.indexOf("'", i + 1);
            add(text.slice(i + 1, end < 0 ? text.length : end));
            i = end < 0 ? text.length : end + 1;
        } else if (c === '"') {
            add("");
            for (i += 1; i < text.length && text[i] !== '"'; i += 1) {
                if (text[i] === escape && (powershell || /["\\$`]/.test(text[i + 1] ?? ""))) {
                    i += 1;
                }
                add(text[i] ?? "");
            }
            i += 1;
        } else if (c === "#" && word === null) {
            const end = text.indexOf("\n", i);
            i = end < 0 ? text.length : end;
        } else if (!powershell && c === "<" && next === "<" && text[i + 2] !== "<") {
            const m = /^<<-?\s*(["']?)([^\s"';&|<>()]+)\1/.exec(text.slice(i));
            endWord();
            if (m !== null) {
                heredocs.push(m[2]);
            }
            i += m === null ? 2 : m[0].length;
        } else if (c === "<") {
            endWord();
            role = "in";
            i += /^<+/.exec(text.slice(i))[0].length;
        } else if (c === ">" || (c === "&" && next === ">")) {
            if (word !== null && /^(\d+|\*)$/.test(word)) {
                word = null; // the stream number of `2>`
            }
            endWord();
            const op = /^&?>>?\|?(&(\d|-))?&?/.exec(text.slice(i))[0];
            role = /&[\d-]$/.test(op) ? "word" : "out";
            i += op.length;
        } else if (powershell && c === "$" && next === "{") {
            const end = text.indexOf("}", i);
            add(text.slice(i, end < 0 ? text.length : end + 1));
            i = end < 0 ? text.length : end + 1;
        } else if (/[;\n|&()`]/.test(c) || (powershell && /[{}]/.test(c))) {
            endCommand();
            i += 1;
            if (!powershell && c === "(") {
                out.push({ open: true });
            } else if (!powershell && c === ")") {
                out.push({ close: true });
            }
            while (c === "\n" && heredocs.length > 0) {
                const end = new RegExp(`^\\t*${heredocs.shift().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").exec(text.slice(i));
                i += end === null ? 0 : end.index + end[0].length;
            }
        } else if (/\s/.test(c) || (powershell && c === ",")) {
            endWord();
            i += 1;
        } else {
            add(c);
            i += 1;
        }
    }
    endCommand();

    return out;
}

// --- what each verb writes ------------------------------------------------------------------------------
// A verb's function takes its words and returns { writes, removes }. `removes` names what disappears, so a
// parent of a protected folder counts there too.

const positional = (words) => words.filter((w) => !w.startsWith("-"));
// The values of one option: `-o x`, `-sLo x`, `-ox`, `--output x`, `--output=x`.
function optionValues(words, short, long) {
    const joined = new RegExp(`^-[a-zA-Z]*?${short}(.*)$`);

    return words.flatMap((w, i) => {
        if (w === long) {
            return words.slice(i + 1, i + 2);
        }
        if (w.startsWith(`${long}=`)) {
            return [w.slice(long.length + 1)];
        }
        const m = joined.exec(w);
        if (m === null) {
            return [];
        }

        return m[1] === "" ? words.slice(i + 1, i + 2) : [m[1]];
    });
}
// The options of a verb that knows which of its letters take a value: such a letter ends its word and takes the rest
// of it, or the next word when nothing is left; one in `attached` takes only the rest. A long option in `long` takes
// the next word unless joined by `=`. With `upTo`, the first operand ends the options, as in a command that runs
// another one. Returns each option as [name, value] and the operands.
function getopt(words, { takes = "", attached = "", long = [], upTo = false }) {
    const options = [];
    const operands = [];
    for (let i = 0; i < words.length; i += 1) {
        const w = words[i];
        if (upTo && !w.startsWith("-")) {
            operands.push(...words.slice(i));
            break;
        }
        if (w === "-") {
            // Standard input as an operand, but before a command (`env -`) an option.
            if (!upTo) {
                operands.push(w);
            }
        } else if (!w.startsWith("-")) {
            operands.push(w);
        } else if (w.startsWith("--")) {
            const [name, ...joined] = w.split("=");
            options.push([name, joined.length > 0 ? joined.join("=") : long.includes(name) ? words[(i += 1)] ?? "" : ""]);
        } else {
            for (let j = 1; j < w.length; j += 1) {
                if (takes.includes(w[j]) || attached.includes(w[j])) {
                    const value = w.slice(j + 1);
                    options.push([w[j], value !== "" || attached.includes(w[j]) ? value : words[(i += 1)] ?? ""]);
                    break;
                }
                options.push([w[j], ""]);
            }
        }
    }

    return { options, operands };
}
const valuesOf = (options, names) => options.filter(([name]) => names.includes(name)).map(([, value]) => value);
// A copy writes its destination or, when that is a folder, an entry of the source's name in it.
const into = (destinations, sources) => destinations.flatMap((d) => [d, ...sources.map((s) => `${d}/${path.basename(s.replace(/\\/g, "/"))}`)]);

const all = (words) => ({ writes: positional(words) });
const remove = (words) => ({ removes: positional(words) });
const last = (args) => (args.length > 1 ? { destinations: args.slice(-1), sources: args.slice(0, -1) } : { destinations: [], sources: args });
const ends = (words) => {
    const args = positional(words);
    const target = optionValues(words, "t", "--target-directory");
    if (target.length > 0) {
        return { destinations: target, sources: args.filter((w) => !target.includes(w)) };
    }

    return last(args);
};
const copying = (find) => (words) => {
    const { destinations, sources } = find(words);

    return { writes: into(destinations, sources) };
};
const moving = (find) => (words) => ({ ...copying(find)(words), removes: find(words).sources });
const copy = copying(ends);
// An `i` after a letter that takes a value is part of that value: `perl -Mstrict` edits nothing. The script is text,
// not a file: given by `scripts`, or else the first operand. The empty word is the backup suffix of the BSD form,
// `sed -i '' …`.
const inPlace = ({ scripts, ...spec }) => (words) => {
    const { options, operands } = getopt(words, spec);
    if (valuesOf(options, ["i", "--in-place"]).length === 0) {
        return {};
    }
    const files = operands.filter((w) => w !== "");

    return { writes: valuesOf(options, scripts).length > 0 ? files : files.slice(1) };
};

const BASH_VERBS = {
    cp: copy, install: copy, ln: copy,
    // No target folder option: rsync's -t keeps times.
    rsync: copying((words) => last(positional(words))),
    mv: moving(ends),
    rm: remove, rmdir: remove, unlink: remove,
    touch: all, mkdir: all, truncate: all, tee: all, chmod: all, chown: all,
    sed: inPlace({ takes: "efl", attached: "i", long: ["--expression", "--file", "--line-length"], scripts: ["e", "f", "--expression", "--file"] }),
    perl: inPlace({ takes: "eEI", attached: "iCdDFmMVx", scripts: ["e", "E"] }),
    dd: (words) => ({ writes: words.filter((w) => w.startsWith("of=")).map((w) => w.slice(3)) }),
    // Without a file or folder argument these two write into the current folder.
    patch: (words) => ({ writes: [".", ...positional(words)] }),
    tar: (words) => {
        const { options } = getopt(words, { takes: "bCfFgHIKLNTVX", long: ["--directory"] });
        // The old form bundles its letters without a dash: `tar xzf x.tgz`.
        const extracts = valuesOf(options, ["x", "--extract", "--get"]).length > 0 || /^[a-zA-Z]*x[a-zA-Z]*$/.test(words[0] ?? "");
        const folder = valuesOf(options, ["C", "--directory"]);

        return { writes: extracts ? (folder.length > 0 ? folder : ["."]) : [] };
    },
    unzip: (words) => {
        const folder = optionValues(words, "d", "--d");

        return { writes: folder.length > 0 ? folder : ["."] };
    },
    curl: (words) => ({ writes: optionValues(words, "o", "--output") }),
    wget: (words) => ({ writes: optionValues(words, "O", "--output-document") }),
};

// PowerShell: named parameters in any order, then positions. A parameter that is not a switch takes the next
// word, so the text of `-Value` is never read as a path.
const SWITCHES = /^(f|r|rf|fo\w*|rec\w*|app\w*|non\w*|noc\w*|pass\w*|con\w*|whatif|wi|verbose|vb|asb\w*)$/i;
const PARAMETERS = [["path", /^(path|lp|lit\w*|psp\w*|filep\w*)$/i], ["destination", /^des\w*$/i], ["outFile", /^outf\w*$/i]];
function parameters(words) {
    const found = { path: [], destination: [], outFile: [], rest: [] };
    for (let i = 0; i < words.length; i += 1) {
        const m = /^-([a-z]\w*)(?::(.*))?$/is.exec(words[i]);
        if (m === null) {
            found.rest.push(words[i]);
        } else if (!SWITCHES.test(m[1])) {
            const value = m[2] || words[(i += 1)];
            const known = PARAMETERS.find(([, re]) => re.test(m[1]));
            if (known !== undefined && value !== undefined) {
                found[known[0]].push(value);
            }
        }
    }

    return found;
}
const psFile = (words) => {
    const p = parameters(words);

    return { writes: p.path.length > 0 ? p.path : p.rest.slice(0, 1) };
};
const psRemove = (words) => {
    const p = parameters(words);

    return { removes: [...p.path, ...p.rest] };
};
const psEnds = (words) => {
    const p = parameters(words);
    const given = [...p.path, ...p.rest];
    if (p.destination.length > 0 || given.length < 2 || p.rest.length === 0) {
        return { destinations: p.destination, sources: given };
    }

    return { destinations: given.slice(-1), sources: given.slice(0, -1) };
};
const psCopy = copying(psEnds);
const psMove = moving(psEnds);
const psDownload = (words) => ({ writes: parameters(words).outFile });
const POWERSHELL_VERBS = {
    "set-content": psFile, sc: psFile, "add-content": psFile, ac: psFile, "clear-content": psFile, clc: psFile,
    "out-file": psFile, "tee-object": psFile, tee: psFile, "new-item": psFile, ni: psFile, mkdir: psFile, md: psFile,
    "remove-item": psRemove, ri: psRemove, rm: psRemove, rmdir: psRemove, rd: psRemove, del: psRemove, erase: psRemove,
    "rename-item": psRemove, rni: psRemove, ren: psRemove,
    "copy-item": psCopy, cpi: psCopy, cp: psCopy, copy: psCopy,
    "move-item": psMove, mi: psMove, mv: psMove, move: psMove,
    "invoke-webrequest": psDownload, iwr: psDownload, "invoke-restmethod": psDownload, irm: psDownload,
    "expand-archive": psCopy,
};

// Words that stand before the verb they run: their options as getopt reads them, the operands before the verb, and
// the options that name the folder the verb runs in.
const PREFIXES = {
    sudo: { takes: "CDghpRrTtUu", chdir: ["D", "--chdir"], long: ["--chdir", "--chroot", "--close-from", "--command-timeout",
        "--group", "--host", "--other-user", "--prompt", "--role", "--type", "--user"] },
    env: { takes: "CSu", chdir: ["C", "--chdir"], long: ["--chdir", "--split-string", "--unset"] },
    nice: { takes: "n", long: ["--adjustment"] },
    timeout: { takes: "ks", long: ["--kill-after", "--signal"], operands: 1 },
    xargs: { takes: "adEILnPs", attached: "eil", long: ["--arg-file", "--delimiter", "--max-args", "--max-chars", "--max-procs"] },
    exec: { takes: "a" },
    time: { takes: "fo", long: ["--format", "--output"] },
    ...Object.fromEntries(["command", "builtin", "nohup", "do", "then", "else", "elif", "if", "while", "until", "!", "{",
        "export", "local", "readonly", "declare"].map((word) => [word, {}])),
};
const CHANGE_FOLDER = new Set(["cd", "chdir", "pushd", "set-location", "sl", "push-location"]);
const RETURN_FOLDER = new Set(["popd", "pop-location"]);
const SHELLS = { bash: false, sh: false, zsh: false, dash: false, pwsh: true, powershell: true };

// Every path the command writes: [{ path, removes }], absolute when `cwd` is given or the command names an absolute
// folder. `home` stands for `~`, $HOME and USERPROFILE.
function shellTargets(command, { powershell, cwd, home }) {
    const targets = [];
    const key = (name) => (powershell ? name.toLowerCase() : name);
    const variables = new Map(["HOME", "USERPROFILE"].map((name) => [key(name), home]));
    const expand = (w) => w
        .replace(/\$(?:\{(?:env:)?(\w+)\}|(?:env:)?(\w+))/gi, (whole, braced, bare) => variables.get(key(braced ?? bare)) ?? whole)
        .replace(/^~(?=$|[/\\])/, () => home);
    const start = cwd || ".";
    let folder = start;
    const outer = [];
    const put = (p, removes) => targets.push({ path: resolvePath(p, folder), removes });

    // A folder named by a prefix (`env -C`) holds for that one command.
    const run = (words) => {
        const outside = folder;
        let moved = false;
        try {
            while (words.length > 0) {
                const assigned = powershell ? null : /^(\w+)=(.*)$/s.exec(words[0]);
                if (assigned !== null) {
                    variables.set(assigned[1], assigned[2]);
                    words = words.slice(1);
                } else if (Object.hasOwn(PREFIXES, words[0])) {
                    const spec = PREFIXES[words[0]];
                    const { options, operands } = getopt(words.slice(1), { ...spec, upTo: true });
                    for (const there of valuesOf(options, spec.chdir ?? [])) {
                        folder = resolvePath(there, folder);
                        moved = true;
                    }
                    words = operands.slice(spec.operands ?? 0);
                } else {
                    break;
                }
            }
            if (words.length > 0) {
                dispatch(words);
            }
        } finally {
            if (moved) {
                folder = outside;
            }
        }
    };
    const dispatch = (words) => {
        const verb = words[0].split(/[/\\]/).pop().toLowerCase().replace(/\.exe$/, "");
        const rest = words.slice(1);
        if (CHANGE_FOLDER.has(verb)) {
            folder = resolvePath(positional(rest)[0] ?? home, folder);
        } else if (RETURN_FOLDER.has(verb)) {
            folder = start;
        } else if (Object.hasOwn(SHELLS, verb)) {
            const at = rest.findIndex((w) => (SHELLS[verb] ? /^-c(ommand)?$/i : /^-[a-z]*c$/).test(w));
            if (at >= 0) {
                const script = SHELLS[verb] ? rest.slice(at + 1).join(" ") : rest[at + 1] ?? "";
                targets.push(...shellTargets(script, { powershell: SHELLS[verb], cwd: folder, home }));
            }
        } else if (verb === "find" && !powershell) {
            // `find [-H|-L|-P] [-D what] [-Olevel] [starting point…] [expression]`, from `.` when none is given. What
            // an action does to `{}` it may do to anything under the starting point, so it counts as removing that
            // whole folder, which takes in a protected folder below it.
            let first = 0;
            while (/^-([HLP]|O\d*|D)$/.test(rest[first] ?? "")) {
                first += rest[first] === "-D" ? 2 : 1;
            }
            let end = first;
            while (end < rest.length && !/^[-(!,]/.test(rest[end])) {
                end += 1;
            }
            const expression = rest.slice(end);
            for (const root of end > first ? rest.slice(first, end) : ["."]) {
                if (expression.includes("-delete")) {
                    put(root, true);
                }
                const found = resolvePath(`${root}/{}`, folder);
                expression.forEach((w, at) => {
                    if (/^-(exec|ok)(dir)?$/.test(w)) {
                        const stop = expression.findIndex((x, i) => i > at && (x === ";" || x === "+"));
                        const from = targets.length;
                        const outside = folder;
                        run(expression.slice(at + 1, stop < 0 ? undefined : stop).map((x) => x.replaceAll("{}", `${root}/{}`)));
                        folder = outside;
                        for (const t of targets.slice(from).filter((x) => x.path.startsWith(found))) {
                            Object.assign(t, { path: resolvePath(root, folder), removes: true });
                        }
                    }
                });
            }
        } else {
            const table = powershell && Object.hasOwn(POWERSHELL_VERBS, verb) ? POWERSHELL_VERBS : BASH_VERBS;
            const { writes = [], removes = [] } = Object.hasOwn(table, verb) ? table[verb](rest) : {};
            writes.forEach((p) => put(p, false));
            removes.forEach((p) => put(p, true));
        }
    };

    for (const part of split(command, powershell)) {
        if (part.open) {
            outer.push(folder);
        } else if (part.close) {
            folder = outer.pop() ?? folder;
        } else {
            const words = part.words.map(expand);
            part.redirects.forEach((p) => put(expand(p), false));
            // `$p = "…"` and `$p="…"`: the name is read before it is expanded.
            const m = powershell ? /^\$(?:env:)?(\w+)(?:=(.*))?$/is.exec(part.words[0] ?? "") : null;
            if (m !== null && (m[2] !== undefined || words[1] === "=")) {
                variables.set(key(m[1]), m[2] ? expand(m[2]) : words[m[2] === undefined ? 2 : 1] ?? "");
            } else {
                run(words);
            }
        }
    }

    return targets;
}

export { shellReadings, shellTargets };
