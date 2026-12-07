/**
 * args.mjs — the one argument check every vc-governance script runs before it does any work: `--help` / `-h` prints
 * the usage and exits 0; an argument the script does not know is refused with exit 2, so a typo never runs the job.
 *
 *   checkArgs(argv, { flags: ["--check"], values: ["--into"], usage })  →  null to go on, or the exit code
 *
 * `flags` take no value; `values` take the next argument (a missing one is refused too).
 */
export function checkArgs(argv, { flags = [], values = [], positional = 0, usage }, out = console) {
  if (argv.includes("--help") || argv.includes("-h")) {
    out.log(usage);
    return 0;
  }
  let free = 0;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (flags.includes(a)) continue;
    if (values.includes(a)) {
      if (i + 1 >= argv.length || argv[i + 1].startsWith("--")) {
        out.error(`${a} needs a value\n${usage}`);
        return 2;
      }
      i++;
      continue;
    }
    if (!a.startsWith("-") && free < positional) {
      free++;
      continue;
    }
    out.error(`unknown argument ${a}\n${usage}`);
    return 2;
  }
  return null;
}
