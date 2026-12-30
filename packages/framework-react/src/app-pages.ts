import { unusedName } from "@formationjs/core";

import { quoted } from "./sayings.js";

/**
 * The module that lists every page of an app: one entry per resource that has
 * a page, each with where it is, what the navigation calls it, who is shown
 * it, and the component that draws it.
 *
 * It is to a web app what the module that mounts every resource's routes is
 * to a server: the one generated file that is about all of the resources at
 * once, so that a resource added to the config turns up in the navigation
 * without anybody editing the app's own files. Those files (the frame, the
 * navigation's look, how somebody signs in) are the project's and are never
 * rewritten. They read this module and nothing else that is generated.
 *
 * Text and not a tree, as a page's hook is: it is a list of imports and
 * objects, and the one piece of markup in it hands props to a component.
 */

/**
 * Who an operation is open to. The same three shapes as a resource's own
 * grant, restated here because this package draws React and does not know
 * what a resource is.
 */
export type PageGrant =
  | Readonly<{ kind: "anyone" }>
  | Readonly<{ kind: "signed-in" }>
  | Readonly<{ kind: "roles"; roles: readonly string[] }>;

/** The operations an app has a button, a list or a page of its own for. */
export type PageOperation = "list" | "read" | "create" | "update" | "delete";

export type AppPageInput = Readonly<{
  /** The entity's name: `Order`. */
  name: string;
  /** What the navigation calls its page: `Purchase orders`. */
  title: string;
  /** Its URL segment, in the app and under the API alike: `purchase-orders`. */
  slug: string;
  /** Where the API has it, if that is not under `slug`: `/v2/people`, in an API with paths of its own. */
  path?: string;
  client: Readonly<{
    /** The client's module, as this file imports it. */
    from: string;
    /** The exported function that makes a client. */
    factory: string;
    /** Exported type of one record as the client hands it back. Needed beside `theirs`. */
    record?: string;
    /**
     * The function that hands a client back with its reads asked through the
     * app's cache, and its module as this file imports it. Only where the
     * project keeps a cache (`data` below). Given, a page that is handed
     * this resource's client, because its records point here, is handed one
     * that reads through the cache.
     */
    through?: Readonly<{ from: string; name: string }>;
  }>;
  page: Readonly<{
    /** The page component's module, as this file imports it. */
    from: string;
    component: string;
    /** The buttons the page can draw, which are the ones `may` can withhold. */
    can: Readonly<{ create: boolean; edit: boolean; remove: boolean }>;
    /**
     * Set where it creates only while it is drawn under another record (`under` of
     * that record's page). The page of the whole list then has no such button, and is
     * told nothing of who may.
     */
    createsUnder?: true;
  }>;
  /**
   * The page for one record, where the resource has one: its module and its
   * component, and the property of a record that is its key, which that
   * page's address ends in. Given, the app has an address for each record
   * (`/purchase-orders/42`) and the list's View goes there. `related` is
   * which of the fields in `related` below that page takes the other resource
   * for, where that is not all of them.
   */
  record?: Readonly<{
    from: string;
    component: string;
    key: string;
    related?: readonly string[];
    /**
     * Set where that page makes the moves of its record's state, and so
     * takes which of them the viewer may make (`may`). `grants` is who may
     * make a move besides whoever may update, by the word moved to, as the
     * routes hold it: a word with none is open to whoever may update. A list
     * of pairs, since a word is the schema's text and may be no key of an
     * object.
     *
     * In a project that identifies its callers the page is then told both:
     * whether the viewer may update (and, with `theirs`, whether the record
     * is theirs to), and for each word whether they hold what its move asks.
     * In one that does not, it is told nothing and offers every move.
     */
    moves?: Readonly<{ grants: readonly Readonly<{ to: string; grant: PageGrant }>[] }>;
    /**
     * The lists drawn under the record, in order: each another entry's page, named by
     * its `slug`, held to the records whose field `by` is this record's key. The page
     * for one record then takes `drawUnder`, and each page named takes `under`. Each is
     * drawn by a component declared here, `<Name><Others>List`, since this is the one
     * module that may know of both. One that names no page here is left out.
     *
     * One with `as` "stream" is drawn by that entry's `stream` and not by its page, and takes
     * its place under the record as a list does.
     */
    under?: readonly Readonly<{ list: string; by: string; as?: "list" | "stream" }>[];
  }>;
  /**
   * The component its records are drawn as a stream by, where some `under` names them
   * so. `related` is which of the fields in `related` below it takes the other resource
   * for. `create` is set where it has the form a record is made with, and `me` where a
   * record says who made it: it is then told who is looking.
   */
  stream?: Readonly<{
    from: string;
    component: string;
    related: readonly string[];
    create?: true;
    me?: true;
  }>;
  /**
   * The fields of its records that point at another resource's records, each
   * with the name of the page of that resource (`name` of another entry, or of
   * this one). Each such page's client is made here as this page's is, and
   * handed to this page and to its page for one record (`related`), with a
   * link to that resource's page for one record where it has one. A field
   * pointing at a resource with no page here gets nothing.
   */
  related?: readonly Readonly<{ field: string; to: string }>[];
  /**
   * Who each operation is open to, in a project that identifies its callers.
   * Absent in one that does not, where every page is shown to everybody and
   * no button is withheld.
   */
  access?: Readonly<Partial<Record<PageOperation, PageGrant>>>;
  /**
   * Whether a record is the viewer's to change and to delete, each where the
   * record says so and not everybody `access` lets through may. A TypeScript
   * expression over `record` and `subject`, and the one the service's own
   * handlers ask, made by what makes theirs: this package knows no rule, and
   * one it wrote for itself would be a second reading of it. The page the
   * entry is for must take the question (`ListPageStateInput.byRecord`).
   */
  theirs?: Readonly<Partial<Record<"update" | "delete", string>>>;
  /**
   * Set where the page follows its list. In a project that identifies its
   * callers it is then drawn anew for another viewer: a connection was opened
   * as the last one, and the service goes on telling it what that one may see.
   */
  followed?: true;
}>;

