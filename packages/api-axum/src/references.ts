import type { KeyType, Reference, Resource } from "@formationjs/resource";
import { supports } from "@formationjs/resource";
import {
  asked,
  asksOthers,
  dangles,
  nounOf,
  pinned,
  pointingFields,
} from "@formationjs/server-kit";

import type { AxumMounted } from "./emit-app.js";
import type { FieldPlan, ModelPlan } from "./emit-model.js";
import type { RustNames } from "./names.js";
import { referenceVariants } from "./names.js";
import { rustString } from "./rust.js";

/**
 * One record that points at another, in Rust: what the repository module
 * declares for it, and what its in-memory repository does to keep what a
 * database's foreign keys keep.
 *
 * It is the TypeScript repository's rule (`emit-repository.ts` in
 * `@formationjs/server-kit`), restated, and which resource asks what is
 * decided there and not here: `dangles`, `pinned`, `asked` and `asksOthers`
 * are that package's, so that the two languages cannot come to disagree
 * about which writes are refused.
 *
 * What is Rust's own is how the in-memory repositories reach each other. In
 * TypeScript each is handed functions that close over the app's object of
 * them, and nothing is asked until a request comes in. Here a repository
 * that is asked anything holds its records behind an `Arc`, so that a copy
 * of it is the same records, and the app hands each repository such copies
 * of the others (`memory_repositories` in the app module). And a lock: two
 * repositories that ask each other while holding their own records would
 * each wait for the other's, so a write that asks another repository first
 * takes a lock the app hands every one of them (`gate`), and only then its
 * own. A read takes its own records' lock and asks nothing, so it never waits
 * while holding one.
 */

/** The fields that hold the key of a record of another resource, and not of this one. */
export const outward = (resource: Resource): readonly Reference[] =>
  resource.references.filter((reference) => reference.to.name !== resource.name);

/** The fields a client writes that hold the key of another record of this resource. */
const inward = (resource: Resource): readonly Reference[] =>
  pointingFields(resource).filter((reference) => reference.to.name === resource.name);

/** Whether another resource's records point at this one's. */
export const pointedAtByOthers = (resource: Resource): boolean =>
  resource.referencedBy.some((referrer) => referrer.from.name !== resource.name);

/**
 * Whether the in-memory repository is handed anything to ask the others
 * with: a field that holds another resource's key, or a remove that asks
 * what of theirs points at its record. It then has a type of options for
 * them (`OrderAsks`), and its writes that ask take the app's gate.
 */
export const asking = (resource: Resource): boolean => {
  const asks = asksOthers(resource);

  return asks.holds.length > 0 || asks.pointedAt;
};

/** Whether a create, an update or a revise asks another repository. */
const writesAsk = (resource: Resource): boolean => asksOthers(resource).holds.length > 0;

/** Whether a remove asks another repository. */
const removesAsk = (resource: Resource): boolean => asksOthers(resource).pointedAt;

/**
 * Whether the in-memory repository's records are shared with copies of it:
 * the app's other repositories ask it something. Re-exported so that the
 * app module knows which can be copied.
 */
export const shared = (resource: Resource): boolean => asked(resource);

/** Whether a replace can end `Dangling`, and so has an enum of its own to end with. */
export const updateDangles = (resource: Resource): boolean =>
  supports(resource, "update") && dangles(resource);

export { dangles, pinned };

/** What the closure a field is asked about takes: text, or a whole number. */
const HOLDS_KEY: Readonly<Record<KeyType, string>> = {
  uuid: "&str",
  string: "&str",
  integer: "i64",
};

/** The name of that closure's type, by the same kind of key. */
const HAS: Readonly<Record<KeyType, (names: RustNames) => string>> = {
  uuid: (names) => names.hasText,
  string: (names) => names.hasText,
  integer: (names) => names.hasNumber,
};

/**
 * Whether a record of this resource can point at another of its own: then a
 * remove asks its own records first, and needs them to ask.
 */
