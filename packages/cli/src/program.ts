import { createRequire } from "node:module";

import { Command, CommanderError } from "commander";
import pc from "picocolors";

import { executeCheckTemplate } from "./check-template.js";
import { describeProgram } from "./describe.js";
import { likePartsSaid } from "./like.js";
import { list, listed } from "./list-flag.js";
import { executeGenerate } from "./execute-generate.js";
import type { GenerateOptions } from "./generate.js";
import { runGenerate } from "./generate.js";
import { runResource } from "./resource.js";
import { executeAdopt } from "./adopt.js";
import { executeAdd, executeCreate, executeSync } from "./project.js";
import type { RunResult } from "./run.js";
import { crashedRun, failedRun, printRun, printRunJson } from "./run.js";
import { executeSchemas } from "./schemas.js";
import { withChanges } from "./shown.js";
import { reserveStdout, writeStdout } from "./stdout.js";
import { KEY_VARIABLE, executeSuggest } from "./suggest.js";
import { executeUpgrade } from "./upgrade.js";
import { runWizard } from "./wizard.js";
import { complain, say, written } from "./terminal.js";

/**
 * The command line, as a value.
 *
 * Built by a function rather than at module level so that it can be imported
 * without running: `describe` reads this same object to say what the CLI
 * accepts, and a test builds it to check that description against it.
 * `runProgram`, below, is the one place it is parsed, and `bin.ts` the one
 * place that is called from.
 */

// Read at run time from the package's own manifest, so `--version`, `describe`
// and the range a created project depends on are always the published one.
// `require`, not an import: the manifest sits outside the compiled sources.
const { version } = createRequire(import.meta.url)("../package.json") as Readonly<{
  version: string;
}>;

const JSON_HELP = "print one JSON document describing the run (files included) and nothing else";

const VERBOSE_HELP =
  "list the files that are as they were too, which are otherwise counted, and every note";

const DIFF_HELP =
  "a dry run that also shows the lines each file would lose and gain. A new migration is shown whole, before the other files. Writes nothing";

/**
 * Whether a run writes nothing. Asked to show its changes, it does not make
 * them: what is shown is what would be, against what is there, and a run
 * that then wrote would have shown a difference there no longer is.
 */
const dry = (options: Readonly<Record<string, unknown>>): boolean =>
  options["dryRun"] === true || options["diff"] === true;

/** A run, rendered for whoever asked: a JSON document, or lines on a terminal. */
const render = async (
  result: RunResult,
  options: Readonly<Record<string, unknown>>,
): Promise<number> => {
  const shown = options["diff"] === true ? await withChanges(result, process.cwd()) : result;

  return options["json"] === true
    ? printRunJson(shown)
    : printRun(shown, dry(options), options["verbose"] === true);
};

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

