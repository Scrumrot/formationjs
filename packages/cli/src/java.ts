import type { SpringAppInput } from "@formationjs/api-spring";
import {
  APPLICATION,
  MIGRATIONS_FOLDER,
  emitSpringApp,
  emitSpringGraph,
  emitSpringKit,
  emitSpringOpenApi,
  folderClashes,
  folderOf,
  inLiquibase,
  packageIn,
  packageProblem,
  testFolderOf,
} from "@formationjs/api-spring";
import type { Diagnostic, GeneratedFile, Outcome } from "@formationjs/core";
import { failed, hasErrors, ok } from "@formationjs/core";
import type { ProjectConfig } from "@formationjs/project";
import type { ServedGraphId } from "@formationjs/registry";
import type { Resource } from "@formationjs/resource";
import type { Guard, MigrationOutput } from "@formationjs/server-kit";

export { READY_PATH } from "@formationjs/api-spring";

import { withHeader } from "./header.js";

/**
 * A Java project, where it is not like the others.
 *
 * In TypeScript and in Rust a project's config says where each thing goes,
 * and each place can be anywhere. A Java project has a layout already:
 * Gradle compiles `src/main/java` and nothing else, a class is in the folder
 * its package names, and Liquibase is told where the migrations are by the
 * build's own files. So the paths of its config are held to that layout and
 * chosen by one thing, the package, and "out" is where it is said. There is
 * no key for the package by itself: it would be a second place to say what
 * "out" says, and the two could differ.
 *
 * What follows is held apart from `project.ts` for the size of that file, and
 * is asked of it at the places where a language matters.
 */

const invalidConfig = (message: string, path: readonly string[]): Diagnostic => ({
  severity: "error",
  code: "project/config-invalid",
  message,
  path,
});

/** The template a Java project is created from, for a refusal to send somebody to. */
export const JAVA_TEMPLATE = "spring-service";

const tidy = (path: string): string =>
  path.split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "");

/** The class a project's service is started with, as the config's `app` has to say it. */
const applicationIn = (out: string): string => `${out}/${APPLICATION}.java`;

/**
 * The package a Java project's classes are under, which its config's "out" is the folder
 * of. Read of any config, and nothing where that folder is no package.
 */
export const packageOf = (config: ProjectConfig): string | undefined => {
  const read = packageIn(tidy(config.server.out));

  return read.kind === "read" ? read.basePackage : undefined;
};

/** A Java project's config, with the project under another package. */
export const underPackage = (config: ProjectConfig, basePackage: string): ProjectConfig => ({
  ...config,
  server: {
    ...config.server,
    out: folderOf(basePackage),
    app: applicationIn(folderOf(basePackage)),
  },
});

/**
 * The package a project gets where nobody chose one: its name, as Rust's crate is, with a
 * hyphen as an underscore. A name that is no package (it is a word Java keeps, or one of
 * Java's own) is not made into one that is nearly it.
 */
export const packageFor = (name: string): string => {
  const near = name.replace(/-/g, "_");

  return packageProblem(near) === undefined ? near : "app";
};

/**
 * A `--java-package` that cannot be one, as the command's problem.
 *
 * Not `--package`: that is a flag of `npm exec`, which is what `npm create formation` is, and
 * npm would take `com.example.shop` for the name of a package to download and run.
 */
export const refusedPackage = (name: string): readonly Diagnostic[] => {
  const problem = packageProblem(name);

  return problem === undefined
    ? []
    : [
        {
          severity: "error",
          code: "project/name-invalid",
          message: `--java-package ${problem} Leave --java-package out to have it made from the project's name.`,
        },
      ];
};

/**
 * What stops a name from being a Java project's. It is written into settings.gradle and
 * application.properties, and is the name of the jar: a scope's slash is a path to all
 * three, and Gradle refuses a name with one in it.
 */
export const javaNameProblem = (name: string): string | undefined =>
  !/^[a-z][a-z0-9_-]*$/.test(name)
    ? "it starts with a lower-case letter and holds only lower-case letters, digits, hyphens and underscores"
    : name.length > 100
      ? "it has 100 characters at the most, since the jar is named by it"
      : undefined;

export const refusedJavaName = (name: string | undefined): readonly Diagnostic[] => {
  const problem = name === undefined ? undefined : javaNameProblem(name);

  return problem === undefined
    ? []
    : [
        {
          severity: "error",
          code: "project/name-invalid",
          message: `--name ${JSON.stringify(name)} cannot be this project's name: ${problem}. A Java project's name is written into settings.gradle and application.properties as it is given, and its jar is named by it. Leave --name out to have the name taken from the directory's.`,
        },
      ];
};

