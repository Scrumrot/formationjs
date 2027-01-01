// Starts a golden app the way a user would after `npm run build`, and talks
// to it over real HTTP. Everything else about a created project is tested in
// process; this is the one check of what only a running server can get wrong:
// that the bundle starts (first of all as it is created, with nothing
// configured), opens its database, creates its tables, listens, and keeps what
// it was given across a restart. And, for an app that identifies its callers,
// that it believes only what it should: tokens signed with keys it fetched from
// an identity provider, or a proxy's word for whose certificate a request came
// with (see "Who is calling").
//
//   node scripts/smoke-app.mjs [directory]      (after building the app there;
//                                               default examples/golden-app)
import { spawn } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = process.argv[2] ?? "examples/golden-app";
const app = resolve(root, directory);

/** A port nothing is listening on, found by asking the system for one. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();

    probe.once("error", reject);
    // Asked of this machine's own address, which is where the server will
    // be: a port free there is the one that is wanted, and asking for every
    // address is something a firewall wants a word about.
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();

      probe.close(() => resolve(port));
    });
  });

// ---- Who is calling ------------------------------------------------------------------
//
// A golden app whose config says callers are identified is checked as one. The
// built server is told of an identity provider, and there is one: a server
// here, for the length of the check, that publishes a key over HTTP the way a
// real provider does. Every request below that should be let in carries a
// token signed with that key, and the claims about being refused are made
// with tokens that differ from it in one thing each.
//
// The tokens are signed with node:crypto, and by nothing the app ships. What
// checks them is the app's own bundle, fetching the key over the network: the
// one part of identifying a caller that the project's tests, which hand the
// checker its keys directly, never run.

const config = JSON.parse(readFileSync(join(app, "formation.config.json"), "utf8"));
/** How the app identifies its callers, as its config says: `none` where it does not. */
const way = config.server.auth ?? "none";
const identified = way !== "none";

const ISSUER = "https://sso.smoke.test/realms/app";
const AUDIENCE = "smoke";
const KEY_ID = "smoke";

/** Every role the project's rules name: the caller this check asks as holds them all. */
const ROLES = [
  ...new Set(
    config.resources.flatMap((resource) =>
      Object.values(resource.access ?? {})
        .filter(Array.isArray)
        .flat(),
    ),
  ),
];

const newKeys = () => generateKeyPairSync("rsa", { modulusLength: 2048 });

const encoded = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as a provider signs one: what it says, and a signature over exactly that. */
const tokenFrom = (privateKey, claims = {}, header = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const said = `${encoded({ alg: "RS256", kid: KEY_ID, typ: "JWT", ...header })}.${encoded({
    iss: ISSUER,
    aud: AUDIENCE,
    sub: "smoke",
    iat: now,
    exp: now + 300,
    // Where a server that is told nothing of the roles looks for them: the
    // ones held at this service, under its own name. OIDC_ROLES_CLAIM is
    // left empty below, so it is the default that is being checked.
    resource_access: { [AUDIENCE]: { roles: ROLES } },
    ...claims,
  })}`;

  return `${said}.${sign("sha256", Buffer.from(said), privateKey).toString("base64url")}`;
};

/** An identity provider, as far as a service checking tokens can tell: its keys, at an address. */
const startProvider = () =>
  new Promise((resolve, reject) => {
    const { publicKey, privateKey } = newKeys();
    const asked = [];
    const server = createHttpServer((request, response) => {
      asked.push(request.url);
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          keys: [{ ...publicKey.export({ format: "jwk" }), kid: KEY_ID, alg: "RS256", use: "sig" }],
        }),
      );
    });

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({
        keysAt: `http://127.0.0.1:${server.address().port}/certs`,
        token: (claims, header) => tokenFrom(privateKey, claims, header),
        /** Every address the keys were asked for at, which is how it is known that they were. */
        asked,
        close: () =>
          new Promise((closed) => {
            server.close(closed);
            server.closeAllConnections();
          }),
      }),
    );
  });

const provider = way === "oidc" ? await startProvider() : undefined;

