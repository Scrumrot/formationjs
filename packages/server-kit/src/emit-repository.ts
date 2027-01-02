import type { FieldNode } from "@formationjs/core";
import { jsonText, tsString, withArticle } from "@formationjs/core";
import type {
  FilterKind,
  ManagedField,
  Operation,
  RangeField,
  RangeKind,
  Resource,
  SortField,
  SortKind,
} from "@formationjs/resource";
import {
  CONTAINS,
  RANGE_FROM,
  RANGE_TO,
  changeField,
  containsFields,
  cursorOrders,
  defaultedFields,
  fieldName,
  filterFields,
  holdsNull,
  inputFields,
  managedWith,
  narrowsList,
  ownOrderFields,
  placeHeldFields,
  rangeFields,
  requiredInRecord,
  sortFields,
  statedDefault,
  suppliedFields,
  supports,
  uniqueFields,
} from "@formationjs/resource";

import type { Mounted } from "./adapters.js";
import { takesCsv } from "./emit-import.js";
import type { ServerNames } from "./names.js";
import { MODEL_MODULE, access, keyText, keyTypeText, nounOf } from "./names.js";
import type { Kept } from "./records.js";
import { asksWho, inComment, ownHolds, replaces, ruleInWords } from "./records.js";

/**
 * The repository module: the type the routes call, and an in-memory
 * implementation of it.
 *
 * The type is the contract a database adapter implements (see `adapters.ts`).
 * The in-memory repository is not a stand-in for one: it is what makes the
 * generated routes runnable and testable on their own, and what an app's own
 * tests can hand the routes instead of a database.
 *
 * That second use is why it copies a database in the things a test can see: a
 * test written against it describes production only as far as the two answer
 * alike. So it holds one blank where a schema has two, spells a date-time the
 * way a database reads one back, never hands a number out twice, treats a
 * uuid's letters as having no case, and lists in the order the database
 * adapter's query asks for. Each of those was once left to "however a `Map`
 * does it", and each was a request the two answered differently.
 *
 * And it keeps what a database's foreign keys keep. A record is not written
 * with the key of one there is not, and one that is pointed at is not removed:
 * in a database the table refuses, and here each repository asks the next,
 * which the app wires (`memoryRepositories`). Left unkept here, an app's tests
 * would pass on writes its database refuses.
 */

/**
 * Whether a write can be refused for pointing at nothing: the resource can be
 * written, and a field of its records holds another record's key.
 */
export const dangles = (resource: Resource): boolean =>
  (supports(resource, "create") || supports(resource, "update")) &&
  pointingFields(resource).length > 0;

/**
 * The fields that hold another record's key and that a client writes. One the
 * server fills is not among them: a key it gets wrong is the app's mistake and
 * no request's, and is thrown as any other fault of the app is.
 */
export const pointingFields = (resource: Resource): Resource["references"] =>
  resource.references.filter((reference) =>
    inputFields(resource).some((field) => fieldName(field) === reference.field),
  );

/**
 * Whether storing a file of records can refuse one of them: for a key the
 * client mints, which may be taken or be in the file twice, or for a field
 * that points at a record there is not. A file of records whose keys the
 * server mints and that point at nothing is stored whole, or fails.
 */
export const refusesImport = (resource: Resource): boolean =>
  supports(resource, "create") && (resource.key.mintedBy === "client" || dangles(resource));

/** Whether a write can be refused for a value another record has: see `Resource.uniques`. */
export const unshared = (resource: Resource): boolean =>
  (supports(resource, "create") || supports(resource, "update")) &&
  (resource.uniques ?? []).length > 0;

/** Whether a remove can be refused for what points at the record. */
export const pinned = (resource: Resource): boolean =>
  supports(resource, "delete") && resource.referencedBy.length > 0;

/** The fields that hold the key of a record of another resource, and not of this one. */
const outward = (resource: Resource): Resource["references"] =>
  resource.references.filter((reference) => reference.to.name !== resource.name);

/** Whether a client can write, in a field, the key of another record of this resource. */
const pointsInward = (resource: Resource): boolean =>
  pointingFields(resource).some((reference) => reference.to.name === resource.name);

/** Whether another resource's records point at this one's. */
const pointedAtByOthers = (resource: Resource): boolean =>
  resource.referencedBy.some((referrer) => referrer.from.name !== resource.name);

/**
 * Whether the app's other in-memory repositories ask anything of this one:
 * whether it has a record (they point at it), or whether one of its records
 * holds a key (it points at them). It is then returned with the answers.
 */
export const asked = (resource: Resource): boolean =>
  pointedAtByOthers(resource) || outward(resource).length > 0;

/**
 * What the memory repository is handed to ask the app's other ones with, as
 * the members of its options. Exported for the app module, which fills them.
 */
export const asksOthers = (
  resource: Resource,
  kept?: Kept,
): Readonly<{ holds: Resource["references"]; pointedAt: boolean }> => ({
  holds: dangles(resource)
    ? pointingFields(resource).filter(
        (reference) =>
          reference.to.name !== resource.name &&
          // Asked as somebody instead (`seenOfOthers`): whether there is such
          // a record is the one thing its caller must not be told apart from
          // whether they are given it.
          !(kept?.seen ?? []).some((seen) => seen.field === reference.field),
      )
    : [],
  pointedAt: pinned(resource) && pointedAtByOthers(resource),
});

/**
 * The fields that hold the key of another resource's record which not every
 * caller is given, each with that resource: what this one's memory repository
 * has to be able to ask as somebody. The fields a write is asked about
 * (`Kept.seen`), and the one field its own records are seen through, where
 * they are. One list, in the schema's order, each field once.
 */
const seenOfOthers = (resource: Resource, kept: Kept | undefined): Resource["references"] =>
  resource.references.filter(
    (reference) =>
      reference.to.name !== resource.name &&
      ((kept?.seen ?? []).some((seen) => seen.field === reference.field) ||
        (kept?.read?.kind === "through" && kept.read.field === reference.field)),
  );

/**
 * The same, as the app module is told it (`Mounted.asks`): each other
 * resource by the path it is mounted under. Nothing where nothing is asked.
 */
export const mountedAsks = (resource: Resource, kept?: Kept): Pick<Mounted, "asks"> => {
  const asking = asksOthers(resource, kept);
  const holds = asking.holds.map((reference) => ({
    field: reference.field,
    of: reference.to.slug,
  }));
  const pointedAt = asking.pointedAt
    ? resource.referencedBy
        .filter((referrer) => referrer.from.name !== resource.name)
        .map((referrer) => ({
          by: referrer.from.slug,
          resource: referrer.from.name,
          field: referrer.field,
        }))
    : [];
  const seen = seenOfOthers(resource, kept).map((reference) => ({
    field: reference.field,
    of: reference.to.slug,
  }));

  return holds.length + pointedAt.length + seen.length === 0
    ? {}
    : // `seen` only where there is one, so that what an app is told of a
      // resource with no record rules is what it was always told.
      { asks: { holds, pointedAt, ...(seen.length === 0 ? {} : { seen }) } };
};

/** A union's variants, the last ended: the statement they are the end of. */
const closed = (variants: readonly string[]): readonly string[] =>
  variants.map((variant, at) => (at === variants.length - 1 ? `${variant};` : variant));

/** The variant a write that points at nothing ends in, where one can. */
const danglingVariant = (resource: Resource, names: ServerNames): readonly string[] =>
  dangles(resource) ? [`  | Readonly<{ kind: "dangling"; field: ${names.referenceType} }>`] : [];

/** The variant a write of a value another record has ends in, where one can. */
const takenVariant = (resource: Resource, names: ServerNames): readonly string[] =>
  unshared(resource) ? [`  | Readonly<{ kind: "taken"; field: ${names.uniqueType} }>`] : [];

/** The type of the field a write is refused at for a value another record has. */
const uniqueTypes = (resource: Resource, names: ServerNames): readonly string[] =>
  unshared(resource)
    ? [
        "/**",
        ` * The fields of ${withArticle(nounOf(resource))} whose value is no other record's, alone or beside other`,
        " * fields. A write of a value another record has is not made, and ends `taken`,",
        " * with the field. Nothing says which record has it.",
        " */",
        `export type ${names.uniqueType} = ${(resource.uniques ?? [])
          .map((unique) => quote(unique.field))
          .join(" | ")};`,
        "",
      ]
    : [];

/** Whether any field a unique constraint is on is held as a `Date`, which `===` compares as an object. */
const uniqueDates = (resource: Resource): boolean =>
  (resource.uniques ?? [])
    .flatMap(uniqueFields)
    .some((name) =>
      resource.fields.some(
        (field) =>
          fieldName(field) === name &&
          field.shape.kind === "date" &&
          field.shape.encoding === "date-object",
      ),
    );

/** What the memory repository holds its records apart by: the constraints, as a table of data. */
const uniqueConstants = (resource: Resource, names: ServerNames): readonly string[] =>
  unshared(resource)
    ? [
        "/**",
        " * The unique constraints: the field each is said of, and every field it is on.",
        " * No two records have the same value in all of them.",
        " */",
        `const UNIQUE: readonly Readonly<{ field: ${names.uniqueType}; on: readonly (keyof ${names.recordType})[] }>[] = [`,
        ...(resource.uniques ?? []).map(
          (unique) =>
            `{ field: ${quote(unique.field)}, on: [${uniqueFields(unique).map(quote).join(", ")}] },`,
        ),
        "];",
        "",
        ...(uniqueDates(resource)
          ? [
              "/** A value as two are compared: a moment by its time, and not as an object. */",
              "const asCompared = (value: unknown): unknown =>",
              "  value instanceof Date ? value.getTime() : value;",
              "",
            ]
          : []),
      ]
    : [];

/**
 * `taken`, inside the repository: the first constraint a record about to be
 * stored breaks. What a unique index does, in its words: a value is compared
 * as it is stored, a record with a blank in any of the fields is held apart
 * from nothing, and a record is not held apart from itself.
 *
 * It reads every record there is. The repository is for tests and for a start
 * before a database is chosen, and an index kept beside the map is a second
 * thing that has to be right on every write and every remove.
 */
const takenFunction = (resource: Resource, names: ServerNames): readonly string[] => {
  const of = (record: string): string =>
    uniqueDates(resource) ? `asCompared(${record}[name])` : `${record}[name]`;

  return unshared(resource)
    ? [
        "/**",
        " * The field of a record about to be stored whose value another one has, as a",
        " * unique index would say. A record with nothing in one of the fields a",
        " * constraint is on takes no place in it, and one is not compared with itself.",
        " * Nothing is awaited between this and the store that follows it.",
        " */",
        `const taken = (record: ${names.recordType}): ${names.uniqueType} | undefined =>`,
        "UNIQUE.find(",
        "({ on }) =>",
        "on.every((name) => record[name] !== undefined && record[name] !== null) &&",
        "[...records.values()].some(",
        "(other) =>",
        `${access("other", resource.key.name)} !== ${access("record", resource.key.name)} &&`,
        `on.every((name) => ${of("other")} === ${of("record")}),`,
        "),",
        ")?.field;",
        "",
      ]
    : [];
};

/** The lines that ask `taken` of a record, and answer. */
const askTaken = (resource: Resource): readonly string[] =>
  unshared(resource)
    ? [
        "const held = taken(record);",
        "",
        `if (held !== undefined) return { kind: "taken", field: held };`,
        "",
      ]
    : [];

/**
 * The fields that point, as a type, and what points at a record, as another.
 * Each is declared only where a write or a remove can be refused for it.
 */
const referenceTypes = (resource: Resource, names: ServerNames): readonly string[] => [
  ...(dangles(resource)
    ? [
        "/**",
        ` * The fields of ${withArticle(nounOf(resource))} that hold the key of another record. A write that`,
        " * names a record there is not is not made, and ends `dangling`, with the field.",
        " */",
        `export type ${names.referenceType} = ${pointingFields(resource)
          .map((reference) => quote(reference.field))
          .join(" | ")};`,
        "",
      ]
    : []),
  ...(pinned(resource)
    ? [
        "/**",
        ` * What can point at ${withArticle(nounOf(resource))}: a resource, and its field that holds the key. While`,
        " * one does, the record is not removed, and the remove ends `referenced`.",
        " */",
        `export type ${names.referrerType} =`,
        ...closed([
          ...resource.referencedBy.map(
            (referrer) =>
              `  | Readonly<{ resource: ${quote(referrer.from.name)}; field: ${quote(referrer.field)} }>`,
          ),
        ]),
        "",
      ]
    : []),
];

/**
 * What storing a file of records comes to, and why one record of it was not
 * stored, as the repository says it. Declared with a create.
 */
