import { lstat, readFile, readdir, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, ok, withoutByteOrderMark } from "@formationjs/core";

import { blockNames, finished, hasBlocks, strangers, withBlocks } from "./blocks.js";
import type { ProjectConfig } from "./config.js";
import { withStarterAccess } from "./config.js";
import type { Kept, Landing } from "./landing.js";
import { compared, landing, landingOfFile, published } from "./landing.js";
import {
  WRAPPER_JAR,
  WRAPPER_PROPERTIES,
  encodingOf,
  isWrapperJar,
  wrapperProblem,
} from "./wrapper-jar.js";

/**
 * Project templates: the part of a new project that is decided once rather
 * than derived.
 *
 * A template holds the repo's layout, its toolchain, and the entry point that
 * listens: the things a schema says nothing about. It holds *no* resource, no
 * route and no table, because those follow from a schema and are generated,
 * here as in any existing project (docs/product.md, section 2).
 *
 * A template is configurable by *layers*, not by conditionals. On disk it is
 *
 *   templates/<id>/base/                 what every project of this kind gets
 *   templates/<id>/<option>/<choice>/    what one choice of one option adds
 *   templates/<id>/<option>/<choice>+<other>/
 *                                        what it adds beside another option's
 *
 * and a project is the base with the chosen layers laid over it: a file in a
 * layer replaces the base's file at the same path. So every file in a template
 * is a whole, ordinary file that can be read, run and typechecked as it is.
 * There is no `if` inside any of them, which is what keeps a template small
 * enough to stay correct, and what lets each combination be a golden project.
 *
 * Three things are not plain replacement. `{{name}}`-style variables are
 * substituted, and into a `.json` file as JSON text, so that no value can
 * break the file (see `written`). `package.json` is merged rather than
 * replaced, because it is the one file every choice has a stake in: a layer's
 * `package.json` lists only what that choice adds. And a Markdown file may
 * mark places in itself that a layer's file fills, so that a choice with
 * something to say in the README says that and does not carry the rest of
 * the file with it (see `blocks.ts`).
 *
 * One of this package's own templates may also be put together from more
 * than its own directory: laid over another template, and over *parts*, which
 * are a template's kind of files without being a template (see `LAID_OVER`).
 * That is the same operation again, with more layers under the template's
 * own, and nothing a project is created from can tell the difference.
 *
 * A template is data. Creating a project from one reads its files and writes
 * them; nothing in it is run. That is what lets a template come from somewhere
 * other than this package (see `load-template.ts`): one of formation's own and
 * one in a directory somebody else wrote go through everything below alike,
 * told apart only by where their files are.
 */

export type Status = "available" | "planned";

export type TemplateId =
  | "service"
  | "rust-service"
  | "spring-service"
  | "fullstack"
  | "rust-fullstack"
  | "rust-fullstack-single";

/**
 * The options a template leaves open. `api` and `auth` are each named for the
 * key of the config's `server` it sets, `ui` for the one of its `web`, and
 * `tests` sets none (see `IN_CONFIG`). The first choice listed is the default.
 */
export type TemplateOptions = Readonly<{
  /** What answers HTTP. */
  api?: readonly string[];
  /** How the service finds out who is calling. */
  auth?: readonly string[];
  /** What draws the app. */
  ui?: readonly string[];
  /** What runs the app in a browser. */
  tests?: readonly string[];
}>;

export type TemplateOption = keyof TemplateOptions;

/** One choice per option. An option left out takes its default. */
export type TemplateChoices = Readonly<Partial<Record<TemplateOption, string>>>;

export type Template = Readonly<{
  label: string;
  summary: string;
  status: Status;
  /** The stack the template is built for, with every option at its default. */
  config: ProjectConfig;
  options: TemplateOptions;
}>;

/**
 * Where a created TypeScript project's config says its schema is: the file
 * `@formationjs/cli` ships, in the copy the project itself installs, so an
 * editor checks the config against the version the project runs and reads
 * nothing over a network.
 *
 * Only the templates whose project has that folder say it. A Rust project
 * has no `node_modules` at its root, and a path that leads nowhere is a
 * warning in every editor that opens the file.
 */
export const CONFIG_SCHEMA_AT = "./node_modules/@formationjs/cli/formation.config.schema.json";

