import { relative, resolve } from "node:path";

import type { DeliveredFile, RunResult } from "@formationjs/cli";
import {
  buildProgram,
  crashedRun,
  describeProgram,
  executeAdd,
  executeCheckTemplate,
  executeCreate,
  executeGenerate,
  executeResource,
  executeSync,
  forgetFormatterConfig,
  isTemplatePath,
  jsonText,
  likePartsSaid,
  staysInside,
  withChanges,
} from "@formationjs/cli";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { argumentsOf, heldTo } from "./arguments.js";

/**
 * formation's generators as MCP tools.
 *
 * The premise of the whole project is that a coding agent should spend a few
 * hundred tokens on a schema instead of tens of thousands on the code that
 * follows from it. That only happens if the agent can find the generator and
 * call it in one step, which is what this server is for.
 *
 * Two decisions follow from that premise and are easy to get backwards:
 *
 * - **A tool writes the files; it does not hand them back.** The obvious
 *   design returns every generated file in the tool result. But a result is
 *   read by the model, so 15 KB of generated code returned is 15 KB of tokens
 *   spent to deliver code the agent was trying not to spend tokens on. By
 *   default a result lists each file's path, status and size. Contents are
 *   there for the asking (`contents: true`), for the agent that needs to read
 *   one before deciding.
 * - **Nothing leaves the directory the server was started in.** A Zod schema
 *   is a module, and reading it means running it. So every path a run reads,
 *   runs or writes must resolve inside that directory, and one that does not
 *   is refused before anything is loaded or written. That is every path, from
 *   wherever it comes: the ones a tool is handed as arguments (a schema, an
 *   output directory, a project's directory), and the ones a project run takes
 *   from `formation.config.json` (`out`, `app`, `migrations`, each resource's
 *   `schema`), which the run checks itself when it is given this directory to
 *   stay within. The second half was missing: `sync_project` read all its
 *   paths from the config, so the rule held for whoever called a tool and not
 *   for whoever wrote the checkout. And "inside" is where a path leads, not
 *   how it is spelt (`staysInside`): a junction or a symbolic link in the
 *   project is spelt like any other folder. A third half, then: the folders
 *   a run is given are not the files it writes. `src` is in the project, and
 *   `src/tasks` in it can be a link a checkout came with, through which a
 *   resource's files were written somewhere else. So every run is also told
 *   this directory (`within`), and asks where each file it would write
 *   leads before it writes any (`run/outside`).
 *
 *   One thing is read from above it on purpose: how to lay a file out.
 *   Prettier looks for its configuration beside a file and then in each
 *   folder above it, and stopping at this directory would lay files out
 *   as the project's own Prettier does not. A configuration that is a
 *   module is run, as Prettier runs it, by a dry run too.
 *
 * A project does not have to be that directory. An agent starts the server
 * above the project it is about to create, and cannot `cd` afterwards. So the
 * project tools take the project's `directory`, and `create_project` answers
 * with the value to pass.
 *
 * The tools are thin: each one is the same run `formation generate` and
 * `formation resource` perform (`executeGenerate`, `executeResource`), so a
 * result here and a `--json` document there cannot disagree.
 *
 * One thing a server adds that a command line does not have to: a model calls
 * several tools in one turn, and the SDK starts them all at once. Runs in one
 * directory read and write the same config, snapshot and manifest, so here
 * they take turns (`serially`, below).
 */

export type ServerOptions = Readonly<{
  /**
   * The directory the tools read schemas from and write into, and may not
   * leave: a project, or a directory with projects in it. Default: where the
   * process runs.
   */
  cwd?: string;
}>;

/** A file as a tool result reports it: where, what happened, how big, and its text only on request. */
type ListedFile = Omit<DeliveredFile, "content" | "diff"> &
  Readonly<{ bytes: number; lines: number; content?: string; diff?: string }>;

type ToolRun = Omit<RunResult, "files"> & Readonly<{ files: readonly ListedFile[] }>;

const listed = (file: DeliveredFile, contents: boolean): ListedFile => ({
  path: file.path,
  status: file.status,
  bytes: Buffer.byteLength(file.content, "utf8"),
  lines:
    // A removed file is reported with no content, and that is no lines, not
    // the one that splitting an empty string would count.
    file.content === ""
      ? 0
      : file.content.split("\n").length - (file.content.endsWith("\n") ? 1 : 0),
  ...(contents ? { content: file.content } : {}),
  ...(file.diff === undefined ? {} : { diff: file.diff }),
});

const lean = (result: RunResult, contents: boolean): ToolRun => ({
  ...result,
  files: result.files.map((file) => listed(file, contents)),
});

/**
 * A resource run's sentences, with the one flag that is not an argument of
 * this tool said as the argument it is. The CLI's sentences name flags, and
 * every other flag a resource run speaks of is an argument here by the same
 * word (`--api` is `api`, `--client` is `client`). `--web-out` is `webOut`, and
 * a model told to "pass --web-out" has no argument of that name to pass.
 *
 * Only what is said is changed. The command a run can be repeated with stays
 * the CLI's own: it is a command line, and that is how the flag is spelled on one.
 */
const inArguments = (result: RunResult): RunResult => ({
  ...result,
  diagnostics: result.diagnostics.map((diagnostic) => ({
    ...diagnostic,
    message: diagnostic.message.replaceAll("--web-out", "webOut"),
  })),
});

type ToolAnswer = Readonly<{
  content: { type: "text"; text: string }[];
  isError?: boolean;
}>;