const pointsAtItself = (resource: Resource): boolean =>
  resource.referencedBy.some((referrer) => referrer.from.name === resource.name);

const ARC = "std::sync::Arc";

const article = (noun: string): string => (/^[aeiou]/.test(noun) ? "an" : "a");

/** A field as the struct a body is read into names it. */
const planned = (plan: ModelPlan, name: string): FieldPlan | undefined =>
  plan.record.find((field) => field.name === name);

/**
 * The repository module's declarations for references: the fields a write
 * can be refused for, what can point at a record, and what the in-memory
 * repository is handed to ask the others with. Each only where something
 * can be so.
 */
export const referenceDeclarations = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
): readonly string[] => {
  const asks = asksOthers(resource);

  return [
    ...(dangles(resource)
      ? [
          `/// The fields of ${article(names.noun)} ${names.noun} that hold the key of another record. A write`,
          "/// that names a record there is not is not made, and ends `Dangling`, with the",
          "/// field.",
          "#[derive(Debug, Clone, Copy, PartialEq, Eq)]",
          `pub enum ${names.reference} {`,
          ...referenceVariants(resource).flatMap(({ field, to, variant }) => [
            // The name is the schema's own: written as a string, so that no
            // character of it can end the comment or the code.
            `/// ${rustString(field)}, which holds ${article(nounOf(to))} ${nounOf(to)}'s key.`,
            `${variant},`,
          ]),
          "}",
          "",
        ]
      : []),
    ...(pinned(resource)
      ? [
          `/// What can point at ${article(names.noun)} ${names.noun}: a resource, and its field that holds the key.`,
          "/// While one does, the record is not removed, and the remove ends",
          "/// `Referenced`. Sent as it is, in the answer to a delete that was refused.",
          "#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]",
          `pub struct ${names.referrer} {`,
          `/// The resource whose records point, by name: ${resource.referencedBy
            .map((referrer) => rustString(referrer.from.name))
            .filter((name, index, all) => all.indexOf(name) === index)
            .join(", ")}.`,
          "pub resource: &'static str,",
          "/// Its field that holds the key, named as a record is sent.",
          "pub field: &'static str,",
          "}",
          "",
        ]
      : []),
    // One alias for each kind of key a field here holds, in the order the
    // fields first hold them: two fields of one kind share it.
    ...asks.holds
      .map((reference) => reference.to.key.type)
      .map((type) => [HAS[type](names), HOLDS_KEY[type]] as const)
      .filter(([alias], index, all) => all.findIndex(([other]) => other === alias) === index)
      .flatMap(([alias, key]) => [
        "/// Whether another repository has a record with a key, asked of it.",
        `pub type ${alias} = dyn Fn(${key}) -> bool + Send + Sync;`,
        "",
      ]),
    ...(asks.pointedAt
      ? [
          `/// What among the app's other records holds ${article(names.noun)} ${names.noun}'s key, asked of them.`,
          `pub type ${names.pointedAt} = dyn Fn(&${names.key}) -> Option<${names.referrer}> + Send + Sync;`,
          "",
        ]
      : []),
    ...(asks.holds.length > 0
      ? [
          "/// Whether there is a record with a key, for each field that holds the key of",
          "/// another resource's: what a foreign key asks. A field that is `None` is not",
          "/// asked about, as a table with no foreign key would not ask.",
          "#[derive(Clone, Default)]",
          `pub struct ${names.holds} {`,
          ...asks.holds.flatMap((reference) => [
            `/// Whether there is ${article(nounOf(reference.to))} ${nounOf(reference.to)} with this key, for ${rustString(reference.field)}.`,
            `pub ${planned(plan, reference.field)?.ident ?? reference.field}: Option<${ARC}<${HAS[reference.to.key.type](names)}>>,`,
          ]),
          "}",
          "",
        ]
      : []),
    ...(asking(resource)
      ? [
          `/// What ${article(names.noun)} ${names.noun}'s in-memory repository asks the app's other ones, to`,
          "/// keep what a database's foreign keys keep: a write that names a record there",
          "/// is not is not made, and a record another points at is not removed. The",
          "/// app's `memory_repositories` fills it. Left at its default, nothing is asked.",
          "#[derive(Clone, Default)]",
          `pub struct ${names.asks} {`,
          ...(asks.holds.length > 0 ? [`pub holds: ${names.holds},`] : []),
          ...(asks.pointedAt
            ? [
                `/// What among the other resources' records holds ${article(names.noun)} ${names.noun}'s key, asked`,
                "/// before the record with it is removed.",
                `pub pointed_at: Option<${ARC}<${names.pointedAt}>>,`,
              ]
            : []),
          "/// Taken by each write that asks another repository, before its own records",
          "/// and until it is done: the app hands every repository the same one. Two",
          "/// such writes then never come between each other's question and what each",
          "/// writes, and none holds its own records while it waits for another's.",
          `pub gate: ${ARC}<Mutex<()>>,`,
          "}",
          "",
          // What it holds are functions, which say nothing of themselves.
          `impl std::fmt::Debug for ${names.asks} {`,
          "fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {",
          `formatter.debug_struct(${rustString(names.asks)}).finish_non_exhaustive()`,
          "}",
          "}",
          "",
        ]
      : []),
  ];
};

