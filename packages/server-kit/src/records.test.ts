import type { FieldNode, FieldShape } from "@formationjs/core";
import type {
  Access,
  RecordRules,
  RecordScopes,
  RecordsStated,
  Resource,
  ResourceOptions,
} from "@formationjs/resource";
import { referenceTarget, resolveRecords, resourceFromForm } from "@formationjs/resource";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { hiddenWithin } from "../../framework-react/src/said-twice.test-kit.js";
import { emitServerKit } from "./emit-server-kit.js";
import { asksWho, keptOf, replaces } from "./records.js";

// What is kept of a resource's rules, as a table: which rule ends up where,
// and which of them takes the unasked replace off a repository. Everything
// generated for a rule is generated from this one reading, so a row that came
// out wrong here would be wrong in both repositories and the handlers at once,
// and agree with itself everywhere a test of them looked.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "readOnly" | "references" | "caller">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const names: FieldShape = { kind: "array", of: text };

const made = (
  name: string,
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }

  return outcome.value;
};

const noteFields = [
  field("text", text),
  field("editors", names),
  field("author", text, { readOnly: true, caller: "creator" }),
];
const note = made("Note", noteFields);
// The same with nobody's name in it, and one that cannot be deleted.
const plain = made("Plain", [field("text", text)]);
const kept = made("Note", noteFields, { operations: ["list", "read", "create", "update"] });
// A thread not every caller is given, and two things that name one: in a
// field a client writes, and in a field only the server fills.
const thread = made("Thread", [field("title", text), field("members", names)]);
const pointed = referenceTarget(thread);
const label = made(
  "Label",
  [field("code", text), field("threadId", uuid, { references: { resource: "Thread" } })],
  { others: [pointed] },
);
const filed = made(
  "Filed",
  [
    field("code", text),
    field("threadId", uuid, { readOnly: true, references: { resource: "Thread" } }),
  ],
  { others: [pointed] },
);
const HIDDEN: RecordsStated = { resource: thread, rules: { read: "members", write: "all" } };

const signedIn = (resource: Resource): Access =>
  Object.fromEntries(resource.operations.map((operation) => [operation, { kind: "signed-in" }]));

/** A resource's rules as a config states them, resolved as `sync` resolves them. */
const scopesOf = (
  resource: Resource,
  rules: RecordRules | undefined,
  others: readonly RecordsStated[] = [],
): RecordScopes | undefined => {
  const resolved = resolveRecords({ resource, rules, access: signedIn(resource) }, others);

  if (resolved.kind === "refused") {
    throw new Error(resolved.problems.map((problem) => problem.message).join("; "));
  }

  return resolved.records;
};

const AUTHOR = { kind: "caller-field", field: "author" };
const EDITORS = { kind: "list-field", field: "editors" };

