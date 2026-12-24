import type { AnswerClient, AnswerWire } from "@generated/given/resources/answers";
import {
  createAnswerClient,
  createAnswerRoutes,
  createMemoryAnswerRepository,
} from "@generated/given/resources/answers";
import { AnswerDetails } from "@generated/given/resources/answers/AnswerDetails";
import type { AnswerData, AnswerGiven } from "@generated/given/resources/answers/AnswerForm";
import type { AnswerFormProps } from "@generated/given/resources/answers/AnswerForm";
import { AnswerForm, useAnswerForm } from "@generated/given/resources/answers/AnswerForm";
import { AnswerListPage } from "@generated/given/resources/answers/AnswerListPage";
import { answerOutcome } from "@generated/given/resources/answers/outcome";
import { act, cleanup, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Hono } from "hono";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A form that is given some of its fields: an answer, whose thread and
 * question the screen knows and nobody types (`layout.given`), and whose
 * details were chosen (`layout.details`). Drawn, filled in and submitted
 * against the real state library, and its page against the real routes.
 *
 * Like the suites beside it this runs once for every target stack, and names
 * no state library and no UI kit.
 */

// The form's state is a module singleton. See `resource-form.test.tsx`.
afterEach(() => {
  cleanup();

  const { result } = renderHook(() => useAnswerForm());

  act(() => result.current.reset());
  cleanup();
});

const THREAD = "11111111-1111-4111-8111-111111111111";
const OTHER_THREAD = "22222222-2222-4222-8222-222222222222";

const GIVEN: AnswerGiven = { threadId: THREAD, questionId: 7 };

type Submitted = (data: AnswerData) => undefined;

const submit = (user: ReturnType<typeof userEvent.setup>, at = 0): Promise<void> =>
  user.click(screen.getAllByRole("button", { name: "Submit" })[at] ?? document.body);

const type = (user: ReturnType<typeof userEvent.setup>, body: string): Promise<void> =>
  user.type(screen.getByLabelText(/Body/), body);

describe("a form that is given some of its fields", () => {
  it("draws no control for them, and sends them with what is typed", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();

    render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);

    ["Thread", "Question", "Channel", "Asked At"].forEach((label) =>
      expect(screen.queryByLabelText(new RegExp(label))).toBeNull(),
    );

    await type(user, "Yes, on Friday");
    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ ...GIVEN, body: "Yes, on Friday" });
  });

  it("sends the values it is given now, and not the ones it was first given", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();
    const { rerender } = render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);

    await type(user, "Yes");
    rerender(
      <AnswerForm
        onSubmit={onSubmit}
        given={{ threadId: OTHER_THREAD, questionId: 8, source: { channel: "mail" } }}
      />,
    );
    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({
      threadId: OTHER_THREAD,
      questionId: 8,
      source: { channel: "mail" },
      body: "Yes",
    });
  });

  it("does not count them as an edit, and has them still after a reset", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();

    render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);

    const { result } = renderHook(() => useAnswerForm());

    expect(result.current.edited).toBe(false);
    act(() => result.current.reset());
    await type(user, "After");
    expect(result.current.edited).toBe(true);
    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ ...GIVEN, body: "After" });
  });

  it("shows what the schema says of one as the form's own error, by its label, once submitted", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();
    const { rerender } = render(
      <AnswerForm onSubmit={onSubmit} given={{ ...GIVEN, questionId: 0 }} />,
    );

    // Typed and left: a field's own moment to be judged, and not this one's.
    await type(user, "Yes");
    await user.tab();
    expect(screen.queryByRole("alert")).toBeNull();

    await submit(user);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/^Question: ./));
    expect(onSubmit).not.toHaveBeenCalled();

    // Nobody can edit it away, so another value from the screen has to be enough.
    rerender(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    await submit(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
  });

  it("says where in a given group an error is", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();

    render(
      <AnswerForm
        onSubmit={onSubmit}
        given={{ ...GIVEN, source: { channel: "", askedAt: "2026-03-04T05:06:00.000Z" } }}
      />,
    );
    await type(user, "Yes");
    await submit(user);

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/^Source \(channel\): ./),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  // "ref" is where react-hook-form keeps a control's element, and a name like
  // any other to a schema. Passed over, the submit did nothing and said nothing.
  it("says so of a property called ref as of any other", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();

    render(
      <AnswerForm onSubmit={onSubmit} given={{ ...GIVEN, source: { channel: "mail", ref: "" } }} />,
    );
    await type(user, "Yes");
    await submit(user);

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/^Source \(ref\): ./),
    );
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends a group that holds only false, and a list that holds nothing, as they are given", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();
    const given: AnswerGiven = { ...GIVEN, settings: { shared: false }, internal: false, tags: [] };

    render(<AnswerForm onSubmit={onSubmit} given={given} />);
    await type(user, "Yes");
    await submit(user);

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ ...given, body: "Yes" });
  });

  it("shows what a server says of one the same way", async () => {
    const user = userEvent.setup();

    render(
      <AnswerForm
        onSubmit={() => [{ path: "threadId", message: "There is no such thread" }]}
        given={GIVEN}
      />,
    );
    await type(user, "Yes");
    await submit(user);

    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe("Thread: There is no such thread"),
    );
  });

  it("sends each form's own where two are on one screen", async () => {
    const user = userEvent.setup();
    const first = vi.fn<Submitted>();
    const second = vi.fn<Submitted>();

    render(
      <>
        <AnswerForm onSubmit={first} given={GIVEN} />
        <AnswerForm onSubmit={second} given={{ threadId: OTHER_THREAD, questionId: 8 }} />
      </>,
    );
    await user.type(screen.getAllByLabelText(/Body/)[0] ?? document.body, "To the first");
    // The second was drawn last. What the first sends is still its own.
    await submit(user, 0);

    await waitFor(() => expect(first).toHaveBeenCalledTimes(1));
    expect(first.mock.calls[0]?.[0]).toEqual({ ...GIVEN, body: "To the first" });
    expect(second).not.toHaveBeenCalled();
  });
});

