import { messageOf } from "./cause.js";
import type { JevAnswer, JevAnswers, JevQuestion, JevRequest } from "./suggest-questions.js";

/**
 * The one place formation talks to anything but the disk: a request to
 * TypeSafe's System One API, for `formation suggest`, and nothing else.
 *
 * It is a module of its own so that this stays easy to check. No generator
 * imports it, and a test holds that to be so (`suggest.test.ts`): a project
 * is generated, checked and synced on a machine with no network, and that is
 * a thing people choose formation for.
 *
 * Written against the HTTP API with `fetch`, and not the service's SDK: one
 * POST does not earn a dependency that every install of the CLI would carry,
 * and that would then have advisories of its own to be watched.
 */

export const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";

/**
 * A version, and not the `jev-latest` alias. The questions were written and
 * read against this one; under an alias, the same schema would be answered
 * differently one day with nothing here having changed. `--model` names
 * another.
 */
export const JEV_MODEL = "jev-1.14.0";

/** How long a request may take. Answers come in well under a second; this is for a network that does not. */
const TIMEOUT_MS = 60_000;

/** As much of what the service said as a message has room for. */
const DETAIL_LENGTH = 300;

/**
 * Why there are no answers, in the terms of who can do something about it:
 *
 * - `refused`      the key was not accepted. Check `TYPESAFE_API_KEY`.
 * - `rejected`     the request was: a model the service does not have, or a
 *                  request it will not take, and what it said is in `detail`.
 * - `limited`      too many requests, or the account is out of credit.
 * - `unavailable`  the service, or the network on the way to it, failed.
 * - `unreadable`   it answered, with something other than an answer to every
 *                  question.
 */
export type JevFailure = "refused" | "rejected" | "limited" | "unavailable" | "unreadable";

/**
 * A failure is a value and never an answer: nothing downstream may read a
 * request that did not come back as "no" to its questions.
 */
export type JevOutcome =
  | Readonly<{ kind: "answered"; answers: JevAnswers; model: string; inputTokens: number }>
  | Readonly<{ kind: "failed"; reason: JevFailure; detail: string }>;

export type AskJev = (request: JevRequest) => Promise<JevOutcome>;

/**
 * Whether a key is something a header can carry: printable ASCII with no
 * space in it. Asked before anything is sent, by whoever has the key, because
 * a key with a line break in it is refused by `fetch` itself, in an error
 * that quotes the header, key and all.
 */
export const isSendableKey = (key: string): boolean => /^[\x21-\x7e]+$/.test(key);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isLikelihood = (value: unknown): value is number =>
  typeof value === "number" && value >= 0 && value <= 1;

/**
 * One answer, if it is an answer to the question it came back for: of the
 * question's own type, with a probability where one belongs. For a choice
 * that is an option that was offered, a likelihood for it, and no likelihood
 * for anything that was not: a choice with nothing said of how likely it is
 * would otherwise be read, further on, as a question nobody settled.
 */
const answerTo = (question: JevQuestion, answer: unknown): JevAnswer | undefined => {
  if (!isRecord(answer) || answer["type"] !== question.type) return undefined;

  // No `default` arm: a new type of question has to say what its answer is.
  switch (question.type) {
    case "noul":
      return isLikelihood(answer["noul"]) ? { type: "noul", noul: answer["noul"] } : undefined;
    case "choice": {
      const { choice, probabilities } = answer;

      return typeof choice === "string" &&
        Object.hasOwn(question.criteria, choice) &&
        isRecord(probabilities) &&
        Object.hasOwn(probabilities, choice) &&
        Object.entries(probabilities).every(
          ([option, likely]) => Object.hasOwn(question.criteria, option) && isLikelihood(likely),
        )
        ? {
            type: "choice",
            choice,
            probabilities: probabilities as Readonly<Record<string, number>>,
          }
        : undefined;
    }
  }
};

/** The answers to a request, or the id of the first question that has none. */
const answersTo = (
  request: JevRequest,
  body: unknown,
):
  | Readonly<{ kind: "read"; answers: JevAnswers; model: string; inputTokens: number }>
  | Readonly<{ kind: "missing"; id: string }> => {
  const given = isRecord(body) && isRecord(body["answers"]) ? body["answers"] : {};
  const read = Object.entries(request.questions).map(
    ([id, question]) =>
      // Its own, and not one every object has: a question called `constructor` has no answer by default.
      [id, Object.hasOwn(given, id) ? answerTo(question, given[id]) : undefined] as const,
  );
  const missing = read.find(([, answer]) => answer === undefined);
  const usage = isRecord(body) && isRecord(body["usage"]) ? body["usage"]["input_tokens"] : 0;

  return missing === undefined
    ? {
        kind: "read",
        answers: Object.fromEntries(
          read.flatMap(([id, answer]) => (answer === undefined ? [] : [[id, answer] as const])),
        ),
        // The version that answered, which under an alias is not what was asked for.
        model: isRecord(body) && typeof body["model"] === "string" ? body["model"] : request.model,
        inputTokens: typeof usage === "number" ? usage : 0,
      }
    : { kind: "missing", id: missing[0] };
};

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

// No status is an answer but 200. Which of the others is whose to fix:
const reasonFor = (status: number): JevFailure =>
  status === 401 || status === 403
    ? "refused"
    : status === 429 || status === 402
      ? "limited"
      : status >= 500
        ? "unavailable"
        : "rejected";

/**
 * Asks with this key. The key goes in one header of one request to one host
 * and is in nothing this returns. That is held to and not assumed: whatever
 * the service or the runtime says is passed on with the key taken out of it,
 * since a service can echo a header back and an error can quote one.
 *
 * `send` is `fetch`, and a parameter so that a test can stand in for the
 * service without a network or a key.
 */
export const askJevWith = (key: string, send: typeof fetch = fetch): AskJev => {
  const failure = (reason: JevFailure, said: string): JevOutcome => {
    const detail = said.split(key).join("[the key]");

    return {
      kind: "failed",
      reason,
      detail: detail.length > DETAIL_LENGTH ? `${detail.slice(0, DETAIL_LENGTH)}...` : detail,
    };
  };

  return async (request) => {
    // The one `try` here: a network that is not there is not a value until
    // it has been caught, and this is the edge it is caught at.
    try {
      const response = await send(JEV_ENDPOINT, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const text = await response.text();

      if (!response.ok) {
        return failure(reasonFor(response.status), `HTTP ${response.status}: ${text}`);
      }

      const read = answersTo(request, parsed(text));

      return read.kind === "read"
        ? {
            kind: "answered",
            answers: read.answers,
            model: read.model,
            inputTokens: read.inputTokens,
          }
        : failure("unreadable", `no answer of the right kind to the question "${read.id}"`);
    } catch (cause) {
      return failure("unavailable", messageOf(cause));
    }
  };
};
