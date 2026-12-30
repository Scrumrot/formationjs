import { basename, extname, resolve } from "node:path";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import {
  columnFields,
  failed,
  isIdentifier,
  labelFromName,
  legible,
  ok,
  pascalCase,
  singularize,
} from "@formationjs/core";
import { selectSchema, titleOf } from "@formationjs/ingest-json-schema";
import type { ResourceEntry, Said, Saying } from "@formationjs/project";
import type { Resource } from "@formationjs/resource";
import { exampleOf, fieldName, inputFields } from "@formationjs/resource";

import { parseDocument } from "./parse-document.js";
import { readText } from "./read-text.js";

/**
 * A project that begins with its own schemas: `formation create --resources`.
 *
 * A template begins with a task, so that a project with nothing of its own yet has
 * something to run. Somebody who comes with schemas had to begin with it too, add
 * theirs and take the task out, and the project kept a migration that makes its
 * table and a later one that destroys it for as long as it lived. So the schemas a
 * create is given stand in the place of the template's: they are copied into the
 * project, are what its config lists, and are what the first migration makes.
 *
 * Two halves, and both are asked again by an `upgrade`, which puts the template's
 * files together a second time to see what changed in them: the task's schema is not
 * among them (`withoutExample`), since what a project began with is on record
 * (`starterIn`), and what they say of a task they say of the project's own resource
 * (`speakingOf`).
 */

/** Where a project keeps its schemas, which is where every template of formation's keeps its own. */
const FOLDER = "schemas";

/**
 * One schema a create was given: the project's copy of it, and the file it was read
 * from. `name` is what its resource is called where the document does not say, which
 * is the file's name (`namingOf`), and is written as the `"name"` of its entry in the
 * config.
 */
export type OwnSchema = Readonly<{ path: string; from: string; content: string; name?: string }>;

const refusal = (message: string, source?: string): Diagnostic => ({
  severity: "error",
  code: "project/resources-unusable",
  message,
  ...(source === undefined ? {} : { source }),
});

const noted = (message: string, source: string): Diagnostic => ({
  severity: "info",
  code: "project/resource-named",
  message,
  source,
});

const DOCUMENTS = [".json", ".yaml", ".yml"];

/**
 * How the resource of a document comes by its name: the document says it whole, or says
 * one that a part is left out of, or its file does, or neither can.
 *
 * A schema is named by its title, and one with none was called `Generated` by the
 * reader, which is its name for a form nobody named. That is no name for a resource:
 * a project came out with a table `generateds` and a page of that title, with nothing
 * said, and two such files were refused as two resources of one name, with advice to
 * change a config that had not been written. `add` has `--name` for this and `create`
 * has no flag for one resource, so here the file's name is the one thing given that
 * says what the schema holds: `purchase-order.json` is a `PurchaseOrder`.
 *
 * `lacking` is why the document does not say, and `remedy` what would have it say.
 * `singular` is set where the file is called by all it holds and the name is one of
 * them (`oneOfThem`), so that the run can say the name is not the file's as it stands.
 */
type Naming =
  | Readonly<{ kind: "stated" }>
  | Readonly<{ kind: "cut"; stated: string; name: string }>
  | Readonly<{ kind: "file"; name: string; singular: boolean; lacking: string; remedy: string }>
  | Readonly<{ kind: "none"; lacking: string; remedy: string }>;

const STATED: Naming = { kind: "stated" };

/**
 * What the reader makes of a schema's name where a resource is named by it: a `Schema` at
 * the end is left off, since it says what the document is, and a `Form` is kept, since a
 * consent form is a thing to store (`recordName` in `@formationjs/ingest-json-schema`).
 */
const asRead = (name: string): string => name.replace(/Schema$/, "") || name;

/**
 * A file's name, read as a title is: `order.schema.json` is an `Order`, and
 * `consent-form.json` a `ConsentForm`, as a schema titled Consent Form is. It goes into the
 * config as the entry's `"name"`, which is taken as it is given, so the ending is left off
 * here. Nothing is left of `schema.json`, which says nothing of what a record is.
 */
const fromFile = (name: string): string => name.replace(/Schema$/, "");

/**
 * A file is often called by all it holds, and a resource is one of them: `users.json`
 * is a `User`. Taken as it stood, the name was made plural a second time for the
 * table, the folder and the path, and the project answered at `/userses`. A name that
 * is one thing already is given back as it is, so that its capitals are the file's.
 */