// An app that goes by a certificate has no provider and checks no signature:
// a proxy in front of it does, and says whose certificate it was in a header.
// So the check stands where the proxy would, and writes the headers a proxy
// writes. What is the app's own, and is checked, is what it makes of them:
// above all that a subject is nobody's while the proxy has not said that the
// certificate held, or has said that an authority the app was not told of
// issued it.
const SUBJECT_HEADER = "x-smoke-client-subject";
const VERIFIED_HEADER = "x-smoke-client-verified";
const ISSUER_HEADER = "x-smoke-client-issuer";
const SUBJECT = "CN=SMOKE.TEST.A.1234567890,OU=Smoke,O=Formation,C=US";
/** The authority whose certificates sign people in, and one the proxy trusts for something else. */
const AUTHORITY = "CN=Smoke ID Authority,OU=Smoke,O=Formation,C=US";
const ANOTHER_AUTHORITY = "CN=Smoke Email Authority,OU=Smoke,O=Formation,C=US";
const CERTIFIED = {
  [SUBJECT_HEADER]: SUBJECT,
  [VERIFIED_HEADER]: "SUCCESS",
  [ISSUER_HEADER]: AUTHORITY,
};

/**
 * What a server is told about who is calling. Every setting is named, and
 * empty where there is nothing to say, so that one in the shell this check was
 * started from is never what the server reads.
 */
const NO_IDENTITY = {
  OIDC_ISSUER: "",
  OIDC_AUDIENCE: "",
  OIDC_JWKS_URL: "",
  OIDC_JWKS_UNENCRYPTED: "",
  OIDC_ROLES_CLAIM: "",
  OIDC_TOKEN_TYPE: "",
  OIDC_AUTHORIZED_PARTIES: "",
  CLIENT_CERT_SUBJECT_HEADER: "",
  CLIENT_CERT_ISSUER_HEADER: "",
  CLIENT_CERT_ISSUERS: "",
  CLIENT_CERT_VERIFIED_HEADER: "",
  CLIENT_CERT_VERIFIED_VALUE: "",
  CLIENT_CERT_ROLES: "",
};
// Each way's settings, made when asked for: only one of them has a provider.
const IDENTITY = {
  none: () => NO_IDENTITY,
  oidc: () => ({
    ...NO_IDENTITY,
    OIDC_ISSUER: ISSUER,
    OIDC_AUDIENCE: AUDIENCE,
    OIDC_JWKS_URL: provider.keysAt,
  }),
  "client-certificate": () => ({
    ...NO_IDENTITY,
    CLIENT_CERT_SUBJECT_HEADER: SUBJECT_HEADER,
    CLIENT_CERT_ISSUER_HEADER: ISSUER_HEADER,
    CLIENT_CERT_ISSUERS: JSON.stringify([AUTHORITY]),
    CLIENT_CERT_VERIFIED_HEADER: VERIFIED_HEADER,
    CLIENT_CERT_ROLES: JSON.stringify({ [SUBJECT]: ROLES }),
  }),
};

if (IDENTITY[way] === undefined) {
  throw new Error(`${directory} identifies its callers a way this check does not know: ${way}`);
}

const identity = IDENTITY[way]();

/** What a caller who should be let in sends to say who it is, each way. */
const CREDENTIALS = {
  none: () => ({}),
  oidc: () => ({ authorization: `Bearer ${provider.token()}` }),
  "client-certificate": () => CERTIFIED,
};

/** What the server says it lacks when it is started with nobody to ask, each way. */
const UNTOLD = {
  oidc: "OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL are not set",
  "client-certificate": "CLIENT_CERT_SUBJECT_HEADER is not set",
};

/**
 * Settings a server that identifies its callers must not start with, each
 * way, and what it has to say of them: half of whose certificates count, and
 * keys that would be fetched unencrypted from another machine, with nothing
 * said about it, with a yes where the host has to be said again, and with
 * that said where nothing is given up.
 */
