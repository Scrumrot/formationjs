import type { CheckRead } from "./dump-read.js";
import { castOf, numberIn, peeled, sqlText, uncast } from "./dump-read.js";
import type { Token } from "./dump-tokens.js";

/**
 * What a `CHECK` says, in the terms a JSON Schema has: a length, a bound, a
 * list of values, a pattern. Read as pg_dump prints a check, which is not as
 * anybody wrote it. Postgres keeps a check as a parsed expression and prints
 * it back in its own words, so `check (priority in ('low', 'high'))` comes
 * out of a dump as `CHECK ((priority = ANY (ARRAY['low'::text,
 * 'high'::text])))`, a `between` as two comparisons joined by `AND`, and a
 * number compared with a `numeric` column as `(0)::numeric`.
 *
 * A check is a list of conditions joined by `AND`, each of which has to
 * hold, so each is read alone: one this recognises is a rule, and one it
 * does not is left out and said. Leaving a condition out of what is checked
 * accepts more than the table did and never less, so what is written is
 * never stricter than the database. A condition joined by `OR`, or one about
 * two columns, is read as one this does not recognise, whole.
 *
 * A rule is one column on one side and one literal on the other, each the
 * whole of its side. Anything more on a side (a sum, a second column, an
 * `OR` after the number) makes the condition one about something else, and
 * reading the part that is recognised out of it would write a rule the
 * table does not have.
 */

export type Comparison = ">=" | ">" | "<=" | "<" | "=";

/** One condition of a check, as a rule on one column. */
export type Rule =
  /** `char_length(title) >= 1`. */
  | Readonly<{ kind: "length"; column: string; op: Comparison; value: number }>
  /** `qty >= 0`. */
  | Readonly<{ kind: "bound"; column: string; op: Comparison; value: number }>
  /** `priority = ANY (ARRAY[...])`, which is what `IN (...)` is printed as. */
  | Readonly<{ kind: "one-of"; column: string; values: readonly (string | number)[] }>
  /** `code ~ '^[A-Z]+$'`. */
  | Readonly<{ kind: "pattern"; column: string; pattern: string }>;

export type CheckReading = Readonly<{
  /** Each rule with the condition it was read from, as written, for a message about it. */
  rules: readonly Readonly<{ rule: Rule; text: string }>[];
  /**
   * The conditions not recognised, each as written and with every name in
   * it: whoever says that it was left out only says so where the column is
   * one that was written.
   */
  unread: readonly Readonly<{ text: string; names: readonly string[] }>[];
}>;

const COMPARISONS: readonly Comparison[] = [">=", ">", "<=", "<", "="];

/** The operator with its sides swapped: `0 <= qty` is `qty >= 0`. */
const FLIPPED: Readonly<Record<Comparison, Comparison>> = {
  ">=": "<=",
  ">": "<",
  "<=": ">=",
  "<": ">",
  "=": "=",
};

/** The functions that count a text's characters. `length` counts the same for text. */
const LENGTHS = new Set(["char_length", "character_length", "length"]);

const isSymbol = (token: Token | undefined, text: string): boolean =>
  token?.kind === "symbol" && token.text === text;

/** A keyword as written, folded to lower case; nothing for a quoted name, which is never a keyword. */
const wordOf = (token: Token | undefined): string =>
  token?.kind === "word" ? token.text.toLowerCase() : "";

const isWord = (token: Token | undefined, word: string): boolean => wordOf(token) === word;

const nameOf = (token: Token | undefined): string | undefined =>
  token?.kind === "word"
    ? token.text.toLowerCase()
    : token?.kind === "quoted"
      ? token.text
      : undefined;

/**
 * A value with its parentheses and its cast taken off, as pg_dump wraps
 * them: `((code)::text)`. Only a cast of the whole value is taken off
 * (`uncast`): `(amount)::numeric + credit` stays the sum it is.
 */
const bare = (tokens: readonly Token[]): readonly Token[] => peeled(uncast(peeled(tokens)));

