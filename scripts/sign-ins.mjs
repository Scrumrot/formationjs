// What a clean-room journey holds of a project created to ask who is calling,
// for both journeys: `clean-room-rust.mjs`, which walks the Rust templates
// that way, and `clean-room.mjs`, which walks the TypeScript service and
// whole app that way.
//
// The two journeys are run differently: one waits on each command and ends at
// the first step that says what went wrong, and the other runs every step as
// a value. What a project created with `--auth` is to somebody starting it is
// the same in both languages, on purpose: the same settings, the same words
// when it stops, the same answers from `/whoami`, the same files to fill in
// on a cluster. So that is here once, and each journey asks it in its own
// way. A check that is written twice is two checks that drift apart, and the
// one that drifted is the one nobody reads.
//
//   SIGN_INS            each way of asking that is walked, and what a project
//                       created that way is told, says and answers
//   callerFault         who a program takes a caller for, at one address
//   elsewhereFault      what a program answers a write that a page of
//                       another site had a browser send, at one address
//   pageFault           what a page is told about signing in
//   readmeFault         that a README gives the lines the journey runs as
//                       its own
//   serveKeysBeside     the stand-in for a provider, in a container
//   identityFilledIn    a cluster of one's own told who to believe, as the
//                       project's files say to, after the apply that has to
//                       fail for a project that checks tokens
//   identityMistold     that what a built overlay tells the servers is what
//                       the journey's requests are somebody's under
//   toldOnAws           what the overlay for AWS is told, and who has to be
//                       somebody and nobody there, for `awsOverlay`
//   pageShared          what a pod that serves the app tells its page
//   authorityInCompose  a provider behind an authority of its own, in compose
//
// What is each journey's own stays there: which templates are walked which
// way, what a project is promised to hold, and how a program is started.
//
// The functions that ask something return what the module they sit beside
// returns: `{ kind: "held" }` or `{ kind: "failed", why, output }`, and the
// two that ask one address return the failure in words, or nothing.
import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { certificates, doorHeaders } from "./aws-stand-in.mjs";
import { madeForARun } from "./balancer-stand-in.mjs";
import { identityFault, identityOffer, identityTold } from "./overlay-rules.mjs";
import {
  AUDIENCE,
  ISSUER,
  KEYS_PATH,
  KEYS_PORT,
  KEYS_SERVED,
  KEYS_SERVED_OVER_TLS,
  KEYS_TLS_PORT,
  SERVES_KEYS,
  SERVES_KEYS_OVER_TLS,
  WHO,
  standInProvider,
} from "./provider-stand-in.mjs";
import { overARegistry } from "./registry-faults.mjs";
import { frontTold } from "./rollout.mjs";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** How long one request may go unanswered. */
const ANSWERED_WITHIN = 30 * SECOND;

/**
 * For what is run inside a cluster's container. The longest of those are the
 * waits of a deploy, which give up by themselves after four minutes, so one
 * that is still there after five has stopped answering.
 */
const IN_CLUSTER = 5 * MINUTE;

const held = { kind: "held" };
const failed = (why, output = "") => ({ kind: "failed", why, output });
const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** A command, waited for, as the modules beside this one run theirs. */
const shOnce = (command, args, { timeout = 10 * MINUTE, input, env } = {}) => {
  const ran = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    // One it cannot refuse: see `sh` in clean-room-rust.mjs.
    killSignal: "SIGKILL",
    input,
    env,
    windowsHide: true,
  });

  return {
    status: ran.status,
    stdout: ran.stdout ?? "",
    said: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error === undefined ? "" : String(ran.error)}`,
  };
};

// Through `overARegistry`: a docker command a registry failed is run again
// (`scripts/registry-faults.mjs`).
const sh = overARegistry(shOnce, ({ said }) => said);

/** Until a check holds, asked every so often, for so long. Resolves whether it ever did. */
const within = async (check, milliseconds, every = 500) => {
  const deadline = Date.now() + milliseconds;
  const attempt = async () => {
    if (await check()) return true;
    if (Date.now() > deadline) return false;
    await pause(every);
    return attempt();
  };

  return attempt();
};

// ---- Who is asked, and what they are told -----------------------------------------

// For a certificate, the names are the ones a project's README gives somebody
// for trying it by hand with no proxy, and that its overlay for a cluster of
// one's own offers behind a `#` (`deploy/kubernetes/local/identity.yaml`).
// Made up there as they are here, and held to be the same (`readmeFault`,
// `identityMistold`): a request is somebody's on a cluster because the
// project's file and its README agree, and not because this says so.
export const SUBJECT = "CN=ME";
export const AUTHORITY = "CN=MY AUTHORITY";

/**
 * A provider's keys and tokens. Made for every run that imports this, and used
 * by the one that checks tokens: a moment, beside the minutes a journey takes.
 */
export const PROVIDER = standInProvider();

const bearer = (token) => ({ authorization: `Bearer ${token}` });

/** The name the app goes by at the provider. Made up: nothing asks the stand-in whether it knows it. */
const CLIENT = "the-app-the-journey-made-up";

/** A page that signs nobody in is told nothing. */
const NO_SIGN_IN = { said: {}, names: {}, reaches: [], shared: {} };

