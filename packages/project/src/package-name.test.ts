import { describe, expect, it } from "vitest";

import { packageNameProblem } from "./package-name.js";

// npm's own rules for the name of a new package, one case per rule. They are
// restated in `package-name.ts` rather than imported, so this is where a
// restatement that drifted would show.

describe("a name npm accepts for a new package", () => {
  it("has no problem", () => {
    expect(
      ["shop", "my-shop", "my.shop", "my_shop", "shop2", "@acme/shop", "@acme/my-shop.v2"].map(
        packageNameProblem,
      ),
    ).toEqual(Array.from({ length: 7 }, () => undefined));
  });
});

describe("a name npm refuses", () => {
  const refused: readonly (readonly [string, string])[] = [
    ["", "empty"],
    [" shop", "space at either end"],
    ["shop ", "space at either end"],
    [".shop", "start with a period"],
    ["@acme/.shop", "start with a period"],
    ["_shop", "start with an underscore"],
    ["node_modules", "reserves"],
    ["favicon.ico", "reserves"],
    ["http", "Node's own modules"],
    ["x".repeat(215), "214 characters"],
    ["MyShop", "capital letters"],
    ["@Acme/shop", "capital letters"],
    ["shop!", "~ ' ! ( ) *"],
    ["shop(1)", "~ ' ! ( ) *"],
    ["my shop", "URL"],
    ['my"shop', "URL"],
    ["my\\shop", "URL"],
    ["my/shop", "URL"],
    ["@acme/my/shop", "URL"],
    ["@acme", "URL"],
    ["@/shop", "URL"],
    ["shöp", "URL"],
  ];

  it.each(refused)("%j: says which rule (%s)", (name, rule) => {
    expect(packageNameProblem(name)).toContain(rule);
  });

  it("takes exactly 214 characters, the longest npm does", () => {
    expect(packageNameProblem("x".repeat(214))).toBeUndefined();
  });

  it("says one thing: the first rule broken, not every one", () => {
    // A sentence a person reads, not a list to work through. Fixing the first
    // and running again finds the next.
    expect(packageNameProblem(" My Shop!")).toContain("space at either end");
    expect(packageNameProblem(" My Shop!")).not.toContain("capital");
  });
});