export const templates: Readonly<Record<TemplateId, Template>> = {
  service: {
    label: "Service",
    summary:
      "An HTTP API on Hono, Express or Fastify and Postgres, with an embedded database for local runs",
    status: "available",
    config: {
      $schema: CONFIG_SCHEMA_AT,
      server: {
        api: "hono",
        db: "postgres",
        client: "fetch",
        // Said, not left out: a project whose routes are open has a line in its
        // config that says so, where whoever reviews it will look.
        auth: "none",
        out: "src/resources",
        app: "src/app.ts",
        migrations: "migrations",
        openapi: "/openapi.json",
      },
      // The template's own starter schema. A document, not a Zod module: a
      // project being created reads it from the template (see
      // `templateDirectory`), and only a document generates the same output
      // wherever it is read from.
      resources: [{ schema: "schemas/task.json" }],
    },
    options: {
      api: ["hono", "express", "fastify"],
      auth: ["none", "oidc", "client-certificate"],
    },
  },
  // A language is a template of its own and not a layer of the first one. A
  // layer adds to its base or replaces a file of it, and nothing of a Node
  // project (its manifest, its compiler settings, its entry point) is a file
  // a Rust crate has.
  "rust-service": {
    label: "Rust service",
    summary:
      "An HTTP API in Rust, on axum and Postgres, that keeps its records in memory until it is given a database",
    status: "available",
    config: {
      server: {
        api: "axum",
        db: "postgres",
        auth: "none",
        out: "src/resources",
        app: "src/app.rs",
        migrations: "migrations",
        openapi: "/openapi.json",
        // The template's `Cargo.toml` lists `tracing` and its `src/main.rs`
        // sets up a subscriber (`src/logging.rs`), which are the two things
        // an event needs to be heard. Said here, in what becomes the
        // project's own config, because the generator cannot see either: a
        // project whose config does not say it is written lines for
        // standard error, which need neither.
        logs: "tracing",
      },
      resources: [{ schema: "schemas/task.json" }],
    },
    // A certificate a proxy checks is read with what the crate already has.
    // Checking a signed token takes more (a JWT library, an HTTP client for
    // the provider's keys), and a project that does not check one is not
    // given them: the `oidc` layer has a `Cargo.toml` of its own.
    options: { auth: ["none", "oidc", "client-certificate"] },
  },
  // Its build is Gradle's, and its code is where Gradle looks for it: the
  // config's paths are Java's layout and are held to it (`java.ts` in the
  // CLI). The package here is one no project gets: a create writes the
  // project's own in its place, in the config and wherever a file says
  // `{{package}}`.
  "spring-service": {
    label: "Spring Boot service",
    summary:
      "An HTTP API in Java, on Spring Boot and Postgres, that keeps its records in memory until it is given a database",
    status: "available",
    config: {
      server: {
        api: "spring",
        db: "postgres",
        // Written out, as every template's is. A project that brings its own way
        // of asking (an `Identify` bean) takes the key out, and is told so by
        // the refusal of its rules beside "none".
        auth: "none",
        out: "src/main/java/app",
        app: "src/main/java/app/Application.java",
        migrations: "src/main/resources/db/changelog/migrations",
        openapi: "/openapi.json",
      },
      resources: [{ schema: "schemas/task.json" }],
    },
    options: { auth: ["none", "oidc", "client-certificate"] },
  },
  // The service with a web app in front of it, and not a second service that
  // happens to look like the first: it is laid over the service template's own
  // files (see `LAID_OVER`), so a fix to the server reaches both. The app
  // itself is not this template's either, nor is what serves it. Each is a
  // part, so that a service in another language can be given the same app
  // and not a copy of it.
  fullstack: {
    label: "Full stack",
    summary:
      "The service, and a React app in front of it: a page for every resource, on Vite and MUI",
    status: "available",
    config: {
      $schema: CONFIG_SCHEMA_AT,
      server: {
        api: "hono",
        db: "postgres",
        client: "fetch",
        auth: "none",
        out: "src/resources",
        app: "src/app.ts",
        migrations: "migrations",
        openapi: "/openapi.json",
      },
      // A theme of one token that says what MUI is without it. It is there
      // for the module it has written (`src/web/theme.ts`), which the app's
      // entry imports, and for the key to be in the file where somebody
      // looks for it.
      web: {
        state: "zustand",
        ui: "mui",
        list: "page",
        app: "src/web/pages.tsx",
        theme: { mode: "light" },
      },
      resources: [{ schema: "schemas/task.json" }],
    },
    // The web app only ever speaks HTTP to the service, so it goes in front of
    // any of the three. Its `auth` layers are the app's half of each of the
    // service's: with `oidc`, a `src/web/session.ts` that signs somebody in at
    // the provider `src/auth.ts` checks tokens from, and with
    // `client-certificate` one that asks the service who the proxy in front
    // says is looking.
    options: {
      api: ["hono", "express", "fastify"],
      auth: ["none", "oidc", "client-certificate"],
      // What draws the app. The `web-app` part holds the app as MUI draws it,
      // and its `shadcn` layer replaces what of it names a kit: the frame,
      // the entry and the build. The packages of each are this template's
      // to list, since a part names none.
      ui: ["mui", "shadcn"],
      // Off unless it is asked for: the browser it runs is a large download.
      tests: ["none", "playwright"],
    },
  },
  // The same app in front of the Rust service, which is what the parts are
  // for: nothing of the app, of what serves it or of the way in to it is
  // written a second time (see `LAID_OVER`). What is this template's own is
  // what joins two languages in one project, and there is more of that than
  // in the TypeScript one. The crate keeps the project's root, so the app
  // is a package of its own in `web/`, with its own manifest and its own
  // image, and the project deploys as two containers where the TypeScript
  // one is one image started two ways.
  "rust-fullstack": {
    label: "Rust full stack",
    summary:
      "The Rust service, and a React app in front of it in a package of its own: a page for every resource, on Vite and MUI",
    status: "available",
    config: {
      server: {
        api: "axum",
        db: "postgres",
        // The client is TypeScript and goes with the rest of what a browser
        // is sent, into the folder `web.out` names. Beside Rust routes a
        // project asks for it only with a `web` section, which this has.
        client: "fetch",
        auth: "none",
        out: "src/resources",
        app: "src/app.rs",
        migrations: "migrations",
        openapi: "/openapi.json",
        logs: "tracing",
      },
      // Where the TypeScript template has each under its one root, with
      // `web/` in front: a resource's web side in `web/src/resources`, and
      // the module of pages where the app (the `web-app` part, placed under
      // `web`) imports it from, `./pages` beside `App.tsx`.
      web: {
        state: "zustand",
        ui: "mui",
        list: "page",
        out: "web/src/resources",
        app: "web/src/web/pages.tsx",
        theme: { mode: "light" },
      },
      resources: [{ schema: "schemas/task.json" }],
    },
    // The service under this has a layer for each way of asking who is
    // calling, and so has the app, and both are laid in by listing the choice
    // here: a choice selects its layer in everything a template is laid
    // over. What a choice takes beside that is this template's own half of
    // it, which is whatever has to know that the two halves are two programs
    // in two folders: who the app's tests call the real service as and what
    // they start it with (`web/test/caller.ts`), the tests that sign
    // somebody in at it, what the app's own package installs for it, what
    // the container that serves the app is told, and a README that speaks
    // of the way the project was created with and of no other. A choice is
    // listed because its half is there.
    //
    // And what draws the app, as in `fullstack`: the kit's layer is the
    // part's, placed under `web` with the rest of it, and no Rust knows
    // which was chosen.
    options: {
      auth: ["none", "oidc", "client-certificate"],
      ui: ["mui", "shadcn"],
      // As in `fullstack`. The run is the `web-app` part's, and what is here is
      // how it starts the program cargo built and finds out what that serves.
      tests: ["none", "playwright"],
    },
  },
  // The same crate and the same app again, deployed as one container and not
  // two: the Rust program serves the built app itself (its `src/web.rs`),
  // and no Node runs once the project is deployed. A template of its own and
  // not a choice of `rust-fullstack`, because a choice is a layer, and a
  // layer adds files and replaces them: it cannot take away the program that
  // serves the app, its image and its Deployment, which is what one
  // container means. So this stands on the service and the app (see
  // `LAID_OVER`) and on nothing of what goes between them there.
  "rust-fullstack-single": {
    label: "Rust full stack, one container",
    summary:
      "The Rust service, and a React app that the service itself serves once it is built: one program, one image, a page for every resource, on Vite and MUI",
    status: "available",
    config: {
      server: {
        api: "axum",
        db: "postgres",
        client: "fetch",
        auth: "none",
        out: "src/resources",
        app: "src/app.rs",
        migrations: "migrations",
        openapi: "/openapi.json",
        logs: "tracing",
      },
      // As in `rust-fullstack`: the app is the same package in the same
      // folder, and only what serves it once it is built differs.
      web: {
        state: "zustand",
        ui: "mui",
        list: "page",
        out: "web/src/resources",
        app: "web/src/web/pages.tsx",
        theme: { mode: "light" },
      },
      resources: [{ schema: "schemas/task.json" }],
    },
    // Each way of asking who is calling has a half that is this template's
    // own to write: what the program tells the app in the page it serves
    // (where somebody signs in: `src/told.rs`), and who the app's tests call
    // the program as. A choice is listed when its half is there. Going by a
    // certificate tells the app nothing, since a page cannot read the
    // certificate its connection was made with and asks the service instead:
    // its half is the tests, and where a caller asks who they are.
    options: {
      auth: ["none", "oidc", "client-certificate"],
      ui: ["mui", "shadcn"],
      // As in `fullstack`. The run is the `web-app` part's, and what is here is
      // how it starts the program cargo built and finds out what that serves.
      tests: ["none", "playwright"],
    },
  },
};

/**
 * Parts: files a template is put together from, that are not a template.
 *
 * A part is laid out as a template is (`parts/<id>/base/` and a directory
 * for each choice of each option) and is read by the same code. What it lacks
 * is everything that makes a project: it has no manifest, no config and no
 * starter schema, so nothing can be created from one, and it is in no list a
 * person chooses from. It exists so that what two templates share is written
 * once. A fix to the web app then reaches every template that has one, the
 * way a fix to the service already reaches the template laid over it.
 *
 * What goes in a part is what means the same wherever it is put. The web
 * app's files say nothing of what language the service is written in, since
 * the app only ever speaks HTTP to it, so they are a part. Its tests that
 * start the service are not, and neither is a `package.json`: each is about
 * one project, and stays in that project's template.
 *
 * The app and the Node program that serves it once it is built are two
 * parts and not one, so that a project whose service serves the built app
 * itself takes the first without the second. Nothing in the one imports the
 * other, but for the browser's run: it goes through the app, so it is the
 * app's part that holds it, and `web-front` adds the file that starts its
 * program for one. What joins them is the page: what serves it writes a `<meta>` for
 * each thing the app is told, which the app reads by name
 * (`src/web/served.ts`). Whatever else serves the app owes it the same.
 *
 * What the Node program owes the service is the headers it has a use for,
 * each as it arrived, and no others. A service decides who is calling from
 * a request's header lines, and takes a header that arrived twice for one
 * that did not arrive, so that a proxy which adds its header beside a
 * caller's own gives nobody a name. That only works if nothing between the
 * proxy and the service makes one line of two. So `web-front` hands on the
 * lines of a header in order, a repeat as a repeat, each name as written,
 * and refuses a request with so many lines that it cannot be sure it holds
 * them all (`CROWD` in `src/front.ts` has the number).
 *
 * Which headers is a list of names, and a header that is not on it stops at
 * the Node program: it is the first thing a request from outside meets, and
 * must not be a way through for whatever a caller writes. The list is what
 * says what a body is (`SENT_ON`, in `src/front.ts`), what a deployment
 * adds, and what says who is calling, which is the part's `auth` layers'
 * to say: a token's header with `oidc`, and with `client-certificate` the
 * headers the service's own settings name, read by `src/front-settings.ts`
 * from those same settings, so that the two halves cannot be told different
 * ones. Whatever else hands requests to a service owes it the same, in
 * whatever language either is written.
 *
 * A test goes with what it tests where it imports nothing else: the front
 * server's two (`test/front.test.ts`, and `test/front-settings.test.ts`,
 * which each way of asking who is calling has its own of) start no service
 * and import only the front server, so they are in `web-front` and every
 * template that takes it has them. A test that imports
 * the service is a test of one project, and stays in that project's template
 * with the service it starts.
 *
 * The browser's run (`tests/playwright`) is a part's for the same reason the
 * app is: it asks a page and an address, and neither says what language the
 * service is written in. What does is two files each template has of its own
 * and the run imports by name: what starts the service, and `published.ts`,
 * which is where the run hears which resources there are.
 *
 * And nothing in a part names a version of anything to install: no
 * `package.json`, no `Cargo.toml`, no lock file. Those are checked for
 * advisories under `templates/` and nowhere else.
 */
