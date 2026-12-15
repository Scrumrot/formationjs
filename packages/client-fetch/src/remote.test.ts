import type { RemoteRoutes } from "@formationjs/core";
import { resourceFromForm } from "@formationjs/resource";
import { emitWebKit } from "@formationjs/server-kit";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { fetchAdapter } from "./emit-client.js";

// A client for an API formation did not write, run against one. What it sends
// and what it makes of the answer is the whole of what it is for, and neither
// is seen by reading the module that was emitted.

const operations = ["list", "read", "create", "update", "delete"] as const;

const adapt = (routes: RemoteRoutes) => {
  const derived = resourceFromForm(
    {
      name: "Contact",
      fields: ["id", "email"].map((name) => ({
        path: [name],
        label: name,
        optional: false,
        nullable: false,
        shape: { kind: "string" as const },
      })),
      diagnostics: [],
    },
    { operations: operations.filter((operation) => routes[operation] !== undefined) },
  );

  if (derived.kind === "failed") throw new Error("resource did not derive");

  const kit = emitWebKit({
    resource: derived.value,
    schemaModule: "schema",
    schemaExport: "contactSchema",
    schemaOrigin: "generated",
  });

  return fetchAdapter({ resource: derived.value, server: kit.binding, routes });
};

type Answer = Readonly<{ status: number; body?: unknown }>;
type Client = Readonly<Record<string, (...given: readonly unknown[]) => Promise<unknown>>>;

/** The emitted client over an API that always answers the same, and what it was sent. */
const over = async (routes: RemoteRoutes, answer: Answer) => {
  const sent: string[] = [];
  const { outputText } = ts.transpileModule(adapt(routes).files[0]?.content ?? "", {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });
  const module = (await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
  )) as Readonly<{ createContactClient: (options: unknown) => Client }>;
  const client = module.createContactClient({
    url: "https://crm.example.com/v2/people/",
    fetch: (url: string, init: RequestInit) => {
      sent.push(`${String(init.method)} ${url.replace("https://crm.example.com/v2", "")}`);

      return Promise.resolve(
        new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
          status: answer.status,
        }),
      );
    },
  });

  return { client, sent };
};

const ada = { id: "1", email: "ada@example.com" };
const bo = { id: "2", email: "bo@example.com" };
const ok = { statuses: [200], record: undefined };
const list = {
  statuses: [200],
  items: "data",
  total: "count",
  paging: { kind: "page", page: "page", size: "per_page", first: 1 },
  parameters: [],
} as const;
const routes: RemoteRoutes = {
  collection: "/people",
  list,
  read: ok,
  create: { statuses: [200, 201], record: "data" },
  update: { ...ok, method: "PATCH" },
  delete: { statuses: [200, 204] },
};

describe("a client for somebody else's routes", () => {
  it("asks for a page by its number, and unwraps what comes back", async () => {
    const { client, sent } = await over(routes, {
      status: 200,
      body: { data: [ada], count: 41 },
    });

    expect(await client["list"]?.({ limit: 20, offset: 40 })).toEqual({
      kind: "ok",
      page: { items: [ada], total: 41 },
    });
    await client["list"]?.();
    expect(sent).toEqual(["GET /people?per_page=20&page=3", "GET /people"]);
  });

  it("asks by offset under the API's own names", async () => {
    const { client, sent } = await over(
      { ...routes, list: { ...list, paging: { kind: "offset", limit: "take", offset: "skip" } } },
      { status: 200, body: { data: [], count: 0 } },
    );

    await client["list"]?.({ limit: 5, offset: 10 });
    expect(sent).toEqual(["GET /people?take=5&skip=10"]);
  });

  it("counts a list that does not count itself, as far as it has been seen", async () => {
    const uncounted: RemoteRoutes = {
      ...routes,
      list: {
        statuses: [200],
        items: undefined,
        paging: { kind: "page", page: "page", size: "size", first: 1, most: 2 },
        parameters: [],
      },
    };
    const full = await over(uncounted, { status: 200, body: [ada, bo] });
    const short = await over(uncounted, { status: 200, body: [ada] });
    const page = (items: readonly unknown[], total: number) => ({
      kind: "ok",
      page: { items, total },
    });

    // Twenty asked for and two the most there are: two is a full page and not the end.
    expect(await full.client["list"]?.({ limit: 20, offset: 2 })).toEqual(page([ada, bo], 5));
    expect(full.sent).toEqual(["GET /people?size=2&page=2"]);
    expect(await short.client["list"]?.({ limit: 20, offset: 2 })).toEqual(page([ada], 3));
    expect(adapt(uncounted).calls?.uncounted).toBe(true);
    expect(adapt(routes).calls?.uncounted).toBeUndefined();
  });

  it("cuts the page itself out of a list that only comes whole", async () => {
    const { client, sent } = await over(
      {
        ...routes,
        list: { statuses: [200], items: undefined, paging: { kind: "whole" }, parameters: [] },
      },
      { status: 200, body: [ada, bo] },
    );

    expect(await client["list"]?.({ limit: 1, offset: 1 })).toEqual({
      kind: "ok",
      page: { items: [bo], total: 2 },
    });
    expect(sent).toEqual(["GET /people"]);
  });

  it("takes a record from where each operation holds it, under any status it documents", async () => {
    const made = await over(routes, { status: 201, body: { data: ada } });
    const changed = await over(routes, { status: 200, body: ada });

    expect(await made.client["create"]?.(ada)).toEqual({ kind: "created", record: ada });
    expect(await changed.client["update"]?.("a/b", ada)).toEqual({
      kind: "replaced",
      record: ada,
    });
    expect(changed.sent).toEqual(["PATCH /people/a%2Fb"]);
  });

  it.each([
    ["read", 404, undefined, { kind: "not_found" }],
    ["read", 401, undefined, { kind: "unauthenticated" }],
    ["list", 403, undefined, { kind: "forbidden" }],
    ["create", 409, undefined, { kind: "conflict" }],
    ["remove", 200, undefined, { kind: "removed" }],
    ["remove", 500, undefined, { kind: "unexpected", status: 500 }],
    // A 200 that does not hold what the document says it does.
    ["list", 200, { data: [ada] }, { kind: "unexpected", status: 200 }],
    ["read", 200, [ada], { kind: "unexpected", status: 200 }],
    [
      "create",
      400,
      { detail: "That address is taken." },
      { kind: "invalid", issues: [{ path: "", message: "That address is taken." }] },
    ],
    [
      "update",
      422,
      undefined,
      { kind: "invalid", issues: [{ path: "", message: "The API did not accept this." }] },
    ],
  ])("%s answered %i is a reply to switch on", async (method, status, body, expected) => {
    const { client } = await over(routes, { status, body });
    const given = method === "list" ? [{}] : ["1", {}];

    expect(await client[method]?.(...given)).toEqual(expected);
  });

  it("offers no filter, no order and no revise, and tells a page every answer", () => {
    const adapted = adapt(routes);

    expect(adapted.calls?.filter).toBeUndefined();
    expect(adapted.calls?.sort).toBeUndefined();
    expect(adapted.publicTypes).not.toContain("ContactPatch");
    expect(adapted.files[0]?.content).not.toMatch(/revise|Revise|ContactSort|ContactFilter/);
    expect(adapted.calls?.methods.list?.others).toEqual([
      "unauthenticated",
      "forbidden",
      "unreachable",
      "unexpected",
    ]);
  });
});