export type AppPagesInput = Readonly<{
  /** How callers are identified, as the project's config names it. Absent where they are not. */
  authentication?: string;
  /**
   * The path the service answers with who it takes the caller to be, under its
   * own address. Absent where it has no such path: a project that asks nobody.
   */
  callerPath?: string;
  pages: readonly AppPageInput[];
  /**
   * The provider every page is drawn under, where the project keeps what its
   * routes answered in one cache: its name, and its module as this file
   * imports it (`./data`). It is handed how the page reaches the API and who
   * is looking, which is what says whose the cache is, so every page then
   * takes `viewer`, with buttons to withhold or without. `cache` is the
   * function of the same module that finds that cache, for the clients a
   * page is handed of other resources (`through` of a page's client).
   * Absent, each page keeps what it was answered for itself, and this module
   * is the one written before there was a choice, to the letter.
   */
  data?: AppPagesData;
}>;

/** The provider of an app's cache, as the module of pages is told of it. */
export type AppPagesData = Readonly<{ from: string; provider: string; cache: string }>;

/** A grant as the generated module spells it: one of two words, or the roles. */
const grantText = (grant: PageGrant): string => {
  switch (grant.kind) {
    case "anyone":
      return quoted("anyone");
    case "signed-in":
      return quoted("signed-in");
    case "roles":
      return `[${grant.roles.map(quoted).join(", ")}]`;
  }
};

/** `PurchaseOrder` → `PURCHASE_ORDER_OPEN_TO`. */
const rulesName = (name: string): string =>
  `${name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase()}_OPEN_TO`;

/** What the module calls what it declares for one page. */
type PageNames = Readonly<{
  /** The component drawn at the page's address: `PurchaseOrderPage`. */
  page: string;
  /** The one drawn at a record's: `PurchaseOrderRecordPage`. */
  record: string;
  /** `PURCHASE_ORDER_OPEN_TO` */
  rules: string;
  /** `PURCHASE_ORDER_THEIRS` */
  theirs: string;
  /** `PURCHASE_ORDER_MOVES` */
  moves: string;
  /** What a page calls a client it makes of this resource beside its own: `purchaseOrderClient`. */
  client: string;
}>;

/** A page with what is declared for it named: what the rest of this file writes from. */
type NamedPage = AppPageInput &
  Readonly<{
    names: PageNames;
    /** The components that draw a list under one of its records, one for each of `record.under`. */
    lists: readonly string[];
  }>;

/** What the module says itself, whatever its pages are. */
const OWN_NAMES: readonly string[] = [
  "useMemo",
  "MouseEvent",
  "ReactElement",
  "Api",
  "Viewer",
  "Navigation",
  "PageProps",
  "RecordPageProps",
  "AppPage",
  "Grant",
  "authentication",
  "callerPath",
  "allows",
  "theirs",
  "whose",
  "pages",
];

/** Every name a page's imports put in scope, whether or not this page's all are written. */
const importedFor = (page: AppPageInput): readonly string[] => [
  page.page.component,
  page.client.factory,
  ...(page.client.record === undefined ? [] : [page.client.record]),
  ...(page.client.through === undefined ? [] : [page.client.through.name]),
  ...(page.record === undefined ? [] : [page.record.component]),
  ...(page.stream === undefined ? [] : [page.stream.component]),
];

/** How each name is made from a resource's, and what it is made into where something has it. */
const NAMED: Readonly<
  Record<
    keyof PageNames,
    Readonly<{ wanted: (name: string) => string; next: (name: string) => string }>
  >
> = {
  page: { wanted: (name) => `${name}Page`, next: (name) => name.replace(/Page$/, "AppPage") },
  record: {
    wanted: (name) => `${name}RecordPage`,
    next: (name) => name.replace(/RecordPage$/, "OneRecordPage"),
  },
  rules: { wanted: rulesName, next: (name) => `${name}_` },
  theirs: {
    wanted: (name) => rulesName(name).replace(/_OPEN_TO$/, "_THEIRS"),
    next: (name) => `${name}_`,
  },
  moves: {
    wanted: (name) => rulesName(name).replace(/_OPEN_TO$/, "_MOVES"),
    next: (name) => `${name}_`,
  },
  client: {
    wanted: (name) => `${name.charAt(0).toLowerCase()}${name.slice(1)}Client`,
    next: (name) => name.replace(/Client$/, "AppClient"),
  },
};

/** One kind of name for every page in turn, each round what is in scope and those before it. */
const namedRound = (
  kind: keyof PageNames,
  pages: readonly AppPageInput[],
  taken: readonly string[],
): readonly string[] =>
  pages.reduce<readonly string[]>(
    (names, page) => [
      ...names,
      unusedName(NAMED[kind].wanted(page.name), [...taken, ...names], NAMED[kind].next),
    ],
    [],
  );