export type PartId = "web-app" | "web-front" | "web-door";

/** What each part holds, for whoever reads this list. */
export const parts: Readonly<Record<PartId, string>> = {
  "web-app":
    "The React app and how it is built and worked on: its page, its frame around the generated pages, its session for each way of signing in, its development server, with oidc an identity provider to develop against, and the run that goes through it in a browser.",
  "web-front":
    "The Node program that serves the built app once it is deployed and hands /api to the service, the settings it tells the app in the page it serves, and the tests of both.",
  "web-door":
    "What puts the way in to a cluster in front of what serves the app and not the service: the load balancer's target, and who a proxy that checks certificates is let through to.",
};

export const partIds = Object.keys(parts) as readonly PartId[];

/**
 * One thing a template is laid over: another template, or a part.
 *
 * `under` is the folder of the project its files go in, where that is not the
 * project's root: with `under: "web"` its `index.html` is the project's
 * `web/index.html`. Forward slashes, and no slash at either end (see
 * `FOLDER`, which a template is refused for when one is anything else). It
 * is how the same files are the whole project in one template and a folder
 * of it in another.
 *
 * A folder something is placed under is also a folder with a manifest of its
 * own: its `package.json` is merged between everything that writes it, as
 * the one at the project's root is (see `manifestsIn`).
 */
export type LaidOver = Readonly<
  { under?: string } & ({ kind: "template"; id: TemplateId } | { kind: "part"; id: PartId })
>;

/**
 * What each of our templates is laid over, first to last. Every file of each
 * for the same choices is read in this order and the template's own come
 * last, each replacing what is under it or adding to it by the rule one layer
 * follows over another (see `laidOver`). So the order here is who wins: a
 * file two of them have is the later one's.
 *
 * Every template is listed, the ones that stand on nothing too, so that a
 * new one has to say which it is.
 *
 * A template named here is read as its own directory and no further: one
 * that is itself laid over something would come without what is under it. So
 * only a template that stands on nothing is named (a test holds that).
 *
 * Only for the templates this package ships. A template of somebody's own is
 * a directory that holds all of its files, which is what lets it be read,
 * checked and copied as one thing.
 *
 * Exported for the one thing outside this package that says it again: which
 * of CI's jobs a change to a template's files reaches (`scripts/ci-jobs.mjs`,
 * which runs before anything here is built and is held to this by its test).
 */
export const LAID_OVER: Readonly<Record<TemplateId, readonly LaidOver[]>> = {
  service: [],
  "rust-service": [],
  "spring-service": [],
  fullstack: [
    { kind: "template", id: "service" },
    { kind: "part", id: "web-app" },
    { kind: "part", id: "web-front" },
    { kind: "part", id: "web-door" },
  ],
  // The crate keeps the root, as `rust-service` makes it, and the app and
  // what serves it go in a package beside it: a `package.json` at the root
  // of a crate would say the project is a Node one to everything that looks
  // for one there. The way in is not placed: it is `deploy/`, which is the
  // project's and not either half's.
  "rust-fullstack": [
    { kind: "template", id: "rust-service" },
    { kind: "part", id: "web-app", under: "web" },
    { kind: "part", id: "web-front", under: "web" },
    { kind: "part", id: "web-door" },
  ],
  // The crate at the root and the app in `web/`, as above, and neither of
  // the other two parts. Not `web-front`: the Rust program serves the built
  // app, and owes a browser what that part's program does (the template's
  // `src/web.rs` says each thing). Not `web-door`: that part points the way
  // in at what serves the app where that is a second thing, and here it is
  // the service, which is where `rust-service` already points it.
  "rust-fullstack-single": [
    { kind: "template", id: "rust-service" },
    { kind: "part", id: "web-app", under: "web" },
  ],
};

export const templateIds = Object.keys(templates) as readonly TemplateId[];

// Exhaustive on purpose: a new option has to be listed here to be laid over
// the base at all, and the order here is the order layers are applied in.
// `ui` is after `auth`, because where the two write one file it is the kit
// that has something to add to it (see `pairedWith`).
const OPTION_ORDER: Readonly<Record<TemplateOption, number>> = {
  api: 0,
  auth: 1,
  ui: 2,
  tests: 3,
};

export const templateOptionNames = (Object.keys(OPTION_ORDER) as readonly TemplateOption[])
  .slice()
  .sort((left, right) => OPTION_ORDER[left] - OPTION_ORDER[right]);

/**
 * The layers that are for two choices made together and not for either
 * alone: `ui/shadcn+client-certificate` is read after `ui/shadcn`, in a
 * project created with both.
 *
 * There because a file is replaced whole. Going by a certificate has a
 * `vite.config.ts` of its own and so has shadcn/ui, and whichever were laid
 * last would take the other's half away. With a file for the pair, each is
 * still a whole file with no condition in it. One config that asked, as it
 * ran, which project it was in was the alternative, and nobody would have
 * written that for a project that is only ever one of them.
 *
 * The second name is a choice of an option listed before the first's, so a
 * pair has one name and one place. A choice's name holds no `+`
 * (`manifest.ts`), so neither can be taken for the other.
 */
export const pairedWith = (
  option: TemplateOption,
  choice: string,
  choices: TemplateChoices,
): readonly string[] =>
  templateOptionNames.slice(0, templateOptionNames.indexOf(option)).flatMap((earlier) => {
    const other = choices[earlier];

    return other === undefined ? [] : [`${choice}+${other}`];
  });

/**
 * Whether a directory under an option is a layer some project can get: a
 * choice the option offers, or one beside a choice of an earlier option (see
 * `pairedWith`).
 */
export const isLayer = (
  options: TemplateOptions,
  option: TemplateOption,
  directory: string,
): boolean =>
  (options[option] ?? []).some(
    (choice) =>
      choice === directory ||
      templateOptionNames
        .slice(0, templateOptionNames.indexOf(option))
        .some((earlier) =>
          (options[earlier] ?? []).some((other) => directory === `${choice}+${other}`),
        ),
  );

/**
 * Which section of the project's config a choice is written into, or nothing
 * for one that no key says.
 *
 * `tests` is none. A config says what is generated, and is read again by every
 * sync. These are files a create writes once and the project then owns, so a
 * key for them would be one that changing does nothing. Which choice was made
 * is put on record with the template's name, for an upgrade to read
 * (`TemplateRecord`, in the CLI).
 */
const IN_CONFIG = {
  api: "server",
  auth: "server",
  ui: "web",
  tests: undefined,
} as const satisfies Readonly<Record<TemplateOption, "server" | "web" | undefined>>;

/** An option whose choice the config holds. */
export type ConfiguredOption = Exclude<TemplateOption, "tests">;

export const isConfigured = (option: TemplateOption): option is ConfiguredOption =>
  IN_CONFIG[option] !== undefined;

/** The section of the config that holds a choice, under the option's own name. */
export const sectionOf = (option: ConfiguredOption): "server" | "web" => IN_CONFIG[option];

/** The choices that one section of the config holds. */
const choicesIn = (
  section: "server" | "web",
  choices: TemplateChoices,
): Readonly<Partial<Record<ConfiguredOption, string>>> =>
  Object.fromEntries(
    templateOptionNames.filter(isConfigured).flatMap((option) => {
      const choice = choices[option];

      return choice === undefined || sectionOf(option) !== section ? [] : [[option, choice]];
    }),
  );