const MISTOLD = {
  oidc: () => [
    {
      settings: { ...identity, OIDC_JWKS_URL: "http://sso.smoke.test/certs" },
      says: "OIDC_JWKS_URL is an http:// address on another machine",
    },
    {
      settings: {
        ...identity,
        OIDC_JWKS_URL: "http://sso.smoke.test/certs",
        OIDC_JWKS_UNENCRYPTED: "true",
      },
      says: "OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL",
    },
    {
      settings: { ...identity, OIDC_JWKS_UNENCRYPTED: "sso.smoke.test" },
      says: "OIDC_JWKS_UNENCRYPTED is set, and OIDC_JWKS_URL is not an http:// address on another machine",
    },
    {
      settings: { ...identity, OIDC_TOKEN_TYPE: "JWT" },
      says: "OIDC_TOKEN_TYPE can hold one thing, at+jwt",
    },
    {
      settings: { ...identity, OIDC_AUTHORIZED_PARTIES: "web-app,,cli" },
      says: "OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it",
    },
  ],
  "client-certificate": () => [
    {
      settings: { ...identity, CLIENT_CERT_ISSUERS: "" },
      says: "CLIENT_CERT_ISSUER_HEADER is set and CLIENT_CERT_ISSUERS is not",
    },
    {
      settings: { ...identity, CLIENT_CERT_ISSUER_HEADER: "" },
      says: "CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not",
    },
    {
      settings: { ...identity, CLIENT_CERT_ISSUERS: "[]" },
      says: "CLIENT_CERT_ISSUERS lists no issuer",
    },
  ],
};

/**
 * Asks with header lines exactly as given: a name, its value, the next name.
 * `fetch` cannot: it joins two headers of one name into one before they
 * leave, and a header sent twice is what these are for.
 */
const askInLines = (url, lines) =>
  new Promise((resolve, reject) => {
    const { hostname, port, pathname } = new URL(url);

    httpRequest(
      {
        hostname,
        port,
        path: pathname,
        agent: false,
        // Given as lines, nothing is added to them: the one header a server
        // will not do without is written here.
        headers: ["Host", `${hostname}:${port}`, ...lines],
      },
      (response) => {
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
          }),
        );
        response.on("error", reject);
      },
    )
      .once("error", reject)
      .end();
  });

/** A header's name and value as lines, for each header of an object. */
const lines = (headers) => Object.entries(headers).flat();

/**
 * That a caller who would be let in is nobody once a header that says who
 * they are arrives twice: a proxy that adds its header beside the caller's
 * own, where it should have written over it, hands on both.
 */
const refusedTwice = (base) => async (name, other, what) => {
  const good = lines(CREDENTIALS[way]());
  const before = [name, other, ...good];
  const after = [...good, name, other];
  const answers = await Promise.all(
    [before, after].flatMap((sent) => [
      askInLines(`${base}/tasks`, sent),
      askInLines(`${base}/whoami`, sent),
    ]),
  );

  expect(
    JSON.stringify(answers.map((answer) => answer.status)) === "[401,200,401,200]",
    `${what} sent twice was answered ${answers.map((answer) => answer.status).join(", ")}`,
  );
  expect(
    answers.every((answer) => answer.status === 401 || answer.body.kind === "anonymous"),
    `${what} sent twice was taken for somebody: ${JSON.stringify(answers.map((answer) => answer.body))}`,
  );
};

/** Asks as a caller who should be let in, where the app asks who is calling at all. */
const ask = (url, init = {}) =>
  fetch(url, { ...init, headers: { ...init.headers, ...CREDENTIALS[way]() } });

/** That a request with these headers is refused, and told what to come back with. */
const refusedBy = (base, challenge) => async (headers, what) => {
  const response = await fetch(`${base}/tasks`, { headers });

  expect(response.status === 401, `${what} was answered ${response.status}, not 401`);
  expect(
    response.headers.get("www-authenticate") === challenge,
    `${what} was refused without being told what to come back with`,
  );
};

/** That the description says how a caller identifies itself, and which operations ask. */
const checkDescription = async (base, says) => {
  // Open to anyone, and it says which operations are not.
  const described = await (await fetch(`${base}/openapi.json`)).json();

  expect(
    says(described.components.securitySchemes?.caller ?? {}),
    "the description does not say how a caller identifies itself",
  );
  expect(
    described.paths["/tasks"]?.get?.security !== undefined,
    "the description does not say that listing asks who is calling",
  );
  expect(
    described.paths["/tasks"]?.get?.responses?.["401"] !== undefined,
    "the description does not say that listing can answer 401",
  );
};

