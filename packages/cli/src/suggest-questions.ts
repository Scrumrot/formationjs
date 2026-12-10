import type { FieldNode, FieldShape, FormIR, StringFormat } from "@formationjs/core";
import { INDEX_SEGMENT, isProse, labelFromName, splitWords } from "@formationjs/core";
import type { ManagedRole, Resource, ResourceOptions } from "@formationjs/resource";
import {
  filterFields,
  inputFields,
  managedWith,
  pluralize,
  resourceFromForm,
} from "@formationjs/resource";

/**
 * What `formation suggest` asks about a schema, and what it makes of the
 * answers. Every word that is sent, and every threshold an answer is read
 * by, is in this module, so that there is one place to audit either.
 *
 * A few of the things formation decides about a schema are decided by what a
 * name means, and a rule about spelling is all the generators have for that:
 * the plural of a noun, whether a date is the time a record was created, which
 * field identifies a record, whether a text is a paragraph or a secret. Those
 * rules are kept, on purpose, where being wrong costs polish and not data.
 * They are still wrong for `Person`, for `dateCreated`, for `apiToken`.
 *
 * So the meaning is asked for, of a model that answers typed questions with a
 * probability (TypeSafe's Jev), and nothing else is. The split is strict:
 *
 * - **Code says what is possible.** Which fields could be a key, which plural
 *   a resource would accept, which name the generators already stamp, which
 *   fields a list narrows by: each is found by asking the generators' own
 *   functions, and not by restating their rules.
 * - **The model judges meaning**, one small question at a time, each about one
 *   field and answerable at a glance.
 * - **Code decides**, by the table in `suggestionsFrom`. An answer between the
 *   two thresholds is no answer, and makes no suggestion.
 *
 * And what comes of it is a suggestion, a flag to pass or a keyword to write,
 * for a person or an agent to take or leave. Nothing here is read by a
 * generator: the same schema and the same flags generate the same files
 * whether or not anybody ever ran this.
 */

// ---- What is sent, and what comes back ------------------------------------------

/** A statement, answered with how likely it is to be true. */
export type JevNoul = Readonly<{
  type: "noul";
  instructions: string;
  criteria: Readonly<{ true: string; false: string }>;
}>;

/** One of these, answered with how likely each is. A description may be left out. */
export type JevChoice = Readonly<{
  type: "choice";
  instructions: string;
  criteria: Readonly<Record<string, string | null>>;
}>;

export type JevQuestion = JevNoul | JevChoice;

/** One request, exactly as it is sent. */
export type JevRequest = Readonly<{
  model: string;
  state: unknown;
  questions: Readonly<Record<string, JevQuestion>>;
}>;

export type JevAnswer =
  | Readonly<{ type: "noul"; noul: number }>
  | Readonly<{ type: "choice"; choice: string; probabilities: Readonly<Record<string, number>> }>;

/** Answers by the id of the question each one is to. */
export type JevAnswers = Readonly<Record<string, JevAnswer>>;

/** What is asked about: a schema, read, and what the caller has already settled. */
export type Subject = Readonly<{
  form: FormIR;
  resource: Resource;
  /** The key and the plural the caller gave. What was given is not asked about. */
  options: ResourceOptions;
  /**
   * How the schema is written, which is how a change to it has to be spelled:
   * a keyword in a document, a method on a Zod schema.
   */
  spelling: "document" | "zod";
}>;

export type SuggestionKind =
  "key" | "plural" | "created-at" | "updated-at" | "multiline" | "secret" | "personal";

export type Suggestion = Readonly<{
  kind: SuggestionKind;
  /** The field it is about, as a dotted path. Absent for the resource's own (its plural). */
  field?: string;
  /** What was read, and what formation does as the schema stands. */
  message: string;
  /** What to pass, or what to write in the schema, to have it the other way. */
  change: string;
  /** The answers it rests on: each question's id, and how likely "yes" (or the chosen option) was. */
  evidence: Readonly<Record<string, number>>;
}>;

// ---- Reading an answer ----------------------------------------------------------

