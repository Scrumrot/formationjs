import type { FieldNode, FieldShape } from "@formationjs/core";
import { ident } from "@formationjs/db-postgres";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { FIELD_KINDS } from "./emit-postgres.js";
import type { SpringOutput } from "./index.js";
import {
  MIGRATIONS_FOLDER,
  emitSpringBuild,
  emitSpringKit,
  emitSpringMigrations,
  emitSpringResource,
} from "./index.js";
import { unread } from "./migrations.js";

// The Postgres half of the emitter, as text. That the statements mean what
// they should, and that Liquibase runs what is written for it, is asked where
// there is a JDK and a server: `examples/golden-java`.

const field = (
  name: string,
  shape: FieldShape,
  extra: Partial<Omit<FieldNode, "path" | "shape">> = {},
): FieldNode => ({ path: [name], label: name, optional: false, nullable: false, ...extra, shape });

const text: FieldShape = { kind: "string" };
const moment: FieldShape = { kind: "date", time: true, encoding: "iso-string" };

const resourceOf = (
  fields: readonly FieldNode[],
  options: ResourceOptions = {},
  name = "Order",
): Resource => {
  const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const emit = (fields: readonly FieldNode[], options: ResourceOptions = {}): SpringOutput =>
  emitSpringResource({
    resource: resourceOf(fields, options),
    schemaOrigin: "generated",
    basePackage: "com.example.shop",
    database: "postgres",
  });

const contentOf = (files: SpringOutput["files"], end: string): string => {
  const found = files.find((file) => file.path.endsWith(end));

  if (found === undefined) throw new Error(`no ${end} among ${files.length} files`);
  return found.content;
};

const repositoryOf = (fields: readonly FieldNode[], options: ResourceOptions = {}): string =>
  contentOf(emit(fields, options).files, "/OrderPostgresRepository.java");

describe("a repository in Postgres", () => {
  it("is written beside the one in memory, with a test, and only where it is asked for", () => {
    const fields = [field("note", text)];
    const paths = (output: SpringOutput): readonly string[] =>
      output.files.map(({ path }) => path.split("/").at(-1) ?? "");
    const without = emitSpringResource({
      resource: resourceOf(fields),
      schemaOrigin: "generated",
      basePackage: "com.example.shop",
    });

    expect(emit(fields).diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(paths(emit(fields)).filter((path) => !paths(without).includes(path))).toEqual([
      "OrderPostgresRepository.java",
      "OrderPostgresTest.java",
    ]);
    expect(paths(without)).toContain("OrderMemoryRepository.java");
  });

  it("binds every value by a name, and leaves no number of a parameter behind", () => {
    const source = repositoryOf([
      field("note", text),
      field("price$1", { kind: "number", integer: false }),
      field("first-name", text),
    ]);

    // The one `$1` left is the property's own name.
    expect(source).toContain(String.raw`Statements.field("price$1", Kind.NUMBER, "\"price_1\"")`);
    expect(source).not.toContain("'price:");
    expect(source.replaceAll("price$1", "")).not.toMatch(/\$\d/);
    expect(source).toContain('(:note::text is null or "note" = :note)');
    expect(source).toContain(':{price$1.from}::double precision is null or "price_1" >=');
    expect(source).toContain('(:{first-name}::text is null or "first_name" = :{first-name})');
  });

  it("sends the input once however many properties it has", () => {
    const source = repositoryOf([field("a", text), field("b", text), field("c", text)]);

    expect(source.match(/:sent::jsonb/g)).toHaveLength(2);
  });

  it("holds a key of the client's to one record, and sets a stamp where there is one", () => {
    const source = repositoryOf(
      [
        field("sku", text),
        field("createdAt", moment, { readOnly: true }),
        field("updatedAt", moment, { readOnly: true }),
      ],
      { key: "sku" },
    );

    expect(source).toContain('on conflict ("sku") do nothing');
    expect(source).toContain('"updated_at" = now()');
    expect(source).not.toMatch(/"created_at" = now/);
    // Nothing of the input is written over, so none is sent.
    expect(source.match(/:sent::jsonb/g)).toHaveLength(1);
  });

  it("names the field an order goes by for the kit to write, and writes any other out", () => {
    const repository = repositoryOf([
      field("size", { kind: "number", integer: true }),
      field("price", { kind: "number", integer: false }),
      field("day", { kind: "date", time: false, encoding: "iso-string" }),
      field("ready", { kind: "boolean" }),
      field("at", moment),
      field("note", text),
      field("blank", { kind: "number", integer: true }, { optional: true }),
    ]).replace(/\s+/g, " ");

    expect(repository).toContain(
      [
        String.raw`Statements.orders( Statements.field("id", Kind.ID, "\"id\""),`,
        String.raw`Statements.field("size", Kind.NUMBER, "\"size\""),`,
        String.raw`Statements.field("price", Kind.NUMBER, "\"price\""),`,
        String.raw`Statements.field("day", Kind.DAY, "\"day\""),`,
        String.raw`Statements.field("ready", Kind.BOOLEAN, "\"ready\""),`,
        String.raw`Statements.field("at", Kind.INSTANT, "\"at\""),`,
        String.raw`Statements.field("note", Kind.TEXT, "\"note\""),`,
        // A blank is put last, which takes more words than the kit has for it.
        'new Statements.Ordered( "blank", false,',
      ].join(" "),
    );
    expect(repositoryOf([field("code", text)], { key: "code" }).replace(/\s+/g, " ")).toContain(
      String.raw`Statements.orders( Statements.field("code", Kind.TEXT, "\"code\""))`,
    );
  });

  it("asks the kit's own test for each order the words it is compared with here", () => {
    const orders = contentOf(
      emitSpringKit({ basePackage: "com.example.shop", database: "postgres" }).files,
      "/OrdersTest.java",
    );
    const kinds = Object.keys(FIELD_KINDS);

    // Every kind the kit's own list of them has: one more there is one to say here.
    expect(kinds).toHaveLength(7);
    kinds.forEach((kind) =>
      expect(orders.split(`said(Statements.field("it's", Kind.${kind}, `)).toHaveLength(2),
    );
  });

  it("writes no update where there is nothing to write", () => {
    expect(repositoryOf([field("sku", text)], { key: "sku" })).toMatch(/""",\n\s+null,\n/);
  });

  it("keeps a schema's text inside its text block", () => {
    const source = repositoryOf([field('a"""\\b \u00e9', text)]);

    // As Java reads it back: the escapes undone, the name is SQL's literal again.
    expect(source).toContain(`'a\\"""\\\\b \\u00e9'`);
    expect(source).toContain(`(:{a\\"""\\\\b \\u00e9}::text is null`);
    // Every block that opens closes, and none is closed by the name.
    expect((source.match(/(?<!\\)"""/g) ?? []).length % 2).toBe(0);
  });

  it("breaks a line at a hundred characters, and nowhere inside a literal", () => {
    const source = repositoryOf([field("deliveredToWarehouse", moment), field("note", text)]);

    expect(source.split("\n").filter((line) => line.length > 100)).toEqual([]);
    expect(source).toContain(`'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`);
  });

  it("refuses a filter by the name a caller is bound as, which would say who is calling", () => {
    const { files, diagnostics } = emit([field("formation.caller", text)]);

    expect(files).toEqual([]);
    expect(diagnostics[0]?.message).toContain('a caller is bound as ("formation.caller")');
  });

  it("refuses a filter whose name Spring has no way to write", () => {
    const { files, diagnostics } = emit([field("a}b", text)]);

    expect(files).toEqual([]);
    expect(diagnostics[0]?.message).toContain(
      'a brace or a colon, or is the one a caller is bound as ("a}b")',
    );
  });
});

describe("a name that comes from a schema", () => {
  it("is quoted, with a quote in it doubled, so that it can end nothing", () => {
    expect(ident("orders")).toBe('"orders"');
    expect(ident('a" ; drop table "b')).toBe('"a"" ; drop table ""b"');
  });

  it("is letters, digits and underscores by then, whatever the schema said", () => {
    const source = repositoryOf([field('x" ; drop table "orders', text)]);

    const statements = source
      .replace(/'[^']*'/g, "''")
      .replace(/:\{[^}]*\}/g, ":name")
      .replace(/Statements\.field\(\s*"(?:\\.|[^"\\])*",/g, "");

    expect(statements).toContain('"x_drop_table_orders"');
    expect(statements.replace(/\s+/g, " ")).toContain(
      String.raw`Kind.TEXT, "\"x_drop_table_orders\""`,
    );
    expect(statements).not.toContain("drop table");
  });
});

describe("the migrations", () => {
  const first = resourceOf([field("note", text)]);
  const second = resourceOf([field("note", text), field("size", text, { optional: true })]);
  const start = emitSpringMigrations({ resources: [first], previous: undefined, existing: [] });

  it("are one changeset to a file, named for the file, whole and unsplit", () => {
    const content = contentOf(start.files, "0001_create_orders.sql");

    expect(content.split("\n").slice(0, 4)).toEqual([
      "--liquibase formatted sql",
      "",
      "--changeset formation:0001_create_orders splitStatements:false stripComments:false logicalFilePath:0001_create_orders.sql",
      "-- Migration 0001: creates orders.",
    ]);
    expect(content.match(/--changeset/g)).toHaveLength(1);
  });

  it("are added to: a later one is a file of its own, and nothing before it is written again", () => {
    const later = emitSpringMigrations({
      resources: [second],
      previous: contentOf(start.files, "snapshot.json"),
      existing: ["0001_create_orders.sql", "snapshot.json"],
    });
    const paths = later.files.map(({ path }) => path);
    const master = "/db.changelog-master.yaml";

    expect(paths).not.toContain(`${MIGRATIONS_FOLDER}/0001_create_orders.sql`);
    expect(paths.filter((path) => path.endsWith(".sql"))).toHaveLength(1);
    expect(contentOf(later.files, ".sql")).toContain("--changeset formation:0002_");
    expect(contentOf(later.files, master)).toBe(contentOf(start.files, master));
  });

  it("are none where nothing changed", () => {
    const again = emitSpringMigrations({
      resources: [first],
      previous: contentOf(start.files, "snapshot.json"),
      existing: ["0001_create_orders.sql", "snapshot.json"],
    });

    expect(again.files.filter(({ path }) => path.endsWith(".sql"))).toEqual([]);
    expect(contentOf(again.files, "snapshot.json")).toBe(contentOf(start.files, "snapshot.json"));
  });

  it("hold no instruction to Liquibase but the two, whatever a schema's prose begins with", () => {
    const WORDS = [
      "changeset a:b",
      "rollback drop table orders",
      "Preconditions apply",
      "precondition-sql-check x",
      "comment: yes",
      "comments",
      "validCheckSum: any",
      "ignoreLines:start",
      "ignore:1",
      "property name:a value:b",
      "liquibase formatted sql",
    ];
    const { sql, refused } = unread(
      ["-- Migration", ...WORDS.map((said) => `  -- ${said} \${x}`), "create table x ();"].join(
        "\n",
      ),
    );
    const lines = sql.split("\n");

    // Each is there, and none as Liquibase looks for it.
    expect(refused).toEqual([]);
    expect(lines.slice(1, -1)).toEqual(WORDS.map((said) => `  -- > ${said} $ {x}`));
    expect([lines[0], lines.at(-1)]).toEqual(["-- Migration", "create table x ();"]);
  });

  it("name no setting for Liquibase to fill in, and store the text all the same", () => {
    const content = contentOf(
      emitSpringMigrations({
        resources: [
          resourceOf([
            field("plan", {
              kind: "enum",
              options: [{ value: "a${b}\\c'd", label: "a" }],
            }),
          ]),
        ],
        previous: undefined,
        existing: [],
      }).files,
      ".sql",
    );

    expect(content).not.toContain("${");
    expect(content).toContain("E'a$\\x7bb}\\\\c''d'");
  });

  it("are refused where a value's own line would be an instruction", () => {
    const value = "'a\n--rollback drop table x'";

    expect(unread(`insert into x values (${value});`).refused).toEqual([value]);
    expect(unread("select 'a', '--rollback b', E'\\\\', '--';").refused).toEqual([]);
  });

  it("are refused where a line of a value would open a rollback in a block comment", () => {
    // Not a line of dashes, and read all the same: every line after it would leave the
    // statement, up to one that ends a block comment, and a default would be stored short.
    const opens = "'a\n/* liquibase rollback\nx\n*/\nb'";
    const spaced = "'a /*  Liquibase   ROLLBACK \nb'";

    expect(unread(`alter table x alter y set default ${opens};`).refused).toEqual([opens]);
    expect(unread(`insert into x values (${spaced});`).refused).toEqual([spaced]);
    // On a value's last line it is followed by the rest of the statement, and opens nothing.
    expect(unread("select 'a\n/* liquibase rollback', 1;").refused).toEqual([]);
    // And in the planner's own comment it is taken apart, since a comment may be changed.
    expect(unread("-- see /* liquibase rollback\nselect 1;").sql).toBe(
      "-- see / * liquibase rollback\nselect 1;",
    );
  });
});

describe("the kit and the build", () => {
  const build = (database?: "postgres"): SpringOutput =>
    emitSpringBuild({
      name: "shop",
      basePackage: "com.example.shop",
      ...(database === undefined ? {} : { database }),
    });
  const kit = (database?: "postgres"): SpringOutput =>
    emitSpringKit({
      basePackage: "com.example.shop",
      ...(database === undefined ? {} : { database }),
    });

  it("say nothing of a database to a project that has none", () => {
    [...build().files, ...kit().files].forEach(({ path, content }) =>
      expect(content, path).not.toMatch(/liquibase|jdbc|hikari|DATABASE_URL|"memory"/i),
    );
    expect(build().files).toHaveLength(4);
  });

  it("name the licence of Liquibase where its version is chosen", () => {
    const gradle = contentOf(build("postgres").files, "build.gradle");

    expect(gradle).toMatch(/FSL-1\.1-ALv2, which is not an open-source licence/);
    expect(gradle).toContain("'org.springframework.boot:spring-boot-starter-liquibase'");
    expect(gradle).toContain("implementation 'org.postgresql:postgresql'");
  });

  it("migrate only where they are told to, and send Liquibase's maker nothing", () => {
    const { files } = build("postgres");

    expect(contentOf(files, "/application.properties")).toMatch(
      /^spring\.liquibase\.enabled=false$[\s\S]*^spring\.liquibase\.analytics-enabled=false$/m,
    );
    expect(contentOf(files, "/application-migrate.properties")).toMatch(
      /^spring\.liquibase\.enabled=true$/m,
    );
    files.forEach(({ content }) => expect(content).not.toMatch(/password\s*=/i));
  });

  it("check coverage whether or not a database is named, and say which tests did not run", () => {
    // The check was once left out where no database was named. A limit that is
    // sometimes not looked at is one a project can be under for months.
    const gradle = contentOf(build("postgres").files, "build.gradle");

    expect(gradle).toMatch(
      /^check \{\n {4}dependsOn jacocoTestReport, jacocoTestCoverageVerification$/m,
    );
    expect(gradle).not.toMatch(/jacocoTestCoverageVerification \{\s*onlyIf/);
    expect(gradle).toContain("Coverage was checked without them.");
    // And on CI the tests are not left out at all.
    expect(gradle).toMatch(/if \(onCi && !databaseGiven\) \{\s*throw new GradleException/);
  });

  it("tell Spring who explains a failed start, by the package the kit is in", () => {
    expect(contentOf(kit("postgres").files, "/spring.factories")).toContain(
      "=com.example.shop.kit.NotReadyAnalyzer\n",
    );
    // And who puts the records in memory where no database is named.
    expect(contentOf(kit("postgres").files, "/spring.factories")).toContain(
      "org.springframework.boot.EnvironmentPostProcessor=com.example.shop.kit.MemoryByDefault\n",
    );
  });

  it("make the statements the kit's own test runs, as a resource's are made", () => {
    const made = contentOf(kit("postgres").files, "/NoteStatements.java");

    expect(made).toMatch(/^package com\.example\.shop\.kit;\n/);
    expect(made).toContain('create table "notes"');
    expect(made).toContain('on conflict ("slug") do nothing');
  });

  it("are laid out in a hundred columns, with every gap filled", () => {
    kit("postgres").files.forEach(({ path, content }) => {
      const long = content
        .split("\n")
        .filter((line) => line.length > 100 && !/^ {4}[A-Z]+\("/.test(line));

      expect([path, long]).toEqual([path, []]);
      expect(content).not.toMatch(/%(?:KIT|EMAIL|UUID|DAY|INSTANT|PROFILES)%/);
    });
  });
});