/** `Purchase orders` as a part of a component's name: `PurchaseOrders`. */
const inPascal = (title: string): string =>
  title
    .split(/[^A-Za-z0-9]+/)
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join("");

/** The names of the lists under each page's record, each round what is in scope and those before it. */
const listsNamed = (
  pages: readonly AppPageInput[],
  taken: readonly string[],
): readonly (readonly string[])[] =>
  pages.reduce<readonly (readonly string[])[]>(
    (named, page) => [
      ...named,
      (page.record?.under ?? []).reduce<readonly string[]>(
        (names, { list }) => [
          ...names,
          unusedName(
            `${page.name}${inPascal(pages.find(({ slug }) => slug === list)?.title ?? "")}List`,
            [...taken, ...named.flat(), ...names],
            (name) => name.replace(/List$/, "UnderList"),
          ),
        ],
        [],
      ),
    ],
    [],
  );

/**
 * Every page with the names of what is declared for it, none of which is said
 * by anything else in the module.
 *
 * A page is drawn by `<Name>Page`, and that draws `<Name>ListPage`, which is
 * imported. So the page of a `TaskList` had the name of a `Task`'s list page,
 * and the module that imports the one and declares the other did not compile.
 * What is imported keeps its name, which the resource's folder exports. What
 * is declared here is seen by nobody else, so it gives way.
 *
 * The pages are named before the pages for one record, so where an `Order`
 * and an `OrderRecord` both want `OrderRecordPage` it is the page that has it.
 *
 * A client is declared inside a page and not beside it, and gives way too. In
 * there it hides an import of its name: the client of a `CreateOrder` was
 * called `createOrderClient`, which is what an `Order`'s is made with.
 */
const withNames = (
  pages: readonly AppPageInput[],
  data: AppPagesData | undefined,
): readonly NamedPage[] => {
  const scope = [
    ...OWN_NAMES,
    ...(data === undefined ? [] : [data.provider, data.cache]),
    ...pages.flatMap(importedFor),
  ];
  const page = namedRound("page", pages, scope);
  const record = namedRound("record", pages, [...scope, ...page]);
  // In capitals, which nothing above is. Each kind has an ending of its own.
  const rules = namedRound("rules", pages, scope);
  const theirs = namedRound("theirs", pages, scope);
  const moves = namedRound("moves", pages, scope);
  const client = namedRound("client", pages, scope);
  const lists = listsNamed(pages, [...scope, ...page, ...record]);

  return pages.map((one, index) => ({
    ...one,
    names: {
      page: page[index] ?? "",
      record: record[index] ?? "",
      rules: rules[index] ?? "",
      theirs: theirs[index] ?? "",
      moves: moves[index] ?? "",
      client: client[index] ?? "",
    },
    lists: lists[index] ?? [],
  }));
};

/** Which of a page's buttons answers to which operation's rule. */
const BUTTONS: Readonly<Record<keyof AppPageInput["page"]["can"], PageOperation>> = {
  create: "create",
  edit: "update",
  remove: "delete",
};

/** `record.id`, or `record["order-id"]` where the key is not a name. */
const at = (object: string, key: string): string =>
  /^[A-Za-z_$][\w$]*$/.test(key) ? `${object}.${key}` : `${object}[${quoted(key)}]`;

/**
 * The lines that make a client of a page's resource, bound to `name`. With
 * `through`, one that asks what it reads through the cache in scope.
 */
const madeClient = (page: NamedPage, name: string, through?: string): readonly string[] => {
  const made = `${page.client.factory}({ url: \`\${api.url}${page.path ?? `/${page.slug}`}\`, fetch: api.fetch })`;

  return [
    `  const ${name} = useMemo(`,
    `    () => ${through === undefined ? made : `${through}(cache, ${made})`},`,
    `    [${through === undefined ? "" : "cache, "}api.url, api.fetch],`,
    "  );",
  ];
};

/**
 * The pages a page's records point at, each once, with the fields that point
 * at it: a field that names a resource with no page here is left out, since
 * there is no client to hand it.
 */
const relatedOf = (
  page: NamedPage,
  pages: readonly NamedPage[],
): readonly Readonly<{ field: string; to: NamedPage }>[] =>
  (page.related ?? []).flatMap((related) => {
    const to = pages.find((candidate) => candidate.name === related.to);

    return to === undefined ? [] : [{ field: related.field, to }];
  });

/** The clients of the other resources a page's records point at: its own where it points at itself. */
const othersOf = (page: NamedPage, pages: readonly NamedPage[]): readonly NamedPage[] =>
  relatedOf(page, pages)
    .map(({ to }) => to)
    // By name: the page for one record is asked about as a page with fewer
    // fields that point (`ofRecord`), which is another object and the same page.
    .filter((to, index, all) => to.name !== page.name && all.indexOf(to) === index);

/**
 * Whether a page's records point at themselves in an app that keeps a cache:
 * the page is then handed its own client a second time, reading through it.
 */
const pointsAtItself = (
  page: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
): boolean =>
  data !== undefined &&
  page.client.through !== undefined &&
  relatedOf(page, pages).some(({ to }) => to.name === page.name);

/** Whether a page is handed any client that reads through the app's cache. */
const readsThrough = (
  page: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
): boolean =>
  data !== undefined && relatedOf(page, pages).some(({ to }) => to.client.through !== undefined);