const answer = (value: unknown, failed: boolean): ToolAnswer => ({
  // `jsonText`, not `JSON.stringify`: this text is read by a model, and a
  // path or a file's contents may hold a character that draws as nothing.
  // It is written as its escape, which a model can see and a parser undoes.
  content: [{ type: "text", text: jsonText(value, 2) }],
  ...(failed ? { isError: true } : {}),
});

/** A directory as an argument names it: relative to the server's, with forward slashes. */
const named = (cwd: string, directory: string): string => {
  const path = relative(cwd, resolve(cwd, directory)).split("\\").join("/");

  return path === "" ? "." : path;
};

/**
 * A project run as a model can act on it. The CLI's sentence for a directory
 * with no config in it ends "Run this from a project's root", which is advice
 * for somebody with a shell. Here the working directory is an argument, so the
 * sentence says which argument, and where to get its value.
 */
const forModel = (result: RunResult, directory: string): RunResult => ({
  ...result,
  diagnostics: result.diagnostics.map((diagnostic) =>
    diagnostic.code === "project/config-missing"
      ? {
          ...diagnostic,
          message: `There is no formation.config.json in "${directory}"${directory === "." ? ", the directory this server runs in" : ""}. Pass the project's directory as "directory" (the result of create_project names it), or start a project with create_project.`,
        }
      : diagnostic,
  ),
});

// The run each directory's next one waits for. The one piece of state this
// module keeps, and a mutable one on purpose: a queue is what it remembers.
// Keyed by directory rather than held per server, so two servers started on
// one project in one process share a queue as they share the project.
const turns = new Map<string, Promise<unknown>>();

/**
 * A run, made fit for a model to call: in its turn, and never a throw.
 *
 * In its turn, because the SDK runs the tool calls of one turn concurrently,
 * and two runs in one project each read the config, the migration snapshot and
 * the manifest before either wrote them back: the second to finish undid the
 * first, and both answered ok. The lock every run takes would have made the
 * later one wait, and fail once it had waited ten seconds. Queued here, it is
 * simply run next, however long the one before it takes.
 *
 * With nothing kept from the run before of how files are laid out, so that a
 * configuration somebody added since is the one it goes by.
 *
 * Never a throw, because the SDK turns one into a bare error string, where
 * every other result is a run an agent can read the problem off.
 */
const serially =
  <Arguments extends readonly unknown[]>(
    directory: string,
    command: RunResult["command"],
    execute: (...args: Arguments) => Promise<RunResult>,
  ) =>
  (...args: Arguments): Promise<RunResult> => {
    const task = (): Promise<RunResult> =>
      // Called inside `then`, so that a throw before the first `await` is
      // caught like a rejection.
      forgetFormatterConfig()
        .then(() => execute(...args))
        .catch((cause: unknown) => crashedRun({ command }, cause));
    // After the run before it, however that one ended.
    const turn = (turns.get(directory) ?? Promise.resolve()).then(task, task);

    turns.set(directory, turn);

    return turn;
  };

const outside = (command: RunResult["command"], what: string, path: string): RunResult => ({
  ok: false,
  command,
  files: [],
  problem: "usage",
  diagnostics: [
    {
      severity: "error",
      code: "stack/unknown-option",
      message: `${what} "${path}" is outside the project this server was started in, as it is written or through a link. Paths must stay inside it.`,
    },
  ],
});

// Shared by both generating tools, so the two describe a run the same way.
const run = {
  write: z
    .boolean()
    .optional()
    .describe(
      "Write the files into the project (default true). false is a dry run: everything is generated and reported, nothing is written.",
    ),
  force: z
    .boolean()
    .optional()
    .describe(
      "Overwrite files that were edited after formation wrote them. Without it such files block the run and nothing is written.",
    ),
  contents: z
    .boolean()
    .optional()
    .describe(
      "Include each file's text in the result (default false). Leave this off unless you need to read the code: the files are on disk, and their text costs tokens.",
    ),
  changes: z
    .boolean()
    .optional()
    .describe(
      "A dry run, as write false is, that also gives each file it would change the lines it would lose and gain, as `diff`: a unified diff without its two file lines. A new SQL file (a migration) is given whole; any other new file has no diff. Use it to read what a changed schema or a new version would do before it is done, for far fewer tokens than contents.",
    ),
};

/** What a tool was asked about writing: the three arguments every generating tool shares. */
type Asked = Readonly<{ write?: boolean | undefined; changes?: boolean | undefined }>;

/**
 * Whether a run writes nothing. Asked to show its changes, it does not make
 * them, as `--diff` does not on the command line: what is shown is against
 * what is there.
 */
const dry = (args: Asked): boolean => args.write === false || args.changes === true;

/**
 * A run with the lines each file would change by, where they were asked for.
 * `where` is the directory the run's paths are relative to, which is the
 * run's own and not always this server's.
 */
const shown = (result: RunResult, args: Asked, where: string): Promise<RunResult> =>
  args.changes === true ? withChanges(result, where) : Promise.resolve(result);

const source = {
  schema: z
    .string()
    .describe(
      "Path to the schema, relative to where this server runs: a Zod module (.ts, .js), or a JSON Schema / OpenAPI document (.json, .yaml).",
    ),
  schemaLibrary: z
    .string()
    .optional()
    .describe("zod, json-schema or openapi. Only needed when the file extension does not say."),
  select: z
    .string()
    .optional()
    .describe("For a document holding several schemas: which one, by name or as a #/JSON/pointer."),
  exportName: z
    .string()
    .optional()
    .describe(
      "For a Zod module: which export holds the schema. Default: the default export, else the only schema.",
    ),
  name: z.string().optional().describe("Overrides the name derived from the schema."),
};

