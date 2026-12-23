import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import type { GeneratedFile } from "@formationjs/core";
import type { ProjectConfig } from "@formationjs/project";
import type { ApiFrameworkId } from "@formationjs/registry";
import { isReservedName } from "@formationjs/resource";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { Gen } from "./kit.js";
import { casesOf, derive, holds, oneOf, sometimes } from "./kit.js";
import { unreadable } from "./made.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * Keeping: which of a resource's records a caller is given.
 *
 * A rule under `records` is a promise that a caller learns nothing of a record
 * that is not theirs, and in a database it is kept by a clause in a statement.
 * The promise is as good as the one statement that was written without the
 * clause: a count that counts every row, a delete that needs only a key. The
 * tests beside the emitter read the statements of the schemas somebody thought
 * of. This reads the statements of all of them, whatever the schema's fields
 * are called and whichever operations it has, since each of those changes
 * which statements are written: one for every order a list can be asked for,
 * one for every way a record is written.
 *
 * What is held is that the clause is *there*, in every statement, with a
 * parameter that is nobody else's. That the clause is the right one, and that
 * a server built from these files answers a stranger as if the record did not
 * exist, is asked of a running one: by a created project's own tests
 * (`which records a caller is given`), which `scripts/golden-app.mjs` runs
 * with four faults planted to see them fail.
 */

const directory = mkdtempSync(join(tmpdir(), "formation-laws-keeping-"));

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => rmSync(directory, { recursive: true, force: true }));

// ---- Projects with rules ----------------------------------------------------

// The names a rule's field may have: an ordinary one, and the ones that are
// somebody's trouble in a statement or in a line of TypeScript (a word the
// language keeps, a quote, a space, a name the routes keep for themselves).
// Three lists that share no name, so that the three fields of one resource
// are three fields. None is one of `anySchema`'s own ordinary names: the
// schema's field of that name is replaced by the rule's.
const LISTS = ["members", "sharedWith", "bed-number", "class", 'quo"te', "limit"] as const;
const STAMPS = ["author", "madeBy", "default", "with space", "naïve", "record"] as const;
const POINTERS = ["threadId", "in-thread", "client", "key", "back\\slash", "page"] as const;

type Stated = Readonly<{ read: string; update: string; delete: string }>;

type Ruled = Readonly<{
  api: ApiFrameworkId;
  thread: JsonSchema;
  message: JsonSchema;
  operations: readonly string[] | undefined;
  /** The fields a rule can name, and the rules: `read` of a message may be its pointer. */
  names: Readonly<{
    thread: Readonly<{ list: string; stamp: string }>;
    message: Readonly<{ list: string; stamp: string; pointer: string; again: string | undefined }>;
  }>;
  rules: Readonly<{ thread: Stated; message: Stated }>;
}>;

const ALL = "all";

/** A schema with these properties over its own, each required, and no `id`: the key is the server's. */
const withFields = (schema: JsonSchema, title: string, fields: JsonSchema): JsonSchema => {
  const properties = Object.fromEntries(
    Object.entries((schema["properties"] ?? {}) as JsonSchema).filter(([name]) => name !== "id"),
  );
  const required = ((schema["required"] ?? []) as readonly string[]).filter(
    (name) => name !== "id" && !(name in fields),
  );

  return {
    ...schema,
    title,
    properties: { ...properties, ...fields },
    required: [...required, ...Object.keys(fields)],
  };
};

const NAMES = { type: "array", items: { type: "string" } };
const STAMP = { type: "string", readOnly: true, "x-formation-caller": "creator" };
const pointerAt = (resource: string): JsonSchema => ({
  type: "string",
  format: "uuid",
  "x-formation-references": resource,
});

const OPERATIONS: readonly [readonly string[] | undefined, ...(readonly string[] | undefined)[]] = [
  undefined,
  undefined,
  ["list", "read"],
  ["list", "read", "create"],
  ["list", "read", "create", "update"],
  ["list", "read", "create", "delete"],
  ["read", "create", "update", "delete"],
];

/**
 * Two resources, the second pointing at the first, with a rule for each drawn
 * from everything a rule can be: a list of its own, the name of whoever made
 * it, the record it points at, or every record said aloud.
 */
