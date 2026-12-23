import { useCallback, useMemo, useState } from "react";

import { createMessageClient } from "../../resources/messages/client";
import type { MessageClient, MessageWire } from "../../resources/messages/client";
import { createPickupClient } from "../../resources/pickups/client";
import type { QuestionWire } from "../../resources/questions/client";
import { createThreadClient } from "../../resources/threads/client";
import type { ThreadWire } from "../../resources/threads/client";
import type { Api } from "../pages";
import { readAnswers } from "./answers";
import { readAll, recordsOf, useFollowed, useLooked } from "./follow";
import type { Follow, Followed, Look } from "./follow";
import { withAnswer, withMessage } from "./timeline";
import type { KindedAnswer, ThreadRecords } from "./timeline";
import { problemIn } from "./words";

// One thread and everything in it, kept up to date for as long as it is open.
//
// Two connections stay open for it. Its messages are followed here, and the
// questions are followed by the page, which the list of what is waiting shares.
// The thread itself, the pick-ups and the answers are read when either of those
// tells something: an agent that goes on says so in a message.
//
// Formation gap: nothing generated reads what points at a record.

/** What is on the screen, and `problem` where it could not be brought up to date. */
export type ThreadLoaded = Readonly<{
  kind: "loaded";
  thread: ThreadWire;
  records: ThreadRecords;
  /** When it was last known to be current, by this browser's clock. */
  currentAt: number;
  problem?: string;
}>;

export type ThreadState =
  | Readonly<{ kind: "loading" }>
  /** No such thread, or one its viewer is not in. The service does not say which. */
  | Readonly<{ kind: "gone" }>
  | Readonly<{ kind: "failed"; problem: string }>
  | ThreadLoaded;

/** What there is to show, from the last look or, where that failed, from the last that did not. */
type HeldThread = Pick<ThreadLoaded, "thread" | "currentAt"> &
  Pick<ThreadRecords, "pickups" | "answers">;

type ThreadLook = Look & Readonly<{ held?: HeldThread }>;

/** One look at what is not followed, or `gone`. */
const lookAtThread = async (
  api: Api,
  id: string,
  asked: readonly string[],
  was: ThreadLook | undefined,
): Promise<ThreadLook | "gone"> => {
  const at = (path: string) => ({ url: `${api.url}/${path}`, fetch: api.fetch });
  const inThread = { threadId: id };
  // The thread by itself: a list narrowed to one that somebody may not see is
  // empty and not refused, so only the thread can say that it is not theirs.
  const [found, pickups, answers] = await Promise.all([
    createThreadClient(at("threads")).read(id),
    readAll(createPickupClient(at("pickups")).list, inThread),
    readAnswers(api, asked, inThread),
  ]);
  const now = Date.now();

  if (found.kind === "not_found") return "gone";
  if (found.kind === "found" && pickups.kind === "read" && answers.kind === "read") {
    return {
      at: now,
      failures: 0,
      unreachable: false,
      held: {
        thread: found.record,
        pickups: pickups.records,
        answers: answers.records,
        currentAt: now,
      },
    };
  }

  // What was there stays: a thread somebody is reading is not taken off the
  // screen because the network blinked.
  return {
    ...was,
    at: now,
    failures: (was?.failures ?? 0) + 1,
    unreachable:
      found.kind === "unreachable" ||
      [pickups, answers].some((read) => read.kind === "failed" && read.unreachable),
  };
};

/** What was sent from this screen. Shown at once, and then found in the lists as well. */
type Sent = Readonly<{ messages: readonly MessageWire[]; answers: readonly KindedAnswer[] }>;

export type ThreadHandle = Readonly<{
  state: ThreadState;
  messages: MessageClient;
  /** Shows a message the service has just taken. */
  said: (message: MessageWire) => void;
  /** Shows an answer the service has just taken. */
  answered: (answer: KindedAnswer) => void;
}>;

/** `everyQuestion` is all of the viewer's, whichever thread they are in. */
export const useThread = (
  api: Api,
  id: string,
  everyQuestion: Followed<QuestionWire>,
): ThreadHandle => {
  const [sent, setSent] = useState<Sent>({ messages: [], answers: [] });
  const [gone, setGone] = useState(false);
  const client = useMemo(
    () => createMessageClient({ url: `${api.url}/messages`, fetch: api.fetch }),
    [api],
  );
  const follow = useCallback<Follow<MessageWire>>(
    (place, onEvent, signal) =>
      client.follow({ ...place, filter: { threadId: id } }, onEvent, signal),
    [client, id],
  );
  const messages = useFollowed(follow, gone);
  const questions = recordsOf(everyQuestion).filter(({ threadId }) => threadId === id);
  // As text, so that it is the same from one render to the next.
  const asked = [...new Set(questions.map(({ asks }) => asks))].join(" ");
  const look = useCallback(
    async (was: ThreadLook | undefined): Promise<ThreadLook> => {
      const next = await lookAtThread(api, id, asked.split(" "), was);

      if (next !== "gone") return next;

      setGone(true);

      return { at: Date.now(), failures: 0, unreachable: false };
    },
    [api, id, asked],
  );
  const last = useLooked({
    look,
    heard: messages.heard + everyQuestion.heard,
    // Which answers to read is known once the questions are.
    paused: gone || !everyQuestion.current,
  });
  const problem = problemIn(everyQuestion, messages, last);

  const state = (): ThreadState => {
    if (gone) return { kind: "gone" };
    if (last?.held === undefined || !messages.current) {
      return problem === undefined ? { kind: "loading" } : { kind: "failed", problem };
    }

    const { thread, currentAt, pickups, answers } = last.held;
    const read = { messages: recordsOf(messages), questions, pickups, answers };

    return {
      kind: "loaded",
      thread,
      records: sent.answers.reduce(withAnswer, sent.messages.reduce(withMessage, read)),
      currentAt,
      ...(problem === undefined ? {} : { problem }),
    };
  };

  return {
    state: state(),
    messages: client,
    said: (message) => setSent((was) => ({ ...was, messages: [...was.messages, message] })),
    answered: (answer) => setSent((was) => ({ ...was, answers: [...was.answers, answer] })),
  };
};