const importTypes = (resource: Resource, names: ServerNames): readonly string[] =>
  refusesImport(resource)
    ? [
        "/**",
        " * Why one record of a file was not stored, by its place among the records",
        " * handed over (`index`, from 0).",
        ...(resource.key.mintedBy === "client"
          ? [
              " * `taken`: a record is held under its key already.",
              " * `repeated`: a record before it in the file has its key.",
            ]
          : []),
        ...(dangles(resource)
          ? [" * `dangling`: a field of it names a record there is not, and which field."]
          : []),
        " */",
        `export type ${names.importRefusalType} =`,
        ...closed([
          ...(resource.key.mintedBy === "client"
            ? [
                `  | Readonly<{ index: number; kind: "taken" }>`,
                `  | Readonly<{ index: number; kind: "repeated" }>`,
              ]
            : []),
          ...(dangles(resource)
            ? [`  | Readonly<{ index: number; kind: "dangling"; field: ${names.referenceType} }>`]
            : []),
        ]),
        "",
        "/**",
        " * What storing a file's records came to: every one of them stored, and how",
        " * many, or none of them, and why each that was refused was.",
        " */",
        `export type ${names.importResultType} =`,
        `  | Readonly<{ kind: "created"; count: number }>`,
        `  | Readonly<{ kind: "refused"; refusals: readonly ${names.importRefusalType}[] }>;`,
        "",
      ]
    : [
        "/** What storing a file's records came to: every one of them stored, and how many. */",
        `export type ${names.importResultType} = Readonly<{ kind: "created"; count: number }>;`,
        "",
      ];

const capitalised = (text: string): string => text.slice(0, 1).toUpperCase() + text.slice(1);

/** The module-level helper a write asks about each field that points with. */
const absentFunction = (resource: Resource): readonly string[] =>
  dangles(resource)
    ? [
        "/**",
        " * Whether a field holds a key there is no record with. A blank points at",
        " * nothing and is not asked about. Neither is a field nobody was given to ask",
        " * about: a repository made by itself keeps what a table with no foreign key",
        " * keeps.",
        " */",
        "const absent = <Key>(",
        "  key: Key | null | undefined,",
        "  holds: ((key: Key) => boolean) | undefined,",
        "): boolean => key !== null && key !== undefined && holds !== undefined && !holds(key);",
        "",
      ]
    : [];

/** A key as the map of a resource with that key holds it. */
const asHeld = (key: Resource["key"], value: string): string =>
  key.type === "uuid" ? `${value}.toLowerCase()` : value;

/**
 * The function inside the memory repository that finds the first field of a
 * write that points at nothing, in the schema's order: the order a database
 * checks a new table's foreign keys in, which is the order they were added.
 */
const danglingFunction = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  // The record's own key is one a write can name only where the client
  // chooses it: a key the server mints is not known until the record is made.
  const own = pointsInward(resource) && resource.key.mintedBy === "client";
  // A write over a record there is hands that record over, where a rule asks
  // about what a field names: only a revise does, so only where there is one.
  const revised = (kept?.seen.length ?? 0) > 0 && supports(resource, "update");
  const hidden = (reference: Resource["references"][number]): boolean =>
    (kept?.seen ?? []).some((seen) => seen.field === reference.field);
  // Whether a key is the one the record being written over holds in a field:
  // a uuid whatever case it was sent in, which is how a database compares one.
  const unmoved = (reference: Resource["references"][number]): string => {
    const was =
      keyText(reference.field) === reference.field
        ? `held?.${reference.field}`
        : `held?.[${quote(reference.field)}]`;

    return reference.to.key.type === "uuid"
      ? `${was}?.toLowerCase() === key.toLowerCase()`
      : `${was} === key`;
  };
  // Not asked of a field a write leaves as the record has it, where there is
  // a record (`held`): see the comment the function is written under.
  const moved = (reference: Resource["references"][number]): string =>
    revised ? `${unmoved(reference)} || ` : "";
  const asks = (reference: Resource["references"][number]): string =>
    hidden(reference)
      ? // Asked as the caller, and required: a record they are not given is
        // one there is not, to them, and nothing here can tell the two apart.
        reference.to.name !== resource.name
        ? `(key) => ${moved(reference)}${access("options.seen", reference.field)}(subject, key)`
        : `(key) => ${moved(reference)}given(subject, key)`
      : reference.to.name !== resource.name
        ? // A name that is no identifier is read in brackets, and after `?.` the
          // brackets keep the dot: `holds?["a-b"]` is the start of a conditional.
          keyText(reference.field) === reference.field
          ? `options.holds?.${reference.field}`
          : `options.holds?.[${quote(reference.field)}]`
        : own
          ? // A record may point at itself, which a database allows too: the row
            // is there by the time the key is looked for.
            `(key) => ${asHeld(resource.key, "key")} === own || records.has(${asHeld(resource.key, "key")})`
          : `(key) => records.has(${asHeld(resource.key, "key")})`;
  const chain = pointingFields(resource).reduceRight(
    (rest, reference) =>
      `absent(${access("input", reference.field)}, ${asks(reference)}) ? ${quote(reference.field)} : ${rest}`,
    "undefined",
  );
  const asked = (kept?.seen.length ?? 0) > 0;

  return dangles(resource)
    ? [
        "// What a database's foreign keys ask of a write: that each field which holds",
        "// another record's key holds one there is. Answers the first that does not.",
        ...(asked
          ? [
              "// And what no foreign key asks: that a field which names a record not every",
              "// caller is given names one this caller is. One they are not given is",
              "// answered as one there is not, in the same order and the same words, or the",
              "// answer would say that it is there.",
            ]
          : []),
        ...(revised
          ? [
              "//",
              "// But not of a field a write leaves as the record has it (`held`, the record",
              "// a revise writes over). Its caller was shown that key by the record itself",
              "// and is naming nothing: asked, somebody who had lost sight of what a record",
              "// of theirs points at could change no other field of it either.",
            ]
          : []),
        `const dangling = (${asked ? "subject: string, " : ""}input: ${names.inputType}${own ? `, own?: ${names.keyType}` : ""}${revised ? `, held?: ${names.recordType}` : ""}): ${names.referenceType} | undefined =>`,
        `  ${chain};`,
        "",
      ]
    : [];
};

/**
 * Whether the memory repository can be asked, by key, whether a caller is
 * given one of its records: by the app's other repositories (`seenBy`), or by
 * its own writes, where a record may point at another of its kind.
 */
const givesByKey = (resource: Resource, kept: Kept | undefined): boolean =>
  kept?.read !== undefined &&
  (pointedAtByOthers(resource) ||
    kept.seen.some((reference) => reference.to.name === resource.name));

/**
 * The two functions inside a memory repository that say whether a caller is
 * given a record: of a record it holds (`shown`), and of a key (`given`).
 *
 * Every method that reads asks `shown`, and before anything is counted: a
 * record a caller is not given is, to them, a record there is not, and a
 * list that counted it would say there is.
 */
const shownFunctions = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const scope = kept?.read;
  // A resource that can only be created reads nothing back, and a function
  // nothing calls does not compile in a generated project.
  const reads =
    (["list", "read", "update", "delete"] as const).some((operation) =>
      supports(resource, operation),
    ) || givesByKey(resource, kept);

  if (scope === undefined || !reads) return [];

  const held = (field: string): string => access("record", field);

  return [
    `// Whether a caller is given a record: it is for ${ruleInWords(scope, nounOf(resource))}.`,
    ...(scope.kind === "through"
      ? [
          "// Asked of the repository that holds that record, each time: who is given",
          "// it can change while this one does not.",
        ]
      : []),
    `const shown = (subject: string, record: ${names.recordType}): boolean =>`,
    scope.kind === "through"
      ? `  ${access("options.seen", scope.field)}(subject, ${held(scope.field)});`
      : `  ${ownHolds(scope, held, "subject")};`,
    "",
    ...(givesByKey(resource, kept)
      ? [
          "// The same, of a key: no record with it and a record that is not theirs are",
          "// one answer.",
          `const given = (subject: string, key: ${names.keyType}): boolean => {`,
          `const record = records.get(${asHeld(resource.key, "key")});`,
          "",
          "return record !== undefined && shown(subject, record);",
          "};",
          "",
        ]
      : []),
  ];
};

/**
 * The function inside the memory repository that finds what points at a
 * record: this resource's own records first, then the app's others, asked
 * through what the repository was handed.
 */
const referrerFunction = (resource: Resource, names: ServerNames): readonly string[] => {
  const key = access("record", resource.key.name);
  const others = asksOthers(resource).pointedAt ? "options.pointedAt?.(id)" : "undefined";
  const chain = resource.referencedBy
    .filter((referrer) => referrer.from.name === resource.name)
    .reduceRight(
      (rest, referrer) =>
        // Its own key apart: a record that points at itself is removed, as a
        // database removes a row that only itself holds.
        `[...records.values()].some((record) => ${access("record", referrer.field)} === id && ${key} !== id) ? { resource: ${quote(referrer.from.name)}, field: ${quote(referrer.field)} } : ${rest}`,
      others,
    );

  return pinned(resource)
    ? [
        "// What a database's foreign keys ask of a remove: that no record holds the",
        "// key of the one that goes. Answers the first thing found that does.",
        `const referrer = (id: ${names.keyType}): ${names.referrerType} | undefined =>`,
        `  ${chain};`,
        "",
      ]
    : [];
};

/** What the app's other in-memory repositories ask of this one, as members. */
const askedMembers = (resource: Resource, kept: Kept | undefined): readonly string[] => [
  ...(pointedAtByOthers(resource)
    ? // One or the other, never both: beside `seenBy`, a `has` would answer
      // anybody what `seenBy` is there to keep from them.
      kept?.read !== undefined
      ? ["seenBy: given,"]
      : [`has: (key) => records.has(${asHeld(resource.key, "key")}),`]
    : []),
  ...(outward(resource).length > 0
    ? ["pointing: (field, key) => [...records.values()].some((record) => record[field] === key),"]
    : []),
];

/** The type of the in-memory repository where the app's other ones ask it anything. */
const memoryType = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] =>
  asked(resource)
    ? [
        "/**",
        ` * The in-memory repository, and what the app's other ones ask of it. A database`,
        " * holds one table to another by a foreign key. Here each repository asks the",
        " * next, and the app's `memoryRepositories` is what puts the questions to them.",
        " */",
        `export type ${names.memoryRepositoryType} = ${names.repositoryType} &`,
        "  Readonly<{",
        ...(pointedAtByOthers(resource)
          ? kept?.read !== undefined
            ? [
                "/**",
                ` * Whether there is ${withArticle(nounOf(resource))} with this key that the caller is given. There is`,
                " * no asking whether there is one at all: to a caller who is not given it,",
                " * there is not.",
                " */",
                `seenBy: (subject: string, key: ${names.keyType}) => boolean;`,
              ]
            : [
                `/** Whether there is ${withArticle(nounOf(resource))} with this key. */`,
                `has: (key: ${names.keyType}) => boolean;`,
              ]
          : []),
        ...(outward(resource).length > 0
          ? [
              `/** Whether ${withArticle(nounOf(resource))} holds this key in the field. */`,
              `pointing: (field: ${outward(resource)
                .map((reference) => quote(reference.field))
                .join(" | ")}, key: unknown) => boolean;`,
            ]
          : []),
        "  }>;",
        "",
      ]
    : [];

/** The members of the memory repository's options that ask the app's other repositories. */
const askingOptions = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const asking = asksOthers(resource, kept);
  const seen = seenOfOthers(resource, kept);

  return [
    ...(seen.length > 0
      ? [
          "/**",
          " * Whether a caller is given the record with a key, for each field that holds",
          " * the key of a record not every caller is given. Not optional, and neither is",
          " * any field of it: left out, every caller would be given every record these",
          " * fields name, and nothing would say so. A repository made by itself hands",
          " * in the answer it wants, and `() => false` gives nobody anything.",
          " */",
          `seen: Readonly<{ ${seen
            .map(
              (reference) =>
                `${keyText(reference.field)}: (subject: string, key: ${keyTypeText(reference.to)}) => boolean;`,
            )
            .join(" ")} }>;`,
        ]
      : []),
    ...(asking.holds.length > 0
      ? [
          "/**",
          " * Whether there is a record with a key, for each field that holds the key of",
          " * another resource's: what a foreign key asks. A field left out is not asked",
          " * about.",
          " */",
          `holds?: Readonly<{ ${asking.holds
            .map(
              (reference) =>
                `${keyText(reference.field)}?: (key: ${keyTypeText(reference.to)}) => boolean;`,
            )
            .join(" ")} }>;`,
        ]
      : []),
    ...(asking.pointedAt
      ? [
          "/**",
          " * What among the other resources' records holds a key, asked before the",
          " * record with it is removed. Left out, nothing is asked.",
          " */",
          `pointedAt?: (key: ${names.keyType}) => ${names.referrerType} | undefined;`,
        ]
      : []),
  ];
};