// The ways of asking who is calling that are walked, each with what a project
// created that way is to somebody starting it, whatever its language. Which
// templates each is walked for, and what a project is then promised to hold,
// are each journey's own.
//
// - `untold`: what the program says as it stops, started told nothing. Not
//   there for a project that asks nobody, which starts told nothing.
// - `told`: the settings it is then started with. A function of where a
//   provider's keys are, as the program reaches them from where it runs
//   (`url`, and `host` where they come from another machine and that has to
//   be said a second time). Only a project that checks tokens reads it.
// - `keys`: whether the program fetches a provider's keys, and so needs the
//   stand-in served where it can reach it. `unsaid` is then what it says as
//   it stops, told of keys on another machine and not that they come
//   unencrypted.
// - `somebody`: the headers of a request that is somebody's under those
//   settings, `carrying`, what those are in words, and `known`, whether an
//   answer from `/whoami` is that somebody.
// - `nobodies`: requests that have to be nobody's, each with what it is, in
//   words a failure can quote, and its headers.
// - `asWhom`: how a step's name ends where the program was asked who is
//   calling.
// - `page`: what the page is told about signing in, by whichever program
//   serves it. `said` is the settings that are the page's alone, beside
//   `told`, which compose is started with; `names` is what the page then has
//   to hold, by the name of each `<meta>`; `reaches` is the origins its
//   policy has to let it send requests to; and `shared` is what of `names` a
//   pod that serves the app is told on a cluster with nothing more written,
//   because it reads the ConfigMap the servers read. All empty for a project
//   whose page signs nobody in.
// - `readme`: lines the project's README has to hold, word for word, because
//   the journey runs them as the README's own.
// - `behindDoor`: whether what vouches for a caller on AWS is the load
//   balancer Terraform makes, so that the overlay applied there is the one
//   with a way in.
//
// For a certificate, `told`, `somebody` and the last two of `nobodies` are
// the README's own lines, under Who is calling: what it gives somebody to
// "be somebody to the service" with no proxy, and what it says is then
// answered nobody. In the Rust READMEs that passage is a journey's doing: the
// lines that were there started a program that stops, which was found by
// running them. In the README of the TypeScript whole app it is too: the
// passage was not there at all, while the file for a cluster of one's own and
// the README's own section on Kubernetes both sent the reader to it.
//
// `behindDoor` is true for it, and for no other. On AWS what vouches for a
// certificate is the load balancer Terraform makes, and the settings come
// from what Terraform says of it (`deploy/kubernetes/aws-door`): under the
// overlay for AWS alone such a project's servers are told nothing, and stop.
//
// For tokens, `told` is the three settings the program does not start
// without, and the fourth only where the keys come from another machine. A
// token is the same wherever the program runs: the provider is a name its
// tokens carry and the program compares, and nothing is asked there. The keys
// are another address, and that one differs with the place.
export const SIGN_INS = {
  none: {
    untold: undefined,
    told: () => ({}),
    keys: false,
    unsaid: undefined,
    somebody: {},
    carrying: "nothing",
    known: () => true,
    nobodies: [],
    asWhom: "",
    page: NO_SIGN_IN,
    readme: [],
    behindDoor: false,
  },
  "client-certificate": {
    untold: "CLIENT_CERT_SUBJECT_HEADER is not set",
    told: () => ({
      CLIENT_CERT_SUBJECT_HEADER: "x-client-subject",
      CLIENT_CERT_ISSUER_HEADER: "x-client-issuer",
      CLIENT_CERT_ISSUERS: JSON.stringify([AUTHORITY]),
    }),
    keys: false,
    unsaid: undefined,
    somebody: { "x-client-subject": SUBJECT, "x-client-issuer": AUTHORITY },
    carrying: `the subject ${SUBJECT} and the issuer ${AUTHORITY}, as a proxy writes them`,
    known: (answer) =>
      answer?.kind === "identified" && answer.subject === SUBJECT && answer.issuer === AUTHORITY,
    nobodies: [
      { what: "neither header", headers: {} },
      { what: "the subject alone", headers: { "x-client-subject": SUBJECT } },
      {
        what: "an issuer that is not on the list",
        headers: { "x-client-subject": SUBJECT, "x-client-issuer": "CN=ANOTHER AUTHORITY" },
      },
    ],
    asWhom: ", and takes a caller for whoever the proxy's headers say, and for nobody without them",
    // The proxy signs somebody in before the page is asked for.
    page: NO_SIGN_IN,
    readme: [
      "CLIENT_CERT_SUBJECT_HEADER=x-client-subject \\",
      "CLIENT_CERT_ISSUER_HEADER=x-client-issuer \\",
      `CLIENT_CERT_ISSUERS='${JSON.stringify([AUTHORITY])}' \\`,
      `curl -H 'x-client-subject: ${SUBJECT}' -H 'x-client-issuer: ${AUTHORITY}'`,
    ],
    behindDoor: true,
  },
  oidc: {
    untold: "OIDC_ISSUER, OIDC_AUDIENCE, OIDC_JWKS_URL are not set",
    told: ({ url, host }) => ({
      OIDC_ISSUER: ISSUER,
      OIDC_AUDIENCE: AUDIENCE,
      OIDC_JWKS_URL: url,
      ...(host === undefined ? {} : { OIDC_JWKS_UNENCRYPTED: host }),
    }),
    keys: true,
    unsaid: "OIDC_JWKS_URL is an http:// address on another machine",
    somebody: bearer(PROVIDER.good),
    carrying: "a token the provider's key signed, for this service, naming somebody",
    known: (answer) => answer?.kind === "identified" && answer.subject === WHO,
    nobodies: [
      { what: "no token", headers: {} },
      ...PROVIDER.refused.map(({ what, token }) => ({ what, headers: bearer(token) })),
    ],
    asWhom:
      ", and takes a caller for whoever a token names that the provider's key signed, and for nobody with any other",
    page: {
      said: { OIDC_CLIENT_ID: CLIENT },
      names: { "oidc-issuer": ISSUER, "oidc-client-id": CLIENT },
      reaches: [new URL(ISSUER).origin],
      // The provider and not the app's name there, which the file a project
      // is created with has no line for: its README says it is one to add.
      shared: { "oidc-issuer": ISSUER },
    },
    readme: [],
    behindDoor: false,
  },
};

