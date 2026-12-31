import { CLIENT_MODULE } from "@formationjs/client-fetch";
import { POSTGRES_REPOSITORY_MODULE, TABLE_FILE } from "@formationjs/db-postgres";
import { templateIds, templates } from "@formationjs/project";
import type { Status } from "@formationjs/registry";
import {
  apiClientIds,
  apiClients,
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  dataLibraries,
  dataLibraryIds,
  databaseIds,
  databases,
  frameworkIds,
  frameworks,
  agentSurfaceIds,
  agentSurfaces,
  graphIds,
  graphs,
  schemaLibraries,
  schemaLibraryIds,
  stateLibraries,
  stateLibraryIds,
  testRunnerIds,
  testRunners,
  uiLibraries,
  uiLibraryIds,
} from "@formationjs/registry";
import { operations } from "@formationjs/resource";
import {
  HANDLERS_MODULE,
  MODEL_MODULE,
  EXAMPLE_MODULE,
  OPENAPI_MODULE,
  REPOSITORY_MODULE,
  ROUTES_MODULE,
  TYPES_MODULE,
} from "@formationjs/server-kit";
import type { Command } from "commander";

import { NO_KEY } from "./create-keys.js";
import { SCHEMA_MODULE } from "./ingest.js";
import { likeParts } from "./like.js";
import { takesList } from "./list-flag.js";

/**
 * The CLI described as data, for whatever drives it without reading `--help`:
 * a coding agent, an editor integration, a script.
 *
 * An agent that does not know a generator exists writes the code by hand, and
 * one that half-knows it guesses at flags. So the description has to be
 * something a tool can fetch in one call and trust completely. Two rules make
 * it trustworthy:
 *
 * - The commands, flags, defaults and help text are read off the commander
 *   program that actually parses the command line. Nothing here restates a
 *   flag, so nothing here can fall behind one.
 * - The values a flag takes are read off the registry, with each one's status.
 *   `planned` entries are listed on purpose, for the same reason the flag
 *   parser names them: "not yet" is a different answer from "no such thing".
 */

export type Choice = Readonly<{
  id: string;
  label: string;
  status: Status;
}>;

export type DescribedOption = Readonly<{
  /** The flag as typed: `--state`. */
  flag: string;
  /** How its value is written in usage text (`id`, `dir`); absent for a switch. */
  value?: string;
  /** The command refuses to run without it. */
  required: boolean;
  /** Takes a comma-separated list. */
  list: boolean;
  default?: unknown;
  description: string;
  /** Every value the flag accepts, where that is a closed set. */
  choices?: readonly Choice[];
}>;

export type DescribedFile = Readonly<{
  /** Relative to the folder the run creates. `<Name>` stands for the generated name. */
  path: string;
  role: string;
  /** When the file is written, if not on every run. */
  when?: string;
}>;

export type DescribedCommand = Readonly<{
  name: string;
  summary: string;
  argument?: Readonly<{ name: string; description: string }>;
  options: readonly DescribedOption[];
  /** What a successful run writes. Absent for a command that generates nothing. */
  produces?: Readonly<{
    folder: string;
    files: readonly DescribedFile[];
    /**
     * A second folder the same run writes, where it writes one, with what
     * makes it and what goes in it. A list of its own and not more entries in
     * `files`: those are relative to `folder`, and these are somewhere else.
     */
    web?: Readonly<{ folder: string; when: string; files: readonly DescribedFile[] }>;
  }>;
}>;

export type CliDescription = Readonly<{
  name: string;
  version: string;
  summary: string;
  commands: readonly DescribedCommand[];
  /** The shape of the document `--json` prints. */
  result: Readonly<Record<string, string>>;
}>;

const choicesFrom = <Id extends string>(
  ids: readonly Id[],
  entry: (id: Id) => Readonly<{ label: string; status: Status }>,
): readonly Choice[] => ids.map((id) => ({ id, label: entry(id).label, status: entry(id).status }));

/**
 * A UI library that pins majors is selected as `id@major`, so each supported
 * major is a choice of its own, beside the bare id (which means the current one).
 */
const uiChoices = (): readonly Choice[] =>
  uiLibraryIds.flatMap((id) => {
    const library = uiLibraries[id];
    const majors = library.majors;

    return [
      { id, label: library.label, status: library.status },
      ...(majors === undefined
        ? []
        : majors.supported.map((major) => ({
            id: `${id}@${major}`,
            label: `${library.label} ${major}`,
            status: library.status,
          }))),
    ];
  });

const schemaChoices = (): readonly Choice[] =>
  choicesFrom(schemaLibraryIds, (id) => schemaLibraries[id]);