/** The letters `CONTAINS` folds, and what each is folded to, in the same order. */
const CAPITALS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const SMALL = "abcdefghijklmnopqrstuvwxyz";

// Exhaustive on purpose: a new kind of filter has to say what TypeScript calls it.
const FILTER_TYPES: Readonly<Record<FilterKind, string>> = {
  text: "string",
  boolean: "boolean",
  integer: "number",
  uuid: "string",
};

/**
 * Whether a record holds the value a filter asks for, as an expression over
 * what the record holds and what was asked.
 *
 * Exact equality for three kinds, which is what a database's `=` is for them.
 * A uuid is folded on both sides first: a `uuid` column compares the number,
 * so the same uuid in capitals is equal there, and `===` on the two spellings
 * would say it is not. Both sides, and not only the record's: the handlers ask
 * in lower case, and a repository is also called by whatever else holds one.
 */
// Exhaustive on purpose: a new kind of filter has to say what "holds" means for it.
const FILTER_HOLDS: Readonly<Record<FilterKind, (held: string, asked: string) => string>> = {
  text: (held, asked) => `${held} === ${asked}`,
  boolean: (held, asked) => `${held} === ${asked}`,
  integer: (held, asked) => `${held} === ${asked}`,
  uuid: (held, asked) => `${held}?.toLowerCase() === ${asked}.toLowerCase()`,
};

/**
 * What an end of a range is, to TypeScript. A day and a point in time are
 * their ISO text, and not a `Date`, whatever the record holds its own as: it
 * is the text a query carries, so a client writes an end of a range into a
 * URL as it has it, and a repository is asked in the one spelling the
 * handlers read.
 */
// Exhaustive on purpose: a new kind of range has to say what TypeScript calls an end of one.
const RANGE_TYPES: Readonly<Record<RangeKind, string>> = {
  integer: "number",
  number: "number",
  date: "string",
  instant: "string",
};

/**
 * Whether a record is in one range, as an expression over `record` and
 * `filter`.
 *
 * A whole number and a fraction compare as numbers. A day compares as its ISO
 * text, which is in the calendar's order for every year a record can hold. A
 * point in time compares as the millisecond it is at, both the record's and
 * the range's: text would be told apart by how many digits each happened to
 * be written with, and a `Date` has no text.
 */
const inRange = ({ name, kind, from, to }: RangeField): string => {
  const held = access("record", name);
  const least = access("filter", from);
  const most = access("filter", to);

  // No `default` arm: a new kind of range has to say what it is compared by.
  switch (kind) {
    case "integer":
    case "number":
    case "date":
      return `within(${held}, ${least}, ${most})`;
    case "instant":
      return `within(momentOf(${held}), momentOf(${least}), momentOf(${most}))`;
  }
};

/**
 * The question the in-memory list asks of each record. Nothing for a resource
 * whose list nothing narrows: its list query has no `filter` to carry, so
 * there is no member here for a caller to wonder about.
 *
 * "Holds" is exact equality, which is what a database's `=` is for a filter's
 * three kinds of value, and a range is a database's `>=` and `<=`. A record
 * that leaves the field out, or holds null, holds no value at all: `=` never
 * matches a NULL, and nothing is at least or at most one. What a field's text
 * contains is `CONTAINS`'s rule, which a database is asked with `translate`
 * and `strpos`, and which is written out here rather than left to a method of
 * a string's: none of them folds A to Z and nothing else.
 */
const filterFunctions = (resource: Resource, names: ServerNames): readonly string[] => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource);
  const searched = containsFields(resource);
  // What `within` is given, for the kinds of range this resource has and no
  // others: a comparison of text in a module with no day to compare is a
  // branch nothing reaches.
  const compared = [
    ...(ranges.some(({ kind }) => RANGE_TYPES[kind] === "number" || kind === "instant")
      ? ["number"]
      : []),
    ...(ranges.some(({ kind }) => kind === "date") ? ["string"] : []),
  ].join(" | ");

  return !narrowsList(resource)
    ? []
    : [
        ...(ranges.length === 0
          ? []
          : [
              "/**",
              " * Whether what a record holds is in a range: at least `from` and at most",
              " * `to`, each of them where it was given, and both of them in the range. A",
              " * record that holds nothing there is in no range, as in a database, where",
              " * nothing is at least or at most a blank. A `from` above its `to` is not",
              " * an error: it is the range nothing is in.",
              " */",
              "const within = (",
              `  held: ${compared} | null | undefined,`,
              `  from: ${compared} | undefined,`,
              `  to: ${compared} | undefined,`,
              "): boolean =>",
              "  (from === undefined && to === undefined) ||",
              "  (held !== null &&",
              "    held !== undefined &&",
              "    (from === undefined || held >= from) &&",
              "    (to === undefined || held <= to));",
              "",
            ]),
        ...(searched.length === 0
          ? []
          : [
              "/**",
              " * Text with the letters A to Z in lower case and nothing else changed, each",
              " * capital put in the place of its small letter as a database's `translate` is",
              " * told to. Not a string's own lower-casing, which folds far more than that, and",
              " * not as Rust folds it: A to Z is the part all of them agree on.",
              " */",
              "const folded = (text: string): string =>",
              `  text.replace(/[A-Z]/g, (letter) => ${tsString(SMALL)}[${tsString(CAPITALS)}.indexOf(letter)] ?? letter);`,
              "",
              "/**",
              " * Whether what a record holds contains the text asked, A to Z in either case",
              " * and nothing else folded: a run of the same code points, anywhere in it. A",
              " * record that holds nothing there contains nothing, and empty text is in",
              " * every text. Nothing in the asked text is a pattern.",
              " */",
              "const contains = (held: string | null | undefined, asked: string | undefined): boolean =>",
              "  asked === undefined ||",
              "  (held !== null && held !== undefined && folded(held).includes(folded(asked)));",
              "",
            ]),
        "/**",
        ...(filters.length === 0
          ? [
              " * Whether a record is in every range a list was narrowed to. A record that",
              " * leaves the field out is in none, as in a database, where nothing is at least",
              " * or at most a blank.",
            ]
          : [
              " * Whether a record holds every value a list was narrowed to. Exactly that",
              " * value: a record that leaves the field out holds none, as in a database, where",
              " * nothing is equal to a blank.",
              ...(filters.some(({ kind }) => kind === "uuid")
                ? [
                    " * A uuid is equal to the same uuid in any case, as in a database, which",
                    " * compares the number it is: both are put in lower case first.",
                  ]
                : []),
              ...(ranges.length === 0
                ? []
                : [" * And whether it is in every range the list was narrowed to, likewise."]),
              ...(searched.length === 0
                ? []
                : [
                    ` * And whether its text contains what each \`${CONTAINS}\` asks, likewise: a`,
                    " * record that holds nothing there contains nothing.",
                  ]),
            ]),
        " */",
        "const holds =",
        `  (filter: ${names.filterType}) =>`,
        `  (record: ${names.recordType}): boolean =>`,
        `  ${[
          ...filters.map(
            ({ name, kind }) =>
              `(${access("filter", name)} === undefined || ${FILTER_HOLDS[kind](access("record", name), access("filter", name))})`,
          ),
          ...ranges.map(inRange),
          ...searched.map(
            ({ name, parameter }) =>
              `contains(${access("record", name)}, ${access("filter", parameter)})`,
          ),
        ].join(" && ")};`,
        "",
      ];
};

/**
 * The filter's declaration, beside the list query that carries it.
 *
 * Exported with the two below for the types module (`emit-types.ts`), which
 * declares the same three for a browser: one function writes each, so the
 * type a client is compiled against cannot come to differ from the one the
 * routes read a query into.
 */
export const filterType = (resource: Resource, names: ServerNames): readonly string[] => {
  const filters = filterFields(resource);
  const ranges = rangeFields(resource);
  const searched = containsFields(resource);

  return !narrowsList(resource)
    ? []
    : [
        "/**",
        ...(filters.length === 0
          ? [" * What a list is narrowed to. A member left out here narrows nothing."]
          : [
              " * What a list is narrowed to: the records that hold exactly these values. A",
              " * field left out here narrows nothing.",
              ...(filters.some(({ kind }) => kind === "uuid")
                ? [" * A uuid is the same value in any case: it is compared as the number it is."]
                : []),
            ]),
        ...(ranges.length === 0
          ? []
          : [
              " *",
              ` * A member that ends \`${RANGE_FROM}\` or \`${RANGE_TO}\` is an end of a range: the least a record`,
              " * may hold in the field named before it, or the most, that value included. A",
              " * day is its ISO text (`2030-01-21`), and a point in time is its ISO text in",
              " * UTC (`2030-01-21T09:30:00.000Z`), compared to the millisecond. A record",
              " * that holds nothing in the field is in no range.",
            ]),
        ...(searched.length === 0
          ? []
          : [
              " *",
              ` * A member that ends \`${CONTAINS}\` is text the field named before it contains:`,
              " * the letters A to Z in either case and nothing else folded, anywhere in it.",
              " * A record that holds nothing in the field contains nothing, and empty text",
              " * is in every record that holds some.",
            ]),
        " */",
        `export type ${names.filterType} = Readonly<{ ${[
          ...filters.map(({ name, kind }) => `${keyText(name)}?: ${FILTER_TYPES[kind]};`),
          ...ranges.flatMap(({ kind, from, to }) =>
            [from, to].map((parameter) => `${keyText(parameter)}?: ${RANGE_TYPES[kind]};`),
          ),
          ...searched.map(({ parameter }) => `${keyText(parameter)}?: string;`),
        ].join(" ")} }>;`,
        "",
      ];
};

const quote = (value: string): string => tsString(value);

/** The sort's declaration, beside the list query that carries it. */
export const sortType = (resource: Resource, names: ServerNames): readonly string[] => [
  "/**",
  " * What a list is in order of: one field, smallest first, or largest first with",
  " * `descending`. Records that are equal in it come in the order of their keys,",
  " * and a record that holds nothing in it comes after every record that does,",
  " * whichever way the rest are going.",
  " */",
  `export type ${names.sortType} = Readonly<{ by: ${sortFields(resource)
    .map(({ name }) => quote(name))
    .join(" | ")}; descending?: boolean }>;`,
  "",
];

/**
 * A place's declaration, beside the list query that carries one.
 *
 * It is a record cut down, and typed as one: its key, and each field an order
 * reads where the record holds something there. That is what lets the
 * in-memory list ask which records follow a place with the very comparison it
 * sorts by, a place on one side and a record on the other, and not with a
 * second statement of the order that could come to differ from the first.
 */
export const placeType = (resource: Resource, names: ServerNames): readonly string[] => {
  const held = placeHeldFields(resource).map(({ name }) => name);
  const key = `Pick<${names.recordType}, ${quote(resource.key.name)}>`;

  return [
    "/**",
    " * A place in a list: the record a page ended at, cut down to what the list's",
    " * order reads of it. Its key, always, and what it holds in the field the list",
    ...(ownOrderFields(resource).length === 0
      ? [" * is sorted by. A field left out is one the record holds nothing in, or one"]
      : [
          " * is sorted by, or for the list's own order, in each stamp of when it was",
          " * made. A field left out is one the record holds nothing in, or one",
        ]),
    " * the order does not read.",
    " *",
    " * The records that follow a place are the ones the order puts after it, and",
    " * the record it was cut from need not still be there: a place is compared as",
    " * a record is. So a list read from one place to the next shows once every",
    " * record that was there throughout. One written meanwhile is shown where the",
    " * order puts it after the place reached, and not where it puts it before.",
    " */",
    `export type ${names.placeType} = Readonly<${
      held.length === 0
        ? key
        : `${key} & Partial<Pick<${names.recordType}, ${held.map((name) => quote(name)).join(" | ")}>>`
    }>;`,
    "",
  ];
};

/**
 * What the list query's comment says of `limit` and of who asks with a
 * place: formation's own routes ask for a record more than a page where the
 * list has a cursor, and never with a place where it has none.
 */
const limitNote = (resource: Resource): readonly string[] =>
  cursorOrders(resource).kind === "none"
    ? [
        " * `limit` is how many records to return. Formation's own routes never ask",
        " * with `after` here: this list has no cursor, since its key is text of no",
        " * length one has room for. A place is for code that calls this itself.",
      ]
    : [
        " * `limit` is how many records to return, which is not always the page a caller",
        " * asked for: formation's own routes ask for one more than a page shows, and",
        " * that it came back is how they know a page follows.",
      ];

