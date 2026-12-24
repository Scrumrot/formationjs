import { createInvoiceReadingClient } from "../../src/resources/invoice-readings/client";
import type { InvoiceReadingWire } from "../../src/resources/invoice-readings/client";
import { deskFor, logOf } from "./ask";
import type { AnswerKind, Asked } from "./ask";
import { settingsFrom } from "./settings";

// books enters the workshop's invoices, and asks about those it cannot read. A
// fixed script, like buyer, and everything in it is made up. It asks two at
// once: a person about one, and buyer about the other. The question and the
// answer are the same kind whoever gives it.

const NAME = "books";

const invoiceReadings: AnswerKind<InvoiceReadingWire> = {
  path: "invoice-readings",
  client: createInvoiceReadingClient,
};

// A day has no time zone, so it is read and written in one.
const day = Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });

const entered = ({ lines, tax, currency, dueOn, supplier }: InvoiceReadingWire): string => {
  const total = lines.reduce((sum, { amount }) => sum + amount, tax);
  const money = Intl.NumberFormat("en-GB", { style: "currency", currency }).format(total);

  return `Entered: ${money} to ${supplier}, tax included. I will pay it by ${day.format(Date.parse(dueOn))}.`;
};

const log = logOf(NAME);
const { api, issuer, person } = settingsFrom(process.env);
const desk = await deskFor({ api, issuer, name: NAME });

type Invoice = Omit<Asked, "threadId"> & Readonly<{ number: string; reader: string }>;

const readBy = async ({ number, reader, ...question }: Invoice): Promise<void> => {
  const { id: threadId } = await desk.thread(`Invoice ${number}`, [reader]);

  await desk.say(threadId, `Invoice ${number} came in, and I cannot read all of it.`);
  log(`Asking what invoice ${number} says. Waiting for ${reader}.`);

  const reading = await desk.ask(invoiceReadings, { ...question, threadId });
  const did = entered(reading);

  log(`${reading.author} read invoice ${number}. ${did}`);
  await desk.say(threadId, did);
};

await Promise.all([
  readBy({
    number: "7731",
    reader: person,
    title: "What does invoice 7731 say?",
    details:
      "The scan is dark and the right side is cut off. The paper is in the tray by the door.",
    facts: [
      { name: "From", value: "Dapple Lane Glass, I think" },
      { name: "About", value: "120 jars and the delivery" },
    ],
  }),
  // The thread has the two agents in it and nobody else. To a person who asks
  // for it, it is not there.
  readBy({
    number: "7802",
    reader: "buyer",
    title: "What does invoice 7802 say?",
    details: "You placed this order, so you may have the figures.",
  }),
]);