export type ChosenOptions =
  | Readonly<{ kind: "chosen"; choices: TemplateChoices }>
  /** A choice the template does not offer for that option, with what it does offer. */
  | Readonly<{
      kind: "not-offered";
      option: TemplateOption;
      value: string;
      offered: readonly string[];
    }>;

/**
 * Every option settled: what was asked for where the template offers it, the
 * default where nothing was asked. Asking for something a template does not
 * offer is reported rather than ignored, so `--api express` on a template
 * with no Express layer cannot quietly produce a Hono project.
 */
export const chooseOptions = (template: Template, requested: TemplateChoices): ChosenOptions => {
  const offered = template.options;
  const refused = templateOptionNames.find((option) => {
    const value = requested[option];

    return value !== undefined && !(offered[option] ?? []).includes(value);
  });

  return refused === undefined
    ? {
        kind: "chosen",
        choices: Object.fromEntries(
          templateOptionNames.flatMap((option) => {
            const choice = requested[option] ?? offered[option]?.[0];

            return choice === undefined ? [] : [[option, choice]];
          }),
        ),
      }
    : {
        kind: "not-offered",
        option: refused,
        value: requested[refused] ?? "",
        offered: offered[refused] ?? [],
      };
};

/**
 * The template's config with each choice written where the config keeps it.
 *
 * One choice changes more than its own key. A template's starter resources
 * are written for open routes and state no rules, and a project that
 * identifies its callers is not generated until every resource states them.
 * So each starter resource is given the starter rules, in the file, where
 * whoever takes the project over reads them and changes them.
 */
export const configFor = (template: Template, choices: TemplateChoices): ProjectConfig =>
  withStarterAccess({
    ...template.config,
    server: { ...template.config.server, ...choicesIn("server", choices) },
    // A template with no web app has no such section, and is given none: one
    // that offers `ui` all the same is refused where its manifest is read.
    ...(template.config.web === undefined
      ? {}
      : { web: { ...template.config.web, ...choicesIn("web", choices) } }),
  });

export type TemplateVariables = Readonly<{
  /** The project's package name. */
  name: string;
  /** The version range of `@formationjs/cli` the project depends on. */
  cli: string;
  /** What answers HTTP, as a person would name it: `Hono`. */
  api: string;
  /** What draws the app, as a person would name it: `MUI`. Empty for a project with no web app. */
  ui: string;
  /**
   * The name as Rust spells a crate in a path: a hyphen is an underscore
   * there (`my-api` is `my_api`). Only a Rust template uses it.
   */
  crate: string;
  /**
   * The package a Java project's classes are under (`my_api`, or the one that was asked
   * for): what its config's "out" is the folder of. Empty for a project in another language.
   */
  package: string;
  /**
   * The name as something a cluster and an image registry both take: see
   * `slugOf`. It is what the Kubernetes files name everything by.
   */
  slug: string;
}>;

/**
 * The most characters of a name that are kept, which is what leaves room for
 * the longest thing a cluster makes of it.
 *
 * That is not a name a template writes (`-postgres`, `-database`,
 * `-migrate`: each fits a label's 63 beside far more). It is a label the
 * cluster writes on the pods of a StatefulSet, `controller-revision-hash`:
 * the StatefulSet's own name, a hyphen, and a hash of its pod template that
 * is ten characters at most. The overlay for a cluster of one's own has one,
 * `<slug>-postgres`, so the name may be 63 - 1 - 10 - 9.
 *
 * Seen on k3s 1.34 with a name of 50, which this once allowed: the
 * StatefulSet was accepted and no pod was ever made for it
 * (`FailedCreate`: "must be no more than 63 characters"). And seen to
 * depend on the hash, which was eight characters one time and nine another
 * and changes with every change of the pod template: a name of 44 got its
 * pod that day, and would not on a day the hash came to ten.
 */
export const SLUG_LENGTH = 43;

/**
 * A project's name as a DNS label, which is what Kubernetes names a Service
 * by and what an image may be called everywhere: lower-case letters, digits
 * and hyphens, beginning with a letter and ending with a letter or a digit.
 *
 * A package name is not one (`@acme/shop` has a scope) and neither is a
 * crate's (`my_api` has an underscore), so a template that needs such a name
 * cannot use `{{name}}`. A scope is kept, as a prefix, because two projects
 * that differ only by scope should not deploy over each other.
 */
export const slugOf = (name: string): string => {
  const label = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const lettered = /^[a-z]/.test(label) ? label : `app-${label}`;

  return lettered.slice(0, SLUG_LENGTH).replace(/-+$/g, "");
};

/**
 * A directory of layers a template is laid over, as it is on disk: the
 * template or the part `LAID_OVER` names, found.
 */
export type TemplateBase = Readonly<{
  /** What a message calls it: `the service template`, `the web-app part`. */
  name: string;
  /** The directory that holds `base` and a directory for each option. */
  root: string;
  /** The folder of the project its files go in, where that is not the root. */
  under?: string;
}>;

/**
 * A template and where it is: everything a project is created from.
 *
 * One of formation's own and one in a directory of somebody's are this same
 * value, so nothing after the template is found can treat them differently.
 */
export type TemplateSource = Readonly<{
  /**
   * What messages call it: the id of one of formation's own, and for any other
   * the directory as it was typed.
   */
  name: string;
  /** The directory that holds `base` and a directory for each option. */
  root: string;
  /**
   * What this one is laid over, first to last, where it is laid over
   * anything: see `LAID_OVER`. Left out where it stands on nothing, which is
   * every template that is somebody's own directory.
   */
  below?: readonly TemplateBase[];
  template: Template;
}>;

const templateRoot = (id: TemplateId): string =>
  fileURLToPath(new URL(`../templates/${id}/`, import.meta.url));

/** Where one thing a template is laid over is kept, and what to call it. */
const baseOf = (over: LaidOver): TemplateBase => {
  const placed = over.under === undefined ? {} : { under: over.under };

  switch (over.kind) {
    case "template":
      return { name: `the ${over.id} template`, root: templateRoot(over.id), ...placed };
    case "part":
      return {
        name: `the ${over.id} part`,
        root: fileURLToPath(new URL(`../parts/${over.id}/`, import.meta.url)),
        ...placed,
      };
  }
};

/** One of the templates this package ships. */
export const builtIn = (id: TemplateId): TemplateSource => {
  const below = LAID_OVER[id].map(baseOf);

  return {
    name: id,
    root: templateRoot(id),
    ...(below.length === 0 ? {} : { below }),
    template: templates[id],
  };
};

/** The layer every project of a template gets. */
export const BASE = "base";

/**
 * Where a template's base files are on disk. Exported for one caller: a
 * project that is being created does not exist yet, so its starter schemas are
 * read from here, where they will be copied from.
 */
export const templateDirectory = (root: string): string => join(root, BASE);

export const invalidTemplate = (
  message: string,
  source: string,
  path: readonly string[] = [],
): Diagnostic => ({
  severity: "error",
  code: "project/template-invalid",
  message,
  ...(path.length > 0 ? { path } : {}),
  source,
});

type Found = Readonly<{
  /** Relative to the directory searched, with forward slashes. */
  path: string;
  /** A link and not a file of the template's own. */
  link: boolean;
  /**
   * Why it is no file of a project, where its name says so (`landing`):
   * what an install or git left there, or a name that is not one place
   * inside the project. Named and not looked into.
   */
  refused?: Exclude<Landing, Readonly<{ kind: "inside" }>>;
}>;

/**
 * What a template's author can have in a layer without having written it, and
 * what it is. By the name it would have in a project, so that `_git` is told
 * as well.
 *
 * Both are what working on the template leaves: an install run in `base` so
 * that an editor knows the packages, a layer that is a checkout of its own.
 * Every file of a layer goes into every project, so these did: a project
 * began with somebody else's `node_modules`, and its first install went on
 * top of it.
 */
