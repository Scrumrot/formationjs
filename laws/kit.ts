/**
 * What the laws are stated with: a way to describe "any value of this kind",
 * and a way to hold a claim against many of them.
 *
 * It is written here and is not a library. The generator's own tests are part
 * of what a reviewer of the generator reads, and a property-testing library
 * is one more thing whose provenance someone would have to vouch for. What is
 * given up for that is shrinking, a library's search for the smallest failing
 * case. What stands in for it is order: cases are made small first and grow,
 * so the first one that fails is among the smallest that would.
 *
 * Nothing here holds state. A generator is a function of a seed and a size,
 * and a part of a value is made from a seed derived from the whole's, so the
 * same seed is the same value on every machine and in every run. A law that
 * fails in CI fails the same way at a desk.
 */

/** Any value of a kind: made from a seed, and no larger than a size allows. */
export type Gen<T> = (seed: number, size: number) => T;

/**
 * One seed out of another and a number that says which part it is for. A
 * 32-bit mix (the finishing steps of MurmurHash3), which is enough to keep two
 * parts of one value from moving together.
 */
export const derive = (seed: number, part: number): number => {
  const mixed = Math.imul((seed ^ Math.imul(part + 1, 0x9e3779b1)) >>> 0, 0x85ebca6b);
  const again = Math.imul(mixed ^ (mixed >>> 13), 0xc2b2ae35);

  return (again ^ (again >>> 16)) >>> 0;
};

export const constant =
  <T>(value: T): Gen<T> =>
  () =>
    value;

/** A whole number from `least` to `most`, both included. */
export const between =
  (least: number, most: number): Gen<number> =>
  (seed) =>
    least + (derive(seed, 0) % (most - least + 1));

/** One of the values given. */
export const oneOf =
  <T>(values: readonly [T, ...T[]]): Gen<T> =>
  (seed) =>
    values[derive(seed, 1) % values.length] ?? values[0];

/** A value from one of the generators given. */
export const either =
  <T>(gens: readonly [Gen<T>, ...Gen<T>[]]): Gen<T> =>
  (seed, size) =>
    (gens[derive(seed, 2) % gens.length] ?? gens[0])(derive(seed, 3), size);

/** True about `outOf` times in a hundred. */
export const sometimes =
  (outOf: number): Gen<boolean> =>
  (seed) =>
    derive(seed, 4) % 100 < outOf;

export const mapped =
  <A, B>(gen: Gen<A>, change: (value: A) => B): Gen<B> =>
  (seed, size) =>
    change(gen(seed, size));

/** A value that decides which generator makes the next: one made, then another from it. */
// Not `then`: a module that exports a `then` is a promise to whatever loads it,
// and one that never settles.
export const andThen =
  <A, B>(gen: Gen<A>, next: (value: A) => Gen<B>): Gen<B> =>
  (seed, size) =>
    next(gen(derive(seed, 5), size))(derive(seed, 6), size);

/** A list of at most `most` values, and never more than the size allows. */
export const listOf =
  <T>(gen: Gen<T>, most: number, least = 0): Gen<readonly T[]> =>
  (seed, size) =>
    Array.from(
      { length: between(least, Math.max(least, Math.min(most, size)))(derive(seed, 7), size) },
      (_, at) => gen(derive(seed, 100 + at), size),
    );

/** An object with each key made by its own generator. */
export const shaped =
  <T extends Readonly<Record<string, unknown>>>(gens: {
    readonly [K in keyof T]: Gen<T[K]>;
  }): Gen<T> =>
  (seed, size) =>
    Object.fromEntries(
      Object.entries<Gen<unknown>>(gens).map(([key, gen], at) => [
        key,
        gen(derive(seed, 200 + at), size),
      ]),
    ) as T;

/** Some of the keys of an object, each kept about `outOf` times in a hundred. */
export const someOf =
  <T extends Readonly<Record<string, unknown>>>(gen: Gen<T>, outOf: number): Gen<Partial<T>> =>
  (seed, size) =>
    Object.fromEntries(
      Object.entries(gen(derive(seed, 8), size)).filter((_, at) =>
        sometimes(outOf)(derive(seed, 300 + at), size),
      ),
    ) as Partial<T>;

/** The same generator, asked for something smaller: for what is nested. */
export const smaller =
  <T>(gen: Gen<T>): Gen<T> =>
  (seed, size) =>
    gen(seed, Math.max(0, size - 2));

export type Case<T> = Readonly<{ seed: number; size: number; value: T }>;

/** How many cases a law is held against, unless it says otherwise. */
export const CASES = 60;

/**
 * The cases a law is held against, smallest first. The seeds are the numbers
 * from nought up: fixed, so a run can be compared with the one before it.
 */
export const casesOf = <T>(gen: Gen<T>, count = CASES): readonly Case<T>[] =>
  Array.from({ length: count }, (_, at) => {
    const size = 1 + Math.floor((at * 8) / count);

    return { seed: at, size, value: gen(derive(0x5eed, at), size) };
  });

const shown = (value: unknown): string => {
  const text = JSON.stringify(value, undefined, 2) ?? String(value);

  return text.length > 4000 ? `${text.slice(0, 4000)}\n… (cut short)` : text;
};

/**
 * Holds a law against every case, one after another, and stops at the first
 * it does not hold for, saying which case that was. The law says it does not
 * hold by throwing, which is what an `expect` does.
 */
export const holds = async <T>(
  gen: Gen<T>,
  law: (value: T) => void | Promise<void>,
  count = CASES,
): Promise<void> =>
  casesOf(gen, count).reduce<Promise<void>>(
    (before, { seed, size, value }) =>
      before.then(async () => {
        try {
          await law(value);
        } catch (cause) {
          throw new Error(
            `Does not hold for case ${seed} (size ${size}):\n${shown(value)}\n\n${
              cause instanceof Error ? cause.message : String(cause)
            }`,
            { cause },
          );
        }
      }),
    Promise.resolve(),
  );