/** What a field of the input holds, as what it is asked about with: an `Option<&str>` or an `Option<i64>`. */
const sentKey = (field: FieldPlan): string => {
  const optional = field.type.startsWith("Option<");
  const text = field.type.includes("String");

  return text
    ? optional
      ? `input.${field.ident}.as_deref()`
      : `Some(input.${field.ident}.as_str())`
    : optional
      ? `input.${field.ident}`
      : `Some(input.${field.ident})`;
};

/** Whether a create names the record's own key, which a field may point at. */
const ownKey = (resource: Resource): boolean =>
  supports(resource, "create") && resource.key.mintedBy === "client" && inward(resource).length > 0;

/**
 * Whether there is a record with a key, for a field that points at a record
 * of this resource: one it holds, or the record being written, whose key a
 * client chose. A database finds that one too: the row is there by the time
 * the key is looked for.
 */
const heldHere = (resource: Resource): string => {
  const own = ownKey(resource);

  // No `default` arm: a new kind of key has to say how it is found.
  switch (resource.key.type) {
    case "uuid":
      return own
        ? "|key| {\nlet key = key.to_ascii_lowercase();\nown == Some(&key) || held.records.contains_key(&key)\n}"
        : "|key| held.records.contains_key(&key.to_ascii_lowercase())";
    case "string":
      return own
        ? "|key| own.is_some_and(|own| own == key) || held.records.contains_key(key)"
        : "|key| held.records.contains_key(key)";
    case "integer":
      return own
        ? "|key| own == Some(&key) || held.records.contains_key(&key)"
        : "|key| held.records.contains_key(&key)";
  }
};

/**
 * The functions the in-memory repository's writes and removes ask with:
 * `absent`, `dangling` and `referrer`, each where something can be refused.
 */
