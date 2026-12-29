import * as plainApp from "@generated/app/app";
import { ProposalDetailsPage as PlainRecord } from "@generated/app/resources/proposals/ProposalDetailsPage";
import { createProposalClient } from "@generated/app/resources/proposals/client";
import type { ProposalClient } from "@generated/app/resources/proposals/client";
import type { ProposalDetailsPageMay } from "@generated/app/resources/proposals/useProposalDetailsPage";
import { useProposalDetailsPage as usePlainRecord } from "@generated/app/resources/proposals/useProposalDetailsPage";
import type { Api, AppPage, Viewer } from "@generated/app/web/pages";
import { pages as plainPages } from "@generated/app/web/pages";
import * as cachedApp from "@generated/cached/app";
import { ProposalDetailsPage as CachedRecord } from "@generated/cached/resources/proposals/ProposalDetailsPage";
import { useProposalDetailsPage as useCachedRecord } from "@generated/cached/resources/proposals/useProposalDetailsPage";
import { DataProvider } from "@generated/cached/web/data";
import { pages as cachedPages } from "@generated/cached/web/pages";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement, ReactNode } from "react";
import { useMemo } from "react";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A resource whose state has moves, in a browser: a proposal is a draft, then
 * proposed, then accepted or withdrawn, and a withdrawn one may be a draft
 * again (`schemas/proposal.json`). Accepting one asks a role besides
 * (`"moves"` in the config).
 *
 * The page for one proposal makes the moves, with a button for each one the
 * proposal's status allows now. The form does not: it is given the status,
 * draws no control for it, and sends back the word it was given. Both are
 * drawn against the service the same config generates, so every refusal here
 * is one its routes answer.
 *
 * Twice over: with each page asking the client itself (`app`), and with the
 * pages reading and writing through one cache (`cached`). The page is one
 * text either way, and what it does is held to be the same.
 *
 * Like the suites beside it this runs once for every target stack, and names
 * no state library and no UI kit.
 */

afterEach(cleanup);

type Subject = Readonly<{ subject: string; roles: readonly string[] }>;

/** Holds every role the rules name: may accept. */
const MODERATOR: Subject = { subject: "ana", roles: ["member", "moderator"] };
/** May change a proposal, and may not accept one. */
const MEMBER: Subject = { subject: "ben", roles: ["member"] };

const viewerOf = ({ subject, roles }: Subject): Viewer => ({ kind: "signed-in", subject, roles });

type RecordPageProps = Readonly<{
  api: Api;
  viewer: Viewer;
  id: string;
  may?: ProposalDetailsPageMay | undefined;
}>;

/** What a service is asked through: a path and what a `fetch` is handed. */
type Served = Readonly<{
  request: (path: string, init?: RequestInit) => Response | Promise<Response>;
}>;

/** Says of every request that it is this person's. */
const identifying =
  ({ subject, roles }: Subject) =>
  () =>
    Promise.resolve({ kind: "identified" as const, subject, issuer: "https://id.test", roles });

/** One of the two ways the pages are generated, with what each needs to be drawn. */
type Way = Readonly<{
  name: string;
  /**
   * The service the same config generates, holding nothing, answering as one
   * person. Made here and not from the module handed over: the two apps hold
   * other resources besides, so their modules are not one type.
   */
  serve: (who: Subject) => Served;
  pages: readonly AppPage[];
  /** The page for one proposal as it was generated, under whatever it has to be drawn under. */
  Record: (props: RecordPageProps) => ReactElement;
  /** What that page does, with no page drawn over it. */
  usePage: typeof usePlainRecord;
  /** What that has to be called under. */
  Around: (props: Readonly<{ api: Api; viewer: Viewer; children: ReactNode }>) => ReactElement;
}>;

const clientOf = (api: Api): ProposalClient =>
  createProposalClient({ url: `${api.url}/proposals`, fetch: api.fetch });

const PlainProposal = ({ api, id, may }: RecordPageProps): ReactElement => {
  const client = useMemo(() => clientOf(api), [api]);

  return <PlainRecord client={client} id={id} may={may} />;
};

const CachedProposal = ({ api, viewer, id, may }: RecordPageProps): ReactElement => {
  const client = useMemo(() => clientOf(api), [api]);

  return (
    <DataProvider api={api} viewer={viewer}>
      <CachedRecord client={client} id={id} may={may} />
    </DataProvider>
  );
};

