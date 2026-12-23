import { describe, expect, it } from "vitest";

import type { MessageWire } from "../src/resources/messages/client";
import type { PickupWire } from "../src/resources/pickups/client";
import type { QuestionWire } from "../src/resources/questions/client";
import type { Answer } from "../src/web/inbox/kinds";
import { openIn, stateOf, timelineOf, withAnswer, withMessage } from "../src/web/inbox/timeline";
import type { ThreadRecords } from "../src/web/inbox/timeline";
import { lasting, standing } from "../src/web/inbox/words";

// What a thread shows for the records it holds, with no browser and no service.

const THREAD = "a-thread";
const KNOWN = new Set(["spend-decisions"]);

/** A moment, so many seconds after the thread began. */
const at = (seconds: number): string =>
  new Date(Date.UTC(2027, 0, 4, 9, 0, 0) + seconds * 1000).toISOString();

const message = (id: string, seconds: number): MessageWire => ({
  id,
  threadId: THREAD,
  text: id,
  author: "buyer",
  createdAt: at(seconds),
});

const question = (id: string, seconds: number, asks = "spend-decisions"): QuestionWire => ({
  id,
  threadId: THREAD,
  asks,
  title: id,
  author: "buyer",
  createdAt: at(seconds),
});

const answer = (id: string, questionId: string, seconds: number, author = "Ada"): Answer => ({
  id,
  threadId: THREAD,
  questionId,
  author,
  createdAt: at(seconds),
});

const pickup = (questionId: string, answerId: string, seconds: number): PickupWire => ({
  id: `pickup of ${answerId}`,
  threadId: THREAD,
  questionId,
  answerId,
  author: "buyer",
  createdAt: at(seconds),
});

const records = (held: Partial<ThreadRecords>): ThreadRecords => ({
  messages: [],
  questions: [],
  pickups: [],
  answers: [],
  ...held,
});

const answered = (...given: readonly Answer[]): ThreadRecords["answers"] =>
  given.map((record) => ({ path: "spend-decisions", record }));

describe("the order of a thread", () => {
  it("is by when, across the lists it is kept in, and by key where two have one stamp", () => {
    const held = records({
      messages: [message("m3", 30), message("m1", 10)],
      questions: [question("q2", 20), question("a-tie", 30)],
    });

    expect(timelineOf(held, KNOWN).map(({ id }) => id)).toEqual(["m1", "q2", "a-tie", "m3"]);
  });

  it("leaves the lists it was handed as they were", () => {
    const messages = [message("m2", 20), message("m1", 10)];

    timelineOf(records({ messages }), KNOWN);

    expect(messages.map(({ id }) => id)).toEqual(["m2", "m1"]);
  });
});

describe("where a question stands", () => {
  const asked = question("q", 0);

  it("is waiting until it is answered, and has no form where its kind is not known", () => {
    expect(stateOf(asked, records({}), KNOWN)).toEqual({ kind: "waiting" });
    expect(stateOf(question("q", 0, "collection-windows"), records({}), KNOWN)).toEqual({
      kind: "no-form",
    });
  });

  it("goes by the earliest of two answers until the agent says which it read", () => {
    const early = answer("early", "q", 5, "Ben");
    const late = answer("late", "q", 6);
    const answers = answered(late, early);

    expect(stateOf(asked, records({ answers }), KNOWN)).toEqual({
      kind: "sent",
      answer: early,
      first: early,
      others: 1,
    });

    // The agent's own record is what counts from then on, whichever it names.
    const read = stateOf(asked, records({ answers, pickups: [pickup("q", "late", 8)] }), KNOWN);

    expect(read).toMatchObject({ kind: "picked-up", answer: late, first: early, after: 2000 });
    expect(standing(asked, read, 0)).toBe(
      "buyer read this after 2 seconds and went on. Ben answered first. buyer went by Ada's answer.",
    );
  });

  it("is not changed by an answer to another question, or from another thread, or of another kind", () => {
    const answers: ThreadRecords["answers"] = [
      ...answered(answer("other-question", "q2", 5)),
      ...answered({ ...answer("other-thread", "q", 5), threadId: "elsewhere" }),
      { path: "late-order-choices", record: answer("other-kind", "q", 5) },
    ];

    expect(stateOf(asked, records({ answers }), KNOWN)).toEqual({ kind: "waiting" });
  });

  it("is not picked up by an agent that did not ask", () => {
    const pickups = [{ ...pickup("q", "a", 8), author: "dispatch" }];

    expect(
      stateOf(asked, records({ answers: answered(answer("a", "q", 5)), pickups }), KNOWN).kind,
    ).toBe("sent");
  });

  it("is picked up even where the answer was not read, and no time is made up for it", () => {
    const state = stateOf(asked, records({ pickups: [pickup("q", "unseen", 8)] }), KNOWN);

    expect(state).toMatchObject({ kind: "picked-up", answer: undefined, after: undefined });
    expect(standing(asked, state, 0)).toBe("buyer read an answer and went on.");
  });
});

describe("the form that is open", () => {
  const entries = (held: Partial<ThreadRecords>) => timelineOf(records(held), KNOWN);
  const questions = [question("q1", 1), question("q2", 2), question("q3", 3, "unknown")];

  it("is the one that has waited longest, unless another that waits was chosen", () => {
    expect(openIn(entries({ questions }), undefined)).toBe("q1");
    expect(openIn(entries({ questions }), "q2")).toBe("q2");
    // One with no form cannot be opened by asking for it.
    expect(openIn(entries({ questions }), "q3")).toBe("q1");
  });

  it("moves on when the one it was on is answered", () => {
    const answers = answered(answer("a", "q1", 5));

    expect(openIn(entries({ questions, answers }), "q1")).toBe("q2");
  });
});

describe("what was just sent", () => {
  it("is shown once, however many times it arrives", () => {
    const said = message("m", 1);
    const given = { path: "spend-decisions", record: answer("a", "q", 1) };
    const twice = [1, 2].reduce((held) => withAnswer(withMessage(held, said), given), records({}));

    expect(twice).toEqual(records({ messages: [said], answers: [given] }));
  });
});

describe("how long", () => {
  it.each([
    [-5000, "less than a second"],
    [999, "less than a second"],
    [1000, "1 second"],
    [59_999, "59 seconds"],
    [60_000, "1 minute"],
    [4 * 60_000, "4 minutes"],
    [2 * 3_600_000, "2 hours"],
    [24 * 3_600_000, "1 day"],
  ])("%i milliseconds is %s", (milliseconds, said) => {
    expect(lasting(milliseconds)).toBe(said);
  });
});
