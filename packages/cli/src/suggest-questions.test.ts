import { fromJsonSchema } from "@formationjs/ingest-json-schema";
import type { ResourceOptions } from "@formationjs/resource";
import { resourceFromForm } from "@formationjs/resource";
import { describe, expect, it } from "vitest";

import type { JevAnswer, JevAnswers, JevQuestion, Subject } from "./suggest-questions.js";
import {
  QUESTIONS_PER_REQUEST,
  questionsFor,
  requestsFor,
  suggestionsFrom,
  unsettledIn,
} from "./suggest-questions.js";

type Property = Readonly<Record<string, unknown>>;

const text: Property = { type: "string" };
const date: Property = { type: "string", format: "date-time" };

type Written = Readonly<{
  /** The properties every record must have. */
  required?: readonly string[];
  options?: ResourceOptions;
  spelling?: Subject["spelling"];
}>;

/** A schema read the way the command reads one. */
const subjectOf = (
  title: string,
  properties: Readonly<Record<string, Property>>,
  { required = [], options = {}, spelling = "document" }: Written = {},
): Subject => {
  const form = fromJsonSchema({ title, type: "object", required, properties });

  if (form.kind === "failed") throw new Error(JSON.stringify(form.diagnostics));

  const resource = resourceFromForm(form.value, options);

  if (resource.kind === "failed") throw new Error(JSON.stringify(resource.diagnostics));

  return { form: form.value, resource: resource.value, options, spelling };
};

const ids = (subject: Subject, prefix = ""): readonly string[] =>
  Object.keys(questionsFor(subject)).filter((id) => id.startsWith(prefix));

/**
 * What a choice picks when a test says nothing of it: the rule's own plural,
 * which the list asked forwards starts with and the one asked backwards ends
 * with. The two orders then agree, on the form that suggests nothing.
 */
const unremarkable = (id: string, question: Extract<JevQuestion, { type: "choice" }>): string =>
  Object.keys(question.criteria).at(id.endsWith("-reversed") ? -1 : 0) ?? "";

/**
 * An answer to every question that says nothing: each yes-or-no a firm no,
 * each choice the rule's own, and the rule's own plural read as right. Then
 * the ones a test is about.
 */
const answered = (
  subject: Subject,
  said: Readonly<Record<string, number | string>>,
): JevAnswers => {
  const questions = questionsFor(subject);
  const forward = questions["plural:choice"];
  // The yes-or-no about the rule's own plural, which the forward list starts with.
  const ruled =
    forward?.type === "choice" ? `plural:is:${Object.keys(forward.criteria)[0] ?? ""}` : "";

  return Object.fromEntries(
    Object.entries(questions).map(([id, question]): [string, JevAnswer] => {
      const given = said[id];

      if (question.type === "noul") {
        return [
          id,
          { type: "noul", noul: typeof given === "number" ? given : id === ruled ? 0.95 : 0.02 },
        ];
      }

      const choice = typeof given === "string" ? given : unremarkable(id, question);

      return [
        id,
        {
          type: "choice",
          choice,
          probabilities: Object.fromEntries(
            Object.keys(question.criteria).map((option) => [
              option,
              option === choice ? 0.9 : 0.01,
            ]),
          ),
        },
      ];
    }),
  );
};

const suggestions = (subject: Subject, said: Readonly<Record<string, number | string>>) =>
  suggestionsFrom(subject, answered(subject, said));

const suggested = (
  subject: Subject,
  said: Readonly<Record<string, number | string>>,
): readonly string[] =>
  suggestions(subject, said).map(
    ({ kind, field, change }) => `${kind}${field === undefined ? "" : ` ${field}`}: ${change}`,
  );

