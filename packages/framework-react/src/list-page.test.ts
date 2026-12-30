import { ZOD_DATE } from "@formationjs/core";
import ts from "typescript";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ListPageCall, ListPageFilterRules, ListPageStateInput } from "./list-page.js";
import { emitListPageState } from "./list-page.js";

/**
 * A list page's hook, as text. That the hook *works* is the golden project's
 * to say: it renders the page under every target stack and presses its
 * buttons. What is pinned here is what varies with the resource, which no one
 * rendering can show: a page is written to match what its client can do, so
 * there are as many of it as there are resources that lack something.
 */

const FAILURES = ["unreachable", "unexpected"];

const call = (name: string, done: string, others: readonly string[] = []): ListPageCall => ({
  name,
  done,
  others: [...others, ...FAILURES],
});

// Held to the type and not given it: given it, every call but `list` may be
// missing, and a test that hands a page two of them would hand it `undefined`
// for one, which a page's calls do not take.
const everything = {
  list: call("list", "ok"),
  create: call("create", "created", ["invalid", "too_large"]),
  update: call("update", "replaced", ["invalid", "too_large", "not_found"]),
  delete: call("remove", "removed", ["not_found"]),
} satisfies ListPageStateInput["client"]["calls"];

const form: NonNullable<ListPageStateInput["form"]> = {
  from: "./VisitForm",
  hook: "useVisitForm",
  valuesFrom: "visitValuesFrom",
  dataType: "VisitData",
};

const input = (
  calls: ListPageStateInput["client"]["calls"] = everything,
  extra: Partial<Omit<ListPageStateInput, "client">> = { form },
): ListPageStateInput => ({
  name: "Visit",
  noun: "visit",
  key: "id",
  client: { from: "./client", type: "VisitClient", record: "VisitWire", calls },
  ...extra,
});

const written = (
  calls?: ListPageStateInput["client"]["calls"],
  extra?: Partial<Omit<ListPageStateInput, "client">>,
): string => emitListPageState(input(calls, extra)).file.content;

/**
 * How the routes read what is typed to narrow a list and what they say of
 * what they cannot read, as a page is handed them. In words of this file's
 * own, and in patterns spelled otherwise than the routes' (the same whole
 * numbers by another spelling, and a number with no exponent): what is pinned
 * here is that the hook is written with what it was handed, and states none
 * of it itself. That a page is handed the routes' own is pinned where it is
 * handed them, with the resource.
 */
const rules: ListPageFilterRules = {
  whole: "^-?[0-9]+$",
  decimal: "^-?\\d+(?:\\.\\d+)?$",
  // In lower case alone: that a key in capitals is taken is the page reading it
  // whatever its case, as the routes do.
  uuid: "^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$",
  said: {
    integer: "whole, say the routes",
    number: "a number, say the routes",
    day: "a day, say the routes",
    uuid: "a uuid, say the routes",
  },
};

/** A field of each kind a list is narrowed by, one of them with a name that is not a name. */
const filter: NonNullable<ListPageStateInput["filter"]> = {
  type: "VisitFilter",
  from: "./repository",
  fields: [
    { name: "ward", kind: "text" },
    { name: "urgent", kind: "boolean" },
    { name: "bed-number", kind: "integer" },
  ],
  rules,
};

/** The same with nothing that takes a number: nothing a control can hold wrongly. */
const worded: NonNullable<ListPageStateInput["filter"]> = {
  ...filter,
  fields: filter.fields.filter((field) => field.kind !== "integer"),
};

/** What the client's list is put in order by: the type its `sort` takes, declared where the filter's is. */
const sort: NonNullable<ListPageStateInput["sort"]> = { type: "VisitSort", from: "./repository" };

/** One line of the hook, whatever it was wrapped onto. */
const flat = (source: string): string => source.replace(/\s+/g, " ");