const LEFT_THERE: Readonly<Record<Kept, string>> = {
  node_modules:
    "what an install left there. To have the packages at hand while you write, install them in a folder above the template's",
  ".git": "a git repository's own record. Keep the repository in the template's folder or above it",
};

/**
 * What each of them is to a project, said of a name that is not spelt as the
 * folder is. Nobody's install left a `Node_Modules` and no checkout a
 * `_GIT`: such a name is written to reach the folder on a disk that ignores
 * case, and what it reaches is what the message has to say.
 */
const REACHED: Readonly<Record<Kept, string>> = {
  node_modules: "where an install puts the packages a project runs",
  ".git": "a git repository's own record, where a file among its hooks is one git runs",
};

/**
 * A name as a message shows it: quoted, and a character nobody can see as
 * the escape it is. A name is refused for holding one (`landing`), and shown
 * as it looks it would be the name it imitates.
 */
const shown = (name: string): string =>
  JSON.stringify(name).replace(
    /[^\x20-\x7e]/g,
    (one) => `\\u${one.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );

/**
 * A folder of a template that is the package of a Java project. Java wants a
 * class in the folder its package names, and the package is the project's: so
 * a class of a template's is in a folder of this name, and is written in as
 * many as the package has parts. It is what a file says for the package too.
 */
const PACKAGE_FOLDER = "{{package}}";

/**
 * What `package` may be to name folders: names in lower case with dots between
 * them, so nothing of it is a path. It is not the whole of what a Java package
 * may be. The command line holds one to more before it gets here (a word Java
 * keeps, a name Windows keeps: `packageProblem` in `api-spring`), and this
 * package does not stand on that one.
 */
const PACKAGE = /^[a-z_][a-z0-9_]*(?:\.[a-z_][a-z0-9_]*)*$/;

/**
 * Where a file of a layer goes in a project, or nothing where that is in the
 * package of a project that has none. The name of a file is never the
 * package's: a file is not several.
 */
const placed = (path: string, basePackage: string): string | undefined => {
  const names = published(path).split("/");
  const folders = names.slice(0, -1);

  return folders.includes(PACKAGE_FOLDER) && !PACKAGE.test(basePackage)
    ? undefined
    : [
        ...folders.map((name) =>
          name === PACKAGE_FOLDER ? basePackage.replaceAll(".", "/") : name,
        ),
        ...names.slice(-1),
      ].join("/");
};

/** Everything under a directory that is not a directory. */
const filesUnder = async (directory: string, prefix = ""): Promise<readonly Found[]> => {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const lands = (entry.isDirectory() ? landing : landingOfFile)(published(entry.name));

      // One finding for the folder, and its thousands of files are not read.
      // A link by the name, or the `.git` file of a worktree, is no better.
      // Nor is anything under a name that leads out of the project looked
      // at: what is there is not the template's to write, whatever it is.
      if (lands.kind !== "inside") {
        return Promise.resolve([{ path: `${prefix}${entry.name}`, link: false, refused: lands }]);
      }

      return entry.isDirectory()
        ? filesUnder(join(directory, entry.name), `${prefix}${entry.name}/`)
        : Promise.resolve([{ path: `${prefix}${entry.name}`, link: entry.isSymbolicLink() }]);
    }),
  );

  return nested.flat().sort((left, right) => (left.path < right.path ? -1 : 1));
};

/** Whether a path is a directory of its own: not absent, not a file, not a link to one. */
const isDirectory = async (path: string): Promise<boolean> =>
  lstat(path).then(
    (stats) => stats.isDirectory(),
    () => false,
  );

/**
 * What is said of a link, wherever in a template it is: a file in a layer, a
 * layer, or the folder of an option. `name` is the link, from the template's
 * directory.
 */
export const linkProblem = (name: string, source: string): Diagnostic =>
  invalidTemplate(
    `"${name}" is a link. A template holds files of its own: a link is followed to wherever it leads, and what is there would be copied into the project.`,
    source,
  );

type Place =
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "directory" }>
  /** `name` is the first name on the way that is a link, from the template's directory. */
  | Readonly<{ kind: "link"; name: string }>
  | Readonly<{ kind: "elsewhere" }>;

/**
 * What stands where a layer would be, asked of every name on the way to it.
 *
 * `lstat` does not follow the last name of a path and follows every one
 * before it. Asked of `auth/oidc` alone it answered "a directory of its own"
 * for one behind an `auth` that was a link to anywhere on the machine, and
 * the folder there was read into the project as the layer. So each name is
 * asked in turn, and the first link is the answer.
 *
 * And then where the directory really is, with everything on the way
 * followed, against where the template really is. A name that is a link
 * has been refused by then. This is for a layer that is not spelt as a
 * folder of the template at all (`api/../../elsewhere`, from a choice the
 * CLI would not have let through), and for whatever a system has that leads
 * elsewhere and is no link to `lstat`. The template's own directory may be
 * reached through a link, so it is followed too and not compared as spelt.
 *
 * A layer spelt with a name that is no name of a folder (`..` among them)
 * is refused for the spelling, before the disk is asked anything: it may
 * well come back to a folder of the template (`api/express/../../base`),
 * and it is still not the layer an option and a choice name.
 */
const placeOf = async (root: string, layer: string): Promise<Place> => {
  if (landing(layer).kind !== "inside") return { kind: "elsewhere" };

  const names = layer.split("/");
  const kinds = await Promise.all(
    names.map((_, at) =>
      lstat(join(root, ...names.slice(0, at + 1))).then(
        (stats) => (stats.isSymbolicLink() ? "link" : stats.isDirectory() ? "directory" : "other"),
        () => "absent" as const,
      ),
    ),
  );
  const link = kinds.indexOf("link");

  if (link !== -1) return { kind: "link", name: names.slice(0, link + 1).join("/") };
  if (kinds.some((kind) => kind !== "directory")) return { kind: "absent" };

  const [realRoot, realLayer] = await Promise.all([
    realpath(root).catch(() => undefined),
    realpath(join(root, layer)).catch(() => undefined),
  ]);

  if (realRoot === undefined || realLayer === undefined) return { kind: "elsewhere" };

  const from = relative(realRoot, realLayer);

  // Beneath it, and not the directory itself: the template is not a layer
  // of its own. Absolute is what `relative` answers across two drives.
  return from === "" || from === ".." || from.startsWith(`..${sep}`) || isAbsolute(from)
    ? { kind: "elsewhere" }
    : { kind: "directory" };
};

/**
 * A variable's value as it is written into a file, which depends on the kind
 * of file.
 *
 * A template's `.json` files hold their variables inside strings
 * (`"name": "{{name}}"`), so there a value is written the way JSON writes the
 * inside of a string: a quote and a backslash escaped, a line break spelt out.
 * Values used to be pasted in as they came. A Windows path in `--cli`
 * (`file:C:\work\cli`) then left a `package.json` that did not parse, on which
 * the merge below threw, and a value with a quote in it could close its string
 * and add keys of its own. Written this way no value can do either, whatever
 * it holds and whoever checked it or did not.
 *
 * Everywhere else a value goes in as it is. A README has no syntax to break.
 * The one variable in a `.ts` file is the name, in a string literal, and
 * `formation create` holds a name to npm's rules before it hands it over (see
 * `package-name.ts`): one that passes holds nothing that ends the literal.
 */
const written = (path: string, value: string): string =>
  path.endsWith(".json") ? JSON.stringify(value).slice(1, -1) : value;

const render = (path: string, text: string, variables: TemplateVariables): string =>
  text.replace(
    /\{\{(name|cli|api|ui|crate|package|slug)\}\}/g,
    (_match, key: keyof TemplateVariables) => written(path, variables[key]),
  );

/**
 * What a file of a template says, in pieces: the template's own text, which
 * the variables are written into, and the words of whoever creates from it
 * (`own`), which are written as they are.
 *
 * Two kinds, because both are written into one text and neither may read the
 * other. `formation create --resources` puts a project's own resource where a
 * template's files speak of their example, and did it to the finished text:
 * so a project called `tasks-api` had its name read as the example's word and
 * came out called `tickets-api`. Asked of a file as the template has it, the
 * words that stand for the example are found before any name is in it; and
 * handed back as pieces, what is put in their place is not read for a
 * variable afterwards, so a field called `{{name}}` stays what it is called.
 */
export type Said = string | Readonly<{ own: string }>;

/**
 * Asked of each file of a template as it is read: `path` is where the file
 * goes in the project, and `text` is the file as the template has it, with
 * its variables still written `{{name}}`. Joined, the pieces are the file.
 */
export type Saying = (path: string, text: string) => readonly Said[];

// ---- Merging package.json ------------------------------------------------------

type Json = null | boolean | number | string | readonly Json[] | JsonObject;
type JsonObject = { readonly [key: string]: Json };

const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Objects are merged key by key; anything else in the layer replaces the base's value. */
const merged = (base: Json | undefined, layer: Json): Json =>
  isObject(base) && isObject(layer)
    ? Object.fromEntries(
        [...new Set([...Object.keys(base), ...Object.keys(layer)])].map((key) => {
          const over = layer[key];

          return [key, over === undefined ? (base[key] ?? null) : merged(base[key], over)];
        }),
      )
    : layer;

/** The lists npm itself keeps in alphabetical order, so a merged file reads like a hand-kept one. */
const SORTED = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

const sortedLists = (manifest: Json): Json =>
  isObject(manifest)
    ? Object.fromEntries(
        Object.entries(manifest).map(([key, value]) => [
          key,
          SORTED.includes(key) && isObject(value)
            ? Object.fromEntries(
                Object.entries(value).sort(([left], [right]) => (left < right ? -1 : 1)),
              )
            : value,
        ]),
      )
    : manifest;

const MERGED_FILE = "package.json";

/**
 * The paths at which a project's `package.json` is merged: the one at its
 * root, and the one at the root of each folder something was placed under.
 *
 * A folder something is placed under is a package of its own inside the
 * project (a web app under `web/`), and every choice has the stake in its
 * manifest that it has in the one at the root. So `web/package.json` is
 * merged between everything that writes it: the part that was put there, and
 * the template's own layers, which write it at that path.
 *
 * And nowhere else. A `package.json` deeper in a template is a file like any
 * other: a layer's replaces the base's whole, it need not be JSON (a fixture
 * with a comment in it is somebody's to keep), and it is written as it
 * stands. Merging by name at any depth would be the simpler rule, and is
 * not this one because of what it does to a template that is already
 * written: the same directory would come to a different project (a nested
 * manifest merged where it had been replaced, its mark gone), or to none (a
 * nested one that is not JSON, refused). A template's format is a promise
 * about that, and the format has not changed. So a template that places
 * nothing under a folder, which is every template that is one directory,
 * has the one merged file it always had.
 */
const manifestsIn = (folders: readonly string[]): readonly string[] => [
  MERGED_FILE,
  ...folders.map((folder) => `${folder}/${MERGED_FILE}`),
];

/** Whether a text is a JSON document. */
const parses = (text: string): boolean => {
  try {
    JSON.parse(text);

    return true;
  } catch {
    return false;
  }
};

const mergeManifests = (base: string, layer: string): string =>
  `${JSON.stringify(sortedLists(merged(JSON.parse(base) as Json, JSON.parse(layer) as Json)), null, 2)}\n`;

// ---- Reading a template ----------------------------------------------------------

// Fatal, so that bytes that are not text are found out and not written as the
// replacement character. The mark some editors begin a file with is kept, as
// reading the file as text keeps it.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const textOf = (bytes: Uint8Array): string | undefined => {
  try {
    return decoder.decode(bytes);
  } catch {
    return undefined;
  }
};

type Layer = Readonly<{ files: readonly GeneratedFile[]; problems: readonly Diagnostic[] }>;

/** The files rustup reads for which toolchain a folder is worked on with. */
const TOOLCHAIN = ["rust-toolchain.toml", "rust-toolchain"];

/**
 * Whether such a file has a path in it: the value of `path`, a `channel` that
 * is one, or the whole of the older file with one line. A key can be written
 * with escapes, so a backslash is taken for one: no channel, component or
 * target has any. The text is asked as it is, comments too, since what only
 * looks like a comment (in a string of several lines) could hide the key.
 */
const BY_PATH = /path["']?\s*=|\\|=\s*["'][^"'\n]*\/|^[^\n#"'[]*\//m;

/**
 * Whether a file has rustup start a program of the template's choosing.
 *
 * Formation starts `rustfmt` in the project, where the toolchain file there
 * says which one. By a name that is a toolchain its owner installed. By a path
 * it is any program, on this machine or on another, and an upgrade
 * formats right after it has written the template's files.
 */
const namesToolchain = (path: string, content: string): boolean =>
  TOOLCHAIN.includes(compared(path.split("/").at(-1) ?? "")) && BY_PATH.test(content);

/**
 * One layer's files, rendered. A layer with no directory is a layer that adds
 * nothing: a choice that is the base as it stands has no file to put in one,
 * and an empty directory is not something a repository or a package keeps.
 *
 * A layer that is a link, or is reached through one, is refused whole and
 * by the link's name, and so is one that is not beneath the template's
 * directory (`placeOf`).
 *
 * Six things a layer may not hold, and each is reported with the file's
 * name rather than passed over.
 *
 * - What an install or git left in it (`LEFT_THERE`), and a name that a disk
 *   reads as either folder (`REACHED`).
 * - A name that is not one place inside the project (`landing`). A leading
 *   underscore is written as a dot, so a folder named `_.` is the folder
 *   above: a template's file was written outside the project it was
 *   creating, and nothing that read the project afterwards showed it.
 * - A link. It is followed by whoever reads it, so a template with a link to
 *   somewhere else on the machine would copy what is there into the project,
 *   and from there into a repository.
 * - A file that is not text. Every file is rendered and written as text, and
 *   an image read that way is written back as something else.
 * - A Rust toolchain named by its path (`namesToolchain`).
 * - A `package.json` that is not JSON. It is the one file that is merged, and
 *   the merge parses it: one with a comma too many used to end the run on a
 *   `SyntaxError` that named no file, reported as a bug in formation. Where
 *   only one layer had the file nothing parsed it, and what became of it was
 *   up to the formatter: a comma too many was mended without a word, so the
 *   same slip was nothing in one layer and a crash in two.
 *
 * `under` is the folder of the project the layer's files go in (see
 * `LaidOver`). It is put in front of each path last, after the file has been
 * read as what its own path says it is: a layer is the same files wherever
 * they are put, and only where they land differs.
 *
 * `manifests` is where in the project a `package.json` is merged (see
 * `manifestsIn`), and a file is held to being one by where it lands: a
 * part's `package.json` is the folder's manifest once the part is under the
 * folder, and so is the `web/package.json` of a layer that is under nothing.
 *
 * `saying`, where there is one, is asked of each file before its variables
 * are written in (see `Said`).
 */
const readLayer = async (
  root: string,
  layer: string,
  variables: TemplateVariables,
  manifests: readonly string[],
  under?: string,
  saying?: Saying,
): Promise<Layer> => {
  const directory = join(root, layer);
  const place = await placeOf(root, layer);

  switch (place.kind) {
    case "absent":
      return { files: [], problems: [] };
    case "link":
      return { files: [], problems: [linkProblem(place.name, join(root, place.name))] };
    case "elsewhere":
      return {
        files: [],
        problems: [
          invalidTemplate(
            `The layer "${layer}" is not a folder beneath the template's own directory. A layer is a folder of the template that an option and a choice name, and nothing is read from anywhere else.`,
            root,
          ),
        ],
      };
    case "directory":
      break;
  }

  const read = await Promise.all(
    (await filesUnder(directory)).map(async (found) => {
      const source = join(directory, found.path);
      const name = `${layer}/${found.path}`;

      // Before the file is opened: a name that is refused is refused for
      // where it would be written, and what it holds changes nothing.
      switch (found.refused?.kind) {
        case undefined:
          break;
        case "kept": {
          const { name: kept, segment } = found.refused;

          return {
            problem: invalidTemplate(
              segment === kept
                ? `"${name}" would be written into every project the layer is part of, and it is ${LEFT_THERE[kept]}. Delete it from the layer.`
                : `"${name}" would be written into every project the layer is part of as ${shown(segment)}, which is the folder "${kept}" to a disk that ignores case: ${REACHED[kept]}. Delete it from the layer.`,
              source,
            ),
          };
        }
        case "outside":
          return {
            problem: invalidTemplate(
              `"${name}" cannot be written into a project: its name there, ${shown(found.refused.segment)}, ${found.refused.why}. Rename it or delete it from the layer.`,
              source,
            ),
          };
      }

      if (found.link) return { problem: linkProblem(name, source) };

      const lands = placed(found.path, variables.package);

      if (lands === undefined) {
        return {
          problem: invalidTemplate(
            `"${name}" is in the folder "${PACKAGE_FOLDER}", which is a Java project's package, and this project has none. Move it to a folder of the project, or write the template for a service in Java.`,
            source,
          ),
        };
      }

      const bytes = await readFile(source);

      // The one file that is no text, let through by its hash alone: see
      // `wrapper-jar.ts`. Any other jar at that path is refused for being
      // another, which says more than that it is not UTF-8.
      if (found.path === WRAPPER_JAR) {
        return isWrapperJar(bytes)
          ? {
              file: {
                path: under === undefined ? WRAPPER_JAR : `${under}/${WRAPPER_JAR}`,
                content: bytes.toString(encodingOf(WRAPPER_JAR)),
              },
            }
          : {
              problem: invalidTemplate(
                `"${name}" is not a Gradle Wrapper jar this version of formation knows by its hash. It is a program that runs on the machine of whoever builds the project, so no other is written into one.`,
                source,
              ),
            };
      }

      // What writes a project asks `encodingOf` of the path a file lands at, and
      // that goes by how the path ends: a layer may be laid under a folder. So no
      // other file of a layer may end that way. Text that is a jar in base64 would
      // be written as that jar, held to no hash and shown to nobody.
      if (encodingOf(found.path) !== "utf8") {
        return {
          problem: invalidTemplate(
            `"${name}" would be written into a project as a program and not as text: a file at a path that ends in ${WRAPPER_JAR} is. The Gradle Wrapper's jar is let through at that path alone, by its hash. Delete this one from the layer.`,
            source,
          ),
        };
      }

      const text = textOf(bytes);

      if (text === undefined) {
        return {
          problem: invalidTemplate(
            `"${layer}/${found.path}" is not text (it is not UTF-8). A template's files are written as text, and this one would not come out as it went in.`,
            source,
          ),
        };
      }

      // Bytes can be made to be UTF-8 and a program at once, and Windows looks
      // for a program in the folder it is started in before anywhere else.
      // Formation starts `rustfmt` and git in the project. No program is
      // without a NUL, and no text needs one.
      if (text.includes("\0")) {
        return {
          problem: invalidTemplate(
            `"${name}" is not text: it has a NUL character in it, as a program or an archive has. Write the character as an escape, or delete the file from the layer.`,
            source,
          ),
        };
      }

      // The mark some editors begin a file with is kept in every file but the
      // one that is read as a document: `JSON.parse` refuses it, so a
      // package.json saved that way was "not JSON" to this and sound to
      // every editor that showed it.
      const path = under === undefined ? lands : `${under}/${lands}`;
      const manifest = manifests.includes(path);
      const held = manifest ? withoutByteOrderMark(text) : text;
      const content = (saying === undefined ? [held] : saying(path, held))
        .map((piece) =>
          typeof piece === "string" ? render(found.path, piece, variables) : piece.own,
        )
        .join("");

      // Asked of what will be written, after the template's own words are put in.
      const wrapper = found.path === WRAPPER_PROPERTIES ? wrapperProblem(content) : undefined;

      if (wrapper !== undefined) {
        return {
          problem: invalidTemplate(
            `"${name}" ${wrapper}. The Gradle Wrapper downloads the Gradle this file names and runs it on the machine of whoever builds the project.`,
            source,
          ),
        };
      }

      if (namesToolchain(path, content)) {
        return {
          problem: invalidTemplate(
            `"${name}" names a Rust toolchain by a path, or has one in a comment. The rustfmt of the toolchain named in this file is what formation starts to lay out generated Rust, and at a path that can be any program. Name a channel, or a toolchain by the name it is linked under.`,
            source,
          ),
        };
      }

      return manifest && !parses(content)
        ? {
            problem: invalidTemplate(
              `"${layer}/${found.path}" is not JSON. A layer's package.json is merged into the project's, key by key, and has to be a JSON document to be.`,
              source,
            ),
          }
        : { file: { path, content } };
    }),
  );

  return {
    files: read.flatMap((entry) => (entry.file === undefined ? [] : [entry.file])),
    problems: read.flatMap((entry) => (entry.problem === undefined ? [] : [entry.problem])),
  };
};

