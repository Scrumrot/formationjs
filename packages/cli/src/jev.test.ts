import { describe, expect, it } from "vitest";

import { JEV_ENDPOINT, askJevWith, isSendableKey } from "./jev.js";
import type { JevRequest } from "./suggest-questions.js";

const KEY = "a-key-for-tests";

const request: JevRequest = {
  model: "m",
  state: { record: { name: "Order" } },
  questions: {
    yes: {
      type: "noul",
      instructions: "Is it?",
      criteria: { true: "It is.", false: "It is not." },
    },
    which: { type: "choice", instructions: "Which?", criteria: { one: null, other: "The other." } },
  },
};

const whole = {
  model: "m-1.2.3",
  answers: {
    yes: { type: "noul", noul: 0.81 },
    which: {
      type: "choice",
      choice: "other",
      confidence: 0.6,
      probabilities: { one: 0.2, other: 0.8 },
    },
  },
  usage: { input_tokens: 120, output_tokens: 9 },
};

type Sent = Readonly<{ url: string; init: RequestInit | undefined }>;

/** A service that answers every request the same way, and keeps what it was sent. */
const service = (status: number, body: unknown): Readonly<{ send: typeof fetch; sent: Sent[] }> => {
  const sent: Sent[] = [];

  return {
    sent,
    send: (url, init) => {
      sent.push({ url: String(url), init });

      return Promise.resolve(
        new Response(typeof body === "string" ? body : JSON.stringify(body), { status }),
      );
    },
  };
};

const asked = async (status: number, body: unknown) =>
  askJevWith(KEY, service(status, body).send)(request);

describe("asking", () => {
  it("posts the request as it is, with the key in one header", async () => {
    const { send, sent } = service(200, whole);

    await askJevWith(KEY, send)(request);

    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toBe(JEV_ENDPOINT);
    expect(sent[0]?.init?.method).toBe("POST");
    expect(sent[0]?.init?.headers).toEqual({
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
    });
    expect(JSON.parse(String(sent[0]?.init?.body))).toEqual(request);
    expect(String(sent[0]?.init?.body)).not.toContain(KEY);
  });

  it("reads an answer to every question, and the version that gave them", async () => {
    expect(await asked(200, whole)).toEqual({
      kind: "answered",
      model: "m-1.2.3",
      inputTokens: 120,
      answers: {
        yes: { type: "noul", noul: 0.81 },
        which: { type: "choice", choice: "other", probabilities: { one: 0.2, other: 0.8 } },
      },
    });
  });
});

describe("not being answered", () => {
  it.each([
    [401, "refused"],
    [403, "refused"],
    [429, "limited"],
    [402, "limited"],
    [500, "unavailable"],
    [529, "unavailable"],
    [400, "rejected"],
    [422, "rejected"],
  ] as const)("takes a %i for what it is", async (status, reason) => {
    expect(await asked(status, { detail: "why" })).toEqual({
      kind: "failed",
      reason,
      detail: `HTTP ${status}: {"detail":"why"}`,
    });
  });

  it.each([
    ["no answers at all", {}],
    ["text that is not JSON", "<html>"],
    ["one question unanswered", { answers: { yes: whole.answers.yes } }],
    [
      "an answer of the other type",
      { answers: { ...whole.answers, yes: { type: "choice", choice: "one", probabilities: {} } } },
    ],
    [
      "a likelihood that is none",
      { answers: { ...whole.answers, yes: { type: "noul", noul: 1.5 } } },
    ],
    [
      "a likelihood that is text",
      { answers: { ...whole.answers, yes: { type: "noul", noul: "0.9" } } },
    ],
    [
      "a choice that was not offered",
      {
        answers: {
          ...whole.answers,
          which: { type: "choice", choice: "third", probabilities: { third: 1 } },
        },
      },
    ],
    [
      "a choice with no likelihoods",
      { answers: { ...whole.answers, which: { type: "choice", choice: "one" } } },
    ],
    // Read further on as "not settled", which is a different thing from "not said".
    [
      "a choice with no likelihood of its own",
      {
        answers: {
          ...whole.answers,
          which: { type: "choice", choice: "other", probabilities: { one: 0.2 } },
        },
      },
    ],
    [
      "likelihoods for what was not offered",
      {
        answers: {
          ...whole.answers,
          which: { type: "choice", choice: "other", probabilities: { other: 0.8, third: 0.2 } },
        },
      },
    ],
    [
      "a likelihood for an option that is none",
      {
        answers: {
          ...whole.answers,
          which: { type: "choice", choice: "other", probabilities: { other: 0.8, one: "low" } },
        },
      },
    ],
  ])("does not take %s for an answer", async (_what, body) => {
    expect(await asked(200, body)).toMatchObject({ kind: "failed", reason: "unreadable" });
  });

  it("takes a network that is not there for a failure, and not for a crash", async () => {
    const outcome = await askJevWith(KEY, () => Promise.reject(new Error("getaddrinfo ENOTFOUND")))(
      request,
    );

    expect(outcome).toEqual({
      kind: "failed",
      reason: "unavailable",
      detail: "getaddrinfo ENOTFOUND",
    });
  });

  it("keeps what the service said short", async () => {
    const outcome = await asked(500, "x".repeat(5000));

    expect(outcome.kind === "failed" && outcome.detail.length).toBeLessThan(400);
  });
});

describe("the key", () => {
  it("is taken out of what a service says back", async () => {
    // A service, or a proxy on the way to it, that repeats the header it was sent.
    const outcome = await asked(401, `bad credentials: Bearer ${KEY} (and again: ${KEY})`);

    expect(outcome).toEqual({
      kind: "failed",
      reason: "refused",
      detail: "HTTP 401: bad credentials: Bearer [the key] (and again: [the key])",
    });
  });

  it("is taken out of what the runtime says of a request it would not make", async () => {
    const outcome = await askJevWith(KEY, () =>
      Promise.reject(new TypeError(`Bearer ${KEY} is an invalid header value.`)),
    )(request);

    expect(JSON.stringify(outcome)).not.toContain(KEY);
    expect(outcome).toMatchObject({ kind: "failed", reason: "unavailable" });
  });

  it("is something a header can carry, or is not sent at all", () => {
    expect(isSendableKey("ts_live-AbC.123_xyz")).toBe(true);
    // Each of these `fetch` refuses, in an error that quotes the header.
    expect(
      ["", "two words", "line\nbreak", "tab\there", "café", "nul\u0000"].map(isSendableKey),
    ).toEqual([false, false, false, false, false, false]);
  });
});
