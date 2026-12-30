import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ResourceEntry } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { copyFrom, entryLike, likeParts } from "./like.js";
import type { AddOptions } from "./project.js";
import { executeAdd, executeSync } from "./project.js";
import type { RunResult } from "./run.js";

type Entry = Readonly<Record<string, unknown>>;

const text = { type: "string" };
const pointer = { type: "string", format: "uuid", "x-formation-references": "Thread" };
const stamp = { type: "string", readOnly: true, "x-formation-caller": "creator" };
const STATUS = {
  type: "string",
  enum: ["draft", "submitted", "approved"],
  default: "draft",
  "x-formation-moves": { draft: ["submitted"], submitted: ["approved"] },
};
const schema = (title: string, properties: Entry): Entry => ({
  title,
  type: "object",
  properties,
  required: Object.keys(properties),
});

const SCHEMAS: Readonly<Record<string, Entry>> = {
  thread: schema("Thread", { title: text, members: { type: "array", items: text } }),
  "spend-decision": schema("SpendDecision", {
    threadId: pointer,
    decision: text,
    limit: { type: "number" },
    author: stamp,
  }),
  "late-choice": schema("LateChoice", { threadId: pointer, decision: text, author: stamp }),
  "collection-window": schema("CollectionWindow", {
    threadId: pointer,
    opens: text,
    author: stamp,
  }),
  // Two kinds in one document, and only the first has every field.
  kinds: {
    $defs: {
      EarlyChoice: schema("EarlyChoice", { threadId: pointer, decision: text, author: stamp }),
      PickupWindow: schema("PickupWindow", { threadId: pointer, opens: text }),
    },
  },
  loose: schema("Loose", { decision: text }),
  // Two with one state and the same moves, and one with the state and none.
  claim: schema("Claim", { decision: text, status: STATUS }),
  appeal: schema("Appeal", { decision: text, status: STATUS }),
  memo: schema("Memo", { decision: text, status: { type: "string", enum: ["draft", "sent"] } }),
};
const CLAIM = {
  schema: "schemas/claim.json",
  access: { read: "signed-in", write: "signed-in" },
  moves: { approved: ["approver"] },
};
const THREAD = {
  schema: "schemas/thread.json",
  access: { read: "signed-in", write: "signed-in" },
  records: { read: "members", write: "members" },
};
const DECISION = {
  schema: "schemas/spend-decision.json",
  operations: ["list", "read", "create"],
  access: { read: "signed-in", create: ["person"] },
  records: { read: "threadId" },
  layout: {
    form: [{ columns: 2, fields: ["decision"] }],
    given: ["threadId"],
    list: ["decision", "author"],
    details: ["decision"],
  },
};

type Bench = Readonly<{
  add: (name: string, options?: Partial<AddOptions>) => Promise<RunResult>;
  config: () => Promise<Readonly<{ resources: readonly ResourceEntry[] }>>;
  /** An entry written into the config by hand, after the ones that are there, and a sync. */
  sync: (entry: Entry) => Promise<RunResult>;
}>;

