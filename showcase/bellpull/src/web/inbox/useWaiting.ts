import { useCallback, useEffect, useState } from "react";

import type { QuestionWire } from "../../resources/questions/client";
import { createThreadClient } from "../../resources/threads/client";
import type { ThreadWire } from "../../resources/threads/client";
import type { Api } from "../pages";
import { readAnswers } from "./answers";
import { readAll, recordsOf, useLooked } from "./follow";
import type { FollowedList, Look } from "./follow";
import { kinds } from "./kinds";
import { waitingIn } from "./timeline";
import type { KindedAnswer, WaitingQuestion } from "./timeline";
import { problemIn } from "./words";

// Every question nobody has answered, in every thread of the viewer's, kept up
// to date for as long as it is drawn. The questions are followed by the page,
// so one that is asked turns up as it is asked. The threads and the answers are
// read when a question is told, and on the slow timer.
//
// Formation gap: no list can be asked for by what does not point at its
// records, so the questions and the answers are both read, and what has no
// answer is worked out here. All of them are read each time. That is right for
// a workshop, and wrong for a service with years of answers in it.

const KNOWN: ReadonlySet<string> = new Set(kinds.keys());

export type WaitingState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "failed"; problem: string }>
  | Readonly<{
      kind: "loaded";
      waiting: readonly WaitingQuestion[];
      /** When this was last known to be current, by this browser's clock. */
      currentAt: number;
      problem?: string;
    }>;

type HeldWaiting = Readonly<{
  threads: readonly ThreadWire[];
  answers: readonly KindedAnswer[];
  currentAt: number;
}>;

type WaitingLook = Look & Readonly<{ held?: HeldWaiting }>;

const lookAtWaiting = async (
  api: Api,
  asked: readonly string[],
  was: WaitingLook | undefined,
): Promise<WaitingLook> => {
  const [threads, answers] = await Promise.all([
    readAll(createThreadClient({ url: `${api.url}/threads`, fetch: api.fetch }).list, {}),
    readAnswers(api, asked, {}),
  ]);
  const now = Date.now();

  return threads.kind === "read" && answers.kind === "read"
    ? {
        at: now,
        failures: 0,
        unreachable: false,
        held: { threads: threads.records, answers: answers.records, currentAt: now },
      }
    : {
        ...was,
        at: now,
        failures: (was?.failures ?? 0) + 1,
        unreachable: [threads, answers].some((read) => read.kind === "failed" && read.unreachable),
      };
};

/** Whether a look found a thread that the one before it did not. */
const joined = (was: WaitingLook | undefined, next: WaitingLook): boolean => {
  const before = was?.held?.threads.map(({ id }) => id);

  return before !== undefined && next.held?.threads.some(({ id }) => !before.includes(id)) === true;
};

/**
 * Whether a look is the first to find the threads, and came late: after one that
 * failed, or after a time when this was not drawn. Somebody may have been added
 * to a thread since the questions began to be followed, and there is no look
 * from before that for `joined` to tell it by.
 */
const cameLate = (was: WaitingLook | undefined, next: WaitingLook, hasPaused: boolean): boolean =>
  was?.held === undefined && next.held !== undefined && (hasPaused || was !== undefined);

export type WaitingHandle = Readonly<{
  state: WaitingState;
  /** Takes a question off the list that was answered on this screen, before the next look does. */
  settle: (questionId: string) => void;
}>;

export const useWaiting = (
  api: Api,
  questions: FollowedList<QuestionWire>,
  paused: boolean,
): WaitingHandle => {
  const [settled, setSettled] = useState<ReadonlySet<string>>(new Set());
  // Whether this has been drawn without looking, ever. On a phone it has when the
  // app was opened on a thread.
  const [hasPaused, setHasPaused] = useState(paused);
  const { again } = questions;
  // As text, so that it is the same from one render to the next.
  const asked = [...new Set(recordsOf(questions).map(({ asks }) => asks))].join(" ");
  const look = useCallback(
    async (was: WaitingLook | undefined): Promise<WaitingLook> => {
      const next = await lookAtWaiting(api, asked.split(" "), was);

      // Somebody who is added to a thread is given what was asked there before
      // they came, and a list that is followed only tells what is new.
      if (joined(was, next) || cameLate(was, next, hasPaused)) again();

      return next;
    },
    [api, asked, again, hasPaused],
  );

  useEffect(() => {
    if (paused) setHasPaused(true);
  }, [paused]);

  const last = useLooked({ look, heard: questions.heard, paused: paused || !questions.current });
  const problem = problemIn(questions, last);

  return {
    state:
      last?.held === undefined
        ? problem === undefined
          ? { kind: "loading" }
          : { kind: "failed", problem }
        : {
            kind: "loaded",
            waiting: waitingIn(
              last.held.threads,
              recordsOf(questions),
              last.held.answers,
              KNOWN,
            ).filter(({ question }) => !settled.has(question.id)),
            currentAt: last.held.currentAt,
            ...(problem === undefined ? {} : { problem }),
          },
    settle: (questionId) => setSettled((was) => new Set([...was, questionId])),
  };
};
