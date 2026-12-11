// A stand-in for the load balancer a created project's Terraform makes on AWS
// (`deploy/terraform/aws/door.tf`), for the journeys of a project that goes by
// a caller's certificate (`--auth client-certificate`).
//
// There the listener is HTTPS with `mutual_authentication { mode = "verify" }`
// and a trust store: it asks every caller for a certificate while the
// connection is made, checks it against the authorities in the store, and
// hands each request it lets through to the pods with the caller named in
// headers. The project believes those headers and nothing else. So what
// stands between a caller and being taken for somebody else is two things
// the load balancer does and the project cannot see: that nobody gets as far
// as a request without a certificate one of those authorities signed, and
// that the headers are the load balancer's own, whatever a caller sent under
// the same names. Without a stand-in for it, the journeys sent the headers
// from this machine, written by hand, and neither of those two things was
// done by anything.
//
// This does them, as AWS documents them, and no more:
//
//   https://docs.aws.amazon.com/elasticloadbalancing/latest/application/mutual-authentication.html
//
// says, under "HTTP headers for verify mode", that the load balancer writes
// five headers, and what each holds:
//
//   X-Amzn-Mtls-Clientcert-Serial-Number  "a hexadecimal representation of
//                                          the leaf certificate serial number"
//   X-Amzn-Mtls-Clientcert-Issuer         "an RFC2253 string representation
//                                          of the issuer's distinguished name
//                                          (DN)"
//   X-Amzn-Mtls-Clientcert-Subject        "an RFC2253 string representation
//                                          of the subject's distinguished
//                                          name (DN)"
//   X-Amzn-Mtls-Clientcert-Validity       "an ISO8601 format of the
//                                          notBefore and notAfter date"
//   X-Amzn-Mtls-Clientcert-Leaf           "a URL-encoded PEM format of the
//                                          leaf certificate, with +=/ as safe
//                                          characters"
//
// with examples, of which the two the project reads are
//
//   X-Amzn-Mtls-Clientcert-Issuer: CN=rootcamtls.com,OU=rootCA,O=mTLS,L=Seattle,ST=Washington,C=US
//   X-Amzn-Mtls-Clientcert-Subject: CN=client_.com,OU=client-3,O=mTLS,ST=Washington,C=US
//
// and that in verify mode "the load balancer performs X.509 client
// certificate authentication for clients when a load balancer negotiates TLS
// connections". The connection log's page
// (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-connection-logs.html)
// lists what a connection is failed for, among them `ClientCertUntrusted`
// and `ClientCertExpired`, which is a connection and not a request:
// refused while it is made, before anything is sent on.
//
// What the documentation does not settle, and what this does about each:
//
//   - A caller with no certificate at all. No page says what verify mode does
//     with one, and the failure codes have none for it. It is refused while
//     the connection is made here, as one with an untrusted certificate is,
//     which is what Node does when it asks for a certificate and requires
//     one. It is also what the project's README says was seen where its
//     Terraform was applied, most lately on 10 December 2026: "a caller with
//     no certificate ... refused while the connection was made". Seen, and
//     not a promise of AWS's.
//   - Headers a caller sends under the same names. No page says. The
//     project's README says that where its Terraform was applied the
//     subject's was written over (sent once, twice, and in lower case), and,
//     on 10 December 2026, the issuer's too, sent by a caller with a good
//     certificate naming another issuer on the list. This writes over all
//     five, every line of each, whatever its case: the project's own walk
//     then holds that it goes by the load balancer's and not the caller's,
//     and what was seen on AWS, with the README's two requests for finding
//     out there, is still the only evidence of what a real one does. Any other header a caller sends is handed on as sent,
//     `X-Amzn-Mtls-Clientcert` (passthrough mode's) among them: nothing says
//     verify mode takes it away, so the project must not rely on that.
//   - How a name is written past what the examples show. The examples hold
//     CN, OU, O, L, ST and C, each once per part, in plain ASCII. RFC 2253
//     says how the rest is written (an attribute it has no short name for as
//     its number, a value with a comma in it with a backslash before the
//     comma), and what is written here is OpenSSL's way of following it, as
//     Node reads a certificate: the parts in the reverse of the order they
//     are in the certificate, each value escaped as RFC 2253 says, an
//     attribute by OpenSSL's short name (`emailAddress`, where RFC 2253
//     would have its number), and text that is not ASCII left as UTF-8. Which
//     of those a real load balancer does the same way is not documented. On
//     10 December 2026 one wrote an issuer of CN, O and C, in plain ASCII,
//     as the examples have it, and nothing past that has been seen.
//     The journeys' certificates are held to the examples' kind of name, so
//     that nothing they show depends on the rest.
//   - The leaf's encoding. The sentence says `+`, `=` and `/` are left as
//     they are, and the example beside it ends a certificate with `%3D%3D`,
//     which is `==` encoded. The two do not agree. This follows the
//     sentence. The project does not read the leaf.
//   - What the serial number's hexadecimal is: upper or lower case, padded
//     to whole bytes or not. The example is `03A5B1`, which is what Node
//     gives (upper case, whole bytes), and that is what is written.
//   - What is answered while a target group has no target. AWS's page of
//     the errors a load balancer answers with
//     (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/load-balancer-troubleshooting.html)
//     gives for 503 that "the target groups for the load balancer have no
//     registered targets, or all of the registered targets are in an
//     `unused` state", and that is what this answers, with a body of its
//     own: what a real one's body says is not part of what is documented.
//     The same page gives 502 where "the load balancer received a TCP RST
//     from the target when attempting to establish a connection". Here a
//     Service with no pod ready refuses the connection the same way, and
//     that is nobody registered, so it is answered 503 too (see below).
//
// Where it runs, in a journey: in a pod of the journey's cluster, outside
// the project's namespace, on a Node already on the machine
// (`aws-stand-in.mjs` says which). It sends what it lets through to whatever
// the target group it forwards to is bound to, as the cluster's controller
// for AWS's load balancers would have registered it: it asks the cluster for
// the TargetGroupBinding that names the group, and sends to the Service that
// binding names, on the port it names. Through the Service's own address,
// where a real one sends to each pod's: the pods a Service sends to are the
// ones the controller registers (ready, and selected by it), and a request
// arrives at a pod from the stand-in's own address, which is what the
// project's policy for the way in has to let in, as it has to let in the
// load balancer's.
//
// One more thing is not as AWS has it, and nothing the project does can
// tell: "if a target group contains only unhealthy registered targets, the
// load balancer routes requests to all those targets, regardless of their
// health status" (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/target-group-health-checks.html).
// The Service here sends to none of them. A pod that is not ready
// is one that does not answer, so either way the caller is answered with an
// error, and the difference is which.
//
//   madeForARun        the certificates a journey needs, made here: three
//                      authorities, the stand-in's own certificate, and a
//                      caller under each authority
//   rfc2253            a name as the load balancer writes it
//   verifiedHeaders    the five headers, for a caller's certificate
//   forwardedHeaders   what a request carries on, from what it arrived with
//   listening          the stand-in: a listener that can be replaced, as an
//                      apply replaces the real one
//   boundTo            where a target group sends, read from the cluster
//   askedThrough       a caller of this machine's, with a certificate or none
//
// Run as a program (`node balancer-stand-in.mjs`), it is the stand-in in a
// pod: told its files and its first listener in its environment, and told a
// new listener on a port only the pod itself can reach (`CONTROL_PORT`).
//
// It imports nothing but Node's own, because that one file is all the pod is
// given.
import {
  X509Certificate,
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomInt,
  sign,
} from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// ---- Certificates -----------------------------------------------------------
//
// Made here, in DER by hand, and not by `openssl` in a container as the
// database's are (`certificates` in aws-stand-in.mjs). A caller's
// certificate is a different thing from a server's (it is for signing a
// client in), a journey needs six of them under three authorities, and this
// module's test needs the same six without a container to hand. Node makes
// the keys and signs, and what is written is the few parts of X.509 a
// certificate here has: no more, so that every part is one somebody can read
// below.

