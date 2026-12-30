import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, posix } from "node:path";

import type { GeneratedFile } from "@formationjs/core";
import type { ProjectConfig } from "@formationjs/project";
import type { ApiFrameworkId, StateLibraryId, UiLibraryId } from "@formationjs/registry";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { generateProject } from "../packages/cli/src/project.js";
import type { ResourceRequest } from "../packages/cli/src/resource.js";
import type { Gen } from "./kit.js";
import { casesOf, derive, holds } from "./kit.js";
import { made } from "./made.js";
import type { JsonSchema } from "./schemas.js";
import { anySchema } from "./schemas.js";

/**
 * Drawing: which generated files only draw a screen.
 *
 * A file is marked as one (`draws` on `GeneratedFile`) where it is made, and
 * a run that finds such a file changed says so: how a screen looks is a
 * thing to say in the config, or in a component beside it. Of every other
 * file a run says that it follows from the schema. The mark is the whole of
 * what tells the two apart, and it is believed by whatever reads it. So a
 * mark on a file that asks who is calling, or which records are theirs,
 * would be a run telling somebody that a change to a handler is a matter of
 * layout.
 *
 * What is held is that the mark is where this file says it is and nowhere
 * else, whatever the schema and whatever was chosen, and that no marked file
 * is part of what a server loads. The list below is half of opening a kind
 * of file: the other half is in `pipeline.ts`, and a change to one without
 * the other fails here.
 */

/**
 * Every kind of file that may be marked, for a resource of a name, by its
 * path in the resource's folder. This is the whole list.
 */
const DRAWN = (name: string): readonly string[] => [
  `${name}Form/${name}Form.tsx`,
  `${name}Form/controls.tsx`,
  `${name}Details.tsx`,
  `${name}DetailsPage.tsx`,
  `${name}ListTable.tsx`,
  `${name}ListPage.tsx`,
  `${name}Stream.tsx`,
];

/**
 * And those of them any resource can have by itself. A stream is written for one whose
 * records another's page draws so, which is a project's to say.
 */
const DRAWN_ALONE = (name: string): readonly string[] =>
  DRAWN(name).filter((path) => path !== `${name}Stream.tsx`);

/**
 * What a server loads of a resource: its routes, its handlers, its two
 * repositories, and the index its app module imports all of them through.
 *
 * Not the index of a form's own folder, which is there to hand the form to
 * a browser and exports the component. The resource's index is the one a
 * server imports, and the one that must lead to no component.
 */
const SERVED = [
  "routes.ts",
  "handlers.ts",
  "repository.ts",
  "repository.postgres.ts",
  "index.ts",
] as const;

const APIS: readonly ApiFrameworkId[] = ["hono", "express", "fastify", "axum"];
const STATES: readonly StateLibraryId[] = [
  "zustand",
  "formstand",
  "react-hook-form",
  "tanstack-form",
];
const KITS: readonly UiLibraryId[] = ["mui", "shadcn"];

type Chosen = Readonly<{ api: ApiFrameworkId; state: StateLibraryId; kit: UiLibraryId }>;

/** What a created project starts with. */
const FIRST: Chosen = { api: "hono", state: "zustand", kit: "mui" };

/** Every way the three choices combine. A project is made with one of these, each in its turn. */
const COMBINED: readonly Chosen[] = APIS.flatMap((api) =>
  STATES.flatMap((state) => KITS.map((kit) => ({ api, state, kit }))),
);

/**
 * What every schema is made with: each API with each kit, and each state
 * library. Eleven resources and not the thirty-two of every combination,
 * which took nearly three times as long to say the same. What a state
 * library writes is the form's own folder and nothing outside it
 * (`choices.test.ts`), so it is tried beside one API and one kit.
 */
const CHOICES: readonly Chosen[] = [
  ...APIS.flatMap((api) => KITS.map((kit) => ({ ...FIRST, api, kit }))),
  ...STATES.filter((state) => state !== FIRST.state).map((state) => ({ ...FIRST, state })),
];

// Never made: a Rust resource's web side is given a place, and nothing here writes.
const WEB_OUT = join(tmpdir(), "formation-laws-drawing-web");

