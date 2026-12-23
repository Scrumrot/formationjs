import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { headerFor } from "./header.js";
import { executeAdd, executeSync } from "./project.js";
import { executeResource } from "./resource.js";
import type { RunResult } from "./run.js";

// A web side for an API formation did not write: a client asked for with no
// API beside it. What the client does with an answer is tested where it is
// emitted (packages/client-fetch); this is what the command makes of a document.

const run = { force: false, dryRun: false };
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema: unknown) => ({ content: { "application/json": { schema } } });
const answers = (status: string, schema: unknown) => ({ responses: { [status]: json(schema) } });
const inQuery = (...names: readonly string[]) =>
  names.map((name) => ({ name, in: "query", schema: { type: "integer" } }));
const text = { type: "string", minLength: 1 };

const crm = {
  openapi: "3.1.0",
  info: { title: "CRM", version: "1" },
  paths: {
    // Not called what the record is, and counted.
    "/people": {
      get: {
        parameters: inQuery("page", "per_page"),
        ...answers("200", {
          type: "object",
          properties: {
            data: { type: "array", items: ref("Contact") },
            total: { type: "integer" },
          },
        }),
      },
      post: { requestBody: json(ref("NewContact")), ...answers("201", ref("Contact")) },
    },
    "/people/{id}": { get: answers("200", ref("Contact")) },
    // Paged, and with nothing to say how many there are.
    "/notes": {
      get: {
        parameters: inQuery("limit", "offset"),
        ...answers("200", { type: "array", items: ref("Note") }),
      },
      post: { requestBody: json({ required: ["token"] }), ...answers("201", ref("Note")) },
    },
    "/memos": { get: answers("200", { type: "array", items: ref("Keyless") }) },
  },
  components: {
    schemas: {
      Contact: {
        type: "object",
        required: ["id", "email", "score"],
        // A key formation could not mint, which is nothing to an API that does.
        properties: {
          id: { type: "string", pattern: "^c_" },
          email: text,
          score: { type: "number" },
        },
      },
      NewContact: { type: "object", required: ["email"], properties: { email: text } },
      Note: { type: "object", required: ["id"], properties: { id: { type: "integer" }, text } },
      Nowhere: { type: "object", required: ["id"], properties: { id: text } },
      Keyless: { type: "object", properties: { text } },
    },
  },
};

const at = "schemas/crm.json";
const web = { state: "zustand", ui: "mui", list: "page", app: "src/web/pages.tsx" };

const inProject = async (
  resources: readonly unknown[],
  body: (root: string, read: (path: string) => Promise<string>) => Promise<void>,
  server: Readonly<Record<string, unknown>> = {},
): Promise<void> => {
  const root = await mkdtemp(join(tmpdir(), "formation-their-api-"));

  try {
    await mkdir(join(root, "schemas"));
    await writeFile(join(root, at), JSON.stringify(crm), "utf8");
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({ server: { client: "fetch", out: "src/api", ...server }, web, resources }),
      "utf8",
    );
    await body(root, (path) => readFile(join(root, path), "utf8").catch(() => ""));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
};

const said = (result: RunResult, severity = "error"): string =>
  result.diagnostics
    .filter((diagnostic) => diagnostic.severity === severity)
    .map((diagnostic) => diagnostic.message)
    .join("\n");