export const buildProgram = (): Command => {
  const program = new Command()
    .name("formation")
    .description(
      "Generate the code that follows from a schema: a form, a resource's server side, a whole project.",
    )
    .version(version);

  program
    .command("generate", { isDefault: false })
    .argument("<schema>", "a Zod schema module, or a JSON Schema / OpenAPI document (.json, .yaml)")
    .description("generate a form from a schema using explicit flags")
    .requiredOption(
      "--state <id>",
      "what holds the form's values (zustand, formstand, react-hook-form, tanstack-form)",
    )
    .requiredOption(
      "--ui <id>",
      "UI library; MUI may be pinned to a major (mui, mui@7, mui@9, shadcn)",
    )
    .option("--schema <id>", "what the input is written in (zod, json-schema, openapi); inferred")
    .option("--framework <id>", "target framework", "react")
    .option("--syntax <ts|js>", "output syntax", "ts")
    .option(
      "--select <name|#/pointer>",
      "for a JSON Schema or OpenAPI file that holds several schemas: the one to generate from, by its name (Pet) or a pointer (#/components/schemas/Pet)",
    )
    .option("--export <name>", "Zod inputs: which export holds the schema")
    .option("--name <Name>", "base name for the form, default derived from the schema")
    // A list rather than a choice: a component spec and an e2e spec are
    // different tests, not one template emitted twice.
    .option(
      "--tests <runners>",
      "comma-separated test runners for the form: vitest, jest. Neither is built yet, so each is refused. A browser's run is of a whole app: see create",
      list,
    )
    .option("--out <dir>", "directory the form's folder is created in", "./src/components/forms")
    .option("--force", "overwrite files that were edited after formation wrote them", false)
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (schema: string, options: Record<string, unknown>) => {
      const select = optionalString(options["select"]);
      const exportName = optionalString(options["export"]);
      const name = optionalString(options["name"]);
      const schemaLibrary = optionalString(options["schema"]);

      const generate: GenerateOptions = {
        framework: String(options["framework"]),
        state: String(options["state"]),
        ui: String(options["ui"]),
        syntax: String(options["syntax"]),
        tests: listed(options["tests"]),
        out: String(options["out"]),
        force: options["force"] === true,
        dryRun: dry(options),
        verbose: options["verbose"] === true,
        // Spread in only when present: `exactOptionalPropertyTypes` forbids
        // passing `undefined` for an omitted flag.
        ...(schemaLibrary === undefined ? {} : { schema: schemaLibrary }),
        ...(select === undefined ? {} : { select }),
        ...(exportName === undefined ? {} : { exportName }),
        ...(name === undefined ? {} : { name }),
      };

      // Two renderings of one command. The JSON one goes through the run that
      // prints nothing; the terminal one is `runGenerate`, which predates it.
      // Shown changes are the run's own, so that one goes through the run
      // that prints nothing too, and is printed as every other command's is.
      process.exitCode =
        options["json"] === true || options["diff"] === true
          ? await render(await executeGenerate(schema, generate), options)
          : await runGenerate(schema, generate);
    });

  program
    .command("resource")
    .argument("<schema>", "a Zod schema module, or a JSON Schema / OpenAPI document (.json, .yaml)")
    .description("generate a resource's server side from a schema: routes, repository, table")
    .option(
      "--api <id>",
      "API framework the routes are written for (hono, express, fastify, or axum for Rust)",
    )
    .option("--db <id>", "database the table is written for (postgres)")
    .option(
      "--client <id>",
      "a typed client for the routes (fetch): the ones --api writes (beside --api axum it needs --web-out as well), or without --api the ones the schema's own OpenAPI document describes",
    )
    .option("--openapi", "also describe the routes, as part of an OpenAPI document; needs --api")
    .option(
      "--state <id>",
      "also write the form for what a client may send: what holds its values (zustand, formstand, react-hook-form, tanstack-form); needs --ui, and --api or --client, and beside --api axum --web-out as well",
    )
    .option(
      "--ui <id>",
      "what draws that form, and the table; MUI may be pinned to a major (mui, mui@7, mui@9, shadcn); needs --state or --list",
    )
    .option(
      "--list <kind>",
      "also write a view of the records the client's list returns: table, or page for the table and the page it is managed on, which narrows the list by a field's value and to a range of a number or a date, puts it in order from a column's heading, opens a row to be read, and opens the form where --state asks for one, and a page for one record by its key; needs --ui and --client, and beside --api axum --web-out as well",
    )
    .option("--schema <id>", "what the input is written in (zod, json-schema, openapi); inferred")
    .option(
      "--select <name|#/pointer>",
      "for a JSON Schema or OpenAPI file that holds several schemas: the one to generate from, by its name (Pet) or a pointer (#/components/schemas/Pet)",
    )
    .option("--export <name>", "Zod inputs: which export holds the schema")
    .option("--name <Name>", "the resource's name, default derived from the schema")
    .option("--key <field>", "the field that identifies a record, default id (added if absent)")
    .option("--plural <Name>", "the plural, when adding an s is wrong (Person: People)")
    .option(
      "--operations <list>",
      "comma-separated subset of list,read,create,update,delete. Left out, all five",
      list,
    )
    .option("--out <dir>", "directory the resource's folder is created in", "./src/server")
    .option(
      "--web-out <dir>",
      "beside --api axum only: directory the folder of the resource's web side is created in, which is the TypeScript that calls the Rust routes and nothing that is a server (schema.ts, model.ts and index.ts whatever is asked for, types.ts for a resource that can be listed or that takes a body it can refuse, client.ts with --client, and the form, the table and the page where --state, --ui and --list ask for them); --client, --state and --list need it there, and beside a TypeScript API, which writes all of that under --out, it is refused; it has to be a folder apart from --out, neither inside the other",
    )
    .option(
      "--logs <how>",
      "beside --api axum only: how a route says why it answered 500: stderr for a line on standard error, which is what leaving it out means, or tracing for an event of the tracing crate, which the crate then has to list among its dependencies and set up a subscriber for",
    )
    .option(
      "--audit <what>",
      "beside --api only: what the routes put on record: writes for an entry of every attempt to change a record, refused ones too, which is what leaving it out means, or reads-and-writes for an entry of every list and every read as well; that makes the record much larger, and every entry names who asked",
    )
    .option("--force", "overwrite files that were edited after formation wrote them", false)
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (schema: string, options: Record<string, unknown>) => {
      const pairs = (
        [
          ["api", "api"],
          ["db", "db"],
          ["client", "client"],
          ["state", "state"],
          ["ui", "ui"],
          ["list", "list"],
          ["schema", "schema"],
          ["select", "select"],
          ["export", "exportName"],
          ["name", "name"],
          ["key", "key"],
          ["plural", "plural"],
          // As Commander names `--web-out` among the options it parsed.
          ["webOut", "webOut"],
          ["logs", "logs"],
          ["audit", "audit"],
        ] as const
      ).flatMap(([flag, key]) => {
        const value = optionalString(options[flag]);

        // Left out rather than set to `undefined`: `exactOptionalPropertyTypes`
        // forbids passing `undefined` for an omitted flag.
        return value === undefined ? [] : [[key, value] as const];
      });

      process.exitCode = await runResource(schema, {
        ...Object.fromEntries(pairs),
        operations: listed(options["operations"]),
        ...(options["openapi"] === true ? { openapi: true } : {}),
        out: String(options["out"]),
        force: options["force"] === true,
        dryRun: dry(options),
        diff: options["diff"] === true,
        verbose: options["verbose"] === true,
        json: options["json"] === true,
      });
    });

  program
    .command("create")
    .argument("<directory>", "where the new project goes; created if it is not there")
    .description("start a new project from a template, with its first resource generated")
    .option(
      "--template <id>",
      "what kind of project: service, rust-service for Rust, spring-service for Java, fullstack or rust-fullstack for either with a React app in front of it, rust-fullstack-single for the Rust one as a single container that serves its own app, or the directory of a template of your own (./my-template)",
      "service",
    )
    .option(
      "--api <id>",
      "what answers HTTP, where the template leaves it open (hono, express, fastify)",
    )
    .option(
      "--auth <id>",
      "how the service finds out who is calling, where the template leaves it open (none, oidc, client-certificate)",
    )
    .option(
      "--ui <id>",
      'what draws the app, where the template leaves it open (mui, shadcn), written as "ui" under "web" in the config. For fullstack, rust-fullstack and rust-fullstack-single. shadcn is shadcn/ui on Tailwind, its components written into src/components/ui (web/src/components/ui in a project in Rust) as files of the project. Left out, mui',
    )
    .option(
      "--tests <id>",
      "a run of the whole app in a browser, for a template that has one (none, playwright): npm run test:e2e then opens every page, makes, changes and removes a record of each resource, in light, in dark and at a phone's width. For the templates with an app, fullstack and the two over a Rust service (there after a cargo build, in web/), whichever way it asks who is calling: with --auth oidc the run signs somebody in at the development provider, and with client-certificate it stands in for the proxy. Left out, or none, the project has no such tests and downloads no browser",
    )
    .option(
      "--data <id>",
      'what the app\'s pages read and write through, for a template with a web app (none, tanstack-query): one cache for whoever is looking, written as "data" under "web" in the config, with its package listed in package.json. Left out, or none, each page keeps what it was answered',
    )
    .option(
      "--graphql <id>",
      'a second surface beside the routes, for an API a graph is built beside (none, graph, subgraph): queries and mutations answered at POST /graphql, as the schema of one service or, with subgraph, as one a federation gateway joins to others, written as "graphql" under "server" in the config, with its package listed in package.json, its two crates in the Cargo.toml of a service in Rust, or its library in the build.gradle and gradle.lockfile of one in Java. Left out, or none, the routes are the one surface',
    )
    .option(
      "--mcp <id>",
      'tools for an agent beside the routes, for an API they are built beside (none, tools): the service\'s own MCP endpoint at POST /mcp, a tool to list, read and create for each resource, through the handlers the routes ask, written as "mcp" under "server" in the config. No package is added. Left out, or none, there is no such endpoint',
    )
    .option(
      "--resources <files>",
      "comma-separated JSON Schema or OpenAPI documents the project begins with (thread.json,message.json), each a resource, in place of the template's example task. A resource is named by its schema's title, or by the file where it has none. Each is copied into schemas/ and listed in formation.config.json in the order given, and the first migration makes their tables. A schema whose field points at another (x-formation-references) may come before or after it, and both have to be given. For formation's own templates. Left out, the project begins with the task",
      list,
    )
    .option(
      "--name <name>",
      "the package name, by npm's rules for a new package; default the directory's name",
    )
    .option(
      "--java-package <name>",
      'the package a Java project\'s classes are under (com.example.shop), for spring-service: small letters, digits and underscores, in parts with a dot between. It is where the classes are written, and "out" under "server" in the config is its folder. Left out, the project\'s name with each hyphen as an underscore',
    )
    .option("--cli <range>", "the version range of @formationjs/cli the project depends on")
    .option(
      "--force",
      "write into a directory that already has files in it, replacing files of the same name",
      false,
    )
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option(
      "--verbose",
      "list every file that was written, which are otherwise counted, and every note",
      false,
    )
    .option("--json", JSON_HELP, false)
    .action(async (directory: string, options: Record<string, unknown>) => {
      const name = optionalString(options["name"]);
      const api = optionalString(options["api"]);
      const auth = optionalString(options["auth"]);
      const ui = optionalString(options["ui"]);
      const tests = optionalString(options["tests"]);
      const data = optionalString(options["data"]);
      const graphql = optionalString(options["graphql"]);
      const mcp = optionalString(options["mcp"]);
      const basePackage = optionalString(options["javaPackage"]);

      process.exitCode = await render(
        await executeCreate(directory, {
          template: String(options["template"]),
          ...(api === undefined ? {} : { api }),
          ...(auth === undefined ? {} : { auth }),
          ...(ui === undefined ? {} : { ui }),
          ...(tests === undefined ? {} : { tests }),
          ...(data === undefined ? {} : { data }),
          ...(graphql === undefined ? {} : { graphql }),
          ...(mcp === undefined ? {} : { mcp }),
          // Not `listed`, which reads a flag that was not given as an empty list:
          // here the first is the template's example, and the second a mistake.
          ...(Array.isArray(options["resources"])
            ? { resources: listed(options["resources"]) }
            : {}),
          ...(program.version() === undefined ? {} : { version: String(program.version()) }),
          cli: optionalString(options["cli"]) ?? `^${program.version() ?? "0.0.0"}`,
          force: options["force"] === true,
          dryRun: options["dryRun"] === true,
          ...(name === undefined ? {} : { name }),
          ...(basePackage === undefined ? {} : { basePackage }),
        }),
        options,
      );
    });

  program
    .command("check-template")
    .argument(
      "<template>",
      "the directory of a template (./my-template), or the id of one of formation's own",
    )
    .description(
      "check a template before anybody creates from it: every combination of its options is put together, generated from and formatted as create does it, and each project is read for a file imported and not there, a package imported and not listed, a name taken from a generated file that does not export it, and a variable formation does not have. Writes nothing",
    )
    .option("--cli <range>", "the version range of @formationjs/cli a project would depend on")
    .option("--json", JSON_HELP, false)
    .action(async (template: string, options: Record<string, unknown>) => {
      process.exitCode = await render(
        await executeCheckTemplate(template, {
          cli: optionalString(options["cli"]) ?? `^${program.version() ?? "0.0.0"}`,
        }),
        options,
      );
    });

  program
    .command("sync")
    .description(
      'regenerate every resource in formation.config.json and the app that mounts them, and write a migration when a table changed. With a "web" section in the config, also each resource\'s web side (its form, its table, its pages) and the module that lists the pages: beside the routes where those are TypeScript, and where they are Rust in a folder of its own under the directory that section\'s "out" names',
    )
    .option("--force", "overwrite files that were edited after formation wrote them", false)
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (options: Record<string, unknown>) => {
      process.exitCode = await render(
        await executeSync({
          force: options["force"] === true,
          dryRun: dry(options),
        }),
        options,
      );
    });

  program
    .command("adopt")
    .description(
      "bring formation into an app it did not create: reads package.json or Cargo.toml for what the app is built with, writes formation.config.json to match, and generates into a folder of its own. Changes no file that is there. What cannot be told from them is asked for with a flag, and who may call the routes always is (--auth)",
    )
    .option(
      "--auth <id>",
      "who may call the generated routes: none (no route asks), oidc or client-certificate. Required where routes are written: it is never assumed for an app that may already have records behind it",
    )
    .option("--api <id>", "what answers HTTP, where it is not plain or not installed yet, or none")
    .option("--db <id>", "what stores records (postgres), or none")
    .option("--ui <id>", "what draws pages (mui, mui@7, shadcn), or none")
    .option("--state <id>", "what holds a form's values, or none for no forms")
    .option(
      "--out <directory>",
      "the folder to generate into. Left out, formation inside the app's source folder: src/formation where there is a src, formation where there is none",
    )
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (options: Record<string, unknown>) => {
      const pairs = (["api", "db", "auth", "ui", "state", "out"] as const).flatMap((key) => {
        const value = optionalString(options[key]);

        return value === undefined ? [] : [[key, value] as const];
      });

      process.exitCode = await render(
        await executeAdopt({
          ...Object.fromEntries(pairs),
          cli: `^${program.version() ?? "0.0.0"}`,
          dryRun: dry(options),
        }),
        options,
      );
    });

  program
    .command("schemas")
    .argument(
      "<dump>",
      "what pg_dump --schema-only printed, as plain SQL: a dump of a database's tables, never a connection to it",
    )
    .description(
      "write a JSON Schema for each table of a database that exists, from a dump of its schema, ready for formation add. Each holds only what the dump states (types, NOT NULL, defaults, checks, the key, foreign keys, comments), and every run says what the dump did not say or what could not be carried over, with what to write if the answer is yes. Reads the file and nothing else: no database is connected to. A schema it writes is yours from then on, and is not replaced without --force",
    )
    .option("--out <dir>", "the directory the schemas are written in", "schemas")
    .option(
      "--table <list>",
      "comma-separated tables to write a schema for, each by its name or schema.name. Left out, every table",
      list,
    )
    .option("--force", "replace schemas that are there already", false)
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (dump: string, options: Record<string, unknown>) => {
      process.exitCode = await render(
        await executeSchemas(dump, {
          out: String(options["out"]),
          tables: listed(options["table"]),
          force: options["force"] === true,
          dryRun: dry(options),
        }),
        options,
      );
    });

  program
    .command("upgrade")
    .description(
      "carry what has changed in the template a project was created from into the project, then sync. A file nobody edited is replaced, one edited here and changed there is merged, and one that cannot be merged is left as it is with the template's version put beside it",
    )
    .option(
      "--template <id>",
      "the template the project was created from, where its record does not say: one created before version 0.4, and, each time, a template of your own, by its directory",
    )
    .option(
      "--change-template",
      "with --template: the project goes by that template from now on, where it was created from another. Without this, another template than the one on record is refused",
      false,
    )
    .option(
      "--from <directory>",
      "a fresh project made with the version that created this one, to merge from where an edited file's first text is not in the project's git history",
    )
    .option(
      "--cli <range>",
      "the version range of @formationjs/cli the project is to depend on; default the one it has",
    )
    .option(
      "--force",
      "overwrite generated files that were edited, as sync does. Never a file of the template's",
      false,
    )
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (options: Record<string, unknown>) => {
      const template = optionalString(options["template"]);
      const from = optionalString(options["from"]);
      const cli = optionalString(options["cli"]);
      const version = program.version();

      process.exitCode = await render(
        await executeUpgrade({
          ...(template === undefined ? {} : { template }),
          changeTemplate: options["changeTemplate"] === true,
          ...(from === undefined ? {} : { from }),
          ...(version === undefined ? {} : { version }),
          // Not this version's range where none was given: what the project
          // depends on is the project's to say.
          ...(cli === undefined ? {} : { cli }),
          force: options["force"] === true,
          dryRun: dry(options),
        }),
        options,
      );
    });

  program
    .command("add")
    .argument("<schema>", "a Zod schema module, or a JSON Schema / OpenAPI document (.json, .yaml)")
    .description(
      'add a resource to formation.config.json, then sync: its folder, its place in the app and, with a "web" section, its web side and its page. For a schema the config has already, the flags given change its entry and the rest of the entry is kept',
    )
    .option("--schema <id>", "what the input is written in (zod, json-schema, openapi); inferred")
    .option(
      "--select <name|#/pointer>",
      "for a JSON Schema or OpenAPI file that holds several schemas: the one to generate from, by its name (Pet) or a pointer (#/components/schemas/Pet)",
    )
    .option("--export <name>", "Zod inputs: which export holds the schema")
    .option("--name <Name>", "the resource's name, default derived from the schema")
    .option("--key <field>", "the field that identifies a record, default id (added if absent)")
    .option("--plural <Name>", "the plural, when adding an s is wrong (Person: People)")
    .option(
      "--operations <list>",
      "comma-separated subset of list,read,create,update,delete. Left out, all five for a new resource",
      list,
    )
    .option(
      "--all",
      "document inputs: add every schema in the document that can be a resource, and say which were passed over",
      false,
    )
    .option("--except <list>", "with --all: comma-separated names of schemas to leave out", list)
    .option(
      "--like <resource>",
      "the name of a resource already in the config. Copies the parts of its entry that a schema does not say: its label, operations, access, records, moves, follow and layout. Never its schema, name, plural or key, and never a wake it asked for. A flag given here wins over what is copied, and a copied part that names a field this schema does not have is refused, not dropped",
    )
    .option(
      "--without <list>",
      `with --like: comma-separated parts not to copy (${likePartsSaid})`,
      list,
    )
    .option("--force", "overwrite files that were edited after formation wrote them", false)
    .option("--dry-run", "run the whole pipeline and report, but write nothing", false)
    .option("--verbose", VERBOSE_HELP, false)
    .option("--diff", DIFF_HELP, false)
    .option("--json", JSON_HELP, false)
    .action(async (schema: string, options: Record<string, unknown>) => {
      const pairs = (
        [
          ["schema", "schema"],
          ["select", "select"],
          ["export", "exportName"],
          ["name", "name"],
          ["key", "key"],
          ["plural", "plural"],
          ["like", "like"],
        ] as const
      ).flatMap(([flag, key]) => {
        const value = optionalString(options[flag]);

        return value === undefined ? [] : [[key, value] as const];
      });

      process.exitCode = await render(
        await executeAdd(schema, {
          ...Object.fromEntries(pairs),
          all: options["all"] === true,
          without: listed(options["without"]),
          except: listed(options["except"]),
          operations: listed(options["operations"]),
          force: options["force"] === true,
          dryRun: dry(options),
        }),
        options,
      );
    });

  program
    .command("suggest")
    .argument("<schema>", "a Zod schema module, or a JSON Schema / OpenAPI document (.json, .yaml)")
    .description(
      `ask what a schema's names seem to mean that its keywords do not say (the plural, the field that identifies a record, a date the server should stamp, a text that is a paragraph or a secret) and print each as a flag to pass or a keyword to write; writes nothing and changes nothing. The one command that uses a network: it sends the record's name and description and each field's name, kind, title, description and options to TypeSafe (api.typesafe.ai), with the key in ${KEY_VARIABLE}. No other command reads what it says`,
    )
    .option("--schema <id>", "what the input is written in (zod, json-schema, openapi); inferred")
    .option(
      "--select <name|#/pointer>",
      "for a JSON Schema or OpenAPI file that holds several schemas: the one to read, by its name (Pet) or a pointer (#/components/schemas/Pet)",
    )
    .option("--export <name>", "Zod inputs: which export holds the schema")
    .option("--name <Name>", "the resource's name, default derived from the schema")
    .option(
      "--key <field>",
      "the field that identifies a record, if that is settled: not asked about",
    )
    .option("--plural <Name>", "the plural, if that is settled: not asked about")
    .option("--model <id>", "the version of the model that answers")
    .option(
      "--dry-run",
      "print the request exactly as it would be sent, and send nothing; needs no key",
      false,
    )
    .option("--json", JSON_HELP, false)
    .action(async (schema: string, options: Record<string, unknown>) => {
      const pairs = (
        [
          ["schema", "schema"],
          ["select", "select"],
          ["export", "exportName"],
          ["name", "name"],
          ["key", "key"],
          ["plural", "plural"],
          ["model", "model"],
        ] as const
      ).flatMap(([flag, key]) => {
        const value = optionalString(options[flag]);

        return value === undefined ? [] : [[key, value] as const];
      });

      process.exitCode = await render(
        await executeSuggest(schema, {
          ...Object.fromEntries(pairs),
          dryRun: options["dryRun"] === true,
        }),
        options,
      );
    });

  program
    .command("describe")
    .description("print what this CLI can generate, as JSON: commands, flags, choices, outputs")
    // Taken, and the document is the same one. Whoever adds `--json` to every
    // command, as the skill tells an agent to, was refused by the one command
    // that prints nothing else.
    .option(
      "--json",
      "taken for callers that add it to every command: describe prints JSON either way",
      false,
    )
    .action((options: Record<string, unknown>) => {
      const text = JSON.stringify(describeProgram(program), null, 2);

      // Under `--json` standard output is kept for the one document, and
      // `say` is sent to standard error with everything else: so the document
      // goes the way every other command's does.
      if (options["json"] === true) writeStdout(`${text}\n`);
      else say(text);
    });

  program
    .command("wizard")
    .description("pick a stack interactively, then generate and print the equivalent command")
    .action(async () => {
      process.exitCode = await runWizard();
    });

  return program;
};

