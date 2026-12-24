import { setTimeout as pause } from "node:timers/promises";

import { createMessageClient } from "../../src/resources/messages/client";
import type { MessageWire } from "../../src/resources/messages/client";
import { createPickupClient } from "../../src/resources/pickups/client";
import type { PickupWire } from "../../src/resources/pickups/client";
import { createQuestionClient } from "../../src/resources/questions/client";
import type { QuestionBody, QuestionWire } from "../../src/resources/questions/client";
import { createThreadClient } from "../../src/resources/threads/client";
import type { ThreadWire } from "../../src/resources/threads/client";
import { signedIn } from "./sign-in";

// How an agent asks a person something and waits for the answer. This is the
// file to copy. To an agent it is one call that comes back with a typed record:
//
//   const answer = await desk.ask(spendDecisions, { threadId, title, facts });
//
// An agent can be stopped at any point and started again. The API has no way
// to say "this once" with a request, so everything here looks for what it is
// about to write before it writes it. That holds for one process for each
// agent: two of one name at the same moment could each find nothing.

/** What a generated client answers where it has nothing to give, as far as it is read here. */
type Reply = Readonly<{ kind: string; status?: number; cause?: unknown }>;

/** After a connection that broke. */
const CUT = 1000;
/** Before asking again of a service that is not there, or has no such kind yet. */
const AWAY = 3000;

/** The two keys every answer carries. */
export type Given = Readonly<{ threadId: string; questionId: string }>;

type At = Readonly<{ url: string; fetch: typeof fetch }>;

/** What following a list tells, and how it ends, as every generated client says it. */
type Event<T> = Readonly<{ kind: "record"; record: T }> | Readonly<{ kind: "current" }>;
type Ended =
  | Readonly<{ kind: "ended" | "cut" | "stopped"; after?: string }>
  | Readonly<{ kind: "busy"; retryAfter: number }>
  | Reply;

type Follow<T> = (
  place: Readonly<{ after?: string }>,
  onEvent: (event: Event<T>) => void,
  signal: AbortSignal,
) => Promise<Ended>;

/** The part of a generated client that follows its list, narrowed by `Filter`. */
type Followable<T, Filter> = Readonly<{
  follow: (
    query: Readonly<{ after?: string; filter: Filter }>,
    onEvent: (event: Event<T>) => void,
    signal: AbortSignal,
  ) => Promise<Ended>;
}>;

const narrowed =
  <T, Filter>(client: Followable<T, Filter>, filter: Filter): Follow<T> =>
  (place, onEvent, signal) =>
    client.follow({ ...place, filter }, onEvent, signal);

/** The part of a generated client that reads the answers to one question. */
type Listing<Answer> = Followable<Answer, Given> &
  Readonly<{
    list: (query: Readonly<{ limit: number; filter: Given }>) => Promise<ListReply<Answer>>;
  }>;

/** A kind of answer: the path a question asks for it by, and its generated client. */
export type AnswerKind<Answer> = Readonly<{
  path: string;
  client: (options: At) => Listing<Answer>;
}>;

/** A kind of answer that this agent gives, and does not only read. */
export type ReplyKind<Answer, Body> = Readonly<{
  path: string;
  client: (options: At) => Listing<Answer> &
    Readonly<{
      create: (body: Body) => Promise<Readonly<{ kind: "created"; record: Answer }> | Reply>;
    }>;
}>;

export type Asked = Omit<QuestionBody, "asks">;

export type Desk = Readonly<{
  /** The agent's own requests, for a client of its own. */
  fetch: typeof fetch;
  /** The agent's thread of that subject, opened with these people in it if it is not there. */
  thread: (subject: string, members: readonly string[]) => Promise<ThreadWire>;
  /** Says something in a thread, if this agent has not said it there. */
  say: (threadId: string, text: string) => Promise<void>;
  /** Puts a question, if it is not there, and does not wait. */
  put: <Answer>(kind: AnswerKind<Answer>, question: Asked) => Promise<QuestionWire>;
  /** Puts a question, waits for as long as it takes, and records that the answer was read. */
  ask: <Answer extends Readonly<{ id: string }>>(
    kind: AnswerKind<Answer>,
    question: Asked,
  ) => Promise<Answer>;
  /** Waits for another agent's question, and answers it if this agent has not. */
  reply: <Answer extends Readonly<{ author: string }>, Body>(
    kind: ReplyKind<Answer, Body>,
    asked: Readonly<{ by: string; title: string }>,
    body: (given: Given) => Body,
  ) => Promise<Answer>;
}>;

/**
 * What is answered while a service is away or has no such route: a kind of
 * question it does not have yet (404), and what a proxy says in front of a
 * service that is restarting. Any other status is the service's own trouble,
 * and an agent that went on asking would hide it.
 */
const PASSING: ReadonlySet<number> = new Set([404, 502, 503, 504]);

const passing = ({ kind, status }: Reply): boolean =>
  kind === "unreachable" || (kind === "unexpected" && status !== undefined && PASSING.has(status));

/** Something being asked for, and whether it has been said that it has to wait. */
type Wait = Readonly<{
  /** For the line, and for the error: "Asking". */
  what: string;
  log: (said: string) => void;
  told?: boolean;
}>;

/**
 * Waits for a reply that passes, and says so the first time: an agent that
 * waits and prints nothing looks like one that has hung. Any other reply stops
 * the agent, with what it was refused. It is a mistake in the agent or in the
 * roles it was given, and asking again would be refused again.
 */
