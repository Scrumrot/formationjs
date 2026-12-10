import { SENT_ONCE } from "./emit-headers.js";
import { ARRIVED_TYPE } from "./names.js";

/**
 * How a request arrived, as generated code holds it: which request it was, and
 * where it came from.
 *
 * An entry in the record of who did what used to say what was done, to which
 * record, by whom and with what answer, and nothing of where the request came
 * from or which request it was. The handlers could not say: they were handed a
 * caller, a key and a body, and knew nothing of the request those came in. So a
 * binding now makes one small value for each request that is put on record,
 * hands it to the handler last, and the handler writes it into the entry.
 *
 * Two kinds of thing are in it, and the whole point of its shape is that they
 * cannot be mistaken for each other.
 *
 * What the service knows for itself: an id it made for the request (`request`)
 * and the address at the other end of its own connection (`peer`). Neither is
 * read from anything a caller sent.
 *
 * And what the request's headers said (`claimed`): `X-Forwarded-For`, and an id
 * something in front gave the request. Behind a proxy that writes over what a
 * caller sent, that is the proxy's word. With no such proxy it is the caller's
 * own, and a caller can write anything there. So it is under a name that says
 * what it is, it is kept only where it is of the shape it should be, and
 * nothing generated decides anything from it: nobody is let in, kept out,
 * counted or slowed on its word. It is there to be read beside a proxy's own
 * log, by somebody who knows what stands in front of the service.
 *
 * The id is the service's own for the reason the address is: an id taken from
 * a header is an id a caller chose, and a caller who chose could give two
 * requests one id, or give theirs the id of somebody else's. It is sent back
 * as a header of the answer (`REQUEST_ID_HEADER`), so a caller's report, or
 * the log of a proxy that keeps response headers, can be joined to the entry.
 *
 * The bounds are declared here once and are the Rust output's too
 * (`@formationjs/api-axum` takes them from this module), since the two write
 * the same line for the same request.
 */

/**
 * The header an answer names its request in. `X-Request-Id` because it is the
 * name the things that read one already look for: nothing standardises it,
 * and nothing else is as widely kept.
 */
export const REQUEST_ID_HEADER = "X-Request-Id";

/**
 * The headers `claimed` is read from, in lower case, which is how both outputs
 * ask for them. The third is what an AWS load balancer names a request by in
 * its own access log, and it is the only id such a balancer gives one: without
 * it, an entry behind one could be joined to that log by time and nothing
 * else. Fixed names and not a setting: three is all there are, each is read
 * the same way, and a setting would be one more thing for two projects to
 * differ in.
 */
export const FORWARDED_FOR_HEADER = "x-forwarded-for";
export const GIVEN_REQUEST_ID_HEADER = "x-request-id";
export const GIVEN_TRACE_ID_HEADER = "x-amzn-trace-id";

/**
 * The most addresses kept of an `X-Forwarded-For`, counted from its end.
 *
 * The header is read from the right, because that is the end proxies write
 * at. Each one a request passes adds the address it was reached from after
 * whatever arrived, so the right-most part is what the proxy nearest the
 * service saw, the one before it what the proxy before that saw, and so on
 * leftwards until the parts are no longer anything a proxy wrote: they are
 * what the caller sent. Nothing here can tell where that point is. What can
 * be said is which end to trust least, and that is the left.
 *
 * So what is kept is the run of addresses at the end: walking leftwards from
 * the last part, each that is an address, until one is not or this many are
 * kept. Whatever is to the left of that is not read at all. An earlier rule
 * kept the whole header or none of it, and that let a caller take away the
 * one address a proxy had vouched for, by sending something that was no
 * address, or a great deal of anything, ahead of it. Read from the end, what
 * a caller sends can only ever be to the left of what a proxy added, and
 * cannot change what is kept of that.
 *
 * A request may carry the header on more than one line, and every line is
 * read, in the order the lines arrived, as one list: joined with a comma, and
 * then read from its end like any other. RFC 9110 (section 5.3) says several
 * lines of one list field mean what one line of their values joined by commas
 * in that order means, and a proxy may add its address as a line of its own
 * after whatever arrived (HAProxy's `option forwardfor` does). An earlier rule
 * kept nothing of a request with two lines, since it was not known which a
 * proxy wrote, and behind such a proxy that let a caller take its address
 * off the record by sending a line of their own. Read as one list, what a
 * caller sends, on a line of its own or ahead on the same line, is to the
 * left of what a proxy added last. AWS's page on the headers its load
 * balancer adds says it appends the client's address to the header that
 * arrived, and says nothing of a request that arrives with more than one line
 * of it: nothing here leans on what it does then.
 *
 * Five, because that is more proxies than stand between a caller and a
 * service (a content network, a load balancer, an ingress and a front server
 * are four), and because something has to bound the line an entry is written
 * on: five of the longest parts kept, with `, ` between, are 273 characters.
 * Further left than the proxies there are, every part is the caller's own
 * word anyway.
 *
 * Nothing bounds the header's own length here, and nothing needs to. The
 * server has refused a request whose head is too long before a route sees it:
 * Node at 16,384 bytes for the whole head (`http.maxHeaderSize`, the same in
 * 22 and in 26), hyper 1.13 at 417,792 (the 8,192 + 100 * 4,096 its HTTP/1
 * reader will buffer). What is done with it is one pass at most: its lines
 * are joined, it is cut at its commas, and only the last five parts are
 * looked at.
 */