// ---- Parsing ------------------------------------------------------------------

/**
 * Whether the caller asked for the one JSON document.
 *
 * Read off the raw arguments, before commander has parsed anything, because
 * the two things that depend on it cannot wait for an action to ask its
 * options: a command line commander refuses never reaches an action, and
 * stdout has to be reserved before a schema module is loaded.
 */
const asksForJson = (argv: readonly string[]): boolean => {
  const flags = argv.slice(2);
  const end = flags.indexOf("--");

  return (end === -1 ? flags : flags.slice(0, end)).includes("--json");
};

/**
 * Every command a run can be named for. A record and not a list, so that a
 * command added to what a run may name and not added here does not compile:
 * as a list it was missed once, and a `check-template` commander refused was
 * reported under `--json` as the program's, with the program's help.
 */
const NAMED: Readonly<Record<Exclude<RunResult["command"], "formation">, true>> = {
  generate: true,
  resource: true,
  sync: true,
  add: true,
  create: true,
  upgrade: true,
  adopt: true,
  "check-template": true,
  suggest: true,
  schemas: true,
};

const isNamed = (name: string | undefined): name is keyof typeof NAMED =>
  name !== undefined && Object.hasOwn(NAMED, name);

/** The command a command line was for, as a run names it. */
const commandOf = (argv: readonly string[]): RunResult["command"] => {
  const named = argv.slice(2).find((argument) => !argument.startsWith("-"));

  return isNamed(named) ? named : "formation";
};