const oneOfThem = (name: string): string => {
  const words = labelFromName(name);
  const one = singularize(words);

  return one === words ? name : pascalCase(one);
};

/**
 * What to do about a schema called by what no name is made of. Not "give it a title": where
 * the document only holds the schema (under `$defs`, or in an OpenAPI document) the key it
 * stands under is what it is called, and its title is not asked.
 */
const CALLED_IN_LETTERS = "call the schema something in those letters";

const namingOf = (file: string, text: string): Naming => {
  const parsed = parseDocument(file, text);

  // What is no document, or holds no one schema, is the generator's to say.
  if (parsed.kind === "invalid") return STATED;

  const selection = selectSchema(parsed.document, undefined);

  // Asked as the reader asks: it makes a name of the letters and digits of what the
  // schema is called, and falls back where that leaves nothing (`baseName` in
  // `@formationjs/ingest-json-schema`). `pascalCase` is the function it uses.
  if (selection.kind === "missing") return STATED;

  // A document may be a reference with what it refers to beside it, as many generators of
  // schemas write one. The reader names it by the title there, so that is asked for too.
  const stated = selection.name ?? titleOf(selection.schema, parsed.document);
  const made = pascalCase(stated ?? "");

  if (stated !== undefined && made !== "") {
    // A `Größe` is a `GrE`, which the schema's author would not know for theirs. It is a
    // name all the same, so it is said and not refused.
    return /[^\P{L}A-Za-z]/u.test(stated) ? { kind: "cut", stated, name: asRead(made) } : STATED;
  }

  const why =
    stated === undefined
      ? { lacking: 'gives its schema no "title"', remedy: 'give the schema a "title"' }
      : {
          lacking: `calls its schema "${legible(stated)}", which holds none of the letters and digits a name is made of (A to Z, 0 to 9)`,
          remedy: CALLED_IN_LETTERS,
        };
  const called = fromFile(pascalCase(basename(file, extname(file))));
  const name = oneOfThem(called);

  // A file called `schema.json` or `2024.json` says nothing of what a record is.
  return /^[A-Za-z]/.test(name)
    ? { kind: "file", name, singular: name !== called, ...why }
    : { kind: "none", ...why };
};

/**
 * The schemas `--resources` names, read, or what is wrong with the list. What is wrong
 * with a schema is the generator's to say, as it is for `add`.
 *
 * Said beside them, where a resource was named after its file: which, and what name.
 */