const operationChoices = (): readonly Choice[] =>
  operations.map((operation) => ({ id: operation, label: operation, status: "available" }));

/**
 * Which flags take a value from a closed set, and where the set lives. Keyed by
 * command and flag; `describe.test.ts` fails if a key here names a flag the
 * program no longer has, which is the one way this table could go stale.
 */
export const CHOICES: Readonly<Record<string, () => readonly Choice[]>> = {
  "generate --state": () => choicesFrom(stateLibraryIds, (id) => stateLibraries[id]),
  "generate --ui": uiChoices,
  "generate --schema": schemaChoices,
  "generate --framework": () => choicesFrom(frameworkIds, (id) => frameworks[id]),
  "generate --syntax": () => [
    { id: "ts", label: "TypeScript", status: "available" },
    { id: "js", label: "JavaScript", status: "planned" },
  ],
  // The ones that test a component: a browser's run is of an app, and is
  // `create`'s to write.
  "generate --tests": () =>
    choicesFrom(
      testRunnerIds.filter((id) => testRunners[id].style === "component"),
      (id) => testRunners[id],
    ),
  // Not the ones in Java, whose classes are written for a project and are
  // refused here: `create --template` has that one.
  "resource --api": () =>
    choicesFrom(
      apiFrameworkIds.filter((id) => apiFrameworks[id].language !== "java"),
      (id) => apiFrameworks[id],
    ),
  "resource --db": () => choicesFrom(databaseIds, (id) => databases[id]),
  "resource --client": () => choicesFrom(apiClientIds, (id) => apiClients[id]),
  "resource --state": () => choicesFrom(stateLibraryIds, (id) => stateLibraries[id]),
  "resource --ui": uiChoices,
  // Not in the registry: it is not a library with a status, it is which of
  // this generator's own views to write. Two sizes of one thing: the page is
  // the table with what manages it around it.
  "resource --list": () => [
    { id: "table", label: "Table", status: "available" },
    { id: "page", label: "Page", status: "available" },
  ],
  "resource --schema": schemaChoices,
  "create --template": () => choicesFrom(templateIds, (id) => templates[id]),
  // What the templates offer, not what the registry lists: a framework with an
  // adapter but no template layer cannot be created with.
  "create --api": () =>
    choicesFrom(
      apiFrameworkIds.filter((id) =>
        templateIds.some((template) => (templates[template].options.api ?? []).includes(id)),
      ),
      (id) => apiFrameworks[id],
    ),
  // The same rule: the ways a template has files for, with the registry's
  // word on each.
  "create --auth": () =>
    choicesFrom(
      authIds.filter((id) =>
        templateIds.some((template) => (templates[template].options.auth ?? []).includes(id)),
      ),
      (id) => auths[id],
    ),
  // And the kits a template has files for.
  "create --ui": () =>
    choicesFrom(
      uiLibraryIds.filter((id) =>
        templateIds.some((template) => (templates[template].options.ui ?? []).includes(id)),
      ),
      (id) => uiLibraries[id],
    ),
  // The same rule again, with `none` first, which is no runner of the
  // registry's and is what leaving the flag out means.
  "create --tests": () => [
    { id: NO_KEY, label: "None: no browser is started", status: "available" },
    ...choicesFrom(
      testRunnerIds.filter((id) =>
        templateIds.some((template) => (templates[template].options.tests ?? []).includes(id)),
      ),
      (id) => testRunners[id],
    ),
  ],
  // The registry's list, and not the templates': no template has a file for
  // any of these three, so which of them a project can be created with is
  // what the registry says is written. `none` first, which is no library of
  // the registry's and is what leaving the flag out means.
  "create --data": () => [
    { id: NO_KEY, label: "None: each page keeps what it was answered", status: "available" },
    ...choicesFrom(dataLibraryIds, (id) => dataLibraries[id]),
  ],
  // The registry has `none` among these itself.
  "create --graphql": () => choicesFrom(graphIds, (id) => graphs[id]),
  "create --mcp": () => choicesFrom(agentSurfaceIds, (id) => agentSurfaces[id]),
  "resource --operations": operationChoices,
  // `add` takes the same two closed sets as `resource`, and an agent that was
  // told the values for one was left to guess that they hold for the other.
  "add --schema": schemaChoices,
  "add --operations": operationChoices,
  "add --without": () => likeParts.map((id) => ({ id, label: id, status: "available" })),
};

/**
 * What `resource` writes into the resource's folder, beside a TypeScript API.
 * Apart from the table below for the web side's entries to be taken from: the
 * client and what is drawn with it are the same files in both folders, and
 * are described once.
 */