/**
 * What commander had to say, as the run it prevented.
 *
 * Commander answers a command line it will not run by printing text and
 * exiting: a missing flag or argument, a misspelt one, but also `--help` and
 * `--version`. Under `--json` that text was the whole answer, on stderr, with
 * stdout empty, to a caller that had been promised a document either way.
 */
const refusedCommandLine = (
  program: Command,
  argv: readonly string[],
  refusal: CommanderError,
): RunResult => {
  const command = commandOf(argv);
  const asked = program.commands.find((candidate) => candidate.name() === command) ?? program;
  const described =
    '"formation describe" prints the version, every command and every flag as JSON.';

  return failedRun({ command }, "usage", [
    {
      severity: "error",
      // Asking for help or the version is no misspelling, and has a code of
      // its own so that a caller going by codes can tell the two apart. Help
      // shown because no command was named keeps the other: something was
      // left out of the command line, and that is a mistake in it.
      code:
        refusal.code === "commander.version" || refusal.code === "commander.helpDisplayed"
          ? "run/answered-in-text"
          : "stack/unknown-option",
      message:
        refusal.code === "commander.version"
          ? `Nothing was run: --version is answered in text, and --json asks for a document. This is formation ${program.version() ?? ""}. ${described}`
          : // Asked for (`--help`), or shown because no command was named.
            refusal.code === "commander.helpDisplayed" || refusal.code === "commander.help"
            ? `Nothing was run: help is text for a person, and --json asks for a document. ${described}\n\n${asked.helpInformation()}`
            : refusal.message.replace(/^error: /, ""),
    },
  ]);
};