export const ownSchemas = async (
  named: readonly string[],
  cwd: string,
): Promise<Outcome<readonly OwnSchema[]>> => {
  if (named.length === 0) {
    return failed([
      refusal(
        "--resources names no schema. Give it the files, with commas between them: --resources thread.json,message.json. Left out, the project begins with the template's own example.",
      ),
    ]);
  }

  const read = await Promise.all(
    named.map(async (given): Promise<Outcome<OwnSchema>> => {
      const from = resolve(cwd, given);

      // A module is code, and may import what is beside it. Copied by itself it would
      // be a schema that no longer loads, and copying what it imports is a guess.
      if (!DOCUMENTS.includes(extname(given).toLowerCase())) {
        return failed([
          refusal(
            `"${legible(given)}" is not a JSON Schema or OpenAPI document (${DOCUMENTS.join(", ")}), and a project is begun with documents: each is copied into its ${FOLDER}/. A Zod module may import files that would not come with it. Create the project with a document, then put the module in it and run formation add.`,
          ),
        ]);
      }

      const text = await readText(from);

      // No `default`: a new answer from reading a file has to be an answer here.
      switch (text.kind) {
        case "missing":
          return failed([refusal(`There is no file "${legible(given)}".`)]);
        case "unreadable":
          return failed([refusal(`"${legible(given)}" cannot be read: ${text.why}`)]);
        case "text": {
          const file = basename(from);
          const schema = { path: `${FOLDER}/${file}`, from, content: text.text };
          const naming = namingOf(file, text.text);

          // No `default`, for the reason above.
          switch (naming.kind) {
            case "stated":
              return ok(schema);
            case "cut":
              return ok(schema, [
                noted(
                  `"${legible(file)}" calls its schema "${legible(naming.stated)}", and a name is made of the letters A to Z and the digits alone, so its resource is called ${naming.name}. For another name, ${CALLED_IN_LETTERS} and create the project again.`,
                  from,
                ),
              ]);
            case "file":
              return ok({ ...schema, name: naming.name }, [
                noted(
                  `"${legible(file)}" ${naming.lacking}, so its resource is named after the file${naming.singular ? ", in the singular" : ""}: ${naming.name}, which is the "name" its entry in formation.config.json gets. For another name, ${naming.remedy} and create the project again.`,
                  from,
                ),
              ]);
            case "none":
              return failed([
                refusal(
                  `"${legible(file)}" ${naming.lacking}, and no name can be made of its file's either: a name begins with a letter and says what a record is. Either ${naming.remedy}, or call the file by what it holds (order.json).`,
                  from,
                ),
              ]);
          }
        }
      }
    }),
  );
  const problems = read.flatMap((one) => (one.kind === "failed" ? one.diagnostics : []));

  if (problems.length > 0) return failed(problems);

  const schemas = read.flatMap((one) => (one.kind === "ok" ? [one.value] : []));
  // Without regard to case, as two files of one run are compared everywhere: on some
  // disks the second would be written over the first.
  const twice = schemas.find(
    ({ path }, at) =>
      schemas.findIndex((other) => other.path.toLowerCase() === path.toLowerCase()) !== at,
  );

  return twice === undefined
    ? ok(
        schemas,
        read.flatMap((one) => one.diagnostics),
      )
    : failed([
        refusal(
          `--resources names two files called "${legible(basename(twice.path))}", and each is copied into ${FOLDER}/ under its own name. Rename one of them, or leave out the one that was given twice.`,
        ),
      ]);
};

/**
 * What a template's files say of the resource a project begins with, which is a task
 * until a create is told otherwise.
 *
 * Kept in the project's record as it was at the create, and not worked out again from
 * the config: the schema is the project's and will change, and an upgrade that read it
 * then would find every such line of the template's changed.
 */
export type Starter = Readonly<{
  /** Every schema the project was created with, in the order given, with commas between. */
  schemas: string;
  /** The schema of the one the files speak of. */
  schema: string;
  name: string;
  plural: string;
  slug: string;
  key: string;
  /** The field a record is known by, or its key where there is none. */
  shown: string;
  /**
   * The fields a client sends, with commas between. Nothing here reads it where the
   * two below are on record. It is still written, since a CLI of 0.8.0 takes a record
   * without it for no record at all, and would bring the task into the project.
   */
  fields: string;
  /** A body that creates one, and one that changes one, as JSON. */
  create: string;
  change: string;
  /**
   * The fields the README's example of a layout places in a form, and the columns it
   * gives a table: each a list of names as JSON, and each chosen from what that part
   * can place (`starterOf`). Not in a record made by 0.8.0, which chose them at every
   * upgrade from `fields` with no regard to what a field is: see `layoutOf`.
   */
  form?: string;
  list?: string;
  /**
   * The `"name"` the resource's entry in the config was given, where its schema has none
   * (`namingOf`). The README shows that entry, and somebody may put what it shows in the
   * entry's place. Without the name it would be the entry of another resource: the next
   * sync would make a table for that one, and a migration that drops this one's.
   */
  named?: string;
}>;

type Later = "form" | "list" | "named";

/** The names every record has, so that one read from a disk is held to all of them. */
const PARTS: Readonly<Record<Exclude<keyof Starter, Later>, true>> = {
  schemas: true,
  schema: true,
  name: true,
  plural: true,
  slug: true,
  key: true,
  shown: true,
  fields: true,
  create: true,
  change: true,
};

/** And the ones a record has from 0.8.1, which are kept where they are found. */
const LATER: Readonly<Record<Later, true>> = { form: true, list: true, named: true };

/** What a record says of its starter, or nothing where it is not all there. */
export const starterIn = (held: Readonly<Record<string, string>>): Starter | undefined =>
  Object.keys(PARTS).every((part) => Object.hasOwn(held, part))
    ? (Object.fromEntries(
        [...Object.keys(PARTS), ...Object.keys(LATER)].flatMap((part) =>
          Object.hasOwn(held, part) ? [[part, held[part]]] : [],
        ),
      ) as Starter)
    : undefined;

