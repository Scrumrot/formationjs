// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import type { Identify } from "../src/app";
import { createApp, memoryRepositories } from "../src/app";
import { listen } from "../src/listen";
import { createMessageClient } from "../src/resources/messages/client";
import { createPickupClient } from "../src/resources/pickups/client";
import { createQuestionClient } from "../src/resources/questions/client";
import type { QuestionBody } from "../src/resources/questions/client";
import { createSpendDecisionClient } from "../src/resources/spend-decisions/client";
import { createThreadClient } from "../src/resources/threads/client";
import { LOCAL } from "../src/settings";
import { Frame } from "../src/web/App";
import { SLOWLY } from "../src/web/inbox/follow";
import { kinds } from "../src/web/inbox/kinds";

// The screen a person answers an agent in, drawn as the app draws it, asking
// the project's own service in memory. Nothing of the service is stood in for
// but how it finds out who is calling: here it takes a caller's word for it.

/** Who there is, and the roles each holds. `ben` is signed in and holds none. */
const PEOPLE: Readonly<Record<string, readonly string[]>> = {
  buyer: ["agent"],
  ada: ["person"],
  ben: [],
};

const identify: Identify = (header) => {
  const subject = header("authorization")?.replace(/^Bearer /, "") ?? "";
  const roles = PEOPLE[subject];

  return Promise.resolve(
    roles === undefined ? { kind: "anonymous" } : { kind: "identified", subject, roles },
  );
};

/** What somebody's own requests are sent with. */
const as =
  (subject: string): typeof fetch =>
  (input, init) => {
    const headers = new Headers(init?.headers);

    headers.set("authorization", `Bearer ${subject}`);

    return fetch(input, { ...init, headers });
  };

const served = async (): Promise<string> => {
  const listening = await listen(
    createApp(memoryRepositories(), undefined, identify, () => {}),
    LOCAL,
  );

  onTestFinished(() => listening.close());

  return `http://127.0.0.1:${listening.port}`;
};

/** A reply that has to be a new record, as that record. */
const made = <T extends object>(reply: Readonly<{ kind: string }> | Readonly<{ record: T }>): T => {
  if (!("record" in reply)) throw new Error(`Nothing was made: ${JSON.stringify(reply)}`);

  return reply.record;
};

/** A thread buyer opened with ada and ben in it, and buyer's questions, asked in turn. */
const staged = async (...questions: readonly Omit<QuestionBody, "threadId">[]) => {
  const url = await served();
  const buyer = { fetch: as("buyer") };
  const thread = made(
    await createThreadClient({ url: `${url}/threads`, ...buyer }).create({
      subject: "Wick for January",
      members: ["ada", "ben"],
    }),
  );
  const asking = createQuestionClient({ url: `${url}/questions`, ...buyer });
  const asked = await questions.reduce<Promise<readonly Readonly<{ id: string }>[]>>(
    async (before, question) => [
      ...(await before),
      made(await asking.create({ ...question, threadId: thread.id })),
    ],
    Promise.resolve([]),
  );

  return { url, thread, asked };
};

const drawn = (url: string, path: string, subject: string): void => {
  window.history.pushState(null, "", path);
  render(
    <Frame
      session={{
        kind: "ready",
        viewer: { kind: "signed-in", subject, roles: PEOPLE[subject] ?? [] },
        fetch: as(subject),
      }}
      url={url}
    />,
  );
};

const WICK: Omit<QuestionBody, "threadId"> = {
  asks: "spend-decisions",
  title: "May I order wick for January?",
  facts: [{ name: "Price", value: "214 pounds" }],
};

/** Long enough for a stream to tell what is new: the service looks for it every two seconds. */
const ROUND = { timeout: 8000 };

/** Whether the tab can be seen, as the browser tells it. */
const show = (shown: boolean): void => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: shown ? "visible" : "hidden",
  });
  fireEvent(document, new Event("visibilitychange"));
};

/** A session of ada's whose every request is counted. */
const counted = () => {
  const send = vi.fn<typeof fetch>(as("ada"));

  return {
    send,
    session: {
      kind: "ready",
      viewer: { kind: "signed-in", subject: "ada", roles: ["person"] },
      fetch: send as typeof fetch,
    } as const,
  };
};

/** Picks from one of the forms' selects, as a pointer does. */
const pick = async (label: RegExp, option: string): Promise<void> => {
  fireEvent.mouseDown(screen.getByRole("combobox", { name: label }));
  fireEvent.click(await screen.findByRole("option", { name: option }));
};

afterEach(() => {
  cleanup();
  show(true);
  vi.useRealTimers();
  window.history.pushState(null, "", "/");
});