const anyRuled: Gen<Ruled> = (seed, size) => {
  const pick = <T>(values: readonly [T, ...T[]], part: number): T =>
    oneOf(values)(derive(seed, part), size);
  const thread = { list: pick(LISTS, 1), stamp: pick(STAMPS, 2) };
  const message = {
    list: pick(LISTS, 3),
    stamp: pick(STAMPS, 4),
    pointer: pick(POINTERS, 5),
    // A message that answers another: a field that points at its own resource.
    again: sometimes(40)(derive(seed, 6), size) ? "replyTo" : undefined,
  };
  const threadRead = pick([thread.list, thread.list, thread.stamp, ALL], 7);
  const own = (names: Readonly<{ list: string; stamp: string }>, part: number): string =>
    pick([names.list, names.stamp, ALL], part);
  // Through the thread only where a thread is somebody's: sync refuses a rule
  // that reads as one that hides records and hides none.
  const messageRead =
    threadRead === ALL
      ? own(message, 8)
      : pick([message.pointer, message.pointer, message.list, message.stamp, ALL], 8);

  return {
    api: pick(["hono", "express", "fastify"], 9),
    thread: withFields(anySchema(derive(seed, 10), size), "Thread", {
      [thread.list]: NAMES,
      [thread.stamp]: STAMP,
    }),
    message: {
      ...withFields(anySchema(derive(seed, 11), size), "Message", {
        [message.list]: NAMES,
        [message.stamp]: STAMP,
        [message.pointer]: pointerAt("Thread"),
      }),
      ...(message.again === undefined
        ? {}
        : {
            properties: {
              ...(withFields(anySchema(derive(seed, 11), size), "Message", {
                [message.list]: NAMES,
                [message.stamp]: STAMP,
                [message.pointer]: pointerAt("Thread"),
              })["properties"] as JsonSchema),
              [message.again]: pointerAt("Message"),
            },
          }),
    },
    operations: pick(OPERATIONS, 12),
    names: { thread, message },
    rules: {
      thread: { read: threadRead, update: own(thread, 13), delete: own(thread, 14) },
      message: { read: messageRead, update: own(message, 15), delete: own(message, 16) },
    },
  };
};

const configOf = (
  ruled: Ruled,
  records: (rules: Stated) => Stated | undefined = (rules) => rules,
): ProjectConfig => ({
  server: {
    api: ruled.api,
    db: "postgres",
    client: "fetch",
    auth: "oidc",
    out: "src/resources",
    app: "src/app.ts",
    openapi: "/openapi.json",
  },
  resources: (["thread", "message"] as const).map((name) => {
    const stated = records(ruled.rules[name]);

    return {
      schema: `schemas/${name}.json`,
      access: { read: "signed-in", write: "signed-in" },
      ...(ruled.operations === undefined ? {} : { operations: ruled.operations }),
      ...(stated === undefined ? {} : { records: stated }),
    };
  }),
});

/** What a project of these two schemas is generated as, or nothing where a schema cannot be generated from. */
const generated = async (
  ruled: Pick<Ruled, "thread" | "message">,
  config: ProjectConfig,
): Promise<readonly GeneratedFile[] | undefined> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/thread.json"), JSON.stringify(ruled.thread));
  writeFileSync(join(root, "schemas/message.json"), JSON.stringify(ruled.message));

  const outcome = await generateProject(config, root);

  rmSync(root, { recursive: true, force: true });

  return outcome.kind === "ok" ? outcome.value.files : undefined;
};

// ---- The statements of a file -----------------------------------------------

/** Every string a value holds, however deep: a statement, or a list or a table of them. */
const stringsIn = (value: unknown): readonly string[] =>
  typeof value === "string"
    ? [value]
    : typeof value === "object" && value !== null
      ? Object.values(value).flatMap(stringsIn)
      : [];

/**
 * Every statement a generated repository would send a database, as the text
 * that would be sent.
 *
 * By running the module's own constants and not by reading them: a statement
 * is written with its list of columns set in, and the statements a list is
 * ordered by are put together by a function of the module's, so the text of
 * the file is not the text of any statement. Only what the module declares for
 * itself is run, which is every statement and nothing that needs a database.
 */
