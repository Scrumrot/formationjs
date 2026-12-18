import { describe, expect, it } from "vitest";

import type { CheckReading } from "./dump-checks.js";
import { readCheck } from "./dump-checks.js";
import { statementsOf } from "./dump-tokens.js";

// Checks as pg_dump prints them, which is in Postgres's words and not in
// the words anybody wrote: each line here is what a dump made by Postgres 18
// holds for the check in the comment above it.

/** The check of `CHECK (...)`, read as pg_dump printed it. */
const read = (printed: string): CheckReading => {
  const [statement] = statementsOf(`ALTER TABLE t ADD CONSTRAINT c CHECK ${printed};`);
  const tokens = statement?.tokens ?? [];
  const open = tokens.findIndex((token) => token.text === "(");

  return readCheck({ tokens: tokens.slice(open + 1, -1), text: printed });
};

const rules = (printed: string): readonly unknown[] => read(printed).rules.map(({ rule }) => rule);

describe("reading a check", () => {
  it("reads a length, as char_length and as length, on text and on varchar", () => {
    // check (char_length(title) >= 1)
    expect(rules("((char_length(title) >= 1))")).toEqual([
      { kind: "length", column: "title", op: ">=", value: 1 },
    ]);
    // check (char_length(full_name) >= 2) on a varchar
    expect(rules("((char_length((full_name)::text) >= 2))")).toEqual([
      { kind: "length", column: "full_name", op: ">=", value: 2 },
    ]);
    expect(rules("((length(code) < 9))")).toEqual([
      { kind: "length", column: "code", op: "<", value: 9 },
    ]);
  });

  it("reads a bound, with the casts pg_dump puts on the number, either way round", () => {
    // check (credit >= 0) on a numeric
    expect(rules("((credit >= (0)::numeric))")).toEqual([
      { kind: "bound", column: "credit", op: ">=", value: 0 },
    ]);
    // check (weight > 0.5) on a real
    expect(rules("((weight > (0.5)::double precision))")).toEqual([
      { kind: "bound", column: "weight", op: ">", value: 0.5 },
    ]);
    // check (0 <= qty), and a negative bound
    expect(rules("((0 <= qty))")).toEqual([{ kind: "bound", column: "qty", op: ">=", value: 0 }]);
    expect(rules("((qty > '-5'::integer))")).toEqual([
      { kind: "bound", column: "qty", op: ">", value: -5 },
    ]);
  });

  it("reads a between, which pg_dump prints as two bounds joined by AND", () => {
    // check (ratio between 0 and 1)
    expect(
      rules("(((ratio >= (0)::double precision) AND (ratio <= (1)::double precision)))"),
    ).toEqual([
      { kind: "bound", column: "ratio", op: ">=", value: 0 },
      { kind: "bound", column: "ratio", op: "<=", value: 1 },
    ]);
  });

  it("reads an IN list, which pg_dump prints as = ANY (ARRAY[...])", () => {
    // check (priority in ('low', 'normal', 'high'))
    expect(rules("((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text])))")).toEqual([
      { kind: "one-of", column: "priority", values: ["low", "normal", "high"] },
    ]);
    // the same on a varchar column
    expect(
      rules(
        "(((size)::text = ANY ((ARRAY['s'::character varying, 'm'::character varying])::text[])))",
      ),
    ).toEqual([{ kind: "one-of", column: "size", values: ["s", "m"] }]);
    // numbers, one of them past what an integer holds
    expect(rules("((frequency = ANY (ARRAY[(868000000)::bigint, '2400000000'::bigint])))")).toEqual(
      [{ kind: "one-of", column: "frequency", values: [868000000, "2400000000"] }],
    );
  });

  it("reads a pattern", () => {
    // check (code ~ '^[A-Z]+$') on a varchar
    expect(rules("(((code)::text ~ '^[A-Z]+$'::text))")).toEqual([
      { kind: "pattern", column: "code", pattern: "^[A-Z]+$" },
    ]);
  });

  it("leaves out what it does not recognise, and says what it is about", () => {
    // check (odd % 2 = 1), check (ends_at > starts_at), and an OR
    expect(read("(((odd % 2) = 1))")).toEqual({
      rules: [],
      unread: [{ text: "(odd % 2) = 1", names: ["odd"] }],
    });
    expect(read("((ends_at > starts_at))").unread).toEqual([
      { text: "ends_at > starts_at", names: ["ends_at", "starts_at"] },
    ]);
    expect(read("(((a > 0) OR (b > 0)))").rules).toEqual([]);
    // A case-insensitive match is not a pattern a schema can state.
    expect(read("((code ~* 'x'::text))").rules).toEqual([]);
  });

  it("keeps the conditions of an AND it recognises and leaves out the others", () => {
    const reading = read("(((qty > 0) AND ((qty % 2) = 0)))");

    expect(reading.rules.map(({ rule }) => rule)).toEqual([
      { kind: "bound", column: "qty", op: ">", value: 0 },
    ]);
    expect(reading.unread.map(({ text }) => text)).toEqual(["(qty % 2) = 0"]);
  });

  it("takes a cast off only where it is a cast of the whole side, to a type and nothing after", () => {
    // A sum of two columns, the first of them cast: not a rule about the first.
    expect(read("((((amount)::numeric + credit) >= (0)::numeric))")).toEqual({
      rules: [],
      unread: [
        { text: "((amount)::numeric + credit) >= (0)::numeric", names: ["amount", "credit"] },
      ],
    });
    // Written by hand: what follows the cast is the rest of the condition.
    expect(read("(price >= 10::numeric OR is_free)").rules).toEqual([]);
    expect(read("(qty >= 0::numeric + bonus)").rules).toEqual([]);
    expect(read("(qty + bonus::numeric >= 0)").rules).toEqual([]);
    expect(read("(code::text || suffix ~ '^[A-Z]+$')").rules).toEqual([]);
    // The casts that are of the whole side are still taken off, one after another too.
    expect(rules("(((qty)::numeric >= 0.5))")).toEqual([
      { kind: "bound", column: "qty", op: ">=", value: 0.5 },
    ]);
    expect(rules("(qty >= '5'::integer::numeric)")).toEqual([
      { kind: "bound", column: "qty", op: ">=", value: 5 },
    ]);
    expect(rules("(starts <= '10'::numeric(4,1))")).toEqual([
      { kind: "bound", column: "starts", op: "<=", value: 10 },
    ]);
    expect(rules("(stamp_tz = ANY (ARRAY['a'::character varying(3), 'b'::public.kind]))")).toEqual([
      { kind: "one-of", column: "stamp_tz", values: ["a", "b"] },
    ]);
  });

  it("does not read a column cast to a type that changes its value as the column", () => {
    // 9.5 passes this check, and would not pass a minimum of 10.
    expect(read("(((price)::integer >= 10))").rules).toEqual([]);
    // Cut to three characters before it is counted or matched.
    expect(read("((char_length((name)::character varying(3)) >= 2))").rules).toEqual([]);
    expect(read("(((code)::character(1) ~ '^[A-Z]$'::text))").rules).toEqual([]);
  });

  it("reads no part of a check as a rule where an OR stands beside its ANDs", () => {
    // AND binds tighter: the bound on qty is half of one alternative.
    const reading = read("(qty >= 0 AND status = 'open' OR status = 'cancelled')");

    expect(reading.rules).toEqual([]);
    expect(reading.unread.map(({ text }) => text)).toEqual([
      "qty >= 0 AND status = 'open' OR status = 'cancelled'",
    ]);
    expect(read("(status = 'cancelled' OR qty >= 0 AND qty <= 9)").rules).toEqual([]);
    expect(read("(qty >= 0 AND kind = ANY (ARRAY['a'::text]) OR flag)").rules).toEqual([]);
    // A CASE's conditions decide, and do not have to hold.
    expect(
      read("(CASE WHEN kind = 'x' THEN true ELSE flag AND qty >= 0 AND other END)").rules,
    ).toEqual([]);
    // An OR inside one part leaves the other parts the rules they are.
    expect(rules("(((qty >= 0) AND ((a > 0) OR (b > 0))))")).toEqual([
      { kind: "bound", column: "qty", op: ">=", value: 0 },
    ]);
  });

  it("reads a list only where it is the whole of its side", () => {
    expect(read("(kind = ANY (ARRAY['a'::text, 'b'::text]) IS NOT FALSE)").rules).toEqual([]);
  });

  it("reads a check nested deeper than it unwraps as one it does not recognise, and does not fail", () => {
    const deep = `(${"(".repeat(5000)}qty > 0${")".repeat(5000)})`;

    expect(read(deep).rules).toEqual([]);
    expect(read(deep).unread).toHaveLength(1);
  });
});
