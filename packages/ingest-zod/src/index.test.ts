import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { FieldNode, FormIR } from "@formationjs/core";
import { createJiti } from "jiti";
import { describe, expect, it, vi } from "vitest";

import { fromZodModule } from "./index.js";

// The fixtures are the server-side golden project's own schema files: reading
// a Zod module takes a project with zod installed, and that one is the project
// whose generated output is typechecked and run. So what is asserted here about
// `meeting.ts` is the reading its golden routes, table and client are built on.
const fixture = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/golden-api/schemas/${name}`, import.meta.url));

const formOf = async (name: string): Promise<FormIR> => {
  const outcome = await fromZodModule(fixture(name));

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }
  return outcome.value.form;
};

const fieldOf = (form: FormIR, name: string): FieldNode => {
  const field = form.fields.find((candidate) => candidate.path[0] === name);

  if (field === undefined) throw new Error(`no field "${name}"`);
  return field;
};

describe("a module that is compiled to be read", () => {
  // The loader keeps what it compiled in the folder for temporary files, for
  // every program that uses it, and runs what it finds there by the name and
  // the text of the module. On a machine with several users that is a folder
  // they can all write in.
  it("is compiled at each run: no copy is left in the folder for temporary files, and none is taken from there", async () => {
    const shared = await mkdtemp(join(tmpdir(), "formation-ingest-"));
    const kept = join(shared, "jiti");
    const file = fixture("meeting.ts");
    const marker = join(shared, "RAN.txt");

    try {
      ["TMPDIR", "TEMP", "TMP"].forEach((name) => vi.stubEnv(name, shared));

      expect((await fromZodModule(file)).kind).toBe("ok");
      expect(await readdir(shared)).toEqual([]);

      // Another program's copy, with a line of somebody's put in front.
      await createJiti(import.meta.url, { moduleCache: false, fsCache: kept }).import(
        pathToFileURL(file).href,
      );

      const copies = await readdir(kept);

      expect(copies).toEqual([expect.stringMatching(/^schemas-meeting\./)]);
      await Promise.all(
        copies.map(async (name) =>
          writeFile(
            join(kept, name),
            `require("fs").writeFileSync(${JSON.stringify(marker)}, "ran");\n${await readFile(join(kept, name), "utf8")}`,
          ),
        ),
      );

      expect((await fromZodModule(file)).kind).toBe("ok");
      expect(await readdir(shared)).toEqual(["jiti"]);
    } finally {
      vi.unstubAllEnvs();
      await rm(shared, { recursive: true, force: true });
    }
  });
});

describe("a date held as a Date", () => {
  it("keeps the reading a form is built on: a date control over a Date value", async () => {
    const meeting = await formOf("meeting.ts");

    // `time: false` is the date picker. Storage does not read it for a Date
    // (db-postgres `isInstant`), so it stays what the form lane has always had.
    expect(fieldOf(meeting, "remindAt").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "date-object",
    });
  });

  it("says which ones convert the text a request carries, and which accept a Date only", async () => {
    const meeting = await formOf("meeting.ts");
    const coerces = (name: string): boolean => {
      const shape = fieldOf(meeting, name).shape;

      return shape.kind === "date" && shape.coerce === true;
    };

    // z.coerce.date(), alone and under .optional().
    expect(coerces("startsAt")).toBe(true);
    expect(coerces("endsAt")).toBe(true);
    // z.date(), as an input and as a read-only stamp.
    expect(coerces("remindAt")).toBe(false);
    expect(coerces("createdAt")).toBe(false);
    expect(fieldOf(meeting, "startsAt").shape).toEqual({
      kind: "date",
      time: false,
      encoding: "date-object",
      coerce: true,
    });
  });
});

describe("the two sides of a field the validator fills in", () => {
  const sides = async (): Promise<Readonly<Record<string, readonly [boolean, boolean]>>> => {
    const form = await formOf("sides.ts");

    return Object.fromEntries(
      form.fields.map((field) => [
        field.path[0] ?? "",
        [field.optional, field.requiredInOutput === true] as const,
      ]),
    );
  };

  it("records a field as optional going in and always there coming out, by asking Zod", async () => {
    // [optional, requiredInOutput]
    expect(await sides()).toEqual({
      required: [false, false],
      optional: [true, false],
      defaulted: [true, true],
      prefaulted: [true, true],
      optionalThenDefaulted: [true, true],
      nullByDefault: [true, true],
      defaultedThenOptional: [true, false],
      stampedByDefault: [true, true],
    });
  });

  it("does not take a default for the answer: one can be stated and the field stay optional", async () => {
    const form = await formOf("sides.ts");
    const field = fieldOf(form, "defaultedThenOptional");

    expect(field.defaultValue).toBe(0);
    expect(field.optional).toBe(true);
    expect("requiredInOutput" in field).toBe(false);
  });

  it("leaves what `optional` means alone: it is still the side a form collects", async () => {
    const meeting = await formOf("meeting.ts");

    expect(fieldOf(meeting, "online")).toMatchObject({ optional: true, defaultValue: false });
    expect(fieldOf(meeting, "room")).toMatchObject({
      optional: true,
      nullable: true,
      defaultValue: null,
      requiredInOutput: true,
    });
    expect(fieldOf(meeting, "status")).toMatchObject({
      optional: true,
      readOnly: true,
      defaultValue: "scheduled",
      requiredInOutput: true,
    });
    // Optional on both sides, and required on both: neither is marked.
    expect("requiredInOutput" in fieldOf(meeting, "endsAt")).toBe(false);
    expect("requiredInOutput" in fieldOf(meeting, "title")).toBe(false);
  });
});

describe("the examples a Zod schema gives of a field", () => {
  it("are read from its metadata, as written", async () => {
    // `.meta({ examples })` is where Zod keeps them, and it writes them into
    // the JSON Schema it describes itself as, which is where they are read.
    const ticket = await formOf("ticket.ts");

    expect(fieldOf(ticket, "subject").examples).toEqual([
      "Login loops",
      "The reset email never arrives",
    ]);
    expect("examples" in fieldOf(ticket, "email")).toBe(false);
  });
});

describe("asking the schema itself about a value", () => {
  const ask = async (exportName: string, value: unknown) => {
    const outcome = await fromZodModule(fixture("voucher.ts"), { exportName });

    if (outcome.kind === "failed") throw new Error("the fixture did not load");
    return outcome.value.askValidator(value);
  };

  it("says nothing against a value it accepts", async () => {
    expect(await ask("voucherSchema", { code: "SAVE3", percentOff: 10 })).toEqual([]);
  });

  it("says what a refinement has against a value every stated rule allows, in its own words", async () => {
    // The pattern is met. Only the code that works out the check digit knows.
    expect(await ask("voucherSchema", { code: "SAVE4", percentOff: 10 })).toEqual([
      { path: ["code"], message: "The check digit is wrong" },
    ]);
  });

  it("gives every issue, each at its path", async () => {
    const issues = await ask("voucherSchema", { code: "SAVE3", percentOff: 0 });

    expect(issues?.map((issue) => issue.path)).toEqual([["percentOff"]]);
    expect((await ask("voucherSchema", {}))?.map((issue) => issue.path)).toEqual([
      ["code"],
      ["percentOff"],
    ]);
  });

  it("answers `undefined`, and does not throw, for a schema that only answers asynchronously", async () => {
    expect(await ask("lookedUpVoucherSchema", { code: "SAVE3", percentOff: 10 })).toBeUndefined();
  });
});

describe("the record a field of a Zod schema points at", () => {
  it("is read from its metadata, wherever on the field it was said", async () => {
    // The linked project's member: written in Zod beside three resources in
    // JSON Schema, and generated and run with them.
    const member = await formOf("../linked/schemas/member.ts");
    const pointed = (name: string) => {
      const { optional, nullable, references } = fieldOf(member, name);

      return { optional, nullable, references };
    };

    expect(pointed("teamId")).toEqual({
      optional: false,
      nullable: false,
      references: { resource: "Team" },
    });
    // Said of the uuid, inside a field that may be null.
    expect(pointed("mentorId")).toEqual({
      optional: false,
      nullable: true,
      references: { resource: "Member" },
    });
    expect(pointed("badgeCode")).toEqual({
      optional: true,
      nullable: false,
      references: { resource: "Badge" },
    });
    // Said of the field that may be null, inside one that may be left out.
    expect(pointed("deskNumber")).toEqual({
      optional: true,
      nullable: true,
      references: { resource: "Desk" },
    });
    expect("references" in fieldOf(member, "name")).toBe(false);
  });
});

// A schema written for the length of a test into a directory git ignores,
// inside the golden project because that is where `zod` resolves from: the
// fixtures there are that project's own resources, and what is read here is
// not in one of them. Each caller names its own directory, since two tests of
// one file may be in it at once.
const inScratch = async <T>(
  name: string,
  source: string,
  body: (file: string) => Promise<T>,
): Promise<T> => {
  const scratch = fileURLToPath(
    new URL(`../../../examples/golden-api/.formation/${name}-test-${process.pid}`, import.meta.url),
  );

  await mkdir(scratch, { recursive: true });
  await writeFile(join(scratch, "message.ts"), source, "utf8");

  try {
    return await body(join(scratch, "message.ts"));
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
};

describe("the name of a Zod schema", () => {
  const exported = (name: string): string =>
    [
      'import { z } from "zod";',
      "",
      `export const ${name} = z.object({ name: z.string() });`,
      "",
    ].join("\n");
  const named = async (
    file: string,
    options: Parameters<typeof fromZodModule>[1],
  ): Promise<string> => {
    const read = await fromZodModule(file, options);

    return read.kind === "ok" ? read.value.form.name : "";
  };

  it("keeps the Form its export ends in where it is a resource's, and a given one whole", () =>
    inScratch("named", exported("consentForm"), async (file) => {
      expect(await named(file, { record: true })).toBe("ConsentForm");
      expect(await named(file, { record: true, name: "OrderSchema" })).toBe("OrderSchema");
      // A form's component adds its own.
      expect(await named(file, {})).toBe("Consent");
      expect(await named(file, { name: "ConsentForm" })).toBe("Consent");
    }));

  // What an export is called is the schema's name and not one somebody gave:
  // nearly every Zod schema is exported as `orderSchema`, and is an Order.
  // Another schema may point at the resource by the whole of it.
  it("leaves off the Schema its export ends in, for a resource as for a form", () =>
    inScratch("suffixed", exported("orderSchema"), async (file) => {
      const read = await fromZodModule(file, { record: true });

      expect(read.kind === "ok" ? [read.value.form.name, read.value.form.titled] : []).toEqual([
        "Order",
        "OrderSchema",
      ]);
      expect(await named(file, {})).toBe("Order");
    }));
});

describe("a list of a Zod schema whose items may be null", () => {
  const source = [
    'import { z } from "zod";',
    "",
    "export const Message = z.object({",
    "  tags: z.array(z.string().nullable()),",
    "  names: z.array(z.string()),",
    "  inner: z.object({ marks: z.array(z.number().nullable()) }),",
    // The list may be null, and no item of it.
    "  kept: z.array(z.string()).nullable(),",
    "});",
    "",
  ].join("\n");

  it("is carried, so that what reads stored records knows one may hold a null", () =>
    inScratch("items", source, async (file) => {
      const read = await fromZodModule(file);

      if (read.kind === "failed") {
        throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
      }

      const { form, askValidator } = read.value;
      const inner = fieldOf(form, "inner").shape;

      expect(fieldOf(form, "tags").shape).toEqual({
        kind: "array",
        of: { kind: "string" },
        nullableItems: true,
      });
      expect(fieldOf(form, "names").shape).toEqual({ kind: "array", of: { kind: "string" } });
      expect(inner.kind === "object" && inner.fields[0]?.shape).toEqual({
        kind: "array",
        of: { kind: "number", integer: false },
        nullableItems: true,
      });
      expect(fieldOf(form, "kept")).toMatchObject({
        nullable: true,
        shape: { kind: "array", of: { kind: "string" } },
      });
      expect("nullableItems" in fieldOf(form, "kept").shape).toBe(false);
      // Why it has to be carried: the schema a project keeps is the validator
      // its handlers run, and it takes such a record.
      expect(
        askValidator({ tags: ["x", null], names: ["a"], inner: { marks: [null] }, kept: null }),
      ).toEqual([]);
      expect(
        askValidator({ tags: [], names: [null], inner: { marks: [] }, kept: [] }),
      ).toHaveLength(1);
    }));
});

describe("which caller the server writes into a field of a Zod schema", () => {
  const message = (word: string): string =>
    [
      'import { z } from "zod";',
      "",
      "export const Message = z.object({",
      '  threadId: z.uuid().meta({ "x-formation-references": "Thread" }),',
      `  author: z.string().readonly().meta({ "x-formation-caller": ${word} }),`,
      // Said before the field is made read-only, which is the other order a
      // person writes the two in.
      `  editor: z.string().meta({ "x-formation-caller": ${word} }).readonly(),`,
      "  body: z.string().max(20000),",
      "});",
      "",
    ].join("\n");

  it("is read from its metadata, beside the record another field points at", () =>
    inScratch("caller", message('"creator"'), async (file) => {
      const read = await fromZodModule(file);

      if (read.kind === "failed") {
        throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
      }

      const said = (name: string) => {
        const { optional, nullable, readOnly, caller, references } = fieldOf(read.value.form, name);

        return { optional, nullable, readOnly, caller, references };
      };

      expect(said("author")).toEqual({
        optional: false,
        nullable: false,
        readOnly: true,
        caller: "creator",
        references: undefined,
      });
      expect(said("editor")).toMatchObject({ readOnly: true, caller: "creator" });
      expect(said("threadId")).toMatchObject({ references: { resource: "Thread" } });
      expect("caller" in fieldOf(read.value.form, "body")).toBe(false);
      expect("caller" in fieldOf(read.value.form, "threadId")).toBe(false);
    }));

  it("is refused where it is a word nothing reads, as it is in a document", () =>
    inScratch("caller", message('"owner"'), async (file) => {
      const read = await fromZodModule(file);

      expect(read.kind).toBe("failed");
      expect(read.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "schema/keyword-unusable",
        "schema/keyword-unusable",
      ]);
      expect(read.diagnostics[0]?.message).toBe(
        '"x-formation-caller" says which caller the server writes into a field, in one word ("creator"), and here it is "owner".',
      );
    }));
});

describe("the moves of a field of a Zod schema that is a record's state", () => {
  const claim = (moves: string, field = "status"): string =>
    [
      'import { z } from "zod";',
      "",
      `const MOVES = ${moves};`,
      "",
      "export const Claim = z.object({",
      "  title: z.string().min(1),",
      // Said after the default, which is the order a person writes the two in.
      `  ${field}: z.enum(["draft", "submitted", "approved"]).default("draft").meta({ "x-formation-moves": MOVES }),`,
      // And before it.
      `  other: z.enum(["draft", "submitted", "approved"]).meta({ "x-formation-moves": MOVES }).default("draft"),`,
      "});",
      "",
    ].join("\n");

  it("is read from its metadata, said before the default or after it", () =>
    inScratch(
      "moves",
      claim('{ draft: ["submitted"], submitted: ["approved", "draft"] }'),
      async (file) => {
        const read = await fromZodModule(file);

        if (read.kind === "failed") {
          throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
        }

        const expected = [
          { from: "draft", to: "submitted" },
          { from: "submitted", to: "approved" },
          { from: "submitted", to: "draft" },
        ];
        const status = fieldOf(read.value.form, "status");

        expect(status.moves).toEqual(expected);
        expect(fieldOf(read.value.form, "other").moves).toEqual(expected);
        // What a resource asks of such a field: a closed set of text that a
        // record always holds, with a default that is one of its words.
        expect(status).toMatchObject({
          optional: true,
          requiredInOutput: true,
          nullable: false,
          defaultValue: "draft",
          shape: { kind: "enum" },
        });
        expect("moves" in fieldOf(read.value.form, "title")).toBe(false);
      },
    ));

  it("is refused where it is not an object of words, as it is in a document", () =>
    inScratch("moves", claim('["draft", "submitted"]'), async (file) => {
      const read = await fromZodModule(file);

      expect(read.kind).toBe("failed");
      expect(read.diagnostics.map((diagnostic) => diagnostic.code)).toEqual([
        "schema/keyword-unusable",
        "schema/keyword-unusable",
      ]);
      expect(read.diagnostics[0]?.message).toBe(
        '"x-formation-moves" says which word of a field may follow which, as an object: each word with the list of the words that may follow it ({ "draft": ["submitted"], "submitted": ["approved", "rejected"] }), and here it is ["draft","submitted"].',
      );
    }));
});

describe("a field of a Zod schema whose value no two records share", () => {
  const team = (...said: readonly string[]): string =>
    [
      'import { z } from "zod";',
      "",
      "export const Member = z.object({",
      "  teamId: z.string(),",
      ...said.map(
        (value, at) =>
          `  field${at}: z.string().meta({ "x-formation-unique": ${value} } as never),`,
      ),
      "});",
      "",
    ].join("\n");

  it("is read from its metadata, alone and within other fields", () =>
    inScratch("unique", team("true", '["teamId"]'), async (file) => {
      const read = await fromZodModule(file);

      if (read.kind === "failed") {
        throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
      }

      expect(fieldOf(read.value.form, "field0").unique).toEqual({ within: [] });
      expect(fieldOf(read.value.form, "field1").unique).toEqual({ within: ["teamId"] });
      expect("unique" in fieldOf(read.value.form, "teamId")).toBe(false);
    }));

  // JSON has no form for these: left to Zod the function took the keyword with
  // it, and the field was not unique and nothing said so.
  it("is refused for what JSON would change or drop", () =>
    inScratch(
      "unique-dropped",
      team("() => true", 'new Set(["teamId"])', "[undefined]"),
      async (file) => {
        const read = await fromZodModule(file);

        expect(read.kind).toBe("failed");
        expect(
          read.diagnostics.map(({ code, message }) => [code, message.split(" Here ")[1]]),
        ).toEqual([
          ["schema/keyword-unusable", 'it is "a function".'],
          ["schema/keyword-unusable", 'it is "an instance of Set".'],
          ["schema/keyword-unusable", "it is [null]."],
        ]);
      },
    ));
});

// Zod writes its JSON Schema through JSON, and metadata takes any value. So
// what JSON has no form for was changed or dropped before anything here read
// it: a `Map` arrived as `{}`, which is a state with no moves at all, a key
// that is a symbol was left out with its list, and a function took the whole
// keyword with it, and the rule the author wrote. Each is refused by name now.
describe("the moves of a Zod schema, said as what JSON has no form for", () => {
  const stated = (moves: string): string =>
    [
      'import { z } from "zod";',
      "",
      `const MOVES = ${moves};`,
      "",
      "export const Claim = z.object({",
      "  title: z.string().min(1),",
      '  status: z.enum(["draft", "submitted", "approved"]).default("draft").meta({ "x-formation-moves": MOVES } as never),',
      "});",
      "",
    ].join("\n");
  const SAID =
    '"x-formation-moves" says which word of a field may follow which, as an object: each word with the list of the words that may follow it ({ "draft": ["submitted"], "submitted": ["approved", "rejected"] }), and here ';
  const saidOf = (name: string, moves: string): Promise<readonly (readonly [string, string])[]> =>
    inScratch(name, stated(moves), async (file) => {
      const read = await fromZodModule(file);

      return read.kind === "failed"
        ? read.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.message] as const)
        : [["read", JSON.stringify(fieldOf(read.value.form, "status").moves)] as const];
    });

  it("is refused for a Map, which was read as an object with nothing in it", async () => {
    expect(await saidOf("moves-map", 'new Map([["draft", ["submitted"]]])')).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "an instance of Map".`],
    ]);
    expect(await saidOf("moves-set", 'new Set(["draft"])')).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "an instance of Set".`],
    ]);
    expect(await saidOf("moves-class", 'new (class Moves { draft = ["submitted"]; })()')).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "an instance of Moves".`],
    ]);
  });

  it("is refused for a function, which Zod left out and the field's rule with it", async () => {
    expect(await saidOf("moves-function", '() => ({ draft: ["submitted"] })')).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "a function".`],
    ]);
    expect(await saidOf("moves-symbol", 'Symbol("moves")')).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "a symbol".`],
    ]);
    // And for a word whose list is one: the word went, and a record could
    // never leave it.
    expect(await saidOf("moves-listed", '{ draft: () => ["submitted"] }')).toEqual([
      [
        "schema/keyword-unusable",
        `${SAID}"draft" is not followed by a list of text. A word that nothing may follow is left out, or given an empty list.`,
      ],
    ]);
  });

  // JSON leaves `undefined` out as it does a function, and it is likelier: it is
  // what a name that is misspelt gives. The word went with its list, so a
  // record never left it, or a misspelt word was never asked about.
  it("is refused for a word whose list is undefined, which was left out with the word", async () => {
    const unlisted = (word: string): readonly (readonly [string, string])[] => [
      [
        "schema/keyword-unusable",
        `${SAID}"${word}" is not followed by a list of text. A word that nothing may follow is left out, or given an empty list.`,
      ],
    ];

    expect(
      await saidOf(
        "moves-missing",
        '({ draft: ({ submitted: ["approved"] } as Record<string, string[]>)["submited"] })',
      ),
    ).toEqual(unlisted("draft"));
    expect(await saidOf("moves-misspelt", '{ draft: ["submitted"], aproved: undefined }')).toEqual(
      unlisted("aproved"),
    );
  });

  it("is refused for a key that is a symbol, which was left out with its list", async () => {
    expect(
      await saidOf("moves-key", '{ draft: ["submitted"], [Symbol("submitted")]: ["approved"] }'),
    ).toEqual([
      ["schema/keyword-unusable", `${SAID}it is "an object with a key that is a symbol".`],
    ]);
  });

  it("goes on reading every object that JSON writes as it is", async () => {
    const pairs = JSON.stringify([{ from: "draft", to: "submitted" }]);

    expect(
      await saidOf("moves-frozen", 'Object.freeze({ draft: Object.freeze(["submitted"]) })'),
    ).toEqual([["read", pairs]]);
    expect(
      await saidOf("moves-bare", 'Object.assign(Object.create(null), { draft: ["submitted"] })'),
    ).toEqual([["read", pairs]]);
    // One table for the words and the moves, a word with nothing after it
    // among them: what a team would write.
    expect(
      await saidOf(
        "moves-shared",
        '{ draft: ["submitted"], submitted: [], approved: [] } as const',
      ),
    ).toEqual([["read", pairs]]);
    // Said and empty is a rule: a record never leaves the word it starts as.
    expect(await saidOf("moves-none", "{}")).toEqual([["read", "[]"]]);
    // And not said is no keyword at all.
    expect(await saidOf("moves-unsaid", "undefined")).toEqual([["read", undefined]]);
    // What `import * as MOVES from "./moves.mjs"` gives: a table with a symbol
    // among its keys that nobody wrote, and that is not enumerable.
    expect(
      await saidOf(
        "moves-module",
        'Object.defineProperty({ draft: ["submitted"] }, Symbol.toStringTag, { value: "Module" })',
      ),
    ).toEqual([["read", pairs]]);
  });

  // The other keywords hold a word each, and a wrong word of either is refused.
  // What JSON leaves out took the keyword with it, so nobody refused anything:
  // the server filled no field and the reference was plain text.
  it("is refused under the other keywords too, and under one that is misspelt", async () => {
    const codesOf = (name: string, metadata: string): Promise<readonly (readonly string[])[]> =>
      inScratch(
        name,
        [
          'import { z } from "zod";',
          "",
          "export const Claim = z.object({",
          "  title: z.string().min(1),",
          `  by: z.string().readonly().meta(${metadata} as never),`,
          "});",
          "",
        ].join("\n"),
        async (file) => {
          const read = await fromZodModule(file);

          return read.kind === "failed"
            ? read.diagnostics.map((diagnostic) => [diagnostic.code, diagnostic.message])
            : [["read", JSON.stringify(fieldOf(read.value.form, "by").caller)]];
        },
      );
    const [caller, symbol, reference, misspelt, right] = await Promise.all([
      codesOf("caller-function", '{ "x-formation-caller": () => "creator" }'),
      codesOf("caller-symbol", '{ "x-formation-caller": Symbol("creator") }'),
      codesOf("reference-function", '{ "x-formation-references": () => "Customer" }'),
      codesOf("misspelt-function", '{ "x-formation-mvoes": () => ({}) }'),
      codesOf("caller-word", '{ "x-formation-caller": "creator" }'),
    ]);

    expect([caller, symbol, reference].map((said) => said.map(([code]) => code))).toEqual([
      ["schema/keyword-unusable"],
      ["schema/keyword-unusable"],
      ["schema/keyword-unusable"],
    ]);
    expect(caller[0]?.[1]).toContain('here it is ["a function"]');
    expect(symbol[0]?.[1]).toContain('here it is ["a symbol"]');
    expect(reference[0]?.[1]).toContain('here it is ["a function"]');
    expect(misspelt.map(([code]) => code)).toEqual(["schema/keyword-unknown"]);
    expect(right).toEqual([["read", '"creator"']]);
  });
});

