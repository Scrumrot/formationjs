import type { Diagnostic } from "@formationjs/core";
import type { ProjectConfig } from "@formationjs/project";
import { CONFIG_SCHEMA_AT, NO_AUTH } from "@formationjs/project";
import type { ApiFrameworkId, StateLibraryId, UiLibraryId } from "@formationjs/registry";
import {
  apiFrameworkIds,
  apiFrameworks,
  authIds,
  auths,
  stateLibraries,
  stateLibraryIds,
  uiLibraries,
  uiSelection,
} from "@formationjs/registry";

import type { ImportEnding } from "./relative-imports.js";

/**
 * What `formation adopt` decides, from what it found: the config an app that
 * was there before formation is given, or why it cannot be given one.
 *
 * Nothing here reads a file or writes one (`adopt.ts` does both). The choices
 * are the whole of the command: `create` starts from a template somebody has
 * run, and this starts from whatever is there.
 *
 * Two rules decide the close calls. What is found is used and said, and a flag
 * overrules it. And what cannot be told is asked for and not guessed: two
 * frameworks side by side, and above all who may call the routes.
 */

/** A choice a flag makes, or `none` to turn down what was found. */
export type AdoptChoices = Readonly<{
  api?: string;
  db?: string;
  auth?: string;
  ui?: string;
  state?: string;
  out?: string;
}>;

const NONE = "none";

export type PackageManager = "npm" | "pnpm" | "yarn" | "bun";

/** A Node package, as much of it as a decision needs. */
export type FoundPackage = Readonly<{
  kind: "package";
  /** Every package it lists, with the version installed or, with none installed, the range asked for. */
  packages: Readonly<Record<string, string>>;
  /** `src` where the project keeps its sources there, and nothing where it does not. */
  sources: string;
  /** Whether shadcn/ui was set up here (`components.json`). It is no package, so no list names it. */
  shadcn: boolean;
  /** Whether anything here is TypeScript: a tsconfig, or the compiler among its packages. */
  typescript: boolean;
  /** How its relative imports have to end, by its tsconfig. */
  imports: ImportEnding | undefined;
  manager: PackageManager;
}>;

export type FoundCrate = Readonly<{
  kind: "crate";
  /** Every crate it lists. One a workspace states the version of has none here. */
  crates: Readonly<Record<string, Readonly<{ version?: string; features?: readonly string[] }>>>;
  edition: string | undefined;
}>;

export type Found = FoundPackage | FoundCrate;

export type Adoption =
  | Readonly<{
      kind: "planned";
      config: ProjectConfig;
      /** What to type next, in order. */
      next: readonly string[];
      said: readonly Diagnostic[];
    }>
  | Readonly<{ kind: "refused"; diagnostics: readonly Diagnostic[] }>;

const refusal = (message: string): Diagnostic => ({
  severity: "error",
  code: "project/adopt-refused",
  message,
});

const told = (message: string): Diagnostic => ({
  severity: "info",
  code: "project/adopted",
  message,
});

// ---- What generated code is written against -----------------------------------

type Need = Readonly<{ name: string; range: string; dev?: true }>;

/**
 * The versions below are the ones the templates and the examples hold, which
 * are the ones generated code is compiled and run against, and a test keeps
 * them the same. So they are also ones `pnpm check:advisories` has looked up.
 */
export const VALIDATOR: Need = { name: "zod", range: "^4.6.7" };

/** Exhaustive, as `AUTH_SAID` is: a framework added to the registry has to say what it needs. */
export const API_NEEDS: Readonly<Record<ApiFrameworkId, readonly Need[]>> = {
  hono: [{ name: "hono", range: "^4.13.26" }],
  express: [
    { name: "express", range: "^5.3.0" },
    { name: "@types/express", range: "^5.0.6", dev: true },
  ],
  fastify: [{ name: "fastify", range: "^5.12.8" }],
  // A crate and no package: see `CRATES`.
  axum: [],
  // Nor a package of npm's: `adopt` refuses it before this is asked.
  spring: [],
};