export const referenceFunctions = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
): readonly string[] => {
  const pointing = referenceVariants(resource);
  const asks = asksOthers(resource);
  const own = ownKey(resource);
  const reads = inward(resource).length > 0;
  const parameters = [
    `input: &${names.input}`,
    ...(reads ? ["held: &Held"] : []),
    ...(asks.holds.length > 0 ? [`holds: &${names.holds}`] : []),
    ...(own ? [`own: Option<&${names.key}>`] : []),
  ];
  const conditions = pointing.flatMap((reference) => {
    const field = planned(plan, reference.field);

    if (field === undefined) return [];

    const asked =
      reference.to.name === resource.name
        ? heldHere(resource)
        : `|key| holds.${field.ident}.as_ref().is_none_or(|holds| holds(key))`;

    return [{ variant: reference.variant, test: `!present(${sentKey(field)}, ${asked})` }];
  });
  const ownReferrers = resource.referencedBy.filter(
    (referrer) => referrer.from.name === resource.name,
  );
  const keyIdent = plan.key.ident;
  const holdsOwn = (fieldName: string): string => {
    const field = planned(plan, fieldName);
    const ident = field?.ident ?? fieldName;
    const optional = field?.type.startsWith("Option<") === true;

    return optional
      ? resource.key.type === "integer"
        ? `record.${ident} == Some(*key)`
        : `record.${ident}.as_ref() == Some(key)`
      : `record.${ident} == *key`;
  };
  const others = removesAsk(resource)
    ? "asks.pointed_at.as_ref().and_then(|pointed_at| pointed_at(key))"
    : "None";

  return [
    ...(dangles(resource)
      ? [
          "/// Whether a field names a record there is: `true` for a blank, which points",
          "/// at nothing and is not asked about, and otherwise what `holds` says of the",
          "/// key it holds.",
          "fn present<K>(key: Option<K>, holds: impl FnOnce(K) -> bool) -> bool {",
          "key.is_none_or(holds)",
          "}",
          "",
          "/// What a database's foreign keys ask of a write: that each field which holds",
          "/// another record's key holds one there is. Answers the first that does not,",
          "/// in the schema's order, which is the order a table's keys are checked in.",
          `fn dangling(${parameters.join(", ")}) -> Option<${names.reference}> {`,
          ...conditions.flatMap(({ variant, test }, index) => [
            `${index === 0 ? "if" : "} else if"} ${test} {`,
            `Some(${names.reference}::${variant})`,
          ]),
          "} else {",
          "None",
          "}",
          "}",
          "",
        ]
      : []),
    ...(pinned(resource)
      ? [
          "/// What a database's foreign keys ask of a remove: that no record holds the key",
          "/// of the one that goes. Answers the first thing found that does: this",
          "/// resource's own records, then the app's others. A record that only itself",
          "/// points at is removed, as a database removes a row that only itself holds.",
          `fn referrer(${[...(pointsAtItself(resource) ? ["held: &Held"] : []), ...(removesAsk(resource) ? [`asks: &${names.asks}`] : []), `key: &${names.key}`].join(", ")}) -> Option<${names.referrer}> {`,
          ...(ownReferrers.length === 0
            ? [others]
            : [
                ...ownReferrers.flatMap((referrer, index) => [
                  `${index === 0 ? "if" : "} else if"} held`,
                  ".records",
                  ".values()",
                  `.any(|record| ${holdsOwn(referrer.field)} && record.${keyIdent} != *key)`,
                  "{",
                  `Some(${names.referrer} { resource: ${rustString(referrer.from.name)}, field: ${rustString(referrer.field)} })`,
                ]),
                "} else {",
                others,
                "}",
              ]),
          "}",
          "",
        ]
      : []),
  ];
};

/**
 * What the in-memory repository's own `impl` holds beside `new` and `held`:
 * how it is handed what it asks, and what the others ask of it.
 */