/** The lines that make a page its client, which the list's page and the record's both begin with. */
const clientOf = (
  page: NamedPage,
  pages: readonly NamedPage[] = [],
  data?: AppPagesData,
): readonly string[] => [
  "  // Made when the API it calls changes and not on every render: a new client",
  "  // is a reason for the page to load again.",
  ...madeClient(page, "client"),
  ...(data === undefined || !readsThrough(page, pages, data)
    ? []
    : [
        "  // The cache of whoever is looking, which is the one the provider below",
        "  // draws with: what the page asks of another resource is asked through it.",
        `  const cache = ${data.cache}(api, viewer);`,
      ]),
  ...(pointsAtItself(page, pages, data)
    ? [
        "  // Its records point at each other: the same client, reading through the cache.",
        `  const ${page.names.client} = useMemo(() => ${page.client.through?.name ?? ""}(cache, client), [cache, client]);`,
      ]
    : []),
  ...othersOf(page, pages).flatMap((other) => [
    `  // The ${other.title.toLowerCase()} its records point at, asked by a client of their own.`,
    ...madeClient(
      other,
      other.names.client,
      data === undefined ? undefined : other.client.through?.name,
    ),
  ]),
  "",
];

/** `const related` for a page, or nothing where its records point at no page here. */
const relatedProp = (
  page: NamedPage,
  pages: readonly NamedPage[],
  data?: AppPagesData,
): readonly string[] => {
  const related = relatedOf(page, pages);
  // Its own client, where its records point at themselves: the one it was
  // made, or with a cache the one that reads through it.
  const own = pointsAtItself(page, pages, data) ? page.names.client : "client";

  return related.length === 0
    ? []
    : [
        "      // The other resources its records point at: each record is shown by",
        "      // what it is called, and linked to where the app can go to it.",
        "      related={{",
        ...related.flatMap(({ field, to }) => [
          `        ${/^[A-Za-z_$][\w$]*$/.test(field) ? field : quoted(field)}: {`,
          `          client: ${to.name === page.name ? own : to.names.client},`,
          ...(to.record === undefined
            ? []
            : [
                "          linkTo:",
                "            navigation === undefined",
                "              ? undefined",
                `              : (key) => navigation.linkTo(\`/${to.slug}/\${encodeURIComponent(String(key))}\`),`,
              ]),
          "        },",
        ]),
        "      }}",
      ];
};

/** Whether a page links to another resource's page for one record, and so needs `navigation`. */
const linksOut = (page: NamedPage, pages: readonly NamedPage[]): boolean =>
  relatedOf(page, pages).some(({ to }) => to.record !== undefined);

/** A page with only those of its fields that point which are `taken`. */
const taking = (page: NamedPage, taken: readonly string[] | undefined): NamedPage =>
  taken === undefined
    ? page
    : { ...page, related: (page.related ?? []).filter(({ field }) => taken.includes(field)) };

/** A page as its page for one record is made from it: with the fields that page takes something for. */
const ofRecord = (page: NamedPage): NamedPage => taking(page, page.record?.related);

/**
 * A page's markup as it is returned: under the provider of the app's cache
 * where there is one, and as it is where there is none. `drawn` is the lines
 * of the page's own element, as they stand inside `return (`.
 */
const provided = (data: AppPagesData | undefined, drawn: readonly string[]): readonly string[] =>
  data === undefined
    ? drawn
    : [
        "    // Under the app's cache, which is this viewer's: what the page reads is",
        "    // what every other page of theirs was answered, and what it writes they see.",
        `    <${data.provider} api={api} viewer={viewer}>`,
        ...drawn.map((line) => `  ${line}`),
        `    </${data.provider}>`,
      ];

/** One list under a record: the component that draws it, whose records it is of, the field that points here, and what it is drawn as. */
type UnderList = Readonly<{
  component: string;
  of: NamedPage;
  by: string;
  as: "list" | "stream";
}>;

const underOf = (page: NamedPage, pages: readonly NamedPage[]): readonly UnderList[] =>
  (page.record?.under ?? []).flatMap(({ list, by, as = "list" }, index) => {
    const of = pages.find(({ slug }) => slug === list);
    const component = page.lists[index];

    return of === undefined || component === undefined ? [] : [{ component, of, by, as }];
  });

/** What the page for one record is handed to draw under it, or nothing where it takes nothing. */
const drawnUnder = (page: NamedPage, pages: readonly NamedPage[]): readonly string[] => {
  const lists = underOf(page, pages);
  const whose = `String(${at("record", page.record?.key ?? "")})`;
  const drawn = lists.map(({ component, of }) => {
    // Alone, the record's key. Beside another list, what it is a list of as well:
    // two drawn side by side with one key are what React warns it may draw twice or
    // leave out. A resource is listed once under a record, so its path tells them apart.
    const key = lists.length === 1 ? whose : `\`${of.slug}/\${${whose}}\``;
    const element = `<${component} key={${key}} api={api} viewer={viewer} navigation={navigation} record={record} />`;

    return of.access?.list === undefined
      ? { element, test: undefined }
      : { element, test: `allows(viewer, ${of.names.rules}.list)` };
  });
  const [only] = drawn;

  return only === undefined
    ? []
    : [
        "      // The lists of the records that point at it, each for whoever may list them.",
        "      // By the record's key, so that another record's list is begun anew.",
        "      drawUnder={(record) => (",
        ...(drawn.length === 1
          ? [only.test === undefined ? only.element : `${only.test} ? ${only.element} : null`]
          : [
              "<>",
              ...drawn.map(({ element, test }) =>
                test === undefined ? element : `{${test} ? ${element} : null}`,
              ),
              "</>",
            ]),
        "      )}",
      ];
};

