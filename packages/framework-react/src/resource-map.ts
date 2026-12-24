import { quoted } from "./sayings.js";

/**
 * The module that says what an app is made of: every resource, and for each
 * what was generated for it.
 *
 * The module of pages (`app-pages.ts`) is what an app that draws the
 * generated pages reads. An app with a screen of its own draws a resource's
 * form or its record there, and to find them it had to know what formation
 * calls its files. It read them by a glob and cast what it found, since a glob
 * knows nothing of what is in a file. Here each is under the resource's name,
 * with its own type.
 *
 * Beside the module of pages and not in it, and that module is not made from
 * this one. Whatever imports this imports every resource's form and record,
 * and an app that only draws the pages should not have to load them twice
 * over in one module. Both are written from the same resources in one run.
 */

/** Something this module imports: its module, as this file imports it, and its name there. */
type Exported = Readonly<{ from: string; name: string }>;

export type ResourceMapEntry = Readonly<{
  /** The entity's name: `Answer`. */
  name: string;
  /** What many of them are called: `Answers`. */
  title: string;
  /** The segment it is under, which is its name in the map: `answers`. */
  slug: string;
  /** Where the API has it, under the API's own address: `/answers`. */
  path: string;
  /** The property of a record that is its key. */
  key: string;
  /** Whether its list can be followed. */
  followed: boolean;
  /** The fields its form is given, in the order they were named. */
  given: readonly string[];
  /** The fields that point at another resource in the map, each with that one's segment. */
  pointsAt: readonly Readonly<{ field: string; to: string }>[];
  client: Readonly<{
    from: string;
    factory: string;
    /** Exported type of one record as the client hands it back. */
    record?: string;
    /** The method that makes a record and the `kind` it answers with, where it has one. */
    create?: Readonly<{ name: string; done: string }>;
  }>;
  form?: Readonly<{
    /** The form's folder, as this file imports it. */
    from: string;
    component: string;
    /** The hook that returns the form's handle. */
    hook: string;
  }>;
  /** What turns the client's answer into the form's outcome. */
  outcome?: Exported;
  /** The component that draws one record, and nothing else. */
  details?: Exported;
  /** The page of the list, and the page of one record. */
  listPage?: Exported;
  recordPage?: Exported;
}>;

export type ResourceMapInput = Readonly<{
  /** The module of pages, as this file imports it: where `Api` is. */
  pages: string;
  resources: readonly ResourceMapEntry[];
}>;

/** `AnswerCreate`. Nothing imported here is called so: each of those ends in what it is. */
const createName = (entry: ResourceMapEntry): string => `${entry.name}Create`;

type Creates = ResourceMapEntry &
  Readonly<{
    client: Readonly<{ record: string; create: Readonly<{ name: string; done: string }> }>;
    form: NonNullable<ResourceMapEntry["form"]>;
    outcome: Exported;
  }>;

/** Whether a form that makes a record can be put together for it, and with what. */
const creates = (entry: ResourceMapEntry): entry is Creates =>
  entry.client.create !== undefined &&
  entry.client.record !== undefined &&
  entry.form !== undefined &&
  entry.outcome !== undefined;

const typed = (
  entry: ResourceMapEntry,
): entry is ResourceMapEntry & Readonly<{ client: Readonly<{ record: string }> }> =>
  entry.client.record !== undefined;

const importsOf = (entry: ResourceMapEntry): readonly string[] => [
  `import { ${entry.client.factory} } from ${quoted(entry.client.from)};`,
  ...(entry.client.record === undefined
    ? []
    : [`import type { ${entry.client.record} } from ${quoted(entry.client.from)};`]),
  ...(entry.form === undefined
    ? []
    : [
        `import { ${entry.form.component}, ${entry.form.hook} } from ${quoted(entry.form.from)};`,
        ...(creates(entry)
          ? [`import type { ${entry.form.component}Props } from ${quoted(entry.form.from)};`]
          : []),
      ]),
  ...[entry.outcome, entry.details, entry.listPage, entry.recordPage].flatMap((found) =>
    found === undefined ? [] : [`import { ${found.name} } from ${quoted(found.from)};`],
  ),
];

const madeClient = (entry: ResourceMapEntry): string =>
  `${entry.client.factory}({ url: \`\${api.url}${entry.path}\`, fetch: api.fetch })`;