const WAYS: readonly Way[] = [
  {
    name: "asking the client itself",
    serve: (who) => plainApp.createApp(plainApp.memoryRepositories(), undefined, identifying(who)),
    pages: plainPages,
    Record: PlainProposal,
    usePage: usePlainRecord,
    Around: ({ children }) => <>{children}</>,
  },
  {
    name: "through the app's cache",
    serve: (who) =>
      cachedApp.createApp(cachedApp.memoryRepositories(), undefined, identifying(who)),
    pages: cachedPages,
    Record: CachedProposal,
    usePage: useCachedRecord,
    Around: ({ api, viewer, children }) => (
      <DataProvider api={api} viewer={viewer}>
        {children}
      </DataProvider>
    ),
  },
];

type Sent = Readonly<{
  method: string;
  path: string;
  body: unknown;
  ifMatch: string | null;
}>;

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
 * The service, asked as one person, and what the pages reach it with. Every
 * request is written down, with the version each read was answered with. A
 * move can be held at the door, and a read can be answered with no version,
 * as it is through a proxy that drops the header. The wire can go down, lose
 * the answer to a move the service made, fail the next reads of one proposal,
 * or hold them at the door.
 */
const serving = (way: Way, who: Subject) => {
  const app = way.serve(who);
  const sent: Sent[] = [];
  const versions: string[] = [];
  const doors: {
    moves: Gate | undefined;
    reads: Gate | undefined;
    unversioned: boolean;
    down: boolean;
    losing: boolean;
    failing: number;
  } = {
    moves: undefined,
    reads: undefined,
    unversioned: false,
    down: false,
    losing: false,
    failing: 0,
  };
  /** Whether a request reads one proposal by its key. */
  const readsOne = (method: string, path: string): boolean =>
    method === "GET" && /^\/proposals\/[^/?]+$/.test(path);
  const api: Api = {
    url: "/api",
    fetch: async (url, init) => {
      const method = init?.method ?? "GET";
      const path = String(url).replace(/^\/api/, "");

      sent.push({
        method,
        path,
        body: typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined,
        ifMatch: new Headers(init?.headers).get("if-match"),
      });

      if (doors.down) throw new TypeError("The wire is down.");
      if (method === "PATCH") await doors.moves?.shut;

      if (readsOne(method, path)) {
        if (doors.failing > 0) {
          doors.failing -= 1;
          throw new TypeError("This read was lost.");
        }

        await doors.reads?.shut;
      }

      const answer = await app.request(path, init);

      // Made by the service, and its answer never arrives.
      if (method === "PATCH" && doors.losing) throw new TypeError("The answer was lost.");
      if (method !== "GET") return answer;

      const headers = new Headers(answer.headers);
      const version = headers.get("etag");

      if (version !== null) versions.push(version);
      if (doors.unversioned) headers.delete("etag");

      return new Response(answer.body, { status: answer.status, headers });
    },
  };

  return {
    api,
    client: clientOf(api),
    sent: (method: string): readonly Sent[] => sent.filter((one) => one.method === method),
    /** The version the last read was answered with. */
    lastVersion: (): string | undefined => versions[versions.length - 1],
    forget: (): void => {
      sent.length = 0;
    },
    /** Holds every move at the door until the gate it hands back is opened. */
    holdMoves: (): Gate => {
      const held = gate();

      doors.moves = held;

      return held;
    },
    /** Answers every read from here on with no version. */
    dropVersions: (): void => {
      doors.unversioned = true;
    },
    /** Holds every read of one proposal at the door until the gate it hands back is opened. */
    holdReads: (): Gate => {
      const held = gate();

      doors.reads = held;

      return held;
    },
    /** Whether anything gets through at all. */
    wire: (up: boolean): void => {
      doors.down = !up;
    },
    /** Lets every move reach the service from here on, and loses its answer. */
    loseAnswers: (): void => {
      doors.losing = true;
    },
    /** Fails the next reads of one proposal, this many of them. */
    failReads: (count: number): void => {
      doors.failing = count;
    },
  };
};

type Service = ReturnType<typeof serving>;
type Word = "draft" | "proposed" | "accepted" | "withdrawn";

