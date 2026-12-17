import { describe, expect, it } from "vitest";

import type { Statement } from "./dump-tokens.js";
import { KEPT, statementsOf } from "./dump-tokens.js";

// The reader of a dump's statements. A dump is somebody else's file, so
// most of what is here is what it does with one that is wrong on purpose:
// it reads to the end, in time that grows with the file and not faster,
// and says where a statement could not be ended.

const texts = (statement: Statement | undefined): readonly string[] =>
  (statement?.tokens ?? []).map((token) => `${token.kind}:${token.text}`);

describe("reading statements", () => {
  it("splits on a semicolon outside strings, names, comments, bodies and parentheses", () => {
    const statements = statementsOf(
      [
        "CREATE TABLE a (x text DEFAULT ';');",
        "COMMENT ON TABLE a IS 'it''s; fine';",
        'CREATE TABLE "b;c" (y int); -- a comment; with a semicolon',
        "/* a comment; /* nested; */ still in it; */ CREATE TABLE d (z int);",
        "CREATE FUNCTION f() RETURNS int AS $body$ select 1; $body$ LANGUAGE sql;",
        "CREATE TABLE e (w int CHECK (w > 0; ));",
      ].join("\n"),
    );

    expect(statements.map((statement) => statement.end)).toEqual([
      "semicolon",
      "semicolon",
      "semicolon",
      "semicolon",
      "semicolon",
      "semicolon",
    ]);
    expect(texts(statements[0])).toContain("string:;");
    expect(texts(statements[1])).toContain("string:it's; fine");
    expect(texts(statements[2])).toContain("quoted:b;c");
    expect(texts(statements[3])[0]).toBe("word:CREATE");
    expect(texts(statements[4])).toContain("dollar: select 1; ");
    // A semicolon inside parentheses is not the end of anything, as psql reads it.
    expect(texts(statements[5])).toContain("symbol:;");
  });

  it("passes over psql's backslash lines, which pg_dump 17.6 and later writes", () => {
    const statements = statementsOf(
      "\\restrict AbC123\nCREATE TABLE a (x int);\n\\unrestrict AbC123\n",
    );

    expect(statements).toHaveLength(1);
    expect(texts(statements[0])[0]).toBe("word:CREATE");
  });

  it("reads an escape string's backslashes, and a plain string's as themselves", () => {
    const [escaped, plain] = statementsOf(
      "COMMENT ON TABLE a IS E'one\\'s\\nline';\nCOMMENT ON TABLE b IS 'C:\\';",
    );

    expect(texts(escaped)).toContain("string:one's\nline");
    // The `E` is the string's, not a word before it.
    expect(texts(escaped)).not.toContain("word:E");
    expect(texts(plain)).toContain("string:C:\\");
  });

  it("closes a dollar body at its own tag and at no other", () => {
    const [statement, after] = statementsOf(
      "CREATE FUNCTION f() AS $a$ $b$ ; $$ $a$ LANGUAGE sql; CREATE TABLE t (x int);",
    );

    expect(texts(statement)).toContain("dollar: $b$ ; $$ ");
    expect(texts(after)[2]).toBe("word:t");
  });

  it("gives every token the depth of the parentheses around it", () => {
    const [statement] = statementsOf("CREATE TABLE t (x numeric(10, 2));");
    const depths = (statement?.tokens ?? []).map((token) => `${token.text}@${token.depth}`);

    expect(depths).toEqual([
      "CREATE@0",
      "TABLE@0",
      "t@0",
      "(@0",
      "x@1",
      "numeric@1",
      "(@1",
      "10@2",
      ",@2",
      "2@2",
      ")@1",
      ")@0",
    ]);
  });

  it("keeps only the first token of a statement nothing reads", () => {
    const [view, table] = statementsOf(
      "CREATE VIEW v AS SELECT 1; GRANT ALL ON t TO u; CREATE TABLE t (x int);",
    );

    // A view is created, so it is kept: CREATE is a statement that is read.
    expect(view?.tokens.length).toBeGreaterThan(1);
    expect(table?.tokens).toHaveLength(1);
    expect(texts(table)).toEqual(["word:GRANT"]);
  });
});

describe("a dump that is wrong on purpose", () => {
  it("says a statement was not ended where the file ends inside a string", () => {
    const statements = statementsOf(
      "CREATE TABLE a (x int);\nCREATE TABLE b (y text DEFAULT 'never",
    );

    expect(statements.map((statement) => statement.end)).toEqual(["semicolon", "unterminated"]);
  });

  it("says so for a quoted name, a comment and a dollar body that never close", () => {
    expect(statementsOf('CREATE TABLE "a (x int);').map((each) => each.end)).toEqual([
      "unterminated",
    ]);
    expect(statementsOf("CREATE TABLE a (x int); /* /* */ never").map((each) => each.end)).toEqual([
      "semicolon",
      "unterminated",
    ]);
    expect(statementsOf("CREATE FUNCTION f() AS $x$ body").map((each) => each.end)).toEqual([
      "unterminated",
    ]);
  });

  it("reads a million parentheses deep without recursing into them", () => {
    const deep = `CREATE TABLE t (x int CHECK (${"(".repeat(1_000_000)}x${")".repeat(1_000_000)}));`;
    const statements = statementsOf(deep);

    expect(statements).toHaveLength(1);
    // Far longer than any table: kept to a bound, and marked as cut.
    expect(statements[0]?.cut).toBe(true);
    expect(statements[0]?.tokens).toHaveLength(KEPT);
  });

  it("reads a megabyte of one token, and a megabyte of quotes, in time that grows with them", () => {
    const word = "a".repeat(1_048_576);
    const started = Date.now();
    const [one] = statementsOf(`CREATE TABLE ${word} (x int);`);
    const quotes = statementsOf(`COMMENT ON TABLE t IS '${"''".repeat(524_288)}';`);

    expect(one?.tokens[2]?.text).toHaveLength(1_048_576);
    expect(quotes[0]?.tokens.at(-1)?.text).toHaveLength(524_288);
    // Not a benchmark: a reader that went back over what it had read would
    // take minutes here, not seconds.
    expect(Date.now() - started).toBeLessThan(20_000);
  });

  it("keeps control characters and terminal escapes in a name as they are, for whoever shows it to say", () => {
    const [statement] = statementsOf(`CREATE TABLE "a\u001b[2Jb\u202e" (x int);`);

    expect(texts(statement)).toContain("quoted:a\u001b[2Jb\u202e");
  });

  it("reads an empty file, and a file of nothing but comments, as no statement", () => {
    expect(statementsOf("")).toEqual([]);
    expect(statementsOf("-- nothing\n/* at all */\n")).toEqual([]);
  });

  it("says where the file ends inside a comment that swallowed the rest of it", () => {
    expect(statementsOf("/* oops\nCREATE TABLE a (x int);")).toEqual([
      { tokens: [], end: "unterminated", cut: false },
    ]);
  });
});