const createOf = (entry: Creates): readonly string[] => [
  `const ${createName(entry)} = ({ api, onCreated, said, ...form }: Creating<${entry.form.component}Props, ${quoted(entry.slug)}, Parameters<typeof ${entry.outcome.name}>[1]>): ReactElement => {`,
  `  const client = useMemo(() => ${madeClient(entry)}, [api.url, api.fetch]);`,
  `  const { reset } = ${entry.form.hook}();`,
  "",
  "  return (",
  `    <${entry.form.component}`,
  "      {...form}",
  "      onSubmit={async (data, still) => {",
  `        const reply = await client.${entry.client.create.name}(data);`,
  "",
  `        if (reply.kind === ${quoted(entry.client.create.done)}) {`,
  "          // Somebody may have typed on, or be on another thread: what the form",
  "          // holds by now is only emptied where it is what was just saved.",
  "          if (still()) reset();",
  `          onCreated({ resource: ${quoted(entry.slug)}, record: reply.record });`,
  "        }",
  "",
  `        return ${entry.outcome.name}(reply, said);`,
  "      }}",
  "    />",
  "  );",
  "};",
  "",
];

const entryOf = (entry: ResourceMapEntry): readonly string[] => [
  `  ${quoted(entry.slug)}: {`,
  `    name: ${quoted(entry.name)},`,
  `    title: ${quoted(entry.title)},`,
  `    path: ${quoted(entry.path)},`,
  `    key: ${quoted(entry.key)},`,
  `    followed: ${String(entry.followed)},`,
  `    given: [${entry.given.map(quoted).join(", ")}],`,
  `    pointsAt: { ${entry.pointsAt.map(({ field, to }) => `${quoted(field)}: ${quoted(to)}`).join(", ")} },`,
  `    clientFor: (api: Api) => ${madeClient(entry)},`,
  ...(entry.form === undefined
    ? []
    : [`    Form: ${entry.form.component},`, `    useForm: ${entry.form.hook},`]),
  ...(entry.outcome === undefined ? [] : [`    outcomeOf: ${entry.outcome.name},`]),
  ...(creates(entry) ? [`    Create: ${createName(entry)},`] : []),
  ...(entry.details === undefined ? [] : [`    Details: ${entry.details.name},`]),
  ...(entry.listPage === undefined ? [] : [`    ListPage: ${entry.listPage.name},`]),
  ...(entry.recordPage === undefined ? [] : [`    RecordPage: ${entry.recordPage.name},`]),
  "  },",
];

