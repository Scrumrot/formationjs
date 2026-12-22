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

  it("closes a comment whose last word is an operator that ends in a star", () => {
    // `~*` and `!~*` are operators in SQL and nothing at all in a comment:
    // read as operators there, their `*` is lost to the `*/` after it, the
    // comment never closes, and every table after it is lost with it.
    const statements = statementsOf(
      [
        "/* regex match ~*/",
        "CREATE TABLE a (x int);",
        "/* and not !~*/ CREATE TABLE b (y int);",
        "/* outer /* inner ~*/ still outer ~*/ CREATE TABLE c (z int);",
        "CREATE TABLE d (w text CHECK (w ~* 'x' /* matched with ~*/));",
      ].join("\n"),
    );

    expect(statements.map((statement) => statement.end)).toEqual([
      "semicolon",
      "semicolon",
      "semicolon",
      "semicolon",
    ]);
    expect(statements.map((statement) => texts(statement)[2])).toEqual([
      "word:a",
      "word:b",
      "word:c",
      "word:d",
    ]);
    // Outside a comment the operator is still one token.
    expect(texts(statements[3])).toContain("symbol:~*");
    expect(texts(statements[3])).not.toContain("word:matched");
  });

  it("opens a comment straight after a star, and closes one only at a mark of its own", () => {
    // `2*/* ... */3`: a `*`, then a comment. Read as `*/` and `*`, the
    // comment's words are the statement's, and its `)` closes the table.
    const [times, after] = statementsOf(
      "CREATE TABLE t (a int DEFAULT 2*/* ) twice */3, b int); CREATE TABLE u (c int);",
    );

    expect(texts(times).slice(3)).toEqual([
      "symbol:(",
      "word:a",
      "word:int",
      "word:DEFAULT",
      "number:2",
      "symbol:*",
      "number:3",
      "symbol:,",
      "word:b",
      "word:int",
      "symbol:)",
    ]);
    expect(texts(after)[2]).toBe("word:u");
    // The `*` of an opening is not also the `*` of a closing: `/*/` is a
    // comment still open, after a star as anywhere else.
    expect(statementsOf("CREATE TABLE t (a int DEFAULT 2*/*/ 3);").map((each) => each.end)).toEqual(
      ["unterminated"],
    );
    expect(statementsOf("/*/ CREATE TABLE t (a int);").map((each) => each.end)).toEqual([
      "unterminated",
    ]);
  });

  it("opens a comment inside a comment where its `/` and `*` came in two atoms", () => {
    // `1*/*/* */`: a `*`, a comment, and one inside that. The `/` of the
    // inner opening was left over from the outer one's atom: read alone, it
    // opened nothing, the inner `*/` closed the outer comment, and a table
    // written inside the comment was read as one.
    const statements = statementsOf(
      "SELECT 1*/*/* */; CREATE TABLE public.ghost (id integer PRIMARY KEY); */ 2; CREATE TABLE b (y int);",
    );

    expect(statements.map((statement) => texts(statement).slice(0, 3))).toEqual([
      ["word:SELECT"],
      ["word:CREATE", "word:TABLE", "word:b"],
    ]);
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

  it("reads an escape string's octal, hex and Unicode escapes as Postgres does", () => {
    const [read] = statementsOf(
      "COMMENT ON TABLE a IS E'\\x09|^\\x41+$|\\101\\1014|\\u00e9\\U0001F600|\\x|\\xg|\\501|\\q';",
    );

    // `\501` is kept to a byte as Postgres keeps it, which is `A`; `\x`
    // with no digit after it is an `x`, as any other letter is itself.
    expect(texts(read)).toContain("string:\t|^A+$|AA4|é😀|x|xg|A|q");
  });

  it("reads an escape string whose escape is no character as unread, written as it is", () => {
    // A byte past ASCII is part of a character only with the bytes around it,
    // and Postgres refuses a NUL and a half of a surrogate pair: none is a
    // character this can say, and none is guessed at.
    const statements = statementsOf(
      [
        "COMMENT ON TABLE a IS E'caf\\xe9';",
        "COMMENT ON TABLE b IS E'\\0';",
        "COMMENT ON TABLE c IS E'\\uD83D\\uDE00';",
        "COMMENT ON TABLE d IS E'\\u12';",
      ].join("\n"),
    );

    expect(statements.map((statement) => texts(statement).at(-1))).toEqual([
      "unread:E'caf\\xe9'",
      "unread:E'\\0'",
      "unread:E'\\uD83D\\uDE00'",
      "unread:E'\\u12'",
    ]);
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
