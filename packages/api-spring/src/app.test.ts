import { planMigration, tableDefinition } from "@formationjs/db-postgres";
import type { Resource, ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { SpringAppOutput } from "./index.js";
import {
  emitSpringApp,
  emitSpringKit,
  emitSpringMigrations,
  emitSpringOpenApi,
  folderOf,
  inLiquibase,
  packageIn,
  packageProblem,
  testFolderOf,
} from "./index.js";

const resourceOf = (name: string, options: ResourceOptions = {}): Resource => {
  const outcome = resourceFromForm(
    {
      name,
      fields: [
        {
          path: ["note"],
          label: "note",
          optional: false,
          nullable: false,
          shape: { kind: "string" },
        },
      ],
      diagnostics: [],
    },
    options,
  );

  if (outcome.kind === "failed") throw new Error("resource did not derive");
  return outcome.value;
};

const contentOf = (output: SpringAppOutput, end: string): string => {
  const found = output.files.find((file) => file.path.endsWith(end));

  if (found === undefined) throw new Error(`no ${end} among ${output.files.length} files`);
  return found.content;
};

describe("a project's package", () => {
  it.each(["shop", "com.example.shop", "my_api", "a1", "mil.agency.records", "app"])(
    "may be %s",
    (name) => {
      expect(packageProblem(name)).toBeUndefined();
      expect(packageIn(folderOf(name))).toEqual({ kind: "read", basePackage: name });
      expect(testFolderOf(name)).toBe(`src/test/java/${name.replaceAll(".", "/")}`);
    },
  );

  // Text from a command line, on its way into the path of every class and into its source.
  it.each([
    "",
    ".",
    "..",
    "com..shop",
    ".shop",
    "shop.",
    "../../etc",
    "a/b",
    "a\\b",
    "C:shop",
    "Shop",
    "com.example.my-shop",
    "1shop",
    "shop; import java.io.*",
    'shop"); Runtime.getRuntime().exec("x',
    "shop\n",
    "shop\u0000",
    "shop$",
    "shop.*",
    "sh\u043ep",
    "com.class.shop",
    "new",
    "true",
    "java.lang",
    "java",
    "javax.x",
    "jakarta.x",
    "org.springframework",
    "org.springframework.shop",
    "org",
    "com",
    "liquibase",
    // Where the library that answers GraphQL keeps its classes, and what it brings.
    "graphql",
    "graphql.shop",
    "org.dataloader",
    "org.reactivestreams.shop",
    "a".repeat(101),
    // A folder of this name is one Windows cannot open, or check out.
    "aux",
    "com.example.con",
    "nul.shop",
    "com.lpt1.shop",
    "com.example.com9",
  ])("may not be %j, and nothing is written for it", (name) => {
    expect(packageProblem(name)).toBeTypeOf("string");
    [
      emitSpringApp({ basePackage: name, resources: [] }),
      emitSpringKit({ basePackage: name, database: "postgres" }),
    ].forEach((output) => {
      expect(output.files).toEqual([]);
      expect(output.diagnostics.map(({ severity }) => severity)).toEqual(["error"]);
    });
  });

  it.each([
    "src/resources",
    "src/main/java",
    "src/main/java/",
    "src/main/javascript/shop",
    "src/main/java/../../../outside",
    "src/main/java/com.example",
    "../src/main/java/shop",
    "/src/main/java/shop",
    "src/main/java//shop",
    "src/main/java/Shop",
  ])("is not read from the folder %s", (folder) => {
    expect(packageIn(folder).kind).toBe("refused");
  });

  it("is read from a folder however its ends are written", () => {
    ["./src/main/java/com/shop", "src/main/java/com/shop/"].forEach((folder) =>
      expect(packageIn(folder)).toEqual({ kind: "read", basePackage: "com.shop" }),
    );
  });
});

describe("the class a service is started with", () => {
  it("takes storage in Postgres or in memory, and never the kit's own", () => {
    const source = contentOf(
      emitSpringApp({ basePackage: "com.example.shop", resources: [resourceOf("Order")] }),
      "src/main/java/com/example/shop/Application.java",
    );

    expect(source).toMatch(/^package com\.example\.shop;\n/);
    expect(source).toMatch(
      /@Profile\("!memory"\)[\s\S]*?classes = PostgresRepository\.class[\s\S]*?static class InPostgres/,
    );
    expect(source).toMatch(
      /@Profile\("memory"\)[\s\S]*?classes = MemoryRepository\.class[\s\S]*?static class InMemory/,
    );
    expect(source).toContain(
      String.raw`private static final String KIT = "com\\.example\\.shop\\.kit\\..*";`,
    );
    expect(source).not.toMatch(/%[A-Z]+%/);
  });

  it("is tested by asking every list and its health check, as somebody it does not know", () => {
    const anyone = { kind: "anyone" } as const;
    const signedIn = { kind: "signed-in" } as const;
    const source = contentOf(
      emitSpringApp({
        basePackage: "shop",
        resources: [
          resourceOf("Order"),
          resourceOf("Secret"),
          resourceOf("Notice"),
          resourceOf("Drop", { operations: ["create"] }),
        ],
        guards: {
          secrets: { access: { list: signedIn, read: anyone } },
          notices: { access: { list: anyone, create: signedIn } },
        },
      }),
      "src/test/java/shop/ApplicationTest.java",
    );

    expect([...source.matchAll(/"(\d+ \/[\w/]+)"/g)].map((match) => match[1])).toEqual([
      "200 /orders",
      "401 /secrets",
      "200 /notices",
      // Open to anyone, in a project that asks who is calling.
      "200 /health",
      "200 /health/ready",
    ]);
    // The one with no list is started with the rest all the same.
    expect(source).toContain("private static final int RESOURCES = 4;");
  });

  it("answers who is calling, in a project that identifies its callers and in no other", () => {
    const input = { basePackage: "shop", resources: [resourceOf("Order")] };
    const asking = emitSpringApp({ ...input, identifies: true });
    const added = asking.files
      .map(({ path }) => path)
      .filter((path) => !emitSpringApp(input).files.some((file) => file.path === path));

    expect(added).toEqual([
      "src/main/java/shop/kit/WhoAmI.java",
      "src/test/java/shop/kit/WhoAmITest.java",
    ]);
    expect(contentOf(asking, "kit/WhoAmI.java")).toContain('PATH = "/whoami"');
    expect(contentOf(asking, "ApplicationTest.java")).toContain('"200 /whoami"');
    expect(contentOf(emitSpringApp(input), "ApplicationTest.java")).not.toContain("whoami");
    asking.files.forEach(({ path, content }) => {
      expect(
        content.split("\n").filter((line) => line.length > 100),
        path,
      ).toEqual([]);
      expect(content, path).not.toMatch(/%[A-Z]+%/);
    });
  });

  it("is written for a project that has no resource yet", () => {
    const source = contentOf(
      emitSpringApp({ basePackage: "shop", resources: [] }),
      "ApplicationTest.java",
    );

    expect(source).toMatch(/List\.of\(\s*"200 \/health",\s*"200 \/health\/ready"\)/);
    expect(source).toContain("private static final int RESOURCES = 0;");
  });
});

describe("what is written once for a project", () => {
  it("wraps the plan it is given as it would wrap its own", () => {
    const resources = [resourceOf("Order")];
    const planned = planMigration({
      previous: undefined,
      existing: [],
      tables: resources.map(tableDefinition),
    });

    expect(planned.migration).toBeDefined();
    expect(inLiquibase(planned)).toEqual(
      emitSpringMigrations({ resources, previous: undefined, existing: [] }),
    );
  });

  it("calls the service what it calls itself, and by the document's name where it says nothing", () => {
    const output = emitSpringOpenApi({
      resources: [resourceOf("Order")],
      name: "shop",
      version: "0.0.1",
      basePackage: "shop",
      path: "/described.json",
    });

    expect(contentOf(output, "/OpenApi.java")).toContain(
      '@Value("${spring.application.name:}") String name',
    );
    expect(contentOf(output, "/OpenApi.java")).toContain('"/described.json"');
  });

  it("reads a password from its file for each connection, and says the records are in memory", () => {
    const kit = emitSpringKit({ basePackage: "shop", database: "postgres" });

    // Handed to the pool as something to ask, and not as a password: what
    // it answers with is asked in a running service (`DatabasePasswordTest`).
    expect(contentOf(kit, "main/java/shop/kit/DatabaseUrl.java")).toContain(
      "pool.setCredentialsProvider(",
    );
    expect(contentOf(kit, "/MemoryConfiguration.java")).toMatch(/LOG\.warn\(/);
    expect(contentOf(kit, "/MemoryByDefault.java")).toContain("DATABASE_URL");
    // Nothing of a database's is in a project without one.
    expect(
      emitSpringKit({ basePackage: "shop" }).files.filter(({ path }) =>
        /Database|MemoryBy|MemoryConf|spring\.factories/.test(path),
      ),
    ).toEqual([]);
  });
});
