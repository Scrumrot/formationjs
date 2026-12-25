import { createApp, memoryRepositories } from "@generated/cached/app";
import { createDecisionClient } from "@generated/cached/resources/decisions/client";
import { useDecisionList } from "@generated/cached/resources/decisions/queries";
import { createTopicClient } from "@generated/cached/resources/topics/client";
import {
  topicKeys,
  topicReads,
  useTopicList,
  useTopicWrites,
} from "@generated/cached/resources/topics/queries";
import { DataProvider, cacheFor } from "@generated/cached/web/data";
import type { Api, Viewer } from "@generated/cached/web/pages";
import { pages } from "@generated/cached/web/pages";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The pages of an app that keeps what its routes answered in one cache
 * (`"data": "tanstack-query"`), drawn against the library itself and against
 * the service the same config generates.
 *
 * Two things are held. That the cache does what it is for: two pages that
 * show one record are answered once, and a write made on one is seen on the
 * other. And that it does nothing else, which is the half that matters more:
 * a cache holds what the routes answered one caller, and the routes are what
 * decides who may see what. So what one caller was answered is never drawn
 * for the next, by any of the ways a caller stops being who is looking.
 *
 * A topic is its members' to read, and a decision is read by whoever is given
 * its topic. So ana and ben are answered differently, and what is on the page
 * says whose answer it is.
 */

afterEach(() => {
  cleanup();
  // The clock, where a test set it back (`clockSetBack`).
  vi.restoreAllMocks();
  expect(vi.isMockFunction(Date.now)).toBe(false);
});

/**
 * Sets the computer's clock back from here on, as it is when a laptop wakes
 * and its time is corrected, or under a virtual machine. Until the test ends.
 */
const clockSetBack = (ms: number): void => {
  const real = Date.now.bind(Date);

  vi.spyOn(Date, "now").mockImplementation(() => real() - ms);
};

type Subject = "ana" | "ben";

const viewerOf = (subject: Subject): Viewer => ({ kind: "signed-in", subject, roles: [] });

const ana = viewerOf("ana");
const ben = viewerOf("ben");

type Sent = Readonly<{ method: string; path: string; as: string }>;

/** Something to wait behind, and what lets it go. */
type Gate = Readonly<{ shut: Promise<void>; open: () => void }>;

const gate = (): Gate => {
  const held: { open: () => void } = { open: () => undefined };
  const shut = new Promise<void>((resolve) => {
    held.open = resolve;
  });

  return { shut, open: () => held.open() };
};

/**
 * One service, and what the app sends requests to it with. Who is asking is
 * in a header, as a token would be. Every request is written down, and a
 * read can be held at the door until it is let through.
 */
const serving = () => {
  const known = { yes: true };
  const refusing: { status: number | undefined } = { status: undefined };
  const app = createApp(memoryRepositories(), undefined, (header) =>
    Promise.resolve(
      known.yes && header("x-subject") !== undefined
        ? {
            kind: "identified",
            subject: header("x-subject") ?? "",
            issuer: "https://id.test",
            roles: [],
          }
        : { kind: "anonymous" },
    ),
  );
  const sent: Sent[] = [];
  const doors: { reads: Gate | undefined; which: (path: string) => boolean } = {
    reads: undefined,
    which: () => true,
  };
  const slowed: { by: (path: string) => number } = { by: () => 0 };
  /** A `fetch` that sends as whoever `who` says at the moment it is called. */
  const sendingAs =
    (who: () => Subject): Api["fetch"] =>
    async (url, init) => {
      const method = init?.method ?? "GET";
      const path = String(url).replace(/^\/api/, "");
      const as = who();

      sent.push({ method, path, as });

      // How long this read takes to be answered, where a test says: which of
      // two answers comes first is then certain.
      const wait = method === "GET" ? slowed.by(path) : 0;

      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      if (method === "GET" && doors.which(path)) await doors.reads?.shut;
      // Looked at once the read is let through, so that a test can say what
      // it is answered with while it waits at the door.
      if (method === "GET" && refusing.status !== undefined) {
        return new Response(null, { status: refusing.status });
      }

      return app.request(path, {
        ...init,
        headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-subject": as },
      });
    };

  return {
    /** A way to reach the service as one person: a `fetch` of its own. */
    as: (subject: Subject): Api => ({ url: "/api", fetch: sendingAs(() => subject) }),
    /** A way to reach it as whoever holds the card: one `fetch`, whoever that is. */
    carded: (holder: Readonly<{ subject: Subject }>): Api => ({
      url: "/api",
      fetch: sendingAs(() => holder.subject),
    }),
    /** Every read sent since, by path. */
    reads: (): readonly string[] =>
      sent.filter(({ method }) => method === "GET").map(({ path }) => path),
    sent: (): readonly Sent[] => sent,
    forget: (): void => {
      sent.length = 0;
    },
    /** Holds every read at the door until it is opened, or only the ones `which` says. */
    holdReads: (which: (path: string) => boolean = () => true): Gate => {
      const door = gate();

      doors.reads = door;
      doors.which = which;

      return {
        shut: door.shut,
        open: () => {
          doors.reads = undefined;
          door.open();
        },
      };
    },
    /** The service stops knowing anybody: every request after is answered 401. */
    revoke: (): void => {
      known.yes = false;
    },
    /** And knows them again: what came between was one refusal and not the end of a sign-in. */
    restore: (): void => {
      known.yes = true;
    },
    /**
     * Every read after is answered with this status, whoever asks: 403 for a
     * caller the routes no longer give the list, 500 for a service that
     * fails.
     */
    refuse: (status: number): void => {
      refusing.status = status;
    },
    /** Every read after takes this many milliseconds to be answered, by its path. */
    slow: (by: (path: string) => number): void => {
      slowed.by = by;
    },
  };
};