const OTHER: AnswerGiven = { threadId: OTHER_THREAD, questionId: 8 };

const typed = (): string => screen.getByLabelText<HTMLTextAreaElement>(/Body/).value;

// One rule under every state library: what somebody typed stays until the
// caller has said it may go.
describe("a form that is given something new", () => {
  const nothing = (): undefined => undefined;

  it("keeps what is typed, over a change and over being drawn again", async () => {
    const user = userEvent.setup();
    const { rerender, unmount } = render(<AnswerForm onSubmit={nothing} given={GIVEN} />);

    await type(user, "Half a sentence");
    rerender(<AnswerForm onSubmit={nothing} given={OTHER} />);
    expect(typed()).toBe("Half a sentence");
    unmount();
    render(<AnswerForm onSubmit={nothing} given={GIVEN} />);
    expect(typed()).toBe("Half a sentence");
  });

  it("starts again where it was asked to, when it is given something else and when it is drawn", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn<Submitted>();
    const { rerender, unmount } = render(
      <AnswerForm onSubmit={onSubmit} given={GIVEN} startsAgain />,
    );

    await type(user, "To the first");
    rerender(<AnswerForm onSubmit={onSubmit} given={OTHER} startsAgain />);
    await waitFor(() => expect(typed()).toBe(""));

    // And it is the new one it sends to.
    await type(user, "To the second");
    await submit(user);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(onSubmit.mock.calls[0]?.[0]).toEqual({ ...OTHER, body: "To the second" });

    unmount();
    render(<AnswerForm onSubmit={onSubmit} given={OTHER} startsAgain />);
    await waitFor(() => expect(typed()).toBe(""));
  });

  // What a screen does on every render: `given={{ threadId, questionId }}`.
  it("does not start again for the same values in another object", async () => {
    const user = userEvent.setup();
    const { rerender } = render(<AnswerForm onSubmit={nothing} given={GIVEN} startsAgain />);

    await type(user, "Half a sentence");
    rerender(<AnswerForm onSubmit={nothing} given={{ ...GIVEN }} startsAgain />);
    rerender(<AnswerForm onSubmit={nothing} given={{ ...GIVEN, tags: [] }} startsAgain={false} />);
    rerender(<AnswerForm onSubmit={nothing} given={{ ...GIVEN, tags: [] }} startsAgain />);
    expect(typed()).toBe("Half a sentence");
  });

  it("takes what was wrong with the last one away with it", async () => {
    const user = userEvent.setup();
    const refuses = () => [{ path: "", message: "There is no such thread" }];
    const { rerender } = render(<AnswerForm onSubmit={refuses} given={GIVEN} startsAgain />);

    await type(user, "Yes");
    await submit(user);
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    rerender(<AnswerForm onSubmit={refuses} given={OTHER} startsAgain />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(typed()).toBe("");
  });
});