export const FORWARDED_FOR_KEPT = 5;

/**
 * The fewest and the most characters one address in an `X-Forwarded-For` is,
 * and what it is written in beside hex digits.
 *
 * The fewest is `::`. The longest an IPv6 address is written is 45 (one that
 * ends in an IPv4 address), and a proxy told to keep the caller's port writes
 * the address with it: `203.0.113.9:54321`, and for IPv6, where a colon would
 * not tell the port from the address, `[2001:db8::1]:54321`. So two brackets,
 * a colon and five digits more: 53. What is kept is kept as it was written,
 * port and brackets included, since which of them a proxy writes is the
 * proxy's to say and a reader of its log looks for the same text.
 *
 * The marks are a colon, a dot and the two brackets. None is a space, a quote,
 * a backslash or a comma. The closing bracket is written into a pattern with
 * a backslash before it, which is the one of them that needs it there.
 */
export const ADDRESS_AT_LEAST = 2;
export const ADDRESS_AT_MOST = 53;
export const ADDRESS_MARKS = ":.[]";

/**
 * The most characters an id something in front gave a request may be. A UUID
 * is 36, a W3C `traceparent` 55, and what an AWS load balancer writes
 * (`Self=1-…;Root=1-…`) about 80, so 128 holds each of them and not much more.
 * Of an `X-Amzn-Trace-Id` it bounds the fields kept from its start, and not
 * the header: see `TRACE_FIELD_MARKS`.
 */
export const GIVEN_ID_AT_MOST = 128;

/**
 * The characters such an id may be made of beside letters and digits. They
 * are what the ids above are written in. None is a space, a quote, a
 * backslash or a comma, and none is anything a reader of logs takes for the
 * end of a field or of a line.
 *
 * The hyphen is last on purpose, and no other of them means anything inside
 * the brackets of a pattern: the list is written into one as it stands.
 */
export const GIVEN_ID_MARKS = "+./:;=@_-";

/**
 * The marks one field of an `X-Amzn-Trace-Id` may hold beside letters and
 * digits: an id's, without the semicolon that parts the fields. The hyphen is
 * last, as it is there.
 *
 * `X-Request-Id` is one value, which whatever sets it writes over, and is
 * kept whole or not at all. An `X-Amzn-Trace-Id` is fields an AWS load
 * balancer adds to. AWS's page on request tracing says that where a request
 * arrives with the header, the balancer inserts a `Self` field, and its
 * examples put that field first with the caller's after it
 * (`Self=1-…;Root=1-…;CalledFrom=app`); where one arrives without it, the
 * balancer writes one of its own (`Root=1-…`). So read whole, a caller who
 * adds one long field, or one with a space in it, makes the header fail its
 * shape, and the id the balancer wrote, and keeps in its own log, is lost
 * from the entry.
 *
 * So it is read from its start, which is the end the balancer writes at: cut
 * at its semicolons, and each field kept that is one or more of these, for
 * as long as what is kept, joined with `;`, is `GIVEN_ID_AT_MOST` characters
 * or fewer. It stops at the first field that is not of that shape (an empty
 * one among them) or that would not fit. A header that was kept whole before
 * is kept exactly as before; one that is too long, or has an odd field, keeps
 * the fields it begins with. It must still have arrived on one line: two are
 * not a list here, and it is not known which a balancer wrote.
 *
 * With no load balancer in front, every field of it is the caller's own
 * word, as everything under `claimed` is.
 */