/** The attributes a name is written with here: the ones AWS's examples hold. */
const ATTRIBUTES = {
  C: "2.5.4.6",
  ST: "2.5.4.8",
  L: "2.5.4.7",
  O: "2.5.4.10",
  OU: "2.5.4.11",
  CN: "2.5.4.3",
};

/** A length, as DER writes one: in one byte below 128, and after a byte that says how many otherwise. */
const lengthOf = (length) => {
  const hex = length.toString(16);
  const bytes = Buffer.from(hex.padStart(hex.length + (hex.length % 2), "0"), "hex");

  return length < 0x80
    ? Buffer.from([length])
    : Buffer.concat([Buffer.from([0x80 | bytes.length]), bytes]);
};

const tlv = (tag, ...parts) => {
  const body = Buffer.concat(parts);

  return Buffer.concat([Buffer.from([tag]), lengthOf(body.length), body]);
};

const sequence = (...parts) => tlv(0x30, ...parts);

/** A number in sevens, the high bit set on each but the last: how an OID writes each of its arcs. */
const sevens = (arc) => (arc < 0x80 ? [arc] : [...sevens(Math.floor(arc / 0x80)), arc % 0x80]);

const oid = (dotted) => {
  const [first = 0, second = 0, ...rest] = dotted.split(".").map(Number);
  const arcs = rest.flatMap((arc) =>
    sevens(arc).map((part, index, all) => (index < all.length - 1 ? part | 0x80 : part)),
  );

  return tlv(0x06, Buffer.from([40 * first + second, ...arcs]));
};