/** What a running server that goes by a proxy's word does with what a proxy did not say. */
const checkCertificates = async (base) => {
  const refused = refusedBy(base, "ClientCertificate");

  await refused({}, "a request with no certificate");
  await refused({ [SUBJECT_HEADER]: SUBJECT }, "a subject the proxy gave no verdict on");
  await refused(
    { [SUBJECT_HEADER]: SUBJECT, [VERIFIED_HEADER]: "FAILED:self signed certificate" },
    "a certificate the proxy says did not hold",
  );
  await refused({ [VERIFIED_HEADER]: "SUCCESS" }, "a verdict about nobody");
  // A subject is a name, and any authority the proxy trusts can write it.
  await refused(
    { ...CERTIFIED, [ISSUER_HEADER]: ANOTHER_AUTHORITY },
    "a certificate from an authority the app was not told of",
  );
  await refused(
    { [SUBJECT_HEADER]: SUBJECT, [VERIFIED_HEADER]: "SUCCESS" },
    "a certificate the proxy named no issuer for",
  );

  // Each header the app reads, sent twice: the caller's own beside the
  // proxy's, the proxy's said again, and a name cased another way.
  const twice = refusedTwice(base);

  await twice(SUBJECT_HEADER, "CN=SOMEBODY.ELSE,C=US", "a subject");
  await twice(SUBJECT_HEADER, SUBJECT, "the same subject");
  await twice(VERIFIED_HEADER, "SUCCESS", "the proxy's verdict");
  await twice(ISSUER_HEADER, AUTHORITY, "an issuer");
  await twice(SUBJECT_HEADER.toUpperCase(), SUBJECT, "a subject under a name cased another way");
  await twice(ISSUER_HEADER.toUpperCase(), AUTHORITY, "an issuer under a name cased another way");

  // And once, written out the same way, is somebody: it is the second
  // header that is refused, and not a request made line by line.
  const once = await askInLines(`${base}/whoami`, lines(CERTIFIED));

  expect(
    once.body.kind === "identified" && once.body.subject === SUBJECT,
    `a caller whose headers each arrived once was not identified: ${JSON.stringify(once.body)}`,
  );

  const admitted = await ask(`${base}/tasks`);
  const who = await (await ask(`${base}/whoami`)).json();
  const stranger = await (
    await fetch(`${base}/whoami`, {
      headers: { ...CERTIFIED, [SUBJECT_HEADER]: "CN=SOMEBODY.ELSE,C=US" },
    })
  ).json();

  expect(admitted.status === 200, `a caller the proxy vouches for was answered ${admitted.status}`);
  expect(
    who.kind === "identified" && who.subject === SUBJECT,
    `the caller was not taken for the subject the proxy named: ${JSON.stringify(who)}`,
  );
  expect(
    who.issuer === AUTHORITY,
    `the caller was not told which authority they were let in under: ${JSON.stringify(who)}`,
  );
  expect(
    JSON.stringify(who.roles) === JSON.stringify(ROLES),
    `the caller was not given the roles written down for them: ${JSON.stringify(who.roles)}`,
  );
  expect(
    stranger.kind === "identified" && stranger.roles.length === 0,
    `somebody nothing is written down for was given roles: ${JSON.stringify(stranger)}`,
  );

  await checkDescription(base, (scheme) => scheme.type === "mutualTLS");
};