/** Everything a resource can be asked for, with these three choices. */
const asking = ({ api, state, kit }: Chosen): Partial<ResourceRequest> => ({
  server: { api, database: "postgres", client: "fetch" },
  openapi: true,
  form: {
    stack: { stateLibrary: state, uiLibrary: kit, ...(kit === "mui" ? { uiMajor: 9 } : {}) },
  },
  listPage: { stack: { uiLibrary: kit, ...(kit === "mui" ? { uiMajor: 9 } : {}) } },
  // Routes in another language have their web side in a folder of its own.
  ...(api === "axum" ? { webOutDir: WEB_OUT } : {}),
});

type Resource = Readonly<{ chosen: Chosen; name: string; files: readonly GeneratedFile[] }>;

/** A schema as every choice makes it, both halves of a Rust one together; none where it cannot be made. */
const everyWay = async (schema: JsonSchema): Promise<readonly Resource[]> =>
  (
    await Promise.all(
      CHOICES.map(async (chosen) => ({ chosen, outcome: await made(schema, asking(chosen)) })),
    )
  ).flatMap(({ chosen, outcome }) =>
    outcome.kind === "ok"
      ? [
          {
            chosen,
            name: outcome.value.name,
            files: [...outcome.value.files, ...(outcome.value.web?.files ?? [])],
          },
        ]
      : [],
  );

const marked = (files: readonly GeneratedFile[]): readonly string[] =>
  files.filter((file) => file.draws === true).map((file) => file.path);

/** The files of the list that are among these, in the list's order. */
const present = (files: readonly GeneratedFile[], listed: readonly string[]): readonly string[] =>
  listed.filter((path) => files.some((file) => file.path === path));

// ---- What a file leads to -----------------------------------------------------

const withoutEnding = (path: string): string => path.replace(/\.(?:js|jsx|ts|tsx)$/, "");

/**
 * For each TypeScript file, the files among these that it imports or
 * exports from. Read by the compiler's own scanner, so an import is one
 * however it is laid out. A name that is none of these files (a package, a
 * module of the project's own) leads nowhere that is asked about here.
 */
const leadsOf = (files: readonly GeneratedFile[]): ReadonlyMap<string, readonly string[]> => {
  const modules = files.filter((file) => /\.tsx?$/.test(file.path));
  const byStem = new Map(modules.map((file) => [withoutEnding(file.path), file.path] as const));

  return new Map(
    modules.map((file) => [
      file.path,
      ts
        .preProcessFile(file.content, true, true)
        .importedFiles.map((imported) => imported.fileName)
        .filter((specifier) => specifier.startsWith("."))
        .flatMap((specifier) => {
          const stem = withoutEnding(
            posix.normalize(posix.join(posix.dirname(file.path), specifier)),
          );
          const found = byStem.get(stem) ?? byStem.get(`${stem}/index`);

          return found === undefined ? [] : [found];
        }),
    ]),
  );
};

/** Every file reached from these by following what each leads to, themselves included. */
const reachedFrom = (
  from: readonly string[],
  leads: ReadonlyMap<string, readonly string[]>,
  seen: ReadonlySet<string> = new Set(),
): ReadonlySet<string> => {
  const fresh = [...new Set(from)].filter((path) => !seen.has(path));

  return fresh.length === 0
    ? seen
    : reachedFrom(
        fresh.flatMap((path) => leads.get(path) ?? []),
        leads,
        new Set([...seen, ...fresh]),
      );
};

/** The marked files that following imports from these roots comes to. */
const drawnReachedFrom = (
  roots: readonly string[],
  files: readonly GeneratedFile[],
): readonly string[] => {
  const reached = reachedFrom(roots, leadsOf(files));

  return marked(files).filter((path) => reached.has(path));
};

// ---- A project ----------------------------------------------------------------

const directory = mkdtempSync(join(tmpdir(), "formation-laws-drawing-"));

// When the file's tests are done, and not when the process ends: a test
// file is run by a worker, which is stopped without being asked to tidy up.
afterAll(() => rmSync(directory, { recursive: true, force: true }));

type Drawn = Readonly<{ chosen: Chosen; thread: JsonSchema; message: JsonSchema }>;