/** Whether a project created this way asks who is calling. */
export const asks = (signIn) => signIn.untold !== undefined;

/**
 * Every setting a program is told who to believe by, said to be nothing: what
 * a program is started with to be started told nothing, whatever the process
 * that starts it inherited. The keys are said to be nowhere, on a host that is
 * said: every name `told` can give is then among them.
 */
export const untoldOf = (signIn) =>
  Object.fromEntries(
    Object.keys(signIn.told({ url: "", host: "" })).map((name) => [name, undefined]),
  );

// ---- Asking one address -------------------------------------------------------------

/** What an answer holds, where it is JSON, and nothing where it is not. */
export const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * Asks a server something. It never rejects: a connection that was refused,
 * or dropped, or left unanswered for half a minute (or for `patience`), is a
 * reply with status 0 whose text is what went wrong. `header` is one of the
 * answer's headers, empty where it has none.
 *
 * The limit is a timer that keeps this process going, which the one in
 * `AbortSignal.timeout` does not. Docker's proxy takes a connection for a
 * container that does not listen yet and then shuts it, and Node's `fetch` has
 * been seen to go on waiting after that. With nothing else to wait for, the
 * whole run ended there (exit 13) and left its containers behind.
 */
export const ask = async (url, init = {}, patience = ANSWERED_WITHIN) => {
  const limit = new AbortController();
  const timer = setTimeout(
    () => limit.abort(new Error(`no answer in ${patience / SECOND} seconds`)),
    patience,
  );

  try {
    const response = await fetch(url, { ...init, signal: limit.signal });
    const text = await response.text();

    return {
      status: response.status,
      text,
      body: parsed(text),
      header: (name) => response.headers.get(name) ?? "",
    };
  } catch (cause) {
    return { status: 0, text: String(cause?.cause ?? cause), body: undefined, header: () => "" };
  } finally {
    clearTimeout(timer);
  }
};

/** What a reply was, for a failure to say: its status, or what went wrong where there was none. */
export const answered = (reply) =>
  reply.status === 0 ? `nothing (${reply.text})` : `${reply.status}`;

/**
 * What is wrong with who a program takes a caller for, or nothing. Asked of a
 * program that was told what `signIn.told` gives, at `base`, with its API
 * under `api`. A project that asks nobody has nothing to be wrong.
 *
 * It is the README's own claim, at each place the program runs: a request
 * with what the proxy writes is that somebody's, issuer and all, and one with
 * less is nobody's, which a create is then refused to. The same of a token:
 * one the provider's key signed for this service is whoever it names, and any
 * other is nobody's. And where the program serves its app, that `/whoami` at
 * the root is the app's page: the line somebody would have typed after
 * starting the program asks the app there, and the README says so.
 *
 * Each request is said in words and never by its headers: a token is a
 * thousand characters that say nothing to whoever reads the failure, and the
 * good one is good for two hours wherever a log of it ends up.
 */
export const callerFault = async (signIn, base, api) => {
  if (!asks(signIn)) return undefined;

  const whoami = (headers) => ask(`${base}${api}/whoami`, { headers });
  const known = await whoami(signIn.somebody);

  if (!signIn.known(known.body)) {
    return `asked who a request with ${signIn.carrying} is from, ${api}/whoami answered ${answered(known)}: ${known.text.slice(0, 200)}`;
  }

  const strangers = await signIn.nobodies.reduce(
    async (earlier, { what, headers }) => [
      ...(await earlier),
      { what, reply: await whoami(headers) },
    ],
    Promise.resolve([]),
  );
  const believed = strangers.find(({ reply }) => reply.body?.kind !== "anonymous");

  if (believed !== undefined) {
    return `a request with ${believed.what} is nobody's, and ${api}/whoami answered ${answered(believed.reply)}: ${believed.reply.text.slice(0, 200)}`;
  }

  const refused = await ask(`${base}${api}/tasks`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Write the docs" }),
  });

  if (refused.status !== 401 || refused.header("www-authenticate") === "") {
    return `a create by nobody answered ${answered(refused)}, with "${refused.header("www-authenticate")}" for what to come back with`;
  }
  if (api === "") return undefined;

  const page = await ask(`${base}/whoami`, { headers: signIn.somebody });

  return page.status === 200 && page.text.toLowerCase().includes("<!doctype html")
    ? undefined
    : `/whoami at the root, where the app is, answered ${answered(page)} and not the app's page: ${page.text.slice(0, 200)}`;
};

