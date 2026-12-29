import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { saidTwice } from "../../framework-react/src/said-twice.test-kit.js";
import { executeSync } from "./project.js";
import { errors, inDirectory, run } from "./project.test-kit.js";
import type { RunResult } from "./run.js";

// What a resource may be called. Each kind of module makes its names from a
// resource's by a rule of its own, and puts them beside a library's and beside
// each other's. That a name can be given is the emitters' to hold, one by one
// in their own tests. Here is the whole of a project written with names that
// were each found to break one, and every module of it is asked.

type Written = Readonly<{
  title: string;
  /** What its record points at, as the schema spells it. */
  pointsAt?: string;
  /** The name its entry in the config gives it. */
  name?: string;
}>;

const fileOf = (title: string): string => title.toLowerCase().replaceAll(" ", "-");

const schemaOf = ({ title, pointsAt }: Written) => ({
  title,
  type: "object",
  required: ["name"],
  properties: {
    name: { type: "string", minLength: 1 },
    amount: { type: "number" },
    ...(pointsAt === undefined
      ? {}
      : { pointedId: { type: "string", format: "uuid", "x-formation-references": pointsAt } }),
  },
});

const WHOLE = {
  server: {
    api: "hono",
    db: "postgres",
    client: "fetch",
    graphql: "graph",
    mcp: "tools",
    out: "src/resources",
    app: "src/app.ts",
    openapi: "/openapi.json",
    auth: "oidc",
  },
  web: { ui: "mui", list: "page", app: "src/web/pages.tsx", data: "tanstack-query" },
};

const SERVICE = { server: { api: "hono", out: "src/resources", app: "src/app.ts" } };

/** A project of those schemas, synced in a folder of its own. */
const synced = (
  config: Readonly<{ server: object; web?: object }>,
  schemas: readonly Written[],
  body: (result: RunResult, read: (path: string) => Promise<string>) => Promise<void>,
): Promise<void> =>
  inDirectory(async (root) => {
    await mkdir(join(root, "schemas"));
    await Promise.all(
      schemas.map((written) =>
        writeFile(
          join(root, "schemas", `${fileOf(written.title)}.json`),
          JSON.stringify(schemaOf(written)),
          "utf8",
        ),
      ),
    );
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        ...config,
        resources: schemas.map(({ title, name }) => ({
          schema: `schemas/${fileOf(title)}.json`,
          ...(name === undefined ? {} : { name }),
          // A project that knows its callers says who may ask what.
          ...("auth" in config.server ? { access: { read: "signed-in", write: "signed-in" } } : {}),
        })),
      }),
      "utf8",
    );
    await body(await executeSync(run, root), (path) => readFile(join(root, path), "utf8"));
  });

const modulesOf = (result: RunResult): readonly string[] =>
  result.files.map(({ path }) => path).filter((path) => /\.tsx?$/.test(path));

describe("a project whose resources have the names its modules use", () => {
  it.each(["zustand", "react-hook-form"])(
    "says no name twice in any module it writes, with forms of %s",
    (state) =>
      synced(
        { ...WHOLE, web: { ...WHOLE.web, state } },
        [
          { title: "Graph", pointsAt: "Field" },
          { title: "Field", pointsAt: "Consent Form" },
          { title: "Task List" },
          { title: "Task", pointsAt: "Task List" },
          { title: "Order", pointsAt: "Order Details" },
          { title: "Order Details", pointsAt: "Order" },
          { title: "Consent" },
          { title: "Consent Form", pointsAt: "Consent" },
        ],
        async (result, read) => {
          expect(errors(result)).toEqual([]);

          const modules = modulesOf(result);
          const twice = await Promise.all(
            modules.map(async (path) => [path, saidTwice(await read(path), path)] as const),
          );

          expect(modules).toEqual(
            expect.arrayContaining([
              "src/app.ts",
              "src/graphql/routes.ts",
              "src/web/pages.tsx",
              "src/resources/fields/FieldForm/index.ts",
              "src/resources/consent-forms/queries.ts",
            ]),
          );
          expect(twice.filter(([, names]) => names.length > 0)).toEqual([]);
        },
      ),
    120_000,
  );

  // Refused where a graph is served, which has a type of that name.
  it(
    "says no name twice for a Query, whose client has the name of the library's cache",
    () =>
      synced(
        {
          ...WHOLE,
          server: { ...WHOLE.server, graphql: undefined },
          web: { ...WHOLE.web, state: "zustand" },
        },
        [{ title: "Query", pointsAt: "Query" }],
        async (result, read) => {
          expect(errors(result)).toEqual([]);

          const twice = await Promise.all(
            modulesOf(result).map(
              async (path) => [path, saidTwice(await read(path), path)] as const,
            ),
          );

          expect(twice.map(([path]) => path)).toContain("src/resources/queries/queries.ts");
          expect(twice.filter(([, names]) => names.length > 0)).toEqual([]);
        },
      ),
    60_000,
  );
});