export const TRACE_FIELD_MARKS = GIVEN_ID_MARKS.replace(";", "");

/** The declaration of `Arrived`, for every module that declares it: a resource's handlers, and the app. */
export const arrivedType: readonly string[] = [
  "/**",
  " * How a request arrived: which request it was, and where it came from. Whatever",
  " * binds the handlers to a web framework makes one for each request that is put",
  " * on record, and it goes on record with what the request was answered.",
  " *",
  " * Two kinds of thing are in it, and they are kept apart. `request` and `peer`",
  " * are this service's own knowledge. `claimed` is what the request's headers",
  " * said, which is the word of whoever wrote them: a proxy in front, where there",
  " * is one that writes over what a caller sent, and otherwise the caller, who can",
  " * write anything there. Nothing may decide anything from `claimed`: it is on",
  " * record to be read beside a proxy's own log, and for nothing else.",
  " */",
  `export type ${ARRIVED_TYPE} = Readonly<{`,
  "/**",
  " * The id this service gave the request: a random UUID, made as the request",
  ` * arrived, and sent back as the \`${REQUEST_ID_HEADER}\` header of its answer. It is how`,
  " * an entry is joined to the other lines about the same request, and to what",
  " * a caller reports. It is unique and it is not a secret. It is never taken",
  " * from a header: a caller who chose it could give two requests one id.",
  " */",
  "request: string;",
  "/**",
  " * The address at the other end of the connection, as the server itself has",
  " * it and never as a header says. Behind a proxy that is the proxy's address.",
  " * An IPv4 address that came in over IPv6 is written as the IPv4 address it",
  " * is. Absent where whatever asked had no connection to name: a test that",
  " * asks the app in process, a runtime that hands over no socket. No address",
  " * is made up in its place.",
  " */",
  "peer?: string;",
  "/**",
  " * What the request's own headers said. Each part is there only where its",
  " * header said what such a header should, and is left out otherwise. An id",
  " * is read from a header that arrived exactly once, and `X-Forwarded-For`",
  " * from every line of it. None is ever a reason to refuse a request.",
  " */",
  "claimed?: Readonly<{",
  "/**",
  ` * The end of the request's \`X-Forwarded-For\`: the addresses it ends with, ${FORWARDED_FOR_KEPT} at`,
  " * most, in the order they arrived and with `, ` between. Every line of it",
  " * is read, in the order the lines arrived, as one list. A proxy adds the",
  " * address it was reached from to the end, so the right-most is what the",
  " * proxy nearest this service saw. Any to its left is only as good as the",
  " * proxy that passed it on. With no proxy in front, all of it is the caller's",
  " * own word.",
  " */",
  "forwardedFor?: string;",
  "/**",
  " * `X-Request-Id` as it arrived: an id something in front gave the request,",
  ` * ${GIVEN_ID_AT_MOST} characters at most. Given, and not made here: \`request\` is this`,
  " * service's.",
  " */",
  "requestId?: string;",
  "/**",
  " * The start of the request's `X-Amzn-Trace-Id`: the fields it begins with,",
  ` * as many as fit in ${GIVEN_ID_AT_MOST} characters with \`;\` between, up to the first that`,
  ` * is not 1 or more letters, digits or \`${TRACE_FIELD_MARKS.split("").join(" ")}\`. An AWS load balancer`,
  " * puts its own field first and keeps a caller's after it, so behind one what",
  " * is kept begins with what it names the request by in its own log, whatever",
  " * a caller added. With no load balancer in front, all of it is the caller's",
  " * own word.",
  " */",
  "traceId?: string;",
  "}>;",
  "}>;",
  "",
];