/**
 * Which of a project's resources its README's examples are of: the first that can be
 * created with nothing made before it, so that the commands work when they are pasted
 * in the order they are given. Where every one points at another, the first.
 */
export const starterOf = (
  schemas: readonly OwnSchema[],
  resources: readonly (Resource | undefined)[],
): Starter | undefined => {
  const read = resources.flatMap((resource, at) => {
    const schema = schemas[at];

    return resource === undefined || schema === undefined ? [] : [{ resource, schema }];
  });
  const chosen = read.find(({ resource }) => resource.references.length === 0) ?? read[0];

  if (chosen === undefined) return undefined;

  const { resource, schema } = chosen;
  const made = exampleOf(resource);
  const create = made.kind === "made" ? made.bodies.create : {};
  const fields = inputFields(resource).map(fieldName);
  const changed = fields.find(
    (name) => name !== resource.key.name && made.kind === "made" && name in made.bodies.replace,
  );
  const shown = resource.label ?? resource.key.name;
  // What the example of a layout names, asked of what holds a layout to a resource
  // (`layout.ts`), so that the example is one a sync takes. A section of a form
  // takes any field a client sends. The state of a record with moves is left out all
  // the same: a page moves it, so the form draws no control for it, and a section
  // that named it would place nothing there. A table has a column for a field with a
  // line of text to show, on the wire as its rows are: not a list, not a secret, and
  // not a group of fields that may be absent.
  const columns = columnFields(resource.fields, true);
  const listed = fields.filter((name) => columns.includes(name));

  return {
    schemas: schemas.map(({ path }) => path).join(","),
    schema: schema.path,
    name: resource.name,
    plural: resource.plural,
    slug: resource.slug,
    key: resource.key.name,
    shown,
    fields: fields.join(","),
    create: JSON.stringify(create),
    change: JSON.stringify(
      made.kind === "made" && changed !== undefined
        ? { [changed]: made.bodies.replace[changed] }
        : {},
    ),
    form: JSON.stringify(fields.filter((name) => name !== resource.moves?.field).slice(0, 4)),
    // Where a client sends nothing a table can show, the field a record is shown by,
    // which is its key at the least.
    list: JSON.stringify(
      listed.length > 0 ? listed.slice(0, 3) : columns.includes(shown) ? [shown] : [],
    ),
    ...(schema.name === undefined ? {} : { named: schema.name }),
  };
};

/** `purchase orders` for `PurchaseOrders`. */
const spoken = (name: string): string => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/**
 * A list's page as it is titled: `Purchase orders`. The same words as `spoken` in
 * `resource.ts` gives the page, which is what a project's tests look for a link by.
 */
const titled = (name: string): string => {
  const words = spoken(name);

  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};

/** A text between single quotes of a shell: one inside it closes, is written, and opens again. */
const quotedForShell = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;

const listOf = (names: readonly string[]): string =>
  names.map((name) => JSON.stringify(name)).join(", ");

/**
 * A field of a record as TypeScript reads it: after a dot where the name is one a dot
 * takes, and between brackets where it is not (`record["display-name"]`). A word of the
 * language is a name after a dot (`record.class`), so only the shape is asked.
 */
const memberOf = (name: string): string =>
  isIdentifier(name) ? `.${name}` : `[${JSON.stringify(name)}]`;

/**
 * How the resource's entry in the config begins, as the README shows it at one depth: its
 * schema, and the name the config gives it, where it does.
 */
const entryOf = ({ schema, named }: Starter, indent: string): string =>
  [
    `"schema": ${JSON.stringify(schema)},`,
    ...(named === undefined ? [] : [`"name": ${JSON.stringify(named)},`]),
  ].join(`\n${indent}`);