/**
 * From here up, yes; below the other, no; between them, not settled. They are
 * the defaults TypeSafe's own guidance starts from, and were not moved to fit
 * the schemas this was tried on: a threshold fitted to five examples is a
 * rule about those five.
 */
export const YES_FROM = 0.7;
export const NO_BELOW = 0.3;

type Verdict = "yes" | "no" | "unsettled";

const verdictOf = (likely: number | undefined): Verdict =>
  likely === undefined
    ? "unsettled"
    : likely >= YES_FROM
      ? "yes"
      : likely < NO_BELOW
        ? "no"
        : "unsettled";

const noulOf = (answers: JevAnswers, id: string): number | undefined => {
  const answer = answers[id];

  return answer?.type === "noul" ? answer.noul : undefined;
};

const rounded = (likely: number): number => Math.round(likely * 100) / 100;

/** The answers a suggestion rests on, for whoever wants to see them. */
const evidenceOf = (
  answers: JevAnswers,
  ids: readonly string[],
): Readonly<Record<string, number>> =>
  Object.fromEntries(
    ids.flatMap((id) => {
      const answer = answers[id];

      // No `default` arm: a new type of answer has to say what its one number is.
      switch (answer?.type) {
        case undefined:
          return [];
        case "noul":
          return [[id, rounded(answer.noul)] as const];
        case "choice":
          return [[id, rounded(answer.probabilities[answer.choice] ?? 0)] as const];
      }
    }),
  );