/** What a running server that checks tokens does with ones it should not believe. */
const checkTokens = async (base) => {
  const refused = refusedBy(base, "Bearer");
  const bearing = (token) => ({ authorization: `Bearer ${token}` });

  await refused({}, "a request with no token");
  await refused(
    bearing(tokenFrom(newKeys().privateKey)),
    "a token signed with a key the provider does not publish",
  );
  await refused(
    bearing(provider.token({ exp: Math.floor(Date.now() / 1000) - 60 })),
    "an expired token",
  );
  await refused(
    bearing(provider.token({ aud: "another-service" })),
    "a token meant for another service",
  );
  await refused(
    bearing(provider.token({ iss: "https://elsewhere.smoke.test" })),
    "a token from another provider",
  );
  // What an application is handed when somebody signs in to it, signed by
  // the same provider with the same key and, by a mistake in somebody's
  // settings, for this service's own audience: every other check passes.
  await refused(
    bearing(provider.token({ typ: "ID" })),
    "a token that says it is an ID token among its claims",
  );
  await refused(
    bearing(provider.token({ at_hash: "LDktKdoQak3Pk0cnXxCltA" })),
    "a token that carries at_hash, as an ID token does",
  );
  await refused(
    bearing(provider.token({}, { typ: "dpop+jwt" })),
    "a token whose header says it is something other than an access token",
  );
  // Amazon Cognito's ID token, which is marked in no other way.
  await refused(
    bearing(provider.token({ token_use: "id" })),
    "a token that says it is for something other than access",
  );
  // Good only with a proof that whoever sends it holds a key, which nothing
  // here checks.
  await refused(
    bearing(provider.token({ cnf: { jkt: "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" } })),
    "a token bound to a key",
  );

  // A token beside the caller's own, and the same token said again: what
  // reads the first of two would take either for the caller's.
  const twice = refusedTwice(base);

  await twice("Authorization", "Bearer theirs", "a token");
  await twice("authorization", `Bearer ${provider.token()}`, "a good token");
  await twice("AUTHORIZATION", "Bearer theirs", "a token under a name cased another way");

  const once = await askInLines(`${base}/whoami`, lines(CREDENTIALS[way]()));

  expect(
    once.body.kind === "identified" && once.body.subject === "smoke",
    `a caller whose token arrived once was not identified: ${JSON.stringify(once.body)}`,
  );

  const admitted = await ask(`${base}/tasks`);

  expect(
    admitted.status === 200,
    `a caller the provider vouches for was answered ${admitted.status}`,
  );
  expect(
    provider.asked.length > 0,
    "the provider's keys were never asked for, so nothing was checked against them",
  );

  await checkDescription(base, (scheme) => scheme.scheme === "bearer");
};

/** What a running server that identifies its callers does with ones it should not believe. */
const CHECK_CALLERS = { oidc: checkTokens, "client-certificate": checkCertificates };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitFor = async (url, attempts) => {
  const answered = await fetch(url).then(
    (response) => response.ok,
    () => false,
  );

  if (answered) return;
  if (attempts === 0) throw new Error(`nothing answered at ${url}`);
  await sleep(250);
  await waitFor(url, attempts - 1);
};

const expect = (condition, message) => {
  if (!condition) throw new Error(`smoke check failed: ${message}`);
};

/** Whether the app answers GraphQL, as its config says. */
const graph = ["graph", "subgraph"].includes(config.server.graphql);

/**
 * A query, asked of the built server: the one task, by the list and by its
 * key. The package that reads a query is not in the bundle. It is found
 * beside it when the server starts, like every other the project depends on,
 * and nothing but starting the bundle and asking shows that it is.
 *
 * And asked again by nobody, in an app that identifies its callers: the field
 * says what the route says, and hands nothing over.
 */
const checkGraph = async (base, id) => {
  const asked = (headers) =>
    fetch(`${base}/graphql`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ query: `{ tasks { total } task(id: "${id}") { title } }` }),
    });
  const answered = await asked(CREDENTIALS[way]());
  const said = await answered.json();

  expect(answered.status === 200, `POST /graphql answered ${answered.status}`);
  expect(
    said.data?.tasks?.total === 1 && said.data?.task?.title === "Write the docs",
    `a query did not answer with the task the routes stored: ${JSON.stringify(said)}`,
  );

  if (!identified) return;

  const unsigned = await (await asked({})).json();

  expect(
    unsigned.data?.tasks === null &&
      unsigned.data?.task === null &&
      unsigned.errors?.every((error) => error.extensions?.error === "unauthenticated") === true,
    `a query from nobody was not refused as the routes refuse nobody: ${JSON.stringify(unsigned)}`,
  );
};

/**
 * The environment a built entry point runs in. With no `dataDir`, `DATA_DIR`
 * is not set at all, whatever this process inherited: that is what somebody
 * who has just created the project and started it has. `DATABASE_URL` is
 * not set either, and is taken out and not emptied: one that is there and
 * empty is something the server refuses to start on.
 *
 * And `HOST` is this machine alone. Left to itself the server listens on
 * every address the machine has, which is right in a container and not for
 * a check run at a desk.
 */
const environment = (port, dataDir, settings = identity) => {
  const { DATA_DIR: _inherited, DATABASE_URL: _elsewhere, ...inherited } = process.env;

  return {
    ...inherited,
    PORT: String(port),
    HOST: "127.0.0.1",
    ...settings,
    ...(dataDir === undefined ? {} : { DATA_DIR: dataDir }),
  };
};

