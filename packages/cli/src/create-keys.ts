import { posix } from "node:path";

import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, ok } from "@formationjs/core";
import type { ProjectConfig, Template, TemplateOption } from "@formationjs/project";
import { NO_AUTH, templateIds, templates } from "@formationjs/project";
import { GRAPH_CRATES } from "@formationjs/api-axum";
import type { ServerLanguage } from "@formationjs/registry";
import {
  apiFrameworks,
  authIds,
  resolveData,
  resolveServer,
  resolveTests,
} from "@formationjs/registry";
import { GRAPH_DEPENDENCY } from "@formationjs/server-kit";

import { CARGO_MANIFEST, withCrates } from "./cargo.js";
import { DATA_NEEDS, dataProblems } from "./data.js";
import {
  BUILD_SCRIPT,
  GRAPH_LIBRARY,
  GRADLE_LOCK,
  WRITE_LOCKS,
  leavesGraphVersionToTheList,
  listsGraphLibrary,
  lockWithGraphLibrary,
  locksGraphLibrary,
  withGraphLibrary,
} from "./gradle.js";
import { LIST_PAGE } from "./resource.js";

/**
 * The three keys `formation create` takes that are not a template's to
 * offer: `--data`, which is `data` under `web`, and `--graphql` and `--mcp`,
 * which are `graphql` and `mcp` under `server`.
 *
 * A template's options (`--api`, `--auth`) are layers: files the template
 * holds for each choice. These three have no file in any template. What they
 * turn on is generated, the same for every template, and all a project needs
 * beside the key is, for two of them, a package among its dependencies. So
 * they are not options of a template, and which templates take them is not a
 * list anybody keeps: `--data` goes with every template that has a web app,
 * `--graphql` with every API the registry says a graph is built beside, and
 * `--mcp` with every API it says an agent's tools are built beside. A
 * framework added there is taken here the day it is.
 *
 * The package is listed by the create, at the range the generated modules
 * are written against. That range is said in one place for each
 * (`DATA_NEEDS`, `GRAPH_DEPENDENCY`, `GRAPH_CRATES` for a service in Rust,
 * which lists them in `Cargo.toml`, and for one in Java the library Spring
 * Boot's own list has a version of, which `build.gradle` asks for and
 * `gradle.lockfile` holds), which is also where the warning of a project that
 * sets the key later reads it (`project/data-uninstalled`,
 * `graphql/package-missing`). `--mcp` has none: what answers an agent speaks
 * its protocol by hand, and imports nothing a project does not already have.
 */
export type CreateKeys = Readonly<{
  /** What the app's pages read and write through. `none`, or left out: nothing. */
  data?: string;
  /** A second surface beside the routes. `none`, or left out: nothing. */
  graphql?: string;
  /** A surface for an agent beside the routes. `none`, or left out: nothing. */
  mcp?: string;
}>;

/** The word that asks for nothing, for every key: what leaving the flag out means. */
export const NO_KEY = "none";

const refusal = (code: Diagnostic["code"], message: string): Diagnostic => ({
  severity: "error",
  code,
  message,
});

/** Our templates a project with a web app is created from, for a refusal to name. */
const withWebApp = (): readonly string[] =>
  templateIds.filter(
    (id) => templates[id].status === "available" && templates[id].config.web !== undefined,
  );

/**
 * What stops `--data` in this project, in the words of a command line, or
 * nothing. `template`, here and below, is what a sentence calls the template,
 * the word "template" included (`calledAs`).
 *
 * The registry is asked which libraries there are and which of them is
 * written, and answers in its own words. `none` is not one of its ids, since
 * a config says "no cache" by leaving the key out, so the list it gives is
 * told to be one short.
 */
