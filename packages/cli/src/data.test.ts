import { describe, expect, it } from "vitest";

import { DATA_MODULE, dataLayer, dataPath, dataProblems } from "./data.js";

/**
 * A project's data layer as its config names it, while no library is one a
 * project may have: where its module would be written, and what is said of a
 * name. What is said and written once a name is let through is
 * `project-data.test.ts`, which stands in for the registry on that day.
 */

describe("where the module that holds an app's cache is written", () => {
  it("is beside the module of pages, whichever way the path's slashes lean", () => {
    expect(DATA_MODULE).toBe("data");
    expect(dataPath("src/web/pages.tsx")).toBe("src/web/data.tsx");
    expect(dataPath("web\\src\\web\\pages.tsx")).toBe("web/src/web/data.tsx");
    expect(dataPath("pages.tsx")).toBe("data.tsx");
  });
});

describe('what is wrong with a project\'s "data"', () => {
  const web = { list: "page", app: "src/web/pages.tsx" };

  it("is nothing where there is no such key, whatever else the project lacks", () => {
    expect(dataProblems({}, "page")).toEqual([]);
    expect(dataProblems({ list: "table" }, "page")).toEqual([]);
  });

  it("is the registry's own sentence for a library that is on the roadmap, at the key", () => {
    expect(dataProblems({ ...web, data: "tanstack-query" }, "page")).toEqual([
      {
        severity: "error",
        code: "project/config-invalid",
        message: 'data library "tanstack-query" is on the roadmap but not implemented yet.',
        path: ["web", "data"],
      },
    ]);
  });

  it("is the registry's own sentence for a name it does not have", () => {
    expect(dataProblems({ ...web, data: "swr" }, "page")).toEqual([
      {
        severity: "error",
        code: "project/config-invalid",
        message: 'Unknown data library "swr". Known: tanstack-query, redux-toolkit.',
        path: ["web", "data"],
      },
    ]);
  });

  it("is that sentence alone where the project also lacks what a cache needs", () => {
    expect(dataProblems({ list: "table", data: "tanstack-query" }, "page")).toHaveLength(1);
    expect(dataProblems({ app: "src/web/data.tsx", data: "redux-toolkit" }, "page")).toHaveLength(
      1,
    );
  });
});

describe("a project's data layer", () => {
  it("is nothing while its library is one no project may have, and nothing with no key", () => {
    expect(dataLayer({ app: "src/web/pages.tsx", data: "tanstack-query" })).toBeUndefined();
    expect(dataLayer({ app: "src/web/pages.tsx" })).toBeUndefined();
  });
});
