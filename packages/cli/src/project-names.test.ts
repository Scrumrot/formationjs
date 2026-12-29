import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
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
  /** The name its entry in the config gives it, and the plural. */
  name?: string;
  plural?: string;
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

type Config = Readonly<{ server: object; web?: object }>;

/** The project of those schemas in a folder, synced: again, where it was before. */
const syncedIn = async (
  root: string,
  config: Config,
  schemas: readonly Written[],
): Promise<RunResult> => {
  await mkdir(join(root, "schemas"), { recursive: true });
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
      resources: schemas.map(({ title, name, plural }) => ({
        schema: `schemas/${fileOf(title)}.json`,
        ...(name === undefined ? {} : { name }),
        ...(plural === undefined ? {} : { plural }),
        // A project that knows its callers says who may ask what.
        ...("auth" in config.server ? { access: { read: "signed-in", write: "signed-in" } } : {}),
      })),
    }),
    "utf8",
  );

  return executeSync(run, root);
};

/** A project of those schemas, synced in a folder of its own. */
const synced = (
  config: Config,
  schemas: readonly Written[],
  body: (result: RunResult, read: (path: string) => Promise<string>) => Promise<void>,
): Promise<void> =>
  inDirectory(async (root) =>
    body(await syncedIn(root, config, schemas), (path) => readFile(join(root, path), "utf8")),
  );

const RECORD = join(".formation", "manifest.json");

/** What formation's record of the project says its resources were called. */
const namesOnRecord = async (root: string): Promise<unknown> =>
  (JSON.parse(await readFile(join(root, RECORD), "utf8")) as Readonly<Record<string, unknown>>)
    .resources;

/**
 * Makes formation's record of a project what a release before 0.8.1 left:
 * one that does not say what the resources were called. A sync by this
 * release writes that down, and the next run takes a record that has it for
 * one whose names were read as they are read now. So a test of a project last
 * synced before then takes the list out again. A record that never held it
 * stops the test, which would be a test of nothing.
 */
const leftByAnEarlierRelease = async (root: string): Promise<void> => {
  const { resources, ...earlier } = JSON.parse(
    await readFile(join(root, RECORD), "utf8"),
  ) as Readonly<Record<string, unknown>>;

  if (!Array.isArray(resources)) {
    throw new Error("The record does not say what the resources were called.");
  }

  await writeFile(join(root, RECORD), `${JSON.stringify(earlier, null, 2)}\n`, "utf8");
};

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

  // A name leaves off the Schema its title ends in, and is found by the whole.
  it("is found by a title that ends in Schema, too", () =>
    synced(
      SERVICE,
      [{ title: "Event Schema" }, { title: "Property", pointsAt: "Event Schema" }],
      async (result, read) => {
        expect(errors(result)).toEqual([]);
        expect(await read("src/app.ts")).toContain("createEventRoutes(");
      },
    ));

  // By no other resource's, which would keep the key to the wrong records.
  it.each([
    ["Consent Form", "Consent"],
    ["Event Schema", "Event"],
  ])("is still refused where a field points at %s and there is only %s", (pointsAt, title) =>
    synced(SERVICE, [{ title }, { title: "Signature", pointsAt }], (result) => {
      expect(errors(result).map(({ code }) => code)).toEqual(["resource/reference-unusable"]);
      expect(result.files).toEqual([]);

      return Promise.resolve();
    }),
  );
});