/** Two schemas and a choice of each kind, the choices by turns so that every one comes up. */
const anyDrawn: Gen<Drawn> = (seed, size) => ({
  chosen: COMBINED[derive(seed, 1) % COMBINED.length] ?? FIRST,
  thread: { ...anySchema(derive(seed, 2), size), title: "Thread" },
  message: { ...anySchema(derive(seed, 3), size), title: "Message" },
});

/** Where a project of that API has its resources' modules, and what is written for a browser. */
const placesOf = (api: ApiFrameworkId): Readonly<{ app: string; web: string; pages: string }> =>
  api === "axum"
    ? { app: "src/app.rs", web: "web/src/resources", pages: "web/src/web/pages.tsx" }
    : { app: "src/app.ts", web: "src/resources", pages: "src/web/pages.tsx" };

/** A project with everything asked for that a browser is given: forms, pages, their module, a theme. */
const configOf = ({ api, state, kit }: Chosen): ProjectConfig => ({
  server: {
    api,
    db: "postgres",
    client: "fetch",
    out: "src/resources",
    ...(api === "axum" ? {} : { app: placesOf(api).app, openapi: "/openapi.json" }),
  },
  web: {
    state,
    ui: kit,
    list: "page",
    app: placesOf(api).pages,
    ...(api === "axum" ? { out: placesOf(api).web } : {}),
    // One more file beside the pages, written for each kit in its own way.
    theme: { mode: "dark", primary: "#7a4a12" },
  },
  resources: [{ schema: "schemas/thread.json" }, { schema: "schemas/message.json" }],
});

const ID: JsonSchema = { type: "string", format: "uuid", readOnly: true };

/** A thread, and messages that point at one. */
const TALK: Pick<Drawn, "thread" | "message"> = {
  thread: {
    title: "Thread",
    type: "object",
    required: ["id", "title"],
    properties: { id: ID, title: { type: "string" } },
  },
  message: {
    title: "Message",
    type: "object",
    required: ["id", "threadId", "body", "createdAt"],
    properties: {
      id: ID,
      threadId: { type: "string", format: "uuid", "x-formation-references": "Thread" },
      body: { type: "string" },
      createdAt: { type: "string", format: "date-time", readOnly: true },
    },
  },
};

/** The same config, with a thread's messages drawn as a stream under it. */
const streaming = (config: ProjectConfig): ProjectConfig => ({
  ...config,
  resources: [
    {
      schema: "schemas/thread.json",
      layout: { under: [{ list: "messages", by: "threadId", as: "stream" }] },
    },
    { schema: "schemas/message.json", follow: true },
  ],
});

/** What such a project is generated as, or nothing where a schema cannot be generated from. */
const generated = async (
  drawn: Drawn,
  config: (config: ProjectConfig) => ProjectConfig = (same) => same,
): Promise<readonly GeneratedFile[] | undefined> => {
  const root = mkdtempSync(join(directory, "project-"));

  mkdirSync(join(root, "schemas"));
  writeFileSync(join(root, "schemas/thread.json"), JSON.stringify(drawn.thread));
  writeFileSync(join(root, "schemas/message.json"), JSON.stringify(drawn.message));

  const outcome = await generateProject(config(configOf(drawn.chosen)), root);

  rmSync(root, { recursive: true, force: true });

  return outcome.kind === "ok" ? outcome.value.files : undefined;
};

/** Every path a project's two resources may have a marked file at. */
const drawnIn = (api: ApiFrameworkId): readonly string[] =>
  (
    [
      ["threads", "Thread"],
      ["messages", "Message"],
    ] as const
  ).flatMap(([folder, name]) =>
    DRAWN(name).map((path) => `${placesOf(api).web}/${folder}/${path}`),
  );