describe("keptOf", () => {
  it("is nothing for a resource no rule narrows and nobody's name is written into", () => {
    expect(keptOf(plain, undefined)).toBeUndefined();
    expect(keptOf(plain, scopesOf(plain, { read: "all", write: "all" }))).toBeUndefined();
    expect(replaces(undefined, plain)).toBe(true);
    expect(asksWho(undefined)).toEqual({
      list: false,
      read: false,
      create: false,
      revise: false,
      remove: false,
    });
  });

  // Each row: the rules, then what is kept of reading, replacing and deleting,
  // then whether the repository still has the replace that is shown nothing.
  it.each<
    readonly [
      string,
      RecordRules | undefined,
      Readonly<{ read: unknown; update: unknown; delete: unknown }>,
      boolean,
    ]
  >([
    ["nothing said", undefined, { read: undefined, update: undefined, delete: undefined }, true],
    [
      "everything said to be everybody's",
      { read: "all", write: "all" },
      { read: undefined, update: undefined, delete: undefined },
      true,
    ],
    [
      "both writes its maker's",
      { read: "all", write: "author" },
      { read: undefined, update: AUTHOR, delete: AUTHOR },
      false,
    ],
    [
      "each write by a rule of its own",
      { read: "all", update: "author", delete: "editors" },
      { read: undefined, update: AUTHOR, delete: EDITORS },
      false,
    ],
    [
      "only the delete",
      { read: "all", update: "all", delete: "author" },
      { read: undefined, update: undefined, delete: AUTHOR },
      // Nothing is asked before a replace, so the replace stays.
      true,
    ],
    [
      "only the replace",
      { read: "all", update: "editors", delete: "all" },
      { read: undefined, update: EDITORS, delete: undefined },
      false,
    ],
    [
      "only who reads",
      { read: "editors", write: "all" },
      { read: EDITORS, update: undefined, delete: undefined },
      // A record may be somebody else's: it is found as its caller's first.
      false,
    ],
    [
      "who reads, and a replace by another rule",
      { read: "editors", update: "author", delete: "all" },
      { read: EDITORS, update: AUTHOR, delete: undefined },
      false,
    ],
    [
      "who reads, and a delete by another rule",
      { read: "editors", update: "all", delete: "author" },
      { read: EDITORS, update: undefined, delete: AUTHOR },
      false,
    ],
  ])("keeps each rule where it was stated: %s", (_what, rules, expected, replaced) => {
    const found = keptOf(note, scopesOf(note, rules));

    expect(found).toMatchObject({ ...expected, seen: [] });
    // Who made a note is written from who is calling, whatever the rules are.
    expect(found?.stamps.map((stamp) => stamp.name)).toEqual(["author"]);
    expect(replaces(found, note)).toBe(replaced);
  });

  it("takes the replace away where a field of the resource is a record's state, with no rule at all", () => {
    // Whether a write is a move there is, is asked of the word a record
    // holds: a replace that is shown nothing would put any word over any.
    const moving = { ...plain, moves: { field: "status", start: "a", words: ["a"], moves: [] } };

    expect(replaces(undefined, moving)).toBe(false);
    expect(replaces(keptOf(note, scopesOf(note, { read: "all", write: "all" })), moving)).toBe(
      false,
    );
    // And it is a method still, to the character, for every resource with none.
    expect(replaces(undefined, { ...plain })).toBe(true);
  });

  it("keeps no rule for an operation the resource does not have", () => {
    const found = keptOf(
      kept,
      scopesOf(kept, { read: "all", update: "author", delete: "editors" }),
    );

    expect(found).toMatchObject({ update: AUTHOR, delete: undefined });
  });

  it("asks of a field a client writes whether its caller is given the record, and takes the replace away", () => {
    const found = keptOf(label, scopesOf(label, { read: "all", write: "all" }, [HIDDEN]));

    expect(found).toMatchObject({ read: undefined, update: undefined, delete: undefined });
    expect(found?.seen.map((seen) => seen.field)).toEqual(["threadId"]);
    expect(replaces(found, label)).toBe(false);
    expect(asksWho(found)).toEqual({
      list: false,
      read: false,
      create: true,
      revise: true,
      remove: false,
    });
  });

  it("asks nothing of a field only the server fills: no request named the record", () => {
    // The rules know of the field (`seen`), and `sync` says so in a warning.
    // Nothing generated asks about it, since nothing a caller sends is in it.
    const scopes = scopesOf(filed, { read: "all", write: "all" }, [HIDDEN]);

    expect(scopes?.seen.map((seen) => seen.field)).toEqual(["threadId"]);
    expect(keptOf(filed, scopes)).toBeUndefined();
  });
});

// ---- What is generated from it ---------------------------------------------

const filesOf = (resource: Resource, rules: RecordRules): ReadonlyMap<string, string> => {
  const records = scopesOf(resource, rules);

  return new Map(
    emitServerKit({
      resource,
      schemaModule: "schema",
      schemaExport: "schema",
      schemaOrigin: "generated",
      guard: {
        access: signedIn(resource),
        challenge: "Bearer",
        ...(records === undefined ? {} : { records }),
      },
    }).files.map((file) => [file.path, file.content]),
  );
};

/** Generated text with its line breaks and indents as single spaces: it is not yet formatted, and is asked what it says. */
const flat = (source: string): string => source.replace(/\s+/g, " ");