/** One with nothing here is one no adapter writes for yet. */
export const STATE_NEEDS: Readonly<Record<StateLibraryId, readonly Need[]>> = {
  zustand: [{ name: "zustand", range: "^5.1.0" }],
  formstand: [
    { name: "formstand", range: "^0.26.6" },
    { name: "zustand", range: "^5.1.0" },
  ],
  "react-hook-form": [
    { name: "react-hook-form", range: "^7.55.0" },
    { name: "@hookform/resolvers", range: "^5.0.0" },
  ],
  "tanstack-form": [{ name: "@tanstack/react-form", range: "^1.33.6" }],
  formik: [],
  "final-form": [],
};

const MUI = "@mui/material";

/** MUI by the major its output is for, since that is what decides its range. */
export const MUI_RANGES: Readonly<Record<string, string>> = { "7": "^7.3.11", "9": "^9.6.0" };

const STYLES: readonly Need[] = [
  { name: "@emotion/react", range: "^11.14.0" },
  { name: "@emotion/styled", range: "^11.14.1" },
];

type CrateNeed = Readonly<{
  name: string;
  version: string;
  features?: readonly string[];
  /** Asked for without its default features, which bring in what nothing here uses. */
  bare?: true;
}>;

/**
 * What the generated Rust uses, with the features it uses of each. Every one
 * and not only those today's schemas reach: `regress` is for a pattern and
 * `url` for a URL, and a schema that gains one would otherwise stop the crate
 * compiling at the next sync, for a reason said in no run.
 */
export const CRATES: readonly CrateNeed[] = [
  { name: "axum", version: "0.8.9" },
  { name: "regress", version: "0.12.0", features: ["utf16"] },
  { name: "serde", version: "1.0.229", features: ["derive"] },
  { name: "serde_json", version: "1.0.157", features: ["float_roundtrip", "preserve_order"] },
  { name: "time", version: "0.3.55", features: ["formatting", "parsing", "macros"] },
  { name: "url", version: "2.5.9" },
  { name: "uuid", version: "1.29.3", features: ["v4"] },
];

export const SQLX: CrateNeed = {
  name: "sqlx",
  version: "0.9.1",
  features: ["json", "postgres", "runtime-tokio", "tls-rustls-aws-lc-rs"],
  bare: true,
};

/**
 * The oldest edition generated Rust compiles in. The templates are in 2024.
 * Every schema of `examples/golden-rust` was compiled in 2021 as well, and in
 * 2018 none did: `TryFrom` is not in that one's prelude.
 */
const EDITION = 2021;

type Version = Readonly<{ major: number; minor: number | undefined }>;

/**
 * The version a range begins at: `^4.6.7`, `~4.6`, `4.x` and `>=4` are all a 4.
 * Nothing for one that names no version (`latest`, `workspace:*`, `catalog:`),
 * which is then taken to be fine: it is the project's, and it says nothing.
 */
const versionOf = (range: string): Version | undefined => {
  // `npm:@mui/material@^7.3.11` is a package under another name, at that range.
  const [, major, minor] = /^(?:npm:.+@)?\s*[~^>=v\s]*(\d+)(?:\.(\d+))?/.exec(range.trim()) ?? [];

  return major === undefined
    ? undefined
    : { major: Number(major), minor: minor === undefined ? undefined : Number(minor) };
};

/** Whether code written against one version can be expected to fit another: what `^` means. */
const fits = (needed: string, present: string | undefined): boolean => {
  const [wanted, here] = [versionOf(needed), versionOf(present ?? "")];

  return (
    wanted === undefined ||
    here === undefined ||
    (wanted.major === here.major &&
      (wanted.major > 0 || here.minor === undefined || wanted.minor === here.minor))
  );
};

