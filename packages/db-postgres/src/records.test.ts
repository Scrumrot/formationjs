import { PGlite } from "@electric-sql/pglite";
import type { FieldNode, FieldShape } from "@formationjs/core";
import type {
  Access,
  RecordRules,
  RecordsStated,
  Resource,
  ResourceOptions,
} from "@formationjs/resource";
import {
  referenceTarget,
  referrersAmong,
  resolveRecords,
  resourceFromForm,
} from "@formationjs/resource";
import { emitServerKit } from "@formationjs/server-kit";
import ts from "typescript";
import { afterAll, describe, expect, it } from "vitest";

import { emitTable, postgresAdapter } from "./index.js";

// Which records a caller is given, asked of the two repositories themselves,
// running: the one that holds its records in memory and the one that holds
// them in Postgres (PGlite, in process), each generated here from the same
// resource and rules and put through the same questions.
//
// A created project's own tests ask the same through its routes, for the
// resources it happens to have. Here is what those do not reach: a place in a
// list that nobody was handed, a record that points at one of its own kind,
// and a key its client chooses under a field that names a hidden record.
// And that the two repositories answer alike, which nothing else holds for a
// rule: the routes are written to one type and never learn which they have.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Pick<FieldNode, "optional" | "readOnly" | "references" | "caller">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const uuid: FieldShape = { kind: "string", format: "uuid" };
const names: FieldShape = { kind: "array", of: text };
const author = field("author", text, { readOnly: true, caller: "creator" });

const made = (
  name: string,
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") {
    throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
  }

  return outcome.value;
};

const threadFields = [field("title", text), field("members", names), author];
const messageFields = [
  field("body", text),
  field("threadId", uuid, { references: { resource: "Thread" } }),
  // A message that answers another: a field that points at its own resource.
  field("replyTo", uuid, { optional: true, references: { resource: "Message" } }),
  author,
];
const labelFields = [
  field("code", text),
  field("threadId", uuid, { references: { resource: "Thread" } }),
];

/**
 * One resource of a scene: what it is, the rules it is generated under, and
 * the name its repository goes by in the tests (`as`).
 */
type Cast<Name extends string> = Readonly<{
  as: Name;
  name: string;
  fields: readonly FieldNode[];
  options?: Pick<ResourceOptions, "key" | "plural">;
  rules: RecordRules;
}>;

const signedIn = (resource: Resource): Access =>
  Object.fromEntries(resource.operations.map((operation) => [operation, { kind: "signed-in" }]));

/**
 * The resources of a scene, each read twice, as a project reads each of its
 * own: once to be pointed at, and again when what points at it is known. What
 * points at a resource is not in its own schema, and a thread that nothing
 * pointed at would have nobody to answer whether a caller is given one.
 *
 * In the order given, which has each resource after the ones it points at.
 */
const resourcesOf = (cast: readonly Cast<string>[]): readonly Resource[] => {
  const first = cast.reduce<readonly Resource[]>(
    (done, one) =>
      done.concat(
        made(one.name, one.fields, {
          ...one.options,
          others: done.map((other) => referenceTarget(other)),
        }),
      ),
    [],
  );
  const pointing = referrersAmong(first);

  return cast.map((one) =>
    made(one.name, one.fields, {
      ...one.options,
      others: first
        .filter((other) => other.name !== one.name)
        .map((other) => referenceTarget(other)),
      referrers: pointing.filter((held) => held.to === one.name).map((held) => held.referrer),
    }),
  );
};

/** The files a resource is generated as, under its rules: the kit's and the database's. */
const filesOf = (
  resource: Resource,
  stated: readonly RecordsStated[],
): ReadonlyMap<string, string> => {
  const resolved = resolveRecords(
    {
      resource,
      rules: stated.find((other) => other.resource.name === resource.name)?.rules,
      access: signedIn(resource),
    },
    stated.filter((other) => other.resource.name !== resource.name),
  );

  if (resolved.kind === "refused") {
    throw new Error(resolved.problems.map((problem) => problem.message).join("; "));
  }

  const kit = emitServerKit({
    resource,
    schemaModule: "schema",
    schemaExport: "schema",
    schemaOrigin: "generated",
    guard: {
      access: signedIn(resource),
      challenge: "Bearer",
      ...(resolved.records === undefined ? {} : { records: resolved.records }),
    },
  });

  return new Map(
    [...kit.files, ...postgresAdapter({ resource, server: kit.binding }).files].map((file) => [
      file.path,
      file.content,
    ]),
  );
};

