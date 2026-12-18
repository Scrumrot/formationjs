/**
 * `npm create formation my-api --dry-run` runs this package's binary with
 * `["my-api", "--dry-run"]`. That is `formation create` with the command's own
 * name left off, so the name is put back and everything after it is passed
 * through untouched: this package adds no flags of its own and so cannot fall
 * behind the command it stands for.
 *
 * Kept apart from the binary so it can be tested without running one.
 */
export const createArguments = (argv: readonly string[]): readonly string[] => [
  ...argv.slice(0, 2),
  "create",
  ...argv.slice(2),
];

/**
 * The flags of `formation create` that npm took for itself and did not hand
 * on, out of `flags` (each as it is typed: `--dry-run`).
 *
 * `npm create formation my-app -- --template fullstack` hands on what follows
 * the `--`. In PowerShell some versions of npm lose that `--` on the way in
 * (11.4 does; 10.9, which is newer in this, does not), so npm reads
 * `--template` as a setting of its own and this package is run with
 * `my-app fullstack`: a command with one argument too many, and nothing to say
 * why. Worse is `-- --dry-run`, which npm keeps whole and then runs this
 * package with no flag at all, so a project is written by a run that was asked
 * to write none.
 *
 * npm says what it kept: a setting given on its command line is in the
 * environment of what it runs as `npm_config_<name>`, and one nobody gave is
 * not there. So a flag that is in the environment and not among the arguments
 * was meant for this command and did not reach it. (A setting of the same name
 * in somebody's `.npmrc` reads the same. That is refused too: `force=true`
 * there was not written about this command either, and `formation create`
 * through `@formationjs/cli` takes no notice of it.)
 */
export const keptByNpm = (
  flags: readonly string[],
  argv: readonly string[],
  environment: Readonly<Record<string, string | undefined>>,
): readonly string[] =>
  flags.filter(
    (flag) =>
      environment[`npm_config_${flag.slice(2).replaceAll("-", "_")}`] !== undefined &&
      !argv.some((given) => given === flag || given.startsWith(`${flag}=`)),
  );

/**
 * What somebody is told when npm kept their flags: which, why, and the two
 * spellings that reach this command from any shell. The second needs no `--`
 * at all, because npx hands on everything after the package's name.
 */
export const keptMessage = (kept: readonly string[]): string =>
  [
    `npm kept ${kept.join(", ")} for itself, so nothing was created.`,
    "",
    "In PowerShell, some versions of npm lose the -- that hands the rest of the",
    "line to this command. Put it in quotes:",
    "",
    "  npm create formation@latest my-app '--' --template fullstack",
    "",
    "or run the package by its own name, which needs none in any shell:",
    "",
    "  npx create-formation@latest my-app --template fullstack",
  ].join("\n");
