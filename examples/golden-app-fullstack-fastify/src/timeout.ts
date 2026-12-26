import type { IncomingMessage, Server, ServerResponse } from "node:http";

// How long one request may take: `REQUEST_TIMEOUT_SECONDS`, 30 unless it is
// set (`src/settings.ts`). This file is the project's own.
//
// One setting, kept by two things, because a request can be late in two
// places and no one of them sees both.
//
// Node's own server keeps the first: how long a request takes to ARRIVE. It
// is told, in `limitsOf` below, that a request's header lines have that long
// (a minute at most), and the whole of it, body and all, the same. A request
// that has not arrived by then is answered 408 and its connection is closed.
//
// `answeredWithin` keeps the second: how long a request that HAS arrived
// waits for its answer to begin. Node has no limit on that. The time is
// counted from the moment the header lines are all there, which is when Node
// hands the request over, and everything a handler waits for is inside it: a
// query, the identity provider's keys. A request with no answer begun by
// then is answered
//
//     HTTP/1.1 408 Request Timeout
//     Connection: close
//
// with no body, and its connection is closed. Those are, to the byte, what
// Node's own server answers a request it gave up waiting for (under Fastify
// that one answer is Fastify's: the same status, with a line of JSON, and no
// `Connection: close` though the connection is closed all the same). The
// Rust service this project could have been created as answers the same
// under the same setting: 408, no body, `Connection: close`. (Its answer
// carries a `Date` and a `Content-Length: 0` besides, which its HTTP library
// writes on every answer.)
//
// A third thing is neither of those, and is in `closing` below: what becomes
// of a connection whose request was answered before its body had been read.
// It is closed with the answer, which says so.
//
// And a fourth is how a server that has been told to stop gets to the end
// of it, which Node's own `close` does not promise: `stoppedWithin`, at the
// bottom.
//
// A handler that was still reading a body when its request ran out of time
// is told that this is why it gets no more of it (`outOfTime`): the read
// fails with an error whose `code` is `ETIMEDOUT`, and the generated routes
// answer that 408, which is what goes on record. It is what whoever sent
// the request was told.
//
// What this does not do, and cannot:
//
// - It does not stop the work. Nothing in Node can take a handler back once
//   it has started, so a query that was running goes on running, a change it
//   makes is made, and the record of who changed what says how it ended. Only
//   its answer goes nowhere. A client that hangs up stops nothing either.
//   (The Rust service is written to do the same: it runs a request's work as
//   a task of its own.) So a caller answered 408 does not know whether what
//   they asked for happened, and should ask before sending it again.
// - It does not cut an answer short. One that has begun is left to finish.
// - It does not time a connection that was upgraded (a WebSocket). A server
//   given an `upgrade` listener takes those out of Node's hands and out of
//   these limits with them; this project has none.
//
// And it is not a limit on how many requests are in flight at once. How much
// a server takes on is bounded where its memory and its processor are: the
// limits of the container it runs in (`deploy/kubernetes/base/api.yaml`), and
// the number of connections the database's pool will open.

/** The longest Node is told to wait for a request's header lines: its own default. */
const HEADERS_AT_MOST = 60_000;

/** What Node's server is told, as the options it is made with. */
export type Limits = Readonly<{
  requestTimeout: number;
  headersTimeout: number;
  connectionsCheckingInterval: number;
}>;

/**
 * What Node's own server is told of how long a request may take to arrive.
 *
 * - `requestTimeout`: the whole request, header lines and body. Node's own
 *   default is five minutes.
 * - `headersTimeout`: the header lines alone. Never more than the whole, and
 *   never more than Node's own minute. It has to be said: Node works it out
 *   from `requestTimeout` only when the server is made, and a server whose
 *   `requestTimeout` is 0 has no limit on its header lines at all.
 * - `connectionsCheckingInterval`: Node does not time each connection. It
 *   looks at all of them every so often, half a minute by default, and that
 *   is how late it can be. A tenth of the limit here, and no less than a
 *   second: a request given 30 seconds is gone by 33.
 */
export const limitsOf = (milliseconds: number): Limits => ({
  requestTimeout: milliseconds,
  headersTimeout: Math.min(milliseconds, HEADERS_AT_MOST),
  connectionsCheckingInterval: Math.min(30_000, Math.max(1_000, Math.floor(milliseconds / 10))),
});

/** What Node itself answers a request it gave up waiting for. */
const TIMED_OUT = "HTTP/1.1 408 Request Timeout\r\nConnection: close\r\n\r\n";

/**
 * What reading a request's body fails with once the request is out of time.
 * The generated routes look for the code and nothing else, on whatever a read
 * failed with or on anything that names as its cause, so that this file and
 * those need no type in common. The Rust service does the same with an I/O
 * error of the kind `TimedOut`.
 */
const outOfTime = (): Error =>
  Object.assign(
    new Error("The time this request was given ran out before its body had been read."),
    {
      code: "ETIMEDOUT",
    },
  );

