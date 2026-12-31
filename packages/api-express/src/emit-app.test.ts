import type { Mounted } from "@formationjs/server-kit";
import { describe, expect, it } from "vitest";

import { composeApp } from "./emit-app.js";

// What the composed module holds whatever answers HTTP is asked of Hono's
// (`api-hono`'s `emit-app.test.ts`): one function writes all three. Here is
// the one thing that is this binding's to get right about it, the line that
// mounts, for the one app in which the name it mounts by is not the usual one.

/** A resource as it is mounted, named as the kit names one called this. */
const called = (name: string, slug: string): Mounted => ({
  slug,
  name: slug,
  from: `./resources/${slug}`,
  routes: `create${name}Routes`,
  listable: true,
  textAsJson: [],
  writes: true,
  reads: true,
  repositoryType: `${name}Repository`,
  memoryRepository: `createMemory${name}Repository`,
  database: { factory: `createPostgres${name}Repository`, clientType: "SqlClient" },
});

/** Every name the module's import lines put in scope, as it is called there. */
const importedBy = (app: string): readonly string[] =>
  [...app.matchAll(/^import (?:type )?\{([^}]*)\} from /gm)].flatMap(([, names = ""]) =>
    names
      .split(",")
      .map((name) => name.trim().replace(/^type /, ""))
      .filter((name) => name.length > 0)
      .map((name) => name.split(" as ").at(-1) ?? name),
  );

const graph = { from: "./graphql/routes", identifies: false, records: false };

describe("a graph beside a resource called Graph, on Express", () => {
  it("imports no name twice, and mounts each by a name of its own", () => {
    const app = composeApp([called("Graph", "graphs")], { graph });
    const imported = importedBy(app);

    expect(imported).toContain("createGraphRoutes");
    expect(imported.filter((name, at) => imported.indexOf(name) !== at)).toEqual([]);
    expect(app).toContain(
      'import { createGraphRoutes as createRoutesForGraph } from "./graphql/routes";',
    );
    expect(app).toContain(
      'app.use("/graphs", alone(createGraphRoutes(repositories.graphs, audit)));',
    );
    expect(app).toContain('app.use("/graphql", alone(createRoutesForGraph(repositories)));');
  });

  it("is imported by its own name beside any other resource", () => {
    const app = composeApp([called("Task", "tasks")], { graph });

    expect(app).toContain('import { createGraphRoutes } from "./graphql/routes";');
    expect(app).toContain('app.use("/graphql", alone(createGraphRoutes(repositories)));');
  });
});

describe("the wrapper every mount goes through, on Express", () => {
  it("is declared where something is mounted, and by no import of its own", () => {
    const app = composeApp([called("Task", "tasks")], {});

    expect(app).toContain("const alone =");
    expect(app).toContain('app.use("/tasks", alone(createTaskRoutes(repositories.tasks, audit)));');
    expect(importedBy(app)).not.toContain("RequestHandler");
  });

  // A project may have no resource yet, and one that drops its last has none
  // again. A function nothing calls does not compile there (`noUnusedLocals`).
  it("is left out of an app that mounts nothing", () => {
    const app = composeApp([], {});

    expect(app).toContain("const app = express();");
    expect(app).not.toContain("alone");
  });

  it("is there for a graph alone", () => {
    const app = composeApp([], { graph });

    expect(app).toContain("const alone =");
    expect(app).toContain('app.use("/graphql", alone(createGraphRoutes(repositories)));');
  });
});
