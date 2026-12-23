import type { AnswerClient, AnswerWire } from "@generated/given/resources/answers";
import {
  createAnswerClient,
  createAnswerRoutes,
  createMemoryAnswerRepository,
} from "@generated/given/resources/answers";
import { AnswerDetails } from "@generated/given/resources/answers/AnswerDetails";
import type { AnswerData, AnswerGiven } from "@generated/given/resources/answers/AnswerForm";
import { AnswerForm, useAnswerForm } from "@generated/given/resources/answers/AnswerForm";
import { AnswerListPage } from "@generated/given/resources/answers/AnswerListPage";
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