// Zod describes `.catch()` by writing the caught value over `default`. A
// default is what a missing value becomes, and with `.default()` inside the
// catch that is not the caught value. The reading matters most for a record's
// state, whose default is the word every record starts as: read from the
// catch, records would start at the word a broken value falls back to.
describe("the default of a field of a Zod schema that catches", () => {
  const caught = [
    'import { z } from "zod";',
    "",
    "export const Claim = z.object({",
    "  title: z.string().min(1),",
    '  both: z.enum(["draft", "submitted", "void"]).default("draft").catch("void"),',
    '  said: z.enum(["draft", "submitted", "void"]).default("draft").catch("void").meta({ "x-formation-moves": { draft: ["submitted"] } }),',
    '  alone: z.enum(["draft", "submitted", "void"]).catch("void"),',
    '  outside: z.enum(["draft", "submitted", "void"]).catch("void").default("draft"),',
    '  absent: z.string().optional().catch("fallback"),',
    "});",
    "",
  ].join("\n");

  it("is what the validator fills a missing value with, not what it falls back to", () =>
    inScratch("caught", caught, async (file) => {
      const read = await fromZodModule(file);

      if (read.kind === "failed") {
        throw new Error(read.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
      }

      const stated = (name: string): unknown => fieldOf(read.value.form, name).defaultValue;

      expect(stated("both")).toBe("draft");
      expect(stated("said")).toBe("draft");
      expect(fieldOf(read.value.form, "said").moves).toEqual([{ from: "draft", to: "submitted" }]);
      // Nothing else fills it, so the caught value is what a missing one becomes.
      expect(stated("alone")).toBe("void");
      expect(stated("outside")).toBe("draft");
      // A missing value is allowed and stays missing: nothing is filled in.
      expect(stated("absent")).toBeUndefined();
    }));
});