export const memoryMethods = (resource: Resource, names: RustNames): readonly string[] => [
  ...(asking(resource)
    ? [
        "/// The same records, asking the app's other repositories what `asks` says. A",
        "/// copy made before is the same records too, and asks nothing: it is what the",
        "/// app hands another repository to ask this one with.",
        "#[must_use]",
        `pub fn asking(self, asks: ${names.asks}) -> Self {`,
        "Self { asks, ..self }",
        "}",
        "",
        "/// The app's gate, taken by a write that asks another repository: see",
        `/// \`${names.asks}::gate\`.`,
        "fn gate(&self) -> MutexGuard<'_, ()> {",
        "self.asks.gate.lock().unwrap_or_else(PoisonError::into_inner)",
        "}",
        "",
      ]
    : []),
  ...(pointedAtByOthers(resource)
    ? [
        `/// Whether there is ${article(names.noun)} ${names.noun} with this key: what another repository asks`,
        "/// before it writes a record that points at one.",
        ...(resource.key.type === "uuid"
          ? [
              "///",
              "/// In whatever case it was written: a database compares a uuid as the number",
              "/// it is.",
            ]
          : []),
        // No `default` arm: a new kind of key has to say how it is looked up.
        ...((): readonly string[] => {
          switch (resource.key.type) {
            case "uuid":
              return [
                "pub fn has(&self, key: &str) -> bool {",
                "self.held().records.contains_key(&key.to_ascii_lowercase())",
                "}",
              ];
            case "string":
              return [
                "pub fn has(&self, key: &str) -> bool {",
                "self.held().records.contains_key(key)",
                "}",
              ];
            case "integer":
              return [
                "pub fn has(&self, key: i64) -> bool {",
                "self.held().records.contains_key(&key)",
                "}",
              ];
          }
        })(),
        "",
      ]
    : []),
  ...(outward(resource).length > 0
    ? [
        `/// Whether ${article(names.noun)} ${names.noun} holds this key in the field, named as a record is`,
        "/// sent: what another repository asks before it removes the record with the",
        "/// key. Compared as JSON, which is what a key is to whoever asks.",
        "pub fn pointing(&self, field: &str, key: &serde_json::Value) -> bool {",
        "self.held().records.values().any(|record| {",
        "serde_json::to_value(record).is_ok_and(|held| held.get(field) == Some(key))",
        "})",
        "}",
        "",
      ]
    : []),
];

/** The gate, taken first, in a write that asks another repository. */
export const gated = (resource: Resource, kind: "write" | "remove"): readonly string[] =>
  (kind === "write" ? writesAsk(resource) : removesAsk(resource))
    ? ["let _gate = self.gate();"]
    : [];

/** The arguments `dangling` is called with, as a create or an update calls it. */
export const danglingCall = (resource: Resource, own: string | undefined): string =>
  `dangling(${[
    "&input",
    ...(inward(resource).length > 0 ? ["&held"] : []),
    ...(writesAsk(resource) ? ["&self.asks.holds"] : []),
    ...(ownKey(resource) ? [own ?? "None"] : []),
  ].join(", ")})`;

/** The arguments `referrer` is called with, as a remove calls it. */
export const referrerCall = (resource: Resource): string =>
  `referrer(${[...(pointsAtItself(resource) ? ["&held"] : []), ...(removesAsk(resource) ? ["&self.asks"] : []), "&key"].join(", ")})`;

/**
 * What the app module is told of a resource's in-memory repository, to wire
 * it to the others: whether a copy of it is the same records, and what it is
 * handed to ask them with. Nothing where nothing is asked, which is most.
 */
export const mountedLinks = (
  resource: Resource,
  names: RustNames,
  plan: ModelPlan,
): Pick<AxumMounted, "shared" | "asks"> => {
  const asks = asksOthers(resource);

  return {
    ...(shared(resource) ? { shared: true } : {}),
    ...(asking(resource)
      ? {
          asks: {
            type: names.asks,
            ...(asks.holds.length === 0
              ? {}
              : {
                  holds: {
                    type: names.holds,
                    fields: asks.holds.map((reference) => ({
                      ident: planned(plan, reference.field)?.ident ?? reference.field,
                      of: reference.to.slug,
                      integer: reference.to.key.type === "integer",
                    })),
                  },
                }),
            ...(asks.pointedAt
              ? {
                  pointedAt: {
                    referrer: names.referrer,
                    key: names.key,
                    integer: resource.key.type === "integer",
                    by: resource.referencedBy
                      .filter((referrer) => referrer.from.name !== resource.name)
                      .map((referrer) => ({
                        by: referrer.from.slug,
                        resource: referrer.from.name,
                        field: referrer.field,
                      })),
                  },
                }
              : {}),
          },
        }
      : {}),
  };
};
