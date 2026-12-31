import { join } from "node:path";

import type {
  ByRecord,
  DetailsInput,
  Diagnostic,
  FieldNode,
  FormIR,
  FormLayout,
  GeneratedFile,
  ListPageBinding,
  ListPageFilter,
  ListPageInput,
  ListPageRange,
  ListPageRangeBinding,
  ListTableInput,
  Outcome,
  StateAdapter,
  StateBinding,
  StreamInput,
  UiAdapter,
} from "@formationjs/core";
import {
  assembleDetails,
  assembleDetailsPage,
  assembleForm,
  assembleListPage,
  assembleListTable,
  assembleStream,
  camelCase,
  failed,
  hasErrors,
  ok,
  tsString,
} from "@formationjs/core";
import { parseDocument } from "./parse-document.js";
import { notText, readText } from "./read-text.js";
import { reexport, schemaExportFor } from "./schema-export.js";
import type {
  DetailsPageStateInput,
  ListPageCall,
  ListPageFilterKind,
  ListPageFilterRules,
  ListPageStateInput,
  StreamStateInput,
} from "@formationjs/framework-react";
import {
  EXTENSION as TSX,
  emitDetailsPageState,
  emitListPageState,
  emitStreamState,
  printModule,
} from "@formationjs/framework-react";
import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import { fromZodModule } from "@formationjs/ingest-zod";
import type { DataLibraryId, Stack, StateLibraryId, UiLibraryId } from "@formationjs/registry";
import { emitZodSchema } from "@formationjs/schema-zod";
import { formstandAdapter } from "@formationjs/state-formstand";
import { reactHookFormAdapter } from "@formationjs/state-react-hook-form";
import { tanstackFormAdapter } from "@formationjs/state-tanstack-form";
import { zustandAdapter } from "@formationjs/state-zustand";
import { muiAdapter, muiMajors } from "@formationjs/ui-mui";
import { componentsUsed, DEFAULT_UI_ALIAS, shadcnAdapter } from "@formationjs/ui-shadcn";

import { queriesFor } from "./data.js";
import { withHeader } from "./header.js";
import { importSpecifier } from "./import-specifier.js";

/**
 * The whole compiler, end to end:
 *
 *   schema file → ingest → FormIR → state adapter ┐
 *                                  → UI adapter   ┴→ ComponentIR → printer → files
 *
 * Reading the schema is the only I/O in here; nothing is written. The caller
 * decides what to do with the files (write them, print them, diff them), which
 * is what lets a dry run and the real thing share every line of this.
 */

/** Module holding the validator, relative to the form folder. */
const SCHEMA_MODULE = "schema";

export type GenerateRequest = Readonly<{
  /** Absolute path of the schema file. */
  schemaPath: string;
  stack: Stack;
  /** Absolute directory the form's folder is created in. */
  outDir: string;
  /** JSON Schema / OpenAPI: which schema in the document. */
  select?: string;
  /** Zod: which export holds the schema. */
  exportName?: string;
  /** Overrides the name derived from the schema. */
  name?: string;
  /**
   * For a copy-in UI library: the import specifier of the folder its components
   * were copied to. The caller reads it from the project (components.json);
   * absent means the library's own default.
   */
  componentsAlias?: string;
}>;

export type GeneratedForm = Readonly<{
  componentName: string;
  /** Folder name inside `outDir`. */
  folder: string;
  /** Paths relative to that folder; content not yet formatted. */
  files: readonly GeneratedFile[];
  /**
   * Set when the UI library is copied into the app rather than installed: the
   * components this form imports, by the names the library's own CLI adds them
   * under. Generating a form cannot put them there, so the caller says so.
   */
  copyIn?: Readonly<{ components: readonly string[] }>;
  /**
   * What the folder's index exports for whoever drives the form from outside
   * it, which a page that opens the form in a dialog does: the hook that
   * returns its handle, the function that reads a stored record into its
   * values, and the type of what it hands `onSubmit`.
   */
  names: Readonly<{
    hook: string;
    valuesFrom: string;
    /** The form's values when it is blank. */
    initial: string;
    dataType: string;
    /**
     * Where the form is given the values of fields it has no control for: the
     * type of its `given` and the function that reads them off a record.
     */
    given?: Readonly<{ type: string; from: string }>;
  }>;
}>;

// Partial, not exhaustive: the registry also lists *planned* libraries, which
// have no adapter by definition. `adapters.test.ts` pins the other direction —
// every library the registry calls available must have an entry here.
export const stateAdapters: Readonly<Partial<Record<StateLibraryId, StateAdapter>>> = {
  zustand: zustandAdapter,
  formstand: formstandAdapter,
  "react-hook-form": reactHookFormAdapter,
  "tanstack-form": tanstackFormAdapter,
};

