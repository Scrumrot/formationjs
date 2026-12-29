import { mkdir, readFile, writeFile } from "node:fs/promises";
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