/** The name generated code calls the function below by. */
export const ARRIVAL_OF = "arrivalOf";

/** The import line the function below needs, for a module that declares it. */
export const arrivalImport = `import { randomUUID } from "node:crypto";`;

/**
 * The function that makes an `Arrived`, for a routes module. The same text
 * under every web framework, for the reason `sentOnce` is: what is read from a
 * request's headers, and what is refused of it, must not depend on which
 * framework is listening. A binding hands it two things its framework has:
 * the request's header lines as Node took them in (`rawHeaders`), and the
 * address at the other end of the connection.
 *
 * It is handed the lines, and not a way of reading a header, because it reads
 * them two ways. The id something in front gave the request is read as
 * `identify` reads a header, through `sentOnce`: once, and in plain text.
 * Where the request is said to have come from, and the trace id a load
 * balancer adds its field to, are read as they arrived, whatever bytes are in
 * them (`asItArrived`, below, says why those two headers are read differently
 * from every other): every line of the first, and the one line of the
 * second.
 *
 * It leans on `randomUUID` (`arrivalImport`), and on `sentOnce` and its
 * `HEADER_LINES`: a module that declares this declares those first.
 *
 * Nothing here is written with the pattern `sentOnce` tests a value against,
 * or with the line it counts a header's values on: the golden project plants
 * faults by replacing that text, and has to find it exactly once in a module.
 */
