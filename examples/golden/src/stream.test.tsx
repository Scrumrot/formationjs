import * as cachedApp from "@generated/stream-cached/app";
import * as cachedPages from "@generated/stream-cached/web/pages";
import * as plainApp from "@generated/stream/app";
import * as plainPages from "@generated/stream/web/pages";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

// A second, which is what is waited by default, is short for a first drawing while six
// stacks are tested beside each other: the list is followed before it is asked for.
configure({ asyncUtilTimeout: 10_000 });

/**
 * A record's page with what points at it drawn as a stream ("as": "stream", in a
 * layout): a topic's page, over the service the same config makes. A message's form is
 * given its topic, and a message says who wrote it. A remark's form asks for its topic,
 * and only a clerk may make one. Every request is written down, and what was stored is
 * asked of the service.
 *
 * Twice: the pages asking the client themselves, and reading through a cache.
 */

afterEach(cleanup);

type Api = plainPages.Api;
type Viewer = plainPages.Viewer;
type Stored = Readonly<Record<string, unknown>> & Readonly<{ id: string; createdAt: string }>;
type Asked = Readonly<{ method: string; path: string; query: URLSearchParams; follows: boolean }>;
/** Answers in the service's place, or waits before it does. Nothing: the service answers. */
type Instead = (asked: Asked) => Promise<Response | undefined> | undefined;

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

const pausing = (milliseconds: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, milliseconds));

const serving = ({ createApp, memoryRepositories }: (typeof apps)[number]["app"]) => {
  const app = createApp(
    memoryRepositories(),
    undefined,
    // The page says nobody and is ana. What a test stores says who stored it.
    (header) =>
      Promise.resolve({
        kind: "identified",
        subject: header("x-test-who") ?? "ana",
        issuer: "https://id.test",
        roles: ["clerk"],
      }),
    () => undefined,
    // Looks for what is new more often than a service does, so that no test waits for it.
    { wait: (milliseconds) => pausing(Math.min(milliseconds, 40)) },
  );
  const asked: Asked[] = [];
  const told: string[] = [];
  const instead: { of: Instead } = { of: () => undefined };
  const api: Api = {
    url: "/api",
    fetch: async (url, init) => {
      const at = new URL(String(url), "http://localhost");
      const one = {
        method: init?.method ?? "GET",
        path: at.pathname.replace(/^\/api/, ""),
        query: at.searchParams,
        follows: new Headers(init?.headers).get("accept") === "text/event-stream",
      };

      asked.push(one);

      const reply = (await instead.of(one)) ?? (await app.request(`${one.path}${at.search}`, init));

      // What comes on the connection is written down as it goes by.
      return one.follows && reply.body !== null
        ? new Response(
            reply.body.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform: (chunk, on) => {
                  told.push(new TextDecoder().decode(chunk));
                  on.enqueue(chunk);
                },
              }),
            ),
            reply,
          )
        : reply;
    },
  };
  const send = async (
    method: string,
    path: string,
    body: unknown,
    who: string,
  ): Promise<Stored> => {
    // Each made at a moment of its own, so that which came first is never in doubt.
    await pausing(3);

    const reply = await app.request(path, {
      method,
      headers: { "content-type": "application/json", "x-test-who": who },
      body: JSON.stringify(body),
    });

    if (!reply.ok) throw new Error(`${method} ${path}: ${reply.status} ${await reply.text()}`);

    return (await reply.json()) as Stored;
  };

  return {
    api,
    /** Every list of a resource the pages asked for, and what followed it, as they were asked. */
    lists: (path: string): readonly Asked[] =>
      asked.filter((one) => one.method === "GET" && one.path === path),
    /** Whether this was told to a page that follows a list. */
    hasTold: (text: string): boolean => told.join("").includes(text),
    store: (path: string, body: unknown, who = "bo") => send("POST", path, body, who),
    change: (path: string, body: unknown, who = "bo") => send("PUT", path, body, who),
    stored: async (path: string): Promise<readonly Stored[]> =>
      ((await (await app.request(path)).json()) as Readonly<{ items: readonly Stored[] }>).items,
    answering: (of: Instead): void => void Object.assign(instead, { of }),
  };
};

