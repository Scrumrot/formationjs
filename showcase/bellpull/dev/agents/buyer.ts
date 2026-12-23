import { createInvoiceReadingClient } from "../../src/resources/invoice-readings/client";
import type {
  InvoiceReadingBody,
  InvoiceReadingWire,
} from "../../src/resources/invoice-readings/client";
import { createSpendDecisionClient } from "../../src/resources/spend-decisions/client";
import type { SpendDecisionWire } from "../../src/resources/spend-decisions/client";
import { deskFor, logOf } from "./ask";
import type { AnswerKind, ReplyKind } from "./ask";
import { settingsFrom } from "./settings";

// buyer orders what a small candle workshop runs out of. It is a fixed script
// with no model behind it: what is shown here is how an agent waits for a
// person, and not how one thinks. The workshop and everything in it is made up.
//
// It answers a question as well: books asks it what an invoice says. An agent
// answers through the same route as a person's form, and is held to the same
// checks.

const NAME = "buyer";
const PRICE = 214;

const spendDecisions: AnswerKind<SpendDecisionWire> = {
  path: "spend-decisions",
  client: createSpendDecisionClient,
};

const invoiceReadings: ReplyKind<InvoiceReadingWire, InvoiceReadingBody> = {
  path: "invoice-readings",
  client: createInvoiceReadingClient,
};

/**
 * What buyer does about an answer, and says it did. No `default`: a word added
 * to `decision` in schemas/spend-decision.json stops this compiling until buyer
 * is told what to do about it.
 */
const acted = ({ decision, limit }: SpendDecisionWire): string => {
  switch (decision) {
    case "yes":
      return limit === undefined || limit >= PRICE
        ? `Ordered, for ${PRICE} pounds. Here on 14 January.`
        : `Ordered, up to ${limit} pounds. Here on 14 January.`;
    case "no":
      return "Not ordered. We have wick until about 20 January.";
    case "not-yet":
      return "Not ordered yet. The price holds until 8 January.";
  }
};

const log = logOf(NAME);
const { api, issuer, person } = settingsFrom(process.env);
const desk = await deskFor({ api, issuer, name: NAME });

// Beside the rest and not before it: books may not be there yet, and the wick
// does not wait for it. It is waited for at the end.
const read = desk.reply(
  invoiceReadings,
  { by: "books", title: "What does invoice 7802 say?" },
  (given): InvoiceReadingBody => ({
    ...given,
    supplier: "Tallow & Reed Labels",
    invoiceNumber: "7802",
    issuedOn: "2026-12-18",
    dueOn: "2027-01-17",
    currency: "GBP",
    lines: [
      { what: "600 jar labels", amount: 72 },
      { what: "Delivery", amount: 6.5 },
    ],
    tax: 15.7,
  }),
);
const { id: threadId } = await desk.thread("Wick for January", [person]);

await desk.say(threadId, "We are down to six reels of wick. That is about two weeks of candles.");

const order = {
  threadId,
  title: "May I order wick for January?",
  details: "The same wick as last time, from the same supplier.",
  facts: [
    { name: "Supplier", value: "Harrowdown Wick Works" },
    { name: "Amount", value: "40 reels" },
    { name: "Price", value: `${PRICE} pounds` },
    { name: "Price holds until", value: "8 January" },
  ],
};
const question = await desk.put(spendDecisions, order);

log(`Asked: ${question.title}`);

// Tried on purpose, to show that it is the service that says no: only somebody
// who signed in as a person may decide what is spent.
const own = await createSpendDecisionClient({
  url: `${api}/spend-decisions`,
  fetch: desk.fetch,
}).create({ threadId, questionId: question.id, decision: "yes" });

log(
  own.kind === "forbidden"
    ? "Tried to answer its own question and got 403."
    : `Tried to answer its own question and got "${own.kind}", which should have been a 403.`,
);
log(`Waiting for ${person}.`);

// The same question: it is found by its title and not asked twice.
const answer = await desk.ask(spendDecisions, order);
const did = acted(answer);

log(`${answer.author} answered "${answer.decision}". ${did}`);
await desk.say(threadId, did);
await read;