/**
 * What is wrong with what a program answers a write that a page of another
 * site had a browser send, or nothing. Asked at `base`, with the API under
 * `api`, of every project: one that asks nobody refuses such a write as the
 * others do.
 *
 * Each write is sent as `signIn.somebody`, whom the program lets in, because
 * that is the finding: a browser shows a certificate, and sends a cookie,
 * for a request whichever page had it sent, so such a write arrives as
 * somebody's. Three are sent, and none may be taken:
 *
 * - as `fetch(url, { method: "POST", mode: "no-cors", credentials: "include",
 *   body })` sends one: text that reads as JSON, called text, from a page the
 *   browser says is of another site. Refused where it arrives: 403, and
 *   `cross_site`.
 * - called JSON, from a sibling of this site. Refused there too.
 * - the first again with what the browser says of it taken off, which is what
 *   would be left to the routes. Refused by them for what it calls its body:
 *   415, and `unsupported_media_type`.
 *
 * And the list holds as many records after as before, where it says how
 * many. A status alone would also be what a program answers that stored the
 * record and then said no.
 */
export const elsewhereFault = async (signIn, base, api) => {
  const at = `${base}${api}/tasks`;
  const body = JSON.stringify({ title: "Not this page's to write" });
  const AS_TEXT = "text/plain;charset=UTF-8";
  const held = async () => (await ask(at, { headers: signIn.somebody })).body?.total;
  const written = (headers) =>
    ask(at, { method: "POST", headers: { ...signIn.somebody, ...headers }, body });
  const before = await held();
  const sent = [
    {
      what: "from a page of another site, as text",
      reply: await written({
        "content-type": AS_TEXT,
        origin: "https://elsewhere.example",
        "sec-fetch-site": "cross-site",
      }),
      status: 403,
      error: "cross_site",
    },
    {
      what: "from a sibling of this site, as JSON",
      reply: await written({ "content-type": "application/json", "sec-fetch-site": "same-site" }),
      status: 403,
      error: "cross_site",
    },
    {
      what: "that says nothing of where it is from, as text",
      reply: await written({ "content-type": AS_TEXT }),
      status: 415,
      error: "unsupported_media_type",
    },
  ];
  const taken = sent.find(
    ({ reply, status, error }) => reply.status !== status || reply.body?.error !== error,
  );

  if (taken !== undefined) {
    return `a create ${taken.what}, with ${signIn.carrying ?? "nothing to say who sent it"}, was to be answered ${taken.status} (${taken.error}), and ${api}/tasks answered ${answered(taken.reply)}: ${taken.reply.text.slice(0, 200)}`;
  }

  const after = await held();

  return typeof before !== "number" || after === before
    ? undefined
    : `${api}/tasks held ${before} before three writes it refused, and ${after} after`;
};

/**
 * What is wrong with what a page is told about signing in, or nothing. Asked
 * of whichever program serves the page, at `base`, started with `signIn.told`
 * and `signIn.page.said`. A project whose page signs nobody in has nothing to
 * be wrong.
 *
 * The app reads where to send somebody from its own page, and may send a
 * request only where the page's policy lets it. So a page that says nothing
 * signs nobody in, and one that names the provider under a policy that leaves
 * the provider out does no better, and neither shows in any request a
 * journey makes for a record. Both are settings handed from one program's
 * start to a page another program reads.
 */
export const pageFault = async (signIn, base) => {
  const { names, reaches } = signIn.page;

  if (Object.keys(names).length === 0) return undefined;

  const page = await ask(`${base}/`);
  const saidOf = (name) =>
    new RegExp(`<meta name="${name}" content="([^"]*)"`).exec(page.text)?.[1];
  const untold = Object.keys(names).find((name) => saidOf(name) !== names[name]);

  if (untold !== undefined) {
    return `the page was to be told "${names[untold]}" under ${untold}, and holds ${JSON.stringify(saidOf(untold) ?? null)} there`;
  }

  const lets = (/connect-src ([^;]*)/.exec(page.header("content-security-policy"))?.[1] ?? "")
    .split(" ")
    .filter((origin) => origin !== "");
  const shut = reaches.find((origin) => !lets.includes(origin));

  return shut === undefined
    ? undefined
    : `the page may send requests to "${lets.join(" ")}", which leaves out ${shut}, where it is told to sign somebody in`;
};

/**
 * What is wrong with a project's README, for a journey that runs lines of it
 * as the README's own, or nothing. Each line is looked for whole, as a line
 * of the file with what is around it let go: a passage that was reworded is a
 * journey that no longer runs what the README says, and is said.
 */