/** `a`, `a and b`, `a, b and c`. */
const listed = (items: readonly string[]): string =>
  items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1] ?? ""}`;

// ---- The fields, as they are named to the model ----------------------------------

type Leaf = Readonly<{
  /** `notes`, `address.city`, `contacts[].phone`. */
  path: string;
  field: FieldNode;
  /** The record's own field this is, or is inside. */
  root: FieldNode;
  /** One of the record's own fields: only those are filters, keys and stamps. */
  top: boolean;
  /**
   * Whether a list table has a column for where this is: a record's own
   * field, or a field of a group that is always there, which the table
   * flattens one level (`place`, in core's `assemble-table.ts`). This is the
   * one generator rule restated here rather than asked, because asking takes a
   * UI adapter to build a table with. It says where a column *can* be; what a
   * column shows is a separate matter (a secret gets none).
   */
  placed: boolean;
}>;

const pathOf = (field: FieldNode): string =>
  field.path.reduce(
    (path, segment) =>
      segment === INDEX_SEGMENT ? `${path}[]` : path === "" ? segment : `${path}.${segment}`,
    "",
  );

const leavesOf = (fields: readonly FieldNode[]): readonly Leaf[] => {
  const inside = (shape: FieldShape, root: FieldNode, flattened: boolean): readonly Leaf[] => {
    switch (shape.kind) {
      case "object":
        return shape.fields.flatMap((field) => [
          { path: pathOf(field), field, root, top: false, placed: flattened },
          ...inside(field.shape, root, false),
        ]);
      case "array":
        return inside(shape.of, root, false);
      // The two shapes that hold named fields. A union holds them too, but the
      // same name in two of its variants is two fields with one path, and an
      // answer about "the field `kind`" would be an answer about neither.
      default:
        return [];
    }
  };

  return fields.flatMap((field) => [
    { path: pathOf(field), field, root: field, top: true, placed: true },
    ...inside(
      field.shape,
      field,
      field.shape.kind === "object" && !field.optional && !field.nullable,
    ),
  ]);
};

const FORMATS: Readonly<Record<StringFormat, string>> = {
  email: "an email address",
  url: "a web address",
  uuid: "a uuid",
  password: "a secret, typed behind dots",
  phone: "a telephone number",
  multiline: "text of several lines",
  color: "a colour",
};

/** More options than this say no more about what a field is than these do. */
const OPTIONS_SHOWN = 12;

/** What a field holds, in the words a person would use for it. */
const holds = (shape: FieldShape): string => {
  // No `default` arm: a new shape has to say how it is described.
  switch (shape.kind) {
    case "string":
      return shape.format === undefined ? "text" : FORMATS[shape.format];
    case "number":
      return shape.integer ? "a whole number" : "a number";
    case "boolean":
      return "yes or no";
    case "enum":
      return `one of: ${shape.options
        .slice(0, OPTIONS_SHOWN)
        .map((option) => String(option.value))
        .join(
          ", ",
        )}${shape.options.length > OPTIONS_SHOWN ? `, and ${shape.options.length - OPTIONS_SHOWN} more` : ""}`;
    case "date":
      return shape.time ? "a date and time" : "a date";
    case "file":
      return "a file";
    case "array":
      return `a list, each entry ${holds(shape.of)}`;
    case "object":
      return "a group of fields";
    case "union":
      return "one of several shapes";
    case "unsupported":
      return "a value";
  }
};

/**
 * What every question is asked over: the record, and all of its fields, each
 * with what it holds and whatever the schema's author wrote about it. The
 * other fields are how a person would tell what `opened` means on this
 * record, so they are all here, including the ones nothing is asked about.
 *
 * Nothing else of the schema is: no default, no example, no pattern, no
 * length. None of them says what a field means, and an example can be
 * somebody's data.
 */
const stateOf = ({ resource }: Subject): unknown => ({
  record: {
    name: resource.name,
    ...(resource.description === undefined ? {} : { description: resource.description }),
  },
  fields: Object.fromEntries(
    leavesOf(resource.fields).map(({ path, field }) => [
      path,
      {
        holds: holds(field.shape),
        // A label the author wrote. One made from the name says nothing the name does not.
        ...(field.label === labelFromName(field.path[field.path.length - 1] ?? "")
          ? {}
          : { title: field.label }),
        ...(field.description === undefined ? {} : { description: field.description }),
      },
    ]),
  ),
});

// ---- The questions -----------------------------------------------------------------

type Asked = readonly (readonly [id: string, question: JevQuestion])[];

const noul = (instructions: string, yes: string, no: string): JevNoul => ({
  type: "noul",
  instructions,
  criteria: { true: yes, false: no },
});

// -- Which field identifies a record

/**
 * The fields that could be the key a name would suggest: those
 * `resourceFromForm` accepts as one *and* leaves to the client to supply.
 * Asked of it and not worked out here, so that a field this offers is a field
 * `--key` takes, whatever the rules for a key come to be.
 *
 * Left to the client is the point. A field that is optional or read-only is
 * accepted as a key too, and is then minted by the server, as a uuid: named
 * the key, an `employeeNumber` like that would stop being sent and start
 * being overwritten, which is the opposite of what its name was read as.
 *
 * None where the resource has a key of its own: one the caller named, or a
 * field called `id`.
 */
const keyCandidates = ({ form, resource, options }: Subject): readonly string[] =>
  resource.key.origin === "declared"
    ? []
    : form.fields
        .filter((field) => field.path.length === 1)
        .map((field) => field.path[0] ?? "")
        .filter((name) => {
          const keyed = resourceFromForm(form, { ...options, key: name });

          return keyed.kind === "ok" && keyed.value.key.mintedBy === "client";
        });

const keyId = (name: string): string => `key:${name}`;

/**
 * One yes-or-no for each field that could be the key, and not one choice
 * among them: a choice always picks, and most records with no `id` have no
 * field that identifies them either.
 *
 * Asked as what a record is looked up by, and not as what no two records
 * share. The second is as true of an employee's social security number as of
 * their employee number, and was answered so; a key is the first.
 */
const askKey = (subject: Subject): Asked =>
  keyCandidates(subject).map((name) => [
    keyId(name),
    noul(
      `Is the field "${name}" the identifier of one ${subject.resource.name}: the number, code or name it is looked up by?`,
      `What one ${subject.resource.name} is looked up by, assigned to it and to no other.`,
      `Something one ${subject.resource.name} has, which describes it or belongs to it, including numbers issued by somebody else.`,
    ),
  ]);

const suggestKey = (subject: Subject, answers: JevAnswers): readonly Suggestion[] => {
  const read = keyCandidates(subject).filter(
    (name) => verdictOf(noulOf(answers, keyId(name))) === "yes",
  );

  return read.map((name) => ({
    kind: "key" as const,
    field: name,
    message: `"${name}" reads as what identifies one ${subject.resource.name}. Without --key, formation adds an "id" of its own and "${name}" is a field like any other.${
      read.length > 1
        ? ` More than one field reads that way (${listed(read)}): the key is one of them, and which is yours to say.`
        : ""
    }`,
    change: `--key ${name}`,
    evidence: evidenceOf(answers, [keyId(name)]),
  }));
};

// -- The plural

/** The irregular plurals worth offering, by the ending a name would have. */
const IRREGULAR: Readonly<Record<string, string>> = {
  person: "people",
  child: "children",
  man: "men",
  foot: "feet",
  tooth: "teeth",
  goose: "geese",
  mouse: "mice",
};

/** Endings English swaps for another in the plural. */
const SWAPPED: readonly (readonly [ending: string, plural: string])[] = [
  ["y", "ies"],
  ["is", "es"],
  ["um", "a"],
  ["on", "a"],
  ["us", "i"],
  ["fe", "ves"],
  ["f", "ves"],
  ["ex", "ices"],
  ["ix", "ices"],
  ["z", "zzes"],
];

/**
 * Every way the word might be written in the plural, the right one hopefully
 * among them. The model picks from a list and writes nothing itself, so a
 * plural it "chose" is always one of these, and most of them are nonsense
 * (`Bi` for `Bus`) that it is asked to tell from the real one.
 *
 * The swap keeps the word's own first letters and takes the ending's from the
 * table, so `Salesperson` is `Salespeople` and `Person` is `People`.
 */
const pluralForms = (word: string): readonly string[] => {
  const lower = word.toLowerCase();
  const swap = (ending: string, plural: string): readonly string[] =>
    lower.endsWith(ending) && word.length > ending.length
      ? [`${word.slice(0, word.length - ending.length)}${plural}`]
      : [];
  const irregular = Object.entries(IRREGULAR).flatMap(([ending, plural]) =>
    lower.endsWith(ending)
      ? [`${word.slice(0, word.length - ending.length + 1)}${plural.slice(1)}`]
      : [],
  );

  return [
    ...new Set([
      // The generators' own first, which is also `word + s` or `word + es`.
      pluralize(word),
      `${word}s`,
      `${word}es`,
      ...SWAPPED.flatMap(([ending, plural]) => swap(ending, plural)),
      ...irregular,
      // And the word unchanged: aircraft, series, equipment.
      word,
    ]),
  ];
};

/**
 * The word of the name that takes the plural, and the words before it. None
 * where the caller gave the plural, and none where the last word is not
 * letters alone (`Order2`), which no noun is.
 *
 * It is the resource's name that is asked about, since that is what the
 * plural formation writes is the plural of. A title with a letter outside a
 * to z has lost it by then (the reader makes `Caf` of `Café`), and the
 * question is about what is left: that is what the path would be named by.
 */
const pluralised = ({
  resource,
  options,
}: Subject): Readonly<{ before: readonly string[]; word: string }> | undefined => {
  const words = splitWords(resource.name);
  const word = words[words.length - 1];

  return options.plural === undefined && word !== undefined && /^[A-Za-z]+$/.test(word)
    ? { before: words.slice(0, -1), word }
    : undefined;
};

const PLURAL_FORWARD = "plural:choice";
const PLURAL_BACKWARD = "plural:choice-reversed";
const pluralId = (form: string): string => `plural:is:${form}`;

const pluralChoice = (word: string, forms: readonly string[]): JevChoice => ({
  type: "choice",
  instructions: `Which of these is the plural of the English noun "${word}"?`,
  criteria: Object.fromEntries(
    forms.map((form) => [
      form,
      form === word ? "The noun is written the same way in the plural." : null,
    ]),
  ),
});

/**
 * The plural, asked three ways, because each way alone was wrong about
 * something when it was tried:
 *
 * - as a choice among the forms, in one order and in the other. A choice
 *   leans toward whatever is listed first, and one that changes its answer
 *   with the order has not answered;
 * - as a yes-or-no about each form, since a choice always picks one, even
 *   from a list the right plural is not on (`Quiz`, were `Quizzes` missing).
 *   The yes-or-no alone is not enough either: it passed `Crisises`.
 */
const askPlural = (subject: Subject): Asked => {
  const asked = pluralised(subject);

  if (asked === undefined) return [];

  const forms = pluralForms(asked.word);

  return [
    [PLURAL_FORWARD, pluralChoice(asked.word, forms)],
    [PLURAL_BACKWARD, pluralChoice(asked.word, forms.toReversed())],
    ...forms.map(
      (form) =>
        [
          pluralId(form),
          form === asked.word
            ? noul(
                `Is the noun "${form}" written the same way when it means more than one?`,
                `"${form}" does not change in the plural, or is already plural, or names something that is not counted.`,
                `"${form}" has a plural that is spelled differently from it.`,
              )
            : noul(
                `Is "${form}" how English normally writes the plural of the noun "${asked.word}"?`,
                `"${form}" is the plural a dictionary gives for "${asked.word}".`,
                `A dictionary gives a different plural for "${asked.word}", or the word does not change in the plural.`,
              ),
        ] as const,
    ),
  ];
};

/**
 * The form all three ways of asking agree on, if they agree on one: both
 * orders of the choice settled on it, and the yes-or-no about it is a yes.
 */
const agreedPlural = (answers: JevAnswers): string | undefined => {
  const forward = answers[PLURAL_FORWARD];
  const backward = answers[PLURAL_BACKWARD];

  return forward?.type === "choice" &&
    backward?.type === "choice" &&
    forward.choice === backward.choice &&
    verdictOf(forward.probabilities[forward.choice]) === "yes" &&
    verdictOf(backward.probabilities[backward.choice]) === "yes" &&
    verdictOf(noulOf(answers, pluralId(forward.choice))) === "yes"
    ? forward.choice
    : undefined;
};

const suggestPlural = (subject: Subject, answers: JevAnswers): readonly Suggestion[] => {
  const asked = pluralised(subject);

  if (asked === undefined) return [];

  const { form, resource, options } = subject;
  const { before, word } = asked;
  const ruled = pluralize(word);
  const agreed = agreedPlural(answers);
  const plural = agreed === undefined ? undefined : [...before, agreed].join("");
  const named = `which is what its path, its table and its folder are named by`;

  // Agreed on, not what the rule writes anyway, and one formation would take.
  if (
    agreed !== undefined &&
    plural !== undefined &&
    agreed !== ruled &&
    resourceFromForm(form, { ...options, plural }).kind === "ok"
  ) {
    return [
      {
        kind: "plural",
        message:
          agreed === word
            ? `"${word}" reads as a noun that does not change in the plural. formation's rule writes "${resource.plural}", ${named}.`
            : `The plural of "${word}" reads as "${agreed}". formation's rule writes "${resource.plural}", ${named}.`,
        change: `--plural ${plural}`,
        evidence: evidenceOf(answers, [PLURAL_FORWARD, PLURAL_BACKWARD, pluralId(agreed)]),
      },
    ];
  }

  // Nothing agreed on, and the rule's own is read as wrong. Worth saying, and
  // only that much: the right plural may not be among the forms that could be
  // built, or the answers about one that is may not have agreed.
  return agreed === undefined && verdictOf(noulOf(answers, pluralId(ruled))) === "no"
    ? [
        {
          kind: "plural",
          message: `"${ruled}" does not read as the plural of "${word}", and the answers did not settle on another form. formation's rule writes "${resource.plural}", ${named}.`,
          change: "--plural <the plural>",
          evidence: evidenceOf(answers, [pluralId(ruled), PLURAL_FORWARD, PLURAL_BACKWARD]),
        },
      ]
    : [];
};

