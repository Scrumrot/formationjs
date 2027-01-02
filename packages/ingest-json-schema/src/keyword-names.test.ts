import type { Diagnostic, Outcome } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { fromJsonSchema } from "./from-json-schema.js";

// Built from its number and never written: a character nobody can see is
// one nobody can check in this file either.
const HIDDEN = String.fromCodePoint(0x200b);
const OVERRIDE = String.fromCodePoint(0x202e);
const NO_BREAK = String.fromCodePoint(0xa0);
const NON_JOINER = String.fromCodePoint(0x200c);
const JOINER = String.fromCodePoint(0x200d);

const at = (...points: readonly number[]): string => String.fromCodePoint(...points);

const object = (properties: Record<string, unknown>, rest: Record<string, unknown> = {}) => ({
  title: "Thing",
  type: "object",
  properties,
  ...rest,
});

const errorsOf = (outcome: Outcome<unknown>): readonly Diagnostic[] =>
  outcome.diagnostics.filter((entry) => entry.severity === "error");

/**
 * Asks that a document is refused in the words given, and for nothing else.
 *
 * Each refusal as its code, whose name it is about and what is wrong with
 * it: as much of each as the test wrote. The rest of the sentence is pinned
 * once, in the first test.
 */
const refusedAs = (document: unknown, expected: readonly string[]): void =>
  expect(
    errorsOf(fromJsonSchema(document)).map((entry, at) =>
      `${entry.code}: ${entry.message}`.slice(0, expected[at]?.length),
    ),
  ).toEqual(expected);

