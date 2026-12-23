import type { FieldNode, FieldShape } from "@formationjs/core";
import { singularize, splitWords } from "@formationjs/core";
import type { Reference, Resource, SortField } from "@formationjs/resource";
import { fieldName, sortFields } from "@formationjs/resource";
import { pointingFields } from "@formationjs/server-kit";

import { HELPER_FUNCTIONS, HELPER_STATICS, HELPER_TYPES } from "./helpers.js";
import { asPlainName, pascalName, snakeWords, uniquely } from "./rust.js";

/**
 * Every name the generated Rust declares for a resource, decided in one place
 * and before anything is emitted, so that the model, the repository, the
 * handlers and the routes all mean the same type by the same word.
 */
export type RustNames = Readonly<{
  /** The module's name, and its folder's: `purchase_orders`. */
  module: string;
  /** The resource as a word in prose: `purchase order`. */
  noun: string;
  record: string;
  input: string;
  issue: string;
  key: string;
  filter: string;
  /** The least and the most a field may hold, for a list narrowed to a range of it: `OrderRange<i64>`. */
  range: string;
  /** One of those for each field a list has a range of: `OrderRanges`. */
  ranges: string;
  contains: string;
  /** What a list is in order of: `OrderSort`. */
  sort: string;
  /** The fields that can be, as an enum: `OrderSortBy`. */
  sortBy: string;
  /** A place in a list, which a list is read on from: `OrderPlace`. */
  place: string;
  listQuery: string;
  page: string;
  created: string;
  /** What a replace came to, where it can be refused for pointing at nothing: `OrderUpdated`. */
  updated: string;
  revised: string;
  /** What a remove that was asked about first came to: `OrderRemoved`. */
  removed: string;
  /** The fields that hold another record's key, as an enum: `OrderReference`. */
  reference: string;
  /** What can point at a record, that it is not removed for: `OrderReferrer`. */
  referrer: string;
  /** What the in-memory repository asks the app's other ones: `OrderAsks`. */
  asks: string;
  /** The part of that which asks whether there is a record with a key: `OrderHolds`. */
  holds: string;
  /**
   * What one of those questions is, by the kind of key it asks about:
   * `OrderHasText`, `OrderHasNumber`. And what the question of what points at
   * a record is: `OrderPointedAt`. Named, because written out in a field's
   * type they are more than clippy lets a type be.
   */
  hasText: string;
  hasNumber: string;
  pointedAt: string;
  storageError: string;
  repository: string;
  memoryRepository: string;
  /** `PostgresOrderRepository`: declared only with a database, and its name is taken either way. */
  postgresRepository: string;
  problem: string;
  answer: string;
  body: string;
  /** A file of records, as a binding hands it over: `OrderFile`. */
  file: string;
  /** One thing wrong with a file of records, with its row: `OrderRowIssue`. */
  rowIssue: string;
  /** What storing a file of records came to: `OrderImported`. */
  imported: string;
  /** Why a record of a file was not stored: `OrderImportRefusal`. */
  importRefusal: string;
  exampleType: string;
  /** `parse_order_input` */
  parse: string;
  /** `order_routes` */
  routes: string;
  /** `order_example` */
  example: string;
  /** `order_open_api`: the function that describes the routes. */
  openApi: string;
  /** The path parameter a key is read from: `order_key`. */
  keyParameter: string;
}>;

const snakeOf = (name: string): string =>
  splitWords(name)
    .map((word) => word.toLowerCase())
    .join("_");

/**
 * Snake case as the start of an identifier, which a digit cannot be. A
 * resource called "3D Model" is `_3DModel` in TypeScript (`pascalCase` puts
 * the underscore there), and its words are `3`, `d` and `model`: so its
 * routes are `_3_d_model_routes`.
 *
 * Done to the whole name and not to the words, because the words are also
 * put after others. `parse_3_d_model_input` needs no underscore, and with one
 * would have two in a row, which Rust reports as not being snake case.
 */
const startingName = (snake: string): string => (/^[0-9]/.test(snake) ? `_${snake}` : snake);

/**
 * A resource's module, and its folder: its plural in snake case, as a name a
 * module can have. One that starts with a digit gets an underscore, and so
 * does a word Rust keeps: a resource `A` is `As` in the plural and `--plural
 * Type` is anybody's to pass, and `pub mod as;` and `pub mod type;` are not
 * Rust.
 *
 * Only the Rust name changes. The path a resource is served under is its
 * slug, which is what the resource says it is and has no such words.
 */
