import * as cachedApp from "@generated/under-cached/app";
import * as cachedPages from "@generated/under-cached/web/pages";
import * as plainApp from "@generated/under/app";
import { RemarkListPage } from "@generated/under/resources/remarks/RemarkListPage";
import { createRemarkClient } from "@generated/under/resources/remarks/client";
import * as plainPages from "@generated/under/web/pages";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A record's page with the lists of what points at it under it ("under", in a layout):
 * a topic's page, over the service the same config makes. A remark's form is given its
 * topic, so the page of all the remarks has no New and the topic's has. A decision's
 * form asks for its topic. Every request is written down, and what was stored is asked
 * of the service.
 *
 * Twice: the pages asking the client themselves, and reading through a cache.
 */

afterEach(cleanup);

type Api = plainPages.Api;
type Viewer = plainPages.Viewer;
type Stored = Readonly<Record<string, unknown>> & Readonly<{ id: string }>;
type Asked = Readonly<{ method: string; path: string; query: URLSearchParams; follows: boolean }>;

const viewerOf = (...roles: readonly string[]): Viewer => ({
  kind: "signed-in",
  subject: "ana",
  roles,
});
const CLERK = viewerOf("clerk");

const apps = [
  { name: "asking the client themselves", app: plainApp, pages: plainPages.pages },
  { name: "reading through a cache", app: cachedApp, pages: cachedPages.pages },
] as const;

const serving = ({ createApp, memoryRepositories }: (typeof apps)[number]["app"]) => {
  const app = createApp(memoryRepositories(), undefined, () =>
    Promise.resolve({
      kind: "identified",
      subject: "ana",
      issuer: "https://id.test",
      roles: ["clerk"],
    }),
  );
  const asked: Asked[] = [];
  const api: Api = {
    url: "/api",
    fetch: async (url, init) => {
      const at = new URL(String(url), "http://localhost");

      asked.push({
        method: init?.method ?? "GET",
        path: at.pathname.replace(/^\/api/, ""),
        query: at.searchParams,
        follows: new Headers(init?.headers).get("accept") === "text/event-stream",
      });

      return app.request(`${at.pathname.replace(/^\/api/, "")}${at.search}`, init);
    },
  };
  const json = async (path: string, body?: unknown): Promise<unknown> =>
    (
      await app.request(
        path,
        body === undefined
          ? {}
          : {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(body),
            },
      )
    ).json();

  return {
    api,
    /** Every list of a resource the pages asked for, and what followed it, as they were asked. */
    lists: (path: string): readonly Asked[] =>
      asked.filter((one) => one.method === "GET" && one.path === path),
    store: async (path: string, body: unknown): Promise<Stored> =>
      (await json(path, body)) as Stored,
    stored: async (path: string): Promise<readonly Stored[]> =>
      ((await json(path)) as Readonly<{ items: readonly Stored[] }>).items,
  };
};

const pageAt = (
  pages: (typeof apps)[number]["pages"],
  path: string,
): (typeof apps)[number]["pages"][number] => {
  const page = pages.find((one) => one.path === path);

  if (page === undefined) throw new Error(`There is no page at ${path}.`);

  return page;
};

/** What a table's columns are called. A kit may draw which way they are in order beside the name. */
const columnsOf = (cells: readonly HTMLElement[]): readonly string[] =>
  cells.map((cell) => (cell.textContent ?? "").replace(/[^\p{L} ]/gu, ""));

const under = (name: string) => within(screen.getByRole("region", { name }));