export const readmeFault = (signIn, readme) => {
  const lines = readme.split("\n").map((line) => line.trim());
  const missing = signIn.readme.filter((line) => !lines.some((held) => held.startsWith(line)));

  return missing.length === 0
    ? undefined
    : `README.md does not give, as a line of its own, what this journey runs as its lines for trying the project by hand with no proxy: ${missing.map((line) => JSON.stringify(line)).join(", ")}`;
};

// ---- The stand-in for a provider, beside the project ------------------------------------

/** Where the keys are, as a container on the same network as the stand-in called `name` reaches them. */
export const keysBesideOf = (name) => ({
  url: `http://${name}:${KEYS_PORT}${KEYS_PATH}`,
  host: `${name}:${KEYS_PORT}`,
});

/**
 * The stand-in for a provider: a container called `name` that serves the
 * keys, on a network of the run's own called `network`, which it makes. By
 * name, because a name is what a network of one's own answers for, and it is
 * the name the project is told twice: in the address of the keys, and again
 * as the host they come unencrypted from.
 *
 * On the image the project's own `dockerfile` builds its app on, which the
 * build before this has just used: nothing of the journey's own to fetch or
 * to keep in step with the project. The line is taken whole, digest and all,
 * and run as it is written: the Dockerfile names the image by what it is, and
 * a name put together here from its tag would be whatever that tag is pointed
 * at today, which is a second image to fetch on the day the two differ.
 *
 * The keys go in its environment, so that nothing is written to a folder and
 * mounted: a folder of this machine's is not one every engine can show a
 * container.
 */
export const serveKeysBeside = async ({ dockerfile, named, name, network }) => {
  const node = /^ARG NODE_IMAGE=(\S+)$/m.exec(readFileSync(dockerfile, "utf8"))?.[1];

  if (node === undefined) {
    return failed(
      `the project's ${named} does not say which Node it builds the app on (ARG NODE_IMAGE)`,
    );
  }

  const made = sh("docker", ["network", "create", network]);

  if (made.status !== 0) return failed("no network could be made for the stand-in", made.said);

  const ran = sh("docker", [
    "run",
    "--detach",
    "--name",
    name,
    "--network",
    network,
    "--env",
    `JWKS=${PROVIDER.jwks}`,
    node,
    "node",
    "--eval",
    SERVES_KEYS,
  ]);

  if (ran.status !== 0) return failed("the stand-in for a provider did not start", ran.said);

  const served = () => sh("docker", ["exec", name, "node", "--eval", KEYS_SERVED]).status === 0;

  return (await within(served, 30 * SECOND))
    ? held
    : failed(
        "the keys were not being served after half a minute",
        sh("docker", ["logs", name]).said,
      );
};

/** The networks a container is on, by name. */
export const networksOf = (container) =>
  sh("docker", [
    "inspect",
    "--format",
    "{{range $name, $held := .NetworkSettings.Networks}}{{$name}} {{end}}",
    container,
  ])
    .stdout.trim()
    .split(" ")
    .filter((network) => network !== "");

/** An address as a policy's range or a URL can name it: four numbers. */
const ADDRESS = /^\d+(\.\d+){3}$/;

/**
 * The stand-in put where a cluster's pods can reach it: on the network the
 * cluster's container is on, at an address of its own there. A pod's request
 * leaves through the node, so that address is what the one policy that lets
 * the servers out has to name, and where they are told the keys are. By
 * address and not by name: nothing in the cluster resolves the name of a
 * container beside it. Resolves `{ kind: "at", at }`, or a failure.
 */
export const besideCluster = ({ cluster, standIn }) => {
  const outside = networksOf(cluster)[0];

  if (outside === undefined) return failed(`the cluster's container ${cluster} is on no network`);

  const joined = sh("docker", ["network", "connect", outside, standIn]);

  return joined.status === 0
    ? providerAt({ cluster, standIn })
    : failed("the stand-in for a provider could not be put beside the cluster", joined.said);
};

/** Where the stand-in is on the network the cluster's container is on, once it has been put there. */
export const providerAt = ({ cluster, standIn }) => {
  const outside = networksOf(cluster)[0];
  const at =
    outside === undefined
      ? ""
      : sh("docker", [
          "inspect",
          "--format",
          `{{(index .NetworkSettings.Networks ${JSON.stringify(outside)}).IPAddress}}`,
          standIn,
        ]).stdout.trim();

  return ADDRESS.test(at)
    ? { kind: "at", at }
    : failed(
        `the stand-in for a provider has no address on the network the cluster is on: "${at}"`,
      );
};

/** What the servers on a cluster have to be told, to believe who a journey's requests say they are, for a stand-in at an address. */
export const toldOnCluster = (signIn, at) =>
  signIn.told({ url: `http://${at}:${KEYS_PORT}${KEYS_PATH}`, host: `${at}:${KEYS_PORT}` });

// ---- On a cluster of one's own ----------------------------------------------------------

