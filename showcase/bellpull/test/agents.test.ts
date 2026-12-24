import { Hono } from "hono";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { deskFor } from "../dev/agents/ask";
import type { AnswerKind, Desk, ReplyKind } from "../dev/agents/ask";
import { signedIn } from "../dev/agents/sign-in";
import { identityProvider } from "../dev/identity";
import { createApp, memoryRepositories } from "../src/app";
import { identifyFrom } from "../src/auth";
import { listen } from "../src/listen";
import { createInvoiceReadingClient } from "../src/resources/invoice-readings/client";
import type {
  InvoiceReadingBody,
  InvoiceReadingWire,
} from "../src/resources/invoice-readings/client";
import { createPickupClient } from "../src/resources/pickups/client";
import { createQuestionClient } from "../src/resources/questions/client";
import { createSpendDecisionClient } from "../src/resources/spend-decisions/client";
import type { SpendDecisionWire } from "../src/resources/spend-decisions/client";
import { LOCAL } from "../src/settings";
import { createMessageClient } from "../src/resources/messages/client";

// The half an agent copies, `dev/agents/ask.ts`, against the provider this
// project develops with and the project's own service, in memory.

const AUDIENCE = "this-api";

const spendDecisions: AnswerKind<SpendDecisionWire> = {
  path: "spend-decisions",
  client: createSpendDecisionClient,
};

/** Where the two of them are, for as long as one test runs. */
const staged = async (): Promise<Readonly<{ api: string; issuer: string }>> => {
  const provider = await identityProvider({
    port: 0,
    audience: AUDIENCE,
    roles: [],
    lifetime: 600,
  });
  const service = await listen(
    createApp(
      memoryRepositories(),
      undefined,
      identifyFrom({
        OIDC_ISSUER: provider.issuer,
        OIDC_AUDIENCE: AUDIENCE,
        OIDC_JWKS_URL: provider.jwks,
      }),
      () => {},
    ),
    LOCAL,
  );

  onTestFinished(async () => {
    await service.close();
    await provider.close();
  });

  return { api: `http://127.0.0.1:${service.port}`, issuer: provider.issuer };
};

/**
 * The address of something in front of `origin` that answers each request with
 * the next of these, the last of them for good: a status with nothing under it,
 * or whatever `origin` answers.
 */
const troubled = async (
  origin: string,
  ...answers: readonly (number | "pass")[]
): Promise<string> => {
  const next = answers.slice(0, -1).reduce(
    (mock, answer) => mock.mockReturnValueOnce(answer),
    vi.fn<() => number | "pass">(() => answers.at(-1) ?? "pass"),
  );
  const front = new Hono();

  front.all("*", async ({ req }) => {
    const answer = next();
    const { pathname, search } = new URL(req.url);
    const body = await req.text();

    return answer === "pass"
      ? fetch(`${origin}${pathname}${search}`, {
          method: req.method,
          redirect: "manual",
          headers: Object.entries(req.header()).filter(([name]) =>
            ["authorization", "content-type"].includes(name),
          ),
          ...(body === "" ? {} : { body }),
        })
      : new Response(null, { status: answer });
  });

  const listening = await listen(front, LOCAL);

  onTestFinished(() => listening.close());

  return `http://127.0.0.1:${listening.port}`;
};

/** An agent, from its start to its last act. Run twice, it is one that was started again. */
const worked = async (desk: Desk, other: string): Promise<SpendDecisionWire> => {
  const { id: threadId } = await desk.thread("Wick for January", [other]);

  await desk.say(threadId, "We are down to six reels of wick.");

  return desk.ask(spendDecisions, { threadId, title: "May I order wick?" });
};