// The app's page of another record is drawn anew, so what is held here is seen only
// where a screen of a project's own turns one list from record to record. Through a cache
// what is asked is the key of the answer, so there is nothing of it to hold.
describe("a list that is turned to another record while it is drawn", () => {
  it("asks for that one's, and draws the last one's no longer", async () => {
    const service = serving(plainApp);
    const [milk, bread] = await Promise.all(
      ["Milk", "Bread"].map((title) => service.store("/topics", { title, members: [] })),
    );

    if (milk === undefined || bread === undefined) throw new Error("There are not two topics.");

    await service.store("/remarks", { topicId: milk.id, body: "On milk" });
    await service.store("/remarks", { topicId: bread.id, body: "On bread" });

    const client = createRemarkClient({ url: "/api/remarks", fetch: service.api.fetch });
    const view = render(<RemarkListPage client={client} under={{ topicId: milk.id }} />);

    await waitFor(() => expect(screen.getByText("On milk")).toBeTruthy());
    // The same record in a new object is no other record, and asks nothing.
    const before = service.lists("/remarks").length;

    view.rerender(<RemarkListPage client={client} under={{ topicId: milk.id }} />);
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(service.lists("/remarks")).toHaveLength(before);

    view.rerender(<RemarkListPage client={client} under={{ topicId: bread.id }} />);
    await waitFor(() => expect(screen.getByText("On bread")).toBeTruthy());
    expect(screen.queryByText("On milk")).toBeNull();
  });
});

