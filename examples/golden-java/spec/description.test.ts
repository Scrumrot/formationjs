import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { createApp, memoryRepositories } from "../../golden-api/linked/src/app";
import { openApi as guardedOpenApi } from "../guarded/src/app";
import type { Json, Part } from "../../golden-rust/spec/descriptions";
import { TYPESCRIPT, answers, asJson, withoutLostRace } from "../../golden-rust/spec/descriptions";
import { inMemory } from "./service";

// The document the Java service serves at `/openapi.json`, held to what the
// TypeScript services generated from the same schemas say of their routes, as
// the Rust service's is (`examples/golden-rust/spec/description.test.ts`).
// They are held to it to the letter and in its order, less two things this
// service does not do: lose a race, and read or write files of records. What
// the frameworks answer and no document says is at the end, by name.

type Keyed = Readonly<Record<string, Json>>;
type Document = Readonly<{
  openapi: string;
  info: Json;
  tags: readonly Json[];
  paths: Part["paths"];
  components: Readonly<{ schemas: Keyed; securitySchemes?: Json }>;
}>;

const documentAt = async (ask: (path: string) => Promise<Response>): Promise<Document> =>
  (await (await ask("/openapi.json")).json()) as Document;

const served = async (): Promise<Document> => documentAt(await inMemory.service());

/** The four resources that point at each other, as the TypeScript app they are in describes them. */
const linked = async (): Promise<Document> => {
  const app = createApp(memoryRepositories(), undefined, undefined, () => undefined);

  return documentAt(async (path) => app.request(path));
};

const LINKED = ["teams", "badges", "desks", "members"] as const;

/** The six that ask who is calling, as the TypeScript app made with their rules describes them. */
const guarded = async (): Promise<Document> =>
  JSON.parse(JSON.stringify(guardedOpenApi({ title: "", version: "" }))) as Document;

const GUARDED = ["threads", "messages", "reactions", "notes", "shelves", "notices"] as const;

const isAt = (slug: string, path: string): boolean =>
  path === `/${slug}` || path.startsWith(`/${slug}/`);

const pathsOf = (document: Document, slug: string): Part["paths"] =>
  Object.fromEntries(Object.entries(document.paths).filter(([path]) => isAt(slug, path)));

