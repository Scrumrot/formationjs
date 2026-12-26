import { describe, expect, it } from "vitest";

import { dataLibraries, dataLibraryIds, testRunnerIds, testRunners } from "./catalog.js";
import type { StackSelection } from "./resolve-stack.js";
import type { AuthId } from "./server.js";
import { authIds } from "./server.js";
import {
  compatibleStateLibraries,
  compatibleUiLibraries,
  resolveData,
  resolveStack,
  resolveTests,
  resolveUi,
  uiSelection,
} from "./resolve-stack.js";

const pilot: StackSelection = {
  framework: "react",
  stateLibrary: "zustand",
  uiLibrary: "mui",
  schemaLibrary: "zod",
  syntax: "ts",
  testRunners: [],
};

describe("resolveStack", () => {
  it("accepts the pilot stack and pins bare mui to the current major", () => {
    const result = resolveStack(pilot);

    expect(result.kind === "valid" && result.stack.uiMajor).toBe(9);
  });

  it("accepts every schema input the pilot ingests", () => {
    const kinds = ["zod", "json-schema", "openapi"].map(
      (schemaLibrary) => resolveStack({ ...pilot, schemaLibrary }).kind,
    );

    expect(kinds).toEqual(["valid", "valid", "valid"]);
  });

  it("honors an explicit supported major", () => {
    const result = resolveStack({ ...pilot, uiLibrary: "mui@7" });

    expect(result.kind === "valid" && result.stack.uiMajor).toBe(7);
  });

  it("refuses a major the output is not verified against, naming the ones that are", () => {
    // 8 never existed and 6 is unverified; both must fail rather than be
    // rounded to a neighbour.
    const messages = ["mui@8", "mui@6"].map((uiLibrary) => {
      const result = resolveStack({ ...pilot, uiLibrary });

      return result.kind === "invalid" ? result.diagnostics[0]?.message : "valid";
    });

    expect(messages[0]).toMatch(/MUI 8 is not a supported target\. Supported: mui@7, mui@9/);
    expect(messages[1]).toMatch(/MUI 6 is not a supported target/);
  });

  it("accepts a library with nothing to pin, and gives its stack no major", () => {
    const result = resolveStack({ ...pilot, uiLibrary: "shadcn" });

    expect(result.kind === "valid" && result.stack.uiLibrary).toBe("shadcn");
    expect(result.kind === "valid" && "uiMajor" in result.stack).toBe(false);
  });

  it("refuses a version on a library that has none to choose from", () => {
    // shadcn components are files in the app; there is no installed major the
    // output could be verified against, so accepting one would be a pretence.
    const result = resolveStack({ ...pilot, uiLibrary: "shadcn@2" });

    expect(result.kind === "invalid" && result.diagnostics[0]?.message).toMatch(
      /takes no version; write "shadcn", not "shadcn@2"/,
    );
  });

  it("distinguishes a planned option from an unknown one", () => {
    const planned = resolveStack({ ...pilot, framework: "vue" });
    const unknown = resolveStack({ ...pilot, framework: "ember" });

    expect(planned.kind === "invalid" && planned.diagnostics[0]?.message).toMatch(
      /roadmap but not implemented/,
    );
    expect(unknown.kind === "invalid" && unknown.diagnostics[0]?.message).toMatch(
      /Unknown framework/,
    );
  });

  it("says a planned state library is planned rather than unknown", () => {
    const result = resolveStack({ ...pilot, stateLibrary: "formik" });

    expect(result.kind === "invalid" && result.diagnostics[0]?.message).toMatch(
      /state library "formik" is on the roadmap/,
    );
  });

  it("refuses JavaScript output instead of silently writing TypeScript", () => {
    const result = resolveStack({ ...pilot, syntax: "js" });

    expect(result.kind === "invalid" && result.diagnostics[0]?.message).toMatch(/not implemented/);
  });

  it("refuses a test runner until one actually emits specs", () => {
    expect(resolveStack({ ...pilot, testRunners: ["vitest"] }).kind).toBe("invalid");
  });

  it("refuses a browser's run of one form, and says where it is asked for", () => {
    // Available, and not here: a form is no app to start. Passed over, a
    // `generate --tests playwright` would write no test and say nothing.
    const result = resolveStack({ ...pilot, testRunners: ["playwright"] });

    expect(result.kind === "invalid" && result.diagnostics.map(({ message }) => message)).toEqual([
      "Playwright runs a whole app in a browser, and one form is no app to start. It is asked for where a project is created: formation create --tests playwright.",
    ]);
  });

  it("reports every bad option at once rather than stopping at the first", () => {
    const result = resolveStack({ ...pilot, framework: "ember", uiLibrary: "bootstrap" });

    expect(result.kind === "invalid" && result.diagnostics).toHaveLength(2);
  });

  it("does not pile a compatibility error on top of an unknown-option error", () => {
    // "vue is planned" is the one real problem here; adding "mui does not
    // support vue" would read as two failures when there is one.
    const result = resolveStack({ ...pilot, framework: "vue" });

    expect(result.kind === "invalid" && result.diagnostics).toHaveLength(1);
  });
});

describe("uiSelection", () => {
  it("splits an id from its pinned major", () => {
    expect(uiSelection("mui@7")).toEqual({ id: "mui", major: "7" });
    expect(uiSelection("mui")).toEqual({ id: "mui", major: undefined });
  });
});