// A sync before 0.8.1 called a Consent Form a Consent, whether that was the
// schema's name or one its entry gave, and kept its records in `consents`. It
// has a table of its own now, and the migration to that one drops the other.
// Nobody asked for that, so nothing is written until the entry says so.
describe("a resource whose name ends in Form, in a project synced before that was kept", () => {
  const KEPT = {
    server: { ...SERVICE.server, db: "postgres", migrations: "migrations" },
  };
  const form = { title: "Consent Form" };
  const before = [{ ...form, name: "Consent" }, { title: "Order" }];
  const migrations = (root: string): Promise<readonly string[]> =>
    readdir(join(root, "migrations"));
  /** Synced, and its record left as a release before 0.8.1 left one. */
  const syncedBefore = async (root: string, schemas: readonly Written[]): Promise<void> => {
    expect(errors(await syncedIn(root, KEPT, schemas))).toEqual([]);
    await leftByAnEarlierRelease(root);
  };

  it.each<readonly [string, Written]>([
    ["its schema", form],
    ["its entry", { title: "Agreement", name: "ConsentForm" }],
    ["its entry, which may end in Schema too", { title: "Agreement", name: "ConsentSchema" }],
  ])("does not lose its table over the name given it by %s", (_, named) =>
    inDirectory(async (root) => {
      await syncedBefore(root, before);

      const held = await migrations(root);
      const result = await syncedIn(root, KEPT, [named, { title: "Order" }]);

      expect(held).toEqual(["0001_create_tables.sql", "snapshot.json"]);
      expect(result.problem).toBe("usage");
      expect(result.files).toEqual([]);
      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          severity: "error",
          code: "project/config-invalid",
          path: ["resources", "0"],
        }),
      ]);
      // The table that would go, and the line that keeps it.
      expect(result.diagnostics[0]?.message).toContain('would drop "consents" with every row');
      expect(result.diagnostics[0]?.message).toContain('"name": "Consent" leaves');
      expect(await migrations(root)).toEqual(held);
      expect(await readdir(join(root, "src/resources"))).toEqual(["consents", "orders"]);
    }),
  );

  // The plural of a name is its last word's, so this one was kept in `plan_ys`.
  it("knows the table by the rule that named it", () =>
    inDirectory(async (root) => {
      await syncedBefore(root, [{ title: "Plan Y Form", name: "PlanY" }]);

      const result = await syncedIn(root, KEPT, [{ title: "Plan Y Form" }]);

      expect(errors(result).map(({ code }) => code)).toEqual(["project/config-invalid"]);
      expect(result.diagnostics[0]?.message).toContain('would drop "plan_ys" with every row');
      expect(result.files).toEqual([]);
    }));

  it("is as it was under the shorter name, and has a new table where its entry gives the plural", () =>
    inDirectory(async (root) => {
      await syncedBefore(root, before);

      const again = await syncedIn(root, KEPT, before);

      expect(errors(again)).toEqual([]);
      expect(again.files.filter(({ status }) => status !== "unchanged")).toEqual([]);
      // That run was let through, so it wrote the names down. Taken out
      // again: the plural is for a project that was stopped, and a run that
      // is stopped writes nothing.
      await leftByAnEarlierRelease(root);

      // Both are what the message says to write.
      const renamed = await syncedIn(root, KEPT, [
        { ...form, plural: "ConsentForms" },
        { title: "Order" },
      ]);

      expect(errors(renamed)).toEqual([]);
      expect(renamed.diagnostics.map(({ code }) => code)).toContain("migration/destructive");
      expect(await readdir(join(root, "src/resources"))).toEqual(["consent-forms", "orders"]);
      expect(await migrations(root)).toEqual([
        "0001_create_tables.sql",
        "0002_update.sql",
        "snapshot.json",
      ]);
    }));

  // A Consent that is the project's own, with nothing that could have been
  // it under another name. What is done to it is somebody's doing, and is
  // told as it is of any table. Asked of a record that has no names, which is
  // the one the stop reads past.
  it.each<readonly [string, readonly Written[], readonly Written[]]>([
    ["that is taken out", [{ title: "Consent" }], [{ title: "Order" }]],
    ["that is taken out from beside it", [{ title: "Consent" }, form], [form]],
    [
      "that stays beside it as it was",
      [{ title: "Consent" }, form],
      [{ title: "Consent" }, form, { title: "Order" }],
    ],
  ])("is not stopped over the table of a Consent %s", (_, first, after) =>
    inDirectory(async (root) => {
      await syncedBefore(root, first);

      expect(errors(await syncedIn(root, KEPT, after))).toEqual([]);
      // Written once at first and once more now, beside the snapshot.
      expect(await migrations(root)).toHaveLength(3);
    }),
  );

  // Until 0.8.1 no project could hold a Consent and a Consent Form: the two
  // had one name. So where a project synced before then has a Consent and a
  // run finds both, one of the two is new, and which is written nowhere. If
  // the new one is the Consent, it takes the table the other's rows are in,
  // and no table is dropped that a warning could be about.
  it("is asked which of the two is new, where a Consent of this run would take the table it had", () =>
    inDirectory(async (root) => {
      await syncedBefore(root, [{ ...form, name: "Consent" }]);

      const held = await migrations(root);
      // The form is read by its whole name now, and a schema called Consent
      // comes in with the same run.
      const result = await syncedIn(root, KEPT, [form, { title: "Consent" }]);

      expect(result.problem).toBe("usage");
      expect(result.files).toEqual([]);
      expect(errors(result).map(({ code, path }) => [code, path])).toEqual([
        ["project/config-invalid", ["resources", "0"]],
      ]);

      const said = result.diagnostics[0]?.message ?? "";

      expect(said).toContain(
        'would have it as "Consent", in src/resources/consents and in the table "consents"',
      );
      expect(said).toContain(
        'this run gives them to "schemas/consent.json" (the resource "Consent")',
      );
      expect(said).toContain("So one of the two is new here, and nothing says which.");
      expect(said).toContain('give its entry "plural": "ConsentForms"');
      expect(said).toContain('give its entry "name": "Consent", which leaves it as it is');
      expect(said).toContain(
        "the other one takes its table with every row in it, and its folder and its path",
      );
      expect(await migrations(root)).toEqual(held);
      expect(await readdir(join(root, "src/resources"))).toEqual(["consents"]);

      // What the message says to write where the form is the one the project
      // has had: its name, and another for the schema that came in.
      const kept = await syncedIn(root, KEPT, [
        { ...form, name: "Consent" },
        { title: "Consent", name: "Agreement" },
      ]);

      expect(errors(kept)).toEqual([]);
      expect(kept.diagnostics.map(({ code }) => code)).not.toContain("migration/destructive");
      expect(await readdir(join(root, "src/resources"))).toEqual(["agreements", "consents"]);
    }));

  it("is asked the same where it is the one that is new, and is added once its entry gives the plural", () =>
    inDirectory(async (root) => {
      await syncedBefore(root, [{ title: "Consent" }]);

      const asked = await syncedIn(root, KEPT, [{ title: "Consent" }, form]);

      expect(errors(asked).map(({ code, path }) => [code, path])).toEqual([
        ["project/config-invalid", ["resources", "1"]],
      ]);
      // Asked, and not told that its folder would go: the Consent is still
      // listed, and nothing of it would be removed.
      expect(asked.diagnostics[0]?.message).toContain(
        "So one of the two is new here, and nothing says which.",
      );
      expect(asked.diagnostics[0]?.message).not.toContain("would be written in place of");
      expect(asked.files).toEqual([]);
      expect(await migrations(root)).toHaveLength(2);

      const added = await syncedIn(root, KEPT, [
        { title: "Consent" },
        { ...form, plural: "ConsentForms" },
      ]);

      expect(errors(added)).toEqual([]);
      expect(added.diagnostics.map(({ code }) => code)).not.toContain("migration/destructive");
      expect(await readdir(join(root, "src/resources"))).toEqual(["consent-forms", "consents"]);
      expect(await migrations(root)).toHaveLength(3);
    }));

  // The record of a project synced by this release says what its resources
  // were called, so its Consent is known for a Consent.
  it("is added beside a Consent unasked, where the record says what the resources were called", () =>
    inDirectory(async (root) => {
      expect(errors(await syncedIn(root, KEPT, [{ title: "Consent" }]))).toEqual([]);
      expect(await namesOnRecord(root)).toEqual(["Consent"]);

      expect(errors(await syncedIn(root, KEPT, [{ title: "Consent" }, form]))).toEqual([]);
      expect(await readdir(join(root, "src/resources"))).toEqual(["consent-forms", "consents"]);
      expect(await migrations(root)).toHaveLength(3);
      expect(await namesOnRecord(root)).toEqual(["Consent", "ConsentForm"]);
    }));

  // And a name that changes after that was changed by somebody. It is told
  // as any rename is: the migration is written, with its own warning.
  it("is renamed as any resource is once the record says what it was called, with the migration's warning", () =>
    inDirectory(async (root) => {
      expect(errors(await syncedIn(root, KEPT, before))).toEqual([]);
      expect(await namesOnRecord(root)).toEqual(["Consent", "Order"]);

      const renamed = await syncedIn(root, KEPT, [form, { title: "Order" }]);

      expect(errors(renamed)).toEqual([]);
      expect(renamed.diagnostics.map(({ code }) => code)).toContain("migration/destructive");
      expect(await readdir(join(root, "src/resources"))).toEqual(["consent-forms", "orders"]);
      expect(await migrations(root)).toEqual([
        "0001_create_tables.sql",
        "0002_update.sql",
        "snapshot.json",
      ]);
      expect(await namesOnRecord(root)).toEqual(["ConsentForm", "Order"]);
    }));
});