// -- A date the server should be stamping

type Stamp = Extract<ManagedRole, "created-at" | "updated-at">;

/** The name a stamp is suggested under, which is one the generators take for it. */
const STAMP_NAME: Readonly<Record<Stamp, string>> = {
  "created-at": "createdAt",
  "updated-at": "updatedAt",
};

/**
 * The role a top-level field would have were it read-only, which is how to
 * ask whether the generators already know its *name* for a stamp without
 * restating which names those are.
 */
const roleIfReadOnly = ({ form, options }: Subject, field: FieldNode): ManagedRole | undefined => {
  const asked = resourceFromForm(
    {
      ...form,
      fields: form.fields.map((candidate) =>
        candidate === field ? { ...candidate, readOnly: true } : candidate,
      ),
    },
    options,
  );

  return asked.kind === "ok"
    ? asked.value.managed.find((entry) => entry.field.path[0] === field.path[0])?.role
    : undefined;
};

/**
 * Whether a stamp of this kind is still open to suggest: the record has none
 * that the server fills, and no field already has the name one would be
 * suggested under. With either, "rename it to createdAt" is advice to make
 * two fields of one name, or two stamps of one time.
 */
const stampOpen = ({ resource }: Subject, stamp: Stamp): boolean =>
  managedWith(resource, stamp).length === 0 &&
  !resource.fields.some((field) => field.path[0] === STAMP_NAME[stamp]);

