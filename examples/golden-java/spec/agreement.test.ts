import { afterAll, describe, expect, it } from "vitest";

import type { Json, Written } from "../../golden-rust/spec/agreement";
import {
  RESOURCES,
  agreesOnBodies,
  agreesOnRanges,
  agreesOnRecords,
  findsNothingInABlank,
  holdsToVersions,
  losesNoRevise,
  saidOf,
} from "../../golden-rust/spec/agreement";
import { typescript as linkedInTypescript } from "../../golden-rust/spec/journeys";
import type { Ask } from "../../golden-rust/spec/serving";
import { DATABASE_URL, send } from "../../golden-rust/spec/serving";
import { UNREAD, dropSchemas, inMemory, inPostgres, isBuilt } from "./service";

// The Java service, asked what the Rust one is asked and held to the same
// answers: the TypeScript service's, generated from the same schema. The cases
// are the ones in `examples/golden-rust/spec/agreement.ts`, which says what
// each is for. `rust` in them is the service under test, which here is Java.
//
// Every resource the Rust service has is asked. Not asked, because this target
// does not write it yet and refuses it by name: files of records as CSV.
//
// All of it is asked twice: with the records in memory, and in the Postgres
// server `GOLDEN_DATABASE_URL` names, in the table Liquibase made. The
// TypeScript side is in memory both times. What the two leave in a table is
// compared in `postgres.test.ts`.
//
// Where the two do differ, the difference is at the end of this file, by name,
// with what each side says and why.

const orders = RESOURCES.find((resource) => resource.slug === "orders");

if (orders === undefined) throw new Error("the fixtures are missing");

/** An order as the cases about writing want one: a field to write, and four changes that do not meet. */
const written: Written = {
  ...orders,
  field: "notes",
  changes: (round) => ({
    notes: `notes ${round}`,
    priority: (round % 3) + 1,
    currency: ["USD", "EUR", "GBP"][round % 3] ?? "USD",
    reference: `reference ${round}`,
  }),
};

const products = RESOURCES.find((resource) => resource.slug === "products");

if (products === undefined) throw new Error("the fixtures are missing");

/** And a product, whose key is the client's own and which the server stamps. */
const shelved: Written = {
  ...products,
  field: "name",
  changes: (round) => ({
    name: `name ${round}`,
    stock: round,
    status: round % 2 === 0 ? "live" : "retired",
    tags: [`round ${round}`],
  }),
};

const order = orders.example.create as Readonly<Record<string, Json>>;

/** Where the Java service keeps what it is sent: always in memory, and in Postgres where a server is named. */
const STORAGES = [inMemory, ...(DATABASE_URL === undefined ? [] : [inPostgres(DATABASE_URL)])];

if (DATABASE_URL === undefined) {
  console.warn("Nothing was asked of Postgres: GOLDEN_DATABASE_URL is not set.");
}

afterAll(() => (DATABASE_URL === undefined ? undefined : dropSchemas(DATABASE_URL)));

describe("the Java service", () => {
  it("is built: `./gradlew bootJar` made the service this spec asks", () => {
    // Said as a failure and not as a skip: a run that asked nothing of the
    // Java service must not read as one that found it in agreement.
    expect(isBuilt()).toBe(true);
  });

  it("is asked on a Postgres server too, wherever CI is", () => {
    // Without one the in-memory repository alone is asked, which is right on
    // a laptop and would be a silent hole on CI.
    if (process.env["CI"] !== undefined) expect(DATABASE_URL).toBeDefined();
    expect(STORAGES.length).toBe(DATABASE_URL === undefined ? 1 : 2);
  });
});

describe.each(STORAGES)("answers as the TypeScript one does, $name", (storage) => {
  describe.each(RESOURCES)("$slug", (resource) => {
    agreesOnRecords(storage, resource);
    agreesOnRanges(storage, resource);
  });

  findsNothingInABlank(storage, orders);

  describe.each([written, shelved])("$slug, written over", (resource) => {
    losesNoRevise(storage, resource);
    holdsToVersions(storage, resource);
  });
});

describe.each(STORAGES)("a request's body, $name", (storage) => {
  agreesOnBodies(
    {
      service: storage.service,
      heard: storage.heard,
      // It takes no file of records yet, and does not say it does.
      takes: "Send a record as JSON, with Content-Type: application/json.",
    },
    orders,
  );
});

