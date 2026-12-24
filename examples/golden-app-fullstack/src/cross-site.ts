import type { EventEmitter } from "node:events";
import type { RequestListener } from "node:http";

// A write from another site is refused. This file is the project's own. It
// is the rule, and whatever a browser's request reaches first keeps it: a
// service where it takes its connections (its `listen` module), and what
// serves an app in front of one (`src/front.ts`), each where the project
// has it.
//
// A page on any site can have a browser send a request to an address it
// knows: a form, or a request whose answer it does not read (`fetch` with
// `mode: "no-cors"`). The browser sends it with whatever it holds for that
// address. A certificate, where a proxy in front asks for one, and it is
// shown for a request whichever page had the request sent. A cookie, in a
// project that comes to keep a session in one. So what arrives says it is
// from somebody the service knows, and that person never asked for it.
//
// A browser also says, on every such request, where it comes from, in
// headers no page can write or take off:
//
//   Sec-Fetch-Site   how the page that sent the request stands to the
//                    address it was sent to: `same-origin`, `same-site`,
//                    `cross-site`, or `none` for a request no page sent
//                    (an address typed, a bookmark). Every browser current
//                    since 2023 sends it to an address it reached over
//                    HTTPS, and to this machine by name or by number
//   Origin           the sending page's origin, on every request that is
//                    not a GET or a HEAD. Older than the first, and sent
//                    over plain HTTP too
//
// So the rule, for a request by a method that changes something (every
// method but GET, HEAD and OPTIONS):
//
//   1. It says `Sec-Fetch-Site`: it goes on where that is `same-origin` or
//      `none`, and is refused for anything else.
//   2. It does not, and says `Origin`: it goes on where that origin's host
//      is the host the request is addressed to (`Host`), and is refused
//      where it is not.
//   3. It says neither: it was not sent by a browser, and goes on. A program
//      is not what this is about: nothing has a program send a request for
//      a page, with somebody else's certificate.
//
// It is the rule Go's standard library settled on (`CrossOriginProtection`,
// in net/http), and the reasons are the ones written up for that.
//
// What is refused is answered 403, with a sentence, and nothing behind this
// is asked: no route, no reading of who is calling, no body.
//
// Four things that might be asked of it:
//
// - `same-site` is refused. A page on a sibling of this site's name
//   (`other.example.gov` to `app.example.gov`) is somebody else's page, and
//   whoever holds one such name does not thereby write here.
// - A header that arrived twice is not one answer. Two `Sec-Fetch-Site`
//   lines, or two `Origin` or two `Host` where those are what is gone by,
//   and the request is refused: a browser writes each once.
// - The second step goes by the host and not by the whole origin, because
//   what listens here does not know how a browser reached it: behind a load
//   balancer that speaks HTTPS, this is asked over plain HTTP, and the only
//   word of that is a header (`X-Forwarded-Proto`) that is as good as
//   whoever wrote it. So `http://` and `https://` of the same host are both
//   this host. What that lets through is a page served over plain HTTP from
//   this very name writing to it over HTTPS, in a browser too old for the
//   first step, which a site that is only ever reached over HTTPS and says
//   so (`Strict-Transport-Security`) does not have. It also means that what
//   stands in front has to hand on `Host` as the browser wrote it, which a
//   load balancer and an ingress do unless told otherwise: one that writes
//   its own has every write of such a browser refused here.
// - No setting turns this off, and there is no list of other origins that
//   may write. The app this project could have been created with asks under
//   its own origin (`/api`), so that there is none to list. A project that
//   comes to need one adds it here, by name: an `Origin` that is on the
//   list goes on, at both steps.
//
// This is one of two things that each refuse such a write. The other is the
// generated routes', which read a body as JSON only where its `Content-Type`
// says it is JSON: a type no page can have a browser send across sites
// without the browser asking first.
//
// The same rule is written once more, in Rust (`src/cross_site.rs`, in a
// project whose service is a Rust one), and the two are held to one list of
// cases: `test/cross-site.test.ts` here, `tests/cross_site.rs` there.

/**
 * The methods that ask and change nothing (RFC 9110, 9.2.1). A request by
 * any other is one that may change something, whatever its route does.
 */
const ONLY_ASKS: readonly string[] = ["GET", "HEAD", "OPTIONS"];

