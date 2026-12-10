// A stand-in for an identity provider, for the journey of a project that
// checks tokens (`--auth oidc`).
//
// Such a project believes a token because a provider's key signed it, and it
// fetches the provider's keys from an address it is told (`OIDC_JWKS_URL`).
// So a journey of one needs two things of a provider and no more: keys,
// published where the program can fetch them, and tokens signed with them.
// This is those two. Nobody signs in here, there is no discovery document and
// no page: what a browser does at a provider is the app's, and the app's own
// tests hold it against the project's development provider
// (`web/dev/identity.ts`). What this holds is the other half, which those
// tests cannot: the program as an image, in compose, told where a provider's
// keys are and asked who a caller is.
//
// Why not a real provider (Keycloak, in a container): it is an image of
// several hundred megabytes that takes most of a minute to start, to answer
// one request for a file of keys. And what the journey needs most is what a
// real provider will not give: a token signed by somebody else's key, one
// meant for another service, one that has expired. Those are the tokens a
// service has to turn away, and here they are made by asking.
//
// The keys are made when this is asked for them and are never written
// anywhere: they sign for nothing but the run that made them.
import { generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";

/** The provider, as its tokens name it. Made up: nothing answers there, and nothing is asked there. */
export const ISSUER = "https://sso.example.test/realms/journey";

/**
 * The name the service goes by at the provider. A name of its own, as the
 * project's README says it has to be: not the client id an app signs people
 * in with.
 */
export const AUDIENCE = "my-api";

/** Who the stand-in's tokens name. */
export const WHO = "somebody-the-journey-made-up";

/** Where the keys are published, at whatever host serves them. */
export const KEYS_PATH = "/jwks";

/** The port they are served on in a container, where a port can be said ahead. */
export const KEYS_PORT = 8080;

/** The one key's name, which a token carries to say which key signed it. */
const KID = "journey";

const HOUR = 60 * 60;

const base64url = (value) => Buffer.from(value).toString("base64url");

/** A token with these claims, signed with this key and saying it was signed by the key named `KID`. */
const signedWith = (key) => (claims) => {
  const said = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: KID }))}.${base64url(JSON.stringify(claims))}`;

  return `${said}.${sign("RSA-SHA256", Buffer.from(said), key).toString("base64url")}`;
};

/**
 * A provider's keys, and tokens to hold a service to them.
 *
 * - `jwks`: what the provider publishes, as the text of the file.
 * - `good`: a token the service has to believe. Signed by the provider's
 *   key, from the provider, for the service, naming somebody, good for two
 *   hours, which is several journeys.
 * - `refused`: tokens it has to turn away, each with what it is, in words a
 *   failure can quote. One for each thing the service says it checks, and
 *   each differs from `good` in that one thing alone, so that one believed
 *   says which check is missing:
 *   - signed by a key that is not the provider's, under the same name. This
 *     is the one everything else stands on: a service that did not fetch the
 *     keys, or did not check against them, believes it.
 *   - meant for another service. An ID token is this too: it is the
 *     provider's, and names the app that asked for it.
 *   - from another provider, by its own account.
 *   - expired an hour ago, which no allowance for a slow clock covers.
 */
export const standInProvider = () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: ISSUER, aud: AUDIENCE, sub: WHO, iat: now, exp: now + 2 * HOUR };
  const provider = signedWith(privateKey);

  return {
    jwks: JSON.stringify({
      keys: [{ ...publicKey.export({ format: "jwk" }), kid: KID, alg: "RS256", use: "sig" }],
    }),
    good: provider(claims),
    refused: [
      {
        what: "a token signed with a key that is not the provider's",
        token: signedWith(stranger.privateKey)(claims),
      },
      {
        what: "a token the provider signed for another service",
        token: provider({ ...claims, aud: "another-service" }),
      },
      {
        what: "a token that says another provider issued it",
        token: provider({ ...claims, iss: "https://sso.example.test/realms/another" }),
      },
      {
        what: "a token that expired an hour ago",
        token: provider({ ...claims, iat: now - 2 * HOUR, exp: now - HOUR }),
      },
    ],
  };
};

/**
 * The keys, served on this machine at a port of the system's choosing, for
 * a program that runs here (`cargo run`). An address on this machine is one
 * a created project fetches keys from over `http://` without being told
 * more, which is what its development provider relies on too.
 *
 * Resolves to where they are and a way to stop serving them.
 */
export const keysOnThisMachine = (jwks) =>
  new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const found = request.method === "GET" && request.url === KEYS_PATH;

      response.writeHead(found ? 200 : 404, { "content-type": "application/json" });
      response.end(found ? jwks : "{}");
    });

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}${KEYS_PATH}`,
        // With whatever is still connected: a client that keeps a connection
        // open would otherwise keep this process from ending.
        close: () => {
          server.closeAllConnections();
          server.close();
        },
      });
    });
  });

/**
 * The same server as a program for `node --eval`, for a container beside the
 * project's: the keys are handed to it as `JWKS`, in its environment, so
 * that nothing has to be written to a folder and mounted. CommonJS, which is
 * what `--eval` reads without being told otherwise.
 */
export const SERVES_KEYS = [
  `require("node:http")`,
  `  .createServer((request, response) => {`,
  `    const found = request.method === "GET" && request.url === ${JSON.stringify(KEYS_PATH)};`,
  ``,
  `    response.writeHead(found ? 200 : 404, { "content-type": "application/json" });`,
  `    response.end(found ? process.env.JWKS : "{}");`,
  `  })`,
  `  .listen(${KEYS_PORT});`,
].join("\n");

/** The port the same keys are served on over HTTPS, in that container. */
export const KEYS_TLS_PORT = 8443;

/**
 * The same keys over HTTPS, as a second program for `node --eval` in the
 * container that already serves them: for a provider whose certificate an
 * authority of its own signed, which is what one inside an organisation
 * answers with. The certificate and its key are handed to it as
 * `KEYS_CERTIFICATE` and `KEYS_KEY`, each as base64 of its PEM: a setting on
 * a command line is one line, and PEM is many. `JWKS` is the container's
 * own, from when it was started.
 */
export const SERVES_KEYS_OVER_TLS = [
  `const pem = (name) => Buffer.from(process.env[name], "base64");`,
  ``,
  `require("node:https")`,
  `  .createServer({ cert: pem("KEYS_CERTIFICATE"), key: pem("KEYS_KEY") }, (request, response) => {`,
  `    const found = request.method === "GET" && request.url === ${JSON.stringify(KEYS_PATH)};`,
  ``,
  `    response.writeHead(found ? 200 : 404, { "content-type": "application/json" });`,
  `    response.end(found ? process.env.JWKS : "{}");`,
  `  })`,
  `  .listen(${KEYS_TLS_PORT});`,
].join("\n");

/**
 * Whether that one is answering, asked from inside its container. The
 * certificate is not checked here: whether a project believes it is the
 * journey's question, and this one is only whether anything listens.
 */
export const KEYS_SERVED_OVER_TLS = `require("node:https").get({ host: "127.0.0.1", port: ${KEYS_TLS_PORT}, path: ${JSON.stringify(KEYS_PATH)}, rejectUnauthorized: false }, (reply) => process.exit(reply.statusCode === 200 ? 0 : 1)).on("error", () => process.exit(1));`;

/** Whether that program is answering, asked from inside its own container: a program for `node --eval` that ends with 0 where it is. */
export const KEYS_SERVED = `fetch("http://127.0.0.1:${KEYS_PORT}${KEYS_PATH}").then((reply) => process.exit(reply.ok ? 0 : 1), () => process.exit(1));`;