const listed = (words: readonly string[], joiner: "and" | "or" = "and"): string =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} ${joiner} ${words.at(-1) ?? ""}`;

/** Versions that are here and are not the ones generated code is written against. */
const misfits = (
  needs: readonly Readonly<{ name: string; range: string; here: string | undefined }>[],
): readonly Diagnostic[] =>
  needs
    .filter((need) => need.here !== undefined && !fits(need.range, need.here))
    .map((need) =>
      refusal(
        `This project has ${need.name} ${need.here ?? ""}, and what formation writes is written and tested against ${need.range}. Nothing was written. Move to that version first, or turn down what uses it with a flag (--api, --db, --ui or --state none).`,
      ),
    );

// ---- Who may call -------------------------------------------------------------

/**
 * Asked for and never assumed. `create` can begin with open routes, because
 * nobody's records are behind them yet. Here there is an app that may be
 * deployed tomorrow with a database full of them, and a command that answered
 * "everybody" for somebody who did not know there was a question would have
 * put every one of those records on the network.
 */
const authProblem = (auth: string | undefined): readonly Diagnostic[] =>
  auth !== undefined
    ? []
    : [
        refusal(
          `Say who may call the routes formation writes: --auth ${listed(authIds, "or")}. It is not assumed, because this app may already be running with records behind it. With ${listed(
            authIds.filter((id) => id !== NO_AUTH).map((id) => `"${id}"`),
            "or",
          )} every operation states who it is open to, and your app hands in the function that finds out who is calling. The two differ in the proof they tell a caller to bring, so an app with a sign-in of its own takes "oidc" and hands in its own check. "${NO_AUTH}" asks nobody: it is right where middleware of your own already turns strangers away before these routes are reached.`,
        ),
      ];

const authSaid = (auth: string): string =>
  auth === NO_AUTH
    ? `No generated route asks who is calling ("auth": "${NO_AUTH}"): whoever reaches one can read and change every record, unless something of yours runs before it. Mount them behind what already checks.`
    : `Every generated route asks who is calling. How that is found out is yours to hand in (\`identify\`): until it is, every caller is nobody and is answered 401, with the scheme ${
        authIds
          .filter((id) => id === auth)
          .map((id) => auths[id].challenge)
          .join("") || auth
      }.`;

// ---- A Node package -----------------------------------------------------------

/** Packages that answer a query the way generated repositories ask one. */
const POSTGRES_CLIENTS = ["pg", "@electric-sql/pglite", "@neondatabase/serverless"] as const;

/** What one axis came to: a choice, nothing, or a question only the caller can answer. */
type Chosen<Id extends string> =
  | Readonly<{ kind: "chosen"; id: Id }>
  | Readonly<{ kind: "nothing" }>
  | Readonly<{ kind: "question"; problem: Diagnostic }>;

const choose = <Id extends string>(
  flag: string,
  asked: string | undefined,
  found: readonly Id[],
): Chosen<Id | string> => {
  const [only, ...others] = found;

  if (asked !== undefined)
    return asked === NONE ? { kind: "nothing" } : { kind: "chosen", id: asked };
  if (only === undefined) return { kind: "nothing" };

  return others.length === 0
    ? { kind: "chosen", id: only }
    : {
        kind: "question",
        problem: refusal(
          `This project has ${listed(found)}. Say which one to write for: ${flag} ${listed(found, "or")}.`,
        ),
      };
};

const idOf = (chosen: Chosen<string>): string | undefined =>
  chosen.kind === "chosen" ? chosen.id : undefined;

const isApi = (id: string | undefined): id is ApiFrameworkId =>
  id !== undefined && Object.hasOwn(API_NEEDS, id);

const isState = (id: string | undefined): id is StateLibraryId =>
  id !== undefined && Object.hasOwn(STATE_NEEDS, id);

/**
 * Form libraries found, or Zustand where there is none. A project may keep its
 * whole state in Zustand and its forms in React Hook Form, and then the second
 * is what its forms are written with.
 */
const statesIn = (packages: FoundPackage["packages"]): readonly StateLibraryId[] => {
  const here = stateLibraryIds.filter(
    (id) =>
      stateLibraries[id].status === "available" &&
      Object.hasOwn(packages, stateLibraries[id].package),
  );
  const forForms = here.filter((id) => id !== "zustand");

  return forForms.length > 0 ? forForms : here;
};

/** The MUI major that is here, where it is one output is written for. */
const muiHere = (packages: FoundPackage["packages"]): number | undefined => {
  const major = versionOf(packages[MUI] ?? "")?.major;

  return uiLibraries.mui.majors?.supported.find((supported) => supported === major);
};

const uisIn = (found: FoundPackage): readonly UiLibraryId[] => [
  ...(muiHere(found.packages) === undefined ? [] : (["mui"] as const)),
  ...(found.shadcn ? (["shadcn"] as const) : []),
];

/** MUI with its major written down, so that the config does not come to mean another one. */
const pinned = (ui: string, packages: FoundPackage["packages"]): string =>
  ui === "mui" ? `mui@${muiHere(packages) ?? uiLibraries.mui.majors?.current ?? ""}` : ui;

const uiNeeds = (ui: string): readonly Need[] => {
  const { id, major } = uiSelection(ui);
  const range = MUI_RANGES[major ?? ""];

  return id === "mui" && range !== undefined ? [{ name: MUI, range }, ...STYLES] : [];
};

const ADD: Readonly<Record<PackageManager, Readonly<{ add: string; dev: string; run: string }>>> = {
  npm: { add: "npm install", dev: "npm install --save-dev", run: "npx formation" },
  pnpm: { add: "pnpm add", dev: "pnpm add --save-dev", run: "pnpm exec formation" },
  yarn: { add: "yarn add", dev: "yarn add --dev", run: "yarn formation" },
  bun: { add: "bun add", dev: "bun add --dev", run: "bunx formation" },
};

const installing = (command: string, needs: readonly Need[]): readonly string[] =>
  needs.length === 0
    ? []
    : [`${command} ${needs.map((need) => `${need.name}@${need.range}`).join(" ")}`];

/** The line that puts every generated route in an app of the project's own, for each framework. */
const MOUNTED: Readonly<Record<ApiFrameworkId, (routes: string) => string>> = {
  hono: (routes) => `app.route("/api", ${routes})`,
  express: (routes) => `app.use("/api", ${routes})`,
  fastify: (routes) => `app.register(${routes}, { prefix: "/api" })`,
  axum: (routes) => `.nest("/api", ${routes})`,
  // Never said: `adopt` refuses it, and Spring finds a controller by itself.
  spring: () => "",
};

const under = (folder: string, path: string): string =>
  folder === "" ? path : `${folder}/${path}`;

/** A folder as the config keeps it: forward slashes, and no `./` or slash around it. */
const tidy = (path: string): string =>
  path.split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "");

