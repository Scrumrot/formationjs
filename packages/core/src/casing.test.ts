import { describe, expect, it } from "vitest";

import {
  camelCase,
  labelFromName,
  pascalCase,
  singularize,
  startingWithArticle,
  withArticle,
} from "./casing.js";
import { pathExpr, ref } from "./component-ir.js";

describe("casing", () => {
  it("splits camelCase, separators and acronyms the same way for labels and identifiers", () => {
    expect(labelFromName("firstName")).toBe("First Name");
    expect(labelFromName("first_name")).toBe("First Name");
    expect(labelFromName("APIKey")).toBe("API Key");
    expect(pascalCase("emergency-contacts")).toBe("EmergencyContacts");
    expect(camelCase("NewPet")).toBe("newPet");
  });

  it("keeps a digit-leading key usable as an identifier", () => {
    expect(pascalCase("2fa")).toBe("_2fa");
  });
});

describe("singularize", () => {
  it("reverses the common plurals", () => {
    expect(singularize("Emergency Contacts")).toBe("Emergency Contact");
    expect(singularize("Categories")).toBe("Category");
    expect(singularize("Addresses")).toBe("Address");
  });

  it("leaves singulars that merely end in s alone", () => {
    // A surviving plural is lost polish; "Statu" in a rendered form is a bug.
    expect(singularize("Status")).toBe("Status");
    expect(singularize("Analysis")).toBe("Analysis");
    expect(singularize("Address")).toBe("Address");
  });

  // "es" is the ending only after a hiss the word already ends in. After any other
  // letter the "e" is the word's own, and taking it gave "Add expens" and "Add cas".
  it.each([
    ["Expenses", "Expense"],
    ["Cases", "Case"],
    ["Purchases", "Purchase"],
    ["Responses", "Response"],
    ["Databases", "Database"],
    ["Sizes", "Size"],
    ["Statuses", "Status"],
    ["Classes", "Class"],
    ["Boxes", "Box"],
    ["Batches", "Batch"],
    ["Wishes", "Wish"],
    ["Line Items", "Line Item"],
    ["Todos", "Todo"],
    ["Ties", "Tie"],
    ["Movies", "Movie"],
  ])("%s is one %s", (plural, one) => {
    expect(singularize(plural)).toBe(one);
  });

  // No ending says these are one thing, so they are named.
  it.each(["Alias", "Canvas", "Atlas", "Bias", "Lens", "News", "Series", "Species", "Chaos"])(
    "%s is one thing as it stands",
    (word) => {
      expect(singularize(word)).toBe(word);
    },
  );

  it.each([
    ["Aliases", "Alias"],
    ["Canvases", "Canvas"],
    ["Lenses", "Lens"],
    ["Gases", "Gas"],
  ])("%s is one %s, whose own last letter is the s", (plural, one) => {
    expect(singularize(plural)).toBe(one);
  });
});

describe("an article before a name", () => {
  it("is an before a vowel letter, in either case, and a before any other", () => {
    expect(["InvoiceReading", "order", "Task", "uuid"].map(withArticle)).toEqual([
      "an InvoiceReading",
      "an order",
      "a Task",
      "a uuid",
    ]);
  });

  it.each([
    "User",
    "Unit",
    "Union",
    "union",
    "URL",
    "UUID",
    "Utility",
    "Usage",
    "Euro",
    "OneTimeCode",
    "one",
    "Unix",
    "UnifiedView",
  ])("is a before %s, whose vowel letter is not said as a vowel", (name) => {
    expect(withArticle(name)).toBe(`a ${name}`);
  });

  it.each([
    "Uninvited",
    "Upload",
    "Umbrella",
    "Invoice",
    "Hour",
    // "un" before an "i" as the negative, and "on" before a word that starts with "e".
    "UnimprovedLot",
    "UnidentifiedVehicle",
    "Unissued",
    "OnEvent",
    "Onerous",
  ])("is an before %s", (name) => {
    expect(withArticle(name)).toBe(`an ${name}`);
  });

  it("starts a sentence with a capital, and leaves the name as it is", () => {
    expect(["InvoiceReading", "task"].map(startingWithArticle)).toEqual([
      "An InvoiceReading",
      "A task",
    ]);
  });
});

describe("pathExpr", () => {
  it("collapses an all-static path to one string literal", () => {
    expect(pathExpr(["address", "street"])).toEqual({ kind: "lit", value: "address.street" });
  });

  it("merges static runs around expressions into a template", () => {
    expect(pathExpr([ref("path"), ref("index"), "address", "street"])).toEqual({
      kind: "template",
      parts: [ref("path"), ".", ref("index"), ".address.street"],
    });
  });
});
