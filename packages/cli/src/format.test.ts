import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { format } from "prettier";
import { afterEach, describe, expect, it } from "vitest";

import { formatFiles } from "./format.js";

// Generated code is formatted as the project formats, and what holds a
// project to its formatting is `prettier --check`. So the test of a formatted
// file is that check: formatting it again changes nothing.
//
// That is not the same as having been formatted once. The type below is the
// one a table or a details view takes as `related`, where a resource has a
// field that points at another record. One pass of Prettier lays the function
// type's parameter out on lines of its own, and a second pass over that puts
// it back on one. A project with such a field had two files its own check
// refused on the day they were written, and no example here had one.

const made: string[] = [];

const STYLE = { printWidth: 100, singleQuote: false, trailingComma: "all" } as const;

const project = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "formation-format-"));

  made.push(root);
  await writeFile(join(root, ".prettierrc.json"), JSON.stringify(STYLE));

  return root;
};

afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** As the emitter writes it: one line, for the formatter to lay out. */
const RELATED = [
  'import type { MouseEvent } from "react";',
  "",
  "export type NoteDetailsProps = Readonly<{ related?: Readonly<{ taskId?: ((key: string) => Readonly<{ label: string; link?: Readonly<{ href: string; onClick: (event: MouseEvent<HTMLElement>) => void }> | undefined }>) | undefined }> }>;",
  "",
].join("\n");

const formatted = async (content: string, name: string): Promise<string> => {
  const root = await project();
  const destination = join(root, "src", name);
  const result = await formatFiles([{ file: { path: `src/${name}`, content }, destination }], root);

  expect(result.kind).toBe("formatted");

  return result.kind === "formatted" ? (result.files[0]?.content ?? "") : "";
};

describe("formatting a generated file", () => {
  it("leaves nothing for the project's own format check to find", async () => {
    const written = await formatted(RELATED, "NoteDetails.tsx");

    expect(await format(written, { ...STYLE, filepath: "NoteDetails.tsx" })).toBe(written);
    // And it is the layout a second pass settles on, with the parameter on
    // the line of the function it belongs to.
    expect(written).toContain("| ((key: string) => Readonly<{");
  });

  it("is what one pass gives wherever one pass is enough", async () => {
    const source = 'export const answer = (asked: string): string => asked + "!";\n';

    expect(await formatted(source, "answer.ts")).toBe(
      await format(source, { ...STYLE, filepath: "answer.ts" }),
    );
  });
});