/**
 * The dates whose names the generators do not take for a stamp. One they do
 * (`createdAt`) is not asked about: what it is was never in doubt, and
 * whether it is also read-only is not a question about what a name means.
 */
const unstampedDates = (subject: Subject): readonly Leaf[] =>
  leavesOf(subject.resource.fields).filter(
    ({ field, top }) =>
      top && field.shape.kind === "date" && roleIfReadOnly(subject, field) === "other",
  );

const stampId = (stamp: Stamp, path: string): string =>
  `${stamp === "created-at" ? "created" : "updated"}:${path}`;

const STAMP_QUESTION: Readonly<Record<Stamp, (one: string, path: string) => JevNoul>> = {
  "created-at": (one, path) =>
    noul(
      `In one ${one} record, does the field "${path}" hold the time the record itself was created?`,
      "The moment the record was first saved, set once and never changed afterwards.",
      "Some other date, such as when something happened, is due, or the record was last changed.",
    ),
  "updated-at": (one, path) =>
    noul(
      `In one ${one} record, does the field "${path}" hold the time the record itself was last changed?`,
      "The moment of the most recent edit to the record, replaced on every edit.",
      "Some other date, such as when the record was created, or when something happened or is due.",
    ),
};

const STAMPS: readonly Stamp[] = ["created-at", "updated-at"];