describe("what is asked", () => {
  it("asks which field is the key only of fields a client would go on sending", () => {
    const fields = {
      sku: text,
      stock: { type: "integer" },
      weight: { type: "number" },
      // Optional, so as a key the server would mint it, as a uuid.
      barcode: text,
      // Read-only, so the same.
      serial: { type: "string", readOnly: true },
    };
    const required = ["sku", "stock", "weight", "serial"];

    // Whatever `--key` would take and leave the client's: text and whole numbers.
    expect(ids(subjectOf("Part", fields, { required }), "key:")).toEqual(["key:sku", "key:stock"]);
    expect(ids(subjectOf("Part", fields, { required, options: { key: "sku" } }), "key:")).toEqual(
      [],
    );
    expect(ids(subjectOf("Part", { ...fields, id: text }, { required }), "key:")).toEqual([]);
  });

  it("asks for the plural as a choice in both orders and a yes-or-no for each form", () => {
    const questions = questionsFor(subjectOf("SalesPerson", { name: text }));
    const forward = questions["plural:choice"] as Extract<JevQuestion, { type: "choice" }>;
    const backward = questions["plural:choice-reversed"] as Extract<
      JevQuestion,
      { type: "choice" }
    >;

    // Of the last word, which is the one that takes the plural.
    expect(forward.instructions).toContain('"Person"');
    expect(Object.keys(forward.criteria)).toEqual([
      "Persons",
      "Persones",
      "Persa",
      "People",
      "Person",
    ]);
    expect(Object.keys(backward.criteria)).toEqual(Object.keys(forward.criteria).toReversed());
    expect(Object.keys(questions).filter((id) => id.startsWith("plural:is:"))).toEqual(
      Object.keys(forward.criteria).map((form) => `plural:is:${form}`),
    );
    // The unchanged word is asked about as unchanged, and not as its own plural.
    expect(questions["plural:is:Person"]?.instructions).toContain("written the same way");
  });

  it("does not ask for a plural the caller gave, nor for the plural of what is no word", () => {
    expect(
      ids(subjectOf("Person", { name: text }, { options: { plural: "People" } }), "plural:"),
    ).toEqual([]);
    expect(ids(subjectOf("Order2", { name: text }), "plural:")).toEqual([]);
    // Asked of the name formation uses, which is what its plural is the plural of.
    expect(
      questionsFor(subjectOf("Café", { name: text }))["plural:choice"]?.instructions,
    ).toContain('"Caf"');
  });

  it("asks about a date only where its name is not one the generators already stamp", () => {
    const stamps = Object.keys(
      questionsFor(
        subjectOf("Visit", {
          updated_on: date,
          dateCreated: date,
          due: { type: "string", format: "date" },
          // A date inside a group is no column, and so no stamp.
          audit: { type: "object", properties: { inserted: date } },
        }),
      ),
    ).filter((id) => /^(created|updated):/.test(id));

    expect(stamps).toEqual([
      "created:dateCreated",
      "updated:dateCreated",
      "created:due",
      "updated:due",
    ]);
  });

  it("asks about no date once the record has both stamps", () => {
    expect(
      Object.keys(
        questionsFor(
          subjectOf("Visit", {
            createdAt: { ...date, readOnly: true },
            updatedAt: { ...date, readOnly: true },
            dateCreated: date,
          }),
        ),
      ).filter((id) => /^(created|updated):/.test(id)),
    ).toEqual([]);
  });

  it("asks about a text only where the schema says nothing more of it", () => {
    const subject = subjectOf(
      "Account",
      {
        code: text,
        email: { type: "string", format: "email" },
        notes: text,
        essay: { type: "string", maxLength: 4000 },
        postcode: { type: "string", pattern: "^[0-9]{5}$" },
        role: { enum: ["admin", "reader"] },
        minted: { type: "string", readOnly: true },
        address: { type: "object", properties: { city: text } },
        phones: { type: "array", items: { type: "object", properties: { number: text } } },
      },
      { required: ["code"], options: { key: "code" } },
    );

    // Not the key, not one with a format, not a choice. Inside a group and a list too.
    expect(ids(subject, "secret:")).toEqual([
      "secret:notes",
      "secret:essay",
      "secret:postcode",
      "secret:minted",
      "secret:address.city",
      "secret:phones[].number",
    ]);
    // More room is not offered to what is already prose, to what has a
    // pattern, or to what no form has.
    expect(ids(subject, "box:")).toEqual(["box:notes", "box:address.city", "box:phones[].number"]);
  });

  it("names no record with an article, so none can be the wrong one", () => {
    const words = JSON.stringify(
      questionsFor(subjectOf("Employee", { number: text }, { required: ["number"] })),
    );

    expect(words).toContain("one Employee");
    expect(words).not.toMatch(/\ban? Employee\b/);
  });

  it("sends a field's name and what it holds, and none of its values", () => {
    const [request] = requestsFor(
      subjectOf("Account", {
        owner: {
          type: "string",
          title: "Account holder",
          description: "Who pays.",
          default: "Ada Lovelace",
          examples: ["Grace Hopper"],
          pattern: "^[A-Z]",
          maxLength: 80,
        },
        tier: { enum: ["free", "paid"] },
        opened: date,
      }),
      "some-model",
    );

    expect(request?.model).toBe("some-model");
    expect(request?.state).toEqual({
      record: { name: "Account" },
      fields: {
        owner: { holds: "text", title: "Account holder", description: "Who pays." },
        tier: { holds: "one of: free, paid" },
        opened: { holds: "a date and time" },
      },
    });
    expect(JSON.stringify(request)).not.toMatch(/Lovelace|Hopper|\^\[A-Z\]/);
  });

  it("splits a schema with a great many fields over requests that share its state", () => {
    const subject = subjectOf(
      "Wide",
      Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`field${index}`, text])),
    );
    const requests = requestsFor(subject, "m");

    expect(requests.length).toBeGreaterThan(1);
    expect(
      requests.every((request) => Object.keys(request.questions).length <= QUESTIONS_PER_REQUEST),
    ).toBe(true);
    // Every question once, in order, and each request able to answer its own.
    expect(requests.flatMap((request) => Object.keys(request.questions))).toEqual(ids(subject));
    expect(requests.every((request) => request.state === requests[0]?.state)).toBe(true);
  });

  it("asks nothing where nothing is open", () => {
    expect(
      requestsFor(
        subjectOf(
          "Person",
          { id: text, age: { type: "integer" } },
          { options: { plural: "People" } },
        ),
        "m",
      ),
    ).toEqual([]);
  });
});