/** What a UI adapter is built for: the major it targets, and where copied-in components live. */
export type UiTarget = Readonly<{ major: number | undefined; componentsAlias: string | undefined }>;

export const uiAdapters: Readonly<
  Partial<Record<UiLibraryId, (target: UiTarget) => UiAdapter | undefined>>
> = {
  mui: ({ major }) => {
    const supported = muiMajors.find((candidate) => candidate === major);

    return supported === undefined ? undefined : muiAdapter(supported);
  },
  // No major: copied-in source has no installed version to pin.
  shadcn: ({ componentsAlias }) => shadcnAdapter({ ui: componentsAlias ?? DEFAULT_UI_ALIAS }),
};

// No `default` arm: a UI library added to the registry has to say here whether
// its components are installed or copied in.
const copyInOf = (
  target: ViewTarget,
  files: readonly GeneratedFile[],
): Readonly<{ components: readonly string[] }> | undefined => {
  switch (target.stack.uiLibrary) {
    case "shadcn":
      return { components: componentsUsed(files, target.componentsAlias ?? DEFAULT_UI_ALIAS) };
    case "mui":
    case "mantine":
    case "vuetify":
      return undefined;
  }
};

/**
 * What a form is made from, once something has been read: the fields, the
 * validator's exported name, and the module that exports it (a path relative
 * to the form's folder, `schema.ts`).
 */
export type FormSource = Readonly<{
  form: FormIR;
  schemaFile: GeneratedFile;
  schemaExport: string;
}>;

/**
 * What a form is made for. Only the part of a stack a form's files depend on:
 * what was read, and in which language, is the caller's business by then.
 */
export type FormTarget = Readonly<{
  stack: Pick<Stack, "stateLibrary" | "uiLibrary" | "uiMajor">;
  /** See `GenerateRequest.componentsAlias`. */
  componentsAlias?: string;
}>;

/**
 * What a component that holds no values is made for: a table, which is drawn
 * and nothing more. A `FormTarget` is one of these with a state library added,
 * so whatever asks only how a thing is drawn takes either.
 */
export type ViewTarget = Readonly<{
  stack: Pick<Stack, "uiLibrary" | "uiMajor">;
  /** See `GenerateRequest.componentsAlias`. */
  componentsAlias?: string;
}>;

export type GeneratedListTable = Readonly<{
  componentName: string;
  /** One file, its path relative to wherever the caller puts it; not yet formatted. */
  file: GeneratedFile;
  /**
   * The fields a column's heading puts the list in order of, in the order of
   * their columns. Empty where no heading sorts: the table then takes no
   * `sort` and no `onSort`, and a page drawn round it must hold no order.
   */
  sorts: readonly string[];
  /**
   * Whether the table takes `related`, which it does only where one of its
   * columns is a field that points at another record. A page drawn round it
   * hands it `related` where this holds and not otherwise.
   */
  related: boolean;
  /**
   * Whether it takes `without`, the field whose column is to be left out: only
   * where one of its columns is of a field the page may be held by.
   */
  without: boolean;
  /** As `GeneratedForm.copyIn`: what a copy-in UI kit still has to add. */
  copyIn?: Readonly<{ components: readonly string[] }>;
}>;

export type GeneratedListPage = Readonly<{
  componentName: string;
  /**
   * The component's file and its state's, then the file of the component it
   * opens one record in where it has one, then the two files of the page for
   * one record where that was written, then the module of hooks the pages
   * read through where the project keeps a cache. Their paths are relative
   * to wherever the caller puts them; not yet formatted.
   */
  files: readonly GeneratedFile[];
  /** The component one record is read in, where one was written beside the page. */
  details?: Readonly<{ componentName: string }>;
  /**
   * The page for one record, where one was written: a component that is
   * handed a key and asks for the record itself. For whatever routes an app,
   * which has an address to give it.
   */
  record?: Readonly<{
    componentName: string;
    /**
     * The fields it shows as the record they point at. Where there are none
     * it takes no `related`, which the list's page still may.
     */
    related: readonly string[];
    /**
     * Set where it makes the moves of its record's state, and so takes
     * `may`: which of them whoever is looking may make.
     */
    moves?: true;
  }>;
  /** The fields the page has a control to narrow its list by, in the order they are drawn. */
  filters: readonly string[];
  /**
   * The fields the page has two controls to narrow its list to a range of,
   * in the order they are drawn.
   */
  ranges: readonly string[];
  /** Whether the page puts its list in order when a column's heading is pressed. */
  sorts: boolean;
  /** As `GeneratedForm.copyIn`: what a copy-in UI kit still has to add. */
  copyIn?: Readonly<{ components: readonly string[] }>;
  /**
   * The module of hooks the pages read through, where the project keeps a
   * cache: its name beside the pages, and the function that hands a client
   * back with its reads asked through the cache. For whatever mounts a page
   * whose records point at this resource, which hands that page this one's
   * client.
   */
  queries?: Readonly<{
    module: string;
    through: string;
    /** The hook that tells the cache what is followed, where the list is. */
    heard?: string;
    /** The hook that tells the cache of what is written, where the client writes. */
    writes?: string;
  }>;
  /**
   * What the page is able to do, which is less than was asked where a part it
   * needs was not there. As the state says it, and typed as the state's own:
   * said again here it named three of the five, and `export` and `import`
   * were there to be read by nobody the compiler would let.
   */
  can: ListPageBinding["can"];
  /** Set where `can.create` holds only while the page is drawn under another record. */
  createsUnder?: true;
  /**
   * Whether the page, and its page for one record, take the other resources
   * its records point at (`related`). Whoever mounts them hands those in.
   */
  related: boolean;
}>;