/**
 * Both questions about every such date, while either stamp is open. Both,
 * and not only the open one, because a date read as both times is read as
 * neither, and that takes the other answer to know.
 */
const askStamps = (subject: Subject): Asked =>
  STAMPS.some((stamp) => stampOpen(subject, stamp))
    ? unstampedDates(subject).flatMap(({ path }) =>
        STAMPS.map(
          (stamp) =>
            [stampId(stamp, path), STAMP_QUESTION[stamp](subject.resource.name, path)] as const,
        ),
      )
    : [];

/** How a schema says the server owns a field. */
const READ_ONLY: Readonly<Record<Subject["spelling"], string>> = {
  document: '"readOnly": true',
  zod: ".readonly()",
};

const STAMP_READ: Readonly<Record<Stamp, string>> = {
  "created-at": "the time a record was created",
  "updated-at": "the time a record was last changed",
};

const STAMP_NAMES: Readonly<Record<Stamp, string>> = {
  "created-at": "created, createdAt or createdOn",
  "updated-at": "updated, updatedAt or updatedOn (or modified, likewise)",
};

const suggestStamps = (subject: Subject, answers: JevAnswers): readonly Suggestion[] => {
  const asked = STAMPS.some((stamp) => stampOpen(subject, stamp)) ? unstampedDates(subject) : [];
  const says = (stamp: Stamp, path: string): Verdict =>
    verdictOf(noulOf(answers, stampId(stamp, path)));
  // A field read as both is read as neither: they are different times.
  const readAs = (stamp: Stamp): readonly Leaf[] =>
    stampOpen(subject, stamp)
      ? asked.filter(({ path }) =>
          STAMPS.every((other) => (says(other, path) === "yes") === (other === stamp)),
        )
      : [];

  return STAMPS.flatMap((stamp) => {
    const read = readAs(stamp);

    return read.map(({ path, field }): Suggestion => ({
      kind: stamp,
      field: path,
      message: `"${path}" reads as ${STAMP_READ[stamp]}. formation stamps that itself only on a read-only field named ${STAMP_NAMES[stamp]}; this one it leaves to ${
        field.readOnly === true ? "your own code" : "the client"
      }.${
        read.length > 1
          ? ` More than one field reads that way (${listed(read.map((leaf) => leaf.path))}): a record has one such time, and which field holds it is yours to say.`
          : ""
      }`,
      change: `the name ${STAMP_NAME[stamp]}, and ${READ_ONLY[subject.spelling]}`,
      evidence: evidenceOf(
        answers,
        STAMPS.map((other) => stampId(other, path)),
      ),
    }));
  });
};