describe("what the answers come to", () => {
  const employee = subjectOf(
    "Employee",
    {
      employeeNumber: text,
      badge: text,
      ssn: text,
      apiToken: text,
      notes: text,
      dateCreated: date,
      inserted: date,
      lastModified: date,
      profile: { type: "object", properties: { bio: text } },
    },
    { required: ["employeeNumber", "badge"] },
  );

  it("suggests nothing from answers that are all no", () => {
    expect(suggested(employee, {})).toEqual([]);
  });

  it("reads a likelihood from 0.7 up as yes, and anything short of it as nothing", () => {
    expect(suggested(employee, { "key:employeeNumber": 0.7 })).toEqual([
      "key employeeNumber: --key employeeNumber",
    ]);
    expect(suggested(employee, { "key:employeeNumber": 0.69 })).toEqual([]);
    expect(
      unsettledIn(answered(employee, { "key:employeeNumber": 0.69, "key:badge": 0.3 })),
    ).toEqual(["key:employeeNumber", "key:badge"]);
  });

  it("offers every field that reads as the key, and says there is more than one", () => {
    const both = suggestions(employee, { "key:employeeNumber": 0.9, "key:badge": 0.8 });

    expect(both.map(({ change }) => change)).toEqual(["--key employeeNumber", "--key badge"]);
    expect(both.every(({ message }) => message.includes("employeeNumber and badge"))).toBe(true);
    expect(both[0]?.evidence).toEqual({ "key:employeeNumber": 0.9 });
  });

  it("offers as a key only what taking the suggestion leaves the client's", () => {
    // What every suggested key must be: accepted, and not minted by the server.
    const taken = suggestions(employee, { "key:employeeNumber": 0.9 }).map(({ field }) =>
      resourceFromForm(employee.form, { key: field ?? "" }),
    );

    expect(taken.map((outcome) => outcome.kind === "ok" && outcome.value.key.mintedBy)).toEqual([
      "client",
    ]);
    // An optional field would be minted over, so no answer makes it one.
    expect(suggested(employee, { "key:ssn": 0.99 })).toEqual([]);
  });

  it("takes a date for a stamp when it reads as one and not as the other", () => {
    expect(
      suggested(employee, { "created:dateCreated": 0.9, "updated:lastModified": 0.9 }),
    ).toEqual([
      'created-at dateCreated: the name createdAt, and "readOnly": true',
      'updated-at lastModified: the name updatedAt, and "readOnly": true',
    ]);
    // Both at once is two different times, so neither.
    expect(suggested(employee, { "created:dateCreated": 0.9, "updated:dateCreated": 0.9 })).toEqual(
      [],
    );
  });

  it("says so where two dates read as the one time a record has", () => {
    const both = suggestions(employee, { "created:dateCreated": 0.9, "created:inserted": 0.8 });

    expect(both.map(({ field }) => field)).toEqual(["dateCreated", "inserted"]);
    expect(both.every(({ message }) => message.includes("dateCreated and inserted"))).toBe(true);
  });

  it("does not suggest a stamp the record has, or a name that is taken", () => {
    const stamped = subjectOf("Visit", {
      createdAt: { ...date, readOnly: true },
      dateCreated: date,
      lastModified: date,
    });
    // Called `createdAt` and sent by the client: no stamp, and the name is not free.
    const named = subjectOf("Visit", { createdAt: date, dateCreated: date, lastModified: date });
    const said = { "created:dateCreated": 0.9, "updated:lastModified": 0.9 };

    expect(suggested(stamped, said)).toEqual([
      'updated-at lastModified: the name updatedAt, and "readOnly": true',
    ]);
    expect(suggested(named, said)).toEqual([
      'updated-at lastModified: the name updatedAt, and "readOnly": true',
    ]);
  });

  it("makes one suggestion for a text: a secret first, then a personal number, then more room", () => {
    expect(
      suggested(employee, {
        "secret:apiToken": 0.9,
        "box:apiToken": 0.9,
        "personal:ssn": 0.9,
        "box:ssn": 0.9,
        "box:notes": 0.9,
        "box:profile.bio": 0.9,
      }),
    ).toEqual([
      'personal ssn: "format": "password"',
      'secret apiToken: "format": "password"',
      'multiline notes: "format": "multiline"',
      'multiline profile.bio: "format": "multiline"',
    ]);
  });

  it("spells a change the way the schema is written", () => {
    const zod = subjectOf("Employee", { notes: text, dateCreated: date }, { spelling: "zod" });

    expect(suggested(zod, { "box:notes": 0.9, "created:dateCreated": 0.9 })).toEqual([
      "created-at dateCreated: the name createdAt, and .readonly()",
      'multiline notes: .meta({ format: "multiline" })',
    ]);
  });
});