/**
 * Whose routes a page is answered by: formation's own, in either language,
 * or those of an API somebody else wrote and a client was made for
 * (`heldElsewhere`). A page type has to be told, because what it says of a
 * cursor is formation's own rule about its own cursors, and an adopted API's
 * page was once declared, and explained, by a rule that API does not use.
 */
export type PageRoutes = "ours" | "adopted";

// Said, and not mended: one statement that reads both would hand a
// record's columns over as JSON, which is not how any other statement of
// the Postgres repository reads them, and a page asked for again a moment
// later differs by the same writes whatever is done here.
const PAGE_NOTE: readonly string[] = [
  " * One slice, with the count of the records it was taken from, so a caller can",
  " * page. A repository may read the two apart, and the Postgres one does, in two",
  " * statements: a record stored or deleted between them is counted and not",
  " * listed, or listed and not counted. The total says how far a list goes, and",
  " * is not a number to settle anything by.",
  " *",
];

/**
 * What the page's comment says of `next` beside formation's own routes: when
 * they answer one, by which orders have a cursor (`cursorOrders`).
 */
const nextNote = (resource: Resource): readonly string[] => {
  // No `default` arm: a new case of which orders have a cursor has to say
  // when a page has a `next`.
  switch (cursorOrders(resource).kind) {
    case "every":
      return [
        " * `next`, where there is one, is a cursor: where the page after this one",
        " * starts, to be handed back as `after`. Formation's own routes answer one",
        " * exactly when a record follows this page in the order the list is in. They",
        " * make it, from the last record of the page, and a repository answers a page",
        " * without one.",
      ];
    case "some":
      return [
        " * `next`, where there is one, is a cursor: where the page after this one",
        " * starts, to be handed back as `after`. Formation's own routes answer one",
        " * exactly when a record follows this page in an order that has a cursor, and",
        " * never under a `sort` by a field of long text, which has none: there a page",
        " * says nothing of what follows it, and `total` says how far the list goes.",
        " * The routes make it, from the last record of the page, and a repository",
        " * answers a page without one.",
      ];
    case "none":
      return [
        " * There is no `next`: this list has no cursor, since a cursor holds the key",
        " * and the key is text of no length a cursor has room for. It is read on by",
        " * `offset`, as far as `total`.",
      ];
  }
};

/**
 * A page's declaration: what a list answers with. Beside formation's own
 * routes it has a `next` to say where the list has a cursor in some order
 * (`cursorOrders`), and none where it has not: a client is typed by this, and
 * a `next` that never comes is one somebody waits for.
 *
 * For an adopted API it is the one page its client builds, whatever the key
 * is. Nothing here knows how that API pages or what it counts (the client's
 * own `pageIn` says what its `total` is), and its client asks it by
 * `offset`, so the comment says that and no more.
 */
export const pageType = (
  resource: Resource,
  names: ServerNames,
  routes: PageRoutes,
): readonly string[] =>
  routes === "adopted"
    ? [
        "/**",
        " * A page of the list, as the client beside this builds one. That client reads",
        " * the list on by `offset`.",
        " */",
        `export type ${names.pageType} = Readonly<{ items: readonly ${names.recordType}[]; total: number }>;`,
        "",
      ]
    : [
        "/**",
        ...PAGE_NOTE,
        ...nextNote(resource),
        " */",
        `export type ${names.pageType} = Readonly<{ items: readonly ${names.recordType}[]; total: number${
          cursorOrders(resource).kind === "none" ? "" : "; next?: string"
        } }>;`,
        "",
      ];

/**
 * Whether a create needs something only the app can give: a read-only field
 * every record must have, that is neither the key nor a timestamp and has no
 * default to fill it (`suppliedFields`). The schema does not say where its
 * value comes from, so the repository asks its caller: one function, typed to
 * return exactly those fields.
 */
export const needsManaged = (resource: Resource): boolean =>
  supports(resource, "create") && suppliedFields(resource).length > 0;

/**
 * The input fields that have two ways to be blank: left out, or null.
 *
 * To a schema those are different values. To storage they are not: a SQL
 * column has one NULL, so a database reads both back the same way. If the
 * in-memory repository kept the distinction, the routes would answer
 * differently depending on which repository they were handed, which is the one
 * thing the contract exists to prevent. So the contract picks: such a field is
 * stored left out, by every implementation.
 *
 * "Or null" is asked of the resource (`holdsNull`), not read off `nullable`.
 * A field with no type is validated as anything, null included, and the IR
 * never calls it nullable: read off the flag, an optional one sent as null was
 * kept as null here and left out by a database.
 *
 * A field the validator always fills (`.nullable().default(null)`) is not one
 * of them, though a client may leave it out or send null: by the time it is
 * stored it has a value, and its one blank is the null the record's type
 * requires it to hold. Leaving it out would not even compile.
 */
const twoBlanks = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter((field) => !requiredInRecord(field) && holdsNull(field));

/**
 * The input fields a record holds as ISO date-time text. A database keeps an
 * instant, not the text it arrived as, and reads it back in one spelling; so
 * these are respelled on the way in (see the emitted `asStored`). A date
 * without a time has one spelling already, and a `Date` object has none.
 */
const instants = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter(
    (field) =>
      field.shape.kind === "date" && field.shape.encoding === "iso-string" && field.shape.time,
  );

const holdsUuids = (field: FieldNode): boolean =>
  (field.shape.kind === "string" && field.shape.format === "uuid") ||
  (field.shape.kind === "array" &&
    field.shape.of.kind === "string" &&
    field.shape.of.format === "uuid");

/**
 * The input fields a record holds as a uuid, or as a list of them, the key
 * apart (a repository settles its key where it mints or looks it up).
 *
 * A uuid is a number, and its letters are digits. A database keeps the number
 * and hands it back in lower case, whatever case it was sent in. Held here as
 * it arrived, a record created with `ABCDEF12-...` read back in capitals from
 * memory and in lower case from a table: the first difference a comparison of
 * two repositories found that no case written by hand had looked for.
 *
 * Only a record's own fields. A uuid deeper down is text inside a document,
 * and is kept as the text it is by a database too.
 */
const uuids = (resource: Resource): readonly FieldNode[] =>
  inputFields(resource).filter(
    (field) => fieldName(field) !== resource.key.name && holdsUuids(field),
  );

const writes = (resource: Resource): boolean =>
  supports(resource, "create") || supports(resource, "update");

/** Whether an input has to be reshaped at all before it is a record's fields. */
const settles = (resource: Resource): boolean =>
  writes(resource) &&
  twoBlanks(resource).length + instants(resource).length + uuids(resource).length > 0;

/** The module-level helper that puts a uuid in the case a database returns it in. */
const uuidFunctions = (resource: Resource): readonly string[] =>
  !writes(resource) || uuids(resource).length === 0
    ? []
    : [
        "/**",
        " * A uuid as a database hands it back: in lower case, whatever case it was sent",
        " * in. A list of them, each. A blank is left alone.",
        " */",
        "const lowered = <T>(value: T): T =>",
        `  typeof value === "string"`,
        "    ? (value.toLowerCase() as T & string)",
        "    : Array.isArray(value)",
        "      ? (value.map((item: unknown) => lowered(item)) as T)",
        "      : value;",
        "",
      ];

/** The module-level helpers that respell a date-time, when a field needs it. */
const instantFunctions = (resource: Resource): readonly string[] =>
  !writes(resource) || instants(resource).length === 0
    ? []
    : [
        "const SUB_SECOND = /\\.\\d+/;",
        "",
        "/**",
        " * A date-time as a database reads it back: in UTC, to the millisecond, however",
        " * it was spelled when it was sent (`10:00:00Z`, `.123456Z`, `+01:00`).",
        " *",
        " * Postgres keeps microseconds, rounding to them, and its repository selects the",
        " * first three digits of what was kept. So the fraction is rounded to",
        " * microseconds here too, before the milliseconds are taken: cutting at the",
        " * third digit would part ways with a database on `.1239995`.",
        " *",
        " * Text that is no date-time is left as it is. Nothing here throws.",
        " */",
        "const asStored = (text: string): string => {",
        'const micros = Math.round(Number(`0${SUB_SECOND.exec(text)?.[0] ?? ".0"}`) * 1_000_000);',
        "const stored = new Date(",
        '  Date.parse(text.replace(SUB_SECOND, "")) + Math.floor(micros / 1000),',
        ");",
        "",
        "return Number.isNaN(stored.getTime()) ? text : stored.toISOString();",
        "};",
        "",
        "/** `asStored`, for a field typed as its schema types it: text is respelled, a blank left alone. */",
        "const instant = <T>(value: T): T =>",
        `  typeof value === "string" ? (asStored(value) as T & string) : value;`,
        "",
      ];

/** The module-level function that turns an input into what a record holds of it. */
/**
 * What `settled` gives back: the input, with one difference. A blank field the
 * schema states a default for is always there in the input, because the
 * validator fills it in when a body leaves it out, and it is still not always
 * there in the record: sent as null, it is the record's blank, and left out.
 * Typed as the input, the function would promise a field it has just dropped,
 * and the compiler says so.
 */
const settledType = (blanks: readonly FieldNode[], names: ServerNames): string => {
  const filled = blanks.filter((field) => field.optional && statedDefault(field) !== undefined);
  const keys = filled.map((field) => quote(fieldName(field))).join(" | ");

  return filled.length === 0
    ? names.inputType
    : `Omit<${names.inputType}, ${keys}> & Partial<Pick<${names.inputType}, ${keys}>>`;
};

const settledFunction = (resource: Resource, names: ServerNames): readonly string[] => {
  const blanks = twoBlanks(resource);
  const moments = instants(resource);
  const numbers = uuids(resource);
  // The fields a record holds otherwise than they arrived, and how each is
  // made into what it holds. No field is both.
  const respelled = [...moments, ...numbers];
  const held = (field: FieldNode, value: string): string =>
    moments.includes(field)
      ? `instant(${value})`
      : numbers.includes(field)
        ? `lowered(${value})`
        : value;
  const source = blanks.length === 0 ? "input" : "rest";

  return !settles(resource)
    ? []
    : [
        "/**",
        " * An input as a record holds it, which is as a database would read it back.",
        ...(blanks.length > 0
          ? [
              " *",
              " * Storage has one blank. A field that may be left out or null means the same",
              " * thing either way, and a record holds it left out: that is what a database,",
              " * with its single NULL, reads back.",
            ]
          : []),
        ...(moments.length > 0
          ? [
              " *",
              " * A date-time is an instant, not the text it arrived as: it is held in the one",
              " * spelling a database returns.",
            ]
          : []),
        ...(numbers.length > 0
          ? [
              " *",
              " * A uuid is a number, not the letters it arrived as: it is held in lower case,",
              " * which is how a database returns one.",
            ]
          : []),
        " */",
        ...(blanks.length === 0
          ? [`const settled = (input: ${names.inputType}): ${names.inputType} => ({`]
          : [
              `const settled = (input: ${names.inputType}): ${settledType(blanks, names)} => {`,
              `const { ${blanks.map((field, index) => `${keyText(fieldName(field))}: blank${index}`).join(", ")}, ...rest } = input;`,
              "",
              "return {",
            ]),
        `...${source},`,
        ...respelled
          .filter((field) => !blanks.includes(field))
          .map((field) => {
            const name = fieldName(field);
            const value = access(source, name);

            // Under `exactOptionalPropertyTypes` a field a record may lack
            // cannot be written as `undefined`: it is written or it is not.
            return requiredInRecord(field)
              ? `${keyText(name)}: ${held(field, value)},`
              : `...(${value} === undefined ? {} : { ${keyText(name)}: ${held(field, value)} }),`;
          }),
        ...blanks.map(
          (field, index) =>
            `...(blank${index} === null || blank${index} === undefined ? {} : { ${keyText(fieldName(field))}: ${held(field, `blank${index}`)} }),`,
        ),
        ...(blanks.length === 0 ? ["});"] : ["};", "};"]),
        "",
      ];
};

/** `...input`, or the input as a record holds it. */
const spreadInput = (resource: Resource): string =>
  settles(resource) ? "...settled(input)," : "...input,";

/**
 * The current time as the field stores it. `now` is bound once per write, so
 * a record's created and updated stamps are the same instant on create rather
 * than a millisecond apart.
 */
const stampOf = (field: FieldNode): string =>
  field.shape.kind === "date" && field.shape.encoding === "date-object"
    ? "now"
    : field.shape.kind === "date" && !field.shape.time
      ? "now.toISOString().slice(0, 10)"
      : "now.toISOString()";