/**
 * What a list page is made from: the two inputs its halves take, as one. What
 * they share (the names, the client, the form) is said once here, so the state
 * and the markup cannot be told different things.
 */
export type ListPageSource = Pick<ListPageInput, "name" | "title" | "noun" | "table"> &
  Pick<ListPageStateInput, "key" | "client" | "uncounted" | "exported" | "imported" | "under"> &
  Readonly<{
    /**
     * Where the resource's list is followed: the hook that follows it, which
     * the caller writes beside the page (`emitFollow`) since a screen of the
     * project's own is built on it too, and the client's method, which the
     * module of a cache's hooks tells the cache of.
     */
    followed?: NonNullable<ListPageStateInput["followed"]> & Readonly<{ call: ListPageCall }>;
    // `given` as the state is told of it, by its names. That it is there is
    // all the markup needs to know.
    form?: Omit<NonNullable<ListPageInput["form"]>, "given"> &
      NonNullable<ListPageStateInput["form"]>;
    /**
     * What the client's list is narrowed by, and each field of it once: how
     * its control is drawn and how what the control holds is read. One list
     * for both halves, for the reason the names are said once.
     */
    filter?: Readonly<{
      type: string;
      from: string;
      fields: readonly (ListPageFilter &
        Readonly<{ kind: ListPageFilterKind; contains?: string }>)[];
      /**
       * How the routes read what is typed into a control and what they say
       * of what they cannot read, which is the caller's to hand over: nothing
       * below this states it.
       */
      rules: ListPageFilterRules;
      /**
       * The ranges of a field the list is narrowed to, each once as the
       * fields are: what a person calls it, for the two controls drawn for
       * it, and what its ends are and are asked by, for the state that reads
       * them.
       */
      ranges?: readonly (ListPageRange & ListPageRangeBinding)[];
    }>;
    /**
     * What the client's list is put in order by: the type its `sort` takes,
     * and where that is. Given, the page holds an order and hands its table
     * `sort` and `onSort`, so it is given only for a table that takes them:
     * one with a heading that sorts (`GeneratedListTable.sorts`). The table
     * is written before the page and by another call, which is why this is
     * the caller's to hold the two to and not something read off `table`.
     */
    sort?: NonNullable<ListPageStateInput["sort"]>;
    /**
     * The fields whose value is another resource's record's key, which the
     * page asks that resource about, and the most records its list gives at
     * once. The table and the record drawn beside the page were written with
     * the same fields (`ListTableInput.related`), and the page for one
     * record is written with them too. Absent, none of them takes anything
     * for another resource.
     */
    related?: NonNullable<ListPageStateInput["related"]>;
    /**
     * Which of Edit and Remove turn on whose a record is. The table was
     * written with the same (`ListTableInput.byRecord`).
     */
    byRecord?: ByRecord;
    /**
     * What one record is drawn from. Given, a component that draws one is
     * written beside the page, and the page opens a row in it.
     */
    details?: Pick<DetailsInput, "fields" | "key" | "record" | "sections" | "shown" | "hideBlank">;
    /**
     * What a page for one record asks with: how the record's key is typed,
     * and what the client's `read` can answer. Given, and with `details` to
     * draw what arrives, that page is written beside the list's. Absent where
     * the resource cannot be read one at a time.
     */
    record?: Readonly<{
      key: DetailsPageStateInput["key"];
      read: ListPageCall;
      /**
       * The record's state and the moves between its words, where the page
       * for one record makes them: for a resource with such a field whose
       * client can change one field of a record. Absent, that page is the
       * one written before there were moves.
       */
      moves?: NonNullable<DetailsPageStateInput["moves"]>;
      /**
       * Whether that page takes what is drawn under its record: the lists of the
       * records that point at it, which whoever mounts the page hands in.
       */
      under?: true;
    }>;
    /**
     * What the pages keep answers in, where the project keeps them in one
     * cache: the library, the resource's URL segment, which its answers are
     * kept under, and every method of its client that writes, each of which
     * tells the cache. Given, a module of hooks is written beside the pages
     * (the last of `files`), and both pages read through it. Absent, each
     * page asks the client itself, as every page did before there was a
     * choice.
     */
    data?: Readonly<{ library: DataLibraryId; slug: string; writes: readonly ListPageCall[] }>;
  }>;