type Service = ReturnType<typeof serving>;

const under = (name: string) => within(screen.getByRole("region", { name }));
const logOf = (name: string): HTMLElement => under(name).getByRole("log", { name });
/** What the stream holds, in its order: the words of each. */
const said = (name: string): readonly string[] =>
  within(logOf(name))
    .queryAllByRole("listitem")
    .map((item) => item.textContent ?? "");
/** Which of these words the stream holds, one for each record it holds, in its order. */
const wordsOf = (name: string, words: readonly string[]): readonly string[] =>
  said(name).map((text) => words.find((word) => text.includes(word)) ?? text);
const newOf = (noun: string) => within(screen.getByRole("group", { name: `New ${noun}` }));
const bodyOf = (noun: string): HTMLInputElement =>
  newOf(noun).getByRole<HTMLInputElement>("textbox", { name: /^Body/ });

/** Until whoever is reading is followed to: what is stored from here on is told. */
const followed = async ({ lists }: Service, path: string): Promise<void> => {
  await waitFor(() => expect(lists(path).some(({ follows }) => follows)).toBe(true));
  await act(() => pausing(100));
};

/** What is said of the connection: the form under the stream has a status of its own. */
const standing = (name: string): string =>
  under(name)
    .queryAllByRole("status")
    .filter((status) => status.closest("form") === null)
    .map((status) => status.textContent ?? "")
    .join("");

/** A box that has a height, as it has none here: each record in it is a hundred pixels. */
const measured = (box: HTMLElement): HTMLElement => {
  Object.defineProperty(box, "clientHeight", { configurable: true, get: () => 300 });
  Object.defineProperty(box, "scrollHeight", {
    configurable: true,
    get: () => within(box).queryAllByRole("listitem").length * 100,
  });

  return box;
};

/**
 * Whether it is the stream's own question about messages: of one topic, newest first. The
 * form's pick of a message to answer asks the same path, and so does the follow, by when
 * each was last changed.
 */
const streams = ({ path, query, follows }: Asked): boolean =>
  !follows && path === "/messages" && query.has("topicId") && query.get("sort") === "-createdAt";

const numbered = (count: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `Message ${String(index + 1).padStart(2, "0")}.`);

