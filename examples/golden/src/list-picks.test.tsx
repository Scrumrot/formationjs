import { DecisionListPage } from "@generated/app/resources/decisions/DecisionListPage";
import { createDecisionClient } from "@generated/app/resources/decisions/client";
import type { DecisionListPageRelated } from "@generated/app/resources/decisions/useDecisionListPage";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A list narrowed by the record a field points at: a decision is about a topic, and the
 * control over the decisions picks one by its title and asks for its key. What the page
 * is told of the topics is said here, so that each way it can be told is seen. The same
 * control over a real service and in a real browser is the created project's own run.
 *
 * Like the suites beside it this runs once for every target stack, and names no kit.
 */

afterEach(cleanup);

const MILK = "7a0c1f7e-34b2-4f0a-9d0e-1f7f5a6f0001";
const BREAD = "7a0c1f7e-34b2-4f0a-9d0e-1f7f5a6f0002";
const TOPICS = [
  { id: MILK, title: "Milk" },
  { id: BREAD, title: "Bread" },
];

type Topics = NonNullable<DecisionListPageRelated["topicId"]>["client"];

/** The page over a service that answers every list with nothing, and what it was asked. */
const drawn = (list?: Topics["list"]) => {
  const asked: URLSearchParams[] = [];
  const client = createDecisionClient({
    url: "http://localhost/decisions",
    fetch: (url) => {
      asked.push(new URL(url).searchParams);

      return Promise.resolve(Response.json({ items: [], total: 0, limit: 25, offset: 0 }));
    },
  });

  render(
    <DecisionListPage
      client={client}
      {...(list === undefined ? {} : { related: { topicId: { client: { list } } } })}
    />,
  );

  return asked;
};

const all: Topics["list"] = () =>
  Promise.resolve({ kind: "ok", page: { items: TOPICS, total: 2 } });

const box = (): HTMLInputElement =>
  within(screen.getByRole("search")).getByRole<HTMLInputElement>("combobox", { name: /^Topic/ });

const noBox = (): void => {
  expect(within(screen.getByRole("search")).queryByRole("combobox", { name: /^Topic/ })).toBeNull();
  expect(within(screen.getByRole("search")).queryByRole("textbox", { name: /^Topic/ })).toBeNull();
};

describe("a list narrowed by the record a field points at", () => {
  it("picks it by what it is called and asks for its key, and Clear empties it", async () => {
    const user = userEvent.setup();
    const asked = drawn(all);

    await user.click(box());
    await user.click(await screen.findByRole("option", { name: "Bread" }));

    expect(box().value).toBe("Bread");
    // Nothing is asked until the controls are applied, as for every control here.
    expect(asked.map((query) => query.get("topicId"))).toEqual(asked.map(() => null));

    await user.click(screen.getByRole("button", { name: "Apply" }));
    await waitFor(() => expect(asked.at(-1)?.get("topicId")).toBe(BREAD));

    const clear = within(screen.getByRole("search")).getAllByRole("button", { name: "Clear" });

    await user.click(clear.at(-1) as HTMLElement);
    await waitFor(() => expect(asked.at(-1)?.has("topicId")).toBe(false));
    expect(box().value).toBe("");
  });

  it("is there before the topics have come, and asks them for what is typed", async () => {
    const user = userEvent.setup();
    const questions: unknown[] = [];

    drawn((query) => {
      questions.push(query);

      // The page's own first question is never answered. A pick's are.
      return query.limit === 20
        ? Promise.resolve({ kind: "ok", page: { items: TOPICS.slice(0, 1), total: 1 } })
        : new Promise(() => undefined);
    });

    await user.type(box(), "mil");
    await user.click(await screen.findByRole("option", { name: "Milk" }));

    expect(box().value).toBe("Milk");
    expect(questions.at(-1)).toMatchObject({ filter: { "title.contains": "mil" }, limit: 20 });
  });

  it("keeps the keyboard in the box when it is emptied by the button beside it", async () => {
    const user = userEvent.setup();

    drawn(all);
    await user.click(box());
    await user.click(await screen.findByRole("option", { name: "Bread" }));
    expect(box().value).toBe("Bread");

    // The box's own comes before the one that empties every control. A kit may
    // show it only while the box is pointed at, or has the keyboard.
    const [own] = within(screen.getByRole("search")).getAllByRole("button", {
      name: /^Clear/,
      hidden: true,
    });

    await user.click(own as HTMLElement);
    expect(box().value).toBe("");
    // The button may go with what it cleared, and the keyboard must not go with it.
    expect(document.activeElement).toBe(box());
  });

  it("says that what is typed is no key, and does not send it, once a question of its own was refused", async () => {
    const user = userEvent.setup();
    const search = () => within(screen.getByRole("search"));
    // The page's own first question is never answered, and the box's is refused.
    const asked = drawn((query) =>
      query.limit === 20 ? Promise.resolve({ kind: "forbidden" }) : new Promise(() => undefined),
    );
    const applied = () => user.click(search().getByRole("button", { name: "Apply" }));

    await user.click(box());
    await waitFor(() => expect(box().getAttribute("aria-expanded")).toBe("false"));
    await user.type(box(), "acm");
    expect(box().value).toBe("acm");
    expect(await search().findByText("Must be a uuid")).toBeTruthy();

    const before = asked.length;

    await applied();
    expect(asked).toHaveLength(before);

    await user.clear(box());
    await user.type(box(), BREAD);
    expect(search().queryByText("Must be a uuid")).toBeNull();
    await applied();
    await waitFor(() => expect(asked.at(-1)?.get("topicId")).toBe(BREAD));
  });

  it("is not there where the topics are refused, or where the page is handed none", async () => {
    drawn(() => Promise.resolve({ kind: "forbidden" }));
    await waitFor(noBox);
    cleanup();

    drawn();
    await waitFor(() => expect(screen.getByText("No decisions to show.")).toBeTruthy());
    noBox();
  });
});