/** The code of the error Node closes a connection with when a request took too long to arrive. */
const NODE_GAVE_UP = "ERR_HTTP_REQUEST_TIMEOUT";

/**
 * A listener for a Node server's `request` event that gives each request so
 * long to be answered. Listed before the framework's own (`prependListener`),
 * so that the time starts when Node hands the request over and not after some
 * of it has been spent.
 *
 * The answer is written to the connection and not through `response`. What
 * the framework is still doing with this request will, when it is done, write
 * to `response` as if nothing had happened, and to a response something else
 * had already ended that is an error in every framework, each in its own way.
 * Written to a connection that is closed, it is dropped without a word.
 *
 * Whichever clock gives up on a request, this one or Node's own, what is
 * still reading its body is told why: the request is ended with `outOfTime`.
 * Left to Node it ends as one whose client hung up, which a route can only
 * take for a body that was not JSON, and put on record as that.
 */
export const answeredWithin =
  (milliseconds: number) =>
  (request: IncomingMessage, response: ServerResponse): void => {
    const giveUp = (): void => {
      // An answer on its way is nobody's to interrupt: half of one followed
      // by a second status line is not an answer at all.
      if (response.headersSent) return;

      request.socket.write(TIMED_OUT);
      // Once that is written, and not before: destroyed at once, the
      // connection could go before the answer does.
      request.socket.destroySoon();
      // And once the connection is closed, which the line above arranged for
      // the same moment and ahead of this: ended while its connection is
      // open, a request closes it there and then, answer or no answer. A
      // body nobody had read yet is not read after this either, though every
      // byte of it had arrived.
      request.socket.once("finish", () => request.destroy(outOfTime()));
    };
    // Node's own clock, when that is the one that gives up: it closes the
    // connection with an error that says so. Only the request still arriving
    // is the one it gave up on; one ahead of it on the connection is whole.
    const cut = (cause: unknown): void => {
      if (
        !request.complete &&
        typeof cause === "object" &&
        cause !== null &&
        "code" in cause &&
        cause.code === NODE_GAVE_UP
      ) {
        request.destroy(outOfTime());
      }
    };

    request.socket.once("error", cut);
    const timer = setTimeout(() => {
      // A client may send a second request before the first is answered, on
      // the same connection. Node hands both over at once and sends the
      // answers in order, and until the one ahead has been sent whole this
      // response has no connection of its own (`socket` is null). The
      // connection is the other answer's until then, and bytes written to it
      // now would land in the middle of that answer. So this waits its turn.
      if (response.socket === null) {
        response.once("socket", giveUp);
        return;
      }

      giveUp();
    }, milliseconds);

    // Answered, or the client gone: either way there is nothing left to time.
    response.once("close", () => {
      clearTimeout(timer);
      request.socket.off("error", cut);
    });
  };

/** Whether a request says it comes with a body. */
const bringsBody = (request: IncomingMessage): boolean =>
  request.headers["transfer-encoding"] !== undefined ||
  Number(request.headers["content-length"] ?? 0) !== 0;

/**
 * A listener for a Node server's `request` event that says how each answer
 * leaves its connection: open for the next request, or closed.
 *
 * Closed, when the answer begins before the request's body has been read to
 * its end. A caller who may not write is answered before their body is read,
 * and so is one whose key names no record, or whose body is over the limit.
 * (Under Express that last one is not: it reads a body over the limit to its
 * end before it says so, the answer comes after the body, and the connection
 * is kept, which is as safe as closing it.)
 * What is left of such a body is still on its way, or sitting unread, on a
 * connection the client will send its next request down. Kept open, that
 * connection is two things nobody wants: one a client can hold for as long as
 * it goes on sending (on some versions of Node, with no limit at all), and
 * one on which whatever is written later is read by the client as the answer
 * to its next request. That includes the 408 Node writes when it gives up on
 * the body, and through a proxy that shares its connections it is somebody
 * else's request that gets it.
 *
 * So the answer says `Connection: close`, and Node closes the connection once
 * the answer is written. Nothing is written on it after that. The Rust
 * service this project could have been created as does the same.
 *
 * What that costs was measured, 200 requests of each kind and twenty at a
 * time, and is this:
 *
 * - A caller refused while still sending a large body may not hear the
 *   refusal. The connection is closed with bytes on it nobody read, which a
 *   machine may turn into a reset, and a reset can overtake the answer. At
 *   100 kB and under every answer was the right one. Above that a 401 or a
 *   413 asked for directly was now and then a reset. Asked for through the
 *   front of an app (`pass`, in its `src/front.ts`), which has no answer to
 *   hand back when its upload fails, it was often the front's own 502: at
 *   1 MB the refusal itself came back 9 times of 200. Nothing is carried
 *   out either way.
 *
 *   What it buys is everybody else's answers. Kept open, such a connection
 *   goes back to the front for the next caller's request with the rest of
 *   an upload still arriving on it: of 200 requests sent beside those
 *   uploads, 99 to 132 were answered 502, and one was handed an answer
 *   meant for another. Closed, 198 to 200 of the 200 are answered rightly
 *   and no answer goes astray.
 * - A large answer begun before the body is read is cut short the same way:
 *   5 MB sent to a client that was still sending arrived whole 4 to 16
 *   times of 20. No route here answers like that. One that is added might,
 *   and should read its request's body first.
 * - It goes by the body and not by the method: a HEAD, an OPTIONS or a
 *   DELETE that brings a body is closed on too. And a request sent behind a
 *   body nobody read, on the same connection and without waiting for the
 *   answer, is dropped with the rest of that body.
 *
 * It is settled before anything is known of the answer: every request that
 * brings a body starts out as one whose answer closes, and stops being one
 * when its body has been read to the end (`end`), which is what a handler
 * that reads it does before it answers. There is nothing in Node to ask at
 * the moment an answer begins.
 *
 * And it is settled where Node itself settles it (`shouldKeepAlive`, which
 * Node sets from what the client asked for and reads when it writes an
 * answer's first lines), and not by setting the header. A header that is set
 * and then taken back is one Node leaves out altogether, and with it the
 * `Keep-Alive: timeout=…` that tells a client how long this server keeps a
 * connection nobody is using. A client that pools its connections goes by
 * that, and without it sends a request down one this server is closing.
 *
 * Closed too, when the server has been told to leave (`leaving`): a client
 * that keeps its connections open then makes its next one, to a server that
 * is staying.
 */