describe("a question in a thread", () => {
  it("is answered through its kind's own form, and shows the answer and then the pick-up", async () => {
    const { url, thread, asked } = await staged(WICK);

    drawn(url, `/threads/${thread.id}`, "ada");

    // What is asked, what the agent knows, and that it is waiting.
    expect(await screen.findByRole("heading", { level: 2, name: WICK.title })).toBeDefined();
    expect(screen.getByText("214 pounds")).toBeDefined();
    expect(screen.getByText(/^buyer has been waiting for /)).toBeDefined();

    // Sent with nothing chosen, the form marks the field and nothing is stored.
    fireEvent.click(screen.getByRole("button", { name: "Send to buyer" }));
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: /Your answer/ }).getAttribute("aria-invalid"),
      ).toBe("true"),
    );

    await pick(/Your answer/, "Yes, go ahead");
    fireEvent.change(screen.getByLabelText(/Up to this amount/), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to buyer" }));

    // The form has gone and the answer is where it was.
    const stands = await screen.findByText("Waiting for buyer to read this.");
    const card = within(screen.getByRole("article"));

    expect(screen.queryByRole("button", { name: "Send to buyer" })).toBeNull();
    expect(card.getByText("You answered")).toBeDefined();
    expect(card.getByText("Yes, go ahead")).toBeDefined();
    expect(card.getByText("180")).toBeDefined();
    // And whoever was in the form is put on the line that says what is next.
    expect(document.activeElement).toBe(stands);

    // As the agent reads it: typed, and about this question.
    const reply = await createSpendDecisionClient({
      url: `${url}/spend-decisions`,
      fetch: as("buyer"),
    }).list({ filter: { questionId: asked[0]?.id ?? "" } });
    const decision = reply.kind === "ok" ? reply.page.items[0] : undefined;

    expect(decision).toMatchObject({ decision: "yes", limit: 180, author: "ada" });

    made(
      await createPickupClient({ url: `${url}/pickups`, fetch: as("buyer") }).create({
        threadId: thread.id,
        questionId: asked[0]?.id ?? "",
        answerId: decision?.id ?? "",
      }),
    );

    // Pick-ups are not followed. What an agent says once it has gone on is, and
    // the rest is read again when something is said.
    made(
      await createMessageClient({ url: `${url}/messages`, fetch: as("buyer") }).create({
        threadId: thread.id,
        text: "Ordered.",
      }),
    );

    expect(
      await screen.findByText(/^buyer read this after .* and went on\.$/, {}, ROUND),
    ).toBeDefined();
    expect(screen.getByText("Ordered.")).toBeDefined();
  });

  it("says a person can answer it to somebody who may not, and keeps what they chose", async () => {
    const { url, thread } = await staged(WICK);

    drawn(url, `/threads/${thread.id}`, "ben");
    await screen.findByRole("button", { name: "Send to buyer" });
    await pick(/Your answer/, "No");
    fireEvent.click(screen.getByRole("button", { name: "Send to buyer" }));

    expect((await screen.findByRole("alert")).textContent).toBe("A person can answer this.");
    expect(screen.getByRole("combobox", { name: /Your answer/ }).textContent).toBe("No");
  });

  it("has one form open at a time, and the next opens with nothing of the last in it", async () => {
    const { url, thread } = await staged(WICK, { ...WICK, title: "May I order jars?" });

    drawn(url, `/threads/${thread.id}`, "ada");
    await screen.findByRole("button", { name: "Send to buyer" });
    fireEvent.change(screen.getByLabelText(/Up to this amount/), { target: { value: "180" } });
    fireEvent.click(screen.getByRole("button", { name: "Answer this one" }));

    expect(screen.getAllByRole("button", { name: "Send to buyer" })).toHaveLength(1);
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>(/Up to this amount/).value).toBe(""),
    );
  });

  it("that asks for a kind there is no form for says so, and draws none", async () => {
    const { url, thread } = await staged({ asks: "collection-windows", title: "When?" });

    drawn(url, `/threads/${thread.id}`, "ada");

    expect(
      await screen.findByText(
        "buyer needs an answer this app has no form for yet: collection-windows.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Send to buyer" })).toBeNull();
  });
});

