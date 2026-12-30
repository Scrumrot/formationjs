import ts from "typescript";
import { describe, expect, it } from "vitest";

import type { AppPageInput } from "./app-pages.js";
import { emitAppPages } from "./app-pages.js";
import { hiddenWithin, saidTwice } from "./said-twice.test-kit.js";

/**
 * The module that lists an app's pages, as text. That an app drawn from it
 * *works* is the golden full-stack project's to say: it draws the app and
 * presses its navigation. What is pinned here is what varies with the project
 * and that one project cannot show: who a page is shown to, and which of its
 * buttons a rule can withhold.
 */

const page = (extra: Partial<AppPageInput> = {}): AppPageInput => ({
  name: "PurchaseOrder",
  title: "Purchase orders",
  slug: "purchase-orders",
  client: { from: "../resources/purchase-orders/client", factory: "createPurchaseOrderClient" },
  page: {
    from: "../resources/purchase-orders/PurchaseOrderListPage",
    component: "PurchaseOrderListPage",
    can: { create: true, edit: true, remove: true },
  },
  ...extra,
});

const guarded = page({
  access: {
    list: { kind: "signed-in" },
    create: { kind: "roles", roles: ["buyer", "admin"] },
    update: { kind: "roles", roles: ["buyer", "admin"] },
    delete: { kind: "roles", roles: ["admin"] },
  },
});

const record: NonNullable<AppPageInput["record"]> = {
  from: "../resources/purchase-orders/PurchaseOrderDetailsPage",
  component: "PurchaseOrderDetailsPage",
  key: "id",
};

describe("the path the comments give as an example", () => {
  const examples = (source: string): readonly string[] =>
    [...source.matchAll(/^ *(?:\/\*\*|\*).*?`\/([a-z-]+)(?:\/42)?`/gm)]
      .map((found) => found[1] ?? "")
      // What the API is under, which is no page.
      .filter((path) => path !== "api");

  // It was `/tasks`, of an app whose pages may be of anything.
  it("is of the app's first page, and of no resource it has not", () => {
    expect(examples(emitAppPages({ pages: [page({ slug: "chat-threads" })] }))).toEqual([
      "chat-threads",
      "chat-threads",
    ]);
    expect(examples(emitAppPages({ pages: [] }))).toEqual(["orders", "orders"]);
  });
});

describe("a page for one record beside a resource of that name", () => {
  it("is two components and not one declared twice", () => {
    const named = (name: string, slug: string, extra: Partial<AppPageInput> = {}): AppPageInput =>
      page({ name, slug, ...extra });
    const source = emitAppPages({
      pages: [named("Order", "orders", { record }), named("OrderRecord", "order-records")],
    } as Parameters<typeof emitAppPages>[0]);
    const declared = source.match(/const \w+Page = /g) ?? [];

    expect(new Set(declared).size).toBe(declared.length);
    expect(declared).toContain("const OrderOneRecordPage = ");
  });
});