/**
 * The one thing a project that asks who is calling leaves to whoever puts it
 * on a cluster of their own, done as its files say to, in the project's
 * `deploy` folder at `deploy`. Nothing for a project that asks nobody.
 *
 * As created, its overlay tells the servers nothing, and that is held first:
 * the only names that could be written there for somebody are made up, and
 * a project that came telling its servers to believe them would believe
 * whoever reached it. Then the `#` is taken off the ConfigMap at the end of
 * the file, which is all its README says to do for a certificate, and no
 * other line is touched: what is applied after is the project's own words.
 *
 * Which provider, for a project that checks tokens: each setting written over
 * the example's, on the line the file offers for it, with the second `#`
 * taken off the one that is offered behind two. A setting the file has no
 * line for is a fault in the file, and is said (`identityOffer`).
 *
 * A project that checks tokens leaves a second thing, and until it is said
 * the project is not to be applied at all: where the provider is, as the
 * `cidr` of the one policy that lets its servers out. The line holds a
 * sentence as created, which a cluster refuses, and that is the claim held
 * here by applying it: the other thing the file could have said when nothing
 * was said is "anywhere". Then what that apply did make is taken away,
 * namespace and all, so that what is deployed after is deployed to a cluster
 * that has not met the project. Filled in as the file says to: the provider's
 * own address, and its own port in place of 443.
 *
 * `at` is the stand-in's address beside the cluster, for a project that
 * checks tokens.
 */
export const identityFilledIn = ({ signIn, cluster, deploy, slug, at }) => {
  if (!asks(signIn)) return held;

  const kubectl = (args) =>
    sh("docker", ["exec", cluster, "kubectl", ...args], { timeout: IN_CLUSTER });
  const identity = join(deploy, "kubernetes", "local", "identity.yaml");
  const offer = identityOffer(
    readFileSync(identity, "utf8"),
    signIn.keys ? toldOnCluster(signIn, at) : {},
  );

  if (offer.kind !== "filled") {
    return failed(identityFault("deploy/kubernetes/local/identity.yaml", offer));
  }

  if (signIn.keys) {
    const policy = join(deploy, "kubernetes", "base", "identity.yaml");
    const CIDR = /^( +cidr: )"say where the identity provider is[^"\n]*"$/m;
    const PORT = /^( +port: )443$/m;
    const unfilled = readFileSync(policy, "utf8");

    if (!CIDR.test(unfilled) || !PORT.test(unfilled)) {
      return failed(
        "deploy/kubernetes/base/identity.yaml does not hold the line that says where the provider is, to be filled in, or the port beside it",
      );
    }

    const asCreated = sh("docker", ["cp", deploy, `${cluster}:/as-created`]);

    if (asCreated.status !== 0)
      return failed("the project's files could not be copied in", asCreated.said);

    const refused = kubectl(["apply", "--kustomize", "/as-created/kubernetes/local"]);
    const invalid = `The NetworkPolicy "${slug}-identity-provider" is invalid`;

    if (refused.status === 0) {
      return failed(
        "as it is created, with nothing said of where its provider is, the project was applied to a cluster and nothing was refused",
      );
    }
    if (!refused.said.includes(invalid)) {
      return failed(
        `as it is created the apply failed, and did not say "${invalid}", which is what its files say it says`,
        refused.said,
      );
    }

    const gone = kubectl(["delete", "namespace", slug, "--timeout=180s"]);

    if (gone.status !== 0)
      return failed("what the refused apply made could not be taken away", gone.said);

    sh("docker", ["exec", cluster, "rm", "-rf", "/as-created"]);
    writeFileSync(
      policy,
      unfilled
        .replace(CIDR, (_, key) => `${key}"${at}/32"`)
        .replace(PORT, (_, key) => `${key}${KEYS_PORT}`),
    );
  }

  writeFileSync(identity, offer.text);

  return held;
};

/**
 * What is wrong with who a built overlay for a cluster of one's own tells the
 * servers to believe, or nothing. Who they believe is the overlay's to say,
 * and what a journey sends is somebody's only under the names it was told
 * for itself. So the two are held to be the same before anything is applied:
 * otherwise a file that named other headers would show up later as a server
 * that takes somebody for nobody, with nothing to say the fault is in what
 * was sent. Read as YAML, since a value is written bare or in quotes of one
 * kind or the other (`identityTold`).
 */
export const identityMistold = (signIn, built, { slug, at }) => {
  const believed = identityTold(built, slug);
  const mistold = Object.entries(toldOnCluster(signIn, at)).filter(
    ([name, value]) => believed[name] !== value,
  );

  return mistold.length === 0
    ? undefined
    : `the overlay for a cluster of your own does not tell the servers ${mistold.map(([name, value]) => `${name}=${value}`).join(", ")}, which is what a request of this journey's is somebody's under`;
};

/**
 * The page a pod that serves the app sends, held to naming what the servers
 * were told: the one ConfigMap is read by both, so that the two cannot be told
 * different providers, and a pod may start without it. Nothing is asked of a
 * project whose page signs nobody in, or (`front` false) that has no pods of
 * its own to serve one.
 */
export const pageShared = ({ signIn, cluster, slug, front }) =>
  Object.entries(front ? signIn.page.shared : {}).reduce(async (earlier, [name, value]) => {
    const before = await earlier;

    return before.kind === "held" ? frontTold({ cluster, slug, name, value }) : before;
  }, Promise.resolve(held));

