import type { FieldNode, FieldShape } from "@formationjs/core";
import { describe, expect, it } from "vitest";

import type {
  Access,
  AccessReading,
  AccessRules,
  Grant,
  MoveGrants,
  RecordRules,
  RecordsReading,
  RecordsStated,
  ResolvedRecords,
} from "./access.js";
import {
  EVERY_RECORD,
  NO_ONE,
  closedWhereUnstated,
  isGuarded,
  moveGrant,
  readAccess,
  readMoves,
  readRecords,
  resolveAccess,
  resolveMoves,
  resolveRecords,
  rolesNamed,
} from "./access.js";
import type { Operation, Resource, ResourceOptions } from "./resource.js";
import { operations, referenceTarget, resourceFromForm } from "./resource.js";

const messages = (reading: AccessReading | RecordsReading): readonly string[] =>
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

describe("readRecords", () => {
  it("reads every record, and the name of a field", () => {
    const rules = { read: "members", write: "author", delete: "all" };

    expect(readRecords(rules)).toEqual({ kind: "read", rules });
    expect(readRecords({})).toEqual({ kind: "read", rules: {} });
  });

  it.each([[undefined], [null], ["all"], [["members"]]])(
    "refuses %j, which is not an object of rules",
    (value) => {
      expect(messages(readRecords(value))).toEqual([
        '"records" must be an object of rules, such as { "read": "members", "write": "author" }: each "all", or the name of the field that says whose a record is.',
      ]);
    },
  );

  it("refuses a rule for something no record rule is written for, and names the ones there are", () => {
    expect(messages(readRecords({ reed: "all" }))).toEqual([
      '"reed" is not something a record rule can be written for. Known: read, write, update, delete.',
    ]);
  });

  it("says where the answer is for the two operations that have a rule under access and none here", () => {
    expect(messages(readRecords({ list: "members", create: "all" }))).toEqual([
      '"list" is not something a record rule can be written for. Known: read, write, update, delete. A list holds the records "read" gives a caller, and no others, so "read" is the rule for it.',
      '"create" is not something a record rule can be written for. Known: read, write, update, delete. A create has no record yet to ask whose it is. Who may create one is said under "access".',
    ]);
  });

  it.each([[""], [" "], [3], [true], [null], [["members"]], [{ field: "members" }]])(
    "refuses a rule that is %j, which names no field",
    (value) => {
      expect(messages(readRecords({ read: value }))).toEqual([
        '"read" must be "all" or the name of one of the record\'s own fields.',
      ]);
    },
  );

  it("says everything that is wrong, and which rule each is about", () => {
    const reading = readRecords({ read: 3, remove: "all", write: "author" });

    expect(reading.kind === "unreadable" ? reading.problems.map((one) => one.rule) : []).toEqual([
      "read",
      "remove",
    ]);
  });
});