const moduleOf = (plural: string): string => asPlainName(startingName(snakeOf(plural)));

export const namesFor = (resource: Resource): RustNames => {
  const name = resource.name;
  const snake = snakeOf(name);
  // The name as the middle of another. An underscore there (`Memory_3DModel…`)
  // is one Rust reports as not being camel case; the digit can follow a
  // letter as it could not start a name.
  const inside = name.replace(/^_/, "");

  return {
    module: moduleOf(resource.plural),
    noun: splitWords(name)
      .map((word) => word.toLowerCase())
      .join(" "),
    record: name,
    input: `${name}Input`,
    issue: `${name}Issue`,
    key: `${name}Key`,
    filter: `${name}Filter`,
    range: `${name}Range`,
    ranges: `${name}Ranges`,
    contains: `${name}Contains`,
    sort: `${name}Sort`,
    sortBy: `${name}SortBy`,
    place: `${name}Place`,
    listQuery: `${name}ListQuery`,
    page: `${name}Page`,
    created: `${name}Created`,
    updated: `${name}Updated`,
    revised: `${name}Revised`,
    removed: `${name}Removed`,
    reference: `${name}Reference`,
    referrer: `${name}Referrer`,
    asks: `${name}Asks`,
    holds: `${name}Holds`,
    hasText: `${name}HasText`,
    hasNumber: `${name}HasNumber`,
    pointedAt: `${name}PointedAt`,
    storageError: `${name}StorageError`,
    repository: `${name}Repository`,
    memoryRepository: `Memory${inside}Repository`,
    postgresRepository: `Postgres${inside}Repository`,
    problem: `${name}Problem`,
    answer: `${name}Answer`,
    body: `${name}Body`,
    file: `${name}File`,
    rowIssue: `${name}RowIssue`,
    imported: `${name}Imported`,
    importRefusal: `${name}ImportRefusal`,
    exampleType: `${name}Example`,
    parse: `parse_${snake}_input`,
    routes: startingName(`${snake}_routes`),
    openApi: startingName(`${snake}_open_api`),
    example: startingName(`${snake}_example`),
    // Text in a route's path and never an identifier, so it starts as it likes.
    keyParameter: `${snake}_key`,
  };
};

/**
 * The type names a resource's module declares whatever its fields are. A
 * nested type is never given one of these: `Order` with an object field
 * called `input` would otherwise declare `OrderInput` twice.
 */
export const fixedTypeNames = (names: RustNames): readonly string[] => [
  names.record,
  names.input,
  names.issue,
  names.key,
  names.filter,
  names.range,
  names.ranges,
  names.contains,
  names.sort,
  names.sortBy,
  names.place,
  names.listQuery,
  names.page,
  names.created,
  names.updated,
  names.revised,
  names.removed,
  names.reference,
  names.referrer,
  names.asks,
  names.holds,
  names.hasText,
  names.hasNumber,
  names.pointedAt,
  names.storageError,
  names.repository,
  names.memoryRepository,
  names.postgresRepository,
  names.problem,
  names.answer,
  names.body,
  names.file,
  names.rowIssue,
  names.imported,
  names.importRefusal,
  names.exampleType,
];

/**
 * Names nothing a schema names can have in Rust, because a generated module
 * that has the record in scope already means something by them: a type of
 * the same name beside it either does not compile ("defined multiple times")
 * or takes its place, and then `F: Fn(&E)` asks about somebody's record.
 *
 * They are the names a record would take from a module it is in scope in
 * (the model, which declares it, and the modules that import it):
 *
 * - what such a module imports or declares (`Deserialize`, `MutexGuard`);
 * - what it takes from the prelude as a type or a trait (`Option`, `Send`);
 * - a type parameter of an item that also names the record (`E`, `F`).
 *
 * And no others. `routes.rs` imports axum's `Query` and `Uri` and never
 * names the record, so a resource may be called either. `#[derive(Debug)]`
 * names a macro and not a type, so one may be called `Debug`. `T` is a
 * parameter of functions that are not about the record, so one may be called
 * `T`. A name refused here is a resource somebody cannot have, and a project
 * that had it yesterday would stop generating: it is refused only where the
 * output would not build, or would mean something else.
 *
 * A resource of one of these names is refused by name (`index.ts`). A nested
 * type that would have one gets a number (`placeNames`).
 *
 * The list is not kept by memory, in either direction. `names.test.ts`
 * generates a resource every way one can be and reads these names out of the
 * modules by the rule above: it fails for one that is neither here nor
 * refused before this target is reached, and for one that is here and that no
 * module means anything by. `examples/golden-rust/spec/shapes.test.ts` asks
 * the compiler the same two questions. The types the helpers declare are not
 * listed at all: they are read off the helpers (`HELPER_TYPES`).
 */