/**
 * What is said of a resource's "layout" in a Java project. A layout is for a form, a
 * table and a record's page, and a Java project is a service with none of them. Said and
 * not refused, as a layout nothing uses is in a TypeScript project: the config may be one
 * that another project draws its pages from.
 */
export const javaLayoutUnused = (resource: string, at: readonly string[]): Diagnostic => ({
  severity: "warning",
  code: "project/config-invalid",
  message: `"layout" says how ${resource}'s form, table and page are drawn, and a Java project is a service that draws none. The layout does nothing here. Take it out, or keep it for the project that has the pages.`,
  path: [...at],
});

/**
 * Everything a Java project's config says that a Java project cannot have, each at its key
 * and with what to do instead. Asked before a schema is read, so nothing is written beside a
 * refusal. The registry has refused what is a choice of stack already ("client", "auth",
 * "mcp", any database but Postgres); this is what it does not know.
 */
export const javaProblems = (config: ProjectConfig): readonly Diagnostic[] => {
  const { out, app, migrations, logs, imports } = config.server;
  const read = packageIn(tidy(out));

  return [
    ...(read.kind === "refused"
      ? [
          invalidConfig(
            `"out" under "server" is the folder of a Java project's package. ${read.problem}`,
            ["server", "out"],
          ),
        ]
      : app !== undefined && tidy(app) === applicationIn(tidy(out))
        ? []
        : [
            // Left out as well: Rust and TypeScript can be mounted by hand, and
            // Spring finds what is under the package of the class it is started with.
            invalidConfig(
              `"app" under "server" is the class a Java project's service is started with, which Spring looks for the routes from: it is in the package the resources are under, as ${JSON.stringify(applicationIn(tidy(out)))}. ${app === undefined ? "It is not set." : `${JSON.stringify(app)} is not that.`}`,
              ["server", "app"],
            ),
          ]),
    ...(migrations !== undefined && tidy(migrations) === MIGRATIONS_FOLDER
      ? []
      : [
          invalidConfig(
            `"migrations" under "server" is ${JSON.stringify(MIGRATIONS_FOLDER)} in a Java project, which is where Liquibase is told to look (spring.liquibase.change-log in application.properties). ${migrations === undefined ? "It is not set, and a service with a database has to have its tables made." : `${JSON.stringify(migrations)} is not that.`}`,
            ["server", "migrations"],
          ),
        ]),
    ...(logs === undefined
      ? []
      : [
          invalidConfig(
            `"logs" chooses how a Rust service says why it answered 500. A Java service says it in its log, through SLF4J as Spring does, and how that is written is set in application.properties (logging.*): leave "logs" out.`,
            ["server", "logs"],
          ),
        ]),
    ...(imports === undefined
      ? []
      : [
          invalidConfig(
            `"imports" is what a relative import in a generated TypeScript file ends in, and this project's files are Java: leave "imports" out.`,
            ["server", "imports"],
          ),
        ]),
    ...(config.web === undefined
      ? []
      : [
          invalidConfig(
            `"web" writes a form, a table and pages for each resource, and there is none beside a Java service yet. Leave "web" out. For an app with a service behind it, create the project from the template fullstack or rust-fullstack. For pages over this service, run formation in a project of their own, on its description (openapi.json).`,
            ["web"],
          ),
        ]),
    // The registry has refused every word there is no such way for.
    ...(config.server.auth !== "none" ||
    !config.resources.some(
      ({ access, records, moves }) =>
        access !== undefined || records !== undefined || moves !== undefined,
    )
      ? []
      : [
          invalidConfig(
            `"auth" is "none", which says nobody is asked who they are, and a resource has rules about who may ask it what. Set "auth" to "oidc" or "client-certificate", then run formation sync and formation upgrade, which writes the class that asks. Or leave "auth" out: the service then asks an Identify bean of the project's own, and gives a caller it does not know what is open to "anyone".`,
            ["server", "auth"],
          ),
        ]),
  ];
};

/**
 * One resource of a Java project as it was generated, for the files that are about all of them.
 *
 * It is what the resource's own classes were written from, handed on and not worked out again:
 * `guard` has who may do what ("access") and which records are a caller's ("records"). What is
 * put on record is not here. The resource's own class says it when the service runs, and GraphQL
 * asks the handlers that read it there.
 */
export type JavaResource = Readonly<{ resource: Resource; guard?: Guard }>;

/** Where Spring answers a request that failed before a route was found, unless it is told to elsewhere. */
export const ERROR_PATH = "/error";

/**
 * How a caller proves who they are, for the description, in a project whose config leaves "auth"
 * out. Each rule is asked of the project's own `Identify`, which formation has not seen, and the
 * routes answer a stranger with `WWW-Authenticate: Bearer`. So that is what is described, and not
 * what a token is.
 */