// ---- On AWS -------------------------------------------------------------------------------

/**
 * What a project that asks who is calling is told under its overlay for AWS,
 * and who a request there is from, as `awsOverlay` takes them: resolves
 * `{ kind: "told", given }`, with `given` the settings to hand that function
 * (`headers` always, and `identity` and `door` where they apply), or a
 * failure.
 *
 * Which provider, for a project that checks tokens: the stand-in, where the
 * cluster's pods have reached it since the first deploy. What the program
 * does not start without is what the project's file for AWS has to offer a
 * line for (`offered`). The fourth setting is a journey's alone, and is
 * added: the stand-in has no certificate, and a file for a deployment offers
 * nobody a way to take keys unencrypted.
 *
 * Who a request is from behind the way in, for a project that goes by a
 * certificate: whoever holds a certificate made for the run, sent through
 * the stand-in for the load balancer (`balancer-stand-in.mjs`), which names
 * them in the two headers it writes. Those are the headers the project's
 * Terraform tells its servers to read (`doorHeaders`), and the authority
 * whose certificates count is said as door.env would have said it, in the
 * form the load balancer writes it. `headers` is what the load balancer
 * writes for that caller, for what is asked from inside the cluster, where
 * no load balancer is on the way. The README's made-up names are among what
 * a caller writes to be somebody else, and are nobody's there.
 */
export const toldOnAws = ({ signIn, cluster, standIn, project }) => {
  const where = signIn.keys ? providerAt({ cluster, standIn }) : { kind: "at", at: "" };

  if (where.kind !== "at") return where;

  const names = signIn.behindDoor ? doorHeaders(project) : undefined;

  if (signIn.behindDoor && names === undefined) {
    return failed(
      "the project's Terraform does not say which headers the load balancer names a caller's certificate in",
    );
  }

  const there = toldOnCluster(signIn, where.at);
  const needed = Object.keys(signIn.told({ url: "" }));
  const identity = {
    offered: Object.fromEntries(Object.entries(there).filter(([name]) => needed.includes(name))),
    added: Object.fromEntries(Object.entries(there).filter(([name]) => !needed.includes(name))),
  };
  // The certificates of a run behind the load balancer, and the names it
  // writes for them, for a project that goes by a certificate.
  const made = signIn.behindDoor ? madeForARun() : undefined;
  const headers =
    names === undefined || made === undefined
      ? signIn.somebody
      : { [names.subject]: made.subject, [names.issuer]: made.issuer };

  return {
    kind: "told",
    given: {
      // Only for a project that is told a provider: one that asks nobody has
      // a file there that makes nothing, and nothing to fill in.
      ...(signIn.keys ? { identity } : {}),
      // And only for one that goes by a certificate: whose certificates sign
      // people in, which door.env says as Terraform would have, each as the
      // load balancer writes an issuer; the certificates callers hold; and,
      // among what a caller writes to be somebody else, the made-up names
      // the overlay for a cluster of one's own offers, which no load
      // balancer writes and every caller can.
      ...(made === undefined
        ? {}
        : {
            door: {
              issuers: [made.issuer],
              made,
              forged: Object.entries(signIn.somebody).flat(),
            },
          }),
      headers,
    },
  };
};

// ---- In compose, behind an authority of the provider's own ------------------------------

/** The lines `compose.yaml` offers behind a `#`, which hand the container the file `OIDC_CA_FILE` names. */
const INSIDE = "/etc/identity-ca/ca.pem";
const OFFERED = [
  "    # volumes:",
  "    #   - type: bind",
  "    #     source: ./deploy/identity-ca.pem",
  `    #     target: ${INSIDE}`,
  "    #     read_only: true",
];

/**
 * A provider inside an organisation answers with a certificate the
 * organisation's own authority signed. Every other step has the keys come
 * unencrypted, which is the one thing such a provider never does, so this
 * stands the stand-in up as that: the same keys over HTTPS, from the same
 * container, under a certificate an authority made here signed. The project
 * is told the authority the way its own files say to: the setting, and the
 * file where `compose.yaml` offers a mount for it.
 *
 * Told where the keys are and nothing of the authority, a good token has to
 * be answered 500: the keys were not fetched from a server no public
 * authority vouches for, and the failure is said as one. Told, every question
 * `callerFault` asks. With another authority in the file, 500 again: one that
 * did not sign the provider's certificate is not believed about it. (No
 * public list holds either authority, so this does not show that the file
 * stands in place of the public ones.)
 *
 * In compose, which the caller has up, with the stand-in on its network.
 * Given:
 *
 * - `file`: the `compose.yaml` the project is brought up with, whose lines
 *   behind a `#` are taken off here and put back after; `ported` is what the
 *   caller does to it besides, to publish on ports of its own.
 * - `compose(args, env)`: `docker compose` with the caller's project name and
 *   files, run as the caller runs it, with `env` over what it is started
 *   with. Gives `{ status, said }`, or a promise of it.
 * - `address()`: where the API is, from this machine, and `api`, the path its
 *   API is under there.
 * - `standIn`: the stand-in's container, which a second program is started in.
 *
 * The lines the file offers are a bind mount, and a folder of this machine's
 * is not one every engine can show a container: where this fails as it brings
 * the project up, that is the first thing to look at.
 */