// -- A text that is a paragraph, or a secret

/**
 * The text fields the schema says nothing more about. One with a format has
 * said what it is, and the key is the key.
 */
const plainTexts = ({ resource }: Subject): readonly Leaf[] =>
  leavesOf(resource.fields).filter(
    ({ field, top }) =>
      field.shape.kind === "string" &&
      field.shape.format === undefined &&
      !(top && field.path[0] === resource.key.name),
  );

/** Whether a form for the record has this field: it is the client's, or inside one that is. */
const onForm = ({ resource }: Subject, { root }: Leaf): boolean =>
  inputFields(resource).includes(root);

/** Whether the list's route narrows by this field, which is asked of the routes' own rule. */
const narrowedBy = ({ resource }: Subject, { field, top }: Leaf): boolean =>
  top && filterFields(resource).some(({ name }) => name === field.path[0]);

/**
 * Of those, the ones that could be given several lines: on a form at all,
 * not already prose by its length, and with no pattern, since nobody writes a
 * paragraph to one.
 */
const couldBeProse = (subject: Subject, leaf: Leaf): boolean =>
  leaf.field.shape.kind === "string" &&
  onForm(subject, leaf) &&
  !isProse(leaf.field.shape) &&
  leaf.field.shape.pattern === undefined;

const boxId = (path: string): string => `box:${path}`;
const secretId = (path: string): string => `secret:${path}`;
const personalId = (path: string): string => `personal:${path}`;

const askTexts = (subject: Subject): Asked =>
  plainTexts(subject).flatMap((leaf): Asked => {
    const { path } = leaf;
    const one = subject.resource.name;

    return [
      // Asked as what the answer decides, the control on the form. Asked as
      // "is this free text" it was yes for half of what anybody can type.
      ...(couldBeProse(subject, leaf)
        ? [
            [
              boxId(path),
              noul(
                `On a form for one ${one}, does the field "${path}" need a large text box with room for several lines?`,
                "A large box: the field takes free text such as notes, a comment, a description or a message.",
                "A one-line input: the field takes one short value, such as a name, a title, a code or a place.",
              ),
            ] as const,
          ]
        : []),
      [
        secretId(path),
        noul(
          `In one ${one} record, does the field "${path}" hold a secret that grants access, such as a password, a PIN, a token or a key?`,
          "A value that lets its holder sign in or call a service, and must not be shown back.",
          "Ordinary information that can be displayed, such as a name, a code, a place or a description.",
        ),
      ],
      // Its own question, and not an "or" on the one above: a number that
      // identifies a person is not a credential, and what to do about each differs.
      [
        personalId(path),
        noul(
          `In one ${one} record, does the field "${path}" hold a government-issued number that identifies a person, such as a social security or passport number?`,
          "A number a government issues to one person, which is sensitive personal data.",
          "Anything else, including a number the organisation itself assigns, such as a staff or order number.",
        ),
      ],
    ];
  });

const FORMAT: Readonly<Record<Subject["spelling"], (format: StringFormat) => string>> = {
  document: (format) => `"format": "${format}"`,
  zod: (format) => `.meta({ format: "${format}" })`,
};

/**
 * Where a plain text is out in the open as the schema stands, each said only
 * where it is so: a field the server owns is on no form, one inside a list is
 * in no column, and only some of a record's own fields narrow its list.
 */
const shownAs = (subject: Subject, leaf: Leaf): string => {
  const places = [
    ...(onForm(subject, leaf) ? ["a form takes it in the clear"] : []),
    ...(leaf.placed ? ["a list shows it as a column"] : []),
    ...(narrowedBy(subject, leaf) ? ["the list can be narrowed by it"] : []),
  ];

  return places.length === 0
    ? "As the schema stands, it is sent back like any other text."
    : `As the schema stands, ${listed(places)}.`;
};

