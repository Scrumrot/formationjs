import { describe, expect, it } from "vitest";

import type { AccessReading, AccessRules } from "./access.js";
import {
  NO_ONE,
  closedWhereUnstated,
  isGuarded,
  readAccess,
  resolveAccess,
  rolesNamed,
} from "./access.js";
import { operations } from "./resource.js";

const messages = (reading: AccessReading): readonly string[] =>
  reading.kind === "unreadable" ? reading.problems.map((problem) => problem.message) : [];

describe("readAccess", () => {
  it("reads the two words and a list of roles", () => {
    const rules = { read: "signed-in", write: ["maintainer", "admin"], list: "anyone" };

    expect(readAccess(rules)).toEqual({ kind: "read", rules });
  });

  it.each([[undefined], [null], ["signed-in"], [["maintainer"]]])(
    "refuses %j, which is not an object of rules",
    (value) => {
      expect(readAccess(value).kind).toBe("unreadable");
    },
  );

  it("refuses a rule for something that is not an operation, and names the ones there are", () => {
    expect(messages(readAccess({ reed: "anyone" }))).toEqual([
      '"reed" is not something a rule can be written for. Known: read, write, list, create, update, delete.',
    ]);
  });

  it("tells a role written as a bare word how a role is written", () => {
    expect(messages(readAccess({ write: "maintainer" }))).toEqual([
      '"write" is "maintainer", which is neither "anyone" nor "signed-in". A role is written in a list: ["maintainer"].',
    ]);
  });

  it("refuses a list of no roles, which would be a route nobody can call", () => {
    expect(messages(readAccess({ delete: [] }))[0]).toContain("lists no roles");
  });

  it("refuses the two words inside a list, where each would be a role of that name", () => {
    expect(messages(readAccess({ read: ["anyone"], write: ["signed-in", "admin"] }))).toEqual([
      '"read" lists "anyone" as a role. To open it to everybody, write "anyone" on its own, without the brackets.',
      '"write" lists "signed-in" as a role. To open it to everybody who is signed in, write "signed-in" on its own, without the brackets.',
    ]);
  });

  it("refuses a role listed twice, a role with no name, and a role that is not text", () => {
    expect(messages(readAccess({ write: ["admin", "admin"] }))).toEqual([
      '"write" lists the role "admin" more than once.',
    ]);
    expect(messages(readAccess({ write: ["admin", " "] }))).toEqual([
      '"write" has a role with no name.',
    ]);
    expect(messages(readAccess({ write: ["admin", 7] }))).toEqual([
      '"write" must be "anyone", "signed-in" or a list of role names.',
    ]);
  });

  it("says everything that is wrong, not the first thing", () => {
    expect(messages(readAccess({ reed: "anyone", write: "admin", delete: [] }))).toHaveLength(3);
  });
});

describe("resolveAccess", () => {
  it("covers list and read with `read`, and the three that change a record with `write`", () => {
    const rules: AccessRules = { read: "signed-in", write: ["maintainer"] };

    expect(resolveAccess(rules, operations)).toEqual({
      kind: "resolved",
      access: {
        list: { kind: "signed-in" },
        read: { kind: "signed-in" },
        create: { kind: "roles", roles: ["maintainer"] },
        update: { kind: "roles", roles: ["maintainer"] },
        delete: { kind: "roles", roles: ["maintainer"] },
      },
      unused: [],
    });
  });

  it("lets a rule for one operation stand in front of the rule that covers it", () => {
    const rules: AccessRules = {
      read: "signed-in",
      list: "anyone",
      write: ["maintainer"],
      delete: ["admin"],
    };
    const resolved = resolveAccess(rules, operations);

    expect(resolved.kind === "resolved" ? resolved.access : undefined).toMatchObject({
      list: { kind: "anyone" },
      read: { kind: "signed-in" },
      update: { kind: "roles", roles: ["maintainer"] },
      delete: { kind: "roles", roles: ["admin"] },
    });
  });

  it("grants nothing by omission: an operation no rule covers is reported, not opened or closed", () => {
    expect(resolveAccess({ read: "anyone" }, operations)).toEqual({
      kind: "unstated",
      operations: ["create", "update", "delete"],
    });
  });

  it("asks only about the operations the resource has", () => {
    expect(resolveAccess({ read: "anyone" }, ["list", "read"])).toEqual({
      kind: "resolved",
      access: { list: { kind: "anyone" }, read: { kind: "anyone" } },
      unused: [],
    });
  });

  it("names a rule that covers no operation the resource has", () => {
    const resolved = resolveAccess({ read: "anyone", delete: ["admin"] }, ["list", "read"]);

    expect(resolved.kind === "resolved" ? resolved.unused : undefined).toEqual(["delete"]);
  });

  it("does not call `read` unused when only `list` is taken from it", () => {
    const resolved = resolveAccess({ read: "anyone" }, ["list"]);

    expect(resolved.kind === "resolved" ? resolved.unused : undefined).toEqual([]);
  });
});

describe("what the rules come to", () => {
  it("is not guarded when every operation is open to anyone", () => {
    expect(isGuarded({ list: { kind: "anyone" }, read: { kind: "anyone" } })).toBe(false);
    expect(isGuarded({ list: { kind: "anyone" }, read: { kind: "signed-in" } })).toBe(true);
  });

  it("shuts every operation the rules leave out, and leaves the stated ones as they are", () => {
    const stated = closedWhereUnstated({ read: { kind: "signed-in" } }, ["list", "read", "delete"]);

    expect(stated).toEqual({ list: NO_ONE, read: { kind: "signed-in" }, delete: NO_ONE });
    // Nobody holds a role out of none: it is a grant no caller satisfies.
    expect(NO_ONE).toEqual({ kind: "roles", roles: [] });
    expect(isGuarded(stated)).toBe(true);
  });

  it("says nothing of an operation the resource does not have", () => {
    expect(closedWhereUnstated({ delete: { kind: "anyone" } }, ["list"])).toEqual({ list: NO_ONE });
  });

  it("names every role once, in alphabetical order", () => {
    expect(
      rolesNamed({
        read: { kind: "signed-in" },
        create: { kind: "roles", roles: ["maintainer", "admin"] },
        delete: { kind: "roles", roles: ["admin"] },
      }),
    ).toEqual(["admin", "maintainer"]);
  });
});