/**
 * Runs the built server until `body` settles, then stops it and waits for it
 * to exit. `dataDir` undefined leaves the server to its own default.
 */
const withServer = async (dataDir, body) => {
  const port = await freePort();
  const server = spawn(process.execPath, ["dist/server.js"], {
    cwd: app,
    env: environment(port, dataDir),
    stdio: ["ignore", "pipe", "pipe"],
  });
  const output = [];

  server.stdout.on("data", (chunk) => output.push(String(chunk)));
  server.stderr.on("data", (chunk) => output.push(String(chunk)));

  const exited = new Promise((resolve) => server.once("exit", resolve));
  const base = `http://127.0.0.1:${port}`;

  try {
    await waitFor(`${base}/health`, 80);
    return await body(base);
  } catch (cause) {
    console.error(output.join(""));
    throw cause;
  } finally {
    server.kill();
    await exited;
  }
};

/**
 * Runs one of the app's built entry points to completion: from the app's root,
 * or from `cwd`, the way a deploy step does when it gets its folder wrong.
 */
const runBuilt = (entry, dataDir, cwd = app, settings = identity) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, [join(app, "dist", entry)], {
      cwd,
      env: environment(0, dataDir, settings),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = [];

    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    child.once("exit", (code) => resolve({ code, output: output.join("") }));
  });

const dataDir = await mkdtemp(join(tmpdir(), "formation-smoke-"));
// A migration the database has not had, as `formation sync` would leave one
// after a schema changed. Written into the app for the length of this check.
const probe = join(app, "migrations", "9000_smoke_probe.sql");
// One more that will never run: a capital and a hyphen are not in a
// migration's name, which is how one written by hand goes missing.
const misnamed = join(app, "migrations", "9001_Smoke-Probe.sql");
// A folder with no migrations in it, to run the migrate script from.
const elsewhere = await mkdtemp(join(tmpdir(), "formation-smoke-elsewhere-"));
// Where the template keeps its data when nobody tells it where: in the app.
const defaultData = join(app, ".data");
// Windows lets go of a stopped process's files a moment after it exits.
const gone = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 };