describe("resolveRecords", () => {
  const field = (
    name: string,
    shape: FieldShape,
    extra: Partial<
      Pick<FieldNode, "optional" | "nullable" | "readOnly" | "references" | "caller">
    > = {},
  ): FieldNode => ({
    path: [name],
    label: name,
    optional: false,
    nullable: false,
    ...extra,
    shape,
  });
  const text: FieldShape = { kind: "string" };
  const uuid: FieldShape = { kind: "string", format: "uuid" };
  const names: FieldShape = { kind: "array", of: text };
  const author = field("author", text, { readOnly: true, caller: "creator" });
  const made = (
    name: string,
    fields: readonly FieldNode[],
    options: ResourceOptions = {},
  ): Resource => {
    const outcome = resourceFromForm({ name, fields, diagnostics: [] }, options);

    if (outcome.kind === "failed") {
      throw new Error(outcome.diagnostics.map((diagnostic) => diagnostic.message).join("; "));
    }
    return outcome.value;
  };
  const signedIn = (resource: Resource): Access =>
    Object.fromEntries(resource.operations.map((operation) => [operation, { kind: "signed-in" }]));
  const opened = (resource: Resource, ...to: readonly Operation[]): Access => ({
    ...signedIn(resource),
    ...Object.fromEntries(to.map((operation) => [operation, { kind: "anyone" }])),
  });

  const thread = made("Thread", [field("title", text), field("members", names), author]);
  const threadTarget = referenceTarget(thread);
  const message = made(
    "Message",
    [
      field("body", text),
      field("threadId", uuid, { references: { resource: "Thread" } }),
      field("mentions", names),
      author,
    ],
    { others: [threadTarget] },
  );
  const members: RecordsStated = { resource: thread, rules: { read: "members", write: "author" } };

  const resolve = (
    resource: Resource,
    rules: RecordRules | undefined,
    others: readonly RecordsStated[] = [],
    access: Access = signedIn(resource),
  ): ResolvedRecords => resolveRecords({ resource, rules, access }, others);
  const problems = (
    resolved: ResolvedRecords,
  ): readonly (readonly [string, string | undefined])[] =>
    resolved.kind === "refused" ? resolved.problems.map((one) => [one.kind, one.rule]) : [];
  const said = (resolved: ResolvedRecords): readonly string[] =>
    resolved.kind === "refused" ? resolved.problems.map((one) => one.message) : [];

  it("is nothing for a resource that states no rules and points at nothing hidden", () => {
    expect(resolve(thread, undefined)).toEqual({ kind: "resolved", unused: [], warnings: [] });
    // Its thread is every caller's to see, so nothing asks a message to say more.
    expect(resolve(message, undefined, [{ resource: thread, rules: { read: "all" } }])).toEqual({
      kind: "resolved",
      unused: [],
      warnings: [],
    });
    expect(resolve(message, undefined, [{ resource: thread, rules: undefined }])).toEqual({
      kind: "resolved",
      unused: [],
      warnings: [],
    });
  });

  it("is every record where every rule says so aloud, which is what no rules meant", () => {
    expect(resolve(thread, { read: "all", write: "all" })).toEqual({
      kind: "resolved",
      records: EVERY_RECORD,
      unused: [],
      warnings: [],
    });
  });

  it("reads a field the server fills as one caller's, and a list of text as the callers it names", () => {
    expect(resolve(thread, { read: "members", update: "members", delete: "author" })).toEqual({
      kind: "resolved",
      records: {
        read: { kind: "list-field", field: "members" },
        update: { kind: "list-field", field: "members" },
        delete: { kind: "caller-field", field: "author" },
        seen: [],
      },
      unused: [],
      warnings: [],
    });
  });

  it("lets write stand for the two that change a record, and a rule of its own override it", () => {
    expect(resolve(thread, { read: "members", write: "author", update: "members" })).toEqual({
      kind: "resolved",
      records: {
        read: { kind: "list-field", field: "members" },
        update: { kind: "list-field", field: "members" },
        delete: { kind: "caller-field", field: "author" },
        seen: [],
      },
      unused: [],
      warnings: [],
    });
  });

  it("goes through a field that points at another record, with that resource whole and its rule read", () => {
    const resolved = resolve(message, { read: "threadId", write: "author" }, [members]);

    expect(resolved).toEqual({
      kind: "resolved",
      records: {
        read: {
          kind: "through",
          field: "threadId",
          to: thread,
          scope: { kind: "list-field", field: "members" },
        },
        update: { kind: "caller-field", field: "author" },
        delete: { kind: "caller-field", field: "author" },
        seen: [{ field: "threadId", to: thread, scope: { kind: "list-field", field: "members" } }],
      },
      unused: [],
      warnings: [],
    });
  });

  it("says what a resource points at that is hidden, whatever its own read rule is", () => {
    const resolved = resolve(message, { read: "all", write: "author" }, [members]);

    expect(resolved.kind === "resolved" ? resolved.records?.read : undefined).toEqual({
      kind: "all",
    });
    expect(resolved.kind === "resolved" ? resolved.records?.seen : undefined).toEqual([
      { field: "threadId", to: thread, scope: { kind: "list-field", field: "members" } },
    ]);
  });

  it("says how a record pointed at is seen where that one is itself seen through another", () => {
    const reaction = made(
      "Reaction",
      [
        field("emoji", text),
        field("messageId", uuid, { references: { resource: "Message" } }),
        author,
      ],
      { others: [referenceTarget(message)] },
    );
    const resolved = resolve(reaction, { read: "all", write: "author" }, [
      members,
      { resource: message, rules: { read: "threadId", write: "author" } },
    ]);

    // Left out, a reaction to a message of somebody else's thread would be
    // made, and one to no message refused: the answer would say it is there.
    expect(resolved.kind === "resolved" ? resolved.records?.seen : undefined).toEqual([
      {
        field: "messageId",
        to: message,
        scope: {
          kind: "through",
          field: "threadId",
          to: thread,
          scope: { kind: "list-field", field: "members" },
        },
      },
    ]);
  });

  it("finds itself where a field of its own points at it", () => {
    const folder = made(
      "Folder",
      [
        field("name", text),
        field("members", names),
        field("parentId", uuid, { references: { resource: "Folder" } }),
      ],
      {
        others: [referenceTarget(made("Folder", [field("name", text), field("members", names)]))],
      },
    );
    const resolved = resolve(folder, { read: "members", write: "members" });

    expect(resolved.kind === "resolved" ? resolved.records?.seen : undefined).toEqual([
      { field: "parentId", to: folder, scope: { kind: "list-field", field: "members" } },
    ]);
  });

  it("is all for a write the resource has no operation for, and says a rule for one does nothing", () => {
    const readOnly = made("Thread", [field("title", text), field("members", names), author], {
      operations: ["list", "read", "create"],
    });

    expect(resolve(readOnly, { read: "members" })).toEqual({
      kind: "resolved",
      records: {
        read: { kind: "list-field", field: "members" },
        update: { kind: "all" },
        delete: { kind: "all" },
        seen: [],
      },
      unused: [],
      warnings: [],
    });
    expect(resolve(readOnly, { read: "members", write: "author", delete: "author" })).toEqual({
      kind: "resolved",
      records: {
        read: { kind: "list-field", field: "members" },
        update: { kind: "caller-field", field: "author" },
        delete: { kind: "caller-field", field: "author" },
        seen: [],
      },
      unused: ["write", "delete"],
      warnings: [],
    });
  });

  it("refuses rules that leave out read, or a write the resource has", () => {
    expect(said(resolve(thread, {}))).toEqual([
      'The record rules for Thread leave out "read", "write". Nothing is settled by leaving it out, in either direction: say "all" where every record is meant, or name the field that says whose a record is.',
    ]);
    expect(problems(resolve(thread, { write: "author" }))).toEqual([["unstated", undefined]]);
    expect(said(resolve(thread, { read: "members", update: "author" }))).toEqual([
      'The record rules for Thread leave out "delete". Nothing is settled by leaving it out, in either direction: say "all" where every record is meant, or name the field that says whose a record is.',
    ]);
  });

  it("refuses a field that is not there, and says which a rule can name", () => {
    expect(said(resolve(thread, { read: "memberz", write: "all" }))).toEqual([
      '"read" names "memberz", and a Thread has no field of that name. "read" can be "all", or name "members", "author".',
    ]);
    expect(said(resolve(message, { read: "all", write: "thread.members" }, [members]))).toEqual([
      '"write" names "thread.members", and a rule reads one of the record\'s own fields, and not one inside another. "write" can be "all", or name "mentions", "author".',
    ]);
  });

  it("refuses a field a record may hold nothing in", () => {
    const loose = made(
      "Message",
      [
        field("body", text),
        field("threadId", uuid, { optional: true, references: { resource: "Thread" } }),
        field("mentions", names, { nullable: true }),
        field("watchers", names, { optional: true }),
      ],
      { others: [threadTarget] },
    );

    expect(
      said(resolve(loose, { read: "threadId", update: "mentions", delete: "watchers" }, [members])),
    ).toEqual([
      '"read" names "threadId", and a record may hold nothing in it, and a record that points at nothing would be nobody\'s to see. A Message has no field "read" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text, or a required field that points at another record. Until it has, the rule is "all".',
      '"update" names "mentions", and a record may hold nothing in it, and a record with no list would be nobody\'s. A Message has no field "update" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text. Until it has, the rule is "all".',
      '"delete" names "watchers", and a record may hold nothing in it, and a record with no list would be nobody\'s. A Message has no field "delete" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text. Until it has, the rule is "all".',
    ]);
  });

  it("refuses a field that is none of the three kinds", () => {
    const task = made("Task", [
      field("title", text),
      field("done", { kind: "boolean" }),
      field("scores", { kind: "array", of: { kind: "number", integer: true } }),
      field("emails", { kind: "array", of: { kind: "string", format: "email" } }),
      field("short", { kind: "array", of: { kind: "string", max: { value: 255 } } }),
      field("fixed", names, { readOnly: true }),
    ]);
    const because = (rules: RecordRules): readonly string[] =>
      said(resolve(task, { read: "all", write: "all", ...rules })).map((message) =>
        message.slice(0, message.indexOf(". A Task has no field")),
      );

    expect(because({ read: "done" })).toEqual([
      '"read" names "done", and it holds true or false, which does not say whose a record is',
    ]);
    expect(because({ read: "scores" })).toEqual([
      '"read" names "scores", and it is a list, and not one of text: a caller is named by their subject, which is text',
    ]);
    // A subject is any text, so a list that would refuse some is one the
    // server could not add a record's creator to.
    expect(because({ read: "emails" })).toEqual([
      '"read" names "emails", and its items\' own rules refuse some callers\' names (the format "email"; a name is any text of up to 512 characters), and the server adds the name of whoever creates a record to the list a "read" rule names',
    ]);
    expect(because({ read: "short" })).toEqual([
      '"read" names "short", and its items\' own rules refuse some callers\' names (at most 255 characters; a name is any text of up to 512 characters), and the server adds the name of whoever creates a record to the list a "read" rule names',
    ]);
    expect(because({ read: "fixed" })).toEqual([
      '"read" names "fixed", and it is read-only, so no caller is put in it by a request, and what fills it is not told who is calling',
    ]);
  });

  it("refuses text a client sends, and says what makes a field the server's to fill", () => {
    const note = made("Note", [field("body", text), field("owner", text)]);

    expect(problems(resolve(note, { read: "owner", write: "all" }))).toEqual([
      ["field-sent", "read"],
    ]);
    expect(said(resolve(note, { read: "owner", write: "all" }))).toEqual([
      '"read" names "owner", which is text a client sends: whoever writes a record could write somebody else\'s name there, and the rule would take their word for it. A field that names one caller is the server\'s to fill: make it required and read-only, and say "x-formation-caller": "creator" of it. A Note has no field "read" can name: one the server fills with who created the record ("x-formation-caller": "creator" on required, read-only text), or a required list of text, or a required field that points at another record. Until it has, the rule is "all".',
    ]);
    // Read-only text with no keyword is no better: the app's own function
    // fills it, and that is not told who is calling.
    expect(
      problems(
        resolve(made("Note", [field("body", text), field("owner", text, { readOnly: true })]), {
          read: "owner",
          write: "all",
        }),
      ),
    ).toEqual([["field-sent", "read"]]);
  });

  it("refuses a write that goes through another record, once where write covers both", () => {
    expect(said(resolve(message, { read: "threadId", write: "threadId" }, [members]))).toEqual([
      '"write" names "threadId", which points at a Thread. Only "read" can go through another record: who may change a record is said by a field of the record\'s own. "write" can be "all", or name "mentions", "author".',
    ]);
    expect(
      problems(
        resolve(message, { read: "threadId", update: "threadId", delete: "threadId" }, [members]),
      ),
    ).toEqual([
      ["write-through", "update"],
      ["write-through", "delete"],
    ]);
  });

  it("refuses a read that goes through to a resource whose records are everybody's", () => {
    expect(
      said(
        resolve(message, { read: "threadId", write: "author" }, [
          { resource: thread, rules: { read: "all", write: "author" } },
        ]),
      ),
    ).toEqual([
      '"read" goes through "threadId" to a Thread, and every Thread is every caller\'s to see (its own "read" is "all"). The rule would read as one that hides records and hide none. Give Thread a "read" that names a field of its own, or say "all" here.',
    ]);
    expect(
      said(
        resolve(message, { read: "threadId", write: "author" }, [
          { resource: thread, rules: undefined },
        ]),
      ),
    ).toEqual([
      '"read" goes through "threadId" to a Thread, and nothing says a Thread is anybody\'s in particular (it states no "read" under "records"). The rule would read as one that hides records and hide none. Give Thread a "read" that names a field of its own, or say "all" here.',
    ]);
  });

  it("refuses a read that goes through two records: a rule follows one step", () => {
    const reaction = made(
      "Reaction",
      [field("emoji", text), field("messageId", uuid, { references: { resource: "Message" } })],
      { others: [referenceTarget(message)] },
    );

    expect(
      said(
        resolve(reaction, { read: "messageId", write: "all" }, [
          members,
          { resource: message, rules: { read: "threadId", write: "author" } },
        ]),
      ),
    ).toEqual([
      '"read" goes through "messageId" to a Message, whose own "read" goes through "threadId" to a Thread. A rule follows one step and no further: name a field of Message\'s own in its "read", or a field of Reaction\'s own here.',
    ]);
  });

  it("refuses a read that goes through to a resource whose own rule is wrong, or that is not there", () => {
    expect(
      problems(
        resolve(message, { read: "threadId", write: "author" }, [
          { resource: thread, rules: { read: "title", write: "author" } },
        ]),
      ),
    ).toEqual([["target-unusable", "read"]]);
    expect(said(resolve(message, { read: "threadId", write: "author" }, []))).toEqual([
      '"read" goes through "threadId" to a Thread, which could not be read as a resource: see what is said of it.',
    ]);
  });

  it("refuses a rule that narrows an operation open to anyone", () => {
    expect(
      said(resolve(thread, { read: "members", write: "all" }, [], opened(thread, "list", "read"))),
    ).toEqual([
      '"read" says not every Thread is every caller\'s to see, and "access" opens list, read to "anyone". Nobody anonymous has a name to be looked for, so those operations would be closed to them by a file that says they are open. Open them to "signed-in" or to roles, or make the rule "all".',
    ]);
    // A create too: it has to leave a record its creator can see.
    expect(
      problems(resolve(thread, { read: "members", write: "all" }, [], opened(thread, "create"))),
    ).toEqual([["anonymous", "read"]]);
    expect(
      said(resolve(thread, { read: "all", write: "author" }, [], opened(thread, "delete"))),
    ).toEqual([
      '"write" says not every Thread is every caller\'s to delete, and "access" opens delete to "anyone". Nobody anonymous has a name to be looked for, so that operation would be closed to them by a file that says it is open. Open it to "signed-in" or to roles, or make the rule "all".',
    ]);
    // Open, and every record: nothing is narrowed, so nobody has to be known.
    expect(
      problems(
        resolve(
          thread,
          { read: "all", write: "all" },
          [],
          opened(thread, "list", "read", "delete"),
        ),
      ),
    ).toEqual([]);
  });

  it("refuses a create or an update open to anyone where the record points at a hidden one", () => {
    expect(
      said(
        resolve(
          message,
          { read: "all", write: "all" },
          [members],
          opened(message, "create", "list"),
        ),
      ),
    ).toEqual([
      'A Message points at a Thread ("threadId"), not every one of which is every caller\'s to see, and "access" opens create to "anyone". Whether a caller may see the Thread they name is asked of who they are, and nobody anonymous is anybody. Open it to "signed-in" or to roles.',
    ]);
  });

  it("does not refuse a create open to anyone for a pointer no caller fills", () => {
    // A public form whose records the app's own function files under a
    // thread: no caller names a thread, so nothing is asked of who they are.
    const filed = made(
      "Feedback",
      [
        field("body", text),
        field("inbox", uuid, { readOnly: true, references: { resource: "Thread" } }),
      ],
      { others: [threadTarget], operations: ["list", "read", "create"] },
    );
    const resolved = resolve(filed, { read: "all" }, [members], opened(filed, "create"));

    expect(problems(resolved)).toEqual([]);
    expect(resolved.kind === "resolved" ? resolved.warnings.map((one) => one.kind) : []).toEqual([
      "reference-unasked",
    ]);

    // With a second pointer that a caller does fill, it is that one the
    // refusal is for, and names.
    const both = made(
      "Feedback",
      [
        field("body", text),
        field("inbox", uuid, { readOnly: true, references: { resource: "Thread" } }),
        field("about", uuid, { references: { resource: "Thread" } }),
      ],
      { others: [threadTarget], operations: ["list", "read", "create"] },
    );

    expect(said(resolve(both, { read: "all" }, [members], opened(both, "create")))).toEqual([
      'A Feedback points at a Thread ("about"), not every one of which is every caller\'s to see, and "access" opens create to "anyone". Whether a caller may see the Thread they name is asked of who they are, and nobody anonymous is anybody. Open it to "signed-in" or to roles.',
    ]);
  });

  it("refuses records that are not everybody's under a key that tells of them", () => {
    const bySlug = made("Thread", [field("slug", text), field("members", names)], { key: "slug" });
    const byNumber = made(
      "Thread",
      [field("id", { kind: "number", integer: true }, { readOnly: true }), field("members", names)],
      { key: "id" },
    );

    expect(said(resolve(bySlug, { read: "members", write: "members" }))).toEqual([
      '"read" says not every Thread is every caller\'s to see, and its key "slug" is chosen by whoever creates one: a key that is taken is refused, which tells them of a record they may not see. A resource whose records are not everybody\'s is known by a UUID the server mints: leave "key" out for one that is added, or make the key a read-only UUID.',
    ]);
    expect(said(resolve(byNumber, { read: "members", write: "members" }))).toEqual([
      '"read" says not every Thread is every caller\'s to see, and its key "id" is a whole number the server counts up: the next one made tells how many there are. A resource whose records are not everybody\'s is known by a UUID the server mints: leave "key" out for one that is added, or make the key a read-only UUID.',
    ]);
    // Only a write is narrowed: every record is seen, so a key tells nothing new.
    expect(problems(resolve(bySlug, { read: "all", write: "members" }))).toEqual([]);
  });

  describe("a value no two records share, of records that are not everybody's", () => {
    const short: FieldShape = { kind: "string", max: { value: 80 } };
    const unique = (name: string, ...within: readonly string[]): FieldNode => ({
      ...field(name, short),
      unique: { within },
    });
    const of = (...fields: readonly FieldNode[]): Resource =>
      made("Thread", [...fields, field("members", names), author]);

    it("is refused: whoever sends a value that is taken is told of a record they may not see", () => {
      expect(said(resolve(of(unique("slug")), { read: "author", write: "author" }))).toEqual([
        '"read" says not every Thread is every caller\'s to see, and "slug" is unique across all of them ("x-formation-unique"): a value that is taken is refused, which tells whoever sent it of a record they may not see. Make it unique within the field "read" goes by, whose records each caller sees all or none of: "x-formation-unique": ["author"]. Or take the keyword off.',
      ]);
      expect(
        problems(
          resolve(of(unique("slug"), unique("code", "slug")), { read: "author", write: "author" }),
        ),
      ).toEqual([
        ["unique-tells", "read"],
        ["unique-tells", "read"],
      ]);
    });

    it("is refused under a list of callers, which nothing can be unique within", () => {
      expect(said(resolve(of(unique("slug")), { read: "members", write: "author" }))).toEqual([
        '"read" says not every Thread is every caller\'s to see, and "slug" is unique across all of them ("x-formation-unique"): a value that is taken is refused, which tells whoever sent it of a record they may not see. "members" is a list, which no value can be unique within. Take "x-formation-unique" off the field, or go by another field in "read".',
      ]);
      // Within who made it is not within who is given it.
      expect(
        problems(resolve(of(unique("slug", "author")), { read: "members", write: "author" })),
      ).toEqual([["unique-tells", "read"]]);
    });

    it("is let be where it is unique within the field the rule goes by, or every record is seen", () => {
      expect(
        problems(resolve(of(unique("slug", "author")), { read: "author", write: "author" })),
      ).toEqual([]);
      expect(problems(resolve(of(unique("slug")), { read: "all", write: "author" }))).toEqual([]);

      const inThread = made(
        "Message",
        [
          field("threadId", uuid, { references: { resource: "Thread" } }),
          unique("label", "threadId"),
          author,
        ],
        { others: [threadTarget] },
      );

      expect(problems(resolve(inThread, { read: "threadId", write: "author" }, [members]))).toEqual(
        [],
      );
      expect(problems(resolve(inThread, { read: "author", write: "author" }, [members]))).toEqual([
        ["unique-tells", "read"],
      ]);
    });
  });

  describe("a value no two records share, told to callers who may write a record and read none", () => {
    const short: FieldShape = { kind: "string", max: { value: 80 } };
    const unique = (name: string, ...within: readonly string[]): FieldNode => ({
      ...field(name, short),
      unique: { within },
    });
    const staff = { kind: "roles", roles: ["staff"] } as const;
    const anyone = { kind: "anyone" } as const;
    const signup = made("Signup", [unique("email"), field("note", text)]);
    const warned = (resolved: ResolvedRecords) =>
      resolved.kind === "resolved"
        ? resolved.warnings.map((one) => [one.kind, one.message])
        : ["refused"];
    const grants = (resource: Resource, over: Access): Access => ({
      ...signedIn(resource),
      ...over,
    });
    const kinds = (resolved: ResolvedRecords) => warned(resolved).map(([kind]) => kind);

    it("is said where a create is open wider than a read, whatever `records` says", () => {
      const access = grants(signup, { list: staff, read: staff, create: anyone, update: staff });
      const sentence =
        '"access" opens create of Signup to "anyone", and read only to the role "staff", and list only to the role "staff". No two records share "email" ("x-formation-unique"), so a caller who may write a Signup and read none learns from the answer which values are taken: a 422 at the field says there is a Signup with that value. A value that is free is stored by the attempt. Nothing else of a record is told them. Where that is not meant, open create to nobody who may not read one, or make the value unique within a field the server signs with who created the record ("x-formation-caller": "creator").';

      expect(warned(resolve(signup, undefined, [], access))).toEqual([["unique-shown", sentence]]);
      expect(warned(resolve(signup, { read: "all", write: "all" }, [], access))).toEqual([
        ["unique-shown", sentence],
      ]);
    });

    it("is said of an update alone, and of a resource nobody may read", () => {
      const only = made("Signup", [unique("email")], { operations: ["create"] });

      expect(
        kinds(
          resolve(
            signup,
            undefined,
            [],
            grants(signup, { list: staff, read: staff, create: staff }),
          ),
        ),
      ).toEqual(["unique-shown"]);
      expect(warned(resolve(only, undefined))[0]?.[1]).toContain(
        '"access" opens create of Signup to "signed-in", and nobody may read one.',
      );
    });

    it("is said where a `read` goes through a record, and this one's own read is narrower than its create", () => {
      const inThread = made(
        "Message",
        [
          field("threadId", uuid, { references: { resource: "Thread" } }),
          unique("label", "threadId"),
        ],
        { others: [threadTarget] },
      );

      expect(
        kinds(
          resolve(
            inThread,
            { read: "threadId", write: "all" },
            [members],
            grants(inThread, { list: staff, read: staff }),
          ),
        ),
      ).toEqual(["unique-shown"]);
    });

    it("is not said where whoever may write one may read one", () => {
      const two = { kind: "roles", roles: ["staff", "lead"] } as const;
      const lead = { kind: "roles", roles: ["lead"] } as const;

      expect(kinds(resolve(signup, undefined))).toEqual([]);
      // Each role by a way of its own.
      expect(
        kinds(
          resolve(
            signup,
            undefined,
            [],
            grants(signup, { list: staff, read: lead, create: two, update: two }),
          ),
        ),
      ).toEqual([]);
      // No value to be told of.
      expect(
        kinds(resolve(thread, undefined, [], grants(thread, { list: staff, read: staff }))),
      ).toEqual([]);
    });

    it("is not said of a constraint on the field the server signs, which is the caller's own", () => {
      const own = made("Draft", [unique("title", "author"), author]);
      const mixed = made("Draft", [unique("title", "author"), unique("slug"), author]);
      const narrow = (resource: Resource) => grants(resource, { list: staff, read: staff });

      expect(kinds(resolve(own, undefined, [], narrow(own)))).toEqual([]);
      expect(warned(resolve(mixed, undefined, [], narrow(mixed)))[0]?.[1]).toContain(
        'No two records share "slug" ("x-formation-unique")',
      );
    });
  });

  it("refuses a resource that points at a hidden one and states no rules of its own", () => {
    expect(problems(resolve(message, undefined, [members]))).toEqual([
      ["records-unstated", undefined],
    ]);
    expect(said(resolve(message, undefined, [members]))).toEqual([
      'A Message points at a Thread ("threadId"), and not every Thread is every caller\'s to see ("records" of Thread). A resource that points at one says which of its own records a caller is given, and this one does not: add "records" to it, with "read" as "threadId" (whoever is given the Thread is given the Message) or as "all", said aloud. Under "all" every caller is shown every Message whole, the key in "threadId" with it: that a Thread with that key is there, and whatever the Message says of it, to callers who are not given the Thread.',
    ]);
  });

  describe("what the refusal of a resource with no rules offers", () => {
    const pointing = (
      name: string,
      to: string,
      extra: Parameters<typeof field>[2],
      others: readonly Resource[] = [thread],
    ): Resource =>
      made(
        "Message",
        [field("body", text), field(name, uuid, { ...extra, references: { resource: to } })],
        { others: others.map(referenceTarget) },
      );
    const everything = { read: "all", write: "all" };

    it("offers a pointer as the rule only where the field can be the rule", () => {
      // Each of these, written as "read", is the next refusal: a pointer a
      // record may leave empty, one no request fills, one at a resource
      // that is itself read through another, and any pointer of a resource
      // whose key would tell of a record.
      const optional = pointing("threadId", "Thread", { optional: true });
      const readOnly = pointing("threadId", "Thread", { readOnly: true });
      const reaction = made(
        "Reaction",
        [field("mark", text), field("messageId", uuid, { references: { resource: "Message" } })],
        { others: [referenceTarget(message)] },
      );
      const inThreads: RecordsStated = { resource: message, rules: { read: "threadId" } };
      const threadId = field("threadId", uuid, { references: { resource: "Thread" } });
      const bySlug = made("Message", [field("slug", text), threadId], {
        key: "slug",
        others: [threadTarget],
      });
      const byNumber = made(
        "Message",
        [field("id", { kind: "number", integer: true }, { readOnly: true }), threadId],
        { key: "id", others: [threadTarget] },
      );
      const cases: readonly (readonly [Resource, string, readonly RecordsStated[]])[] = [
        [optional, "threadId", [members]],
        [readOnly, "threadId", [members]],
        [reaction, "messageId", [members, inThreads]],
        [bySlug, "threadId", [members]],
        [byNumber, "threadId", [members]],
      ];

      cases.forEach(([resource, named, others]) => {
        const [sentence] = said(resolve(resource, undefined, others));

        expect(problems(resolve(resource, undefined, others))).toEqual([
          ["records-unstated", undefined],
        ]);
        expect(sentence).toContain('add "records" to it, with "read" as "all", said aloud');
        expect(sentence).not.toContain(`with "read" as "${named}"`);
        expect(sentence).not.toContain("whoever is given the");
        // What it says not to do is refused, and what it says to do is not.
        expect(resolve(resource, { ...everything, read: named }, others).kind).toBe("refused");
        expect(resolve(resource, everything, others).kind).toBe("resolved");
      });
      expect(said(resolve(optional, undefined, [members]))).toEqual([
        'A Message points at a Thread ("threadId"), and not every Thread is every caller\'s to see ("records" of Thread). A resource that points at one says which of its own records a caller is given, and this one does not: add "records" to it, with "read" as "all", said aloud ("read" cannot be "threadId": a record may hold nothing in it, and a record that points at nothing would be nobody\'s to see). Under "all" every caller is shown every Message whole, the key in "threadId" with it: that a Thread with that key is there, and whatever the Message says of it, to callers who are not given the Thread.',
      ]);
      expect(said(resolve(reaction, undefined, [members, inThreads]))[0]).toContain(
        '("read" cannot be "messageId": a Message\'s own "read" is not a field of its own, and a rule follows one step and no further)',
      );
      expect(said(resolve(bySlug, undefined, [members]))[0]).toContain(
        '("read" cannot be "threadId": a Message\'s key "slug" is chosen by whoever creates one, and a key that is taken would tell them of a record they may not see)',
      );
      expect(said(resolve(byNumber, undefined, [members]))[0]).toContain(
        '("read" cannot be "threadId": a Message\'s key "id" is a whole number the server counts up, which tells how many there are)',
      );
    });

    it("does not offer a pointer called by the word for every record", () => {
      const [sentence] = said(resolve(pointing("all", "Thread", {}), undefined, [members]));

      expect(sentence).not.toContain("whoever is given the");
      expect(sentence).toContain(
        '("read" cannot be "all": a field called "all" cannot be told from the word for every record: rename it)',
      );
    });

    it("says two steps only where the other's rule goes through a record itself", () => {
      // A thread read by text a client sends, and by a field it does not
      // have: its own rule is what is wrong, and is said where it is stated.
      ["title", "memberz"].forEach((wrong) => {
        const [sentence] = said(
          resolve(message, undefined, [{ resource: thread, rules: { read: wrong } }]),
        );

        expect(sentence).toContain(
          '("read" cannot be "threadId": Thread\'s own "read" rule cannot be used: see what is said of Thread)',
        );
        expect(sentence).not.toContain("one step and no further");
      });
    });

    it("offers the pointer that can be the rule, where the first cannot", () => {
      const moved = made(
        "Message",
        [
          field("body", text),
          field("movedFrom", uuid, { optional: true, references: { resource: "Thread" } }),
          field("threadId", uuid, { references: { resource: "Thread" } }),
        ],
        { others: [threadTarget] },
      );
      const [sentence] = said(resolve(moved, undefined, [members]));

      expect(sentence).toContain(
        'with "read" as "threadId" (whoever is given the Thread is given the Message) or as "all", said aloud.',
      );
      expect(resolve(moved, { read: "threadId", write: "all" }, [members]).kind).toBe("resolved");
    });
  });

  it("refuses the word for every record where a field of that name could have been meant", () => {
    const odd = made("Board", [field("title", text), field("all", names)]);

    expect(said(resolve(odd, { read: "all", write: "all" }))).toEqual([
      '"read" is "all", which means every record, and a Board has a field called "all" that a rule could have meant. Which was meant cannot be told from the file, and one of the two gives every record to every caller. Rename the field.',
      '"write" is "all", which means every record, and a Board has a field called "all" that a rule could have meant. Which was meant cannot be told from the file, and one of the two gives every record to every caller. Rename the field.',
    ]);
    // A field of that name no rule could go by is nobody's mistake.
    expect(
      resolve(made("Board", [field("title", text), field("all", { kind: "boolean" })]), {
        read: "all",
        write: "all",
      }).kind,
    ).toBe("resolved");
  });

  describe("held against who may ask each resource anything", () => {
    const roles = (...held: readonly string[]): Grant => ({ kind: "roles", roles: held });
    const granted = (resource: Resource, reading: Grant, writing: Grant = reading): Access =>
      Object.fromEntries(
        resource.operations.map((operation) => [
          operation,
          operation === "list" || operation === "read" ? reading : writing,
        ]),
      );
    const somebody: Grant = { kind: "signed-in" };
    const threads = (reading: Grant): RecordsStated => ({
      ...members,
      access: granted(thread, reading, somebody),
    });
    const label = made(
      "Label",
      [field("name", text), field("threadId", uuid, { references: { resource: "Thread" } })],
      { others: [threadTarget] },
    );
    const everyLabel = { read: "all", write: "all" };
    const through = { read: "threadId", write: "author" };

    it("refuses a write open to callers the record it names would not let read", () => {
      // A caller with no role, named in a thread: every thread route turns
      // them away, and a label that names the thread would be made (201)
      // where one that names no thread is refused (422).
      const resolved = resolve(label, everyLabel, [threads(roles("reader"))]);

      expect(problems(resolved)).toEqual([["access-wider", undefined]]);
      expect(said(resolved)).toEqual([
        '"access" opens create, update of Label to "signed-in", and read of Thread only to the role "reader". Not every Thread is every caller\'s to see, and a write of a Label that names a Thread ("threadId") is answered by whether its caller is given that Thread, which asks its "records" and not its "access": somebody "access" would not let read a Thread would be told that one is there. Open read of Thread to whoever create, update of Label are open to, or open them to nobody read of Thread is not open to.',
      ]);
    });

    it("refuses a read that goes through to a record its callers would not be let read", () => {
      const resolved = resolve(message, through, [threads(roles("reader"))]);

      expect(problems(resolved)).toEqual([["access-wider", "read"]]);
      expect(said(resolved)).toEqual([
        '"access" opens list, read, create, update, delete of Message to "signed-in", and read of Thread only to the role "reader". Not every Thread is every caller\'s to see, and "read" gives a Message to whoever is given the Thread it points at ("threadId"), which asks that Thread\'s "records" and not its "access": somebody "access" turns away from every Thread would be handed what points at the ones that name them, with their keys, and told by a write whether the Thread it names is there and by a delete whether the Thread a Message points at names them. Open read of Thread to whoever list, read, create, update, delete of Message are open to, or open them to nobody read of Thread is not open to.',
      ]);
      // What a write and a delete would tell is said of a resource that has
      // them, and not of one that is only listed and read.
      const shown = made(
        "Message",
        [field("body", text), field("threadId", uuid, { references: { resource: "Thread" } })],
        { operations: ["list", "read"], others: [threadTarget] },
      );
      const [ofShown] = said(resolve(shown, { read: "threadId" }, [threads(roles("reader"))]));

      expect(ofShown).toContain(
        "would be handed what points at the ones that name them, with their keys. Open read of Thread to whoever list, read of Message are open to",
      );
      expect(ofShown).not.toContain("by a write");
      expect(ofShown).not.toContain("by a delete");
      // Only the operations that are wider are named, each with its grant.
      expect(
        said(
          resolve(
            message,
            through,
            [threads(roles("reader", "admin"))],
            granted(message, roles("reader"), roles("writer", "admin")),
          ),
        ).map((message) => message.slice(0, message.indexOf(". Not every"))),
      ).toEqual([
        '"access" opens create, update, delete of Message to the roles "writer", "admin", and read of Thread only to the roles "reader", "admin"',
      ]);
    });

    it("holds a delete too, where the record is given through the one it points at", () => {
      // The rule that gives a message is what a delete of it is answered
      // by: 204 or 412 where its thread names the caller, 404 where it does
      // not. A moderator who is no reader would be told which.
      const start = (resolved: ResolvedRecords): readonly string[] =>
        said(resolved).map((message) => message.slice(0, message.indexOf(". Not every")));
      const apart = { read: "threadId", update: "author", delete: "all" };

      [roles("moderator"), somebody].forEach((deleting) => {
        const resolved = resolve(message, apart, [threads(roles("reader"))], {
          ...granted(message, roles("reader")),
          delete: deleting,
        });

        expect(problems(resolved)).toEqual([["access-wider", "read"]]);
      });
      expect(
        start(
          resolve(message, through, [threads(roles("reader"))], {
            ...granted(message, roles("reader")),
            delete: somebody,
          }),
        ),
      ).toEqual([
        '"access" opens delete of Message to "signed-in", and read of Thread only to the role "reader"',
      ]);
      // A resource that can only be deleted from is held all the same.
      const removable = made(
        "Message",
        [field("body", text), field("threadId", uuid, { references: { resource: "Thread" } })],
        { others: [threadTarget], operations: ["delete"] },
      );

      expect(
        start(resolve(removable, { read: "threadId", delete: "all" }, [threads(roles("reader"))])),
      ).toEqual([
        '"access" opens delete of Message to "signed-in", and read of Thread only to the role "reader"',
      ]);
    });

    describe("where nobody may read or list the resource reached", () => {
      // Every caller is turned away from reading one, which is not the
      // same as there being nobody to hold: its rule still decides what a
      // write that names one is answered.
      const unread = made(
        "Message",
        [
          field("body", text),
          field("threadId", uuid, { references: { resource: "Thread" } }),
          author,
        ],
        { others: [threadTarget], operations: ["create", "update", "delete"] },
      );
      const reaction = made(
        "Reaction",
        [field("mark", text), field("messageId", uuid, { references: { resource: "Message" } })],
        { others: [referenceTarget(unread)] },
      );
      const messages = (resource: Resource, access: Access): RecordsStated => ({
        resource,
        rules: through,
        access,
      });

      it("refuses what points at it, and says what to change", () => {
        // Reaction is held against Message's read, and Message against
        // Thread's: with no read on Message the link would be dropped, and
        // somebody with no role answered 201 against 422 by whether the
        // message's thread names them.
        const resolved = resolve(reaction, everyLabel, [
          threads(roles("reader")),
          messages(unread, granted(unread, roles("reader"))),
        ]);

        expect(problems(resolved)).toEqual([["target-unread", undefined]]);
        expect(said(resolved)).toEqual([
          'A write of a Reaction that names a Message ("messageId") is answered by whether its caller is given that Message, and not every Message is every caller\'s to see. That asks the "records" of Message, and Message has no "read" and no "list" among its operations: every caller is turned away from reading one, and nothing under its "access" says who may be told of one of its records. Whoever create, update of Reaction are open to would be told. Give Message a "read" or a "list", open to whoever may be told of one: what Reaction opens is then held against it.',
        ]);
      });

      it("is held as before once the resource reached has a read", () => {
        const read = made(
          "Message",
          [
            field("body", text),
            field("threadId", uuid, { references: { resource: "Thread" } }),
            author,
          ],
          { others: [threadTarget] },
        );
        const pointing = made(
          "Reaction",
          [field("mark", text), field("messageId", uuid, { references: { resource: "Message" } })],
          { others: [referenceTarget(read)] },
        );
        const others = (reading: Grant): readonly RecordsStated[] => [
          threads(roles("reader")),
          messages(read, granted(read, reading)),
        ];

        expect(problems(resolve(pointing, everyLabel, others(roles("reader"))))).toEqual([
          ["access-wider", undefined],
        ]);
        expect(
          problems(
            resolve(
              pointing,
              everyLabel,
              others(roles("reader")),
              granted(pointing, roles("reader")),
            ),
          ),
        ).toEqual([]);
      });

      it("refuses a read that goes through to it", () => {
        // A thread nobody reads, written by admins: a message read through
        // it would be listed for whoever its threads name, admins or not.
        const written = made("Thread", [field("title", text), field("members", names), author], {
          operations: ["create", "update", "delete"],
        });
        const inIt = made(
          "Message",
          [
            field("body", text),
            field("threadId", uuid, { references: { resource: "Thread" } }),
            author,
          ],
          { others: [referenceTarget(written)] },
        );
        const stated: RecordsStated = {
          resource: written,
          rules: { read: "members", write: "author" },
          access: granted(written, roles("admin")),
        };
        const resolved = resolve(inIt, through, [stated]);

        expect(problems(resolved)).toEqual([["target-unread", "read"]]);
        expect(said(resolved)[0]).toContain(
          '"read" gives a Message to whoever is given the Thread it points at ("threadId"), and not every Thread is every caller\'s to see.',
        );
        expect(said(resolved)[0]).toContain(
          "Whoever list, read, create, update, delete of Message are open to would be told.",
        );
      });

      it("asks nothing of a resource no answer of which turns on the record it names", () => {
        // Listed and read under "all", and never written: nothing it
        // answers is decided by the message it points at.
        const shown = made(
          "Reaction",
          [field("mark", text), field("messageId", uuid, { references: { resource: "Message" } })],
          { others: [referenceTarget(unread)], operations: ["list", "read", "delete"] },
        );

        expect(
          problems(
            resolve(shown, everyLabel, [
              threads(roles("reader")),
              messages(unread, granted(unread, roles("reader"))),
            ]),
          ),
        ).toEqual([]);
      });
    });

    it("is content where nobody is let through who the other resource would turn away", () => {
      const fine = (resolved: ResolvedRecords): string => resolved.kind;

      // Open to whoever is signed in, on both sides.
      expect(fine(resolve(message, through, [threads(somebody)]))).toBe("resolved");
      // Roles, on a resource read by whoever is signed in.
      expect(
        fine(resolve(message, through, [threads(somebody)], granted(message, roles("reader")))),
      ).toBe("resolved");
      // Roles that are all among the other's: a caller needs one of theirs.
      expect(
        fine(
          resolve(
            message,
            through,
            [threads(roles("reader", "admin"))],
            granted(message, roles("reader"), roles("admin")),
          ),
        ),
      ).toBe("resolved");
      // A delete is asked of a record the caller is already given, and names nothing.
      expect(
        fine(
          resolve(label, everyLabel, [threads(roles("reader"))], {
            ...granted(label, roles("reader")),
            delete: somebody,
          }),
        ),
      ).toBe("resolved");
      // Reading a label that only shows a key is not asked: see the warning.
      expect(
        fine(
          resolve(label, everyLabel, [threads(roles("reader"))], {
            ...granted(label, somebody, roles("reader")),
          }),
        ),
      ).toBe("resolved");
    });

    it("holds the field a read goes through, where another field reaches the same resource first", () => {
      // Two fields that name a thread, the one `read` goes through second.
      // Held for the first alone, only the writes would be: and it is the
      // reads that hand over what points at a thread.
      const moved = made(
        "Message",
        [
          field("body", text),
          field("movedFrom", uuid, { optional: true, references: { resource: "Thread" } }),
          field("threadId", uuid, { references: { resource: "Thread" } }),
          author,
        ],
        { others: [threadTarget] },
      );
      const resolved = resolve(
        moved,
        through,
        [threads(roles("reader"))],
        granted(moved, somebody, roles("reader")),
      );

      expect(problems(resolved)).toEqual([["access-wider", "read"]]);
      expect(said(resolved)[0]).toContain(
        '"access" opens list, read of Message to "signed-in", and read of Thread only to the role "reader".',
      );
    });

    it("does not hold a field no request fills: nothing a write is answered turns on it", () => {
      const filed = made(
        "Filed",
        [
          field("name", text),
          field("threadId", uuid, { readOnly: true, references: { resource: "Thread" } }),
        ],
        { others: [threadTarget] },
      );
      const resolved = resolve(filed, everyLabel, [threads(roles("reader"))]);

      // Warned of, for what the record shows, and not refused.
      expect(problems(resolved)).toEqual([]);
      expect(resolved.kind === "resolved" ? resolved.warnings.map((one) => one.kind) : []).toEqual([
        "reference-unasked",
      ]);
    });

    it("holds a resource that points at its own records against its own grants", () => {
      const folder = made(
        "Folder",
        [
          field("name", text),
          field("members", names),
          field("parentId", uuid, { references: { resource: "Folder" } }),
        ],
        {
          others: [referenceTarget(made("Folder", [field("name", text), field("members", names)]))],
        },
      );
      const rules = { read: "members", write: "members" };

      expect(
        problems(resolve(folder, rules, [], granted(folder, roles("reader"), somebody))),
      ).toEqual([["access-wider", undefined]]);
      expect(problems(resolve(folder, rules, [], granted(folder, somebody)))).toEqual([]);
    });

    it("goes by list where the other resource cannot be read one at a time, and by nothing where its grants are not known", () => {
      const listed = made("Thread", [field("title", text), field("members", names), author], {
        operations: ["list", "create"],
      });
      const pointing = made(
        "Label",
        [field("name", text), field("threadId", uuid, { references: { resource: "Thread" } })],
        { others: [referenceTarget(listed)] },
      );
      const stated = { resource: listed, rules: { read: "members" } };

      expect(
        said(
          resolve(pointing, everyLabel, [
            { ...stated, access: { list: roles("reader"), create: somebody } },
          ]),
        ).map((message) => message.slice(0, message.indexOf(". Not every"))),
      ).toEqual([
        '"access" opens create, update of Label to "signed-in", and list of Thread only to the role "reader"',
      ]);
      // Its rules could not be read as grants: it is told so itself, and
      // nothing is generated for the project.
      expect(problems(resolve(pointing, everyLabel, [stated]))).toEqual([]);
    });
  });

  describe("what it gives away, and says", () => {
    const warned = (
      resolved: ResolvedRecords,
    ): readonly (readonly [string, string | undefined])[] =>
      resolved.kind === "resolved" ? resolved.warnings.map((one) => [one.kind, one.rule]) : [];
    const warnings = (resolved: ResolvedRecords): readonly string[] =>
      resolved.kind === "resolved" ? resolved.warnings.map((one) => one.message) : [];
    const reply = field("replyTo", uuid, { optional: true, references: { resource: "Message" } });
    const replying = made(
      "Message",
      [
        field("body", text),
        field("threadId", uuid, { references: { resource: "Thread" } }),
        reply,
        author,
      ],
      { others: [threadTarget, referenceTarget(message)] },
    );

    it("says a record shows the key of one its reader may not be given", () => {
      // The field `read` goes through is not one of them: whoever is given
      // the message is given its thread.
      expect(warned(resolve(message, { read: "threadId", write: "author" }, [members]))).toEqual(
        [],
      );
      expect(warnings(resolve(replying, { read: "threadId", write: "author" }, [members]))).toEqual(
        [
          'A Message shows whoever is given it the key in "replyTo", and they may not be given the Message it names: whether a caller is given that Message is asked of whoever writes the field, and not of whoever reads it. They learn that a Message with that key is there, and whatever the Message says of it. Nothing else of it is told them.',
        ],
      );
      expect(warnings(resolve(message, { read: "all", write: "author" }, [members]))).toEqual([
        'A Message shows whoever is given it the key in "threadId", and they may not be given the Thread it names: whether a caller is given that Thread is asked of whoever writes the field, and not of whoever reads it ("read" is "all", so that is every caller). They learn that a Thread with that key is there, and whatever the Message says of it. Nothing else of it is told them.',
      ]);
    });

    it("refuses a read-only field that points at a record as the read rule", () => {
      const filled = made(
        "Message",
        [
          field("body", text),
          field("threadId", uuid, { readOnly: true, references: { resource: "Thread" } }),
          field("mentions", names),
          author,
        ],
        { others: [threadTarget] },
      );
      const resolved = resolve(filled, { read: "threadId", write: "author" }, [members]);

      // A create would be asked nothing about the thread it lands under.
      expect(problems(resolved)).toEqual([["field-unusable", "read"]]);
      expect(said(resolved)).toEqual([
        '"read" names "threadId", and it is read-only, so no request names the record it points at, and what fills it is not told who is calling. "read" can be "all", or name "mentions", "author".',
      ]);
    });

    it("keeps a read-only field that points at a hidden record where it is no rule, and says nothing asks whose that record is", () => {
      const filled = made(
        "Message",
        [
          field("body", text),
          field("threadId", uuid, { readOnly: true, references: { resource: "Thread" } }),
          author,
        ],
        { others: [threadTarget] },
      );
      const resolved = resolve(filled, { read: "all", write: "author" }, [members]);

      // The app's own function fills it, and that is the app's to get right:
      // nothing generated is handed both the caller and the record it names.
      expect(resolved.kind === "resolved" ? resolved.records?.seen : undefined).toEqual([
        { field: "threadId", to: thread, scope: { kind: "list-field", field: "members" } },
      ]);
      expect(warned(resolved)).toEqual([["reference-unasked", undefined]]);
      expect(warnings(resolved)).toEqual([
        "\"threadId\" of Message points at a Thread, not every one of which is every caller's to see, and it is read-only: what fills it is the app's own function, which is not told who is calling, so nothing asks whether whoever creates a Message is given the Thread it is filled with. The record shows them its key. Fill it only with a Thread its caller is given, by something the body carries, or let the caller send it.",
      ]);
    });
  });

  it("says everything that is wrong, and not the first thing", () => {
    expect(
      problems(
        resolve(
          made("Thread", [field("slug", text), field("members", names)], { key: "slug" }),
          { read: "members", update: "nobody" },
          [],
          opened(thread, "read"),
        ),
      ),
    ).toEqual([
      ["unstated", undefined],
      ["field-unusable", "update"],
      ["anonymous", "read"],
      ["key-tells", "read"],
    ]);
  });
});