/** A part of a record that is a list of names, or nothing: the record is a file, and anybody's to change. */
const namesIn = (part: string | undefined): readonly string[] | undefined => {
  try {
    const read: unknown = JSON.parse(part ?? "");

    return Array.isArray(read) && read.every((name) => typeof name === "string")
      ? (read as readonly string[])
      : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The README's example of a layout, of the project's own resource, as the block the
 * template's is. Written whole and not made of the task's by changing its names: which
 * keys it has depends on the resource, and one that could not be true is left out. A
 * table with no column to name has no `"list"`, a form with no field no `"form"`, and
 * with neither there is no example: what the README says around it stands without one.
 *
 * A record made by 0.8.0 names the fields a client sends and not what they are, and the
 * example was the first of them for both keys. A list or a secret among them made a
 * `"list"` that a sync refuses, in a README that says to paste it. From such a record
 * the form is still those fields, any of which a section takes, and the table has the
 * one column that is known to be one: the field a record is shown by, which is required
 * text. Where that is the record's key there is no `"list"`. A schema need not declare
 * its key, one it does not declare is no field a column can name, and the record does
 * not say which it is.
 */
const layoutOf = (starter: Starter): string => {
  const form =
    namesIn(starter.form) ??
    starter.fields
      .split(",")
      .filter((field) => field !== "")
      .slice(0, 4);
  const list = namesIn(starter.list) ?? (starter.shown === starter.key ? [] : [starter.shown]);

  return form.length === 0 && list.length === 0
    ? ""
    : [
        "```json",
        "{",
        `  ${entryOf(starter, "  ")}`,
        '  "layout": {',
        ...(form.length === 0
          ? []
          : [
              '    "form": [',
              "      {",
              `        "title": ${JSON.stringify(starter.name)},`,
              '        "columns": 2,',
              `        "fields": [${listOf(form)}],`,
              `        "wide": [${listOf(form.slice(-1))}]`,
              "      }",
              `    ]${list.length === 0 ? "" : ","}`,
            ]),
        ...(list.length === 0 ? [] : [`    "list": [${listOf(list)}]`]),
        "  }",
        "}",
        "```",
        "",
        "",
      ].join("\n");
};

/**
 * One thing a template's text says of its example, and what stands there in a project
 * with a resource of its own.
 */
type Rule = readonly [found: RegExp, own: string];

/** The block `layoutOf` writes again, with the empty line after it. */
const LAYOUT =
  /```json\r?\n\{\r?\n {2}"schema": "schemas\/task\.json",\r?\n {2}"layout": \{[\s\S]*?\r?\n```\r?\n(?:\r?\n)?/;

/**
 * What a README of the templates' says of a task, and what it says in a project of its
 * own resource.
 *
 * By what the READMEs hold and not by marks in them: a mark in each place would put a
 * variable where whoever reads the template reads a command, and every one of these is
 * found by a word that is nowhere else in a template's text. That a README says nothing
 * more of a task is held by a test over every template (`own-schemas.test.ts`), so a
 * line somebody adds that this does not know of is a failing test and not a leftover in
 * a project.
 *
 * The order is the order they are tried in at one place in the text, so what is longer
 * comes before what it begins with. It is not an order they are applied in: see
 * `piecesOf`.
 *
 * No name here is made from the resource's that the language could take for a word of
 * its own. The page of one's own keeps its records in `records` and calls one `record`,
 * where it once called one after the resource, and a `Case` was `(case) =>`.
 */
const documentRules = (starter: Starter): readonly Rule[] => {
  const { name, plural, slug, key, shown, schema } = starter;

  return [
    // The layout first: a block with a task's fields in it, written again whole.
    [LAYOUT, layoutOf(starter)],
    // The bodies and the filter, which hold a task's fields too.
    [/'\{ ?"title": ?"Write the docs" ?\}'/, quotedForShell(starter.create)],
    [/'\{"done":true\}'/, quotedForShell(starter.change)],
    [/\?done=false&limit=10/, "?limit=10"],
    [/\{ filter: \{ priority: "high" \}, limit: 100 \}/, "{ limit: 100 }"],
    // The entry the example of the rules is about, six spaces in.
    [/"schema": "schemas\/task\.json",(?=\r?\n {6}")/, entryOf(starter, " ".repeat(6))],
    // Then the paths, and the names in the page of one's own.
    [/schemas\/task\.json/, schema],
    [/alter_tasks\b/, `alter_${slug.replaceAll("-", "_")}`],
    // A tool for an agent, called by the path with its hyphens as underscores.
    [/\btasks_list\b/, `${slug.replaceAll("-", "_")}_list`],
    [/\bcreateTaskClient\b/, `create${name}Client`],
    [/\bTaskWire\b/, `${name}Wire`],
    [/\buseTaskDetailsPage\b/, `use${name}DetailsPage`],
    [/\bsetTasks\b/, "setRecords"],
    [/\[tasks,/, "[records,"],
    [/\btasks\.map\(\(task\)/, "records.map((record)"],
    [/\btask\.id\b/, `record${memberOf(key)}`],
    [/\btask\.title\b/, `record${memberOf(shown)}`],
    // The page for one record calls it `record` as it is written, and its link
    // back is called what the list's page is: the plural, a capital first.
    [/\brecord\.title\b/, `record${memberOf(shown)}`],
    [/\bTasks\b/, titled(plural)],
    [/\/tasks\b/, `/${slug}`],
    [/"tasks"/, JSON.stringify(slug)],
    // And what is left is prose. "A task of its own" is not of a task.
    [/\btasks\b/, spoken(plural)],
    [/\bone task\b/, `one ${spoken(name)}`],
  ];
};

/**
 * A path in a comment (`/tasks`), which is an example there and nothing else. Looked
 * for behind a line's beginning as a comment, and not line by line: one question asked
 * of the whole text, as `piecesOf` asks them.
 */
const commentRules = ({ slug }: Starter): readonly Rule[] => [
  [/(?<=^[ \t]*(?:\/\/|\/?\*).*)\/tasks\b/, `/${slug}`],
];

/**
 * A text as the pieces of it that are the template's and the ones that are the
 * project's own, by a list of rules.
 *
 * In one pass, with every rule asked at each place and the first that fits taken.
 * The rules were once applied one after another, each to what the one before had made
 * of the text. So the path of a `SubTask`, written `/sub-tasks` by one, was read by the
 * next as holding the word `tasks` and became `/sub-sub tasks`; a field called `tasks`
 * became the plural of the resource; and a schema's file called `tasks.json` became
 * `work-items.json`. Here what a rule writes is a piece, and no rule is asked of a
 * piece: the text they are asked of is the template's, which is the same for every
 * project.
 *
 * Each rule is a group with a name, and the one that matched is the name that has a
 * value, whatever groups a rule's own pattern may have.
 */
type Asking = Readonly<{ rules: readonly Rule[]; any: RegExp }>;

const askingOf = (rules: readonly Rule[]): Asking => ({
  rules,
  any: new RegExp(
    rules.map(([found], at) => `(?<rule${at}>${found.source})`).join("|"),
    // Many lines, so that a rule may ask where one begins.
    "gm",
  ),
});

const piecesOf = (text: string, { rules, any }: Asking): readonly Said[] => {
  const found = [...text.matchAll(any)];
  const ends = found.map((match) => match.index + match[0].length);

  return [
    ...found.flatMap((match, at): readonly Said[] => {
      const rule = rules.find((_, index) => match.groups?.[`rule${index}`] !== undefined);

      return [
        text.slice(at === 0 ? 0 : ends[at - 1], match.index),
        // A match is some rule's. Were it none's, the text stays what it was.
        rule === undefined ? match[0] : { own: rule[1] },
      ];
    }),
    text.slice(ends.at(-1) ?? 0),
  ];
};

/**
 * What a template's files say in a project that begins with its own schemas: the
 * README's examples, and the comments', of the project's own resource.
 *
 * Asked by `readTemplate` of each file as the template has it, before the project's
 * name is anywhere in it. It was asked of the finished files, and then a name that
 * holds the example's word was read as the example: a project called `tasks-api` had a
 * README that began `# tickets-api` and gave `kubectl` a namespace that was not there.
 *
 * Code is left as it is but for its comments. What a template's code says `/tasks` for
 * outside of one is a test of its own, against a stand-in that has no resource at all.
 */
export const speakingOf = (starter: Starter): Saying => {
  const documents = askingOf(documentRules(starter));
  const comments = askingOf(commentRules(starter));

  return (path, text) =>
    path.endsWith(".md")
      ? piecesOf(text, documents)
      : /\.(?:tsx?|rs)$/.test(path)
        ? piecesOf(text, comments)
        : [text];
};

/**
 * The template's files without the schemas the template begins with (`starters`, as
 * its config lists them), for a project that begins with its own.
 */
export const withoutExample = (
  files: readonly GeneratedFile[],
  starters: readonly ResourceEntry[],
): readonly GeneratedFile[] =>
  files.filter(({ path }) => !starters.some(({ schema }) => schema === path));