describe("an agent that asks", () => {
  it("waits, goes on with the typed answer, and writes nothing twice when it is started again", async () => {
    const { api, issuer } = await staged();
    const desk = await deskFor({ api, issuer, name: "buyer" });
    const { id: threadId } = await desk.thread("Wick for January", ["developer"]);
    const question = await desk.put(spendDecisions, { threadId, title: "May I order wick?" });
    const own = await createSpendDecisionClient({
      url: `${api}/spend-decisions`,
      fetch: desk.fetch,
    }).create({ threadId, questionId: question.id, decision: "yes" });

    // An agent may not decide for the person it asked.
    expect(own.kind).toBe("forbidden");

    const waiting = worked(desk, "developer");
    const person = await signedIn({ issuer, name: "developer", role: "person" });
    const given = await createSpendDecisionClient({
      url: `${api}/spend-decisions`,
      fetch: person,
    }).create({ threadId, questionId: question.id, decision: "yes", limit: 180 });

    expect(given.kind).toBe("created");
    expect(await waiting).toMatchObject({ decision: "yes", limit: 180, author: "developer" });
    // A second start, by a process that remembers nothing.
    expect(await worked(await deskFor({ api, issuer, name: "buyer" }), "developer")).toMatchObject({
      limit: 180,
    });

    const questions = await createQuestionClient({
      url: `${api}/questions`,
      fetch: person,
    }).list();
    const pickups = await createPickupClient({ url: `${api}/pickups`, fetch: person }).list();
    const messages = await createMessageClient({ url: `${api}/messages`, fetch: person }).list();

    expect(messages).toMatchObject({ kind: "ok", page: { total: 1 } });
    expect(questions).toMatchObject({ kind: "ok", page: { total: 1 } });
    expect(pickups).toMatchObject({
      kind: "ok",
      page: { total: 1, items: [{ questionId: question.id, author: "buyer" }] },
    });
  });

  it("waits out a service that is not up yet, and says so once", async () => {
    const { api, issuer } = await staged();
    const log = vi.fn<(said: string) => void>();
    const desk = await deskFor({
      api: await troubled(api, 404, 503, "pass"),
      issuer,
      name: "buyer",
      log,
    });

    expect(await desk.thread("Wick for January", ["developer"])).toMatchObject({ owner: "buyer" });
    expect(log.mock.calls).toEqual([
      ["Opening a thread: the service answered 404. Asking again every 3 seconds."],
    ]);
  });

  it("stops at a service that is up and failing, and at a sign-in that is no longer taken", async () => {
    const { api, issuer } = await staged();
    const failing = await deskFor({ api: await troubled(api, 500), issuer, name: "buyer" });

    await expect(failing.thread("Wick", ["developer"])).rejects.toThrow(/was refused: .*500/);

    // Signed in, and then given no other token by a provider that is there.
    const refusing = await deskFor({
      api: await troubled(api, 401),
      issuer: await troubled(issuer, "pass", "pass", 400),
      name: "buyer",
    });

    await expect(refusing.thread("Wick", ["developer"])).rejects.toThrow(
      /was refused: .*unauthenticated/,
    );
  });

  it("answers another agent as a person would, once however often it is started", async () => {
    const { api, issuer } = await staged();
    const books = await deskFor({ api, issuer, name: "books" });
    const { id: threadId } = await books.thread("Invoice 7802", ["buyer"]);
    const title = "What does invoice 7802 say?";
    const invoiceReadings: ReplyKind<InvoiceReadingWire, InvoiceReadingBody> = {
      path: "invoice-readings",
      client: createInvoiceReadingClient,
    };
    const given = async (): Promise<InvoiceReadingWire> =>
      (await deskFor({ api, issuer, name: "buyer" })).reply(
        invoiceReadings,
        { by: "books", title },
        (keys): InvoiceReadingBody => ({
          ...keys,
          supplier: "Tallow & Reed Labels",
          invoiceNumber: "7802",
          issuedOn: "2026-12-18",
          dueOn: "2027-01-17",
          currency: "GBP",
          lines: [{ what: "600 jar labels", amount: 72 }],
          tax: 14.4,
        }),
      );
    const waiting = books.ask(invoiceReadings, { threadId, title });
    const first = await given();

    expect(await waiting).toMatchObject({ id: first.id, author: "buyer", tax: 14.4 });
    expect((await given()).id).toBe(first.id);
  });

  it("stops, saying what was refused, where asking again would be refused again", async () => {
    const { api, issuer } = await staged();
    const desk = await deskFor({ api, issuer, name: "buyer" });

    await expect(desk.thread("", ["developer"])).rejects.toThrow(/^Opening a thread was refused: /);
  });
});
