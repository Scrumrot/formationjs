import { createLateOrderChoiceClient } from "../../src/resources/late-order-choices/client";
import type { LateOrderChoiceWire } from "../../src/resources/late-order-choices/client";
import { deskFor, logOf } from "./ask";
import type { AnswerKind } from "./ask";
import { settingsFrom } from "./settings";

// dispatch sends out what the workshop makes. A fixed script, like buyer, and
// everything in it is made up. It asks twice: what to do about a late order,
// and then a kind of question the app has no form for when it starts, which is
// what `pnpm showcase:kind collection-window` is for.

const NAME = "dispatch";

const lateOrderChoices: AnswerKind<LateOrderChoiceWire> = {
  path: "late-order-choices",
  client: createLateOrderChoiceClient,
};

/** What dispatch reads of a collection window. */
type CollectionWindow = Readonly<{
  id: string;
  author: string;
  day: string;
  earliest: string;
  latest: string;
  gateCode?: string;
}>;

/**
 * There is no generated client to import: the resource is not in this project
 * until somebody adds it. The generated clients differ in their types alone, so
 * another kind's is pointed at it, and that is why what it reads is claimed here
 * and not checked.
 */
const collectionWindows: AnswerKind<CollectionWindow> = {
  path: "collection-windows",
  client: createLateOrderChoiceClient as unknown as AnswerKind<CollectionWindow>["client"],
};

/** What was done with the order. No `default`: see `acted` in buyer.ts. */
const done = (choice: LateOrderChoiceWire["choice"]): string => {
  switch (choice) {
    case "hold":
      return "Order 2208 stays here until all 48 are ready. It leaves on 9 January.";
    case "split":
      return "30 candles leave today. The other 18 follow on 9 January.";
    case "reroute":
      return "Order 2208 goes with another carrier on 8 January and arrives a day sooner.";
    case "refund":
      return "Order 2208 is cancelled and the money is on its way back.";
  }
};

const acted = ({ choice, tellCustomer, note }: LateOrderChoiceWire): string =>
  [
    done(choice),
    tellCustomer !== true
      ? "I have not written to the customer."
      : note === undefined
        ? "I have written to the customer."
        : `I have written to the customer and said: ${note}`,
  ].join(" ");

// A day has no time zone, so it is read and written in one: anywhere west of
// Greenwich it would otherwise be the day before.
const weekday = Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

const log = logOf(NAME);
const { api, issuer, person } = settingsFrom(process.env);
const desk = await deskFor({ api, issuer, name: NAME });
const { id: threadId } = await desk.thread("Order 2208", [person]);

await desk.say(threadId, "Order 2208 was to leave on 6 January. It will not be ready.");
log(`Asking what to do with order 2208. Waiting for ${person}.`);

const choice = await desk.ask(lateOrderChoices, {
  threadId,
  title: "Order 2208 will be late. What should I do?",
  facts: [
    { name: "Customer", value: "Wrenfold Tea Rooms" },
    { name: "Ordered", value: "48 pillar candles" },
    { name: "Ready now", value: "30" },
    { name: "All ready on", value: "9 January" },
  ],
});
const did = acted(choice);

log(`${choice.author} answered "${choice.choice}". ${did}`);
await desk.say(threadId, did);
log("Asking when the driver may come.");

const slot = await desk.ask(collectionWindows, {
  threadId,
  title: "When may the driver come for this week's parcels?",
  details: "The carrier wants a day and two times before it sends anybody.",
});
const booked = `Driver booked for ${weekday.format(Date.parse(slot.day))}, ${slot.earliest} to ${slot.latest}.${
  slot.gateCode === undefined ? "" : " They have the gate code."
}`;

log(`${slot.author} answered. ${booked}`);
await desk.say(threadId, booked);