const RESOURCE_FILES: readonly DescribedFile[] = [
  { path: `${SCHEMA_MODULE}.ts`, role: "the Zod validator", when: "--api" },
  {
    path: `${MODEL_MODULE}.ts`,
    role: "the input validator, and the record, input and key types",
    when: "--api",
  },
  {
    path: `${REPOSITORY_MODULE}.ts`,
    role: "the repository type the handlers call, and an in-memory implementation",
    when: "--api",
  },
  {
    path: `${HANDLERS_MODULE}.ts`,
    role: "what each operation answers over HTTP (status and body), with no web framework in it",
    when: "--api",
  },
  {
    path: `${OPENAPI_MODULE}.ts`,
    role: "the routes described as part of an OpenAPI 3.1 document, from the validators themselves",
    when: "--openapi",
  },
  {
    path: `${EXAMPLE_MODULE}.ts`,
    role: "two request bodies the input validator accepts, one to create a record and one to replace it, made from the schema: what a test writes with",
    when: "--api, for a resource that can be created and whose schema says enough to make a record from (the run warns when it does not)",
  },
  {
    path: `${ROUTES_MODULE}.ts`,
    role: "the routes: the chosen framework bound to those handlers",
    when: "--api",
  },
  { path: TABLE_FILE, role: "the database table", when: "--db" },
  {
    path: `${POSTGRES_REPOSITORY_MODULE}.ts`,
    role: "the repository type implemented on that table",
    when: "--api and --db",
  },
  {
    path: `${CLIENT_MODULE}.ts`,
    role: "a typed client for the routes",
    when: "--client",
  },
  { path: "index.ts", role: "the folder's public API", when: "--api" },
  {
    path: "<Name>ListTable.tsx",
    role: "a table of the records the client's list returns, one to a row: a column for each field one line of text can show, a View, an Edit and a Remove button for a caller who is handed the callbacks, and for one who is handed `onSort` a heading that is a button on each column the routes sort a list by (it says the direction it is handed in `sort`, in `aria-sort` too). It draws what it is given; loading, paging and putting in order are the page's",
    when: "--list table or --list page (needs --ui and --client)",
  },
  {
    path: "<Name>ListPage.tsx",
    role: "the page the records are managed on: the table a page at a time, a control over it for each field the routes narrow a list by that a person would type or pick (exact match) and two for each field they narrow it to a range of, a least and a most (a number typed, a day picked from the browser's own date control; a point in time is picked as a day too, of the time zone of whoever is looking), all asked for together on Apply, a press of a column's heading putting the list in order by that column's field where the routes sort by it (from the smallest, then from the largest, then the list's own order; one field at a time), each row's View opening its record (over the list, or wherever `onView` sends it), a New button and each row's Edit opening the form in a dialog, a question before a removal, and whatever went wrong said over the list. It takes the client and what the caller may do (`may`), which decides the buttons drawn and is not access control",
    when: "--list page (needs --ui and --client; opens the form where --state is given)",
  },
  {
    path: "use<Name>ListPage.ts",
    role: "what that page does, as one hook with no markup in it: loading, paging, narrowing (by a field's value and by the two ends of a range, each held as its control's text under the routes' own name for the parameter, checked by the routes' own rule before anything is asked, and a day picked for a point in time turned into the first or the last millisecond of that day where the browser is), holding what the list is in order of (`sort`, and `sortBy` for a heading to call; sent with every list call), holding a record up to be read, opening the form on a record, saving through the client, removing, and one sentence for each reply the client can give that is not the one asked for",
    when: "--list page",
  },
  {
    path: "<Name>Details.tsx",
    role: "one record, read on its own: each field's name beside its value, written as the table writes it, with a group under its own name and a list item by item. It takes a `record` and nothing else, fetches nothing, and is what the page opens a row in. A field it has no way to draw (a secret, a file, a union) is left out, and the run says which",
    when: "--list page",
  },
  {
    path: "<Name>DetailsPage.tsx",
    role: "a page for one record, for an address of its own (/orders/42): it takes the client, the key as the address holds it (`id`, text) and optionally a link back to the list (`back`), asks for the record, and draws it in <Name>Details. It imports no router: whatever routes the app hands it the key",
    when: "--list page, where the resource can be read one at a time",
  },
  {
    path: "use<Name>DetailsPage.ts",
    role: "what that page does, as one hook with no markup in it: reading the key, asking the client for the record, asking again, and one sentence for each reply that is not the record",
    when: "--list page, where the resource can be read one at a time",
  },
  {
    path: "<Name>Form/",
    role: "the form for what a client may send, in a folder of its own with the files `generate` writes: schema.ts (the routes' own input validator, re-exported from the model), the state module, controls.tsx, <Name>Form.tsx and index.ts. It has no control for a field the server owns. Its onSubmit may return the client's `invalid` issues, and shows each beside its field",
    when: "--state and --ui (needs --api)",
  },
];

