import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { Client, Pool } from "pg";
import { afterAll, describe, expect, it, onTestFinished } from "vitest";

import {
  createBookRoutes,
  createPostgresBookRepository,
} from "../../golden-api/src/generated/books";
import {
  createDeviceRoutes,
  createPostgresDeviceRepository,
} from "../../golden-api/src/generated/devices";
import {
  createOrderRoutes,
  createPostgresOrderRepository,
} from "../../golden-api/src/generated/orders";
import {
  createPostgresProductRepository,
  createProductRoutes,
} from "../../golden-api/src/generated/products";
import {
  createPostgresSeatRepository,
  createSeatRoutes,
} from "../../golden-api/src/generated/seats";
import { createPostgresTagRepository, createTagRoutes } from "../../golden-api/src/generated/tags";
import type { Json } from "../../golden-rust/spec/agreement";
import { RESOURCES, bodiesFor, sentAs } from "../../golden-rust/spec/agreement";
import type { Ask } from "../../golden-rust/spec/serving";
import { DATABASE_URL, inHono, send } from "../../golden-rust/spec/serving";
import {
  createOddityRoutes,
  createPostgresOddityRepository,
} from "../../golden-rust/typescript/oddities";
import { JAR, JAVA, dropSchemas, javaServiceOn, queried, schemaIn } from "./service";

// What the Java service leaves in Postgres, looked at there and not through
// its own answers: the rows beside the TypeScript service's for the same
// requests, the table after somebody has tried to break out of a statement,
// and what the program does on a database that is not ready.
//
// `agreement.test.ts` fails on CI where no server is named, for this file too.

const orders = RESOURCES.find((resource) => resource.slug === "orders");

if (orders === undefined) throw new Error("the fixtures are missing");

const order = orders.example.create as Readonly<Record<string, Json>>;

/** The rows of a schema's orders by key, every column as Postgres holds it, to the microsecond. */
const rowsIn = async (url: string): Promise<ReadonlyMap<string, unknown>> => {
  const { rows } = await queried(url, (client) =>
    client.query<{ id: string; row: unknown }>(
      `select "id"::text as "id", to_jsonb("orders") - 'id' as "row" from "orders" order by "id"`,
    ),
  );

  return new Map(rows.map(({ id, row }) => [id, row]));
};

const idAt = (location: string | null): string => location?.split("/").at(-1) ?? "";

const GOLDEN = "../../golden-api/src/generated";
const RUST = "../../golden-rust/typescript";

/** Where the TypeScript projects say what each table is: one at a time, and those of a project that ties or guards its own at once. */
const TABLES: readonly string[] = [
  ...["orders", "products", "books", "devices", "seats", "tags"].map(
    (slug) => `${GOLDEN}/${slug}/table.sql`,
  ),
  ...["oddities", "visits", "tokens"].map((slug) => `${RUST}/${slug}/table.sql`),
  "../../golden-api/linked/migrations/0001_create_tables.sql",
  "../guarded/migrations/0001_create_tables.sql",
];

const tablesOf = (path: string): string => readFileSync(new URL(path, import.meta.url), "utf8");

/** Each resource a client writes a field of, as the TypeScript service serves it from Postgres. */
const SERVED = {
  orders: (pool: Pool) => createOrderRoutes(createPostgresOrderRepository(pool)),
  products: (pool: Pool) => createProductRoutes(createPostgresProductRepository(pool)),
  books: (pool: Pool) => createBookRoutes(createPostgresBookRepository(pool)),
  devices: (pool: Pool) => createDeviceRoutes(createPostgresDeviceRepository(pool)),
  seats: (pool: Pool) => createSeatRoutes(createPostgresSeatRepository(pool)),
  tags: (pool: Pool) => createTagRoutes(createPostgresTagRepository(pool)),
  oddities: (pool: Pool) => createOddityRoutes(createPostgresOddityRepository(pool)),
} as const;

type Served = keyof typeof SERVED;