/** The moves that lead to each word from a draft, as the schema lists them. */
const PATHS: Readonly<Record<Word, readonly Word[]>> = {
  draft: [],
  proposed: ["proposed"],
  accepted: ["proposed", "accepted"],
  withdrawn: ["proposed", "withdrawn"],
};

/** A proposal the service holds in this state: created, and moved there one listed move at a time. */
const proposalAt = async (
  { client }: Service,
  status: Word,
  title = "A longer lunch",
): Promise<string> => {
  const made = await client.create({ title, status: "draft" });

  if (made.kind !== "created") throw new Error(`The create was answered "${made.kind}".`);

  const { id } = made.record;

  await PATHS[status].reduce<Promise<void>>(async (before, to) => {
    await before;

    const moved = await client.revise(id, { status: to });

    if (moved.kind !== "revised")
      throw new Error(`The move to "${to}" was answered "${moved.kind}".`);
  }, Promise.resolve());

  return id;
};

const GROUP = "Move to";

/** What the buttons under the proposal say, in the order they are drawn. */
const offered = (): readonly string[] => {
  const group = screen.queryByRole("group", { name: GROUP });

  return group === null
    ? []
    : within(group)
        .getAllByRole("button")
        .map((button) => button.textContent ?? "");
};

const move = (to: string): HTMLElement =>
  within(screen.getByRole("group", { name: GROUP })).getByRole("button", { name: to });

/** What the proposal shows for its status: the value beside the field's name. */
const statusShown = (): string | null =>
  screen.queryByText("Status", { selector: "dt" })?.nextElementSibling?.textContent ?? null;

/** The element of a role that says a sentence, or nothing. The page has others of both roles. */
const saying = (role: "status" | "alert", text: string): HTMLElement | undefined =>
  screen.queryAllByRole(role).find((element) => element.textContent?.includes(text) === true);

const NOT_A_MOVE =
  "That proposal cannot make this move from the state it is in, so nothing was changed. This page has asked for it again.";
const BEHIND =
  "That proposal was changed since this page read it, so it was not moved. This page has asked for it again.";
const FORBIDDEN = "You are not permitted to make this move.";
const UNREACHABLE = "The server could not be reached. Check your connection and try again.";
const GONE = "There is no proposal here. It may have been removed, or the address may be wrong.";
/** What the form says of a save over a proposal somebody else has changed. */
const CHANGED_UNDER_THE_FORM =
  "Someone else has changed that proposal since this was opened, so nothing was saved. Close this and open it again to see it as it is now.";

/**
 * Leaves the keyboard on nothing, as it is once whatever had it is gone.
 * Through something that had it and was taken away: jsdom lets a disabled
 * button neither take focus nor give it up.
 */
const loseFocus = (): void => {
  const elsewhere = document.createElement("button");

  document.body.append(elsewhere);
  elsewhere.focus();
  elsewhere.remove();
};

/** Every alert on the page that says a sentence. */
const alerts = (text: string): readonly HTMLElement[] =>
  screen.queryAllByRole("alert").filter((element) => element.textContent?.includes(text) === true);