/** A project that is a config and its schemas: what is asked here needs no template. */
const inBench = async (
  body: (bench: Bench) => Promise<void>,
  resources: readonly Entry[] = [THREAD, DECISION],
  more: Entry = {},
): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "formation-like-"));

  try {
    await mkdir(join(root, "schemas"));
    await Promise.all(
      Object.entries(SCHEMAS).map(([name, held]) =>
        writeFile(join(root, "schemas", `${name}.json`), JSON.stringify(held)),
      ),
    );
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        server: { api: "hono", auth: "oidc", client: "fetch", out: "src/resources" },
        web: { ui: "mui", state: "zustand", list: "page" },
        resources,
        ...more,
      }),
    );
    await body({
      add: (name, options = {}) =>
        executeAdd(
          `schemas/${name}.json`,
          { operations: [], force: false, dryRun: false, ...options },
          root,
        ),
      config: async () =>
        JSON.parse(await readFile(join(root, "formation.config.json"), "utf8")) as Awaited<
          ReturnType<Bench["config"]>
        >,
      sync: async (entry) => {
        const path = join(root, "formation.config.json");
        const held = JSON.parse(await readFile(path, "utf8")) as { resources: readonly Entry[] };

        await writeFile(path, JSON.stringify({ ...held, resources: [...held.resources, entry] }));

        return executeSync({ force: false, dryRun: false }, root);
      },
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const said = (run: RunResult): string => run.diagnostics.map(({ message }) => message).join("\n");
const added = async ({ config }: Bench): Promise<ResourceEntry | undefined> =>
  (await config()).resources.at(-1);

describe("adding a resource like one the config has", () => {
  it("copies what the schema does not say, which is what lets it be added at all", () =>
    inBench(async (bench) => {
      // What sent the first real app to write its config from a script.
      const alone = await bench.add("late-choice");

      expect(alone.ok).toBe(false);
      expect(said(alone)).toContain('add "records" to it');

      const run = await bench.add("late-choice", { like: "SpendDecision" });

      expect(run.ok, said(run)).toBe(true);
      expect(await added(bench)).toEqual({ ...DECISION, schema: "schemas/late-choice.json" });
      // What decides who sees what is written out, and not only named.
      expect(said(run)).toContain(
        'Copied from SpendDecision: operations, access {"read":"signed-in","create":["person"]}, records {"read":"threadId"}, layout.',
      );
      // And no starter rule was put beside them.
      expect(run.diagnostics.map(({ code }) => code)).not.toContain("project/access-started");
    }));

  it.each(["spend-decision", "SpendDecision", "schemas/spend-decision.json"])(
    "finds it as %s",
    (like) =>
      inBench(async (bench) => {
        expect((await bench.add("late-choice", { like, dryRun: true })).ok).toBe(true);
      }),
  );

  it("never copies which schema it is, or what it is called or known by", () =>
    inBench(
      async (bench) => {
        const run = await bench.add("late-choice", { like: "Spending", plural: "LateOnes" });

        expect(run.ok, said(run)).toBe(true);
        expect(await added(bench)).toEqual({
          ...DECISION,
          schema: "schemas/late-choice.json",
          plural: "LateOnes",
        });
      },
      [THREAD, { ...DECISION, name: "Spending", plural: "Spendings" }],
    ));

  it("never copies the key, which is a field of the other schema", () => {
    const from = {
      entry: { schema: "a.json", key: "sku", select: "A", export: "A", access: { read: "anyone" } },
    } as const;

    expect(copyFrom(from, { schema: "b.json" }, [])).toEqual({
      kind: "ok",
      diagnostics: [],
      value: { entry: { schema: "b.json", access: { read: "anyone" } }, parts: ["access"] },
    });
  });

  it("lets a flag win over what is copied", () =>
    inBench(async (bench) => {
      const run = await bench.add("late-choice", {
        like: "SpendDecision",
        operations: ["read", "create"],
        without: ["layout"],
      });

      expect(run.ok, said(run)).toBe(true);
      expect(await added(bench)).toMatchObject({ operations: ["read", "create"] });
      expect(await added(bench)).not.toHaveProperty("layout");
      expect(said(run)).not.toContain("Copied from SpendDecision: operations");
    }));

  // What is listed under the other points at the other, and at nothing of the new one.
  it("does not copy the lists drawn under a record", () => {
    const layout = { given: ["threadId"], under: [{ list: "notes", by: "decisionId" }] };
    const from = (held: object) =>
      copyFrom(
        { entry: { schema: "a.json", layout: held }, name: "A" } as never,
        { schema: "b.json" },
        [],
      );

    expect(from(layout)).toMatchObject({ value: { entry: { layout: { given: ["threadId"] } } } });
    expect(JSON.stringify(from(layout))).not.toContain("decisionId");
    expect(JSON.stringify(from({ under: layout.under }))).not.toContain("layout");
  });

  it("refuses a part that names fields the schema does not have, in one sentence with the way out", () =>
    inBench(async (bench) => {
      const before = await bench.config();
      const run = await bench.add("collection-window", { like: "SpendDecision" });

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(run.diagnostics.map(({ message }) => message)).toEqual([
        // One sentence, for whoever has to read it.
        'CollectionWindow is not like SpendDecision in every part --like copies. "layout.form" names "decision"; "layout.list" names "decision"; "layout.details" names "decision": CollectionWindow has no field of those names. Nothing was left out for it. Leave those parts out yourself, and write them in the config afterwards if one is wanted: --without layout.form,layout.list,layout.details',
      ]);
      expect(await bench.config()).toEqual(before);

      // The line it gave, as it gave it.
      const again = await bench.add("collection-window", {
        like: "SpendDecision",
        without: ["layout.form", "layout.list", "layout.details"],
      });

      expect(again.ok, said(again)).toBe(true);
      expect(await added(bench)).toEqual({
        ...DECISION,
        schema: "schemas/collection-window.json",
        layout: { given: ["threadId"] },
      });
    }));

  it("refuses a rule about records whose field is not there, and does not add it without the rule", () =>
    inBench(async (bench) => {
      const run = await bench.add("loose", {
        like: "SpendDecision",
        without: ["layout"],
      });

      expect(run.ok).toBe(false);
      expect(said(run)).toContain('"records" names "threadId"');
      expect(said(run)).toContain("--without layout,records");
      expect((await bench.config()).resources).toHaveLength(2);
    }));

  it("copies who may make a move, and says the grants it copied", () =>
    inBench(
      async (bench) => {
        const run = await bench.add("appeal", { like: "Claim" });

        expect(run.ok, said(run)).toBe(true);
        expect(await added(bench)).toEqual({ ...CLAIM, schema: "schemas/appeal.json" });
        expect(said(run)).toContain(
          'Copied from Claim: access {"read":"signed-in","write":"signed-in"}, moves {"approved":["approver"]}.',
        );
      },
      [CLAIM],
    ));

  it("refuses copied grants on moves a schema does not list, says they were copied, and adds without them", () =>
    inBench(
      async (bench) => {
        const run = await bench.add("memo", { like: "Claim" });

        expect(run.ok).toBe(false);
        expect(run.diagnostics.map(({ code }) => code)).toContain("project/moves-unusable");
        expect(said(run)).toContain('What is refused in "moves" was copied from Claim by --like');
        expect((await bench.config()).resources).toHaveLength(1);

        const without = await bench.add("memo", { like: "Claim", without: ["moves"] });

        expect(without.ok, said(without)).toBe(true);
        expect(await added(bench)).toEqual({ schema: "schemas/memo.json", access: CLAIM.access });
      },
      [CLAIM],
    ));

  it("names a field the copied layout is missing where nothing is drawn by a layout yet", () =>
    inBench(
      async (bench) => {
        const run = await bench.add("collection-window", { like: "SpendDecision" });

        expect(run.ok).toBe(false);
        expect(said(run)).toContain('"layout.list" names "decision"');
      },
      [THREAD, DECISION],
      { web: undefined },
    ));

  it("is still held to the gate: a rule that is not enough here is refused, and said to be copied", () =>
    inBench(
      async (bench) => {
        // Thread hides its records by "members", which this has not got either,
        // but the field it needs is there and the rule is of another kind: the
        // copied one has every right name and still cannot be kept.
        const run = await bench.add("late-choice", { like: "Shut" });

        expect(run.ok).toBe(false);
        expect(run.diagnostics.map(({ code }) => code)).toContain("project/records-unusable");
        expect(said(run)).toContain('What is refused in "records" was copied from Shut by --like');
        expect((await bench.config()).resources).toHaveLength(3);
      },
      [THREAD, DECISION, { ...DECISION, name: "Shut", records: { read: "decision" } }],
    ));

  it("keeps the refusal where the rule itself is what is left out", () =>
    inBench(async (bench) => {
      const run = await bench.add("late-choice", { like: "SpendDecision", without: ["records"] });

      expect(run.ok).toBe(false);
      expect(said(run)).toContain('add "records" to it');
    }));

  // "Add "records" to it" is said of an entry `add` did not write and has no
  // flag for, at a place in the config that is not there.
  it("says of a new entry refused for want of records that it was not written, and how to write it", () =>
    inBench(async (bench) => {
      const before = await bench.config();
      const run = await bench.add("late-choice", {});
      const byHand = run.diagnostics.filter(({ message }) => message.includes("by hand"));

      expect(run.ok).toBe(false);
      expect(run.diagnostics.map(({ code }) => code)).toContain("project/records-unusable");
      expect(await bench.config()).toEqual(before);
      expect(byHand).toHaveLength(1);
      expect(byHand[0]).toMatchObject({ severity: "info" });
      expect(byHand[0]?.message).toContain("Nothing was written");
      expect(byHand[0]?.message).toContain('add has no flag for "records"');
      expect(byHand[0]?.message).toContain("then run formation sync");
      expect(byHand[0]?.message).toContain("--like copies them. Otherwise write it");

      // The entry it gives, with the key it asks for put in, is one sync takes.
      const given = JSON.parse(
        byHand[0]?.message.split("\n").find((line) => line.trim().startsWith("{")) ?? "",
      ) as { schema: string };

      expect(given).toMatchObject({ schema: "schemas/late-choice.json" });
      expect(given).toHaveProperty("access");

      const synced = await bench.sync({ ...given, records: { read: "all", write: "all" } });

      expect(synced.ok, said(synced)).toBe(true);
    }));

  // Copied already, and refused for the part that was left out: the entry is
  // the one the run made, copied parts and all, and no flag is offered again.
  it("gives the entry with what was copied into it, and does not offer --like to whoever gave it", () =>
    inBench(async (bench) => {
      const run = await bench.add("late-choice", { like: "SpendDecision", without: ["records"] });
      const byHand = run.diagnostics.find(({ message }) => message.includes("by hand"))?.message;

      expect(run.ok).toBe(false);
      expect(byHand).toContain('add has no flag for "records". Write it under "resources" by hand');
      expect(byHand).not.toContain("--like");
      expect(
        JSON.parse(byHand?.split("\n").find((line) => line.trim().startsWith("{")) ?? ""),
      ).toMatchObject({ operations: DECISION.operations, access: DECISION.access });
    }));

  it("does not say it of an entry that is there, nor of a refusal a flag answers", () =>
    inBench(async (bench) => {
      const present = { schema: "schemas/late-choice.json", access: THREAD.access };

      // Written by hand, with the key it lacks: the path in the refusal is a real one.
      await bench.sync(present);

      const again = await bench.add("late-choice", { operations: ["list"] });
      const named = await bench.add("memo", { plural: "Threads" });

      expect(again.ok).toBe(false);
      expect(said(again)).toContain('add "records" to it');
      expect(said(again)).not.toContain("by hand");
      // Two in one folder: refused at the new entry too, and --plural is the way on.
      expect(named.ok).toBe(false);
      expect(named.diagnostics.map(({ path = [] }) => path.slice(0, 2).join("."))).toContain(
        "resources.3",
      );
      expect(said(named)).not.toContain("by hand");
    }));

  it("copies into each that fits of a whole document, and says why the others were passed over", () =>
    inBench(async (bench) => {
      const run = await bench.add("kinds", { like: "SpendDecision", all: true });

      expect(run.ok, said(run)).toBe(true);
      expect((await bench.config()).resources.slice(2)).toEqual([
        { ...DECISION, schema: "schemas/kinds.json", select: "EarlyChoice" },
      ]);
      expect(
        run.diagnostics.find(({ code }) => code === "project/schema-passed-over")?.message,
      ).toContain('"PickupWindow" was not added. PickupWindow is not like SpendDecision');
    }));

  it("is for a new entry: one that is there keeps its own rules", () =>
    inBench(async (bench) => {
      const run = await bench.add("thread", { like: "SpendDecision" });

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(said(run)).toContain('"schemas/thread.json" is in the config already');
      expect((await bench.config()).resources[0]).toEqual(THREAD);
    }));

  it.each([
    ["a name the config does not have", { like: "Nobody" }, 'It has: "Thread", "SpendDecision".'],
    ["--without by itself", { without: ["access"] }, "--like was not given"],
    [
      "a part that is never copied",
      { like: "SpendDecision", without: ["plural"] },
      '--without names "plural", which --like does not copy',
    ],
    [
      "a part the other does not state",
      { like: "Thread", without: ["layout.form"] },
      "Thread has none to leave out. It has: access, records.",
    ],
  ] as const)("refuses %s", (_, options, expected) =>
    inBench(async (bench) => {
      const run = await bench.add("late-choice", options);

      expect(run).toMatchObject({ ok: false, problem: "usage" });
      expect(said(run)).toContain(expected);
    }),
  );
});

describe("which entry is meant", () => {
  const entry = (path: string, name?: string) => ({
    entry: { schema: path, ...(name === undefined ? {} : { name }) },
    ...(name === undefined ? {} : { name }),
  });

  it("goes by a resource's name before a file's, and does not choose between two", () => {
    const known = [entry("a/order.json", "Invoice"), entry("b/invoice.json", "Order")];

    expect(entryLike("order", known)).toMatchObject({
      kind: "ok",
      value: { entry: { schema: "b/invoice.json" } },
    });
    expect(entryLike("order", [entry("a/order.json"), entry("b/order.json")])).toMatchObject({
      kind: "failed",
      diagnostics: [{ message: expect.stringContaining("could be any of 2 resources") as string }],
    });
    // Nothing in it that a name is made of: it matches nothing, not everything.
    expect(entryLike("--", [entry("a/--.json")]).kind).toBe("failed");
  });

  it("copies nothing under a layout whose every part is left out", () => {
    const copied = copyFrom(
      { entry: { schema: "a.json", layout: { list: ["x"] } } },
      { schema: "b.json" },
      ["layout.list"],
    );

    expect(copied).toMatchObject({ kind: "ok", value: { entry: { schema: "b.json" }, parts: [] } });
  });

  it("copies that a list is followed and never that its writes may show", () => {
    // The wake on a list that hides records is one list's trade, written by
    // whoever weighed it. Copied, a second list would make it with nobody
    // having chosen to.
    const copied = copyFrom(
      { entry: { schema: "a.json", follow: true, wake: "shows-writes" } },
      { schema: "b.json" },
      [],
    );

    expect(copied).toMatchObject({ kind: "ok", value: { parts: ["follow"] } });
    expect(copied.kind === "ok" ? copied.value.entry : undefined).toEqual({
      schema: "b.json",
      follow: true,
    });
    expect(likeParts).not.toContain("wake");
  });
});