/** The entry above for a path, as a list of one: empty for a path with none, which a test rules out. */
const asBesideRoutes = (path: string): readonly DescribedFile[] =>
  RESOURCE_FILES.filter((file) => file.path === path);

/**
 * The web side of a resource whose routes are in another language, in the
 * order its folder holds it. What a browser needs and nothing that is a
 * server: no repository, no handlers, no routes, no description, no table.
 *
 * The client and everything drawn with it are the entries above, word for
 * word, because they are those files: one emitter writes each, wherever it
 * goes. Three are said again. The validator and the model are written
 * whenever this folder is, where beside TypeScript routes it is `--api` that
 * writes them; and the index exports less.
 */
const WEB_FILES: readonly DescribedFile[] = [
  { path: `${SCHEMA_MODULE}.ts`, role: "the Zod validator" },
  {
    path: `${MODEL_MODULE}.ts`,
    role: "the input validator, and the record, input and key types",
  },
  {
    path: `${TYPES_MODULE}.ts`,
    role: "the types the client is written in terms of, and nothing that runs: what a list is narrowed to (a field's value, and the two ends of each range), what it is in order of, a page of records, and one thing wrong with a request. Beside a TypeScript API the repository and the handlers modules declare them, and they are the same declarations",
    when: "for a resource that can be listed, or that takes a body it can refuse",
  },
  ...asBesideRoutes(`${CLIENT_MODULE}.ts`),
  {
    path: "index.ts",
    role: "the folder's public API: the validator, the model, the types and the client, with nothing of a server among them",
  },
  ...[
    "<Name>ListTable.tsx",
    "<Name>ListPage.tsx",
    "use<Name>ListPage.ts",
    "<Name>Details.tsx",
    "<Name>DetailsPage.tsx",
    "use<Name>DetailsPage.ts",
    "<Name>Form/",
  ].flatMap(asBesideRoutes),
];

/**
 * What each generating command writes. The module names are the emitters' own
 * constants, and the golden project checks every file a real run reports
 * against this list, so a file added to an emitter and not here fails a test.
 */
export const PRODUCES: Readonly<Record<string, NonNullable<DescribedCommand["produces"]>>> = {
  generate: {
    folder: "<out>/<Name>Form",
    files: [
      { path: `${SCHEMA_MODULE}.ts`, role: "the Zod validator" },
      {
        path: "store.ts",
        role: "the state and one hook per kind of control",
        when: "--state zustand",
      },
      {
        path: "form.ts",
        role: "the form library's form and one hook per kind of control",
        when: "any other --state",
      },
      { path: "controls.tsx", role: "the UI library's controls, bound to those hooks" },
      { path: "<Name>Form.tsx", role: "the form component" },
      { path: "index.ts", role: "the folder's public API" },
    ],
  },
  resource: {
    folder: "<out>/<plural-name>",
    files: RESOURCE_FILES,
    web: {
      folder: "<web-out>/<plural-name>",
      when: "--web-out, beside --api axum, with --client, --state and --ui, or --list: the routes are the Rust module under --out, and this folder is the TypeScript that calls them",
      files: WEB_FILES,
    },
  },
  schemas: {
    folder: "<out>",
    files: [
      {
        path: "<title>.json",
        role: "one table's JSON Schema, for formation add: named for the table in the singular and in kebab-case (customers is customer.json). Written once and the person's from then on: none is replaced without --force, and none is recorded in the manifest",
      },
    ],
  },
};