describe.each(apps)("the lists under a record, $name", ({ app, pages }) => {
  const Topic = pageAt(pages, "/topics").record?.Page;

  if (Topic === undefined) throw new Error("There is no page for one topic.");

  /** Two topics, a remark on each, and the page of the first drawn. */
  const drawn = async (viewer: Viewer = CLERK) => {
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });
    const bread = await service.store("/topics", { title: "Bread", members: [] });

    await service.store("/remarks", { topicId: milk.id, body: "On milk" });
    await service.store("/remarks", { topicId: bread.id, body: "On bread" });

    const pageOf = (id: string) => <Topic api={service.api} viewer={viewer} id={id} />;
    const view = render(pageOf(milk.id));

    await waitFor(() => expect(under("Remarks").getByText("On milk")).toBeTruthy());

    return { ...service, milk, bread, turnTo: (id: string) => view.rerender(pageOf(id)) };
  };

  it("lists what points at this record and nothing else, whatever its controls are told", async () => {
    const user = userEvent.setup();
    const { lists, milk } = await drawn();
    const remarks = under("Remarks");

    expect(remarks.queryByText("On bread")).toBeNull();
    // The record's heading is the page's one, and the list's is under it.
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(remarks.getByRole("heading", { level: 2 }).textContent).toBe("Remarks");
    // The same on every row, so there is no column for it and nothing to pick it with.
    expect(columnsOf(remarks.getAllByRole("columnheader"))).toContain("Body");
    expect(columnsOf(remarks.getAllByRole("columnheader"))).not.toContain("Topic");
    expect(remarks.queryByRole("combobox", { name: /^Topic/ })).toBeNull();

    fireEvent.change(remarks.getByLabelText(/from$/), { target: { value: "2020-01-01" } });
    await user.click(remarks.getByRole("button", { name: "Apply" }));
    await waitFor(() =>
      expect(lists("/remarks").some(({ query }) => query.has("createdAt.from"))).toBe(true),
    );
    await user.click(remarks.getByRole("button", { name: "Clear" }));
    await waitFor(() =>
      expect(lists("/remarks").filter(({ follows }) => !follows).length).toBeGreaterThan(1),
    );
    await waitFor(() => expect(remarks.getByText("On milk")).toBeTruthy());
    expect(remarks.queryByText("On bread")).toBeNull();
    expect(new Set(lists("/remarks").map(({ query }) => query.get("topicId")))).toEqual(
      new Set([milk.id]),
    );
  });

  it("makes one that points at this record, by a form that is given it and asks nothing", async () => {
    const user = userEvent.setup();
    const { stored, milk } = await drawn();

    await user.click(under("Remarks").getByRole("button", { name: "New remark" }));

    const dialog = within(await screen.findByRole("dialog"));

    expect(dialog.queryByLabelText(/^Topic/)).toBeNull();
    await user.type(dialog.getByRole("textbox", { name: /^Body/ }), "Made here");
    await user.click(dialog.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(under("Remarks").getByText("Made here")).toBeTruthy());

    expect((await stored("/remarks")).filter(({ body }) => body === "Made here")).toEqual([
      expect.objectContaining({ topicId: milk.id }),
    ]);
  });

  it("opens a form that does ask with this record filled in, each time", async () => {
    const user = userEvent.setup();
    const { stored, milk } = await drawn();
    const open = async () => {
      await user.click(under("Decisions").getByRole("button", { name: "New decision" }));

      return within(await screen.findByRole("dialog"));
    };
    const first = await open();

    await waitFor(() =>
      expect(first.getByRole<HTMLInputElement>("combobox", { name: /^Topic/ }).value).toBe("Milk"),
    );
    await user.type(first.getByRole("textbox", { name: /^Reason/ }), "Given up");
    await user.click(first.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    const again = await open();

    expect(again.getByRole<HTMLInputElement>("textbox", { name: /^Reason/ }).value).toBe("");
    await user.type(again.getByRole("textbox", { name: /^Reason/ }), "Cheap");
    await user.click(again.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(under("Decisions").getByText("Cheap")).toBeTruthy());

    expect(await stored("/decisions")).toEqual([
      expect.objectContaining({ topicId: milk.id, reason: "Cheap" }),
    ]);
  });

  it("is told of what points at this record, and of no other's", async () => {
    const user = userEvent.setup();
    const { lists, store, milk, bread } = await drawn();

    await waitFor(() => expect(lists("/remarks").some(({ follows }) => follows)).toBe(true));
    // Where the connection stands, before anything is stored that it could miss.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await store("/remarks", { topicId: bread.id, body: "Not here" });
    await store("/remarks", { topicId: milk.id, body: "Somebody else's" });

    // One, and not two: the one on bread was stored first, so it would be counted by now.
    await waitFor(() => expect(under("Remarks").getByText("1 new")).toBeTruthy(), {
      timeout: 10_000,
    });
    expect(
      lists("/remarks")
        .filter(({ follows }) => follows)
        .every(({ query }) => query.get("topicId") === milk.id),
    ).toBe(true);
    await user.click(under("Remarks").getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(under("Remarks").getByText("Somebody else's")).toBeTruthy());
    expect(under("Remarks").queryByText("Not here")).toBeNull();
  });

  it("begins anew on another record's page", async () => {
    const { bread, turnTo } = await drawn();

    turnTo(bread.id);
    await waitFor(() => expect(under("Remarks").getByText("On bread")).toBeTruthy());
    expect(under("Remarks").queryByText("On milk")).toBeNull();
  });

  // Two lists beside each other under one record. React says so on the console where
  // it cannot tell them apart, and draws on: nothing on the screen shows it.
  it("draws two lists that React can tell apart", async () => {
    const said = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      await drawn();
      expect(screen.getByRole("region", { name: "Decisions" })).toBeTruthy();
      expect(said.mock.calls.filter(([first]) => /same key/.test(String(first)))).toEqual([]);
    } finally {
      said.mockRestore();
    }
  });

  it("draws a list only for whoever may list it", async () => {
    const { lists } = await drawn(viewerOf());

    expect(screen.queryByRole("region", { name: "Decisions" })).toBeNull();
    expect(lists("/decisions")).toEqual([]);
  });

  it("leaves the page of the whole list as it was: no New where the form is given a field", async () => {
    const service = serving(app);
    const topic = await service.store("/topics", { title: "Milk", members: [] });
    const Remarks = pageAt(pages, "/remarks").Page;
    const Decisions = pageAt(pages, "/decisions").Page;

    await service.store("/remarks", { topicId: topic.id, body: "On milk" });
    render(<Remarks api={service.api} viewer={CLERK} />);
    await waitFor(() => expect(screen.getByText("On milk")).toBeTruthy());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Remarks");
    expect(screen.queryByRole("button", { name: "New remark" })).toBeNull();
    expect(columnsOf(screen.getAllByRole("columnheader"))).toContain("Topic");
    cleanup();
    render(<Decisions api={service.api} viewer={CLERK} />);
    expect(await screen.findByRole("button", { name: "New decision" })).toBeTruthy();
  });
});