// Shared by the two tools that act on a project, so both say where it is the
// same way.
const located = {
  directory: z
    .string()
    .optional()
    .describe(
      "The project's directory: the one that holds formation.config.json, relative to where this server runs. Default: where this server runs. For a project made by create_project, pass the directory its result names. File paths in the result are relative to this directory.",
    ),
};

export const createServer = (options: ServerOptions = {}): McpServer => {
  const cwd = resolve(options.cwd ?? process.cwd());
  const server = new McpServer({ name: "formation", version: buildProgram().version() ?? "0.0.0" });
  /**
   * The one way a tool is registered here, so that none can be without the
   * check: a call with an argument the tool does not have, one of the wrong
   * kind or a required one missing is refused before the tool is asked.
   * `command` is the run the refusal is answered as.
   */
  const offer = <Shape extends z.ZodRawShape>(
    name: string,
    command: RunResult["command"],
    {
      inputSchema,
      ...said
    }: Readonly<{
      title: string;
      description: string;
      inputSchema: Shape;
      annotations: ToolAnnotations;
    }>,
    execute: (args: z.infer<z.ZodObject<Shape>>) => Promise<ToolAnswer>,
  ): void => {
    server.registerTool(name, { ...said, inputSchema: argumentsOf(inputSchema) }, async (args) => {
      const held = heldTo(command, args, inputSchema);

      switch (held.kind) {
        case "taken":
          return execute(held.args);
        case "refused":
          return answer(lean(held.run, false), true);
      }
    });
  };
  // Every run in this server's directory goes through one queue, whichever
  // project inside it the run is for, and `create` included: the project it
  // makes is a directory inside this one.
  const generate = serially(cwd, "generate", executeGenerate);
  const resource = serially(cwd, "resource", executeResource);
  const create = serially(cwd, "create", executeCreate);
  const add = serially(cwd, "add", executeAdd);
  const sync = serially(cwd, "sync", executeSync);

  offer(
    "describe",
    "formation",
    {
      title: "Describe formation",
      description:
        "What formation can generate: every command, every flag, the values each flag takes and whether each is available or only planned, and the files a run writes. It also says what each field of a tool result means: a file's status (written, unchanged, planned, removed) and, when a run fails, why (problem: usage, input, blocked, io or bug). Call this once before the first generate, instead of guessing at stacks.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => answer(describeProgram(buildProgram()), false),
  );

  offer(
    "generate_form",
    "generate",
    {
      title: "Generate a form",
      description:
        "Generate a complete, typed React form from a schema, for a chosen state library and UI library: validator, state, bound controls, the form component. Use this instead of writing a form by hand whenever a Zod schema, JSON Schema or OpenAPI document describes the data. The output compiles as written; anything the generator could not represent is reported in diagnostics, never silently dropped.",
      inputSchema: {
        ...source,
        state: z
          .string()
          .describe(
            "What holds the form's values, such as zustand, formstand, react-hook-form or tanstack-form. See describe for the full list.",
          ),
        ui: z
          .string()
          .describe(
            "What draws the form: mui (optionally pinned to a major, mui@7 or mui@9) or shadcn. With shadcn the result's next holds the command that adds the components the form imports. See describe.",
          ),
        out: z
          .string()
          .optional()
          .describe(
            "Directory the form's folder is created in, relative to where this server runs. Default ./src/components/forms.",
          ),
        ...run,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const out = args.out ?? "./src/components/forms";

      if (!(await staysInside(cwd, args.schema)))
        return answer(outside("generate", "The schema", args.schema), true);
      if (!(await staysInside(cwd, out)))
        return answer(outside("generate", "The output directory", out), true);

      const ran = await generate(
        args.schema,
        {
          framework: "react",
          state: args.state,
          ui: args.ui,
          syntax: "ts",
          tests: [],
          out,
          force: args.force === true,
          dryRun: dry(args),
          ...(args.schemaLibrary === undefined ? {} : { schema: args.schemaLibrary }),
          ...(args.select === undefined ? {} : { select: args.select }),
          ...(args.exportName === undefined ? {} : { exportName: args.exportName }),
          ...(args.name === undefined ? {} : { name: args.name }),
        },
        cwd,
        // And every file of it, each as it leads: see `within` in the CLI's
        // `deliver`. The directory was asked about above, and a folder in it
        // can be a link.
        cwd,
      );

      const result = await shown(ran, args, cwd);

      return answer(lean(result, args.contents === true), !result.ok);
    },
  );

  offer(
    "generate_resource",
    "resource",
    {
      title: "Generate a resource's server side",
      description:
        "Generate the server side of an entity from a schema: the input validator and types, a repository contract with an in-memory implementation, HTTP routes (list, read, create, replace, delete), a database table, the repository implemented on that table, and an example record its validator accepts (example.ts: use it in tests instead of inventing one). Use this instead of writing CRUD routes, a table or a data-access layer by hand. Every layer is read off the same schema, so the API cannot accept what the table refuses. With api 'axum' the server side is a Rust module, and a React front end can still sit in front of it: pass webOut with client (and state, ui, list) to have the TypeScript that calls those routes written into a folder of its own.",
      inputSchema: {
        ...source,
        api: z
          .string()
          .optional()
          .describe(
            "What answers HTTP, such as hono, or axum for a Rust module. Pass api, db, or both. See describe.",
          ),
        db: z
          .string()
          .optional()
          .describe("What stores records, such as postgres. Pass api, db, or both. See describe."),
        client: z
          .string()
          .optional()
          .describe(
            "Also write a typed client for the routes, such as fetch. Needs api. Use it for whatever calls the API from a front end or a test. Beside api 'axum' it is TypeScript all the same, and is written into webOut, which it then needs.",
          ),
        state: z
          .string()
          .optional()
          .describe(
            "Also write the React form for what a client may send, in <Name>Form/ inside the resource's folder: this is what holds its values, such as zustand. Needs ui and api. The form is checked by the routes' own input validator, has no control for a field the server owns, and its onSubmit may return the client's `invalid` issues to show each beside its field.",
          ),
        ui: z
          .string()
          .optional()
          .describe(
            "What draws that form, and the table: such as mui or shadcn. Goes with state, with list, or with both. Read the project's package.json first and match what it uses. See describe.",
          ),
        list: z
          .string()
          .optional()
          .describe(
            "Also write a view of the records the client's list returns. 'table' writes <Name>ListTable.tsx beside the client: a column for each field one line of text can show, typed by the client's record, with Edit and Remove buttons drawn only when it is handed onEdit and onRemove, and headings that are sorting buttons (on each column the routes sort a list by) only when it is handed onSort. Needs ui and client. It is handed its rows; it does not fetch. 'page' writes that table and, around it, <Name>ListPage.tsx and use<Name>ListPage.ts: and <Name>Details.tsx: a page that loads the list a page at a time through the client, narrows it with a control for each field the routes narrow by that a person would type or pick (exact match) and with two controls, a least and a most, for each field the routes narrow to a range of (a number is typed; a day is picked from the browser's own date input, and so is a point in time, as a day of the browser's time zone sent as that day's first or last millisecond in UTC; either end may be left empty), all applied together on Apply or Enter, puts it in order when a column's heading is pressed (a column whose field the routes sort by; from the smallest, then from the largest, then the list's own order; one field at a time, back to the first page, aria-sort on the heading), opens a row to be read in <Name>Details (one record: each name beside its value, groups and lists under their own names; pass the page onView to send View elsewhere), opens the resource's form in a dialog for New and Edit when state is also given (without state it lists and removes, and a warning says which buttons were left out), asks before a removal, and has a message for every reply the client can give. Render it with a client made once outside the component. Where the resource can be read one at a time, 'page' also writes <Name>DetailsPage.tsx and use<Name>DetailsPage.ts: a page for one record at an address of its own, which takes the client, the key as text (id) and optionally a link back to the list (back: href and onClick), asks for the record and draws it in <Name>Details. It imports no router.",
          ),
        openapi: z
          .boolean()
          .optional()
          .describe(
            "Also write the module that describes the routes as part of an OpenAPI 3.1 document: openapi.ts, worked out from the validators at run time, or for api 'axum' openapi.rs, worked out when it is generated. Needs api.",
          ),
        key: z
          .string()
          .optional()
          .describe(
            "The field that identifies a record. Default id, which is added as a uuid when the schema has none.",
          ),
        plural: z
          .string()
          .optional()
          .describe("The plural, when adding an s is wrong (Person: People)."),
        operations: z
          .array(z.string())
          .optional()
          .describe("A subset of list, read, create, update, delete. Default: all five."),
        out: z
          .string()
          .optional()
          .describe(
            "Directory the resource's folder is created in, relative to where this server runs. Default ./src/server.",
          ),
        webOut: z
          .string()
          .optional()
          .describe(
            "Only beside api 'axum', and needed there by client, state and list: the directory the folder of the resource's web side is created in, relative to where this server runs, such as web/src/resources. The Rust module goes under out as always; this folder holds the TypeScript that calls it and nothing that is a server: schema.ts (the validator), model.ts (the input validator and the record, input and key types) and index.ts whatever is asked for, types.ts where the resource can be listed or takes a body it can refuse (what a list is narrowed to and ordered by, a page, an issue: types only), client.ts where client is given, and with state, ui and list the same form, table and pages those write beside a TypeScript API, from the same emitters. It type-checks on its own. Without it such a run is refused; beside a TypeScript api it is refused, since everything is written under out there; and it has to be a folder apart from out, neither inside the other. It is also refused inside a project whose config identifies its callers: the web side written here is of a resource with open routes. There the project's own config is where a web side is asked for (out under web, beside client under server), and sync_project writes it with the project's rules. The result's files list both folders, the Rust module's first, and one edited file in either blocks the whole run unless force is set.",
          ),
        ...run,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const out = args.out ?? "./src/server";

      if (!(await staysInside(cwd, args.schema)))
        return answer(outside("resource", "The schema", args.schema), true);
      if (!(await staysInside(cwd, out)))
        return answer(outside("resource", "The output directory", out), true);
      // The second place a run can write is held to the rule the first is.
      if (args.webOut !== undefined && !(await staysInside(cwd, args.webOut)))
        return answer(outside("resource", "The web output directory", args.webOut), true);

      const ran = await resource(
        args.schema,
        {
          operations: args.operations ?? [],
          out,
          force: args.force === true,
          dryRun: dry(args),
          ...(args.api === undefined ? {} : { api: args.api }),
          ...(args.db === undefined ? {} : { db: args.db }),
          ...(args.client === undefined ? {} : { client: args.client }),
          ...(args.state === undefined ? {} : { state: args.state }),
          ...(args.ui === undefined ? {} : { ui: args.ui }),
          ...(args.list === undefined ? {} : { list: args.list }),
          ...(args.openapi === true ? { openapi: true } : {}),
          ...(args.schemaLibrary === undefined ? {} : { schema: args.schemaLibrary }),
          ...(args.select === undefined ? {} : { select: args.select }),
          ...(args.exportName === undefined ? {} : { exportName: args.exportName }),
          ...(args.name === undefined ? {} : { name: args.name }),
          ...(args.key === undefined ? {} : { key: args.key }),
          ...(args.plural === undefined ? {} : { plural: args.plural }),
          ...(args.webOut === undefined ? {} : { webOut: args.webOut }),
        },
        cwd,
        cwd,
      );

      const result = await shown(ran, args, cwd);

      return answer(lean(inArguments(result), args.contents === true), !result.ok);
    },
  );

  offer(
    "create_project",
    "create",
    {
      title: "Create a project",
      description:
        "Start a new project from a template: its layout, toolchain and entry point, with a first resource already generated and mounted. Use this instead of scaffolding a service by hand. The service template is an HTTP API on Hono, Express or Fastify (api) and Postgres that runs with no database installed (an embedded Postgres) and passes its own tests as created. The rust-service template is the same API as a Rust crate on axum. The spring-service template is the same API in Java on Spring Boot, built with Gradle (./gradlew check; it needs a JDK, 17 or newer), with no web app, health check or deployment files yet. The fullstack template is the service with a React app in front of it (Vite and MUI, or shadcn/ui with ui: a page for every resource, navigation, npm run dev starts both); with auth oidc its app signs people in at an OpenID Connect provider, and npm run dev starts a password-less provider for development only; deployed, the same image also serves the app (node dist/web-server.js), with the service behind /api. The rust-fullstack template is the Rust crate with that same app in front of it, in a package of its own in web/ (npm install and npm run dev there start both; its tests ask the real service, so cargo build comes first); with auth oidc or client-certificate it is created with both halves of that way and with tests of the app that sign somebody in at the built service (with oidc, npm run dev in web/ starts the same development provider and tells both halves of it); deployed it is two images, the crate's and the one that serves the app (web/Dockerfile). The rust-fullstack-single template is that crate and that app as one container: the program serves the built app itself (src/web.rs, told where it is by WEB_ROOT, which the image sets), with its API under /api, and no Node runs once it is deployed; it takes the same three ways of auth, and the one Dockerfile at the root builds both halves. A created Node service puts every attempt to change a record on record (resource, operation, key, status, and the caller where one is asked for), printed as a line of JSON marked log: audit unless createApp is handed somewhere else to put it. The result names the project's directory: pass that as directory to add_resource and sync_project from then on, which is how they find the project. After this, add entities with add_resource.",
      inputSchema: {
        directory: z
          .string()
          .describe(
            "Where the project goes, relative to where this server runs. Created if absent; must be empty unless force is set, and force replaces files of the same name (the result's diagnostics list the ones formation had not written).",
          ),
        template: z
          .string()
          .optional()
          .describe(
            "What kind of project: service (the default), rust-service, spring-service, fullstack, rust-fullstack, rust-fullstack-single, or the directory of a template of somebody's own, written as a path that starts with a dot (./templates/api) and stays inside the directory this server runs in. Such a directory holds a formation.template.json and a base directory; nothing in it is run. See describe for the list of ids.",
          ),
        name: z
          .string()
          .optional()
          .describe(
            "The package name, which has to follow npm's rules for a new package: lower case, URL-safe, an @scope/ allowed. One that does not is refused, and the result says which rule. Default: the directory's name.",
          ),
        javaPackage: z
          .string()
          .optional()
          .describe(
            "The package a Java project's classes are under, such as com.example.shop: small letters, digits and underscores, in parts with a dot between. For the spring-service template, and refused for the others. Default: the project's name, with each hyphen as an underscore. Ask the user, who will know their organisation's.",
          ),
        api: z
          .string()
          .optional()
          .describe(
            "What answers HTTP, where the template leaves it open: for the service template hono (default), express or fastify. See describe for the list.",
          ),
        auth: z
          .string()
          .optional()
          .describe(
            "How the service finds out who is calling, where the template leaves it open: none (default: every route is open) oidc (a bearer token from an OpenID Connect provider, checked by the project's src/auth.ts, src/auth.rs in a Rust project, or ByToken.java in a Java one) or client-certificate (a proxy in front checks the caller's certificate, a smart card's for one, and the same file, or ByCertificate.java, reads whose it was from a header the proxy writes). With either the config gets an access rule per resource, signed-in for everything, which is the user's to tighten: tell them it is there. See describe for the list.",
          ),
        ui: z
          .string()
          .optional()
          .describe(
            'What draws the app, where the template leaves it open (fullstack, rust-fullstack, rust-fullstack-single): mui (default) or shadcn (shadcn/ui on Tailwind 4, its components written into src/components/ui, or web/src/components/ui in a project in Rust, as files of the project, which are the user\'s to change). It is written as "ui" under "web" in the config, and sync and upgrade keep it. Refused for a template that does not offer it. See describe for the list.',
          ),
        tests: z
          .string()
          .optional()
          .describe(
            "A run of the whole app in a browser: none (default: the project has no such tests) or playwright (npm run test:e2e starts the service and the app on ports of their own, opens every page, makes, changes and removes a record of each resource, and measures the contrast of text and whether anything runs off the screen, in light, in dark and at a phone's width). For the templates with an app (fullstack, rust-fullstack, rust-fullstack-single), with any auth, and refused for the others. In a Rust project it is in web/, and cargo build comes first: with oidc the run signs somebody in at the development provider, and with client-certificate it stands in for the proxy. The browser is a download the user makes once (npx playwright install chromium): tell them. See describe for the list.",
          ),
        data: z
          .string()
          .optional()
          .describe(
            'What the app\'s pages read and write through, for a template with a web app (fullstack, rust-fullstack, rust-fullstack-single): none (default: each page keeps what it was answered) or tanstack-query (one cache for whoever is looking, which every generated page reads and writes through, emptied when they sign out or their sign-in runs out). It is written as "data" under "web" in the config, the package is listed in the app\'s package.json, and each resource gets queries.ts with data.tsx beside the module of pages. Refused for a template with no web app. See describe for the list.',
          ),
        graphql: z
          .string()
          .optional()
          .describe(
            'A second surface beside the routes: none (default: the routes are the one surface), graph (queries and mutations answered at POST /graphql through the handlers the routes ask, so the same access rules hold) or subgraph (the same as an Apollo Federation 2 subgraph, for a gateway that joins it to other services; beside the same five). It is written as "graphql" under "server" in the config, its package is listed in package.json (for axum, its two crates in Cargo.toml; for spring, its library in build.gradle and gradle.lockfile), and src/graphql/ (for axum, src/app/graphql/; for spring, classes of the kit) is generated and mounted. Refused beside an api no graph is built for yet, in the registry\'s words, which name the ones it is built for. See describe for the list.',
          ),
        mcp: z
          .string()
          .optional()
          .describe(
            'Tools for an agent beside the routes, which is the created service\'s own MCP endpoint and not this server: none (default: there is no such endpoint) or tools (POST /mcp, with a tool to list, read and create for each resource, each through the handler its route asks, so the same access rules, record rules and audit hold). It is written as "mcp" under "server" in the config, src/mcp/ is generated and mounted, and no package is added. Refused beside an api the tools are not built for yet, in the registry\'s words, which name the ones they are built for. See describe for the list.',
          ),
        resources: z
          .array(z.string())
          .optional()
          .describe(
            "The schemas the project begins with, in place of the template's example task: paths to JSON Schema or OpenAPI documents (.json, .yaml), relative to where this server runs, one resource each. Each is copied into the project's schemas/ and listed in its config in this order, and its first migration makes their tables. A resource is named by its schema's title, or by its file where the schema has none (purchase-order.json gives PurchaseOrder, users.json gives User), and the result then says the name under the code project/resource-named: read it to the user, and to choose another give the schema a title before anything is built on it. Give this whenever the user already knows what the project is about, rather than creating one with a task and adding to it. A schema whose field points at another (x-formation-references) needs that one here too, in any order. Refused for a template of somebody's own. Default: the task.",
          ),
        ...run,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      if (!(await staysInside(cwd, args.directory))) {
        return answer(outside("create", "The directory", args.directory), true);
      }
      // A template that is a directory is read from, file by file, so it is
      // held to where every other path this server is handed is held.
      if (
        args.template !== undefined &&
        isTemplatePath(args.template) &&
        !(await staysInside(cwd, args.template))
      ) {
        return answer(outside("create", "The template", args.template), true);
      }

      const held = await Promise.all(
        (args.resources ?? []).map(async (path) => ({ path, stays: await staysInside(cwd, path) })),
      );
      const strayed = held.find(({ stays }) => !stays);

      if (strayed !== undefined) {
        return answer(outside("create", "The schema", strayed.path), true);
      }

      const ran = await create(
        args.directory,
        {
          template: args.template ?? "service",
          cli: `^${buildProgram().version() ?? "0.0.0"}`,
          version: buildProgram().version() ?? "0.0.0",
          force: args.force === true,
          dryRun: dry(args),
          ...(args.name === undefined ? {} : { name: args.name }),
          ...(args.javaPackage === undefined ? {} : { basePackage: args.javaPackage }),
          ...(args.api === undefined ? {} : { api: args.api }),
          ...(args.auth === undefined ? {} : { auth: args.auth }),
          ...(args.ui === undefined ? {} : { ui: args.ui }),
          ...(args.tests === undefined ? {} : { tests: args.tests }),
          ...(args.data === undefined ? {} : { data: args.data }),
          ...(args.graphql === undefined ? {} : { graphql: args.graphql }),
          ...(args.mcp === undefined ? {} : { mcp: args.mcp }),
          ...(args.resources === undefined ? {} : { resources: args.resources }),
        },
        cwd,
        cwd,
      );

      // A created project's paths are relative to the project, which is the
      // directory it was given and not this server's. Read against this
      // server's, a project to be made in `apps/api` was shown as changes to
      // the `package.json` and the `README.md` of the directory above it,
      // which it would not touch, while nothing of its own exists yet.
      const result = await shown(ran, args, resolve(cwd, args.directory));

      return answer(
        {
          ...lean(result, args.contents === true),
          // `next` is what a person types, and begins with `cd`. A model has
          // no working directory to change, so it is told the one thing it
          // needs from that line: what to call this project from now on.
          ...(result.ok ? { directory: named(cwd, args.directory) } : {}),
        },
        !result.ok,
      );
    },
  );

  offer(
    "check_template",
    "check-template",
    {
      title: "Check a template",
      description:
        "Check a project template before anybody creates from it, and after every change to one you are writing. Every combination of the template's options is put together and generated from, exactly as create_project would, and each project is read for what leaves it created and not building: a file that imports one the project would not hold (a module the generated code expects the template to have), a package or crate imported and not listed as a dependency, and a {{variable}} formation does not have. Nothing is run, installed or written. The result's checked lists each combination with its errors and warnings, and each diagnostic names the file and the combinations it is in. An error in a file formation generates is certain, and is the template's to fix. A warning is about a file of the template's own and may be as intended. A template that passes still has its own tests to pass: create a project from it and run them.",
      inputSchema: {
        template: z
          .string()
          .describe(
            "The template to check: the directory of one, written as a path that starts with a dot (./templates/api) and stays inside the directory this server runs in, or the id of one of formation's own (service, rust-service, fullstack, rust-fullstack, rust-fullstack-single).",
          ),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      // Read from, file by file, like a template a project is created from.
      if (isTemplatePath(args.template) && !(await staysInside(cwd, args.template))) {
        return answer(outside("check-template", "The template", args.template), true);
      }

      // Not in the queue the other tools share: it reads a template and writes
      // nothing, so there is no run in the directory for it to wait behind.
      const result = await executeCheckTemplate(
        args.template,
        { cli: `^${buildProgram().version() ?? "0.0.0"}` },
        cwd,
      ).catch((cause: unknown) => crashedRun({ command: "check-template" }, cause));

      return answer(lean(result, false), !result.ok);
    },
  );

  offer(
    "add_resource",
    "add",
    {
      title: "Add a resource to the project",
      description:
        "Add an entity to a formation project: writes it into the project's formation.config.json, generates its folder (validator, repository, routes, table, client, an example record the project's tests write with), mounts it in the app and, where the project keeps migrations, writes the one that creates its table. Where the config has a web section its web side is written too (its form, table and pages, and its page in the module that lists them): into the same folder beside TypeScript routes, and in a project whose service is in Rust into a folder of its own under that section's out. Use this, not generate_resource, for a project that has a formation.config.json, so the app that mounts the resources stays in step. Say which project with directory; left out, it is the directory this server runs in. A schema the config has already is not added twice: what is given here changes its entry, what is left out stays as the entry has it, whatever default is named below, and the result says what was kept. For a new kind that is like one the project has, and for one refused because it points at records not everybody may see, like copies that one's rules and layout. Nothing is written, and the result says why, when two resources would share a name or a folder, or when the config names a path outside the directory this server runs in.",
      inputSchema: {
        ...located,
        ...source,
        schema: z
          .string()
          .describe(
            "Path to the schema, relative to the project's directory (the directory argument): a Zod module (.ts, .js), or a JSON Schema / OpenAPI document (.json, .yaml). It is written into formation.config.json as given.",
          ),
        key: z
          .string()
          .optional()
          .describe(
            "The field that identifies a record. Default id, which is added as a uuid when the schema has none.",
          ),
        plural: z
          .string()
          .optional()
          .describe("The plural, when adding an s is wrong (Person: People)."),
        operations: z
          .array(z.string())
          .optional()
          .describe(
            "A subset of list, read, create, update, delete. Default, for a new resource: all five.",
          ),
        all: z
          .boolean()
          .optional()
          .describe(
            "For a JSON Schema / OpenAPI document: add every schema in it that can be a resource, in place of one named by select. The result says which were passed over and why. Not with select, exportName, name or plural. Run it with write: false first, since it also adds request bodies such as NewPet.",
          ),
        except: z.array(z.string()).optional().describe("With all: names of schemas to leave out."),
        like: z
          .string()
          .optional()
          .describe(
            "The name of a resource already in the project's config to copy from what a schema does not say: its label, operations, access (who may do what), records (which records each caller is given), follow and layout. Never its schema, name, plural or key, and never a wake it asked for. What another argument gives wins over what is copied. A copied part that names a field this schema does not have is refused, and the message says which part to put in without. Not for a schema that is in the config already. The result says what was copied, access and records in full: read them, since they decide who sees the new records.",
          ),
        without: z
          .array(z.string())
          .optional()
          .describe(`With like: parts not to copy. ${likePartsSaid}.`),
        ...run,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const directory = args.directory ?? ".";

      if (!(await staysInside(cwd, directory))) {
        return answer(outside("add", "The directory", directory), true);
      }

      const root = resolve(cwd, directory);

      // Said here, in the words of the argument. The run would refuse it too,
      // as the config entry it becomes, since it is handed `cwd` to stay within.
      if (!(await staysInside(cwd, resolve(root, args.schema)))) {
        return answer(outside("add", "The schema", args.schema), true);
      }

      const ran = await add(
        args.schema,
        {
          operations: args.operations ?? [],
          force: args.force === true,
          dryRun: dry(args),
          ...(args.schemaLibrary === undefined ? {} : { schema: args.schemaLibrary }),
          ...(args.select === undefined ? {} : { select: args.select }),
          ...(args.exportName === undefined ? {} : { exportName: args.exportName }),
          ...(args.name === undefined ? {} : { name: args.name }),
          ...(args.key === undefined ? {} : { key: args.key }),
          ...(args.plural === undefined ? {} : { plural: args.plural }),
          ...(args.all === undefined ? {} : { all: args.all }),
          ...(args.except === undefined ? {} : { except: args.except }),
          ...(args.like === undefined ? {} : { like: args.like }),
          ...(args.without === undefined ? {} : { without: args.without }),
        },
        // The project is where the run works; this server's directory is what
        // nothing the project's config names may leave.
        root,
        cwd,
      );

      const result = await shown(ran, args, root);

      return answer(
        lean(forModel(result, named(cwd, directory)), args.contents === true),
        !result.ok,
      );
    },
  );

  offer(
    "sync_project",
    "sync",
    {
      title: "Regenerate the project",
      description:
        'Regenerate every resource in a project\'s formation.config.json and the app that mounts them, and write a migration when a table changed. Say which project with directory; left out, it is the directory this server runs in. Run this after changing a schema or the config. Where a resource\'s entry has "records" beside "access" ({ "read": "all" or a field, "write": "all" or a field }, in a project with a TypeScript API and "auth" set), its repositories and handlers are written to give each caller only the records that field says are theirs: one the server signs with who created the record ("x-formation-caller": "creator" in the schema), a required list of text naming the callers it is for, or for "read" a field that points at another record. A record that is not a caller\'s to read is then answered 404 in every way a record that does not exist is, and one they are given and may not change 403. To change whose a record is, edit that key and run this; never filter in a handler or a statement of your own. project/records-unusable says what is wrong with a rule, at its path. Where a field says that no two records share its value ("x-formation-unique": true, or a list of the fields it is unique within), a create, a replace or a revise whose value is taken is answered 422 at the field, in a TypeScript API, and the table gets a unique constraint; such a resource takes no CSV file. Where a field of a resource\'s schema is a record\'s state ("x-formation-moves" on a closed set of text with a default: each word with the list of the words that may follow it), a create stores the default and no other word, and a replace or a revise that would change the word to one that does not follow it is answered 409 with the words that do ("not_a_move"), in a TypeScript API. "moves" on the entry ({ "approved": ["approver"] }, with "auth" set) then says who may make a move besides whoever may update the record, by the word moved to. To change which moves there are, edit the schema; to change who may make one, edit that key; and run this, never checking a state in a handler of your own. project/moves-unusable says what is wrong with a grant, at its path. "follow": true on an entry also offers its list as server-sent events: the records it has and then each new one, read for the caller as they are at each batch. A Rust API ("axum") follows by turns only, about two seconds, and refuses "wake": "shows-writes". New records only, and the schema needs a required read-only createdAt that is a date-time; resource/follow-unusable says what is missing. Where the config has a "web" section ({ "ui": "mui" | "shadcn", "state": a state library, "list": "table" | "page", "app": a .tsx path }) each resource\'s form, table and page are written into its folder too, and with "app" a module listing every page for an app to mount, each only where the resource\'s operations give it a use. Where the service is in Rust ("api": "axum") that section also needs "out", a directory apart from the server\'s "out" and "migrations" such as web/src/resources. "list" needs "client" under "server" there as in any project, and a form ("state") needs none. Each resource is then written twice, its Rust module under the server\'s "out" and its web side (schema.ts, model.ts, index.ts, types.ts and client.ts where a client is asked for, the form, the table and the pages) in a folder under the web\'s "out", with the project\'s access rules in both, and the module of pages imports from there. Formation writes those files and nothing around them: the front end they are in is the project\'s own to provide where the project came from rust-service (rust-fullstack and rust-fullstack-single create one). It is a package with React, the UI library, zod and the state library "state" names installed, TypeScript with JSX turned on, and an app that mounts the pages; a rust-service project\'s .gitignore, .dockerignore and Dockerfile know nothing of it either, so keep its node_modules out of git and out of the image build. A TypeScript project must leave "out" out of "web". With shadcn the result\'s next holds the one command that adds the components they import, to be run in the package whose components.json was read: the nearest one from the web\'s "out" upwards in a Rust project, the project\'s own otherwise. A migration is a draft: read the file it reports and the diagnostics (migration/destructive means it deletes data) before applying it with the project\'s migrate script. Files nobody edited are regenerated; if a generated file was edited and would change, the run is refused, nothing is written, and the result lists the files in the way. Files the config no longer produces are deleted and listed with status removed when nobody edited them, and left in place with a warning when somebody did, wherever in the project the last run wrote them: a removed or renamed resource, a dropped option, an "out" or an "app" that moved, an "app" under "web" or a whole "web" section taken out. Taking "app" out of "server" leaves the module in place as the project\'s own, and says so. A directory the config named for them and no longer does is removed once it is empty; nothing a run did not generate, no migration, nothing behind a symbolic link or a junction beneath an "out" (an "out" that is itself a link is taken as given) and nothing outside the directory this server runs in is ever removed. Nor is anything written there: a run with a file that leads out of that directory, through a folder of the project that is a link, writes nothing and says which (run/outside). Outside the project a file is removed only under an "out" the config still names. A diagnostic says what was left. Every path the config names (out, app, migrations, each schema, and "out" and "app" under "web") has to stay inside the directory this server runs in: a config that points outside it is refused before anything is read, run or written.',
      inputSchema: { ...located, ...run },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const directory = args.directory ?? ".";

      if (!(await staysInside(cwd, directory))) {
        return answer(outside("sync", "The directory", directory), true);
      }

      const ran = await sync(
        { force: args.force === true, dryRun: dry(args) },
        resolve(cwd, directory),
        // Every path a sync uses comes from the project's config, which whoever
        // asked for the run did not necessarily write. So the run is told what
        // those paths may not leave.
        cwd,
      );

      const result = await shown(ran, args, resolve(cwd, directory));

      return answer(
        lean(forModel(result, named(cwd, directory)), args.contents === true),
        !result.ok,
      );
    },
  );

  return server;
};