export const TAKEN_TYPE_NAMES: readonly string[] = [
  "AuditError",
  "AuditLine",
  "AuditOperation",
  "Box",
  "BTreeMap",
  "Claimed",
  "Clone",
  // What a file of records taken in is read as, in the handlers.
  "CsvCell",
  "CsvRow",
  "Deserialize",
  "Deserializer",
  "Duration",
  "E",
  "F",
  "Fn",
  "FnOnce",
  "Future",
  "Into",
  "Json",
  "LazyLock",
  "Map",
  "Mutex",
  "MutexGuard",
  "OffsetDateTime",
  "Option",
  "Ordering",
  "PgPool",
  "PoisonError",
  "Regex",
  "Result",
  "Rfc3339",
  "Self",
  "Send",
  "Serialize",
  "String",
  "Sync",
  "ToOutput",
  "Unrecorded",
  "Value",
  "Vec",
  "Write",
  ...HELPER_TYPES,
];

const TAKEN: ReadonlySet<string> = new Set(TAKEN_TYPE_NAMES);

export const isTakenTypeName = (name: string): boolean => TAKEN.has(name);

/** Where in a record a nested type or a pattern is: a field's path, `*` for a list's items. */
export type Place = readonly string[];

export const placeKey = (place: Place): string => place.join("\u0000");

/**
 * A place as the words of a name: each segment of its path, and a list's
 * items in the singular (`lines.*` is a `Line`).
 */
const wordsAt = (place: Place): readonly string[] =>
  place.flatMap((segment, index) => {
    if (segment === "*") return [];

    const words = splitWords(segment);
    const named =
      place[index + 1] === "*" && words.length > 0
        ? splitWords(singularize(words.join(" ")))
        : words;

    return [named.length > 0 ? named.join(" ") : segment];
  });

/** `Order` and `lines.*` → `OrderLine`. `undefined` when a segment has no letters a type name takes. */
const typeNameAt = (resource: Resource, place: Place): string | undefined => {
  const parts = wordsAt(place).map(pascalName);

  return parts.some((part) => part === undefined) ? undefined : `${resource.name}${parts.join("")}`;
};

/**
 * Whether a list of options is held as a Rust enum of its own: every option
 * is text, and each makes a variant name no other option makes. Anything else
 * (numbers, `"in-progress"` beside `"in_progress"`, `"+"`) is held as the
 * value it is and checked against the list.
 */
export const variantsOf = (
  shape: Extract<FieldShape, { kind: "enum" }>,
): readonly Readonly<{ value: string; variant: string }>[] | undefined => {
  const named = shape.options.map((option) =>
    typeof option.value === "string"
      ? { value: option.value, variant: pascalName(option.value) }
      : undefined,
  );
  const variants = named.flatMap((entry) =>
    entry?.variant === undefined ? [] : [{ value: entry.value, variant: entry.variant }],
  );

  return variants.length === shape.options.length &&
    variants.length > 0 &&
    new Set(variants.map((entry) => entry.variant)).size === variants.length
    ? variants
    : undefined;
};

// No `default` arm: a new shape has to say here what it names, or fail to compile.
const wordsWritten = (shape: FieldShape): readonly string[] => {
  switch (shape.kind) {
    case "object":
      return shape.fields.flatMap((field) => [
        snakeWords(fieldName(field), ""),
        ...wordsWritten(field.shape),
      ]);
    case "array":
      return wordsWritten(shape.of);
    case "enum":
      return (variantsOf(shape) ?? []).map((entry) => entry.variant);
    case "union":
      return shape.variants.flatMap(wordsWritten);
    case "string":
    case "number":
    case "boolean":
    case "date":
    case "file":
    case "unsupported":
      return [];
  }
};

