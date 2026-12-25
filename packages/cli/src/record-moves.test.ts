import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { executeSync } from "./project.js";
import type { RunResult } from "./run.js";

// The browser's side of a record whose state has moves, as a project's run
// writes it: the page for one record makes the moves, the form does not, and
// the module of pages tells the page who may make which. What is held here is
// which files say so and that a resource with no moves is written as it was.
//
// What the page does when a button is pressed is run in `examples/golden`
// (`moves.test.tsx`), against the service itself.

const run = { force: false, dryRun: true };

const MOVES = {
  draft: ["proposed"],
  proposed: ["accepted", "withdrawn"],
  withdrawn: ["draft"],
};

const proposal = (moves: boolean, owned: boolean, unrequired: boolean) => ({
  title: "Proposal",
  type: "object",
  required: ["id", "title", ...(unrequired ? [] : ["status"]), ...(owned ? ["author"] : [])],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    title: { type: "string", minLength: 1 },
    ...(owned
      ? { author: { type: "string", readOnly: true, "x-formation-caller": "creator" } }
      : {}),
    status: {
      type: "string",
      enum: ["draft", "proposed", "accepted", "withdrawn"],
      default: "draft",
      ...(moves ? { "x-formation-moves": MOVES } : {}),
    },
  },
});

type Asked = Readonly<{
  /** Whether the schema's status has moves. */
  moves?: boolean;
  /** Whether a record says who made it, for a rule that goes by the record. */
  owned?: boolean;
  /** Whether the schema leaves the status out of what it requires. */
  unrequired?: boolean;
  server?: Readonly<Record<string, unknown>>;
  web?: Readonly<Record<string, unknown>>;
  resource?: Readonly<Record<string, unknown>>;
}>;