const dataRefusals = (
  template: string,
  config: ProjectConfig,
  data: string,
): readonly Diagnostic[] => {
  const web = config.web;

  if (web === undefined) {
    return [
      refusal(
        "stack/incompatible",
        `--data is what a web app's pages read and write through, and the ${template} has no web app. Leave --data out, or create from a template that has one: ${withWebApp().join(", ")}.`,
      ),
    ];
  }

  const resolution = resolveData(data);

  if (resolution.kind === "invalid") {
    return resolution.diagnostics.map((diagnostic) =>
      diagnostic.code === "stack/unknown-option"
        ? {
            ...diagnostic,
            message: `${diagnostic.message} --data takes one of those, or ${NO_KEY}, which is what leaving it out means.`,
          }
        : diagnostic,
    );
  }

  // What else the key needs of the config (pages, and a module that lists
  // them), which every template of ours has. One of somebody's own may not,
  // and is told here, before anything is made, what its config lacks.
  return dataProblems({ ...web, data }, LIST_PAGE).map((problem) =>
    refusal(
      "stack/incompatible",
      `--data ${data} does not go with the ${template} as its config stands. ${problem.message}`,
    ),
  );
};

/**
 * What stops `--graphql` in this project, or nothing. The registry's own
 * refusal, word for word: which words there are, which is built, and beside
 * which API. Nothing here names a framework.
 */
const graphRefusals = (
  template: string,
  config: ProjectConfig,
  graphql: string,
): readonly Diagnostic[] => {
  const { api, db, client, auth, app } = config.server;
  const resolution = resolveServer({
    ...(api === undefined ? {} : { api }),
    ...(db === undefined ? {} : { database: db }),
    ...(client === undefined ? {} : { client }),
    ...(auth === undefined ? {} : { auth }),
    graphql,
  });

  if (resolution.kind === "invalid") return resolution.diagnostics;

  // The route is mounted by the app module. Every template of ours has one.
  return app === undefined
    ? [
        refusal(
          "stack/incompatible",
          `--graphql ${graphql} is answered by a route the project's app module mounts, and the config of the ${template} names no such module ("app" under "server"). Leave --graphql out, or give the template's config an "app".`,
        ),
      ]
    : [];
};

/**
 * What stops `--mcp` in this project, or nothing. As for `--graphql`: the
 * registry's own refusal, word for word, and nothing here names a framework.
 */
const toolRefusals = (
  template: string,
  config: ProjectConfig,
  mcp: string,
): readonly Diagnostic[] => {
  const { api, db, client, auth, app } = config.server;
  const resolution = resolveServer({
    ...(api === undefined ? {} : { api }),
    ...(db === undefined ? {} : { database: db }),
    ...(client === undefined ? {} : { client }),
    ...(auth === undefined ? {} : { auth }),
    mcp,
  });

  if (resolution.kind === "invalid") return resolution.diagnostics;

  // The route is mounted by the app module. Every template of ours has one.
  return app === undefined
    ? [
        refusal(
          "stack/incompatible",
          `--mcp ${mcp} is answered by a route the project's app module mounts, and the config of the ${template} names no such module ("app" under "server"). Leave --mcp out, or give the template's config an "app".`,
        ),
      ]
    : [];
};

/**
 * What stops `--ui` in this project where its template leaves the kit shut, or
 * nothing. A template's option like `--api`, and told apart from it here for
 * the reason `--tests` is: a template with no web app has nothing for a kit
 * to draw, and is told of the ones that offer the choice. What an offering
 * template lacks is said with every other option's (`chooseOptions`).
 */
export const uiRefusals = (
  name: string,
  template: Template,
  ui: string | undefined,
): readonly Diagnostic[] => {
  // The kit a template is drawn with, asked for by name, is what leaving the
  // flag out means.
  if (ui === undefined || template.options.ui !== undefined || template.config.web?.ui === ui) {
    return [];
  }

  const having = templateIds.filter(
    (id) => templates[id].status === "available" && templates[id].options.ui !== undefined,
  );

  return [
    refusal(
      "stack/incompatible",
      `--ui is what draws a project's app, and the ${name} ${
        template.config.web === undefined
          ? "has no web app"
          : `is written for ${template.config.web.ui} alone`
      }. Leave --ui out, or create from a template that leaves it open: ${having.join(", ")}.`,
    ),
  ];
};