/** What a create says of one record and nothing of a file: as its own replace says it. */
const createOfOne = (create: Keyed, replace: Keyed): Json => {
  const said = create["responses"] as Readonly<Record<string, Keyed>>;
  const same = replace["responses"] as Readonly<Record<string, Keyed>>;
  const text = JSON.stringify({
    ...create,
    summary: String(create["summary"]).replace(", or take in a file of them", ""),
    requestBody: replace["requestBody"],
    responses: {
      ...said,
      ...Object.fromEntries(
        ["400", "413", "415", "422"].map((status) => [status, same[status] ?? null]),
      ),
    },
  });

  return JSON.parse(
    text
      .replaceAll(" Not sent for a file.", "")
      .replace("; or, for a file, how many were stored, with no Location and no ETag", "")
      .replace(
        /\{"oneOf":\[(\{"\$ref":"[^"]*"\}),\{"type":"object","properties":\{"created".*?\]\}\]\}/,
        "$1",
      ),
  ) as Json;
};

/** A list that answers a page and nothing else. */
const listOfPages = (list: Keyed): Json => {
  const { "200": page, ...others } = list["responses"] as Readonly<Record<string, Keyed>>;
  const { headers: _, ...said } = page as Keyed;
  const { "text/csv": __, ...content } = said["content"] as Keyed;

  return {
    ...list,
    responses: {
      "200": {
        ...said,
        description: String(said["description"]).replace(/, or, where.*$/, "."),
        content,
      },
      ...others,
    },
  };
};

/** The paths as a service with no files of records has them. */
const withoutFiles = (paths: Part["paths"]): Part["paths"] => {
  const replace = Object.values(paths).find((item) => item["put"] !== undefined)?.["put"];

  return Object.fromEntries(
    Object.entries(paths).map(([path, item]) => [
      path,
      Object.fromEntries(
        Object.entries(item).map(([method, operation]) => [
          method,
          method === "post"
            ? createOfOne(operation as Keyed, replace as Keyed)
            : method === "get" && JSON.stringify(operation).includes("text/csv")
              ? listOfPages(operation as Keyed)
              : operation,
        ]),
      ),
    ]),
  );
};

const schemasWithoutFiles = (schemas: Keyed): Keyed =>
  Object.fromEntries(Object.entries(schemas).filter(([name]) => !name.endsWith("RowIssue")));

const lawful = (part: Part): Part => ({
  tag: part.tag,
  paths: withoutFiles(withoutLostRace(part).paths),
  schemas: schemasWithoutFiles(part.schemas),
});

describe("the Java service describes itself as the TypeScript one does", () => {
  it("in one document: every resource, and no other", async () => {
    const document = await served();

    expect(document.openapi).toBe("3.1.0");
    expect(document.info).toEqual({ title: "golden-java", version: "0.0.1" });
    expect(document.tags.map((tag) => (tag as { name: string }).name).sort()).toEqual(
      [...Object.keys(TYPESCRIPT), ...LINKED, ...GUARDED].sort(),
    );
    expect(
      Object.keys(document.paths).filter(
        (path) =>
          ![...Object.keys(TYPESCRIPT), ...LINKED, ...GUARDED].some((slug) => isAt(slug, path)),
      ),
    ).toEqual([]);
    // Nothing refers to a schema that is not there.
    const named = [...JSON.stringify(document).matchAll(/"#\/components\/schemas\/([^"]+)"/g)].map(
      ([, name]) => name ?? "",
    );

    expect(named.length).toBeGreaterThan(50);
    expect(named.filter((name) => !(name in document.components.schemas))).toEqual([]);
  });

  it.each(Object.keys(TYPESCRIPT))("%s: the same tag, paths and schemas", async (slug) => {
    const document = await served();
    const typescript = lawful(asJson(TYPESCRIPT[slug]?.(`/${slug}`)));
    const java = {
      tag: document.tags.find((tag) => (tag as { name: string }).name === slug) ?? null,
      paths: pathsOf(document, slug),
      schemas: Object.fromEntries(
        Object.entries(document.components.schemas).filter(([name]) => name in typescript.schemas),
      ),
    };

    expect(java).toEqual(typescript);
    expect(JSON.stringify(java)).toBe(JSON.stringify(typescript));
    expect(Object.keys(java.paths)).toHaveLength(2);
    expect(Object.keys(java.schemas).length).toBeGreaterThan(0);
  });

  it.each(LINKED)("%s, which points or is pointed at: the same paths", async (slug) => {
    const [java, typescript] = [await served(), await linked()].map((document) => ({
      // Both without the 409 of a delete, which is looked at next.
      paths: withoutLostRace({ tag: null, schemas: {}, paths: pathsOf(document, slug) }).paths,
      deleted: Object.values(pathsOf(document, slug)).flatMap((item) => {
        const operation = item["delete"] as Readonly<{ responses: Keyed }> | undefined;

        return operation === undefined ? [] : [operation.responses["409"]];
      }),
    }));

    expect(java?.paths).toEqual(withoutFiles(typescript?.paths ?? {}));
    expect(Object.keys(java?.paths ?? {})).toHaveLength(2);

    // A delete says the one reason it can be refused for here, where the
    // TypeScript one says that and a lost race together.
    const [here] = java?.deleted ?? [];
    const [there] = typescript?.deleted ?? [];
    const schemaOf = (answer: Json | undefined): Json | undefined =>
      (answer as { content: Record<string, { schema: Json }> } | undefined)?.content[
        "application/json"
      ]?.schema;

    expect(JSON.stringify(schemaOf(here))).toContain('"const":"referenced"');
    expect((schemaOf(there) as { oneOf: readonly Json[] }).oneOf[0]).toEqual(schemaOf(here));
  });

  it.each(GUARDED)(
    "%s, which asks who is calling: the same paths and how to say it",
    async (slug) => {
      const [java, typescript] = [await served(), await guarded()];
      const pathsIn = (document: Document): Part["paths"] =>
        withoutLostRace({ tag: null, schemas: {}, paths: pathsOf(document, slug) }).paths;

      expect(pathsIn(java)).toEqual(withoutFiles(pathsIn(typescript)));
      expect(Object.keys(pathsIn(java))).toHaveLength(2);
      // Each write says that it may be refused for who asks, but for a notice
      // that whoever is signed in may make: there is nobody left to be a 403.
      ["post", "put", "patch", "delete"].forEach((method) =>
        ["401", "403"].forEach((status) =>
          expect([
            method,
            status,
            answers({ tag: null, schemas: {}, paths: pathsOf(java, slug) }, method, status),
          ]).toEqual([
            method,
            status,
            !(slug === "notices" && method === "post" && status === "403"),
          ]),
        ),
      );
      expect(Object.keys(java.components.securitySchemes ?? {})).toHaveLength(1);
      expect(java.components.securitySchemes).toEqual(typescript.components.securitySchemes);
      expect(java.tags.find((tag) => (tag as { name: string }).name === slug)).toEqual(
        typescript.tags.find((tag) => (tag as { name: string }).name === slug),
      );
    },
  );

  it("the schemas of the ten too, and there is no schema that neither has", async () => {
    const java = (await served()).components.schemas;
    const theirs = schemasWithoutFiles({
      ...(await linked()).components.schemas,
      ...Object.fromEntries(
        Object.entries((await guarded()).components.schemas).filter(([name]) => name !== "Caller"),
      ),
      ...Object.assign(
        {},
        ...Object.entries(TYPESCRIPT).map(
          ([slug, describe]) => asJson(describe(`/${slug}`)).schemas,
        ),
      ),
    });

    // The TypeScript member is a Zod schema somebody wrote, and Zod describes a
    // field with what was noted on it. This one is read from a document, and is
    // described by the rules it is held to, as the Rust service's is.
    const noted = ["x-formation-references", "description"];
    const unnoted = (value: Json): Json =>
      Array.isArray(value)
        ? value.map(unnoted)
        : value !== null && typeof value === "object"
          ? Object.fromEntries(
              Object.entries(value)
                .filter(([name]) => !noted.includes(name))
                .map(([name, held]) => [name, unnoted(held)]),
            )
          : value;
    const members = ["Member", "MemberInput", "MemberPatch", "MemberWithoutKey"];

    expect(java).toEqual({
      ...theirs,
      ...Object.fromEntries(members.map((name) => [name, unnoted(theirs[name] ?? null)])),
    });
    expect(members.every((name) => JSON.stringify(theirs[name]).includes(noted[0] ?? ""))).toBe(
      true,
    );
  });

  it("on one line, as JSON, from the file the project is reviewed by", async () => {
    const answer = await (await inMemory.service())("/openapi.json");
    const file = readFileSync(
      new URL("../src/main/resources/openapi.json", import.meta.url),
      "utf8",
    );

    expect(answer.headers.get("content-type")).toBe("application/json");
    expect(await answer.text()).toBe(JSON.stringify(JSON.parse(file)));
  });
});

describe("where the Java description differs, by name", () => {
  it("a write that lost a race: a write here holds its record, and never loses one", async () => {
    const part = (slug: string, document: Document): Part => ({
      tag: null,
      schemas: {},
      paths: pathsOf(document, slug),
    });
    const document = await served();

    expect(answers(asJson(TYPESCRIPT["orders"]?.("/orders")), "patch", "409")).toBe(true);
    ["patch", "put", "delete"].forEach((method) => {
      expect(answers(part("orders", document), method, "409")).toBe(false);
      expect(answers(part("orders", document), method, "412")).toBe(true);
    });
    // Being pointed at is another matter, and is said.
    expect(answers(part("teams", document), "delete", "409")).toBe(true);
  });

  it("no file of records, said of none of its routes", async () => {
    expect(JSON.stringify(asJson(TYPESCRIPT["orders"]?.("/orders")))).toContain("text/csv");
    expect(JSON.stringify(await served())).not.toMatch(/csv|a file/i);
  });

  // No document says these of any of the services: it has the routes there
  // are, and these are what is answered where there is none.
  it("nothing of a method there is no route for, or of an address", async () => {
    const ask = await inMemory.service();
    const refused = await ask("/orders", { method: "DELETE" });

    expect([refused.status, refused.headers.get("allow")?.split(/, ?/).sort()]).toEqual([
      405,
      ["GET", "POST"],
    ]);
    expect(await (await ask("/nowhere")).text()).toBe('{"error":"not_found"}');
    expect(JSON.stringify(await served())).not.toContain('"405"');
  });
});