describe("the names a document is written in", () => {
  it("an entry of required that hides a character is refused, and not read as naming nothing", () => {
    // What it was read as before: no property is called that, so nothing
    // was required, and the field came out optional and nullable.
    const read = fromJsonSchema(
      object({ email: { type: "string" } }, { required: [`email${HIDDEN}`] }),
    );

    expect(read.kind).toBe("failed");
    expect(errorsOf(read).map((entry) => entry.message)).toEqual([
      `The name "email<U+200B>" in "required" of the schema holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 6. A name is typed by people and compared exactly, so nothing was written. Write it without that character. Where the character was not meant: text like this has often been pasted, or marked by the tool that wrote it, and typing the name by hand leaves it out.`,
    ]);
  });

  it("an entry of required that is a property's own name is the property's to be told of, once", () => {
    // The property is refused, by the message that says what to do about
    // it. Said again of the entry, every such property was two refusals,
    // and for a schema that came from Zod the second was about a list
    // nobody wrote.
    const read = fromJsonSchema(
      object(
        { [`email${HIDDEN}`]: { type: "string" }, name: { type: "string" } },
        { required: [`email${HIDDEN}`, "name"] },
      ),
    );

    expect(errorsOf(read).map((entry) => entry.message.split(" holds ")[0])).toEqual([
      'The property name "email<U+200B>"',
    ]);
  });

  it("so is one in what a nested object, or a list's items, require", () => {
    refusedAs(
      object({
        address: {
          type: "object",
          properties: { street: { type: "string" } },
          required: [`street${HIDDEN}`],
        },
        lines: {
          type: "array",
          items: { type: "object", properties: {}, required: [`sku${HIDDEN}`] },
        },
      }),
      [
        'schema/hidden-character: The name "street<U+200B>" in "required" of "address" holds a character',
        'schema/hidden-character: The name "sku<U+200B>" in "required" of "lines" holds a character',
      ],
    );
  });

  it("a keyword that hides a character is refused, and not passed over as one nobody knows", () => {
    // `maxLength` with a zero-width space in it is no keyword, so the limit
    // it was written to set was not set, and nothing said so.
    refusedAs(
      object(
        { code: { type: "string", [`max${HIDDEN}Length`]: 5 } },
        { [`additional${OVERRIDE}Properties`]: false },
      ),
      [
        'schema/hidden-character: The keyword "additional<U+202E>Properties" of the schema holds a character',
        'schema/hidden-character: The keyword "max<U+200B>Length" of "code" holds a character',
      ],
    );
  });

  it("only a key that would be a keyword without the character: any other is the document's own", () => {
    // What was refused once, and with it the whole schema: an extension
    // keyword in French with a no-break space, one in Persian and one in
    // Hindi with the joiners those are spelled with, and a key nobody
    // defines. None is read, so none can be quietly dropped.
    const kept = fromJsonSchema(
      object(
        {
          code: {
            type: "string",
            [`x-libell${at(0xe9)}${NO_BREAK}court`]: "Code",
            [`x-${at(0x645, 0x6cc)}${NON_JOINER}${at(0x62e, 0x648, 0x627, 0x647, 0x645)}`]: true,
            [`x-${at(0x915, 0x94d)}${JOINER}${at(0x937)}`]: true,
            [`note${HIDDEN}s`]: "nobody's keyword",
          },
        },
        { [`x-owner${NO_BREAK}team`]: "billing" },
      ),
    );

    expect(kept.diagnostics).toEqual([]);
    expect(kept.kind).toBe("ok");

    // And what is still refused: a keyword of JSON Schema this generator
    // does not read, one of OpenAPI's, and the ones that are its own.
    refusedAs(
      object({
        tags: { type: "array", [`unique${HIDDEN}Items`]: true, [`write${HIDDEN}Only`]: true },
        status: { enum: ["a", "b"], [`x-enum${HIDDEN}Names`]: ["A", "B"] },
        on: { type: "string", format: "date", [`x-formation-${HIDDEN}date`]: "object" },
      }),
      [
        'schema/hidden-character: The keyword "unique<U+200B>Items" of "tags" holds a character',
        'schema/hidden-character: The keyword "write<U+200B>Only" of "tags" holds a character',
        'schema/hidden-character: The keyword "x-enum<U+200B>Names" of "status" holds a character',
        'schema/hidden-character: The keyword "x-formation-<U+200B>date" of "on" holds a character',
      ],
    );
  });

  it("wherever a schema may stand: behind a pointer, in a list of alternatives, under a condition", () => {
    const marked = { type: "string", [`min${HIDDEN}Length`]: 1 };
    const places: readonly unknown[] = [
      object({ a: { $ref: "#/$defs/A" } }, { $defs: { A: marked } }),
      object({ a: { anyOf: [marked, { type: "null" }] } }),
      object({ a: { allOf: [marked] } }),
      object({ a: { type: "array", items: marked } }),
      object({ a: { type: "object", additionalProperties: marked } }),
      object({}, { if: marked, then: {} }),
      object({ a: { not: marked } }),
    ];

    places.forEach((document) =>
      refusedAs(document, ['schema/hidden-character: The keyword "min<U+200B>Length" of ']),
    );
  });

  it("a schema that is in the document and that nothing points at is not asked about", () => {
    // Only what is read is held to anything: a definition this schema never
    // uses is somebody else's, and refusing for it would refuse a document
    // for a part of it that is not being generated from.
    const read = fromJsonSchema(
      object(
        { a: { type: "string" } },
        { $defs: { Unused: { type: "string", [`min${HIDDEN}Length`]: 1 } } },
      ),
    );

    expect(errorsOf(read)).toEqual([]);
  });

  const card = { type: "object", properties: { type: { const: "card" } } };
  const bank = { type: "object", properties: { type: { const: "bank" } } };
  const paidBy = (discriminator: Record<string, unknown>): unknown =>
    object({ pay: { oneOf: [card, bank], discriminator } });

  it("the property a union is told apart by, and a keyword of its discriminator", () => {
    refusedAs(paidBy({ propertyName: `type${HIDDEN}`, [`map${HIDDEN}ping`]: {} }), [
      'schema/hidden-character: The keyword "map<U+200B>ping" of the discriminator of "pay" holds a character',
      'schema/hidden-character: The discriminator\'s property name "type<U+200B>" of "pay" holds a character',
    ]);
  });

  it("but not a key of what its values map to: that is a value, and a value is kept", () => {
    // A Persian word with its non-joiner, as a union's variants are named
    // in a schema written in Persian.
    const persian = `${at(0x645, 0x6cc)}${NON_JOINER}${at(0x62e, 0x648, 0x627, 0x647, 0x645)}`;
    const read = fromJsonSchema(
      paidBy({
        propertyName: "type",
        mapping: { [persian]: "#/$defs/Card", [`bank${NO_BREAK}transfer`]: "#/$defs/Bank" },
      }),
    );

    expect(errorsOf(read)).toEqual([]);
  });

  it("and two such keys that are drawn alike are told of and read, as two sibling values are anywhere", () => {
    const read = fromJsonSchema(
      paidBy({
        propertyName: "type",
        mapping: { card: "#/$defs/Card", [`card${HIDDEN}`]: "#/$defs/Bank" },
      }),
    );

    // Read all the same: the warning is beside a form, and on it.
    expect(read.kind).toBe("ok");
    expect(
      read.diagnostics
        .filter((entry) => entry.code.startsWith("schema/look-alike"))
        .map((entry) => [entry.severity, entry.code, entry.path, entry.message]),
    ).toEqual([
      [
        "warning",
        "schema/look-alike-values",
        ["pay"],
        '"card" and "card<U+200B>" are two keys of the discriminator\'s mapping of "pay" that are different values and are drawn alike: with what leaves no mark taken out, every blank read as one space and none counted at either end, they are equal in Unicode\'s normal form (NFC), and they differ as written ("card" is U+0063 U+0061 U+0072 U+0064; "card<U+200B>" is U+0063 U+0061 U+0072 U+0064 U+200B). Both are written as given, and they stay two values: whatever sends one has to send it character for character. If one of them was not meant, take it out of the schema.',
      ],
    ]);
    expect(read.kind === "ok" ? read.value.diagnostics : []).toEqual(read.diagnostics);
    // Two honest ones are two, and so are two of plain text however they
    // are spaced: nothing is said of either.
    expect(
      [
        { [at(0xff76)]: "#/$defs/Card", [at(0x30ab)]: "#/$defs/Bank" },
        { card: "#/$defs/Card", "card ": "#/$defs/Bank" },
      ].flatMap((mapping) => fromJsonSchema(paidBy({ propertyName: "type", mapping })).diagnostics),
    ).toEqual([]);
  });

  it("and such a warning does not go out beside a refusal", () => {
    expect(
      fromJsonSchema(
        paidBy({
          propertyName: `ty${HIDDEN}pe`,
          mapping: { card: "#/$defs/Card", [`card${HIDDEN}`]: "#/$defs/Bank" },
        }),
      ).diagnostics.map((entry) => `${entry.severity} ${entry.code}`),
    ).toEqual(["error schema/hidden-character"]);
  });

  it("a name that begins with a combining mark is refused as one nobody can see the start of", () => {
    refusedAs(object({}, { required: [`${String.fromCodePoint(0x301)}name`] }), [
      'schema/hidden-character: The name "<U+0301>name" in "required" of the schema begins with a combining mark, U+0301.',
    ]);
  });

  it("a document that points at itself is walked once, and ten thousand faults are twenty and a count", () => {
    const looped = object(
      { next: { $ref: "#" } },
      { required: Array.from({ length: 10_000 }, (_, index) => `x${index}${HIDDEN}`) },
    );
    const errors = errorsOf(fromJsonSchema(looped));

    expect(errors).toHaveLength(21);
    expect(errors[20]?.message).toBe(
      "9980 more like the 20 above (schema/hidden-character) are not listed: 10000 in all. Each says the same about another text. Put these right and run again to be shown the next.",
    );
  });

  it("nothing is said of a document whose names are plain, in any alphabet", () => {
    const read = fromJsonSchema(
      object(
        { 名前: { type: "string", minLength: 1 }, имя: { type: "string" } },
        { required: ["名前", "имя"], additionalProperties: false },
      ),
    );

    expect(read.diagnostics.filter((entry) => entry.code === "schema/hidden-character")).toEqual(
      [],
    );
    expect(read.kind).toBe("ok");
  });
});

