import { describe, expect, it } from "vitest";

import { unusedName } from "./unused-name.js";

describe("a name nothing else in a module has", () => {
  const app = (name: string): string => name.replace(/Page$/, "AppPage");

  it("is the name asked for, where that is free", () => {
    expect(unusedName("TaskPage", ["TaskListPage", "TaskDetailsPage"], app)).toBe("TaskPage");
    expect(unusedName("TaskPage", [], app)).toBe("TaskPage");
  });

  it("is the next one, where it is taken", () => {
    expect(unusedName("TaskListPage", ["TaskListPage"], app)).toBe("TaskListAppPage");
  });

  it("goes on until one is free", () => {
    expect(unusedName("TaskListPage", ["TaskListPage", "TaskListAppPage"], app)).toBe(
      "TaskListAppAppPage",
    );
  });

  it("takes whatever the next one is, a shorter name among them", () => {
    expect(unusedName("QueryClient", ["QueryClient"], () => "AppCache")).toBe("AppCache");
  });

  it("ends where the next name is one of two that are handed back in turn", () => {
    const turn = (name: string): string => (name === "A" ? "B" : "A");

    expect(unusedName("A", ["A", "B"], turn)).toBe("B_");
    expect(unusedName("A", ["A", "B", "B_"], turn)).toBe("B__");
  });

  it("ends, with a name that is free, where what makes the next name makes the same one", () => {
    const stuck = (): string => "createRoutesForGraph";

    expect(unusedName("createGraphRoutes", ["createGraphRoutes"], stuck)).toBe(
      "createRoutesForGraph",
    );
    expect(
      unusedName("createGraphRoutes", ["createGraphRoutes", "createRoutesForGraph"], stuck),
    ).toBe("createRoutesForGraph_");
    expect(
      unusedName(
        "createGraphRoutes",
        ["createGraphRoutes", "createRoutesForGraph", "createRoutesForGraph_"],
        stuck,
      ),
    ).toBe("createRoutesForGraph__");
  });
});