describe("the inbox", () => {
  it("lists every question nobody has answered, the longest wait first, and opens its thread", async () => {
    const { url, thread, asked } = await staged(
      WICK,
      { asks: "late-order-choices", title: "What about order 2208?" },
      { asks: "collection-windows", title: "When may the driver come?" },
    );

    made(
      await createSpendDecisionClient({ url: `${url}/spend-decisions`, fetch: as("ada") }).create({
        threadId: thread.id,
        questionId: asked[0]?.id ?? "",
        decision: "no",
      }),
    );
    drawn(url, "/", "ada");

    expect(
      await screen.findByRole("heading", { level: 1, name: "Two questions are waiting for you." }),
    ).toBeDefined();

    const list = within(screen.getByRole("list", { name: "What is waiting" }));

    expect(list.getAllByRole("link").map((link) => link.textContent)).toEqual([
      "What about order 2208?",
      "When may the driver come?",
    ]);
    expect(list.getByText("buyer asked less than a minute ago in Wick for January.")).toBeDefined();
    expect(list.getByText(/This app has no form for it yet\.$/)).toBeDefined();

    fireEvent.click(list.getByRole("link", { name: "What about order 2208?" }));

    expect(window.location.pathname).toBe(`/threads/${thread.id}`);
    expect(await screen.findByRole("link", { name: "Back to waiting" })).toBeDefined();
  });

  it("takes in the questions of a thread its viewer is added to, however old they are", async () => {
    const { url } = await staged(WICK);
    const buyer = createThreadClient({ url: `${url}/threads`, fetch: as("buyer") });
    const later = made(await buyer.create({ subject: "Order 2208", members: ["ben"] }));

    // An hour ago. A list that is followed looks back half a minute for what was
    // slow to be stored, and would tell a newer one by that.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 3_600_000 });
    made(
      await createQuestionClient({ url: `${url}/questions`, fetch: as("buyer") }).create({
        asks: "late-order-choices",
        title: "What about order 2208?",
        threadId: later.id,
      }),
    );
    vi.useRealTimers();
    drawn(url, "/", "ada");
    await screen.findByRole("heading", { level: 1, name: "One question is waiting for you." });

    const added = await buyer.update(later.id, {
      subject: later.subject,
      members: ["buyer", "ada"],
    });

    expect(added.kind).toBe("replaced");

    // So it is here with the next look at the threads, and that is a slow one.
    expect(
      await screen.findByRole(
        "link",
        { name: "What about order 2208?" },
        { timeout: SLOWLY + ROUND.timeout },
      ),
    ).toBeDefined();
  }, 30_000);

  it("takes them in on a phone as well, where it was opened on another thread", async () => {
    // There is no `matchMedia` here, so the window has no room for both.
    const { url, thread } = await staged(WICK);
    const buyer = createThreadClient({ url: `${url}/threads`, fetch: as("buyer") });
    const later = made(await buyer.create({ subject: "Order 2208", members: ["ben"] }));

    // An hour ago, for the reason above.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() - 3_600_000 });
    made(
      await createQuestionClient({ url: `${url}/questions`, fetch: as("buyer") }).create({
        asks: "late-order-choices",
        title: "What about order 2208?",
        threadId: later.id,
      }),
    );
    vi.useRealTimers();
    drawn(url, `/threads/${thread.id}`, "ada");
    // The questions are followed by now, and the inbox has not looked once.
    await screen.findByRole("heading", { level: 2, name: WICK.title });

    const added = await buyer.update(later.id, {
      subject: later.subject,
      members: ["buyer", "ada"],
    });

    expect(added.kind).toBe("replaced");
    fireEvent.click(screen.getByRole("link", { name: "Back to waiting" }));

    expect(
      await screen.findByRole("link", { name: "What about order 2208?" }, ROUND),
    ).toBeDefined();
  }, 20_000);

  it("says that the service has no room to follow it, and when it is tried again", async () => {
    const { url } = await staged(WICK);
    const full: typeof fetch = (input, init) =>
      new Headers(init?.headers).get("accept") === "text/event-stream"
        ? Promise.resolve(
            new Response(JSON.stringify({ error: "too_many" }), {
              status: 429,
              headers: { "content-type": "application/json", "retry-after": "5" },
            }),
          )
        : as("ada")(input, init);

    render(
      <Frame
        session={{
          kind: "ready",
          viewer: { kind: "signed-in", subject: "ada", roles: ["person"] },
          fetch: full,
        }}
        url={url}
      />,
    );

    expect((await screen.findByRole("alert")).textContent).toContain(
      "The service has no room to keep this up to date. Trying again in 5 seconds.",
    );
  });
});

describe("the kinds of answer", () => {
  it("are found from the generated files, with no list of them kept here", () => {
    // At least these, so that a kind that is added turns nothing here red.
    expect([...kinds.keys()]).toEqual(
      expect.arrayContaining(["invoice-readings", "late-order-choices", "spend-decisions"]),
    );
    expect(kinds.has("pickups")).toBe(false);
  });

  it.each([...kinds.keys()])(
    "%s has its form drawn for a question that asks for it",
    async (asks) => {
      const { url, thread } = await staged({ asks, title: "A question" });

      drawn(url, `/threads/${thread.id}`, "ada");

      expect(await screen.findByRole("button", { name: "Send to buyer" })).toBeDefined();
      // Which question and which thread are given to it, and not asked.
      expect(screen.queryByLabelText(/^(Question|Thread)/)).toBeNull();
    },
  );
});