type Service = ReturnType<typeof serving>;

const topicsOf = (api: Api) => createTopicClient({ url: `${api.url}/topics`, fetch: api.fetch });

const topicMade = async (
  service: Service,
  by: Subject,
  title: string,
  members: readonly Subject[],
): Promise<string> => {
  const reply = await topicsOf(service.as(by)).create({ title, members: [...members] });

  if (reply.kind !== "created") throw new Error(`The create was answered "${reply.kind}".`);

  return reply.record.id;
};

/** A topic each, and one both are on. */
const stocked = async (service: Service) => {
  const hers = await topicMade(service, "ana", "Hers alone", ["ana"]);
  const his = await topicMade(service, "ben", "His alone", ["ben"]);
  const shared = await topicMade(service, "ben", "Shared", ["ben", "ana"]);

  service.forget();

  return { hers, his, shared };
};

const found = <Found,>(value: Found | undefined, what: string): Found => {
  if (value === undefined) throw new Error(`There is no ${what}.`);

  return value;
};

const topics = found(
  pages.find(({ path }) => path === "/topics"),
  "page of topics",
);
const decisions = found(
  pages.find(({ path }) => path === "/decisions"),
  "page of decisions",
);
const Topics = topics.Page;
const Topic = found(topics.record, "page for one topic").Page;
const Decisions = decisions.Page;

/** Everything queued by what has happened so far, run: a microtask and a turn of the loop. */
const settled = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

/** Every key the cache holds an answer or a question under. */
const heldIn = (api: Api, viewer: Viewer): readonly (readonly unknown[])[] =>
  cacheFor(api, viewer)
    .getQueryCache()
    .getAll()
    .map((query) => query.queryKey);

/** Every answer the cache holds, as text: what could be drawn from it. */
const answersIn = (api: Api, viewer: Viewer): string =>
  JSON.stringify(
    cacheFor(api, viewer)
      .getQueryCache()
      .getAll()
      .map((query) => query.state.data),
  );

/** What the pages say of each refusal a test here has the routes give. */
const SAID = {
  401: "You are not signed in, or your sign-in has run out. Sign in and try again.",
  403: "You are not permitted to do that.",
  500: "The server answered with something this page does not know what to do with.",
} as const;

/** The whole list, asked for in the same words every time. */
const EVERYTHING = {};

/** Long enough for anything a page was going to do about an answer to have been done. */
const awhile = (): Promise<void> =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
  });

/** The buttons that act on a row: the ones a list draws for each record. */
const rowButtons = (): readonly HTMLButtonElement[] =>
  screen.queryAllByRole<HTMLButtonElement>("button", { name: /^(View|Edit|Remove) ./ });

/**
 * A screen of a project's own that writes: one button, and the write goes
 * through the generated hook, which tells the app's cache of it.
 */
const Writer = ({ api }: Readonly<{ api: Api }>) => {
  const client = useMemo(() => topicsOf(api), [api]);
  const writes = useTopicWrites(client);

  return (
    <button type="button" onClick={() => void writes.create({ title: "New", members: ["ana"] })}>
      Write
    </button>
  );
};

/**
 * A screen of a project's own, as the README invites one: two of the
 * generated hooks in one component. It says what each holds, and has a
 * button that asks for the first again.
 */
const Both = ({ api }: Readonly<{ api: Api }>) => {
  const topicsClient = useMemo(() => topicsOf(api), [api]);
  const decisionsClient = useMemo(
    () => createDecisionClient({ url: `${api.url}/decisions`, fetch: api.fetch }),
    [api],
  );
  const topicsHeld = useTopicList(topicsClient, EVERYTHING);
  const decisionsHeld = useDecisionList(decisionsClient, EVERYTHING);

  return (
    <>
      <p data-testid="held">
        {`${topicsHeld.reply?.kind ?? "nothing"} ${decisionsHeld.reply?.kind ?? "nothing"}`}
      </p>
      <button type="button" onClick={topicsHeld.again}>
        Ask again
      </button>
    </>
  );
};

