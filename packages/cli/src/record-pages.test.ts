import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import type { OwnScope } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import { executeSync } from "./project.js";
import type { RunResult } from "./run.js";

// The pages of a project ask of a record what the service asks of it, and
// leave out a button it would refuse. That is an authorization rule read in a
// second place, so what is held here is that it is one rule: the question in
// the module of pages and the one in the handlers of the same run are run
// over the same records and callers, for every kind of rule a write can have.
//
// What a page does with the answer is rendered in `examples/golden`
// (`record-rules.test.tsx`), against the service itself.

const run = { force: false, dryRun: true };

const NOTE = {
  title: "Note",
  type: "object",
  required: ["id", "made-by", "author", "editors", "body"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    // Not a name a dot can be put before.
    "made-by": { type: "array", items: { type: "string" } },
    author: { type: "string", readOnly: true, "x-formation-caller": "creator" },
    editors: { type: "array", items: { type: "string" } },
    body: { type: "string" },
  },
} as const;

/** The fields a rule of each kind can name. A record over the kinds, so that a new one has to be put to this. */
const NAMED: Readonly<Record<OwnScope["kind"], readonly string[]>> = {
  "caller-field": ["author"],
  "list-field": ["editors", "made-by"],
};

type Rules = Readonly<{ read?: string; write?: string; update?: string; delete?: string }>;

const synced = async (
  records: Rules | undefined,
  more: Readonly<{ operations?: readonly string[] }> = {},
): Promise<RunResult> => {
  const root = await mkdtemp(join(tmpdir(), "formation-record-pages-"));

  try {
    await mkdir(join(root, "schemas"));
    await writeFile(join(root, "schemas/note.json"), JSON.stringify(NOTE), "utf8");
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        server: { api: "hono", client: "fetch", auth: "oidc", out: "src/resources" },
        web: { state: "zustand", ui: "mui", list: "page", app: "src/web/pages.tsx" },
        resources: [
          {
            schema: "schemas/note.json",
            access: { read: "signed-in", write: "signed-in" },
            ...(records === undefined ? {} : { records }),
            ...more,
          },
        ],
      }),
      "utf8",
    );

    const result = await executeSync(run, root);

    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));

    return result;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const written = (result: RunResult, path: string): string => {
  const file = result.files.find((candidate) => candidate.path === path);

  if (file === undefined) throw new Error(`${path} was not written.`);

  return file.content;
};

const PAGES = "src/web/pages.tsx";
const HANDLERS = "src/resources/notes/handlers.ts";
const TABLE = "src/resources/notes/NoteListTable.tsx";
const HOOK = "src/resources/notes/useNoteListPage.ts";

type Holds = (record: Readonly<Record<string, unknown>>, subject: string) => boolean;

/** The question as it stands in a file after `named`, run as the JavaScript it is. */
const questionIn = (source: string, named: string): Holds | undefined => {
  const found = new RegExp(
    `${named} \\(record: \\w+, subject: string\\): boolean =>\\s*([^;,]+?)[;,]\\n`,
  ).exec(source)?.[1];

  return found === undefined
    ? undefined
    : (runInNewContext(`(record, subject) => ${found}`) as Holds);
};

const SUBJECTS = ["ana", "Ana", "an", "ben", " ana", "auth0|7", "constructor", "ana,ben"] as const;

const RECORDS = SUBJECTS.flatMap((author) =>
  [[], ["ana"], ["ben", "ana"], ["ana,ben"], ["auth0|7"]].map((names) => ({
    author,
    editors: names,
    "made-by": [...names].reverse(),
  })),
);

const answers = (holds: Holds | undefined): readonly boolean[] =>
  RECORDS.flatMap((record) => SUBJECTS.map((subject) => holds?.(record, subject) ?? true));

const FIELDS = Object.values(NAMED).flat();

describe("whose a record is to change, on the pages and in the service", () => {
  it.each(FIELDS.flatMap((update) => FIELDS.map((remove) => [update, remove] as const)))(
    "is one question where update goes by %s and delete by %s",
    async (update, remove) => {
      const result = await synced({ read: "all", update, delete: remove });
      const pages = written(result, PAGES);
      const handlers = written(result, HANDLERS);
      const [mayEdit, mayRemove] = ["update:", "delete:"].map((name) => questionIn(pages, name));
      const [writable, removable] = ["const writableBy =", "const removableBy ="].map((name) =>
        questionIn(handlers, name),
      );

      expect([mayEdit, mayRemove, writable, removable]).not.toContain(undefined);
      expect(answers(mayEdit)).toEqual(answers(writable));
      expect(answers(mayRemove)).toEqual(answers(removable));
      // And it is a question: some are told yes and some no.
      expect(new Set(answers(mayEdit)).size).toBe(2);
      expect(new Set(answers(mayRemove)).size).toBe(2);
    },
  );

  it("is asked of the button the rule is about, and of no other", async () => {
    const edits = await synced({ read: "all", update: "author", delete: "all" });

    expect(written(edits, PAGES)).toContain("theirs(viewer, NOTE_THEIRS.update)");
    expect(written(edits, PAGES)).not.toContain("NOTE_THEIRS.delete");
    expect(written(edits, TABLE)).toContain("mayEdit?:");
    expect(written(edits, TABLE)).not.toContain("mayRemove");
    expect(written(edits, HOOK)).toContain("mayEdit?.(viewed) === false");

    const removes = await synced(
      { read: "all", write: "author" },
      { operations: ["list", "read", "create", "delete"] },
    );

    expect(written(removes, PAGES)).toContain("theirs(viewer, NOTE_THEIRS.delete)");
    expect(written(removes, PAGES)).not.toContain("NOTE_THEIRS.update");
    expect(written(removes, TABLE)).not.toContain("mayEdit");
  });

  it("changes nothing where every record a caller sees is theirs to change alike", async () => {
    const plain = await synced(undefined);
    const every = await synced({ read: "editors", write: "all" });

    [PAGES, TABLE, HOOK].forEach((path) => {
      expect(written(every, path)).toBe(written(plain, path));
      expect(written(plain, path)).not.toMatch(/_THEIRS|mayEdit|mayRemove/);
    });
  });
});