const waited = async (wait: Wait, reply: Reply): Promise<Wait> => {
  const { what, log, told = false } = wait;

  if (!passing(reply)) throw new Error(`${what} was refused: ${JSON.stringify(reply)}`);
  if (!told) {
    log(
      `${what}: ${
        reply.status === undefined
          ? `no answer (${String(reply.cause)})`
          : `the service answered ${reply.status}`
      }. Asking again every ${AWAY / 1000} seconds.`,
    );
  }

  await pause(AWAY);

  return { ...wait, told: true };
};

type ListReply<T> = Readonly<{ kind: "ok"; page: Readonly<{ items: readonly T[] }> }> | Reply;

/** What a list holds, asked for until the service answers. */
const listed = async <T>(wait: Wait, list: () => Promise<ListReply<T>>): Promise<readonly T[]> => {
  const reply = await list();

  return "page" in reply ? reply.page.items : listed(await waited(wait, reply), list);
};

/** One of an agent's records: how to find it where it is written already, and how to write it. */
type Once<T> = Readonly<{
  list: () => Promise<ListReply<T>>;
  mine: (record: T) => boolean;
  create: () => Promise<Readonly<{ kind: "created"; record: T }> | Reply>;
}>;

/**
 * The record, found or written. A write whose reply was lost may have been
 * stored, so what follows one is another look and not another write.
 */
const once = async <T>(wait: Wait, record: Once<T>): Promise<T> => {
  const found = (await listed(wait, record.list)).find(record.mine);

  if (found !== undefined) return found;

  const reply = await record.create();

  return "record" in reply ? reply.record : once(await waited(wait, reply), record);
};

/**
 * The first record a list has or comes to have that is the one waited for,
 * however long that takes and however many connections. A list that is followed
 * is told from its start, the oldest first, so an agent that is started again
 * is told what was written while it was away.
 */
const told = <T>(wait: Wait, follow: Follow<T>, wanted: (record: T) => boolean): Promise<T> =>
  new Promise((found, failed) => {
    const enough = new AbortController();
    const connected = async (waiting: Wait, after?: string): Promise<void> => {
      const reply = await follow(
        after === undefined ? {} : { after },
        (event) => {
          if (event.kind !== "record" || !wanted(event.record)) return;

          found(event.record);
          enough.abort();
        },
        enough.signal,
      );

      if (enough.signal.aborted) return;
      if (reply.kind === "ended" || reply.kind === "cut") {
        if (reply.kind === "cut") await pause(CUT);

        return connected(wait, "after" in reply ? reply.after : undefined);
      }
      if ("retryAfter" in reply) {
        await pause(reply.retryAfter * 1000);

        return connected(waiting, after);
      }

      // From the start again, and not from the place: what is told twice is
      // looked at twice, which changes nothing here.
      return connected(await waited(waiting, reply));
    };

    connected(wait).catch(failed);
  });

/** Prints what an agent says, under its name: three of them share one terminal. */
export const logOf =
  (name: string) =>
  (said: string): void =>
    console.log(`[${name}] ${said}`);

/** An agent, signed in and ready to ask. */
export const deskFor = async (
  who: Readonly<{ api: string; issuer: string; name: string; log?: (said: string) => void }>,
): Promise<Desk> => {
  const { api, name, log = logOf(name) } = who;
  const doing = (what: string): Wait => ({ what, log });
  const send = await signedIn(who);
  const at = (path: string) => ({ url: `${api}/${path}`, fetch: send });
  const threads = createThreadClient(at("threads"));
  const messages = createMessageClient(at("messages"));
  const questions = createQuestionClient(at("questions"));
  const pickups = createPickupClient(at("pickups"));

  const mine = ({ author }: Readonly<{ author: string }>): boolean => author === name;

  const thread: Desk["thread"] = (subject, members) =>
    once<ThreadWire>(doing("Opening a thread"), {
      list: () => threads.list({ limit: 200, filter: { subject } }),
      mine: ({ owner }) => owner === name,
      create: () => threads.create({ subject, members: [...members] }),
    });

  const say: Desk["say"] = async (threadId, text) => {
    await once<MessageWire>(doing("Writing a message"), {
      list: () => messages.list({ limit: 200, filter: { threadId, text } }),
      mine,
      create: () => messages.create({ threadId, text }),
    });
  };

  const put: Desk["put"] = ({ path: asks }, question) =>
    once<QuestionWire>(doing("Asking"), {
      list: () =>
        questions.list({
          limit: 200,
          filter: { threadId: question.threadId, title: question.title, asks },
        }),
      mine,
      create: () => questions.create({ ...question, asks }),
    });

  const ask: Desk["ask"] = async (kind, question) => {
    const { id: questionId, threadId } = await put(kind, question);
    const answers = kind.client(at(kind.path));
    const filter = { threadId, questionId };
    // The earliest, which is the one that counts where two people answered.
    const answer = await told(doing(`Reading ${kind.path}`), narrowed(answers, filter), () => true);

    await once<PickupWire>(doing("Recording the pick-up"), {
      list: () => pickups.list({ limit: 200, filter }),
      mine,
      create: () => pickups.create({ ...filter, answerId: answer.id }),
    });

    return answer;
  };

  const reply: Desk["reply"] = async (kind, { by, title }, body) => {
    const question = await told(
      doing(`Looking for what ${by} asks`),
      narrowed(questions, { asks: kind.path, title }),
      ({ author }) => author === by,
    );
    const given = { threadId: question.threadId, questionId: question.id };
    const answers = kind.client(at(kind.path));

    return once(doing(`Answering ${by}`), {
      list: () => answers.list({ limit: 200, filter: given }),
      mine,
      create: () => answers.create(body(given)),
    });
  };

  return { fetch: send, thread, say, put, ask, reply };
};