describe("pages that read through one cache", () => {
  it("answer two pages that show one record with one request", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");

    render(
      <>
        <Topic api={api} viewer={ana} id={hers} />
        <Topic api={api} viewer={ana} id={hers} />
      </>,
    );

    await waitFor(() => expect(screen.getAllByText("Hers alone")).toHaveLength(2));
    expect(service.reads()).toEqual([`/topics/${hers}`]);
  });

  it("show on one page what was written on another, without its being opened again", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();

    render(
      <>
        <Topics api={api} viewer={ana} />
        <Topic api={api} viewer={ana} id={hers} />
      </>,
    );
    await screen.findByRole("cell", { name: "Hers alone" });

    await user.click(screen.getByRole("button", { name: `Remove ${hers}` }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    // The page for the one record, which nobody touched, says it is gone.
    expect(await screen.findByText(/There is no topic here\./)).toBeDefined();
    // And the list was asked for again, by the same telling.
    await waitFor(() => expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull());
    expect(await screen.findByRole("cell", { name: "Shared" })).toBeDefined();
  });

  it("ask a list again when a record its rule goes through is written to", async () => {
    const service = serving();
    const { shared } = await stocked(service);
    const made = await createDecisionClient({
      url: "/api/decisions",
      fetch: service.as("ben").fetch,
    }).create({ topicId: shared, allowed: true, reason: "Agreed by both" });

    expect(made.kind).toBe("created");

    const api = service.as("ben");
    const user = userEvent.setup();

    render(
      <>
        <Topics api={api} viewer={ben} />
        <Decisions api={api} viewer={ben} />
      </>,
    );
    await screen.findByRole("cell", { name: "Agreed by both" });

    // The topic goes, and with it what ben is given of what was decided
    // under it: nothing was written to a decision.
    // Found, and not expected to be there already: the two pages are answered
    // in no order.
    await user.click(await screen.findByRole("button", { name: `Remove ${shared}` }));
    service.forget();
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    await waitFor(() =>
      expect(service.reads().some((path) => path.startsWith("/decisions?"))).toBe(true),
    );
  });

  it("send every read a page makes through the cache: the list, a record, a form's own, and another resource's", async () => {
    const service = serving();
    const { shared } = await stocked(service);
    const api = service.as("ben");
    const cache = cacheFor(api, ben);
    const asked: string[] = [];
    const user = userEvent.setup();

    // Every request the cache starts, as it starts it.
    cache.getQueryCache().subscribe((event) => {
      if (event.type === "updated" && event.action.type === "fetch") {
        asked.push(JSON.stringify(event.query.queryKey));
      }
    });

    render(
      <>
        <Topics api={api} viewer={ben} />
        <Topic api={api} viewer={ben} id={shared} />
        <Decisions api={api} viewer={ben} />
      </>,
    );
    await screen.findByRole("cell", { name: "His alone" });
    await waitFor(() => expect(screen.getAllByText("Shared").length).toBeGreaterThan(1));
    // The form asks for the record it opens on, for its version.
    await user.click(screen.getByRole("button", { name: `Edit ${shared}` }));
    await waitFor(() =>
      expect(service.reads().filter((path) => path === `/topics/${shared}`)).toHaveLength(2),
    );
    await settled();

    // As many requests as the cache began, and none it did not.
    expect(service.reads()).toHaveLength(asked.length);
    expect(service.sent().filter(({ method }) => method !== "GET")).toEqual([]);
    // The form's read was kept where the page that shows the record finds it.
    expect(cache.getQueryState(topicKeys.record(shared))?.dataUpdateCount).toBe(2);
  });
});

