import { createServer } from "node:http";

import { front, readBuiltApp, stoppedWithin } from "./front";
import { listeningFrom, sentOnFrom, speaksTo, told, unsaid, unusable } from "./front-settings";

// The entry point of the app once it is deployed: `node dist/web-server.js`,
// in a container of its own beside the service's. It serves what
// `npm run build` left in dist/web and hands everything under /api to the
// service. `src/front.ts` is how, and says why.
//
//   PORT           where to listen. Default 8080
//   HOST           the address to listen at, as numbers. Left unset, every
//                  address this machine has, which is what a container
//                  needs. 127.0.0.1 is this machine alone
//   API_URL        where the service is, from here. Default http://localhost:3000
//   API_PATIENCE   seconds the service is waited for. Default 30
//   DRAIN_SECONDS  how long to go on answering after being told to stop,
//                  in whole seconds. Default 0, which is to stop at once
//
// and whatever `src/front-settings.ts` reads, which is what the app is told
// and which of a request's headers the service is sent: the few it is known
// to read, what says who is calling in this project, and whatever
// API_FORWARD_HEADERS adds, with commas between. No other header of a
// request under /api gets past this process.
//
// Not used by `npm run dev`. To see the app as it will be deployed, build
// first. Then start the service in one terminal (the README says how), and
// this in another:
//
//   npm run build
//   npm run start:web           # http://localhost:8080

const BUILT = "dist/web";

// Where to listen and how long to take leaving (`listeningFrom`, in
// `src/front-settings.ts`). A PORT, a HOST or a DRAIN_SECONDS that cannot be
// what its name says stops the process here, with a line for each, as the
// service's own do.
//
// And which headers the service is sent (`sentOnFrom`, beside it). A name
// there that could never be sent on stops the process too: a header
// somebody asked for and the service never receives is found out here, when
// it is a line to read, and not later as a service that knows nobody.
//
// And what the page is told and may speak to (`unusable`, beside them): an
// origin in WEB_CONNECT that is not one would be written into every page's
// policy as it stands. All three are read before any is said, so that
// everything wrong is said at once.
const listening = listeningFrom(process.env);
const sending = sentOnFrom(process.env);
const refused = [
  ...[listening, sending].flatMap((read) => (read.kind === "invalid" ? read.problems : [])),
  ...unusable(process.env),
];

if (listening.kind === "invalid" || sending.kind === "invalid" || refused.length > 0) {
  refused.forEach((problem) => console.error(problem));
  process.exit(1);
}

const { port, host, drain } = listening;
const api = URL.parse(process.env["API_URL"] || "http://localhost:3000");

if (api === null || (api.protocol !== "http:" && api.protocol !== "https:")) {
  console.error(
    `API_URL is "${process.env["API_URL"] ?? ""}", which is not an address the service can be asked at. It looks like http://api:3000.`,
  );
  process.exit(1);
}

const built = readBuiltApp(BUILT);

if (built.kind === "unusable") {
  console.error(built.why);
  process.exit(1);
}

unsaid(process.env).forEach((line) => console.warn(line));

// How long the service is waited for, which is also how long a request in
// flight is given once this process has been told to stop.
const patience = Math.max(1, Number(process.env["API_PATIENCE"] ?? 30) || 30) * 1000;
const leaving = new AbortController();
const server = createServer(
  front({
    app: built.app,
    api,
    told: told(process.env),
    speaksTo: speaksTo(process.env),
    sendsOn: sending.names,
    patienceMs: patience,
    leaving: () => leaving.signal.aborted,
  }),
);

server.listen({ port, ...(host === undefined ? {} : { host }) }, () => {
  console.log(`The app is at http://localhost:${port}, with ${api.origin} behind /api`);
  // Said each time, so that what a deployment hands on is in its output and
  // not only in its settings: a header missing from this line is one the
  // service is never sent.
  console.log(
    `Of a request's headers, the service is sent ${sending.names.join(", ")} and no other.`,
  );
});

// Stopping ends: no more connections are taken, what is being answered has
// as long as the service is waited for, and nothing else is waited for at
// all (`stoppedWithin`, in `src/front.ts`). So from the signal to the end is
// DRAIN_SECONDS and then API_PATIENCE at the outside: 35 seconds with the 5
// `deploy/kubernetes/base/web.yaml` drains for, which is why that file gives
// the pod longer than that to stop.
const stopped = stoppedWithin(server, patience);
const stop = (): void => {
  void stopped().then(() => process.exit(0));
};

// It goes on answering for `drain` first, as the service does and for its
// reason: whatever sends requests here goes on sending for a moment after
// this process is told to stop.
process.on("SIGINT", stop);
process.once("SIGTERM", () => {
  leaving.abort();
  setTimeout(stop, drain);
});