/**
 * What a browser says of a request it sends for a page of the very origin
 * the request goes to, and of one that no page had it send.
 */
const FROM_HERE: readonly string[] = ["same-origin", "none"];

/** How an origin begins, where it is one a browser reaches a server at. */
const SCHEMES: readonly string[] = ["http://", "https://"];

/**
 * Every value a request sent under one name, in the order they came, out of
 * its header lines as Node took them in (`rawHeaders`: a name, its value,
 * the next name). `name` is in lower case.
 */
const valuesOf = (raw: readonly string[], name: string): readonly string[] =>
  raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === name);

/**
 * A header's value with the letters A to Z in lower case, and nothing else
 * changed. Not `toLowerCase`, which also changes letters that no name of a
 * host is written with, and which the same rule in Rust would not change.
 */
const lowered = (value: string): string =>
  value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());

/**
 * Whether an origin is the one a request is addressed to: `http://` or
 * `https://` and then the host, letter for letter but for the case of the
 * letters A to Z. An origin is written by a browser with no path and with a
 * port only where the address has one, and so is `Host`, so the two are
 * compared as they were sent. `null`, which a browser writes for a page it
 * will not name, is no host.
 */
const isHere = (origin: string, host: string): boolean =>
  host !== "" && SCHEMES.some((scheme) => lowered(origin) === `${scheme}${lowered(host)}`);

/**
 * Whether a request is a write that a browser says a page of another site
 * had it send: the rule at the top of this file. `method` is the request's
 * own, as it was sent, and `raw` its header lines as they arrived.
 */
export const fromElsewhere = (method: string, raw: readonly string[]): boolean => {
  const said = valuesOf(raw, "sec-fetch-site");
  const origins = valuesOf(raw, "origin");
  const hosts = valuesOf(raw, "host");
  const [site = ""] = said;
  const [origin = ""] = origins;
  const [host = ""] = hosts;

  return ONLY_ASKS.includes(method)
    ? false
    : said.length > 0
      ? !(said.length === 1 && FROM_HERE.includes(site))
      : origins.length > 0 && !(origins.length === 1 && hosts.length === 1 && isHere(origin, host));
};

/** What such a write is answered with. */
export const REFUSED_STATUS = 403;

/**
 * And what the answer says, as JSON. `error` is for a program, and is the
 * same word wherever this rule is kept. `message` is for whoever reads the
 * answer.
 */
export const REFUSED = {
  error: "cross_site",
  message:
    "A browser sent this request for a page of another site, and it would change something here. A write is taken from this app's own pages, and from a program that is no browser.",
} as const;

/**
 * `answering`, with the rule ahead of it: a write from another site is
 * answered here, and `answering` never hears of it. Every other request is
 * handed on as it came.
 */
export const fromHereOnly =
  (answering: RequestListener): RequestListener =>
  (request, response) => {
    if (!fromElsewhere(request.method ?? "", request.rawHeaders)) {
      answering(request, response);

      return;
    }

    const said = JSON.stringify(REFUSED);

    response.writeHead(REFUSED_STATUS, {
      "content-type": "application/json; charset=utf-8",
      // Never kept: it is an answer to one request, about that request.
      "cache-control": "no-store",
      "content-length": Buffer.byteLength(said),
    });
    response.end(said);
  };

/**
 * Puts the rule ahead of everything `server` answers with. For a server
 * that some framework made, or was handed its listener by: what it listens
 * with is taken off and put back behind the rule, so that a request the
 * rule refuses reaches nothing of the framework's.
 *
 * Called as soon as there is a server, and before anything is listed ahead
 * of the framework's own listener (`prependListener`, in a service's
 * `listen` module): those are about a request's time and its connection,
 * they answer nothing, and they go on being asked first, of a request that
 * is refused here as of any other.
 */
export const refusingElsewhere = (server: EventEmitter): void => {
  // Whatever listens, as Node holds it: each is called as Node would have
  // called it, with the server it was listed on.
  const answering = server.listeners("request");

  server.removeAllListeners("request");
  server.on(
    "request",
    fromHereOnly((request, response) => {
      answering.forEach((answer) => {
        Reflect.apply(answer, server, [request, response]);
      });
    }),
  );
};