describe("the handlers of a resource with a rule for a write", () => {
  it("asks whose a record is inside the revise, where every caller may read it", () => {
    const handlers = filesOf(note, { read: "all", write: "author" }).get("handlers.ts") ?? "";

    // No rule for reading, so the record is found by anybody, and whose it is
    // to change is the only thing between a caller and somebody else's note.
    // Asked of the record the write is then made over, and by no other way in.
    expect(handlers).toContain(
      'if (!writableBy(current, subject)) return { kind: "refuse", refusal: notTheirs(caller) };',
    );
    expect(handlers).not.toContain("repository.update(");
    expect(handlers).toContain("!removableBy(current, subject)");
  });

  it("asks whose a record is to delete where it is anybody's to replace", () => {
    const handlers =
      filesOf(note, { read: "all", update: "all", delete: "author" }).get("handlers.ts") ?? "";

    expect(handlers).toContain("!removableBy(current, subject)");
    expect(handlers).toContain("const removableBy = (record: Note, subject: string): boolean =>");
    // And nothing of a replace, which is as it was.
    expect(handlers).not.toContain("writableBy");
    expect(handlers).toContain("repository.update(");
  });

  it("asks each write by its own rule", () => {
    const handlers =
      filesOf(note, { read: "all", update: "author", delete: "editors" }).get("handlers.ts") ?? "";

    expect(flat(handlers)).toContain(
      "const writableBy = (record: Note, subject: string): boolean => record.author === subject;",
    );
    expect(flat(handlers)).toContain(
      "const removableBy = (record: Note, subject: string): boolean => record.editors.includes(subject);",
    );
  });

  // One handler of the generated module, from its name to the next one's:
  // which rule each asks is said in its own body, and a line found anywhere
  // in the module would be found in another handler's as readily. The last
  // of them runs on to what makes the handlers, which asks no rule.
  const handlerOf = (handlers: string, name: string): string => {
    const from = handlers.indexOf(`${name}: async (`);
    const after = ["createFromCsv", "update", "revise", "remove"]
      .map((next) => handlers.indexOf(`${next}: async (`, from + 1))
      .filter((at) => at > from);

    return from === -1 ? "" : handlers.slice(from, Math.min(handlers.length, ...after));
  };

  it("asks an update by the rule for an update, and a delete by the rule for a delete", () => {
    const handlers =
      filesOf(note, { read: "all", update: "author", delete: "editors" }).get("handlers.ts") ?? "";
    const [update, revise, remove] = ["update", "revise", "remove"].map((name) =>
      handlerOf(handlers, name),
    );

    // A PUT and a PATCH are each a write of their own, with a check of their
    // own: one that asked the other write's rule lets an editor rewrite a
    // note that is its author's alone.
    [update, revise].forEach((handler) => {
      expect(handler).toContain("!writableBy(current, subject)");
      expect(handler).not.toContain("removableBy");
    });
    expect(remove).toContain("!removableBy(current, subject)");
    expect(remove).not.toContain("writableBy");

    // And where only one of the two has a rule, it is still asked where it
    // is the rule, and nowhere else.
    const authored =
      filesOf(note, { read: "all", update: "author", delete: "all" }).get("handlers.ts") ?? "";

    expect(handlerOf(authored, "update")).toContain("!writableBy(current, subject)");
    expect(handlerOf(authored, "revise")).toContain("!writableBy(current, subject)");
    expect(authored).not.toContain("removableBy");
  });

  it("makes a record for whoever sends it and holds its list to its length, as a body and as a row of a file", () => {
    const bounded = made("Thread", [
      field("title", text),
      field("members", { ...names, max: { value: 20 } }),
    ]);
    const rules = { read: "members", write: "all" };
    const handlers = filesOf(bounded, rules).get("handlers.ts") ?? "";
    const [create, fromCsv] = ["create", "createFromCsv"].map((name) => handlerOf(handlers, name));

    // Whoever creates is put in the list after the validator has passed the
    // body, so the list is asked again how many it names: in each of the two
    // places a record is made, since a row of a file is a create.
    [create, fromCsv].forEach((handler) => {
      expect(handler).toContain("const input = withCaller(parsed.data, subject);");
      expect(handler).toContain("...overfull(input)");
    });
    // And what is stored is that record, and not the body as it was parsed:
    // the line that makes `input` is no use if `parsed.data` is handed on.
    // The negative is asked of the row's handler alone. An update further
    // down the module hands on its own `parsed.data`, and should.
    expect(fromCsv).toContain(": { input };");
    expect(fromCsv).not.toContain("input: parsed.data");
    expect(create).toMatch(/repository\.create\((subject, )?input\)/);

    // A list with no limit has none to pass, and is still made for its sender.
    const unbounded = filesOf(thread, rules).get("handlers.ts") ?? "";

    expect(unbounded).not.toContain("overfull");
    expect(handlerOf(unbounded, "createFromCsv")).toContain(
      "const input = withCaller(parsed.data, subject);",
    );
  });

  it("turns away a caller whose name storage would not hand back as it is", async () => {
    const handlers = filesOf(note, { read: "all", write: "author" }).get("handlers.ts") ?? "";
    const declared = handlers.slice(
      handlers.indexOf("const subjectOf = "),
      handlers.indexOf(": undefined;", handlers.indexOf("const subjectOf = ")),
    );

    // Written as escapes, not as the characters: a mark of a byte order at
    // the start of the source would be read as one.
    expect(declared).toContain("!/^\\uFEFF|\\u0000|\\p{Cs}/u.test(caller.subject)");

    // And run: the function as it is written, over names.
    const { outputText } = ts.transpileModule(
      `type Caller = { kind: string; subject: string };\nexport ${declared}: undefined;\n`,
      { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
    );
    const { subjectOf } = (await import(
      /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
    )) as Readonly<{ subjectOf: (caller: unknown) => string | undefined }>;
    const named = (subject: string): string | undefined =>
      subjectOf({ kind: "identified", subject });

    expect(named("alice")).toBe("alice");
    // U+FEFF first is what a reader of text takes for the mark of a byte
    // order and leaves out. Anywhere else it is a character like another.
    expect(named("\ufeffalice")).toBeUndefined();
    expect(named("ali\ufeffce")).toBe("ali\ufeffce");
    expect(named("")).toBeUndefined();
    expect(named("ali\u0000ce")).toBeUndefined();
    expect(named("alice\ud83d")).toBeUndefined();
    expect(named("a".repeat(513))).toBeUndefined();
    expect(subjectOf({ kind: "anonymous", subject: "alice" })).toBeUndefined();
  });
});

describe("a repository whose records are somebody's to delete", () => {
  const RULES: RecordRules = { read: "all", update: "all", delete: "editors" };
  const repository = filesOf(note, RULES).get("repository.ts") ?? "";

  it("is not the repository of a resource with no rule", () => {
    const ruleless = filesOf(note, { read: "all", write: "all" }).get("repository.ts") ?? "";

    expect(ruleless).not.toContain("NoteLeave");
    expect(ruleless).toContain("parting?: NoteParting<Refusal>");
    expect(repository).toContain("declare const leave: unique symbol;");
    expect(repository).toContain("export type NoteLeave = Readonly<{ [leave]: true }>;");
    expect(repository).toContain("parting: NoteParting<Refusal>");
    expect(repository).not.toContain("parting?:");
  });

  // A remove of a project's own, compiled against the generated types: what
  // the compiler says of it, as sentences.
  const types = repository.slice(
    repository.indexOf("declare const leave: unique symbol;"),
    repository.indexOf("/**", repository.indexOf("export type NoteRemoval<Refusal> =")),
  );
  const member = /^\s*remove: [^;]*;$/m.exec(repository)?.[0] ?? "";
  const faultsOf = (body: string): readonly string[] => {
    const name = "repository.ts";
    const source = [
      "type Note = Readonly<{ id: string; editors: readonly string[] }>;",
      "type NoteKey = string;",
      types,
      `type Removing = Readonly<{\n${member}\n}>;`,
      "declare const held: Note;",
      "declare const other: Note;",
      "declare const table: Map<string, Note>;",
      "declare const pocket: { leave: NoteLeave | undefined };",
      `export const repository: Removing = { ${body} };`,
      "",
    ].join("\n");
    const host = ts.createCompilerHost({});
    const program = ts.createProgram({
      rootNames: [name],
      options: {
        strict: true,
        noUncheckedIndexedAccess: true,
        exactOptionalPropertyTypes: true,
        noEmit: true,
        types: [],
        target: ts.ScriptTarget.ES2022,
      },
      host: {
        ...host,
        fileExists: (path) => path === name || host.fileExists(path),
        readFile: (path) => (path === name ? source : host.readFile(path)),
        getSourceFile: (path, languageVersion) =>
          path === name
            ? ts.createSourceFile(path, source, languageVersion, true)
            : host.getSourceFile(path, languageVersion),
      },
    });

    return ts
      .getPreEmitDiagnostics(program)
      .map((fault) => ts.flattenDiagnosticMessageText(fault.messageText, " "));
  };

  it("cannot be written to remove a record without asking whose it is", () => {
    // The rule for a delete is asked by `parting`, which the handlers hand
    // over. It was an argument a repository could leave unread, and one of a
    // project's own that did compiled and removed anybody's records. So what
    // `parting` answers with is the only thing `removed` can be made of, and
    // a remove that never asked has nothing to make it from.
    expect(member).toContain("parting: NoteParting<Refusal>");
    // One that asks, and passes on what it was answered with.
    expect(
      faultsOf(
        `remove: async (_id, parting) => {
          const parted = await parting(held);

          return parted.kind === "remove"
            ? { kind: "removed", leave: parted.leave }
            : { kind: "refused", refusal: parted.refusal };
        }`,
      ),
    ).toEqual([]);
    // One that does not: it has no leave to answer with.
    const ignoring = faultsOf('remove: async (_id) => ({ kind: "removed" })');

    expect(ignoring).toHaveLength(1);
    expect(ignoring[0]).toContain("'leave' is missing");
    // Nor can it make one up: the brand is a symbol nothing can name.
    expect(faultsOf('remove: async (_id) => ({ kind: "removed", leave: {} })').join(" ")).toContain(
      "Property '[leave]' is missing",
    );
  });

  it("is held by the type to that and no more: what stays the repository's to get right", () => {
    // Pinned as compiling, each of them wrong. A leave says that `parting`
    // agreed, and not about which record or when, so the type does not hold
    // the order, the record or the version. The README and the generated
    // comment say so; should one of these stop compiling, they say too
    // little, and should the list grow, they say too much.
    const passingOn = `return parted.kind === "remove"
            ? { kind: "removed", leave: parted.leave }
            : { kind: "refused", refusal: parted.refusal };`;
    const admitted: Readonly<Record<string, string>> = {
      "deletes, answers that there was nothing, and never asks": `remove: async (id) => {
          table.delete(id);

          return { kind: "missing" };
        }`,
      "deletes first and asks after": `remove: async (id, parting) => {
          table.delete(id);

          const parted = await parting(held);

          ${passingOn}
        }`,
      "asks about one record and deletes another": `remove: async (id, parting) => {
          const parted = await parting(other);

          table.delete(id);

          ${passingOn}
        }`,
      "asks, and then deletes by key whatever the record has become": `remove: async (id, parting) => {
          const parted = await parting(held);

          if (parted.kind === "remove") table.delete(id);

          ${passingOn}
        }`,
      "answers with a leave kept from another record": `remove: async (id, parting) => {
          const kept = pocket.leave;

          if (kept !== undefined) {
            table.delete(id);

            return { kind: "removed", leave: kept };
          }

          const parted = await parting(held);

          ${passingOn}
        }`,
    };

    expect(
      Object.fromEntries(Object.entries(admitted).map(([what, body]) => [what, faultsOf(body)])),
    ).toEqual(Object.fromEntries(Object.keys(admitted).map((what) => [what, []])));
  });
});

// What a revise and a remove are refused with is a type parameter, and within
// its reach no other type has its name. It was `Refusal` whatever the resource
// was called, so the repository of a resource of that name had no name to say
// its record by there. Neither it nor the handlers over it compiled.
describe("the repository of a resource called Refusal", () => {
  const refusal = made("Refusal", noteFields);

  it.each<readonly [string, RecordRules]>([
    ["with a rule for each write", { read: "all", update: "author", delete: "editors" }],
    ["with none", { read: "all", write: "all" }],
  ])("can say its record wherever a write may be refused, %s", (_, rules) => {
    const repository = filesOf(refusal, rules).get("repository.ts") ?? "";

    expect(repository).toContain("export type RefusalChange<Refused> = (\n  current: Refusal,\n");
    expect(repository).toContain("export type RefusalParting<Refused> = (\n  current: Refusal,\n");
    expect(hiddenWithin(repository, "repository.ts")).toEqual([]);
  });

  it("hides nothing for any other resource, and calls the parameter what it did", () => {
    const repository = filesOf(note, { read: "all", write: "all" }).get("repository.ts") ?? "";

    expect(repository).toContain("export type NoteChange<Refusal> = (\n  current: Note,\n");
    expect(repository).not.toContain("Refused");
    expect(hiddenWithin(repository, "repository.ts")).toEqual([]);
  });
});