describe("what the wizard offers", () => {
  it("lists only shipped libraries for the framework", () => {
    expect(compatibleStateLibraries("react")).toEqual([
      "zustand",
      "formstand",
      "react-hook-form",
      "tanstack-form",
    ]);
    expect(compatibleUiLibraries("react")).toEqual(["mui", "shadcn"]);
    expect(compatibleUiLibraries("vue")).toEqual([]);
  });
});

describe("resolveUi", () => {
  // For a component that is only drawn (a table): the UI library's part of
  // `resolveStack`, answered without a state library to resolve beside it.
  it("resolves a bare library to its current major, and a pinned one to that", () => {
    expect(resolveUi("mui", "react")).toEqual({
      kind: "valid",
      ui: { uiLibrary: "mui", uiMajor: 9 },
    });
    expect(resolveUi("mui@7", "react")).toEqual({
      kind: "valid",
      ui: { uiLibrary: "mui", uiMajor: 7 },
    });
  });

  it("gives a library that pins no major none", () => {
    expect(resolveUi("shadcn", "react")).toEqual({ kind: "valid", ui: { uiLibrary: "shadcn" } });
  });

  it("refuses what resolveStack refuses, in the same words", () => {
    const whole = (uiLibrary: string): readonly string[] => {
      const resolution = resolveStack({ ...pilot, uiLibrary });

      return resolution.kind === "invalid"
        ? resolution.diagnostics.map((diagnostic) => diagnostic.message)
        : [];
    };
    const alone = (uiLibrary: string): readonly string[] => {
      const resolution = resolveUi(uiLibrary, "react");

      return resolution.kind === "invalid"
        ? resolution.diagnostics.map((diagnostic) => diagnostic.message)
        : [];
    };

    // Unknown, a major it does not support, a major where none is taken.
    ["bootstrap", "mui@8", "shadcn@2"].forEach((asked) => {
      expect(alone(asked)).toHaveLength(1);
      expect(alone(asked)).toEqual(whole(asked));
    });
  });

  it("refuses a library under a framework it does not run on", () => {
    const resolution = resolveUi("mui", "vue");

    expect(resolution.kind).toBe("invalid");
  });
});

describe("resolveTests", () => {
  const said = (value: string, auth: AuthId): readonly string[] => {
    const resolution = resolveTests(value, auth);

    return resolution.kind === "invalid"
      ? resolution.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`)
      : [];
  };

  it("lets a project whose routes are open have Playwright's run, and no other", () => {
    // Written down: a sign-in in the browser is what the other two wait for.
    expect(authIds.map((auth) => [auth, resolveTests("playwright", auth).kind])).toEqual([
      ["none", "valid"],
      ["oidc", "invalid"],
      ["client-certificate", "invalid"],
    ]);
    expect(said("playwright", "oidc")).toEqual([
      "stack/incompatible: Playwright's run of an app signs nobody in, and an app created with --auth oidc is behind a sign-in. It is written for --auth: none.",
    ]);
  });

  it("says a runner that is planned is on the roadmap, and one it has not heard of is unknown", () => {
    expect(said("vitest", "none")[0]).toContain('test runner "vitest" is on the roadmap');
    expect(said("cypress", "none")[0]).toContain('Unknown test runner "cypress"');
  });

  it("says of every browser's runner which ways of asking it is written for", () => {
    // One that said none would be refused whatever a project asked.
    expect(
      testRunnerIds.filter(
        (id) => testRunners[id].style === "browser" && (testRunners[id].auths ?? []).length === 0,
      ),
    ).toEqual([]);
  });
});

describe("resolveData", () => {
  const said = (value: string): readonly string[] => {
    const resolution = resolveData(value);

    return resolution.kind === "invalid"
      ? resolution.diagnostics.map((diagnostic) => `${diagnostic.code}: ${diagnostic.message}`)
      : [];
  };

  it("takes exactly the libraries the registry lists as available", () => {
    // Held to the table and not to a list written here, so that the day one
    // is made available this needs no edit and still says something.
    expect(dataLibraryIds.filter((id) => resolveData(id).kind === "valid")).toEqual(
      dataLibraryIds.filter((id) => dataLibraries[id].status === "available"),
    );
  });

  // Written down, so that opening the key to a library is a line somebody
  // changed here on purpose: a library is one more package in every project
  // that names it.
  it("lets a project name TanStack Query, and not yet Redux Toolkit", () => {
    expect(dataLibraryIds.map((id) => [id, resolveData(id).kind])).toEqual([
      ["tanstack-query", "valid"],
      ["redux-toolkit", "invalid"],
    ]);
  });

  it("says a library that is named and not written yet is on the roadmap, in the words every choice is told", () => {
    const planned = dataLibraryIds.filter((id) => dataLibraries[id].status === "planned");

    expect(planned.map(said)).toEqual(
      planned.map((id) => [
        `stack/incompatible: data library "${id}" is on the roadmap but not implemented yet.`,
      ]),
    );
  });

  it("says a name the registry does not have is unknown, and names the ones it has", () => {
    expect(said("swr")).toEqual([
      'stack/unknown-option: Unknown data library "swr". Known: tanstack-query, redux-toolkit.',
    ]);
  });

  it("names the package each is imported from", () => {
    // What a generated module imports, and so what a project installs.
    expect(dataLibraryIds.map((id) => dataLibraries[id].package)).toEqual([
      "@tanstack/react-query",
      "@reduxjs/toolkit",
    ]);
  });
});