/**
 * What a template's config holds for an option. No `default`: a new option has to say
 * where the config keeps it.
 */
const heldFor = ({ server, web }: ProjectConfig, option: TemplateOption): string | undefined => {
  switch (option) {
    case "api":
      return server.api;
    // One that does not say asks nobody who they are.
    case "auth":
      return server.auth ?? NO_AUTH;
    case "ui":
      return web?.ui;
    // Files of the template's, which no key of the config says.
    case "tests":
      return undefined;
  }
};

/**
 * Whether a flag names what a template is written for, where the template leaves that
 * option shut. That is what leaving the flag out means, so it is let through.
 */
export const isHeld = (template: Template, option: TemplateOption, asked: string): boolean =>
  template.options[option] === undefined && heldFor(template.config, option) === asked;

/**
 * What is said of an option a template leaves shut: what the project has all the same,
 * where the template's config says it, what to do, and which templates leave it open.
 */
export const shutOption = (name: string, template: Template, option: TemplateOption): string => {
  const held = heldFor(template.config, option);
  const having = templateIds.filter(
    (id) => templates[id].status === "available" && templates[id].options[option] !== undefined,
  );

  return `The ${name} does not leave --${option} open${held === undefined ? "" : held === NO_AUTH ? ": it asks nobody who they are" : `: it is written for ${held} alone`}. Leave --${option} out, or create from a template that leaves it open: ${having.map((id) => `${id} (${(templates[id].options[option] ?? []).join(", ")})`).join("; ")}.`;
};

/**
 * What stops `--tests` in this project, or nothing. A template's option and
 * not a key, since the files are a template's, and here for the two answers
 * the option by itself has not: a template with none of the files is told of
 * the ones that have them, as `--data` is, and a run that is not written for
 * the way callers are identified is refused in the registry's words.
 *
 * `auth` is what the project would be created with. It is held to the
 * registry only for a template of ours: the registry speaks of the files this
 * package ships, and somebody's own template may well sign in.
 */
export const testsRefusals = (
  name: string,
  template: Template,
  tests: string | undefined,
  auth: string | undefined,
  ours: boolean,
): readonly Diagnostic[] => {
  if (tests === undefined || tests === NO_KEY) return [];

  const offered = template.options.tests;

  if (offered === undefined) {
    const having = templateIds.filter(
      (id) => templates[id].status === "available" && templates[id].options.tests !== undefined,
    );

    return [
      refusal(
        "stack/incompatible",
        `--tests is what runs a project's app in a browser, and the ${name} has no such run. Leave --tests out, or create from a template that has one: ${having.join(", ")}.`,
      ),
    ];
  }

  // One the template does not offer is said with every other option's.
  const known = authIds.find((id) => id === (auth ?? NO_KEY));

  if (!ours || !offered.includes(tests) || known === undefined) return [];

  const resolution = resolveTests(tests, known);

  return resolution.kind === "invalid" ? resolution.diagnostics : [];
};

/**
 * A new project's config with the three keys in it, or why the command is
 * refused. `none` and a flag left out are the same: the key is not written,
 * and one a template's own config sets is taken out.
 *
 * Asked before anything is made, so a command refused for how it was typed
 * leaves no directory behind, and a dry run is refused in the same words.
 */