describe("a cache is one caller's", () => {
  it("draws nothing of the last caller for the next, where the app sends with one fetch whoever is looking", async () => {
    const service = serving();

    await stocked(service);

    // As an app that goes by a certificate has it: one function, and the
    // service knows whose card it is.
    const holder: { subject: Subject } = { subject: "ana" };
    const api = service.carded(holder);
    const page = render(<Topics api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });

    const hers = cacheFor(api, ana);

    expect(hers.getQueryCache().getAll().length).toBeGreaterThan(0);

    holder.subject = "ben";
    page.rerender(<Topics api={api} viewer={ben} />);

    // At once, before anything is answered: the page starts from nothing.
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(screen.queryByRole("cell", { name: "Shared" })).toBeNull();
    // And the cache that held her answers holds none.
    expect(hers.getQueryCache().getAll()).toEqual([]);
    expect(cacheFor(api, ben)).not.toBe(hers);

    expect(await screen.findByRole("cell", { name: "His alone" })).toBeDefined();
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
  });

  it("drops an answer that arrives after the caller changed", async () => {
    const service = serving();

    await stocked(service);

    const holder: { subject: Subject } = { subject: "ana" };
    const api = service.carded(holder);
    const door = service.holdReads();
    const page = render(<Topics api={api} viewer={ana} />);

    // Her list is asked for, and is on its way.
    await waitFor(() => expect(service.sent().map(({ as }) => as)).toEqual(["ana"]));

    const hers = cacheFor(api, ana);

    holder.subject = "ben";
    page.rerender(<Topics api={api} viewer={ben} />);
    door.open();

    expect(await screen.findByRole("cell", { name: "His alone" })).toBeDefined();
    await settled();
    // Answered by now, to nobody: it is on no page and in no cache.
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(hers.getQueryCache().getAll()).toEqual([]);
    expect(JSON.stringify(heldIn(api, ben))).not.toContain("Hers alone");
    expect(
      cacheFor(api, ben)
        .getQueryCache()
        .getAll()
        .some((query) => JSON.stringify(query.state.data).includes("Hers alone")),
    ).toBe(false);
  });

  it("is emptied when no page is drawn under it, which is what signing out comes to", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");
    const page = render(<Topics api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });

    const hers = cacheFor(api, ana);

    expect(hers.getQueryCache().getAll().length).toBeGreaterThan(0);

    // The app stops drawing its pages: somebody signed out, or the routes
    // stopped taking their sign-in.
    page.rerender(<p>Sign in to go on.</p>);
    await settled();

    expect(hers.getQueryCache().getAll()).toEqual([]);

    // Signed in again as the same person: asked of the routes, and drawn
    // from nothing held.
    service.forget();
    page.rerender(<Topics api={api} viewer={ana} />);
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(await screen.findByRole("cell", { name: "Hers alone" })).toBeDefined();
    expect(service.reads().length).toBeGreaterThan(0);
  });

  it("is kept from one page to the next, which is not signing out", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const page = render(<Topics key="list" api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });

    const held = heldIn(api, ana).length;

    // As a router does it: the list goes and the record comes in one turn.
    page.rerender(<Topic key="record" api={api} viewer={ana} id={hers} />);
    await settled();

    expect(heldIn(api, ana).length).toBeGreaterThan(held);
  });

  it("is another, and empty, for a new token, and the last one's is emptied", async () => {
    const service = serving();

    await stocked(service);

    const first = service.as("ana");
    const page = render(<Topics api={first} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });

    const hers = cacheFor(first, ana);
    // Another function to send with, as a new token is.
    const second = service.as("ben");

    page.rerender(<Topics api={second} viewer={ben} />);
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(await screen.findByRole("cell", { name: "His alone" })).toBeDefined();
    await settled();

    expect(cacheFor(second, ben)).not.toBe(hers);
    expect(hers.getQueryCache().getAll()).toEqual([]);
  });

  it("drops every answer it holds when the routes say they do not know who is asking", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");

    render(<Topics api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Hers alone" });

    const cache = cacheFor(api, ana);

    expect(answersIn(api, ana)).toContain("Hers alone");

    // Her sign-in runs out, and the next thing asked is refused. The app
    // here does nothing about it and goes on drawing.
    service.revoke();
    service.forget();

    const reply = await topicReads(cache, topicsOf(api)).read(hers);

    expect(reply.kind).toBe("unauthenticated");
    expect(answersIn(api, ana)).not.toContain("Hers alone");
    await settled();
    // The list that is on screen keeps the rows the routes answered it with,
    // as it would with no cache, and nothing was asked for it again.
    expect(screen.getByRole("cell", { name: "Hers alone" })).toBeDefined();
    expect(service.sent()).toHaveLength(1);
  });

  it("sends one request, and no more, when a screen with two hooks is told the caller is not known", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");
    const user = userEvent.setup();

    render(
      <DataProvider api={api} viewer={ana}>
        <Both api={api} />
      </DataProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("held").textContent).toBe("ok ok"));

    service.revoke();
    service.forget();
    await user.click(screen.getByRole("button", { name: "Ask again" }));

    // The one that asked holds the refusal. The other holds nothing: what it
    // held was given to somebody the routes knew.
    await waitFor(() =>
      expect(screen.getByTestId("held").textContent).toBe("unauthenticated nothing"),
    );
    // Long enough for a screen that asked in turn to have asked many times:
    // each hook's answer taken out from under it, the other put it back and
    // asked, some sixty times a second.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });

    expect(service.sent()).toHaveLength(1);
    expect(screen.getByTestId("held").textContent).toBe("unauthenticated nothing");
  });

  it("goes on telling a page on screen of writes after the routes once said they do not know who is asking", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();
    // The page for one topic, and the list beside it once it is opened: each
    // in its own place, so that opening the list draws the other no differently.
    const both = (listed: boolean) => (
      <>
        <div>{listed ? <Topics api={api} viewer={ana} /> : null}</div>
        <div data-testid="record">
          <Topic api={api} viewer={ana} id={hers} />
        </div>
      </>
    );
    const page = render(both(false));
    const record = within(screen.getByTestId("record"));

    await record.findByText("Hers alone");
    await settled();

    // One refusal, to the list's first load: a proxy between, or a sign-in
    // renewed a moment late. The app goes on drawing.
    service.revoke();
    service.forget();
    page.rerender(both(true));
    expect(await screen.findByText(SAID[401])).toBeDefined();
    await settled();

    // Nothing is held any more, and nothing was asked but the list. The page
    // for the topic goes on showing what it showed, as it would with no cache.
    expect(answersIn(api, ana)).not.toContain("Hers alone");
    expect(service.reads().filter((path) => path === `/topics/${hers}`)).toEqual([]);
    expect(record.getByText("Hers alone")).toBeDefined();

    service.restore();
    await user.click(screen.getByRole("button", { name: "Load again" }));
    await user.click(await screen.findByRole("button", { name: `Remove ${hers}` }));
    await user.click(await screen.findByRole("button", { name: "Remove" }));

    // The page nobody touched is still reading the question it was reading,
    // so the write reaches it.
    expect(await record.findByText(/There is no topic here\./)).toBeDefined();
    expect(record.queryByText("Hers alone")).toBeNull();
  });

  // Two answers a few milliseconds apart: the first is in the cache, and not
  // yet on its page, when the second arrives and says to drop what is held.
  it.each([
    ["the topics", 2],
    ["the decisions", 2],
    ["the decisions", 5],
  ] as const)(
    "says on each of two pages opened together that the routes do not know who is asking: %s answered first by %i ms",
    async (first, gap) => {
      const service = serving();

      await stocked(service);

      const api = service.as("ana");

      service.revoke();
      service.slow((path) => (path.startsWith("/topics") === (first === "the topics") ? 0 : gap));
      render(
        <>
          <Topics api={api} viewer={ana} />
          <Decisions api={api} viewer={ana} />
        </>,
      );

      await waitFor(() => expect(service.reads().length).toBeGreaterThan(1));
      await awhile();

      // Each says what it was answered, with the way to ask again, and
      // neither is left waiting for an answer nobody asked for.
      expect(screen.getAllByText(SAID[401])).toHaveLength(2);
      expect(screen.getAllByRole("button", { name: "Load again" })).toHaveLength(2);
      expect(document.body.textContent).not.toMatch(/Loading/);
    },
  );

  it("says so on a page whose read of another resource is refused 2 ms after its own list", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");

    service.revoke();
    service.slow((path) => (path.startsWith("/decisions") ? 0 : 2));
    render(<Decisions api={api} viewer={ana} />);

    // Its list, and the topics its rows are shown by.
    await waitFor(() => expect(service.reads()).toHaveLength(2));
    await awhile();

    expect(screen.getByText(SAID[401])).toBeDefined();
    expect(screen.getByRole("button", { name: "Load again" })).toBeDefined();
    expect(document.body.textContent).not.toMatch(/Loading/);
  });

  it("says on a record's page and on a list that both were refused when a write has them asked again", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const other = await topicMade(service, "ana", "Hers too", ["ana"]);
    const api = service.as("ana");
    const user = userEvent.setup();

    service.forget();
    render(
      <>
        <div data-testid="record">
          <Topic api={api} viewer={ana} id={hers} />
        </div>
        <div data-testid="list">
          <Topics api={api} viewer={ana} />
        </div>
      </>,
    );

    const record = within(screen.getByTestId("record"));
    const list = within(screen.getByTestId("list"));

    await record.findByText("Hers alone");
    await user.click(await list.findByRole("button", { name: `Remove ${other}` }));
    await settled();

    // Her sign-in runs out as she writes: the write is stored, and both
    // pages are asked again and told the routes do not know her, in the
    // same turn.
    service.refuse(401);
    service.forget();
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    await waitFor(() => expect(service.reads().length).toBeGreaterThan(1));
    await awhile();

    // The record's page says so, and does not go on drawing the record.
    expect(record.getByText(SAID[401])).toBeDefined();
    expect(record.queryByText("Hers alone")).toBeNull();
    expect(list.getByText(SAID[401])).toBeDefined();
    expect(document.body.textContent).not.toMatch(/Loading/);
  });

  it("does not put back, at a write, an answer that was being asked for again for no page when the routes said they do not know who is asking", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();
    const app = (listed: boolean) => (
      <>
        <DataProvider api={api} viewer={ana}>
          <Writer api={api} />
        </DataProvider>
        {listed ? <Topics api={api} viewer={ana} /> : null}
      </>
    );
    const page = render(app(true));

    await screen.findByRole("cell", { name: "Hers alone" });
    page.rerender(app(false));
    await settled();
    expect(answersIn(api, ana)).toContain("Hers alone");

    // The list is opened again and left again before the routes answer: its
    // request is on its way for no page, over the answer held before it.
    const door = service.holdReads((path) => path.includes("?"));

    service.forget();
    page.rerender(app(true));
    await waitFor(() => expect(service.reads()).toHaveLength(1));
    page.rerender(app(false));
    await settled();

    // Another read is told the routes do not know who is asking.
    service.revoke();
    expect((await topicReads(cacheFor(api, ana), topicsOf(api)).read(hers)).kind).toBe(
      "unauthenticated",
    );
    // Nothing a page is not reading is held after it, asked for or not.
    expect(answersIn(api, ana)).not.toContain("Hers alone");
    expect(heldIn(api, ana).filter((key) => key[2] === "list")).toEqual([]);

    // Known again, and something is written: every request on its way is
    // called off, which has the library put back what it held before one.
    service.restore();
    await user.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(service.sent().some(({ method }) => method === "POST")).toBe(true));
    await settled();
    expect(answersIn(api, ana)).not.toContain("Hers alone");

    // The list is opened while the routes say nothing: there is nothing
    // held to draw.
    page.rerender(app(true));
    await settled();
    await settled();
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(rowButtons()).toEqual([]);

    door.open();
    expect(await screen.findByRole("cell", { name: "Hers alone" })).toBeDefined();
  });

  it("keeps what a page on screen is being asked again for when the routes say they do not know who is asking, and not once that page has gone and a write calls the request off", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();
    const app = (listed: boolean) => (
      <>
        <DataProvider api={api} viewer={ana}>
          <Writer api={api} />
        </DataProvider>
        {listed ? <Topics api={api} viewer={ana} /> : null}
      </>
    );
    const page = render(app(true));

    await screen.findByRole("cell", { name: "Hers alone" });

    // The list on screen is asked again, as after another page's write, and
    // the routes are slow to say.
    const door = service.holdReads((path) => path.includes("?"));

    service.forget();
    await act(() => {
      void cacheFor(api, ana).invalidateQueries({ queryKey: ["formation"] });
    });
    await waitFor(() => expect(service.reads()).toHaveLength(1));

    // Another read is told the routes do not know who is asking. The list
    // is left to the answer on its way: its page goes on showing its rows,
    // as a page with no cache does, and the cache holds them until then.
    service.revoke();
    expect((await topicReads(cacheFor(api, ana), topicsOf(api)).read(hers)).kind).toBe(
      "unauthenticated",
    );
    await settled();
    expect(screen.getByRole("cell", { name: "Hers alone" })).toBeDefined();
    expect(answersIn(api, ana)).toContain("Hers alone");

    // The page is left before that answer, and something is written: the
    // request is called off, and what the library puts back is nobody's to
    // read.
    page.rerender(app(false));
    await settled();
    service.restore();
    await user.click(screen.getByRole("button", { name: "Write" }));
    await waitFor(() => expect(service.sent().some(({ method }) => method === "POST")).toBe(true));
    await settled();
    expect(answersIn(api, ana)).not.toContain("Hers alone");

    page.rerender(app(true));
    await settled();
    await settled();
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();

    door.open();
    expect(await screen.findByRole("cell", { name: "Hers alone" })).toBeDefined();
  });

  it("stores nothing: what a browser keeps is as it was", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");

    render(<Topics api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Hers alone" });

    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });
});