/** The component drawn at one record's address: the resource's own page for one, handed the key and the way back. */
const recordOf = (
  page: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
): readonly string[] =>
  page.record === undefined
    ? []
    : [
        // Who is looking is whose the cache is, and who may make a move.
        `const ${page.names.record} = ({ api, ${data === undefined && !hintsMoves(page) && underOf(page, pages).length === 0 ? "" : "viewer, "}id, navigation }: RecordPageProps): ReactElement => {`,
        ...clientOf(ofRecord(page), pages, data),
        "  return (",
        ...provided(data, [
          `    <${page.record.component}`,
          "      client={client}",
          "      id={id}",
          `      back={navigation?.linkTo(${quoted(`/${page.slug}`)})}`,
          ...relatedProp(ofRecord(page), pages, data),
          ...mayMove(page),
          ...drawnUnder(page, pages),
          "    />",
        ]),
        "  );",
        "};",
        "",
      ];

const buttonsOf = (
  page: NamedPage,
  // Whether it is drawn under another record, where it may have one button more.
  under = false,
): readonly (keyof typeof BUTTONS)[] =>
  (Object.keys(BUTTONS) as readonly (keyof typeof BUTTONS)[]).filter(
    (button) =>
      page.page.can[button] &&
      page.access?.[BUTTONS[button]] !== undefined &&
      (button !== "create" || under || page.page.createsUnder === undefined),
  );

/** What the record is asked for a button, or nothing where every record answers alike. */
const askedOf = (
  page: NamedPage,
  button: keyof typeof BUTTONS,
): "update" | "delete" | undefined => {
  const operation = BUTTONS[button];

  return (operation === "update" || operation === "delete") &&
    page.client.record !== undefined &&
    page.theirs?.[operation] !== undefined
    ? operation
    : undefined;
};

/**
 * Whether a page's page for one record is told which moves the viewer may
 * make: where it makes moves, in a project that says who may update.
 */
const hintsMoves = (page: NamedPage): boolean =>
  page.record?.moves !== undefined && page.access?.update !== undefined;

/** Whether a move is also asked of the record: whose it is to change, as an Edit button is. */
const movesAskRecord = (page: NamedPage): boolean =>
  hintsMoves(page) && page.client.record !== undefined && page.theirs?.update !== undefined;

/**
 * What a page asks its records, each once, in the order the buttons are in:
 * for a button of the list's page, and for the moves of the page for one
 * record, which are changes to it and are asked as Edit is.
 */
const askedOperations = (page: NamedPage): readonly ("update" | "delete")[] =>
  (["update", "delete"] as const).filter(
    (operation) =>
      buttonsOf(page).some((button) => askedOf(page, button) === operation) ||
      (operation === "update" && movesAskRecord(page)),
  );

/** Whether anything a page offers is offered by what the record says. */
const asksRecords = (page: NamedPage): boolean => askedOperations(page).length > 0;

const theirsOf = (page: NamedPage): readonly string[] =>
  !asksRecords(page)
    ? []
    : [
        `/** Whose one of the ${page.title} page's records is to change, as the service asks it of the record it holds. */`,
        `const ${page.names.theirs} = {`,
        ...askedOperations(page).map(
          (operation) =>
            `  ${operation}: (record: ${page.client.record ?? ""}, subject: string): boolean => ${page.theirs?.[operation] ?? ""},`,
        ),
        "};",
        "",
      ];

/** The grants on a page's moves, written out: nothing where no move asks more than the update does. */
const movesOf = (page: NamedPage): readonly string[] => {
  const grants = hintsMoves(page) ? (page.record?.moves?.grants ?? []) : [];

  return grants.length === 0
    ? []
    : [
        "/**",
        ` * Who may make a move on the ${page.title} page's records besides whoever may`,
        " * change one, by the word moved to, as formation.config.json has it under",
        ' * "moves". A list and not an object keyed by the words: a word is the',
        " * schema's text, and some texts are no key of an object written out.",
        " */",
        `const ${page.names.moves}: readonly Readonly<{ to: string; grant: Grant }>[] = [`,
        ...grants.map(({ to, grant }) => `  { to: ${quoted(to)}, grant: ${grantText(grant)} },`),
        "];",
        "",
      ];
};

/** `may` for a page's page for one record, or nothing where it is told nothing. */
const mayMove = (page: NamedPage): readonly string[] =>
  !hintsMoves(page)
    ? []
    : [
        "      // Which moves are offered, and no more than that: the routes hold the",
        "      // same rules, and are what keeps anyone out.",
        "      may={{",
        `        edit: allows(viewer, ${page.names.rules}.update)${
          movesAskRecord(page) ? ` && theirs(viewer, ${page.names.theirs}.update)` : ""
        },`,
        ...((page.record?.moves?.grants ?? []).length === 0
          ? []
          : [
              "        // A word no grant names asks nothing more than the update does.",
              `        move: (to) => ${page.names.moves}.every((move) => move.to !== to || allows(viewer, move.grant)),`,
            ]),
        "      }}",
      ];