describe("the lists under a record", () => {
  const supplier = page({
    name: "Supplier",
    title: "Suppliers",
    slug: "suppliers",
    client: {
      from: "../resources/suppliers/client",
      factory: "createSupplierClient",
      record: "SupplierWire",
    },
    record: {
      from: "../resources/suppliers/SupplierDetailsPage",
      component: "SupplierDetailsPage",
      key: "id",
      under: [{ list: "purchase-orders", by: "supplierId" }],
    },
  });
  const declaredIn = (source: string): readonly string[] =>
    [...source.matchAll(/^const (\w+) = \(/gm)].map((found) => found[1] ?? "");

  it("are each a component named after both, held to the record and begun anew for another", () => {
    const source = emitAppPages({ pages: [supplier, page()] });

    expect(declaredIn(source)).toContain("SupplierPurchaseOrdersList");
    expect(source).toContain("under={{ supplierId: record.id }}");
    expect(source).toContain("<SupplierPurchaseOrdersList key={String(record.id)}");
    expect(source).toContain('import type { SupplierWire } from "../resources/suppliers/client";');
    // The page of the whole list is held to nothing.
    expect(source.split("under={{")).toHaveLength(2);
  });

  // Two beside each other with one key are told off by React, which says it may
  // then draw one twice or leave one out. Seen in a browser, which is where it shows.
  it("are each told from the other, where a record has two", () => {
    const contract = page({
      name: "Contract",
      title: "Contracts",
      slug: "contracts",
      client: { from: "../resources/contracts/client", factory: "createContractClient" },
      page: {
        from: "../resources/contracts/ContractListPage",
        component: "ContractListPage",
        can: { create: true, edit: true, remove: true },
      },
    });
    const source = emitAppPages({
      pages: [
        {
          ...supplier,
          record: {
            ...supplier.record,
            under: [
              { list: "purchase-orders", by: "supplierId" },
              { list: "contracts", by: "supplierId" },
            ],
          },
        } as AppPageInput,
        page(),
        contract,
      ],
    });
    const keys = [...source.matchAll(/<Supplier\w+List\s+key=\{([^}]+\}?[^}]*)\}/g)].map(
      (found) => found[1] ?? "",
    );

    expect(keys).toHaveLength(2);
    expect(new Set(keys).size).toBe(2);
    expect(keys.every((key) => key.includes("record.id"))).toBe(true);
  });

  it("take no name that something else on the page has", () => {
    const source = emitAppPages({
      pages: [
        supplier,
        page(),
        page({
          name: "SupplierPurchaseOrders",
          slug: "supplier-purchase-orders",
          page: {
            from: "../resources/supplier-purchase-orders/SupplierPurchaseOrdersList",
            component: "SupplierPurchaseOrdersList",
            can: { create: true, edit: true, remove: true },
          },
        }),
      ],
    });

    expect(declaredIn(source)).toContain("SupplierPurchaseOrdersUnderList");
    expect(declaredIn(source)).not.toContain("SupplierPurchaseOrdersList");
  });

  it("are drawn for whoever may list them, and their New for whoever may create", () => {
    const made = { ...guarded, page: { ...guarded.page, createsUnder: true as const } };
    const source = emitAppPages({
      pages: [{ ...supplier, access: { list: { kind: "signed-in" } } }, made],
    } as Parameters<typeof emitAppPages>[0]);
    const [before = "", after = ""] = source.split("const SupplierPurchaseOrdersList");

    expect(after).toMatch(/drawUnder=\{\(record\) => \(\s*allows\(viewer, \w+\.list\) \?/);
    expect(after.slice(0, after.indexOf("\n};"))).toContain("create: allows(");
    // It creates only there, so the page of the whole list is told nothing of it.
    expect(`${before}${after.slice(after.indexOf("\n};"))}`).not.toContain("create: allows(");
  });
});

describe("a page for one record that shows fewer of the fields that point at others", () => {
  const pointing = (related?: readonly string[]): string => {
    const supplier = page({
      name: "Supplier",
      slug: "suppliers",
      client: { from: "../resources/suppliers/client", factory: "createSupplierClient" },
    });
    const order = page({
      related: [{ field: "supplierId", to: "Supplier" }],
      record: { ...record, ...(related === undefined ? {} : { related }) },
    });
    const source = emitAppPages({ pages: [order, supplier] });

    return source.slice(source.indexOf("const PurchaseOrderRecordPage"));
  };
  const drawn = (source: string): string => source.slice(0, source.indexOf("\n};"));

  it("is handed those it takes, and makes no client for the rest", () => {
    expect(drawn(pointing())).toContain("createSupplierClient");
    expect(drawn(pointing(["supplierId"]))).toBe(drawn(pointing()));
    expect(drawn(pointing([]))).not.toContain("createSupplierClient");
    expect(drawn(pointing([]))).not.toContain("related");
    expect(drawn(pointing([]))).toContain("createPurchaseOrderClient");
  });
});

/** Everything on one line with single spaces, so a pinned phrase does not depend on where a line breaks. */
const flat = (source: string): string => source.replace(/\s+/g, " ");

/** What the compiler's parser makes of it: a module that does not parse is not one. */
const syntaxErrors = (source: string): readonly string[] =>
  (
    ts.transpileModule(source, {
      fileName: "pages.tsx",
      reportDiagnostics: true,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX },
    }).diagnostics ?? []
  ).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));

/** A page named as the CLI names one: every name of it made from the resource's. */
const called = (name: string, extra: Partial<AppPageInput> = {}): AppPageInput => {
  const slug = `${name.toLowerCase()}s`;

  return page({
    name,
    title: name,
    slug,
    client: {
      from: `../resources/${slug}/client`,
      factory: `create${name}Client`,
      record: `${name}Wire`,
    },
    page: {
      from: `../resources/${slug}/${name}ListPage`,
      component: `${name}ListPage`,
      can: { create: true, edit: true, remove: true },
    },
    record: {
      from: `../resources/${slug}/${name}DetailsPage`,
      component: `${name}DetailsPage`,
      key: "id",
      moves: { grants: [{ to: "approved", grant: { kind: "signed-in" } }] },
    },
    access: guarded.access ?? {},
    theirs: { update: "record.owner === subject" },
    ...extra,
  });
};