/**
 * The paths among a project's that are one file where a disk ignores case
 * (`compared`), each such place with every spelling of it.
 *
 * A layer replaces a file by its path as it is spelt, so `src/App.ts` in one
 * layer left `src/app.ts` in another where it was and the project was given
 * both. On a disk that keeps case that is two files. On Windows and on a Mac
 * it is one, holding whichever was written last, and recorded as two. Only
 * whole paths are compared: `Lib/a.ts` and `lib/b.ts` are two files in one
 * folder there, and nothing is written over.
 */
const onePlace = (paths: readonly string[]): readonly (readonly string[])[] =>
  [...new Set(paths.map(compared))]
    .map((place) => paths.filter((path) => compared(path) === place).sort())
    .filter((spelt) => spelt.length > 1)
    .sort(([left = ""], [right = ""]) => (left < right ? -1 : 1));

/** `"a", "b" and "c"`. */
const listed = (paths: readonly string[]): string =>
  [paths.slice(0, -1).map(shown).join(", "), shown(paths[paths.length - 1] ?? "")]
    .filter((part) => part !== "")
    .join(" and ");

/**
 * One layer laid over what is there so far: its files replace, except the one
 * that merges, and except a Markdown file that is blocks, whose lines go
 * into the file below it (`withBlocks`).
 *
 * Exported for the laws it is held to (`laws/layering.test.ts`): a layer with
 * nothing in it changes nothing, a layer laid twice is laid once, and three
 * layers come out the same however they are grouped. The last is what would
 * let two layers be laid over each other ahead of time, and is why a template
 * can be reasoned about a choice at a time.
 *
 * `folders` is the folders of the project that hold a package of their own,
 * which are the ones something was placed under: the `package.json` at the
 * root of each is merged as the project's own is (see `manifestsIn`). Told
 * of a folder, it is the same operation there as at the root, the merge
 * included, which is what lets a part be put under one. Told of none, it is
 * what it was before there were parts.
 */