export const closing =
  (leaving: AbortSignal) =>
  (request: IncomingMessage, response: ServerResponse): void => {
    if (leaving.aborted) response.setHeader("Connection", "close");
    // Nothing to settle: every answer closes already, or no body is on its
    // way that an answer could come before.
    if (leaving.aborted || !bringsBody(request)) return;

    const asked = response.shouldKeepAlive;

    // Node's own, and so written to: there is no other way to tell it.
    Object.assign(response, { shouldKeepAlive: false });
    request.once("end", () => {
      // Read whole, with no answer begun: the connection is as good as one
      // that brought no body, and is kept if the client asked for that. (An
      // answer that has begun has said what it said.)
      if (!response.headersSent) Object.assign(response, { shouldKeepAlive: asked });
    });
  };

/**
 * How `server` is stopped, so that stopping ends. What is returned stops it:
 * no more connections are taken, and the promise resolves when every one
 * there was has closed.
 *
 * Left to Node, that can be never. Its `close` stops listening, closes the
 * connections nothing has been asked on, and waits for the rest. It also
 * stops the check that keeps `limitsOf`, there and then, so a client that
 * has sent half of a request's header lines is waited for with no limit at
 * all, and so (on Node 22) is one that has connected and sent nothing. What
 * Node leaves open is closed here, in two steps:
 *
 * - When nothing that was handed over is still being answered, every
 *   connection left is closed as it is. All that can be left by then is a
 *   client that has not finished asking, and that is not waited for.
 * - When `milliseconds` and a tenth more have passed, every connection left
 *   is closed, whatever is on it. Each request handed over before the stop
 *   has been answered by then, the late ones 408 (`answeredWithin`). So what
 *   is cut off is an answer its client is not reading, or a request that
 *   finished arriving after the stop and has had less than its time. Its
 *   work is not cut off with it, as no work is: see the top of this file.
 *
 * The Rust service this project could have been created as stops the same
 * way (`src/listen.rs`).
 *
 * What is being answered is counted from the first request on, so this is
 * called when the server is made and not when it is stopped. A request is
 * being answered from the moment Node hands it over until its answer has
 * been written or its connection has gone, and the connection is listened
 * to as well as the answer: an answer still waiting its turn behind another
 * on the same connection is not always told when that connection goes.
 */
export const stoppedWithin = (server: Server, milliseconds: number): (() => Promise<void>) => {
  const answering = new Set<ServerResponse>();
  const told = new AbortController();
  // Asked when the stop begins and each time an answer ends.
  const cut = (): void => {
    if (told.signal.aborted && answering.size === 0) server.closeAllConnections();
  };

  server.prependListener("request", (request: IncomingMessage, response: ServerResponse) => {
    const over = (): void => {
      request.socket.off("close", over);
      answering.delete(response);
      cut();
    };

    answering.add(response);
    response.once("close", over);
    request.socket.once("close", over);
  });

  return () =>
    new Promise<void>((stopped) => {
      const last = setTimeout(
        () => server.closeAllConnections(),
        milliseconds + limitsOf(milliseconds).connectionsCheckingInterval,
      );

      told.abort();
      // Resolved either way: a server stopped twice says the second time
      // that it is not running, which is what was asked of it.
      server.close(() => {
        clearTimeout(last);
        stopped();
      });
      cut();
    });
};