/** A generated module, run: its types are all it imports, and those go with the types. */
const run = async (source: string): Promise<Readonly<Record<string, unknown>>> => {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  });

  return (await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(outputText)}`
  )) as Readonly<Record<string, unknown>>;
};

type Row = Readonly<Record<string, unknown>>;
type Answer = Readonly<{ kind: string; record?: Row; field?: string; refusal?: unknown }>;
type Change = (current: Row) => Promise<Row>;

/** A repository as these tests ask it: every method is told who is calling first. */
type Repository = Readonly<{
  list: (
    subject: string,
    query: Row,
  ) => Promise<Readonly<{ items: readonly Row[]; total: number }>>;
  read: (subject: string, key: string) => Promise<Row | undefined>;
  create: (subject: string, input: Row) => Promise<Answer>;
  createAll: (subject: string, inputs: readonly Row[]) => Promise<Row>;
  revise: (subject: string, key: string, change: Change) => Promise<Answer>;
  remove: (subject: string, key: string, parting?: Change) => Promise<Answer>;
  seenBy?: (subject: string, key: string) => boolean;
}>;

type World<Name extends string> = Readonly<Record<Name, Repository>>;

/** What a Postgres repository is handed: all of a client it asks for. */
type Client = Readonly<{
  query: (text: string, values?: unknown[]) => Promise<Readonly<{ rows: unknown[] }>>;
}>;

/**
 * The client one repository of a scene is handed, in place of the database:
 * how a test gets between two of its statements, which is the only place a
 * write of somebody else's can land. `world` is the scene's repositories,
 * the untouched ones, to make that write with.
 */
type Tapped<Name extends string> = (as: Name, database: Client, world: () => World<Name>) => Client;

const databases: PGlite[] = [];

afterAll(() => Promise.all(databases.map((database) => database.close())));

const factory = async (
  files: ReadonlyMap<string, string>,
  path: string,
  name: string,
): Promise<(options: unknown) => Repository> =>
  (await run(files.get(path) ?? ""))[name] as (options: unknown) => Repository;

/**
 * A scene: some resources and their rules, generated once, and a way to
 * stand up its repositories over nothing, in memory and in Postgres. Each
 * test stands up its own, so no test reads what another wrote.
 */
const sceneOf = <const Name extends string>(
  cast: readonly Cast<Name>[],
): Readonly<{
  files: Readonly<Record<Name, ReadonlyMap<string, string>>>;
  memory: () => Promise<World<Name>>;
  postgres: (tapped?: Tapped<Name>) => Promise<World<Name>>;
}> => {
  const resources = resourcesOf(cast);
  const stated: readonly RecordsStated[] = resources.map((resource, at) => ({
    resource,
    rules: cast[at]?.rules,
  }));
  const parts = cast.flatMap((one, at) => {
    const resource = resources[at];

    return resource === undefined
      ? []
      : [{ as: one.as, resource, files: filesOf(resource, stated) }];
  });
  const asOf = (name: string): Name | undefined => cast.find((one) => one.name === name)?.as;

  return {
    files: Object.fromEntries(parts.map((part) => [part.as, part.files])) as Readonly<
      Record<Name, ReadonlyMap<string, string>>
    >,
    // Each after the ones it points at, which it is handed a way to ask: who
    // is given a record of theirs is the answer of their repository.
    memory: () =>
      parts.reduce<Promise<World<Name>>>(
        async (soFar, { as, resource, files }) => {
          const done = await soFar;
          const seen = Object.fromEntries(
            resource.references
              .filter((reference) => reference.to.name !== resource.name)
              .map((reference) => {
                const target = asOf(reference.to.name);

                return [
                  reference.field,
                  (subject: string, key: string): boolean =>
                    (target === undefined ? undefined : done[target]?.seenBy?.(subject, key)) ??
                    false,
                ];
              }),
          );

          return {
            ...done,
            [as]: (await factory(files, "repository.ts", `createMemory${resource.name}Repository`))(
              { seen },
            ),
          };
        },
        Promise.resolve({} as World<Name>),
      ),
    postgres: async (tapped = (_as, database) => database) => {
      const database = new PGlite();

      databases.push(database);
      await database.exec(parts.map(({ resource }) => emitTable(resource).content).join("\n"));

      const makers = await Promise.all(
        parts.map(async ({ as, resource, files }) => ({
          as,
          make: await factory(
            files,
            "repository.postgres.ts",
            `createPostgres${resource.name}Repository`,
          ),
        })),
      );
      const untouched = Object.fromEntries(
        makers.map(({ as, make }) => [as, make(database)]),
      ) as World<Name>;

      return Object.fromEntries(
        makers.map(({ as, make }) => [as, make(tapped(as, database, () => untouched))]),
      ) as World<Name>;
    },
  };
};

// Threads for the callers their list names, messages for whoever is given
// their thread, each its maker's to change. And a record whose key its client
// chooses, which is every caller's to see but names a thread that is not.
const MESSAGING = sceneOf([
  {
    as: "threads",
    name: "Thread",
    fields: threadFields,
    rules: { read: "members", write: "author" },
  },
  {
    as: "messages",
    name: "Message",
    fields: messageFields,
    rules: { read: "threadId", write: "author" },
  },
  {
    as: "labels",
    name: "Label",
    fields: labelFields,
    options: { key: "code" },
    rules: { read: "all", write: "all" },
  },
]);

// The same two with nothing said of who may change one: whoever is given a
// record may. A remove is then handed nothing to ask, and what keeps it to
// its caller's records is its statement alone.
const OPEN = sceneOf([
  {
    as: "threads",
    name: "Thread",
    fields: threadFields,
    rules: { read: "members", write: "all" },
  },
  {
    as: "messages",
    name: "Message",
    fields: messageFields,
    rules: { read: "threadId", write: "all" },
  },
]);

// A record with a key its client chooses that names one of its own kind and
// then a thread: two fields a write can be wrong in, the first of them one a
// record may fill with its own key.
const FOLDERS = sceneOf([
  {
    as: "threads",
    name: "Thread",
    fields: threadFields,
    rules: { read: "members", write: "author" },
  },
  {
    as: "folders",
    name: "Folder",
    fields: [
      field("code", text),
      field("parent", text, { optional: true, references: { resource: "Folder" } }),
      field("threadId", uuid, { references: { resource: "Thread" } }),
    ],
    options: { key: "code" },
    rules: { read: "all", write: "all" },
  },
]);

/**
 * Threads whose table has the name a statement gives one of its own steps,
 * and a reaction to a message: whether its caller is given the message is
 * asked of the message's thread, two tables off.
 */
const tabled = (plural: string) =>
  sceneOf([
    {
      as: "threads",
      name: "Thread",
      fields: threadFields,
      options: { plural },
      rules: { read: "members", write: "author" },
    },
    {
      as: "messages",
      name: "Message",
      fields: messageFields,
      rules: { read: "threadId", write: "author" },
    },
    {
      as: "reactions",
      name: "Reaction",
      fields: [
        field("id", uuid),
        field("messageId", uuid, { references: { resource: "Message" } }),
      ],
      options: { key: "id" },
      rules: { read: "all", write: "all" },
    },
  ]);

const WORLDS = {
  memory: () => MESSAGING.memory(),
  postgres: () => MESSAGING.postgres(),
};
const TABLED = { Sent: tabled("Sent"), Refused: tabled("Refused") };

const ADA = "ada";
const GRACE = "grace";
const CAROL = "carol";
// A key no record has, written as one: a uuid nobody minted.
const NOWHERE = "00000000-0000-4000-8000-000000000000";
// The keys every uuid is between.
const FIRST = "00000000-0000-0000-0000-000000000000";
const LAST = "ffffffff-ffff-ffff-ffff-ffffffffffff";

const keyOf = (answer: Answer): string => {
  if (answer.kind !== "created") throw new Error(`not created: ${JSON.stringify(answer)}`);

  return String(answer.record?.["id"]);
};

/**
 * A repository of records every caller may read, as its list and its read
 * are asked: as nobody. Only a method that does something with who is asking
 * is handed them (`asksWho`), so these two take what they always took.
 */
const open = (
  repository: Repository,
): Readonly<{
  list: (query: Row) => Promise<Readonly<{ items: readonly Row[]; total: number }>>;
  read: (key: string) => Promise<Row | undefined>;
}> =>
  repository as unknown as Readonly<{
    list: (query: Row) => Promise<Readonly<{ items: readonly Row[]; total: number }>>;
    read: (key: string) => Promise<Row | undefined>;
  }>;

const write =
  (input: Row): Change =>
  async () => ({ kind: "write", input });
const never: Change = async () => {
  throw new Error("asked about a record its caller is not given");
};

/** Ada's thread with a message in it, and Grace's with one in it. */
const peopled = async (
  world: World<"threads" | "messages">,
): Promise<Readonly<{ hers: string; theirs: string; said: string; unheard: string }>> => {
  const hers = keyOf(await world.threads.create(ADA, { title: "plans", members: [ADA] }));
  const theirs = keyOf(await world.threads.create(GRACE, { title: "plans", members: [GRACE] }));

  return {
    hers,
    theirs,
    said: keyOf(await world.messages.create(ADA, { body: "hello", threadId: hers })),
    unheard: keyOf(await world.messages.create(GRACE, { body: "hello", threadId: theirs })),
  };
};

const ALL = { limit: 100, offset: 0 };
/** Every way these tests list: whole, a page, narrowed to what the hidden record holds, each order, and on from a place. */
const QUERIES: readonly Row[] = [
  ALL,
  { limit: 1, offset: 0 },
  { limit: 1, offset: 1 },
  { ...ALL, filter: { title: "plans" } },
  { ...ALL, filter: { body: "hello" } },
  { ...ALL, sort: { by: "id", descending: false } },
  { ...ALL, sort: { by: "id", descending: true } },
  { ...ALL, sort: { by: "author", descending: true } },
  // A place nobody was handed: before every key there is.
  { ...ALL, after: { id: FIRST } },
  { ...ALL, sort: { by: "id", descending: true }, after: { id: LAST } },
];

/**
 * A list in one order, read on from a place nobody was handed: before
 * everything there is, and after everything, read backwards. A place holds
 * the value the list is ordered by and the key, and each order reads on by a
 * comparison of its own, so each is one more statement that has to say whose
 * the rows are.
 */
const forged = (by: string, low: unknown, high: unknown): readonly Row[] => [
  { ...ALL, sort: { by, descending: false }, after: { id: FIRST, [by]: low } },
  { ...ALL, sort: { by, descending: true }, after: { id: LAST, [by]: high } },
];
const THREAD_QUERIES = [...QUERIES, ...forged("title", "", "~"), ...forged("author", "", "~")];
const MESSAGE_QUERIES = [
  ...QUERIES,
  ...forged("body", "", "~"),
  ...forged("author", "", "~"),
  ...forged("threadId", FIRST, LAST),
];

describe.each(["memory", "postgres"] as const)("which records a caller is given, in %s", (kind) => {
  it("lists what a caller is given and counts only that, however the list is asked for", async () => {
    const world = await WORLDS[kind]();
    const hers = keyOf(await world.threads.create(ADA, { title: "plans", members: [ADA] }));
    const said = keyOf(await world.messages.create(ADA, { body: "hello", threadId: hers }));
    const listed = (): Promise<readonly unknown[]> =>
      Promise.all([
        ...THREAD_QUERIES.map((query) => world.threads.list(ADA, query)),
        ...MESSAGE_QUERIES.map((query) => world.messages.list(ADA, query)),
      ]);
    const before = await listed();

    // Somebody else's thread, and a message in it: holding the same title and
    // the same body, so a filter that counted them would count one more.
    const theirs = keyOf(await world.threads.create(GRACE, { title: "plans", members: [GRACE] }));

    await world.messages.create(GRACE, { body: "hello", threadId: theirs });

    // Not one answer differs for there being records that are not hers.
    expect(await listed()).toEqual(before);
    expect(await world.threads.list(ADA, ALL)).toMatchObject({ total: 1, items: [{ id: hers }] });
    expect(await world.messages.list(ADA, ALL)).toMatchObject({ total: 1, items: [{ id: said }] });
    // And they are there, to whom they are for.
    expect(await world.threads.list(GRACE, ALL)).toMatchObject({
      total: 1,
      items: [{ id: theirs }],
    });
  });

  it("answers for a record that is not theirs as it does for one there is not", async () => {
    const world = await WORLDS[kind]();
    const { hers, theirs, unheard } = await peopled(world);
    const asked = (key: string, inThread: string): Promise<readonly unknown[]> =>
      Promise.all([
        world.threads.read(ADA, key),
        world.threads.revise(ADA, key, never),
        world.threads.remove(ADA, key, never),
        world.messages.create(ADA, { body: "let me in", threadId: inThread }),
        world.messages.createAll(ADA, [
          { body: "first", threadId: hers },
          { body: "let me in", threadId: inThread },
        ]),
      ]);

    expect(await asked(theirs, theirs)).toEqual(await asked(NOWHERE, NOWHERE));
    expect(await asked(theirs, theirs)).toEqual([
      undefined,
      { kind: "missing" },
      { kind: "missing" },
      { kind: "dangling", field: "threadId" },
      { kind: "refused", refusals: [{ index: 1, kind: "dangling", field: "threadId" }] },
    ]);
    // A message in a thread that is not theirs is not theirs either, to read,
    // to change or to remove; and nothing was changed by the asking.
    expect(await world.messages.read(ADA, unheard)).toBeUndefined();
    expect(await world.messages.revise(ADA, unheard, never)).toEqual({ kind: "missing" });
    expect(await world.messages.remove(ADA, unheard, never)).toEqual({ kind: "missing" });
    expect(await world.messages.read(GRACE, unheard)).toMatchObject({ body: "hello" });
    expect(await world.messages.list(ADA, ALL)).toMatchObject({ total: 1 });
  });

  it("gives a message to whoever is given its thread, as soon as they are and no longer", async () => {
    const world = await WORLDS[kind]();
    const { hers, said } = await peopled(world);

    expect(await world.messages.read(GRACE, said)).toBeUndefined();

    await world.threads.revise(ADA, hers, write({ title: "plans", members: [ADA, GRACE] }));

    // Nothing of the message was written: who is given it is asked of the
    // thread each time.
    expect(await world.messages.read(GRACE, said)).toMatchObject({ body: "hello" });
    expect(await world.messages.list(GRACE, ALL)).toMatchObject({ total: 2 });

    await world.threads.revise(ADA, hers, write({ title: "plans", members: [ADA] }));

    expect(await world.messages.read(GRACE, said)).toBeUndefined();
    expect(await world.messages.list(GRACE, ALL)).toMatchObject({ total: 1 });
  });

  it("refuses a write that would point a record at one its caller is not given, of its own kind too", async () => {
    const world = await WORLDS[kind]();
    const { hers, theirs, said, unheard } = await peopled(world);
    const answering = (replyTo: string): Row => ({
      body: "and another thing",
      threadId: hers,
      replyTo,
    });

    // A message that answers one she was never shown, as one that answers nothing there is.
    expect(await world.messages.create(ADA, answering(unheard))).toEqual({
      kind: "dangling",
      field: "replyTo",
    });
    expect(await world.messages.create(ADA, answering(NOWHERE))).toEqual({
      kind: "dangling",
      field: "replyTo",
    });
    expect(await world.messages.create(ADA, answering(said))).toMatchObject({ kind: "created" });
    // Moved there after it was made: the same answer, and the record is as it was.
    expect(await world.messages.revise(ADA, said, write(answering(unheard)))).toEqual({
      kind: "dangling",
      field: "replyTo",
    });
    expect(
      await world.messages.revise(ADA, said, write({ body: "hello", threadId: theirs })),
    ).toEqual({ kind: "dangling", field: "threadId" });
    expect(await world.messages.read(ADA, said)).toMatchObject({ body: "hello", threadId: hers });
    // Both wrong at once: the first field in the record's own order is the
    // one named, by either repository.
    expect(
      await world.messages.create(ADA, { body: "both", threadId: theirs, replyTo: unheard }),
    ).toEqual({ kind: "dangling", field: "threadId" });
  });

  it("writes who made a record from who is calling, whatever the input says", async () => {
    const world = await WORLDS[kind]();
    const made = await world.threads.create(ADA, {
      title: "plans",
      members: [ADA],
      author: GRACE,
    });

    expect(made).toMatchObject({ kind: "created", record: { author: ADA } });

    // And a revise leaves it whose it was, whoever revises and whatever they send.
    const revised = await world.threads.revise(
      ADA,
      keyOf(made),
      write({ title: "plans", members: [ADA, GRACE], author: GRACE }),
    );

    expect(revised).toMatchObject({ kind: "revised", record: { author: ADA } });
    expect(
      await world.threads.revise(
        GRACE,
        keyOf(made),
        write({ title: "mine now", members: [GRACE] }),
      ),
    ).toMatchObject({ kind: "revised", record: { author: ADA, title: "mine now" } });
  });

  it("holds a subject as it is spelled: no folding, no trimming, and no pattern in it", async () => {
    const world = await WORLDS[kind]();
    const hers = keyOf(await world.threads.create(ADA, { title: "plans", members: [ADA] }));

    expect(
      await Promise.all(
        ["Ada", "ada ", " ada", "%", "ad_", "a%", "", "ada\u0301"].map((subject) =>
          world.threads.read(subject, hers),
        ),
      ),
    ).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(await world.threads.list("%", ALL)).toEqual({ items: [], total: 0 });
  });

  it("says a key its client chose is taken before it says anything of what the record names", async () => {
    const world = await WORLDS[kind]();
    const { hers, theirs } = await peopled(world);

    expect(await world.labels.create(ADA, { code: "a", threadId: hers })).toMatchObject({
      kind: "created",
    });
    expect(await world.labels.create(ADA, { code: "b", threadId: theirs })).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    expect(await world.labels.create(ADA, { code: "b", threadId: NOWHERE })).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    // A label is every caller's to see, so that its key is taken tells nobody
    // anything; and it is said the same whether the thread named is theirs,
    // somebody else's or nobody's.
    expect(
      await Promise.all(
        [hers, theirs, NOWHERE].map((threadId) =>
          world.labels.create(GRACE, { code: "a", threadId }),
        ),
      ),
    ).toEqual([{ kind: "conflict" }, { kind: "conflict" }, { kind: "conflict" }]);
    // Nothing was stored by a write that was refused.
    expect(await open(world.labels).list(ALL)).toMatchObject({ total: 1 });
    // A label can be moved only to a thread its mover is given.
    expect(await world.labels.revise(ADA, "a", write({ code: "a", threadId: theirs }))).toEqual({
      kind: "dangling",
      field: "threadId",
    });
  });

  it("answers alike for a list narrowed to a thread that is not theirs and to one there is not", async () => {
    const world = await WORLDS[kind]();
    const { theirs } = await peopled(world);
    const narrowed = (
      subject: string,
      threadId: string,
    ): Promise<Readonly<{ items: readonly Row[]; total: number }>> =>
      world.messages.list(subject, { ...ALL, filter: { threadId } });

    // A filter is a question about the record named, asked by anybody: one
    // that counted before it asked whose the rows are would say there is such
    // a thread, and how much is said in it.
    expect(await narrowed(ADA, theirs)).toEqual(await narrowed(ADA, NOWHERE));
    expect(await narrowed(ADA, theirs)).toEqual({ items: [], total: 0 });
    expect(await narrowed(GRACE, theirs)).toMatchObject({ total: 1 });
  });

  it("refuses a file whose record names a hidden record in the second field that could", async () => {
    const world = await WORLDS[kind]();
    const { hers, said, unheard } = await peopled(world);
    const filed = (replyTo: string): Promise<Row> =>
      world.messages.createAll(ADA, [{ body: "and another thing", threadId: hers, replyTo }]);

    // The first field that names a record is fine, so the answer is the
    // second's alone: a file asks about each of them for itself, and one
    // that asked whose the record is of the first only would store this.
    expect(await filed(unheard)).toEqual(await filed(NOWHERE));
    expect(await filed(unheard)).toEqual({
      kind: "refused",
      refusals: [{ index: 0, kind: "dangling", field: "replyTo" }],
    });
    expect(await world.messages.list(ADA, ALL)).toMatchObject({ total: 1 });
    expect(await filed(said)).toMatchObject({ kind: "created" });
    expect(await world.messages.list(ADA, ALL)).toMatchObject({ total: 2 });
  });

  it("shows the key a record holds to whoever is given the record, and no more of what it names", async () => {
    const world = await WORLDS[kind]();
    // A thread Carol is not on with a message in it, and one she is on, where
    // Ada answers that message.
    const closed = keyOf(
      await world.threads.create(ADA, { title: "plans", members: [ADA, GRACE] }),
    );
    const open = keyOf(await world.threads.create(ADA, { title: "plans", members: [ADA, CAROL] }));
    const first = keyOf(await world.messages.create(GRACE, { body: "hello", threadId: closed }));
    const answer = keyOf(
      await world.messages.create(ADA, { body: "as she said", threadId: open, replyTo: first }),
    );

    // The limit the README states, pinned: a record is handed over whole, and
    // a key in it is the key of a record whether or not its reader is given
    // that one. Carol learns that there is a message with this key.
    expect(await world.messages.read(CAROL, answer)).toMatchObject({ replyTo: first });
    expect(await world.messages.list(CAROL, ALL)).toMatchObject({
      total: 1,
      items: [{ id: answer, replyTo: first }],
    });
    // And that is all of it she gets: not the message, and no write of hers
    // that names it.
    expect(await world.messages.read(CAROL, first)).toBeUndefined();
    expect(
      await world.messages.create(CAROL, { body: "me too", threadId: open, replyTo: first }),
    ).toEqual({ kind: "dangling", field: "replyTo" });
  });

  it("does not ask again about a record a write leaves a field pointing at", async () => {
    const world = await WORLDS[kind]();
    const { hers, theirs, unheard } = await peopled(world);
    const other = keyOf(await world.threads.create(GRACE, { title: "more", members: [GRACE] }));

    await world.labels.create(GRACE, { code: "a", threadId: theirs });

    // A label is every caller's to change. The label showed Ada the thread's
    // key and she sends it back: she is naming nothing, and a rule that asked
    // would leave her unable to change anything else of the label either.
    expect(
      await world.labels.revise(ADA, "a", async (current) => ({
        kind: "write",
        input: { code: "a", threadId: current["threadId"] },
      })),
    ).toMatchObject({ kind: "revised", record: { threadId: theirs } });
    // In whatever case she sends it: a uuid is one key in either.
    expect(
      await world.labels.revise(ADA, "a", write({ code: "a", threadId: theirs.toUpperCase() })),
    ).toMatchObject({ kind: "revised" });
    // Moved, it is asked about as it always was.
    expect(await world.labels.revise(ADA, "a", write({ code: "a", threadId: other }))).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    expect(await world.labels.revise(ADA, "a", write({ code: "a", threadId: NOWHERE }))).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    expect(await open(world.labels).read("a")).toMatchObject({ threadId: theirs });

    // The same of a message that answers one in a thread its author has
    // since been taken off.
    const shared = keyOf(
      await world.threads.create(GRACE, { title: "shared", members: [GRACE, ADA] }),
    );
    const heard = keyOf(await world.messages.create(GRACE, { body: "hello", threadId: shared }));
    const answer = keyOf(
      await world.messages.create(ADA, { body: "yes", threadId: hers, replyTo: heard }),
    );

    await world.threads.revise(GRACE, shared, write({ title: "shared", members: [GRACE] }));

    expect(await world.messages.read(ADA, heard)).toBeUndefined();
    expect(
      await world.messages.revise(
        ADA,
        answer,
        write({ body: "yes, I said", threadId: hers, replyTo: heard }),
      ),
    ).toMatchObject({ kind: "revised", record: { body: "yes, I said", replyTo: heard } });
    expect(
      await world.messages.revise(
        ADA,
        answer,
        write({ body: "no", threadId: hers, replyTo: unheard }),
      ),
    ).toEqual({ kind: "dangling", field: "replyTo" });
    expect(await world.messages.read(ADA, answer)).toMatchObject({ body: "yes, I said" });
  });

  it.each([
    ["as it was", {}],
    ["answering nothing there is", { replyTo: NOWHERE }],
  ])(
    "answers a revise whose caller is taken off the thread while it decides as for a record there is not, the rest %s",
    async (_what, rest) => {
      const world = await WORLDS[kind]();
      const shared = keyOf(
        await world.threads.create(GRACE, { title: "shared", members: [GRACE, ADA] }),
      );
      const said = keyOf(await world.messages.create(ADA, { body: "hello", threadId: shared }));

      // Who is given a message is asked of its thread, and the thread changes
      // while `change` is deciding: the only place a write of somebody else's
      // can land, in memory. What was decided is then about a record that is
      // no longer its caller's, whatever else is wrong with it: not their
      // message is said before anything of what the write names, by both.
      expect(
        await world.messages.revise(ADA, said, async () => {
          await world.threads.revise(GRACE, shared, write({ title: "shared", members: [GRACE] }));

          return { kind: "write", input: { body: "changed", threadId: shared, ...rest } };
        }),
      ).toEqual({ kind: "missing" });
      expect(await world.messages.read(GRACE, said)).toMatchObject({ body: "hello" });
    },
  );

  it("answers a remove whose caller is taken off the thread while it decides as for a record there is not", async () => {
    const world = await WORLDS[kind]();
    const shared = keyOf(
      await world.threads.create(GRACE, { title: "shared", members: [GRACE, ADA] }),
    );
    const said = keyOf(await world.messages.create(ADA, { body: "hello", threadId: shared }));

    // As for the revise above, and with more to lose: `parting` says the
    // message may go, of the message as it was shown, and by the time it has
    // answered the thread no longer names its caller. Whether they are given
    // the record is asked again after `parting`, in memory by the same test
    // and in Postgres by the statement that deletes, and the message stays.
    expect(
      await world.messages.remove(ADA, said, async () => {
        await world.threads.revise(GRACE, shared, write({ title: "shared", members: [GRACE] }));

        return { kind: "remove", leave: {} };
      }),
    ).toEqual({ kind: "missing" });
    expect(await world.messages.read(GRACE, said)).toMatchObject({ body: "hello" });
    // And one whose caller is still on the thread goes, by the same way in.
    const kept = keyOf(await world.messages.create(GRACE, { body: "mine", threadId: shared }));

    expect(
      await world.messages.remove(GRACE, kept, async () => ({ kind: "remove", leave: {} })),
    ).toMatchObject({ kind: "removed" });
    expect(await world.messages.read(GRACE, kept)).toBeUndefined();
  });

  it("holds a name that begins with the mark of a byte order in a list, and not alone in the embedded Postgres", async () => {
    const world = await WORLDS[kind]();
    const marked = `\ufeff${ADA}`;
    const key = keyOf(await world.threads.create(marked, { title: "plans", members: [marked] }));
    const read = await world.threads.read(marked, key);

    // As an item of a list the name is held whole, by both, and is not the
    // name without the mark: the rule for reading is asked in the statement.
    expect(read).toMatchObject({ members: [marked] });
    expect(await world.threads.read(ADA, key)).toBeUndefined();
    // Alone in a column, the embedded Postgres hands it back without the
    // mark: its driver reads text as a file would be read, and takes U+FEFF
    // at the start for the mark of a byte order. The table holds it whole.
    // This is why a handler turns away a caller with such a name before it
    // asks a repository anything (`subjectOf`): whose a record is to change is
    // asked of the record as read. Should the driver come to keep the mark,
    // this line says so, and that refusal has lost its reason.
    expect(read?.["author"]).toBe(kind === "memory" ? marked : ADA);
  });

  it("removes only what its caller is given, where nothing says whose a record is to delete", async () => {
    const world = await OPEN[kind]();
    const { hers, theirs, said, unheard } = await peopled(world);

    // Handed nothing to ask: what keeps it to its caller's records is the
    // statement that deletes, or the map's own look, and nothing else.
    expect(await world.threads.remove(ADA, theirs)).toEqual({ kind: "missing" });
    expect(await world.messages.remove(ADA, unheard)).toEqual({ kind: "missing" });
    expect(await world.threads.remove(ADA, NOWHERE)).toEqual({ kind: "missing" });
    expect(await world.messages.read(GRACE, unheard)).toMatchObject({ body: "hello" });
    expect(await world.threads.read(GRACE, theirs)).toMatchObject({ title: "plans" });
    // And what is hers goes.
    expect(await world.messages.remove(ADA, said)).toMatchObject({ kind: "removed" });
    expect(await world.threads.remove(ADA, hers)).toMatchObject({ kind: "removed" });
    expect(await world.threads.list(GRACE, ALL)).toMatchObject({ total: 1 });
  });

  it("names the first field a write is wrong in, where that one may hold the record's own key", async () => {
    const world = await FOLDERS[kind]();
    const hers = keyOf(await world.threads.create(ADA, { title: "plans", members: [ADA] }));
    const theirs = keyOf(await world.threads.create(GRACE, { title: "plans", members: [GRACE] }));
    const parent = { kind: "dangling", field: "parent" };

    expect(await world.folders.create(ADA, { code: "a", threadId: hers })).toMatchObject({
      kind: "created",
    });
    // Wrong in both: a folder there is not, and a thread that is not hers or
    // is nobody's. The first in the record's order is the one named.
    expect(
      await Promise.all(
        [theirs, NOWHERE, hers].map((threadId) =>
          world.folders.create(ADA, { code: "b", parent: "zzz", threadId }),
        ),
      ),
    ).toEqual([parent, parent, parent]);
    expect(
      await Promise.all(
        [theirs, NOWHERE].map((threadId) =>
          world.folders.revise(ADA, "a", write({ code: "a", parent: "zzz", threadId })),
        ),
      ),
    ).toEqual([parent, parent]);
    // And a file of one says what a create of it says.
    expect(
      await world.folders.createAll(ADA, [{ code: "b", parent: "zzz", threadId: theirs }]),
    ).toEqual({ kind: "refused", refusals: [{ index: 0, kind: "dangling", field: "parent" }] });
    // Wrong only in the thread, it is the thread.
    expect(await world.folders.create(ADA, { code: "b", parent: "a", threadId: theirs })).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    // A folder may be its own parent, from the start or later: the record a
    // field names is then the one being written.
    expect(
      await world.folders.create(ADA, { code: "c", parent: "c", threadId: hers }),
    ).toMatchObject({ kind: "created" });
    expect(
      await world.folders.revise(ADA, "a", write({ code: "a", parent: "a", threadId: hers })),
    ).toMatchObject({ kind: "revised", record: { parent: "a" } });
    // Nothing was stored by a write that was refused.
    expect(await open(world.folders).list(ALL)).toMatchObject({ total: 2 });
  });

  it.each(["Sent", "Refused"] as const)(
    "stores a file of records that name one seen through a table called %s",
    async (plural) => {
      const world = await TABLED[plural][kind]();
      const { said, unheard } = await peopled(world);

      // A reaction names a message, and whether its sender is given the
      // message is asked of the message's thread. The statement that stores a
      // file calls its own steps "sent" and "refused", and read a table of
      // either name as the step: nobody was on any thread, to it.
      expect(
        await world.reactions.createAll(ADA, [
          { id: "00000000-0000-4000-8000-000000000001", messageId: said },
        ]),
      ).toMatchObject({ kind: "created" });
      expect(
        await world.reactions.createAll(ADA, [
          { id: "00000000-0000-4000-8000-000000000002", messageId: unheard },
        ]),
      ).toEqual({
        kind: "refused",
        refusals: [{ index: 0, kind: "dangling", field: "messageId" }],
      });
      expect(await open(world.reactions).list(ALL)).toMatchObject({ total: 1 });
    },
  );
});

describe("a write of somebody else's that lands between two statements of a revise or a remove", () => {
  // In Postgres a revise is three statements, and the last is the one that
  // writes; a remove that is handed something to ask is two, and the last is
  // the one that deletes. Whatever the earlier ones found, the last asks
  // again for itself: a rule read in one statement and acted on in the next
  // is acted on after it has changed. Each test here gets a write in just
  // before that statement, by handing one repository a client that makes it.
  const closing =
    (table: string, owner: string): Tapped<"threads" | "messages" | "labels"> =>
    (as, database, world) =>
      as !== table
        ? database
        : {
            query: async (text, values) => {
              // The owner takes everybody else off each thread called
              // "closing". Again on every such statement, which changes
              // nothing the second time.
              if (
                text.startsWith(`update "${table}"`) ||
                text.startsWith(`delete from "${table}"`)
              ) {
                const { items } = await world().threads.list(owner, {
                  ...ALL,
                  filter: { title: "closing" },
                });

                await Promise.all(
                  items.map((item) =>
                    world().threads.revise(
                      owner,
                      String(item["id"]),
                      write({ title: "closing", members: [owner] }),
                    ),
                  ),
                );
              }

              return database.query(text, values);
            },
          };

  it("does not point a record at one its caller was given when asked and is not when it is written", async () => {
    const world = await MESSAGING.postgres(closing("labels", ADA));
    const first = keyOf(await world.threads.create(GRACE, { title: "plans", members: [GRACE] }));
    const second = keyOf(
      await world.threads.create(ADA, { title: "closing", members: [ADA, GRACE] }),
    );

    await world.labels.create(GRACE, { code: "a", threadId: first });

    // Grace is given the second thread when the revise asks which field is
    // astray, and is not by the time it writes. The statement that writes
    // says so itself, and the revise, asked again, names the field.
    expect(await world.labels.revise(GRACE, "a", write({ code: "a", threadId: second }))).toEqual({
      kind: "dangling",
      field: "threadId",
    });
    expect(await world.threads.read(GRACE, second)).toBeUndefined();
    expect(await open(world.labels).read("a")).toMatchObject({ threadId: first });
  });

  it("does not write over a record its caller was given when it was read and is not when it is written", async () => {
    const world = await MESSAGING.postgres(closing("messages", GRACE));
    const shared = keyOf(
      await world.threads.create(GRACE, { title: "closing", members: [GRACE, ADA] }),
    );
    const said = keyOf(await world.messages.create(ADA, { body: "hello", threadId: shared }));

    expect(
      await world.messages.revise(ADA, said, write({ body: "changed", threadId: shared })),
    ).toEqual({ kind: "missing" });
    expect(await world.messages.read(GRACE, said)).toMatchObject({ body: "hello" });
  });

  it("does not delete a record its caller was given when it was read and is not when it is deleted", async () => {
    const world = await MESSAGING.postgres(closing("messages", GRACE));
    const shared = keyOf(
      await world.threads.create(GRACE, { title: "closing", members: [GRACE, ADA] }),
    );
    const said = keyOf(await world.messages.create(ADA, { body: "hello", threadId: shared }));

    // `parting` is shown the message and lets it go, and Ada is taken off its
    // thread before the delete is sent: nothing inside `parting` this time.
    expect(
      await world.messages.remove(ADA, said, async () => ({ kind: "remove", leave: {} })),
    ).toEqual({ kind: "missing" });
    expect(await world.messages.read(GRACE, said)).toMatchObject({ body: "hello" });
  });
});

describe("a repository whose records are not every caller's", () => {
  it("has no way to replace a record without reading it, in its type or in either module", () => {
    // `update` writes over a record by its key alone. Where a record may be
    // somebody else's, or may come to name one that is, every write goes by
    // `revise`, which is shown the record first.
    expect(MESSAGING.files.threads.get("repository.ts")).not.toMatch(/^ {2}update: /m);
    expect(MESSAGING.files.threads.get("repository.postgres.ts")).not.toContain("const UPDATE =");
    expect(MESSAGING.files.labels.get("repository.ts")).not.toMatch(/^ {2}update: /m);
    expect(MESSAGING.files.labels.get("repository.postgres.ts")).not.toContain("const UPDATE =");
  });

  it("is handed the caller as a parameter of their own, the last of each statement", () => {
    const source = MESSAGING.files.threads.get("repository.postgres.ts") ?? "";

    // After the key, after the version, and after everything a list is
    // narrowed and placed by: nothing that was numbered before there was a
    // caller is numbered differently for one, here or in the Rust that shares
    // these numbers.
    expect(source).toContain(
      'const READ = `select ${COLUMNS} from "threads" where "id" = $1 and $2::text = any("threads"."members")`;',
    );
    expect(source).toContain(
      'const REMOVE_HELD = `delete from "threads" where "id" = $1 and xmin::text = $2 and $3::text = any("threads"."members") returning "id"`;',
    );
    expect(MESSAGING.files.messages.get("repository.postgres.ts")).toContain(
      'const READ = `select ${COLUMNS} from "messages" where "id" = $1 and exists (select from "threads" as "formation:through" where "formation:through"."id" = "messages"."thread_id" and $2::text = any("formation:through"."members"))`;',
    );
  });

  it("keeps a remove that is handed nothing to ask to its caller's records, in the statement", () => {
    // Where nothing says whose a record is to delete, a remove may be asked
    // with no `parting`, and then runs one statement. The rule for reading
    // is in it, or that is a way to delete what one cannot see.
    expect(OPEN.files.threads.get("repository.postgres.ts")).toContain(
      'const REMOVE = `delete from "threads" where "id" = $1 and $2::text = any("threads"."members") returning "id"`;',
    );
    expect(OPEN.files.messages.get("repository.postgres.ts")).toContain(
      'const REMOVE = `delete from "messages" where "id" = $1 and exists (select from "threads" as "formation:through" where "formation:through"."id" = "messages"."thread_id" and $2::text = any("formation:through"."members")) returning "id"`;',
    );
    // Where a rule does say, there is no such statement to run: a remove is
    // always handed the question, and its type will not take one without.
    expect(MESSAGING.files.threads.get("repository.postgres.ts")).not.toContain("const REMOVE =");
    expect(MESSAGING.files.messages.get("repository.postgres.ts")).not.toContain("const REMOVE =");
    expect(MESSAGING.files.threads.get("repository.ts")).toContain(
      "parting: ThreadParting<Refusal>",
    );
    expect(OPEN.files.threads.get("repository.ts")).toContain("parting?: ThreadParting<Refusal>");
  });

  it("asks about a field a revise moves, and not about one it leaves, in the statement that writes", () => {
    // The row's own column beside the value: a field left as the row has it
    // passes unasked, and one that is moved is asked of the rule.
    expect(MESSAGING.files.labels.get("repository.postgres.ts")).toContain(
      'where "code" = $1 and xmin::text = $3 and ("labels"."thread_id" is not distinct from $2::uuid or ($2::uuid is null or exists (select from "threads" as "formation:seen" where "formation:seen"."id" = $2::uuid and $4::text = any("formation:seen"."members"))))',
    );
    // A create has no row to have left anything in: it is asked of every one.
    expect(MESSAGING.files.labels.get("repository.postgres.ts")).toMatch(
      /const CREATE = `insert into "labels"[^`]*\nselect [^`]*where \(\$2::uuid is null or exists/,
    );
  });

  it("hands the question of a write the key being written, where a field may hold it", () => {
    // Asked of every field that names a record, in their order, the one that
    // may name the record itself with them: it passes a value that is the
    // key being written, which is not there to be found until it is stored.
    expect(FOLDERS.files.folders.get("repository.postgres.ts")).toContain(
      'const SEEN = `select ($1::text is null or $1::text is not distinct from $3::text or exists (select from "folders" as "formation:seen" where "formation:seen"."code" = $1::text)) as "0", ($2::uuid is null or exists (select from "threads" as "formation:seen" where "formation:seen"."id" = $2::uuid and $4::text = any("formation:seen"."members"))) as "1"`;',
    );
  });

  it.each(["Sent", "Refused"] as const)(
    "calls no step of the statement that stores a file what a table called %s is called",
    (plural) => {
      const source = TABLED[plural].files.reactions.get("repository.postgres.ts") ?? "";
      const table = plural.toLowerCase();

      // The table is read as itself, two tables off, and the step of that
      // name is called something else.
      expect(source).toContain(`from "${table}" as "formation:through"`);
      expect(source).toContain(`"${table}_" as (`);
      expect(source).not.toContain(`"${table}" as (`);
    },
  );
});