describe("a thread", () => {
  it("takes a message through the generated form, and shows it as yours", async () => {
    const { url, thread } = await staged();

    drawn(url, `/threads/${thread.id}`, "ada");
    fireEvent.change(await screen.findByLabelText(/Message/), {
      target: { value: "Good morning." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    const said = within(await screen.findByRole("list", { name: "What was said and asked" }));

    expect(said.getByText("Good morning.")).toBeDefined();
    expect(said.getByText("You")).toBeDefined();
    // Emptied, for the next one.
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLTextAreaElement>(/Message/).value).toBe(""),
    );
  });

  it("shows what others write as it comes, and leaves a form somebody is in alone", async () => {
    const { url, thread } = await staged(WICK);

    drawn(url, `/threads/${thread.id}`, "ada");
    fireEvent.change(await screen.findByLabelText(/Up to this amount/), {
      target: { value: "180" },
    });
    made(
      await createMessageClient({ url: `${url}/messages`, fetch: as("buyer") }).create({
        threadId: thread.id,
        text: "The price went up.",
      }),
    );

    const said = within(await screen.findByRole("list", { name: "What was said and asked" }));

    expect(await said.findByText("The price went up.", {}, ROUND)).toBeDefined();
    // Read out as well, which it is not for what was there from the start.
    expect(screen.getByText("buyer: The price went up.")).toBeDefined();
    expect(screen.getByLabelText<HTMLInputElement>(/Up to this amount/).value).toBe("180");
  });

  it("goes from the screen when its viewer is taken out of it", async () => {
    const { url, thread } = await staged(WICK);

    drawn(url, `/threads/${thread.id}`, "ada");
    await screen.findByRole("heading", { level: 2, name: WICK.title });

    const kept = await createThreadClient({ url: `${url}/threads`, fetch: as("buyer") }).update(
      thread.id,
      { subject: thread.subject, members: ["buyer", "ben"] },
    );

    expect(kept.kind).toBe("replaced");
    // Which no stream tells. Shown again, the tab looks at once.
    show(false);
    show(true);

    expect(
      await screen.findByText("This thread is not here, or it is not yours.", {}, ROUND),
    ).toBeDefined();
    expect(screen.queryByText(WICK.title)).toBeNull();
  });

  it("holds two connections open, none while the tab is hidden, and two again when it is shown", async () => {
    const { url, thread } = await staged(WICK);
    const { send, session } = counted();
    /** The requests that stay open, and have not been let go of. */
    const open = (): readonly string[] =>
      send.mock.calls.flatMap(([input, init]) =>
        new Headers(init?.headers).get("accept") === "text/event-stream" &&
        init?.signal?.aborted === false
          ? [new URL(String(input)).pathname]
          : [],
      );

    window.history.pushState(null, "", `/threads/${thread.id}`);
    render(<Frame session={session} url={url} />);
    await screen.findByRole("heading", { level: 2, name: WICK.title });
    expect([...open()].sort()).toEqual(["/messages", "/questions"]);

    show(false);
    expect(open()).toEqual([]);

    const before = send.mock.calls.length;

    // Longer than a connection that broke is waited for.
    await new Promise((passed) => setTimeout(passed, 2500));
    expect(send.mock.calls.length).toBe(before);

    show(true);
    await waitFor(() => expect([...open()].sort()).toEqual(["/messages", "/questions"]));

    // And none once the screen is left.
    cleanup();
    expect(open()).toEqual([]);
  });

  it("that is not there is answered as one that is not yours is", async () => {
    const { url } = await staged();

    drawn(url, "/threads/7f0f5c1e-1111-4111-8111-111111111111", "ada");

    expect(await screen.findByText("This thread is not here, or it is not yours.")).toBeDefined();
  });

  it("stays on the screen when a later read of it fails, and says that it is not new", async () => {
    const { url, thread } = await staged(WICK);
    const down = vi.fn<() => boolean>(() => false);
    const session = {
      kind: "ready",
      viewer: { kind: "signed-in", subject: "ada", roles: ["person"] },
      fetch: ((input, init) =>
        down()
          ? Promise.reject(new TypeError("no network"))
          : as("ada")(input, init)) satisfies typeof fetch,
    } as const;

    window.history.pushState(null, "", `/threads/${thread.id}`);
    render(<Frame session={session} url={url} />);
    await screen.findByRole("heading", { level: 2, name: WICK.title });
    down.mockReturnValue(true);
    show(false);
    show(true);

    expect((await screen.findByRole("alert", {}, ROUND)).textContent).toBe(
      "Cannot reach the service. Trying again in 6 seconds. This is the thread as it was last read. What you typed is kept.",
    );
    expect(screen.getByRole("heading", { level: 2, name: WICK.title })).toBeDefined();
  });
});