/**
 * The names a module is given that are the schema's own words and are not
 * ASCII: a variant named for an option, a field named for a property. Each
 * once, in the order the schema has them.
 *
 * For the one thing said of them: see `IDENTIFIER_LINTS` in `rust.ts`, and
 * where `index.ts` says it. A name with an ASCII letter or digit in it is
 * made of those alone (`wordsOf`), so these are the names wholly in another
 * alphabet.
 */
export const foreignNames = (resource: Resource): readonly string[] =>
  [...new Set(wordsWritten({ kind: "object", fields: resource.fields }))].filter((word) =>
    /[^ -~]/.test(word),
  );

/** What a place declares: a struct and the function that reads it, an enum, or a pattern's static. */
type Site = Readonly<{ place: Place; kind: "struct" | "enum" | "pattern" }>;

// No `default` arm: a new shape has to say here what it declares, or fail to compile.
const sitesIn = (shape: FieldShape, place: Place): readonly Site[] => {
  switch (shape.kind) {
    case "object":
      return [
        { place, kind: "struct" },
        ...shape.fields.flatMap((field) => sitesIn(field.shape, [...place, fieldName(field)])),
      ];
    case "array":
      return sitesIn(shape.of, [...place, "*"]);
    case "enum":
      return variantsOf(shape) === undefined ? [] : [{ place, kind: "enum" }];
    case "string":
      return shape.pattern === undefined ? [] : [{ place, kind: "pattern" }];
    case "union":
      return shape.variants.flatMap((variant, index) =>
        sitesIn(variant, [...place, `variant${index + 1}`]),
      );
    case "number":
    case "boolean":
    case "date":
    case "file":
    case "unsupported":
      return [];
  }
};

const numbered = (names: readonly string[], taken: readonly string[]): readonly string[] =>
  names.reduce<readonly string[]>((chosen, name) => {
    const used = (candidate: string): boolean =>
      taken.includes(candidate) || chosen.includes(candidate);
    const free = (count: number): string =>
      used(`${name}${count}`) ? free(count + 1) : `${name}${count}`;

    return [...chosen, used(name) ? free(2) : name];
  }, []);

/** The associated constant of the enum of sort fields that holds every one of them. */
const SORT_VARIANTS_CONSTANT = "ALL";

/** A field a list can be sorted by, with the variant that stands for it in the enum of them. */
export type SortVariant = SortField & Readonly<{ variant: string }>;

/**
 * A variant for every field a list can be sorted by (`sortFields`), in that
 * list's order: `placedAt` is `PlacedAt`.
 *
 * Decided over all of them at once and in one place, because three modules
 * name these variants (the repository declares them, the handlers read a
 * query into one, the Postgres module picks a statement by one), and because
 * two fields can ask for one name: `displayName` beside `display_name` are
 * `DisplayName` and `DisplayName2`. A name no variant can be made of (`"+"`,
 * `"2fa"`, `"Self"`) is numbered by where it stands instead.
 *
 * A variant's name is nobody's to depend on outside the generated code. What
 * a request asks by is the field's own name, which the enum hands back.
 */
export const sortVariants = (resource: Resource): readonly SortVariant[] => {
  const fields = sortFields(resource);
  const variants = numbered(
    fields.map(({ name }, index) => pascalName(name) ?? `Field${index + 1}`),
    // The enum's own constant, which lists them. A variant of that name (a
    // field called `a_l_l`) would be what `SortBy::ALL` means from then on.
    [SORT_VARIANTS_CONSTANT],
  );

  return fields.map((field, index) => ({
    ...field,
    variant: variants[index] ?? `Field${index + 1}`,
  }));
};

/** A field that holds another record's key, with the variant that stands for it. */
export type ReferenceVariant = Reference & Readonly<{ variant: string }>;

/**
 * A variant for every field a client writes that holds another record's key
 * (`pointingFields`), in the schema's order: `teamId` is `TeamId`. What a
 * write that names a record there is not ends with, and what the handlers
 * say of each, by a `match` that a field added stops compiling.
 *
 * Numbered as the sort's variants are, for the reason they are: `teamId`
 * beside `team_id` would both be `TeamId`.
 */