const OWN_SCHEME = { type: "http", scheme: "bearer" } as const;

/** The scheme a 401 names in a project whose own bean says who is calling. */
export const OWN_CHALLENGE = "Bearer";

/** The version the description has until the project says one, which is the one build.gradle begins with. */
const VERSION = "0.0.1";

export type JavaFile = Readonly<{
  file: GeneratedFile;
  what: string;
  key: readonly string[];
  named: boolean;
}>;

/** Whose file it is, said in a Java file and nowhere else. The rest are data, and one of them (the migrations) is read from its first line. */
const headed = (file: GeneratedFile): GeneratedFile =>
  file.path.endsWith(".java") ? withHeader(file) : file;

/**
 * The files of a Java project that are about no one resource: the class it is started with,
 * the kit, the description, the migrations as Liquibase reads them, and what answers GraphQL
 * where the config asks for it. Spring finds that one as it finds the routes, so nothing mounts it.
 *
 * `planned` is the next migration as the planner every language shares worked it out. What it
 * had to say has been said by whoever asked it, so only what is new is said here.
 */
export const javaFiles = (
  config: ProjectConfig,
  basePackage: string,
  mounted: readonly JavaResource[],
  planned: MigrationOutput | undefined,
  /** How a caller proves who they are, for the description, where the config says how that is. */
  securityScheme?: unknown,
  /** What answers GraphQL beside the project's routes, where anything does. */
  graphql?: ServedGraphId,
): Outcome<readonly JavaFile[]> => {
  const resources = mounted.map(({ resource }) => resource);
  // By slug, which is what the emitters look a resource's rules up by. One that
  // is not here is open to anyone.
  const guards: Readonly<Record<string, Guard>> = Object.fromEntries(
    mounted.flatMap(({ resource, guard }) =>
      guard === undefined ? [] : [[resource.slug, guard] as const],
    ),
  );
  const app: SpringAppInput = {
    basePackage,
    resources,
    guards,
    identifies: securityScheme !== undefined,
  };
  const clashes = folderClashes(resources);

  if (clashes.length > 0) return failed(clashes);

  const written = [
    {
      ...emitSpringKit({ basePackage, database: "postgres" }),
      what: "the kit every resource is written against",
      key: ["server", "out"],
    },
    {
      ...emitSpringApp(app),
      what: "the class the service is started with, or its test",
      key: ["server", "app"],
    },
    ...(config.server.openapi === undefined
      ? []
      : [
          {
            ...emitSpringOpenApi({
              ...app,
              guards,
              // Until application.properties says what the service is called,
              // which every project's does (spring.application.name).
              name: basePackage,
              version: VERSION,
              path: config.server.openapi,
              securityScheme: securityScheme ?? OWN_SCHEME,
            }),
            what: "the description of the routes, or what serves it",
            key: ["server", "openapi"],
          },
        ]),
    ...(graphql !== undefined
      ? [
          {
            ...emitSpringGraph({
              basePackage,
              served: mounted.map(({ resource, guard }) => ({
                resource,
                access: guard,
                records: guard?.records,
              })),
              // The same schema with what a gateway asks besides, and what answers that.
              subgraph: graphql === "subgraph",
            }),
            what: "what answers GraphQL, its schema, or a test of them",
            key: ["server", "graphql"],
          },
        ]
      : []),
    ...(planned === undefined
      ? []
      : [
          {
            files: inLiquibase(planned).files,
            diagnostics: inLiquibase(planned).diagnostics.filter(
              (diagnostic) => !planned.diagnostics.includes(diagnostic),
            ),
            what: "the migrations, or what finds them",
            key: ["server", "migrations"],
          },
        ]),
  ];
  const diagnostics = written.flatMap((part) => part.diagnostics);

  return hasErrors(diagnostics)
    ? failed(diagnostics)
    : ok(
        written.flatMap(({ files, what, key }) =>
          files.map((file) => ({
            file: headed(file),
            what,
            key,
            named: file.path === applicationIn(folderOf(basePackage)),
          })),
        ),
        diagnostics,
      );
};

/** One resource's files, with whose they are said in each. */
export const headedJava = (files: readonly GeneratedFile[]): readonly GeneratedFile[] =>
  files.map(headed);

/** The folders of a Java project's package: its classes', and its tests'. */
export const javaFolders = (config: ProjectConfig): readonly string[] => {
  const basePackage = packageOf(config);

  return basePackage === undefined
    ? [config.server.out]
    : [folderOf(basePackage), testFolderOf(basePackage)];
};