/**
 * The types a column may be cast to and still be compared as itself: the
 * ones pg_dump writes on a column where the check was written without a
 * cast (`(code)::text` for a varchar, `(qty)::numeric` for an integer held
 * to a fraction). A cast to anything else changes the value before it is
 * compared (`(price)::integer >= 10` lets 9.5 through, and a type with a
 * length cuts it), so the condition is not a rule about the column.
 */
const SAME_VALUE = new Set(["text", "character varying", "varchar", "numeric", "double precision"]);

/** The column a side names, alone: `qty`, `(code)::text`. */
const columnIn = (tokens: readonly Token[]): string | undefined => {
  const inner = peeled(tokens);
  const cast = castOf(inner);
  const value = peeled(cast?.value ?? inner);
  const kept = (cast?.types ?? []).every(
    (type) => SAME_VALUE.has(type.name) && type.modifiers.length === 0 && !type.array,
  );

  return value.length === 1 && kept ? nameOf(value[0]) : undefined;
};

/** The column whose characters a side counts: `char_length(title)`, `char_length((name)::text)`. */
const lengthOf = (tokens: readonly Token[]): string | undefined => {
  const value = bare(tokens);
  const call = value[0];
  const last = value[value.length - 1];

  return call?.kind === "word" &&
    LENGTHS.has(call.text.toLowerCase()) &&
    isSymbol(value[1], "(") &&
    isSymbol(last, ")") &&
    last?.depth === value[1]?.depth
    ? columnIn(value.slice(2, -1))
    : undefined;
};

const stringIn = (tokens: readonly Token[]): string | undefined => {
  const value = bare(tokens);

  return value.length === 1 && value[0]?.kind === "string" ? value[0].text : undefined;
};

/**
 * The values of `ANY (ARRAY[...])`, as pg_dump prints an `IN` list:
 * `ARRAY['a'::text, 'b'::text]`, or for a `varchar` column
 * `(ARRAY['a'::character varying, ...])::text[]`.
 */
const listIn = (tokens: readonly Token[]): readonly (string | number)[] | undefined => {
  const after = tokens.slice(1);
  const unwrapped = isWord(tokens[0], "any") ? peeled(after) : after;
  // The parenthesis `ANY` opens has to be the one that ends the side, which
  // is what taking it off shows: where the side goes on past the list
  // (`= ANY (...) + 1`), nothing is round the whole of it and it is no list.
  const argument = unwrapped.length < after.length ? unwrapped : [];
  // Bare only where the list is wrapped and cast as a whole: each value in
  // it has a cast of its own, and taking the first of those for the list's
  // would cut the list at its first value.
  const within = isWord(argument[0], "array") ? argument : bare(argument);
  const close = within[within.length - 1];

  if (!isWord(within[0], "array") || !isSymbol(within[1], "[") || !isSymbol(close, "]")) {
    return undefined;
  }

  const depth = within[1]?.depth ?? 0;
  const values = within
    .slice(2, -1)
    .reduce<Token[][]>(
      (groups, token) => {
        if (isSymbol(token, ",") && token.depth === depth) {
          groups.push([]);
        } else {
          groups[groups.length - 1]?.push(token);
        }

        return groups;
      },
      [[]],
    )
    .map((group) => stringIn(group) ?? numberIn(group));

  return values.every((value) => value !== undefined) ? values : undefined;
};