/** The TypeScript service over a schema of its own, in the table its own project makes. */
const typescriptOn = async (url: string, slug: Served = "orders"): Promise<Ask> => {
  const pool = new Pool({ connectionString: url });

  onTestFinished(() => pool.end());
  await pool.query(tablesOf(TABLES.find((path) => path.includes(`/${slug}/`)) ?? ""));
  return inHono(`/${slug}`, SERVED[slug](pool));
};

const inTurn = <T, R>(items: readonly T[], run: (item: T) => Promise<R>): Promise<readonly R[]> =>
  items.reduce<Promise<readonly R[]>>(
    async (before, item) => [...(await before), await run(item)],
    Promise.resolve([]),
  );

type Ran = Readonly<{ code: number | null; said: string }>;

/** The program itself, as it is deployed: the jar, its arguments, and its environment. */
const run = (
  args: readonly string[],
  environment: Readonly<Record<string, string>>,
  settings: readonly string[] = [],
): Promise<Ran> =>
  new Promise((resolve, reject) => {
    const { DATABASE_URL: _, ...inherited } = process.env;
    const child = spawn(JAVA, [...settings, "-jar", JAR, ...args], {
      env: { ...inherited, ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const said: string[] = [];

    // One that serves where it should have refused is not left running.
    onTestFinished(() => void child.kill());
    child.stdout.on("data", (chunk: Buffer) => said.push(chunk.toString("utf8")));
    child.stderr.on("data", (chunk: Buffer) => said.push(chunk.toString("utf8")));
    child.once("error", reject);
    child.once("close", (code) => resolve({ code, said: said.join("") }));
  });

const MIGRATE = "--spring.profiles.active=migrate";

describe.skipIf(DATABASE_URL === undefined)("in Postgres, the Java service", () => {
  const server = DATABASE_URL ?? "";

  afterAll(() => dropSchemas(server));

  it("makes the tables the TypeScript projects make, column for column and rule for rule", async () => {
    const [java, typescript] = [await schemaIn(server), await schemaIn(server)];
    const shape = (url: string): Promise<unknown> =>
      queried(url, async (client) => ({
        columns: (
          await client.query(
            `select table_name, column_name, data_type, is_nullable, column_default,
                    is_identity, identity_generation
             from information_schema.columns
             where table_schema = current_schema() and table_name not like 'databasechangelog%'
             order by table_name collate "C", ordinal_position`,
          )
        ).rows,
        rules: (
          await client.query(
            `select conrelid::regclass::text as "table", conname,
                    replace(pg_get_constraintdef(oid), current_schema() || '.', '') as "rule"
             from pg_constraint
             where connamespace = current_schema()::regnamespace
               and conrelid::regclass::text not like 'databasechangelog%'
             order by 1, conname collate "C"`,
          )
        ).rows,
        indexes: (
          await client.query(
            `select tablename, indexname, replace(indexdef, current_schema() || '.', '') as "index"
             from pg_indexes
             where schemaname = current_schema() and tablename not like 'databasechangelog%'
             order by tablename collate "C", indexname collate "C"`,
          )
        ).rows,
      }));

    await javaServiceOn(java.url);
    await queried(typescript.url, (client) =>
      inTurn(TABLES, (path) => client.query(tablesOf(path))),
    );

    const made = (await shape(java.url)) as Readonly<{
      columns: readonly Readonly<{ table_name: string }>[];
      rules: readonly Readonly<{ rule: string }>[];
      indexes: readonly unknown[];
    }>;

    expect(new Set(made.columns.map((column) => column.table_name)).size).toBe(19);
    expect(made.rules.filter(({ rule }) => rule.startsWith("FOREIGN KEY"))).toHaveLength(6);
    expect(made.indexes.length).toBeGreaterThan(19);
    expect(made).toEqual(await shape(typescript.url));
  });

  it.each(Object.keys(SERVED) as readonly Served[])(
    "%s: a row written over by every body both take is the TypeScript service's row",
    async (slug) => {
      const resource = RESOURCES.find((each) => each.slug === slug);

      if (resource === undefined) throw new Error("the fixtures are missing");

      const [java, typescript] = [await schemaIn(server), await schemaIn(server)];
      const services = [await javaServiceOn(java.url), await typescriptOn(typescript.url, slug)];
      const [mine, theirs] = await Promise.all(
        services.map((ask) =>
          send(ask, "POST", `/${slug}`, JSON.stringify(resource.example.create)),
        ),
      );
      // What each server fills for itself is its own: the names, as columns have them.
      const own = resource.made.map((name) => name.replace(/[A-Z]/g, "_$&").toLowerCase());
      const client = async (url: string): Promise<Client> => {
        const connected = new Client({ connectionString: url });

        await connected.connect();
        onTestFinished(() => connected.end());
        return connected;
      };
      const held = [await client(java.url), await client(typescript.url)];
      const rows = (): Promise<readonly unknown[]> =>
        Promise.all(
          held.map(
            async (each) =>
              (
                await each.query<{ row: unknown }>(
                  `select to_jsonb("${slug}") - $1::text[] as "row" from "${slug}"`,
                  [own],
                )
              ).rows,
          ),
        );

      expect([mine?.status, theirs?.status]).toEqual([201, 201]);

      const taken = (
        await inTurn(bodiesFor(resource).map(sentAs), async (body) => {
          const [one, other] = await Promise.all([
            send(services[0] as Ask, "PUT", mine?.location ?? "", body),
            send(services[1] as Ask, "PUT", theirs?.location ?? "", body),
          ]);
          const [here, there] = await rows();

          expect([one.status, body]).toEqual([other.status, body]);
          expect(here, body).toEqual(there);
          expect(here).toHaveLength(1);
          return one.status;
        })
      ).filter((status) => status === 200);

      expect(taken.length).toBeGreaterThan(5);
    },
  );

  it("reads nothing it is sent as SQL where records point at each other", async () => {
    const { url } = await schemaIn(server);
    const ask = await javaServiceOn(url);
    const [team, badge] = [
      await send(ask, "POST", "/teams", '{"name":"Night shift"}'),
      await send(ask, "POST", "/badges", '{"code":"B-7","colour":"green"}'),
    ];
    const member = { name: "Ada", teamId: idAt(team.location), mentorId: null };
    const made = await send(
      ask,
      "POST",
      "/members",
      JSON.stringify({ ...member, badgeCode: "B-7" }),
    );
    const members = (): Promise<readonly unknown[]> =>
      queried(url, async (client) => (await client.query('select * from "members"')).rows);
    const before = await members();
    const BREAKS = [
      '\'; drop table "members"; --',
      "B-7' or '1'='1",
      'B-7\'); delete from "members"; --',
      ":key",
      "$1",
      "members_badge_code_fkey",
    ];

    expect([team.status, badge.status, made.status, before.length]).toEqual([201, 201, 201, 1]);

    const answers = await inTurn(BREAKS, async (text) => {
      const said = encodeURIComponent(text);
      const status = async (method: string, path: string, put?: object): Promise<string> => {
        const body = put === undefined ? undefined : JSON.stringify({ ...member, ...put });
        const answer = await send(ask, method, path, body);
        const { total, issues } = (answer.body ?? {}) as {
          total?: number;
          issues?: readonly { path: string; message: string }[];
        };

        return [answer.status, total ?? issues?.map((each) => `${each.path}: ${each.message}`)]
          .filter((each) => each !== undefined)
          .join(" ");
      };

      return [
        await status("GET", `/members?badgeCode=${said}`),
        await status("GET", `/members?badgeCode.contains=${said}`),
        await status("GET", `/members?teamId=${said}`),
        await status("GET", `/members?deskNumber=${said}`),
        await status("POST", "/members", { badgeCode: text }),
        await status("PATCH", made.location ?? "", { badgeCode: text }),
        await status("POST", "/members", { teamId: text }),
        await status("DELETE", `/badges/${said}`),
      ];
    });
    const [first] = answers;

    // The same for each, whatever is in it: values that are nobody's key.
    expect(first?.slice(0, 2)).toEqual(["200 0", "200 0"]);
    expect(first?.slice(4, 6)).toEqual(
      Array(2).fill("422 badgeCode: There is no badge with this key"),
    );
    expect(first?.[7]).toBe("404");
    answers.forEach((answer) => expect(answer).toEqual(first));
    expect(await members()).toEqual(before);
  });

  it("stores the row the TypeScript service stores, for every body both take", async () => {
    const [java, typescript] = [await schemaIn(server), await schemaIn(server)];
    const services = [await javaServiceOn(java.url), await typescriptOn(typescript.url)] as const;
    const bodies = [
      ...bodiesFor(orders).map(sentAs),
      // What a record does not show and a row holds: the microseconds, and
      // which way the last of them was rounded.
      ...[
        "2030-01-18T09:30:00.123456Z",
        "2030-01-18T09:30:00.1234565Z",
        "2030-01-18T09:30:00.1234575Z",
        "1969-12-31T23:59:59.999999Z",
        "0001-01-01T00:00:00.000001Z",
        "9999-12-31T23:59:59.999999Z",
      ].map((placedAt) => JSON.stringify({ ...order, placedAt })),
      JSON.stringify({
        ...order,
        notes: "'\"\\ \u00e9 \ud83d\ude00 \u2028 $1 :notes ?",
        metadata: { "a'\"\\": [1.5, -0.25, 1e21, 1e-7, 123456789012345680000, null, true, ""] },
      }),
    ];
    const made = (
      await inTurn(bodies, async (body) => {
        const [one, other] = await Promise.all(
          services.map((ask) => send(ask, "POST", "/orders", body)),
        );

        expect(one?.status, body).toBe(other?.status);
        return one?.status === 201
          ? [{ body, java: idAt(one.location), typescript: idAt(other?.location ?? null) }]
          : [];
      })
    ).flat();
    const compared = async (): Promise<void> => {
      const [mine, theirs] = [await rowsIn(java.url), await rowsIn(typescript.url)];

      expect(mine.size).toBe(made.length);
      made.forEach((each) => {
        expect(mine.get(each.java), each.body).toBeDefined();
        expect(mine.get(each.java), each.body).toEqual(theirs.get(each.typescript));
      });
    };

    expect(made.length).toBeGreaterThan(100);
    await compared();

    // And written over: each by what the next was made with, and then revised.
    await inTurn(made, async (each) => {
      const next = made[(made.indexOf(each) + 1) % made.length]?.body ?? "";
      const revised = JSON.stringify({ notes: null, discount: 12.5, priority: 2 });

      await inTurn(
        [
          ["PUT", next],
          ["PATCH", revised],
        ] as const,
        async ([method, body]) => {
          const [one, other] = await Promise.all([
            send(services[0], method, `/orders/${each.java}`, body),
            send(services[1], method, `/orders/${each.typescript}`, body),
          ]);

          expect([one.status, method, body]).toEqual([other.status, method, body]);
          // The last pair is left as the PUT left it, so that both are looked at.
          return one.status;
        },
      );
      return undefined;
    });
    await compared();
  });

  it("reads nothing it is sent as SQL: not a filter, a sort, a cursor, a key or a record", async () => {
    const { url } = await schemaIn(server);
    const ask = await javaServiceOn(url);
    const created = await send(ask, "POST", "/orders", JSON.stringify(order));
    const before = await rowsIn(url);
    const hex = (held: readonly Json[]): string =>
      Buffer.from(JSON.stringify(held), "utf8").toString("hex");
    const BREAKS = [
      '\'; drop table "orders"; --',
      "' or '1'='1",
      '" or true; delete from "orders"; --',
      '\') or true) ; update "orders" set "notes" = \'x\'; --',
      '"id"; drop table "orders"',
      "currency desc; drop table orders",
      "\\'; drop table orders; --",
    ];

    expect(created.status).toBe(201);
    expect(before.size).toBe(1);

    const answers = await inTurn(BREAKS, async (text) => {
      const said = encodeURIComponent(text);
      const status = async (path: string, method = "GET"): Promise<number | string> => {
        const answer = await send(ask, method, path);
        const total = (answer.body as { total?: number } | undefined)?.total;

        return total === undefined ? answer.status : `${answer.status}, ${total}`;
      };

      return [
        await status(`/orders?currency=${said}`),
        await status(`/orders?notes=${said}`),
        await status(`/orders?reference.contains=${said}`),
        await status(`/orders?placedAt.from=${said}`),
        await status(`/orders?${said}=1`),
        await status(`/orders?sort=${said}`),
        await status(`/orders?sort=-${said}`),
        await status(`/orders?limit=${said}`),
        await status(`/orders?after=${said}`),
        // A cursor as the service writes one, with this for the place it holds.
        await status(
          `/orders?sort=currency&after=${hex(["currency", idAt(created.location), text])}`,
        ),
        await status(`/orders?after=${hex([null, text])}`),
        await status(`/orders?after=${hex([text, idAt(created.location)])}`),
        await status(`/orders/${said}`),
        await status(`/orders/${said}`, "DELETE"),
      ];
    });

    answers.forEach((answer) =>
      expect(answer).toEqual([
        ...Array<string>(3).fill("200, 0"),
        422,
        422,
        422,
        422,
        "200, 1",
        422,
        "200, 1",
        422,
        422,
        404,
        404,
      ]),
    );
    expect(await rowsIn(url)).toEqual(before);

    // Kept as text, where it is a value.
    await inTurn(BREAKS, async (text) => {
      const kept = await send(ask, "POST", "/orders", JSON.stringify({ ...order, notes: text }));
      const row = (await rowsIn(url)).get(idAt(kept.location)) as { notes: string } | undefined;

      expect(row?.notes).toBe(text);
    });
    expect((await rowsIn(url)).size).toBe(1 + BREAKS.length);
  });

  it("does not start on a database that is behind, says what to run, and that is what to run", async () => {
    const { url } = await schemaIn(server);
    const environment = { DATABASE_URL: url };
    const history = (): Promise<unknown> =>
      queried(url, async (client) => (await client.query("select * from databasechangelog")).rows);
    const refused = await run(["--server.port=0"], environment);

    expect(refused.code).toBe(1);
    expect(refused.said).toContain("The database is behind: it has not had 0001_create_tables.");
    expect(refused.said).toContain(MIGRATE);
    expect(refused.said).not.toContain("\tat ");
    await expect(history()).rejects.toThrow("does not exist");

    // Told where Liquibase would ask whether to send its maker an account of
    // the run. Nobody may be asked.
    const asked: string[] = [];
    const maker = createServer((request, answer) => {
      asked.push(request.url ?? "");
      answer.end();
    });

    await new Promise<void>((resolve) => maker.listen(0, "127.0.0.1", resolve));
    onTestFinished(() => void maker.close());

    const migrated = await run([MIGRATE], environment, [
      `-Dliquibase.analytics.configEndpointUrl=http://127.0.0.1:${(maker.address() as AddressInfo).port}/`,
    ]);

    expect([migrated.code, asked]).toEqual([0, []]);

    const before = await history();

    // Run again, it finds nothing to do.
    expect((await run([MIGRATE], environment)).code).toBe(0);
    expect(await history()).toEqual(before);
    expect((await send(await javaServiceOn(url), "GET", "/orders")).body).toEqual({
      items: [],
      total: 0,
    });
  });

  it("says which setting is missing, and nothing of the one it cannot read", async () => {
    // Unset, a service keeps its records in memory. A migration has nothing to
    // do there, and set to nothing it is a setting that did not arrive.
    const unset = await run([MIGRATE], {});
    const empty = await run(["--server.port=0"], { DATABASE_URL: "" });
    const wrong = await run(["--server.port=0"], { DATABASE_URL: "postgres://a:hunter2@h:x/d" });

    expect(unset.code).toBe(1);
    expect(unset.said).toContain("DATABASE_URL is not set");
    expect(empty.code).toBe(1);
    expect(empty.said).toContain("DATABASE_URL");
    expect(wrong.code).toBe(1);
    expect(wrong.said).toContain("DATABASE_URL is not the address of a Postgres database.");
    expect(wrong.said).not.toContain("hunter2");
  });
});