const statementsOf = (content: string): readonly string[] => {
  const source = ts.createSourceFile("repository.ts", content, ts.ScriptTarget.ES2022, true);
  const own = source.statements
    .filter(ts.isVariableStatement)
    .filter(
      (statement) =>
        !(statement.modifiers ?? []).some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        ),
    );
  const names = own.flatMap((statement) =>
    statement.declarationList.declarations.flatMap((declaration) =>
      ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
    ),
  );
  const { outputText } = ts.transpileModule(
    `${own.map((statement) => statement.getText(source)).join("\n")}\n[${names.join(", ")}]`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
  );

  return stringsIn(runInNewContext(outputText)).filter((text) =>
    /^\s*(?:select|insert|update|delete|with)\b/.test(text),
  );
};

// A name as a statement writes it: in quotes, a quote inside it doubled.
const NAME = `"(?:[^"]|"")+"`;

/** A rule by a field of the row's own, as a statement says it: whose subject, in which column. */
const ownClause = (row: string, kind: "list" | "stamp"): string =>
  kind === "list"
    ? `\\$(\\d+)::text = any\\(${row}\\.(${NAME})\\)`
    : `${row}\\.(${NAME}) = \\$(\\d+)::text`;

const kindOf = (
  names: Readonly<{ list: string; stamp: string }>,
  rule: string,
): "list" | "stamp" | undefined =>
  rule === names.list ? "list" : rule === names.stamp ? "stamp" : undefined;

/**
 * The rule a resource's `read` states, as a statement says it of a row it
 * calls `row`: the table's own rows, or the row a write names. Nothing where
 * every record is every caller's.
 */
const ruleOn = (ruled: Ruled, name: "thread" | "message", row: string): string | undefined => {
  const read = ruled.rules[name].read;
  const own = kindOf(ruled.names[name], read);
  const theirs = kindOf(ruled.names.thread, ruled.rules.thread.read);

  return own !== undefined
    ? ownClause(row, own)
    : name === "message" && read === ruled.names.message.pointer && theirs !== undefined
      ? `exists \\(select from "threads" as "formation:through" where "formation:through"\\.${NAME} = ${row}\\.${NAME} and ${ownClause('"formation:through"', theirs)}\\)`
      : undefined;
};

/** The clause every statement over a resource's rows has to hold: `ruleOn` its own table. */
const clauseOf = (ruled: Ruled, name: "thread" | "message"): RegExp | undefined => {
  const rule = ruleOn(ruled, name, `"${name}s"`);

  return rule === undefined ? undefined : new RegExp(rule, "g");
};

/**
 * What is wrong with how a statement asks about the record a write names:
 * every `exists` over a table of hidden records, read as `row`, has to hold
 * that table's rule about that row, next to the test of its key.
 *
 * The rule, and not the words an `exists` opens with. Those are there whether
 * or not anything is asked of the row found, and a statement that found the
 * row and asked nothing would store a record that points at somebody else's.
 */
const unasked = (
  ruled: Ruled,
  statement: string,
  name: "thread" | "message",
  row: string,
): readonly string[] => {
  const rule = ruleOn(ruled, name, row);

  if (rule === undefined) return [];

  const opening = `exists \\(select from "${name}s" as ${row} where `;
  // The key of the row found, held against what the write stores: a
  // parameter, or a column of the file the statement was sent.
  const keyed = `${row}\\.${NAME} = (?:\\$\\d+::\\w+|${NAME}\\.${NAME})`;
  const opened = statement.match(new RegExp(opening, "g")) ?? [];
  const ruledBy = statement.match(new RegExp(`${opening}${keyed} and ${rule}\\)`, "g")) ?? [];

  return [
    ...(opened.length === 0 ? [`"${name}s" unasked: ${statement}`] : []),
    ...(opened.length === ruledBy.length
      ? []
      : [`"${name}s" found and not asked whose, as ${row}: ${statement}`]),
  ];
};