export const arrivalOf: readonly string[] = [
  "/**",
  " * The most addresses kept of an `X-Forwarded-For`, counted from its end. More",
  " * proxies than stand between a caller and a service, and what bounds the line",
  " * an entry is written on: five of the longest addresses there are, with `, `",
  " * between, are 273 characters.",
  " */",
  `const FORWARDED_FOR_KEPT = ${FORWARDED_FOR_KEPT};`,
  "",
  "/**",
  " * One part of an `X-Forwarded-For` that is an address, with any spaces beside",
  ` * it: ${ADDRESS_AT_LEAST} to ${ADDRESS_AT_MOST} characters of hex digits, colons, dots and square brackets.`,
  " * That is what an IPv4 or an IPv6 address is written in, and what one is",
  " * written in with a port after it, as a proxy told to keep the caller's port",
  " * writes it: `203.0.113.9:54321`, `[2001:db8::1]:54321`. Whether anybody has",
  " * such an address is not asked. What is kept out is everything else: a",
  " * quote, a word, a byte that is not plain text, whatever would read as more",
  " * than an address to something that reads the line it is written on.",
  " */",
  `const AN_ADDRESS = /^ *([0-9A-Fa-f${ADDRESS_MARKS.replace("]", "\\]")}]{${ADDRESS_AT_LEAST},${ADDRESS_AT_MOST}}) *$/;`,
  "",
  "/**",
  " * What the end of an `X-Forwarded-For` says: the addresses it ends with, in",
  " * the order they arrived, or nothing where it does not end with one.",
  " *",
  " * Read from the right, because that is the end proxies write at. Each adds",
  " * the address it was reached from after whatever arrived, so the right-most",
  " * part is what the proxy nearest this service saw, and anything to its left is",
  " * only as good as the proxy that passed it on. With no proxy in front, all of",
  " * it is the caller's own word. So the parts are walked leftwards from the",
  " * last: each that is an address is kept, until one is not or",
  " * `FORWARDED_FOR_KEPT` are. One that ends with a comma ends with a part that",
  " * is no address, and nothing of it is kept.",
  " *",
  " * It is handed every line of the header as one list: the lines joined with a",
  " * comma, in the order they arrived, which is what several lines of a list",
  " * mean (RFC 9110, section 5.3). A proxy may add its address as a line of its",
  " * own, after whatever arrived, and a caller's own line is then to the left",
  " * of it like anything else a caller sends.",
  " *",
  " * What is to the left of where that stops is never read. A caller can put",
  " * anything there, and as much of it as the server takes, without changing",
  " * what is kept of what a proxy wrote after it: a rule that asked the whole",
  " * header to be addresses let a caller take a proxy's address off the record",
  " * by sending something else ahead of it, and one that kept nothing of two",
  " * lines let them do it by sending a line.",
  " *",
  " * One pass over a header the server has already bounded: Node refuses a",
  " * request whose head is over 16,384 bytes (`http.maxHeaderSize`) before a",
  " * route sees it. It is cut at its commas, and only the last few parts are",
  " * looked at.",
  " */",
  "const nearest = (value: string): string | undefined => {",
  `const last = value.split(",").slice(-FORWARDED_FOR_KEPT).map((part) => AN_ADDRESS.exec(part)?.[1]);`,
  "// From just past the last of them that is no address: what is left is the",
  "// run of addresses the header ends with.",
  "const kept = last.slice(last.lastIndexOf(undefined) + 1);",
  "",
  `return kept.length === 0 ? undefined : kept.join(", ");`,
  "};",
  "",
  "/**",
  " * Every line a request sent under a name, as it arrived and whatever is in",
  " * it, in the order the lines came: none for a header that was not sent. None",
  ` * either, for every header of a request that arrived with \`HEADER_LINES\` lines or`,
  ` * more, as in \`${SENT_ONCE}\`: Node may have dropped some of those, and the last line`,
  " * of a name that is left may not be the last that arrived, which is the one a",
  " * proxy added.",
  " *",
  ` * It differs from \`${SENT_ONCE}\` in two things, and is for two headers. That one`,
  " * reads a header sent twice, and one whose value holds a byte that is not",
  " * plain text, as a header that was not sent, and for every header read",
  " * through it that is right: each either decides something (who is calling)",
  " * or is one value that whatever sets it writes over (an id a proxy gave the",
  " * request). `X-Forwarded-For` and `X-Amzn-Trace-Id` are neither. Each is",
  " * something a proxy adds to: an address at the end of the one, a field at",
  " * the start of the other. What a caller sent and what a proxy added are then",
  " * one line, and refusing the line for the caller's part throws away the",
  " * proxy's: a caller could take what a proxy vouched for off the record with",
  " * one byte. So the lines are taken as they came, and whoever reads them says",
  " * how many it reads. Node hands a byte above ASCII over as a character of",
  " * its own, which is no character an address or a field is written in: a",
  " * part that holds one is a part that is not kept, and the reading stops at",
  " * it like at any other.",
  " *",
  " * `name` is in lower case.",
  " */",
  "const asItArrived = (raw: readonly string[], name: string): readonly string[] =>",
  "raw.length < 2 * HEADER_LINES",
  "? raw.filter((_, at) => at % 2 === 1 && raw[at - 1]?.toLowerCase() === name)",
  ": [];",
  "",
  "/**",
  ` * An id as something in front may have given a request one: 1 to ${GIVEN_ID_AT_MOST}`,
  ` * characters, each a letter, a digit or one of \`${GIVEN_ID_MARKS.split("").join(" ")}\`.`,
  " * A UUID is that, and so is what an AWS load balancer writes. No space, no",
  " * quote, no backslash, and nothing a reader of logs takes for the end of a",
  " * field or of a line.",
  " */",
  `const GIVEN_ID = /^[0-9A-Za-z${GIVEN_ID_MARKS}]{1,${GIVEN_ID_AT_MOST}}$/;`,
  "",
  "/**",
  " * One field of an `X-Amzn-Trace-Id`, as it may be kept: 1 or more letters,",
  ` * digits or \`${TRACE_FIELD_MARKS.split("").join(" ")}\`. The marks an id is written in, without the`,
  " * semicolon that parts the fields.",
  " */",
  `const A_TRACE_FIELD = /^[0-9A-Za-z${TRACE_FIELD_MARKS}]+$/;`,
  "",
  "/**",
  " * What the start of an `X-Amzn-Trace-Id` says: the fields it begins with,",
  ` * joined with \`;\`, as many as are ${GIVEN_ID_AT_MOST} characters or fewer together, or nothing`,
  " * where its first field is not one that may be kept.",
  " *",
  " * Read from the left, because that is where an AWS load balancer writes: it",
  " * puts its own field ahead of whatever a caller sent, and keeps that after",
  " * it. So the fields are kept from the first, until one is not of an id's",
  " * shape (an empty one among them) or would take what is kept past its",
  " * bound. Whatever a caller added after the balancer's field is then cut off",
  " * where it stops fitting, and never costs the record the balancer's own: a",
  " * rule that kept the header whole or not at all let a caller take the id the",
  " * balancer wrote off the record by adding one long or odd field.",
  " *",
  ` * Only the first ${GIVEN_ID_AT_MOST + 1} characters are looked at, so that the work is bounded`,
  " * however long the header is. Nothing that could be kept is lost by that. A",
  ` * field the cut runs through is the last piece, and ends at character ${GIVEN_ID_AT_MOST + 1}:`,
  " * kept, it would make what is kept that long at least, past the bound, so it",
  " * never is. Every field before it ends before the cut, with a semicolon",
  " * after it that is inside what was looked at, and so is whole.",
  " */",
  "const leading = (value: string): string | undefined => {",
  `const fields = value.slice(0, ${GIVEN_ID_AT_MOST + 1}).split(";");`,
  "// The first that is not kept: one of no id's shape, or one that would not fit.",
  "const stop = fields.findIndex(",
  `(field, at) => !A_TRACE_FIELD.test(field) || fields.slice(0, at + 1).join(";").length > ${GIVEN_ID_AT_MOST},`,
  ");",
  `const kept = (stop === -1 ? fields : fields.slice(0, stop)).join(";");`,
  "",
  `return kept === "" ? undefined : kept;`,
  "};",
  "",
  "/**",
  ` * How a request arrived: see \`${ARRIVED_TYPE}\`, where the handlers are. \`raw\` is`,
  " * every header line of the request as Node took it in (`rawHeaders`: a name,",
  " * its value, the next name, and so on), and `peer` is the address at the other",
  " * end of its connection, where there is one.",
  " *",
  " * The id is made here and nowhere read: a random UUID, which is unique across",
  " * every copy of this service and every restart with nothing to keep count of.",
  " *",
  ` * The id a request was given is read as plain text (\`${SENT_ONCE}\`), so that one`,
  " * sent twice is one not sent, and held to its shape: one that is not of it is",
  " * left out. Where the request is said to have come from is read as it",
  " * arrived (`asItArrived`), every line of it as one list, and its end is kept,",
  " * where it ends with an address (`nearest`). The trace id is read as it",
  " * arrived too, where it arrived on one line, and its start is kept, where it",
  " * starts with a field of an id's shape (`leading`). The request is answered",
  " * as it would have been either way: nothing here refuses anything, and",
  " * nothing reads what this returns but the record.",
  " */",
  `const ${ARRIVAL_OF} = (raw: readonly string[], peer: string | undefined): ${ARRIVED_TYPE} => {`,
  `const forwardedFor = nearest(asItArrived(raw, ${JSON.stringify(FORWARDED_FOR_HEADER)}).join(","));`,
  `const requestId = ${SENT_ONCE}(raw, ${JSON.stringify(GIVEN_REQUEST_ID_HEADER)});`,
  "// Two lines of it are none: a balancer writes one, and it is not known which.",
  `const [traced, ...again] = asItArrived(raw, ${JSON.stringify(GIVEN_TRACE_ID_HEADER)});`,
  "const traceId = traced !== undefined && again.length === 0 ? leading(traced) : undefined;",
  "const claimed = {",
  "...(forwardedFor === undefined ? {} : { forwardedFor }),",
  "...(requestId !== undefined && GIVEN_ID.test(requestId) ? { requestId } : {}),",
  "...(traceId === undefined ? {} : { traceId }),",
  "};",
  "",
  "return {",
  "request: randomUUID(),",
  "// A server that listens on IPv6 and IPv4 at once is told an IPv4 caller's",
  "// address as an IPv6 one (`::ffff:192.0.2.7`). It is written as the IPv4",
  "// address it is, which is how a server on IPv4 alone would have had it, and",
  "// how the Rust output writes it.",
  `...(peer === undefined ? {} : { peer: peer.replace(/^::ffff:(?=\\d+\\.\\d+\\.\\d+\\.\\d+$)/, "") }),`,
  "...(Object.keys(claimed).length === 0 ? {} : { claimed }),",
  "};",
  "};",
  "",
];