describe("a web side for an API that is somebody else's", () => {
  it("is the client, the form and the pages, at the API's own paths, and no server", () =>
    inProject([{ schema: at, select: "Contact" }], async (root, read) => {
      const synced = await executeSync(run, root);

      expect(said(synced)).toBe("");
      expect(synced.files.map((file) => file.path).filter((path) => /\/[^/]+\.ts$/.test(path)))
        // No handlers, no repository and no routes.
        .toEqual(
          expect.not.arrayContaining([expect.stringMatching(/handlers|repository|routes|app\.ts/)]),
        );

      const pages = await read("src/web/pages.tsx");

      // Its page is named for the record, and asks where the API has it.
      expect(pages).toContain("createContactClient({ url: `${api.url}/people`");
      expect(pages).toContain('path: "/contacts"');
      expect(await read("src/api/contacts/client.ts")).toContain('"per_page"');
      expect(await read("src/api/contacts/useContactListPage.ts")).toContain(
        "${view.offset + view.rows.length} of ${view.total}`",
      );
      // What no body takes is shown, and not asked for.
      expect(await read("src/api/contacts/ContactListTable.tsx")).toContain("score");
      expect(await read("src/api/contacts/ContactForm/ContactForm.tsx")).not.toContain("score");
    }));

  it("types a page as its client builds one, whatever the API's key is", () =>
    inProject(
      [
        { schema: at, select: "Contact" },
        { schema: at, select: "Note" },
      ],
      async (root, read) => {
        const synced = await executeSync(run, root);

        expect(said(synced)).toBe("");

        const contacts = await read("src/api/contacts/types.ts");
        const notes = await read("src/api/notes/types.ts");

        // A key of text with no maximum length, and a whole number. Formation's
        // own routes would have no cursor for the first and one for the second,
        // and the page type once followed that rule here too: no `next` for
        // contacts, "since a cursor holds the key", and one for notes. Neither
        // is formation's API, and its client asks both by offset.
        // Read past the formatter, which breaks the longer of the two over lines.
        expect(contacts).toMatch(
          /export type ContactPage = Readonly<\{\s*items: readonly Contact\[\];\s*total: number;?\s*\}>;/,
        );
        expect(notes).toMatch(
          /export type NotePage = Readonly<\{\s*items: readonly Note\[\];\s*total: number;?\s*\}>;/,
        );
        [contacts, notes].forEach((source) => {
          expect(source).toContain(" * the list on by `offset`.");
          expect(source).not.toContain("cursor");
          // The header speaks of the next run.
          expect(source.replace(headerFor("types.ts"), "")).not.toContain("next");
        });
      },
    ));

  it("says no number of records where the API says none, and what it cannot call", () =>
    inProject([{ schema: at, select: "Note" }], async (root, read) => {
      const synced = await executeSync(run, root);

      expect(said(synced)).toBe("");
      expect(said(synced, "info")).toContain(
        "Not called: POST /notes has to be sent token, which the record does not have.",
      );
      // "1 to 20", until the end is in view.
      expect(await read("src/api/notes/useNoteListPage.ts")).toContain(
        'view.offset + view.rows.length < view.total ? "" : ` of ${view.total}`',
      );
      // Nothing to write with, so the project's forms are not for this one.
      expect(await read("src/api/notes/NoteForm/NoteForm.tsx")).toBe("");
    }));

  it("adds the schemas the API has routes for, and not the bodies beside them", () =>
    inProject([], async (root, read) => {
      const added = await executeAdd(at, { ...run, operations: [], all: true }, root);
      const config = JSON.parse(await read("formation.config.json")) as {
        resources: { select: string }[];
      };

      expect(said(added)).toBe("");
      expect(config.resources.map((entry) => entry.select)).toEqual(["Contact", "Note"]);
      expect(said(added, "warning")).toContain('"NewContact" was not added.');
    }));

  it.each([
    ["a schema no route answers with", { select: "Nowhere" }, "No path in the document answers"],
    // A record formation stores is given an id. One of somebody else's has what it has.
    ["a record nothing identifies", { select: "Keyless" }, 'no top-level field "id"'],
    [
      "an operation the API does not have",
      { select: "Contact", operations: ["list", "delete"] },
      'The document has no delete for "Contact" that can be called.',
    ],
  ])("refuses %s, and writes nothing", (_, entry, message) =>
    inProject([{ schema: at, ...entry }], async (root, read) => {
      const synced = await executeSync(run, root);

      expect(synced.ok).toBe(false);
      expect(said(synced)).toContain(message);
      expect(await read("src/web/pages.tsx")).toBe("");
    }),
  );

  it("is what the resource command writes too, for a client and no API", () =>
    inProject([], async (root, read) => {
      const made = await executeResource(
        at,
        { ...run, operations: [], client: "fetch", select: "Contact", out: "lib" },
        root,
      );

      expect(said(made)).toBe("");
      expect(await read("lib/contacts/client.ts")).toContain("createContactClient");
    }));
});