describe("what only draws a screen", () => {
  it("is the files of these kinds and no other, each a .tsx, whatever was chosen", async () => {
    await holds(anySchema, async (schema) => {
      const resources = await everyWay(schema);

      // Said of what is marked against what the list allows, both ways: a
      // mark on a file the list does not have, and a file of the list that
      // was written without one.
      expect(
        resources
          .filter(
            ({ name, files }) =>
              [...marked(files)].sort().join() !== [...present(files, DRAWN(name))].sort().join(),
          )
          .map(({ chosen, name, files }) => ({
            chosen,
            marked: marked(files),
            listed: present(files, DRAWN(name)),
          })),
      ).toEqual([]);
      expect(
        resources.flatMap(({ files }) => marked(files)).filter((path) => !path.endsWith(".tsx")),
      ).toEqual([]);
    });
    // Eleven resources for each schema.
  }, 240_000);

  it("is nothing a server loads: not reached from the routes, the handlers, the repositories or the resource's index", async () => {
    await holds(anySchema, async (schema) => {
      const resources = await everyWay(schema);

      expect(
        resources.flatMap(({ chosen, files }) =>
          drawnReachedFrom(present(files, SERVED), files).map((path) => ({ chosen, path })),
        ),
      ).toEqual([]);
      // And the roots are there to be followed from. Beside routes in Rust
      // the one that is TypeScript is the index of the web side.
      expect(
        resources
          .filter(
            ({ chosen, files }) =>
              present(files, chosen.api === "axum" ? ["index.ts"] : SERVED).length !==
              (chosen.api === "axum" ? 1 : SERVED.length),
          )
          .map(({ chosen }) => chosen),
      ).toEqual([]);
    });
  }, 240_000);

  it("is the same in a project: nothing outside a resource's folder is marked, and the app's module leads to none", async () => {
    await holds(anyDrawn, async (drawn) => {
      const files = await generated(drawn);

      if (files === undefined) return;

      const { api } = drawn.chosen;
      const places = placesOf(api);

      // The module of pages, the map beside it, the theme, the app's own
      // module, a migration and its record are all here, and none is marked.
      expect([...marked(files)].sort()).toEqual([...present(files, drawnIn(api))].sort());
      expect(marked(files).filter((path) => !path.endsWith(".tsx"))).toEqual([]);
      expect(
        drawnReachedFrom(
          [
            ...present(files, [places.app]),
            ...files
              .map((file) => file.path)
              .filter((path) => SERVED.some((served) => path.endsWith(`/${served}`)))
              // A form's own folder has an index too, which is a browser's.
              .filter((path) => !/Form\/index\.ts$/.test(path)),
          ],
          files,
        ),
      ).toEqual([]);
      // The module of pages is what imports a page, and is itself no drawing.
      expect(present(files, [places.pages])).toEqual([places.pages]);
      expect(drawnReachedFrom([places.pages], files)).not.toEqual([]);
    });
  }, 240_000);

  it("is what a stream looks like, and not what it does, in every API's project and kit", async () => {
    const found = await Promise.all(
      APIS.flatMap((api) => KITS.map((kit) => ({ ...FIRST, api, kit }))).map(async (chosen) => {
        const files = await generated({ chosen, ...TALK }, streaming);

        return {
          of: marked(files ?? []).filter((path) => path.includes("Stream")),
          written: (files ?? []).map(({ path }) => path).filter((path) => path.includes("Stream")),
          at: `${placesOf(chosen.api).web}/messages`,
        };
      }),
    );

    expect(found).toHaveLength(8);
    found.forEach(({ of, written, at }) => {
      expect(of).toEqual([`${at}/MessageStream.tsx`]);
      expect([...written].sort()).toEqual([`${at}/MessageStream.tsx`, `${at}/useMessageStream.ts`]);
    });
  }, 240_000);

  it("is held against resources that have every kind, and projects of every API", async () => {
    // A law about marks passes as easily over resources that have none. So
    // what the two above were held against is counted.
    const schemas = casesOf(anySchema).map((made) => made.value);
    const resources = (
      await Promise.all(schemas.map((schema) => made(schema, asking(FIRST))))
    ).flatMap((outcome) => (outcome.kind === "ok" ? [outcome.value] : []));
    const projects = (
      await Promise.all(
        casesOf(anyDrawn).map(async ({ value }) => ({ value, files: await generated(value) })),
      )
    ).filter(({ files }) => files !== undefined);

    expect({
      everyKind:
        resources.filter(
          ({ name, files }) => present(files, DRAWN(name)).length === DRAWN_ALONE(name).length,
        ).length >= 40,
      everyApi: APIS.filter((api) => !projects.some(({ value }) => value.chosen.api === api)),
      projects: projects.length >= 30,
    }).toEqual({ everyKind: true, everyApi: [], projects: true });
  }, 240_000);
});