/** One body sent to both, and what each says of it. */
const both = async (
  body: string,
  service: () => Promise<Ask> = inMemory.service,
): Promise<Readonly<{ typescript: string; java: string }>> => ({
  typescript: saidOf(await send(orders.typescript(), "POST", "/orders", body)),
  java: saidOf(await send(await service(), "POST", "/orders", body)),
});

/** What a service makes of an order with something put in it, as the text it answers in. */
const stored = async (ask: Ask, put: Readonly<Record<string, Json>>): Promise<string> => {
  const created = await send(ask, "POST", "/orders", JSON.stringify({ ...order, ...put }));

  if (created.status !== 201) return String(created.status);

  // Read again, and as text: what is asked is how the service spells what it kept.
  return (await ask(created.location ?? "")).text();
};

describe.each(STORAGES)("where Java itself would answer otherwise, $name", ({ service }) => {
  const javaService = service;

  it("writes a number as JavaScript does, and not as Java", async () => {
    const body = JSON.stringify({ ...order, metadata: 0 }).replace(
      '"metadata":0',
      '"metadata":[1.0,2E2,-0.0,1e21,123456789012345678901,1e-7,5e-324,2e23]',
    );
    const spelled = async (ask: Ask): Promise<string | undefined> => {
      const created = await send(ask, "POST", "/orders", body);

      return /"metadata":(\[.*?\])/.exec(await (await ask(created.location ?? "")).text())?.[1];
    };

    expect(await spelled(await javaService())).toBe(
      "[1,200,0,1e+21,123456789012345680000,1e-7,5e-324,2e+23]",
    );
    expect(await spelled(orders.typescript())).toBe(await spelled(await javaService()));
  });

  it("reads a body no Java parser takes by default: too deep, too large a number, half a pair", async () => {
    // The Rust service answers each of these another way (its own spec says
    // how). Here the parser's limits are lifted, and the rules answer.
    const deep = (levels: number): string =>
      JSON.stringify({ ...order, metadata: 0 }).replace(
        '"metadata":0',
        `"metadata":${"[".repeat(levels)}${"]".repeat(levels)}`,
      );
    const bodies = [
      deep(63),
      deep(64),
      deep(1_001),
      deep(40_000),
      JSON.stringify(order).replace('"discount":3.5', '"discount":1e400'),
      JSON.stringify({ ...order, notes: "a\ud800b" }),
    ];
    const answers = await Promise.all(bodies.map((body) => both(body, javaService)));

    expect(answers.map(({ java }) => java)).toEqual(answers.map(({ typescript }) => typescript));
    expect(answers.map(({ java }) => java.slice(0, 3))).toEqual(["201", ...Array(5).fill("422")]);
  });

  it("keeps a point in time to the millisecond a database would, however it rounds", async () => {
    const SENT = [
      "2030-01-18T09:30:00Z",
      "2030-01-18T09:30:00.1239995Z",
      // Half a microsecond that a double holds as a little less.
      "2030-01-18T09:30:00.1259995Z",
      "2030-01-18T09:30:00.9999996Z",
      "0001-01-01T00:00:00Z",
      "9999-12-31T23:59:59.9999994Z",
      "9999-12-31T23:59:59.9999995Z",
    ];
    const held = async (ask: Ask): Promise<readonly (string | undefined)[]> =>
      Promise.all(
        SENT.map(
          async (placedAt) =>
            /"placedAt":"(.*?)"/.exec(await stored(ask, { placedAt }))?.[1] ?? "refused",
        ),
      );

    expect(await held(await javaService())).toEqual([
      "2030-01-18T09:30:00.000Z",
      "2030-01-18T09:30:00.124Z",
      "2030-01-18T09:30:00.125Z",
      "2030-01-18T09:30:01.000Z",
      "0001-01-01T00:00:00.000Z",
      "9999-12-31T23:59:59.999Z",
      "refused",
    ]);
    expect(await held(orders.typescript())).toEqual(await held(await javaService()));
  });

  it("takes for a URL what a browser does, where java.net.URI goes by an older standard", async () => {
    const TAKEN = [
      "http://example.com/a b",
      "http://example.com/?q=|",
      "HTTP:\\\\example.com",
      " http://example.com/a\nb ",
      "http://127.1",
      "http://[::1]:80",
      "http://\u2603.example",
      "http://xn--bcher-kva.example",
      "data:,x",
      "foo://",
    ];
    const REFUSED = [
      "http://",
      "http://a b",
      "http://256.1.1.1",
      "http://1.2.3.4.5",
      "http://a.com:65536",
      "http://[::1",
      "http://xn--a",
      "http://a%2fb",
      "example.com",
    ];
    const customer = order["customer"] as Readonly<Record<string, Json>>;
    const kept = (ask: Ask): Promise<readonly string[]> =>
      Promise.all(
        [...TAKEN, ...REFUSED].map(async (website) => {
          const text = await stored(ask, { customer: { ...customer, website } });

          return text === "422" ? text : (/"website":(".*?[^\\]")/.exec(text)?.[1] ?? "");
        }),
      );
    const java = await kept(await javaService());

    expect(java).toEqual([
      ...TAKEN.map((url) => JSON.stringify(url.trim().replace("\n", ""))),
      ...REFUSED.map(() => "422"),
    ]);
    expect(await kept(orders.typescript())).toEqual(java);
  });
});

