import {
  createMemoryVisitNoteRepository,
  createVisitNoteClient,
  createVisitNoteRoutes,
} from "@generated/given/resources/visit-notes";
import { VisitNoteDetails } from "@generated/given/resources/visit-notes/VisitNoteDetails";
import { VisitNoteDetailsPage } from "@generated/given/resources/visit-notes/VisitNoteDetailsPage";
import { cleanup, render, screen } from "@testing-library/react";
import { Hono } from "hono";
import { afterEach, describe, expect, it } from "vitest";

/**
 * A record that leaves out what is blank (`"detailsBlank": "hide"`), drawn by
 * every target. What it says of a field that holds something is the other
 * suites' to ask: these ask what is left when one does not.
 */

afterEach(cleanup);

const ID = "11111111-1111-4111-8111-111111111111";

const textOf = (container: HTMLElement, selector: string): readonly string[] =>
  [...container.querySelectorAll(selector)].map((found) => found.textContent ?? "");

const terms = (container: HTMLElement): readonly string[] => textOf(container, "dt");
const headings = (container: HTMLElement): readonly string[] =>
  textOf(container, "h1, h2, h3, h4, h5, h6");

describe("a record that leaves out what is blank", () => {
  it("shows what holds something, each name with its value, and says nothing of the rest", () => {
    const { container } = render(
      <VisitNoteDetails
        record={{
          id: ID,
          summary: "Boiler looked at",
          seenAt: "2026-03-04T05:06:00.000Z",
          tags: ["boiler"],
          place: { site: { town: "Leeds" } },
        }}
      />,
    );

    expect(terms(container)).toEqual(["Summary", "Seen At", "Town"]);
    expect(textOf(container, "dd")[0]).toBe("Boiler looked at");
    expect(headings(container)).toEqual(["Tags", "Place", "Site"]);
    // Every term is still followed by its value: a pair is chosen whole.
    expect(textOf(container, "dl > *")).toHaveLength(6);
    expect(container.textContent).not.toMatch(/Not set|None/);
  });

  it("takes null, no text, an empty list and a group of blanks for blank", () => {
    const { container } = render(
      <VisitNoteDetails
        record={{
          id: ID,
          summary: "",
          count: null,
          tags: [],
          place: { room: "", site: {} },
          steps: [],
          paid: true,
        }}
      />,
    );

    expect(terms(container)).toEqual(["Paid"]);
    expect(headings(container)).toEqual([]);
    expect(container.querySelectorAll("dl")).toHaveLength(1);
  });

  // The two that a test for "anything there" takes for nothing.
  it("shows a switch that is off and a zero: each is an answer", () => {
    const { container } = render(
      <VisitNoteDetails
        record={{ id: ID, paid: false, count: 0, place: { site: { floor: 0 } } }}
      />,
    );

    expect(terms(container)).toEqual(["Count", "Paid", "Floor"]);
    expect(textOf(container, "dd")).toEqual(["0", "No", "0"]);
  });

  it("keeps an item of a list that holds nothing, so that the rest keep their numbers", () => {
    const { container } = render(
      <VisitNoteDetails record={{ id: ID, steps: [{ label: "Drain" }, {}, { note: "Done" }] }} />,
    );

    expect(textOf(container, "ol > li")).toEqual(["LabelDrain", "Not set", "NoteDone"]);
  });

  it("says that nothing is filled in, where nothing is", () => {
    const { container } = render(<VisitNoteDetails record={{ id: ID }} />);

    expect(container.textContent).toBe("Nothing in this visit note is filled in.");
    cleanup();
    expect(
      render(<VisitNoteDetails record={{ id: ID, paid: false }} />).container.textContent,
    ).not.toContain("Nothing in this");
  });

  it("does the same on the page for one record", async () => {
    const app = new Hono().route(
      "/visit-notes",
      createVisitNoteRoutes(createMemoryVisitNoteRepository()),
    );
    const client = createVisitNoteClient({
      url: "/visit-notes",
      fetch: async (url, init) => app.request(url, init),
    });
    const made = await client.create({ summary: "Boiler looked at" });

    if (made.kind !== "created") throw new Error(`The create was answered "${made.kind}".`);

    const { container } = render(<VisitNoteDetailsPage client={client} id={made.record.id} />);

    await screen.findByText("Boiler looked at");
    expect(terms(container)).toEqual(["Summary"]);
  });
});