const RESULT: CliDescription["result"] = {
  ok: "true when the files were generated (and, without --dry-run, written); for check-template, true when no combination of the template's options has an error",
  command:
    'the command that ran; "formation" when the command line was refused before any command began',
  name: "what was generated, such as ProfileForm or Order; for schemas, the file name of the dump read",
  stack: "the stack it was generated for, as a label",
  files:
    'every generated file as { path, content, status }; status is "written", "unchanged", "planned" under --dry-run, or "removed": a file an earlier sync or add generated that the config no longer produces and nobody had edited, deleted (under --dry-run: it would be), with empty content. With --diff, a file that would change also has diff: the lines it would lose and gain, as a unified diff without its two file lines; a new SQL file has every line of it, and any other new file has none. After an upgrade a file of the template\'s also has upgraded, what became of it: "new", "taken" (nobody had edited it), "same" (it already was the template\'s), "merged", "holds-it" (edited here, and the template\'s change was in it already), "conflict" (merged, but for what both changed, which is as it was here), "beside" (left as it was, with the template\'s under .formation/upgrade/) or "kept" (edited here, and the template has not changed it). Each path is relative to the working directory. A resource written with --web-out has two folders, and the files of both are here, those of the routes first. So has every resource of a project whose service is in Rust and whose config has a "web" section: sync and add list each resource\'s Rust module, then its web side under that section\'s "out"',
  diagnostics:
    "everything the run has to say as { severity, code, message, path?, source? }: errors when it failed, approximations when it did not",
  problem:
    'when not ok, why: "usage" (fix the command, the project\'s config or its Prettier setup, or wait for another run in the same project to finish), "input" (fix the schema), "blocked" (edited files stand in the way; see blocked and standing), "io" (the file system refused a read or a write; fix what the message names and run again), "bug" (formation emitted invalid code or stopped on an error it did not expect)',
  blocked: "for problem blocked: the edited files, which --force would overwrite",
  standing:
    'for problem blocked: what stands in the way in each of those files, in their order, as { path, diff, belongs, moved }. diff is what the file holds set against what the run would write, as a unified diff without its two file lines: a line that begins "-" is formation\'s, one that begins "+" is the project\'s, and --force discards the "+" lines. belongs says where a change like that goes, since it cannot stay in the file: "drawn" (the file only draws a screen: in a project, order, sections and columns are "layout" on the resource in formation.config.json and colours are "theme" under "web" with Material UI and the app\'s own stylesheet with shadcn, and a part of the project\'s own goes in a component beside the file), "derived" (the file follows from the schema and from the config, "access", "records", "moves" and "operations" on a resource and "theme" under "web" for the theme module, or from the flags of generate and resource: change those, or put the code in a file beside it) or "unrecorded" (formation has no record of writing the file). Which of the first two a file is comes from the generator and cannot be set. moved is true where formation\'s own text for the file is no longer what the manifest records, so some of the lines may be formation\'s and not an edit',
  reproduce: "the command line that reproduces the run",
  checked:
    "only from check-template: every way the template's options combine, in the order tried, as { choices, files, errors, warnings }; choices has one value per option, files is how many the project would hold (0 where it could not be put together), and the diagnostics say which combinations each finding is in",
  suggested:
    "only from suggest: what was asked and what came of it, as { endpoint, model, sent, requests, questions, unsettled, inputTokens, suggestions }; requests is every request exactly as sent (or, under --dry-run, as it would be), sent is false under --dry-run and where there was nothing to ask, unsettled is the ids of the yes-or-no questions answered neither way, and suggestions is each one as { kind, field?, message, change, evidence }, where change is the flag to pass or the keyword to write and evidence is how likely each answer it rests on was. Such a run writes nothing, so files is empty. A run that sent its requests and was not answered (ok false, suggest/unanswered) carries it too, with no suggestions: that is not the same as nothing to suggest",
  next: "what to type next: after create, how to enter and run the project; after generate with a UI kit that is copied into the app (shadcn), the command that adds the components the form imports",
};

/** `--state <id>` → `id`; `--force` → undefined. */
const valueName = (flags: string): string | undefined => /[<[]([^>\]]+)[>\]]/.exec(flags)?.[1];

const describeCommand = (command: Command): DescribedCommand => {
  const name = command.name();
  const argument = command.registeredArguments[0];
  const produces = PRODUCES[name];

  return {
    name,
    summary: command.description(),
    ...(argument === undefined
      ? {}
      : { argument: { name: argument.name(), description: argument.description } }),
    options: command.options.map((option) => {
      const flag = option.long ?? option.flags;
      const value = valueName(option.flags);
      const choices = CHOICES[`${name} ${flag}`]?.();
      const list = takesList(option);

      return {
        flag,
        ...(value === undefined ? {} : { value }),
        required: option.mandatory,
        list,
        // A switch's default of `false` says nothing a reader needs, and a
        // list has none; a real default (a directory, a framework) does.
        ...(option.defaultValue === undefined || option.defaultValue === false || list
          ? {}
          : { default: option.defaultValue as unknown }),
        description: option.description,
        ...(choices === undefined ? {} : { choices }),
      };
    }),
    ...(produces === undefined ? {} : { produces }),
  };
};

export const describeProgram = (program: Command): CliDescription => ({
  name: program.name(),
  version: program.version() ?? "0.0.0",
  summary: program.description(),
  commands: program.commands.map(describeCommand),
  result: RESULT,
});
