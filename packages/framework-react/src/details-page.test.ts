import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { DetailsPageStateInput } from "./details-page.js";
import { emitDetailsPageState } from "./details-page.js";
import type { RelatedField } from "./related.js";

/**
 * The hook behind a page for one record, as text. That the page *works* is
 * the golden project's to say: it draws the page against the generated routes
 * and reads what a person would read. What is pinned here is what varies with
 * the resource and one golden resource cannot show: how each kind of key is
 * read out of an address, and that every reply the client can give is given
 * something to say.
 */

const input = (extra: Partial<DetailsPageStateInput> = {}): DetailsPageStateInput => ({
  name: "PurchaseOrder",
  noun: "purchase order",
  key: "uuid",
  client: {
    from: "./client",
    type: "PurchaseOrderClient",
    record: "PurchaseOrderWire",
    read: { name: "read", done: "found", others: ["not_found", "unreachable", "unexpected"] },
  },
  ...extra,
});

/**
 * A field that points at another record, with what the list's page is also
 * told of it: whether its form picks one. The two pages are handed the same
 * fields, and this one has no use for that. It is said here so that a field
 * no form picks is seen to be shown like one a form does.
 */
type Pointing = RelatedField & Readonly<{ picked: boolean }>;

/** Everything on one line with single spaces, so a pinned phrase does not depend on where a line breaks. */
const flat = (source: string): string => source.replace(/\s+/g, " ");

