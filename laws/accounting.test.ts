import type { Diagnostic, FieldNode } from "@formationjs/core";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { Resource } from "@formationjs/resource";
import {
  LIST_PARAMETERS,
  containsFields,
  filterFields,
  rangeFields,
  resourceFromForm,
  sortFields,
} from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { GeneratedResource } from "../packages/cli/src/resource.js";
import { holds } from "./kit.js";
import { filesOf, made } from "./made.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * One description, several readers, and every reader accounts for all of it.
 *
 * A resource is described once and read many times over: by the routes, the
 * repository, the SQL, the published description, the client, the page. Two
 * things can go wrong between a description and a reader, and neither shows
 * in a test of one reader on its own. Readers can disagree (the description
 * offers a parameter the routes refuse). And a reader can leave something out
 * without saying so (a record drawn without one of its fields reads as a
 * record that did not have it).
 */

type Generated = Readonly<{
  resource: Resource;
  written: GeneratedResource;
  said: readonly Diagnostic[];
  files: ReadonlyMap<string, string>;
}>;

/** A schema as the resource it describes and the files written for it, or nothing where it has neither. */
const generated = async (schema: JsonSchema): Promise<Generated | undefined> => {
  const read = fromJsonSchema(schema);
  const resource = read.kind === "ok" ? resourceFromForm(read.value) : undefined;
  const outcome = await made(schema);

  return resource?.kind === "ok" && outcome.kind === "ok"
    ? {
        resource: resource.value,
        written: outcome.value,
        said: outcome.diagnostics,
        files: filesOf(outcome.value),
      }
    : undefined;
};

/** A string as the generator writes one into a file: double-quoted, escaped as JSON escapes. */
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"';

const unquoted = (text: string): string => JSON.parse(text) as string;