// A form's component is `<Name>Form`, so a schema called ProfileForm is read
// as Profile for one. The same was done to a resource: a Consent Form was
// stored as a Consent, with nothing said, and no field could point at it.
describe("a resource called a form", () => {
  it("is called what its title says, and is pointed at by it", () =>
    synced(
      SERVICE,
      [{ title: "Consent Form" }, { title: "Signature", pointsAt: "Consent Form" }],
      async (result, read) => {
        expect(errors(result)).toEqual([]);
        expect(await read("src/app.ts")).toContain(
          "createConsentFormRoutes(repositories.consentForms",
        );
        expect(await read("src/resources/consent-forms/model.ts")).toContain(
          "export type ConsentForm = ",
        );
      },
    ));

  it("is called what its entry in the config says", () =>
    synced(
      SERVICE,
      [
        { title: "Agreement", name: "ConsentForm" },
        { title: "Signature", pointsAt: "ConsentForm" },
      ],
      async (result, read) => {
        expect(errors(result)).toEqual([]);
        expect(await read("src/app.ts")).toContain("createConsentFormRoutes(");
      },
    ));

  it("stands beside the resource it was taken for", () =>
    synced(SERVICE, [{ title: "Consent" }, { title: "Consent Form" }], async (result, read) => {
      expect(errors(result)).toEqual([]);

      const app = await read("src/app.ts");

      expect(app).toContain("createConsentRoutes(");
      expect(app).toContain("createConsentFormRoutes(");
    }));

  it("is still refused where nothing has the name a field points at", () =>
    synced(
      SERVICE,
      [{ title: "Consent" }, { title: "Signature", pointsAt: "Consent Form" }],
      (result) => {
        expect(errors(result).map(({ code }) => code)).toEqual(["resource/reference-unusable"]);
        expect(result.files).toEqual([]);

        return Promise.resolve();
      },
    ));
});