/**
 * What is wrong with how a statement uses the parameter its clause reads the
 * caller from, and with where the clause stands.
 */
const misused = (statement: string, clause: RegExp): readonly string[] => {
  const all = [...statement.matchAll(clause)];
  const found = all[0];
  const parameter = found?.slice(1).find((part) => /^\d+$/.test(part ?? ""));

  if (found === undefined || parameter === undefined) return [`no clause: ${statement}`];

  // A clause is one of the tests a row has to pass, every one of them: joined
  // by `and`. Beside an `or` it is a test a row can pass another way, and
  // `(true or <the clause>)` reads to a law that looks for the clause as a
  // statement that keeps it.
  const beside = all.filter((match) => {
    const before = statement.slice(0, match.index);
    const after = statement.slice(match.index + match[0].length);

    return /\bor[\s(]*$/.test(before) || /^[\s)]*or\b/.test(after);
  });

  if (beside.length > 0) return [`the clause is one side of an "or": ${statement}`];

  // Every place the parameter stands, with what follows it.
  const uses = [...statement.matchAll(new RegExp(`\\$${parameter}(?!\\d)(.{0,14})`, "g"))].map(
    (match) => match[1] ?? "",
  );

  // The caller is a parameter of their own, always read as text and never
  // asked whether it is blank: a filter is written `($n is null or ...)`, and
  // a subject that could be read that way is every record for nobody.
  return uses
    .filter((after) => !after.startsWith("::text") || after.startsWith("::text is null"))
    .map((after) => `$${parameter}${after}: ${statement}`);
};

// ---- The names a file leans on ----------------------------------------------

/** What a resource's name can look like by the time a generator sees it. */
const NAMEABLE = /^[A-Z][A-Za-z0-9]*$/;

const everyNode = (node: ts.Node): readonly ts.Node[] => [
  node,
  ...node.getChildren().flatMap(everyNode),
];

/**
 * Whether an identifier is looked up in scope where it stands. The right side
 * of `a.b` and the name of a property are not: nothing in scope can change
 * what they mean.
 */
const lookedUp = (node: ts.Identifier): boolean => {
  const parent = node.parent;

  return !(
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isMethodSignature(parent) && parent.name === node) ||
    (ts.isBindingElement(parent) && parent.propertyName === node) ||
    (ts.isImportSpecifier(parent) && parent.propertyName === node) ||
    (ts.isExportSpecifier(parent) && parent.propertyName === node)
  );
};

/**
 * The names a file looks up that a resource could be called and is not: its
 * own type parameters left out, and every name made from one of the two
 * resources' own (`ThreadKey`, `createMessageRoutes`).
 *
 * The same reading as `examples/golden-api/src/names.test.ts` gives the
 * committed modules. None of those has a rule, so a constant that is declared
 * only where there is one (`SEEN`) is a name that test never meets.
 */
const leanedOn = (file: GeneratedFile): readonly string[] => {
  const nodes = everyNode(
    ts.createSourceFile(file.path, file.content, ts.ScriptTarget.ES2022, true),
  );
  const bound = nodes.filter(ts.isTypeParameterDeclaration).map((node) => node.name.text);

  return nodes
    .filter(ts.isIdentifier)
    .filter(lookedUp)
    .map((node) => node.text)
    .filter(
      (name) =>
        NAMEABLE.test(name) &&
        !bound.includes(name) &&
        !["Thread", "Message"].some((owner) => name.includes(owner)),
    );
};

const fileOf = (files: readonly GeneratedFile[], path: string): string =>
  files.find((file) => file.path === path)?.content ?? "";