describe("who may make a move of a record's state", () => {
  const claim = (
    moves: readonly Readonly<{ from: string; to: string }>[] = [
      { from: "draft", to: "submitted" },
      { from: "submitted", to: "approved" },
      { from: "submitted", to: "rejected" },
    ],
    operationsOf: readonly Operation[] = operations,
  ): Resource => {
    const read = resourceFromForm(
      {
        name: "Claim",
        diagnostics: [],
        fields: [
          {
            path: ["status"],
            label: "Status",
            optional: false,
            nullable: false,
            defaultValue: "draft",
            moves,
            shape: {
              kind: "enum",
              options: ["draft", "submitted", "approved", "rejected"].map((value) => ({
                value,
                label: value,
              })),
            },
          },
        ],
      },
      { operations: operationsOf },
    );

    if (read.kind === "failed") throw new Error(read.diagnostics[0]?.message);

    return read.value;
  };
  const signedIn: Access = { update: { kind: "signed-in" } };
  const problems = (reading: ReturnType<typeof readMoves> | ReturnType<typeof resolveMoves>) =>
    reading.kind === "unreadable" || reading.kind === "refused"
      ? reading.problems.map((problem) => problem.message)
      : [];

  it("reads a grant for a word, as access writes one, into a list and never an object", () => {
    expect(
      readMoves({ approved: ["approver"], rejected: "signed-in", submitted: "anyone" }),
    ).toEqual({
      kind: "read",
      rules: [
        { to: "approved", grant: ["approver"] },
        { to: "rejected", grant: "signed-in" },
        { to: "submitted", grant: "anyone" },
      ],
    });
    expect(readMoves({})).toEqual({ kind: "read", rules: [] });
  });

  it("reads the words every object has as words, from a config as JSON gives it", () => {
    const stated: unknown = JSON.parse('{"__proto__":["a"],"constructor":"signed-in"}');

    expect(readMoves(stated)).toEqual({
      kind: "read",
      rules: [
        { to: "__proto__", grant: ["a"] },
        { to: "constructor", grant: "signed-in" },
      ],
    });
  });

  it.each([[null], ["signed-in"], [["approver"]], [3]])(
    "refuses %j, which is not an object of grants",
    (value) => {
      expect(problems(readMoves(value))).toEqual([
        '"moves" must be an object of grants by the word a record is moved to, such as { "approved": ["approver"] }: each "anyone", "signed-in" or a list of role names.',
      ]);
    },
  );

  it("refuses a grant that is not a grant, in the words access refuses one", () => {
    expect(
      problems(readMoves({ approved: "approver", rejected: [], submitted: 3, draft: ["a", "a"] })),
    ).toEqual([
      '"approved" is "approver", which is neither "anyone" nor "signed-in". A role is written in a list: ["approver"].',
      '"rejected" lists no roles, so nobody could do it. Name a role, or take the move out of "x-formation-moves" in the schema, where nobody is to make it.',
      '"submitted" must be "anyone", "signed-in" or a list of role names.',
      '"draft" lists the role "a" more than once.',
    ]);
  });

  it("resolves each grant, for the words a move leads to", () => {
    expect(
      resolveMoves(
        [
          { to: "approved", grant: ["approver"] },
          { to: "submitted", grant: "signed-in" },
        ],
        claim(),
        signedIn,
      ),
    ).toEqual({
      kind: "resolved",
      moves: [
        { to: "approved", grant: { kind: "roles", roles: ["approver"] } },
        { to: "submitted", grant: { kind: "signed-in" } },
      ],
    });
    expect(resolveMoves([], claim(), signedIn)).toEqual({ kind: "resolved", moves: [] });
  });

  it("refuses a word no move leads to, and tells one that is no word from one nothing lists", () => {
    expect(
      problems(
        resolveMoves(
          [
            { to: "draft", grant: "signed-in" },
            { to: "archived", grant: ["approver"] },
          ],
          claim(),
          signedIn,
        ),
      ),
    ).toEqual([
      '"moves" names "draft", and no move of "status" leads to it: no word lists it under "x-formation-moves" in the schema. Nobody would ever be asked. Known: "submitted", "approved", "rejected".',
      '"moves" names "archived", which is not a word of "status". A grant is written for the word a record is moved to. Known: "submitted", "approved", "rejected".',
    ]);
  });

  it("says there is no word to write a grant for, where the schema lists no move at all", () => {
    // `"x-formation-moves": {}` is a rule: no word follows any other.
    expect(
      problems(
        resolveMoves(
          [
            { to: "approved", grant: ["approver"] },
            { to: "archived", grant: ["approver"] },
          ],
          claim([]),
          signedIn,
        ),
      ),
    ).toEqual([
      '"moves" names "approved", and no move of "status" leads to it: no word lists it under "x-formation-moves" in the schema. Nobody would ever be asked. The schema lists no move of "status" at all, so there is no word to write a grant for: take "moves" out.',
      '"moves" names "archived", which is not a word of "status". A grant is written for the word a record is moved to. The schema lists no move of "status" at all, so there is no word to write a grant for: take "moves" out.',
    ]);
  });

  it("refuses the key beside a resource whose schema gives no field moves", () => {
    const plain = resourceFromForm({
      name: "Note",
      diagnostics: [],
      fields: [
        {
          path: ["text"],
          label: "Text",
          optional: false,
          nullable: false,
          shape: { kind: "string" },
        },
      ],
    });

    if (plain.kind === "failed") throw new Error("not a resource");

    expect(problems(resolveMoves([], plain.value, signedIn))).toEqual([
      '"moves" says who may move a Note to a word of its state, and its schema gives no field moves: none has "x-formation-moves". Add the keyword to the field that is the state, or take "moves" out.',
    ]);
  });

  it("refuses it beside a resource nothing updates", () => {
    expect(
      problems(
        resolveMoves(
          [{ to: "approved", grant: ["approver"] }],
          claim(undefined, ["list", "read", "create"]),
          { create: { kind: "signed-in" } },
        ),
      ),
    ).toEqual([
      '"moves" says who may move a Claim to a word of "status", and Claim has no "update" operation, so no route moves one. Add "update" to its "operations", or take "moves" out.',
    ]);
  });

  it("refuses a grant that asks who is calling where anyone may update", () => {
    const open: Access = { read: { kind: "signed-in" }, update: { kind: "anyone" } };
    const refused = [
      '"moves" asks who is calling ("approved", "rejected"), and "access" opens "update" of Claim to "anyone": a move is an update, and one that anyone may send is sent with nothing to say who is calling. Open "update" to "signed-in" or to roles, or take the grant off the move.',
    ];

    // Another operation that asks does not make an update one that does.
    expect(
      problems(
        resolveMoves(
          [
            { to: "approved", grant: ["approver"] },
            { to: "rejected", grant: "signed-in" },
            { to: "submitted", grant: "anyone" },
          ],
          claim(),
          open,
        ),
      ),
    ).toEqual(refused);
    // A grant that asks nothing is kept by asking nobody.
    expect(resolveMoves([{ to: "approved", grant: "anyone" }], claim(), open).kind).toBe(
      "resolved",
    );
    // An update no rule states is one nobody is let through, which asks.
    expect(resolveMoves([{ to: "approved", grant: ["approver"] }], claim(), {}).kind).toBe(
      "resolved",
    );
  });

  it("finds the grant of a word by going through the list, whatever the word", () => {
    const grants: MoveGrants = [
      { to: "constructor", grant: { kind: "roles", roles: ["a"] } },
      { to: "approved", grant: { kind: "signed-in" } },
    ];

    expect(moveGrant(grants, "approved")).toEqual({ kind: "signed-in" });
    expect(moveGrant(grants, "constructor")).toEqual({ kind: "roles", roles: ["a"] });
    expect(moveGrant(grants, "toString")).toBeUndefined();
    expect(moveGrant([], "constructor")).toBeUndefined();
  });

  it("counts the roles a move names among the roles the rules name", () => {
    expect(
      rolesNamed({ update: { kind: "roles", roles: ["editor"] } }, [
        { to: "approved", grant: { kind: "roles", roles: ["approver", "editor"] } },
        { to: "submitted", grant: { kind: "signed-in" } },
      ]),
    ).toEqual(["approver", "editor"]);
  });
});
