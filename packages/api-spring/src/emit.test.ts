import type { FieldNode, FieldShape } from "@formationjs/core";
import { holdsUnseen } from "@formationjs/core";
import type { Access, RecordScopes, ResourceOptions } from "@formationjs/resource";
import {
  CONTAINS_MAX,
  CURSOR_MESSAGES,
  FILTER_MESSAGES,
  SORT_MESSAGES,
  resourceFromForm,
} from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { SpringInput, SpringOutput } from "./index.js";
import {
  JAVA_RELEASES,
  KIT_CLASSES,
  emitSpringBuild,
  emitSpringKit,
  emitSpringMigrations,
  emitSpringOpenApi,
  emitSpringResource,
} from "./index.js";
import { componentName, isKeyword, uniquely } from "./java.js";
import { isTakenTypeName } from "./model.js";

// The branches of the emitter, as text. That the text compiles and answers as
// it should is asked where there is a JDK: `examples/golden-java`.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Omit<FieldNode, "path" | "shape">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const OPEN: FieldShape = { kind: "unsupported", reason: "no type" };
const moment: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

const object = (...fields: readonly FieldNode[]): FieldShape => ({ kind: "object", fields });

const options = (...values: readonly (string | number)[]): FieldShape => ({
  kind: "enum",
  options: values.map((value) => ({ value, label: String(value) })),
});

const emit = (
  fields: readonly FieldNode[],
  resourceOptions: ResourceOptions = {},
  extra: Partial<SpringInput> = {},
  name = "Order",
): SpringOutput => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, resourceOptions);

  if (outcome.kind === "failed") throw new Error("resource did not derive");

  return emitSpringResource({
    resource: outcome.value,
    schemaOrigin: "generated",
    basePackage: "com.example.shop",
    ...extra,
  });
};

const fileOf = (output: SpringOutput, name: string): string => {
  const found = output.files.find((file) => file.path.endsWith(`/${name}`));

  if (found === undefined) throw new Error(`no ${name} among ${output.files.length} files`);

  return found.content;
};

const errorsOf = (output: SpringOutput): readonly string[] =>
  output.diagnostics
    .filter((diagnostic) => diagnostic.severity === "error")
    .map((diagnostic) => diagnostic.message);