const stamps = (entries: readonly ManagedField[]): readonly string[] =>
  entries.map((entry) => `${keyText(entry.name)}: ${stampOf(entry.field)},`);

/**
 * A server-owned field's default as a literal, for the fields a create fills
 * from one. The resource decides both the list and the values, and the table
 * declares its column defaults from the same decision, so a record is filled
 * alike in memory and in a database. Before this, a database filled such a
 * field and this repository left it out, and for an authored schema (whose
 * record type requires it) did not compile.
 */
const defaults = (resource: Resource): readonly string[] =>
  defaultedFields(resource).map((entry) => `${keyText(entry.name)}: ${jsonText(entry.value)},`);

/**
 * Copies a server-owned value from the stored record onto its replacement.
 * One a record may lack is spread in only when present: under
 * `exactOptionalPropertyTypes` an absent key and a key holding `undefined`
 * are different things, and only the first is allowed.
 *
 * "May lack" is asked of the record, not of the request: a field an authored
 * validator always fills is required by the record's type, and spreading it
 * conditionally would make it optional there.
 */
const carried = (entry: ManagedField): string =>
  requiredInRecord(entry.field)
    ? `${keyText(entry.name)}: ${access("existing", entry.name)},`
    : `...(${access("existing", entry.name)} === undefined ? {} : { ${keyText(entry.name)}: ${access("existing", entry.name)} }),`;

/**
 * Whether the repository numbers its own records. It then counts, in a
 * variable, and does not work the next number out from the records it holds:
 * a database's identity column never hands a number out twice, and "one more
 * than the highest stored" hands the newest record's number out again as soon
 * as that record is deleted. (It also spread every key into one `Math.max`
 * call, which is a `RangeError` at a couple of hundred thousand records.)
 */
const numbers = (resource: Resource): boolean =>
  supports(resource, "create") &&
  resource.key.mintedBy === "server" &&
  resource.key.type === "integer";

// No `default` arm: a new key type has to say how the in-memory store mints it.
const mintOf = (resource: Resource): string => {
  switch (resource.key.type) {
    case "uuid":
    case "string":
      return "crypto.randomUUID()";
    // The counter, moved on by the statement before the record is built.
    case "integer":
      return "numbered.last";
  }
};

/**
 * Whether the client mints a uuid. Its letters carry no case, so the same key
 * sent in another case is the same key: a database's uuid column answers a
 * second create with a conflict and returns the key in lower case. A `Map`
 * keyed by the text as sent held two records.
 */
const mintsUuid = (resource: Resource): boolean =>
  resource.key.mintedBy === "client" && resource.key.type === "uuid";

// ---- The order of a list ----------------------------------------------------

/**
 * Whether a sort compares its field as text. The rest compare as numbers: a
 * number is one, a point in time is the milliseconds it is at, and false and
 * true are 0 and 1.
 */
// Exhaustive on purpose: a new kind of sort has to say which it is.
const SORTS_AS_TEXT: Readonly<Record<SortKind, boolean>> = {
  text: true,
  uuid: true,
  date: true,
  number: false,
  boolean: false,
  instant: false,
};

/**
 * What a record holds in a field, as the text or the number two records are
 * compared by, and `undefined` where it holds nothing.
 *
 * A uuid goes in lower case, which is the one spelling whose order is the
 * order of the number a `uuid` column compares. A day is its ISO text, which
 * is in the calendar's order for every year a record can hold. A point in
 * time is a number and not its text: text would put `+010000-01-01` before
 * year 2000, and a `Date` has no text to compare.
 *
 * What it is read off is a place (`placeType`), which a record is one of and
 * which may leave out any field but the key. So only the key is read as
 * always there (`whole`), whatever the schema requires of a record.
 */
const sortKey = ({ name, kind, blank }: SortField, whole: boolean): string => {
  const held = access("record", name);

  // No `default` arm: a new kind of sort has to say what it is compared by.
  switch (kind) {
    case "text":
    case "number":
    case "date":
      // Left out, it is already `undefined`: only a null has to be made one.
      return blank ? `${held} ?? undefined` : held;
    case "uuid":
      return whole ? `${held}.toLowerCase()` : `${held}?.toLowerCase()`;
    case "boolean":
      return whole
        ? `Number(${held})`
        : `typeof ${held} === "boolean" ? Number(${held}) : undefined`;
    case "instant":
      return `momentOf(${held})`;
  }
};

/** Two records' keys, compared the way the database adapter's `order by` compares them. */
const keyOrder = (resource: Resource): string => {
  const left = access("left", resource.key.name);
  const right = access("right", resource.key.name);

  // No `default` arm: a new key type has to say what order its values are in.
  switch (resource.key.type) {
    // Held in lower case, where the order of the text is the order of the
    // number a database compares.
    case "uuid":
      return `(${left} < ${right} ? -1 : ${left} > ${right} ? 1 : 0)`;
    case "integer":
      return `${left} - ${right}`;
    case "string":
      return `byCodePoint(${left}, ${right})`;
  }
};

/**
 * The comparison a list is sorted by, and what it needs.
 *
 * It is the database adapter's `order by`, restated: oldest first where the
 * record says when it was created, then by key. A `Map` lists in the order
 * things were put into it, which is a third order: for the commonest resource
 * of all, a uuid key and no timestamp, the same GET came back in the order of
 * creation here and in the order of random keys from a database.
 *
 * A stamp here is to the millisecond, so records made within one are in key
 * order. A Postgres server keeps a stamp to the microsecond, and its
 * repository orders by it cut to the millisecond (`listOrder` in
 * `@formationjs/db-postgres`), so they are in key order there too. The
 * emitted comment says what that means for a test that creates three records
 * in a row and expects them back in that row.
 */
const orderFunctions = (resource: Resource, names: ServerNames): readonly string[] => {
  const created = managedWith(resource, "created-at");
  const sorts = sortFields(resource);
  const textual = sorts.some(({ kind }) => SORTS_AS_TEXT[kind]);
  const numeric = sorts.some(({ kind }) => !SORTS_AS_TEXT[kind]);
  // What a sort key is typed as, and how two of them compare, for the kinds
  // this resource has. Declared for those and no others: a comparison of text
  // in a module with no text to sort is a branch nothing reaches, and a
  // function nothing calls does not compile where this code lands.
  const keyType = [...(textual ? ["string"] : []), ...(numeric ? ["number"] : [])].join(" | ");
  const compared =
    textual && numeric
      ? [
          `typeof left === "string" && typeof right === "string"`,
          "  ? byCodePoint(left, right)",
          "  : Number(left) - Number(right);",
        ]
      : textual
        ? ["byCodePoint(left, right);"]
        : ["left - right;"];

  return !supports(resource, "list")
    ? []
    : [
        ...(created.length > 0
          ? [
              "/**",
              " * When a record was stamped, as a number to order by. One with no stamp sorts",
              " * last, as a null column does.",
              " */",
              "const stampedAt = (value: string | Date | null | undefined): number =>",
              "  value === null || value === undefined",
              "    ? Number.POSITIVE_INFINITY",
              "    : value instanceof Date",
              "      ? value.getTime()",
              "      : Date.parse(value);",
              "",
            ]
          : []),
        ...(resource.key.type === "string" || textual
          ? [
              "/**",
              " * Text in the order of its code points, which is the order a database gives it",
              ' * under `collate "C"`. Comparing with `<` would go by UTF-16 units, and those',
              " * put an emoji before some characters it comes after.",
              " */",
              "const byCodePoint = (left: string, right: string): number => {",
              "const a = [...left];",
              "const b = [...right];",
              "const at = a.findIndex((character, index) => character !== b[index]);",
              "",
              "// Nothing differs within `a`, so the shorter comes first; or the first",
              "// difference decides, and `b` running out there puts it first.",
              "return at === -1",
              "  ? a.length - b.length",
              "  : (a[at]?.codePointAt(0) ?? 0) - (b[at]?.codePointAt(0) ?? -1);",
              "};",
              "",
            ]
          : []),
        "/**",
        ` * The order a list is in: ${created.length > 0 ? "oldest first, then by key" : "by key"}. It is the order a`,
        " * database is asked for, so a page holds the same records whichever repository",
        " * the routes were given.",
        ...(created.length > 0
          ? [
              " *",
              " * A stamp is to the millisecond, so records made within the same one are told",
              " * apart by key and not by which came first. A test that needs them in the",
              " * order it made them should let a millisecond pass between two.",
            ]
          : []),
        " */",
        `const inOrder = (left: ${names.placeType}, right: ${names.placeType}): number =>`,
        `  ${[
          ...created.map(
            (entry) =>
              `stampedAt(${access("left", entry.name)}) - stampedAt(${access("right", entry.name)})`,
          ),
          keyOrder(resource),
        ].join(" || ")};`,
        "",
        // Read by a sort and by a range alike, so declared for either: a field
        // a list has a range of is not always one it can be sorted by.
        ...(sorts.some(({ kind }) => kind === "instant") ||
        rangeFields(resource).some(({ kind }) => kind === "instant")
          ? [
              "/**",
              " * A point in time as a number to order and compare by, and nothing for a",
              " * record that holds none. To the millisecond, which is as fine as a record",
              " * shows one.",
              " */",
              "const momentOf = (value: string | Date | null | undefined): number | undefined =>",
              "  value === null || value === undefined",
              "    ? undefined",
              "    : value instanceof Date",
              "      ? value.getTime()",
              "      : Date.parse(value);",
              "",
            ]
          : []),
        "/**",
        " * What a record holds in each field a list can be sorted by, as what two",
        ` * records are compared by: ${textual && numeric ? "text or a number" : textual ? "text" : "a number"}. Nothing, for a record that holds`,
        " * nothing there. Read off a place, which a record is one of, so that a place",
        " * and a record are compared as two records are.",
        " */",
        `const SORT_KEYS: Readonly<Record<${names.sortType}["by"], (record: ${names.placeType}) => ${keyType} | undefined>> = {`,
        ...sorts.map(
          (sort) =>
            `${keyText(sort.name)}: (record) => ${sortKey(sort, sort.name === resource.key.name)},`,
        ),
        "};",
        "",
        "/** Two of those, smallest first. */",
        `const compared = (left: ${keyType}, right: ${keyType}): number =>`,
        ...compared,
        "",
        "/**",
        " * The order a list is in when one was asked for. It is the order a database is",
        " * asked for, rule for rule:",
        " *",
        ...(textual ? [" * - text goes by code point, and not by any language's alphabet;"] : []),
        " * - a record that holds nothing in the field comes after every one that does,",
        " *   whichever way the rest are going;",
        " * - records that are equal in the field come in the order of their keys, smallest",
        " *   first both ways. A key is unique, so the order is total, and a list read a",
        " *   page at a time neither repeats a record nor skips one.",
        " */",
        "const sortedBy =",
        `  ({ by, descending = false }: ${names.sortType}) =>`,
        `  (left: ${names.placeType}, right: ${names.placeType}): number => {`,
        "const a = SORT_KEYS[by](left);",
        "const b = SORT_KEYS[by](right);",
        "",
        "return (",
        "(a === undefined || b === undefined",
        "  ? Number(a === undefined) - Number(b === undefined)",
        "  : descending",
        "    ? compared(b, a)",
        `    : compared(a, b)) || ${keyOrder(resource)}`,
        ");",
        "};",
        "",
      ];
};

/**
 * How many times a revise asks `change` before it gives up. A revise writes
 * only over the record `change` was shown. When another write got there first
 * it starts again from what is held now, and under steady writes to one record
 * that could go on. Five is far more than two clients colliding needs.
 */
export const REVISE_ATTEMPTS = 5;

/**
 * The two types a revise is written in. They are the repository's because the
 * repository is what makes a revise whole: it shows `change` a record and
 * writes what `change` made of it over that record and no other.
 */
const reviseTypes = (resource: Resource, names: ServerNames): readonly string[] =>
  supports(resource, "update")
    ? [
        "/**",
        " * What a revise is handed to decide with: a function from the record as it is",
        " * held to what to write in its place, or to why nothing is written. It can be",
        " * asked more than once, so it must decide from what it is shown and nothing",
        " * it remembers.",
        " */",
        `export type ${names.changeType}<${names.refusalType}> = (`,
        `  current: ${names.recordType},`,
        ") => Promise<",
        `  | Readonly<{ kind: "write"; input: ${names.inputType} }>`,
        `  | Readonly<{ kind: "refuse"; refusal: ${names.refusalType} }>`,
        ">;",
        "",
        "/**",
        " * What a revise came to. `contended` is a record that was written to, by",
        " * someone else, every time this one was about to be: nothing was written.",
        " */",
        `export type ${names.revisionType}<${names.refusalType}> =`,
        ...closed([
          `  | Readonly<{ kind: "revised"; record: ${names.recordType} }>`,
          `  | Readonly<{ kind: "refused"; refusal: ${names.refusalType} }>`,
          `  | Readonly<{ kind: "missing" }>`,
          `  | Readonly<{ kind: "contended" }>`,
          ...danglingVariant(resource, names),
          ...takenVariant(resource, names),
        ]),
        "",
      ]
    : [];