type Save = AnswerFormProps["onSubmit"];

/** Saves that are answered when the test says so, each with what it was handed. */
const holding = () => {
  const asked: Readonly<{
    data: AnswerData;
    still: () => boolean;
    answer: (outcome: Awaited<ReturnType<Save>>) => Promise<void>;
    fail: (error: Error) => Promise<void>;
  }>[] = [];
  // Long enough for everything that follows an answer to have followed it, so
  // that "nothing was shown" is said of a form that has had its chance.
  const settled = (done: () => void): Promise<void> =>
    act(async () => {
      done();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const onSubmit: Save = (data, still) =>
    new Promise((resolve, reject) => {
      asked.push({
        data,
        still,
        answer: (outcome) => settled(() => resolve(outcome)),
        fail: (error) => settled(() => reject(error)),
      });
    });
  const sent = async (count: number) => {
    await waitFor(() => expect(asked).toHaveLength(count));

    const last = asked[count - 1];

    if (last === undefined) throw new Error("Nothing was sent.");

    return last;
  };

  return { asked, onSubmit, sent };
};

const button = (): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button");

// The form is one object for the module, so an answer finds whatever it holds
// by then. One rule under every state library: "submitting" is the form's own.
describe("a submit that is still out when the form starts again", () => {
  it("says nothing on the next form, and does not end the next submit", async () => {
    const user = userEvent.setup();
    const { onSubmit, sent } = holding();
    const { rerender } = render(<AnswerForm onSubmit={onSubmit} given={GIVEN} startsAgain />);

    await type(user, "To the first");
    await submit(user);

    const first = await sent(1);

    await waitFor(() => expect(button().disabled).toBe(true));
    rerender(<AnswerForm onSubmit={onSubmit} given={OTHER} startsAgain />);
    await waitFor(() => expect(typed()).toBe(""));
    await waitFor(() => expect(button().disabled).toBe(false));

    await type(user, "To the second");
    await submit(user);

    const second = await sent(2);

    expect(second.data).toEqual({ ...OTHER, body: "To the second" });
    await waitFor(() => expect(button().disabled).toBe(true));

    await first.answer([
      { path: "", message: "Not here" },
      { path: "body", message: "Not that" },
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText("Not that")).toBeNull();
    expect(screen.getByLabelText(/Body/).getAttribute("aria-invalid")).not.toBe("true");
    expect(typed()).toBe("To the second");
    expect(button().disabled).toBe(true);

    // The second's own answer is still the form's.
    await second.answer([{ path: "body", message: "Say more" }]);
    expect(button().disabled).toBe(false);
    expect(screen.getByText("Say more")).toBeTruthy();
  });

  it("ends the next submit with its own answer, though the first is never answered", async () => {
    const user = userEvent.setup();
    const { onSubmit, sent } = holding();
    const { rerender } = render(<AnswerForm onSubmit={onSubmit} given={GIVEN} startsAgain />);

    await type(user, "To the first");
    await submit(user);

    const first = await sent(1);

    rerender(<AnswerForm onSubmit={onSubmit} given={OTHER} startsAgain />);
    await waitFor(() => expect(typed()).toBe(""));

    // One the schema refuses is over at once.
    await submit(user);
    await waitFor(() =>
      expect(screen.getByLabelText(/Body/).getAttribute("aria-invalid")).toBe("true"),
    );
    await waitFor(() => expect(button().disabled).toBe(false));

    await type(user, "To the second");
    await submit(user);
    await (await sent(2)).answer(undefined);
    expect(button().disabled).toBe(false);

    // And a third while the first is out is a submit like any other.
    await submit(user);

    const third = await sent(3);

    await waitFor(() => expect(button().disabled).toBe(true));
    await first.answer([{ path: "", message: "Not here" }]);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(button().disabled).toBe(true);
    await third.answer(undefined);
    expect(button().disabled).toBe(false);
  });

  // Whoever resets it, by the form's own object too: it is how a page opens it
  // on another record.
  it("does the same after any reset, and tells the save that the form has moved on", async () => {
    const user = userEvent.setup();
    const { onSubmit, sent } = holding();

    render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);

    const { result } = renderHook(() => useAnswerForm());

    await type(user, "Yes");
    await submit(user);

    const first = await sent(1);

    expect(first.still()).toBe(true);
    act(() => result.current.reset({ body: "Yes", confidence: undefined }));
    // The same words, and not the ones that were sent.
    expect(first.still()).toBe(false);
    expect(result.current.submitting).toBe(false);
    await first.answer([{ path: "", message: "Not here" }]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says whether the form still holds what was sent, by what is in it", async () => {
    const user = userEvent.setup();
    const { onSubmit, sent } = holding();

    render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);
    await type(user, "Yes");
    await submit(user);

    const { still, answer } = await sent(1);

    expect(still()).toBe(true);
    await type(user, "!");
    expect(still()).toBe(false);
    await user.type(screen.getByLabelText(/Body/), "{Backspace}");
    expect(typed()).toBe("Yes");
    expect(still()).toBe(true);

    // With no reset, what was refused is shown whatever was typed since.
    await answer([{ path: "", message: "Not here" }]);
    expect(screen.getByRole("alert").textContent).toBe("Not here");
  });

  // A number that is begun and not finished is text of its control's own, and
  // the form's values do not have it: they are what they were when sent. A
  // form emptied on their word took the half number from under its typist.
  it.each([
    ["", "-"],
    ["3", "e"],
  ])(
    'says the form has moved on where a number is being typed since ("%s", then "%s"), though it is not yet one',
    async (had, more) => {
      const user = userEvent.setup();
      const { onSubmit, sent } = holding();

      render(<AnswerForm onSubmit={onSubmit} given={GIVEN} />);

      const confidence = screen.getByLabelText<HTMLInputElement>(/Confidence/);

      await type(user, "Yes");
      await (had === "" ? Promise.resolve() : user.type(confidence, had));
      await submit(user);

      const { still, answer } = await sent(1);

      expect(still()).toBe(true);
      await user.type(confidence, more);
      expect(confidence.value).toBe(`${had}${more}`);
      expect(still()).toBe(false);
      await answer(undefined);
      expect(confidence.value).toBe(`${had}${more}`);
    },
  );
});

const serving = (): AnswerClient => {
  const app = new Hono().route("/answers", createAnswerRoutes(createMemoryAnswerRepository()));

  return createAnswerClient({
    url: "/answers",
    fetch: async (url, init) => app.request(url, init),
  });
};

const stored = async (
  client: AnswerClient,
  more: Partial<AnswerGiven> = {},
): Promise<AnswerWire> => {
  const reply = await client.create({ ...GIVEN, ...more, body: "Yes" });

  if (reply.kind !== "created") throw new Error(`The create was answered with "${reply.kind}".`);

  return reply.record;
};

const found = async (client: AnswerClient, id: string): Promise<AnswerWire | undefined> => {
  const reply = await client.read(id);

  return reply.kind === "found" ? reply.record : undefined;
};

/**
 * Calls of a client's that are answered when the test says so, so that two
 * answers can be had in either order.
 */
const gate = () => {
  const waiting: (() => void)[] = [];

  return {
    /** Asks once it is let through, and answers with what that answers. */
    held: <Answer,>(ask: () => Promise<Answer>): Promise<Answer> =>
      new Promise<void>((resolve) => {
        waiting.push(resolve);
      }).then(ask),
    /** How many are waiting. */
    count: (): number => waiting.length,
    /** Lets through all that are waiting, and gives what follows time to follow. */
    open: (): Promise<void> =>
      act(async () => {
        waiting.splice(0).forEach((go) => go());
        await new Promise((resolve) => setTimeout(resolve, 20));
      }),
  };
};

describe("the client's answer, as the form's outcome", () => {
  const answering = (client: AnswerClient, given: AnswerGiven = GIVEN) =>
    render(
      <AnswerForm
        given={given}
        onSubmit={async (data) => answerOutcome(await client.create(data))}
      />,
    );

  it("says nothing of a save that was made", async () => {
    const user = userEvent.setup();
    const client = serving();

    answering(client);
    await type(user, "Yes");
    await submit(user);

    await waitFor(async () => {
      const reply = await client.list();

      expect(reply.kind === "ok" ? reply.page.total : reply.kind).toBe(1);
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("puts what the server found wrong beside the field it is about", async () => {
    const user = userEvent.setup();
    const client: AnswerClient = {
      ...serving(),
      create: () =>
        Promise.resolve({
          kind: "invalid",
          issues: [{ path: "body", message: "Say more than that" }],
        }),
    };

    answering(client);
    await type(user, "Yes");
    await submit(user);

    await waitFor(() => expect(screen.getByText("Say more than that")).toBeTruthy());
    expect(screen.getByLabelText(/Body/).getAttribute("aria-invalid")).toBe("true");
  });

  it("says the rest under the form, in the resource's words or the screen's own", async () => {
    const user = userEvent.setup();
    const client = createAnswerClient({
      url: "/answers",
      fetch: () => Promise.reject(new Error("offline")),
    });

    answering(client);
    await type(user, "Yes");
    await submit(user);
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toBe(
        "The server could not be reached. Check your connection and try again.",
      ),
    );

    const reply = await client.create({ ...GIVEN, body: "Yes" });

    expect(answerOutcome(reply, { unreachable: "You are offline." })).toEqual([
      { path: "", message: "You are offline." },
    ]);
    expect(answerOutcome(reply, { too_large: "Too long." })).toEqual(answerOutcome(reply));
  });
});

describe("the page of a resource whose form is given some of its fields", () => {
  it("offers no New, and saves an edit with the record's own", async () => {
    const user = userEvent.setup();
    const client = serving();
    const { id } = await stored(client);

    render(<AnswerListPage client={client} />);
    await user.click(await screen.findByRole("button", { name: `Edit ${id}` }));

    const dialog = await screen.findByRole("dialog", { name: "Edit answer" });

    expect(within(dialog).queryByLabelText(/Thread/)).toBeNull();
    await user.type(within(dialog).getByLabelText(/Body/), ", on Friday");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(screen.queryByRole("button", { name: /^(New|Import)/ })).toBeNull();
    // With no `source`, `settings`, `internal` or `tags`: the record had none, the
    // form shows none, and nobody chose the `false` a control would start at.
    // Asked of the keys, since `toEqual` takes one that is undefined for none.
    const after = (await found(client, id)) ?? {};

    expect(after).toEqual({ id, ...GIVEN, body: "Yes, on Friday" });
    expect(Object.keys(after).sort()).toEqual(["body", "id", "questionId", "threadId"]);
  });

  it("keeps what the record has in a field the form does not show, though it is only false", async () => {
    const user = userEvent.setup();
    const client = serving();
    const has: Partial<AnswerGiven> = {
      source: { channel: "mail" },
      settings: { shared: false },
      internal: false,
      tags: [],
    };
    const { id } = await stored(client, has);

    render(<AnswerListPage client={client} />);
    await user.click(await screen.findByRole("button", { name: `Edit ${id}` }));

    const dialog = await screen.findByRole("dialog", { name: "Edit answer" });

    await user.type(within(dialog).getByLabelText(/Body/), ", on Friday");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(await found(client, id)).toEqual({ id, ...GIVEN, ...has, body: "Yes, on Friday" });
  });

  it("saves with what the record holds now, where somebody moved it since the list was read", async () => {
    const user = userEvent.setup();
    const client = serving();
    const { id } = await stored(client);

    render(<AnswerListPage client={client} />);

    const edit = await screen.findByRole("button", { name: `Edit ${id}` });

    await client.update(id, { threadId: OTHER_THREAD, questionId: 7, body: "Moved" });
    await user.click(edit);

    const dialog = await screen.findByRole("dialog", { name: "Edit answer" });
    const body = within(dialog).getByLabelText<HTMLTextAreaElement>(/Body/);

    await waitFor(() => expect(body.value).toBe("Moved"));
    await user.type(body, " again");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(await found(client, id)).toMatchObject({
      threadId: OTHER_THREAD,
      body: "Moved again",
    });
  });

  const UNKNOWN = "The server answered with something this page does not know what to do with.";

  // Save pressed on the row as the list had it, with nothing typed. The
  // record's own answer says the row was behind. Put on the newer record then,
  // the form would have left what was sent, and the refusal would be dropped as
  // late or wiped: a dialog that stays open and says nothing.
  it.each(["the record's own answer", "the save's answer"] as const)(
    "says what a save was refused with, where it was pressed on a row that was behind and %s came first",
    async (first) => {
      const user = userEvent.setup();
      const client = serving();
      const { id } = await stored(client);
      const reads = gate();
      const saves = gate();
      const refused: Awaited<ReturnType<AnswerClient["update"]>> = {
        kind: "unexpected",
        status: 403,
      };
      const page: AnswerClient = {
        ...client,
        read: (key) => reads.held(() => client.read(key)),
        update: () => saves.held(() => Promise.resolve(refused)),
      };

      render(<AnswerListPage client={page} />);

      const edit = await screen.findByRole("button", { name: `Edit ${id}` });

      await client.update(id, { ...GIVEN, body: "Moved" });
      await user.click(edit);

      const dialog = await screen.findByRole("dialog", { name: "Edit answer" });
      const save = (): HTMLElement => within(dialog).getByRole("button", { name: "Save" });

      await user.click(save());
      await waitFor(() => expect(saves.count()).toBe(1));
      await waitFor(() => expect(reads.count()).toBe(1));
      await (first === "the save's answer" ? saves : reads).open();
      await (first === "the save's answer" ? reads : saves).open();

      expect(within(dialog).getByRole("alert").textContent).toBe(UNKNOWN);
      // What was sent is what the form still holds.
      expect(within(dialog).getByLabelText<HTMLTextAreaElement>(/Body/).value).toBe("Yes");

      // A second is not sent: the record is no longer the one the form holds.
      await user.click(save());
      await waitFor(() =>
        expect(within(dialog).getByRole("alert").textContent).toMatch(/^Someone else has changed/),
      );
      expect(saves.count()).toBe(0);
    },
  );

  it("leaves the form open on another record, where a save of the one before is answered late", async () => {
    const user = userEvent.setup();
    const client = serving();
    const one = await stored(client);
    const two = await stored(client, { questionId: 8 });
    const saves = gate();
    const lists = vi.fn(client.list);
    const page: AnswerClient = {
      ...client,
      list: lists,
      update: (...sent) => saves.held(() => client.update(...sent)),
    };

    render(<AnswerListPage client={page} />);
    await user.click(await screen.findByRole("button", { name: `Edit ${one.id}` }));

    const first = await screen.findByRole("dialog", { name: "Edit answer" });

    await user.type(within(first).getByLabelText(/Body/), ", on Friday");
    await user.click(within(first).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saves.count()).toBe(1));
    await user.click(within(first).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await user.click(await screen.findByRole("button", { name: `Edit ${two.id}` }));

    const second = await screen.findByRole("dialog", { name: "Edit answer" });
    const body = (): string => within(second).getByLabelText<HTMLTextAreaElement>(/Body/).value;

    await user.type(within(second).getByLabelText(/Body/), ", typed");
    expect(body()).toBe("Yes, typed");

    const asked = lists.mock.calls.length;

    await saves.open();
    // The save was made, and the list is read again for it.
    expect(await found(client, one.id)).toMatchObject({ body: "Yes, on Friday" });
    await waitFor(() => expect(lists.mock.calls.length).toBe(asked + 1));
    // Long enough for a dialog on its way shut to have gone.
    await act(() => new Promise((resolve) => setTimeout(resolve, 600)));

    expect(screen.getByRole("dialog", { name: "Edit answer" })).toBe(second);
    expect(body()).toBe("Yes, typed");
    // And it is still a form that saves, on the record it is open on.
    await user.click(within(second).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saves.count()).toBe(1));
    await saves.open();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await found(client, two.id)).toMatchObject({ body: "Yes, typed" });
  });
});

describe("a record whose details were chosen", () => {
  it("shows those fields, in that order, and no others", () => {
    const { container } = render(
      <AnswerDetails record={{ id: THREAD, ...GIVEN, body: "Yes", confidence: 80 }} />,
    );

    expect([...container.querySelectorAll("dt")].map((term) => term.textContent)).toEqual([
      "Body",
      "Confidence",
    ]);
    expect(screen.getByText("Source")).toBeTruthy();
    expect(container.textContent).not.toContain(THREAD);
  });
});