/** Every first group a pattern finds in a text, however often it finds one. */
const found = (text: string | undefined, pattern: RegExp): readonly string[] =>
  [
    ...(text ?? "").matchAll(new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`)),
  ].flatMap((match) => (match[1] === undefined ? [] : [match[1]]));

const lastSegment = (field: FieldNode): string => field.path[field.path.length - 1] ?? "";

/** Whether a file reads a property of something: `row.title`, or `row["bed-number"]`. */
const reads = (text: string | undefined, holder: string, name: string): boolean =>
  (text ?? "").includes(`${holder}.${name}`) ||
  (text ?? "").includes(`${holder}[${JSON.stringify(name)}]`);

/**
 * Every parameter that narrows a resource's list, in the order every reader
 * has them in: one for each field it is narrowed by, then the two ends of
 * each range, the least before the most, and then what each field of text is
 * asked to contain.
 */
const narrowing = (resource: Resource): readonly string[] => [
  ...filterFields(resource).map((field) => field.name),
  ...rangeFields(resource).flatMap(({ from, to }) => [from, to]),
  ...containsFields(resource).map(({ parameter }) => parameter),
];

/** The fields a component was said not to show, by the first name on their path. */
const unshown = (made: Generated, component: string | undefined): readonly string[] =>
  made.said
    .filter((diagnostic) => diagnostic.message.startsWith(`${component ?? ""} `))
    .flatMap((diagnostic) => (diagnostic.path?.[0] === undefined ? [] : [diagnostic.path[0]]));

describe("what a list is narrowed by is one list, and every reader has the whole of it", () => {
  it("the published description, the routes, the repository and the SQL name the same parameters", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      // A filter's and a range's alike: a range the description offered and
      // the routes refused, or one the SQL had no test for, is the same
      // disagreement a filter's would be.
      const names = made === undefined ? [] : narrowing(made.resource);
      const files = made?.files;

      // The description: each query parameter of the list that is not one
      // it reads for itself.
      expect(
        found(files?.get("openapi.ts"), new RegExp(`\\{"name":(${QUOTED}),"in":"query"`, "g"))
          .map(unquoted)
          .filter((name) => !LIST_PARAMETERS.includes(name)),
      ).toEqual(names);
      // The routes: the parameters a query is read by. Any other is a 422.
      expect(
        found(files?.get("handlers.ts"), new RegExp(`^\\[(${QUOTED}), \\(raw\\) =>`, "gm")).map(
          unquoted,
        ),
      ).toEqual(names);
      // The repository: the members its filter is typed to hold.
      expect(
        found(
          found(files?.get("repository.ts"), /Filter = Readonly<\{([^}]*)\}>/g)[0],
          new RegExp(`(${QUOTED}|[A-Za-z_$][A-Za-z0-9_$]*)\\?:`, "g"),
        ).map((name) => (name.startsWith('"') ? unquoted(name) : name)),
      ).toEqual(names);
      // The SQL: one test for each, in the query that lists and the one that
      // counts. A range is two, one for each of its ends.
      const statement = (query: string): string =>
        found(
          files?.get("repository.postgres.ts"),
          new RegExp(`^const ${query} = (.*)$`, "m"),
        ).join("");
      const tests = (text: string, of = ""): number => text.split(`${of} is null or `).length - 1;
      // The list has one test more, which narrows nothing: the place it is read
      // on from, the one parameter that is JSON. The count is of the whole
      // list, wherever a page starts, and has no such test.
      const placed = tests(statement("LIST"), "::jsonb");

      expect([tests(statement("LIST")) - placed, tests(statement("COUNT"))]).toEqual([
        names.length,
        names.length,
      ]);
      expect(placed).toBe(statement("LIST") === "" ? 0 : 1);
      expect(tests(statement("COUNT"), "::jsonb")).toBe(0);
    });
  });

  it("the published description, the routes, the repository and the SQL sort by the same fields", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      const names = made === undefined ? [] : sortFields(made.resource).map((field) => field.name);
      const files = made?.files;
      const listed = (text: string | undefined): readonly string[] =>
        text === undefined ? [] : (JSON.parse(text) as readonly string[]);

      // The description: the names `sort` is offered, each of them both ways.
      expect(
        listed(
          found(
            files?.get("openapi.ts"),
            new RegExp(
              `\\{"name":"sort","in":"query","description":${QUOTED},"schema":\\{"type":"string","enum":(\\[(?:${QUOTED},?)*\\])`,
            ),
          )[0],
        ),
      ).toEqual(names.flatMap((name) => [name, `-${name}`]));
      // The routes: the names a `sort` is looked up among. Any other is a 422.
      expect(
        listed(found(files?.get("handlers.ts"), /^const SORTS: [^=]*= (\[.*\]);$/m)[0]),
      ).toEqual(names);
      // The repository: the fields its sort is typed to name.
      expect(
        found(
          found(
            files?.get("repository.ts"),
            /Sort = Readonly<\{ by: (.*); descending\?: boolean \}>;$/m,
          )[0],
          new RegExp(`(${QUOTED})`, "g"),
        ).map(unquoted),
      ).toEqual(names);
      // The SQL: a statement for each, both ways.
      expect(
        found(
          files?.get("repository.postgres.ts"),
          new RegExp(
            `^(${QUOTED}|[A-Za-z_$][A-Za-z0-9_$]*): \\[sorted\\(.*, sorted\\(.*\\],$`,
            "gm",
          ),
        ).map((name) => (name.startsWith('"') ? unquoted(name) : name)),
      ).toEqual(names);
    });
  });

  it("no range takes a name the list already reads", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      const names = made === undefined ? [] : narrowing(made.resource);

      // One meaning for each name: no two parameters are called the same, and
      // none is called what the list reads for itself.
      //
      // A schema cannot yet bring the two into conflict: a property with a
      // point in its name is read as a field with no control, which is no
      // filter. So this holds of every schema today for that reason, and is
      // here for the day one is read. The rule that takes a range away where
      // its end is a filter's name is tried on resources built by hand, where
      // it is decided (`rangeFields`) and at each emitter.
      expect(new Set(names).size).toBe(names.length);
      expect(names.filter((name) => LIST_PARAMETERS.includes(name))).toEqual([]);
    });
  });

  it("the page narrows by nothing the routes would refuse", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      // By a value a field holds, and by either end of a range of one: every
      // parameter the routes read a list's query by.
      const names = made === undefined ? [] : narrowing(made.resource);
      const fields =
        made === undefined ? [] : filterFields(made.resource).map((field) => field.name);
      const hook = made?.files.get(made.written.listPage?.files[1] ?? "");

      // The one list of everything the page holds a control's text for, and
      // so of everything it can ask to have the list narrowed by. On one line
      // or wrapped onto several, whichever the list's length came to.
      const lists = found(hook, /^const NARROWED = (\[[\s\S]*?\]) as const;$/m);
      const held = lists.flatMap((list) =>
        found(list, new RegExp(`(${QUOTED})`, "g")).map(unquoted),
      );

      // Read wherever it is written at all, so that this law cannot come to
      // pass by no longer finding the list it is about.
      expect(lists.length).toBe((hook ?? "").includes("NARROWED") ? 1 : 0);
      expect(held.filter((name) => !names.includes(name))).toEqual([]);

      // Nor by there being nothing to find, for the ends of a range. What
      // should be there is known without reading the page, and is asked of
      // the resource alone: both ends of every range the routes read, in the
      // routes' order and by the routes' names for them, but for a range of
      // the key. So a page whose file was not found, or was written with no
      // list of what it holds, has none of them and fails here. A field's
      // control is another matter: which fields have one is the page's to
      // decide (prose has none), so of those it is only held that the routes
      // take them.
      const ends =
        made === undefined
          ? []
          : rangeFields(made.resource)
              .filter(({ name }) => name !== made.resource.key.name)
              .flatMap(({ from, to }) => [from, to]);

      expect(held.filter((name) => !fields.includes(name))).toEqual(ends);
      // And each of them is something the page can be handed and can refuse:
      // an end held with no handle is a control nothing could draw. Looked
      // for in whatever was found, which is nothing where no file was.
      expect(
        ends.filter(
          (name) =>
            !(hook ?? "").includes(`error: wrongIn(view.narrowing, ${JSON.stringify(name)}),`),
        ),
      ).toEqual([]);
      // Every run here asks for a page, so every resource that was made has
      // one, and its second file is the hook this read.
      expect(hook !== undefined).toBe(made !== undefined);
    });
  });

  it("the page sorts by nothing the routes would refuse", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      const names = made === undefined ? [] : sortFields(made.resource).map((field) => field.name);
      const table = made?.files.get(made.written.listTable?.file ?? "");
      const hook = made?.files.get(made.written.listPage?.files[1] ?? "");
      // The page's state writes no field's name: it is handed one by a
      // heading of the table. So what the page can ask for in order of is
      // what the headings hand over, and that is where it is read.
      const pressed = found(table, new RegExp(`onSort\\((${QUOTED})\\)`, "g")).map(unquoted);

      expect(pressed.filter((name) => !names.includes(name))).toEqual([]);
      // Read wherever it is written at all, so that this law cannot come to
      // pass by no longer finding what it is about: every call of the
      // table's callback was read above, and every heading that says it
      // sorts is one of them.
      expect([
        (table ?? "").split("onSort(").length - 1,
        (table ?? "").split("aria-sort=").length - 1,
      ]).toEqual([pressed.length, pressed.length]);

      // Nor by there being nothing to find. What should be there is known
      // without reading the table: a heading for each field the routes sort
      // by that has a column of its own, in the order of the columns. A field
      // the routes sort by is one value, so it has a column unless the run
      // said it has none, and a key the routes minted is not a field at all.
      const said = made === undefined ? [] : unshown(made, made.written.listTable?.componentName);
      const sortable = (made?.resource.fields ?? [])
        .map(lastSegment)
        .filter((name) => names.includes(name) && !said.includes(name));

      expect(pressed).toEqual(sortable);
      // And the state holds an order exactly where a heading can ask for
      // one. Holding one with no heading is state nothing can change; a
      // heading with nothing holding its answer is a button that does nothing.
      expect([
        (hook ?? "").includes("sortBy"),
        (hook ?? "").includes("sort: asked.sorted"),
      ]).toEqual([pressed.length > 0, pressed.length > 0]);
    });
  });
});

describe("what is drawn accounts for every field: it is shown, or it is said not to be", () => {
  it("the record's own component reads each field, or the run names it", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      const file = made?.files.get(made.written.listPage?.files[2] ?? "");
      const said =
        made === undefined
          ? []
          : unshown(made, made.written.listPage?.files[2]?.replace(".tsx", ""));

      expect(
        (made?.resource.fields ?? [])
          .map(lastSegment)
          .filter((name) => !reads(file, "record", name) && !said.includes(name)),
      ).toEqual([]);
    });
  });

  it("the table has a column for each field, or the run names it", async () => {
    await holds(anySchema, async (schema) => {
      const made = await generated(schema);
      const file = made?.files.get(made.written.listTable?.file ?? "");
      const said = made === undefined ? [] : unshown(made, made.written.listTable?.componentName);

      expect(
        (made?.resource.fields ?? [])
          .map(lastSegment)
          .filter((name) => !reads(file, "row", name) && !said.includes(name)),
      ).toEqual([]);
    });
  });
});