describe("what is written", () => {
  it("is a package for the resource, beside the kit's", () => {
    const output = emit([field("status", options("open", "in-progress")), field("note", text)]);

    expect(output.files.map((file) => file.path)).toEqual([
      ...[
        "Order",
        "OrderInput",
        "OrderStatus",
        "OrderResource",
        "OrderRepository",
        "OrderMemoryRepository",
        "OrderRoutes",
      ].map((name) => `src/main/java/com/example/shop/orders/${name}.java`),
      "src/test/java/com/example/shop/orders/OrderRoutesTest.java",
      "src/test/resources/orders/example.json",
    ]);
    expect(fileOf(output, "OrderRoutes.java")).toContain('@RequestMapping("/orders")');
    expect(fileOf(output, "OrderStatus.java")).toContain(
      '    OPEN("open"),\n    IN_PROGRESS("in-progress");',
    );
  });

  it("takes on the routes of the operations there are, and no other", () => {
    const routes = fileOf(
      emit([field("note", text)], { operations: ["list", "read"] }),
      "OrderRoutes.java",
    );

    expect(routes).toContain("implements Routes.Listed, Routes.Read {");
  });

  it("keeps a property's name in JSON where Java cannot have it", () => {
    const record = fileOf(
      emit([
        field("class", text),
        field("hashCode", text),
        field("first-name", text),
        field("firstName", text),
        field("2nd", text),
        field("\u00e9", text),
      ]),
      "Order.java",
    );

    expect(record).toContain('@JsonProperty("class") String classValue');
    expect(record).toContain('@JsonProperty("hashCode") String hashCodeValue');
    expect(record).toContain('@JsonProperty("first-name") String firstName,');
    expect(record).toContain('@JsonProperty("firstName") String firstName2');
    expect(record).toContain('@JsonProperty("2nd") String field2nd');
    expect(record).toContain('@JsonProperty("\\u00e9") String field');
  });

  it("tells two types apart that would be one file where case is not kept", () => {
    const output = emit([
      field("input", options("a")),
      field("line", { kind: "object", fields: [field("a", text)] }),
      field("LINE", { kind: "object", fields: [field("b", text)] }),
    ]);
    const paths = output.files.map((file) => file.path.toLowerCase());

    expect(errorsOf(output)).toEqual([]);
    expect(new Set(paths).size).toBe(paths.length);
    expect(fileOf(output, "Order.java")).toMatch(/OrderInput2 input/);
  });

  it("keeps null where null is a value, and leaves a blank out", () => {
    const output = emit([
      field("held", text, { nullable: true }),
      field("blank", text, { nullable: true, optional: true }),
      field("open", { kind: "unsupported", reason: "no type" }),
    ]);

    expect(fileOf(output, "Order.java")).toContain(
      "@JsonInclude String held, String blank, @JsonInclude Object open)",
    );
    expect(fileOf(output, "OrderResource.java")).toContain('nullable("held", text())');
    expect(fileOf(output, "OrderResource.java")).toContain('blank("blank", text())');
    expect(fileOf(output, "OrderResource.java")).toContain('.withNullIn("held", "open")');
  });

  it("stamps what the server stamps, and keeps when a record was made", () => {
    const output = emit([
      field("note", text),
      field("createdAt", moment, { readOnly: true }),
      field("updatedAt", moment, { readOnly: true }),
    ]);

    expect(fileOf(output, "OrderInput.java")).toContain("record OrderInput(String note) {}");
    expect(fileOf(output, "OrderMemoryRepository.java").replace(/\s+/g, " ")).toContain(
      "input.note(), before == null ? stamp.now() : before.createdAt(), stamp.now());",
    );
    expect(fileOf(output, "OrderResource.java")).toContain(
      '.owning("id", "createdAt", "updatedAt")',
    );
    expect(fileOf(output, "OrderResource.java")).toContain('.inOrderOf("createdAt")');
  });

  it("fills in the default a schema states, as the value it is", () => {
    const rules = fileOf(
      emit([
        field("count", whole, { optional: true, defaultValue: 3 }),
        field("state", options("a", "b"), { optional: true, defaultValue: "b" }),
      ]),
      "OrderResource.java",
    );

    expect(rules).toMatch(/defaulted\(\s*"count",[^;]*?whole number"\),\s*3L\)/);
    expect(rules).toMatch(/defaulted\(\s*"state",[^;]*?"a", "b"\),\s*"b"\)/);
  });

  it("fills in what the server's own field starts as, once, and as Java holds it", () => {
    const memory = fileOf(
      emit([
        field("note", text),
        field("state", options("new", "seen"), {
          readOnly: true,
          optional: true,
          defaultValue: "seen",
        }),
        field("tries", whole, { readOnly: true, optional: true, defaultValue: 3 }),
        field("audit", text, { readOnly: true, optional: true }),
      ]),
      "OrderMemoryRepository.java",
    );

    expect(memory).toContain("before == null ? OrderState.SEEN : before.state()");
    expect(memory).toContain("before == null ? 3L : before.tries()");
    // Nothing fills this one, and it is not told that anything did.
    expect(memory).toMatch(/before\.tries\(\),\s+null\);/);
  });

  it("tells null from nothing inside a document, and nowhere else", () => {
    const both = { optional: true, nullable: true };
    const output = emit([
      field("own", text, both),
      field("line", object(field("note", text, both), field("open", OPEN, { optional: true }))),
    ]);

    expect(errorsOf(output)).toEqual([]);
    expect(fileOf(output, "OrderLine.java")).toContain(
      "record OrderLine(Maybe<String> note, Maybe<Object> open)",
    );
    expect(fileOf(output, "Order.java")).toContain("String own");
    expect(fileOf(output, "OrderResource.java")).toContain('maybe("note", text())');
    expect(fileOf(output, "OrderResource.java")).toContain('blank("own", text())');
  });

  it("keeps a uuid in lower case where a column holds it, and as it was sent in a document", () => {
    const uuid: FieldShape = { kind: "string", format: "uuid" };
    const rules = fileOf(
      emit([
        field("own", uuid),
        field("many", { kind: "array", of: uuid }),
        field("line", object(field("inside", uuid))),
        field("standing", uuid, {
          optional: true,
          defaultValue: "ABCDEF12-1111-4111-8111-00000000000A",
        }),
      ]),
      "OrderResource.java",
    );

    expect(rules.match(/\.lowered\(\)/g)).toHaveLength(3);
    expect(rules).toMatch(/"inside",\s+text\(\)\.format\(Format\.UUID, "[^"]*"\)\)/);
    // A default is filled in without being read.
    expect(rules).toContain('"abcdef12-1111-4111-8111-00000000000a"');
  });

  it("gives a type to each place that asks for one, where two ask for one name", () => {
    // They were once one: the first was written as the second, and what it
    // held was dropped without a word.
    const output = emit([
      field("class", object(field("a", text))),
      field("Class", object(field("b", text))),
      field("x", object(field("y", object(field("c", text))))),
      field("x.y", object(field("d", text))),
    ]);

    expect(errorsOf(output)).toEqual([]);
    expect(fileOf(output, "Order.java")).toMatch(/OrderClass classValue,.*OrderClass2 class/s);
    expect(fileOf(output, "OrderClass.java")).toContain("OrderClass(String a)");
    expect(fileOf(output, "OrderClass2.java")).toContain("OrderClass2(String b)");
    expect(fileOf(output, "OrderXY.java")).toContain("OrderXY(String c)");
    expect(fileOf(output, "OrderXY2.java")).toContain("OrderXY2(String d)");
  });

  it("says what a record points at and what points at it, each with its foreign key", () => {
    const linked = emit([
      field("note", text),
      field(
        "parentId",
        { kind: "string", format: "uuid" },
        {
          nullable: true,
          references: { resource: "Order" },
        },
      ),
    ]);

    expect(errorsOf(linked)).toEqual([]);
    expect(fileOf(linked, "OrderResource.java").replace(/\s+/g, "")).toContain(
      'newLinks.To("parentId","Order","order","orders_parent_id_fkey")',
    );
    expect(fileOf(linked, "OrderResource.java").replace(/\s+/g, "")).toContain(
      'newLinks.From("Order","parentId",List.of("orders_parent_id_fkey",',
    );
    expect(JSON.parse(fileOf(linked, "example.json"))).toMatchObject({
      astray: [{ field: "parentId", message: "There is no order with this key" }],
    });
    expect(fileOf(emit([field("note", text)]), "OrderResource.java")).not.toContain("Links");
  });

  it("keeps every name a file of its imports for the import, whatever a resource is called", () => {
    const { files } = emit(
      [
        field("id", { kind: "string", format: "uuid" }, { readOnly: true }),
        field("day", { kind: "date", time: false, encoding: "iso-string" }),
        field("state", options("a"), { nullable: true }),
        field("tags", { kind: "array", of: text }),
        field("line", object(field("note", text, { optional: true, nullable: true }))),
        field(
          "parent",
          { kind: "string", format: "uuid" },
          { optional: true, references: { resource: "Order" } },
        ),
        field(
          "createdOn",
          { kind: "date", time: false, encoding: "iso-string" },
          {
            readOnly: true,
          },
        ),
        field("updatedAt", moment, { readOnly: true }),
      ],
      {},
      { database: "postgres" },
    );
    const imported = files.flatMap(({ content }) =>
      [...content.matchAll(/^import (?!static).*?(\w+);$/gm)].map(([, name]) => name ?? ""),
    );

    expect(new Set(imported).size).toBeGreaterThan(20);
    expect(imported.filter((name) => !isTakenTypeName(name))).toEqual([]);
  });

  it.each([
    ["Line-Items", "lineitems"],
    ["LineItems", "lineitems"],
    ["Line Items", "lineitems"],
    ["caf\u00e9s", "cafs"],
    ["Kit", "kits"],
  ])("is in a package Java can have, for the plural %s", (plural, folder) => {
    const { files, diagnostics } = emit(
      [field("note", text)],
      { plural },
      { database: "postgres" },
    );

    expect(diagnostics).toEqual([]);
    expect(files.length).toBeGreaterThan(8);
    files.forEach(({ path, content }) => {
      expect(path).toMatch(
        new RegExp(`^src/(?:main|test)/(?:java/com/example/shop|resources)/${folder}/\\w+\\.`),
      );
      if (path.endsWith(".java")) {
        expect(content).toMatch(new RegExp(`^package com\\.example\\.shop\\.${folder};\n`));
      }
    });
  });

  it("puts nothing of a plural where a compiler reads it", () => {
    const { files } = emit(
      [field("note", text)],
      { plural: "A*/ \\u000a <b> @see B" },
      { database: "postgres" },
    );
    const java = files.filter(({ path }) => path.endsWith(".java")).map(({ content }) => content);
    const memory = java.find((content) => content.includes("class OrderMemoryRepository"));

    expect(memory).toContain("* A*&#47; &#92;u000a &lt;b&gt; &#64;see B in memory: ");
    // Outside a literal, which has an escape of its own for each of them.
    java.forEach((content) => expect(content).not.toMatch(/A\*\/ |^[^"]*\\u000a|@see/m));
  });

  it("puts nothing of a schema's prose where a compiler reads it", () => {
    const record = fileOf(
      emit([field("note", text, { description: "ends */ here, \\u000a and <b> or @see x" })]),
      "Order.java",
    );

    expect(record).toContain(
      "@param note ends *&#47; here, &#92;u000a and &lt;b&gt; or &#64;see x",
    );
  });
});

const SIGNED_IN = { kind: "signed-in" } as const;

/** Every operation open to one kind of caller, but for those named. */
const opened = (
  kind: "anyone" | "signed-in",
  but: Access = {},
): NonNullable<SpringInput["access"]> => ({
  challenge: "Bearer",
  access: {
    list: { kind },
    read: { kind },
    create: { kind },
    update: { kind },
    delete: { kind },
    ...but,
  },
});

const CREATOR = field("owner", text, { readOnly: true, caller: "creator" });

/** Its owner's, whatever is asked of it. */
const OWNED: RecordScopes = {
  read: { kind: "caller-field", field: "owner" },
  update: { kind: "caller-field", field: "owner" },
  delete: { kind: "caller-field", field: "owner" },
  seen: [],
};

describe("who may do what", () => {
  const plain = [field("note", text)];
  const guardIn = (extra: Partial<SpringInput>, fields = plain): string =>
    fileOf(emit(fields, {}, extra), "OrderResource.java").replace(/\s+/g, " ");

  it("is open, and says so, where nothing is stated or all of it is anyone's", () => {
    const open: readonly Partial<SpringInput>[] = [
      {},
      { access: opened("anyone") },
      { audit: "writes" },
    ];

    open.forEach((extra) => {
      expect(guardIn(extra)).toContain(".guarded(Guard.OPEN);");
      expect(guardIn(extra)).not.toMatch(
        /import [\w.]+\.(?:Access|Grant|Keeping|Operation|Scope);/,
      );
    });
    expect(guardIn({ audit: "reads-and-writes" })).toContain(
      "new Guard(Access.OPEN, Keeping.EVERYONES, true));",
    );
  });

  it("is stated for every operation there is, and closed where no rule was", () => {
    const { delete: _, ...others } = opened("signed-in").access;
    const written = guardIn({
      access: {
        challenge: 'Say "who"',
        access: { ...others, read: { kind: "roles", roles: ["a", 'b"'] } },
      },
    });

    expect(written).toContain(
      [
        'Access.asking("Say \\"who\\"")',
        ".open( Grant.SIGNED_IN, Operation.LIST, Operation.CREATE, Operation.UPDATE)",
        '.open(Grant.roles("a", "b\\""), Operation.READ)',
        ".open(Grant.NO_ONE, Operation.REMOVE)",
      ].join(" "),
    );
  });

  it("goes by the field a record rule names, in memory and in the statements", () => {
    const output = emit(
      [...plain, CREATOR],
      {},
      { access: opened("signed-in"), records: OWNED, database: "postgres" },
    );
    const statements = fileOf(output, "OrderPostgresRepository.java").replace(/\s+/g, " ");

    expect(errorsOf(output)).toEqual([]);
    expect(guardIn({ access: opened("signed-in"), records: OWNED }, [...plain, CREATOR])).toContain(
      'new Keeping( new Scope.By("owner"), new Scope.By("owner"), new Scope.By("owner"), true)',
    );
    expect(fileOf(output, "OrderMemoryRepository.java")).toContain(
      "before == null ? stamp.by() : before.owner()",
    );
    // Written by the insert, and asked by the update as well as by whatever reads.
    expect(statements).toMatch(
      /insert into "orders" \("note", "owner"\).*:formation\.caller::text from/,
    );
    expect(statements).toMatch(
      /where "orders"\."id" = :key::uuid and "orders"\."owner" = :formation\.caller::text/,
    );
  });
});

describe("what is refused, by name and with no file written", () => {
  const plain = [field("note", text)];
  it.each<readonly [string, () => SpringOutput]>([
    ["authored Zod schema", () => emit(plain, {}, { schemaOrigin: "authored" })],
    ["as CSV", () => emit(plain, {}, { csv: true })],
    [
      'nobody is asked who they are to create. Say who may under "access"',
      () => emit([...plain, CREATOR]),
    ],
    [
      'nobody is asked who they are to create. Say who may under "access"',
      () => emit([...plain, CREATOR], {}, { access: opened("anyone", { read: SIGNED_IN }) }),
    ],
    [
      '"records" and "owner", "x-formation-caller"), and nobody is asked who they are to list, read, create, update, delete.',
      () => emit([...plain, CREATOR], {}, { records: OWNED }),
    ],
    ['("follow")', () => emit([field("createdAt", moment, { readOnly: true })], { follow: true })],
    [
      '"state", "x-formation-moves"',
      () =>
        emit([
          field("state", options("a", "b"), {
            optional: true,
            defaultValue: "a",
            moves: [{ from: "a", to: "b" }],
          }),
        ]),
    ],
    [
      'a unique constraint ("note", "x-formation-unique")',
      () =>
        emit([field("note", { kind: "string", max: { value: 80 } }, { unique: { within: [] } })]),
    ],
    ['app can fill ("owner")', () => emit([...plain, field("owner", text, { readOnly: true })])],
    ["(a union)", () => emit([field("either", { kind: "union", variants: [text, whole] })])],
    [
      "items may be null",
      () => emit([field("tags", { kind: "array", of: text, nullableItems: true })]),
    ],
    [
      'the pattern of "code" ((a)\\1)',
      () => emit([field("code", { kind: "string", pattern: { value: "(a)\\1" } })]),
    ],
    ["half of a surrogate pair", () => emit([field("note", text, { description: "\ud800" })])],
    ['a class named "Instant"', () => emit(plain, {}, {}, "Instant")],
    ['a class named "Handlers"', () => emit(plain, {}, {}, "Handlers")],
    ["cannot be a Java package", () => emit(plain, {}, { basePackage: "com.class" })],
    ['the folder "native"', () => emit(plain, { plural: "Native" })],
    ['the folder "native"', () => emit(plain, { plural: "Nat-Ive" })],
    ['the folder "2fas"', () => emit(plain, { plural: "2FAs" })],
  ])("%s", (named, output) => {
    const { files } = output();

    expect(errorsOf(output()).join("\n")).toContain(named);
    expect(files).toEqual([]);
  });

  it("refuses a kit in a package Java cannot have", () => {
    const output = emitSpringKit({ basePackage: "Com.example" });

    expect(errorsOf(output)[0]).toContain('"Com.example" cannot be a Java package');
    expect(output.files).toEqual([]);
  });
});

describe("a name in Java", () => {
  it.each([
    ["class", "classValue"],
    ["int", "intValue"],
    ["default", "defaultValue"],
    ["_", "field"],
    ["null", "nullValue"],
    ["getClass", "getClassValue"],
    ["hash-code", "hashCodeValue"],
    // Kept in places and not here: a component may have them.
    ["record", "record"],
    ["var", "var"],
    ["yield", "yield"],
    ["first-name", "firstName"],
    ["2nd", "field2nd"],
    ["", "field"],
    ["\u540d\u524d", "field"],
    ['a"b\\c\n', "aBC"],
    ["$ref", "ref"],
  ])("%j is %s", (name, ident) => {
    expect(componentName(name)).toBe(ident);
    expect(ident).toMatch(/^[a-z][A-Za-z0-9]*$/);
    expect(isKeyword(ident)).toBe(false);
  });

  it("is told from one that differs from it in case, or in what Java cannot have", () => {
    expect(uniquely(["name", "Name", "name", "name2"].map(componentName))).toEqual([
      "name",
      "name2",
      "name3",
      "name22",
    ]);
  });
});

describe("the description of the routes", () => {
  const resourceOf = (name: string) => {
    const outcome = resourceFromForm({ name, fields: [field("note", text)], diagnostics: [] });

    if (outcome.kind === "failed") throw new Error("resource did not derive");
    return outcome.value;
  };
  const described = (...names: readonly string[]) =>
    emitSpringOpenApi({
      resources: names.map(resourceOf),
      name: 'The "shop"',
      version: "1.2.3",
      basePackage: "com.example.shop",
      path: "/api/openapi.json",
    });

  it("is one document of every resource, with the class that serves it and its test", () => {
    const { files, diagnostics } = described("Order", "Member");
    const document = JSON.parse(files[0]?.content ?? "") as {
      info: unknown;
      paths: Record<string, unknown>;
    };

    expect(diagnostics).toEqual([]);
    expect(files.map(({ path }) => path)).toEqual([
      "src/main/resources/openapi.json",
      "src/main/java/com/example/shop/kit/OpenApi.java",
      "src/test/java/com/example/shop/kit/OpenApiTest.java",
    ]);
    expect(document.info).toEqual({ title: 'The "shop"', version: "1.2.3" });
    expect(Object.keys(document.paths)).toEqual([
      "/orders",
      "/orders/{orderKey}",
      "/members",
      "/members/{memberKey}",
    ]);
    expect(files[1]?.content).toContain('PATH = "/api/openapi.json";');
    files.forEach(({ content }) => expect(content).not.toMatch(/%[A-Z]+%/));
  });

  it("says nothing of files of records, which the service neither gives nor takes", () => {
    expect(described("Order").files[0]?.content).not.toMatch(/csv|a file|RowIssue/i);
  });

  it("asks how a caller proves who they are, where any resource asks who that is", () => {
    const input = {
      resources: [resourceOf("Order"), resourceOf("Member")],
      name: "shop",
      version: "1",
      basePackage: "com.example.shop",
      guards: { orders: { challenge: "Bearer", access: { list: { kind: "anyone" } } } },
    } as const;
    const scheme = { type: "mutualTLS" };
    const document = JSON.parse(
      emitSpringOpenApi({ ...input, securityScheme: scheme }).files[0]?.content ?? "",
    ) as {
      components: Record<string, unknown>;
      paths: Record<string, Record<string, { responses: object; security?: unknown }>>;
    };
    const refused = emitSpringOpenApi(input);

    expect(refused.files).toEqual([]);
    expect(refused.diagnostics[0]?.message).toContain('"Order" asks who is calling');
    expect(Object.values(document.components["securitySchemes"] ?? {})).toEqual([scheme]);
    expect(document.paths["/orders"]?.["get"]).not.toHaveProperty("security");
    // No rule was stated for this one, and it is described as closed.
    expect(Object.keys(document.paths["/orders"]?.["post"]?.responses ?? {})).toEqual(
      expect.arrayContaining(["401", "403"]),
    );
    expect(document.paths["/members"]?.["post"]).not.toHaveProperty("security");
    expect(described("Order").files[0]?.content).not.toContain("securitySchemes");
  });

  it("describes the route that says who is calling, where there is one", () => {
    const pathsOf = (identifies: boolean): readonly string[] => {
      const { files } = emitSpringOpenApi({
        resources: [resourceOf("Order")],
        name: "shop",
        version: "1",
        basePackage: "com.example.shop",
        identifies,
      });

      return Object.keys(
        (JSON.parse(files[0]?.content ?? "") as Readonly<{ paths: object }>).paths,
      );
    };

    expect(pathsOf(true)).toContain("/whoami");
    expect(pathsOf(false)).toEqual(pathsOf(true).filter((path) => path !== "/whoami"));
  });

  it("is refused where two resources would each file a schema under one name", () => {
    const { files, diagnostics } = described("Order", "OrderInput");

    expect(diagnostics.map(({ severity }) => severity)).toContain("error");
    expect(diagnostics[0]?.message).toContain(
      '"Order" and "OrderInput" each describe a schema named "OrderInput"',
    );
    expect(files).toEqual([]);
  });
});

describe("two resources in one folder", () => {
  const resourceOf = (name: string, plural?: string) => {
    const outcome = resourceFromForm(
      { name, fields: [field("note", text)], diagnostics: [] },
      plural === undefined ? {} : { plural },
    );

    if (outcome.kind === "failed") throw new Error("resource did not derive");
    return outcome.value;
  };
  const emitted = (...resources: readonly ReturnType<typeof resourceOf>[]) => [
    emitSpringOpenApi({
      resources,
      name: "shop",
      version: "1",
      basePackage: "com.example.shop",
    }),
    emitSpringMigrations({ resources, previous: undefined, existing: [] }),
  ];

  it.each([
    [resourceOf("OrderLine"), resourceOf("Orderline"), "orderlines"],
    [resourceOf("Kit"), resourceOf("Tool", "KITS"), "kits"],
  ])("are refused wherever both are known, case and hyphens set aside", (one, other, folder) => {
    emitted(one, other).forEach(({ files, diagnostics }) => {
      expect(diagnostics.map(({ severity, message }) => [severity, message])).toContainEqual([
        "error",
        expect.stringContaining(
          `"${one.name}" and "${other.name}" would both be written into the folder "${folder}"`,
        ),
      ]);
      expect(files).toEqual([]);
    });
  });

  it("are let be where each has its own", () => {
    emitted(resourceOf("OrderLine"), resourceOf("Orderline", "Lines")).forEach(
      ({ files, diagnostics }) => {
        expect(diagnostics).toEqual([]);
        expect(files.length).toBeGreaterThan(0);
      },
    );
  });
});

describe("the kit", () => {
  const { files } = emitSpringKit({ basePackage: "com.example.shop" });
  const all = files.map((file) => file.content).join("\n");

  it("is a class to a file, in its own package, with every gap filled", () => {
    // A class a resource can see is one it cannot be called, the database's too.
    expect(files.length).toBeGreaterThan(30);
    files
      .filter(({ path }) => path.startsWith("src/main"))
      .forEach(({ path }) =>
        expect(KIT_CLASSES).toContain(path.split("/").at(-1)?.replace(".java", "")),
      );
    files.forEach(({ path, content }) => {
      const name = /\/com\/example\/shop\/kit\/(\w+)\.java$/.exec(path)?.[1];

      expect(content).toMatch(/^package com\.example\.shop\.kit;\n/);
      expect(content).toMatch(new RegExp(`(?:class|interface|enum|record) ${name}\\b`));
      expect(content).not.toMatch(/%(?:KIT|EMAIL|UUID|DAY|INSTANT)%/);
    });
  });

  it("is laid out as it is to stay: a hundred characters, and no character nobody sees", () => {
    files.forEach(({ path, content }) => {
      const long = content
        .split("\n")
        // The formats' patterns are one text each, and are not broken.
        .filter((line) => line.length > 100 && !/^ {4}[A-Z]+\("/.test(line));

      expect([path, long]).toEqual([path, []]);
      expect([path, holdsUnseen(content, ["\n"])]).toEqual([path, false]);
      expect(content).not.toMatch(/[ \t]\n|\n\n\n/);
    });
  });

  it("says what is wrong with a list's query in the words every target says it in", () => {
    const main = files
      .filter((file) => file.path.startsWith("src/main"))
      .map((file) => file.content)
      .join("\n");
    const { long, ...said } = FILTER_MESSAGES;

    [
      ...Object.values(said),
      ...Object.values(SORT_MESSAGES),
      ...Object.values(CURSOR_MESSAGES),
    ].forEach((message) => expect(main).toContain(`"${message}"`));
    expect(main).toContain(`LONGEST_CONTAINED = ${CONTAINS_MAX};`);
    expect(long).toBe(`Must be at most ${CONTAINS_MAX} characters`);
  });

  it("gives no answer its body in an order that changes from one JVM to the next", () => {
    // `Map.of` with two entries iterates by a salt picked when the JVM starts.
    expect(all.match(/"error", "?\w+"?,/g)).toBeNull();
  });
});

describe("the build", () => {
  const build = (javaRelease?: number): SpringOutput =>
    emitSpringBuild({
      name: "shop",
      basePackage: "com.example.shop",
      ...(javaRelease === undefined ? {} : { javaRelease }),
    });

  it("compiles for the release asked for, and nothing else changes with it", () => {
    const saying = (output: ReturnType<typeof build>): string =>
      fileOf({ ...output, files: output.files.map(rooted) }, "gradle.properties");
    const others = (output: ReturnType<typeof build>): unknown =>
      output.files.filter(({ path }) => path !== "gradle.properties");

    expect(saying(build())).toMatch(/^javaRelease=17$/m);
    expect(JAVA_RELEASES).toEqual([17, 21, 25]);
    JAVA_RELEASES.forEach((release) => {
      expect(saying(build(release))).toMatch(new RegExp(`^javaRelease=${release}$`, "m"));
      expect(others(build(release))).toEqual(others(build()));
    });
    // The build reads it there, and stops on one the service is not made for.
    expect(build().files[0]?.content).toContain("if (!(javaRelease in ['17', '21', '25'])) {");
    expect(build().files[0]?.content).toContain("options.release = javaRelease as int");
  });

  it("brings what checks a bearer token where one is sent, and no filter of anybody's", () => {
    const sourceOf = (bearerTokens?: boolean): string =>
      emitSpringBuild({
        name: "shop",
        basePackage: "shop",
        ...(bearerTokens === undefined ? {} : { bearerTokens }),
      }).files[0]?.content ?? "";
    const libraries = (source: string): readonly string[] =>
      [...source.matchAll(/^    implementation '([^']+)'$/gm)].map(([, name]) => name ?? "");

    expect(libraries(sourceOf())).toEqual(["org.springframework.boot:spring-boot-starter-webmvc"]);
    expect(sourceOf(false)).toBe(sourceOf());
    expect(libraries(sourceOf(true))).toEqual([
      "org.springframework.boot:spring-boot-starter-webmvc",
      "org.springframework.security:spring-security-oauth2-jose",
    ]);
  });

  it.each([undefined, "postgres" as const])(
    "serves no file out of the jar, database %s",
    (database) => {
      const { files } = emitSpringBuild({
        name: "shop",
        basePackage: "com.example.shop",
        ...(database === undefined ? {} : { database }),
      });

      const settings = files.find(
        ({ path }) => path === "src/main/resources/application.properties",
      )?.content;

      expect(settings).toMatch(/^spring\.web\.resources\.add-mappings=false$/m);
      // Nothing reads a body before a handler does: see `readsNoBodyBeforeAHandlerDoes`.
      expect(settings).toMatch(/^spring\.mvc\.formcontent\.filter\.enabled=false$/m);
      expect(settings).toMatch(/^spring\.servlet\.multipart\.enabled=false$/m);
    },
  );

  it.each([8, 11, 16, 18, 24, 26, 17.5, Number.NaN])("refuses Java %s by name", (release) => {
    expect(build(release).files).toEqual([]);
    expect(errorsOf(build(release))[0]).toContain(
      `compiles for Java 17, 21, 25, and not for ${release}`,
    );
  });

  it("locks every version, its own plugins' too, and says how the locks are written", () => {
    const source = build().files[0]?.content ?? "";

    // Before the plugins, which is the one place it is read in time for them.
    expect(source.indexOf("resolutionStrategy.activateDependencyLocking()")).toBeGreaterThan(0);
    expect(source.indexOf("resolutionStrategy.activateDependencyLocking()")).toBeLessThan(
      source.indexOf("\nplugins {"),
    );
    expect(source).toContain("dependencyLocking {\n    lockAllConfigurations()\n}");
    expect(source).toContain("./gradlew dependencies --write-locks");
    // The files are Gradle's: one written here would be somebody's guess.
    expect(build().files.map((file) => file.path)).toEqual([
      "build.gradle",
      "settings.gradle",
      "gradle.properties",
      "src/main/resources/application.properties",
    ]);
  });

  it("holds the build script's commons-lang3 past the advisory Boot's plugin brings", () => {
    const source = build().files[0]?.content ?? "";
    const script = source.slice(source.indexOf("buildscript {"), source.indexOf("\nplugins {"));

    expect(script).toMatch(
      /constraints \{[^}]*GHSA-j288-q9x7-2f5v[^}]*\n +classpath 'org\.apache\.commons:commons-lang3:3\.18\.0'\n/,
    );
  });

  it("asks for no JDK of its own, which Gradle would download", () => {
    expect(
      build()
        .files.map((file) => file.content)
        .join("\n"),
    ).not.toMatch(/toolchain/i);
  });
});

/** A path as `fileOf` looks for one, with a folder before the name. */
const rooted = (file: Readonly<{ path: string; content: string }>) => ({
  ...file,
  path: `/${file.path}`,
});