export const authorityInCompose = async ({
  signIn,
  file,
  ported = (text) => text,
  compose,
  address,
  api,
  standIn,
}) => {
  const original = readFileSync(file, "utf8");
  // Under deploy/, as compose.yaml says: nothing there is sent to a build, so
  // the image is not made again for it.
  const pem = join(file, "..", "deploy", "identity-ca.pem");
  const lines = original.split("\n");

  // Line by line, and whatever ends a line: a file checked out on Windows may
  // end each with a return as well.
  if (OFFERED.some((offered) => !lines.some((line) => line.trimEnd() === offered))) {
    return failed(
      "compose.yaml does not offer a mount for the file OIDC_CA_FILE names, as expected",
    );
  }

  // The authority, a certificate it signed for the name the stand-in answers
  // to on a network of containers, and an authority that signed nothing here.
  const made = certificates(standIn, "a stand-in for the authority of an identity provider");
  const other = certificates(standIn, "a stand-in for another authority");

  if (made.kind !== "made") return failed("no certificate could be made", made.said);
  if (other.kind !== "made") return failed("no second authority could be made", other.said);

  const encoded = (text) => Buffer.from(text).toString("base64");
  // A second program in the stand-in's container, beside the one that serves
  // the keys unencrypted, which a cluster's steps still ask.
  const serving = sh("docker", [
    "exec",
    "--detach",
    "--env",
    `KEYS_CERTIFICATE=${encoded(made.certificate)}`,
    "--env",
    `KEYS_KEY=${encoded(made.key)}`,
    standIn,
    "node",
    "--eval",
    SERVES_KEYS_OVER_TLS,
  ]);

  if (serving.status !== 0) return failed("the keys could not be served over HTTPS", serving.said);

  const served = () =>
    sh("docker", ["exec", standIn, "node", "--eval", KEYS_SERVED_OVER_TLS]).status === 0;

  if (!(await within(served, 30 * SECOND))) {
    return failed("the keys were not being served over HTTPS after half a minute");
  }

  const bounded = sh("docker", ["compose", "up", "--help"]).stdout.includes("--wait-timeout")
    ? ["--wait-timeout", "480"]
    : [];
  /**
   * The project brought up told where the keys are over HTTPS and this much
   * about whose word to take for the certificate there. Nothing is built: the
   * images are the ones the caller made. A setting that changed is a
   * container compose makes again, which is what has a server read it.
   */
  const up = (authorities) =>
    compose(["up", "--detach", "--wait", ...bounded], {
      ...signIn.told({ url: `https://${standIn}:${KEYS_TLS_PORT}${KEYS_PATH}` }),
      ...signIn.page.said,
      // Said empty where it is not said, so that one in the shell this was
      // started from is not handed on in its place.
      OIDC_JWKS_UNENCRYPTED: "",
      OIDC_CA_FILE: authorities,
    });
  const notUp = async (result) =>
    [
      result.said,
      (await compose(["ps", "--all"], {})).said,
      (await compose(["logs", "--tail", "20", "api"], {})).said,
    ].join("\n");
  /** Who the service takes a good token's caller for, asked directly. */
  const whoami = () => ask(`${address()}${api}/whoami`, { headers: signIn.somebody });

  try {
    writeFileSync(
      file,
      ported(
        lines
          .map((line) => (OFFERED.includes(line.trimEnd()) ? line.replace("    # ", "    ") : line))
          .join("\n"),
      ),
    );
    writeFileSync(pem, made.authority);

    // Told where the keys are and nothing of the authority: the file is in the
    // container and nothing reads it.
    const untold = await up("");

    if (untold.status !== 0) return failed("the project did not come up", await notUp(untold));

    const unbelieved = await whoami();

    if (unbelieved.status !== 500) {
      return failed(
        `told nothing of the provider's authority, a good token was answered ${answered(unbelieved)} and not 500: the keys were fetched from a server no public authority vouches for, or the failure was not said as one. ${unbelieved.text.slice(0, 200)}`,
      );
    }

    const told = await up(INSIDE);

    if (told.status !== 0) {
      return failed("the project did not come up, told the authority", await notUp(told));
    }

    const caller = await callerFault(signIn, address(), api);

    if (caller !== undefined) return failed(`told the provider's authority: ${caller}`);

    // The file is read as a server starts, so the server is started again.
    writeFileSync(pem, other.authority);

    const again = await compose(["restart", "api"], {});

    if (again.status !== 0) {
      return failed("the service could not be started again", await notUp(again));
    }
    if (!(await within(async () => (await ask(`${address()}/health`)).status === 200, MINUTE))) {
      return failed(
        "started again with another authority in the file, the service did not answer",
        await notUp(again),
      );
    }

    const mistold = await whoami();

    return mistold.status === 500
      ? held
      : failed(
          `with another authority in the file, a good token was answered ${answered(mistold)} and not 500: ${mistold.text.slice(0, 200)}`,
        );
  } finally {
    writeFileSync(file, original);
    rmSync(pem, { force: true });
  }
};