export const configAsked = (
  template: string,
  config: ProjectConfig,
  keys: CreateKeys,
): Outcome<ProjectConfig> => {
  const { data, graphql, mcp } = keys;
  const refusals = [
    ...(data === undefined || data === NO_KEY ? [] : dataRefusals(template, config, data)),
    ...(graphql === undefined || graphql === NO_KEY
      ? []
      : graphRefusals(template, config, graphql)),
    ...(mcp === undefined || mcp === NO_KEY ? [] : toolRefusals(template, config, mcp)),
  ];
  const graphed =
    graphql === undefined
      ? config.server
      : graphql === NO_KEY
        ? withoutGraph(config.server)
        : { ...config.server, graphql };

  return refusals.length > 0
    ? failed(refusals)
    : ok({
        ...config,
        server:
          mcp === undefined
            ? graphed
            : mcp === NO_KEY
              ? withoutTools(graphed)
              : { ...graphed, mcp },
        ...(config.web === undefined || data === undefined
          ? {}
          : { web: data === NO_KEY ? withoutData(config.web) : { ...config.web, data } }),
      });
};

const withoutTools = (server: ProjectConfig["server"]): ProjectConfig["server"] => {
  const { mcp: _mcp, ...rest } = server;

  return rest;
};

const withoutGraph = (server: ProjectConfig["server"]): ProjectConfig["server"] => {
  const { graphql: _graphql, ...rest } = server;

  return rest;
};

const withoutData = (web: NonNullable<ProjectConfig["web"]>): NonNullable<ProjectConfig["web"]> => {
  const { data: _data, ...rest } = web;

  return rest;
};

/**
 * The three keys as a config holds them: what a create puts on record of the
 * config it wrote the template's files with. `none` under `graphql` or `mcp`
 * is a config's way of saying there is none, and is no key.
 */
export const keysOf = (config: ProjectConfig): CreateKeys => ({
  ...(config.web?.data === undefined ? {} : { data: config.web.data }),
  ...(config.server.graphql === undefined || config.server.graphql === NO_KEY
    ? {}
    : { graphql: config.server.graphql }),
  ...(config.server.mcp === undefined || config.server.mcp === NO_KEY
    ? {}
    : { mcp: config.server.mcp }),
});

/**
 * A config with these keys and no others: one it holds that is not among
 * them is taken out. It is how an upgrade has the config a template's files
 * were written with, from the template's own and the record of the create.
 * Nothing is refused here: a word the registry no longer takes lists no
 * package (`needsOf`), and `data` has nowhere to go without a web app.
 */
export const configWith = (config: ProjectConfig, keys: CreateKeys): ProjectConfig => {
  const { data, graphql, mcp } = keys;
  const server = withoutTools(withoutGraph(config.server));

  return {
    ...config,
    server: {
      ...server,
      ...(graphql === undefined ? {} : { graphql }),
      ...(mcp === undefined ? {} : { mcp }),
    },
    ...(config.web === undefined
      ? {}
      : {
          web: data === undefined ? withoutData(config.web) : { ...withoutData(config.web), data },
        }),
  };
};

// ---- The packages the keys need ---------------------------------------------------

const MANIFEST = "package.json";

/** The lists of a manifest that say a package is there to be imported. */
const LISTS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];

