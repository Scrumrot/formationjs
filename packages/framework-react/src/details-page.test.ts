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