describe("which records a caller is given", () => {
  it("is asked in every statement over a resource's rows, of a parameter that is the caller's alone", async () => {
    await holds(anyRuled, async (ruled) => {
      const files = await generated(ruled, configOf(ruled));

      if (files === undefined) return;

      const wanting = (["thread", "message"] as const).flatMap((name) => {
        const clause = clauseOf(ruled, name);
        const statements = statementsOf(
          fileOf(files, `src/resources/${name}s/repository.postgres.ts`),
        );
        // A statement over the table's own rows: read from, written over or
        // removed. One that asks about another row by another name
        // (`from "threads" as "formation:seen"`) is held just below.
        const over = statements.filter((statement) =>
          new RegExp(`\\b(?:from|update) "${name}s"(?! as )`).test(statement),
        );

        return clause === undefined
          ? []
          : [
              ...(over.length === 0 ? [`no statement over ${name}s at all`] : []),
              ...over.flatMap((statement) => misused(statement, clause)),
            ];
      });

      expect(wanting).toEqual([]);
    });
  });

  it("is asked of every record a write names, in the statement that writes", async () => {
    await holds(anyRuled, async (ruled) => {
      const files = await generated(ruled, configOf(ruled));

      if (files === undefined) return;

      // The resources a field of a message names whose records are not every
      // caller's: its thread's, and its own where a message answers another.
      const hidden = [
        ...(ruled.rules.thread.read === ALL ? [] : (["thread"] as const)),
        ...(ruled.names.message.again === undefined || ruled.rules.message.read === ALL
          ? []
          : (["message"] as const)),
      ];
      const statements = statementsOf(
        fileOf(files, "src/resources/messages/repository.postgres.ts"),
      );
      const writes = statements.filter((statement) =>
        /^(?:insert into|update) "messages"/.test(statement),
      );
      const file = statements.filter((statement) => statement.startsWith('with "sent"'));
      const asks = (statement: string, row: string): readonly string[] =>
        hidden.flatMap((name) => unasked(ruled, statement, name, row));

      expect(writes.flatMap((statement) => asks(statement, '"formation:seen"'))).toEqual([]);
      // A file of records is one statement, which names what it reads `held`
      // and is handed the caller second, after the file.
      expect(
        file.flatMap((statement) => [
          ...asks(statement, '"held"'),
          ...(hidden.length === 0 || /\$2::text/.test(statement)
            ? []
            : [`no caller: ${statement}`]),
        ]),
      ).toEqual([]);
    });
  });

  it('is a law that can fail: a rule beside an "or", and a record found and not asked whose', () => {
    // What the two laws above would say of statements nobody generates. A law
    // that reads statements is only as good as what it would not let pass,
    // and each of these is a statement an earlier reading of it let pass.
    const ruled = casesOf(anyRuled).find(
      ({ value }) =>
        value.rules.thread.read === value.names.thread.list &&
        value.rules.message.read === value.names.message.pointer,
    )?.value;

    if (ruled === undefined)
      throw new Error("no case with a list on the thread and a message through it");

    const clause = clauseOf(ruled, "thread");
    const kept =
      'delete from "threads" where "id" = $1 and $2::text = any("threads"."members") returning "id"';

    if (clause === undefined) throw new Error("no clause");

    expect(misused(kept, clause)).toEqual([]);
    expect(misused('delete from "threads" where "id" = $1 returning "id"', clause)).toHaveLength(1);
    expect(
      misused(
        'delete from "threads" where "id" = $1 and (true or $2::text = any("threads"."members")) returning "id"',
        clause,
      ),
    ).toHaveLength(1);
    expect(
      misused(
        'delete from "threads" where "id" = $1 and ($2::text = any("threads"."members") or true) returning "id"',
        clause,
      ),
    ).toHaveLength(1);
    expect(
      misused(
        'delete from "threads" where "id" = $1 and ($2::text is null or $2::text = any("threads"."members")) returning "id"',
        clause,
      ),
    ).not.toEqual([]);

    const asked =
      'insert into "messages" ("thread_id") select $1 where ($1::uuid is null or exists (select from "threads" as "formation:seen" where "formation:seen"."id" = $1::uuid and $2::text = any("formation:seen"."members")))';

    expect(unasked(ruled, asked, "thread", '"formation:seen"')).toEqual([]);
    // The row is looked for, and nothing is asked of it.
    expect(
      unasked(
        ruled,
        'insert into "messages" ("thread_id") select $1 where ($1::uuid is null or exists (select from "threads" as "formation:seen" where "formation:seen"."id" = $1::uuid))',
        "thread",
        '"formation:seen"',
      ),
    ).toHaveLength(1);
    // Asked of one of two, in a file: each `exists` is held for itself.
    expect(
      unasked(
        ruled,
        'with "sent" as (select 1) select case when not exists (select from "threads" as "held" where "held"."id" = "sent"."thread_id" and $2::text = any("held"."members")) then 1 when not exists (select from "threads" as "held" where "held"."id" = "sent"."other_id") then 2 end from "sent"',
        "thread",
        '"held"',
      ),
    ).toHaveLength(1);
    expect(
      unasked(ruled, 'insert into "messages" default values', "thread", '"held"'),
    ).toHaveLength(1);
  });

  it("is written in TypeScript a compiler can read, whatever the fields a rule names are called", async () => {
    await holds(anyRuled, async (ruled) => {
      const files = (await generated(ruled, configOf(ruled))) ?? [];

      expect(
        files
          .filter((file) => /\.tsx?$/.test(file.path))
          .flatMap((file) => unreadable(file.path, file.content)),
      ).toEqual([]);
    });
  }, 120_000);

  it("leans on no name that a resource may still be called", async () => {
    // A resource called `SEEN` would have its record type in scope of the
    // module that declares a statement by that name. Such a name is refused
    // before anything is generated, from a list, and the list is right only
    // for as long as something reads the modules and says what is missing.
    //
    // The modules of a resource, which are the ones its record type is in
    // scope of. The app imports no record by its bare name, and a project's
    // own app module leans on names of its web framework that are not
    // refused; that is as it was, and is not asked here.
    await holds(
      anyRuled,
      async (ruled) => {
        const files = (await generated(ruled, configOf(ruled))) ?? [];

        expect(
          [
            ...new Set(
              files
                .filter(
                  (file) => file.path.endsWith(".ts") && file.path.startsWith("src/resources/"),
                )
                .flatMap(leanedOn),
            ),
          ].filter((name) => !isReservedName(name)),
        ).toEqual([]);
      },
      30,
    );
  }, 120_000);

  it("changes no file of a resource whose every record is said aloud to be every caller's", async () => {
    // What makes it safe to say `"all"` aloud in a project that already runs,
    // and what the examples that state no `records` rest on: a rule that
    // keeps nothing is generated as no rule is. The schemas here are without
    // the field the server signs, which is generated from whether there are
    // rules or not.
    await holds(
      anyRuled,
      async (ruled) => {
        const plain = {
          thread: withFields(ruled.thread, "Thread", { [ruled.names.thread.stamp]: NAMES }),
          message: withFields(ruled.message, "Message", { [ruled.names.message.stamp]: NAMES }),
        };
        const [aloud, unsaid] = await Promise.all([
          generated(
            plain,
            configOf(ruled, () => ({ read: ALL, update: ALL, delete: ALL })),
          ),
          generated(
            plain,
            configOf(ruled, () => undefined),
          ),
        ]);
        const resources = (files: readonly GeneratedFile[] | undefined): readonly GeneratedFile[] =>
          (files ?? []).filter((file) => file.path.startsWith("src/resources/"));

        expect(aloud === undefined).toBe(unsaid === undefined);
        expect(resources(aloud)).toEqual(resources(unsaid));
      },
      30,
    );
  });

  it("is held against projects that are generated, most of them with a rule that hides something", () => {
    // The laws above pass over a project that cannot be generated, and say
    // nothing of a resource whose records are everybody's. Were that most of
    // them, they would be laws about very little.
    const cases = casesOf(anyRuled);
    const hiding = cases.filter(
      ({ value }) => value.rules.thread.read !== ALL || value.rules.message.read !== ALL,
    );
    const through = cases.filter(
      ({ value }) => value.rules.message.read === value.names.message.pointer,
    );

    expect(hiding.length).toBeGreaterThan(cases.length * 0.7);
    expect(through.length).toBeGreaterThan(cases.length * 0.2);
  });

  it("and most of those projects are ones that can be", async () => {
    const outcomes = await Promise.all(
      casesOf(anyRuled, 30).map(({ value }) => generated(value, configOf(value))),
    );

    expect(outcomes.filter((files) => files !== undefined).length).toBeGreaterThan(20);
  });
});