describe.each(WAYS)("the moves of a record's state, $name", (way) => {
  const { Record } = way;
  const draw = (service: Service, who: Subject, id: string, may?: ProposalDetailsPageMay) =>
    render(<Record api={service.api} viewer={viewerOf(who)} id={id} may={may} />);

  it("offers the moves the proposal's word lists and no others, all the way round", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);

    await waitFor(() => expect(offered()).toEqual(["Proposed"]));
    expect(statusShown()).toBe("Draft");

    await user.click(move("Proposed"));
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    expect(statusShown()).toBe("Proposed");

    await user.click(move("Withdrawn"));
    await waitFor(() => expect(offered()).toEqual(["Draft"]));
    expect(statusShown()).toBe("Withdrawn");

    // Each made from the version the last was answered with: none was refused.
    expect(saying("alert", "")).toBeUndefined();
    expect(await service.client.read(id)).toMatchObject({ record: { status: "withdrawn" } });
  });

  it("makes a move with one PATCH of the one field, naming the version it read", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Proposed"]));

    const version = service.lastVersion();

    service.forget();
    await user.click(move("Proposed"));
    await waitFor(() => expect(statusShown()).toBe("Proposed"));

    expect(version).toEqual(expect.any(String));
    expect(service.sent("PATCH")).toEqual([
      { method: "PATCH", path: `/proposals/${id}`, body: { status: "proposed" }, ifMatch: version },
    ]);
    // And with nothing else that writes.
    expect(service.sent("PUT")).toEqual([]);
    expect(service.sent("POST")).toEqual([]);
  });

  it("disables every move while one is under way, says which, and sends a second press nowhere", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    const door = service.holdMoves();

    service.forget();
    await user.click(move("Withdrawn"));

    await waitFor(() => expect(move("Withdrawn").getAttribute("aria-busy")).toBe("true"));
    expect(move("Accepted").getAttribute("aria-busy")).toBe("false");
    expect((move("Withdrawn") as HTMLButtonElement).disabled).toBe(true);
    expect((move("Accepted") as HTMLButtonElement).disabled).toBe(true);

    // Pressed again, and the other one too: neither asks anything. By a
    // pointer that does not first ask the stylesheet whether it may, since a
    // kit may also keep a pointer off a disabled button and that is not what
    // is held here.
    const insistent = userEvent.setup({ pointerEventsCheck: 0 });

    await insistent.click(move("Withdrawn"));
    await insistent.dblClick(move("Accepted"));
    expect(service.sent("PATCH")).toHaveLength(1);

    door.open();
    await waitFor(() => expect(offered()).toEqual(["Draft"]));
    expect(service.sent("PATCH")).toHaveLength(1);
    expect((move("Draft") as HTMLButtonElement).disabled).toBe(false);
  });

  // The page's own state, with no button over it. A kit's disabled button
  // sends no press on, so the test above would pass with nothing behind the
  // button refusing one. This asks what is behind it.
  it("asks nothing of a second press while a move is under way, whatever the button does", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const { client, api } = service;
    const { result } = renderHook(() => way.usePage({ client, id }), {
      wrapper: ({ children }: Readonly<{ children: ReactNode }>) => (
        <way.Around api={api} viewer={viewerOf(MODERATOR)}>
          {children}
        </way.Around>
      ),
    });
    const words = (): readonly string[] => result.current.moves.map(({ word }) => word);

    await waitFor(() => expect(words()).toEqual(["accepted", "withdrawn"]));

    const door = service.holdMoves();

    service.forget();
    act(() => result.current.moves[1]?.make());
    expect(result.current).toMatchObject({ busy: true, moving: "withdrawn" });
    await waitFor(() => expect(service.sent("PATCH")).toHaveLength(1));

    // Each as the page holds it now: the same move again, and the other one.
    act(() => result.current.moves[1]?.make());
    act(() => result.current.moves[0]?.make());

    door.open();
    await waitFor(() => expect(words()).toEqual(["draft"]));
    expect(result.current.busy).toBe(false);
    expect(service.sent("PATCH")).toHaveLength(1);
    expect(await client.read(id)).toMatchObject({ record: { status: "withdrawn" } });
  });

  it("says a move that was made in a status, and puts the keyboard there", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Proposed"]));
    // By keyboard: the button is a real one, reached and pressed as any other.
    move("Proposed").focus();
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(saying("status", "The proposal is now Proposed.")).not.toBeUndefined(),
    );
    expect(statusShown()).toBe("Proposed");
    expect(offered()).toEqual(["Accepted", "Withdrawn"]);
    expect(saying("alert", "")).toBeUndefined();
    // The button pressed has gone with the word it moved the proposal from.
    // Focus is on what says so, and not on the document.
    await waitFor(() =>
      expect(document.activeElement).toBe(saying("status", "The proposal is now Proposed.")),
    );
    expect(document.activeElement?.getAttribute("tabindex")).toBe("-1");
  });

  it("says so where the service answers that it is no move, and reads the proposal again", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    // Read with no version, so the move names none and is held to the word
    // alone: with one, a proposal changed since is refused for its version.
    service.dropVersions();
    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    // Withdrawn meanwhile, by somebody else. Accepted does not follow that.
    await service.client.revise(id, { status: "withdrawn" });
    await user.click(move("Accepted"));

    await waitFor(() => expect(saying("alert", NOT_A_MOVE)).not.toBeUndefined());
    // As it is now, with the moves it has now.
    await waitFor(() => expect(statusShown()).toBe("Withdrawn"));
    await waitFor(() => expect(offered()).toEqual(["Draft"]));
    expect(saying("alert", NOT_A_MOVE)).not.toBeUndefined();
    expect(saying("status", "The proposal is now")).toBeUndefined();
    await waitFor(() => expect(document.activeElement).toBe(saying("alert", NOT_A_MOVE)));
    expect(await service.client.read(id)).toMatchObject({ record: { status: "withdrawn" } });
  });

  it("says a proposal was changed since where its version is stale, and reads it again", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    expect(screen.getByText("A longer lunch")).toBeDefined();

    // Its title, by somebody else: the word is the same, and the version is not.
    await service.client.revise(id, { title: "A shorter lunch" });
    await user.click(move("Accepted"));

    await waitFor(() => expect(saying("alert", BEHIND)).not.toBeUndefined());
    expect(await screen.findByText("A shorter lunch")).toBeDefined();
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    expect(statusShown()).toBe("Proposed");
    expect(await service.client.read(id)).toMatchObject({ record: { status: "proposed" } });
    // Not lost to the document: on a button that is still there, or on the sentence.
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));

    // And from what it now shows, the move is made.
    await user.click(move("Accepted"));
    await waitFor(() => expect(statusShown()).toBe("Accepted"));
    expect(saying("alert", BEHIND)).toBeUndefined();
  });

  it("says they may not where the service refuses whoever asks, and keeps the proposal", async () => {
    // Drawn with nothing said of who may, so the button is there to press.
    const service = serving(way, MEMBER);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MEMBER, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    service.forget();
    await user.click(move("Accepted"));

    await waitFor(() => expect(saying("alert", FORBIDDEN)).not.toBeUndefined());
    expect(statusShown()).toBe("Proposed");
    expect(offered()).toEqual(["Accepted", "Withdrawn"]);
    expect((move("Withdrawn") as HTMLButtonElement).disabled).toBe(false);
    // Nothing was read again for it: the proposal is as it was.
    expect(service.sent("GET")).toEqual([]);
    expect(document.activeElement).not.toBe(document.body);
    expect(await service.client.read(id)).toMatchObject({ record: { status: "proposed" } });

    // What they may do is still theirs to do, and the refusal is not said again.
    await user.click(move("Withdrawn"));
    await waitFor(() => expect(statusShown()).toBe("Withdrawn"));
    expect(saying("alert", FORBIDDEN)).toBeUndefined();
  });

  it("puts the keyboard on the refusal where the browser took it off the button that was pressed", async () => {
    const service = serving(way, MEMBER);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MEMBER, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    const door = service.holdMoves();

    await user.click(move("Accepted"));
    await waitFor(() => expect((move("Accepted") as HTMLButtonElement).disabled).toBe(true));
    // What some browsers do to a button the moment it is disabled, and jsdom
    // does not: focus is on nothing while the move is on its way.
    loseFocus();
    expect(document.activeElement).toBe(document.body);

    door.open();
    await waitFor(() => expect(saying("alert", FORBIDDEN)).not.toBeUndefined());
    await waitFor(() => expect(document.activeElement).toBe(saying("alert", FORBIDDEN)));
  });

  it("reads the proposal again where the answer to a move was lost, and says so once", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    // The service makes the move, and the page never hears.
    service.loseAnswers();
    await user.click(move("Accepted"));

    await waitFor(() => expect(alerts(UNREACHABLE)).toHaveLength(1));
    // Read again, it is shown as the service holds it: moved, with no move left.
    await waitFor(() => expect(statusShown()).toBe("Accepted"));
    expect(screen.queryByRole("group", { name: GROUP })).toBeNull();
    expect(alerts(UNREACHABLE)).toHaveLength(1);
    // Nothing says it was moved: this page was never told so.
    expect(saying("status", "The proposal is now")).toBeUndefined();
  });

  it("says one thing where nothing can be reached, and nothing of the move once the proposal is back", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    service.wire(false);
    await user.click(move("Accepted"));

    // The move was not made, and the proposal could not be read again. Said
    // once, by what there is something to do about.
    const again = await screen.findByRole("button", { name: "Load again" });

    await waitFor(() => expect(statusShown()).toBeNull());
    await waitFor(() => expect(alerts(UNREACHABLE)).toHaveLength(1));
    expect(screen.queryByRole("group", { name: GROUP })).toBeNull();

    service.wire(true);
    await user.click(again);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    expect(statusShown()).toBe("Proposed");
    // The sentence of the move does not come back with the proposal.
    expect(alerts(UNREACHABLE)).toEqual([]);
  });

  it("says once that the proposal is not there where it was removed before the move", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    draw(service, MODERATOR, id);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    // Removed meanwhile, by somebody else.
    expect(await service.client.remove(id)).toMatchObject({ kind: "removed" });
    await user.click(move("Accepted"));

    await waitFor(() => expect(alerts(GONE)).toHaveLength(1));
    // No proposal is drawn as though it were there, and no move is offered.
    await waitFor(() => expect(statusShown()).toBeNull());
    expect(screen.queryByRole("group", { name: GROUP })).toBeNull();
    expect(screen.queryAllByRole("alert")).toHaveLength(1);
  });

  it("leaves out the button of a move the page was told they may not make", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");

    const drawn = draw(service, MODERATOR, id, { move: (to) => to !== "accepted" });

    await waitFor(() => expect(offered()).toEqual(["Withdrawn"]));

    // Told nothing of a word, it is offered.
    drawn.rerender(<Record api={service.api} viewer={viewerOf(MODERATOR)} id={id} may={{}} />);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    // And whoever may not change a proposal at all is offered no move of one.
    drawn.rerender(
      <Record api={service.api} viewer={viewerOf(MODERATOR)} id={id} may={{ edit: false }} />,
    );
    await waitFor(() => expect(screen.queryByRole("group", { name: GROUP })).toBeNull());
    expect(statusShown()).toBe("Proposed");
  });

  it("is told by the app who may make which: a move that asks a role is offered to whoever holds it", async () => {
    const Page = way.pages.find(({ path }) => path === "/proposals")?.record?.Page;

    if (Page === undefined) throw new Error("There is no page for one proposal.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");

    render(<Page api={service.api} viewer={viewerOf(MEMBER)} id={id} />);
    await waitFor(() => expect(offered()).toEqual(["Withdrawn"]));
    cleanup();

    render(<Page api={service.api} viewer={viewerOf(MODERATOR)} id={id} />);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
  });

  it("draws no group at a word nothing follows", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "accepted");

    draw(service, MODERATOR, id);

    await waitFor(() => expect(statusShown()).toBe("Accepted"));
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.queryByText(GROUP)).toBeNull();
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("drops the answer to a move made on a proposal the page has since left", async () => {
    const service = serving(way, MODERATOR);
    const first = await proposalAt(service, "draft", "A longer lunch");
    const second = await proposalAt(service, "draft", "A shorter week");
    const user = userEvent.setup();
    const drawn = draw(service, MODERATOR, first);

    await waitFor(() => expect(offered()).toEqual(["Proposed"]));

    const door = service.holdMoves();

    await user.click(move("Proposed"));
    drawn.rerender(<Record api={service.api} viewer={viewerOf(MODERATOR)} id={second} />);
    expect(await screen.findByText("A shorter week")).toBeDefined();
    door.open();
    // The move was made, and its answer given every chance to be drawn.
    await waitFor(async () =>
      expect(await service.client.read(first)).toMatchObject({ record: { status: "proposed" } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));

    // Nothing of it is said or drawn on the other proposal, which is not busy.
    expect(saying("status", "The proposal is now")).toBeUndefined();
    expect(screen.getByText("A shorter week")).toBeDefined();
    expect(statusShown()).toBe("Draft");
    expect(offered()).toEqual(["Proposed"]);
    expect((move("Proposed") as HTMLButtonElement).disabled).toBe(false);
  });

  it("has a form that offers no status: a new proposal is sent as a draft, and an edit sends back the word it holds", async () => {
    const Page = way.pages.find(({ path }) => path === "/proposals")?.Page;

    if (Page === undefined) throw new Error("There is no page of proposals.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    render(<Page api={service.api} viewer={viewerOf(MODERATOR)} />);
    await screen.findByRole("cell", { name: "A longer lunch" });
    service.forget();

    await user.click(screen.getByRole("button", { name: "New proposal" }));

    const adding = await screen.findByRole("dialog", { name: "New proposal" });

    // No control of any kind is named for the status.
    expect(within(adding).queryByLabelText(/Status/)).toBeNull();
    expect(within(adding).queryByRole("combobox")).toBeNull();
    await user.type(within(adding).getByRole("textbox", { name: /Title/ }), "A shorter week");
    await user.click(within(adding).getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(service.sent("POST").map(({ body }) => body)).toEqual([
      { title: "A shorter week", status: "draft" },
    ]);

    await user.click(screen.getByRole("button", { name: `Edit ${id}` }));

    const editing = await screen.findByRole("dialog", { name: "Edit proposal" });

    expect(within(editing).queryByLabelText(/Status/)).toBeNull();
    expect(within(editing).queryByRole("combobox")).toBeNull();

    const title = within(editing).getByRole("textbox", { name: /Title/ });

    await user.clear(title);
    await user.type(title, "A much longer lunch");
    await user.click(within(editing).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The word the proposal holds, and not the one a new proposal starts as:
    // a save is no move.
    expect(service.sent("PUT").map(({ body }) => body)).toEqual([
      { title: "A much longer lunch", status: "proposed" },
    ]);
    expect(await service.client.read(id)).toMatchObject({
      record: { title: "A much longer lunch", status: "proposed" },
    });
  });

  // The form is given the status from the record it was filled from. Until
  // the proposal's own answer has arrived that is the list's row, and a row
  // can be behind: its word sent back would be a move nobody asked for.
  it("asks for the proposal before a save made with no version, and does not send a row that is behind", async () => {
    const Page = way.pages.find(({ path }) => path === "/proposals")?.Page;

    if (Page === undefined) throw new Error("There is no page of proposals.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    render(<Page api={service.api} viewer={viewerOf(MODERATOR)} />);
    await screen.findByRole("cell", { name: "A longer lunch" });

    // Withdrawn meanwhile, by somebody else: the row still says Proposed. And
    // the read the form makes as it opens is lost, so it learns no version.
    await service.client.revise(id, { status: "withdrawn" });
    service.failReads(1);
    await user.click(screen.getByRole("button", { name: `Edit ${id}` }));

    const editing = await screen.findByRole("dialog", { name: "Edit proposal" });
    const title = within(editing).getByRole("textbox", { name: /Title/ });

    await user.clear(title);
    await user.type(title, "A much longer lunch");
    service.forget();
    await user.click(within(editing).getByRole("button", { name: "Save" }));

    // Sent as the row had it, with no version, this would have been a listed
    // move back to a draft, made by an edit of a title.
    expect(await within(editing).findByText(CHANGED_UNDER_THE_FORM)).toBeDefined();
    expect(service.sent("PUT")).toEqual([]);
    expect(await service.client.read(id)).toMatchObject({
      record: { title: "A longer lunch", status: "withdrawn" },
    });
  });

  it("sends a save made with no version under the version the proposal has now, where the row was not behind", async () => {
    const Page = way.pages.find(({ path }) => path === "/proposals")?.Page;

    if (Page === undefined) throw new Error("There is no page of proposals.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    render(<Page api={service.api} viewer={viewerOf(MODERATOR)} />);
    await screen.findByRole("cell", { name: "A longer lunch" });
    service.failReads(1);
    await user.click(screen.getByRole("button", { name: `Edit ${id}` }));

    const editing = await screen.findByRole("dialog", { name: "Edit proposal" });
    const title = within(editing).getByRole("textbox", { name: /Title/ });

    await user.clear(title);
    await user.type(title, "A much longer lunch");
    service.forget();
    await user.click(within(editing).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(service.sent("PUT")).toEqual([
      {
        method: "PUT",
        path: `/proposals/${id}`,
        body: { title: "A much longer lunch", status: "proposed" },
        ifMatch: service.lastVersion(),
      },
    ]);
    expect(service.lastVersion()).toEqual(expect.any(String));
    expect(await service.client.read(id)).toMatchObject({
      record: { title: "A much longer lunch", status: "proposed" },
    });
  });

  it("is told the words that may follow by the client, which the page reads its sentence off", async () => {
    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");

    expect(await service.client.revise(id, { status: "accepted" })).toEqual({
      kind: "not_a_move",
      field: "status",
      from: "draft",
      moves: ["proposed"],
    });
  });
});

describe("the moves of a record's state, through the app's cache", () => {
  const way = WAYS[1];

  it("tells the cache: the list beside the proposal shows the word it was moved to", async () => {
    if (way === undefined) throw new Error("There is no cached way.");

    const List = way.pages.find(({ path }) => path === "/proposals")?.Page;

    if (List === undefined) throw new Error("There is no page of proposals.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");
    const user = userEvent.setup();
    const viewer = viewerOf(MODERATOR);

    render(
      <>
        <List api={service.api} viewer={viewer} />
        <way.Record api={service.api} viewer={viewer} id={id} />
      </>,
    );
    await screen.findByRole("cell", { name: "Draft" });
    await waitFor(() => expect(offered()).toEqual(["Proposed"]));
    service.forget();
    await user.click(move("Proposed"));

    // The list was asked for again, by nothing but the move.
    expect(await screen.findByRole("cell", { name: "Proposed" })).toBeDefined();
    expect(screen.queryByRole("cell", { name: "Draft" })).toBeNull();
    // And the proposal itself, which the page goes on drawing as the move
    // answered it until the cache has it.
    await waitFor(() =>
      expect(service.sent("GET").map(({ path }) => path)).toContain(`/proposals/${id}`),
    );
    expect(statusShown()).toBe("Proposed");
    expect(offered()).toEqual(["Accepted", "Withdrawn"]);
  });

  it("makes no move from what the cache held, until the routes have answered the page", async () => {
    if (way === undefined) throw new Error("There is no cached way.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "draft");
    // One kit takes the pointer off a button that is disabled, and this presses it anyway.
    const user = userEvent.setup({ pointerEventsCheck: 0 });
    const viewer = viewerOf(MODERATOR);
    const pressable = (to: string): boolean => !(move(to) as HTMLButtonElement).disabled;
    /** The app, on the proposal's page or on another of its pages. */
    const app = (on: "proposal" | "another") => (
      <way.Around api={service.api} viewer={viewer}>
        {on === "proposal" ? (
          <way.Record api={service.api} viewer={viewer} id={id} />
        ) : (
          <p>Another page</p>
        )}
      </way.Around>
    );
    const { rerender } = render(app("proposal"));

    await waitFor(() => expect(offered()).toEqual(["Proposed"]));
    expect(pressable("Proposed")).toBe(true);
    rerender(app("another"));
    // Moved on by somebody else, which this cache is not told.
    await service.client.revise(id, { status: "proposed" });

    const door = service.holdReads();

    service.forget();
    rerender(app("proposal"));
    // Drawn at once from what is held, which is behind by a version.
    expect(statusShown()).toBe("Draft");
    expect(offered()).toEqual(["Proposed"]);
    expect(pressable("Proposed")).toBe(false);
    await user.click(move("Proposed"));
    expect(service.sent("PATCH")).toEqual([]);

    door.open();
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));
    await waitFor(() => expect(pressable("Withdrawn")).toBe(true));
    await user.click(move("Withdrawn"));
    await waitFor(() => expect(statusShown()).toBe("Withdrawn"));
    expect(service.sent("PATCH")).toHaveLength(1);
  });

  // The cache settles a write once it has asked again, and not once it has
  // been answered: a refusal is drawn over the proposal as it was, with the
  // button that was pressed still there, and the word changes after.
  it("puts the keyboard on the refusal when the pressed button goes after it was said", async () => {
    if (way === undefined) throw new Error("There is no cached way.");

    const service = serving(way, MODERATOR);
    const id = await proposalAt(service, "proposed");
    const user = userEvent.setup();

    service.dropVersions();
    render(<way.Record api={service.api} viewer={viewerOf(MODERATOR)} id={id} />);
    await waitFor(() => expect(offered()).toEqual(["Accepted", "Withdrawn"]));

    // Withdrawn meanwhile, by somebody else, and the read after the refusal
    // is held at the door.
    await service.client.revise(id, { status: "withdrawn" });

    const door = service.holdReads();

    move("Accepted").focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(saying("alert", NOT_A_MOVE)).not.toBeUndefined());
    // Said over the proposal as it was: the button is still there, and has
    // the keyboard.
    expect(statusShown()).toBe("Proposed");
    expect(document.activeElement).toBe(move("Accepted"));

    door.open();
    await waitFor(() => expect(offered()).toEqual(["Draft"]));
    // The button has gone with the word. Focus is on what was said, not on
    // the document.
    await waitFor(() => expect(document.activeElement).toBe(saying("alert", NOT_A_MOVE)));
  });
});