type Ingested = FormSource;

const unreadable = (message: string, source: string): Diagnostic => ({
  severity: "error",
  code: "schema/unreadable",
  message,
  source,
});

const ingestZod = async (request: GenerateRequest, formDir: (name: string) => string) => {
  // Read as bytes before it is loaded as a module, for the one thing the
  // loader would not say: that the file is not UTF-8, or begins with a mark
  // nobody can see. A file that is not there is the loader's to report.
  const read = await readText(request.schemaPath);

  if (read.kind === "unreadable") {
    return failed<Ingested>([
      unreadable(notText(read, "The schema file") ?? "", request.schemaPath),
    ]);
  }

  const outcome = await fromZodModule(request.schemaPath, {
    ...(request.exportName === undefined ? {} : { exportName: request.exportName }),
    ...(request.name === undefined ? {} : { name: request.name }),
  });

  if (outcome.kind === "failed") return outcome;

  const { form, exportName } = outcome.value;
  const schemaExport = schemaExportFor(exportName, form.name);
  const from = importSpecifier(formDir(form.name), request.schemaPath);

  // The original schema is re-exported, never re-emitted: refinements,
  // transforms and custom messages have no JSON Schema form, so a regenerated
  // copy would validate less than the schema the user wrote.
  const content = reexport(exportName, schemaExport, tsString(from));

  return ok<Ingested>(
    { form, schemaExport, schemaFile: { path: `${SCHEMA_MODULE}.ts`, content } },
    outcome.diagnostics,
  );
};

const ingestDocument = async (request: GenerateRequest): Promise<Outcome<Ingested>> => {
  const read = await readText(request.schemaPath);
  const refused = notText(read, "The schema file");

  if (read.kind !== "text" || refused !== undefined) {
    return failed([unreadable(refused ?? "", request.schemaPath)]);
  }

  const parsed = parseDocument(request.schemaPath, read.text);

  if (parsed.kind === "invalid") {
    return failed([
      unreadable(`The schema file is not valid: ${parsed.message}`, request.schemaPath),
    ]);
  }

  const outcome = fromJsonSchema(parsed.document, {
    source: request.schemaPath,
    ...(request.select === undefined ? {} : { select: request.select }),
    ...(request.name === undefined ? {} : { name: request.name }),
  });

  if (outcome.kind === "failed") return outcome;

  const form = outcome.value;
  const schemaExport = `${camelCase(form.name)}Schema`;

  return ok<Ingested>(
    {
      form,
      schemaExport,
      // A document describes the data but cannot check it, so the validator the
      // store needs is generated here.
      schemaFile: { path: `${SCHEMA_MODULE}.ts`, content: emitZodSchema(form, schemaExport) },
    },
    outcome.diagnostics,
  );
};

const indexFile = (
  componentName: string,
  schemaExport: string,
  state: StateBinding,
): GeneratedFile => ({
  path: "index.ts",
  content: [
    `export { ${componentName} } from "./${componentName}";`,
    `export type { ${componentName}Props } from "./${componentName}";`,
    `export { ${schemaExport} } from "./${SCHEMA_MODULE}";`,
    `export { ${state.publicValues.join(", ")} } from "./${state.module}";`,
    `export type { ${state.publicTypes.join(", ")} } from "./${state.module}";`,
    "",
  ].join("\n"),
});

/**
 * A file that only draws a screen: a component printed from its module, and
 * marked as one (`draws` on `GeneratedFile`).
 *
 * The one place the mark is set, and not exported. Whether a file may be
 * said to be only a drawing is decided here, by what makes it, and never by
 * its name or by anything a project holds. A hook, a store, a client and a
 * validator are made elsewhere and so are not marked, whatever folder they
 * are written in. Opening another kind of file takes a call to this and a
 * line in the list `laws/drawing.test.ts` holds the marked files to.
 */
const drawnFile = (
  name: string,
  module: Parameters<typeof printModule>[0],
  imports: Parameters<typeof printModule>[1],
): GeneratedFile => ({
  path: `${name}.${TSX}`,
  content: printModule(module, imports),
  draws: true,
});