// The same refusal, by what else tells it. A project that keeps no migrations
// has no table to lose and still has a folder and a path that would change
// under it. One that keeps what is generated out of its repository has its
// migrations and no folder. Each is stopped by the one sign it has.
describe("a resource an earlier release named without its last word, by its folder or its table alone", () => {
  // No database: nothing is planned, so only the folders can say.
  const FOLDERS = SERVICE;
  const STORED = {
    server: { ...SERVICE.server, db: "postgres", migrations: "migrations" },
  };
  const RUST = { server: { ...STORED.server, api: "axum", app: "src/app.rs" } };

  /** What somebody does to a project between two runs, in place of a config. */
  type Done = (root: string) => Promise<void>;

  /**
   * A project synced once for each config given, in turn: the first is how
   * the project was left, and each later one is its config as somebody then
   * has it. Handed every run's result, and two ways to ask what is on the
   * disk at the end.
   */
  const syncedInTurn = (
    config: Config,
    turns: readonly (readonly Written[] | Done)[],
    body: (
      results: readonly RunResult[],
      there: (path: string) => Promise<boolean>,
      read: (path: string) => Promise<string>,
    ) => Promise<void>,
  ): Promise<void> =>
    inDirectory(async (root) => {
      const results = await turns.reduce<Promise<readonly RunResult[]>>(async (earlier, turn) => {
        const done = await earlier;

        if (typeof turn === "function") {
          await turn(root);

          return done;
        }

        return [...done, await syncedIn(root, config, turn)];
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

  const refusedAt = (result: RunResult | undefined): readonly unknown[] =>
    stopped(result).map(({ code, path }) => [code, path]);

  const AT_ITS_ENTRY = [["project/config-invalid", ["resources", "0"]]];

  // As 0.8.0 left such a project: the shorter name's folder on record, an
  // entry that gives no name, and a record that does not say what anything
  // was called. Written here by giving the name that release read, taking the
  // list out of the record (`BEFORE`), and then taking the name out.
  const LEFT: readonly Written[] = [{ title: "Consent Form", name: "Consent" }];
  const READ_NOW: readonly Written[] = [{ title: "Consent Form" }];
  const BEFORE: Done = leftByAnEarlierRelease;

  it("is not renamed in a project with no migrations, and the run says what to write", () =>
    syncedInTurn(FOLDERS, [LEFT, BEFORE, READ_NOW], async ([first, second], there) => {
      expect(stopped(first)).toEqual([]);
      expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);

      const said = stopped(second)[0]?.message ?? "";

      // What would be written where, and each of the two lines to write.
      expect(said).toContain(
        "src/resources/consent-forms would be written in place of src/resources/consents",
      );
      expect(said).toContain('"name": "Consent" leaves everything as it is');
      expect(said).toContain('"plural": "ConsentForms" has the new folder and path made');
      // Nothing of a table, which this project does not have.
      expect(said).not.toContain("table");
      // And nothing was written.
      expect(second?.files).toEqual([]);
      expect(await there("src/resources/consents/model.ts")).toBe(true);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
    }));

  it("stays as it is once its entry gives the name it has", () =>
    syncedInTurn(FOLDERS, [LEFT, BEFORE, READ_NOW, LEFT], async ([, refused, kept], there) => {
      expect(stopped(refused)).toHaveLength(1);
      expect(stopped(kept)).toEqual([]);
      expect((kept?.files ?? []).filter(({ status }) => status !== "unchanged")).toEqual([]);
      expect(await there("src/resources/consents/model.ts")).toBe(true);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
    }));

  // The run that is let through writes down what it called everything, and
  // that is the last of the question: taking the name out after it is
  // somebody renaming a resource.
  it("is asked once, and is renamed like any other after the run that was let through", () =>
    syncedInTurn(
      FOLDERS,
      [LEFT, BEFORE, READ_NOW, LEFT, READ_NOW],
      async ([, refused, kept, renamed], there, read) => {
        expect(stopped(refused)).toHaveLength(1);
        expect(stopped(kept)).toEqual([]);
        expect(stopped(renamed)).toEqual([]);
        expect(await there("src/resources/consents/model.ts")).toBe(false);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
        expect(JSON.parse(await read(RECORD))).toMatchObject({ resources: ["ConsentForm"] });
      },
    ));

  it("takes the whole name once its entry gives the plural", () =>
    syncedInTurn(
      FOLDERS,
      [LEFT, BEFORE, READ_NOW, [{ title: "Consent Form", plural: "ConsentForms" }]],
      async ([, , renamed], there, read) => {
        expect(stopped(renamed)).toEqual([]);
        expect(await there("src/resources/consents/model.ts")).toBe(false);
        expect(await read("src/resources/consent-forms/model.ts")).toContain(
          "export type ConsentForm = ",
        );
      },
    ));

  // The entry's own "name" was read without the word as well, so it cannot be
  // what says that the whole name is meant now.
  it("is still asked where its entry gives the whole name, which was read without the word too", () =>
    syncedInTurn(
      FOLDERS,
      [LEFT, BEFORE, [{ title: "Consent Form", name: "ConsentForm" }]],
      async ([, second], there) => {
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);
        expect(second?.files).toEqual([]);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
      },
    ));

  // Its record has lost the names, as one has that a release before 0.8.1
  // wrote again: it is the folder that says there is nothing to ask.
  it("is not asked of a project that has only ever had the whole name", () =>
    syncedInTurn(FOLDERS, [READ_NOW, BEFORE, READ_NOW], async ([first, second], there) => {
      expect(stopped(first)).toEqual([]);
      expect(stopped(second)).toEqual([]);
      expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
    }));

  // A record that is deleted, or kept out of the repository by a project that
  // was then cloned. Such a run removes no folder, and writes the other.
  it("is not renamed where formation's record of the project is gone, and the folder is still there", () =>
    syncedInTurn(
      FOLDERS,
      [LEFT, (root) => rm(join(root, ".formation"), { recursive: true }), READ_NOW],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);
        expect(stopped(second)[0]?.message).toContain("in place of src/resources/consents");
        expect(second?.files).toEqual([]);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(false);
      },
    ));

  // Where there is a list, it is what is gone by: a folder of that name that
  // is not on it is somebody's own, and formation never wrote it.
  it("is not asked for a folder of the shorter name that is somebody's own, where the record lists what was generated", () =>
    syncedInTurn(
      FOLDERS,
      [
        [{ title: "Errand" }],
        async (root) => {
          await leftByAnEarlierRelease(root);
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
  // resource's. The record says what that one was called, so it is known for
  // a Consent: a project with a Consent may be given a Consent Form.
  it("is not taken for another resource that has the shorter name, where the record says what that one was called", () =>
    syncedInTurn(
      FOLDERS,
      [[{ title: "Consent" }], [{ title: "Consent" }, { title: "Consent Form" }]],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(stopped(second)).toEqual([]);
        expect(await there("src/resources/consents/model.ts")).toBe(true);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
      },
    ));

  // Where the record does not say, the Consent the project has may be this
  // schema's own under the name it had, and the other one new. That one would
  // then be written over its folder and answer at its path.
  it("is asked which of the two is new, where the record does not say what the other one was called", () =>
    syncedInTurn(
      FOLDERS,
      [
        [{ title: "Consent" }],
        BEFORE,
        [{ title: "Consent" }, { title: "Consent Form" }],
        [{ title: "Consent" }, { title: "Consent Form", plural: "ConsentForms" }],
      ],
      async ([first, asked, added], there) => {
        expect(stopped(first)).toEqual([]);
        expect(refusedAt(asked)).toEqual([["project/config-invalid", ["resources", "1"]]]);

        const said = stopped(asked)[0]?.message ?? "";

        expect(said).toContain('would have it as "Consent", in src/resources/consents.');
        expect(said).toContain(
          'This project has that folder, this run gives it to "schemas/consent.json" (the resource "Consent")',
        );
        expect(said).toContain('give its entry "plural": "ConsentForms"');
        expect(said).toContain("the other one takes its folder and its path.");
        // Nothing of a table, which this project does not have.
        expect(said).not.toContain("table");
        expect(asked?.files).toEqual([]);
        // And with the line it says to write, both are there.
        expect(stopped(added)).toEqual([]);
        expect(await there("src/resources/consents/model.ts")).toBe(true);
        expect(await there("src/resources/consent-forms/model.ts")).toBe(true);
      },
    ));

  // The same, where the table is all that is left to say it: no record and
  // no folder, and a migration that would drop nothing.
  it("is asked which of the two is new by the table alone, where a Consent of this run would take it", () =>
    syncedInTurn(
      STORED,
      [
        LEFT,
        async (root) => {
          await rm(join(root, ".formation"), { recursive: true });
          await rm(join(root, "src", "resources"), { recursive: true });
        },
        [{ title: "Consent Form" }, { title: "Consent" }],
      ],
      async ([first, second], there) => {
        expect(migrationsOf(first)).toEqual(["migrations/0001_create_consents.sql"]);
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);

        const said = stopped(second)[0]?.message ?? "";

        expect(said).toContain('would have it as "Consent", in the table "consents".');
        expect(said).toContain(
          'This project has that table, this run gives it to "schemas/consent.json" (the resource "Consent")',
        );
        expect(said).toContain(
          "the other one takes its table with every row in it, and its folder and its path.",
        );
        expect(second?.files).toEqual([]);
        expect(await there("migrations/0002_update.sql")).toBe(false);
      },
    ));

  // What a project has that keeps generated code out of its repository, and
  // makes it again where it is built: its migrations, and no folder.
  it("is not renamed where only its migrations are left to say what it was", () =>
    syncedInTurn(
      STORED,
      [
        LEFT,
        async (root) => {
          await rm(join(root, ".formation"), { recursive: true });
          await rm(join(root, "src", "resources"), { recursive: true });
        },
        READ_NOW,
      ],
      async ([first, second], there) => {
        expect(migrationsOf(first)).toEqual(["migrations/0001_create_consents.sql"]);
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);

        const said = stopped(second)[0]?.message ?? "";

        expect(said).toContain(
          'would make "consent_forms" and would drop "consents" with every row',
        );
        expect(said).toContain('"plural": "ConsentForms" has the new table, folder and path made');
        // No folder is named, since none was found.
        expect(said).not.toContain("in place of");
        expect(second?.files).toEqual([]);
        expect(await there("migrations/0002_update.sql")).toBe(false);
      },
    ));

  // A plural is a word's own: a Plan Y is kept in `plan_ys`, where the rule
  // for one word would look for `planies` and find nothing dropped. So the
  // table the shorter name had is read as that name was, and not guessed.
  it("knows the table the shorter name had where that name ends in a letter by itself", () =>
    syncedInTurn(
      STORED,
      [
        [{ title: "Plan Y Form", name: "PlanY" }],
        async (root) => {
          await rm(join(root, ".formation"), { recursive: true });
          await rm(join(root, "src", "resources"), { recursive: true });
        },
        [{ title: "Plan Y Form" }],
      ],
      async ([first, second]) => {
        expect(migrationsOf(first)).toEqual(["migrations/0001_create_plan_ys.sql"]);
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);

        const said = stopped(second)[0]?.message ?? "";

        expect(said).toContain('would make "plan_y_forms" and would drop "plan_ys" with every row');
        expect(said).toContain('"plural": "PlanYForms" has the new table, folder and path made');
        expect(second?.files).toEqual([]);
      },
    ));

  // The plural is what names the folder and the table, so nothing moves:
  // only what the code calls the record does, and the compiler says where.
  it("is not asked where the entry names the plural it had, which keeps the folder and the table", () =>
    syncedInTurn(
      STORED,
      [
        [{ title: "Consent Form", name: "Consent", plural: "Consents" }],
        BEFORE,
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
  it("names the folder of a Rust project too, which is spelt otherwise", () =>
    syncedInTurn(
      RUST,
      [[{ title: "Tax Return Form", name: "TaxReturn" }], BEFORE, [{ title: "Tax Return Form" }]],
      async ([first, second], there) => {
        expect(stopped(first)).toEqual([]);
        expect(await there("src/resources/tax_returns/routes.rs")).toBe(true);
        expect(refusedAt(second)).toEqual(AT_ITS_ENTRY);
        expect(stopped(second)[0]?.message).toContain(
          "src/resources/tax_return_forms would be written in place of src/resources/tax_returns",
        );
        expect(second?.files).toEqual([]);
        expect(await there("src/resources/tax_return_forms/routes.rs")).toBe(false);
      },
    ));
});