describe("what the cache held for a list", () => {
  it.each([403, 401, 500] as const)(
    "is drawn while the routes are asked, and not once they answer %i",
    async (status) => {
      const service = serving();
      const { hers } = await stocked(service);
      const api = service.as("ana");
      const page = render(<Topics key="list" api={api} viewer={ana} />);

      await screen.findByRole("cell", { name: "Hers alone" });
      // Another page in its place, as a router does it: the list's answer is
      // held, and no page shows it.
      page.rerender(<Topic key="record" api={api} viewer={ana} id={hers} />);
      await screen.findByText("Hers alone");
      await settled();
      expect(answersIn(api, ana)).toContain("Shared");

      // The routes stop giving her the list, and she goes back to it.
      const door = service.holdReads();

      service.refuse(status);
      page.rerender(<Topics key="again" api={api} viewer={ana} />);

      // What was held is drawn while the routes are asked.
      expect(await screen.findByRole("cell", { name: "Shared" })).toBeDefined();
      // And nothing that acts on a row of it can be pressed: a record or a
      // form opened from one would go on showing it after the refusal.
      expect(rowButtons().length).toBeGreaterThan(0);
      expect(rowButtons().filter((button) => !button.disabled)).toEqual([]);

      door.open();

      // And goes when they answer: the page says what they said, over no rows.
      expect(await screen.findByText(SAID[status])).toBeDefined();
      expect(screen.queryByRole("cell", { name: "Shared" })).toBeNull();
      expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
      expect(rowButtons()).toEqual([]);
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("withholds what acts on a row while the rows are what the cache held, and gives it back when the routes answer", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();
    const page = render(<Topics key="list" api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });
    // Rows the routes answered this page with: everything can be pressed.
    expect(rowButtons().length).toBeGreaterThan(0);
    expect(rowButtons().filter((button) => button.disabled)).toEqual([]);

    page.rerender(<Topic key="record" api={api} viewer={ana} id={hers} />);
    await screen.findByText("Hers alone");
    await settled();

    const door = service.holdReads();

    page.rerender(<Topics key="again" api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Shared" });

    // Drawn from what was held, with the routes not yet heard from: View,
    // Edit and Remove are there, and none of them can be pressed.
    const names = rowButtons().map((button) => button.getAttribute("aria-label"));

    expect(names).toEqual(
      expect.arrayContaining([`View ${hers}`, `Edit ${hers}`, `Remove ${hers}`]),
    );
    expect(rowButtons().filter((button) => !button.disabled)).toEqual([]);
    // What does not act on a row is as it was.
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "New topic" }).disabled).toBe(
      false,
    );

    door.open();

    // The routes answer with the rows, and everything can be pressed again.
    await waitFor(() => expect(rowButtons().filter((button) => button.disabled)).toEqual([]));
    expect(rowButtons().length).toBe(names.length);
    await user.click(screen.getByRole("button", { name: `View ${hers}` }));
    expect(await screen.findByRole("dialog")).toBeDefined();
  });

  it("does not withhold what acts on a row while rows the routes answered the page with are asked for again", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");

    render(<Topics api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Hers alone" });

    // Asked again because another page wrote, with the routes slow to say.
    const door = service.holdReads();

    service.forget();
    await act(() => {
      void cacheFor(api, ana).invalidateQueries({ queryKey: ["formation"] });
    });
    await waitFor(() => expect(service.reads().length).toBeGreaterThan(0));
    await settled();

    expect(rowButtons().length).toBeGreaterThan(0);
    expect(rowButtons().filter((button) => button.disabled)).toEqual([]);
    door.open();
    await settled();
  });

  it("is not left drawn for the next holder of a card, whom the routes refuse", async () => {
    const service = serving();

    await stocked(service);

    // One function to send with and one viewer, as an app that goes by a
    // certificate has it when the card is changed under an open tab: no
    // refusal of the sign-in, and nothing the app could tell the cache.
    const holder: { subject: Subject } = { subject: "ana" };
    const api = service.carded(holder);
    const page = render(<Topics key="list" api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });
    page.rerender(<Decisions key="other" api={api} viewer={ana} />);
    await waitFor(() =>
      expect(service.reads().some((path) => path.startsWith("/decisions"))).toBe(true),
    );
    await settled();
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();

    holder.subject = "ben";
    service.refuse(403);
    page.rerender(<Topics key="again" api={api} viewer={ana} />);

    expect(await screen.findByText(SAID[403])).toBeDefined();
    await settled();
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(service.sent().at(-1)).toMatchObject({ as: "ben" });
  });

  it("leaves a list on screen the rows the routes answered it with when they refuse it later, as a page with no cache keeps them", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");
    const user = userEvent.setup();

    render(<Topics api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Hers alone" });

    // Asked again because another page wrote, and refused.
    service.refuse(403);
    await act(() => cacheFor(api, ana).invalidateQueries({ queryKey: ["formation"] }));

    expect(await screen.findByText(SAID[403])).toBeDefined();
    expect(screen.getByRole("cell", { name: "Hers alone" })).toBeDefined();

    // And asked again by the page itself, and refused again.
    service.forget();
    await user.click(screen.getByRole("button", { name: "Load again" }));
    await waitFor(() => expect(service.reads()).toHaveLength(1));
    await settled();

    expect(screen.getByText(SAID[403])).toBeDefined();
    expect(screen.getByRole("cell", { name: "Hers alone" })).toBeDefined();
    expect(screen.getByRole("cell", { name: "Shared" })).toBeDefined();
  });

  it("goes, and leaves the rows the routes last answered, when another question it was held for is refused", async () => {
    const service = serving();

    await stocked(service);

    const api = service.as("ana");
    const user = userEvent.setup();
    const narrowedTo = async (title: string): Promise<void> => {
      await user.type(screen.getByRole("textbox", { name: "Title" }), title);
      await user.click(screen.getByRole("button", { name: "Apply" }));
    };

    render(<Topics api={api} viewer={ana} />);
    await screen.findByRole("cell", { name: "Shared" });

    // Narrowed once, so that the cache holds an answer to that question, and
    // then the whole list again: that is what the routes last answered.
    await narrowedTo("Hers");
    await waitFor(() => expect(screen.queryByRole("cell", { name: "Shared" })).toBeNull());
    await user.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByRole("cell", { name: "Shared" });
    await settled();

    service.refuse(403);
    await narrowedTo("Hers");

    expect(await screen.findByText(SAID[403])).toBeDefined();
    // Not the narrowed list the cache held, which the routes have now
    // refused: the whole one, as a page with no cache would be showing.
    expect(screen.getByRole("cell", { name: "Shared" })).toBeDefined();
    expect(screen.getByRole("cell", { name: "Hers alone" })).toBeDefined();
  });
});