/** The folder everything is written in, when no flag says: formation's name on what is formation's. */
export const outFor = (found: Found, out: string | undefined): string =>
  out !== undefined
    ? tidy(out)
    : under(found.kind === "crate" ? "src" : found.sources, "formation");

const planPackage = (found: FoundPackage, choices: AdoptChoices, cli: string): Adoption => {
  const { packages } = found;
  const has = (name: string): boolean => Object.hasOwn(packages, name);
  const api = choose(
    "--api",
    choices.api,
    apiFrameworkIds.filter(
      (id) =>
        apiFrameworks[id].language === "typescript" &&
        apiFrameworks[id].status === "available" &&
        has(apiFrameworks[id].package),
    ),
  );
  const ui = choose("--ui", choices.ui, has("react") ? uisIn(found) : []);
  const state =
    ui.kind === "nothing" && choices.state === undefined
      ? ({ kind: "nothing" } as const)
      : choose("--state", choices.state, statesIn(packages));
  const questions = [api, ui, state].flatMap((chosen) =>
    chosen.kind === "question" ? [chosen.problem] : [],
  );
  const apiId = idOf(api);
  const uiId = idOf(ui);
  const stateId = idOf(state);
  const client = POSTGRES_CLIENTS.find(has);
  const db =
    choices.db === NONE
      ? undefined
      : (choices.db ?? (client === undefined ? undefined : "postgres"));
  // Pages with no routes of their own call somebody else's, and a database
  // beside them is for something formation was not asked about.
  const stored = apiId === undefined && uiId !== undefined ? undefined : db;

  if (questions.length > 0) return { kind: "refused", diagnostics: questions };

  // A database that was asked for by name and is not going to be used. One
  // only found among the project's packages is left out without a word,
  // being for something formation was not asked about; one typed as a flag
  // was asked about, and a run that ended well said nothing of it at all.
  if (choices.db !== undefined && choices.db !== NONE && stored === undefined) {
    return {
      kind: "refused",
      diagnostics: [
        refusal(
          `--db ${choices.db} is where routes formation writes keep their records, and none are asked for: with --ui and no --api, the pages call an API that is somebody else's. Add --api to have routes written here, or leave --db out.`,
        ),
      ],
    };
  }

  if (apiFrameworkIds.some((id) => id === apiId && apiFrameworks[id].language === "rust")) {
    return {
      kind: "refused",
      diagnostics: [
        refusal(
          `"${apiId ?? ""}" is written in Rust, and there is no Cargo.toml with a package in this directory. Run this in the crate's own directory.`,
        ),
      ],
    };
  }

  if (apiId === undefined && uiId === undefined && stored === undefined) {
    return {
      kind: "refused",
      diagnostics: [
        refusal(
          `Nothing here that formation writes for: no ${listed(
            // Java is written into a project formation created, and into no other.
            apiFrameworkIds
              .filter((id) => apiFrameworks[id].language !== "java")
              .map((id) => apiFrameworks[id].label),
            "or",
          )} for routes, no Postgres client, and no React with MUI or shadcn/ui for pages. In a workspace, run this in the package that has them. To begin with one that is not installed yet, name it: --api hono, --db postgres or --ui mui.`,
        ),
      ],
    };
  }

  if (stateId !== undefined && uiId === undefined) {
    return {
      kind: "refused",
      diagnostics: [
        refusal(
          `--state says what holds a form's values, and nothing here draws one. Say what does: --ui mui or --ui shadcn.`,
        ),
      ],
    };
  }

  const drawn = uiId === undefined ? undefined : pinned(uiId, packages);
  const needs: readonly Need[] = [
    VALIDATOR,
    ...(isApi(apiId) ? API_NEEDS[apiId] : []),
    ...(drawn === undefined ? [] : uiNeeds(drawn)),
    ...(isState(stateId) ? STATE_NEEDS[stateId] : []),
  ].filter((need) => need.dev === undefined || found.typescript);
  const problems = [
    ...misfits(needs.map((need) => ({ ...need, here: packages[need.name] }))),
    ...(apiId === undefined ? [] : authProblem(choices.auth)),
  ];

  if (problems.length > 0) return { kind: "refused", diagnostics: problems };

  const out = outFor(found, choices.out);
  const auth = choices.auth ?? NO_AUTH;
  const missing = needs.filter((need) => !has(need.name));
  const tools = ADD[found.manager];
  const config: ProjectConfig = {
    $schema: CONFIG_SCHEMA_AT,
    server: {
      ...(apiId === undefined ? {} : { api: apiId }),
      ...(stored === undefined ? {} : { db: stored }),
      ...(drawn === undefined ? {} : { client: "fetch" }),
      ...(apiId === undefined ? {} : { auth }),
      out,
      ...(apiId === undefined ? {} : { app: `${out}/app.ts`, openapi: "/openapi.json" }),
      ...(stored === undefined ? {} : { migrations: `${out}/migrations` }),
      ...(found.imports === undefined ? {} : { imports: found.imports }),
    },
    ...(drawn === undefined
      ? {}
      : {
          web: {
            ...(stateId === undefined ? {} : { state: stateId }),
            ui: drawn,
            list: "page",
            app: `${out}/pages.tsx`,
          },
        }),
    resources: [],
  };
  const repositories = stored === undefined ? "memoryRepositories()" : "postgresRepositories(pool)";
  const entry = apiId === "fastify" ? "appRoutes" : "createApp";

  return {
    kind: "planned",
    config,
    next: [
      ...installing(
        tools.add,
        missing.filter((need) => need.dev === undefined),
      ),
      ...installing(tools.dev, [
        ...missing.filter((need) => need.dev !== undefined),
        ...(has("@formationjs/cli") ? [] : [{ name: "@formationjs/cli", range: cli }]),
      ]),
      apiId === undefined && drawn !== undefined
        ? `${tools.run} add <the API's OpenAPI document> --all`
        : `${tools.run} add <schema>`,
    ],
    said: [
      ...(isApi(apiId)
        ? [
            told(
              `Once there is a resource, one line in your own app mounts it and every one after it: ${MOUNTED[
                apiId
              ](
                `${entry}(${repositories}${auth === NO_AUTH ? "" : ", undefined, identify"})`,
              )}, with ${listed([entry, repositories.replace(/\(.*/, "")])} from ${out}/app.ts.${
                stored === undefined
                  ? ' Records are held in memory and gone at a restart. Where they belong in Postgres, put "db": "postgres" under "server" in the config.'
                  : ` "pool" is ${client === undefined ? "a node-postgres Pool (pg)" : `your ${client} client`}, or anything with the same \`query\`.`
              }${
                apiId === "express"
                  ? " Put it above any express.json() of the whole app: below one, a body that is not JSON is answered by that parser, in its words, and the attempt is not put on record."
                  : ""
              }`,
            ),
            told(authSaid(auth)),
          ]
        : []),
      ...(stored === undefined
        ? []
        : [
            told(
              `formation writes SQL and runs none of it: each change to a table is the next file in ${out}/migrations, for whatever runs this project's migrations to run in order.`,
            ),
          ]),
      ...(drawn === undefined
        ? []
        : [
            told(
              `${out}/pages.tsx lists every resource's page (\`pages\`) for your own app to draw, each handed where the API is and who is looking.${
                stateId === undefined
                  ? ` No form library was found, so no forms are written: --state ${listed(
                      stateLibraryIds.filter((id) => stateLibraries[id].status === "available"),
                      "or",
                    )} says which to use.`
                  : ""
              }${
                has("next")
                  ? ' They keep state, so in Next.js import them from a file that begins with "use client".'
                  : ""
              }`,
            ),
          ]),
      ...(drawn === undefined && has("react") && choices.ui === undefined
        ? [
            told(
              `React is here, and no pages are written: ${
                has(MUI)
                  ? `they can be for MUI ${listed((uiLibraries.mui.majors?.supported ?? []).map(String), "or")}, and this is ${packages[MUI] ?? ""}`
                  : "neither MUI nor shadcn/ui was found"
              }. --ui says what to draw them with.`,
            ),
          ]
        : []),
      ...(found.typescript
        ? []
        : [
            {
              ...told(
                "No TypeScript was found here, and every file formation writes is TypeScript. What builds or runs this project has to take it.",
              ),
              severity: "warning" as const,
            },
          ]),
    ],
  };
};

