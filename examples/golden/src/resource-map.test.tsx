import { createApp, memoryRepositories } from "@generated/app/app";
import type { Api } from "@generated/app/web/pages";
import { pages } from "@generated/app/web/pages";
import type { RecordIn } from "@generated/app/web/resource-map";
import {
  DetailsOf,
  givenExactly,
  recordIn,
  resourceNames,
  resources,
} from "@generated/app/web/resource-map";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A screen of an app's own, made from the module that says what the app is
 * made of (`resource-map`): what is asked under a topic is answered in one of
 * several kinds, and the screen knows none of them by name. It is the use the
 * module is for, so there is no cast here and no path to a generated file but
 * the module's own. Run for every target.
 */

// The form's state is a module singleton. See `resource-form.test.tsx`.
afterEach(() => {
  cleanup();

  const { result } = renderHook(() => resources.estimates.useForm());

  act(() => result.current.reset());
  cleanup();
});

/** Every kind of answer there is a form for: whatever is given a topic and nothing else. */
const kinds = givenExactly("topicId");

type Answer = RecordIn<(typeof kinds)[number]>;

const serving = (): Readonly<{ api: Api; topic: () => Promise<string> }> => {
  const app = createApp(memoryRepositories(), undefined, () =>
    Promise.resolve({ kind: "identified", subject: "ana", issuer: "https://id.test", roles: [] }),
  );
  const api: Api = {
    url: "/api",
    fetch: async (url, init) => app.request(String(url).replace(/^\/api/, ""), init),
  };

  return {
    api,
    topic: async () => {
      const reply = await resources.topics
        .clientFor(api)
        .create({ title: "Order 2208", members: ["ana"] });

      if (reply.kind !== "created") throw new Error(`The create was answered "${reply.kind}".`);

      return reply.record.id;
    },
  };
};

/** Every answer under a topic, whatever kind it is. */
const answersTo = async (api: Api, topicId: string): Promise<readonly Answer[]> =>
  (
    await Promise.all(
      kinds.map(async (name) => {
        const reply = await resources[name].clientFor(api).list({ filter: { topicId } });

        return reply.kind === "ok" ? reply.page.items.map((record) => recordIn(name, record)) : [];
      }),
    )
  ).flat();

type ScreenProps = Readonly<{ api: Api; topicId: string; asks: string }>;

/** `asks` is text out of a record, as it is where a question says what answers it. */
const Screen = ({ api, topicId, asks }: ScreenProps) => {
  const [answer, setAnswer] = useState<Answer | undefined>(undefined);
  const kind = kinds.find((name) => name === asks);
  const Create = kind === undefined ? undefined : resources[kind].Create;

  return (
    <>
      {Create === undefined ? <p>There is no form for that.</p> : null}
      {Create !== undefined && answer === undefined ? (
        <Create api={api} given={{ topicId }} startsAgain onCreated={setAnswer} />
      ) : null}
      {answer === undefined ? null : <DetailsOf {...answer} />}
    </>
  );
};

const submit = (user: ReturnType<typeof userEvent.setup>): Promise<void> =>
  user.click(screen.getByRole("button", { name: "Submit" }));