try {
  // The first start of a project nobody has configured: no DATA_DIR, so the
  // data goes in `.data/postgres` under the app, a folder two levels deep that
  // a new project does not have. Every other step here names a temporary
  // folder that already exists, which is how this one, the first thing the
  // README tells a new user to do, failed on ENOENT without a check noticing.
  // Whatever `.data` an earlier run or a person trying the app left behind
  // goes first: the claim is about a project that has never been started.
  await rm(defaultData, gone);

  // An app that identifies its callers and is not told how does not start. It
  // says which settings it lacks, and it has opened nothing by then.
  if (identified) {
    const untold = await runBuilt("server.js", dataDir, app, NO_IDENTITY);

    expect(untold.code === 1, `the server started with nobody to ask (exit ${untold.code})`);
    expect(
      untold.output.includes(UNTOLD[way]),
      `the server did not say which settings it lacks: ${untold.output}`,
    );

    // Nor one told something it must not go by. One after another: each is
    // a process, and nothing is gained by starting them at once.
    await MISTOLD[way]().reduce(async (before, { settings, says }) => {
      await before;

      const mistold = await runBuilt("server.js", dataDir, app, settings);

      expect(mistold.code === 1, `the server started although: ${says} (exit ${mistold.code})`);
      expect(mistold.output.includes(says), `the server did not say "${says}": ${mistold.output}`);
    }, Promise.resolve());
  }

  await withServer(undefined, async (base) => {
    const page = await (await ask(`${base}/tasks`)).json();
    const kept = await stat(join(defaultData, "postgres")).then(
      (entry) => entry.isDirectory(),
      () => false,
    );

    expect(page.total === 0, `a first start did not serve an empty list (${page.total})`);
    expect(kept, "a first start did not keep its data in .data/postgres");
  });
  await rm(defaultData, gone);

  const id = await withServer(dataDir, async (base) => {
    if (identified) await CHECK_CALLERS[way](base);

    const created = await ask(`${base}/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Write the docs", dueOn: "2026-12-01" }),
    });
    const task = await created.json();

    expect(created.status === 201, `POST /tasks answered ${created.status}`);
    expect(task.done === false, "the schema's default for `done` was not applied");
    expect(task.priority === "normal", "the schema's default for `priority` was not applied");
    expect(task.createdAt === task.updatedAt, "the timestamps were not stamped together");
    expect(created.headers.get("location") === `/tasks/${task.id}`, "no Location for the new task");

    const rejected = await ask(`${base}/tasks`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "" }),
    });

    expect(rejected.status === 422, `an empty title answered ${rejected.status}`);
    expect((await rejected.json()).issues[0].path === "title", "the issue is not at `title`");

    // The description is worked out at run time from the validators, so it is
    // one more thing only the built bundle can show to work.
    const described = await (await fetch(`${base}/openapi.json`)).json();

    expect(described.openapi === "3.1.0", "the app does not serve an OpenAPI 3.1 document");
    expect(
      described.paths["/tasks"]?.post?.requestBody !== undefined,
      "the description does not say how to create a task",
    );
    expect(
      described.components.schemas.TaskInput.properties.title.maxLength === 200,
      "the description does not carry the schema's own rules",
    );
    expect(
      typeof described.info.title === "string" && described.info.title !== "API",
      "the description is not under the project's own name",
    );

    return task.id;
  });

  // A second process over the same data directory: the table is already
  // there, and so is the task.
  await withServer(dataDir, async (base) => {
    const found = await ask(`${base}/tasks/${id}`);
    const page = await (await ask(`${base}/tasks`)).json();

    expect(found.status === 200, `the task did not survive a restart (${found.status})`);
    expect(page.total === 1, `expected one task after a restart, found ${page.total}`);

    if (graph) await checkGraph(base, id);
  });

  // A database that holds data is never changed by starting the server. With a
  // migration pending it must stop and say what to run, not apply it. The
  // probe has no final semicolon, the way a pasted statement often has none:
  // the runner has to end it before the line that records it.
  await writeFile(probe, 'create table "smoke_probe" ("id" integer primary key)', "utf8");
  await writeFile(misnamed, 'create table "smoke_misnamed" ("id" integer primary key);\n', "utf8");

  const refused = await runBuilt("server.js", dataDir);

  expect(refused.code === 1, `the server started over a pending migration (exit ${refused.code})`);
  expect(refused.output.includes("npm run migrate"), "the refusal does not say what to run");
  expect(
    refused.output.includes("9001_Smoke-Probe.sql"),
    "the server did not say which file it will never apply",
  );

  // Run from a folder that has no migrations/, the script must fail: "nothing
  // to migrate" and a zero exit there is a deploy that looks like it worked.
  const misplaced = await runBuilt("migrate.js", dataDir, elsewhere);

  expect(misplaced.code !== 0, "migrate exited 0 from a folder with no migrations directory");
  expect(
    misplaced.output.includes("Cannot read the migrations directory"),
    `migrate did not say that it found no migrations directory: ${misplaced.output}`,
  );

  const migrated = await runBuilt("migrate.js", dataDir);

  expect(migrated.code === 0, `migrate failed: ${migrated.output}`);
  expect(
    migrated.output.includes("Applied 9000_smoke_probe.sql"),
    `migrate did not apply what was pending, and only that: ${migrated.output}`,
  );
  expect(
    migrated.output.includes("9001_Smoke-Probe.sql"),
    "migrate did not say which file it will never apply",
  );

  await withServer(dataDir, async (base) => {
    const page = await (await ask(`${base}/tasks`)).json();

    expect(page.total === 1, "the task did not survive the migration");
  });

  console.log(
    `${directory}: starts with nothing configured, serves, validates, describes itself, keeps its data across a restart, and waits for its migrations to be run${
      graph ? ", answers a query with what its routes stored" : ""
    }${
      {
        none: "",
        oidc: ", and lets in only the callers its identity provider vouches for, by keys it fetched",
        "client-certificate":
          ", and lets in only the callers whose certificate the proxy in front says held",
      }[way]
    }`,
  );
} finally {
  await provider?.close();
  await rm(probe, { force: true });
  await rm(misnamed, { force: true });
  await rm(elsewhere, gone);
  await rm(dataDir, gone);
  // Again, for a run that stopped between making it and removing it.
  await rm(defaultData, gone);
}
