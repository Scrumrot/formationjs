import { describe, expect, it } from "vitest";

import { withImportsEnded } from "./relative-imports.js";

const ended = (
  files: Readonly<Record<string, string>>,
  ending: "js" | "ts",
  beside: readonly string[] = [],
): Readonly<Record<string, string>> =>
  Object.fromEntries(
    withImportsEnded(
      Object.entries(files).map(([path, content]) => ({ path, content })),
      beside,
      ending,
    ).map((file) => [file.path, file.content]),
  );

const PROJECT = {
  "src/out/app.ts": 'import type { Task } from "./tasks";\nimport { Hono } from "hono";\n',
  "src/out/tasks/index.ts": 'export * from "./model";\n',
  "src/out/tasks/model.ts": "export type Task = string;\n",
  "src/out/tasks/TaskForm/index.ts": 'export { TaskForm } from "./TaskForm";\n',
  "src/out/tasks/TaskForm/TaskForm.tsx":
    'import {\n  a,\n  b,\n} from "../model";\nimport "./style";\n',
  "src/out/tasks/TaskForm/style.ts": "",
};

describe("the ending of a relative import", () => {
  it("names the file that is built, its index where the import is of a folder", () => {
    const files = ended(PROJECT, "js");

    expect(files["src/out/app.ts"]).toBe(
      'import type { Task } from "./tasks/index.js";\nimport { Hono } from "hono";\n',
    );
    expect(files["src/out/tasks/index.ts"]).toBe('export * from "./model.js";\n');
    expect(files["src/out/tasks/TaskForm/index.ts"]).toBe(
      'export { TaskForm } from "./TaskForm.js";\n',
    );
    expect(files["src/out/tasks/TaskForm/TaskForm.tsx"]).toBe(
      'import {\n  a,\n  b,\n} from "../model.js";\nimport "./style.js";\n',
    );
  });

  it("names the file that is there, for a program run unbuilt", () => {
    const files = ended(PROJECT, "ts");

    expect(files["src/out/app.ts"]).toContain('"./tasks/index.ts"');
    expect(files["src/out/tasks/TaskForm/index.ts"]).toContain('"./TaskForm.tsx"');
  });

  it("reaches a schema of the project's own, wherever it is and whatever kind of module", () => {
    const of = (specifier: string, beside: string, ending: "js" | "ts") =>
      ended({ "src/out/tasks/schema.ts": `export { a } from "${specifier}";\n` }, ending, [beside])[
        "src/out/tasks/schema.ts"
      ];

    expect(of("../../task", "src/task.ts", "js")).toBe('export { a } from "../../task.js";\n');
    expect(of("../../../../shared/task", "../shared/task.ts", "ts")).toBe(
      'export { a } from "../../../../shared/task.ts";\n',
    );
    // It is written with its ending already: see `import-specifier.ts`.
    expect(of("../../task.mjs", "src/task.mts", "js")).toBe(
      'export { a } from "../../task.mjs";\n',
    );
    expect(of("../../task.mjs", "src/task.mts", "ts")).toBe(
      'export { a } from "../../task.mts";\n',
    );
  });

  it("leaves alone what is no import, a module it does not know, and a file that is no TypeScript", () => {
    const files = {
      "src/a.ts": [
        '// taken from "./b";',
        ' * it comes from "./b";',
        'const text = "from \\"./b\\";";',
        'import { c } from "./elsewhere";',
        "",
      ].join("\n"),
      "src/b.ts": "",
      "src/mod.rs": 'from "./b";\n',
    };

    expect(ended(files, "js")).toEqual(files);
  });
});
