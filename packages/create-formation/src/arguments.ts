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