const missingAdapter = (kind: string, id: string): Diagnostic => ({
  severity: "error",
  code: "emit/capability-unsupported",
  message: `The registry lists ${kind} "${id}" as available, but this CLI has no adapter for it.`,
});

/**
 * A table of records, as one file. The caller says what the records are (their
 * fields, their type and where that is imported from); this picks the UI
 * adapter and prints.
 *
 * A field with no column is not an error, and is not kept quiet either: each is
 * reported, so that a run says what its table leaves out as well as the
 * table's own comment does.
 */
export const listTableFrom = (
  input: ListTableInput,
  target: ViewTarget,
): Outcome<GeneratedListTable> => {
  const ui = uiAdapters[target.stack.uiLibrary]?.({
    major: target.stack.uiMajor,
    componentsAlias: target.componentsAlias,
  });

  if (ui === undefined) return failed([missingAdapter("UI library", target.stack.uiLibrary)]);

  const assembled = assembleListTable(input, ui);
  const file = drawnFile(assembled.componentName, assembled.module, assembled.imports);
  const copyIn = copyInOf(target, [file]);

  return ok(
    {
      componentName: assembled.componentName,
      file,
      sorts: assembled.sorts,
      related: assembled.related,
      without: assembled.without,
      ...(copyIn === undefined ? {} : { copyIn }),
    },
    assembled.omitted.map((entry): Diagnostic => ({
      severity: "info",
      code: "emit/capability-unsupported",
      message: `${assembled.componentName} has no column for "${entry.field.path.join(".")}" (${entry.reason}): a cell shows one line of text.`,
      path: entry.field.path,
    })),
  );
};

/**
 * The page for one record, as two files, split as the list's page is: what it
 * looks like, then what it does. It draws the record in the component the
 * list's page opens one in, which is why it is handed that component's name
 * and is not written without it.
 */
const detailsPageOf = (
  source: ListPageSource,
  record: NonNullable<ListPageSource["record"]>,
  details: string,
  // The fields that component shows as the record they point at: what this
  // page asks other resources about, and no more. A component whose fields
  // were chosen may show fewer than the list's page knows of.
  pointing: readonly string[],
  ui: UiAdapter,
  // The module the page reads through, where there is a cache.
  data: DetailsPageStateInput["data"],
): NonNullable<GeneratedListPage["record"]> & Readonly<{ files: readonly GeneratedFile[] }> => {
  const related = (source.related?.fields ?? []).filter(({ field }) => pointing.includes(field));
  const state = emitDetailsPageState({
    name: source.name,
    noun: source.noun,
    key: record.key,
    client: {
      from: source.client.from,
      type: source.client.type,
      record: source.client.record,
      read: record.read,
    },
    ...(related.length === 0 ? {} : { related }),
    ...(data === undefined ? {} : { data }),
    ...(record.moves === undefined ? {} : { moves: record.moves }),
  });
  const assembled = assembleDetailsPage(
    {
      name: source.name,
      // The heading the list's page gives the same record in its dialog.
      title: `${source.noun.charAt(0).toUpperCase()}${source.noun.slice(1)}`,
      noun: source.noun,
      listTitle: source.title,
      client: { type: source.client.type, from: source.client.from },
      details: { component: details, from: `./${details}` },
      ...(record.under === undefined ? {} : { under: { record: source.client.record } }),
      state: state.binding,
    },
    ui,
  );

  return {
    componentName: assembled.componentName,
    related: related.map(({ field }) => field),
    ...(state.binding.moves === undefined ? {} : { moves: true as const }),
    files: [drawnFile(assembled.componentName, assembled.module, assembled.imports), state.file],
  };
};

/**
 * A page of records, as two files: what it does (a hook, which is the
 * framework's to write) and what it looks like (markup, which is the UI
 * adapter's). The first is written first, because what the page can do is
 * decided there and the markup is drawn to match.
 */