/**
 * The two types a remove is written in, which are a revise's over again: a
 * remove that is asked whether it may (the record has not changed since it was
 * read, say) has to be asked about the record that is then removed, and only
 * the repository can make those one step.
 */
const removeTypes = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  // Where a rule says whose a record is to delete, the rule is asked in
  // `parting` and nowhere else: of the record as it is held, which only the
  // repository has. A repository that never called it would delete for
  // anybody, and the type has to be one such a repository cannot be written
  // to. Taking the `?` off the parameter is not that: a function of fewer
  // parameters is still one of the type. So `removed` carries something only
  // `parting` hands out.
  const ruled = kept?.delete !== undefined;

  return supports(resource, "delete")
    ? [
        ...(ruled
          ? [
              "declare const leave: unique symbol;",
              "",
              "/**",
              ` * Leave for ${withArticle(nounOf(resource))} to go: what \`parting\` answers with when the record is its`,
              " * caller's to delete, and what a remove has to hand back to say the record is",
              " * gone. Whose a record is to delete is asked in `parting` and nowhere else, so",
              " * a remove that never asked has nothing to answer `removed` with, and does not",
              " * compile. The handlers make the one there is; a repository passes on what it",
              " * was given.",
              " *",
              " * That is all the type holds. A leave says that `parting` agreed, and not about",
              " * which record or when. To ask about the record as it is held, before anything",
              " * is deleted, to delete only the version that was shown, to delete nothing",
              " * where the answer is anything but `removed`, and to answer with the leave",
              " * given for that record and not one kept from another, are the repository's",
              " * to get right.",
              " */",
              `export type ${names.leaveType} = Readonly<{ [leave]: true }>;`,
              "",
            ]
          : []),
        "/**",
        " * What a remove may be handed to decide with: a function from the record as it",
        " * is held to whether it goes, or to why it stays. It can be asked more than",
        " * once, so it must decide from what it is shown and nothing it remembers.",
        " */",
        `export type ${names.partingType}<${names.refusalType}> = (`,
        `  current: ${names.recordType},`,
        ") => Promise<",
        ruled
          ? `  Readonly<{ kind: "remove"; leave: ${names.leaveType} }> | Readonly<{ kind: "refuse"; refusal: ${names.refusalType} }>`
          : `  Readonly<{ kind: "remove" }> | Readonly<{ kind: "refuse"; refusal: ${names.refusalType} }>`,
        ">;",
        "",
        "/**",
        " * What a remove came to. `contended` is a record that was written to, by",
        " * someone else, every time this one was about to go: it is still there.",
        " */",
        `export type ${names.removalType}<${names.refusalType}> =`,
        ...closed([
          ruled
            ? `  | Readonly<{ kind: "removed"; leave: ${names.leaveType} }>`
            : `  | Readonly<{ kind: "removed" }>`,
          `  | Readonly<{ kind: "refused"; refusal: ${names.refusalType} }>`,
          `  | Readonly<{ kind: "missing" }>`,
          `  | Readonly<{ kind: "contended" }>`,
          ...(pinned(resource)
            ? [`  | Readonly<{ kind: "referenced"; by: ${names.referrerType} }>`]
            : []),
        ]),
        "",
      ]
    : [];
};

/**
 * The in-memory remove. With nothing to ask, it removes. Asked, it is the
 * revise below over again: the record goes only if the map still holds the
 * very one `parting` was shown.
 *
 * Under a rule that says whose a record is to delete it is always asked, and
 * answers `removed` with the leave `parting` gave: see `removeTypes`.
 */
const removeMethod = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => [
  `remove: async <${names.refusalType}>(${asksWho(kept).remove ? "subject: string, " : ""}id: ${names.keyType}, parting${kept?.delete === undefined ? "?" : ""}: ${names.partingType}<${names.refusalType}>) => {`,
  `const attempt = async (left: number): Promise<${names.removalType}<${names.refusalType}>> => {`,
  "const current = records.get(id);",
  "",
  ...(kept?.read === undefined
    ? [`if (current === undefined) return { kind: "missing" };`]
    : [
        "// One the caller is not given is one there is not: `parting` is never shown it.",
        `if (current === undefined || !shown(subject, current)) return { kind: "missing" };`,
      ]),
  "",
  ...(kept?.delete === undefined ? ["if (parting !== undefined) {"] : []),
  "const parted = await parting(current);",
  "",
  `if (parted.kind === "refuse") return { kind: "refused", refusal: parted.refusal };`,
  "// Removed only if it is still the record `parting` was shown. Another write",
  "// while it was deciding put a different object here: it is asked again.",
  `if (records.get(id) !== current) return left > 1 ? attempt(left - 1) : { kind: "contended" };`,
  ...stillShown(kept),
  ...(kept?.delete === undefined ? ["}"] : []),
  "",
  ...(pinned(resource)
    ? [
        "// Asked last, as a database asks: a remove that was refused for another",
        "// reason is answered with that one.",
        "const by = referrer(id);",
        "",
        `if (by !== undefined) return { kind: "referenced", by };`,
        "",
      ]
    : []),
  "records.delete(id);",
  kept?.delete === undefined
    ? `return { kind: "removed" };`
    : `return { kind: "removed", leave: parted.leave };`,
  "};",
  "",
  "return attempt(ATTEMPTS);",
  "},",
];

/**
 * The in-memory revise. Between showing `change` a record and writing what it
 * made, `change` is awaited, and another request can be served meanwhile. So
 * the write happens only if the map still holds the very record that was
 * shown, which is one comparison: a replace puts a new object in its place.
 */
const reviseMethod = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => [
  `revise: async <${names.refusalType}>(${asksWho(kept).revise ? "subject: string, " : ""}id: ${names.keyType}, change: ${names.changeType}<${names.refusalType}>) => {`,
  `const attempt = async (left: number): Promise<${names.revisionType}<${names.refusalType}>> => {`,
  "const current = records.get(id);",
  "",
  ...(kept?.read === undefined
    ? [`if (current === undefined) return { kind: "missing" };`]
    : [
        "// One the caller is not given is one there is not: `change` is never shown it.",
        `if (current === undefined || !shown(subject, current)) return { kind: "missing" };`,
      ]),
  "",
  "const changed = await change(current);",
  "",
  `if (changed.kind === "refuse") return { kind: "refused", refusal: changed.refusal };`,
  "// Written only over the record `change` was shown. Another write while it was",
  "// deciding put a different object here, and what it decided is then about a",
  "// record that is gone: it is asked again, about the one held now.",
  `if (records.get(id) !== current) return left > 1 ? attempt(left - 1) : { kind: "contended" };`,
  ...stillShown(kept),
  "",
  replaces(kept, resource)
    ? "const written = await repository.update(id, changed.input);"
    : // Nothing is awaited between the comparison above and the write: no other
      // request is served in between, so what was asked about is what is written over.
      `const written = replace(${asksWho(kept).revise && (kept?.seen.length ?? 0) > 0 ? "subject, " : ""}id, changed.input);`,
  "",
  "// Whatever else a replace came to, a revise came to as well.",
  `return written.kind === "updated" ? { kind: "revised", record: written.record } : written;`,
  "};",
  "",
  "return attempt(ATTEMPTS);",
  "},",
];

const typeMembers = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): Readonly<Record<Operation, string>> => {
  const asks = asksWho(kept);
  // The caller's subject, first and required, in each method that is asked as
  // somebody (`asksWho`). Nothing, and the line as it always was, in the rest.
  const who = (asked: boolean): string => (asked ? "subject: string, " : "");

  return {
    list: `list: (${who(asks.list)}query: ${names.listQueryType}) => Promise<${names.pageType}>;`,
    read: `read: (${who(asks.read)}id: ${names.keyType}) => Promise<${names.recordType} | undefined>;`,
    create: [
      `create: (${who(asks.create)}input: ${names.inputType}) => Promise<${names.createResultType}>;`,
      ...(takesCsv(resource)
        ? [
            `createAll: (${who(asks.create)}inputs: readonly ${names.inputType}[]) => Promise<${names.importResultType}>;`,
          ]
        : []),
    ].join("\n"),
    update: [
      ...(replaces(kept, resource)
        ? [
            `update: (id: ${names.keyType}, input: ${names.inputType}) => Promise<${names.updateResultType}>;`,
          ]
        : []),
      `revise: <${names.refusalType}>(${who(asks.revise)}id: ${names.keyType}, change: ${names.changeType}<${names.refusalType}>) => Promise<${names.revisionType}<${names.refusalType}>>;`,
    ].join("\n"),
    // Required where a rule says whose a record is to delete: see `removeTypes`.
    delete: `remove: <${names.refusalType} = never>(${who(asks.remove)}id: ${names.keyType}, parting${kept?.delete === undefined ? "?" : ""}: ${names.partingType}<${names.refusalType}>) => Promise<${names.removalType}<${names.refusalType}>>;`,
  };
};

/**
 * The record a create stores, made and not stored: `made`, declared in the
 * repository's factory above the methods that call it.
 *
 * Apart from `create` because a file of records needs the two things a
 * create does kept apart. A record is made of what the app supplies
 * (`options.managed`), which is the app's code and can throw. With making and
 * storing in one step, a file was stored a row at a time until a row could not
 * be made, and the rows already stored stayed: so did the rows after it, each
 * create being a promise of its own. A database stores none of such a file.
 * Made first, all of them, nothing is stored unless every one could be.
 *
 * It awaits nothing, as `create` awaited nothing before it stored: no other
 * request is served between a check and the store that follows it.
 */
const madeFunction = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const key = resource.key;
  const stamped = [...managedWith(resource, "created-at"), ...managedWith(resource, "updated-at")];
  const signed = kept?.stamps ?? [];

  return [
    "/**",
    " * The record a create stores, made and not stored. Whatever can fail in making",
    ...(takesCsv(resource)
      ? [
          " * one fails here, before anything is kept: a file of records is all made",
          " * before any of it is stored.",
        ]
      : [" * one fails here, before anything is kept."]),
    " */",
    `const made = (${signed.length > 0 ? "subject: string, " : ""}input: ${names.inputType}): ${names.recordType} => {`,
    ...(numbers(resource)
      ? [
          "// Moved on whether or not the record is then stored, as a database's",
          "// sequence is: a number is never handed out twice, and some are never used.",
          "numbered.last += 1;",
          "",
        ]
      : []),
    ...(stamped.length > 0 ? ["const now = new Date();", ""] : []),
    "return {",
    spreadInput(resource),
    ...(needsManaged(resource) ? ["...options.managed(input),"] : []),
    ...(key.mintedBy === "server" ? [`${keyText(key.name)}: ${mintOf(resource)},`] : []),
    ...(mintsUuid(resource)
      ? [
          "// In lower case, as a database holds a uuid.",
          `${keyText(key.name)}: ${access("input", key.name)}.toLowerCase(),`,
        ]
      : []),
    ...defaults(resource),
    ...stamps(stamped),
    ...(signed.length > 0
      ? [
          "// Who made it, from who was calling and from nothing a body held. After",
          "// everything above, so that nothing spread in before it can be what is kept.",
          ...signed.map((entry) => `${keyText(entry.name)}: subject,`),
        ]
      : []),
    "};",
    "};",
    "",
  ];
};

/** The arguments a create hands on to what it calls, the caller first where that is asked as somebody. */
const asSubject = (asked: boolean, rest: string): string => (asked ? `subject, ${rest}` : rest);

/**
 * Whether what a write points at is asked before whether its values are taken,
 * where both are.
 *
 * It is where a field names a record not every caller is given. Whoever is not
 * given the record is told that and nothing else: told first that a value
 * unique within it is taken, they would have been told what is in it. Anywhere
 * else the order is the table's own, which looks a value up in its index as it
 * stores the row and asks about its foreign keys once the row is stored.
 */
const asksSeenFirst = (kept: Kept | undefined): boolean => (kept?.seen.length ?? 0) > 0;

