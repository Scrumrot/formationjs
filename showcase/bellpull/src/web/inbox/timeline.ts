import type { MessageWire } from "../../resources/messages/client";
import type { PickupWire } from "../../resources/pickups/client";
import type { QuestionWire } from "../../resources/questions/client";
import type { Answer } from "./kinds";

// A thread, made of the lists it is kept in. Pure, so that what is shown for
// any set of records can be tested with no browser and no service.
//
// Formation gap: no list spans resources, and nothing derives a state from
// several records. What a question is waiting for is written nowhere. It is
// read here off which answers and pick-ups there are.

/** An answer, and the path of the kind it is. */
export type KindedAnswer = Readonly<{ path: string; record: Answer }>;

/** Everything one thread holds, a list for each resource. */
export type ThreadRecords = Readonly<{
  messages: readonly MessageWire[];
  questions: readonly QuestionWire[];
  pickups: readonly PickupWire[];
  answers: readonly KindedAnswer[];
}>;

export type QuestionState =
  /** Nobody has answered. */
  | Readonly<{ kind: "waiting" }>
  /** It asks for a kind of answer this app has no form for. */
  | Readonly<{ kind: "no-form" }>
  /** Answered, and the agent has not said that it read it. */
  | Readonly<{ kind: "sent"; answer: Answer; first: Answer; others: number }>
  /** The agent read an answer and went on. */
  | Readonly<{
      kind: "picked-up";
      /** The one it went by, or `undefined` where that is not among the answers read. */
      answer: Answer | undefined;
      first: Answer | undefined;
      others: number;
      /** From the answer to the pick-up, in milliseconds, by the server's clock at both ends. */
      after: number | undefined;
    }>;

export type Entry =
  | Readonly<{ kind: "message"; id: string; createdAt: string; message: MessageWire }>
  | Readonly<{
      kind: "question";
      id: string;
      createdAt: string;
      question: QuestionWire;
      state: QuestionState;
    }>;

type Stamped = Readonly<{ id: string; createdAt: string }>;

/** By when, and by key where two have one stamp, so that the order is the same on every read. */
const byTime = (one: Stamped, other: Stamped): number =>
  Date.parse(one.createdAt) - Date.parse(other.createdAt) || (one.id < other.id ? -1 : 1);

/** The answers to one question, the earliest first. */
const answersTo = (question: QuestionWire, records: ThreadRecords): readonly Answer[] =>
  records.answers
    .filter(
      ({ path, record }) =>
        path === question.asks &&
        // Both, because the server holds an answer's two keys each to be one
        // its caller may see and not to belong together.
        record.questionId === question.id &&
        record.threadId === question.threadId,
    )
    .map(({ record }) => record)
    .sort(byTime);

/**
 * What a question is waiting for. `known` is the paths of the kinds this app
 * has a form for.
 *
 * Nothing stops two people answering at once, and both are stored. The earliest
 * counts, until the agent's own record says which one it went by.
 */
export const stateOf = (
  question: QuestionWire,
  records: ThreadRecords,
  known: ReadonlySet<string>,
): QuestionState => {
  const answers = answersTo(question, records);
  const first = answers[0];
  // The asker's own. Any agent in the thread may record a pick-up, and only
  // the one who asked can say that the one who asked went on.
  const pickup = records.pickups
    .filter(
      (candidate) => candidate.questionId === question.id && candidate.author === question.author,
    )
    .sort(byTime)[0];
  const others = Math.max(0, answers.length - 1);

  if (pickup !== undefined) {
    const answer = answers.find((candidate) => candidate.id === pickup.answerId);

    return {
      kind: "picked-up",
      answer,
      first,
      others,
      after:
        answer === undefined
          ? undefined
          : Math.max(0, Date.parse(pickup.createdAt) - Date.parse(answer.createdAt)),
    };
  }

  return first !== undefined
    ? { kind: "sent", answer: first, first, others }
    : { kind: known.has(question.asks) ? "waiting" : "no-form" };
};

/** A question nobody has answered, and what the thread it was asked in is called. */
export type WaitingQuestion = Readonly<{
  question: QuestionWire;
  subject: string;
  kind: "waiting" | "no-form";
}>;

/** Every question with no answer, in the threads given, the longest wait first. */
export const waitingIn = (
  threads: readonly Readonly<{ id: string; subject: string }>[],
  questions: readonly QuestionWire[],
  answers: readonly KindedAnswer[],
  known: ReadonlySet<string>,
): readonly WaitingQuestion[] => {
  const subjects = new Map(threads.map(({ id, subject }) => [id, subject]));
  const records = { messages: [], questions, pickups: [], answers };

  return [...questions].sort(byTime).flatMap((question) => {
    const { kind } = stateOf(question, records, known);
    // None where the thread is not the viewer's any more.
    const subject = subjects.get(question.threadId);

    return subject !== undefined && (kind === "waiting" || kind === "no-form")
      ? [{ question, subject, kind }]
      : [];
  });
};

/** What was said and asked in a thread, the earliest first. */
export const timelineOf = (records: ThreadRecords, known: ReadonlySet<string>): readonly Entry[] =>
  [
    ...records.messages.map((message): Entry => ({
      kind: "message",
      id: message.id,
      createdAt: message.createdAt,
      message,
    })),
    ...records.questions.map((question): Entry => ({
      kind: "question",
      id: question.id,
      createdAt: question.createdAt,
      question,
      state: stateOf(question, records, known),
    })),
  ].sort(byTime);

/**
 * Which question's form is open. One at a time, because a kind's form keeps its
 * values in one store however often it is drawn. The one somebody chose, for as
 * long as it is waiting, and otherwise the one that has waited longest.
 */
export const openIn = (
  entries: readonly Entry[],
  chosen: string | undefined,
): string | undefined => {
  const waiting = entries.flatMap((entry) =>
    entry.kind === "question" && entry.state.kind === "waiting" ? [entry.id] : [],
  );

  return chosen !== undefined && waiting.includes(chosen) ? chosen : waiting[0];
};

// What was just sent is shown from the reply to it, before the next read. It is
// left out where it is there already, since that read brings it as well.

export const withMessage = (records: ThreadRecords, message: MessageWire): ThreadRecords =>
  records.messages.some(({ id }) => id === message.id)
    ? records
    : { ...records, messages: [...records.messages, message] };

export const withAnswer = (records: ThreadRecords, answer: KindedAnswer): ThreadRecords =>
  records.answers.some(({ record }) => record.id === answer.record.id)
    ? records
    : { ...records, answers: [...records.answers, answer] };