const syntaxErrors = (source: string): readonly string[] =>
  (
    ts.transpileModule(source, { fileName: "hook.ts", reportDiagnostics: true }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

describe("the hook behind a page for one record", () => {
  it("parses, for every kind of key", () => {
    (["string", "uuid", "integer"] as const).forEach((key) =>
      expect(syntaxErrors(emitDetailsPageState(input({ key })).file.content)).toEqual([]),
    );
  });

  it("is named for its entity, and says so to whoever draws the page", () => {
    const state = emitDetailsPageState(input());

    expect(state.binding).toEqual({
      module: "usePurchaseOrderDetailsPage",
      hook: "usePurchaseOrderDetailsPage",
    });
    expect(state.file.path).toBe("usePurchaseOrderDetailsPage.ts");
    expect(state.file.content).toContain("export const usePurchaseOrderDetailsPage = (");
    expect(state.file.content).toContain("export type PurchaseOrderDetailsPageOptions");
  });

  it("asks with the address's own text where a key is text", () => {
    (["string", "uuid"] as const).forEach((key) => {
      const source = flat(emitDetailsPageState(input({ key })).file.content);

      expect(source).toContain("client.read(id)");
      // Nothing of its own decides what a key is: the routes do, and the
      // client already refuses the few texts no address can hold.
      expect(source).not.toContain("keyOf");
    });
  });

  it("reads a number out of the address as the routes do, and asks for nothing that is not one", () => {
    const source = flat(emitDetailsPageState(input({ key: "integer" })).file.content);

    expect(source).toContain("const keyOf = (id: string): number | undefined");
    expect(source).toContain("/^\\d+$/.test(id)");
    expect(source).toContain("Number.isSafeInteger(parsed)");
    expect(source).toContain("if (key === undefined) return undefined;");
    expect(source).toContain("client.read(key)");
    // What is not a key is said to be not there, with no request made.
    expect(source).toContain(
      'key === undefined ? { kind: "refused", problem: "There is no purchase order here.',
    );
  });

  it("calls the client's method by the name the client gives it", () => {
    const source = flat(
      emitDetailsPageState(
        input({
          client: {
            ...input().client,
            read: { name: "fetchOne", done: "ok", others: ["not_found"] },
          },
        }),
      ).file.content,
    );

    expect(source).toContain("client.fetchOne(id)");
    expect(source).toContain('reply.kind === "ok"');
  });

  it("has a sentence for every reply that is not the record, and no other", () => {
    const source = flat(
      emitDetailsPageState(
        input({
          client: {
            ...input().client,
            read: {
              name: "read",
              done: "found",
              others: ["unexpected", "not_found", "forbidden", "unauthenticated", "unreachable"],
            },
          },
        }),
      ).file.content,
    );

    // Who you are, what is there, the wire: the order the list's page says them in.
    expect(source).toContain(
      'type Refused = "unauthenticated" | "forbidden" | "not_found" | "unreachable" | "unexpected";',
    );
    expect(source).toContain('forbidden: "You are not permitted to do that."');
    expect(source).not.toContain("conflict:");
    expect(source).not.toContain("invalid:");
  });

  it("says a record that is not there is not there, and not that it was removed a moment ago", () => {
    const source = emitDetailsPageState(input()).file.content;

    // The list's sentence is about a row that was in view. Somebody who
    // followed an address may never have had one.
    expect(source).toContain(
      'not_found: "There is no purchase order here. It may have been removed, or the address may be wrong."',
    );
    expect(source).not.toContain("is not there any more");
  });

  it("shows an answer only under the key it is an answer about", () => {
    const source = flat(emitDetailsPageState(input()).file.content);

    expect(source).toContain("view.answered?.id === id ? view.answered.answer : undefined");
    expect(source).toContain("loading: answer === undefined");
    // And drops the answer to a question that was called off.
    expect(source).toContain("question.signal.aborted ? undefined");
    expect(source).toContain("return () => question.abort();");
  });

  it("imports the client's types and nothing of any UI kit or router", () => {
    const imports = emitDetailsPageState(input())
      .file.content.split("\n")
      .filter((line) => line.startsWith("import "));

    expect(imports).toEqual([
      'import { useEffect, useState } from "react";',
      'import type { PurchaseOrderClient, PurchaseOrderWire } from "./client";',
    ]);
  });
});

describe("a page for a record that points at others", () => {
  const related: readonly Pointing[] = [
    {
      field: "supplierId",
      key: "string",
      to: { noun: "supplier", key: "id", label: "name" },
      picked: true,
    },
    { field: "line-of", key: "number", to: { noun: "purchase order", key: "uuid" }, picked: false },
  ];
  const written = emitDetailsPageState(input({ related }));
  const source = flat(written.file.content);

  it("parses", () => {
    expect(syntaxErrors(written.file.content)).toEqual([]);
  });

  it("takes the other resources, each optional, typed by what their clients answer", () => {
    expect(source).toContain("related?: PurchaseOrderDetailsPageRelated | undefined;");
    expect(source).toContain(
      "supplierId?: Related<string, Readonly<{ id: string; name?: string | number | null | undefined }>> | undefined;",
    );
    expect(source).toContain(
      '"line-of"?: Related<number, Readonly<{ uuid: number }>> | undefined;',
    );
    expect(source).toContain("({ client, id, related = {} }: PurchaseOrderDetailsPageOptions)");
    expect(written.binding.related).toEqual({ type: "PurchaseOrderDetailsPageRelated" });
  });

  it("asks each for the one record it points at, by its key, and shows the key until it is known", () => {
    expect(source).toContain("void read(key).then(({ record }) => {");
    expect(source).toContain(
      'shown === undefined ? undefined : (shown.supplierId ?? undefined), (item) => String(item.name ?? "").trim() === "" ? String(item.id) : String(item.name),',
    );
    expect(source).toContain('shown === undefined ? undefined : (shown["line-of"] ?? undefined)');
    expect(source).toContain(": String(shown),");
    expect(source).toContain(
      'related: { supplierId: pointed.supplierId, "line-of": pointed["line-of"], },',
    );
  });

  it("is the hook as it was for a record that points at nothing", () => {
    expect(emitDetailsPageState(input({ related: [] }))).toEqual(emitDetailsPageState(input()));
    expect(emitDetailsPageState(input()).file.content).not.toContain("related");
  });
});

// ---- Read through the app's cache -----------------------------------------------

const data = { from: "./queries", record: "usePurchaseOrderRecord" } as const;

type Held = Readonly<{ reply: unknown; asking: boolean; again: () => void }>;

type Shown = Readonly<{
  loading: boolean;
  record: unknown;
  problem: string | undefined;
  reload: () => void;
}>;

/**
 * The hook of a page that reads through a cache, run: with a React that is
 * one cell of state for each `useState` and nothing else, and with this in
 * place of the cache's hook. `draw` is the page drawn with what the cache
 * holds then, at an address, and can be called again as the cache changes
 * under the page. `asked` is what the last render handed the cache's hook
 * for a key.
 */
const pageOver = (
  key: DetailsPageStateInput["key"] = "uuid",
): Readonly<{
  draw: (held: Partial<Held>, id?: string) => Shown;
  asked: () => readonly unknown[];
}> => {
  const source = emitDetailsPageState(input({ key, data })).file.content;
  const script = ts.transpileModule(source, {
    fileName: "hook.ts",
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const cells: unknown[] = [];
  const turn: { cell: number; dirty: boolean; held: Partial<Held>; asked: unknown[] } = {
    cell: 0,
    dirty: false,
    held: {},
    asked: [],
  };
  const react = {
    useState: (initial: unknown) => {
      const at = turn.cell;

      turn.cell += 1;
      if (cells.length <= at) cells.push(initial);

      return [
        cells[at],
        (next: unknown) => {
          cells[at] = next;
          turn.dirty = true;
        },
      ];
    },
  };
  const exported: Record<string, unknown> = {};

  new Function("require", "exports", script)((name: string) => {
    // State and nothing else of React's: an effect would ask for more here.
    if (name === "react") return react;
    if (name !== "./queries") throw new Error(`Nothing stands in for "${name}".`);

    return {
      usePurchaseOrderRecord: (_client: unknown, asked: unknown): Held => {
        turn.asked.push(asked);

        return { reply: undefined, asking: false, again: () => undefined, ...turn.held };
      },
    };
  }, exported);

  const hook = exported["usePurchaseOrderDetailsPage"] as (options: unknown) => Shown;
  const render = (id: string): Shown => {
    turn.cell = 0;
    turn.dirty = false;
    turn.asked = [];

    const shown = hook({ client: {}, id });

    // Until a render set nothing, as React draws again after one that did.
    return turn.dirty ? render(id) : shown;
  };

  return {
    draw: (held, id = "7") => {
      turn.held = held;

      return render(id);
    },
    asked: () => turn.asked,
  };
};

/** A page drawn once, over what the cache holds. */
const shownWith = (
  held: Partial<Held>,
  key: DetailsPageStateInput["key"] = "uuid",
  id = "7",
): Readonly<{ shown: Shown; asked: readonly unknown[] }> => {
  const page = pageOver(key);
  const shown = page.draw(held, id);

  return { shown, asked: page.asked() };
};

describe("the hook behind a page for one record, read through the app's cache", () => {
  it("parses for every kind of key, and imports the cache's hook and one cell of state", () => {
    (["string", "uuid", "integer"] as const).forEach((key) => {
      const source = emitDetailsPageState(input({ key, data })).file.content;

      expect(syntaxErrors(source)).toEqual([]);
      expect(source).toContain('import { usePurchaseOrderRecord } from "./queries";');
      // The last answer it drew from, and nothing else of its own: an import
      // it has no use for does not compile in a project that is strict
      // about them.
      expect(source).toContain('import { useState } from "react";');
      expect(source.match(/useState</g)).toHaveLength(1);
      expect(source).not.toMatch(/useEffect|setView|type View\b/);
      expect(source).not.toContain("client.read(");
    });
  });

  it("goes on showing what it showed when the cache is told to drop what it holds, and waits once it is asked again", () => {
    const found = { kind: "found", record: { id: "7" } };
    const page = pageOver();

    expect(page.draw({ reply: found })).toMatchObject({ loading: false, record: { id: "7" } });
    // Dropped from under the page, with nothing asked: a reply to some other
    // page said the routes do not know who is asking.
    expect(page.draw({})).toMatchObject({
      loading: false,
      record: { id: "7" },
      problem: undefined,
    });
    // Asked again, by a write that was told or by the page: it waits, and
    // then says what the routes say now.
    expect(page.draw({ asking: true })).toMatchObject({ loading: true, record: undefined });
    expect(page.draw({ reply: { kind: "not_found" } })).toMatchObject({
      loading: false,
      record: undefined,
      problem:
        "There is no purchase order here. It may have been removed, or the address may be wrong.",
    });
    // A refusal that was dropped is still what the page says.
    expect(page.draw({}).problem).toBe(
      "There is no purchase order here. It may have been removed, or the address may be wrong.",
    );
  });

  it("shows nothing it kept under another address, and nothing where it never held an answer", () => {
    const page = pageOver();

    // Opened onto a cache that holds nothing and asks nothing.
    expect(page.draw({})).toMatchObject({ loading: true, record: undefined });

    page.draw({ reply: { kind: "found", record: { id: "7" } } });

    // The address changes under the page, and the cache holds nothing there.
    expect(page.draw({}, "8")).toMatchObject({ loading: true, record: undefined });
  });

  // A few of its lines, and not the file to the letter: that is held where a
  // resource is generated and compared with what `examples/golden` has
  // committed (`project-look.test.ts` and `project-web.test.ts` in the CLI).
  it("names no cache, and keeps its own answer in state, where there is none", () => {
    const source = emitDetailsPageState(input()).file.content;

    expect(source).not.toMatch(/queries|\.again\(\)/);
    expect(source).toContain('import { useEffect, useState } from "react";');
    expect(source).toContain("const START: View = { asked: { again: 0 }, answered: undefined };");
  });

  it("still keeps what its record points at, which is asked of other clients and not of the cache", () => {
    const related: readonly Pointing[] = [
      {
        field: "supplierId",
        key: "string",
        to: { noun: "supplier", key: "id", label: "name" },
        picked: true,
      },
    ];
    const source = emitDetailsPageState(input({ data, related })).file.content;

    expect(source).toContain('import { useEffect, useState } from "react";');
    expect(source).toContain("void read(key).then(({ record }) => {");
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("asks the cache for the record by the address's own text, and by its number where a key is one", () => {
    expect(shownWith({}).asked).toEqual(["7"]);
    expect(shownWith({}, "integer").asked).toEqual([7]);
  });

  it("waits while nothing is held, and shows the record once it is", () => {
    expect(shownWith({ asking: true }).shown).toMatchObject({
      loading: true,
      record: undefined,
      problem: undefined,
    });
    expect(shownWith({ reply: { kind: "found", record: { id: "7" } } }).shown).toMatchObject({
      loading: false,
      record: { id: "7" },
      problem: undefined,
    });
  });

  it("keeps the record drawn while the routes are asked for it again", () => {
    expect(
      shownWith({ reply: { kind: "found", record: { id: "7" } }, asking: true }).shown,
    ).toMatchObject({ loading: false, record: { id: "7" } });
  });

  it("says a refusal, and waits in place of saying it again while it is asked about again", () => {
    const refused = { kind: "not_found" };

    expect(shownWith({ reply: refused }).shown).toMatchObject({
      loading: false,
      record: undefined,
      problem:
        "There is no purchase order here. It may have been removed, or the address may be wrong.",
    });
    expect(shownWith({ reply: refused, asking: true }).shown).toMatchObject({
      loading: true,
      problem: undefined,
    });
  });

  it("asks the cache nothing for text that is no key, and says there is no such record", () => {
    const { shown, asked } = shownWith(
      // Whatever the cache holds where no key is asked for is not this record's.
      { reply: { kind: "found", record: { id: 1 } } },
      "integer",
      "seven",
    );

    expect(asked).toEqual([undefined]);
    expect(shown).toMatchObject({
      loading: false,
      record: undefined,
      problem:
        "There is no purchase order here. It may have been removed, or the address may be wrong.",
    });
  });

  it("asks the routes again when it is told to load again", () => {
    const again = { times: 0 };
    const { shown } = shownWith({
      reply: { kind: "unreachable" },
      again: () => {
        again.times += 1;
      },
    });

    shown.reload();

    expect(again.times).toBe(1);
  });
});

// ---- A record whose state has moves ------------------------------------------

const OTHERS = [
  "unauthenticated",
  "forbidden",
  "invalid",
  "too_large",
  "not_found",
  "not_a_move",
  "conflict",
  "changed",
  "unreachable",
  "unexpected",
];

const moves: NonNullable<DetailsPageStateInput["moves"]> = {
  field: "status",
  words: [
    { word: "draft", label: "Draft", moves: ["submitted"] },
    { word: "submitted", label: "Sent in", moves: ["approved", "draft"] },
    { word: "approved", label: "Approved", moves: [] },
  ],
  revise: { name: "revise", done: "revised", others: OTHERS },
};

const cached = { ...data, writes: "usePurchaseOrderWrites" } as const;

/** Every identifier a file has, wherever it is: what a text would have to be among to be code. */
const identifiers = (source: string): readonly string[] => {
  const file = ts.createSourceFile("hook.ts", source, ts.ScriptTarget.ES2022, true);
  const within = (node: ts.Node): readonly string[] => [
    ...(ts.isIdentifier(node) ? [node.text] : []),
    ...node.getChildren(file).flatMap(within),
  ];

  return within(file);
};

describe("the hook behind a page for one record whose state has moves", () => {
  const plain = emitDetailsPageState(input({ moves }));
  const source = flat(plain.file.content);

  it("parses for every kind of key, asking the client itself and through a cache", () => {
    (["string", "uuid", "integer"] as const).forEach((key) => {
      expect(syntaxErrors(emitDetailsPageState(input({ key, moves })).file.content)).toEqual([]);
      expect(
        syntaxErrors(emitDetailsPageState(input({ key, moves, data: cached })).file.content),
      ).toEqual([]);
    });
  });

  it("is the file it was for a record with no such state, and says nothing of moves to the page", () => {
    const without = emitDetailsPageState(input());

    expect(without.binding).toEqual({
      module: "usePurchaseOrderDetailsPage",
      hook: "usePurchaseOrderDetailsPage",
    });
    expect(without.file.content).not.toMatch(/useRef|STATES|\bmay\?|version/);
  });

  it("tells whoever draws the page that it takes who may", () => {
    expect(plain.binding.moves).toEqual({ mayType: "PurchaseOrderDetailsPageMay" });
    expect(source).toContain("export type PurchaseOrderDetailsPageMay = Readonly<{");
    expect(source).toContain("edit?: boolean;");
    expect(source).toContain("move?: (to: Word) => boolean;");
    expect(source).toContain("may?: PurchaseOrderDetailsPageMay | undefined;");
    expect(source).toContain('type Word = PurchaseOrderWire["status"];');
  });

  it("knows the table as a list, each word with what a record shows for it and what may follow", () => {
    expect(source).toContain(
      'const STATES: readonly Readonly<{ word: Word; label: string; moves: readonly Word[] }>[] = [ { word: "draft", label: "Draft", moves: ["submitted"] }, { word: "submitted", label: "Sent in", moves: ["approved", "draft"] }, { word: "approved", label: "Approved", moves: [] }, ];',
    );
  });

  it("offers the moves the word lists, but for those it was told they may not make", () => {
    expect(source).toContain(
      "drawn === undefined || may?.edit === false ? [] : (STATES.find((state) => state.word === drawn.record.status)?.moves ?? []) .filter((to) => may?.move?.(to) !== false) .map((to) => ({ word: to, label: shownAs(to), make: (): void => make(to) }));",
    );
  });

  it("asks the record whose it is where the page is told a question, and takes a plain answer too", () => {
    const asked = flat(
      emitDetailsPageState(input({ moves: { ...moves, byRecord: true } })).file.content,
    );

    expect(asked).toContain("edit?: boolean | ((record: PurchaseOrderWire) => boolean);");
    expect(asked).toContain(
      'may?.edit === false || (typeof may?.edit === "function" && may.edit(drawn.record) === false) ? []',
    );
  });

  it("keeps the version the read answered with, and makes a move as one change of the one field under it", () => {
    expect(source).toContain(
      '| Readonly<{ kind: "found"; record: PurchaseOrderWire; version: string | undefined }>',
    );
    expect(source).toContain('{ kind: "found", record: reply.record, version: reply.version }');
    expect(source).toContain("void client.revise(id, { status: to }, drawn.version).then(");
    expect(flat(emitDetailsPageState(input({ key: "integer", moves })).file.content)).toContain(
      "void client.revise(key, { status: to }, drawn.version).then(",
    );
  });

  it("asks nothing while a move is under way, or where there is no record to move", () => {
    expect(source).toContain("if (drawn === undefined || mine?.to !== undefined) return;");
    // Nor for text that is no key, where a key is a number.
    expect(flat(emitDetailsPageState(input({ key: "integer", moves })).file.content)).toContain(
      "if (key === undefined || drawn === undefined || mine?.to !== undefined) return;",
    );
    expect(source).toContain("busy: mine?.to !== undefined,");
  });

  it("has a sentence for every reply to a move that is not the record moved, and no other", () => {
    expect(source).toContain(
      `type Unmoved = ${["unauthenticated", "forbidden", "invalid", "not_found", "conflict", "changed", "not_a_move", "too_large", "unreachable", "unexpected"].map((kind) => `"${kind}"`).join(" | ")};`,
    );
    expect(source).toContain("const UNMOVED: Readonly<Record<Unmoved, string>> = {");
    // Looked up by the reply's own kind, so that one the client gains later
    // is not a key and the line stops compiling.
    expect(source).toContain('said: { kind: "unmoved", text: UNMOVED[reply.kind] }');
    expect(source).toContain('forbidden: "You are not permitted to make this move.",');
    expect(source).toContain(
      'not_a_move: "That purchase order cannot make this move from the state it is in, so nothing was changed. This page has asked for it again.",',
    );

    const behind =
      '"That purchase order was changed since this page read it, so it was not moved. This page has asked for it again."';

    expect(source).toContain(`conflict: ${behind},`);
    expect(source).toContain(`changed: ${behind},`);
    // The rest as every page says them.
    expect(source).toContain(
      'unreachable: "The server could not be reached. Check your connection and try again.",',
    );
  });

  it("reads a record held without its state as at the word a record starts as, where its type may leave it out", () => {
    [undefined, cached].forEach((through) => {
      const written = emitDetailsPageState(
        input({
          moves: { ...moves, start: "draft" },
          ...(through === undefined ? {} : { data: through }),
        }),
      ).file.content;
      const unrequired = flat(written);

      expect(syntaxErrors(written)).toEqual([]);
      // Without this the word may be `undefined`, and the file does not compile.
      expect(unrequired).toContain('type Word = NonNullable<PurchaseOrderWire["status"]>;');
      expect(unrequired).toContain('const STARTS_AS: Word = "draft";');
      expect(unrequired).toContain("state.word === (drawn.record.status ?? STARTS_AS)");
      expect(unrequired).toContain("reply.record.status ?? STARTS_AS");
      expect(unrequired).toContain(
        "const word = drawn === undefined ? undefined : (drawn.record.status ?? STARTS_AS)",
      );
    });
    // Where the schema requires the field there is no such record to read.
    expect(source).not.toContain("STARTS_AS");
  });

  it("has a sentence only for what the client can answer, and reads again after every reply but one that says nothing was stored", () => {
    const few = flat(
      emitDetailsPageState(
        input({
          moves: { ...moves, revise: { ...moves.revise, others: ["changed", "unreachable"] } },
        }),
      ).file.content,
    );

    expect(few).toContain('type Unmoved = "changed" | "unreachable";');
    expect(few).toContain("const UNSTORED: readonly string[] = [];");

    const one = emitDetailsPageState(
      input({
        moves: { ...moves, revise: { ...moves.revise, others: ["forbidden", "unreachable"] } },
      }),
    ).file.content;

    expect(flat(one)).toContain('const UNSTORED: readonly string[] = ["forbidden"];');
    expect(syntaxErrors(one)).toEqual([]);
  });

  it("shows the record the move was answered with, says so, and reads again but where nothing was stored", () => {
    // The replies the cache is not told of either, so the two ways come to
    // the same: after any other the record is read again.
    expect(source).toContain(
      'const UNSTORED: readonly string[] = ["unauthenticated", "forbidden", "invalid", "too_large"];',
    );
    expect(source).toContain(
      "...(UNSTORED.includes(reply.kind) ? {} : { asked: { again: held.asked.again + 1 }, answered: undefined }),",
    );
    // A move that was made asks again too, and goes on drawing its answer: a
    // read from before the move is called off and cannot put the old word back.
    expect(source).toContain(
      'asked: { again: held.asked.again + 1 }, // The purchase order as the routes answered, with its version: what // is drawn, and what the next move is made from, until the // read has answered. answered: { id, answer: { kind: "found", record: reply.record, version: reply.version } }, moving: { id, to: undefined, said: { kind: "moved", word: reply.record.status, text: nowSays(reply.record.status), }, },',
    );
    // Said while it is so, and dropped beside a refusal of the record itself
    // and once the record is read in another state.
    expect(source).toContain(
      'if ( mine?.said !== undefined && (answer?.kind === "refused" || (mine.said.kind === "moved" && word !== undefined && word !== mine.said.word)) ) { setView((held) => ({ ...held, moving: undefined })); }',
    );
    expect(source).toContain('const NOW = "The purchase order is now";');
    expect(source).toContain(
      "const nowSays = (word: string): string => `${NOW} ${shownAs(word)}.`;",
    );
  });

  it("drops the answer to a move that is no longer the one under way", () => {
    expect(source).toContain("held.moving !== begun ? held :");
    // Which a move under another key is, as soon as the page is drawn there.
    expect(source).toContain(
      "if (view.moving !== undefined && view.moving.id !== id) { setView((held) => ({ ...held, moving: undefined })); }",
    );
  });

  it("puts the keyboard on what says what came of a move, where it is on nothing", () => {
    expect(source).toContain("const said = useRef<HTMLDivElement>(null);");
    expect(source).toContain(
      "if (outcome !== undefined && (focused === null || focused === document.body)) { said.current?.focus(); }",
    );
    expect(source).toContain("}, [outcome, word]);");
  });

  it("writes a field that is no name as text, and one that would be the prototype as a key of its own", () => {
    const odd = flat(
      emitDetailsPageState(input({ moves: { ...moves, field: "order-state" } })).file.content,
    );

    expect(odd).toContain('type Word = PurchaseOrderWire["order-state"];');
    expect(odd).toContain('client.revise(id, { ["order-state"]: to }, drawn.version)');
    expect(odd).toContain('state.word === drawn.record["order-state"]');

    const proto = flat(
      emitDetailsPageState(input({ moves: { ...moves, field: "__proto__" } })).file.content,
    );

    // Written bare it would set the object's prototype and send nothing.
    expect(proto).toContain('client.revise(id, { ["__proto__"]: to }, drawn.version)');
  });

  it("never writes a word or the field as code, whatever they hold", () => {
    const BACKSLASH = String.fromCharCode(92);
    const words = [
      "*/ planted(1) /*",
      'x"; planted(2); "',
      "`${planted(3)}`",
      "</script><script>planted(4)</script>",
      `ends in one ${BACKSLASH}`,
      "__proto__",
      "constructor",
    ];
    const hostile: NonNullable<DetailsPageStateInput["moves"]> = {
      ...moves,
      field: "sta*/ planted(0) /*te",
      words: words.map((word, at) => ({
        word,
        label: `${word} planted(9)`,
        moves: [words[(at + 1) % words.length] ?? word],
      })),
    };

    [undefined, cached].forEach((through) => {
      const written = emitDetailsPageState(
        input({ moves: hostile, ...(through === undefined ? {} : { data: through }) }),
      ).file.content;

      expect(syntaxErrors(written)).toEqual([]);
      expect(identifiers(written)).not.toContain("planted");
      // Every word is in the table, as the text it is.
      words.forEach((word) => expect(written).toContain(JSON.stringify(word)));
    });
  });

  describe("read and written through the app's cache", () => {
    const through = flat(emitDetailsPageState(input({ moves, data: cached })).file.content);

    it("makes a move through the cache's own writes, and asks the client for nothing itself", () => {
      expect(through).toContain(
        'import { usePurchaseOrderRecord, usePurchaseOrderWrites } from "./queries";',
      );
      expect(through).toContain("const writes = usePurchaseOrderWrites(client);");
      expect(through).toContain("void writes.revise(id, { status: to }, drawn.version).then(");
      expect(through).not.toMatch(/client\.(revise|read)\(/);
    });

    it("reads nothing again itself: the cache is told by the write, and asks", () => {
      expect(through).not.toContain("UNSTORED");
      expect(through).not.toContain("setView");
    });

    it("makes no moves over a cache that names no way to write through it", () => {
      const round = emitDetailsPageState(input({ moves, data }));

      expect(round.binding.moves).toBeUndefined();
      expect(round.file.content).toBe(emitDetailsPageState(input({ data })).file.content);
    });
  });
});

type Moved = Shown &
  Readonly<{
    moves: readonly Readonly<{ word: string; label: string; make: () => void }>[];
    moving: string | undefined;
    busy: boolean;
    moved: string | undefined;
    unmoved: string | undefined;
  }>;

/**
 * The hook of a page that makes moves through a cache, run as `pageOver`
 * runs the one that only reads: one cell for each `useState` and each
 * `useRef`, an effect that is never run (there is no document here), and
 * this in place of the cache's two hooks. `answer` is what the routes say to
 * the move last asked for, and `sent` is every move asked for.
 */
const movingOver = (
  told: Partial<NonNullable<DetailsPageStateInput["moves"]>> = {},
): Readonly<{
  draw: (held: Partial<Held>, id?: string, may?: unknown) => Moved;
  sent: () => readonly (readonly unknown[])[];
  answer: (reply: unknown) => Promise<void>;
}> => {
  const script = ts.transpileModule(
    emitDetailsPageState(input({ moves: { ...moves, ...told }, data: cached })).file.content,
    {
      fileName: "hook.ts",
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
    },
  ).outputText;
  const cells: unknown[] = [];
  const turn: { cell: number; dirty: boolean; held: Partial<Held> } = {
    cell: 0,
    dirty: false,
    held: {},
  };
  const sent: (readonly unknown[])[] = [];
  const waiting: ((reply: unknown) => void)[] = [];
  const cell = (initial: unknown): number => {
    const at = turn.cell;

    turn.cell += 1;
    if (cells.length <= at) cells.push(initial);

    return at;
  };
  const react = {
    useState: (initial: unknown) => {
      const at = cell(initial);

      return [
        cells[at],
        (next: unknown) => {
          cells[at] =
            typeof next === "function" ? (next as (held: unknown) => unknown)(cells[at]) : next;
          turn.dirty = true;
        },
      ];
    },
    useRef: (initial: unknown) => cells[cell({ current: initial })],
    useEffect: () => undefined,
  };
  const exported: Record<string, unknown> = {};

  new Function("require", "exports", script)((name: string) => {
    if (name === "react") return react;
    if (name !== "./queries") throw new Error(`Nothing stands in for "${name}".`);

    return {
      usePurchaseOrderRecord: (): Held => ({
        reply: undefined,
        asking: false,
        again: () => undefined,
        ...turn.held,
      }),
      usePurchaseOrderWrites: () => ({
        revise: (...asked: readonly unknown[]) => {
          sent.push(asked);

          return new Promise((resolve) => {
            waiting.push(resolve);
          });
        },
      }),
    };
  }, exported);

  const hook = exported["usePurchaseOrderDetailsPage"] as (options: unknown) => Moved;
  const render = (id: string, may: unknown): Moved => {
    turn.cell = 0;
    turn.dirty = false;

    const shown = hook({ client: {}, id, may });

    return turn.dirty ? render(id, may) : shown;
  };

  return {
    draw: (held, id = "7", may = undefined) => {
      turn.held = held;

      return render(id, may);
    },
    sent: () => sent,
    answer: async (reply) => {
      waiting.shift()?.(reply);
      // Until the hook has heard it.
      await new Promise((resolve) => setTimeout(resolve, 0));
    },
  };
};

const foundAt = (status: string, version: string) => ({
  kind: "found",
  record: { id: "7", status },
  version,
});

describe("a move made through the app's cache", () => {
  it("is asked once, from the version the cache's answer came with, however often it is pressed", () => {
    const page = movingOver();
    const held = { reply: foundAt("draft", "v0") };
    const shown = page.draw(held);

    expect(shown.moves.map(({ word, label }) => [word, label])).toEqual([["submitted", "Sent in"]]);
    expect(shown.busy).toBe(false);

    shown.moves[0]?.make();

    const under = page.draw(held);

    expect(under).toMatchObject({ busy: true, moving: "submitted" });
    // The button as it is now drawn: what a press that got past it would call.
    under.moves[0]?.make();
    expect(page.sent()).toEqual([["7", { status: "submitted" }, "v0"]]);
  });

  it("makes no move from what the cache held as the page came to it, until the routes have answered this page", () => {
    const page = movingOver();
    // What some page was answered before this one was opened, and maybe
    // somebody else: the cache hands it over at once, and asks the routes.
    const lent = { reply: foundAt("draft", "v0"), asking: true };
    const shown = page.draw(lent);

    // Drawn meanwhile, with the buttons it would have and none of them live.
    expect(shown).toMatchObject({
      record: { status: "draft" },
      loading: false,
      busy: true,
      moving: undefined,
    });
    expect(shown.moves.map(({ word }) => word)).toEqual(["submitted"]);
    // And a press that got past a button asks nothing.
    shown.moves[0]?.make();
    expect(page.draw(lent)).toMatchObject({ busy: true, moving: undefined });
    expect(page.sent()).toEqual([]);

    // The routes answered this page: the same record, under the version it has now.
    const answered = page.draw({ reply: foundAt("draft", "v1") });

    expect(answered).toMatchObject({ busy: false, moving: undefined });
    answered.moves[0]?.make();
    expect(page.sent()).toEqual([["7", { status: "submitted" }, "v1"]]);
  });

  it("goes on making moves from its own answer while the cache asks for it again", () => {
    const page = movingOver();

    // Opened with nothing held: what comes is the routes' answer to this page.
    expect(page.draw({ asking: true })).toMatchObject({ loading: true, busy: false });

    const own = { reply: foundAt("draft", "v0") };

    expect(page.draw(own).busy).toBe(false);
    // Another page wrote, or this one was told to load again: the buttons
    // stay as they are, and a button somebody is on is not taken from them.
    const again = page.draw({ ...own, asking: true });

    expect(again.busy).toBe(false);
    again.moves[0]?.make();
    expect(page.sent()).toEqual([["7", { status: "submitted" }, "v0"]]);
  });

  it("takes what the cache holds for its own once the routes are no longer asked, whatever came of asking", () => {
    const page = movingOver();
    const lent = { reply: foundAt("draft", "v0"), asking: true };

    expect(page.draw(lent).busy).toBe(true);
    // The one request the page made as it opened is over, and the cache holds
    // what it held: as on the list's page, that is then what there is.
    expect(page.draw({ ...lent, asking: false }).busy).toBe(false);
    // And it is not withheld again when the cache next asks.
    expect(page.draw(lent).busy).toBe(false);
  });

  it("takes another answer for its own, though the cache is asking again before it is drawn", () => {
    const page = movingOver();

    expect(page.draw({ reply: foundAt("draft", "v0"), asking: true }).busy).toBe(true);

    // The routes answered this page, and a write made elsewhere had the cache
    // ask once more in the same moment. What it holds is not what it held.
    const answered = page.draw({ reply: foundAt("draft", "v1"), asking: true });

    expect(answered.busy).toBe(false);
    answered.moves[0]?.make();
    expect(page.sent()).toEqual([["7", { status: "submitted" }, "v1"]]);
  });

  it("withholds again at another address, and at the first one when the page comes back to it", () => {
    const page = movingOver();
    const first = { reply: foundAt("draft", "v0") };
    const other = { reply: { kind: "found", record: { id: "8", status: "draft" }, version: "w0" } };

    expect(page.draw({ ...first, asking: true }, "7").busy).toBe(true);
    expect(page.draw({ reply: foundAt("draft", "v1") }, "7").busy).toBe(false);
    // Another record, which the cache holds from before.
    expect(page.draw({ ...other, asking: true }, "8")).toMatchObject({
      record: { id: "8" },
      busy: true,
    });
    page.draw({ ...other, asking: true }, "8").moves[0]?.make();
    expect(page.sent()).toEqual([]);
    // Back at the first: what was answered there is by now what the cache held.
    expect(page.draw({ reply: foundAt("draft", "v1"), asking: true }, "7").busy).toBe(true);
  });

  it("draws what the move was answered with until the cache holds another answer, and moves on from that version", async () => {
    const page = movingOver();
    const before = { reply: foundAt("draft", "v0") };

    page.draw(before).moves[0]?.make();
    await page.answer({ kind: "revised", record: { id: "7", status: "submitted" }, version: "v1" });

    // The cache is asking again, and still holds the record as it was.
    const made = page.draw({ ...before, asking: true });

    expect(made).toMatchObject({
      record: { status: "submitted" },
      moved: "The purchase order is now Sent in.",
      unmoved: undefined,
      busy: false,
      loading: false,
    });
    expect(made.moves.map(({ word }) => word)).toEqual(["approved", "draft"]);
    expect(page.draw({ ...before, asking: true }).record).toEqual({ id: "7", status: "submitted" });

    // A second move before the cache has caught up names the move's version.
    made.moves[0]?.make();
    expect(page.sent()[1]).toEqual(["7", { status: "approved" }, "v1"]);
    // And the record goes on being drawn as the first move answered it.
    expect(page.draw({ ...before, asking: true })).toMatchObject({
      record: { status: "submitted" },
      busy: true,
    });
    await page.answer({ kind: "forbidden" });
    expect(page.draw({ ...before, asking: true })).toMatchObject({
      record: { status: "submitted" },
      unmoved: "You are not permitted to make this move.",
      moved: undefined,
    });

    // Once the cache has been answered, the page is the cache's again.
    const after = page.draw({ reply: foundAt("submitted", "v2") });

    expect(after.record).toEqual({ id: "7", status: "submitted" });
    after.moves[1]?.make();
    expect(page.sent()[2]).toEqual(["7", { status: "draft" }, "v2"]);
  });

  it("does not take an answer the cache was given while the move was on its way for one that came after it", async () => {
    const page = movingOver();

    page.draw({ reply: foundAt("draft", "v0") }).moves[0]?.make();

    // Asked for before the move and answered during it: the record as it was.
    const meanwhile = { reply: foundAt("draft", "v0") };

    page.draw(meanwhile);
    await page.answer({ kind: "revised", record: { id: "7", status: "submitted" }, version: "v1" });

    expect(page.draw(meanwhile).record).toEqual({ id: "7", status: "submitted" });
    expect(page.draw(meanwhile).record).toEqual({ id: "7", status: "submitted" });
    expect(page.draw({ reply: foundAt("approved", "v3") }).record).toEqual({
      id: "7",
      status: "approved",
    });
  });

  it("keeps the record the cache holds where a move was not made, and says why", async () => {
    const page = movingOver();
    const held = { reply: foundAt("draft", "v0") };

    page.draw(held).moves[0]?.make();
    await page.answer({ kind: "not_a_move", field: "status", from: "approved", moves: [] });

    expect(page.draw(held)).toMatchObject({
      record: { status: "draft" },
      busy: false,
      moved: undefined,
      unmoved:
        "That purchase order cannot make this move from the state it is in, so nothing was changed. This page has asked for it again.",
    });
  });

  it("drops the answer to a move once the page is at another address, and says nothing of it there", async () => {
    const page = movingOver();

    page.draw({ reply: foundAt("draft", "v0") }, "7").moves[0]?.make();

    const other = { reply: { kind: "found", record: { id: "8", status: "draft" }, version: "w0" } };

    expect(page.draw(other, "8")).toMatchObject({ busy: false, moving: undefined });
    await page.answer({ kind: "revised", record: { id: "7", status: "submitted" }, version: "v1" });
    expect(page.draw(other, "8")).toMatchObject({
      record: { id: "8", status: "draft" },
      busy: false,
      moved: undefined,
      unmoved: undefined,
    });
  });

  it("offers no move it was told they may not make, and none to whoever may not change the record", () => {
    const page = movingOver();
    const held = { reply: foundAt("submitted", "v0") };

    expect(page.draw(held).moves.map(({ word }) => word)).toEqual(["approved", "draft"]);
    expect(
      page
        .draw(held, "7", { move: (to: string) => to !== "approved" })
        .moves.map(({ word }) => word),
    ).toEqual(["draft"]);
    expect(page.draw(held, "7", { edit: false }).moves).toEqual([]);
    expect(page.draw(held, "7", { edit: true, move: () => true }).moves).toHaveLength(2);
    // A word the table has never heard of has no moves, and is no error.
    expect(page.draw({ reply: foundAt("archived", "v0") }).moves).toEqual([]);
    // Nor has a word nothing follows.
    expect(page.draw({ reply: foundAt("approved", "v0") }).moves).toEqual([]);
  });

  it("asks the record shown whose it is, where the page is told a question", () => {
    const page = movingOver({ byRecord: true });
    const theirs = { edit: (record: Readonly<{ status: string }>) => record.status === "draft" };

    // One record the question says yes of, and one it says no of.
    expect(
      page.draw({ reply: foundAt("draft", "v0") }, "7", theirs).moves.map(({ word }) => word),
    ).toEqual(["submitted"]);
    expect(page.draw({ reply: foundAt("submitted", "v0") }, "7", theirs).moves).toEqual([]);
    // A plain answer is still taken.
    expect(page.draw({ reply: foundAt("submitted", "v0") }, "7", { edit: false }).moves).toEqual(
      [],
    );
    expect(
      page.draw({ reply: foundAt("submitted", "v0") }, "7", { edit: true }).moves,
    ).toHaveLength(2);
  });

  it("offers the moves from the start word for a record held without its state", () => {
    const page = movingOver({ start: "draft" });
    const held = { reply: { kind: "found", record: { id: "7" }, version: "v0" } };
    const shown = page.draw(held);

    expect(shown.moves.map(({ word }) => word)).toEqual(["submitted"]);
    shown.moves[0]?.make();
    expect(page.sent()).toEqual([["7", { status: "submitted" }, "v0"]]);
  });

  it("stops saying a move was made once the record is read again in another state", async () => {
    const page = movingOver();
    const before = { reply: foundAt("draft", "v0") };

    page.draw(before).moves[0]?.make();
    await page.answer({ kind: "revised", record: { id: "7", status: "submitted" }, version: "v1" });
    expect(page.draw({ ...before, asking: true }).moved).toBe("The purchase order is now Sent in.");
    // Read again as the move left it: still so, and still said.
    expect(page.draw({ reply: foundAt("submitted", "v1") }).moved).toBe(
      "The purchase order is now Sent in.",
    );
    // Somebody else has moved it since: the sentence would no longer be true.
    expect(page.draw({ reply: foundAt("approved", "v2") })).toMatchObject({
      record: { status: "approved" },
      moved: undefined,
      unmoved: undefined,
    });
    // Dropped for good: it does not come back if the record does.
    expect(page.draw({ reply: foundAt("submitted", "v3") }).moved).toBeUndefined();
  });

  it("says one thing where a move was not made and the record then is not there to read", async () => {
    const page = movingOver();
    const held = { reply: foundAt("draft", "v0") };

    page.draw(held).moves[0]?.make();
    await page.answer({ kind: "unreachable" });
    // The record is still what the cache holds: the move's sentence is said.
    expect(page.draw(held)).toMatchObject({
      record: { status: "draft" },
      problem: undefined,
      unmoved: "The server could not be reached. Check your connection and try again.",
    });
    // The cache asked again and was refused: that is said, and once.
    expect(page.draw({ reply: { kind: "unreachable" } })).toMatchObject({
      record: undefined,
      problem: "The server could not be reached. Check your connection and try again.",
      unmoved: undefined,
    });
    // And the move's sentence does not come back with the record.
    expect(page.draw(held)).toMatchObject({ record: { status: "draft" }, unmoved: undefined });
  });
});