const rulesOf = (page: NamedPage): readonly string[] => {
  const access = page.access;

  if (access === undefined) return [];

  const entries = (Object.keys(access) as readonly PageOperation[]).flatMap((operation) => {
    const grant = access[operation];

    return grant === undefined ? [] : [`  ${operation}: ${grantText(grant)},`];
  });

  return [
    `/** Who each thing the ${page.title} page does is open to, as formation.config.json has it. */`,
    `const ${page.names.rules} = {`,
    ...entries,
    `} as const satisfies Readonly<Record<string, Grant>>;`,
    "",
  ];
};

/** Whether a page is drawn anew when somebody else is looking (`AppPageInput.followed`). */
const perViewer = (page: NamedPage): boolean => page.followed === true && page.access !== undefined;

/** A title as the value of an attribute: as text where that says the same, and otherwise as a string. */
const namedBy = (title: string): string =>
  /["&\\]/.test(title) ? `{${quoted(title)}}` : quoted(title);

/**
 * A component that draws a resource's list page: `name`, and with `holder` the one
 * that draws it under one of the holder's records and is handed that record. That one
 * is drawn inside the holder's own page, and so under the cache's provider already.
 */
const listDrawnBy = (
  name: string,
  page: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
  holder?: Readonly<{ page: NamedPage; by: string }>,
): readonly string[] => {
  // The provider the page is drawn under, where nothing over it has one.
  const around = holder === undefined ? data : undefined;
  const buttons = buttonsOf(page, holder !== undefined);
  const rules = page.names.rules;

  const related = relatedProp(page, pages, data);
  const taken = [
    "api",
    // Who is looking is whose the cache is, so a page under one takes the
    // viewer whether or not it has a button to withhold.
    ...(buttons.length > 0 || around !== undefined || perViewer(page) ? ["viewer"] : []),
    ...(page.record === undefined && !linksOut(page, pages) ? [] : ["navigation"]),
    ...(holder === undefined ? [] : ["record"]),
  ];
  // A page that is handed its client and nothing else: one line with no
  // cache, and an element under the provider with one.
  const bare =
    buttons.length === 0 &&
    page.record === undefined &&
    related.length === 0 &&
    holder === undefined;
  // Under a record, a part of that record's page with a name of its own, so that its
  // controls and what it says are told from the record's and from another list's.
  const region = (lines: readonly string[]): readonly string[] =>
    holder === undefined
      ? lines
      : [`    <section aria-label=${namedBy(page.title)}>`, ...lines, "    </section>"];

  const key = perViewer(page) ? " key={whose(viewer)}" : "";

  return [
    `const ${name} = ({ ${taken.join(", ")} }: PageProps${
      holder === undefined ? "" : ` & Readonly<{ record: ${holder.page.client.record ?? ""} }>`
    }): ReactElement => {`,
    ...clientOf(page, pages, data),
    ...(bare && data === undefined
      ? [`  return <${page.page.component}${key} client={client} />;`]
      : bare
        ? [
            "  return (",
            ...provided(data, [`    <${page.page.component}${key} client={client} />`]),
            "  );",
          ]
        : [
            "  return (",
            ...region(
              provided(around, [
                `    <${page.page.component}${key}`,
                "      client={client}",
                ...(holder === undefined
                  ? []
                  : [`      under={${heldTo(holder.page, holder.by)}}`]),
                ...related,
                ...(buttons.length === 0
                  ? []
                  : [
                      "      // Which buttons are drawn, and no more than that: the routes hold the",
                      "      // same rules, and are what keeps anyone out.",
                      "      may={{",
                      ...buttons.map((button) => {
                        const asked = askedOf(page, button);

                        return `        ${button}: allows(viewer, ${rules}.${BUTTONS[button]})${
                          asked === undefined
                            ? ""
                            : ` && theirs(viewer, ${page.names.theirs}.${asked})`
                        },`;
                      }),
                      "      }}",
                    ]),
                ...(page.record === undefined
                  ? []
                  : [
                      "      // Given somewhere to go, View goes to the record's own page, which has",
                      "      // an address. Without, the record is opened over the list.",
                      "      onView={",
                      "        navigation === undefined",
                      "          ? undefined",
                      "          : (record) =>",
                      `              navigation.go(\`/${page.slug}/\${encodeURIComponent(String(${at("record", page.record.key)}))}\`)`,
                      "      }",
                    ]),
                "    />",
              ]),
            ),
            "  );",
          ]),
    "};",
    "",
  ];
};

/** The value a page drawn under a record is held by: the field that points at it, and its key. */
const heldTo = (holder: NamedPage, by: string): string =>
  `{ ${/^[A-Za-z_$][\w$]*$/.test(by) ? by : quoted(by)}: ${at("record", holder.record?.key ?? "")} }`;

/**
 * A component that draws a resource's records under one record as a stream. Its own
 * heading is the stream's, and it is a part of that record's page with a name of its
 * own, as a list there is.
 */
const streamDrawnBy = (
  name: string,
  drawn: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
  holder: Readonly<{ page: NamedPage; by: string }>,
): readonly string[] => {
  const page = taking(drawn, drawn.stream?.related);
  const stream = page.stream;
  const may = stream?.create === true && page.access?.create !== undefined;
  const key = perViewer(page) ? " key={whose(viewer)}" : "";
  const taken = [
    "api",
    ...(may || stream?.me === true || perViewer(page) || readsThrough(page, pages, data)
      ? ["viewer"]
      : []),
    ...(linksOut(page, pages) ? ["navigation"] : []),
    "record",
  ];

  return [
    `const ${name} = ({ ${taken.join(", ")} }: PageProps & Readonly<{ record: ${holder.page.client.record ?? ""} }>): ReactElement => {`,
    ...clientOf(page, pages, data),
    "  return (",
    `    <section aria-label=${namedBy(page.title)}>`,
    `    <${stream?.component ?? ""}${key}`,
    "      client={client}",
    `      under={${heldTo(holder.page, holder.by)}}`,
    ...(stream?.me === true
      ? [
          "      // As the service writes them into what they make: theirs are set apart.",
          '      me={viewer.kind === "signed-in" ? viewer.subject : undefined}',
        ]
      : []),
    ...(may
      ? [
          "      // Whether the form is drawn, and no more than that: the routes hold the",
          "      // same rule, and are what keeps anyone out.",
          `      may={{ create: allows(viewer, ${page.names.rules}.create) }}`,
        ]
      : []),
    ...relatedProp(page, pages, data),
    "    />",
    "    </section>",
    "  );",
    "};",
    "",
  ];
};

const componentOf = (
  page: NamedPage,
  pages: readonly NamedPage[],
  data: AppPagesData | undefined,
): readonly string[] => [
  ...rulesOf(page),
  ...theirsOf(page),
  ...movesOf(page),
  ...listDrawnBy(page.names.page, page, pages, data),
  ...underOf(page, pages).flatMap(({ component, of, by, as }) => [
    `/** The ${of.title.toLowerCase()} that point at one record of the ${page.title} page, under it on its own page. */`,
    ...(as === "stream" ? streamDrawnBy : listDrawnBy)(component, of, pages, data, { page, by }),
  ]),
  ...recordOf(page, pages, data),
];

const entryOf = (page: NamedPage): readonly string[] => [
  "  {",
  `    path: ${quoted(`/${page.slug}`)},`,
  `    title: ${quoted(page.title)},`,
  page.access?.list === undefined
    ? "    shownTo: () => true,"
    : `    shownTo: (viewer) => allows(viewer, ${page.names.rules}.list),`,
  `    Page: ${page.names.page},`,
  ...(page.record === undefined
    ? []
    : [
        "    record: {",
        page.access?.read === undefined
          ? "      shownTo: () => true,"
          : `      shownTo: (viewer) => allows(viewer, ${page.names.rules}.read),`,
        `      Page: ${page.names.record},`,
        "    },",
      ]),
  "  },",
];

/** The module's text, not yet formatted. */
export const emitAppPages = (input: AppPagesInput): string => {
  const { data } = input;
  const drawn = withNames(input.pages, data);
  const guarded = drawn.some((page) => page.access !== undefined);
  // The resources some page is handed a client of that reads through the
  // app's cache: each one's function for that is imported once.
  const through =
    data === undefined
      ? []
      : drawn.filter(
          (page) =>
            page.client.through !== undefined &&
            drawn.some((from) => relatedOf(from, drawn).some(({ to }) => to.name === page.name)),
        );
  const imports = drawn
    .flatMap((page) => [
      ...(through.includes(page)
        ? [
            `import { ${page.client.through?.name ?? ""} } from ${quoted(page.client.through?.from ?? "")};`,
          ]
        : []),
      `import { ${page.page.component} } from ${quoted(page.page.from)};`,
      `import { ${page.client.factory} } from ${quoted(page.client.from)};`,
      ...(asksRecords(page) || underOf(page, drawn).length > 0
        ? [`import type { ${page.client.record ?? ""} } from ${quoted(page.client.from)};`]
        : []),
      ...(page.record === undefined
        ? []
        : [`import { ${page.record.component} } from ${quoted(page.record.from)};`]),
      ...(page.stream === undefined
        ? []
        : [`import { ${page.stream.component} } from ${quoted(page.stream.from)};`]),
    ])
    .sort();

  // A path the comments can name: one this app has, and not another project's.
  const example = input.pages[0]?.slug ?? "orders";

  return [
    ...(drawn.length === 0 ? [] : ['import { useMemo } from "react";']),
    'import type { MouseEvent, ReactElement } from "react";',
    "",
    // The module beside this one, before the resources': it is the app's.
    // Only where a page is drawn under it: an import nothing uses does not
    // compile in a project that is strict about them.
    ...(data === undefined || drawn.length === 0
      ? []
      : [
          `import { ${[data.provider, ...(through.length === 0 ? [] : [data.cache])].join(", ")} } from ${quoted(data.from)};`,
        ]),
    ...imports,
    ...(imports.length === 0 ? [] : [""]),
    "// Every page of the app, one for each resource in formation.config.json that",
    "// has one. Generated: `formation sync` rewrites it, so a resource that is",
    "// added turns up in the navigation and one that is taken out leaves it. The",
    "// app around these pages (its frame, its navigation, how somebody signs in)",
    "// is the project's own and reads nothing generated but this.",
    "",
    "/** How a page reaches the API. */",
    "export type Api = Readonly<{",
    "  /** Where the API is, with no slash at the end: `/api`. */",
    "  url: string;",
    "  /**",
    "   * What sends a request. The app's own and not the browser's, so that the",
    "   * app can say who is asking and can see when somebody is turned away.",
    "   */",
    "  fetch: typeof fetch;",
    "}>;",
    "",
    "/**",
    " * Who is looking, as far as a page has to know: whether anyone, who that is,",
    " * and the roles they hold. `subject` is the name the service knows them by,",
    " * which it answers at `callerPath` and writes into a record they create. It",
    " * is for telling whose something is, and not for showing. Nobody has none, as",
    " * in a project that asks nobody who they are.",
    " */",
    "export type Viewer =",
    '  | Readonly<{ kind: "anonymous" }>',
    '  | Readonly<{ kind: "signed-in"; subject: string; roles: readonly string[] }>;',
    "",
    "/**",
    " * How a page sends the browser to another page of this app. The app's own",
    " * router, handed in: nothing generated imports one, so the app can be",
    " * routed by whatever it likes. `go` goes there, and `linkTo` is what makes",
    " * an element a link there (somewhere to go, and a click that goes without",
    " * loading the app again).",
    " */",
    "export type Navigation = Readonly<{",
    "  go: (path: string) => void;",
    "  linkTo: (",
    "    path: string,",
    "  ) => Readonly<{ href: string; onClick: (event: MouseEvent<HTMLElement>) => void }>;",
    "}>;",
    "",
    "export type PageProps = Readonly<{",
    "  api: Api;",
    "  viewer: Viewer;",
    "  /**",
    "   * Left out by an app that has no way to change page, and a page then keeps",
    "   * to itself: a record is opened over its list and not at an address.",
    "   */",
    "  navigation?: Navigation | undefined;",
    "}>;",
    "",
    "/** What the page for one record is handed: what any page is, and which record. */",
    "export type RecordPageProps = PageProps &",
    "  Readonly<{",
    "    /** The record's key, as the address holds it: text, already decoded. */",
    "    id: string;",
    "  }>;",
    "",
    "export type AppPage = Readonly<{",
    `  /** Where it is in the app: \`/${example}\`. */`,
    "  path: string;",
    "  /** What the navigation calls it. */",
    "  title: string;",
    "  /**",
    "   * Whether this viewer is shown the page at all, in the navigation and at",
    "   * its path: whether they may list what it lists. A courtesy and not a",
    "   * lock. The routes hold the same rule and are what refuses.",
    "   */",
    "  shownTo: (viewer: Viewer) => boolean;",
    "  Page: (props: PageProps) => ReactElement;",
    "  /**",
    "   * The page for one of its records, at `path` and then the record's key:",
    `   * \`/${example}/42\`. Shown to whoever may read one, which is a rule of its own.`,
    "   * Absent where the resource has no such page.",
    "   */",
    "  record?: Readonly<{",
    "    shownTo: (viewer: Viewer) => boolean;",
    "    Page: (props: RecordPageProps) => ReactElement;",
    "  }>;",
    "}>;",
    "",
    "/**",
    " * How this project finds out who is calling, as formation.config.json names",
    " * it, or `undefined` where its routes ask nothing of a caller. For the app's",
    " * own sign-in to be held against: an app with no way to sign in, in front of",
    " * routes that ask who is calling, shows nobody anything.",
    " */",
    `export const authentication: string | undefined = ${input.authentication === undefined ? "undefined" : quoted(input.authentication)};`,
    "",
    "/**",
    " * Where the service says who it takes the caller to be, under its own",
    " * address, or `undefined` where it asks nobody. It is how the app learns its",
    " * viewer's subject and roles: asked of the service, which decides, and not",
    " * read out of a token.",
    " */",
    `export const callerPath: string | undefined = ${input.callerPath === undefined ? "undefined" : quoted(input.callerPath)};`,
    "",
    ...(guarded
      ? [
          "/** Who something is open to: anyone, whoever is signed in, or whoever holds one of some roles. */",
          'type Grant = "anyone" | "signed-in" | readonly string[];',
          "",
          "const allows = (viewer: Viewer, grant: Grant): boolean =>",
          '  grant === "anyone" ||',
          '  (viewer.kind === "signed-in" &&',
          '    (grant === "signed-in" || grant.some((role) => viewer.roles.includes(role))));',
          "",
        ]
      : []),
    ...(drawn.some(asksRecords)
      ? [
          "/**",
          " * Whether a record is this viewer's to change, as a question for a page to",
          " * ask of each one it shows. It hides a button the service would answer with",
          " * a refusal, and decides nothing: the service asks the same of the record it",
          " * holds. So where there is no name to compare, the answer is yes. A button",
          " * that is refused says why, and one that is missing says nothing.",
          " */",
          "const theirs =",
          "  <T,>(viewer: Viewer, holds: (record: T, subject: string) => boolean) =>",
          "  (record: T): boolean =>",
          '    viewer.kind !== "signed-in" || viewer.subject === "" || holds(record, viewer.subject);',
          "",
        ]
      : []),
    ...(drawn.some(perViewer)
      ? [
          "/**",
          " * Who is looking, as a page's key: one that follows its list is drawn anew",
          " * for somebody else. Its connection was opened as the last one, and the",
          " * service goes on telling that one what they may see.",
          " */",
          "const whose = (viewer: Viewer): string =>",
          '  JSON.stringify(viewer.kind === "signed-in" ? [viewer.subject, viewer.roles] : null);',
          "",
        ]
      : []),
    ...drawn.flatMap((page) => componentOf(page, drawn, data)),
    "/** In the order formation.config.json lists its resources, which is the navigation's order. */",
    "export const pages: readonly AppPage[] = [",
    ...drawn.flatMap((page) => entryOf(page)),
    "];",
    "",
  ].join("\n");
};