describe.each(apps)("the records under another as a stream, $name", ({ app, pages }) => {
  const Topic = pages.find(({ path }) => path === "/topics")?.record?.Page;

  if (Topic === undefined) throw new Error("There is no page for one topic.");

  /** Two topics with a message on each, whatever else is stored first, and the first one's page. */
  const drawn = async ({
    viewer = CLERK,
    before = () => Promise.resolve(),
    strict = false,
  }: Readonly<{
    viewer?: Viewer;
    before?: (service: Service, milk: Stored) => Promise<unknown>;
    strict?: boolean;
  }> = {}) => {
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });
    const bread = await service.store("/topics", { title: "Bread", members: [] });

    await service.store("/messages", { topicId: bread.id, body: "On bread", urgent: false });
    await before(service, milk);

    const pageOf = (id: string) => {
      const page = <Topic api={service.api} viewer={viewer} id={id} />;

      return strict ? <StrictMode>{page}</StrictMode> : page;
    };
    const view = render(pageOf(milk.id));

    await waitFor(() => expect(logOf("Messages").textContent).not.toContain("Loading"));

    return { ...service, service, milk, bread, turnTo: (id: string) => view.rerender(pageOf(id)) };
  };
  const messages =
    (bodies: readonly string[], who = "bo") =>
    (service: Service, milk: Stored) =>
      bodies.reduce<Promise<unknown>>(
        (done, body) =>
          done.then(() =>
            service.store("/messages", { topicId: milk.id, body, urgent: false }, who),
          ),
        Promise.resolve(),
      );

  it("draws what points at this record oldest first, each as it is read, and no table", async () => {
    await drawn({
      before: async (service, milk) => {
        const first = await service.store("/messages", {
          topicId: milk.id,
          body: "First\nand more",
          urgent: false,
        });

        await service.store(
          "/messages",
          { topicId: milk.id, body: "Second", urgent: true, answersId: first.id },
          "ana",
        );
      },
    });

    const messagesUnder = under("Messages");
    const items = within(logOf("Messages")).getAllByRole("listitem");

    expect(items).toHaveLength(2);
    expect(screen.queryByText("On bread")).toBeNull();
    // Who, and when. Whoever is looking is not told their own subject.
    expect(items[0]?.textContent).toContain("bo");
    expect(items[1]?.textContent).toContain("You");
    expect(items[1]?.textContent).not.toContain("ana");
    items.forEach((item) =>
      expect(item.querySelector("time")?.getAttribute("datetime")).toMatch(/^\d{4}-\d\d-\d\dT/),
    );
    expect(items[0]?.textContent).toContain("First\nand more");
    // Urgent is said of the one that is, and what it answers by what that is called.
    expect(items[0]?.textContent).not.toContain("Urgent");
    expect(items[1]?.textContent).toContain("UrgentYes");
    await waitFor(() =>
      expect(within(items[1] ?? document.body).getByText(/^First\s+and more$/)).toBeTruthy(),
    );
    // The same of every one, so it is not said.
    expect(logOf("Messages").textContent).not.toContain("Topic");

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(messagesUnder.getByRole("heading", { level: 2 }).textContent).toBe("Messages");
    expect(messagesUnder.queryByRole("table")).toBeNull();
    expect(messagesUnder.queryByRole("search")).toBeNull();
    expect(
      messagesUnder.queryByRole("button", { name: /Export|Edit|Remove|Next|Earlier/ }),
    ).toBeNull();
  });

  it("starts with the newest page, and puts the one before it over what is being read", async () => {
    const user = userEvent.setup();
    const all = numbered(45);
    const { lists, milk } = await drawn({ before: messages(all) });

    expect(wordsOf("Messages", all)).toEqual(all.slice(25));
    expect(lists("/messages").filter(streams)).toHaveLength(1);

    const box = measured(logOf("Messages"));

    box.scrollTop = 150;
    fireEvent.scroll(box);
    await user.click(under("Messages").getByRole("button", { name: "Earlier messages" }));
    await waitFor(() => expect(wordsOf("Messages", all)).toEqual(all.slice(5)));
    // Twenty more over it, a hundred pixels each: what was being read stands where it did.
    expect(box.scrollTop).toBe(2_150);

    await user.click(under("Messages").getByRole("button", { name: "Earlier messages" }));
    await waitFor(() => expect(wordsOf("Messages", all)).toEqual(all));
    expect(box.scrollTop).toBe(2_650);
    expect(under("Messages").queryByRole("button", { name: "Earlier messages" })).toBeNull();
    // By a place in the list and not by a number of records, which move as more are stored.
    expect(
      lists("/messages")
        .filter(streams)
        .map(({ query }) => query.has("after")),
    ).toEqual([false, true, true]);
    expect(
      new Set(
        lists("/messages")
          .filter(streams)
          .map(({ query }) => query.get("topicId")),
      ),
    ).toEqual(new Set([milk.id]));
  });

  it("shows one that somebody else stores with no click, and none of another record's", async () => {
    const { service, store, change, milk, bread } = await drawn({
      before: messages(["One.", "Two."]),
    });

    await followed(service, "/messages");
    await store("/messages", { topicId: bread.id, body: "Not here", urgent: false });
    await store("/messages", { topicId: milk.id, body: "Three.", urgent: false });
    await waitFor(() =>
      expect(wordsOf("Messages", ["One.", "Two.", "Three."])).toEqual(["One.", "Two.", "Three."]),
    );
    expect(screen.queryByText("Not here")).toBeNull();

    // And one that is changed is changed where it stands.
    const [first] = (await service.stored("/messages")).filter(({ body }) => body === "One.");

    await change(`/messages/${first?.id ?? ""}`, { topicId: milk.id, body: "Uno.", urgent: false });
    await waitFor(() =>
      expect(wordsOf("Messages", ["Uno.", "Two.", "Three."])).toEqual(["Uno.", "Two.", "Three."]),
    );
  });

  it("holds one that is stored while the newest are on their way, once", async () => {
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });
    const held: { go: () => void } = { go: () => undefined };
    const until = new Promise<void>((resolve) => Object.assign(held, { go: resolve }));

    await service.store("/messages", { topicId: milk.id, body: "One.", urgent: false });
    // The stream's own question is answered as things stood when it was asked, and late.
    service.answering((one) =>
      streams(one)
        ? service.stored(`/messages?${one.query.toString()}`).then(async (items) => {
            await until;

            return Response.json({ items, total: items.length });
          })
        : undefined,
    );
    render(<Topic api={service.api} viewer={CLERK} id={milk.id} />);
    await waitFor(() => expect(screen.getByRole("log", { name: "Messages" })).toBeTruthy());
    await followed(service, "/messages");
    await service.store("/messages", { topicId: milk.id, body: "Two.", urgent: false });
    await waitFor(() => expect(service.hasTold("Two.")).toBe(true));
    await act(() => pausing(50));
    held.go();
    await waitFor(() => expect(wordsOf("Messages", ["One.", "Two."])).toEqual(["One.", "Two."]));
    await act(() => pausing(200));
    expect(wordsOf("Messages", ["One.", "Two."])).toEqual(["One.", "Two."]);
  });

  // React draws a component twice while an app is developed, so where "now" is gets asked
  // twice, and the newest after each. The second can hold more than the first.
  it("puts what comes with a second answer of the newest under what is there", async () => {
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });
    const held: { go: () => void; begun: number } = { go: () => undefined, begun: 0 };
    const until = new Promise<void>((resolve) => Object.assign(held, { go: resolve }));

    await service.store("/messages", { topicId: milk.id, body: "One.", urgent: false });
    service.answering((one) => {
      const begins =
        one.path === "/messages" &&
        !one.follows &&
        one.query.has("topicId") &&
        one.query.get("sort") === "-updatedAt";

      if (begins) held.begun += 1;
      // And no connection, which would tell of it first.
      if (one.follows && one.path === "/messages") return new Promise(() => {});

      return begins && held.begun === 2 ? until.then(() => undefined) : undefined;
    });
    render(
      <StrictMode>
        <Topic api={service.api} viewer={CLERK} id={milk.id} />
      </StrictMode>,
    );
    await waitFor(() => expect(wordsOf("Messages", ["One."])).toEqual(["One."]));
    expect(held.begun).toBe(2);
    await service.store("/messages", { topicId: milk.id, body: "Two.", urgent: false });
    held.go();
    await waitFor(() => expect(wordsOf("Messages", ["One.", "Two."])).toEqual(["One.", "Two."]));
  });

  it("sends from a form under it that is given the record, and is empty after", async () => {
    const user = userEvent.setup();
    const { service, stored, milk } = await drawn({ before: messages(["One."]) });
    const form = newOf("message");

    await followed(service, "/messages");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(form.queryByLabelText(/^Topic/)).toBeNull();
    expect(form.queryByRole("button", { name: "Cancel" })).toBeNull();
    await user.type(bodyOf("message"), "Mine.");
    await user.click(form.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(bodyOf("message").value).toBe(""));
    // Here with the answer, and once when the list has told of it too.
    expect(wordsOf("Messages", ["One.", "Mine."])).toEqual(["One.", "Mine."]);
    await waitFor(() => expect(service.hasTold("Mine.")).toBe(true));
    await act(() => pausing(50));
    expect(wordsOf("Messages", ["One.", "Mine."])).toEqual(["One.", "Mine."]);
    expect((await stored("/messages")).filter(({ body }) => body === "Mine.")).toEqual([
      expect.objectContaining({ topicId: milk.id, author: "ana" }),
    ]);
  });

  // A button that is pressed is disabled while its form is on its way, and a browser
  // takes the keyboard off a disabled button and puts it nowhere. In a dialog that is
  // shut by then nobody notices. Here the form stays, and the next one is typed in it.
  it("leaves the keyboard in the form once one was sent, at what is typed next", async () => {
    const user = userEvent.setup();
    const { answering, stored } = await drawn();
    const held: { go: () => void } = { go: () => undefined };
    const until = new Promise<void>((resolve) => Object.assign(held, { go: resolve }));

    await user.type(bodyOf("message"), "Mine.");
    await user.click(newOf("message").getByRole("button", { name: "Send" }));
    await waitFor(() => expect(bodyOf("message").value).toBe(""));
    await waitFor(() => expect(document.activeElement).toBe(bodyOf("message")));

    // Past the record it asks for, which is filled in still: at the first that holds nothing.
    await user.type(bodyOf("remark"), "On milk.");
    await user.click(newOf("remark").getByRole("button", { name: "Send" }));
    await waitFor(() => expect(bodyOf("remark").value).toBe(""));
    await waitFor(() => expect(document.activeElement).toBe(bodyOf("remark")));

    // Whoever has gone elsewhere by the time it is stored is left there.
    answering((one) => (one.method === "POST" ? until.then(() => undefined) : undefined));
    await user.type(bodyOf("message"), "Again.");
    await user.click(newOf("message").getByRole("button", { name: "Send" }));
    await user.click(bodyOf("remark"));
    held.go();
    await waitFor(() =>
      expect(wordsOf("Messages", ["Mine.", "Again."])).toEqual(["Mine.", "Again."]),
    );
    await waitFor(() => expect(bodyOf("message").value).toBe(""));
    expect(document.activeElement).toBe(bodyOf("remark"));
    // Both were stored, beside what another topic had already.
    expect((await stored("/messages")).map(({ body }) => body)).toEqual(
      expect.arrayContaining(["Mine.", "Again."]),
    );
  });

  it("keeps what was typed while one was on its way, and what was refused", async () => {
    const user = userEvent.setup();
    const { answering, stored } = await drawn();
    const held: { go: () => void } = { go: () => undefined };
    const until = new Promise<void>((resolve) => Object.assign(held, { go: resolve }));

    answering((one) => (one.method === "POST" ? until.then(() => undefined) : undefined));
    await user.type(bodyOf("message"), "Sent.");
    await user.click(newOf("message").getByRole("button", { name: "Send" }));
    fireEvent.change(bodyOf("message"), { target: { value: "Typed on." } });
    held.go();
    await waitFor(() => expect(wordsOf("Messages", ["Sent."])).toEqual(["Sent."]));
    expect(bodyOf("message").value).toBe("Typed on.");

    answering((one) =>
      one.method === "POST" ? Promise.resolve(new Response(null, { status: 403 })) : undefined,
    );
    await user.click(newOf("message").getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(newOf("message").getByText("You are not permitted to do that.")).toBeTruthy(),
    );
    expect(bodyOf("message").value).toBe("Typed on.");
    expect((await stored("/messages")).map(({ body }) => body)).not.toContain("Typed on.");
  });

  it("fills this record in where the form asks for one, each time, and holds none of another's", async () => {
    const user = userEvent.setup();
    const { stored, milk, bread } = await drawn();
    const topic = () => newOf("remark").getByRole<HTMLInputElement>("combobox", { name: /^Topic/ });

    await waitFor(() => expect(topic().value).toBe("Milk"));
    await user.type(bodyOf("remark"), "On milk.");
    await user.click(newOf("remark").getByRole("button", { name: "Send" }));
    await waitFor(() => expect(wordsOf("Remarks", ["On milk."])).toEqual(["On milk."]));
    await waitFor(() => expect(bodyOf("remark").value).toBe(""));
    await waitFor(() => expect(topic().value).toBe("Milk"));

    await user.clear(topic());
    await user.type(topic(), "Bread");
    await user.click(await screen.findByRole("option", { name: "Bread" }));
    await user.type(bodyOf("remark"), "On bread.");
    await user.click(newOf("remark").getByRole("button", { name: "Send" }));
    await waitFor(async () => expect(await stored("/remarks")).toHaveLength(2));
    await waitFor(() => expect(bodyOf("remark").value).toBe(""));
    expect(
      Object.fromEntries((await stored("/remarks")).map(({ body, topicId }) => [body, topicId])),
    ).toEqual({ "On milk.": milk.id, "On bread.": bread.id });
    expect(wordsOf("Remarks", ["On milk."])).toEqual(["On milk."]);
  });

  it("has no form for somebody who may not make one, and is a stream all the same", async () => {
    const { service, store, milk } = await drawn({ viewer: viewerOf() });

    expect(screen.queryByRole("group", { name: "New remark" })).toBeNull();
    expect(screen.getByRole("group", { name: "New message" })).toBeTruthy();
    await followed(service, "/remarks");
    await store("/remarks", { topicId: milk.id, body: "A clerk's." });
    await waitFor(() => expect(wordsOf("Remarks", ["A clerk's."])).toEqual(["A clerk's."]));
  });

  it("stays at the foot for whoever is there, and leaves whoever has scrolled up", async () => {
    const user = userEvent.setup();
    const { service, store, milk } = await drawn({ before: messages(numbered(5)) });
    const box = measured(logOf("Messages"));
    const more = async (body: string, count: number): Promise<void> => {
      await store("/messages", { topicId: milk.id, body, urgent: false });
      await waitFor(() => expect(said("Messages")).toHaveLength(count));
    };

    await followed(service, "/messages");
    await more("Six", 6);
    expect(box.scrollTop).toBe(600);

    box.scrollTop = 100;
    fireEvent.scroll(box);
    await more("Seven", 7);
    expect(box.scrollTop).toBe(100);

    // Their own is what they are waiting for, wherever they were.
    await user.type(bodyOf("message"), "Mine.");
    await user.click(newOf("message").getByRole("button", { name: "Send" }));
    await waitFor(() => expect(said("Messages")).toHaveLength(8));
    await waitFor(() => expect(box.scrollTop).toBe(800));
  });

  it("says why nothing new is shown, and goes on when it is asked to", async () => {
    const user = userEvent.setup();
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });

    await service.store("/messages", { topicId: milk.id, body: "One.", urgent: false });
    service.answering((one) =>
      one.follows && one.path === "/messages"
        ? Promise.resolve(new Response(null, { status: 401 }))
        : undefined,
    );
    render(<Topic api={service.api} viewer={CLERK} id={milk.id} />);

    const again = await screen.findByRole("button", { name: "Go on" });

    expect(standing("Messages")).toContain("You are not signed in");
    // What was read is still there to read.
    await waitFor(() => expect(wordsOf("Messages", ["One."])).toEqual(["One."]));

    service.answering(() => undefined);
    await user.click(again);
    await waitFor(() => expect(standing("Messages")).toBe(""));
    await service.store("/messages", { topicId: milk.id, body: "Two.", urgent: false });
    await waitFor(() => expect(wordsOf("Messages", ["One.", "Two."])).toEqual(["One.", "Two."]));
  });

  it("says that it is reconnecting once more than one try has failed", async () => {
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });

    service.answering((one) =>
      one.follows && one.path === "/messages" ? Promise.reject(new TypeError("gone")) : undefined,
    );
    render(<Topic api={service.api} viewer={CLERK} id={milk.id} />);
    await waitFor(() =>
      expect(standing("Messages")).toContain("Reconnecting. New messages show when it is back."),
    );
    expect(under("Messages").queryByRole("button", { name: "Go on" })).toBeNull();
    service.answering(() => undefined);
    await waitFor(() => expect(standing("Messages")).toBe(""));
  });

  it("says that the messages could not be read, and reads them when it is asked to", async () => {
    const user = userEvent.setup();
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });

    await service.store("/messages", { topicId: milk.id, body: "One.", urgent: false });
    service.answering((one) => (streams(one) ? Promise.reject(new TypeError("gone")) : undefined));
    render(<Topic api={service.api} viewer={CLERK} id={milk.id} />);
    await waitFor(() =>
      expect(under("Messages").getByText(/The server could not be reached/)).toBeTruthy(),
    );
    expect(logOf("Messages").textContent).not.toContain("No messages yet");
    service.answering(() => undefined);
    await user.click(under("Messages").getByRole("button", { name: "Load again" }));
    await waitFor(() => expect(wordsOf("Messages", ["One."])).toEqual(["One."]));
    expect(under("Messages").queryByText(/The server could not be reached/)).toBeNull();
  });

  it("asks again for the newest where it was the newest that could not be read", async () => {
    const user = userEvent.setup();
    const service = serving(app);
    const milk = await service.store("/topics", { title: "Milk", members: [] });
    const held: { go: () => void; begun: number; gone: boolean } = {
      go: () => undefined,
      begun: 0,
      gone: false,
    };
    const until = new Promise<void>((resolve) => Object.assign(held, { go: resolve }));

    await messages(numbered(23))(service, milk);
    // The newest are asked for a second time, as where the follow begins anew, and that
    // time they cannot be read.
    service.answering((one) => {
      const begins =
        one.path === "/messages" &&
        !one.follows &&
        one.query.has("topicId") &&
        one.query.get("sort") === "-updatedAt";

      if (begins) held.begun += 1;
      // And no connection, which would tell of what was stored meanwhile.
      if (one.follows && one.path === "/messages") return new Promise(() => {});
      if (held.gone && streams(one) && !one.query.has("after")) {
        return Promise.reject(new TypeError("gone"));
      }

      return begins && held.begun === 2 ? until.then(() => undefined) : undefined;
    });
    render(
      <StrictMode>
        <Topic api={service.api} viewer={CLERK} id={milk.id} />
      </StrictMode>,
    );
    await waitFor(() => expect(said("Messages")).toHaveLength(20));
    await service.store("/messages", { topicId: milk.id, body: "Missed.", urgent: false });
    Object.assign(held, { gone: true });
    held.go();
    await waitFor(() =>
      expect(under("Messages").getByText(/The server could not be reached/)).toBeTruthy(),
    );
    // There is a page before these, and it is not what could not be read.
    expect(under("Messages").getByRole("button", { name: "Earlier messages" })).toBeTruthy();

    const asked = service.lists("/messages").filter(streams).length;

    Object.assign(held, { gone: false });
    await user.click(under("Messages").getByRole("button", { name: "Load again" }));
    await waitFor(() => expect(said("Messages").at(-1)).toContain("Missed."));
    expect(under("Messages").queryByText(/The server could not be reached/)).toBeNull();

    const since = service.lists("/messages").filter(streams).slice(asked);

    // The newest, and not the page before them, which nobody asked for.
    expect(since.length).toBeGreaterThan(0);
    expect(since.some(({ query }) => query.has("after"))).toBe(false);
    expect(said("Messages")).toHaveLength(21);
  });

  it("begins anew on another record's page, with nothing of what was typed", async () => {
    const { bread, turnTo } = await drawn({ before: messages(["One."]) });

    fireEvent.change(bodyOf("message"), { target: { value: "For milk" } });
    turnTo(bread.id);
    await waitFor(() => expect(wordsOf("Messages", ["On bread"])).toEqual(["On bread"]));
    expect(bodyOf("message").value).toBe("");
  });

  // React says on the console where it cannot tell siblings apart, and draws on. Drawn
  // twice, as React does while an app is developed: the newest are then asked for twice.
  it("is drawn, told and sent to with nothing for React to say", async () => {
    const complained = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const user = userEvent.setup();
      const { service, store, milk } = await drawn({
        before: messages(["One.", "Two."]),
        strict: true,
      });
      const all = ["One.", "Two.", "Theirs.", "Mine."];

      await followed(service, "/messages");
      await store("/messages", { topicId: milk.id, body: "Theirs.", urgent: true });
      await waitFor(() => expect(said("Messages")).toHaveLength(3));
      await user.type(bodyOf("message"), "Mine.");
      await user.click(newOf("message").getByRole("button", { name: "Send" }));
      await waitFor(() => expect(said("Messages")).toHaveLength(4));
      await waitFor(() => expect(service.hasTold("Mine.")).toBe(true));
      await act(() => pausing(50));
      expect(wordsOf("Messages", all)).toEqual(all);
      expect(screen.getByRole("region", { name: "Remarks" })).toBeTruthy();
      expect(complained.mock.calls.map(([first]) => String(first))).toEqual([]);
    } finally {
      complained.mockRestore();
    }
  });
});