describe("a read asked through the cache", () => {
  it("is asked of the routes again when a write calls it off, and is answered with what they then say", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const cache = cacheFor(api, ana);
    const reads = topicReads(cache, topicsOf(api));

    // Held once, so that there is an answer to hand back in place of asking.
    expect((await reads.read(hers)).kind).toBe("found");

    const door = service.holdReads();
    const asking = reads.read(hers);

    await waitFor(() => expect(service.reads()).toHaveLength(2));
    // A write is told to the cache, as a page's is: what is on its way is
    // called off.
    await topicsOf(api).revise(hers, { title: "Hers, renamed" });
    await cache.cancelQueries({ queryKey: topicKeys.record(hers) });
    door.open();

    const reply = await asking;

    expect(reply.kind === "found" ? reply.record.title : reply.kind).toBe("Hers, renamed");
    expect(service.reads()).toHaveLength(3);
  });

  it("is asked again, and answered, when a write made through the generated hook calls it off", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const user = userEvent.setup();

    render(
      <DataProvider api={api} viewer={ana}>
        <Writer api={api} />
      </DataProvider>,
    );

    // A read for no page, as a form's is, held at the door.
    const door = service.holdReads((path) => path === `/topics/${hers}`);
    const asking = topicReads(cacheFor(api, ana), topicsOf(api)).read(hers);

    await waitFor(() => expect(service.reads()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: "Write" }));
    // Asked again once the write has called it off: its question was taken
    // out as one no page reads, and the read put it back for itself.
    await waitFor(() => expect(service.reads()).toHaveLength(2));
    door.open();

    const reply = await asking;

    expect(reply.kind === "found" ? reply.record.title : reply).toBe("Hers alone");
    await settled();
    expect(service.reads()).toHaveLength(2);
  });

  it("is answered that none came once its cache was emptied, with nothing the routes said, and is not asked again", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const cache = cacheFor(api, ana);
    const door = service.holdReads();
    const asking = topicReads(cache, topicsOf(api)).read(hers);

    await waitFor(() => expect(service.reads()).toHaveLength(1));

    // Whoever it was for is no longer who is looking.
    cache.clear();
    door.open();

    // Code that awaits the read finishes, with the client's own reply for a
    // request that came to nothing and why. The topic is not in it.
    const reply = await asking;

    expect(reply).toEqual({ kind: "unreachable", cause: expect.stringContaining("emptied") });
    await settled();
    await settled();
    expect(JSON.stringify(reply)).not.toContain("Hers alone");
    expect(service.reads()).toHaveLength(1);
    expect(cache.getQueryCache().getAll()).toEqual([]);
  });

  it("is answered that none came when its question is taken out because the routes said they do not know who is asking", async () => {
    const service = serving();
    const { hers, shared } = await stocked(service);
    const api = service.as("ana");
    const cache = cacheFor(api, ana);
    const reads = topicReads(cache, topicsOf(api));
    const door = service.holdReads((path) => path === `/topics/${hers}`);
    const asking = reads.read(hers);

    await waitFor(() => expect(service.reads()).toHaveLength(1));

    // Another read is refused while the first is on its way.
    service.revoke();
    expect((await reads.read(shared)).kind).toBe("unauthenticated");

    // The first is settled by that, with the routes still to answer it:
    // code that awaits it is not left waiting on a question nobody holds.
    const first: { reply: unknown } = { reply: "still waiting" };

    void asking.then((reply) => {
      first.reply = reply;
    });
    await settled();
    expect(first.reply).toEqual({ kind: "unreachable", cause: expect.stringContaining("drop") });

    door.open();
    await settled();
    await settled();
    expect(service.reads()).toHaveLength(2);
    expect(answersIn(api, ana)).not.toContain("Hers alone");
  });
});