describe("what a text is said to be out in the open as", () => {
  const account = subjectOf(
    "Account",
    {
      token: text,
      // The server's: on no form, and no filter.
      minted: { type: "string", readOnly: true },
      // The list's own parameter, so not something it is narrowed by.
      limit: text,
      // Always there, so the table flattens it into columns.
      owner: { type: "object", properties: { pin: text }, required: ["pin"] },
      // May be absent, so it does not.
      backup: { type: "object", properties: { pin: text } },
      devices: { type: "array", items: { type: "object", properties: { pin: text } } },
    },
    { required: ["owner"] },
  );
  const message = (path: string): string =>
    suggestions(account, { [`secret:${path}`]: 0.9 })[0]?.message ?? "";

  it("says all three of a record's own field that a client sends", () => {
    expect(message("token")).toContain(
      "a form takes it in the clear, a list shows it as a column and the list can be narrowed by it.",
    );
  });

  it("says only the column of a field the server owns", () => {
    expect(message("minted")).toContain("As the schema stands, a list shows it as a column.");
  });

  it("does not say a list is narrowed by one of its own parameters", () => {
    expect(message("limit")).toContain(
      "a form takes it in the clear and a list shows it as a column.",
    );
  });

  it("says the column of a field in a group that is always there, and not of one that may not be", () => {
    expect(message("owner.pin")).toContain(
      "a form takes it in the clear and a list shows it as a column.",
    );
    expect(message("backup.pin")).toContain("As the schema stands, a form takes it in the clear.");
    expect(message("devices[].pin")).toContain(
      "As the schema stands, a form takes it in the clear.",
    );
  });

  it("says a list is narrowed by a long text's exact value only where it is", () => {
    const [own, nested] = suggestions(account, { "box:token": 0.9, "box:backup.pin": 0.9 });

    expect(own?.message).toContain("the list can be narrowed by its exact value");
    expect(nested?.message).toBe(
      '"backup.pin" reads as free text of several lines. As the schema stands, a form gives it a one-line input.',
    );
  });
});

describe("what the answers come to, for a plural", () => {
  const person = subjectOf("SalesPerson", { name: text });
  const chose = (form: string): Readonly<Record<string, number | string>> => ({
    "plural:choice": form,
    "plural:choice-reversed": form,
    [`plural:is:${form}`]: 0.9,
  });
  it("suggests the form both orders chose and the yes-or-no agrees with, on the whole name", () => {
    expect(suggested(person, chose("People"))).toEqual(["plural: --plural SalesPeople"]);
    expect(suggestions(person, chose("People"))[0]?.message).toContain(
      'formation\'s rule writes "SalesPersons"',
    );
  });

  it("suggests nothing where the choice is the rule's own plural", () => {
    expect(suggested(person, chose("Persons"))).toEqual([]);
  });

  it("suggests nothing where the two orders disagree, or the yes-or-no does", () => {
    // The rule's own plural is left read as right, so nothing is said of it either.
    expect(suggested(person, { ...chose("People"), "plural:choice-reversed": "Persons" })).toEqual(
      [],
    );
    expect(suggested(person, { ...chose("People"), "plural:is:People": 0.5 })).toEqual([]);
  });

  it("suggests the word itself where it reads as unchanged in the plural", () => {
    const aircraft = subjectOf("Aircraft", { tail: text });
    const [suggestion] = suggestions(aircraft, chose("Aircraft"));

    expect(suggestion?.change).toBe("--plural Aircraft");
    expect(suggestion?.message).toContain("does not change in the plural");
  });

  it("says the rule's plural reads as wrong where it does and nothing else was agreed on", () => {
    // The orders disagree; and, the other way to not agree, the yes-or-no holds back.
    const disagreed = { ...chose("People"), "plural:choice-reversed": "Persons" };
    const heldBack = { ...chose("People"), "plural:is:People": 0.6 };

    [disagreed, heldBack].forEach((said) => {
      const [suggestion] = suggestions(person, { ...said, "plural:is:Persons": 0.05 });

      expect(suggestion?.change).toBe("--plural <the plural>");
      // And says no more than it knows: not that no form was read as right.
      expect(suggestion?.message).toContain("the answers did not settle on another form");
    });
  });
});