/** The module's text, not yet formatted. */
export const emitResourceMap = ({ pages, resources }: ResourceMapInput): string => {
  const making = resources.filter(creates);
  const recorded = resources.filter(typed);
  const detailed = recorded.filter((entry) => entry.details !== undefined);
  const drawn = making.length > 0 || detailed.length > 0;

  return [
    ...(making.length > 0 ? ['import { useMemo } from "react";'] : []),
    ...(drawn ? ['import type { ReactElement } from "react";'] : []),
    ...(drawn ? [""] : []),
    ...[...resources.flatMap(importsOf)].sort(),
    ...(resources.length > 0 ? [`import type { Api } from ${quoted(pages)};`] : []),
    "",
    "// What this app is made of: every resource in formation.config.json, by the",
    "// segment it is under, with what is generated for it. Generated: `formation",
    "// sync` rewrites it. A screen of the app's own finds a resource's form, its",
    "// client and its record here, and does not have to know how the files are",
    "// laid out. A resource has only what was generated for it: one that cannot be",
    "// created has no `Create`, and to ask for it is a type error.",
    "",
    ...(making.length > 0
      ? [
          "/**",
          " * What a form that makes a record is handed: what the form is, less what",
          " * sends it, and where to send it. `onCreated` is handed the record beside its",
          " * resource's name (`RecordIn`), and the form is by then empty, unless it holds",
          " * something other than what was saved. `said` is for a better sentence than",
          " * the resource's own for one of the answers.",
          " */",
          'type Creating<FormProps, Name extends keyof ResourceRecords, Said> = Omit<FormProps, "onSubmit"> &',
          "  Readonly<{ api: Api; onCreated: (made: RecordIn<Name>) => void; said?: Said }>;",
          "",
          ...making.flatMap(createOf),
        ]
      : []),
    "export const resources = {",
    ...resources.flatMap(entryOf),
    "} as const;",
    "",
    "export type ResourceName = keyof typeof resources;",
    "",
    "/** In the order formation.config.json lists them. */",
    `export const resourceNames: readonly ResourceName[] = [${resources.map(({ slug }) => quoted(slug)).join(", ")}];`,
    "",
    "/** One record of each resource, as its client hands it back. */",
    "export type ResourceRecords = Readonly<{",
    ...recorded.map(({ slug, client }) => `  ${quoted(slug)}: ${client.record};`),
    "}>;",
    "",
    "export type RecordOf<Name extends keyof ResourceRecords> = ResourceRecords[Name];",
    "",
    "/**",
    " * A record beside the name of its resource, for a screen that holds records of",
    ' * several: `RecordIn<"a" | "b">` is one of a or one of b, and to look at the name',
    " * is to know which.",
    " */",
    "export type RecordIn<Name extends keyof ResourceRecords> = {",
    "  [Each in Name]: Readonly<{ resource: Each; record: ResourceRecords[Each] }>;",
    "}[Name];",
    "",
    ...(recorded.length === 0
      ? []
      : [
          "/**",
          " * One made of a record that a client answered with: hand it the name the",
          " * client was found by. Where that is one of several, the compiler cannot hold",
          " * the two to each other, and takes the caller's word for it.",
          " */",
          "export const recordIn = <Name extends keyof ResourceRecords>(",
          "  resource: Name,",
          "  record: ResourceRecords[Name],",
          "): RecordIn<Name> => ({ resource, record }) as RecordIn<Name>;",
          "",
        ]),
    // With no resource there is no name to look through, and the look does
    // not compile.
    ...(resources.length === 0
      ? []
      : [
          "/**",
          " * The resources whose form is given these fields, all of them and no others:",
          " * the kinds of thing that can be put under one that a screen already shows.",
          " */",
          "export type GivenExactly<Field extends string> = {",
          '  [Name in ResourceName]: [(typeof resources)[Name]["given"][number]] extends [Field]',
          '    ? [Field] extends [(typeof resources)[Name]["given"][number]]',
          "      ? Name",
          "      : never",
          "    : never;",
          "}[ResourceName];",
          "",
          "/**",
          ' * `GivenExactly`, as names to look through: `givenExactly("threadId", "questionId")`.',
          " * With no field named, the resources whose form is given nothing: those that can",
          " * be created anywhere. The `never` is what says so to the compiler.",
          " */",
          "export const givenExactly = <Field extends string = never>(",
          "  ...fields: readonly Field[]",
          "): readonly GivenExactly<Field>[] =>",
          "  resourceNames.filter((name): name is GivenExactly<Field> => {",
          "    const given: readonly string[] = resources[name].given;",
          "",
          "    return (",
          "      fields.every((field) => given.includes(field)) &&",
          "      given.every((name) => fields.some((field) => field === name))",
          "    );",
          "  });",
          "",
        ]),
    ...(detailed.length === 0
      ? []
      : [
          "const DETAILS: {",
          "  readonly [Name in DetailedName]: (",
          "    props: Readonly<{ record: ResourceRecords[Name] }>,",
          "  ) => ReactElement;",
          "} = {",
          ...detailed.map(({ slug, details }) => `  ${quoted(slug)}: ${details?.name ?? ""},`),
          "};",
          "",
          "/** The resources a record of which can be drawn. */",
          `export type DetailedName = ${detailed.map(({ slug }) => quoted(slug)).join(" | ")};`,
          "",
          "/**",
          " * A record of whichever resource it is, drawn by that resource's own details.",
          " * For a screen that holds records of several, each beside its resource's name.",
          " */",
          "export const DetailsOf = <Name extends DetailedName>({",
          "  resource,",
          "  record,",
          "}: Readonly<{ resource: Name; record: ResourceRecords[Name] }>): ReactElement => {",
          "  const Details: (props: Readonly<{ record: ResourceRecords[Name] }>) => ReactElement =",
          "    DETAILS[resource];",
          "",
          "  return <Details record={record} />;",
          "};",
          "",
        ]),
  ].join("\n");
};
