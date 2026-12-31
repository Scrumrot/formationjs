import type { FieldNode, FieldShape } from "@formationjs/core";
import { holdsUnseen } from "@formationjs/core";
import type { ResourceOptions } from "@formationjs/resource";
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
  emitSpringResource,
} from "./index.js";

// The branches of the emitter, as text. That the text compiles and answers as
// it should is asked where there is a JDK: `examples/golden-java`.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Omit<FieldNode, "path" | "shape">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const whole: FieldShape = { kind: "number", integer: true };
const moment: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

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
    expect(fileOf(output, "OrderResource.java")).toContain('Set.of("held", "open")');
  });

  it("stamps what the server stamps, and keeps when a record was made", () => {
    const output = emit([
      field("note", text),
      field("createdAt", moment, { readOnly: true }),
      field("updatedAt", moment, { readOnly: true }),
    ]);

    expect(fileOf(output, "OrderInput.java")).toContain("record OrderInput(String note) {}");
    expect(fileOf(output, "OrderMemoryRepository.java")).toContain(
      "new Order(key, input.note(), before == null ? now : before.createdAt(), now)",
    );
    expect(fileOf(output, "OrderResource.java")).toContain(
      'Set.of("id", "createdAt", "updatedAt")',
    );
    expect(fileOf(output, "OrderResource.java")).toContain('List.of("createdAt").contains');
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

describe("what is refused, by name and with no file written", () => {
  const plain = [field("note", text)];
  const object = (...fields: readonly FieldNode[]): FieldShape => ({ kind: "object", fields });

  it.each<readonly [string, () => SpringOutput]>([
    ["authored Zod schema", () => emit(plain, {}, { schemaOrigin: "authored" })],
    ["as CSV", () => emit(plain, {}, { csv: true })],
    ["(--openapi)", () => emit(plain, {}, { openapi: true })],
    ["an audit", () => emit(plain, {}, { audit: {} })],
    ["access rules", () => emit(plain, {}, { access: {} })],
    ['("records")', () => emit(plain, {}, { records: {} })],
    ['("follow")', () => emit([field("createdAt", moment, { readOnly: true })], { follow: true })],
    [
      '"parent", "x-formation-references"',
      () =>
        emit([
          field(
            "parent",
            { kind: "string", format: "uuid" },
            { references: { resource: "Order" } },
          ),
        ]),
    ],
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
    ['app can fill ("owner")', () => emit([...plain, field("owner", text, { readOnly: true })])],
    [
      'with a default ("state")',
      () =>
        emit([
          ...plain,
          field("state", text, { readOnly: true, optional: true, defaultValue: "a" }),
        ]),
    ],
    ["(a union)", () => emit([field("either", { kind: "union", variants: [text, whole] })])],
    [
      "items may be null",
      () => emit([field("tags", { kind: "array", of: text, nullableItems: true })]),
    ],
    [
      '"line.note", which inside a document may be left out and may be null',
      () => emit([field("line", object(field("note", text, { optional: true, nullable: true })))]),
    ],
    [
      'the pattern of "code" ((a)\\1)',
      () => emit([field("code", { kind: "string", pattern: { value: "(a)\\1" } })]),
    ],
    ["half of a surrogate pair", () => emit([field("note", text, { description: "\ud800" })])],
    ['a class named "Instant"', () => emit(plain, {}, {}, "Instant")],
    ['a class named "Handlers"', () => emit(plain, {}, {}, "Handlers")],
    ["cannot be a Java package", () => emit(plain, {}, { basePackage: "com.class" })],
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
    const plain = fileOf({ ...build(), files: build().files.map(rooted) }, "build.gradle");

    expect(plain).toContain("    options.release = 17\n");
    JAVA_RELEASES.forEach((release) => {
      const asked = fileOf({ ...build(), files: build(release).files.map(rooted) }, "build.gradle");

      expect(asked).toContain(`    options.release = ${release}\n`);
      expect(asked.replace(`options.release = ${release}`, "options.release = 17")).toBe(plain);
    });
  });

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
    expect(build().files.map((file) => file.path)).toEqual(["build.gradle", "settings.gradle"]);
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