export const laidOverIn = (
  folders: readonly string[],
): ((
  below: readonly GeneratedFile[],
  layer: readonly GeneratedFile[],
) => readonly GeneratedFile[]) => {
  const manifests = manifestsIn(folders);

  return (below, layer) => [
    ...below.map((file) => {
      const over = layer.find((candidate) => candidate.path === file.path);

      return over === undefined
        ? file
        : manifests.includes(file.path)
          ? { path: file.path, content: mergeManifests(file.content, over.content) }
          : hasBlocks(file.path)
            ? { path: file.path, content: withBlocks(file.content, over.content) }
            : over;
    }),
    ...layer.filter((file) => !below.some((existing) => existing.path === file.path)),
  ];
};

/** One layer over another in a project with one manifest, at its root: every template of one directory. */
export const laidOver = laidOverIn([]);

/**
 * What `under` may be: names with a slash between them, each beginning with
 * a letter or a digit and going on in letters, digits, dots, underscores and
 * hyphens. That leaves out everything that would put a file somewhere other
 * than a folder of the project: an empty name (a slash at either end, or
 * two together), `.` and `..`, a backslash, a drive.
 *
 * Checked where it is read and not only where it is written, because the
 * list a template is laid over is a value anybody can hand `readTemplate`,
 * and what it does with a path is write files there.
 */
const FOLDER = /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;

/** The layers one set of choices is put together from, in the order they are laid. */
const layersFor = (choices: TemplateChoices): readonly string[] => [
  BASE,
  ...templateOptionNames.flatMap((option) => {
    const choice = choices[option];

    return choice === undefined
      ? []
      : [choice, ...pairedWith(option, choice, choices)].map((layer) => `${option}/${layer}`);
  }),
];