export const listPageFrom = (
  source: ListPageSource,
  target: ViewTarget,
): Outcome<GeneratedListPage> => {
  const ui = uiAdapters[target.stack.uiLibrary]?.({
    major: target.stack.uiMajor,
    componentsAlias: target.componentsAlias,
  });

  if (ui === undefined) return failed([missingAdapter("UI library", target.stack.uiLibrary)]);

  // First, because the page is told whether there is one and what it is called.
  const detailed =
    source.details === undefined
      ? undefined
      : assembleDetails(
          {
            name: source.name,
            noun: source.noun,
            ...source.details,
            ...(source.related === undefined
              ? {}
              : { related: source.related.fields.map(({ field }) => field) }),
          },
          ui,
        );
  // Before the pages, which are told what its hooks are called. With every
  // method the client reads and writes by, from the one source the pages are
  // written from, so that the three cannot be told of different clients.
  const queries =
    source.data === undefined
      ? undefined
      : queriesFor(source.data.library, {
          name: source.name,
          noun: source.noun,
          slug: source.data.slug,
          client: {
            from: source.client.from,
            type: source.client.type,
            list: source.client.calls.list,
            // Wherever the client reads one, and not only where a page for
            // one record is written: a screen of the project's own may read
            // one through the cache too.
            ...(source.client.calls.read === undefined ? {} : { read: source.client.calls.read }),
            writes: source.data.writes,
            ...(source.followed === undefined
              ? {}
              : {
                  follow: source.followed.call,
                  ...(source.followed.change === undefined ? {} : { changes: true as const }),
                }),
          },
        });

  if (source.data !== undefined && queries === undefined) {
    return failed([missingAdapter("data library", source.data.library)]);
  }

  const queriesFrom = queries === undefined ? undefined : `./${queries.binding.module}`;
  const state = emitListPageState({
    name: source.name,
    noun: source.noun,
    key: source.key,
    client: source.client,
    ...(queries === undefined || queriesFrom === undefined
      ? {}
      : {
          data: {
            from: queriesFrom,
            list: queries.binding.list,
            ...(queries.binding.writes === undefined ? {} : { writes: queries.binding.writes }),
            reads: queries.binding.reads,
          },
        }),
    ...(source.form === undefined ? {} : { form: source.form }),
    ...(source.filter === undefined
      ? {}
      : {
          filter: {
            type: source.filter.type,
            from: source.filter.from,
            fields: source.filter.fields.map(({ name, kind, contains, pick }) => ({
              name,
              kind,
              ...(contains === undefined ? {} : { contains }),
              ...(pick === undefined ? {} : { picked: true as const }),
            })),
            rules: source.filter.rules,
            ...(source.filter.ranges === undefined
              ? {}
              : {
                  ranges: source.filter.ranges.map(({ name, kind, from, to }) => ({
                    name,
                    kind,
                    from,
                    to,
                  })),
                }),
          },
        }),
    ...(source.sort === undefined ? {} : { sort: source.sort }),
    ...(source.followed === undefined
      ? {}
      : {
          followed: {
            from: source.followed.from,
            hook: source.followed.hook,
            following: source.followed.following,
            ...(source.followed.change === undefined ? {} : { change: source.followed.change }),
          },
        }),
    ...(source.uncounted === undefined ? {} : { uncounted: source.uncounted }),
    ...(source.exported === undefined ? {} : { exported: source.exported }),
    ...(source.imported === undefined ? {} : { imported: source.imported }),
    ...(source.byRecord === undefined ? {} : { byRecord: source.byRecord }),
    details: detailed !== undefined,
    ...(source.related === undefined ? {} : { related: source.related }),
    ...(source.under === undefined ? {} : { under: source.under }),
  });
  const assembled = assembleListPage(
    {
      name: source.name,
      title: source.title,
      noun: source.noun,
      client: { type: source.client.type, from: source.client.from },
      table: source.table,
      ...(source.form === undefined
        ? {}
        : {
            form: {
              component: source.form.component,
              from: source.form.from,
              ...(source.form.columns === undefined ? {} : { columns: source.form.columns }),
              ...(source.form.given === undefined ? {} : { given: true as const }),
            },
          }),
      ...(source.filter === undefined
        ? {}
        : {
            filters: source.filter.fields.map(({ name, label, control, pick }) => ({
              name,
              label,
              control,
              ...(pick === undefined ? {} : { pick }),
            })),
            ranges: (source.filter.ranges ?? []).map(({ name, label }) => ({
              name,
              label,
            })),
          }),
      ...(detailed === undefined
        ? {}
        : {
            details: {
              component: detailed.componentName,
              from: `./${detailed.componentName}`,
              record: source.client.record,
              // Only one whose fields were chosen can lack every field that
              // points at another record, and so take nothing for them.
              ...(source.related === undefined || detailed.related.length > 0
                ? {}
                : { related: false as const }),
            },
          }),
      state: state.binding,
    },
    ui,
  );
  const recorded =
    detailed === undefined || source.record === undefined
      ? undefined
      : detailsPageOf(
          source,
          source.record,
          detailed.componentName,
          detailed.related,
          ui,
          queries?.binding.record === undefined || queriesFrom === undefined
            ? undefined
            : {
                from: queriesFrom,
                record: queries.binding.record,
                // What a move is made through, so that the cache is told.
                ...(queries.binding.writes === undefined ? {} : { writes: queries.binding.writes }),
              },
        );
  const files: readonly GeneratedFile[] = [
    drawnFile(assembled.componentName, assembled.module, assembled.imports),
    state.file,
    ...(assembled.pick === undefined
      ? []
      : [drawnFile(assembled.pick.componentName, assembled.pick.module, assembled.pick.imports)]),
    ...(detailed === undefined
      ? []
      : [drawnFile(detailed.componentName, detailed.module, detailed.imports)]),
    ...(recorded?.files ?? []),
    // Last, so that where each of the others is among these is where it was.
    ...(queries === undefined ? [] : [queries.file]),
  ];
  const copyIn = copyInOf(target, files);

  return ok(
    {
      componentName: assembled.componentName,
      files,
      ...(detailed === undefined ? {} : { details: { componentName: detailed.componentName } }),
      ...(recorded === undefined
        ? {}
        : {
            record: {
              componentName: recorded.componentName,
              related: recorded.related,
              ...(recorded.moves === undefined ? {} : { moves: recorded.moves }),
            },
          }),
      filters: state.binding.filters,
      ranges: state.binding.ranges.map(({ name }) => name),
      sorts: state.binding.sorts,
      ...(copyIn === undefined ? {} : { copyIn }),
      ...(queries === undefined
        ? {}
        : {
            queries: {
              module: queries.binding.module,
              through: queries.binding.through,
              ...(queries.binding.heard === undefined ? {} : { heard: queries.binding.heard }),
              ...(queries.binding.writes === undefined ? {} : { writes: queries.binding.writes }),
            },
          }),
      can: state.binding.can,
      ...(state.binding.createsUnder === undefined
        ? {}
        : { createsUnder: state.binding.createsUnder }),
      related: state.binding.related !== undefined,
    },
    // Said for the reason a table says what it has no column for: a record
    // drawn without one of its fields reads as a record that did not have it.
    (detailed?.omitted ?? []).map((entry): Diagnostic => ({
      severity: "info",
      code: "emit/capability-unsupported",
      message: `${detailed?.componentName ?? ""} does not show "${entry.field.path.join(".")}" (${entry.reason}).`,
      path: entry.field.path,
    })),
  );
};