/** What the compiler makes of the text as a file on its own: its syntax, not its types. */
const syntaxErrors = (source: string): readonly string[] =>
  (
    ts.transpileModule(source, {
      reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

describe("a list page that may be under another record", () => {
  const under: NonNullable<ListPageStateInput["under"]> = [{ field: "wardId", key: "string" }];
  const files = {
    exported: { call: call("listCsv", "ok"), filename: "visits.csv", plural: "visits" },
    imported: { call: call("importCsv", "imported"), plural: "visits", limit: 1_000 },
  };

  it("puts the record over all the controls say, wherever the list is asked for", () => {
    const source = flat(written(everything, { form, filter, under, ...files }));

    expect(source).toMatch(/\.\.\.filterOf\(narrowing\), \.\.\.under,? \}/);
    // The list and its file. Neither asks by the controls alone.
    expect(source.split("filter: asksFor(")).toHaveLength(3);
    expect(source).not.toContain("filter: filterOf(");
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("asks for that record's where there is no control to narrow the list by", () => {
    const source = flat(written(everything, { form, under, ...files }));

    expect(source.split("filter: under ?? {}")).toHaveLength(3);
    expect(source).not.toContain("asksFor");
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("takes a file of records only on the page of them all", () => {
    const source = flat(written(everything, { form, filter, under, ...files }));

    expect(source).toContain(
      "importFile: heldBy !== undefined || may.create === false ? undefined : importFile",
    );
  });
});

describe("a list page's state", () => {
  it("is one module, named for its hook, and says what the markup may bind to", () => {
    const state = emitListPageState(input());

    expect(state.file.path).toBe("useVisitListPage.ts");
    expect(state.binding).toEqual({
      module: "useVisitListPage",
      hook: "useVisitListPage",
      mayType: "VisitListPageMay",
      can: { create: true, edit: true, remove: true, export: false, import: false },
      filters: [],
      ranges: [],
      sorts: false,
      details: false,
    });
  });

  it("imports the client's types and, from the form's folder, what drives the form", () => {
    const source = written();

    expect(source).toContain('import type { VisitClient, VisitWire } from "./client";');
    expect(source).toContain(
      'import { type VisitData, visitValuesFrom, useVisitForm } from "./VisitForm";',
    );
  });

  it("asks the client for a page of the size and at the offset it was told", () => {
    expect(flat(written())).toContain("client.list({ limit: pageSize, offset: asked.offset })");
  });

  it("drops the answer to a question since replaced, whatever replaced it", () => {
    const source = flat(written());

    // Not by comparing what was asked: a different page size is a different
    // question about the same offset, and a comparison would let both in.
    expect(source).toContain("const question = new AbortController();");
    expect(source).toContain("question.signal.aborted ? undefined : setView(");
    expect(source).toContain("return () => question.abort(); }, [client, pageSize, asked]);");
  });

  it("opens the form blank for a new record and on the record for an old one", () => {
    const source = flat(written());

    expect(source).toContain(
      "form.reset(); setView((held) => ({ ...held, editing: { open: true, record: undefined, opening: held.editing.opening + 1 }, }));",
    );
    expect(source).toContain(
      "form.reset(visitValuesFrom(record)); setView((held) => ({ ...held, editing: { open: true, record, opening: held.editing.opening + 1 }, }));",
    );
  });

  // A save answered after its dialog was cancelled and the form opened on
  // another record shut that one, over whatever had been typed in it.
  it("shuts the dialog a save was made in, and not one opened since", () => {
    const source = flat(written());

    expect(source).toContain(
      "editing: Readonly<{ open: boolean; record: VisitWire | undefined; opening: number }>;",
    );
    expect(source).toContain("editing: { open: false, record: undefined, opening: 0 },");
    expect(source).toContain("const { record, opening } = view.editing;");
    expect(source).toContain(
      "editing: held.editing.opening === opening ? { ...held.editing, open: false } : held.editing, asked: { ...held.asked }, loading: true,",
    );
    // Noted before the request is made, and not as its answer arrives.
    expect(source.indexOf("opening } = view.editing;")).toBeLessThan(
      source.indexOf("await client.create(data)"),
    );
    // Whichever of the two a page can do.
    expect(flat(written({ list: everything.list, create: everything.create }))).toContain(
      "const { opening } = view.editing; const reply = await client.create(data);",
    );
    expect(flat(written({ list: everything.list, update: everything.update }))).toContain(
      "const { record, opening } = view.editing;",
    );
    // No version to learn, so no save to count as typing.
    expect(source).not.toMatch(/\bsent\b/);
  });

  it("creates where the form was opened on nothing, and replaces where it was opened on a record", () => {
    expect(flat(written())).toContain(
      "record === undefined ? await client.create(data) : await client.update(record.id, data);",
    );
  });

  it("hands the routes' issues to the form, and anything else to the form as its own error", () => {
    expect(flat(written())).toContain(
      'return reply.kind === "invalid" ? reply.issues : [{ path: "", message: SAID[reply.kind] }];',
    );
  });

  it("loads the list again after a removal, whether it was done or refused", () => {
    const source = flat(written());

    expect(source).toContain("void client.remove(record.id).then((reply) =>");
    expect(source).toContain('problem: reply.kind === "removed" ? undefined : SAID[reply.kind],');
  });

  it("leaves a button out, by handing back nothing, for someone who may not press it", () => {
    const source = written();

    expect(source).toContain("create: may.create === false ? undefined : create,");
    expect(source).toContain("edit: may.edit === false ? undefined : edit,");
    expect(source).toContain("remove: may.remove === false ? undefined : remove,");
  });
});

describe("a list page whose form is given some of its fields", () => {
  const given = { ...form, given: { type: "VisitGiven", from: "visitGivenFrom" } };
  const state = emitListPageState(input(everything, { form: given }));
  const source = flat(state.file.content);

  it("creates nothing, having no values to give, and still edits", () => {
    expect(state.binding.can).toEqual({
      create: false,
      edit: true,
      remove: true,
      export: false,
      import: false,
    });
    expect(source).not.toContain("client.create(");
    expect(syntaxErrors(state.file.content)).toEqual([]);
  });

  it("reads them off the record the form is opened on", () => {
    expect(source).toContain(
      "editing: { open: true, record, opening: held.editing.opening + 1, given: visitGivenFrom(record) },",
    );
    expect(source).toContain("type VisitGiven, visitGivenFrom");
  });

  it("takes them from the answer with the rest, where the form had not been edited", () => {
    const answering = flat(
      written(
        {
          ...everything,
          read: call("read", "found", ["not_found"]),
          update: call("update", "replaced", [
            "invalid",
            "too_large",
            "not_found",
            "conflict",
            "changed",
          ]),
        },
        { form: given },
      ),
    );

    // Else a save would put back what somebody had moved.
    expect(answering).toContain(
      "...(behind && !theirs ? { given: visitGivenFrom(answered.record) } : {}),",
    );
  });
});

describe("a list page whose form is given the record's state", () => {
  const given = {
    ...form,
    given: {
      type: "VisitGiven",
      from: "visitGivenFrom",
      start: { field: "status", word: "booked" },
    },
  };
  const state = emitListPageState(input(everything, { form: given }));
  const source = flat(state.file.content);

  it("still creates: it knows the one value a new record is given", () => {
    expect(state.binding.can).toMatchObject({ create: true, edit: true });
    expect(source).toContain("client.create(");
    expect(syntaxErrors(state.file.content)).toEqual([]);
  });

  it("gives a new record the word it starts as, and a record its own", () => {
    expect(source).toContain('const NEW_GIVEN: VisitGiven = { status: "booked" };');
    // A blank form is opened with it, and the page starts with it.
    expect(source).toContain(
      "editing: { open: true, record: undefined, opening: held.editing.opening + 1, given: NEW_GIVEN },",
    );
    expect(source).toContain(
      "editing: { open: false, record: undefined, opening: 0, given: NEW_GIVEN },",
    );
    // Opened on a record, it is the word that record holds: a save is no move.
    expect(source).toContain(
      "editing: { open: true, record, opening: held.editing.opening + 1, given: visitGivenFrom(record) },",
    );
    expect(source).not.toContain("visitGivenFrom({})");
  });

  // Until the record's own answer has arrived the form holds the word the
  // list's row had, and a row can be behind: sent back with no version, that
  // word could move the record, or be refused as a move nobody asked for.
  it("asks for the record before a save made with no version, and sends nothing over one that has changed", () => {
    // Where a save is held to a version and the record can be asked for.
    const versioned = {
      ...everything,
      read: call("read", "found", ["not_found", "unreachable"]),
      update: call("update", "replaced", ["invalid", "too_large", "not_found", "changed"]),
    };
    const source = flat(written(versioned, { form: given }));

    expect(source).toContain(
      ": await (version === undefined ? unread(record, data) : client.update(record.id, data, version));",
    );
    expect(source).toContain("const now = await client.read(record.id);");
    expect(source).toContain('if (now.kind !== "found") return now;');
    expect(source).toContain(
      'return JSON.stringify(now.record) === JSON.stringify(record) ? client.update(record.id, data, now.version) : { kind: "changed" as const };',
    );
    // A save that asks first can end as the read does, and has a sentence for it.
    expect(source).toMatch(/type Refused = [^;]*"unreachable"/);
    // Only there: a form that draws the state sends what somebody chose.
    expect(flat(written(versioned, { form }))).not.toContain("unread(");
    // And not where no save is held to a version: there is none to learn.
    expect(flat(written(everything, { form: given }))).not.toContain("unread(");
  });

  it("writes the field and the word as text, whatever they hold", () => {
    const odd = written(everything, {
      form: {
        ...given,
        given: {
          ...given.given,
          start: { field: "sta*/ planted(0) /*te", word: 'x"; planted(1); "' },
        },
      },
    });

    expect(syntaxErrors(odd)).toEqual([]);
    expect(flat(odd)).toContain(
      'const NEW_GIVEN: VisitGiven = { ["sta*/ planted(0) /*te"]: "x\\"; planted(1); \\"" };',
    );
    // And a field that would be the object's prototype is a key of its own.
    expect(
      flat(
        written(everything, {
          form: { ...given, given: { ...given.given, start: { field: "__proto__", word: "a" } } },
        }),
      ),
    ).toContain('const NEW_GIVEN: VisitGiven = { ["__proto__"]: "a" };');
  });

  it("is the page it was where the form is given no start", () => {
    const plain = { ...form, given: { type: "VisitGiven", from: "visitGivenFrom" } };

    expect(written(everything, { form: plain })).not.toContain("NEW_GIVEN");
    expect(flat(written(everything, { form: plain }))).toContain("given: visitGivenFrom({})");
  });
});

describe("a list page that narrows its list", () => {
  const narrowing = flat(written(everything, { form, filter }));

  it("says which fields it holds a control's text for, in the order it was given them", () => {
    expect(emitListPageState(input(everything, { form, filter })).binding.filters).toEqual([
      "ward",
      "urgent",
      "bed-number",
    ]);
  });

  it("asks the client for the list as it was last asked for, and not as a control now stands", () => {
    expect(narrowing).toContain(
      "client.list({ limit: pageSize, offset: asked.offset, filter: filterOf(asked.narrowed) })",
    );
    // What a control holds is the page's own, until it is asked for.
    expect(narrowing).toContain(
      "setView((held) => ({ ...held, narrowing: { ...held.narrowing, [name]: value } }));",
    );
  });

  it("reads what a control holds as what the routes compare with: text, true or false, a number", () => {
    expect(narrowing).toContain("ward: (held) => ({ ward: held }),");
    expect(narrowing).toContain('urgent: (held) => ({ urgent: held === "true" }),');
    expect(narrowing).toContain('"bed-number": (held) => ({ "bed-number": Number(held) }),');
    // A control that holds nothing narrows nothing: it is not sent as "".
    expect(narrowing).toContain(
      'narrowing[name] === "" ? filter : { ...filter, ...READ[name](narrowing[name]) }',
    );
  });

  it("asks a box of text for what it contains where it is told how, under the name it was told", () => {
    const searching = flat(
      written(everything, {
        form,
        filter: {
          ...filter,
          fields: [
            { name: "ward", kind: "text", contains: "ward.contains" },
            // No `.contains` for it (a uuid, say): what was typed, exactly.
            { name: "bed", kind: "text" },
            { name: "urgent", kind: "boolean" },
          ],
        },
      }),
    );

    // Held under the field's own name, as every control is; asked for by the
    // name given, so that `milk` typed into it finds the wards with milk in them.
    expect(searching).toContain('ward: (held) => ({ "ward.contains": held }),');
    expect(searching).toContain("bed: (held) => ({ bed: held }),");
    expect(searching).toContain('urgent: (held) => ({ urgent: held === "true" }),');
    expect(searching).not.toContain("ward: (held) => ({ ward: held }),");
  });

  it("types what it asks for by the client's own filter, from wherever that is declared", () => {
    expect(narrowing).toContain('import type { VisitFilter } from "./repository";');
    expect(narrowing).toContain("const filterOf = (narrowing: Narrowing): VisitFilter =>");

    // One statement where the client's own module is where it is.
    expect(written(everything, { form, filter: { ...filter, from: "./client" } })).toContain(
      'import type { VisitClient, VisitWire, VisitFilter } from "./client";',
    );
  });

  it("starts the list again when it is narrowed, and stays narrowed when a page is fetched again", () => {
    expect(narrowing).toContain("asked: { offset: 0, narrowed },");
    expect(narrowing).toContain("asked: { ...shown(held), offset },");
    // After a save, after a removal, and on "Load again": the same question,
    // asked again.
    expect(narrowing.split("asked: { ...held.asked },")).toHaveLength(4);
  });

  it("goes on from the list in view after a load that failed, and loads again what did not arrive", () => {
    // What the rows answer is kept beside what was asked, and the two part
    // ways only when an answer does not arrive.
    expect(narrowing).toContain("answered: Asked | undefined;");
    expect(narrowing).toContain("total: reply.page.total, answered: asked,");
    // A failed load keeps the rows and what they answer: it sets neither.
    expect(narrowing).toContain("? { ...held, loading: false, problem: SAID[reply.kind] }");
    // Another page is a page of the list in view, and not a later page of one
    // whose first page never came.
    expect(narrowing).toMatch(
      /const shown = \(view: View\): Asked =>\s*view\.loading \? view\.asked : \(?view\.answered \?\? view\.asked\)?;/,
    );
    expect(narrowing).toContain(
      "reload: (): void => setView((held) => ({ ...held, asked: { ...held.asked }, loading: true, problem: undefined, })),",
    );
    // A page that neither narrows nor sorts keeps it too: its pages are
    // turned the same way.
    expect(written(everything, { form })).toContain("asked: { ...shown(held), offset },");
  });

  it("asks for what was typed without the space around it", () => {
    expect(narrowing).toContain("const narrowed = trimmed(held.narrowing);");
    expect(narrowing).toContain("({ ...held, [name]: narrowing[name].trim() })");
  });

  it("keeps the browser from sending the controls' form anywhere", () => {
    expect(narrowing).toContain(
      "const narrow = (event?: Readonly<{ preventDefault: () => void }>): void => { event?.preventDefault();",
    );
  });

  it("says what is wrong with a number beside its control, and asks nothing while it is", () => {
    expect(narrowing).toContain('const NUMBERS: readonly Narrowed[] = ["bed-number"];');
    expect(narrowing).toContain('error: wrongIn(view.narrowing, "bed-number"),');
    expect(narrowing).toContain(
      "return NARROWED.some((name) => wrongIn(narrowed, name) !== undefined) ? held : {",
    );
    // Only a number has anything to say: the others have no `error` at all.
    expect(narrowing.split("error: wrongIn(")).toHaveLength(2);
  });

  it("holds a number to the pattern it was handed and refuses it in the words it was handed, and states neither", () => {
    expect(narrowing).toContain(
      `(/${rules.whole}/.test(held) && Number.isSafeInteger(Number(held))) ? undefined : ${JSON.stringify(rules.said.integer)};`,
    );
    // The routes' own, which this was not handed: were either here, it would
    // be this module's own copy of a rule that is theirs.
    expect(narrowing).not.toContain("\\d+$/");
    expect(narrowing).not.toContain("Must be a whole number");
  });

  it("has nothing to say about numbers where no control takes one", () => {
    const source = written(everything, { form, filter: worded });

    expect(source).not.toContain("wrongIn");
    expect(source).not.toContain("NUMBERS");
    expect(source).not.toContain(rules.said.integer);
    expect(source).not.toContain(rules.whole);
  });

  it("offers a way back to the whole list only while there is something to clear", () => {
    expect(narrowing).toContain(
      'showAll: NARROWED.some((name) => view.narrowing[name] !== "" || asked.narrowed[name] !== "") ? showAll : undefined,',
    );
  });

  it("has nothing about narrowing where the list cannot be narrowed", () => {
    const sources = [written(), written(everything, { form, filter: { ...filter, fields: [] } })];

    expect(sources.map((source) => /narrow|NARROWED|filter/i.test(source))).toEqual([false, false]);
    expect(
      emitListPageState(input(everything, { filter: { ...filter, fields: [] } })).binding.filters,
    ).toEqual([]);
  });
});

/** A range of each kind there is, one of them of a field whose name is not a name. */
const ranges: NonNullable<NonNullable<ListPageStateInput["filter"]>["ranges"]> = [
  { name: "stay", kind: "integer", from: "stay.from", to: "stay.to" },
  { name: "weight", kind: "number", from: "weight.from", to: "weight.to" },
  { name: "discharge-on", kind: "date", from: "discharge-on.from", to: "discharge-on.to" },
  { name: "admittedAt", kind: "instant", from: "admittedAt.from", to: "admittedAt.to" },
];

const only = (
  ...kinds: readonly string[]
): NonNullable<NonNullable<ListPageStateInput["filter"]>["ranges"]> =>
  ranges.filter((range) => kinds.includes(range.kind));

/** What narrows a list, as a client's filter holds it: a value under each name. */
type Sent = Readonly<Record<string, string | number | boolean>>;

/** What the hook's module declares for reading its controls, as far as these tests call it. */
type Reading = Readonly<{
  NARROWED: readonly string[];
  UNNARROWED: Readonly<Record<string, string>>;
  filterOf: (narrowing: Readonly<Record<string, string>>) => Sent;
  trimmed: (narrowing: Readonly<Record<string, string>>) => Readonly<Record<string, string>>;
  wrongIn: (narrowing: Readonly<Record<string, string>>, name: string) => string | undefined;
  /** Declared only where a point in time is among what the list is narrowed to a range of. */
  instantOf: ((day: string, end: "from" | "to") => string | undefined) | undefined;
}>;

/**
 * Everything the hook's module declares before the hook, lifted out of its
 * text and run. What a control's text comes to is decided there, by functions
 * of values, so it can be asked here what they answer without a page being
 * drawn round them: which is the only place a time zone can be chosen.
 */
const readingIn = (source: string): Reading => {
  const [before = ""] = source.split(/^export const use/m);
  const script = ts.transpileModule(
    // What it imports is types, and React for the hook that was left behind.
    before.replace(/^import .*$/gm, "").replace(/^export /gm, ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
  ).outputText;

  return new Function(
    `${script}\nreturn { NARROWED, UNNARROWED, filterOf, trimmed, wrongIn, instantOf: typeof instantOf === "undefined" ? undefined : instantOf };`,
  )() as Reading;
};

describe("a list page that narrows its list to a range", () => {
  const filtered = { ...filter, ranges };
  const source = written(everything, { form, filter: filtered });
  const ranging = flat(source);
  /**
   * How Apply is refused. These controls are more than a row holds, so the
   * last of them are folded away, and a refusal for one of those draws them:
   * otherwise the view is left as it was.
   */
  const REFUSES =
    "return NARROWED.some((name) => wrongIn(narrowed, name) !== undefined) ? FOLDED.some((name) => wrongIn(narrowed, name) !== undefined) && !held.more ? { ...held, more: true } : held : {";
  const reading = readingIn(source);
  /** What is asked for, for what some of the controls hold and the rest do not. */
  const sent = (held: Readonly<Record<string, string>>): Sent =>
    reading.filterOf({ ...reading.UNNARROWED, ...held });
  const wrong = (name: string, held: string): string | undefined =>
    reading.wrongIn({ ...reading.UNNARROWED, [name]: held }, name);

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says which ranges it holds two controls' text for, by the names it was handed", () => {
    const state = emitListPageState(input(everything, { form, filter: filtered }));

    expect(state.binding.ranges).toEqual(ranges);
    // The fields it is narrowed by are still those and no more.
    expect(state.binding.filters).toEqual(["ward", "urgent", "bed-number"]);
  });

  it("holds the ends where it holds the fields: one list of controls, the fields first", () => {
    expect(reading.NARROWED).toEqual([
      "ward",
      "urgent",
      "bed-number",
      "stay.from",
      "stay.to",
      "weight.from",
      "weight.to",
      "discharge-on.from",
      "discharge-on.to",
      "admittedAt.from",
      "admittedAt.to",
    ]);
    expect(Object.values(reading.UNNARROWED)).toEqual(reading.NARROWED.map(() => ""));
    // Nothing of its own beside that: no second state, and no second way to ask.
    expect(ranging.split("useState").length - 1).toBe(2);
    expect(ranging).toContain(
      "client.list({ limit: pageSize, offset: asked.offset, filter: filterOf(asked.narrowed) })",
    );
  });

  it("hands out a handle for each end, under the end's own name, with what is wrong with it", () => {
    expect(ranging).toContain(
      '"stay.from": { value: view.narrowing["stay.from"], setValue: (value: string): void => hold("stay.from", value), error: wrongIn(view.narrowing, "stay.from"), },',
    );
    expect(ranging).toContain(
      '"discharge-on.to": { value: view.narrowing["discharge-on.to"], setValue: (value: string): void => hold("discharge-on.to", value), error: wrongIn(view.narrowing, "discharge-on.to"), },',
    );
    // Every end can be held wrongly, and so can the one field that takes a number.
    expect(ranging.split("error: wrongIn(")).toHaveLength(1 + 8 + 1);
  });

  it("sends an end that holds something, and leaves out one that holds nothing", () => {
    expect(sent({})).toEqual({});
    expect(sent({ "stay.from": "2" })).toEqual({ "stay.from": 2 });
    expect(sent({ "stay.to": "9" })).toEqual({ "stay.to": 9 });
    expect(sent({ "stay.from": "2", "stay.to": "9" })).toEqual({ "stay.from": 2, "stay.to": 9 });
  });

  it("reads a number at an end as a number, whole or not", () => {
    expect(sent({ "stay.from": "-3", "weight.from": "0.5", "weight.to": "72.25" })).toEqual({
      "stay.from": -3,
      "weight.from": 0.5,
      "weight.to": 72.25,
    });
  });

  it("sends a day as the control holds it", () => {
    expect(sent({ "discharge-on.from": "2026-03-04", "discharge-on.to": "2026-03-10" })).toEqual({
      "discharge-on.from": "2026-03-04",
      "discharge-on.to": "2026-03-10",
    });
  });

  it("says so beside a date control that holds what is no day, in the words for a day", () => {
    // A year a browser's control lets run past four digits, a day no calendar
    // has, and what is typed where a browser drew a plain box for it.
    const held = [
      "20255-03-04",
      "10000-01-01",
      "+002026-03-04",
      "2026-02-30",
      "2026-3-4",
      "yesterday",
      "2026-03-04T05:06",
    ];

    expect(held.map((text) => wrong("discharge-on.from", text))).toEqual(
      held.map(() => rules.said.day),
    );
    expect(held.map((text) => wrong("discharge-on.to", text))).toEqual(
      held.map(() => rules.said.day),
    );
    // A point in time is picked as a day, and held to being one the same way.
    expect(held.map((text) => wrong("admittedAt.from", text))).toEqual(
      held.map(() => rules.said.day),
    );
    expect(held.map((text) => wrong("admittedAt.to", text))).toEqual(
      held.map(() => rules.said.day),
    );
    // An empty one holds nothing wrongly, and a day is a day.
    expect(
      ["", "   ", "2026-03-04", " 2026-03-04 "].map((text) => wrong("admittedAt.to", text)),
    ).toEqual([undefined, undefined, undefined, undefined]);
    expect(ranging).toContain("const DAY: Rule = { holds: isDay, says:");
  });

  it("asks nothing while a date control holds what is no day, as while a number is wrong", () => {
    // The one check every control is put to before anything is asked, with
    // the date controls among what it is put to.
    expect(ranging).toContain(REFUSES);
    expect(
      ["discharge-on.from", "discharge-on.to", "admittedAt.from", "admittedAt.to"].map((name) =>
        source.includes(`\n  ${JSON.stringify(name)}: DAY,\n`),
      ),
    ).toEqual([true, true, true, true]);
  });

  it("reads a date control that holds what is no day as nothing, were one ever read", () => {
    // Nothing that is no day is asked for (`wrongIn`), so this is not how a
    // page behaves. It is that the reading answers for any text it is typed
    // to take, and never with half a filter.
    const held = ["yesterday", "2026-02-30", "2026-3-4", "20000-01-01", "2026-03-04T05:06"];

    expect(held.map((text) => sent({ "discharge-on.from": text, "admittedAt.to": text }))).toEqual(
      held.map(() => ({})),
    );
  });

  it("holds a control to no rule that is not its own, whatever its field is called", () => {
    // Every object answers for `constructor` and `toString`, with something
    // that is no rule. A field can be called either.
    const named = readingIn(
      written(everything, {
        filter: {
          ...filter,
          fields: [
            { name: "constructor", kind: "text" },
            { name: "toString", kind: "text" },
            { name: "valueOf", kind: "integer" },
          ],
          ranges: only("date"),
        },
      }),
    );
    const told = (name: string, held: string): string | undefined =>
      named.wrongIn({ ...named.UNNARROWED, [name]: held }, name);

    expect(told("constructor", "anything")).toBeUndefined();
    expect(told("toString", "anything")).toBeUndefined();
    expect(told("valueOf", "anything")).toBe(rules.said.integer);
    expect(told("valueOf", "7")).toBeUndefined();
  });

  it("sends the ranges with the fields, each under its own name", () => {
    expect(
      sent({
        ward: "East",
        urgent: "false",
        "bed-number": "7",
        "stay.to": "3",
        "weight.from": "50",
      }),
    ).toEqual({ ward: "East", urgent: false, "bed-number": 7, "stay.to": 3, "weight.from": 50 });
  });

  it("asks for a least above its most as it stands: it is the range nothing is in, and no mistake", () => {
    const upsideDown: Readonly<Record<string, string>> = {
      "stay.from": "9",
      "stay.to": "2",
      "discharge-on.from": "2026-03-10",
      "discharge-on.to": "2026-03-04",
    };

    expect(reading.NARROWED.map((name) => wrong(name, upsideDown[name] ?? ""))).toEqual(
      reading.NARROWED.map(() => undefined),
    );
    expect(sent(upsideDown)).toEqual({
      "stay.from": 9,
      "stay.to": 2,
      "discharge-on.from": "2026-03-10",
      "discharge-on.to": "2026-03-04",
    });
  });

  it("holds a whole number at an end to the rule a field's own is held to, in the words it was handed", () => {
    const refused = ["1.5", "seven", "1e3", "0x10", "9007199254740993", "--1", "+1"];

    expect(
      ["0", "7", "-7", "007", "9007199254740991"].map((text) => wrong("stay.to", text)),
    ).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(refused.map((text) => wrong("stay.from", text))).toEqual(
      refused.map(() => rules.said.integer),
    );
    // The field that takes a whole number is told the same thing the same way.
    expect(refused.map((text) => wrong("bed-number", text))).toEqual(
      refused.map(() => rules.said.integer),
    );
    expect(ranging).toContain(
      `holds: (held) => /${rules.whole}/.test(held) && Number.isSafeInteger(Number(held)),`,
    );
    // The pattern and the words it was handed, and no others: neither of the
    // routes' own, which it was not handed here, is anywhere in the file.
    expect(ranging).toContain(`says: ${JSON.stringify(rules.said.integer)},`);
    expect(ranging).not.toContain("\\d+$/");
    expect(ranging).not.toContain("Must be a whole number");
  });

  it("holds a number with a fraction to the pattern it was handed, and to being a finite number", () => {
    expect(ranging).toContain(`/${rules.decimal}/.test(held) && Number.isFinite(Number(held)),`);
    expect(["0", "-0.5", "72.25", "007.50"].map((text) => wrong("weight.from", text))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    expect(
      [".5", "5.", "1,5", "heavy", "Infinity", "NaN"].map((text) => wrong("weight.to", text)),
    ).toEqual(Array.from({ length: 6 }, () => rules.said.number));

    // With the routes' own pattern, which takes an exponent: what it takes
    // may still be past what a number is, and that is no number to ask for.
    const routes = readingIn(
      written(everything, {
        filter: {
          ...filter,
          rules: { ...rules, decimal: "^-?\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?$" },
          ranges: only("number"),
        },
      }),
    );
    const told = (text: string): string | undefined =>
      routes.wrongIn({ ...routes.UNNARROWED, "weight.to": text }, "weight.to");

    expect(["1e3", "1E-3", "1e+21"].map(told)).toEqual([undefined, undefined, undefined]);
    expect(told("1e999")).toBe(rules.said.number);
    expect(routes.filterOf({ ...routes.UNNARROWED, "weight.to": "1e3" })).toEqual({
      "weight.to": 1000,
    });
  });

  it("refuses a day in the year 0000, which the routes refuse, in the words for a day", () => {
    expect(wrong("discharge-on.from", "0000-06-01")).toBe(rules.said.day);
    // A point in time is picked as a day, so it is a day it is told to be.
    expect(wrong("admittedAt.to", "0000-06-01")).toBe(rules.said.day);
    expect(wrong("discharge-on.from", "0001-01-01")).toBeUndefined();
    expect(wrong("admittedAt.from", "9999-12-31")).toBeUndefined();
    // And asked for neither, were it ever to get that far.
    expect(sent({ "discharge-on.from": "0000-06-01", "admittedAt.to": "0000-06-01" })).toEqual({});
  });

  it("reads a day by the pattern a record's own days are validated by", () => {
    expect(source).toContain(`const ISO_DAY = /${ZOD_DATE}/;`);
  });

  it("checks what a control holds without the space around it, as it is asked for", () => {
    expect(wrong("stay.from", " 7 ")).toBeUndefined();
    expect(reading.trimmed({ ...reading.UNNARROWED, "stay.from": " 7 " })["stay.from"]).toBe("7");
  });

  it("asks nothing while any control holds something that cannot be asked for", () => {
    expect(ranging).toContain(REFUSES);
    expect(ranging).toContain(
      "Nothing is asked while a control holds something that cannot be asked * for. The control says so itself.",
    );
  });

  it("asks for the ranges with the rest: from the list's start, and from page to page after", () => {
    expect(ranging).toContain("asked: { offset: 0, narrowed },");
    expect(ranging).toContain("asked: { ...shown(held), offset },");
    // After a save, after a removal, and on "Load again": the same question.
    expect(ranging.split("asked: { ...held.asked },")).toHaveLength(4);
  });

  it("keeps the ranges when the order changes, and the order when the ranges do", () => {
    const sorted = flat(written(everything, { form, filter: filtered, sort }));

    expect(sorted).toContain("asked: { ...shown(held), offset: 0, sorted:");
    expect(sorted).toContain("asked: { ...shown(held), offset: 0, narrowed },");
  });

  it("empties the ends with the fields, and offers that while any control holds something", () => {
    expect(ranging).toContain("narrowing: UNNARROWED, asked: { offset: 0, narrowed: UNNARROWED },");
    expect(ranging).toContain(
      'showAll: NARROWED.some((name) => view.narrowing[name] !== "" || asked.narrowed[name] !== "") ? showAll : undefined,',
    );
    expect(ranging).toContain('narrowed: NARROWED.some((name) => asked.narrowed[name] !== ""),');
  });

  it("narrows a list by ranges alone, where no field has a control", () => {
    const alone = written(everything, { form, filter: { ...filter, fields: [], ranges } });
    const state = emitListPageState(
      input(everything, { form, filter: { ...filter, fields: [], ranges } }),
    );

    expect(state.binding.filters).toEqual([]);
    expect(state.binding.ranges).toEqual(ranges);
    expect(readingIn(alone).NARROWED).toEqual(ranges.flatMap(({ from, to }) => [from, to]));
    expect(flat(alone)).toContain("filter: filterOf(asked.narrowed)");
  });

  it("takes the names of the ends as they are handed over, and builds none", () => {
    // Called what the routes call them, which is theirs to decide: nothing
    // here is put together from the field's name, and a name is any text.
    const named = written(everything, {
      filter: {
        ...filter,
        fields: [],
        ranges: [{ name: 'said "so"', kind: "integer", from: "at least", to: 'no more "than"' }],
      },
    });
    const odd = readingIn(named);

    expect(syntaxErrors(named)).toEqual([]);
    expect(odd.NARROWED).toEqual(["at least", 'no more "than"']);
    expect(odd.filterOf({ ...odd.UNNARROWED, "at least": "2", 'no more "than"': "9" })).toEqual({
      "at least": 2,
      'no more "than"': 9,
    });
    expect(named).not.toContain(".from");
    expect(named).not.toContain('.to"');
    expect(flat(named)).toContain(
      '"no more \\"than\\"": { value: view.narrowing["no more \\"than\\""], setValue: (value: string): void => hold("no more \\"than\\"", value),',
    );
  });

  it("is written with what its ranges read and no more, so nothing is declared and not read", () => {
    const sources = {
      numbers: written(everything, { filter: { ...worded, ranges: only("integer", "number") } }),
      whole: written(everything, { filter: { ...worded, ranges: only("integer") } }),
      days: written(everything, { filter: { ...worded, ranges: only("date") } }),
      instants: written(everything, { filter: { ...worded, ranges: only("instant") } }),
    };
    const declared = (text: string): readonly string[] =>
      [
        "WHOLE",
        "DECIMAL",
        "DAY",
        "ISO_DAY",
        "isDay",
        "instantOf",
        "FIRST_INSTANT",
        "LAST_INSTANT",
      ].filter((name) => new RegExp(`^const ${name}\\b`, "m").test(text));

    expect(declared(sources.numbers)).toEqual(["WHOLE", "DECIMAL"]);
    expect(declared(sources.whole)).toEqual(["WHOLE"]);
    expect(declared(sources.days)).toEqual(["DAY", "ISO_DAY", "isDay"]);
    expect(declared(sources.instants)).toEqual([
      "DAY",
      "ISO_DAY",
      "isDay",
      "instantOf",
      "FIRST_INSTANT",
      "LAST_INSTANT",
    ]);
    // And every one of them is read somewhere other than where it is declared:
    // named a second time in the code, with the comments taken off, which
    // name them too. What holds this for every page there is, and not for
    // these four, is the examples' typecheck, where a local nothing reads
    // does not compile (`noUnusedLocals`).
    const code = (text: string): string =>
      ts.transpileModule(text, {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.ESNext,
          removeComments: true,
        },
      }).outputText;

    expect(Object.values(sources).map((text) => /\/\*|^\s*\/\//m.test(code(text)))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(
      Object.values(sources).flatMap((text) =>
        declared(text).filter((name) => code(text).split(new RegExp(`\\b${name}\\b`)).length < 3),
      ),
    ).toEqual([]);
  });

  it("is the file it was where there is no range: nothing about one, and a number checked as before", () => {
    const plain = written(everything, { form, filter });
    const empty = written(everything, { form, filter: { ...filter, ranges: [] } });

    expect(empty).toBe(plain);
    expect(plain).not.toMatch(/RULES|Rule\b|ISO_DAY|isDay|instantOf|INSTANT|DECIMAL|\.from|\.to\b/);
    expect(plain).toContain('const NUMBERS: readonly Narrowed[] = ["bed-number"];');
    expect(emitListPageState(input(everything, { form, filter })).binding.ranges).toEqual([]);
    // And with nothing to narrow by at all, nothing about narrowing at all.
    expect(
      /narrow|NARROWED|filter/i.test(
        written(everything, { form, filter: { ...filter, fields: [], ranges: [] } }),
      ),
    ).toBe(false);
  });

  describe("a day picked for a point in time", () => {
    const instantOf = reading.instantOf ?? ((): string => "(no instantOf was written)");
    /** Both ends of a day, in a zone of the test's choosing. */
    const dayIn = (
      zone: string,
      day: string,
    ): readonly [string | undefined, string | undefined] => {
      vi.stubEnv("TZ", zone);

      return [instantOf(day, "from"), instantOf(day, "to")];
    };
    /** When an end is, counted: for one that has to be a millisecond from another. */
    const at = (instant: string | undefined): number => Date.parse(instant ?? "no instant");
    /** The offset of a zone on a day, in minutes: asked so that a zone that did not take is seen. */
    const offsetIn = (zone: string, year: number, month: number, day: number): number => {
      vi.stubEnv("TZ", zone);

      return new Date(year, month - 1, day, 12).getTimezoneOffset();
    };

    it("is the day's first millisecond and its last, where a day is a day of UTC", () => {
      expect(dayIn("UTC", "2026-03-04")).toEqual([
        "2026-03-04T00:00:00.000Z",
        "2026-03-04T23:59:59.999Z",
      ]);
    });

    it("is the day of whoever is looking, which starts and ends at other hours of UTC", () => {
      // The zones took: the minutes New York is behind in winter and in
      // summer, and Kolkata ahead. Two, so that a machine that is in one of
      // them does not pass for having been told.
      expect([
        offsetIn("America/New_York", 2026, 1, 15),
        offsetIn("America/New_York", 2026, 7, 15),
        offsetIn("Asia/Kolkata", 2026, 1, 15),
      ]).toEqual([300, 240, -330]);
      expect(dayIn("America/New_York", "2026-01-15")).toEqual([
        "2026-01-15T05:00:00.000Z",
        "2026-01-16T04:59:59.999Z",
      ]);
      // East of Greenwich a day starts on UTC's day before.
      expect(dayIn("Asia/Kolkata", "2026-01-15")).toEqual([
        "2026-01-14T18:30:00.000Z",
        "2026-01-15T18:29:59.999Z",
      ]);
    });

    it("takes in the whole of a day that clocks made an hour shorter, and of one they made longer", () => {
      // Twenty-three hours: clocks went forward at two in the morning.
      expect(dayIn("America/New_York", "2026-03-08")).toEqual([
        "2026-03-08T05:00:00.000Z",
        "2026-03-09T03:59:59.999Z",
      ]);
      // Twenty-five: they went back at two.
      expect(dayIn("America/New_York", "2026-11-01")).toEqual([
        "2026-11-01T04:00:00.000Z",
        "2026-11-02T04:59:59.999Z",
      ]);
      // Neither end of a range overlaps its neighbour's, and none leaves a gap.
      expect(at(dayIn("America/New_York", "2026-03-09")[0])).toBe(
        at(dayIn("America/New_York", "2026-03-08")[1]) + 1,
      );
      expect(at(dayIn("America/New_York", "2026-11-02")[0])).toBe(
        at(dayIn("America/New_York", "2026-11-01")[1]) + 1,
      );
    });

    it("ends a day at its last millisecond where clocks go back at midnight, and its last hour comes twice", () => {
      // Santiago, the first Saturday of April: at midnight it is eleven again.
      // The day's own 23:59:59.999 names the first of the two, an hour early.
      expect(dayIn("America/Santiago", "2025-04-05")).toEqual([
        "2025-04-05T03:00:00.000Z",
        "2025-04-06T03:59:59.999Z",
      ]);
      expect(dayIn("America/Santiago", "2025-04-06")[0]).toBe("2025-04-06T04:00:00.000Z");
    });

    it("starts a day where clocks landed, where they went forward over its midnight", () => {
      // Santiago, the first Sunday of September: midnight is one in the morning.
      expect(dayIn("America/Santiago", "2025-09-07")).toEqual([
        "2025-09-07T04:00:00.000Z",
        "2025-09-08T02:59:59.999Z",
      ]);
      expect(dayIn("America/Santiago", "2025-09-06")[1]).toBe("2025-09-07T03:59:59.999Z");
    });

    it("crosses a year's end with the day, in both directions", () => {
      expect(dayIn("America/New_York", "2026-12-31")).toEqual([
        "2026-12-31T05:00:00.000Z",
        "2027-01-01T04:59:59.999Z",
      ]);
      expect(dayIn("Asia/Kolkata", "2027-01-01")).toEqual([
        "2026-12-31T18:30:00.000Z",
        "2027-01-01T18:29:59.999Z",
      ]);
      expect(dayIn("UTC", "2026-12-31")[1]).toBe("2026-12-31T23:59:59.999Z");
      expect(dayIn("UTC", "2027-01-01")[0]).toBe("2027-01-01T00:00:00.000Z");
    });

    it("counts the twenty-ninth of February, and the day after it", () => {
      expect(dayIn("UTC", "2028-02-29")).toEqual([
        "2028-02-29T00:00:00.000Z",
        "2028-02-29T23:59:59.999Z",
      ]);
      expect(dayIn("UTC", "2028-02-28")[1]).toBe("2028-02-28T23:59:59.999Z");
      expect(dayIn("UTC", "2027-02-28")[1]).toBe("2027-02-28T23:59:59.999Z");
    });

    it("stays within the years a record can hold, at the last day there is and the first", () => {
      // West of Greenwich the last day of 9999 ends in the year after, which
      // the routes do not read: it ends where the last record could be.
      expect(dayIn("America/New_York", "9999-12-31")).toEqual([
        "9999-12-31T05:00:00.000Z",
        "9999-12-31T23:59:59.999Z",
      ]);
      // East of it that day ends inside the year, and is not moved.
      expect(dayIn("Asia/Kolkata", "9999-12-31")[1]).toBe("9999-12-31T18:29:59.999Z");
      expect(dayIn("UTC", "9999-12-31")[1]).toBe("9999-12-31T23:59:59.999Z");
      // And the first day of year 1 starts in the year 0000 east of
      // Greenwich, which the routes refuse: it starts where the first could be.
      expect(dayIn("UTC", "0001-01-01")).toEqual([
        "0001-01-01T00:00:00.000Z",
        "0001-01-01T23:59:59.999Z",
      ]);
      expect(dayIn("Etc/GMT-14", "0001-01-01")).toEqual([
        "0001-01-01T00:00:00.000Z",
        "0001-01-01T09:59:59.999Z",
      ]);
      // A year of two digits is that year, and not one of the 1900s.
      expect(dayIn("UTC", "0099-06-01")[0]).toBe("0099-06-01T00:00:00.000Z");
    });

    it("answers, in whatever zone this is run in, with the midnights the clock here has", () => {
      // By another road than the hook takes: the parts of a date, and not its text.
      const days = [
        [2026, 1, 1],
        [2026, 3, 8],
        [2026, 3, 29],
        [2026, 6, 30],
        [2026, 10, 25],
        [2026, 11, 1],
        [2026, 12, 31],
      ] as const;
      const text = (year: number, month: number, day: number): string =>
        `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

      expect(
        days.map(([year, month, day]) => [
          instantOf(text(year, month, day), "from"),
          instantOf(text(year, month, day), "to"),
        ]),
      ).toEqual(
        days.map(([year, month, day]) => [
          new Date(year, month - 1, day).toISOString(),
          new Date(new Date(year, month - 1, day + 1).getTime() - 1).toISOString(),
        ]),
      );
    });

    it("is what a control's day is sent as: the start of it for the least, the end for the most", () => {
      vi.stubEnv("TZ", "America/New_York");

      expect(sent({ "admittedAt.from": "2026-03-08", "admittedAt.to": "2026-03-08" })).toEqual({
        "admittedAt.from": "2026-03-08T05:00:00.000Z",
        "admittedAt.to": "2026-03-09T03:59:59.999Z",
      });
      // One end without the other.
      expect(sent({ "admittedAt.to": "2026-11-01" })).toEqual({
        "admittedAt.to": "2026-11-02T04:59:59.999Z",
      });
    });

    it("answers for whatever text it is handed, with no instant for what is no day, and never throws", () => {
      // Nothing reaches it unchecked from the page. It is a function in a
      // file somebody will edit, and is right on its own.
      const none = [
        "",
        "garbage",
        "2026-3-4",
        "20255-03-04",
        "+002026-03-04",
        "2026-03-04T05:06",
        // No calendar has it: not the second of March.
        "2030-02-30",
        // ISO text spells it and the routes refuse it.
        "0000-06-01",
      ];

      expect(none.map((text) => [instantOf(text, "from"), instantOf(text, "to")])).toEqual(
        none.map(() => [undefined, undefined]),
      );
      // In a zone that is not this machine's as well: it is not the clock
      // that decides what a day is.
      expect(none.map((text) => dayIn("Asia/Kolkata", text))).toEqual(
        none.map(() => [undefined, undefined]),
      );
    });

    it("has no branch nothing takes: each of its two limits is met by a day there is", () => {
      // The first day there is starts in the year before it, east of
      // Greenwich, and the last ends in the year after, west of it. Those
      // are the two an end is kept from, and each is tried above. Here, that
      // nothing else in it waits on something that cannot happen.
      const from = source.indexOf("const instantOf");

      expect(from).toBeGreaterThan(0);
      expect(source.slice(from, source.indexOf("\n};\n", from))).not.toContain("isNaN");
      expect(dayIn("Etc/GMT-14", "0001-01-01")[0]).toBe("0001-01-01T00:00:00.000Z");
      expect(dayIn("Etc/GMT+12", "9999-12-31")[1]).toBe("9999-12-31T23:59:59.999Z");
    });

    it("says in the file why a day, and why the day of whoever is looking", () => {
      expect(ranging).toContain("A day, and not a time of day:");
      expect(ranging).toContain("The day of whoever is looking, and not UTC's.");
    });

    it("says in the file which changes of the clock it does not follow to the hour", () => {
      expect(ranging).toContain("Where clocks go back at midnight exactly,");
      expect(ranging).toContain(
        "Not covered: clocks that go back over midnight from just after it,",
      );
      // The example, however the comment's lines came to break around it.
      expect(ranging.replace(/\s+\*\s+/g, " ")).toContain(
        "St. John's and Goose Bay went back that way, from a minute past midnight,",
      );
    });

    it("takes the first of two midnights where clocks go back over it from a minute past, as the file says", () => {
      // St. John's, the last Sunday of October 2006: at a minute past
      // midnight it was a minute past eleven on Saturday again. The Saturday
      // ends at the first of its two 23:59:59.999, an hour before the last,
      // and the Sunday starts a millisecond later: the hour between is the
      // Sunday's, and nothing is in both or in neither.
      expect(offsetIn("America/St_Johns", 2006, 10, 28)).toBe(150);
      expect(dayIn("America/St_Johns", "2006-10-28")[1]).toBe("2006-10-29T02:29:59.999Z");
      expect(dayIn("America/St_Johns", "2006-10-29")[0]).toBe("2006-10-29T02:30:00.000Z");
    });
  });
});

/** What an order is, as far as the function that turns one into the next has to know. */
type Sorted = Readonly<{ by: string; descending?: boolean }> | undefined;

/**
 * The function the hook turns one order into the next with, lifted out of
 * the hook's own text and run. It is the whole of what a press of a heading
 * decides, and it is a function of two values, so it can be asked here what
 * it answers without a page being drawn round it.
 */
const sortedAfterIn = (source: string): ((sorted: Sorted, by: string) => Sorted) => {
  const [declared = ""] = /^const sortedAfter = [\s\S]*?;\n$/m.exec(source) ?? [];
  const script = ts.transpileModule(declared, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;

  return new Function(`${script}\nreturn sortedAfter;`)() as (sorted: Sorted, by: string) => Sorted;
};

describe("a list page that narrows its list by a uuid picked over it", () => {
  // A uuid has a control only where it is picked: the box that offers the
  // records there are, and holds the key of the one chosen. That box takes
  // what is typed for the key once a question of its own has been refused, so
  // that a list that would not load locks nobody out of the field. What is
  // typed there is then any text at all.
  const picking: NonNullable<ListPageStateInput["filter"]> = {
    ...worded,
    fields: [...worded.fields, { name: "wardId", kind: "uuid", picked: true }],
  };
  const source = written(everything, { form, filter: picking });
  const reading = readingIn(source);
  const wrong = (held: string): string | undefined =>
    reading.wrongIn({ ...reading.UNNARROWED, wardId: held }, "wardId");
  const KEY = "3f2b8c1e-9d4a-4c6b-8e7f-0a1b2c3d4e5f";

  it("takes a uuid, in either case and with space round it, and nothing at all", () => {
    expect([KEY, KEY.toUpperCase(), ` ${KEY}\n`, "", "   "].map(wrong)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
    // And asks for it as it is held, which the routes put in lower case.
    expect(reading.filterOf({ ...reading.UNNARROWED, wardId: KEY })).toEqual({ wardId: KEY });
  });

  it("refuses what is no uuid in the words it was handed, beside the control", () => {
    const held = [
      // Part of a name, typed as it would be into a box that searched.
      "acm",
      // A uuid one character short, and one a character long.
      KEY.slice(0, -1),
      `${KEY}0`,
      // Other spellings of one, which the routes do not read.
      KEY.replace(/-/g, ""),
      `{${KEY}}`,
      `urn:uuid:${KEY}`,
      // A letter that is no hexadecimal digit, where one belongs.
      KEY.replace("3f", "3g"),
      // And a second one after the first, on a line of its own: the pattern
      // is held to the whole of what is typed.
      `${KEY}\n${KEY}`,
    ];

    expect(held.map(wrong)).toEqual(held.map(() => rules.said.uuid));
    expect(flat(source)).toContain(
      'wardId: { value: view.narrowing.wardId, setValue: (value: string): void => hold("wardId", value), error: wrongIn(view.narrowing, "wardId"),',
    );
  });

  it("asks nothing while the control holds what is no uuid", () => {
    expect(flat(source)).toContain(
      "return NARROWED.some((name) => wrongIn(narrowed, name) !== undefined) ? held : {",
    );
  });

  it("is written with the pattern and the words it was handed, and states neither", () => {
    expect(source).toContain(`holds: (held) => /${rules.uuid}/i.test(held),`);
    expect(source).toContain(`says: ${JSON.stringify(rules.said.uuid)},`);
    expect(flat(source)).toContain("= { wardId: UUID, };");
    // The routes' own words, which this was not handed.
    expect(source).not.toContain("Must be a uuid");
  });

  it("holds a whole number beside it to its own rule still", () => {
    const both = readingIn(
      written(everything, {
        form,
        filter: { ...filter, fields: [...filter.fields, { name: "wardId", kind: "uuid" }] },
      }),
    );
    const told = (name: string, held: string): string | undefined =>
      both.wrongIn({ ...both.UNNARROWED, [name]: held }, name);

    expect([told("bed-number", "7"), told("bed-number", "7.5")]).toEqual([
      undefined,
      rules.said.integer,
    ]);
    expect([told("wardId", KEY), told("wardId", "7")]).toEqual([undefined, rules.said.uuid]);
    // Text is whatever was typed, beside either.
    expect(told("ward", "7.5 acm")).toBeUndefined();
  });

  it("has no rule for a key that is text, picked or not: any text is one", () => {
    const text = written(everything, {
      form,
      filter: {
        ...worded,
        fields: [...worded.fields, { name: "wardId", kind: "text", picked: true }],
      },
    });

    expect(text).not.toContain("wrongIn");
    expect(text).not.toMatch(/\bUUID\b/);
    expect(text).not.toContain(rules.said.uuid);
  });
});

type News = Readonly<{ told: readonly Readonly<{ key: string; asked: boolean }>[] }>;
type NewsHelpers = Readonly<{
  NO_NEWS: News;
  withTold: (...told: readonly unknown[]) => News;
  whileAsked: (news: News) => News;
  onceAnswered: (news: News, listed: boolean) => News;
  newsOf: (...said: readonly unknown[]) => string;
  countsOf: ((news: News, about: string, rows: readonly unknown[]) => unknown) | undefined;
}>;

/** What a followed page does with what it is told, lifted out of its text as `readingIn` is. */
const newsIn = (source: string): NewsHelpers => {
  const [before = ""] = source.split(/^export const use/m);
  const script = ts.transpileModule(before.replace(/^import .*$/gm, "").replace(/^export /gm, ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;

  return new Function(
    `${script}\nreturn { NO_NEWS, withTold, whileAsked, onceAnswered, newsOf, countsOf: typeof countsOf === "undefined" ? undefined : countsOf };`,
  )() as NewsHelpers;
};

describe("what a page of a followed list keeps of what it is told", () => {
  const followed = {
    from: "./useVisitFollow",
    hook: "useVisitFollow",
    following: "VisitFollowing",
  };
  const MOST = 1_000;
  const FOLLOWING = { kind: "following" };
  const seconds = (count: number): readonly number[] =>
    Array.from({ length: count }, (_, at) => at);

  it.each([
    { page: "that makes records as well", calls: everything, extra: { form, followed } },
    { page: "that makes none", calls: { list: everything.list }, extra: { followed } },
  ])("is the newest thousand, and says that there are more, on one $page", ({ calls, extra }) => {
    const source = written(calls, extra);
    const news = newsIn(source);
    const after = (count: number, from = news.NO_NEWS): News =>
      seconds(count).reduce((held, at) => news.withTold(held, "", `k${count}-${at}`), from);
    const few = after(3);
    const many = after(MOST + 5);

    expect(few.told).toHaveLength(3);
    expect(news.newsOf(few.told.length, false, FOLLOWING)).toBe("3 new");
    expect(many.told).toHaveLength(MOST);
    expect(many.told[0]?.key).toBe(`k${MOST + 5}-5`);
    expect(news.newsOf(MOST, true, FOLLOWING)).toBe("1000+ new");
    expect(flat(source)).toContain(
      "said: newsOf(fresh.length, news.told.length >= MOST_TOLD, following),",
    );

    // One that is told while the list is being asked for is still news after
    // the answer, also where there was no more room: an older one made it.
    const told = news.withTold(news.whileAsked(many), "", "late");

    expect(told.told).toHaveLength(MOST);
    expect(news.onceAnswered(told, true).told).toEqual([{ key: "late", asked: false }]);
  });

  it("is that of new and changed ones together, where it is told of both", () => {
    const source = written(everything, {
      form,
      followed: { ...followed, change: "updatedAt" },
    });
    const news = newsIn(source);
    const visit = (at: number) => ({ id: `v${at}`, updatedAt: new Date(at * 1_000).toISOString() });
    const many = seconds(MOST + 5).reduce(
      (held, at) => news.withTold(held, "", visit(at), at % 2 === 1),
      news.NO_NEWS,
    );

    expect(many.told).toHaveLength(MOST);
    expect(news.countsOf?.(many, "", [])).toEqual({ fresh: 500, changed: 500, more: true });
    expect(news.newsOf(news.countsOf?.(many, "", []), FOLLOWING)).toBe("500+ new, 500+ changed");
    // One told again takes the place it had, and pushes nobody out.
    expect(news.withTold(many, "", visit(MOST + 4), true).told[0]).toEqual(many.told[0]);
    expect(
      news.newsOf(
        news.countsOf?.(news.withTold(news.NO_NEWS, "", visit(1), false), "", []),
        FOLLOWING,
      ),
    ).toBe("1 new");
  });
});

describe("a list page that puts its list in order", () => {
  const sorting = flat(written(everything, { form, sort }));
  const both = flat(written(everything, { form, filter, sort }));

  it("says that it holds an order, for the markup that hands the table one", () => {
    expect(emitListPageState(input(everything, { form, sort })).binding.sorts).toBe(true);
    expect(emitListPageState(input()).binding.sorts).toBe(false);
  });

  it("types the order by the client's own sort, from wherever that is declared", () => {
    expect(sorting).toContain('import type { VisitSort } from "./repository";');
    expect(sorting).toContain(
      "type Asked = Readonly<{ offset: number; sorted: VisitSort | undefined }>;",
    );
    expect(sorting).toContain('const sortBy = (by: VisitSort["by"]): void =>');

    // One statement for a module, whatever is taken from it: the filter's
    // module where that is where it is, and the client's own where it is there.
    expect(both).toContain('import type { VisitFilter, VisitSort } from "./repository";');
    expect(written(everything, { form, sort: { ...sort, from: "./client" } })).toContain(
      'import type { VisitClient, VisitWire, VisitSort } from "./client";',
    );
  });

  it("starts in the list's own order, and sends no sort until there is one", () => {
    expect(sorting).toContain("asked: { offset: 0, sorted: undefined },");
    // Left out, and not sent as `undefined`: the client takes a sort or no `sort`.
    expect(sorting).toContain(
      "client.list({ limit: pageSize, offset: asked.offset, ...(asked.sorted === undefined ? {} : { sort: asked.sorted }) })",
    );
    expect(both).toContain(
      "client.list({ limit: pageSize, offset: asked.offset, filter: filterOf(asked.narrowed), ...(asked.sorted === undefined ? {} : { sort: asked.sorted }) })",
    );
  });

  it("goes round three on one heading: from the smallest, from the largest, and the list's own order", () => {
    const sortedAfter = sortedAfterIn(written(everything, { form, sort }));

    expect(sortedAfter(undefined, "ward")).toEqual({ by: "ward" });
    expect(sortedAfter({ by: "ward" }, "ward")).toEqual({ by: "ward", descending: true });
    // Nothing is asked for, which is what the list's own order is: no `sort`.
    expect(sortedAfter({ by: "ward", descending: true }, "ward")).toBeUndefined();
    // Said outright, from the smallest is still from the smallest.
    expect(sortedAfter({ by: "ward", descending: false }, "ward")).toEqual({
      by: "ward",
      descending: true,
    });
  });

  it("starts from the smallest on another heading, whichever way the list was in order", () => {
    const sortedAfter = sortedAfterIn(written(everything, { form, sort }));

    expect(sortedAfter({ by: "ward" }, "urgent")).toEqual({ by: "urgent" });
    expect(sortedAfter({ by: "ward", descending: true }, "urgent")).toEqual({ by: "urgent" });
  });

  it("writes no field's name, so there is none it could write wrongly", () => {
    const source = written(everything, { form, sort });
    const sortedAfter = sortedAfterIn(source);

    // A heading hands over its own name, and a name is whatever the schema
    // called the field: nothing here reads it as anything but a value.
    expect(sortedAfter(undefined, "bed-number")).toEqual({ by: "bed-number" });
    expect(sortedAfter({ by: 'said "so"' }, 'said "so"')).toEqual({
      by: 'said "so"',
      descending: true,
    });
    expect(sortedAfter({ by: "na\u00efve", descending: true }, "na\u00efve")).toBeUndefined();
    expect(source).not.toMatch(/sorted\.by\s*[!=]==\s*"/);
  });

  it("goes back to the list's start when the order changes, as when it is narrowed", () => {
    expect(sorting).toContain(
      "asked: { ...shown(held), offset: 0, sorted: sortedAfter(shown(held).sorted, by) }, loading: true, problem: undefined,",
    );
  });

  it("stays in that order from page to page, after a save, and after a removal", () => {
    expect(sorting).toContain("asked: { ...shown(held), offset },");
    // The same question, asked again: what it was in order of is part of it.
    expect(sorting.split("asked: { ...held.asked },")).toHaveLength(4);
    // And on the step back from a page that was emptied.
    expect(sorting).toContain(
      "asked: { ...held.asked, offset: lastOffset(reply.page.total, pageSize) },",
    );
  });

  it("stays in that order when the list is narrowed, and when it is shown whole again", () => {
    expect(both).toContain("asked: { ...shown(held), offset: 0, narrowed },");
    expect(both).toContain("asked: { ...shown(held), offset: 0, narrowed: UNNARROWED },");
    // Neither makes its question from nothing, which would drop the order.
    // The one that is made from nothing is the one the page starts with.
    expect(both.split("asked: { offset: 0, narrowed")).toHaveLength(2);
    expect(both).toContain("asked: { offset: 0, narrowed: UNNARROWED, sorted: undefined },");
  });

  it("stays narrowed when the order changes", () => {
    // The order is put into the question the page is showing, with the rest of it.
    expect(both).toContain("asked: { ...shown(held), offset: 0, sorted:");
  });

  it("hands out what the list was asked for in order of, and the one thing a heading calls", () => {
    // As the page shows the list, which after a load that failed is as the
    // rows in view are and not as the list was last asked for.
    expect(sorting).toContain("sort: shown(view).sorted, sortBy,");
  });

  it("keeps the order nowhere but the page's own state, which is where the narrowing is kept", () => {
    const source = written(everything, { form, filter, sort });

    // Neither the address nor anything a browser stores: a page that kept
    // one of the two there and not the other would come back half as it was.
    expect(source).not.toMatch(/location|history|URLSearchParams|localStorage|sessionStorage/);
  });

  it("has nothing about an order where the list is not put in one", () => {
    const sources = [written(), written(everything, { form, filter, details: true })];

    expect(sources.map((source) => /sort/i.test(source))).toEqual([false, false]);
  });

  it("leaves a list that is only narrowed asking as it always did", () => {
    const narrowing = flat(written(everything, { form, filter }));

    expect(narrowing).toContain("asked: { offset: 0, narrowed },");
    expect(narrowing).toContain("asked: { offset: 0, narrowed: UNNARROWED },");
  });
});

describe("a list page that holds one record up to be read", () => {
  const viewing = flat(written(everything, { form, details: true }));

  it("says that it can, for the markup that draws the dialog", () => {
    expect(emitListPageState(input(everything, { form, details: true })).binding.details).toBe(
      true,
    );
  });

  it("opens the row it is handed, and fetches nothing for it", () => {
    expect(viewing).toContain(
      "const show = (record: VisitWire): void => change({ viewing: { open: true, record } });",
    );
    expect(viewing).toContain("view: show,");
    expect(viewing).not.toContain("client.read");
  });

  it("puts the record away when the form is opened from it", () => {
    expect(viewing).toContain(
      "editing: { open: true, record, opening: held.editing.opening + 1 }, viewing: { ...held.viewing, open: false }, }));",
    );
  });

  it("offers the form from the record only to someone who may edit, and only while one is in view", () => {
    expect(viewing).toContain(
      "editViewed: may.edit === false || viewed === undefined ? undefined : (): void => edit(viewed),",
    );
  });

  it("offers no way to the form where the resource cannot be changed", () => {
    const source = written(
      { list: everything.list, create: everything.create },
      { form, details: true },
    );

    expect(source).toContain("view: show,");
    expect(source).not.toContain("editViewed");
    expect(source).not.toContain("viewed");
  });

  it("has nothing about it where no component for one record was written", () => {
    expect(written()).not.toContain("viewing");
    expect(written()).toContain(
      "editing: { open: true, record, opening: held.editing.opening + 1 },\n    }));",
    );
  });
});

describe("what a list page has a sentence for", () => {
  it("is every reply its calls can end in, once each, and no other", () => {
    expect(written()).toContain(
      'type Refused = "not_found" | "too_large" | "unreachable" | "unexpected";',
    );
  });

  it("leaves a save that was not valid to the form, which shows it field by field", () => {
    const source = written();

    expect(source).not.toContain("invalid:");
    expect(source).not.toContain('| "invalid"');
  });

  it("has one for a list that was told its question was not valid, which no form shows", () => {
    const source = written({ ...everything, list: call("list", "ok", ["invalid"]) });

    expect(source).toContain('type Refused = "invalid" | "not_found"');
    expect(source).toContain('invalid: "The server did not take what this page asked it for.",');
  });

  it("has them for routes that ask who is calling, and only for those", () => {
    const guarded = written({
      list: call("list", "ok", ["unauthenticated"]),
      create: call("create", "created", ["unauthenticated", "forbidden", "invalid"]),
    });

    expect(guarded).toContain('type Refused = "unauthenticated" | "forbidden" | "unreachable"');
    expect(guarded).toContain("You are not signed in, or your sign-in has run out.");
    expect(guarded).toContain("You are not permitted to do that.");
    expect(written()).not.toContain("signed in");
    expect(written()).not.toContain("permitted");
  });

  it("does not say what anyone signs in with", () => {
    const guarded = written({ list: call("list", "ok", ["unauthenticated", "forbidden"]) });

    // The same page is written for a project that reads a certificate and for
    // one that takes a token, and neither is every project.
    expect(guarded).not.toMatch(/password|token|certificate|card/i);
  });

  it("names the record in the ones that are about a record", () => {
    const source = written(
      { ...everything, create: call("create", "created", ["invalid", "conflict"]) },
      { form, noun: "purchase order" },
    );

    expect(source).toContain("That purchase order is not there any more.");
    expect(source).toContain("That purchase order is already there: another one has its key.");
  });

  it("still says something for a kind of reply nobody wrote a sentence for", () => {
    const source = written({ list: call("list", "ok", ["rate_limited"]) });

    expect(source).toContain('"unreachable" | "unexpected" | "rate_limited"');
    expect(source).toContain('rate_limited: "The request ended with \\"rate_limited\\".",');
  });
});

describe("a list page for a resource that cannot do everything", () => {
  it("creates and does not edit where there is no update", () => {
    const state = emitListPageState(input({ list: everything.list, create: everything.create }));
    const source = flat(state.file.content);

    expect(state.binding.can).toEqual({
      create: true,
      edit: false,
      remove: false,
      export: false,
      import: false,
    });
    expect(source).toContain("const reply = await client.create(data);");
    expect(source).toContain('if (reply.kind === "created") {');
    expect(source).not.toContain("visitValuesFrom");
    expect(source).not.toContain("client.update");
    expect(source).not.toContain("confirmRemove");
    expect(source).toContain("Readonly<{ create?: boolean; }>");
  });

  it("edits and does not create where there is no create, and tells the compiler a record is there", () => {
    const state = emitListPageState(input({ list: everything.list, update: everything.update }));
    const source = flat(state.file.content);

    expect(state.binding.can).toEqual({
      create: false,
      edit: true,
      remove: false,
      export: false,
      import: false,
    });
    expect(source).toContain("if (record === undefined) return undefined;");
    expect(source).toContain("const reply = await client.update(record.id, data);");
    expect(source).not.toContain("client.create");
    expect(source).not.toContain("form.reset();");
  });

  it("neither creates nor edits with no form to do it in, whatever the client can do", () => {
    const state = emitListPageState(input(everything, {}));
    const source = state.file.content;

    expect(state.binding.can).toEqual({
      create: false,
      edit: false,
      remove: true,
      export: false,
      import: false,
    });
    expect(source).not.toContain("VisitForm");
    expect(source).not.toContain("editing");
    expect(source).not.toContain("const save");
    // Nothing it does can be told it sent too much, having sent nothing.
    expect(source).toContain('type Refused = "not_found" | "unreachable" | "unexpected";');
    expect(flat(source)).toContain("Readonly<{ remove?: boolean; }>");
  });

  it("is told nothing about who may where there is no button to withhold", () => {
    const state = emitListPageState(input({ list: everything.list }, {}));
    const source = state.file.content;

    expect(state.binding).toEqual({
      module: "useVisitListPage",
      hook: "useVisitListPage",
      can: { create: false, edit: false, remove: false, export: false, import: false },
      filters: [],
      ranges: [],
      sorts: false,
      details: false,
    });
    expect(source).not.toContain("may");
    expect(source).toContain("({ client, pageSize }: VisitListPageOptions)");
  });

  it("reaches a key that is not a name the long way", () => {
    const source = flat(written(everything, { form, key: "visit-id" }));

    expect(source).toContain('client.update(record["visit-id"], data)');
    expect(source).toContain('client.remove(record["visit-id"])');
  });

  it("is a file the compiler can read, in every one of those shapes", () => {
    const shapes: readonly string[] = [
      written(),
      written({ list: everything.list, create: everything.create }),
      written({ list: everything.list, update: everything.update }),
      written(everything, {}),
      written({ list: everything.list }, {}),
      written({ list: call("list", "ok", ["unauthenticated", "forbidden", "invalid"]) }, {}),
      written(everything, { form, filter, details: true }),
      written(everything, { form, filter: worded }),
      written({ list: everything.list }, { filter, details: true }),
      written({ list: everything.list, create: everything.create }, { form, details: true }),
      written(everything, { form, sort }),
      written(everything, { form, filter, sort, details: true }),
      written({ list: everything.list }, { sort }),
      written({ list: everything.list }, { filter: worded, sort }),
      written(everything, { form, filter: { ...filter, ranges }, sort, details: true }),
      written({ list: everything.list }, { filter: { ...filter, fields: [], ranges } }),
      written({ list: everything.list }, { filter: { ...worded, ranges: only("integer") } }),
      written({ list: everything.list }, { filter: { ...worded, ranges: only("date") }, sort }),
    ];

    expect(shapes.map(syntaxErrors)).toEqual(shapes.map(() => []));
  });
});

describe("a save that would undo somebody else's", () => {
  // What the client of formation's own routes can do: a record is answered
  // with its version, and a write that names one can be told the record is no
  // longer that one.
  const kept = {
    ...everything,
    read: call("read", "found", ["not_found"]),
    update: call("update", "replaced", [
      "invalid",
      "too_large",
      "not_found",
      "conflict",
      "changed",
    ]),
    delete: call("remove", "removed", ["not_found", "conflict", "changed"]),
  } satisfies ListPageStateInput["client"]["calls"];
  // A call the client has not is a key left out, which is all a page's calls
  // can say of one: `undefined` under the key is not among them.
  const { create: _create, ...uncreating } = kept;
  const { read: _read, ...unreading } = kept;

  it("asks for the record's own answer as an edit opens, and sends its version with the save", () => {
    const source = written(kept);

    expect(source).toContain("const opened = view.editing.open ? view.editing.record : undefined;");
    expect(source).toContain("void client.read(opened.id).then((reply) => {");
    expect(source).toContain('if (question.signal.aborted || reply.kind !== "found") return;');
    expect(source).toContain("answered: { record: reply.record, version: reply.version },");
    expect(source).toContain("version: answered.version,");
    // Once for each record the dialog opens on.
    expect(source).toContain("}, [client, opened]);");
    expect(source).toContain("const { record, opening, version, behind } = view.editing;");
    expect(source).toContain(": await client.update(record.id, data, version);");
    // A create writes over nothing.
    expect(source).toContain("? await client.create(data)");
  });

  it("starts each edit with no version, so that one record's is never sent for another", () => {
    const source = written(kept);

    const afresh = "version: undefined, behind: false, answered: undefined, sent: false";
    const again = "opening: held.editing.opening + 1";

    expect(source).toContain(
      "editing: Readonly<{ open: boolean; record: VisitWire | undefined; opening: number; version: string | undefined; behind: boolean; answered: Readonly<{ record: VisitWire; version: string | undefined }> | undefined; sent: boolean }>;",
    );
    expect(source).toContain(`editing: { open: false, record: undefined, opening: 0, ${afresh} },`);
    expect(source).toContain(`editing: { open: true, record: undefined, ${again}, ${afresh} },`);
    expect(source).toContain(`editing: { open: true, record, ${again}, ${afresh} },`);
  });

  it("puts the form on what is there now, where the row it opened on was behind and nothing was typed", () => {
    const source = written(kept);

    expect(source).toContain(
      "const behind = JSON.stringify(answered.record) !== JSON.stringify(opened);",
    );
    expect(source).toContain("const theirs = form.edited || sent;");
    expect(source).toContain(
      "if (behind && !theirs) form.reset(visitValuesFrom(answered.record));",
    );
    // Acted on once, with the form as it is when the answer comes.
    expect(source).toContain("}, [answered]);");
  });

  it("keeps what was typed over a row that was behind, and does not send it", () => {
    const source = written(kept);

    expect(source).toContain("behind: behind && theirs,");
    expect(source).toContain(
      [
        "    if (record !== undefined && behind) {",
        '      return [{ path: "", message: SAID.changed }];',
        "    }",
      ].join("\n"),
    );
    // Before anything is sent.
    expect(source.indexOf("SAID.changed")).toBeLessThan(source.indexOf("await client.update("));
  });

  // Save pressed on a row that was behind, with nothing typed. Put on the
  // newer record then, the form had left what was sent: a refusal was dropped
  // as late, or wiped where it had come first, and the dialog said nothing.
  it("counts a save made from the form as typing in it, whichever answer comes first", () => {
    const source = written(kept);
    const noted = "setView((held) => ({ ...held, editing: { ...held.editing, sent: true } }));";

    expect(source).toContain("const { answered, sent } = view.editing;");
    expect(source).toContain("const theirs = form.edited || sent;");
    expect(source).toContain(noted);
    // After the save that is not sent at all, and before the one that is. It
    // is never taken back: the two answers come to the same in either order.
    expect(source.indexOf("SAID.changed")).toBeLessThan(source.indexOf(noted));
    expect(source.indexOf(noted)).toBeLessThan(source.indexOf("await client.update("));
    // Only where the dialog starts and where each of the two ways opens it.
    expect(source.split("sent: false")).toHaveLength(4);
    // And with no create beside the update.
    expect(written(uncreating)).toContain(noted);
  });

  it("says so in the form where the record is no longer the one that was opened", () => {
    const source = written(kept);

    expect(source).toContain(
      'changed: "Someone else has changed that visit since this was opened, so nothing was saved. Close this and open it again to see it as it is now.",',
    );
    expect(source).toContain('[{ path: "", message: SAID[reply.kind] }];');
  });

  it("writes over whatever is there, as every edit once did, with no version to learn", () => {
    // No way to ask for one record, and then an update that is held to nothing.
    const unread = written(unreading);
    const unheld = written({ ...everything, read: call("read", "found", ["not_found"]) });

    expect([unread, unheld].map((source) => /\bversion\b/.test(source))).toEqual([false, false]);
    expect([unread, unheld].map((source) => source.includes("const opened"))).toEqual([
      false,
      false,
    ]);
    expect(unheld).toBe(written(everything));
  });

  it("has one sentence for a record written to meanwhile and another for a key that is taken", () => {
    const meanwhile =
      "That visit was changed while this was on its way, so nothing was done. Try again.";
    const taken = "That visit is already there: another one has its key.";
    const minted = written(kept);
    const chosen = written({
      ...kept,
      create: call("create", "created", ["invalid", "too_large", "conflict"]),
    });

    // Where the server mints the key, nothing here can find one taken.
    expect(minted).toContain(`conflict: "${meanwhile}",`);
    expect(minted).not.toContain("CONTENDED");
    expect(minted).not.toContain(taken);
    // Where the client does, a create can, and the page says which it was.
    expect(chosen).toContain(`conflict: "${taken}",`);
    expect(chosen).toContain(`const CONTENDED = "${meanwhile}";`);
    expect(chosen).toContain(
      'message: record !== undefined && reply.kind === "conflict" ? CONTENDED : SAID[reply.kind] }];',
    );
    expect(chosen).toContain(
      'problem: reply.kind === "removed" ? undefined : reply.kind === "conflict" ? CONTENDED : SAID[reply.kind],',
    );
  });
});

describe("a page whose records point at others", () => {
  const related: NonNullable<ListPageStateInput["related"]> = {
    limit: 200,
    fields: [
      {
        field: "wardId",
        key: "string",
        to: { noun: "ward", key: "id", label: "name" },
        picked: true,
        own: false,
      },
      // Filled by the server: shown, and not in the form to pick.
      {
        field: "seen-by",
        key: "number",
        to: { noun: "nurse", key: "badge" },
        picked: false,
        own: false,
      },
    ],
  };
  const emitted = emitListPageState(input(everything, { form, related }));
  const source = emitted.file.content;

  it("parses, and with a version kept", () => {
    expect(syntaxErrors(source)).toEqual([]);
    expect(
      syntaxErrors(
        emitListPageState(
          input(
            {
              ...everything,
              read: call("read", "found", ["not_found"]),
              update: call("update", "replaced", ["invalid", "not_found", "changed"]),
            },
            { form, related },
          ),
        ).file.content,
      ),
    ).toEqual([]);
  });

  it("takes the other resources, each optional, and says so to the page", () => {
    expect(source).toContain("related?: VisitListPageRelated | undefined;");
    expect(source).toContain('import type { MouseEvent } from "react";');
    expect(source).toContain(
      "export const useVisitListPage = ({ client, pageSize, may, related = {} }: VisitListPageOptions) => {",
    );
    expect(emitted.binding.related).toEqual({ type: "VisitListPageRelated", choices: true });
  });

  it("asks each for as many of its records as a list gives at once, and for each key in view that was not among them", () => {
    expect(source).toContain("const ALL_AT_ONCE = 200;");
    expect(source).toContain(
      "void client.list({ limit: ALL_AT_ONCE, offset: 0, ...ordered(by) }).then(({ page }) => {",
    );
    expect(source).toContain("void read(key).then(({ record }) => {");
    expect(source).toContain(
      'row["seen-by"] === undefined || row["seen-by"] === null ? [] : [row["seen-by"]],',
    );
    expect(source).toContain('const wanted = missing.map(([text]) => text).join("\\n");');
  });

  it("offers every record to pick only where the first page held them all", () => {
    expect(source).toContain("page !== undefined && page.total <= items.length");
    expect(source).toContain("choices: {\n      wardId: pointed.wardId.choices,\n    },");
    // Not a field the form does not have.
    expect(source).not.toContain('pointed["seen-by"].choices');
  });

  it("shows each record by what it is called, and its key until then", () => {
    expect(source).toContain(
      '(item) => String(item.name ?? "").trim() === "" ? String(item.id) : String(item.name),',
    );
    expect(source).toContain("(item) => String(item.badge),");
    expect(source).toContain("label: known.labels.get(String(key)) ?? String(key),");
    expect(source).toContain('"seen-by": pointed["seen-by"].shown,');
  });

  it("asks as somebody types where there are more records and the label can be asked about", () => {
    const searched = emitListPageState(
      input(everything, {
        form,
        related: {
          ...related,
          fields: related.fields.map((one) =>
            one.field === "wardId" ? { ...one, to: { ...one.to, contains: "name.contains" } } : one,
          ),
        },
      }),
    ).file.content;

    expect(syntaxErrors(searched)).toEqual([]);
    expect(searched).toContain('import { useEffect, useMemo, useState } from "react";');
    // The other resource's list is typed to take the filter that asks.
    expect(searched).toContain(
      'wardId?: Related<string, Readonly<{ id: string; name?: string | number | null | undefined }>, Readonly<{ "name.contains"?: string }>> | undefined;',
    );
    // Asked by its label, twenty at a time, and the first twenty with no
    // filter at all where nothing is typed.
    expect(searched).toContain('(typed) => ({ "name.contains": typed }),');
    expect(searched).toContain("const PICK_PAGE = 20;");
    expect(searched).toContain(
      [
        '                typed === ""',
        "                  ? { limit: PICK_PAGE, offset: 0, ...ordered(by) }",
        "                  : { limit: PICK_PAGE, offset: 0, filter: search(typed), ...ordered(by) },",
      ].join("\n"),
    );
    // Every record where they all came at once, a question where there are
    // more, and the key typed where neither.
    expect(searched).toContain(
      [
        "    known.choices !== undefined",
        '      ? { kind: "known", choices: known.choices }',
        '      : known.listed === "listed" && ask !== undefined',
        '        ? { kind: "asked", ask, labelOf: (text: string) => known.labels.get(text) }',
        "        : undefined;",
      ].join("\n"),
    );
    // A field the form does not pick is never asked about as somebody types.
    expect(searched).toContain("(item) => String(item.badge),\n      undefined,");
  });

  it("asks for the records in the order of what they are called, where their list has it", () => {
    const sorted = (to: Readonly<{ contains?: string; sort?: string }>): string =>
      emitListPageState(
        input(everything, {
          form,
          related: {
            ...related,
            fields: related.fields.map((one) =>
              one.field === "wardId" ? { ...one, to: { ...one.to, ...to } } : one,
            ),
          },
        }),
      ).file.content;
    const both = sorted({ contains: "name.contains", sort: "name" });
    const ordered = sorted({ sort: "name" });

    expect(syntaxErrors(both)).toEqual([]);
    expect(syntaxErrors(ordered)).toEqual([]);
    // The first records there are and the ones a pick asks for alike: a list
    // in the order of its keys is no list to look down for a name.
    expect(both).toContain('(typed) => ({ "name.contains": typed }),\n      "name",\n    ),');
    expect(both).toContain(
      'wardId?: Related<string, Readonly<{ id: string; name?: string | number | null | undefined }>, Readonly<{ "name.contains"?: string }>, "name"> | undefined;',
    );
    // In order where it cannot be searched: the filter is said to be none,
    // since the order comes after it.
    expect(ordered).toContain('      undefined,\n      "name",\n    ),');
    expect(ordered).toContain(
      'wardId?: Related<string, Readonly<{ id: string; name?: string | number | null | undefined }>, never, "name"> | undefined;',
    );
    // And the list's own order where it has no other.
    expect(source).toContain(
      "const ordered = <By extends string>(\n  by: By | undefined,\n): Readonly<{ sort?: Readonly<{ by: By }> }> => (by === undefined ? {} : { sort: { by } });",
    );
    expect(source).not.toContain('"name",\n    ),');
  });

  it("types the key past the first page where the label cannot be asked about", () => {
    // No `contains`: a label that is a number or a choice, or no label at all.
    expect(source).not.toContain(".contains");
    expect(source).toContain(
      '(item) => String(item.name ?? "").trim() === "" ? String(item.id) : String(item.name),\n      undefined,',
    );
    expect(source).toContain(
      "wardId?: Related<string, Readonly<{ id: string; name?: string | number | null | undefined }>> | undefined;",
    );
  });

  it("offers nothing to pick where no field is in the form", () => {
    const shownOnly = emitListPageState(
      input(everything, {
        form,
        related: { ...related, fields: related.fields.map((one) => ({ ...one, picked: false })) },
      }),
    );

    expect(shownOnly.file.content).not.toContain("choices: {");
    expect(shownOnly.binding.related).toEqual({ type: "VisitListPageRelated", choices: false });
  });

  it("asks again for its own records after each write, where a field points at one of them", () => {
    // A visit that follows another visit: the one just made on this page has
    // to be there to pick for the next, without the page being opened again.
    const own = emitListPageState(
      input(everything, {
        form,
        related: {
          limit: 200,
          fields: [
            {
              field: "follows",
              key: "string",
              to: { noun: "visit", key: "id" },
              picked: true,
              own: true,
            },
            ...related.fields,
          ],
        },
      }),
    ).file.content;

    expect(syntaxErrors(own)).toEqual([]);
    expect(own).toContain("  written: number;\n");
    expect(own).toContain("  written: 0,\n");
    // After the search, which a label that is the key cannot be asked by.
    expect(own).toContain(
      "(item) => String(item.id),\n      undefined,\n      undefined,\n      view.written,\n    ),",
    );
    expect(own).toContain("  }, [client, by, written]);");
    // A save and a removal, each counted where it is answered.
    expect(own.match(/written: held\.written \+ 1,/g)).toHaveLength(2);
    // Only the field that points at the page's own: a ward is not asked
    // about again because a visit was written.
    expect(own.match(/view\.written,/g)).toHaveLength(1);

    // And no count kept by a page none of whose fields does.
    expect(source).not.toContain("written: number;");
    expect(source).not.toContain("view.written");
  });

  it("is the hook as it was for records that point at nothing", () => {
    expect(
      emitListPageState(input(everything, { form, related: { limit: 200, fields: [] } })),
    ).toEqual(emitListPageState(input(everything, { form })));
    expect(written()).not.toMatch(/related|useRelated|MouseEvent/);
  });
});

describe("a list page's export", () => {
  const exported = {
    call: call("listCsv", "ok"),
    filename: "visits.csv",
    plural: "visits",
  };

  it("is there where the client can ask for the list as a file, and says so to the markup", () => {
    const state = emitListPageState(input(everything, { form, exported }));
    const source = flat(state.file.content);

    expect(state.binding.can.export).toBe(true);
    expect(source).toContain("exportList,");
    expect(source).toContain('const FILENAME = "visits.csv";');
    expect(source).toContain('if (reply.kind !== "ok") { change({ problem: SAID[reply.kind] });');
    // The file goes to the browser from the handler, never from a render.
    expect(source).toContain("const saveFile = (text: string, name: string): void => {");
    expect(source).toContain("saveFile(reply.csv, FILENAME);");
    expect(source).toContain("setTimeout(() => URL.revokeObjectURL(address), 10_000);");
    // With the numbers, where the file holds fewer records than the list has.
    expect(source).toContain(
      "`The file holds the first ${reply.rows} of the ${reply.total} visits. Narrow the list to have the rest.`",
    );
    expect(syntaxErrors(state.file.content)).toEqual([]);
  });

  it("asks for the list as it is narrowed and in the order it is in, with no limit", () => {
    const narrowed = flat(written(everything, { form, exported, filter, sort }));
    const plain = flat(written(everything, { form, exported }));

    expect(narrowed).toContain(
      "client.listCsv({ filter: filterOf(now.narrowed), ...(now.sorted === undefined ? {} : { sort: now.sorted }) }).then(",
    );
    expect(plain).toContain("client.listCsv().then(");
    // From the start of the list, and as much of it as the routes give.
    expect(narrowed.split("client.listCsv(")[1]?.split(".then(")[0]).not.toMatch(/limit|offset/);
  });

  it("is not there where the client cannot", () => {
    const state = emitListPageState(input());

    expect(state.binding.can.export).toBe(false);
    expect(state.file.content).not.toContain("exportList");
    expect(state.file.content).not.toContain("saveFile");
  });
});

describe("a list page's import", () => {
  const imported = {
    call: call("createFromCsv", "ok", ["unauthenticated", "invalid", "malformed", "too_large"]),
    plural: "visits",
    limit: 5 * 1024 * 1024,
  };

  it("is there where the client can send a file and the page creates, and says so to the markup", () => {
    const state = emitListPageState(input(everything, { form, imported }));
    const source = flat(state.file.content);

    expect(state.binding.can.import).toBe(true);
    expect(source).toContain('import { useEffect, useRef, useState } from "react";');
    expect(source).toContain('import type { ChangeEvent } from "react";');
    expect(source).toContain("const MOST_BYTES = 5242880;");
    // Withheld from whoever may not create: a file of records is records created.
    expect(source).toContain("importFile: may.create === false ? undefined : importFile,");
    [
      "picker,",
      "picked,",
      "importing: view.importing,",
      "imported: view.imported,",
      "dismissImport,",
    ].forEach((handed) => expect(source).toContain(handed));
    expect(syntaxErrors(state.file.content)).toEqual([]);
  });

  it("sends the file as it was picked, once, and empties the picker so the same file can be sent again", () => {
    const source = flat(written(everything, { form, imported }));

    expect(source).toContain('event.currentTarget.value = "";');
    expect(source).toContain("if (file === undefined || view.importing) return;");
    // The file itself, and not its text: a byte that is not UTF-8 reaches the
    // routes, which refuse it at its row.
    expect(source).toContain("void client.createFromCsv(file).then(");
    expect(source).not.toMatch(/file\.text\(|arrayBuffer\(/);
    expect(source).toContain("change({ importing: true, imported: undefined });");
  });

  it("sends nothing larger than the routes read, and says so as they would", () => {
    const source = flat(written(everything, { form, imported }));

    expect(source).toContain(
      "if (file.size > MOST_BYTES) { change({ imported: TOO_LARGE }); return; }",
    );
    expect(source).toContain(
      '"Nothing was stored: the file is larger than 5 MiB, which is the most one import takes. Split it into smaller files and import each."',
    );
    expect(source).toContain('case "too_large": return TOO_LARGE;');
  });

  it("asks for the list again from its start, as it is narrowed and ordered, where records were stored", () => {
    const source = flat(written(everything, { form, imported, filter, sort }));

    expect(source).toContain(
      'imported: importedFrom(reply), ...(reply.kind === "ok" ? { asked: { ...shown(held), offset: 0 }, loading: true, problem: undefined, } : {}),',
    );
  });

  it("says each answer in words of its own, and any other refusal as the page says it elsewhere", () => {
    const source = flat(written(everything, { form, imported }));

    expect(source).toContain(
      'said: `Stored ${reply.created} ${reply.created === 1 ? "visit" : "visits"}.`',
    );
    expect(source).toContain("const ISSUES_SHOWN = 10;");
    expect(source).toContain("const shown = reply.issues.slice(0, ISSUES_SHOWN);");
    expect(source).toContain(
      '`Row ${issue.row}${issue.path === "" ? "" : `, ${issue.path}`}: ${issue.message}`',
    );
    expect(source).toContain(
      "`Nothing was stored: the file has ${problems}, and these are the first ${shown.length}. Row 1 is the one that names the columns.`",
    );
    expect(source).toContain(
      "`Nothing was stored: at row ${reply.row} the file stops being CSV, or stops being UTF-8. Row 1 is the one that names the columns.`",
    );
    expect(source).toContain(
      "default: return { stored: false, said: SAID[reply.kind], issues: [] };",
    );
    // Who is turned away is told as a list that was refused is told.
    expect(source).toContain(
      '  unauthenticated: "You are not signed in, or your sign-in has run out. Sign in and try again.",'.trim(),
    );
  });

  it("is not there where the page does not create, nor where the client cannot send a file", () => {
    const noCreate = emitListPageState(
      input({ list: everything.list, update: everything.update }, { form, imported }),
    );
    const noForm = emitListPageState(input(everything, { imported }));
    const noCall = emitListPageState(input(everything, { form }));

    [noCreate, noForm, noCall].forEach((state) => {
      expect(state.binding.can.import).toBe(false);
      expect(state.file.content).not.toMatch(/importFile|createFromCsv|useRef|MOST_BYTES/);
    });
    // And the page without one is the file it was.
    expect(noCall.file.content).toContain('import { useEffect, useState } from "react";');
  });
});

// ---- Read through the app's cache -----------------------------------------------

const data = {
  from: "./queries",
  list: "useVisitList",
  writes: "useVisitWrites",
  reads: "useVisitReads",
} as const;

/** A page of visits, as the routes answer with one. */
const pageOf = (
  ids: readonly string[],
  total: number,
): Readonly<{ kind: "ok"; page: Readonly<{ items: readonly unknown[]; total: number }> }> => ({
  kind: "ok",
  page: { items: ids.map((id) => ({ id })), total },
});

type Drawn = Readonly<{
  rows: readonly Readonly<{ id: string }>[];
  held: boolean;
  loading: boolean;
  problem: string | undefined;
  range: string;
  reload: () => void;
  next: (() => void) | undefined;
  remove: ((record: Readonly<{ id: string }>) => void) | undefined;
  confirmRemove: () => void;
}>;

/**
 * The hook of a page that reads through a cache, run: with a React that is
 * state and effects and nothing else, and with a cache in place of the
 * library's that does what the page's module is told one does. It holds one
 * answer for each question, is asked again when told to, and says while it is
 * being asked. What the routes then answer is given by the test.
 *
 * What is asked here is what the page comes to say as the cache changes under
 * it, which the hook's text cannot be read for.
 */
const drawn = (
  held: Readonly<Record<string, unknown>> = {},
): Readonly<{
  page: () => Drawn;
  /** The questions the routes are being asked, each as the client's list takes it. */
  asking: () => readonly string[];
  /** How many requests have been made of the routes in all. */
  requests: () => number;
  /** The routes answer everything they are being asked. */
  answer: (reply: unknown) => void;
  /** Another page's write: the routes are asked again for what this one shows. */
  written: () => void;
  /** The cache is told to drop every answer it holds, and asks nothing. */
  dropped: () => void;
  /** The page drawn again, as it is after something on it was pressed. */
  redrawn: () => void;
  /** What the page's writes were sent through, by the method's name. */
  removed: () => readonly unknown[];
  /** The page's removal is answered. */
  removal: (kind: string) => Promise<void>;
}> => {
  const source = emitListPageState(
    input({ list: everything.list, delete: everything.delete }, { data }),
  ).file.content;
  const script = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;

  // The cache: what is held for each question, and which are being asked.
  const replies = new Map<string, unknown>(Object.entries(held));
  const asking = new Set<string>();
  const counted = { requests: 0, dirty: false };
  const removed: unknown[] = [];
  const removals: ((reply: Readonly<{ kind: string }>) => void)[] = [];
  const ask = (question: string): void => {
    // One request answers everybody who asked while it was under way.
    if (asking.has(question)) return;

    asking.add(question);
    counted.requests += 1;
    counted.dirty = true;
  };

  // React: a cell for each `useState`, in the order they are called, and
  // each effect run after a render in which what it depends on changed.
  const cells: unknown[] = [];
  const depended: (readonly unknown[] | undefined)[] = [];
  const turn = { cell: 0, effect: 0, effects: [] as (() => void)[] };
  const react = {
    useState: (initial: unknown) => {
      const at = turn.cell;

      turn.cell += 1;
      if (cells.length <= at) cells.push(initial);

      return [
        cells[at],
        (next: unknown) => {
          cells[at] =
            typeof next === "function" ? (next as (held: unknown) => unknown)(cells[at]) : next;
          counted.dirty = true;
        },
      ];
    },
    useEffect: (effect: () => void, depends: readonly unknown[]) => {
      const at = turn.effect;
      const before = depended[at];

      turn.effect += 1;
      if (before === undefined || depends.some((value, index) => !Object.is(value, before[index])))
        turn.effects.push(effect);
      depended[at] = depends;
    },
  };
  const client = { list: () => undefined, remove: () => undefined };
  const exported: Record<string, unknown> = {};

  new Function("require", "exports", script)((name: string) => {
    if (name === "react") return react;
    if (name === "./queries")
      return {
        useVisitList: (_client: unknown, question: unknown) => {
          const key = JSON.stringify(question);

          // As the library does when a hook comes to a question: whether it
          // has never been asked or an answer to it is held. A hook that
          // stays on a question is not why it is asked again, also where
          // the answer was dropped from under it.
          if (before.question !== key) ask(key);
          before.question = key;

          return { reply: replies.get(key), asking: asking.has(key), again: () => ask(key) };
        },
        useVisitWrites: () => ({
          ...client,
          remove: (id: unknown) => {
            removed.push(id);

            return new Promise((resolve) => removals.push(resolve));
          },
        }),
      };

    throw new Error(`Nothing stands in for "${name}".`);
  }, exported);

  const before: { question: string | undefined } = { question: undefined };
  const hook = exported["useVisitListPage"] as (options: unknown) => Drawn;
  const render = (): Drawn => {
    turn.cell = 0;
    turn.effect = 0;
    turn.effects = [];
    counted.dirty = false;

    const page = hook({ client, pageSize: 2, may: {} });

    turn.effects.forEach((effect) => effect());

    // Until nothing it did changed anything, as React draws again after a
    // render or an effect that set state.
    return counted.dirty ? render() : page;
  };
  const page = { now: render() };

  return {
    page: () => page.now,
    asking: () => [...asking],
    requests: () => counted.requests,
    answer: (reply) => {
      [...asking].forEach((question) => replies.set(question, reply));
      asking.clear();
      page.now = render();
    },
    written: () => {
      if (before.question !== undefined) ask(before.question);
      page.now = render();
    },
    dropped: () => {
      replies.clear();
      page.now = render();
    },
    redrawn: () => {
      page.now = render();
    },
    removed: () => removed,
    removal: async (kind) => {
      removals.splice(0).forEach((resolve) => resolve({ kind }));
      // The page hears of it in a `then`, which is a turn later.
      await Promise.resolve();
      await Promise.resolve();
      page.now = render();
    },
  };
};

const FIRST = JSON.stringify({ limit: 2, offset: 0 });
const SECOND = JSON.stringify({ limit: 2, offset: 2 });

describe("a list page that reads through the app's cache", () => {
  it("imports the hooks it is told of, and asks the client for no page of the list itself", () => {
    const source = flat(written(everything, { form, filter, sort, data }));

    expect(source).toContain('import { useVisitList, useVisitWrites } from "./queries";');
    expect(source).not.toContain("client.list({ limit: pageSize");
    // The question is the one a page that asks for itself puts, to the letter.
    const question =
      "{ limit: pageSize, offset: asked.offset, filter: filterOf(asked.narrowed), ...(asked.sorted === undefined ? {} : { sort: asked.sorted }) }";

    expect(flat(written(everything, { form, filter, sort }))).toContain(
      `void client.list(${question}).then(`,
    );
    expect(source).toContain(`const listed = useVisitList(client, ${question});`);
    expect(syntaxErrors(written(everything, { form, filter, sort, data }))).toEqual([]);
  });

  // A few of its lines, and not the file to the letter: that is held where a
  // resource is generated and compared with what `examples/golden` has
  // committed (`project-look.test.ts` and `project-web.test.ts` in the CLI).
  it("names no cache, and asks the client itself, where there is none", () => {
    const source = written(everything, { form, filter, sort });

    expect(source).not.toMatch(/queries|listed|\bwrites\b/);
    expect(source).toContain("  }, [client, pageSize, asked]);");
  });

  it("makes every write through the client that tells the cache, and every read through the cache", () => {
    const imported = {
      call: call("createFromCsv", "ok", ["invalid", "malformed", "too_large"]),
      plural: "visits",
      limit: 1024,
    };
    // A client whose update can say the record has changed, so that an edit
    // reads its record's version as it opens.
    const calls = {
      ...everything,
      read: call("read", "found", ["not_found"]),
      update: call("update", "replaced", ["invalid", "not_found", "conflict", "changed"]),
    };
    const extra = { form, imported };
    const source = written(calls, { ...extra, data });
    const without = written(calls, extra);
    const sent = (text: string, through: string): readonly string[] =>
      [...text.matchAll(new RegExp(`\\b${through}\\.(\\w+)\\(`, "g"))].map(
        ([, name]) => name ?? "",
      );

    expect(source).toContain("const writes = useVisitWrites(client);");
    // Every method that writes, and each as often as the page without a
    // cache calls it: none is left on the client, which tells nobody.
    expect([...sent(source, "writes")].sort()).toEqual(
      [...sent(without, "client")].filter((name) => name !== "list" && name !== "read").sort(),
    );
    expect(new Set(sent(source, "writes"))).toEqual(
      new Set(["create", "createFromCsv", "update", "remove"]),
    );
    // What an edit learns its version from is asked of the routes through
    // the cache, as the page without one asks its client: nothing is left
    // that the page asks the client itself.
    expect(source).toContain(
      'import { useVisitList, useVisitWrites, useVisitReads } from "./queries";',
    );
    expect(source).toContain("const reads = useVisitReads(client);");
    expect(sent(source, "reads")).toEqual(["read"]);
    expect(sent(without, "client").filter((name) => name === "read")).toEqual(["read"]);
    expect(sent(source, "client")).toEqual([]);
    // And asked again when the cache is another one, as when the client is.
    expect(source).toContain("  }, [reads, opened]);");
    expect(without).toContain("  }, [client, opened]);");
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("has no writing client where the page writes nothing", () => {
    const source = written(
      { list: everything.list },
      { data: { from: data.from, list: data.list, reads: data.reads } },
    );

    // Nor a reading one where no form opens on a record's version: an
    // import nothing uses is one a strict project refuses.
    expect(source).toContain('import { useVisitList } from "./queries";');
    expect(source).not.toMatch(/\bwrites\b|useVisitReads|\breads\./);
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("asks the routes when it is drawn, once, and shows what they answer", () => {
    const on = drawn();

    expect(on.asking()).toEqual([FIRST]);
    expect(on.requests()).toBe(1);
    expect(on.page()).toMatchObject({ rows: [], loading: true });

    on.answer(pageOf(["a", "b"], 3));

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: false,
      range: "1 to 2 of 3",
    });
    expect(on.requests()).toBe(1);
  });

  it("shows what the cache held while the routes are asked again, and goes on saying that it is loading", () => {
    const on = drawn({ [FIRST]: pageOf(["a", "b"], 2) });

    // Asked, though an answer was held: it is never taken for current.
    expect(on.asking()).toEqual([FIRST]);
    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], loading: true });

    on.answer(pageOf(["a"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }], loading: false, range: "1 to 1 of 1" });
  });

  const UNREACHABLE = "The server could not be reached. Check your connection and try again.";

  // A record or a form opened from a row copies it, and stays open with it
  // after the routes refuse the list. So the page says while its rows are
  // the cache's, and the table disables what acts on one until it stops.
  it("says that its rows are what the cache held, from being drawn with them until the routes answer or the cache drops them", () => {
    const answered = drawn({ [FIRST]: pageOf(["a", "b"], 2) });

    expect(answered.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], held: true });
    answered.answer(pageOf(["a"], 1));
    expect(answered.page()).toMatchObject({ rows: [{ id: "a" }], held: false });

    const refused = drawn({ [FIRST]: pageOf(["a", "b"], 2) });

    refused.answer({ kind: "unreachable" });
    expect(refused.page()).toMatchObject({ rows: [], held: false });

    const dropped = drawn({ [FIRST]: pageOf(["a", "b"], 2) });

    expect(dropped.page().held).toBe(true);
    dropped.dropped();
    expect(dropped.page()).toMatchObject({ rows: [], held: false });

    // With nothing held there are no rows to say it of.
    expect(drawn().page()).toMatchObject({ rows: [], held: false });
  });

  it("says so of another page of the list the cache held, and not of rows the routes answered while they are asked for again", () => {
    const on = drawn({ [SECOND]: pageOf(["c"], 3) });

    on.answer(pageOf(["a", "b"], 3));
    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], held: false });

    // Asked again by the page itself, and because another page wrote: the
    // rows are the routes' own answer to this page, and stay as they were.
    on.page().reload();
    on.redrawn();
    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: true,
      held: false,
    });
    on.answer(pageOf(["a", "b"], 3));
    on.written();
    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], held: false });
    on.answer(pageOf(["a", "b"], 3));
    expect(on.page().held).toBe(false);

    // The next page, which the cache held: not the routes' answer yet.
    on.page().next?.();
    on.redrawn();
    expect(on.page()).toMatchObject({ rows: [{ id: "c" }], held: true });
    on.answer(pageOf(["c"], 3));
    expect(on.page()).toMatchObject({ rows: [{ id: "c" }], held: false });
  });

  it("hands the table whether its rows are held only where there is a cache to have held them", () => {
    const cached = emitListPageState(input(everything, { form, filter, sort, data }));
    const plain = emitListPageState(input(everything, { form, filter, sort }));

    expect(flat(cached.file.content)).toContain("held: view.meanwhile !== undefined,");
    // Not drawn apart where what is held is the answer the rows are from.
    expect(flat(cached.file.content)).toContain(
      "page === undefined || page.items === held.rows ? held.meanwhile === undefined ? held : { ...held, meanwhile: undefined }",
    );
    expect(cached.binding.held).toBe(true);
    // A page that asks the client itself has no such word, in its hook or
    // in what its markup is told of it.
    expect(plain.file.content).not.toMatch(/\bheld: view\b/);
    expect("held" in plain.binding).toBe(false);
  });

  // What the cache held was given to whoever asked then. It is drawn while
  // the routes are asked, and a refusal is their answer to whoever asks now.
  it("draws nothing the cache held once the routes refuse what it was held for", () => {
    const on = drawn({ [FIRST]: pageOf(["a", "b"], 2) });

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], range: "1 to 2 of 2" });

    on.answer({ kind: "unreachable" });

    expect(on.page()).toMatchObject({ rows: [], range: "", loading: false, problem: UNREACHABLE });
    // And nothing of it is left to page through.
    expect(on.page().next).toBeUndefined();
  });

  it("keeps the rows the routes answered it with when it is refused later, as a page that asks the client itself does", () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 3));
    on.page().reload();
    on.redrawn();

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], loading: true });

    on.answer({ kind: "unreachable" });

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      range: "1 to 2 of 3",
      loading: false,
      problem: UNREACHABLE,
    });
  });

  it("goes back to the page the routes answered when the next one, which the cache held, is refused", () => {
    const on = drawn({ [SECOND]: pageOf(["c"], 3) });

    on.answer(pageOf(["a", "b"], 3));
    on.page().next?.();
    on.redrawn();

    // The second page as it was last answered, while the routes are asked.
    expect(on.asking()).toEqual([SECOND]);
    expect(on.page()).toMatchObject({ rows: [{ id: "c" }], range: "3 to 3 of 3", loading: true });

    on.answer({ kind: "unreachable" });

    // The first, which is what the routes last answered this page with: its
    // rows were never written over by what the cache held.
    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      range: "1 to 2 of 3",
      loading: false,
      problem: UNREACHABLE,
    });
    // And the next page is the one after those.
    on.page().next?.();
    on.redrawn();
    expect(on.asking()).toEqual([SECOND]);
  });

  it("keeps the rows the routes answered it with when the cache is told to drop what it holds, and asks nothing", () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 2));
    on.dropped();

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: false,
      problem: undefined,
    });
    expect(on.requests()).toBe(1);

    // Another page's write still reaches it: it is asked again and answered.
    on.written();
    on.answer(pageOf(["a"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }], loading: false });
  });

  it("does not say again a refusal it is asking about again", () => {
    const on = drawn({ [FIRST]: { kind: "unreachable" } });

    expect(on.page()).toMatchObject({ rows: [], loading: true, problem: undefined });

    on.answer({ kind: "unreachable" });

    expect(on.page()).toMatchObject({
      loading: false,
      problem: "The server could not be reached. Check your connection and try again.",
    });
  });

  it("keeps what a load failed with apart from what a press came to, and only where there is a cache", () => {
    const source = flat(written(everything, { form, filter, sort, data }));

    expect(source).toContain("failed: string | undefined;");
    expect(source).toContain(
      "{ ...held, loading: false, problem: undefined, failed: SAID[reply.kind], meanwhile: undefined, }",
    );
    expect(source).toContain("problem: view.problem ?? (view.loading ? undefined : view.failed),");

    const without = flat(written(everything, { form, filter, sort }));

    // Nor rows held apart from the ones the routes answered: there is no
    // cache to have held any.
    expect(without).not.toMatch(/\bfailed: |view\.failed|\bmeanwhile\b|\bdrawn\.rows/);
    expect(source).toContain("const drawn = view.meanwhile ?? view;");
    expect(source).toContain("rows: drawn.rows,");
    expect(without).toContain("{ ...held, loading: false, problem: SAID[reply.kind] }");
    expect(without).toContain("problem: view.problem,");
  });

  it("asks the routes again when it is told to load again, in the same words", () => {
    const on = drawn();

    on.answer({ kind: "unexpected" });
    expect(on.page().loading).toBe(false);

    on.page().reload();
    on.redrawn();

    expect(on.requests()).toBe(2);
    expect(on.page()).toMatchObject({ loading: true, problem: undefined });

    on.answer(pageOf(["a"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }], loading: false });
  });

  it("shows what another page's write changed, and does not say that it is loading meanwhile", () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 2));
    on.written();

    // Nobody here asked for anything: the rows stay as they are, unmarked.
    expect(on.page()).toMatchObject({ rows: [{ id: "a" }, { id: "b" }], loading: false });

    on.answer(pageOf(["a"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }], loading: false });
  });

  it("stops saying that a load failed once a later one succeeds, though nobody here asked for it", () => {
    const on = drawn();

    on.answer({ kind: "unreachable" });

    expect(on.page()).toMatchObject({ rows: [], loading: false, problem: UNREACHABLE });

    // Another page's write: the cache asks again, and nothing on this page
    // was pressed that could have cleared what it says.
    on.written();
    on.answer(pageOf(["a", "b"], 2));

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: false,
      problem: undefined,
    });
  });

  it("says that a load nobody here asked for failed, over the rows it had, and takes that back the same way", () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 2));
    on.written();
    on.answer({ kind: "unreachable" });

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: false,
      problem: UNREACHABLE,
    });

    on.written();
    on.answer(pageOf(["a"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "a" }], loading: false, problem: undefined });
  });

  it("goes on saying what a removal was refused with through a load nobody here asked for, and not once a load fails", async () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 2));
    on.page().remove?.({ id: "a" });
    on.redrawn();
    on.page().confirmRemove();
    on.redrawn();
    await on.removal("not_found");
    on.answer(pageOf(["b"], 1));

    const refused = "That visit is not there any more. Someone else may have removed it.";

    expect(on.page()).toMatchObject({ rows: [{ id: "b" }], loading: false, problem: refused });

    // A load that succeeds takes back what a load said, and this is not that.
    on.written();
    on.answer(pageOf(["b", "c"], 2));

    expect(on.page()).toMatchObject({
      rows: [{ id: "b" }, { id: "c" }],
      loading: false,
      problem: refused,
    });

    // One that fails is said in its place, as it is without a cache, and
    // the next to succeed leaves nothing said.
    on.written();
    on.answer({ kind: "unreachable" });

    expect(on.page().problem).toBe(UNREACHABLE);

    on.written();
    on.answer(pageOf(["b"], 1));

    expect(on.page()).toMatchObject({ rows: [{ id: "b" }], loading: false, problem: undefined });
  });

  it("removes through the client that tells the cache, and stops saying that it is loading whatever came of it", async () => {
    // Each of these leaves the cache untold or told: the page asks either
    // way, so that it is never left waiting for an answer nobody asked for.
    const after = async (kind: string): Promise<Drawn> => {
      const on = drawn();

      on.answer(pageOf(["a", "b"], 2));
      on.page().remove?.({ id: "a" });
      on.redrawn();
      on.page().confirmRemove();
      on.redrawn();

      expect(on.removed()).toEqual(["a"]);
      expect(on.page().loading).toBe(true);

      const before = on.requests();

      await on.removal(kind);

      // Asked again by the page itself, since nothing here told the cache.
      expect(on.requests()).toBe(before + 1);
      expect(on.page().loading).toBe(true);

      on.answer(pageOf(["b"], 1));

      return on.page();
    };

    expect(await after("removed")).toMatchObject({
      rows: [{ id: "b" }],
      loading: false,
      problem: undefined,
    });
    expect(await after("not_found")).toMatchObject({
      rows: [{ id: "b" }],
      loading: false,
      problem: "That visit is not there any more. Someone else may have removed it.",
    });
  });

  it("steps back from a page somebody else emptied, and says that it is loading while it does", () => {
    const on = drawn();

    on.answer(pageOf(["a", "b"], 3));
    on.page().next?.();
    on.redrawn();

    expect(on.asking()).toEqual([SECOND]);

    on.answer(pageOf(["c"], 3));

    expect(on.page()).toMatchObject({ rows: [{ id: "c" }], loading: false, range: "3 to 3 of 3" });

    // Another page removed the one record this page was showing.
    on.written();
    on.answer(pageOf([], 2));

    // The page before it is asked for, which is the last there now is.
    expect(on.asking()).toEqual([FIRST]);
    expect(on.page().loading).toBe(true);

    on.answer(pageOf(["a", "b"], 2));

    expect(on.page()).toMatchObject({
      rows: [{ id: "a" }, { id: "b" }],
      loading: false,
      range: "1 to 2 of 2",
    });
  });
});