const createMethod = (resource: Resource, kept: Kept | undefined): readonly string[] => {
  const key = resource.key;
  const sent = access("input", key.name);
  const points = (kept?.seen.length ?? 0) > 0;
  const signed = (kept?.stamps.length ?? 0) > 0;
  const astray = !dangles(resource)
    ? []
    : [
        // The record's own key, where the client names it: a record may
        // point at itself, and is then the record its field is the key of.
        `const astray = dangling(${points ? "subject, " : ""}input${
          !pointsInward(resource) || key.mintedBy !== "client"
            ? ""
            : mintsUuid(resource)
              ? ", key"
              : `, ${sent}`
        });`,
        "",
        `if (astray !== undefined) return { kind: "dangling", field: astray };`,
        "",
      ];
  const making = [`const record = made(${asSubject(signed, "input")});`, ""];

  return [
    asksWho(kept).create ? "create: async (subject, input) => {" : "create: async (input) => {",
    ...(mintsUuid(resource)
      ? [
          "// In lower case, as a database holds a uuid: sent again in another case, it",
          "// is the same key, and the second create is a conflict.",
          `const key = ${sent}.toLowerCase();`,
          "",
          `if (records.has(key)) return { kind: "conflict" };`,
          "",
        ]
      : key.mintedBy === "client"
        ? [`if (records.has(${sent})) return { kind: "conflict" };`, ""]
        : []),
    ...(!unshared(resource)
      ? [...astray, ...making]
      : asksSeenFirst(kept)
        ? [...astray, ...making, ...askTaken(resource)]
        : [...making, ...askTaken(resource), ...astray]),
    `records.set(${access("record", key.name)}, record);`,
    `return { kind: "created", record };`,
    "},",
  ];
};

/**
 * The in-memory store of a file's records: every one of them, or none.
 *
 * Each is asked first what a create asks of it, and what only a file can be
 * wrong in besides: a key an earlier record of the same file has. Nothing is
 * stored until every one has passed, and nothing is awaited between the
 * asking and the storing, so no other request is served in between: what was
 * asked about is what is stored over.
 *
 * Then every record is made, by what makes a create's (`made`), and only
 * then is any stored. Not by `create`, a row at a time, as it was: making a
 * record calls the app's own code, and where that threw for one row, the rows
 * before it and after it were already kept and the file was answered as
 * failed. What each row is asked above is all `create` would have asked it.
 */
const createAllMethod = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): readonly string[] => {
  const key = resource.key;
  const sent = access("input", key.name);
  // The record's own key, where a record may point at itself: see `dangling`.
  const own = pointsInward(resource) && key.mintedBy === "client";
  const points = (kept?.seen.length ?? 0) > 0;
  const signed = (kept?.stamps.length ?? 0) > 0;

  return [
    asksWho(kept).create
      ? "createAll: async (subject, inputs) => {"
      : "createAll: async (inputs) => {",
    ...(refusesImport(resource)
      ? [
          ...(key.mintedBy === "client"
            ? [
                mintsUuid(resource)
                  ? "// Each key as the map holds it: a uuid in lower case, as a database holds one."
                  : "// Each key as the map holds it.",
                `const keyed = inputs.map((input) => ({ input, key: ${mintsUuid(resource) ? `${sent}.toLowerCase()` : sent} }));`,
                "// Where in the file each key is first: one found anywhere else is a repeat.",
                "// Reversed, so that of two entries for one key the first is put in last.",
                "const first = new Map(keyed.map(({ key }, index) => [key, index] as const).reverse());",
              ]
            : ["const keyed = inputs.map((input) => ({ input }));"]),
          `const refusals = keyed.flatMap((entry, index): readonly ${names.importRefusalType}[] => {`,
          ...(dangles(resource)
            ? [
                `const astray = dangling(${points ? "subject, " : ""}entry.input${own ? ", entry.key" : ""});`,
                "",
              ]
            : []),
          "return [",
          ...(key.mintedBy === "client"
            ? [
                `...(records.has(entry.key) ? [{ index, kind: "taken" as const }] : []),`,
                `...(!records.has(entry.key) && first.get(entry.key) !== index ? [{ index, kind: "repeated" as const }] : []),`,
              ]
            : []),
          ...(dangles(resource)
            ? [
                key.mintedBy === "client"
                  ? `...(!records.has(entry.key) && first.get(entry.key) === index && astray !== undefined ? [{ index, kind: "dangling" as const, field: astray }] : []),`
                  : `...(astray !== undefined ? [{ index, kind: "dangling" as const, field: astray }] : []),`,
              ]
            : []),
          "];",
          "});",
          "",
          `if (refusals.length > 0) return { kind: "refused", refusals };`,
          "",
        ]
      : []),
    "// Every record is made before any is stored: one that cannot be made throws",
    "// here, with nothing kept. Nothing is awaited, so they are all stored before",
    "// another request is served.",
    `const file = inputs.map((input) => made(${asSubject(signed, "input")}));`,
    "",
    "file.forEach((record) => {",
    `records.set(${access("record", key.name)}, record);`,
    "});",
    "",
    `return { kind: "created", count: inputs.length };`,
    "},",
  ];
};

const updateMethod = (
  resource: Resource,
  names: ServerNames,
  scoped: Kept | undefined,
): readonly string[] => {
  const touched = managedWith(resource, "updated-at");
  const kept = [
    ...managedWith(resource, "created-at"),
    // Who made it is as fixed as when: a replace carries both over.
    ...managedWith(resource, "created-by"),
    ...managedWith(resource, "other"),
  ];
  const points = (scoped?.seen.length ?? 0) > 0;
  const astray = !dangles(resource)
    ? []
    : [
        // The record written over, where a rule asks about what a field names:
        // a field left as it is is not asked about. And with it the key, where
        // the function takes one: a record may name itself.
        `const astray = dangling(${points ? "subject, " : ""}input${
          !points
            ? ""
            : pointsInward(resource) && resource.key.mintedBy === "client"
              ? ", id, existing"
              : ", existing"
        });`,
        "",
        `if (astray !== undefined) return { kind: "dangling", field: astray };`,
        "",
      ];
  const askedFirst = !unshared(resource) || asksSeenFirst(scoped);

  return [
    replaces(scoped, resource)
      ? "update: async (id, input) => {"
      : // Not a method, where a replace is not something a caller may ask for: what
        // a revise ends in, and nothing else can reach.
        `const replace = (${points ? "subject: string, " : ""}id: ${names.keyType}, input: ${names.inputType}): ${names.updateResultType} => {`,
    "const existing = records.get(id);",
    "",
    `if (existing === undefined) return { kind: "missing" };`,
    "",
    ...(askedFirst ? astray : []),
    ...(touched.length > 0 ? ["const now = new Date();"] : []),
    `const record: ${names.recordType} = {`,
    spreadInput(resource),
    // The address names the record: whatever key a body carries, the one in
    // the URL is the one that is written.
    resource.key.name === "id" ? "id," : `${keyText(resource.key.name)}: id,`,
    ...kept.map(carried),
    ...stamps(touched),
    "};",
    "",
    ...askTaken(resource),
    ...(askedFirst ? [] : astray),
    "records.set(id, record);",
    `return { kind: "updated", record };`,
    replaces(scoped, resource) ? "}," : "};",
    ...(replaces(scoped, resource) ? [] : [""]),
  ];
};

/**
 * What the repository's comment says of `follow`, and its two halves: the
 * member of the type, and the method in memory. Only where the list can be
 * followed (`Resource.followed`).
 *
 * A method of its own beside `list`, and not `list` with its total thrown away:
 * a follower asks again every two seconds, and a total counts every record the
 * list has each time. It is the same records in the same order by the same
 * rules, and a database adapter runs the very statement its `list` does.
 */
const followMembers = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): Readonly<{ note: readonly string[]; member: readonly string[]; body: readonly string[] }> => {
  if (resource.followed !== true) return { note: [], member: [], body: [] };

  const asks = asksWho(kept).list;
  const key = resource.key.name;
  const change = changeField(resource)?.name;
  const params = `${asks ? "subject, " : ""}{ limit, after${narrowsList(resource) ? ", filter = {}" : ""} }`;
  const from =
    resource.key.type === "uuid"
      ? `const from = after === undefined ? undefined : { ...after, ${keyText(key)}: ${access("after", key)}.toLowerCase() };`
      : "const from = after;";
  // The records past a place in an order, by the name of what compares two in it.
  const past = (order: string): readonly string[] => [
    "return [...records.values()]",
    ...(kept?.read === undefined ? [] : [".filter((record) => shown(subject, record))"]),
    ...(narrowsList(resource) ? [".filter(holds(filter))"] : []),
    `.filter((record) => from === undefined || ${order}(from, record) < 0)`,
    `.sort(${order})`,
    ".slice(0, limit);",
  ];

  return {
    note: [
      " *",
      " * `follow` is the list in its own order, from a place in it and with no total:",
      " * what somebody following the list is asked for again and again. It reads what is",
      " * stored each time it is called, and is handed nothing from the time before.",
      ...(change === undefined
        ? []
        : [
            " *",
            ` * \`changed\` is the same records in the order they were last changed in, by`,
            ` * \`${inComment(change)}\`, from a place in that order: what somebody who follows the list and`,
            " * asked to be told of changes is asked for as well. By the same rules as",
            " * `follow`, or a follower would be told of a record the list does not give them.",
          ]),
    ],
    member: [
      `follow: (${asks ? "subject: string, " : ""}query: Omit<${names.listQueryType}, "offset" | "sort">) => Promise<readonly ${names.recordType}[]>;`,
      ...(change === undefined
        ? []
        : [
            `changed: (${asks ? "subject: string, " : ""}query: Omit<${names.listQueryType}, "offset" | "sort">) => Promise<readonly ${names.recordType}[]>;`,
          ]),
    ],
    body: [
      `follow: async (${params}) => {`,
      "// The list again, by the same three questions: whose, which, and what follows.",
      from,
      "",
      ...past("inOrder"),
      "},",
      ...(change === undefined
        ? []
        : [
            `changed: async (${params}) => {`,
            "// And again in the order the list has when it is sorted by that stamp.",
            `const inTurn = sortedBy({ by: ${quote(change)} });`,
            from,
            "",
            ...past("inTurn"),
            "},",
          ]),
    ],
  };
};

/**
 * What a revise and a remove ask again once `change` or `parting` has
 * answered, where a record is seen through the one it points at: whether the
 * caller is still given it. The record is the same object, so a rule it
 * answers from a field of its own cannot have changed. Who is given the
 * record it points at can have, in the time the callback took.
 */
const stillShown = (kept: Kept | undefined): readonly string[] =>
  kept?.read?.kind === "through"
    ? [
        "// And only if the caller is still given it: who is given the record it points",
        "// at may have changed while that was decided.",
        `if (!shown(subject, current)) return { kind: "missing" };`,
      ]
    : [];

const methods = (
  resource: Resource,
  names: ServerNames,
  kept: Kept | undefined,
): Readonly<Record<Operation, readonly string[]>> => ({
  list: [
    ...(kept?.read !== undefined
      ? [
          !narrowsList(resource)
            ? "list: async (subject, { limit, offset, after, sort }) => {"
            : "list: async (subject, { limit, offset, after, filter = {}, sort }) => {",
          "const order = sort === undefined ? inOrder : sortedBy(sort);",
          "// Only what the caller is given, before anything is narrowed, put in order or",
          "// counted: a record they are not given is in no page, and in no total.",
          "const all = [...records.values()]",
          "  .filter((record) => shown(subject, record))",
          ...(narrowsList(resource) ? ["  .filter(holds(filter))"] : []),
          "  .sort(order);",
        ]
      : !narrowsList(resource)
        ? [
            "list: async ({ limit, offset, after, sort }) => {",
            "const order = sort === undefined ? inOrder : sortedBy(sort);",
            "const all = [...records.values()].sort(order);",
          ]
        : [
            "list: async ({ limit, offset, after, filter = {}, sort }) => {",
            "const order = sort === undefined ? inOrder : sortedBy(sort);",
            "const all = [...records.values()].filter(holds(filter)).sort(order);",
          ]),
    "// What follows a place is what the list's own comparison puts after it, the",
    "// place standing where a record would: where a page starts cannot then",
    "// disagree with the order the pages are in.",
    ...(resource.key.type === "uuid"
      ? [
          "//",
          "// Its key in lower case first, as every record here holds its own. A place",
          "// is whatever the caller wrote, and a uuid in capitals is the same uuid: a",
          "// database compares the number, and text compared as it came would put",
          "// every capital before every small letter.",
          `const from = after === undefined ? undefined : { ...after, ${keyText(resource.key.name)}: ${access("after", resource.key.name)}.toLowerCase() };`,
          "const rest = from === undefined ? all : all.filter((record) => order(from, record) < 0);",
        ]
      : [
          "const rest = after === undefined ? all : all.filter((record) => order(after, record) < 0);",
        ]),
    "",
    "return { items: rest.slice(offset, offset + limit), total: all.length };",
    "},",
  ],
  read:
    kept?.read === undefined
      ? ["read: async (id) => records.get(id),"]
      : [
          "read: async (subject, id) => {",
          "const record = records.get(id);",
          "",
          "// One the caller is not given is answered as one there is not.",
          "return record !== undefined && shown(subject, record) ? record : undefined;",
          "},",
        ],
  create: [
    ...createMethod(resource, kept),
    ...(takesCsv(resource) ? createAllMethod(resource, names, kept) : []),
  ],
  update: [
    // Where a replace is no method it is a function of the factory's, written
    // above the methods (`emitRepository`), and only the revise is one.
    ...(replaces(kept, resource) ? updateMethod(resource, names, kept) : []),
    ...reviseMethod(resource, names, kept),
  ],
  delete: removeMethod(resource, names, kept),
});

