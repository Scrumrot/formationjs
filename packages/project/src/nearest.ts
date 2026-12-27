/** How many letters have to be put in, taken out or changed to make one word the other. */
const lettersApart = (one: string, other: string): number =>
  [...one]
    .reduce<readonly number[]>(
      (above, letter, row) =>
        [...other].reduce<readonly number[]>(
          (line, against, column) => [
            ...line,
            Math.min(
              (above[column + 1] ?? 0) + 1,
              (line[column] ?? 0) + 1,
              (above[column] ?? 0) + (letter === against ? 0 : 1),
            ),
          ],
          [row + 1],
        ),
      Array.from({ length: other.length + 1 }, (_, column) => column),
    )
    .at(-1) ?? 0;

/** How far a name may be from a known one and still be taken for it, misspelt. */
const MISSPELT = 2;

/**
 * The known name another was likely meant to be, if one is close: how a
 * message about a name nobody knows can say "did you mean". Letter case is
 * not counted as a difference. A name with nothing left of the known one is
 * no misspelling of it, which for two letters is what two changes come to.
 */
export const nearestName = (name: string, known: readonly string[]): string | undefined =>
  known
    .map((candidate) => ({
      candidate,
      apart: lettersApart(name.toLowerCase(), candidate.toLowerCase()),
    }))
    .filter(
      ({ candidate, apart }) =>
        apart <= MISSPELT && apart < Math.min(name.length, candidate.length),
    )
    .sort((one, other) => one.apart - other.apart)[0]?.candidate;