/** A whole number from its bytes, with a zero in front where the first would read as negative. */
const integer = (bytes) =>
  tlv(0x02, (bytes[0] ?? 0) & 0x80 ? Buffer.concat([Buffer.from([0]), bytes]) : bytes);

const bitString = (bytes, unused = 0) => tlv(0x03, Buffer.from([unused]), bytes);
const octets = (bytes) => tlv(0x04, bytes);
const TRUE = tlv(0x01, Buffer.from([0xff]));

/** A time, as UTCTime: every date made here is before 2050, which is where that form ends. */
const time = (date) =>
  tlv(0x17, Buffer.from(date.toISOString().replace(/^\d\d|[-:T]|\.\d+/g, ""), "ascii"));

/**
 * A name, from its parts in the order the certificate holds them: the
 * widest first (`C`), as an authority writes them. The country as
 * PrintableString, which is the one RFC 5280 asks for, and the rest as
 * UTF8String.
 */
const nameOf = (parts) =>
  sequence(
    ...parts.map(([type, value]) =>
      tlv(
        0x31,
        sequence(
          oid(ATTRIBUTES[type]),
          tlv(type === "C" ? 0x13 : 0x0c, Buffer.from(value, "utf8")),
        ),
      ),
    ),
  );

const ECDSA_WITH_SHA256 = sequence(oid("1.2.840.10045.4.3.2"));
const CLIENT_AUTH = "1.3.6.1.5.5.7.3.2";
const SERVER_AUTH = "1.3.6.1.5.5.7.3.1";

/**
 * Somebody with a key and a name: an authority, a server, or a caller. The
 * name is its parts as `nameOf` takes them, widest first.
 */
export const holderOf = (name) => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });

  return { name, privateKey, publicKey };
};

/** What a certificate says identifies its key: the SHA-1 of the key's point, the way RFC 5280 suggests. */
const keyIdOf = (publicKey) =>
  createHash("sha1")
    .update(publicKey.export({ type: "spki", format: "der" }).subarray(-65))
    .digest();

const pemOf = (der) =>
  `-----BEGIN CERTIFICATE-----\n${der
    .toString("base64")
    .match(/.{1,64}/g)
    .join("\n")}\n-----END CERTIFICATE-----\n`;

const HOUR = 60 * 60 * 1000;

/**
 * A certificate for `holder`, signed by `by` (by itself, where that is left
 * out). `kind` is what it is for: `authority`, `client` or `server`, which
 * decides its constraints and its key's usage. `names` are the DNS names a
 * server's is for. `serial` is its number's bytes, `from` and `until` its
 * dates: by default a random number, and from an hour ago for two days,
 * which is a journey and then some.
 */
export const certificateFor = ({
  holder,
  by = holder,
  kind,
  names = [],
  serial = Buffer.concat([Buffer.from([0x40]), randomBytes(7)]),
  from = new Date(Date.now() - HOUR),
  until = new Date(Date.now() + 48 * HOUR),
}) => {
  const authority = kind === "authority";
  const extensions = [
    sequence(oid("2.5.29.19"), TRUE, octets(sequence(...(authority ? [TRUE] : [])))),
    // Signing certificates and lists (bits 5 and 6), or signing (bit 0).
    sequence(
      oid("2.5.29.15"),
      TRUE,
      octets(authority ? bitString(Buffer.from([0x06]), 1) : bitString(Buffer.from([0x80]), 7)),
    ),
    ...(authority
      ? []
      : [
          sequence(
            oid("2.5.29.37"),
            octets(sequence(oid(kind === "client" ? CLIENT_AUTH : SERVER_AUTH))),
          ),
        ]),
    ...(names.length === 0
      ? []
      : [
          sequence(
            oid("2.5.29.17"),
            octets(sequence(...names.map((name) => tlv(0x82, Buffer.from(name, "ascii"))))),
          ),
        ]),
    sequence(oid("2.5.29.14"), octets(octets(keyIdOf(holder.publicKey)))),
    sequence(oid("2.5.29.35"), octets(sequence(tlv(0x80, keyIdOf(by.publicKey))))),
  ];
  const signed = sequence(
    tlv(0xa0, integer(Buffer.from([2]))),
    integer(serial),
    ECDSA_WITH_SHA256,
    nameOf(by.name),
    sequence(time(from), time(until)),
    nameOf(holder.name),
    holder.publicKey.export({ type: "spki", format: "der" }),
    tlv(0xa3, sequence(...extensions)),
  );

  return pemOf(
    sequence(signed, ECDSA_WITH_SHA256, bitString(sign("sha256", signed, by.privateKey))),
  );
};

