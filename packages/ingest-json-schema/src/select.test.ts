import { describe, expect, it } from "vitest";

import { fromJsonSchema, readsAsObject, titleOf } from "./from-json-schema.js";
import { everySchema, selectSchema } from "./select.js";

const Pet = { type: "object", properties: { name: { type: "string" } } };
const brief = (document: unknown) =>
  everySchema(document).map(({ name, select, aliasOf }) => [name, select, aliasOf]);

describe("every schema in a document", () => {
  it("is each one it names, selected by that name", () => {
    expect(
      brief({ openapi: "3.1.0", components: { schemas: { Pet, Status: { enum: ["a"] } } } }),
    ).toEqual([
      ["Pet", "Pet", undefined],
      ["Status", "Status", undefined],
    ]);
  });

  it("is the document as well, where it is a schema itself", () => {
    expect(brief({ ...Pet, title: "Owner", $defs: { Pet } })).toEqual([
      ["Owner", undefined, undefined],
      ["Pet", "Pet", undefined],
    ]);
  });

  it("selects what it says it selects, when a name is in two stores or is written like a pointer", () => {
    const document = {
      $defs: { Pet, "#odd/one~": { type: "object", description: "odd" } },
      definitions: { Pet: { ...Pet, description: "the other" } },
    };

    // A name alone finds the first of the two `Pet`s whichever was meant.
    everySchema(document).forEach((entry) => {
      const found = selectSchema(document, entry.select);

      expect(found.kind === "found" ? found.schema : undefined).toBe(entry.schema);
    });
    expect(brief(document).map(([, select]) => select)).toEqual([
      "Pet",
      "#/$defs/%23odd~1one~0",
      "#/definitions/Pet",
    ]);
  });

  it("says which is another name for which, and only where nothing is added", () => {
    const ref = { $ref: "#/$defs/Pet" };

    expect(
      brief({
        $defs: {
          Pet,
          Alias: { ...ref, description: "The same." },
          Stricter: { ...ref, required: ["name"] },
          Nowhere: { $ref: "#/$defs/Gone" },
        },
      }).map(([name, , aliasOf]) => [name, aliasOf]),
    ).toEqual([
      ["Pet", undefined],
      ["Alias", "Pet"],
      ["Stricter", undefined],
      ["Nowhere", undefined],
    ]);
  });

  it("is none, of something that is no document", () => {
    expect(everySchema("text")).toEqual([]);
    expect(everySchema({ openapi: "3.1.0" })).toEqual([]);
  });
});

describe("whether a schema is an object", () => {
  const document = { $defs: { Pet, Loop: { $ref: "#/$defs/Loop" } } };

  it.each([
    ["an object", Pet, true],
    ["a reference to one", { $ref: "#/$defs/Pet" }, true],
    ["parts that make one", { allOf: [{ $ref: "#/$defs/Pet" }, Pet] }, true],
    ["some words", { enum: ["a", "b"] }, false],
    ["a list of them", { type: "array", items: Pet }, false],
    ["a choice of them", { oneOf: [Pet, { $ref: "#/$defs/Pet" }] }, false],
    ["a reference to itself", document.$defs.Loop, false],
    ["no schema at all", 7, false],
  ])("%s", (_, schema, expected) => {
    expect(readsAsObject(schema, document)).toBe(expected);
  });
});

describe("the title of a schema", () => {
  const order = { ...Pet, title: "Purchase Order" };
  const definitions = { order, alias: { $ref: "#/definitions/order" }, bare: Pet };

  // Beside what a form is named, which is the same title wherever its document has no other
  // name for it: whoever asks this asks what the reader will do.
  it.each([
    ["its own", { ...order }, "Purchase Order", "PurchaseOrder"],
    [
      "of what it refers to",
      { $ref: "#/definitions/order", definitions },
      "Purchase Order",
      "PurchaseOrder",
    ],
    [
      "of what that refers to",
      { $ref: "#/definitions/alias", definitions },
      "Purchase Order",
      "PurchaseOrder",
    ],
    [
      "its own, and not of what it refers to",
      { $ref: "#/definitions/order", title: "Invoice", definitions },
      "Invoice",
      "Invoice",
    ],
    ["none", { $ref: "#/definitions/bare", definitions }, undefined, "Generated"],
    ["none, where it is blank", { ...Pet, title: " " }, undefined, "Generated"],
    [
      "none, where nothing is there",
      { $ref: "#/definitions/gone", definitions },
      undefined,
      undefined,
    ],
    ["none, of what is no schema", 7, undefined, undefined],
  ])("is %s", (_, document, title, name) => {
    const read = fromJsonSchema(document);

    expect(titleOf(document, document)).toBe(title);
    expect(read.kind === "ok" ? read.value.name : undefined).toBe(name);
  });
});