/**
 * What a stream is made from: the two inputs its halves take, as one, for the reason a
 * page's are (`ListPageSource`).
 */
export type StreamSource = Omit<StreamStateInput, "by" | "form"> &
  Pick<StreamInput, "title" | "fields" | "creator" | "shown"> &
  Readonly<{
    by: StreamStateInput["by"];
    form?: NonNullable<StreamStateInput["form"]> & Readonly<{ component: string }>;
  }>;

export type GeneratedStream = Readonly<{
  componentName: string;
  /** What it looks like, then what it does. */
  files: readonly GeneratedFile[];
  /** Whether it has the form a record is made with, for whoever may. */
  creates: boolean;
  copyIn?: Readonly<{ components: readonly string[] }>;
}>;

/** The records that point at one other, as a stream: two files, split as a page's are. */
export const streamFrom = (source: StreamSource, target: ViewTarget): Outcome<GeneratedStream> => {
  const ui = uiAdapters[target.stack.uiLibrary]?.({
    major: target.stack.uiMajor,
    componentsAlias: target.componentsAlias,
  });

  if (ui === undefined) return failed([missingAdapter("UI library", target.stack.uiLibrary)]);

  const { title, fields, creator, shown, form, ...state } = source;
  const { binding, file } = emitStreamState({
    ...state,
    ...(form === undefined ? {} : { form }),
  });
  const creates = binding.mayType !== undefined;
  const assembled = assembleStream(
    {
      name: source.name,
      title,
      noun: source.noun,
      plural: source.plural,
      fields,
      record: { type: source.client.record, from: source.client.from },
      key: source.key,
      stamp: source.stamp,
      ...(source.change === undefined ? {} : { change: source.change }),
      ...(creator === undefined ? {} : { creator }),
      by: source.by.map(({ field }) => field),
      ...(shown === undefined ? {} : { shown }),
      ...(source.related === undefined
        ? {}
        : { related: source.related.fields.map(({ field }) => field) }),
      client: { type: source.client.type, from: source.client.from },
      ...(form === undefined || !creates
        ? {}
        : {
            form: {
              component: form.component,
              from: form.from,
              ...(form.given === undefined ? {} : { given: true as const }),
            },
          }),
      state: binding,
    },
    ui,
  );
  const files = [drawnFile(assembled.componentName, assembled.module, assembled.imports), file];
  const copyIn = copyInOf(target, files);

  return ok({
    componentName: assembled.componentName,
    files,
    creates,
    ...(copyIn === undefined ? {} : { copyIn }),
  });
};

