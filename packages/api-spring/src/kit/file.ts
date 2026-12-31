/**
 * One class of the kit: the package every generated resource leans on.
 *
 * Its text is the file, laid out as it is written, with two gaps: the kit's
 * own package (`%KIT%`) and, in one file, the patterns the validator tests its
 * formats with (`%EMAIL%` and the like, see `emitKit`). Nothing here is worked
 * out from a schema, which is why a project has one of each however many
 * resources it has.
 */
export type KitFile = Readonly<{
  /** The class, which is the file's name. */
  name: string;
  /** Whether it is a test, and goes under `src/test/java`. */
  test?: true;
  source: string;
}>;

/** Text as it is typed, so that a Java backslash is one backslash here. */
export const java = String.raw;
