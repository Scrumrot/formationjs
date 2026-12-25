import ts from "typescript";
import { describe, expect, it } from "vitest";

import { CONTENT_TYPE_OF, contentTypeOf, nodeBodyOf } from "./emit-body.js";

// What a generated module makes of a request's `Content-Type`, run.
//
// `contentTypeOf` is emitted as text, and what it has to get right is what it
// answers for a request, so the text is compiled the way the project it lands
// in would compile it and called with header lines as Node hands them over: a
// name, its value, the next name. That a body under two such lines is then
// refused by all three frameworks, over a real socket, is checked where they
// are: `examples/golden-api/src/graphql-bindings.test.ts`.

type ContentTypeOf = (raw: readonly string[]) => string | undefined;

const read = new Function(
  `${
    ts.transpileModule(contentTypeOf.join("\n"), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).outputText
  }\nreturn ${CONTENT_TYPE_OF};`,
)() as ContentTypeOf;

describe("what a request says its body is", () => {
  it("is what its Content-Type says, where it has one line of it, in whatever case the name was written", () => {
    expect(read(["Host", "example.test", "Content-Type", "application/json"])).toBe(
      "application/json",
    );
    expect(read(["CONTENT-TYPE", "text/csv; charset=utf-8", "Accept", "*/*"])).toBe(
      "text/csv; charset=utf-8",
    );
  });

  it("is nothing, where the request has none", () => {
    expect(read(["Host", "example.test"])).toBeUndefined();
    expect(read([])).toBeUndefined();
  });

  // The case this exists for. Node's own `headers` has the first of these and
  // says nothing of the second.
  it("is nothing, where the request has two, whatever they say and in either order", () => {
    expect(
      read(["Content-Type", "application/json", "Content-Type", "text/plain"]),
    ).toBeUndefined();
    expect(
      read(["content-type", "text/plain", "Content-Type", "application/json"]),
    ).toBeUndefined();
    // The same thing twice is still two.
    expect(
      read(["Content-Type", "application/json", "content-type", "application/json"]),
    ).toBeUndefined();
  });

  it("is not taken from a value that only looks like the name", () => {
    // A header whose value is the text `content-type` is no second line.
    expect(read(["X-Header", "content-type", "Content-Type", "application/json"])).toBe(
      "application/json",
    );
  });

  it("is one line whose value lists two types as that one value: what it says is for whatever reads it", () => {
    expect(read(["Content-Type", "application/json, text/plain"])).toBe(
      "application/json, text/plain",
    );
  });
});

describe("the lines a body is read with", () => {
  it("ask what the body is with it, and of the header lines as they arrived", () => {
    const lines = nodeBodyOf.join("\n");

    expect(lines).toContain(contentTypeOf.join("\n"));
    expect(lines).toContain(
      `if (!sendsJson(${CONTENT_TYPE_OF}(payload.rawHeaders))) return UNSUPPORTED;`,
    );
    expect(lines).not.toContain('headers["content-type"]');
  });

  it("say what a server has to do about a body that was refused, and what happens where none does", () => {
    const lines = nodeBodyOf.join("\n");

    expect(lines).toContain("`closing` listener");
    expect(lines).toContain("`requestTimeout`");
  });
});
