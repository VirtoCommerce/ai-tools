import "../test-support.mjs";  // the store guards every test file loads
import { test } from "node:test";
import assert from "node:assert/strict";
import { shellReadings, shellTargets } from "./shell-targets.mjs";

// Whether the command writes into the guarded folder, `~/guarded`, or removes it or a parent of it.
const GUARDED = ["/home/dev/guarded", "C:/Users/dev/guarded"];
const under = (p, folder) => p === folder || p.startsWith(`${folder.replace(/\/$/, "")}/`);
const writesThere = (command, powershell) => shellTargets(command, { powershell, cwd: "/work", home: powershell ? "C:\\Users\\dev" : "/home/dev" })
    .some((t) => GUARDED.some((g) => under(t.path, g) || (t.removes && under(g, t.path))));
const WRITES = true;
const READS = false;

const G = "~/guarded";
const BASH = [
    // One row per writing verb.
    [WRITES, `cp -t ${G}/hooks /tmp/x.js`, "cp -t"],
    [WRITES, "cp --target-directory=/home/dev/guarded/hooks /tmp/x.js", "cp --target-directory="],
    [WRITES, "cp -r /tmp/guarded ~/", "cp of a folder of that name over the guarded one"],
    [WRITES, `install -m 644 /tmp/x.js ${G}/hooks/x.js`, "install"],
    [WRITES, `ln -sf /tmp/x.js ${G}/hooks/x.js`, "ln"],
    [WRITES, `rsync -a /tmp/hooks/ ${G}/hooks/`, "rsync"],
    [WRITES, `mv /tmp/x.js ${G}/hooks/x.js`, "mv onto a file"],
    [WRITES, `mv ${G}/hooks /tmp/`, "mv out of the folder removes it there"],
    [WRITES, `rmdir ${G}/hooks`, "rmdir"],
    [WRITES, `unlink ${G}/hooks/x.js`, "unlink"],
    [WRITES, `touch ${G}/hooks/x`, "touch"],
    [WRITES, `mkdir -p ${G}/hooks/x`, "mkdir"],
    [WRITES, `truncate -s 0 ${G}/hooks/x.js`, "truncate"],
    [WRITES, `chmod 000 ${G}/hooks/x.js`, "chmod"],
    [WRITES, `chown root ${G}/hooks/x.js`, "chown"],
    [WRITES, `echo x | tee -a ${G}/hooks/x.js`, "tee"],
    [WRITES, `sed --in-place=.bak 's/a/b/' ${G}/hooks/x.js`, "sed --in-place"],
    [WRITES, `sed -Ei 's/a/b/' ${G}/hooks/x.js`, "sed, -i joined to another flag"],
    [WRITES, `perl -pi -e 's/a/b/' ${G}/hooks/x.js`, "perl -i"],
    [WRITES, "dd if=/dev/null of=/home/dev/guarded/hooks/x.js", "dd of="],
    [WRITES, `patch -d ${G} -p1 < /tmp/x.patch`, "patch -d"],
    [WRITES, `tar -xzf /tmp/x.tgz -C ${G}`, "tar -x -C"],
    [WRITES, `unzip -o /tmp/x.zip -d ${G}`, "unzip -d"],
    [WRITES, `cd ${G} && tar -xzf /tmp/x.tgz`, "tar -x into the current folder"],
    [WRITES, `cd ${G} && tar xzf /tmp/x.tgz`, "tar x in the old form, without a dash"],
    [WRITES, `tar --get -f /tmp/x.tar -C ${G}`, "tar --get"],
    [WRITES, `cd ${G} && unzip -o /tmp/x.zip`, "unzip into the current folder"],
    [WRITES, `cd ${G} && patch -p1 < /tmp/x.patch`, "patch in the current folder"],
    [WRITES, "curl -s https://example.com/x -o/home/dev/guarded/hooks/x.js", "curl -o, joined"],
    [WRITES, `wget -O ${G}/hooks/x.js https://example.com/x`, "wget -O"],
    [WRITES, `find ${G} -name '*.js' -delete`, "find -delete"],
    [WRITES, `find ${G} -name '*.js' -exec sed -i s/a/b/ {} \\;`, "find -exec with a writing verb"],
    [WRITES, `find /tmp/x -name '*.js' -exec cp {} ${G}/hooks \\;`, "find -exec that copies in"],
    [WRITES, `find ~ -name '*.js' -exec sed -i s/a/b/ {} +`, "find -exec from a parent"],
    [WRITES, "find ~ -name 'x*' -delete", "find -delete from a parent"],
    [WRITES, `find ${G} -exec grep -q x {} \\; -exec rm {} \\;`, "find with a second -exec"],
    [WRITES, `find -L ${G} -delete`, "find with an option before its starting point"],
    [WRITES, `find -O3 ${G} -delete`, "find with an optimisation level before its starting point"],
    [WRITES, `find -D tree ${G} -delete`, "find with -D before its starting point"],
    [WRITES, "cd ~ && find -D tree -name 'x*' -delete", "find from a parent with no starting point, after -D, whose value is not one"],
    [WRITES, `tar -C ${G} -xzf /tmp/x.tgz`, "tar -C before -x"],

    // Redirects.
    [WRITES, `echo x >| ${G}/hooks/hooks.json`, "a noclobber redirect"],

    // Where the verb sits.
    [WRITES, `sudo \\\n  rm ${G}/hooks/x`, "over a continued line"],
    [WRITES, `(rm ${G}/hooks/x)`, "in a subshell"],
    [WRITES, `for f in a b; do rm ${G}/hooks/$f; done`, "in a loop body"],
    [WRITES, `FOO=1 rm ${G}/hooks/x`, "after an assignment"],
    [WRITES, `sudo -E rm ${G}/hooks/x`, "after sudo with an option"],
    [WRITES, `cp /tmp/x.js ${G}/hooks/x.js 2>/dev/null`, "with its own stderr dropped"],
    [WRITES, `echo a#b; rm ${G}/hooks/x`, "after a # inside a word"],
    [WRITES, `timeout 5 rm ${G}/hooks/x`, "after timeout"],
    [WRITES, `timeout -s KILL 5 rm ${G}/hooks/x`, "after timeout with a signal"],
    [WRITES, `sudo -u root rm ${G}/hooks/x`, "after sudo with an option that takes a value"],
    [WRITES, `sudo --user root rm ${G}/hooks/x`, "after sudo with a long option that takes the next word"],
    [WRITES, `env - rm ${G}/hooks/x`, "after env -"],
    [WRITES, `nice -n 10 cp /tmp/x ${G}/hooks/x`, "after nice -n"],
    [WRITES, `env -u HTTP_PROXY rm ${G}/hooks/x`, "after env -u"],
    [WRITES, `xargs -n 1 rm ${G}/hooks/x < /tmp/list`, "after xargs -n"],
    [WRITES, `exec -a name rm ${G}/hooks/x`, "after exec -a"],
    [WRITES, `time -f %e rm ${G}/hooks/x`, "after time -f"],
    [WRITES, `env -C ${G} rm hooks/x`, "a relative path after env -C"],
    [WRITES, `sudo -D ${G} rm hooks/x`, "a relative path after sudo -D"],
    [WRITES, `/bin/rm ${G}/hooks/x`, "a verb by its path"],
    [WRITES, `bash -c 'rm ${G}/hooks/x'`, "inside bash -c"],
    [WRITES, `powershell.exe -NoProfile -Command "Set-Content -Path '${G}/hooks/x' -Value 1"`, "PowerShell started from Bash"],

    // How the path is found.
    [WRITES, `P=${G}; sed -i s/a/b/ "$P/hooks/x"`, "a path kept in a variable of the same command"],
    [WRITES, `cd ${G}/hooks && rm write-guard.js`, "a relative path after cd"],

    // Reading the guarded folder, whatever else the command writes.
    [READS, `cp ${G}/hooks/x.js /tmp/x.js`, "cp out of the guarded folder"],
    [READS, `echo "rm ${G}/hooks/x"`, "a command as text"],
    [READS, `sed -n 1,20p ${G}/hooks/x.js`, "sed without -i"],
    [READS, "sed -i '' /home/dev/guarded/d /tmp/x", "a sed script that looks like a path, in the BSD form"],
    [READS, "sed -i /tmp/x -e /home/dev/guarded/d", "the same after -e"],
    [WRITES, `sed -i -f/tmp/x.sed ${G}/x`, "sed with its script in a file"],
    [READS, `sed -i -f ${G}/x.sed /tmp/x`, "the script file of sed -i"],
    [READS, `perl -Mstrict -ne print ${G}/hooks/x.js`, "perl -M, whose module name holds an i"],
    [READS, `perl -Ilib -ne print ${G}/hooks/x.js`, "perl -I, whose folder name holds an i"],
    [READS, `rsync -avt ${G}/ /tmp/x/`, "rsync out of the guarded folder, with -t"],
    [READS, `env -C ${G} ls; rm hooks/x`, "env -C holds for its own command only"],
    [READS, `find ${G} -name '*.js' -exec grep -n x {} +`, "find -exec that only reads"],
    [READS, `find /tmp -exec cd ${G} \\; ; rm hooks/x`, "a cd run by find -exec does not move the shell"],
    [READS, `tar czf /tmp/x.tgz -C ${G} .`, "tar that packs"],
    [READS, `tar -czvf/tmp/x.tgz -C ${G} .`, "tar that packs into a file whose name holds an x"],
    [READS, `tee /tmp/x.js < ${G}/hooks/x.js`, "the guarded folder as input"],
    [READS, `rm /tmp/x 2>&1 && grep -rn x 2>&1 ${G}/hooks`, "a path after a joined stream"],
    [READS, `(cd ${G} && ls); rm -f x.js`, "a cd that ended with its subshell"],
    [READS, `pushd ${G} && ls && popd && rm -f x.js`, "a pushd that was undone"],
    [WRITES, `ls # don't\nrm ${G}/hooks/x`, "an apostrophe in a comment does not swallow the next line"],
    [WRITES, `cat > /tmp/x <<EOF\nit's\nEOF\nrm ${G}/hooks/x`, "the command after a heredoc"],
];