// ---- A crate ------------------------------------------------------------------

const cargoAdd = (need: CrateNeed): string =>
  [
    `cargo add ${need.name}@${need.version}`,
    ...(need.bare === undefined ? [] : ["--no-default-features"]),
    ...(need.features === undefined ? [] : [`--features ${need.features.join(",")}`]),
  ].join(" ");

const planCrate = (found: FoundCrate, choices: AdoptChoices, cli: string): Adoption => {
  const { crates } = found;
  const has = (name: string): boolean => Object.hasOwn(crates, name);
  const api = choices.api ?? (has("axum") ? "axum" : undefined);
  const db =
    choices.db === NONE ? undefined : (choices.db ?? (has("sqlx") ? "postgres" : undefined));
  const needs = [...CRATES, ...(db === undefined ? [] : [SQLX])];
  const problems = [
    ...(api === "axum"
      ? authProblem(choices.auth)
      : [
          refusal(
            api === undefined
              ? "This crate does not list axum, which is what formation writes Rust routes for. To begin with it, pass --api axum."
              : `This is a Rust crate, and the routes formation writes in Rust are axum's: "${api}" cannot be written here.`,
          ),
        ]),
    ...([choices.ui, choices.state].every((choice) => choice === undefined || choice === NONE)
      ? []
      : [
          refusal(
            `--ui and --state are about pages, which are TypeScript and go in a front end's own package. Run this there as well, or add a "web" section with an "out" to the config afterwards.`,
          ),
        ]),
    ...misfits(
      needs.map((need) => ({
        name: need.name,
        range: need.version,
        here: crates[need.name]?.version,
      })),
    ),
    ...(found.edition !== undefined && Number(found.edition) < EDITION
      ? [
          refusal(
            `This crate is in the ${found.edition} edition, and what formation writes compiles in ${EDITION} and later. Nothing was written. Move it first: cargo fix --edition, then edition = "${EDITION}" in Cargo.toml.`,
          ),
        ]
      : []),
  ];

  if (problems.length > 0) return { kind: "refused", diagnostics: problems };

  const out = outFor(found, choices.out);
  const auth = choices.auth ?? NO_AUTH;
  // A module beside the folder and not in it: the folder's `mod.rs` is
  // generated too, and declares the resources and nothing else.
  const app = `${out}_app`;
  const asModule = (path: string): string => path.split("/").slice(1).join("::");
  // Where the two are declared, and as what: a module is declared by its own
  // name in the module it is in, and `pub mod api::formation;` is no Rust.
  // Under `src` that is the crate's root; further down, the module above.
  const above = out.split("/").slice(1, -1);
  const declared = (path: string): string => `pub mod ${path.split("/").at(-1) ?? ""};`;
  const declaring =
    above.length === 0
      ? `Declare the two modules beside your own in src/lib.rs: ${declared(out)} and ${declared(app)}. In a program with no library, declare them in src/main.rs with #[allow(dead_code)] above each, since you will not call all of it.`
      : `Declare the two modules in the module they are in, ${above.join("::")} (src/${above.join("/")}.rs or src/${above.join("/")}/mod.rs): ${declared(out)} and ${declared(app)}. In a program with no library, put #[allow(dead_code)] above each, since you will not call all of it.`;
  const short = needs.filter((need) => {
    const here = crates[need.name];

    // One whose features are stated elsewhere, in the workspace, is taken at
    // its word: the compiler says what is short, by name.
    return (
      here === undefined ||
      (here.features !== undefined &&
        !(need.features ?? []).every((feature) =>
          // How a connection is encrypted is a choice, and one that is made.
          feature.startsWith("tls-")
            ? here.features?.some((one) => one.startsWith("tls-")) === true
            : here.features?.includes(feature) === true,
        ))
    );
  });
  const factory = `${asModule(app)}::${db === undefined ? "memory_app" : "postgres_app"}`;
  const pool = db === undefined ? [] : ["pool"];
  const routes =
    auth === NO_AUTH
      ? `${factory}(${pool.join(", ")})`
      : `${factory}_with(${[...pool, `${asModule(app)}::ToOutput`, "identify"].join(", ")})`;

  return {
    kind: "planned",
    config: {
      server: {
        api: "axum",
        ...(db === undefined ? {} : { db }),
        auth,
        out,
        app: `${app}.rs`,
        ...(db === undefined ? {} : { migrations: `${out}/migrations` }),
        openapi: "/openapi.json",
        ...(has("tracing") ? { logs: "tracing" } : {}),
      },
      resources: [],
    },
    next: [...short.map(cargoAdd), `npx @formationjs/cli@${cli} add <schema>`],
    said: [
      told(
        `${declaring} Then, once there is a resource, one line mounts it and every one after it, on a router that already has its state: ${MOUNTED.axum(routes)}.${db === undefined ? ' Records are held in memory and gone at a restart. Where they belong in Postgres, put "db": "postgres" under "server" in the config.' : ""}`,
      ),
      told(authSaid(auth)),
      ...(db === undefined
        ? []
        : [
            told(
              `formation writes SQL and runs none of it: each change to a table is the next file in ${out}/migrations, for whatever runs this project's migrations to run in order.`,
            ),
          ]),
    ],
  };
};

export const planAdoption = (found: Found, choices: AdoptChoices, cli: string): Adoption => {
  // No `default` arm: a third kind of project has to be planned for.
  switch (found.kind) {
    case "package":
      return planPackage(found, choices, cli);
    case "crate":
      return planCrate(found, choices, cli);
  }
};