// A page's own component is `<Name>Page`, and it is drawn with one imported as
// `<Name>ListPage`. The page of a Task List came out under the name of a
// Task's list page, which the module imports: it did not compile, and a Task's
// page drew the Task List's.
describe("two resources whose names make one name between them", () => {
  const module = (names: readonly string[]): string =>
    emitAppPages({ authentication: "oidc", pages: names.map((name) => called(name)) });

  it("draws a Task's own list, and gives the page of a Task List a name nothing has", () => {
    const source = module(["TaskList", "Task"]);

    expect(saidTwice(source, "pages.tsx")).toEqual([]);
    expect(source).toContain('import { TaskListPage } from "../resources/tasks/TaskListPage";');
    expect(source).toContain("const TaskListAppPage = (");
    // Each entry of the navigation is given its own resource's page.
    expect(flat(source)).toMatch(/path: "\/tasklists",[^}]*Page: TaskListAppPage,/);
    expect(flat(source)).toMatch(/path: "\/tasks",[^}]*Page: TaskPage,/);
    // And a Task's page draws the list that is imported from its folder.
    expect(source.slice(source.indexOf("const TaskPage = "))).toContain("<TaskListPage\n");
  });

  it("draws an Order's own page for one record beside a resource called Order Details", () => {
    const source = module(["Order", "OrderDetails"]);

    expect(saidTwice(source, "pages.tsx")).toEqual([]);
    expect(source).toContain(
      'import { OrderDetailsPage } from "../resources/orders/OrderDetailsPage";',
    );
    expect(flat(source)).toMatch(/path: "\/orderdetailss",[^}]*Page: OrderDetailsAppPage,/);
  });

  it.each([
    [["Task", "TaskList", "TaskListApp"]],
    [["TaskList", "TaskListList", "TaskListDetails", "Task"]],
    [["Order", "OrderRecord", "OrderOneRecord", "OrderOneOneRecord"]],
    // Drawn in capitals, these are one name: `HTML_FILE_OPEN_TO`.
    [["HtmlFile", "HtmlFILE"]],
    // What the module declares itself.
    [["App", "Record", "PageProps", "Navigation", "Viewer", "Api", "Grant"]],
  ])("says no name twice for %j", (names) => {
    const source = module(names);

    expect(syntaxErrors(source)).toEqual([]);
    expect(saidTwice(source, "pages.tsx")).toEqual([]);
    expect(source.match(/^ {4}path: "\//gm)).toHaveLength(names.length);
  });

  it("names every page as it always did where no two meet", () => {
    const source = module(["Task", "TaskPage", "Listing"]);

    expect(source.match(/^const \w+(?= = \(\{)/gm)).toEqual([
      "const TaskPage",
      "const TaskRecordPage",
      "const TaskPagePage",
      "const TaskPageRecordPage",
      "const ListingPage",
      "const ListingRecordPage",
    ]);
  });
});

// A page whose records point at another resource makes a client of that one,
// and calls it after the resource: `<name>Client`. A Create Order's came out as
// `createOrderClient`, which is what the module imports to make an Order's
// with. A page that needed both called a client to make one: it did not
// compile.
describe("a page handed the client of a resource called Create Order, beside an Order", () => {
  const asked = (name: string): string => `${name.charAt(0).toLowerCase()}${name.slice(1)}`;
  const names = ["Order", "CreateOrder", "Line"];
  const pages = names.map((name) => {
    const { client, ...rest } = called(name, {
      // A Line points at both, and each of the two at the other and at itself.
      related: ["Order", "CreateOrder"].map((to) => ({ field: `${asked(to)}Id`, to })),
    });

    return {
      ...rest,
      client: {
        ...client,
        through: { from: `../resources/${rest.slug}/queries`, name: `${asked(name)}Reads` },
      },
    };
  });
  const data = { from: "./data", provider: "DataProvider", cache: "cacheFor" } as const;

  it.each([
    ["with no cache", emitAppPages({ authentication: "oidc", pages })],
    ["with one", emitAppPages({ authentication: "oidc", pages, data })],
  ])("hides nothing the module imports, %s", (_, source) => {
    // The check is one that can find something.
    expect(
      hiddenWithin(
        'import { a } from "a";\nconst b = () => {\n  const a = 1;\n  return a;\n};\n',
        "b.ts",
      ),
    ).toEqual(["a"]);
    expect(syntaxErrors(source)).toEqual([]);
    expect(source).toContain('import { createOrderClient } from "../resources/orders/client";');
    expect(hiddenWithin(source, "pages.tsx")).toEqual([]);
  });

  it("makes each resource's client by its own maker, and hands it to the field that points there", () => {
    const line = flat(emitAppPages({ pages })).split("const LinePage = ")[1] ?? "";

    expect(line).toContain(
      "const orderClient = useMemo( () => createOrderClient({ url: `${api.url}/orders`, fetch: api.fetch }),",
    );
    expect(line).toContain(
      "const createOrderAppClient = useMemo( () => createCreateOrderClient({ url: `${api.url}/createorders`, fetch: api.fetch }),",
    );
    expect(line).toContain("orderId: { client: orderClient,");
    expect(line).toContain("createOrderId: { client: createOrderAppClient,");
  });
});

describe("the module that lists an app's pages", () => {
  it("parses, whatever it is asked to list", () => {
    [
      { pages: [] },
      { pages: [page()] },
      { authentication: "oidc", pages: [guarded, page({ name: "Note", slug: "notes" })] },
      { pages: [page({ record })] },
      { authentication: "oidc", pages: [{ ...guarded, record: { ...record, key: "order-no" } }] },
    ].forEach((input) => expect(syntaxErrors(emitAppPages(input))).toEqual([]));
  });

  it("has a page where its resource is served, called what its heading says", () => {
    const source = flat(emitAppPages({ pages: [page()] }));

    expect(source).toContain(
      'path: "/purchase-orders", title: "Purchase orders", shownTo: () => true, Page: PurchaseOrderPage,',
    );
    // The same segment under the API: the page's client is told where.
    expect(source).toContain(
      "createPurchaseOrderClient({ url: `${api.url}/purchase-orders`, fetch: api.fetch })",
    );
  });

  it("makes a page's client when the API it calls changes, and not on every render", () => {
    expect(flat(emitAppPages({ pages: [page()] }))).toContain("[api.url, api.fetch], );");
  });

  it("lists pages in the order it was given them, and imports in one order whatever that was", () => {
    const of = (name: string, slug: string): AppPageInput =>
      page({
        name,
        slug,
        title: name,
        client: { from: `../resources/${slug}/client`, factory: `create${name}Client` },
        page: {
          from: `../resources/${slug}/${name}ListPage`,
          component: `${name}ListPage`,
          can: { create: true, edit: true, remove: true },
        },
      });
    const source = emitAppPages({ pages: [of("Zebra", "zebras"), of("Ant", "ants")] });
    // The resources' own, which are the ones that vary.
    const imports = source.split("\n").filter((line) => line.includes("../resources/"));

    expect(source.indexOf('path: "/zebras"')).toBeLessThan(source.indexOf('path: "/ants"'));
    expect(imports).toHaveLength(4);
    expect(imports).toEqual([...imports].sort());
  });

  describe("in a project whose routes are open", () => {
    const source = flat(emitAppPages({ pages: [page()] }));

    it("shows every page to everybody and withholds no button", () => {
      expect(source).toContain("shownTo: () => true,");
      expect(source).toContain("return <PurchaseOrderListPage client={client} />;");
      expect(source).not.toContain("may=");
    });

    it("has no rules, and nothing that reads one", () => {
      expect(source).not.toContain("_OPEN_TO");
      expect(source).not.toContain("const allows");
      // Nor a prop its component would not use: the project compiles with
      // unused parameters refused.
      expect(source).toContain("({ api }: PageProps)");
    });

    it("says that nobody is asked who they are, and that there is nowhere to ask", () => {
      expect(source).toContain("export const authentication: string | undefined = undefined;");
      expect(source).toContain("export const callerPath: string | undefined = undefined;");
    });
  });

  describe("in a project that identifies its callers", () => {
    const source = flat(
      emitAppPages({ authentication: "oidc", callerPath: "/whoami", pages: [guarded] }),
    );

    it("says where the service answers who is looking", () => {
      expect(source).toContain('export const callerPath: string | undefined = "/whoami";');
    });

    it("hands a page who is looking by the subject the service knows them by, and nobody by none", () => {
      expect(source).toContain(
        'export type Viewer = | Readonly<{ kind: "anonymous" }> | Readonly<{ kind: "signed-in"; subject: string; roles: readonly string[] }>;',
      );
    });

    it("says how, for the app's own sign-in to be held against", () => {
      expect(source).toContain('export const authentication: string | undefined = "oidc";');
    });

    it("writes the resource's rules down once, as the config has them", () => {
      expect(source).toContain(
        'const PURCHASE_ORDER_OPEN_TO = { list: "signed-in", create: ["buyer", "admin"], update: ["buyer", "admin"], delete: ["admin"], } as const',
      );
    });

    it("shows the page to whoever may list what it lists", () => {
      expect(source).toContain("shownTo: (viewer) => allows(viewer, PURCHASE_ORDER_OPEN_TO.list),");
    });

    it("draws each button for whoever its own operation is open to", () => {
      expect(source).toContain("create: allows(viewer, PURCHASE_ORDER_OPEN_TO.create),");
      expect(source).toContain("edit: allows(viewer, PURCHASE_ORDER_OPEN_TO.update),");
      expect(source).toContain("remove: allows(viewer, PURCHASE_ORDER_OPEN_TO.delete),");
    });

    it("counts somebody nobody knows as holding no role, and anyone as anyone", () => {
      expect(source).toContain(
        'grant === "anyone" || (viewer.kind === "signed-in" && (grant === "signed-in" || grant.some((role) => viewer.roles.includes(role))));',
      );
    });

    it("withholds only the buttons the page can draw", () => {
      // A page written with no form has no New and no Edit to withhold, and
      // `may` takes no key for a button that is not there.
      const listsAndRemoves = flat(
        emitAppPages({
          authentication: "oidc",
          pages: [
            {
              ...guarded,
              page: { ...guarded.page, can: { create: false, edit: false, remove: true } },
            },
          ],
        }),
      );

      expect(listsAndRemoves).toContain("may={{ remove: allows(");
      expect(listsAndRemoves).not.toContain("create: allows(");
      expect(listsAndRemoves).not.toContain("edit: allows(");
    });

    it("hands a page that can draw no button no `may` at all", () => {
      const listsOnly = flat(
        emitAppPages({
          authentication: "oidc",
          pages: [
            {
              ...guarded,
              page: { ...guarded.page, can: { create: false, edit: false, remove: false } },
              access: { list: { kind: "anyone" } },
            },
          ],
        }),
      );

      expect(listsOnly).toContain("return <PurchaseOrderListPage client={client} />;");
      expect(listsOnly).toContain('list: "anyone",');
    });
  });

  describe("for a resource with a page for one record", () => {
    const source = flat(emitAppPages({ pages: [page({ record })] }));

    it("lists that page under the list's, for an app to draw at a record's address", () => {
      expect(source).toContain("record: { shownTo: () => true, Page: PurchaseOrderRecordPage, },");
      expect(source).toContain(
        'import { PurchaseOrderDetailsPage } from "../resources/purchase-orders/PurchaseOrderDetailsPage";',
      );
    });

    it("hands it the key from the address, and a link back to the list", () => {
      expect(source).toContain(
        "const PurchaseOrderRecordPage = ({ api, id, navigation }: RecordPageProps): ReactElement => {",
      );
      expect(source).toContain(
        '<PurchaseOrderDetailsPage client={client} id={id} back={navigation?.linkTo("/purchase-orders")} />',
      );
    });

    it("sends the list's View to the record's address, where the app can go anywhere", () => {
      expect(source).toContain("({ api, navigation }: PageProps)");
      expect(source).toContain(
        "onView={ navigation === undefined ? undefined : (record) => navigation.go(`/purchase-orders/${encodeURIComponent(String(record.id))}`) }",
      );
    });

    it("makes the address from the record's key, whatever that is called", () => {
      expect(
        flat(emitAppPages({ pages: [page({ record: { ...record, key: "order-no" } })] })),
      ).toContain('encodeURIComponent(String(record["order-no"]))');
    });

    it("shows it to whoever may read one, which is not whoever may list them", () => {
      const ruled = flat(
        emitAppPages({
          authentication: "oidc",
          pages: [
            {
              ...guarded,
              record,
              access: { ...guarded.access, read: { kind: "roles", roles: ["auditor"] } },
            },
          ],
        }),
      );

      expect(ruled).toContain('read: ["auditor"],');
      expect(ruled).toContain("shownTo: (viewer) => allows(viewer, PURCHASE_ORDER_OPEN_TO.read),");
      expect(ruled).toContain("shownTo: (viewer) => allows(viewer, PURCHASE_ORDER_OPEN_TO.list),");
    });

    it("shows it to everybody where reading has no rule, even beside rules for the rest", () => {
      expect(
        flat(emitAppPages({ authentication: "oidc", pages: [{ ...guarded, record }] })),
      ).toContain("record: { shownTo: () => true, Page: PurchaseOrderRecordPage, },");
    });
  });

  describe("for a resource whose page for one record makes the moves of its state", () => {
    const grants = [
      { to: "approved", grant: { kind: "roles", roles: ["approver"] } },
      { to: "rejected", grant: { kind: "signed-in" } },
    ] as const;
    const moving = { ...guarded, record: { ...record, moves: { grants } } };
    const source = flat(emitAppPages({ authentication: "oidc", pages: [moving] }));

    it("parses", () => {
      expect(syntaxErrors(emitAppPages({ authentication: "oidc", pages: [moving] }))).toEqual([]);
    });

    it("writes who may make each move down once, as a list by the word moved to", () => {
      expect(source).toContain(
        'const PURCHASE_ORDER_MOVES: readonly Readonly<{ to: string; grant: Grant }>[] = [ { to: "approved", grant: ["approver"] }, { to: "rejected", grant: "signed-in" }, ];',
      );
    });

    it("tells that page both: whether the viewer may update, and whether they hold what each move asks", () => {
      expect(source).toContain(
        "const PurchaseOrderRecordPage = ({ api, viewer, id, navigation }: RecordPageProps): ReactElement => {",
      );
      expect(source).toContain(
        "may={{ edit: allows(viewer, PURCHASE_ORDER_OPEN_TO.update), // A word no grant names asks nothing more than the update does. move: (to) => PURCHASE_ORDER_MOVES.every((move) => move.to !== to || allows(viewer, move.grant)), }}",
      );
    });

    it("asks the record whose it is, as the list's Edit does, where the record says", () => {
      const theirs = flat(
        emitAppPages({
          authentication: "oidc",
          pages: [
            {
              ...moving,
              client: { ...moving.client, record: "PurchaseOrderWire" },
              theirs: { update: "record.owner === subject" },
            },
          ],
        }),
      );

      expect(theirs).toContain(
        "edit: allows(viewer, PURCHASE_ORDER_OPEN_TO.update) && theirs(viewer, PURCHASE_ORDER_THEIRS.update), // A word",
      );
      expect(theirs.match(/update: \(record: PurchaseOrderWire, subject: string\)/g)).toHaveLength(
        1,
      );
    });

    it("asks the record for a move even where the list's page has no Edit to ask it for", () => {
      const noForm = emitAppPages({
        authentication: "oidc",
        pages: [
          {
            ...moving,
            client: { ...moving.client, record: "PurchaseOrderWire" },
            theirs: { update: "record.owner === subject" },
            page: { ...moving.page, can: { create: false, edit: false, remove: false } },
          },
        ],
      });

      expect(syntaxErrors(noForm)).toEqual([]);
      expect(flat(noForm)).toContain(
        "const PURCHASE_ORDER_THEIRS = { update: (record: PurchaseOrderWire, subject: string): boolean => record.owner === subject, };",
      );
      expect(flat(noForm)).toContain("const theirs =");
      expect(flat(noForm)).toContain(
        'import type { PurchaseOrderWire } from "../resources/purchase-orders/client";',
      );
      expect(flat(noForm)).toContain(
        "edit: allows(viewer, PURCHASE_ORDER_OPEN_TO.update) && theirs(viewer, PURCHASE_ORDER_THEIRS.update),",
      );
    });

    it("says nothing of a word where no move asks more than the update does", () => {
      const open = flat(
        emitAppPages({
          authentication: "oidc",
          pages: [{ ...guarded, record: { ...record, moves: { grants: [] } } }],
        }),
      );

      expect(open).toContain("may={{ edit: allows(viewer, PURCHASE_ORDER_OPEN_TO.update), }}");
      expect(open).not.toContain("PURCHASE_ORDER_MOVES");
    });

    it("tells it nothing in a project that asks nobody who they are, so every move is offered", () => {
      const asksNobody = emitAppPages({
        pages: [page({ record: { ...record, moves: { grants: [] } } })],
      });

      // The module it was before a page made moves.
      expect(asksNobody).toBe(emitAppPages({ pages: [page({ record })] }));
    });

    it("writes a word as text, whatever it holds", () => {
      const odd = emitAppPages({
        authentication: "oidc",
        pages: [
          {
            ...guarded,
            record: {
              ...record,
              moves: {
                grants: [
                  { to: "*/ planted(1) /*", grant: { kind: "roles", roles: ["a"] } },
                  { to: "__proto__", grant: { kind: "roles", roles: ["b"] } },
                ],
              },
            },
          },
        ],
      });

      expect(syntaxErrors(odd)).toEqual([]);
      expect(flat(odd)).toContain(
        '{ to: "*/ planted(1) /*", grant: ["a"] }, { to: "__proto__", grant: ["b"] },',
      );
    });

    it("is the module it was for a page that makes none", () => {
      expect(emitAppPages({ authentication: "oidc", pages: [{ ...guarded, record }] })).not.toMatch(
        /_MOVES|may=\{\{ edit: allows\(viewer, PURCHASE_ORDER_OPEN_TO\.update\), (\/\/|\}\})/,
      );
    });
  });

  describe("for a resource with no page for one record", () => {
    const source = flat(emitAppPages({ pages: [page()] }));

    it("has nothing at a record's address, and the list's View stays over the list", () => {
      expect(source).not.toContain("RecordPage =");
      expect(source).not.toContain("onView");
      expect(source).not.toContain("record:");
    });
  });

  it("says what an app hands a page to let it change page, whether or not any page does", () => {
    // The app's frame is written once and passes its router to every page. A
    // module whose pages took none would not compile under that frame.
    [{ pages: [] }, { pages: [page()] }, { pages: [page({ record })] }].forEach((input) => {
      const source = flat(emitAppPages(input));

      expect(source).toContain("export type Navigation = Readonly<{ go: (path: string) => void;");
      expect(source).toContain("navigation?: Navigation | undefined;");
      expect(source).toContain("record?: Readonly<{");
    });
  });

  it("is a module with no page in it, for a project that has none yet", () => {
    const source = emitAppPages({ pages: [] });

    expect(flat(source)).toContain("export const pages: readonly AppPage[] = [ ];");
    // Nothing imported that nothing uses.
    expect(source).not.toContain("useMemo");
  });
});

describe("pages whose records point at another resource's", () => {
  const supplier = page({
    name: "Supplier",
    title: "Suppliers",
    slug: "suppliers",
    client: { from: "../resources/suppliers/client", factory: "createSupplierClient" },
    page: {
      from: "../resources/suppliers/SupplierListPage",
      component: "SupplierListPage",
      can: { create: true, edit: true, remove: true },
    },
    record: {
      from: "../resources/suppliers/SupplierDetailsPage",
      component: "SupplierDetailsPage",
      key: "id",
    },
  });
  const ordering = page({
    record,
    related: [
      { field: "supplierId", to: "Supplier" },
      { field: "replaces", to: "PurchaseOrder" },
      // A resource with no page here: there is no client to hand it.
      { field: "warehouse-id", to: "Warehouse" },
    ],
  });
  const source = flat(emitAppPages({ pages: [ordering, supplier] }));

  it("parses", () => {
    expect(syntaxErrors(emitAppPages({ pages: [ordering, supplier] }))).toEqual([]);
  });

  it("makes each other resource's client once, as its own page makes it, and uses its own for itself", () => {
    expect(source).toContain(
      "const supplierClient = useMemo( () => createSupplierClient({ url: `${api.url}/suppliers`, fetch: api.fetch }), [api.url, api.fetch], );",
    );
    expect(source.match(/const supplierClient = /g)).toHaveLength(2);
    expect(source).toContain("replaces: { client: client,");
    expect(source).not.toContain("purchaseOrderClient");
  });

  it("hands both the list's page and the record's the clients, with a link where the other has a page for one record", () => {
    const handed =
      "related={{ supplierId: { client: supplierClient, linkTo: navigation === undefined ? undefined : (key) => navigation.linkTo(`/suppliers/${encodeURIComponent(String(key))}`), },";

    expect(source.split(handed)).toHaveLength(3);
    expect(source).toContain("const PurchaseOrderPage = ({ api, navigation }: PageProps)");
  });

  it("hands nothing for a field that points at a resource with no page here", () => {
    expect(source).not.toContain("warehouse");
    expect(source).not.toContain("Warehouse");
  });

  it("is the module as it was for pages that point at nothing", () => {
    const plain = emitAppPages({ pages: [page({ record }), supplier] });

    expect(emitAppPages({ pages: [page({ record, related: [] }), supplier] })).toBe(plain);
    expect(plain).not.toContain("related");
  });
});

describe("the module of pages, where the app keeps one cache", () => {
  const data = { from: "./data", provider: "DataProvider", cache: "cacheFor" } as const;
  const bare = page({
    name: "Supplier",
    slug: "suppliers",
    client: { from: "../resources/suppliers/client", factory: "createSupplierClient" },
    page: {
      from: "../resources/suppliers/SupplierListPage",
      component: "SupplierListPage",
      can: { create: false, edit: false, remove: false },
    },
  });
  const pages = [page({ ...guarded, record }), bare];
  const source = emitAppPages({ authentication: "oidc", pages, data });

  it("parses", () => {
    expect(syntaxErrors(source)).toEqual([]);
  });

  it("imports the provider from the module beside it, once", () => {
    expect(source.match(/^import \{ DataProvider \} from "\.\/data";$/gm)).toHaveLength(1);
  });

  it("draws every page under the provider, the page for one record among them", () => {
    const components = source.match(/^const \w+Page = \(\{[^)]*\)/gm) ?? [];

    expect(components).toHaveLength(3);
    // As many pairs of the provider's tags as there are pages, and each
    // page's own element inside one.
    expect(source.match(/<DataProvider api=\{api\} viewer=\{viewer\}>/g)).toHaveLength(3);
    expect(source.match(/<\/DataProvider>/g)).toHaveLength(3);
    ["PurchaseOrderListPage", "PurchaseOrderDetailsPage", "SupplierListPage"].forEach((component) =>
      expect(flat(source)).toMatch(
        new RegExp(`<DataProvider api=\\{api\\} viewer=\\{viewer\\}> <${component}\\b`),
      ),
    );
  });

  it("hands every page who is looking, which is whose the cache is, with a button to withhold or without", () => {
    expect(source).toContain("const PurchaseOrderPage = ({ api, viewer, navigation }: PageProps)");
    expect(source).toContain(
      "const PurchaseOrderRecordPage = ({ api, viewer, id, navigation }: RecordPageProps)",
    );
    // No button of its own to withhold, and a viewer all the same.
    expect(source).toContain("const SupplierPage = ({ api, viewer }: PageProps)");
  });

  // A few of its lines, and not the module to the letter: that is held where
  // a project is synced and compared with what `examples/golden` has
  // committed (`project-web.test.ts` in the CLI).
  it("names no provider, and hands a page the viewer only for its buttons, where there is no cache", () => {
    const without = emitAppPages({ authentication: "oidc", pages });

    expect(without).not.toMatch(/DataProvider|\.\/data/);
    expect(without).toContain("const SupplierPage = ({ api }: PageProps)");
    expect(without).toContain("  return <SupplierListPage client={client} />;");
    expect(without).toContain(
      "const PurchaseOrderRecordPage = ({ api, id, navigation }: RecordPageProps)",
    );
  });

  it("imports no provider where there is no page to draw under it", () => {
    const empty = emitAppPages({ authentication: "oidc", pages: [], data });

    expect(empty).not.toContain("DataProvider");
    expect(syntaxErrors(empty)).toEqual([]);
  });

  // A page shows the records its own point at by what they are called, and
  // asks their resource for them: a read like any other, so through the cache.
  describe("for a page whose records point at another resource", () => {
    const through = (
      name: string,
      slug: string,
    ): NonNullable<AppPageInput["client"]["through"]> => ({
      from: `../resources/${slug}/queries`,
      name,
    });
    const supplier = page({
      name: "Supplier",
      slug: "suppliers",
      related: [{ field: "parentId", to: "Supplier" }],
      client: {
        from: "../resources/suppliers/client",
        factory: "createSupplierClient",
        through: through("supplierReads", "suppliers"),
      },
      page: {
        from: "../resources/suppliers/SupplierListPage",
        component: "SupplierListPage",
        can: { create: false, edit: false, remove: false },
      },
    });
    const order = page({
      ...guarded,
      related: [{ field: "supplierId", to: "Supplier" }],
      client: { ...page().client, through: through("purchaseOrderReads", "purchase-orders") },
    });
    const pointing = flat(emitAppPages({ authentication: "oidc", pages: [order, supplier], data }));

    it("parses", () => {
      expect(
        syntaxErrors(emitAppPages({ authentication: "oidc", pages: [order, supplier], data })),
      ).toEqual([]);
    });

    it("hands it a client of the other resource that reads through the viewer's cache", () => {
      expect(pointing).toContain('import { DataProvider, cacheFor } from "./data";');
      expect(pointing).toContain('import { supplierReads } from "../resources/suppliers/queries";');
      expect(pointing).toContain("const cache = cacheFor(api, viewer);");
      expect(pointing).toMatch(
        /const supplierClient = useMemo\( \(\) => supplierReads\(cache, createSupplierClient\(\{ url: `\$\{api\.url\}\/suppliers`, fetch: api\.fetch \}\)\), \[cache, api\.url, api\.fetch\], \);/,
      );
      // Only what is used is imported: nothing points at a purchase order.
      expect(pointing).not.toContain("purchaseOrderReads");
    });

    it("wraps the page's own client the same way where its records point at their own resource", () => {
      expect(pointing).toContain(
        "const supplierClient = useMemo(() => supplierReads(cache, client), [cache, client]);",
      );
      expect(pointing).toMatch(/related=\{\{ parentId: \{ client: supplierClient,/);
    });

    it("names no cache where nothing a page shows is another resource's", () => {
      expect(source).not.toMatch(/cacheFor|Reads\b/);
    });

    it("hands the clients as they were where there is no cache", () => {
      const without = flat(emitAppPages({ authentication: "oidc", pages: [order, supplier] }));

      expect(without).not.toMatch(/cacheFor|supplierReads|queries/);
      expect(without).toContain(
        "const supplierClient = useMemo( () => createSupplierClient({ url: `${api.url}/suppliers`, fetch: api.fetch }), [api.url, api.fetch], );",
      );
      expect(without).toMatch(/related=\{\{ parentId: \{ client: client,/);
      // To the letter: a project with no cache is written as one whose
      // resources have no module of queries to name.
      const unnamed = [order, supplier].map(({ client, ...rest }) => ({
        ...rest,
        client: { from: client.from, factory: client.factory },
      }));

      expect(emitAppPages({ authentication: "oidc", pages: [order, supplier] })).toBe(
        emitAppPages({ authentication: "oidc", pages: unnamed }),
      );
    });
  });
});