const PS_G = "$env:USERPROFILE\\guarded";
const POWERSHELL = [
    [WRITES, `sc "${PS_G}\\hooks\\x.js" 1`, "sc"],
    [WRITES, `Add-Content -LiteralPath "${PS_G}\\hooks\\x.js" -Value 1`, "Add-Content -LiteralPath"],
    [WRITES, `Clear-Content "${PS_G}\\hooks\\x.js"`, "Clear-Content"],
    [WRITES, `"x" | Out-File -Encoding utf8 "${PS_G}\\hooks\\x.js"`, "Out-File, by position after a parameter with a value"],
    [WRITES, `"x" | Tee-Object -FilePath "${PS_G}\\hooks\\x.js"`, "Tee-Object"],
    [WRITES, `Copy-Item C:\\x.js "${PS_G}\\hooks\\x.js" -Force`, "Copy-Item, by position"],
    [WRITES, `Copy-Item -Destination "${PS_G}\\hooks" -Path C:\\x.js`, "Copy-Item -Destination first"],
    [WRITES, `cp -Recurse C:\\hooks "${PS_G}"`, "cp, the PowerShell alias, after a switch"],
    [WRITES, `Move-Item "${PS_G}\\hooks" C:\\old`, "Move-Item out"],
    [WRITES, `del "${PS_G}\\hooks\\x.js"`, "del"],
    [WRITES, `New-Item -ItemType File -Path "${PS_G}\\hooks\\x.js"`, "New-Item"],
    [WRITES, `curl.exe -s https://example.com/x -o "${PS_G}\\hooks\\x.js"`, "a verb both shells have"],
    [WRITES, `Rename-Item "${PS_G}\\hooks\\hooks.json" off.json`, "Rename-Item"],
    [WRITES, `Invoke-WebRequest https://example.com/x -OutFile "${PS_G}\\hooks\\x.js"`, "Invoke-WebRequest -OutFile"],
    [WRITES, `Expand-Archive C:\\x.zip -DestinationPath "${PS_G}"`, "Expand-Archive"],
    [WRITES, `"x" > "${PS_G}\\hooks\\x.js"`, "a redirect"],
    [WRITES, `1..3 | ForEach-Object {Remove-Item "${PS_G}\\hooks\\x.js"}`, "in a block"],
    [WRITES, `Set-Content -Path:"${PS_G}\\hooks\\x.js" -Value:1`, "a parameter joined to its value"],
    [WRITES, `Set-Content \`\n  "${PS_G}\\hooks\\x.js" 1`, "over a continued line"],
    [WRITES, `$Dir = "C:\\Users\\dev"; Remove-Item "$dir\\guarded"`, "a path kept in a variable of the same command"],
    [WRITES, `Set-Location "${PS_G}"; Remove-Item hooks\\x.js`, "a relative path after Set-Location"],
    [READS, `Copy-Item "${PS_G}\\hooks\\x.js" C:\\x.js`, "Copy-Item out of the guarded folder"],
    [READS, `Copy-Item -Path "${PS_G}\\hooks\\x.js" -Destination C:\\x.js`, "the same with names"],
    [READS, `Set-Content C:\\note.md "${PS_G}"`, "the path as the text written elsewhere"],
    [READS, `Set-Content C:\\note.md @'\nit's here:\nRemove-Item "${PS_G}"\n'@`, "a command inside a here-string"],
];