/** A file of a project, where it is in the template it came from. */
export type LayerFile = Readonly<{
  /** As a message names it: `auth/oidc/_github/ci.yml`. */
  name: string;
  /** On the disk. */
  source: string;
}>;

/**
 * The file of the template that a file of a project came from: the one in the
 * last layer that has it, which is the one the others were replaced by.
 *
 * Asked only once something is wrong with a file, so that whoever wrote the
 * template is sent to the file they have and not to the path it would get.
 * Nothing where no layer has it, which is a file formation wrote.
 */
export const layerFileOf = async (
  { root, below = [] }: Pick<TemplateSource, "root" | "below">,
  choices: TemplateChoices,
  path: string,
): Promise<LayerFile | undefined> => {
  const held = await Promise.all(
    [...below, { root }].flatMap((base: Pick<TemplateBase, "root" | "under">) =>
      layersFor(choices).map(async (layer) => {
        const directory = join(base.root, layer);
        // As a layer is read: one that is a link has no file of a project in it.
        const files =
          (await placeOf(base.root, layer)).kind === "directory" ? await filesUnder(directory) : [];

        return files.flatMap((found) => {
          // In whatever package the project has: the path says it, and nothing
          // else here does.
          const written = published(found.path)
            .split(`${PACKAGE_FOLDER}/`)
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
            .join("(?:[a-z0-9_]+/)+");
          const at = base.under === undefined ? "" : `${base.under}/`;

          return path.startsWith(at) && new RegExp(`^${written}$`).test(path.slice(at.length))
            ? [{ name: `${layer}/${found.path}`, source: join(directory, found.path) }]
            : [];
        });
      }),
    ),
  );

  return held.flat().at(-1);
};

/**
 * The template's files for one set of choices, rendered, with paths relative to
 * the new project's root. `choices` is what `chooseOptions` settled on.
 *
 * `below` is what this template is laid over, first to last, if it is laid
 * over anything. Each is read whole before the next: its base, then its layer
 * for each choice made, where it has one. The template's own come after all of
 * them. So a choice selects its layer in everything the project is put
 * together from, and what is later in the list lands on top, a choice's files
 * as much as the base's.
 *
 * Laid over nothing, which is every template that is one directory of
 * somebody's, it does exactly what it did before a template could be laid
 * over anything: one merged `package.json`, at the root.
 *
 * `saying` is for a project that begins with resources of its own: what each
 * file says of the template's example, said of those (see `Said`). Left out,
 * every file is the template's text and its variables, as it always was.
 */
export const readTemplate = async (
  root: string,
  variables: TemplateVariables,
  choices: TemplateChoices = {},
  below: readonly TemplateBase[] = [],
  saying?: Saying,
): Promise<Outcome<readonly GeneratedFile[]>> => {
  // The one layer that has to be there: without it there is no project to lay
  // anything over, and an empty one would be created without a word.
  if (!(await isDirectory(templateDirectory(root)))) {
    return failed([
      invalidTemplate(
        `There is no "${BASE}" directory in "${root}". A template's files are in one: the project every choice starts from.`,
        root,
      ),
    ]);
  }

  // And so does everything it is laid over. A layer with no directory adds
  // nothing, so a part that is not there would not be missed further down:
  // the project would be created without a word, and whatever imports the
  // first missing file would be the one to say so, in a test run or a build.
  // Found out here, it is one line that names the part, before any file is
  // read and long before one is written. It is how a package packed without
  // its `parts` folder is told from one that has it.
  const present = await Promise.all(below.map((base) => isDirectory(templateDirectory(base.root))));
  const absent = below.filter((_, at) => present[at] !== true);

  if (absent.length > 0) {
    return failed(
      absent.map((base) =>
        invalidTemplate(
          `There is no "${BASE}" directory in "${base.root}", which is where ${base.name} is kept. The template is laid over it, and a project created without it would be missing every file it holds.`,
          base.root,
        ),
      ),
    );
  }

  // A folder that is not one is refused before anything is read into it:
  // `../..` would write a part's files outside the project, and nothing
  // further down looks at a path again.
  const misplaced = below.filter((base) => base.under !== undefined && !FOLDER.test(base.under));

  if (misplaced.length > 0) {
    return failed(
      misplaced.map((base) =>
        invalidTemplate(
          `"${base.under ?? ""}" is not a folder of the project, and ${base.name} is placed under it. A folder is one name or several with "/" between them ("web", "apps/web"), each beginning with a letter or a digit and made of letters, digits, ".", "_" and "-": no slash at either end, no backslash, and no "." or ".." among them.`,
          base.root,
        ),
      ),
    );
  }

  const names = layersFor(choices);
  const folders = [
    ...new Set(below.flatMap((base) => (base.under === undefined ? [] : [base.under]))),
  ];
  // Each with where it was read from, for a problem that is found only once
  // it is laid over the others and has to say whose it is.
  const sources = [...below, { root }].flatMap((base: Pick<TemplateBase, "root" | "under">) =>
    names.map((layer) => ({ base, layer })),
  );
  const layers = await Promise.all(
    sources.map(({ base, layer }) =>
      readLayer(base.root, layer, variables, manifestsIn(folders), base.under, saying),
    ),
  );
  // Each said once. A link that an option's folder is stands in the way of
  // every layer under it, the choice's and the one for the choice beside
  // another, and is one thing to mend.
  const problems = layers
    .flatMap((layer) => layer.problems)
    .filter(
      (problem, at, all) =>
        all.findIndex(
          (other) => other.message === problem.message && other.source === problem.source,
        ) === at,
    );

  if (problems.length > 0) return failed(problems);

  // Laid one at a time, first to last, with one question asked on the way
  // that the result cannot answer: whether a layer's blocks all have a place
  // in the document under them. A name the document does not mark is left
  // out by the laying, which never fails, so this is where it is said.
  const lay = laidOverIn(folders);
  const laid = layers.reduce<Layer>(
    (so, layer, at) => ({
      files: lay(so.files, layer.files),
      problems: [
        ...so.problems,
        ...layer.files.flatMap((file) => {
          const under = so.files.find((candidate) => candidate.path === file.path);
          const source = sources[at];

          return under === undefined || source === undefined || !hasBlocks(file.path)
            ? []
            : strangers(under.content, file.content).map((name) =>
                invalidTemplate(
                  `"${source.layer}" has a block named "${name}" for "${file.path}", and the file it is laid over marks no such place. It marks: ${blockNames(under.content).join(", ") || "none"}. A block's lines go where the file below has that name, so these would go nowhere.`,
                  join(source.base.root, source.layer),
                ),
              );
        }),
      ],
    }),
    { files: [], problems: [] },
  );

  if (laid.problems.length > 0) return failed(laid.problems);

  const doubled = onePlace(laid.files.map(({ path }) => path));

  if (doubled.length > 0) {
    return failed(
      doubled.map((paths) =>
        invalidTemplate(
          `The template writes ${listed(paths)}, which are one file on a disk that does not tell capitals from small letters, as on Windows and on a Mac: one would be written over the other there. Spell them the same, so that the one replaces the other, or give one another name.`,
          root,
        ),
      ),
    );
  }

  // And the marks taken out of every Markdown file, which is the last thing
  // that happens to one: a project's README has no trace of how it was put
  // together.
  const ended = laid.files.map((file) => {
    const end = hasBlocks(file.path) ? finished(file.content) : undefined;

    return end === undefined
      ? { file }
      : end.kind === "finished"
        ? { file: { path: file.path, content: end.text } }
        : {
            problem: invalidTemplate(
              `"${file.path}" cannot be written as it comes out of the template's layers: ${end.why}.`,
              root,
            ),
          };
  });
  const unwritten = ended.flatMap((entry) => (entry.problem === undefined ? [] : [entry.problem]));

  return unwritten.length > 0
    ? failed(unwritten)
    : ok(
        ended
          .flatMap((entry) => (entry.file === undefined ? [] : [entry.file]))
          .sort((left, right) => (left.path < right.path ? -1 : 1)),
      );
};