type Manifest = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Manifest =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** A manifest's text as the object it is, or nothing for text that is not one. */
const manifestOf = (text: string): Manifest | undefined => {
  try {
    const parsed: unknown = JSON.parse(text);

    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

const namesIn = (manifest: Manifest, list: string): readonly string[] => {
  const packages = manifest[list];

  return isRecord(packages) ? Object.keys(packages) : [];
};

/**
 * The codes a run says a key's package is not listed under: one for each
 * key, the same whether a sync says it of a project or a create of a
 * template with no manifest.
 */
export const PACKAGE_CODES: readonly string[] = [
  "project/data-uninstalled",
  "graphql/package-missing",
];

/** One package a key needs, and the manifest of the project that is to list it. */
type Need = Readonly<{
  name: string;
  range: string;
  /** The key that needs it, as a config says it, for a message. */
  key: string;
  code: "project/data-uninstalled" | "graphql/package-missing";
  /** What it is listed in: npm's manifest, Cargo's, or Gradle's build script. */
  among: string;
  /** The manifest's path from the project's root, or nothing where the template has none there. */
  manifest: string | undefined;
  /**
   * A package it is listed beside, where that is among the development
   * packages: a front end that is bundled keeps what it draws with there.
   */
  beside?: string;
}>;

/**
 * The manifest nearest a module, from its folder up to the project's root:
 * a front end in a folder of its own has one of its own. It is where a
 * later run looks for the package before it says anything (`dataUnlisted`).
 */
const nearestManifest = (
  skeleton: readonly GeneratedFile[],
  module: string,
): string | undefined => {
  const folder = posix.dirname(module.split("\\").join("/"));
  const segments = folder === "." ? [] : folder.split("/");

  return segments
    .map((_, at) => `${segments.slice(0, segments.length - at).join("/")}/${MANIFEST}`)
    .concat([MANIFEST])
    .find((path) => skeleton.some((file) => file.path === path));
};

/**
 * What answers GraphQL, as what a service in each language is built with. A
 * record over the languages, so that a new one has to say.
 */
const GRAPH_NEEDS: Readonly<
  Record<
    ServerLanguage,
    Readonly<{ packages: readonly Readonly<{ name: string; range: string }>[]; manifest: string }>
  >
> = {
  typescript: { packages: [GRAPH_DEPENDENCY], manifest: MANIFEST },
  rust: { packages: GRAPH_CRATES, manifest: CARGO_MANIFEST },
  java: { packages: [GRAPH_LIBRARY], manifest: BUILD_SCRIPT },
};

/**
 * What a `Cargo.toml` says above the crates a create listed in it, as a
 * template says what each of its own is for.
 */
const CRATES_SAID: readonly string[] = [
  "What answers `POST /graphql`, and here because",
  'formation.config.json has `"graphql": "graph"`: take that key out and these',
  "two go with it. apollo-compiler holds a request to the schema and runs it.",
  "apollo-parser reads the request's own words before they are made a query.",
  "Both are kept by Apollo GraphQL. MIT or Apache-2.0",
];

/**
 * What a config's keys need installed, each with where it goes. By the
 * config and not by the flags, so that a template whose own config sets a
 * key is treated as a command that asked for it.
 *
 * The config is the one the template's files are written with: at a create
 * the new project's, and at an upgrade the template's with the keys the
 * create put on record (`configWith`). Never a project's config as it is
 * now, which says what the project has since chosen and not what the
 * template listed.
 */
const needsOf = (skeleton: readonly GeneratedFile[], config: ProjectConfig): readonly Need[] => {
  const { api, db, client, auth, graphql } = config.server;
  // The registry's word on whether a graph is served: `none`, and a word it
  // refuses, serve nothing.
  const server = resolveServer({
    ...(api === undefined ? {} : { api }),
    ...(db === undefined ? {} : { database: db }),
    ...(client === undefined ? {} : { client }),
    ...(auth === undefined ? {} : { auth }),
    ...(graphql === undefined ? {} : { graphql }),
  });
  const library = config.web?.data === undefined ? undefined : resolveData(config.web.data);
  const pages = config.web?.app;
  const graph =
    server.kind === "valid" &&
    server.server.graphql !== undefined &&
    server.server.api !== undefined
      ? GRAPH_NEEDS[apiFrameworks[server.server.api].language]
      : undefined;

  return [
    ...(graph?.packages ?? []).map((need) => ({
      ...need,
      key: '"graphql" under "server"',
      code: "graphql/package-missing" as const,
      among: graph?.manifest ?? MANIFEST,
      manifest: skeleton.some((file) => file.path === graph?.manifest)
        ? graph?.manifest
        : undefined,
    })),
    ...(library?.kind === "valid" && pages !== undefined
      ? DATA_NEEDS[library.library].map((need) => ({
          ...need,
          key: '"data" under "web"',
          code: "project/data-uninstalled" as const,
          among: MANIFEST,
          manifest: nearestManifest(skeleton, pages),
          beside: "react",
        }))
      : []),
  ];
};

/** The lists npm keeps in the order of their names, kept so. */
const sorted = (packages: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> =>
  Object.fromEntries(Object.entries(packages).sort(([left], [right]) => (left < right ? -1 : 1)));

/** A manifest's text with the needs that are its own listed, each once. */
const listing = (text: string, needs: readonly Need[]): string | undefined => {
  const manifest = manifestOf(text);

  if (manifest === undefined) return undefined;

  const added = needs.reduce<Manifest>((so, need) => {
    // Listed already, at whatever range: a template that names the package
    // itself has said which it is built against.
    if (LISTS.some((list) => namesIn(so, list).includes(need.name))) return so;

    const list =
      need.beside !== undefined && namesIn(so, "devDependencies").includes(need.beside)
        ? "devDependencies"
        : "dependencies";
    const held = so[list];

    return { ...so, [list]: sorted({ ...(isRecord(held) ? held : {}), [need.name]: need.range }) };
  }, manifest);

  // The same object where every need was listed already: the file is then
  // left as the template has it, to the character.
  return added === manifest ? text : `${JSON.stringify(added, null, 2)}\n`;
};

const cannotList = ({ among, key, manifest, name, range }: Need): string =>
  among === BUILD_SCRIPT
    ? `${key} is set, and what is generated for it uses the library ${name}. The template has no ${BUILD_SCRIPT}${manifest === undefined ? "" : " with a line of its own for Spring Boot's webmvc starter, under which it goes"}, so it is not listed: the project will not build until the library is there. Add it to what the service is built with (implementation '${name}', at the version Spring Boot's list has), and where the versions are locked write the lock files again: ${WRITE_LOCKS}`
    : among === CARGO_MANIFEST
      ? `${key} is set, and what is generated for it uses the crate ${name}. The template has no ${CARGO_MANIFEST}${manifest === undefined ? "" : " with a [dependencies] table"} to list it in, so it is not listed: the project will not build until the crate is there. Add it with cargo add ${name}@${range}.`
      : `${key} is set, and what is generated for it imports the package ${name}. The template has no ${MANIFEST} to list it in${manifest === undefined ? "" : ` (${manifest} is not a JSON object)`}, so it is not listed: the project will not build until the package is there. Add ${name}@${range} wherever the project keeps its packages.`;

/** A manifest with its own needs listed, by what kind of file it is. Nothing where it has no place for them. */
const listedIn = (file: GeneratedFile, own: readonly Need[]): string | undefined => {
  switch (posix.basename(file.path)) {
    case CARGO_MANIFEST:
      return withCrates(file.content, own, CRATES_SAID);
    case BUILD_SCRIPT:
      return withGraphLibrary(file.content);
    // Every other is a package.json, which a package is listed in by its name.
    default:
      return listing(file.content, own);
  }
};

/**
 * The same files, with the lock file beside a build that asks for the library
 * of GraphQL holding it too. Gradle builds with what the lock file says and
 * nothing else, so a project whose two files differed would not build, and
 * what would make them agree is a resolution over the network. A template of
 * somebody's own with no lock file builds without, and has nothing to add.
 */
const withLocks = (
  files: readonly GeneratedFile[],
): Readonly<{ files: readonly GeneratedFile[]; diagnostics: readonly Diagnostic[] }> => {
  const lock = files.find((file) => file.path === GRADLE_LOCK);
  const build = files.find((file) => file.path === BUILD_SCRIPT);

  if (lock === undefined || build === undefined || !listsGraphLibrary(build.content)) {
    return { files, diagnostics: [] };
  }

  // The lines that are added are of the version Spring Boot's list names. A
  // build that names one of its own is locked to that by its owner, or not yet.
  const content = locksGraphLibrary(lock.content)
    ? lock.content
    : leavesGraphVersionToTheList(build.content)
      ? lockWithGraphLibrary(lock.content)
      : undefined;

  return content === undefined
    ? {
        files,
        diagnostics: [
          {
            severity: "warning",
            code: "graphql/package-missing",
            message: `"graphql" under "server" is set, and ${BUILD_SCRIPT} asks for the library ${GRAPH_LIBRARY.name}, which the template's ${GRADLE_LOCK} does not hold. The two are not the ones formation knows the library's lines for (a build that leaves its version to Spring Boot's list, locked with that list's versions), so nothing was added to the lock file: the project will not build until the lock files are written again: ${WRITE_LOCKS}`,
            source: GRADLE_LOCK,
          },
        ],
      }
    : {
        files: files.map((file) => (file === lock ? { ...file, content } : file)),
        diagnostics: [],
      };
};

/**
 * A template's files with every package the config's keys need listed in the
 * manifest that is to hold it, and what is said of a package no manifest
 * could be given. For a service in Java the lock file too: a build and what it
 * is locked to are one thing in two files.
 *
 * `create`, `check-template` and `upgrade` all read a template through this,
 * so the manifest a project is created with is the one a later upgrade
 * expects to find, and the one the check read.
 */
export const withPackages = (
  skeleton: readonly GeneratedFile[],
  config: ProjectConfig,
): Readonly<{ files: readonly GeneratedFile[]; diagnostics: readonly Diagnostic[] }> => {
  const needs = needsOf(skeleton, config);
  const files = skeleton.map((file) => {
    const own = needs.filter((need) => need.manifest === file.path);
    const content = own.length === 0 ? undefined : listedIn(file, own);

    return content === undefined ? { file, unlisted: own } : { file: { ...file, content } };
  });
  const unlisted = [
    ...needs.filter((need) => need.manifest === undefined),
    ...files.flatMap((entry) => entry.unlisted ?? []),
  ];

  const plain = files.map((entry) => entry.file);
  // Only where the key is set: a template may ask for the library for a use of its own.
  const locked = needs.some((need) => need.among === BUILD_SCRIPT)
    ? withLocks(plain)
    : { files: plain, diagnostics: [] };

  return {
    files: locked.files,
    diagnostics: [
      ...unlisted.map((need) => ({
        severity: "warning" as const,
        code: need.code,
        message: cannotList(need),
      })),
      ...locked.diagnostics,
    ],
  };
};

/**
 * The flags that make a create write a template's files as they were written
 * for a project, for a command somebody is told to run: `upgrade` says how to
 * make a project's first files again, and a `package.json` made with one
 * flag more or less is not the one that was written here.
 *
 * `recorded` is what the create put on record, and nothing is read from the
 * project's config: a key set there since was no flag of the create, and the
 * command said to type it for a version that may never have had it. With no
 * record there is no flag. That is a project of 0.7.0 or earlier, whose
 * `create` refuses all three as unknown options.
 *
 * `template` is the template's own config. A key it sets that the record
 * does not hold was taken out at the create with `none`, and has to be
 * again: left out of the command, the template's key is written, and its
 * package with it.
 */
export const keyFlags = (
  recorded: CreateKeys | undefined,
  template: ProjectConfig,
): readonly (readonly [string, string])[] => {
  if (recorded === undefined) return [];

  const own = keysOf(template);
  const data = recorded.data ?? (own.data === undefined ? undefined : NO_KEY);
  const graphql = recorded.graphql ?? (own.graphql === undefined ? undefined : NO_KEY);
  const mcp = recorded.mcp ?? (own.mcp === undefined ? undefined : NO_KEY);

  return [
    ...(data === undefined ? [] : [["data", data] as const]),
    ...(graphql === undefined ? [] : [["graphql", graphql] as const]),
    ...(mcp === undefined ? [] : [["mcp", mcp] as const]),
  ];
};
