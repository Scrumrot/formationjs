import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { DetailsPageStateInput } from "./details-page.js";
import { emitDetailsPageState } from "./details-page.js";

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
  const related: NonNullable<DetailsPageStateInput["related"]> = [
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