describe("the keywords of formation's own", () => {
  const key = { type: "string", format: "uuid" };
  const fieldsOf = (document: unknown) => {
    const read = fromJsonSchema(document);

    return read.kind === "ok"
      ? read.value.fields.map((field) => [field.path.join("."), field.nullable, field.references])
      : read.diagnostics.map((entry) => entry.code);
  };

  it("reads the record a field points at", () => {
    expect(
      fieldsOf(
        object({
          customerId: { ...key, "x-formation-references": "Customer" },
          note: { type: "string" },
        }),
      ),
    ).toEqual([
      ["customerId", false, { resource: "Customer" }],
      ["note", false, undefined],
    ]);
  });

  it("reads it of a field that is a key by reference, joined from one, or one or null", () => {
    const named = { ...key, "x-formation-references": "Customer" };

    expect(
      fieldsOf(
        object(
          {
            byReference: { $ref: "#/$defs/CustomerId" },
            joined: { allOf: [{ $ref: "#/$defs/CustomerId" }], description: "Who pays." },
            // How a Zod `.nullable()` is written out.
            orNull: { anyOf: [named, { type: "null" }] },
            typedNull: { type: ["string", "null"], "x-formation-references": "Customer" },
          },
          { $defs: { CustomerId: named } },
        ),
      ),
    ).toEqual([
      ["byReference", false, { resource: "Customer" }],
      ["joined", false, { resource: "Customer" }],
      ["orNull", true, { resource: "Customer" }],
      ["typedNull", true, { resource: "Customer" }],
    ]);
  });

  it("refuses one nothing reads, where a document's own extension is passed over", () => {
    refusedAs(
      object({
        customerId: { ...key, "x-formation-refrences": "Customer" },
        // What becomes of a record when the one it points at is deleted is
        // not a schema's to say yet, and is not passed over either.
        agentId: { ...key, "x-formation-references": "Agent", "x-formation-on-delete": "cascade" },
      }),
      [
        'schema/keyword-unknown: "x-formation-refrences" of "customerId" is not a keyword formation has. It has "x-formation-references", "x-formation-caller", "x-formation-moves", "x-formation-unique". One it does not know is refused and not passed over, because a hint that is misspelt would otherwise do nothing and say nothing.',
        'schema/keyword-unknown: "x-formation-on-delete" of "agentId" is not a keyword formation has.',
      ],
    );
    expect(
      fromJsonSchema(object({ customerId: { ...key, "x-internal-owner": "billing" } })).kind,
    ).toBe("ok");
  });

  it("refuses one said of a list's items or of the schema, where nothing is generated from it", () => {
    refusedAs(
      object({
        tagIds: { type: "array", items: { ...key, "x-formation-references": "Tag" } },
      }),
      [
        'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of something inside "tagIds" (a list\'s items, say).',
      ],
    );
    refusedAs(object({ id: key }, { "x-formation-references": "Tag" }), [
      'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of the schema itself.',
    ]);
  });

  it("refuses a value that is no name", () => {
    refusedAs(object({ a: { ...key, "x-formation-references": 3 } }), [
      'schema/keyword-unusable: "x-formation-references" names the resource a field\'s value is the key of, as text ("Customer"), and here it is 3.',
    ]);
  });

  it("reads one on a field of a group, which is a resource's to refuse or not", () => {
    const read = fromJsonSchema(
      object({
        address: {
          type: "object",
          properties: { countryId: { ...key, "x-formation-references": "Country" } },
        },
      }),
    );
    const address = read.kind === "ok" ? read.value.fields[0] : undefined;

    expect(
      address?.shape.kind === "object" ? address.shape.fields[0]?.references : undefined,
    ).toEqual({ resource: "Country" });
  });

  describe("which caller the server writes into a field", () => {
    const stamped = { type: "string", readOnly: true, "x-formation-caller": "creator" };
    const callersOf = (document: unknown) => {
      const read = fromJsonSchema(document);

      return read.kind === "ok"
        ? read.value.fields.map((field) => [field.path.join("."), field.caller])
        : read.diagnostics.map((entry) => entry.code);
    };

    it("is read of a field, and of nothing that does not say it", () => {
      expect(callersOf(object({ author: stamped, body: { type: "string" } }))).toEqual([
        ["author", "creator"],
        ["body", undefined],
      ]);
    });

    it("is read of a field that is one by reference, joined from one, or one or null", () => {
      expect(
        callersOf(
          object(
            {
              byReference: { $ref: "#/$defs/Author" },
              joined: { allOf: [{ $ref: "#/$defs/Author" }], description: "Who wrote it." },
              orNull: { anyOf: [stamped, { type: "null" }] },
            },
            { $defs: { Author: stamped } },
          ),
        ),
      ).toEqual([
        ["byReference", "creator"],
        ["joined", "creator"],
        ["orNull", "creator"],
      ]);
    });

    it("is read of a schema of an OpenAPI document as it is of a schema file", () => {
      const read = fromJsonSchema(
        {
          openapi: "3.1.0",
          components: {
            schemas: {
              Message: object({ author: { $ref: "#/components/schemas/Author" } }),
              Author: stamped,
            },
          },
        },
        { select: "Message" },
      );

      expect(read.kind === "ok" ? read.value.fields.map((field) => field.caller) : []).toEqual([
        "creator",
      ]);
    });

    it("is read of a field of a group, which is a resource's to refuse", () => {
      const read = fromJsonSchema(
        object({ audit: { type: "object", properties: { by: stamped } } }),
      );
      const audit = read.kind === "ok" ? read.value.fields[0] : undefined;

      expect(audit?.shape.kind === "object" ? audit.shape.fields[0]?.caller : undefined).toBe(
        "creator",
      );
    });

    it.each([
      ["owner", '"owner"'],
      ["Creator", '"Creator"'],
      ["", '""'],
      [true, "true"],
      [1, "1"],
      [null, "null"],
      [["creator"], '["creator"]'],
      [{ is: "creator" }, '{"is":"creator"}'],
    ])("refuses %j, which is not the one word there is", (said, shown) => {
      // A word nothing reads would be a field its author believes the server
      // fills, taken from whoever sends it.
      refusedAs(object({ author: { type: "string", "x-formation-caller": said } }), [
        `schema/keyword-unusable: "x-formation-caller" says which caller the server writes into a field, in one word ("creator"), and here it is ${shown}.`,
      ]);
    });

    it("refuses it said of a list's items, of the schema, or of one alternative of several", () => {
      refusedAs(object({ authors: { type: "array", items: stamped } }), [
        'schema/keyword-unusable: "x-formation-caller" is said of a field, a property of the schema, and here it is said of something inside "authors" (a list\'s items, say). Nothing is generated from it there: a list holds what whoever sent it wrote, and the server writes one caller into one field of text. Take the keyword off, or make the field one text.',
      ]);
      refusedAs(object({ id: key }, { "x-formation-caller": "creator" }), [
        'schema/keyword-unusable: "x-formation-caller" is said of a field, a property of the schema, and here it is said of the schema itself.',
      ]);
      refusedAs(object({ by: { oneOf: [stamped, { type: "integer" }] } }), [
        'schema/keyword-unusable: "x-formation-caller" is said of a field, a property of the schema, and here it is said of one of several alternatives of "by".',
      ]);
    });

    it("refuses a misspelling of the keyword, and names the ones there are", () => {
      refusedAs(object({ author: { type: "string", "x-formation-callers": "creator" } }), [
        'schema/keyword-unknown: "x-formation-callers" of "author" is not a keyword formation has. It has "x-formation-references", "x-formation-caller", "x-formation-moves", "x-formation-unique".',
      ]);
    });

    it("refuses two statements of it that differ, and a character nobody can see in one", () => {
      refusedAs(
        object(
          { author: { $ref: "#/$defs/Author", "x-formation-caller": "updater" } },
          { $defs: { Author: stamped } },
        ),
        [
          'schema/keyword-unusable: Not generated: the schema states "x-formation-caller" for it more than once, differently ("creator" and "updater")',
        ],
      );
      refusedAs(object({ author: { type: "string", "x-formation-caller": `creator${HIDDEN}` } }), [
        'schema/hidden-character: The value "creator<U+200B>" of "x-formation-caller" of "author" holds a character',
      ]);
    });
  });

  describe("the moves of a field that is a record's state", () => {
    const words = { enum: ["draft", "submitted", "approved", "rejected"], default: "draft" };
    const stated = {
      ...words,
      "x-formation-moves": {
        draft: ["submitted"],
        submitted: ["approved", "rejected"],
        rejected: ["draft"],
      },
    };
    const movesIn = (document: unknown) => {
      const read = fromJsonSchema(document);

      return read.kind === "ok"
        ? read.value.fields.map((field) => [field.path.join("."), field.moves])
        : read.diagnostics.map((entry) => entry.code);
    };

    it("is read as a list of pairs, in the order written, and of nothing that does not say it", () => {
      expect(movesIn(object({ status: stated, note: { type: "string" } }))).toEqual([
        [
          "status",
          [
            { from: "draft", to: "submitted" },
            { from: "submitted", to: "approved" },
            { from: "submitted", to: "rejected" },
            { from: "rejected", to: "draft" },
          ],
        ],
        ["note", undefined],
      ]);
    });

    it("is there and empty where the keyword lists no move, which is a rule too", () => {
      expect(
        movesIn(
          object({
            none: { ...words, "x-formation-moves": {} },
            emptied: { ...words, "x-formation-moves": { draft: [] } },
          }),
        ),
      ).toEqual([
        ["none", []],
        ["emptied", []],
      ]);
    });

    // A list of pairs has no place for a word nothing follows, and whether it
    // is a word of the field at all still has to be asked where a resource is
    // read: `"aproved": []` was dropped here and passed in silence.
    it("carries the words given an empty list beside the pairs, in the order written", () => {
      const emptied = (moves: unknown): unknown => {
        const read = fromJsonSchema(object({ status: { ...words, "x-formation-moves": moves } }));

        return read.kind === "ok"
          ? read.value.fields.map((field) => [
              field.moves,
              "movesEmpty" in field ? field.movesEmpty : "unsaid",
            ])
          : read.diagnostics.map((entry) => entry.code);
      };

      expect(emptied({ draft: ["submitted"], bogus: [], approved: [] })).toEqual([
        [[{ from: "draft", to: "submitted" }], ["bogus", "approved"]],
      ]);
      expect(emptied({ draft: [] })).toEqual([[[], ["draft"]]]);
      // Nothing is carried where no word has one: the field is as it was read before.
      expect(emptied({ draft: ["submitted"] })).toEqual([
        [[{ from: "draft", to: "submitted" }], "unsaid"],
      ]);
      expect(emptied({})).toEqual([[[], "unsaid"]]);
    });

    it("reads the words every object has as words, from a document as JSON gives it", () => {
      // An object literal written here would be given a prototype by
      // `__proto__`, and hold no such key: a parsed document holds it as its
      // own, which is what a schema file is.
      const document: unknown = JSON.parse(
        '{"title":"Thing","type":"object","properties":{"status":{"enum":["__proto__","constructor","toString"],"default":"__proto__","x-formation-moves":{"__proto__":["constructor"],"constructor":["toString"],"toString":["__proto__"]}}}}',
      );

      expect(movesIn(document)).toEqual([
        [
          "status",
          [
            { from: "__proto__", to: "constructor" },
            { from: "constructor", to: "toString" },
            { from: "toString", to: "__proto__" },
          ],
        ],
      ]);
    });

    it("is read of a field that is one by reference or joined from one", () => {
      expect(
        movesIn(
          object(
            {
              byReference: { $ref: "#/$defs/Status" },
              joined: { allOf: [{ $ref: "#/$defs/Status" }], description: "Where it is." },
              twice: { $ref: "#/$defs/Status", "x-formation-moves": stated["x-formation-moves"] },
            },
            { $defs: { Status: stated } },
          ),
        ).map(([name, moves]) => [name, Array.isArray(moves) ? moves.length : moves]),
      ).toEqual([
        ["byReference", 4],
        ["joined", 4],
        ["twice", 4],
      ]);
    });

    it.each([
      ["draft", '"draft"'],
      [true, "true"],
      [3, "3"],
      [null, "null"],
      [[["draft", "submitted"]], '[["draft","submitted"]]'],
    ])("refuses %j, which is not an object of words", (said, shown) => {
      refusedAs(object({ status: { ...words, "x-formation-moves": said } }), [
        `schema/keyword-unusable: "x-formation-moves" says which word of a field may follow which, as an object: each word with the list of the words that may follow it ({ "draft": ["submitted"], "submitted": ["approved", "rejected"] }), and here it is ${shown}.`,
      ]);
    });

    it("refuses a word that is not followed by a list of text, and names each", () => {
      // One word where a list should be, read as nothing, would be a move its
      // author believes is the only one, and every move would be refused.
      refusedAs(
        object({
          status: {
            ...words,
            "x-formation-moves": { draft: "submitted", submitted: ["approved", 3], rejected: [] },
          },
        }),
        [
          'schema/keyword-unusable: "x-formation-moves" says which word of a field may follow which, as an object: each word with the list of the words that may follow it ({ "draft": ["submitted"], "submitted": ["approved", "rejected"] }), and here "draft", "submitted" are not followed by a list of text. A word that nothing may follow is left out, or given an empty list.',
        ],
      );
    });

    it("refuses it said of a list's items, of the schema, or of one alternative of several", () => {
      refusedAs(object({ steps: { type: "array", items: stated } }), [
        'schema/keyword-unusable: "x-formation-moves" is said of a field, a property of the schema, and here it is said of something inside "steps" (a list\'s items, say). Nothing is generated from it there: a list is stored whole and taken whole from whoever sends it, so no item of it is held to the word it was before. Take the keyword off, or make the field one word of a closed set.',
      ]);
      refusedAs(object({ status: words }, { "x-formation-moves": {} }), [
        'schema/keyword-unusable: "x-formation-moves" is said of a field, a property of the schema, and here it is said of the schema itself. Nothing is generated from it there: the schema is the whole record, and nothing says which of its fields is meant. Put the keyword on that field.',
      ]);
      refusedAs(object({ status: { oneOf: [stated, { type: "integer" }] } }), [
        'schema/keyword-unusable: "x-formation-moves" is said of a field, a property of the schema, and here it is said of one of several alternatives of "status".',
      ]);
    });

    it("refuses two statements of it that differ", () => {
      refusedAs(
        object(
          { status: { $ref: "#/$defs/Status", "x-formation-moves": { draft: ["approved"] } } },
          { $defs: { Status: stated } },
        ),
        [
          'schema/keyword-unusable: Not generated: the schema states "x-formation-moves" for it more than once, differently, and a keyword of formation\'s own says one thing of a field.',
        ],
      );
    });

    it("refuses a character nobody can see in a word moved from or a word moved to", () => {
      // Left unasked, each would be refused further on as no word of the
      // field, beside an enum that shows the same letters.
      refusedAs(
        object({
          status: { ...words, "x-formation-moves": { [`draft${HIDDEN}`]: ["submitted"] } },
        }),
        [
          'schema/hidden-character: The word "draft<U+200B>" in "x-formation-moves" of "status" holds a character',
        ],
      );
      refusedAs(
        object({ status: { ...words, "x-formation-moves": { draft: [`submitted${HIDDEN}`] } } }),
        [
          'schema/hidden-character: The word "submitted<U+200B>" in "x-formation-moves" of "status" holds a character',
        ],
      );
    });
  });

  describe("a value no two records share", () => {
    const unique = (said: unknown) => ({ type: "string", "x-formation-unique": said });
    const IS =
      'schema/keyword-unusable: "x-formation-unique" is true, for a value no two records share, or a list of other fields of the record (["teamId"]), for a value no two records share that have the same value of each of those. Here ';

    it("is read as the fields it is unique within, none where it is unique alone", () => {
      const read = fromJsonSchema(
        object({
          slug: unique(true),
          name: unique(["teamId", "year"]),
          teamId: { type: "string" },
        }),
      );

      expect(
        read.kind === "ok"
          ? read.value.fields.map((field) => [field.path.join("."), field.unique])
          : read.diagnostics,
      ).toEqual([
        ["slug", { within: [] }],
        ["name", { within: ["teamId", "year"] }],
        ["teamId", undefined],
      ]);
    });

    it.each<readonly [string, unknown, string]>([
      ["false", false, "it is false."],
      ["a word", "teamId", 'it is "teamId".'],
      ["an object", { within: ["teamId"] }, 'it is {"within":["teamId"]}.'],
      ["null", null, "it is null."],
      ["a list of what is no name", ["teamId", 3], 'it is ["teamId",3].'],
      [
        "an empty list",
        [],
        "the list is empty, which does not say whether the value is unique alone.",
      ],
      ["a name twice", ["teamId", "year", "teamId"], '"teamId" is listed twice.'],
      [
        "its own name",
        ["teamId", "name"],
        "the list names the field itself, which is always one of those held together.",
      ],
    ])("is refused as %s", (_what, said, because) => {
      const refused = errorsOf(
        fromJsonSchema(object({ name: unique(said), teamId: { type: "string" } })),
      );

      expect(refused.map(({ code, message }) => `${code}: ${message}`)).toEqual([IS + because]);
    });

    it("is said of a field, and not of the schema or of what is inside a list", () => {
      refusedAs(object({ name: { type: "string" } }, { "x-formation-unique": true }), [
        'schema/keyword-unusable: "x-formation-unique" is said of a field, a property of the schema, and here it is said of the schema itself.',
      ]);
      refusedAs(object({ tags: { type: "array", items: unique(true) } }), [
        'schema/keyword-unusable: "x-formation-unique" is said of a field, a property of the schema, and here it is said of something inside "tags" (a list\'s items, say).',
      ]);
    });

    it("refuses a character nobody can see in the name of a field it is unique within", () => {
      refusedAs(object({ name: unique([`teamId${HIDDEN}`]), teamId: { type: "string" } }), [
        'schema/hidden-character: The name "teamId<U+200B>" in "x-formation-unique" of "name" holds a character',
      ]);
    });
  });

  const named = { ...key, "x-formation-references": "Customer" };
  const defs = {
    CustomerRef: named,
    SupplierRef: { ...key, "x-formation-references": "Supplier" },
    NonEmpty: { type: "string", minLength: 1 },
  };

  it("keeps it of a field held to several schemas, where one names the record and the rest say nothing", () => {
    // What it was read as before: several schemas give their rules and not
    // what describes them, the keyword was taken for a description, and the
    // foreign key was gone with no word said.
    expect(
      fieldsOf(
        object(
          {
            several: { allOf: [{ $ref: "#/$defs/CustomerRef" }, { $ref: "#/$defs/NonEmpty" }] },
            // The other order, and the 3.0 spelling of a rule beside a `$ref`.
            after: { allOf: [{ $ref: "#/$defs/NonEmpty" }, { $ref: "#/$defs/CustomerRef" }] },
            beside: { $ref: "#/$defs/CustomerRef", allOf: [{ $ref: "#/$defs/NonEmpty" }] },
            // Two that name the same record name that record.
            twice: {
              allOf: [{ $ref: "#/$defs/CustomerRef" }, named, { $ref: "#/$defs/NonEmpty" }],
            },
          },
          { $defs: defs },
        ),
      ),
    ).toEqual([
      ["several", false, { resource: "Customer" }],
      ["after", false, { resource: "Customer" }],
      ["beside", false, { resource: "Customer" }],
      ["twice", false, { resource: "Customer" }],
    ]);
  });

  it("keeps it of a property a base states with it and a derived type states again without", () => {
    expect(
      fieldsOf({
        title: "Invoice",
        allOf: [{ $ref: "#/$defs/Billed" }],
        properties: { customerId: { type: "string", description: "Who pays." } },
        $defs: {
          ...defs,
          Billed: { type: "object", properties: { customerId: { $ref: "#/$defs/CustomerRef" } } },
        },
      }),
    ).toEqual([["customerId", false, { resource: "Customer" }]]);
  });

  it("refuses a field that two schemas name different records for, in whatever spelling", () => {
    const told =
      'schema/keyword-unusable: Not generated: the schema states "x-formation-references" for it more than once, differently ("Customer" and "Supplier"), and a keyword of formation\'s own says one thing of a field. State it once, or the same way in each place.';

    refusedAs(
      object(
        {
          both: { allOf: [{ $ref: "#/$defs/CustomerRef" }, { $ref: "#/$defs/SupplierRef" }] },
          // Beside a `$ref`, the later statement used to be kept and the
          // earlier dropped: a key of one table read as the key of another.
          beside: { $ref: "#/$defs/CustomerRef", "x-formation-references": "Supplier" },
        },
        { $defs: defs },
      ),
      [told, told],
    );
  });

  it("refuses the two a date is held by, stated two ways, where the later used to be kept", () => {
    const day = { type: "string", format: "date" };

    refusedAs(
      object(
        {
          on: { allOf: [{ $ref: "#/$defs/Held" }, { $ref: "#/$defs/Text" }] },
          at: { allOf: [{ $ref: "#/$defs/Coerced" }, { $ref: "#/$defs/Held" }] },
        },
        {
          $defs: {
            Held: { ...day, "x-formation-date": "object", "x-formation-coerce": false },
            Text: { ...day, "x-formation-date": "text" },
            Coerced: { ...day, "x-formation-date": "object", "x-formation-coerce": true },
          },
        },
      ),
      [
        'schema/keyword-unusable: Not generated: the schema states "x-formation-date" for it more than once, differently ("object" and "text")',
        'schema/keyword-unusable: Not generated: the schema states "x-formation-coerce" for it more than once, differently (true and false)',
      ],
    );
  });

  it("keeps what a date is held as through several schemas, as it keeps the record", () => {
    const read = fromJsonSchema(
      object(
        { on: { allOf: [{ $ref: "#/$defs/Held" }, { $ref: "#/$defs/Described" }] } },
        {
          $defs: {
            Held: {
              type: "string",
              format: "date",
              "x-formation-date": "object",
              "x-formation-coerce": true,
            },
            Described: { type: "string", description: "A day." },
          },
        },
      ),
    );

    expect(read.kind === "ok" ? read.value.fields[0]?.shape : read.diagnostics).toEqual({
      kind: "date",
      time: false,
      encoding: "date-object",
      coerce: true,
    });
  });

  it("refuses a character nobody can see in what one of them says, as it does in a name", () => {
    // What it was read as before: the name went on as written, was made a
    // table's name by dropping what is not a letter, and found the table.
    refusedAs(
      object({
        customerId: { ...key, "x-formation-references": `Customer${HIDDEN}` },
        // And this one was read as no statement at all: a date held as text.
        on: { type: "string", format: "date", "x-formation-date": `object${HIDDEN}` },
      }),
      [
        'schema/hidden-character: The value "Customer<U+200B>" of "x-formation-references" of "customerId" holds a character that cannot be seen, or cannot be told from a plain space: U+200B (zero-width space) at character 9.',
        'schema/hidden-character: The value "object<U+200B>" of "x-formation-date" of "on" holds a character',
      ],
    );
  });

  it("refuses one on a list's items where the same definition was a field first", () => {
    // A definition was asked about once, wherever it was first met. Met
    // first as a field it was sound, and was not asked about again as the
    // items of a list, where the keyword means nothing.
    const unusable =
      'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of something inside "customerIds" (a list\'s items, say).';

    refusedAs(
      object(
        {
          customerId: { $ref: "#/$defs/CustomerRef" },
          customerIds: { type: "array", items: { $ref: "#/$defs/CustomerRef" } },
        },
        { $defs: defs },
      ),
      [unusable],
    );
    // In the other order too, and then the field is not spoken of.
    refusedAs(
      object(
        {
          customerIds: { type: "array", items: { $ref: "#/$defs/CustomerRef" } },
          customerId: { $ref: "#/$defs/CustomerRef" },
        },
        { $defs: defs },
      ),
      [unusable],
    );
  });

  it("asks a definition once for each place it stands, and its names once", () => {
    // A definition that is a field, and holds itself both as a field and as
    // the items of a list: each of the two is asked about once and the walk
    // ends. What is wrong with its names is wrong once, wherever it stands.
    refusedAs(
      object(
        { root: { $ref: "#/$defs/Node" } },
        {
          $defs: {
            Node: {
              type: "object",
              required: [`gone${HIDDEN}`],
              "x-formation-references": "Node",
              properties: {
                next: { $ref: "#/$defs/Node" },
                all: { type: "array", items: { $ref: "#/$defs/Node" } },
              },
            },
          },
        },
      ),
      [
        'schema/hidden-character: The name "gone<U+200B>" in "required" of "root"',
        'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of something inside "root.all" (a list\'s items, say).',
      ],
    );
  });

  it("refuses one on each of several alternatives, which is no one record", () => {
    // Read before as a union with no foreign key and no word said. One
    // alternative, or one and null, is still the field (see above).
    refusedAs(
      object({
        ownerId: {
          oneOf: [named, { type: "integer", "x-formation-references": "Supplier" }],
        },
      }),
      [
        'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of one of several alternatives of "ownerId".',
        'schema/keyword-unusable: "x-formation-references" is said of a field, a property of the schema, and here it is said of one of several alternatives of "ownerId".',
      ],
    );
  });
});