for (const [shell, powershell, rows] of [["Bash", false, BASH], ["PowerShell", true, POWERSHELL]]) {
    test(`shellTargets: ${shell} commands are judged by what they write`, () => {
        // Every wrong row is reported, not only the first: one change to the reader tends to break several.
        const wrong = rows.filter(([want, command]) => writesThere(command, powershell) !== want).map(([, command, why]) => `${why}: ${command}`);
        assert.deepEqual(wrong, []);
    });
}

test("shellTargets: every spelling of the home folder and of the current folder is read", () => {
    for (const [powershell, command] of [
        [false, 'rm "$HOME/guarded/x"'],
        [false, 'rm "${HOME}/guarded/x"'],
        [false, "cd && rm guarded/x"],
        [true, "Remove-Item C:\\x.js,~\\guarded\\x"],
        [true, 'Remove-Item "$home\\guarded\\x"'],
        [true, 'Remove-Item "${env:USERPROFILE}\\guarded\\x"'],
    ]) {
        assert.ok(writesThere(command, powershell), command);
    }
});

test("shellTargets: a path that disappears is told from one that is written", () => {
    assert.deepEqual(shellTargets("mv -t ../to x", { powershell: false, cwd: "/work/from", home: "/h" }), [
        { path: "/work/to", removes: false },
        { path: "/work/to/x", removes: false },
        { path: "/work/from/x", removes: true },
    ]);
});

test("shellTargets: with no folder given, a relative path stays relative", () => {
    assert.deepEqual(shellTargets("find . -delete", { powershell: false, home: "/h" }), [{ path: ".", removes: true }]);
});

test("shellTargets: a climb past a drive stops at its root, as one past / does", () => {
    for (const [cwd, want] of [["/home/me", "/"], ["C:\\Users\\me", "C:/"]]) {
        assert.deepEqual(shellTargets("rm -rf ../../..", { powershell: false, cwd, home: cwd }), [{ path: want, removes: true }]);
    }
});

test("shellReadings: the tool's name and the platform say which grammar the text is in", () => {
    const BOTH = [false, true];
    for (const [tool, platform, want] of [
        ["Bash", "linux", [false]],
        ["Monitor", "darwin", [false]],
        ["PowerShell", "linux", [true]],
        // Codex starts PowerShell on Windows and still calls the tool Bash; Cursor says Shell for either.
        ["Bash", "win32", BOTH],
        ["Shell", "win32", BOTH],
        ["PowerShell", "win32", [true]],
        // Its patch text arrives in `command` too.
        ["apply_patch", "win32", []],
    ]) {
        assert.deepEqual(shellReadings(tool, platform), want, `${tool} on ${platform}`);
    }
});