const keyPem = (holder) => holder.privateKey.export({ type: "pkcs8", format: "pem" });

/** The name the stand-in answers to, which its certificate is for. Made up: nothing resolves it. */
export const BALANCER_NAME = "balancer.formation.test";

// The names, written the way an authority would, widest part first. They are
// the shape of a large organisation's (auth.ts has one for an example), made up,
// and kept to letters, digits, spaces and `.-` so that a journey can write
// them into a program run inside a pod (`frontAsked` in rollout.mjs).
const ORGANISATION = [
  ["C", "US"],
  ["O", "Formation Journey"],
  ["OU", "PKI"],
];
const PERSON = [
  ["C", "US"],
  ["O", "Formation Journey"],
  ["OU", "PKI"],
  ["OU", "People"],
];

/**
 * Everything a journey stands the load balancer up with, made for the run
 * and kept in memory: nothing here is written to a file by this.
 *
 *   bundle      the trust store's authorities, as PEM: the one whose
 *               certificates sign people in (`listed`), and one beside it
 *               that the load balancer trusts and the project is not told
 *               of (`unlisted`), which is the case `client_issuers` is for
 *   server      { certificate, key, authority }: the stand-in's own, for
 *               `BALANCER_NAME`, under an authority of its own, as a real
 *               one's is under a public authority, apart from the store
 *   person      { certificate, key }: a caller under the listed authority
 *   unlisted    the same name, under the authority that is trusted and not
 *               listed
 *   stranger    the same name again, under an authority the store does not
 *               hold
 *   subject     the person's name as the load balancer writes it
 *   issuer      the listed authority's, as it writes it
 *   forged      somebody else's name, as it would write it, for a caller to
 *               send in place of their own
 */
export const madeForARun = () => {
  const listed = holderOf([...ORGANISATION, ["CN", "STAND-IN ID CA-1"]]);
  const unlisted = holderOf([...ORGANISATION, ["CN", "STAND-IN EMAIL CA-2"]]);
  const stranger = holderOf([...ORGANISATION, ["CN", "ANOTHER ORGANISATION CA-3"]]);
  const serverAuthority = holderOf([...ORGANISATION, ["CN", "STAND-IN SERVER CA"]]);
  const server = holderOf([["CN", BALANCER_NAME]]);
  const person = [...PERSON, ["CN", "DOE.JANE.Q.1234567890"]];
  const caller = (name, authority) => {
    const holder = holderOf(name);

    return {
      certificate: certificateFor({ holder, by: authority, kind: "client" }),
      key: keyPem(holder),
    };
  };
  const authorityOf = (holder) => certificateFor({ holder, kind: "authority" });
  const listedPem = authorityOf(listed);

  return {
    bundle: `${listedPem}${authorityOf(unlisted)}`,
    server: {
      certificate: certificateFor({
        holder: server,
        by: serverAuthority,
        kind: "server",
        names: [BALANCER_NAME],
      }),
      key: keyPem(server),
      authority: authorityOf(serverAuthority),
    },
    person: caller(person, listed),
    unlisted: caller(person, unlisted),
    stranger: caller(person, stranger),
    subject: rfc2253(new X509Certificate(caller(person, listed).certificate).subject),
    issuer: rfc2253(new X509Certificate(listedPem).subject),
    forged: rfc2253(
      new X509Certificate(caller([...PERSON, ["CN", "ROE.SAM.T.0987654321"]], listed).certificate)
        .subject,
    ),
  };
};

// ---- What the load balancer writes ------------------------------------------

/** The five headers, by what each holds, as AWS's page names them. */
export const VERIFY_HEADERS = {
  serial: "X-Amzn-Mtls-Clientcert-Serial-Number",
  issuer: "X-Amzn-Mtls-Clientcert-Issuer",
  subject: "X-Amzn-Mtls-Clientcert-Subject",
  validity: "X-Amzn-Mtls-Clientcert-Validity",
  leaf: "X-Amzn-Mtls-Clientcert-Leaf",
};

