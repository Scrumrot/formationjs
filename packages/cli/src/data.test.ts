import { dataLibraries } from "@formationjs/registry";
import { describe, expect, it } from "vitest";

import {
  DATA_MODULE,
  DATA_NEEDS,
  dataLayer,
  dataPath,
  dataProblems,
  dataUninstalled,
} from "./data.js";

/**
 * A project's data layer as its config names it: where its module is
 * written, what is said of a name, and what a project is told of the package
 * its pages then import. What a project that names one is written as is
 * `project-data.test.ts`.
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

  it("is nothing for the library that is written, in a project with pages and a module to list them", () => {
    expect(dataProblems({ ...web, data: "tanstack-query" }, "page")).toEqual([]);
  });

  it("is the registry's own sentence for a library that is on the roadmap, at the key", () => {
    expect(dataProblems({ ...web, data: "redux-toolkit" }, "page")).toEqual([
      {
        severity: "error",
        code: "project/config-invalid",
        message: 'data library "redux-toolkit" is on the roadmap but not implemented yet.',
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
    expect(dataProblems({ list: "table", data: "redux-toolkit" }, "page")).toHaveLength(1);
    expect(dataProblems({ app: "src/web/data.tsx", data: "redux-toolkit" }, "page")).toHaveLength(
      1,
    );
    expect(dataProblems({ list: "table", data: "swr" }, "page")).toHaveLength(1);
  });
});

describe("a project's data layer", () => {
  it("is nothing for a library no project may have yet, and nothing with no key", () => {
    expect(dataLayer({ app: "src/web/pages.tsx", data: "redux-toolkit" })).toBeUndefined();
    expect(dataLayer({ app: "src/web/pages.tsx", data: "swr" })).toBeUndefined();
    expect(dataLayer({ app: "src/web/pages.tsx" })).toBeUndefined();
  });

  it("is the library, the module beside the pages, and what the pages are told of it", () => {
    const layer = dataLayer({ app: "src/web/pages.tsx", data: "tanstack-query" });

    expect(layer?.library).toBe("tanstack-query");
    expect(layer?.file.path).toBe("src/web/data.tsx");
    expect(layer?.provider).toEqual({
      from: "./data",
      provider: "DataProvider",
      cache: "cacheFor",
    });
    // Each name is one the module exports.
    expect(layer?.file.content).toContain("export const DataProvider = ");
    expect(layer?.file.content).toContain("export const cacheFor = ");
  });
});

describe("what a project is told of the package its pages import", () => {
  const PATH = "package.json";
  const said = (manifest: unknown): readonly string[] =>
    dataUninstalled("tanstack-query", manifest, PATH).map(
      ({ severity, code, source, message }) => `${severity} ${code} ${source}: ${message}`,
    );

  it("is the command that adds it, at the range generated code is written against", () => {
    expect(said({ dependencies: { react: "^19.0.0" } })).toEqual([
      'warning project/data-uninstalled package.json: The pages read through @tanstack/react-query ("data" under "web"), and package.json does not list it: the generated modules import it and will not build until it is there. Add it, with the package manager the project is kept with: npm install @tanstack/react-query@^5.108.9',
    ]);
  });

  it("puts it where React is: among the development packages of a front end that is bundled", () => {
    const [bundled] = said({
      dependencies: { hono: "^4.0.0" },
      devDependencies: { react: "^19.0.0" },
    });

    expect(bundled).toMatch(/npm install --save-dev @tanstack\/react-query@\^5\.108\.9$/);
  });

  it.each(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])(
    "is nothing once the manifest lists it, under %s",
    (list) => {
      expect(said({ [list]: { "@tanstack/react-query": "^5.108.9" } })).toEqual([]);
    },
  );

  it("is nothing of a manifest that was not read, and nothing for a library that brings no package yet", () => {
    expect(said(undefined)).toEqual([]);
    expect(said("not a manifest")).toEqual([]);
    expect(dataUninstalled("redux-toolkit", {}, PATH)).toEqual([]);
  });

  it("names one package, the one the registry says the library is imported from, which brings its core with it", () => {
    expect(DATA_NEEDS["tanstack-query"].map(({ name }) => name)).toEqual([
      dataLibraries["tanstack-query"].package,
    ]);
    expect(dataLibraries["tanstack-query"].package).toBe("@tanstack/react-query");
  });
});
