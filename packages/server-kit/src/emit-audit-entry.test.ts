import type { FieldNode } from "@formationjs/core";
import type { Audited, Operation } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { Guard, Mounted } from "./adapters.js";
import { composeAppWith } from "./emit-app.js";
import { emitServerKit } from "./emit-server-kit.js";

// The entry a request is put on record as is declared twice in a project: by
// each resource's handlers, which write it, and by the app, which whatever
// the project hands it as `audit` is typed against. The app's had no
// `created`, which the handlers have written since a create took a file of
// records, so an `audit` that read `entry.created` did not compile (TS2339).
// What is asked here is that the two cannot disagree again, whatever the
// resource does, whoever it asks, and whatever the project keeps on record.

const OPERATIONS: readonly Operation[] = ["list", "read", "create", "update", "delete"];
// Every set of operations a resource can have: thirty-one of them.
const OPERATION_SETS: readonly (readonly Operation[])[] = Array.from({ length: 31 }, (_, at) =>
  OPERATIONS.filter((_operation, bit) => (((at + 1) >> bit) & 1) === 1),
);
const AUDITED: readonly (Audited | undefined)[] = [undefined, "writes", "reads-and-writes"];

const field = (name: string): FieldNode => ({
  path: [name],
  label: name,
  optional: false,
  nullable: false,
  shape: { kind: "string" },
});

const guard: Guard = {
  challenge: "Bearer",
  access: Object.fromEntries(
    OPERATIONS.map((operation) => [operation, { kind: "signed-in" }] as const),
  ),
};

/** One resource's handlers module, or nothing where it was not written. */
const handlersOf = (
  operations: readonly Operation[],
  guarded: boolean,
  audited: Audited | undefined,
): string => {
  const outcome = resourceFromForm(
    { name: "Order", fields: [field("id"), field("total")], diagnostics: [] },
    { operations },
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return (
    emitServerKit({
      resource: outcome.value,
      schemaModule: "schema",
      schemaExport: "orderSchema",
      schemaOrigin: "generated",
      ...(guarded ? { guard } : {}),
      ...(audited === undefined ? {} : { audited }),
    }).files.find((file) => file.path === "handlers.ts")?.content ?? ""
  );
};

const mounted: Mounted = {
  slug: "orders",
  name: "orders",
  from: "./orders",
  routes: "orderRoutes",
  listable: true,
  textAsJson: [],
  writes: true,
  reads: true,
  repositoryType: "OrderRepository",
  memoryRepository: "createMemoryOrderRepository",
};

/** The app module, over a framework that is only its name. */
const appOf = (audited: Audited | undefined): string =>
  composeAppWith({
    imports: [],
    appType: "App",
    create: ["const app = make();"],
    json: (path, expression) => [`app.get(${JSON.stringify(path)}, ${expression});`],
    caller: (path) => [`app.caller(${JSON.stringify(path)});`],
    mount: (path, routes) => `app.use(${JSON.stringify(path)}, ${routes});`,
  })([mounted], audited === undefined ? {} : { audited });

/**
 * The parts of the entry a module declares, each with how it is typed: the
 * lines between the type's first and last that are a member and not a comment.
 */
const partsOf = (source: string): Readonly<Record<string, string>> => {
  const from = source.indexOf("export type AuditEntry = Readonly<{");
  const declared = from < 0 ? "" : source.slice(from, source.indexOf("}> & Arrived;", from));

  return Object.fromEntries(
    declared.split("\n").flatMap((line) => {
      const member = /^ {2}(\w+)(\??): (.+);$/.exec(line);

      return member === null ? [] : [[member[1] ?? "", `${member[2] ?? ""}: ${member[3] ?? ""}`]];
    }),
  );
};

describe("the entry the app declares", () => {
  it("has every part any resource's handlers write, typed as they type it", () => {
    const disagreements = AUDITED.flatMap((audited) => {
      const app = partsOf(appOf(audited));

      return OPERATION_SETS.flatMap((operations) =>
        [false, true].flatMap((guarded) =>
          Object.entries(partsOf(handlersOf(operations, guarded, audited))).flatMap(
            ([part, typed]) =>
              // The two say `operation` and `caller` differently on purpose,
              // and are asked about below.
              part === "operation" || part === "caller" || app[part] === typed
                ? []
                : [
                    `${String(audited)}, ${operations.join(" ")}${guarded ? ", guarded" : ""}: ${part}${typed} is ${app[part] === undefined ? "not in the app's entry" : `${part}${app[part]} there`}`,
                  ],
          ),
        ),
      );
    });

    expect(disagreements).toEqual([]);
  });

  it("says how many records a file stored, which a create's handlers write", () => {
    expect(partsOf(handlersOf(["create"], false, undefined))["created"]).toBe("?: number");
    expect(AUDITED.map((audited) => partsOf(appOf(audited))["created"])).toEqual([
      "?: number",
      "?: number",
      "?: number",
    ]);
  });

  it("names every operation a resource's entry can, and a caller where one asks who is calling", () => {
    const named = (typed: string | undefined): readonly string[] =>
      (typed ?? "").replace(/^: /, "").split(" | ");
    const missing = AUDITED.flatMap((audited) => {
      const app = named(partsOf(appOf(audited))["operation"]);

      return OPERATION_SETS.flatMap((operations) =>
        named(partsOf(handlersOf(operations, false, audited))["operation"]).filter(
          (operation) => operation !== "" && !app.includes(operation),
        ),
      );
    });

    expect(missing).toEqual([]);
    // There for a resource that asks, and left out for one that does not: so
    // the app's, which stands for both, has it as something that may be there.
    // And a resource that asks has one entry without: of the request whose
    // sender it could not find out.
    expect(partsOf(handlersOf(OPERATIONS, true, undefined))["caller"]).toBe("?: Caller");
    expect(partsOf(handlersOf(OPERATIONS, false, undefined))["caller"]).toBeUndefined();
    expect(partsOf(appOf(undefined))["caller"]).toBe("?: Caller");
  });

  it("is read by this test as it is written: a part it cannot find is one it would not miss", () => {
    expect(partsOf(appOf("reads-and-writes"))).toEqual({
      resource: ": string",
      operation: ': "list" | "read" | "create" | "update" | "revise" | "remove"',
      key: "?: string",
      caller: "?: Caller",
      status: ": number",
      returned: "?: number",
      created: "?: number",
    });
    expect(Object.keys(partsOf(handlersOf(OPERATIONS, true, "reads-and-writes")))).toEqual([
      "resource",
      "operation",
      "key",
      "caller",
      "status",
      "returned",
      "created",
    ]);
  });
});