// Until 0.8.1 a resource whose schema is called a form was named without the
// word. A project generated then has it under the shorter name: its folder,
// its path and its table. The same config read now names it whole, and a run
// that took that for a change would write a migration that drops the table.
// Nobody changed anything, so nothing is renamed until the entry says which.
describe("a resource an earlier release named without its Form", () => {
  const STORED = {
    server: {
      api: "hono",
      db: "postgres",
      out: "src/resources",
      app: "src/app.ts",
      migrations: "migrations",
    },
  };
  const RUST = { server: { ...STORED.server, api: "axum", app: "src/app.rs" } };

  /** One resource as a config has it at some time: its schema's title, and what its entry says. */
  type Stated = Readonly<{ title: string; name?: string; plural?: string }>;

  /** What somebody does to a project between two runs, in place of a config. */
  type Done = (root: string) => Promise<void>;

  /**
   * A project synced once for each config given, in turn: the first is how
   * the project was left, and each later one is its config as somebody then
   * has it. Handed every run's result, and two ways to ask what is on the
   * disk at the end.
   */
  const syncedInTurn = (
    config: typeof STORED,
    turns: readonly (readonly Stated[] | Done)[],
    body: (
      results: readonly RunResult[],
      there: (path: string) => Promise<boolean>,
      read: (path: string) => Promise<string>,
    ) => Promise<void>,
  ): Promise<void> =>
    inDirectory(async (root) => {
      await mkdir(join(root, "schemas"));
      await Promise.all(
        [
          ...new Set(
            turns
              .flatMap((turn) => (typeof turn === "function" ? [] : turn))
              .map(({ title }) => title),
          ),
        ].map((title) =>
          writeFile(
            join(root, "schemas", `${fileOf(title)}.json`),
            JSON.stringify(schemaOf({ title })),
            "utf8",
          ),
        ),
      );

      const results = await turns.reduce<Promise<readonly RunResult[]>>(async (earlier, stated) => {
        const done = await earlier;

        if (typeof stated === "function") {
          await stated(root);

          return done;
        }

        await writeFile(
          join(root, "formation.config.json"),
          JSON.stringify({
            ...config,
            resources: stated.map(({ title, ...entry }) => ({
              schema: `schemas/${fileOf(title)}.json`,
              ...entry,
            })),
          }),
          "utf8",
        );

        return [...done, await executeSync(run, root)];
      }, Promise.resolve([]));

      await body(
        results,
        (path) =>
          readFile(join(root, path)).then(
            () => true,
            () => false,
          ),
        (path) => readFile(join(root, path), "utf8"),
      );
    });

  const migrationsOf = (result: RunResult | undefined): readonly string[] =>
    (result?.files ?? []).map(({ path }) => path).filter((path) => /^migrations\/\d+_/.test(path));

  /** What stopped a run. A run that was never made is a mistake in the test, said as one. */
  const stopped = (result: RunResult | undefined): RunResult["diagnostics"] => {
    if (result === undefined) throw new Error("The test asked about a run it did not make.");

    return errors(result);
  };

  // As 0.8.0 left such a project: the shorter name's folder on record, and an
  // entry that gives no name. Written here by giving the name that release
  // read, and then taking it out.
  const LEFT: readonly Stated[] = [{ title: "Consent Form", name: "Consent" }];
  const READ_NOW: readonly Stated[] = [{ title: "Consent Form" }];

  it("is not renamed by a newer formation reading the same config, and the run says what to write", () =>
    syncedInTurn(STORED, [LEFT, READ_NOW], async ([first, second], there) => {
      expect(stopped(first)).toEqual([]);
      expect(migrationsOf(first)).toEqual(["migrations/0001_create_consents.sql"]);

      const refused = stopped(second);

      expect(refused.map(({ code, path }) => [code, path])).toEqual([
        ["project/config-invalid", ["resources", "0", "name"]],
      ]);
      // Both names, each as the line to write, and where the old one is.
      expect(refused[0]?.message).toContain('"Consent" keeps what you have');
      expect(refused[0]?.message).toContain('"ConsentForm" takes the new name');
      expect(refused[0]?.message).toContain("src/resources/consents");
      // And nothing was written: no folder, and no migration that drops a table.
      expect(second?.files).toEqual([]);
      expect(await there("src/resources/consents/model.ts")).toBe(true);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
      expect(await there("migrations/0002_update.sql")).toBe(false);
    }));

  it("stays as it is once its entry gives the name it has", () =>
    syncedInTurn(STORED, [LEFT, READ_NOW, LEFT], async ([, refused, kept], there) => {
      expect(stopped(refused)).toHaveLength(1);
      expect(stopped(kept)).toEqual([]);
      expect(migrationsOf(kept)).toEqual([]);
      expect(await there("src/resources/consents/model.ts")).toBe(true);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
    }));

  it("takes the whole name once its entry gives that, and is told what the migration deletes", () =>
    syncedInTurn(
      STORED,
      [LEFT, READ_NOW, [{ title: "Consent Form", name: "ConsentForm" }]],
      async ([, , renamed], there, read) => {
        expect(stopped(renamed)).toEqual([]);
        expect(
          (renamed?.diagnostics ?? [])
            .map(({ code }) => code)
            .filter((code) => code.startsWith("migration/")),
        ).toEqual(["migration/destructive"]);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
        expect(await there("src/resources/consents/model.ts")).toBe(false);
        expect(await read("migrations/0002_update.sql")).toContain('drop table "consents"');
      },
    ));

  it("is not asked of a project that has only ever had the whole name", () =>
    syncedInTurn(STORED, [READ_NOW, READ_NOW], async ([first, second], there) => {
      expect(stopped(first)).toEqual([]);
      expect(stopped(second)).toEqual([]);
      expect(migrationsOf(second)).toEqual([]);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
    }));

  // A record that is deleted, or kept out of the repository by a project that
  // was then cloned. Such a run removes no folder, and still drops the table.
  it("is not renamed where formation's record of the project is gone, and the folder is still there", () =>
    syncedInTurn(
      STORED,
      [LEFT, (root) => rm(join(root, ".formation"), { recursive: true }), READ_NOW],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(stopped(second).map(({ code, path }) => [code, path])).toEqual([
          ["project/config-invalid", ["resources", "0", "name"]],
        ]);
        expect(stopped(second)[0]?.message).toContain("src/resources/consents");
        expect(second?.files).toEqual([]);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
        expect(await there("migrations/0002_update.sql")).toBe(false);
      },
    ));

  // Where there is a list, it is what is gone by: a folder of that name that
  // is not on it is somebody's own, and formation never wrote it.
  it("is not asked for a folder of the shorter name that is somebody's own, where the record lists what was generated", () =>
    syncedInTurn(
      STORED,
      [
        [{ title: "Errand" }],
        async (root) => {
          await mkdir(join(root, "src", "resources", "consents"));
          await writeFile(
            join(root, "src", "resources", "consents", "notes.md"),
            "Mine.\n",
            "utf8",
          );
        },
        [{ title: "Errand" }, { title: "Consent Form" }],
      ],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(stopped(second)).toEqual([]);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
        expect(await there("src/resources/consents/notes.md")).toBe(true);
      },
    ));

  // The folder of the shorter name is on record there, and is another
  // resource's: a project with a Consent may be given a Consent Form.
  it("is not taken for another resource that has the shorter name", () =>
    syncedInTurn(
      STORED,
      [[{ title: "Consent" }], [{ title: "Consent" }, { title: "Consent Form" }]],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(stopped(second)).toEqual([]);
        expect(migrationsOf(second)).toEqual(["migrations/0002_create_consent_forms.sql"]);
        expect(await there("src/resources/consents/model.ts")).toBe(true);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
      },
    ));

  // The plural is what names the folder and the table, so nothing moves:
  // only what the code calls the record does, and the compiler says where.
  it("is not asked where the entry names its plural, which keeps the folder and the table", () =>
    syncedInTurn(
      STORED,
      [
        [{ title: "Consent Form", name: "Consent", plural: "Consents" }],
        [{ title: "Consent Form", plural: "Consents" }],
      ],
      async ([, second], there, read) => {
        expect(stopped(second)).toEqual([]);
        expect(migrationsOf(second)).toEqual([]);
        expect(await read("src/resources/consents/model.ts")).toContain(
          "export type ConsentForm = ",
        );
        expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
      },
    ));

  // A Rust module's folder is spelt with underscores, where the path a record
  // is asked at has hyphens. Two words before the Form, so that the two differ.
  it("is not renamed in a Rust project either, whose folders are spelt otherwise", () =>
    syncedInTurn(
      RUST,
      [[{ title: "Tax Return Form", name: "TaxReturn" }], [{ title: "Tax Return Form" }]],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(await there("src/resources/tax_returns/routes.rs")).toBe(true);
        expect(stopped(second).map(({ code, path }) => [code, path])).toEqual([
          ["project/config-invalid", ["resources", "0", "name"]],
        ]);
        expect(stopped(second)[0]?.message).toContain("src/resources/tax_returns");
        expect(second?.files).toEqual([]);
        expect(await there("src/resources/tax_return_forms/routes.rs")).toBe(false);
      },
    ));
});
