import type { QuestionWire } from "../../resources/questions/client";
import { triedAgainIn } from "./follow";
import type { Reached } from "./follow";
import type { FailureKind } from "./kinds";
import type { QuestionState } from "./timeline";

// What the thread says in its own words. In one file so that they can be read
// together, and so that a test can hold them without drawing anything. The
// words of a field and of an answer are not here: those are the schema's. What
// a form says when a send is refused or fails is (`notSent`).

export const GONE = "This thread is not here, or it is not yours.";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const counted = (count: number, unit: string): string =>
  `${count} ${unit}${count === 1 ? "" : "s"}`;

/**
 * How long, in the largest unit there is a whole one of. Below nought is
 * nought: a wait is measured from the server's clock to this browser's, and
 * the two need not agree.
 */
export const lasting = (milliseconds: number): string =>
  milliseconds < SECOND
    ? "less than a second"
    : milliseconds < MINUTE
      ? counted(Math.floor(milliseconds / SECOND), "second")
      : milliseconds < HOUR
        ? counted(Math.floor(milliseconds / MINUTE), "minute")
        : milliseconds < DAY
          ? counted(Math.floor(milliseconds / HOUR), "hour")
          : counted(Math.floor(milliseconds / DAY), "day");

/** How long, where it is read while it grows: seconds would change under the reader. */
const roughly = (milliseconds: number): string =>
  milliseconds < MINUTE ? "less than a minute" : lasting(milliseconds);

/** Whose, as it is said to the one looking. */
export const called = (author: string, viewer: string | undefined): string =>
  author === viewer ? "You" : author;

/** Said only where there is more than one answer, so that it is plain which one counted. */
const amongSeveral = (question: QuestionWire, state: QuestionState): string => {
  switch (state.kind) {
    case "waiting":
    case "no-form":
      return "";
    case "sent":
      return state.others === 0 ? "" : ` ${state.first.author} answered first.`;
    case "picked-up":
      return state.others === 0 || state.first === undefined || state.answer === undefined
        ? ""
        : ` ${state.first.author} answered first. ${question.author} went by ${state.answer.author}'s answer.`;
  }
};

/** Where a question stands. `now` is the browser's, when the thread was last current. */
export const standing = (question: QuestionWire, state: QuestionState, now: number): string => {
  const asker = question.author;
  const several = amongSeveral(question, state);

  switch (state.kind) {
    case "waiting":
      return `${asker} has been waiting for ${roughly(now - Date.parse(question.createdAt))}.`;
    case "no-form":
      return `${asker} needs an answer this app has no form for yet: ${question.asks}.`;
    case "sent":
      return `Waiting for ${asker} to read this.${several}`;
    case "picked-up":
      return state.after === undefined
        ? `${asker} read an answer and went on.`
        : `${asker} read this after ${lasting(state.after)} and went on.${several}`;
  }
};

/** Why something that was sent was not taken. What was typed is still in the form. */
export const notSent = (kind: FailureKind, forbidden: string): string => {
  switch (kind) {
    case "forbidden":
      return forbidden;
    case "unauthenticated":
      return "Your sign-in has run out. Sign in again to send this.";
    case "too_large":
      return "This is too long to send. Shorten it and send it again.";
    case "unreachable":
      return "Cannot reach the service. What you typed is kept. Send it again in a moment.";
    case "unexpected":
      return "The service could not take this. What you typed is kept. Send it again in a moment.";
  }
};

/** Why something could not be read, and when it is tried again. */
export const notRead = ({ unreachable, failures, busyFor }: Reached): string =>
  `${
    busyFor !== undefined
      ? "The service has no room to keep this up to date."
      : unreachable
        ? "Cannot reach the service."
        : "The service could not answer."
  } Trying again in ${lasting(busyFor ?? triedAgainIn(failures))}.`;

/** The same for what a screen is made of: the first part that is failing, if one is. */
export const problemIn = (...parts: readonly (Reached | undefined)[]): string | undefined =>
  parts.flatMap((part) => (part === undefined || part.failures === 0 ? [] : [notRead(part)])).at(0);

/** To ten in words, as a sentence has them. */
const NUMBERS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

export const countWaiting = (count: number): string =>
  count === 0
    ? "Nobody is waiting for you."
    : `${NUMBERS[count - 1] ?? count} question${count === 1 ? " is" : "s are"} waiting for you.`;

/** Who asked, and how long ago. */
export const asked = (question: QuestionWire, now: number): string =>
  `${question.author} asked ${roughly(now - Date.parse(question.createdAt))} ago`;