const synced = async (asked: Asked = {}): Promise<RunResult> => {
  const root = await mkdtemp(join(tmpdir(), "formation-record-moves-"));

  try {
    await mkdir(join(root, "schemas"));
    await writeFile(
      join(root, "schemas/proposal.json"),
      JSON.stringify(
        proposal(asked.moves ?? true, asked.owned ?? false, asked.unrequired ?? false),
      ),
      "utf8",
    );
    await writeFile(
      join(root, "formation.config.json"),
      JSON.stringify({
        server: {
          api: "hono",
          client: "fetch",
          auth: "oidc",
          out: "src/resources",
          ...asked.server,
        },
        web: {
          state: "zustand",
          ui: "mui",
          list: "page",
          app: "src/web/pages.tsx",
          ...asked.web,
        },
        resources: [
          {
            schema: "schemas/proposal.json",
            access: { read: "signed-in", write: "signed-in" },
            ...asked.resource,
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

const flat = (source: string): string => source.replace(/\s+/g, " ");

const IN = "src/resources/proposals";
const PAGES = "src/web/pages.tsx";
const MAP = "src/web/resource-map.tsx";
const PAGE = `${IN}/ProposalDetailsPage.tsx`;
const HOOK = `${IN}/useProposalDetailsPage.ts`;
const LIST_HOOK = `${IN}/useProposalListPage.ts`;
const FORM = `${IN}/ProposalForm/ProposalForm.tsx`;
const FORM_STATE = `${IN}/ProposalForm/store.ts`;

/** Whether the form draws a control for the state. */
const offersStatus = (result: RunResult): boolean => /path="status"/.test(written(result, FORM));

describe("the pages of a resource whose state has moves", () => {
  it("draws the moves on the page for one record, as buttons the page's own state makes", async () => {
    const result = await synced();
    const page = flat(written(result, PAGE));
    const hook = flat(written(result, HOOK));

    expect(page).toContain("may?: ProposalDetailsPageMay | undefined;");
    expect(page).toContain("useProposalDetailsPage({ client, id, may })");
    expect(page).toContain('role="group" aria-labelledby="proposal-details-page-moves"');
    expect(page).toContain("Move to");
    expect(page).toContain('role="status"');
    expect(page).toContain('role="alert" tabIndex={-1} ref={page.said}');
    expect(page).toContain("onClick={move.make}");
    // The table as the schema lists it, with the label a record shows for each word.
    expect(hook).toContain(
      '{ word: "draft", label: "Draft", moves: ["proposed"] }, { word: "proposed", label: "Proposed", moves: ["accepted", "withdrawn"] }, { word: "accepted", label: "Accepted", moves: [] }, { word: "withdrawn", label: "Withdrawn", moves: ["draft"] },',
    );
    expect(hook).toContain("void client.revise(id, { status: to }, drawn.version).then(");
  });

  it("makes them through the cache where the project has one", async () => {
    const hook = flat(written(await synced({ web: { data: "tanstack-query" } }), HOOK));

    expect(hook).toContain("const writes = useProposalWrites(client);");
    expect(hook).toContain("void writes.revise(id, { status: to }, drawn.version).then(");
    expect(hook).not.toContain("client.revise(");
  });

  it("draws the same page with a cache as without one", async () => {
    expect(written(await synced({ web: { data: "tanstack-query" } }), PAGE)).toBe(
      written(await synced(), PAGE),
    );
  });

  it("gives the form the state, so that it has no control for it and a save is no move", async () => {
    const result = await synced();

    expect(offersStatus(result)).toBe(false);
    expect(flat(written(result, FORM))).toContain("given: ProposalGiven;");
    expect(flat(written(result, FORM_STATE))).toContain(
      'export type ProposalGiven = Readonly< Pick<z.input<typeof proposalInputSchema>, "status"> >;',
    );
    // What the list's page gives it: the start for a new one, its own word for a record.
    expect(flat(written(result, LIST_HOOK))).toContain(
      'const NEW_GIVEN: ProposalGiven = { status: "draft" };',
    );
    expect(flat(written(result, LIST_HOOK))).toContain("given: proposalGivenFrom(record)");
    // And what a screen of the project's own that draws the form has to give it.
    expect(flat(written(result, MAP))).toContain('given: ["status"]');
  });

  it("keeps the list's New, and says nothing of a button left out", async () => {
    const result = await synced();

    expect(flat(written(result, LIST_HOOK))).toContain("client.create(");
    expect(result.diagnostics.filter(({ message }) => /with no .*button/.test(message))).toEqual(
      [],
    );
  });

  it("still shows the state: in the table, and in what one record shows", async () => {
    const result = await synced();

    expect(written(result, `${IN}/ProposalListTable.tsx`)).toContain("Status");
    expect(written(result, `${IN}/ProposalDetails.tsx`)).toContain("Status");
  });

  it("takes a layout that puts the state in a section: the record shows it there, and the form leaves it out", async () => {
    const result = await synced({
      resource: {
        layout: {
          form: [
            { title: "What", fields: ["title"] },
            { title: "Where it stands", fields: ["status"] },
          ],
        },
      },
    });

    expect(written(result, `${IN}/ProposalDetails.tsx`)).toContain("Where it stands");
    expect(offersStatus(result)).toBe(false);
    expect(written(result, FORM)).not.toContain("Where it stands");
    expect(written(result, FORM)).toContain("What");
  });

  it("still has no New where the form is given another field too, and says which", async () => {
    const result = await synced({ resource: { layout: { given: ["title"] } } });

    expect(flat(written(result, LIST_HOOK))).not.toContain("client.create(");
    expect(flat(written(result, MAP))).toContain('given: ["title", "status"]');
    expect(
      result.diagnostics
        .filter(({ message }) => message.includes("with no New"))
        .map(({ message }) => message),
    ).toEqual([expect.stringContaining('"title" is given to ProposalForm')]);
  });

  it("tells the page in the module of pages who may make which move", async () => {
    const pages = flat(
      written(await synced({ resource: { moves: { accepted: ["moderator"] } } }), PAGES),
    );

    expect(pages).toContain(
      'const PROPOSAL_MOVES: readonly Readonly<{ to: string; grant: Grant }>[] = [ { to: "accepted", grant: ["moderator"] }, ];',
    );
    expect(pages).toContain(
      "move: (to) => PROPOSAL_MOVES.every( (move) => move.to !== to || allows(viewer, move.grant), ),",
    );
    expect(pages).toContain("edit: allows(viewer, PROPOSAL_OPEN_TO.update),");
  });

  it("asks the record whose it is before any move, where the resource says whose a record is", async () => {
    const result = await synced({
      owned: true,
      resource: { records: { read: "all", update: "author", delete: "all" } },
    });
    const pages = flat(written(result, PAGES));
    const hook = flat(written(result, HOOK));

    expect(pages).toContain(
      "edit: allows(viewer, PROPOSAL_OPEN_TO.update) && theirs(viewer, PROPOSAL_THEIRS.update),",
    );
    // Which the page's state asks of the record it holds.
    expect(hook).toContain("edit?: boolean | ((record: ProposalWire) => boolean);");
    expect(hook).toContain("may.edit(drawn.record) === false");
  });

  it("leaves the form the state where no list page is asked for, since nothing else would make a move", async () => {
    const result = await synced({ web: { list: "table", app: undefined } });

    expect(offersStatus(result)).toBe(true);
    expect(result.files.map(({ path }) => path)).not.toContain(PAGE);
  });

  it("makes no moves where the client cannot change a record: the form keeps the state", async () => {
    const result = await synced({
      resource: { operations: ["list", "read", "create", "delete"] },
    });

    expect(offersStatus(result)).toBe(true);
    expect(written(result, PAGE)).not.toContain("Move to");
    expect(written(result, HOOK)).not.toContain("STATES");
  });
});

describe("the page of a resource whose schema does not require its state", () => {
  // A stored record's type then leaves the field out, and the routes read
  // one without it as at the word a record starts as.
  it("is told the word a record starts as, and reads a record held without its state as at it", async () => {
    const hook = flat(written(await synced({ unrequired: true }), HOOK));

    expect(hook).toContain('type Word = NonNullable<ProposalWire["status"]>;');
    expect(hook).toContain('const STARTS_AS: Word = "draft";');
    expect(hook).toContain("state.word === (drawn.record.status ?? STARTS_AS)");
  });

  it("is told nothing of it where the schema requires the state: there is no such record", async () => {
    expect(written(await synced(), HOOK)).not.toContain("STARTS_AS");
  });
});

describe("the pages of a resource whose state has no moves", () => {
  it("are written with nothing of them: no buttons, no `may`, and a form that offers the state", async () => {
    const result = await synced({ moves: false });

    expect(written(result, PAGE)).not.toMatch(/Move to|\bmay\b|role="group"/);
    expect(written(result, HOOK)).not.toMatch(/STATES|useRef|revise/);
    expect(written(result, LIST_HOOK)).not.toContain("NEW_GIVEN");
    expect(offersStatus(result)).toBe(true);
    expect(written(result, PAGES)).not.toMatch(/_MOVES|may=\{\{ edit/);
  });
});