export const referenceVariants = (resource: Resource): readonly ReferenceVariant[] => {
  const fields = pointingFields(resource);
  const variants = numbered(
    fields.map(({ field }, index) => pascalName(field) ?? `Field${index + 1}`),
    [],
  );

  return fields.map((reference, index) => ({
    ...reference,
    variant: variants[index] ?? `Field${index + 1}`,
  }));
};

export type PlaceNames = Readonly<{
  /** The struct or enum declared for the object or the options at a place. */
  typeAt: (place: Place) => string;
  /** The function that reads the struct at a place. */
  readerAt: (place: Place) => string;
  /** The static a pattern at a place is compiled into. */
  patternAt: (place: Place) => string;
  /** The function that reads what a client sends, which is the struct at no place: `order_input`. */
  reader: string;
  /**
   * Every function the model module declares: the helpers, the readers, and
   * the two it has beside them. A reader calls these by name, so a local in
   * one is never called what any of them is.
   */
  functions: readonly string[];
}>;

/**
 * The functions a model module declares that are neither a helper nor a
 * reader: the one that reads a property back as there, null included. What a
 * body is parsed by is the third, and is named for the resource.
 */
const MODEL_FUNCTIONS = ["present"] as const;

/** A type's name as the function that reads it: `OrderLine` → `order_line`. */
const readerName = (typeName: string): string => asPlainName(snakeWords(typeName, "part"));

/**
 * A name for every nested type, every reader and every pattern in a resource,
 * unique in its module. Decided over the whole record first, because two
 * places can ask for one name (`line` beside `lines`), and the second has to
 * get another.
 *
 * Each kind of name is told apart from what the module already means by a
 * name of that kind, and those are read off what declares them and not
 * listed here: a type is not one a module uses (`Lazy` with a field `lock`
 * would be `LazyLock`, which the model imports), a reader is not a helper
 * (`Date` with a field `time` would be `date_time`), and a pattern is not a
 * helper's constant (`Max` with a field `safeInteger`).
 *
 * The readers are told apart on their own, after the types. Two types can
 * differ only in their capitals (`a.b` is `OrderAB` and `ab` is `OrderAb`),
 * and a function's name has none: both would be `order_ab`.
 */
export const placeNames = (resource: Resource, names: RustNames): PlaceNames => {
  const sites = resource.fields.flatMap((field: FieldNode) =>
    sitesIn(field.shape, [fieldName(field)]),
  );
  const types = sites.filter((site) => site.kind !== "pattern");
  const patterns = sites.filter((site) => site.kind === "pattern");
  const typeNames = numbered(
    types.map(
      (site, index) => typeNameAt(resource, site.place) ?? `${resource.name}Part${index + 1}`,
    ),
    [...fixedTypeNames(names), ...TAKEN_TYPE_NAMES],
  );
  const typeByPlace = new Map(types.map((site, index) => [placeKey(site.place), typeNames[index]]));
  const typeAt = (place: Place): string =>
    typeByPlace.get(placeKey(place)) ?? `${resource.name}Part`;
  const structs = sites.filter((site) => site.kind === "struct");
  // The record's own reader first, so that it is the one that keeps its name.
  const [reader = readerName(names.input), ...readers] = uniquely(
    [names.input, ...structs.map((site) => typeAt(site.place))].map(readerName),
    [...HELPER_FUNCTIONS, ...MODEL_FUNCTIONS, names.parse],
  );
  const readerByPlace = new Map(
    structs.map((site, index) => [placeKey(site.place), readers[index]]),
  );
  const patternNames = numbered(
    patterns.map((site, index) =>
      snakeWords(
        typeNameAt(resource, site.place) ?? `${resource.name}Pattern${index + 1}`,
        "pattern",
      ).toUpperCase(),
    ),
    HELPER_STATICS,
  );
  const patternByPlace = new Map(
    patterns.map((site, index) => [placeKey(site.place), patternNames[index]]),
  );

  return {
    typeAt,
    readerAt: (place) => readerByPlace.get(placeKey(place)) ?? readerName(typeAt(place)),
    patternAt: (place) => patternByPlace.get(placeKey(place)) ?? "PATTERN",
    reader,
    functions: [...HELPER_FUNCTIONS, ...MODEL_FUNCTIONS, names.parse, reader, ...readers],
  };
};