/** A command and every command under it, however deep. */
const everyCommand = (command: Command): readonly Command[] => [
  command,
  ...command.commands.flatMap(everyCommand),
];

/**
 * Parses a command line and runs what it names. Resolves when the run is
 * over, with `process.exitCode` set to how it ended.
 */
export const runProgram = async (argv: readonly string[]): Promise<void> => {
  const program = buildProgram();
  // Each command separately: a subcommand inherits these settings only if it
  // was added after they were made, and every one of them already exists.
  const commands = everyCommand(program);

  if (!asksForJson(argv)) {
    // What commander prints itself (its help, and its refusal of a command
    // line, which quotes what was typed) is printed as everything else is:
    // see `written`.
    commands.forEach((command) => command.configureOutput(written));
    await program.parseAsync(argv);
    return;
  }

  // From here on stdout belongs to the document. Everything else the process
  // prints, a schema module's own output included, goes to stderr.
  reserveStdout();
  commands.forEach((command) => {
    command
      .exitOverride()
      .configureOutput({ writeOut: () => undefined, writeErr: () => undefined });
  });

  try {
    await program.parseAsync(argv);
  } catch (cause) {
    // Commander's way of refusing, once it may no longer exit. Anything else
    // is nobody's expected failure, and is the caller's last resort to report.
    if (!(cause instanceof CommanderError)) throw cause;

    process.exitCode = printRunJson(refusedCommandLine(program, argv, cause));
  }
};

/**
 * The last resort: an error that escaped a run. Every failure with a known
 * cause is a value by the time it gets here, so this is a bug in formation,
 * and it is still reported the way the caller asked to be answered. Under
 * `--json` that is the one document, where there used to be a stack trace on
 * stderr and nothing on stdout. Returns the exit code.
 */
export const reportCrash = (cause: unknown, argv: readonly string[]): number => {
  const run = crashedRun({ command: commandOf(argv) }, cause);

  if (asksForJson(argv)) return printRunJson(run);

  // For a person: the stack as well, since it is what a bug report needs.
  if (cause instanceof Error && cause.stack !== undefined) complain(pc.dim(cause.stack));

  return printRun(run);
};