/** One condition, read as a rule, or `undefined` where it is not one this recognises. */
const ruleOf = (tokens: readonly Token[]): Rule | undefined => {
  const condition = peeled(tokens);
  const depth = condition[0]?.depth ?? 0;
  const at = condition.findIndex(
    (token) =>
      token.depth === depth &&
      token.kind === "symbol" &&
      (COMPARISONS.some((op) => op === token.text) || token.text === "~"),
  );
  const operator = condition[at]?.text;
  const left = condition.slice(0, at);
  const right = condition.slice(at + 1);

  if (at <= 0 || operator === undefined) return undefined;
  if (operator === "~") {
    const column = columnIn(left);
    const pattern = stringIn(right);

    return column === undefined || pattern === undefined
      ? undefined
      : { kind: "pattern", column, pattern };
  }

  const op = COMPARISONS.find((each) => each === operator);

  if (op === undefined) return undefined;
  if (op === "=" && isWord(right[0], "any")) {
    const column = columnIn(left);
    const values = listIn(right);

    return column === undefined || values === undefined
      ? undefined
      : { kind: "one-of", column, values };
  }

  // The column on the left, as a rule is read; pg_dump keeps the side it
  // was written on, and `0 <= qty` is the same rule as `qty >= 0`.
  const sides =
    numberIn(right) !== undefined
      ? { name: left, op, value: numberIn(right) }
      : { name: right, op: FLIPPED[op], value: numberIn(left) };
  const value = sides.value;

  if (value === undefined) return undefined;

  const counted = lengthOf(sides.name);
  const column = columnIn(sides.name);

  return counted !== undefined
    ? { kind: "length", column: counted, op: sides.op, value }
    : column !== undefined
      ? { kind: "bound", column, op: sides.op, value }
      : undefined;
};

/**
 * A condition split where `AND` joins it at its own depth: each part has to
 * hold.
 */
const conditionsOf = (tokens: readonly Token[]): readonly (readonly Token[])[] => {
  const condition = peeled(tokens);
  const depth = condition[0]?.depth ?? 0;

  return condition.reduce<Token[][]>(
    (parts, token) => {
      if (isWord(token, "and") && token.depth === depth) {
        parts.push([]);
      } else {
        parts[parts.length - 1]?.push(token);
      }

      return parts;
    },
    [[]],
  );
};

/** The names a condition mentions: what it is about, for whoever decides whether to say it was left out. */
const namesIn = (tokens: readonly Token[]): readonly string[] =>
  tokens.flatMap((token, at) => {
    const name = nameOf(token);

    // A call's name is not a column's, nor is a type's after `::`.
    return name === undefined || isSymbol(tokens[at + 1], "(") || isSymbol(tokens[at - 1], "::")
      ? []
      : [name];
  });

/**
 * The words that, standing beside an `AND`, make it something other than a
 * join of two conditions that each have to hold. `OR` binds looser than
 * `AND`, so in `qty >= 0 AND status = 'open' OR status = 'cancelled'` the
 * bound on `qty` is half of one alternative and holds for no row by itself.
 * A `CASE` has conditions of its own between its words, which decide and do
 * not have to hold.
 */
const NOT_JOINED = new Set(["or", "case"]);

/**
 * Whether a check is one condition whatever `AND` it holds, and so one this
 * does not recognise, whole: none of its parts is a rule by itself.
 *
 * A word of `NOT_JOINED` where the `AND`s that would split it are, which is
 * the check's own depth: deeper, it is inside a part, and that part is
 * unrecognised alone. Or a `BETWEEN` that pg_dump left as it was written,
 * which has an `AND` of its own that joins no conditions.
 */
const isWhole = (tokens: readonly Token[]): boolean => {
  const condition = peeled(tokens);
  const depth = condition[0]?.depth ?? 0;

  return (
    tokens.some((token) => isWord(token, "between")) ||
    condition.some((token) => token.depth === depth && NOT_JOINED.has(wordOf(token)))
  );
};

export const readCheck = (check: CheckRead): CheckReading => {
  const whole = isWhole(check.tokens);
  const parts = whole ? [check.tokens] : conditionsOf(check.tokens);
  // A whole check is not asked whether it is a rule: it is known not to be
  // one, and asking would be trusting that nothing in it happens to read as
  // a column, an operator and a number.
  const read = parts.map((part) => ({
    part,
    rule: whole || part.length === 0 ? undefined : ruleOf(part),
  }));

  return {
    rules: read.flatMap(({ part, rule }) =>
      rule === undefined ? [] : [{ rule, text: sqlText(peeled(part)) }],
    ),
    unread: read
      .filter(({ rule }) => rule === undefined)
      .map(({ part }) => ({ text: sqlText(peeled(part)), names: namesIn(part) })),
  };
};