describe("a screen made from what the app is made of", () => {
  it("finds the kinds by what their form is given, and what each points at", () => {
    expect(kinds).toEqual(["decisions", "estimates"]);

    // Typed as those it answers with, and not as none. Its type is left to be
    // inferred: written here, it would be what the next line is held to, and
    // names of type `never` can be assigned to anything.
    const anywhere = givenExactly();

    // One is given nothing: a topic. A proposal, which is in the app for its
    // state and its moves (`moves.test.tsx`) and points at nothing, is given
    // that state: its page makes the moves, so its form asks for no status
    // and a screen that draws the form hands it one.
    expect(anywhere.map((name) => resources[name].Create)).toHaveLength(1);
    expect(anywhere).toEqual(["topics"]);
    expect(givenExactly("status")).toEqual(["proposals"]);
    expect(kinds.map((name) => resources[name].pointsAt.topicId)).toEqual(["topics", "topics"]);
    // Every page of the app is a resource in the map, at the same place.
    expect(pages.map(({ path, title }) => [path, title])).toEqual(
      resourceNames.map((name) => [resources[name].path, resources[name].title]),
    );
  });

  it("draws the form of the kind it is asked for, saves it and draws what came back", async () => {
    const user = userEvent.setup();
    const { api, topic } = serving();
    const topicId = await topic();

    render(<Screen api={api} topicId={topicId} asks="estimates" />);
    await user.type(screen.getByLabelText(/Days/), "3");
    await submit(user);

    await waitFor(() => expect(screen.getByText("Days").tagName).toBe("DT"));
    expect(screen.getByText("3")).toBeTruthy();
    expect(screen.queryByText("Note")).toBeNull();

    const made = await answersTo(api, topicId);

    expect(made).toEqual([
      { resource: "estimates", record: { id: expect.any(String) as string, topicId, days: 3 } },
    ]);
  });

  it("says that there is no form for a kind the app does not have", () => {
    render(<Screen api={serving().api} topicId="" asks="topics" />);
    expect(screen.getByText("There is no form for that.")).toBeTruthy();
  });

  // The form's values outlive what draws it, so a form left as it was sent
  // would offer the last message again as the next one.
  it("leaves its form empty after a save, with nothing said to be wrong with that", async () => {
    const user = userEvent.setup();
    const { api, topic } = serving();
    const topicId = await topic();
    const made = vi.fn<(answer: Answer) => void>();

    render(<resources.estimates.Create api={api} given={{ topicId }} onCreated={made} />);

    const days = screen.getByLabelText<HTMLInputElement>(/Days/);

    await user.type(days, "3");
    await submit(user);
    await waitFor(() => expect(made).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(days.value).toBe(""));
    expect(days.getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.queryByRole("alert")).toBeNull();

    await user.type(days, "5");
    await submit(user);
    await waitFor(() => expect(made).toHaveBeenCalledTimes(2));
    expect(made.mock.calls.map(([{ record }]) => record)).toMatchObject([{ days: 3 }, { days: 5 }]);
  });

  // The save is answered when the screen has moved on: to another topic, or no
  // further than the next word, or than half a number, which the form's values
  // do not have and only its control shows.
  it.each([
    ["another topic", "22222222-2222-4222-8222-222222222222", "77", "77"],
    ["the same one", "11111111-1111-4111-8111-111111111111", "77", "377"],
    [
      "the same one, in a number not yet finished",
      "11111111-1111-4111-8111-111111111111",
      "e",
      "3e",
    ],
  ])("does not empty what was typed for %s while a save was out", async (_, next, more, left) => {
    const user = userEvent.setup();
    const made = vi.fn<(answer: Answer) => void>();
    const topicId = "11111111-1111-4111-8111-111111111111";
    const held: ((reply: Response) => void)[] = [];
    const api: Api = {
      url: "/api",
      fetch: () => new Promise((resolve) => held.push(resolve)),
    };
    const drawn = (under: string) => (
      <resources.estimates.Create
        api={api}
        given={{ topicId: under }}
        startsAgain
        onCreated={made}
      />
    );
    const { rerender } = render(drawn(topicId));
    const days = screen.getByLabelText<HTMLInputElement>(/Days/);

    await waitFor(() => expect(days.value).toBe(""));
    await user.type(days, "3");
    await submit(user);
    await waitFor(() => expect(held).toHaveLength(1));
    rerender(drawn(next));
    await waitFor(() => expect(days.value).toBe(next === topicId ? "3" : ""));
    await user.type(days, more);

    held[0]?.(
      new Response(JSON.stringify({ id: topicId, topicId, days: 3 }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    await waitFor(() => expect(made).toHaveBeenCalledTimes(1));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 20)));
    expect(made).toHaveBeenCalledTimes(1);
    expect(days.value).toBe(left);
  });

  it("keeps what was typed where the save was refused, and says it in the screen's words", async () => {
    const user = userEvent.setup();
    const made = vi.fn<() => void>();
    const api: Api = {
      url: "/api",
      fetch: () => Promise.reject(new Error("offline")),
    };

    render(
      <resources.estimates.Create
        api={api}
        given={{ topicId: "11111111-1111-4111-8111-111111111111" }}
        said={{ unreachable: "You are offline." }}
        onCreated={made}
      />,
    );
    await user.type(screen.getByLabelText(/Days/), "3");
    await submit(user);

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("You are offline."));
    expect(screen.getByLabelText<HTMLInputElement>(/Days/).value).toBe("3");
    expect(made).not.toHaveBeenCalled();
  });
});