const modelImports = (resource: Resource, names: ServerNames): readonly string[] => [
  names.recordType,
  ...(supports(resource, "create") || supports(resource, "update") ? [names.inputType] : []),
  names.keyType,
];

/**
 * The seed as the map holds it. A uuid is keyed, and held, in lower case: it
 * is the one spelling a key is looked up by (see the handlers' `keyOf`), so a
 * record seeded under capitals would be in the list and at no address.
 */
const seeded = (resource: Resource): readonly string[] => {
  const key = access("record", resource.key.name);

  return resource.key.type === "uuid"
    ? [
        "  (options.seed ?? [])",
        "    // In lower case, as a database holds a uuid and as a key is looked up.",
        `    .map((record) => ({ ...record, ${keyText(resource.key.name)}: ${key}.toLowerCase() }))`,
        `    .map((record) => [${key}, record]),`,
      ]
    : [`  (options.seed ?? []).map((record) => [${key}, record]),`];
};

export const emitRepository = (resource: Resource, names: ServerNames, kept?: Kept): string => {
  const noun = nounOf(resource);
  const supplied = suppliedFields(resource);
  const managed = needsManaged(resource);
  const members = typeMembers(resource, names, kept);
  const bodies = methods(resource, names, kept);
  const optionsType = [
    `seed?: readonly ${names.recordType}[];`,
    ...(managed ? [`managed: (input: ${names.inputType}) => ${names.managedType};`] : []),
    ...askingOptions(resource, names, kept),
    // On one line where nothing is asked of another repository, as it always
    // was: the members that ask carry comments, which need lines of their own.
  ].join(askingOptions(resource, names, kept).length === 0 ? " " : "\n");
  const extras = askedMembers(resource, kept);
  // Whether the factory can be called with nothing: not where it has to be
  // told something only its caller knows.
  const required = managed || seenOfOthers(resource, kept).length > 0;
  const asks = asksWho(kept);
  const followed = followMembers(resource, names, kept);

  return [
    `import type { ${modelImports(resource, names).join(", ")} } from "./${MODEL_MODULE}";`,
    "",
    ...(supports(resource, "list")
      ? [
          ...filterType(resource, names),
          ...sortType(resource, names),
          ...placeType(resource, names),
          ...(!narrowsList(resource)
            ? [
                "/**",
                " * Which slice of the records a list returns, and in what order: the list's own,",
                " * when `sort` is left out.",
                " *",
                " * `after` is a place in that order, and the slice is then of the records that",
                " * follow it: `offset` counts from there, and the page's `total` is still of",
                " * every record.",
                " *",
                ...limitNote(resource),
                " */",
                `export type ${names.listQueryType} = Readonly<{ limit: number; offset: number; after?: ${names.placeType}; sort?: ${names.sortType} }>;`,
              ]
            : [
                "/**",
                " * Which slice a list returns, of which records and in what order: all of them",
                " * when `filter` is left out, and in the list's own order when `sort` is.",
                " *",
                " * `after` is a place in that order, and the slice is then of the records that",
                " * follow it: `offset` counts from there, and the page's `total` is still of",
                " * every record the filter leaves.",
                " *",
                ...limitNote(resource),
                " */",
                `export type ${names.listQueryType} = Readonly<{ limit: number; offset: number; after?: ${names.placeType}; filter?: ${names.filterType}; sort?: ${names.sortType} }>;`,
              ]),
          "",
          ...pageType(resource, names, "ours"),
        ]
      : []),
    ...(supports(resource, "create")
      ? [
          "/**",
          " * A key that is already taken is an ordinary answer to a create, not an",
          " * exception: callers switch on `kind` instead of catching.",
          " */",
          `export type ${names.createResultType} =`,
          ...closed([
            `  | Readonly<{ kind: "created"; record: ${names.recordType} }>`,
            `  | Readonly<{ kind: "conflict" }>`,
            ...danglingVariant(resource, names),
            ...takenVariant(resource, names),
          ]),
          "",
          ...(takesCsv(resource) ? importTypes(resource, names) : []),
        ]
      : []),
    ...(supports(resource, "update")
      ? [
          "/**",
          " * What a replace came to. No record with that key is an ordinary answer to",
          " * one, as a key already taken is to a create: callers switch on `kind`.",
          " */",
          `export type ${names.updateResultType} =`,
          ...closed([
            `  | Readonly<{ kind: "updated"; record: ${names.recordType} }>`,
            `  | Readonly<{ kind: "missing" }>`,
            ...danglingVariant(resource, names),
            ...takenVariant(resource, names),
          ]),
          "",
        ]
      : []),
    ...referenceTypes(resource, names),
    ...uniqueTypes(resource, names),
    ...(managed
      ? [
          "/**",
          ` * The fields the server owns that nothing here fills: the schema marks them`,
          " * read-only, every record must have them, and their values are the app's",
          " * to give.",
          " */",
          `export type ${names.managedType} = Pick<${names.recordType}, ${supplied.map((entry) => quote(entry.name)).join(" | ")}>;`,
          "",
        ]
      : []),
    ...reviseTypes(resource, names),
    ...removeTypes(resource, names, kept),
    ...absentFunction(resource),
    ...instantFunctions(resource),
    ...uuidFunctions(resource),
    ...settledFunction(resource, names),
    ...orderFunctions(resource, names),
    ...filterFunctions(resource, names),
    ...uniqueConstants(resource, names),
    "/**",
    ` * Everything the routes ask of storage. A database adapter implements this`,
    " * type; the routes never learn which one they were given.",
    ...(supports(resource, "update")
      ? [
          " *",
          ` * \`update\` replaces the whole ${noun}, and says so when there is none with`,
          " * that key. `revise` replaces it with what `change` makes of it as",
          " * it is held, and writes only over the record `change` was shown: two revises",
          " * of one record at the same moment are applied one after the other, each to",
          " * what the other left.",
        ]
      : []),
    ...(supports(resource, "delete")
      ? [
          " *",
          " * `remove` removes the record with that key. Handed `parting`, it asks it first,",
          " * about the record as it is held, and removes that record and no other.",
          ...(kept?.delete === undefined
            ? []
            : [
                " * It is always handed one here, and has to ask it: whose a record is to delete",
                ` * is asked there and nowhere else, and \`removed\` takes the leave it gives (\`${names.leaveType}\`).`,
              ]),
        ]
      : []),
    ...(dangles(resource)
      ? [
          " *",
          " * A write that names, in a field which holds another record's key, a record",
          " * there is not, is not made: it ends `dangling`, with the field.",
        ]
      : []),
    ...(unshared(resource)
      ? [
          " *",
          " * A write of a value another record has, in a field whose value is no other",
          " * record's, is not made: it ends `taken`, with the field.",
        ]
      : []),
    ...(pinned(resource)
      ? [
          " *",
          ` * ${capitalised(withArticle(noun))} that another record points at is not removed: the remove ends`,
          " * `referenced`, with what points.",
        ]
      : []),
    ...(kept !== undefined && Object.values(asks).some((asked) => asked)
      ? [
          " *",
          " * `subject` is who is calling: the name the caller was identified by. A method",
          " * that takes one is asked as that caller, and it is not optional. There is no",
          " * asking as nobody, and no asking as everybody.",
          ...(kept.read === undefined
            ? []
            : [
                " *",
                ` * Not every ${noun} is every caller's. One is for ${ruleInWords(kept.read, noun)}.`,
                ` * To anybody else it is ${withArticle(noun)} there is not: it is in no list and no total, a`,
                " * read of it finds nothing, and a revise or a remove of it ends `missing`.",
              ]),
          ...(kept.stamps.length === 0
            ? []
            : [
                " *",
                ` * A create writes its caller into ${kept.stamps.map((entry) => `\`${entry.name}\``).join(" and ")}, and nothing changes it after.`,
              ]),
          ...(kept.seen.length === 0
            ? []
            : [
                " *",
                ` * ${kept.seen.map((reference) => `\`${reference.field}\``).join(" and ")} ${kept.seen.length === 1 ? "names" : "name"} a record not every caller is given. A write that names one`,
                " * its caller is not given ends `dangling`, as one that names nothing does.",
              ]),
        ]
      : []),
    ...(supports(resource, "update") && !replaces(kept, resource)
      ? [
          " *",
          " * There is no `update` here. A replace is a `revise` that writes every field:",
          " * it is shown the record as it is held, which is where it is asked whether",
          ...(replaces(kept, {})
            ? [
                // Left out for the moves alone, in a resource no rule narrows.
                ` * \`${inComment(resource.moves?.field ?? "")}\` may move from the word it holds to the word that would be written.`,
              ]
            : resource.moves === undefined
              ? [" * the record is its caller's to change."]
              : [
                  " * the record is its caller's to change, and whether",
                  ` * \`${inComment(resource.moves.field)}\` may move from the word it holds to the word that would be written.`,
                ]),
        ]
      : []),
    ...followed.note,
    " */",
    `export type ${names.repositoryType} = Readonly<{`,
    ...resource.operations.map((operation) => members[operation]),
    ...followed.member,
    "}>;",
    "",
    ...memoryType(resource, names, kept),
    "/**",
    ` * ${resource.plural} held in memory: for tests, and for running the routes before a`,
    " * database is chosen. Nothing here survives a restart.",
    " */",
    `export const ${names.memoryRepository} = (`,
    `  options: Readonly<{ ${optionsType} }>${required ? "" : " = {}"},`,
    `): ${asked(resource) ? names.memoryRepositoryType : names.repositoryType} => {`,
    numbers(resource)
      ? "// One of the two mutable things in this module, on purpose: this map is the storage."
      : "// The one mutable thing in this module, on purpose: this map is the storage.",
    `const records = new Map<${names.keyType}, ${names.recordType}>(`,
    ...seeded(resource),
    ");",
    "",
    ...(numbers(resource)
      ? [
          "// The other: the last number handed out. Counted, and not worked out from the",
          "// records held, because a database never hands a number out twice: delete the",
          "// newest record and the next one still gets a new number. It starts after the",
          "// highest key the repository was seeded with.",
          "const numbered = {",
          `last: (options.seed ?? []).reduce((highest, record) => Math.max(highest, ${access("record", resource.key.name)}), 0),`,
          "};",
          "",
        ]
      : []),
    ...(supports(resource, "update") || supports(resource, "delete")
      ? [
          "// How many times a revise or a remove asks before it gives up.",
          `const ATTEMPTS = ${REVISE_ATTEMPTS};`,
          "",
        ]
      : []),
    ...shownFunctions(resource, names, kept),
    ...danglingFunction(resource, names, kept),
    ...referrerFunction(resource, names),
    ...takenFunction(resource, names),
    ...(supports(resource, "create") ? madeFunction(resource, names, kept) : []),
    ...(supports(resource, "update") && !replaces(kept, resource)
      ? updateMethod(resource, names, kept)
      : []),
    // Only a revise asks the repository for one of its own methods. A file of
    // records did too, when it was stored a create at a time; it is not now.
    ...(supports(resource, "update") && replaces(kept, resource)
      ? [
          "// Named, where it would otherwise be returned as it is written, because a\n// revise ends in a replace and asks this repository for it.",
          `const repository: ${names.repositoryType} = {`,
          ...resource.operations.flatMap((operation) => bodies[operation]),
          ...followed.body,
          "};",
          "",
          extras.length === 0
            ? "return repository;"
            : ["return {", "...repository,", ...extras, "};"].join("\n"),
        ]
      : [
          "return {",
          ...resource.operations.flatMap((operation) => bodies[operation]),
          ...followed.body,
          ...extras,
          "};",
        ]),
    "};",
    "",
  ].join("\n");
};