/**
 * A name as RFC 2253 writes it, from a name as Node gives it
 * (`X509Certificate.subject` and `.issuer`).
 *
 * Node gives one part a line, in the order the certificate holds them, each
 * value already escaped as RFC 2253 says (it asks OpenSSL for that), and the
 * values of a part that has several joined by ` + `. RFC 2253 writes the
 * parts the other way round, the last first, with a comma between and a `+`
 * between the values of one part. A `+` or a comma inside a value is
 * escaped by then, so neither is taken for a separator here. A line break
 * inside a value is escaped too (as `\0A`), so a line is a part.
 */
export const rfc2253 = (name) =>
  name
    .split("\n")
    .reverse()
    .map((part) => part.split(" + ").join("+"))
    .join(",");

/** A date as ISO 8601 writes it, to the second, which is how AWS's example has it. */
const isoOf = (date) => new Date(date).toISOString().replace(/\.\d+Z$/, "Z");

/**
 * Text URL-encoded with `+`, `=` and `/` left as they are, as the page says
 * of the leaf: every byte but letters, digits and `-._~` and those three is
 * written as `%` and two hexadecimal digits.
 */
const urlEncoded = (text) =>
  [...Buffer.from(text, "utf8")]
    .map((byte) =>
      /[A-Za-z0-9\-._~+=/]/.test(String.fromCharCode(byte))
        ? String.fromCharCode(byte)
        : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`,
    )
    .join("");

/** The five headers for a caller's certificate (an `X509Certificate`), as name and value. */
export const verifiedHeaders = (certificate) => [
  [VERIFY_HEADERS.serial, certificate.serialNumber],
  [VERIFY_HEADERS.issuer, rfc2253(certificate.issuer)],
  [VERIFY_HEADERS.subject, rfc2253(certificate.subject)],
  [
    VERIFY_HEADERS.validity,
    `NotBefore=${isoOf(certificate.validFrom)};NotAfter=${isoOf(certificate.validTo)}`,
  ],
  [VERIFY_HEADERS.leaf, urlEncoded(certificate.toString())],
];

/**
 * What ends at the load balancer and is not passed on, as any proxy of
 * HTTP/1.1 treats it (RFC 9110, 7.6.1), and what it writes again of its own.
 */
const HOP_BY_HOP = [
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
];

/**
 * What a request is sent on with, as raw lines (name, value, name, value),
 * from the lines it arrived with.
 *
 *   arrived   `request.rawHeaders`: every line as the caller sent it, in its
 *             own case, a name that came twice twice
 *   written   the lines the load balancer writes over the caller's, as name
 *             and value: the five for a certificate it verified, or none
 *   from      the caller's address
 *   port      the listener's port
 *
 * A line of the caller's under a name that is written is taken away, every
 * one of them and in whatever case it came: one left beside the load
 * balancer's is a header that arrives twice, and one in another case is the
 * same header to HTTP. Then the forwarding headers, as the page on them says
 * (https://docs.aws.amazon.com/elasticloadbalancing/latest/application/x-forwarded-headers.html):
 * the caller's address added at the end of `X-Forwarded-For` (`append`,
 * which is the default), and `X-Forwarded-Proto` and `X-Forwarded-Port`
 * saying how the caller came. A caller's own lines of those two are taken
 * away for that. How a real one treats a caller's `X-Forwarded-For` sent on
 * two lines is not said: here they are read as one list, in order, and the
 * address is added after the last.
 *
 * `X-Amzn-Trace-Id`, which a real one adds or adds to, is not written: what
 * it holds is AWS's own, and nothing here would read it.
 */
export const forwardedHeaders = ({ arrived, written, from, port }) => {
  const lines = arrived.flatMap((value, index) =>
    index % 2 === 0 ? [[value, arrived[index + 1] ?? ""]] : [],
  );
  const replaced = new Set([
    ...written.map(([name]) => name.toLowerCase()),
    ...HOP_BY_HOP,
    "x-forwarded-for",
    "x-forwarded-proto",
    "x-forwarded-port",
  ]);
  const forwardedFor = lines
    .filter(([name]) => name.toLowerCase() === "x-forwarded-for")
    .map(([, value]) => value);

  return [
    ...lines.filter(([name]) => !replaced.has(name.toLowerCase())),
    ["X-Forwarded-For", [...forwardedFor, from].join(", ")],
    ["X-Forwarded-Proto", "https"],
    ["X-Forwarded-Port", String(port)],
    ...written,
  ].flat();
};

// ---- The stand-in -------------------------------------------------------------

/** The port the listener on AWS answers at (`aws_lb_listener.door`), which is what a request says it came to. */
const LISTENER_PORT = 443;

/**
 * What TLS asks of a caller, for a listener that checks certificates or one
 * that checks nothing. Checking, it asks every caller for a certificate,
 * refuses the connection of one who has none or whose certificate no
 * authority in the store signed (or is past its date: `ignore_client_certificate_expiry`
 * is false in door.tf), and tells the caller which authorities those are, as
 * `advertise_trust_store_ca_names = "on"` has it. TLS 1.2 and up, as the
 * listener's policy has it; which ciphers is not stood in for.
 */
export const listenerTls = ({ checks, bundle }) =>
  checks === "certificates"
    ? { requestCert: true, rejectUnauthorized: true, ca: bundle }
    : { requestCert: false, rejectUnauthorized: false };

/** What a real one answers when its target group has nobody in it, and when it cannot reach whom it has. */
const UNAVAILABLE = 503;
const BAD_GATEWAY = 502;

/**
 * The stand-in, listening on `port` at `host`: `{ port, replaced, close }`.
 *
 *   certificate, key   its own, for TLS
 *   bundle             the trust store's authorities, as PEM
 *   checks, group      the listener: `certificates` or `nothing`, and the
 *                      target group it forwards to, by its ARN
 *   targetOf           where a target group sends, or `undefined` while it
 *                      has nobody: `{ host, port }` (`boundTo`, on a cluster)
 *   say                where it says what it refused and what it sent on:
 *                      the connection log's few words, never a certificate
 *
 * `replaced({ checks, group })` is the listener replaced, as Terraform
 * replaces it when what it checks changes (door.tf): the old one stops, with
 * every connection it held, and a new one starts on the same port. Whether a
 * real one ends the connections the old listener held is not documented; a
 * connection kept from before would carry on under what was checked when it
 * was made, and here there is none.
 *
 * `tls`, `writes` and `forwards` are what it does, and are there to be
 * replaced by the test that plants a fault in each: left out, they are what
 * AWS documents (`listenerTls`, `verifiedHeaders`, `forwardedHeaders`).
 */
export const listening = async ({
  port = 0,
  host = "127.0.0.1",
  certificate,
  key,
  bundle,
  checks,
  group,
  targetOf,
  say = () => {},
  tls = listenerTls,
  writes = verifiedHeaders,
  forwards = forwardedHeaders,
}) => {
  const served = (listener) => async (request, response) => {
    const target = await targetOf(listener.group).catch(() => undefined);
    const peer =
      listener.checks === "certificates" ? request.socket.getPeerX509Certificate() : undefined;

    if (target === undefined) {
      say(
        `${request.method} ${request.url}: ${UNAVAILABLE}, nothing is registered in ${listener.group}`,
      );
      response.writeHead(UNAVAILABLE, { "content-type": "text/plain" });
      response.end("Nothing is registered in the target group this listener forwards to.\n");
      return;
    }

    const sent = http.request({
      host: target.host,
      port: target.port,
      method: request.method,
      path: request.url,
      agent: false,
      headers: forwards({
        arrived: request.rawHeaders,
        written: peer === undefined ? [] : writes(peer),
        from: request.socket.remoteAddress ?? "",
        port: LISTENER_PORT,
      }),
    });

    sent.once("response", (answer) => {
      say(`${request.method} ${request.url}: ${answer.statusCode}, from ${target.host}`);
      response.writeHead(
        answer.statusCode ?? BAD_GATEWAY,
        Object.fromEntries(
          Object.entries(answer.headers).filter(([name]) => !HOP_BY_HOP.includes(name)),
        ),
      );
      answer.pipe(response);
    });
    sent.once("error", (cause) => {
      // Refused, where a Service has no pod ready to send to: the group's
      // targets are nobody, as far as a caller can tell.
      const status = cause.code === "ECONNREFUSED" ? UNAVAILABLE : BAD_GATEWAY;

      say(`${request.method} ${request.url}: ${status}, ${cause.code ?? cause.message}`);
      if (!response.headersSent) response.writeHead(status, { "content-type": "text/plain" });
      response.end(
        `${status === UNAVAILABLE ? "Nobody" : "Nothing"} answered behind the load balancer.\n`,
      );
    });
    request.pipe(sent);
  };
  const started = (listener, on = port) =>
    new Promise((resolve, reject) => {
      const server = https.createServer(
        {
          cert: certificate,
          key,
          minVersion: "TLSv1.2",
          ...tls({ checks: listener.checks, bundle }),
        },
        served(listener),
      );

      server.on("tlsClientError", (cause) =>
        say(`a connection refused while it was made: ${cause.code ?? cause.message}`),
      );
      server.once("error", reject);
      server.listen(on, host, () => resolve({ server, listener }));
    });
  const stopped = ({ server }) =>
    new Promise((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  const first = await started({ checks, group });
  // The one thing here that changes: which listener is up. Kept to this
  // function, which is the edge (it opens a port), as `tellingOnce` in a
  // project's auth.ts keeps its set.
  const current = new Map([["listener", first]]);
  const at = first.server.address().port;

  return {
    port: at,
    listener: () => current.get("listener").listener,
    replaced: async (listener) => {
      await stopped(current.get("listener"));
      // On the port the first was given, where that was left to the system.
      current.set("listener", await started(listener, at));
      return current.get("listener").listener;
    },
    close: () => stopped(current.get("listener")),
  };
};

/**
 * Where a target group sends, on a cluster: `{ host, port }` of one of the
 * pods the TargetGroupBinding that names the group registers, or `undefined`
 * where no binding names it, or it names a Service with no pod ready behind
 * it (and the group has nobody in it, as one Terraform has just made has
 * nobody). `ask(path)` is a GET of the cluster's API, resolving with what it
 * answered as JSON, or `undefined`.
 *
 * A binding of `targetType: ip` registers the pods' own addresses, and the
 * load balancer sends to them and not to the Service (the project's
 * door.yaml says so). So the targets are the ready endpoints of the Service
 * as its EndpointSlices list them, read again for every request, which is
 * the controller keeping the list without lag; and the request goes to a
 * pod's address, not to the Service's. The Service's address was what this
 * sent to first, and was not the same thing: a node's rules for that address
 * lag a change of what the Service selects, and for that moment sent a
 * request to a pod the Service had already let go of, which no load balancer
 * of AWS's would have had among its targets.
 */
export const boundTo = (ask) => async (group) => {
  const bindings = await ask("/apis/eks.amazonaws.com/v1/targetgroupbindings");
  const binding = (bindings?.items ?? []).find((item) => item?.spec?.targetGroupARN === group);
  const namespace = binding?.metadata?.namespace;
  const { name, port } = binding?.spec?.serviceRef ?? {};

  if (namespace === undefined || name === undefined) return undefined;

  const service = await ask(`/api/v1/namespaces/${namespace}/services/${name}`);
  const found = (service?.spec?.ports ?? []).find(
    (offered) => offered.name === port || offered.port === port,
  );

  if (found === undefined) return undefined;

  const slices = await ask(
    `/apis/discovery.k8s.io/v1/namespaces/${namespace}/endpointslices?labelSelector=${encodeURIComponent(`kubernetes.io/service-name=${name}`)}`,
  );
  // An endpoint whose `ready` is left out counts as ready: Kubernetes's own
  // reading of the field. One that is terminating is not ready.
  const targets = (slices?.items ?? []).flatMap((slice) => {
    const onPort = (slice?.ports ?? []).find((offered) => offered?.name === (found.name ?? ""));

    return onPort === undefined
      ? []
      : (slice?.endpoints ?? [])
          .filter((endpoint) => endpoint?.conditions?.ready !== false)
          .flatMap((endpoint) => (endpoint?.addresses ?? []).slice(0, 1))
          .map((address) => ({ host: address, port: onPort.port }));
  });

  return targets.length === 0 ? undefined : targets[randomInt(targets.length)];
};

// ---- A caller ---------------------------------------------------------------------

/**
 * A caller on this machine, sending through the stand-in at `port`: as
 * `{ certificate, key }`, or with none where `as` is left out. `authority` is
 * what the stand-in's own certificate is checked against, for the name it is
 * for: a caller who did not check would not show that the stand-in is the
 * one answering.
 *
 * What it returns sends one request: `(method, path, lines, body)`, with
 * `lines` raw (name, value, name, value), so that a name can be sent twice
 * and in any case. Resolves `{ code, text, body }`, `code` 0 and `text` what
 * went wrong where nothing was answered, which is how a connection refused
 * while it was made comes back. Never rejects.
 */
export const askedThrough =
  ({ port, authority, as }) =>
  (method, path, lines = [], body = undefined) =>
    new Promise((resolve) => {
      const text = body === undefined ? undefined : JSON.stringify(body);
      const request = https.request(
        {
          host: "127.0.0.1",
          port,
          servername: BALANCER_NAME,
          ca: authority,
          ...(as === undefined ? {} : { cert: as.certificate, key: as.key }),
          method,
          path,
          agent: false,
          timeout: 10_000,
          headers: [
            "Host",
            BALANCER_NAME,
            ...(text === undefined ? [] : ["Content-Type", "application/json"]),
            ...lines,
          ],
        },
        (response) => {
          const chunks = [];

          response.on("data", (chunk) => chunks.push(chunk));
          response.once("end", () => {
            const answer = Buffer.concat(chunks).toString("utf8");

            resolve({ code: response.statusCode ?? 0, text: answer, body: parsedOrNot(answer) });
          });
          response.once("error", (cause) =>
            resolve({ code: 0, text: `cut off: ${cause.code ?? cause.message}`, body: undefined }),
          );
        },
      );

      request.once("timeout", () => request.destroy(new Error("no answer in ten seconds")));
      request.once("error", (cause) =>
        resolve({ code: 0, text: cause.code ?? cause.message, body: undefined }),
      );
      request.end(text);
    });

const parsedOrNot = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

// ---- As a program, in a pod ---------------------------------------------------------

/** Where the pod is told a new listener, on its own loopback, which nothing outside it reaches. */
export const CONTROL_PORT = 9901;

/** Where it answers callers, inside the pod. */
export const BALANCER_PORT = 8443;

/**
 * The cluster's API, as the pod's own account: GET a path, resolving with the
 * JSON answered, or `undefined`.
 */
const askCluster = (path) =>
  new Promise((resolve) => {
    const account = "/var/run/secrets/kubernetes.io/serviceaccount";
    const request = https.get(
      {
        host: process.env.KUBERNETES_SERVICE_HOST,
        port: process.env.KUBERNETES_SERVICE_PORT,
        path,
        ca: readFileSync(join(account, "ca.crt")),
        headers: { authorization: `Bearer ${readFileSync(join(account, "token"), "utf8")}` },
        timeout: 5_000,
      },
      (response) => {
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.once("end", () =>
          resolve(
            response.statusCode === 200
              ? parsedOrNot(Buffer.concat(chunks).toString("utf8"))
              : undefined,
          ),
        );
      },
    );

    request.once("timeout", () => request.destroy(new Error("the cluster did not answer")));
    request.once("error", () => resolve(undefined));
  });

/**
 * The stand-in as a program: its certificate, its key and the trust store
 * read from `BALANCER_FILES`, its first listener from `BALANCER_CHECKS` and
 * `BALANCER_GROUP`. A new listener is a PUT of `{ checks, group }` as JSON to
 * `/listener` on the control port, answered with the listener once it is up.
 */
const run = async () => {
  const files = process.env.BALANCER_FILES ?? "/balancer-files";
  const read = (name) => readFileSync(join(files, name), "utf8");
  const balancer = await listening({
    port: BALANCER_PORT,
    host: "0.0.0.0",
    certificate: read("certificate.pem"),
    key: read("key.pem"),
    bundle: read("bundle.pem"),
    checks: process.env.BALANCER_CHECKS,
    group: process.env.BALANCER_GROUP,
    targetOf: boundTo(askCluster),
    say: (line) => console.log(line),
  });

  http
    .createServer((request, response) => {
      const chunks = [];

      request.on("data", (chunk) => chunks.push(chunk));
      request.once("end", async () => {
        const asked = parsedOrNot(Buffer.concat(chunks).toString("utf8"));
        const listener =
          request.method === "PUT" &&
          ["certificates", "nothing"].includes(asked?.checks) &&
          typeof asked?.group === "string"
            ? await balancer.replaced({ checks: asked.checks, group: asked.group })
            : balancer.listener();

        console.log(`listening: checks ${listener.checks}, forwards to ${listener.group}`);
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(listener));
      });
    })
    .listen(CONTROL_PORT, "127.0.0.1");

  console.log(
    `listening: checks ${balancer.listener().checks}, forwards to ${balancer.listener().group}`,
  );
};

// Run as a program, and not imported. By the file's real path on both sides:
// a ConfigMap mounts a file as a link to where it really is, and Node knows
// a module by where it really is, so the path the pod starts it by is not
// the one it knows itself by. Compared as they were, the program read the
// whole file, did nothing, and ended.
if (
  process.argv[1] !== undefined &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  await run();
}