/**
 * The library tells an answer that is still current by the time it arrived
 * and the time now. So each of these is run with the computer's clock set
 * back after an answer was held: an answer from "later than now" is the one
 * a cache that went by the clock would take for current, and hand back or
 * draw with nothing asked.
 */
describe("an answer held, with the clock set back since it arrived", () => {
  it("is not handed back by a read asked through the cache: the routes are asked once, in one turn", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const cache = cacheFor(api, ana);
    const reads = topicReads(cache, topicsOf(api));

    expect((await reads.read(hers)).kind).toBe("found");
    await topicsOf(api).revise(hers, { title: "Hers, renamed" });
    service.forget();
    clockSetBack(300);

    const turns = vi.spyOn(cache, "fetchQuery");
    const reply = await reads.read(hers);

    // What the routes say now, and not what was held.
    expect(reply.kind === "found" ? reply.record.title : reply.kind).toBe("Hers, renamed");
    expect(service.reads()).toEqual([`/topics/${hers}`]);
    // Asked of the cache once. A read that was handed what was held, took it
    // for no answer and asked again would do so until the clock caught up,
    // with nothing else in the tab running.
    expect(turns).toHaveBeenCalledTimes(1);
  });

  it("is not left drawn by a record's page that is opened again and refused", async () => {
    const service = serving();
    const { hers, shared } = await stocked(service);
    const api = service.as("ana");
    const page = render(<Topic key="first" api={api} viewer={ana} id={hers} />);

    await screen.findByText("Hers alone");
    page.rerender(<Topic key="other" api={api} viewer={ana} id={shared} />);
    await screen.findByText("Shared");
    await settled();

    clockSetBack(5000);
    service.refuse(403);
    service.forget();
    page.rerender(<Topic key="again" api={api} viewer={ana} id={hers} />);

    expect(await screen.findByText(SAID[403])).toBeDefined();
    expect(service.reads()).toEqual([`/topics/${hers}`]);
    expect(screen.queryByText("Hers alone")).toBeNull();
  });

  it("is not left drawn by a record's page that moves to a record it showed before, and is refused", async () => {
    const service = serving();
    const { hers, shared } = await stocked(service);
    const api = service.as("ana");
    // One page, drawn throughout: only what it is asked for changes, as when
    // a link on a record's page goes to another record.
    const page = render(<Topic api={api} viewer={ana} id={hers} />);

    await screen.findByText("Hers alone");
    page.rerender(<Topic api={api} viewer={ana} id={shared} />);
    await screen.findByText("Shared");
    await settled();

    clockSetBack(5000);
    service.refuse(403);
    service.forget();
    page.rerender(<Topic api={api} viewer={ana} id={hers} />);

    expect(await screen.findByText(SAID[403])).toBeDefined();
    expect(service.reads()).toEqual([`/topics/${hers}`]);
    expect(screen.queryByText("Hers alone")).toBeNull();
  });

  it("is not left drawn by a list that is opened again and refused", async () => {
    const service = serving();
    const { hers } = await stocked(service);
    const api = service.as("ana");
    const page = render(<Topics key="list" api={api} viewer={ana} />);

    await screen.findByRole("cell", { name: "Hers alone" });
    page.rerender(<Topic key="record" api={api} viewer={ana} id={hers} />);
    await screen.findByText("Hers alone");
    await settled();

    clockSetBack(5000);
    service.refuse(403);
    service.forget();
    page.rerender(<Topics key="again" api={api} viewer={ana} />);

    expect(await screen.findByText(SAID[403])).toBeDefined();
    await awhile();
    expect(service.reads().filter((path) => path.includes("?"))).toHaveLength(1);
    expect(screen.queryByRole("cell", { name: "Hers alone" })).toBeNull();
    expect(screen.queryByRole("cell", { name: "Shared" })).toBeNull();
    expect(rowButtons()).toEqual([]);
  });
});
