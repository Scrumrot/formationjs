/**
 * A flag that takes a comma-separated list: how its value is read, and how
 * anything else tells that a flag is one.
 *
 * A list flag is one whose value commander reads with `list`. `describe` goes
 * by that, and went by something else before: a default of `[]`, given to
 * commander so that a flag left out read as an empty list. Commander prints a
 * default in the help, so six flags ended `(default: [])`. Under
 * `--operations` that read as "no operations", where a resource left alone has
 * all five, and under `--tests` as a flag in use. The empty list is supplied
 * by `listed` now, where the flag is read, and the help says nothing of it.
 */

/**
 * A flag's text as the entries it lists: split at commas, trimmed, the empty ones
 * dropped. After those of the same flag given before it, which commander hands over: a
 * flag given twice kept its last value and dropped the first with nothing said, and
 * `--resources thread.json --resources message.json` made a project with no thread in it.
 */
export const list = (value: string, before: readonly string[] = []): readonly string[] => [
  ...before,
  ...value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0),
];

/** What a list flag was given, and an empty list where it was not given at all. */
export const listed = (value: unknown): readonly string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];

/** Whether a flag takes a list: whether its value is read with `list`. */
export const takesList = (option: Readonly<{ parseArg?: unknown }>): boolean =>
  option.parseArg === list;