/** What the cases about differences ask: none of them is about where a record is kept. */
const javaService = inMemory.service;

describe("where the Java service differs, by name", () => {
  // Pinned from both sides, so that a change on either is a failing case here
  // and a line to take out of this list.

  it("a value of the wrong type that has a length: Zod says so twice, Java once", async () => {
    // As Rust. Zod asks text how long it is before it knows it wanted a list.
    expect(await both(JSON.stringify({ ...order, lines: "" }))).toEqual({
      typescript:
        '422 {"error":"invalid","issues":[{"path":"lines","message":"Invalid input: expected array, received string"},{"path":"lines","message":"Add at least 1 item"}]}',
      java: '422 {"error":"invalid","issues":[{"path":"lines","message":"Invalid input: expected array, received string"}]}',
    });
  });

  it("a record's fields come in the schema's order, and in memory TypeScript's come as they were put", async () => {
    // A Java record has its components in one order. The TypeScript repository
    // hands back the object its validator built, which puts a field that may
    // be null after the rest. JSON gives the order no meaning.
    const names = async (ask: Ask): Promise<readonly string[]> =>
      Object.keys(JSON.parse(await stored(ask, {})) as object);
    const java = await names(await javaService());

    expect(java).toEqual(["id", ...Object.keys(order)]);
    expect(await names(orders.typescript())).not.toEqual(java);
    expect([...(await names(orders.typescript()))].sort()).toEqual([...java].sort());
  });

  it("no files of records: a list is JSON whatever is asked for, and a CSV body is not read", async () => {
    const asked = async (ask: Ask): Promise<readonly unknown[]> => {
      const list = await ask("/orders", { headers: { accept: "text/csv" } });
      const sent = await ask("/orders", {
        method: "POST",
        headers: { "content-type": "text/csv" },
        body: "notes\nx",
      });

      return [list.headers.get("content-type"), list.headers.get("vary"), sent.status];
    };

    expect(await asked(orders.typescript())).toEqual(["text/csv; charset=utf-8", "Accept", 422]);
    // With one kind of answer there is nothing for a cache to tell apart.
    expect(await asked(await javaService())).toEqual(["application/json", null, 415]);
  });

  it("no id on an answer to a write: it is what an audit goes by, and there is none yet", async () => {
    const id = async (ask: Ask): Promise<boolean> =>
      (await ask("/orders", { method: "POST" })).headers.has("x-request-id");

    expect([await id(orders.typescript()), await id(await javaService())]).toEqual([true, false]);
  });

  it("an address no route is for: Hono's words, and the service's own", async () => {
    // Those with a semicolon are Spring's own way of reading an address, which
    // drops what follows one. The service refuses them before it is asked.
    const PATHS = [
      "/orders/",
      "/orders/a/b",
      "/nowhere",
      "/orders;x=1",
      "/orders%3Bx=1",
      "/orders%3bx=1",
      "/orders/%61bc/x",
    ];
    const said = (ask: Ask): Promise<readonly string[]> =>
      Promise.all(PATHS.map(async (path) => saidOf(await send(ask, "GET", path))));

    expect(await said(orders.typescript())).toEqual(PATHS.map(() => '404 "404 Not Found"'));
    expect(await said(await javaService())).toEqual(PATHS.map(() => '404 {"error":"not_found"}'));
  });

  it("an address that spells no text: no record is there, whatever is done at it", async () => {
    // Hono hands the segment on as it came, and the body of a replace is then
    // held to a key it could not have. Tomcat refuses the address before the
    // service is asked. Nothing is stored by either.
    const said = (ask: Ask): Promise<readonly string[]> =>
      Promise.all(
        UNREAD.flatMap((address) =>
          ["GET", "DELETE", "PATCH", "PUT"].map(async (method) => {
            const body = ["PATCH", "PUT"].includes(method)
              ? JSON.stringify(products.example.replace)
              : undefined;

            return `${method} ${(await send(ask, method, `/products/${address}`, body)).status}`;
          }),
        ),
      );
    const each = (replaced: number): readonly string[] =>
      UNREAD.flatMap(() => ["GET 404", "DELETE 404", "PATCH 404", `PUT ${replaced}`]);

    expect(await said(products.typescript())).toEqual(each(422));
    expect(await said(await javaService())).toEqual(each(404));
  });

  it("a semicolon in a key, written as itself: an address no record is at", async () => {
    // Encoded, as `encodeURIComponent` and every generated client write it, it
    // is a character of the key to each of them. As itself it is one to Hono
    // still, and starts a parameter to what Spring stands on.
    const asked = async (ask: Ask): Promise<readonly (number | string | null)[]> => {
      const made = await send(ask, "POST", "/badges", '{"code":"B;7","colour":"red"}');

      return [
        made.location,
        (await send(ask, "GET", "/badges/B%3B7")).status,
        (await send(ask, "GET", "/badges/B%3b7")).status,
        (await send(ask, "GET", "/badges/B;7")).status,
        (await send(ask, "GET", "/badges/B")).status,
      ];
    };

    expect(await asked(linkedInTypescript())).toEqual(["/badges/B%3B7", 200, 200, 200, 404]);
    expect(await asked(await javaService())).toEqual(["/badges/B%3B7", 200, 200, 404, 404]);
  });

  it("a letter of a route written as its code: the route to Hono, and no address of this service", async () => {
    // Hono decodes a path before it looks for its route, and so does Spring. A
    // rule in front that goes by the address as it was sent would have been
    // shown another one, so here such an address is refused before Spring sees
    // it. That Hono serves it is the TypeScript side's to change.
    const asked = async (ask: Ask): Promise<readonly (number | string | null)[]> => {
      const made = await send(ask, "POST", "/badges", '{"code":"abc","colour":"red"}');

      return [
        made.status,
        (await send(ask, "GET", "/%62adges")).status,
        (await send(ask, "GET", "/%62adges/abc")).status,
        (await send(ask, "POST", "/%62adges", '{"code":"abd","colour":"red"}')).location,
        // What was stored by that, asked at the address there is.
        (await send(ask, "GET", "/badges/abd")).status,
        // A letter of the key is the key's, however it is written.
        (await send(ask, "GET", "/badges/%61bc")).status,
        (await send(ask, "DELETE", "/%62adges/abc")).status,
        (await send(ask, "GET", "/badges/abc")).status,
      ];
    };

    expect(await asked(linkedInTypescript())).toEqual([
      ...[201, 200, 200, "/badges/abd", 200, 200],
      ...[204, 404],
    ]);

    const java = await javaService();

    expect(await asked(java)).toEqual([201, 404, 404, null, 404, 200, 404, 200]);
    // Every resource's, and the description's, which has an address of one part.
    expect(
      await Promise.all(
        ["/openapi.json", "/%6Fpenapi.json", "/%6Frders", "/%6Dembers/x"].map(async (path) =>
          saidOf(await send(java, "GET", path)),
        ),
      ),
    ).toEqual([
      expect.stringMatching(/^200\b/),
      ...Array.from({ length: 3 }, () => '404 {"error":"not_found"}'),
    ]);
  });

  it("a method a path has no route for: no such route to Hono, not allowed to Spring", async () => {
    const asked = async (ask: Ask, method: string): Promise<readonly [number, string | null]> => {
      const answer = await ask("/orders", { method });

      return [answer.status, answer.headers.get("allow")];
    };
    const java = await javaService();

    expect(await asked(orders.typescript(), "DELETE")).toEqual([404, null]);
    const [status, allowed] = await asked(java, "DELETE");

    // In an order Spring takes from a set.
    expect([status, allowed?.split(/, ?/).sort()]).toEqual([405, ["GET", "POST"]]);
    expect((await asked(orders.typescript(), "OPTIONS"))[0]).toBe(404);
    expect((await asked(java, "OPTIONS"))[0]).toBe(200);
  });
});