const suggestTexts = (subject: Subject, answers: JevAnswers): readonly Suggestion[] =>
  plainTexts(subject).flatMap((leaf): readonly Suggestion[] => {
    const { path } = leaf;
    const secret = verdictOf(noulOf(answers, secretId(path)));
    const personal = verdictOf(noulOf(answers, personalId(path)));
    const box = couldBeProse(subject, leaf) ? verdictOf(noulOf(answers, boxId(path))) : "no";
    const masked = FORMAT[subject.spelling]("password");

    // In this order, and one at most: a secret is not also offered more room.
    return secret === "yes"
      ? [
          {
            kind: "secret",
            field: path,
            message: `"${path}" reads as a secret that grants access. ${shownAs(subject, leaf)}`,
            change: masked,
            evidence: evidenceOf(answers, [secretId(path)]),
          },
        ]
      : personal === "yes"
        ? [
            {
              kind: "personal",
              field: path,
              message: `"${path}" reads as a government-issued number that identifies a person. ${shownAs(subject, leaf)} The one thing a schema can say about that is the format of a password, which masks it on a form, gives it no column, and takes it out of what the list is narrowed and sorted by; whether it should is yours to say.`,
              change: masked,
              evidence: evidenceOf(answers, [personalId(path)]),
            },
          ]
        : box === "yes"
          ? [
              {
                kind: "multiline",
                field: path,
                message: `"${path}" reads as free text of several lines. As the schema stands, a form gives it a one-line input${narrowedBy(subject, leaf) ? ", and the list can be narrowed by its exact value" : ""}.`,
                change: FORMAT[subject.spelling]("multiline"),
                evidence: evidenceOf(answers, [boxId(path)]),
              },
            ]
          : [];
  });

// ---- Both halves, whole --------------------------------------------------------------

/** Every question about a schema, in the order the suggestions come out in. */
export const questionsFor = (subject: Subject): Readonly<Record<string, JevQuestion>> =>
  Object.fromEntries([
    ...askKey(subject),
    ...askPlural(subject),
    ...askStamps(subject),
    ...askTexts(subject),
  ]);

/**
 * How many questions go in one request. The service reads the state once per
 * request and has a ceiling on what one may hold; a question here is about
 * eighty tokens, so this is a quarter of that ceiling at most, with the rest
 * left for a schema with a great many fields to describe.
 */
export const QUESTIONS_PER_REQUEST = 200;

/**
 * The requests to send: one, or as many as it takes to keep each to its
 * share of questions. Every one carries the whole state, since a question is
 * answered from its own request and sees nothing of the others.
 */
export const requestsFor = (subject: Subject, model: string): readonly JevRequest[] => {
  const questions = Object.entries(questionsFor(subject));
  const state = stateOf(subject);

  return Array.from(
    { length: Math.ceil(questions.length / QUESTIONS_PER_REQUEST) },
    (_, index) => ({
      model,
      state,
      questions: Object.fromEntries(
        questions.slice(index * QUESTIONS_PER_REQUEST, (index + 1) * QUESTIONS_PER_REQUEST),
      ),
    }),
  );
};

/**
 * What the answers come to. A question with no answer here, or with one
 * between the thresholds, suggests nothing: whether every question *was*
 * answered is checked where the answers arrive, and a missing one there is a
 * failed run and not a "no".
 */
export const suggestionsFrom = (subject: Subject, answers: JevAnswers): readonly Suggestion[] => [
  ...suggestKey(subject, answers),
  ...suggestPlural(subject, answers),
  ...suggestStamps(subject, answers),
  ...suggestTexts(subject, answers),
];

/** The yes-or-no answers that were neither: asked, and not settled either way. */
export const unsettledIn = (answers: JevAnswers): readonly string[] =>
  Object.entries(answers).flatMap(([id, answer]) =>
    answer.type === "noul" && verdictOf(answer.noul) === "unsettled" ? [id] : [],
  );