export const generateForm = async (request: GenerateRequest): Promise<Outcome<GeneratedForm>> => {
  const folderOf = (name: string): string => `${name}Form`;
  const formDir = (name: string): string => join(request.outDir, folderOf(name));

  // No `default` arm: a schema library the registry marks available must be
  // given an ingest route here, or this fails to compile.
  const ingested = await ((): Promise<Outcome<Ingested>> => {
    switch (request.stack.schemaLibrary) {
      case "zod":
        return ingestZod(request, formDir);
      case "json-schema":
      case "openapi":
        return ingestDocument(request);
      case "typebox":
      case "valibot":
      case "arktype":
      case "yup":
        return Promise.resolve(
          failed([missingAdapter("schema library", request.stack.schemaLibrary)]),
        );
    }
  })();

  if (ingested.kind === "failed") return ingested;

  const formed = formFrom(
    ingested.value,
    {
      stack: request.stack,
      ...(request.componentsAlias === undefined
        ? {}
        : { componentsAlias: request.componentsAlias }),
    },
    ingested.diagnostics,
  );

  // The header says whose the files are. It goes on here and not in
  // `formFrom`: a form written as part of something else (a resource's) is
  // given that command's, with the rest of what it writes.
  return formed.kind === "failed"
    ? formed
    : ok(
        {
          ...formed.value,
          files: formed.value.files.map((file) => withHeader(file)),
        },
        formed.diagnostics,
      );
};

/**
 * The compiler from the field model on: everything `generateForm` does once a
 * schema has been read. It reads nothing and writes nothing.
 *
 * It exists apart from `generateForm` for the callers that have fields and no
 * schema file of their own to read them from. A resource is the first: its
 * form is for what a client may *send*, which is the schema's fields less the
 * ones the server owns, validated by the resource's own input validator. No
 * file on disk describes that shape, so there is nothing to ingest.
 *
 * `before` is what was said on the way to the fields, and is carried into the
 * outcome either way.
 *
 * `layout`, where given, is the sections the form's fields are drawn in. It
 * is the caller's to have held against the fields: a name in it that is no
 * field's places nothing.
 *
 * `given` names the top-level fields whoever draws the form gives the values
 * of. The form is then of the others: it holds no value for a given field and
 * draws no control for it, and its validator is still the whole schema's.
 */
export const formFrom = (
  source: FormSource,
  target: FormTarget,
  before: readonly Diagnostic[] = [],
  layout?: FormLayout,
  given: readonly string[] = [],
): Outcome<GeneratedForm> => {
  const { schemaExport, schemaFile } = source;
  const isGiven = (field: FieldNode): boolean =>
    given.includes(field.path[field.path.length - 1] ?? "");
  const form: FormIR = {
    ...source.form,
    fields: source.form.fields.filter((field) => !isGiven(field)),
  };
  const state = stateAdapters[target.stack.stateLibrary];
  const ui = uiAdapters[target.stack.uiLibrary]?.({
    major: target.stack.uiMajor,
    componentsAlias: target.componentsAlias,
  });

  if (state === undefined || ui === undefined) {
    return failed([
      ...before,
      ...(state === undefined ? [missingAdapter("state library", target.stack.stateLibrary)] : []),
      ...(ui === undefined ? [missingAdapter("UI library", target.stack.uiLibrary)] : []),
    ]);
  }

  const stateOutput = state({
    form,
    ...(given.length === 0 ? {} : { given: source.form.fields.filter(isGiven) }),
    schemaModule: SCHEMA_MODULE,
    schemaExport,
  });
  const assembled = assembleForm(form, stateOutput.binding, ui, layout);
  const diagnostics = [...before, ...stateOutput.diagnostics, ...assembled.diagnostics];

  if (hasErrors(diagnostics)) return failed(diagnostics);

  const components: readonly GeneratedFile[] = assembled.modules.map((module) =>
    drawnFile(module.name, module, assembled.imports),
  );

  const files = [
    schemaFile,
    ...stateOutput.files,
    ...components,
    indexFile(assembled.componentName, schemaExport, stateOutput.binding),
  ];

  const copyIn = copyInOf(target, files);

  return ok(
    {
      componentName: assembled.componentName,
      folder: `${form.name}Form`,
      files,
      ...(copyIn === undefined ? {} : { copyIn }),
      names: {
        hook: stateOutput.binding.form,
        valuesFrom: stateOutput.binding.valuesFrom,
        initial: stateOutput.binding.initialValues,
        dataType: stateOutput.binding.dataType,
        ...(stateOutput.binding.given === undefined ? {} : { given: stateOutput.binding.given }),
      },
    },
    diagnostics,
  );
};
