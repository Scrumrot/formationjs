// The Rust service template, as a project someone has: created by the CLI as
// built, checked the way its own CI checks it, and then run.
//
//   pnpm golden:app:rust      (after a build; needs cargo)
//
// `examples/golden-app-axum` is what `formation create --template rust-service`
// writes, committed. This recreates it, so that a change to the template or to
// a generator shows up there as a diff, and then asks of it what the golden
// apps in TypeScript are asked (scripts/golden-app.mjs):
//
// - It is laid out as `cargo fmt` lays it out, compiles under clippy with
//   warnings denied, and passes its own tests.
// - The program it builds serves, in memory.
// - On a Postgres server it sets up an empty database from its migrations,
//   keeps what it is told across a restart, refuses to start over a migration
//   it has not had, applies one when told to, and applies a migration whole or
//   not at all.
// - It is still a sound project after a resource is added, and with none.
// - With a field that may hold a value of any kind it is as sound, and its own
//   tests fail where the service writes text in one to a file as if it could be
//   nothing else.
// - Created to go by a client certificate
//   (`examples/golden-app-axum-client-certificate`), it is as sound, does not
//   start until it is told which header to believe, and then lets in whoever
//   the header names and nobody else. With rules that name a role, it still
//   compiles and its own tests hold it to them.
// - Created to check tokens (`examples/golden-app-axum-oidc`), it is as
//   sound, does not start until it is told whose tokens to believe, and then
//   lets in whoever an identity provider on this machine vouches for, by keys
//   it fetched from it once, and nobody else. With the provider out of reach
//   a caller is told the service failed and not that they were refused. Keys
//   from a provider whose certificate an authority of its own signed are
//   fetched only once that authority is named, which takes `openssl` to try.
//   A token the provider signed for something else (an ID token, above all)
//   is turned away like any other that will not do. This is also the one app
//   that is told to put every read on record, after it is created, so the
//   output with reads on record is what is committed, linted, tested, built
//   and started there, and the other two are the output with nothing said.
// - Created with an app in front of it (`examples/golden-app-axum-fullstack`,
//   the `rust-fullstack` template), the crate is as sound, and so is the
//   app's package in `web/`: it typechecks, its tests pass against the
//   program this run built and say to build it where there is none, and it
//   builds. Then the two are run as they are deployed, the program and what
//   serves the built app, and a record sent through the app's address is one
//   the service holds. A sync of it changes nothing, and with two resources
//   added, one of them named in two words, both halves still compile and
//   pass their tests. The app's tests are then run once more with a
//   resource's example looked for under its page's name, as they once
//   looked, and must fail saying which page was handed none.
// - Created with an app in front of it and a way of asking who is calling
//   (`examples/golden-app-axum-fullstack-oidc` and
//   `examples/golden-app-axum-fullstack-client-certificate`), each is held
//   to the same, and its app's tests sign somebody in at the program this
//   run built. Run as they are deployed, the two halves have to agree on
//   who is calling: what serves the app, in front of the program started
//   against a stand-in for a provider, hands on a token for calling the
//   service, which is somebody, and the ID token signed beside it, which is
//   nobody, and the page is told the provider its container was told. In
//   front of the program told which headers to read, one line of each is
//   somebody, none is nobody, and two of one are nobody. In both a record
//   sent as that somebody is found in the service. And the two resources
//   added to each are given rules that name a role, for a read of one and a
//   write of the other, before both halves are compiled and tested: the
//   app's tests then call the program as somebody who holds those roles, and
//   their cases about somebody who holds none, which a project as created
//   skips, have to be among what ran.
// - Created to be one container (`examples/golden-app-axum-single`, the
//   `rust-fullstack-single` template), it is held to what the project with an
//   app in front is, but for how it is run as deployed, since there is one
//   program and not two. The program is started told where the built app is,
//   as its image starts it, and is then the whole site: the page under its
//   policy, the files the build left and the compressed copy of one, the API
//   under `/api` answering what the same program answers at the root when it
//   is told of no app, and a record sent under `/api` read back. Told of a
//   folder with no app in it, it does not start. Its image is not built here.
// - Created to be one container that checks tokens
//   (`examples/golden-app-axum-single-oidc`), it is held to all of that with
//   a stand-in for a provider beside it, and to what the two templates' ways
//   of joining the halves have to agree on: the page names the provider the
//   program was started with and the name the app goes by there, its policy
//   lets the app reach that provider, and under `/api` a token for calling
//   the service is somebody, the ID token signed beside it is nobody, and so
//   is one token sent twice.
// - Created to be one container that goes by a certificate
//   (`examples/golden-app-axum-single-client-certificate`), it is held the
//   same way with nothing beside it, since the proxy that says whose
//   certificate a request came with is what asks: under `/api` one line of
//   each header the proxy writes is somebody, none is nobody, and two of one
//   are nobody.
//
// Three of them answer GraphQL as well (`--graphql`), each asked through
// the address it is reached at: the one that checks tokens, which keeps reads on
// record; the one with an app in front, through what serves the app; and the one
// container, under `/api`. In each a mutation stores what the routes then read,
// under one entry on record, and the same mutation sent for a page of another
// site is refused with nothing stored and nothing written. Ways of mounting
// it wrongly are then put into copies of the first, and each has to be noticed
// twice: by the project's own tests, and by what this asks of the program.
//
// The first of the three is a federated subgraph (`--graphql subgraph`), and the
// other two are not (`--graphql graph`). So that one is also asked what a gateway
// asks, `_service` and `_entities`, as a caller who may read and as one who may not.
// And what only a subgraph has is then broken in copies of it, each of which has to
// be noticed by that. The project's own tests ask nothing of it: what answers is
// generated, and `examples/golden-rust` holds it.
//
// With GOLDEN_FAULTS=plant in the environment, every one of those is put into a
// copy and compiled, and nothing else is run, nor anything recreated: for a
// change to the emitter or the template, before the whole of this. It notices
// nothing, so it holds nothing.
//
// Three of these are created with a browser's own run (`--tests playwright`),
// and `scripts/golden-app-rust-browser.mjs` makes that, after this.
//
// The Postgres half needs a server, named by GOLDEN_DATABASE_URL. CI names
// one. Without it those steps say they were skipped, and on CI that is a
// failure: a run that asked nothing of the database must not read as one that
// found it in order.
import { execFileSync, execSync, spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

import { NOTICE, chatIn, withMessagesFollowed, withNoticesFollowed } from "./in-browser.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(new URL("../packages/cli/dist/bin.js", import.meta.url));
const directory = "examples/golden-app-axum";
const project = join(root, directory);
const NAME = "golden-app-axum";
const databaseUrl = process.env.GOLDEN_DATABASE_URL;

// The toolchain the Rust goldens are built and formatted with, from the one
// place it is named. A created project has no pin of its own: it is built
// with whatever Rust its owner has. Here the output is committed, so it has
// to be one rustfmt's.
const channel = /^channel = "(.*)"$/m.exec(
  readFileSync(join(root, "examples/golden-rust/rust-toolchain.toml"), "utf8"),
)?.[1];
const env = { ...process.env, ...(channel === undefined ? {} : { RUSTUP_TOOLCHAIN: channel }) };

const say = (line) => console.log(`\n== ${line}`);

const fail = (message) => {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
};

const run = (command, args, options = {}) =>
  execFileSync(command, args, { cwd: project, stdio: "inherit", env, ...options });

const formation = (cwd, ...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, stdio: "inherit", env });

/** A copy of a project to change, built into the first project's own target directory. */
const copied = (name, from = project) => {
  const copy = mkdtempSync(join(tmpdir(), `formation-${name}-`));

  cpSync(from, copy, {
    recursive: true,
    filter: (source) => !/[\\/](target|\.formation[\\/]lock)$/.test(source),
  });

  return copy;
};

const inCopy = { ...env, CARGO_TARGET_DIR: join(project, "target") };

// ---- Ways of mounting GraphQL wrongly -----------------------------------------

// The project that checks tokens, which is asked for GraphQL: where each of
// these is planted.
const tokened = "examples/golden-app-axum-oidc";
const tokenedProject = join(root, tokened);

const GRAPH_MADE = "graphql::graph::create_graph(repositories, audit)";

// What answers a query is generated, and held to the routes by
// `examples/golden-rust`. What is left to go wrong in a project is where it is
// mounted and what it is handed, and each of these is that gone wrong in one
// way, in every app the module writes. `noticed` is the project's own test that
// has to fail, and `said` what this script has to find of the running program,
// where it can ask the program for it.
const GRAPH_FAULTS = [
  {
    what: "GraphQL is mounted outside the refusal of a write from another site",
    path: "src/listen.rs",
    from: "let elsewhere = cross_site::refuses(",
    to: 'let elsewhere = request.uri().path() != "/graphql"\n && cross_site::refuses(',
    noticed:
      "a_mutation_that_a_page_of_another_site_had_a_browser_send_is_refused_and_changes_nothing",
    said: "for a page elsewhere",
  },
  {
    what: "GraphQL is mounted outside the time a request is given",
    path: "src/timeout.rs",
    from: "    let by = Instant::now() + limit;\n",
    to: '    if request.uri().path() == "/graphql" {\n        return next.run(request).await;\n    }\n\n    let by = Instant::now() + limit;\n',
    noticed: "a_mutation_still_arriving_when_the_time_is_up_is_never_carried_out",
    said: "still arriving when the time was up",
  },
  {
    what: "GraphQL is handed repositories of its own, and not the routes'",
    path: "src/app.rs",
    from: GRAPH_MADE,
    to: "graphql::graph::create_graph(\n graphql::graph::Repositories {\n tasks: crate::resources::tasks::repository::MemoryTaskRepository::new(),\n },\n audit,\n )",
    noticed: "what_graphql_makes_the_routes_read_and_both_are_on_record_alike_in_memory",
    said: "the routes do not have",
  },
  {
    what: "GraphQL is handed nowhere to put what it does on record",
    path: "src/app.rs",
    from: GRAPH_MADE,
    to: "{\n drop(audit);\n graphql::graph::create_graph(repositories, Unrecorded)\n }",
    noticed: "what_graphql_makes_the_routes_read_and_both_are_on_record_alike_in_memory",
    said: "on record",
  },
  {
    what: "GraphQL takes a caller nobody vouched for as somebody",
    path: "src/app/graphql/routes.rs",
    from: "        let caller = identify.identify(&named).await?;\n",
    to: '        let caller = match identify.identify(&named).await? {\n            crate::app::Caller::Anonymous => crate::app::Caller::Identified {\n                subject: "somebody".to_string(),\n                roles: crate::app::ROLES\n                    .iter()\n                    .map(|role| role.to_string())\n                    .collect(),\n                issuer: None,\n            },\n            found => found,\n        };\n',
    noticed: "a_caller_it_cannot_identify_is_refused_over_graphql_as_the_routes_refuse_them",
    said: "by nobody",
  },
  {
    // Not asked of the running program: that takes a provider slower than the
    // time a request is given, and the project's test has a clock of its own.
    what: "GraphQL writes for a caller it identified after the request's time was up",
    path: "src/app/graphql/routes.rs",
    from: "        if kept.late() {\n",
    to: "        if kept.late() && false {\n",
    noticed: "a_caller_identified_only_once_the_time_was_up_changes_nothing_over_graphql",
    said: undefined,
  },
];

// What only a subgraph has, each thing of it taken out of what was generated. The
// third adds nothing to the count for the records a gateway asks for by their keys,
// and the last lets the whole schema be asked for under as many names as a document
// has room for.
const GRAPH = "src/app/graphql/graph.rs";
const SUBGRAPH_FAULTS = [
  {
    what: "a record is asked for by its key, and nobody is asked who is calling",
    path: GRAPH,
    from: "        let asks = walk.sum.asks || ",
    to: "        let asks = walk.lists.is_empty() && walk.sum.asks || walk.lists.is_empty() && ",
    said: "a gateway's question for somebody who may read",
  },
  {
    what: "a record is read by its key, and is on no record",
    path: GRAPH,
    from: "                        &audit,\n                        AuditOperation::Read,\n",
    to: "                        &crate::app::Unrecorded,\n                        AuditOperation::Read,\n",
    said: "read by their keys are on record as",
  },
  {
    what: "the records a gateway asks for are not counted",
    path: GRAPH,
    from: "                    self.sum.calls += each * many;\n                    self.sum.asks |= self.lists[list].asks;\n",
    to: "                    self.sum.asks |= self.lists[list].asks;\n",
    said: "more records than a request may ask for",
  },
  {
    what: "the schema is answered under another name",
    path: GRAPH,
    from: 'return under != name && name == "_service"',
    to: 'return under != name && name == "_nothing"',
    said: "under another name",
  },
];

/** A copy of the project with one of them in it, wherever the text it changes is. */
const graphPlanted = ({ what, path, from, to }, at) => {
  const copy = copied(`graph-fault-${at}`, tokenedProject);
  const file = join(copy, path);
  const sound = readFileSync(file, "utf8");

  if (!sound.includes(from)) fail(`${path} has no place to plant this any more: ${what}`);

  writeFileSync(
    file,
    sound.replaceAll(from, () => to),
  );

  return copy;
};

const TOKENED_FAULTS = [...GRAPH_FAULTS, ...SUBGRAPH_FAULTS];

if (process.env.GOLDEN_FAULTS === "plant") {
  TOKENED_FAULTS.forEach((fault, at) => {
    say(`planted: ${fault.what}`);

    const copy = graphPlanted(fault, at);

    execFileSync("cargo", ["check", "--all-targets"], { cwd: copy, stdio: "inherit", env: inCopy });
    rmSync(copy, { recursive: true, force: true });
  });
  say(
    `${TOKENED_FAULTS.length} faults can be planted, and each compiles. None was noticed, or asked about.`,
  );
  process.exit(0);
}

// ---- Recreate ----------------------------------------------------------------

// Everything create writes is written again. What it does not write stays:
// what cargo built, and the lock file, which is committed so that the
// versions checked here are the versions checked on CI.
const KEPT = ["target", "Cargo.lock"];

// Unless told to take the project as it is: that is how a mistake is put into
// it on purpose, to see that what follows notices (see the pull request that
// added this script for the ones that were tried).
if (process.env.GOLDEN_APP_AS_IT_IS === undefined) {
  say(`formation create ${directory} --template rust-service`);

  readdirSync(project, { withFileTypes: true })
    .filter((entry) => !KEPT.includes(entry.name))
    .forEach((entry) => rmSync(join(project, entry.name), { recursive: true, force: true }));

  formation(root, "create", directory, "--template", "rust-service", "--name", NAME, "--force");
}

// ---- As its own CI checks it -------------------------------------------------

say("cargo fmt --check");
run("cargo", ["fmt", "--check"]);

say("cargo clippy --all-targets -- -D warnings");
run("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"]);

say(`cargo test${databaseUrl === undefined ? "" : " (with TEST_DATABASE_URL)"}`);
run("cargo", ["test"], {
  env: { ...env, ...(databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl }) },
});

say("cargo build");
run("cargo", ["build"]);

const binary = join(
  project,
  "target",
  "debug",
  `${NAME}${process.platform === "win32" ? ".exe" : ""}`,
);

// ---- Run it ------------------------------------------------------------------

/**
 * The service, started in a directory, on a port the system picks. Resolves
 * once it says where it is listening, with what it printed until then, or
 * with how it ended if it ended first.
 */
const started = async (cwd, environment = {}, attempts = 5, program = binary) => {
  const outcome = await startedOnce(cwd, environment, program);

  // A program that was written a moment ago can be held, for that moment, by
  // whatever scans new programs on the machine, and cannot be started. That
  // is the machine's business and not the service's: wait, and ask again.
  if (outcome.kind === "unstartable" && attempts > 1) {
    await new Promise((resolve) => setTimeout(resolve, 500));

    return started(cwd, environment, attempts - 1, program);
  }

  return outcome.kind === "unstartable"
    ? { kind: "ended", code: null, printed: [], complained: [outcome.cause] }
    : outcome;
};

/**
 * Asks with header lines exactly as given: a name, its value, the next name.
 * `fetch` cannot: it joins two headers of one name into one before they
 * leave, and a header sent twice is what this is for. Resolves with the body
 * as JSON.
 */
const askedInLines = (port, path, lines) =>
  new Promise((resolve, reject) => {
    httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        path,
        agent: false,
        // Given as lines, nothing is added to them: the one header a server
        // will not do without is written here.
        headers: ["Host", `127.0.0.1:${port}`, ...lines],
      },
      (response) => {
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))));
        response.on("error", reject);
      },
    )
      .once("error", reject)
      .end();
  });

/**
 * Sends a body with header lines exactly as given, and resolves with the
 * status and the body as JSON. Not `fetch`, which writes the lines a browser
 * says where a page is from as it sees fit.
 */
const sentInLines = (port, method, path, lines, body = "") =>
  new Promise((resolve, reject) => {
    const sending = httpRequest(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path,
        agent: false,
        headers: [
          "Host",
          `127.0.0.1:${port}`,
          ...lines,
          "Content-Length",
          String(Buffer.byteLength(body)),
        ],
      },
      (response) => {
        const chunks = [];

        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");

          try {
            resolve({ status: response.statusCode, body: JSON.parse(text) });
          } catch {
            resolve({ status: response.statusCode, body: text });
          }
        });
        response.on("error", reject);
      },
    );

    sending.once("error", reject);
    sending.end(body);
  });

/** Sends all of a request but the last of its body, and resolves with the first line it is answered, or with nothing after `patience`. */
const halfSent = (port, path, lines, body, patience) =>
  new Promise((resolve) => {
    const socket = connect(port, "127.0.0.1");
    const ends = (answer) => {
      clearTimeout(waiting);
      socket.destroy();
      resolve(answer);
    };
    const waiting = setTimeout(() => ends(undefined), patience);
    const head = [
      `POST ${path} HTTP/1.1`,
      `Host: 127.0.0.1:${port}`,
      ...lines.flatMap((line, at) => (at % 2 === 0 ? [`${line}: ${lines[at + 1]}`] : [])),
      `Content-Length: ${Buffer.byteLength(body)}`,
    ].join("\r\n");

    socket.once("connect", () => socket.write(`${head}\r\n\r\n${body.slice(0, -1)}`));
    socket.once("data", (chunk) => ends(chunk.toString("utf8").split("\r\n")[0]));
    socket.once("error", (cause) => ends(String(cause)));
  });

/** What a program has put on record so far, from what it printed. An entry is waited for before its request is answered. */
const entriesOf = (printed) =>
  printed.flatMap((line) => {
    try {
      const entry = JSON.parse(line);

      return entry.log === "audit" ? [entry] : [];
    } catch {
      return [];
    }
  });

// How long a program asked for GraphQL is told a request may take, in seconds.
const GRAPH_LIMIT = 2;

/**
 * Everything that is not so of a program that answers GraphQL, in words, and
 * nothing where all of it is. Asked at `port` and under `under`, which is where
 * the app is reached: the program itself, or what stands in front of it. What
 * it has printed is `printed`, `somebody` is the headers of a caller who is let
 * in, `asks` whether anybody else is refused, `reads` whether reads are on
 * record, and `timed` whether the time a request has is this program's to keep.
 */
const graphWrongs = async ({ port, under = "", printed, somebody, asks, reads, timed = true }) => {
  const path = `${under}/graphql`;
  const theirs = Object.entries(somebody).flat();
  const titled = "Made over GraphQL";
  const making = JSON.stringify({
    query: "mutation ($input: TaskInput!) { createTask(input: $input) { id title } }",
    variables: { input: { title: titled } },
  });
  const listed = () => sentInLines(port, "GET", `${under}/tasks`, theirs);
  const held = async () => (await listed()).body.total;
  const creates = () => entriesOf(printed).filter((entry) => entry.operation === "create");

  const before = await held();
  const had = entriesOf(printed).length;
  const elsewhere = await [
    ["Sec-Fetch-Site", "cross-site"],
    ["Sec-Fetch-Site", "same-site"],
    ["Origin", "https://elsewhere.example"],
  ].reduce(
    async (earlier, lines) => [
      ...(await earlier),
      { lines, answer: await sentInLines(port, "POST", path, [...theirs, ...lines], making) },
    ],
    Promise.resolve([]),
  );
  // Counted before anything else is asked: a list is on record too where reads are.
  const written = entriesOf(printed).length - had;
  const stored = (await held()) - before;

  const own = ["Sec-Fetch-Site", "same-origin", "Origin", `http://127.0.0.1:${port}`];
  const made = await sentInLines(port, "POST", path, [...theirs, ...own], making);
  const id = made.body?.data?.createTask?.id;
  const record = await sentInLines(port, "GET", `${under}/tasks/${id}`, theirs);
  const entry = creates().at(-1);
  const asked = entriesOf(printed).length;
  const found = await sentInLines(
    port,
    "POST",
    path,
    theirs,
    JSON.stringify({ query: `{ tasks { total } task(id: "${id}") { title } }` }),
  );
  const kept = entriesOf(printed)
    .slice(asked)
    .map(({ operation }) => operation)
    .sort()
    .join(", ");

  // A read is let through from any page, so there must be none to ask by address.
  const addressed = await sentInLines(
    port,
    "GET",
    `${path}?query=${encodeURIComponent("{ tasks { total } }")}`,
    [...theirs, "Sec-Fetch-Site", "cross-site"],
  );

  const unasked = ["content-type", "application/json"];
  const beforeNobody = await held();
  const nobody = await sentInLines(port, "POST", path, unasked, making);
  const refused = creates().at(-1);
  const afterNobody = await held();

  const half = timed
    ? await halfSent(port, path, theirs, making, (GRAPH_LIMIT + 3) * 1000)
    : "HTTP/1.1 408 not asked";
  const afterHalf = await held();

  return [
    ...elsewhere.flatMap(({ lines, answer }) =>
      answer.status === 403 && answer.body?.error === "cross_site"
        ? []
        : [
            `a mutation sent for a page elsewhere (${lines.join(": ")}) was answered ${answer.status}: ${JSON.stringify(answer.body)}`,
          ],
    ),
    ...(stored === 0 ? [] : [`${stored} records were stored for a page elsewhere`]),
    ...(written === 0 ? [] : [`${written} entries were written for a page elsewhere`]),
    ...(made.status === 200 && typeof id === "string"
      ? []
      : [
          `a mutation from a page of this origin answered ${made.status}: ${JSON.stringify(made.body)}`,
        ]),
    ...(record.status === 200 && record.body.title === titled
      ? []
      : [`what a mutation made is a record the routes do not have: ${record.status}`]),
    ...(entry?.status === 201 &&
    entry.key === id &&
    entry.peer === "127.0.0.1" &&
    (asks ? entry.caller?.kind === "identified" : entry.caller === undefined)
      ? []
      : [`a mutation is not on record as the create it was: ${JSON.stringify(entry)}`]),
    ...(found.body?.data?.tasks?.total === before + 1 && found.body?.data?.task?.title === titled
      ? []
      : [`a query did not find what the routes have: ${JSON.stringify(found.body)}`]),
    ...(kept === (reads ? "list, read" : "")
      ? []
      : [`a query for a list and a record put "${kept}" on record`]),
    ...(addressed.status === 404
      ? []
      : [`a query in an address, from a page elsewhere, was answered ${addressed.status}`]),
    ...(!asks
      ? []
      : nobody.body?.errors?.[0]?.extensions?.error === "unauthenticated" &&
          afterNobody === beforeNobody &&
          refused?.status === 401 &&
          refused.caller?.kind === "anonymous"
        ? []
        : [
            `a mutation by nobody was answered ${JSON.stringify(nobody.body)}, and is on record as ${JSON.stringify(refused)}`,
          ]),
    ...(half?.startsWith("HTTP/1.1 408 ") === true && afterHalf === afterNobody
      ? []
      : [
          `a mutation still arriving when the time was up was answered "${half}", and ${afterHalf - afterNobody} were stored`,
        ]),
  ];
};

// The most records one request may ask for by their keys, as the project's own module says it.
const mostCalls = (cwd) =>
  Number(/pub const MAX_CALLS: usize = (\d+);/.exec(readFileSync(join(cwd, GRAPH), "utf8"))?.[1]);

/**
 * Everything that is not so of a program that is a subgraph, in words, asked what a
 * gateway asks: its schema, and a record of each of two keys, for a caller who may
 * read them and for nobody. `cwd` is the project it was built from, and the rest is
 * as `graphWrongs` takes it, of a program that asks who is calling and keeps reads
 * on record.
 */
const subgraphWrongs = async ({ cwd, port, printed, somebody }) => {
  const theirs = Object.entries(somebody).flat();
  const unasked = ["content-type", "application/json"];
  const asked = async (lines, body) => {
    const had = entriesOf(printed).length;
    const answer = await sentInLines(port, "POST", "/graphql", lines, JSON.stringify(body));

    return { ...answer, entries: entriesOf(printed).slice(had) };
  };
  const byKey = (ids) => ({
    query:
      "query ($representations: [_Any!]!) { _entities(representations: $representations) { ... on Task { title } } }",
    variables: { representations: ids.map((id) => ({ __typename: "Task", id })) },
  });
  const title = "Asked for by its key";
  const made = await sentInLines(port, "POST", "/tasks", theirs, JSON.stringify({ title }));
  const id = made.body.id;
  const none = "00000000-0000-4000-8000-000000000000";

  const service = await asked(unasked, { query: "{ _service { sdl } }" });
  const renamed = await asked(unasked, { query: "{ a: _service { sdl } }" });
  const may = await asked(theirs, byKey([id, none, id]));
  const mayNot = await asked(unasked, byKey([id]));
  const over = await asked(theirs, byKey(Array.from({ length: mostCalls(cwd) + 1 }, () => id)));
  const sdl = service.body?.data?._service?.sdl;
  const onRecord = (entries) =>
    entries
      .map(({ operation, key, status, caller }) => `${operation} ${key} ${status} ${caller?.kind}`)
      .sort()
      .join(", ");
  const reads = [`read ${id} 200 identified`, `read ${none} 404 identified`].sort().join(", ");

  return [
    ...(typeof sdl === "string" &&
    sdl.includes("https://specs.apollo.dev/federation/v2.3") &&
    sdl.includes('type Task @key(fields: "id") {') &&
    readFileSync(join(cwd, "src/app/graphql/schema.rs"), "utf8")
      .replaceAll("\r\n", "\n")
      .includes(sdl)
      ? []
      : [`its schema was answered ${service.status}: ${JSON.stringify(service.body)}`]),
    ...(service.entries.length === 0
      ? []
      : [`its schema is on record as ${onRecord(service.entries)}`]),
    ...(renamed.status === 422 && renamed.body?.data === undefined
      ? []
      : [`its schema under another name was answered ${renamed.status}`]),
    ...(may.status === 200 &&
    JSON.stringify(may.body) ===
      JSON.stringify({ data: { _entities: [{ title }, null, { title }] } })
      ? []
      : [
          `a gateway's question for somebody who may read was answered ${may.status}: ${JSON.stringify(may.body)}`,
        ]),
    ...(onRecord(may.entries) === reads
      ? []
      : [`two records read by their keys are on record as "${onRecord(may.entries)}"`]),
    ...(mayNot.status === 200 &&
    JSON.stringify(mayNot.body?.data) === JSON.stringify({ _entities: [null] }) &&
    mayNot.body?.errors?.[0]?.extensions?.error === "unauthenticated"
      ? []
      : [
          `a gateway's question for nobody was answered ${mayNot.status}: ${JSON.stringify(mayNot.body)}`,
        ]),
    ...(onRecord(mayNot.entries) === `read ${id} 401 anonymous`
      ? []
      : [`a record nobody may read is on record as "${onRecord(mayNot.entries)}"`]),
    ...(over.status === 422 && over.body?.data === undefined
      ? []
      : [`a question for more records than a request may ask for was answered ${over.status}`]),
  ];
};

const startedOnce = (cwd, environment, program) =>
  new Promise((resolve) => {
    const child = spawn(program, [], {
      cwd,
      // On this machine alone. Left to itself the service listens on every
      // address the machine has, which is right in a container and not for a
      // check run at a desk: it offers the service to the network, and on
      // Windows asks the firewall about each new program.
      env: { ...env, PORT: "0", HOST: "127.0.0.1", ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const printed = [];
    const complained = [];
    // Whatever ends this script ends the program too. A check that fails
    // leaves at once (`fail`), and an answer that throws between a start and
    // its stop ends the script as well: either would leave the program
    // running, holding its port and, on Windows, the file the next
    // `cargo build` has to write.
    const ended = () => child.kill();

    process.once("exit", ended);
    child.once("exit", () => process.off("exit", ended));

    createInterface({ input: child.stderr }).on("line", (line) => complained.push(line));
    createInterface({ input: child.stdout }).on("line", (line) => {
      printed.push(line);

      const port = /^Listening on http:\/\/localhost:(\d+)/.exec(line)?.[1];

      if (port !== undefined) {
        resolve({
          kind: "listening",
          printed,
          port: Number(port),
          ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
          askInLines: (path, lines) => askedInLines(port, path, lines),
          stop: () =>
            new Promise((stopped) => {
              child.once("exit", () => stopped());
              child.kill();
            }),
        });
      }
    });
    child.once("error", (cause) => resolve({ kind: "unstartable", cause: String(cause) }));
    child.once("exit", (code) => resolve({ kind: "ended", code, printed, complained }));
  });

const json = { "content-type": "application/json" };
const task = JSON.stringify({ title: "Write the docs" });

say("the program serves, in memory");
{
  // `undefined`, and not "": a variable given no value is not handed to the
  // program at all, whatever this process inherited, and one that is there
  // and empty is something the service refuses (see below).
  const service = await started(project, { DATABASE_URL: undefined });

  if (service.kind !== "listening")
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);
  if (!service.printed.some((line) => line.includes("in memory")))
    fail("it did not say it is in memory");
  if (!service.printed.some((line) => line.includes("(at 127.0.0.1; ")))
    fail(`it did not say which address it listens at: ${service.printed.join(" | ")}`);

  const health = await service.ask("/health");
  const created = await service.ask("/tasks", { method: "POST", headers: json, body: task });
  const listed = await (await service.ask("/tasks")).json();

  await service.stop();

  if (health.status !== 200) fail(`/health answered ${health.status}`);
  if (created.status !== 201) fail(`a create answered ${created.status}`);
  if (listed.total !== 1) fail(`a list after one create holds ${listed.total}`);
}

say("it does not start on a setting that cannot be what its name says, and says which");
{
  const refusals = [
    // What a secret that was not found hands a container. Taken for unset,
    // the server started and kept everything it was told in memory.
    [{ DATABASE_URL: "" }, "DATABASE_URL is set and empty."],
    [{ DATABASE_URL: undefined, HOST: "localhost" }, 'HOST is "localhost".'],
    [{ DATABASE_URL: undefined, PORT: "http" }, 'PORT is "http".'],
    [{ DATABASE_URL: undefined, REQUEST_TIMEOUT_SECONDS: "0" }, 'REQUEST_TIMEOUT_SECONDS is "0".'],
    [{ DATABASE_URL: undefined, LOG_FORMAT: "xml" }, 'LOG_FORMAT is "xml".'],
    // An address kept for documentation (RFC 5737), which no machine has.
    [{ DATABASE_URL: undefined, HOST: "192.0.2.1" }, "Cannot listen at 192.0.2.1, port 0"],
  ];

  for (const [settings, says] of refusals) {
    const refused = await started(project, settings);

    if (refused.kind !== "ended") {
      await refused.stop();
      fail(`it started with ${JSON.stringify(settings)}`);
    }
    if (refused.code === 0) fail(`it ended with 0, given ${JSON.stringify(settings)}`);
    if (!refused.complained.join("\n").includes(says)) {
      fail(`it did not say "${says}": ${refused.complained.join(" | ")}`);
    }
  }
}

say(
  "what it says about itself is a line of JSON when it is asked for that, and its first line is not",
);
{
  // Refused on purpose, to have it say something: why it did not start.
  const refused = await started(project, {
    DATABASE_URL: undefined,
    LOG_FORMAT: "json",
    HOST: "localhost",
  });

  if (refused.kind !== "ended") {
    await refused.stop();
    fail("it started with a HOST that is a name");
  }

  const events = refused.complained.map((line) => {
    try {
      return JSON.parse(line);
    } catch {
      return fail(`a line on standard error is not JSON: ${line}`);
    }
  });

  if (!events.some((event) => event.level === "ERROR" && event.message.startsWith("HOST is "))) {
    fail(`it did not say why as an event: ${refused.complained.join(" | ")}`);
  }

  const service = await started(project, { DATABASE_URL: undefined, LOG_FORMAT: "json" });

  if (service.kind !== "listening")
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);

  await service.stop();

  // The line a script finds the port in is the same bytes in either format.
  if (
    !service.printed.some((line) =>
      /^Listening on http:\/\/localhost:\d+ \(at 127\.0\.0\.1; in memory/.test(line),
    )
  ) {
    fail(`its first line changed with LOG_FORMAT: ${service.printed.join(" | ")}`);
  }
}

if (databaseUrl === undefined) {
  if (process.env.CI !== undefined) fail("GOLDEN_DATABASE_URL is not set on CI");

  console.log(
    "\nSKIPPED: the Postgres steps. Set GOLDEN_DATABASE_URL to a Postgres server to run them.",
  );
} else {
  // A schema of this run's own, made empty: what the server meets is a
  // database with nothing in it, whatever the server has seen before.
  const schema = `golden_app_axum_${process.pid}`;
  const separator = databaseUrl.includes("?") ? "&" : "?";
  const url = `${databaseUrl}${separator}options=${encodeURIComponent(`-c search_path=${schema}`)}`;
  // A statement put to the database from outside the service, to make the
  // schema and to look at what a migration left. The project has no Postgres
  // client of its own to borrow, and the workspace does: the golden API's.
  const helper = join(project, "target", "golden-sql.mjs");

  writeFileSync(
    helper,
    `import { createRequire } from "node:module";
const { Client } = createRequire(${JSON.stringify(join(root, "examples/golden-api/package.json"))})("pg");
const client = new Client({ connectionString: process.argv[2] });
await client.connect();
const result = await client.query(process.argv[3]);
console.log(JSON.stringify(Array.isArray(result) ? [] : (result.rows ?? [])));
await client.end();
`,
  );

  const sql = (connection, text) =>
    JSON.parse(
      execFileSync(process.execPath, [helper, connection, text], { encoding: "utf8" }).trim() ||
        "[]",
    );

  sql(databaseUrl, `drop schema if exists "${schema}" cascade; create schema "${schema}"`);

  /**
   * `migrate`, run to its end without this script waiting on it: so that two
   * can run at once. The Rust program's, unless told another.
   */
  const migrating = (cwd, connection, program = binary, args = ["migrate"]) =>
    new Promise((resolve) => {
      const child = spawn(program, args, {
        cwd,
        env: { ...env, DATABASE_URL: connection },
        stdio: ["ignore", "pipe", "pipe"],
      });
      const stdout = [];
      const stderr = [];

      child.stdout.on("data", (chunk) => stdout.push(chunk));
      child.stderr.on("data", (chunk) => stderr.push(chunk));
      child.once("error", (cause) => resolve({ status: null, stdout: "", stderr: String(cause) }));
      child.once("close", (status) =>
        resolve({
          status,
          stdout: Buffer.concat(stdout).toString("utf8"),
          stderr: Buffer.concat(stderr).toString("utf8"),
        }),
      );
    });

  try {
    // What CI met as `Key (typname, typnamespace)=(formation_migrations,
    // 2200) already exists`: each migrator asked what the database had had,
    // each heard "nothing", and each made the ledger. One now waits for the
    // other (an advisory lock, in src/database.rs) and finds nothing to do.
    say("two migrators started together both succeed, and each migration is applied once");

    const together = await Promise.all([migrating(project, url), migrating(project, url)]);

    together.forEach((migrator) => {
      if (migrator.status !== 0) {
        fail(`a migrator started beside another ended with ${migrator.status}: ${migrator.stderr}`);
      }
    });

    const said = together.map((migrator) => migrator.stdout.trim()).sort();

    if (said[0] !== "Applied 0001_create_tasks.sql." || said[1] !== "Nothing to migrate.") {
      fail(`two migrators at once said: ${said.join(" | ")}`);
    }
    if (
      sql(url, `select count(*)::int as "applied" from "formation_migrations"`)[0]?.applied !== 1
    ) {
      fail("two migrators at once did not leave each migration on record once");
    }

    // Empty again, for what follows: a database the server itself sets up.
    sql(databaseUrl, `drop schema "${schema}" cascade; create schema "${schema}"`);

    // The server's own decision, taken when it holds the lock and not before.
    // It finds the schema empty, waits for the migrator this script plays,
    // and is let in to a schema that has a table and none of its migrations.
    say("a server that waited for a migrator asks again what the database holds");

    const { Client } = createRequire(join(root, "examples/golden-api/package.json"))("pg");
    const outside = new Client({ connectionString: databaseUrl });
    const migrator = new Client({ connectionString: databaseUrl });
    const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const untilWaiting = async (tries = 300) => {
      const [{ waiting }] = (
        await outside.query(
          `select count(*)::int as "waiting" from pg_locks
           where locktype = 'advisory' and not granted
             and database = (select oid from pg_database where datname = current_database())`,
        )
      ).rows;

      if (waiting > 0) return;
      if (tries === 0) fail("nothing came to wait for the lock in thirty seconds");
      await pause(100);
      return untilWaiting(tries - 1);
    };

    await outside.connect();
    await migrator.connect();

    try {
      // The lock, as src/database.rs asks for it.
      await migrator.query("select pg_advisory_lock(2930680223598019378)");

      const waited = started(project, { DATABASE_URL: url });

      await untilWaiting();
      await migrator.query(`create table "${schema}"."left_by_another" ("id" text)`);
      await migrator.query("select pg_advisory_unlock(2930680223598019378)");

      const left = await waited;

      if (left.kind !== "ended") {
        await left.stop();
        fail("it started over a database that was no longer empty when it got the lock");
      }

      const complaint = left.complained.join("\n");

      [
        "Another migration of this database is running. Waiting for it to finish.",
        "This database has not had a migration: 0001_create_tasks.sql",
        "A migration of this database may be running at this moment.",
      ].forEach((line) => {
        if (!complaint.includes(line)) fail(`it did not say "${line}": ${complaint}`);
      });
      if (sql(url, `select to_regclass('"tasks"') as "made"`)[0]?.made !== null) {
        fail("a server migrated a database that was no longer empty when it got the lock");
      }
    } finally {
      await migrator.end();
      await outside.end();
    }

    sql(databaseUrl, `drop schema "${schema}" cascade; create schema "${schema}"`);

    // The same lock, taken by the same number, in the other language: a
    // project of each kind over one database must take turns too. Each has a
    // first migration of its own under the one name, so whichever is first
    // applies its own and the other finds that name on record.
    const typescript = join(root, "examples/golden-app");
    const tsx = join(typescript, "node_modules", "tsx", "dist", "cli.mjs");

    if (!existsSync(tsx)) {
      if (process.env.CI !== undefined) fail("examples/golden-app is not installed on CI");

      console.log(
        "\nSKIPPED: a TypeScript migrator beside a Rust one. examples/golden-app is not installed.",
      );
    } else {
      say("a TypeScript migrator and a Rust one started together take turns");

      const mixed = await Promise.all([
        migrating(project, url),
        migrating(typescript, url, process.execPath, [tsx, "src/migrate.ts"]),
      ]);

      mixed.forEach((one) => {
        if (one.status !== 0) {
          fail(
            `a migrator started beside one in the other language ended with ${one.status}: ${one.stderr}`,
          );
        }
      });

      const both = mixed.map((one) => one.stdout.trim()).sort();

      if (
        !both[0].startsWith("Applied 0001_create_tasks.sql") ||
        !both[1].startsWith("Nothing to migrate")
      ) {
        fail(`a migrator in each language at once said: ${both.join(" | ")}`);
      }
      if (
        sql(url, `select count(*)::int as "applied" from "formation_migrations"`)[0]?.applied !== 1
      ) {
        fail("a migrator in each language at once did not leave the migration on record once");
      }

      sql(databaseUrl, `drop schema "${schema}" cascade; create schema "${schema}"`);
    }

    say("an empty database is set up by the server, from the migrations");

    const first = await started(project, { DATABASE_URL: url });

    if (first.kind !== "listening")
      fail(`it ended with ${first.code}: ${first.complained.join(" ")}`);
    if (!first.printed.some((line) => line === "Applied 0001_create_tasks.sql")) {
      fail(`it did not say it applied the first migration: ${first.printed.join(" | ")}`);
    }

    const created = await first.ask("/tasks", { method: "POST", headers: json, body: task });
    const record = await created.json();

    await first.stop();

    if (created.status !== 201) fail(`a create answered ${created.status}`);

    say("what it was told is still there after a restart, and nothing is applied twice");

    const second = await started(project, { DATABASE_URL: url });

    if (second.kind !== "listening")
      fail(`it ended with ${second.code}: ${second.complained.join(" ")}`);
    if (second.printed.some((line) => line.startsWith("Applied")))
      fail("it applied a migration again");

    const kept = await second.ask(`/tasks/${record.id}`);

    await second.stop();

    if (kept.status !== 200) fail(`the record was not kept: ${kept.status}`);

    say("it refuses to start over a migration the database has not had, and says which");

    const changed = copied("pending");

    writeFileSync(
      join(changed, "migrations", "0002_add_note.sql"),
      'alter table "tasks" add column "note" text;\n',
    );
    writeFileSync(join(changed, "migrations", "fix.sql"), "select 1;\n");

    const refused = await started(changed, { DATABASE_URL: url });

    if (refused.kind !== "ended") {
      await refused.stop();
      fail("it started over a pending migration");
    }
    if (refused.code === 0) fail("it ended with 0 over a pending migration");
    if (!refused.complained.join("\n").includes("0002_add_note.sql")) {
      fail(`it did not name the pending migration: ${refused.complained.join(" | ")}`);
    }
    if (!refused.complained.join("\n").includes("fix.sql")) {
      fail("it did not say that fix.sql is not named as a migration is");
    }

    say("told to migrate, it applies what is pending, and then starts");

    const migrated = spawnSync(binary, ["migrate"], {
      cwd: changed,
      env: { ...env, DATABASE_URL: url },
      encoding: "utf8",
    });

    if (migrated.status !== 0) fail(`migrate ended with ${migrated.status}: ${migrated.stderr}`);
    if (!migrated.stdout.includes("Applied 0002_add_note.sql."))
      fail(`migrate said: ${migrated.stdout}`);

    const third = await started(changed, { DATABASE_URL: url });

    if (third.kind !== "listening") fail(`after migrating it ended with ${third.code}`);
    await third.stop();

    say("a migration that fails part way leaves nothing behind, and is still pending");

    writeFileSync(
      join(changed, "migrations", "0003_half.sql"),
      'create table "half" ("id" integer);\nselect no_such_function();\n',
    );

    const half = spawnSync(binary, ["migrate"], {
      cwd: changed,
      env: { ...env, DATABASE_URL: url },
      encoding: "utf8",
    });

    if (half.status === 0) fail("a migration that cannot run was reported applied");
    if (sql(url, `select to_regclass('"half"') as "made"`)[0]?.made !== null) {
      fail("the first statement of a failed migration was kept");
    }
    if (
      sql(url, `select "name" from "formation_migrations" order by "name"`)
        .map((row) => row.name)
        .join(",") !== "0001_create_tasks.sql,0002_add_note.sql"
    ) {
      fail("the record of what was applied is not the two that were");
    }

    rmSync(changed, { recursive: true, force: true });
  } finally {
    sql(databaseUrl, `drop schema if exists "${schema}" cascade`);
  }
}

// ---- Still a sound project, changed ------------------------------------------

const customer = `${JSON.stringify(
  {
    title: "Customer",
    type: "object",
    required: ["name"],
    properties: {
      name: { type: "string", minLength: 1 },
      email: { type: "string", format: "email" },
    },
  },
  null,
  2,
)}\n`;

say(
  "with a resource added, that cannot be listed: it compiles, and its tests write to the new one",
);
{
  const copy = copied("added");

  writeFileSync(join(copy, "schemas", "customer.json"), customer);
  formation(copy, "add", "schemas/customer.json", "--operations", "read,create");

  if (!readdirSync(join(copy, "migrations")).includes("0002_create_customers.sql")) {
    fail("adding a resource wrote no migration for its table");
  }

  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], {
    cwd: copy,
    stdio: "inherit",
    env: { ...inCopy, ...(databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl }) },
  });
  rmSync(copy, { recursive: true, force: true });
}

// A resource with a field of any kind, which is as near as a crate comes to a
// field that may hold text or something else: one of several shapes is refused
// (`emit/capability-unsupported`), so what the TypeScript apps have committed
// (`SHAPES`, in scripts/golden-app.mjs) no Rust example can. Here in a copy and
// not in an example, because a form draws nothing for such a field, and the
// example with an app and a browser's run would then be one whose run has to be
// told to leave it out. The text stated is what the tests' record holds.
const memo = `${JSON.stringify(
  {
    title: "Memo",
    type: "object",
    required: ["title", "payload"],
    properties: {
      title: { type: "string", minLength: 1 },
      payload: { description: "Whatever goes with it.", examples: ["urgent", ["a", 1]] },
    },
  },
  null,
  2,
)}\n`;

// Text in that column of a file is written as its JSON, in quotes, so that it
// is read back as the text it was. The project's tests say what each cell has to
// be, and are told by the app which columns are written so. Then the same with
// the service writing it bare, in the one place that chooses: what holds the
// choice is those tests, since the crate's own test of the cell asks only how
// one is written.
say(
  "with a field of any kind: its tests pass, and fail where text in it is written bare to a file",
);
{
  const copy = copied("any-kind");
  const handlers = join(copy, "src", "resources", "memos", "handlers.rs");
  const CASE = "every_list_is_answered_as_csv_in_memory";

  writeFileSync(join(copy, "schemas", "memo.json"), memo);
  formation(copy, "add", "schemas/memo.json");
  execFileSync("cargo", ["fmt", "--check"], { cwd: copy, stdio: "inherit", env: inCopy });
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], {
    cwd: copy,
    stdio: "inherit",
    env: { ...inCopy, ...(databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl }) },
  });

  const sound = readFileSync(handlers, "utf8");
  const chosen = "if AS_JSON.contains(column) {";

  if (sound.split(chosen).length !== 2) {
    fail("the handlers no longer choose how a cell is written where this plants a fault");
  }

  // Still asked, so that the fault compiles with nothing left unused.
  writeFileSync(
    handlers,
    sound.replace(chosen, () => "if AS_JSON.contains(column) && column.is_empty() {"),
  );

  const bare = spawnSync("cargo", ["test", "--test", "app", CASE], {
    cwd: copy,
    encoding: "utf8",
    env: inCopy,
  });

  if (bare.status === 0) {
    fail("its tests pass with text written bare in a column that is read as JSON");
  }
  // That test, having run: a fault that does not compile fails too, and shows nothing.
  if (!bare.stdout.includes(`test ${CASE} ... FAILED`)) {
    fail(
      `with text written bare, its tests did not run to a failure:\n${bare.stderr.slice(-2000)}`,
    );
  }
  rmSync(copy, { recursive: true, force: true });
}

// Two resources whose records point: a card is on a board, which every card
// has, and may be held up by another card, or by none. The same two the
// TypeScript golden app's `linked` variant adds (scripts/golden-app.mjs).
const board = `${JSON.stringify(
  {
    title: "Board",
    type: "object",
    required: ["name"],
    properties: { name: { type: "string", minLength: 1 } },
  },
  null,
  2,
)}\n`;

const card = `${JSON.stringify(
  {
    title: "Card",
    type: "object",
    required: ["title", "boardId"],
    properties: {
      title: { type: "string", minLength: 1 },
      boardId: { type: "string", format: "uuid", "x-formation-references": "Board" },
      blockedBy: {
        type: ["string", "null"],
        format: "uuid",
        "x-formation-references": "Card",
      },
    },
  },
  null,
  2,
)}\n`;

// A card's example cannot be sent until there is a board for it to be on, so
// the app lists it apart (`linked`), and the project's tests make the board
// first. They then ask what a foreign key keeps, of the repositories in memory
// and of the tables its own migrations make: a card on no board is refused,
// with the field, and a board with a card on it is not deleted. No other
// golden app has a record that points, so without this nothing committed
// would run those tests, or compile the in-memory repositories wired to each
// other, on anything.
say("with records that point at each other: it compiles, and its tests hold each to the other");
{
  const copy = copied("linked");

  writeFileSync(join(copy, "schemas", "board.json"), board);
  writeFileSync(join(copy, "schemas", "card.json"), card);
  formation(copy, "add", "schemas/board.json");
  formation(copy, "add", "schemas/card.json");
  execFileSync("cargo", ["fmt", "--check"], { cwd: copy, stdio: "inherit", env: inCopy });
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], {
    cwd: copy,
    stdio: "inherit",
    env: { ...inCopy, ...(databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl }) },
  });
  rmSync(copy, { recursive: true, force: true });
}

// Begun with schemas of its own and no task (`create --resources`): the tests a crate
// comes with are written for whatever it is about, and here nothing is a task.
say("begun with a chat, and no task: it compiles, and its tests pass");
{
  const folder = mkdtempSync(join(tmpdir(), "formation-chat-"));
  const crate = join(folder, "chat");
  const config = join(crate, "formation.config.json");

  formation(
    root,
    ...["create", crate, "--template", "rust-service", "--name", NAME],
    ...["--resources", chatIn(folder)],
  );

  const begun = readdirSync(join(crate, "src", "resources")).filter((name) => name !== "mod.rs");

  if (begun.join() !== "messages,threads") {
    fail(`a crate begun with a message and a thread has ${begun.join(", ")}`);
  }

  writeFileSync(
    config,
    `${JSON.stringify(withMessagesFollowed(JSON.parse(readFileSync(config, "utf8"))), null, 2)}\n`,
  );
  formation(crate, "sync");
  execFileSync("cargo", ["fmt", "--check"], { cwd: crate, stdio: "inherit", env: inCopy });
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: crate,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], { cwd: crate, stdio: "inherit", env: inCopy });
  rmSync(folder, { recursive: true, force: true });
}

say("with no resources at all: it still compiles, and its tests pass");
{
  const copy = copied("emptied");
  const config = join(copy, "formation.config.json");

  writeFileSync(
    config,
    `${JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), resources: [] }, null, 2)}\n`,
  );
  formation(copy, "sync");
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], { cwd: copy, stdio: "inherit", env: inCopy });
  rmSync(copy, { recursive: true, force: true });
}

// ---- The same template, going by a certificate -------------------------------

const certified = "examples/golden-app-axum-client-certificate";
const certifiedProject = join(root, certified);
const CERTIFIED_NAME = "golden-app-axum-client-certificate";

if (process.env.GOLDEN_APP_AS_IT_IS === undefined) {
  say(`formation create ${certified} --template rust-service --auth client-certificate`);

  readdirSync(certifiedProject, { withFileTypes: true })
    .filter((entry) => !KEPT.includes(entry.name))
    .forEach((entry) =>
      rmSync(join(certifiedProject, entry.name), { recursive: true, force: true }),
    );

  formation(
    root,
    "create",
    certified,
    "--template",
    "rust-service",
    "--auth",
    "client-certificate",
    "--name",
    CERTIFIED_NAME,
    "--force",
  );
}

// Built where the first project was: the crates are the same ones, and a
// second copy of each would be compiled for nothing.
const inCertified = (args, environment = {}) =>
  execFileSync("cargo", args, {
    cwd: certifiedProject,
    stdio: "inherit",
    env: { ...inCopy, ...environment },
  });

say("going by a certificate: cargo fmt --check, clippy, test, build");
inCertified(["fmt", "--check"]);
inCertified(["clippy", "--all-targets", "--", "-D", "warnings"]);
inCertified(["test"], databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl });
inCertified(["build"]);

const certifiedBinary = join(
  project,
  "target",
  "debug",
  `${CERTIFIED_NAME}${process.platform === "win32" ? ".exe" : ""}`,
);

say("going by a certificate: it does not start until it is told which header to believe");
{
  const untold = await started(certifiedProject, { DATABASE_URL: undefined }, 5, certifiedBinary);

  if (untold.kind !== "ended") {
    await untold.stop();
    fail("it started with no way of telling who is calling");
  }
  if (untold.code === 0) fail("it ended with 0, not told which header the subject is in");
  if (!untold.complained.join("\n").includes("CLIENT_CERT_SUBJECT_HEADER is not set")) {
    fail(`it did not say which setting it lacks: ${untold.complained.join(" | ")}`);
  }
}

// The authority whose certificates sign people in, and one a proxy might
// trust for something else. Made up, like the subject.
const people = "CN=GOLDEN ID CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";
const email = "CN=GOLDEN EMAIL CA-1,OU=PKI,OU=Example,O=Example Agency,C=US";

/** The settings a server that goes by a certificate is started with. */
const certifiedBy = (more = {}) => ({
  DATABASE_URL: undefined,
  CLIENT_CERT_SUBJECT_HEADER: "X-Client-Subject",
  CLIENT_CERT_ISSUER_HEADER: "X-Client-Issuer",
  CLIENT_CERT_ISSUERS: JSON.stringify([people]),
  CLIENT_CERT_VERIFIED_HEADER: "",
  CLIENT_CERT_ROLES: "",
  ...more,
});

say("going by a certificate: it does not start told half of whose certificates count");
{
  const mistold = [
    [
      { CLIENT_CERT_ISSUERS: "" },
      "CLIENT_CERT_ISSUER_HEADER is set and CLIENT_CERT_ISSUERS is not",
    ],
    [
      { CLIENT_CERT_ISSUER_HEADER: "" },
      "CLIENT_CERT_ISSUERS is set and CLIENT_CERT_ISSUER_HEADER is not",
    ],
    [{ CLIENT_CERT_ISSUERS: "[]" }, "CLIENT_CERT_ISSUERS lists no issuer"],
    [{ CLIENT_CERT_ISSUERS: people }, "CLIENT_CERT_ISSUERS is not JSON"],
  ];

  // One after another: each is a process, and the last has to have ended.
  await mistold.reduce(async (before, [settings, says]) => {
    await before;

    const outcome = await started(certifiedProject, certifiedBy(settings), 5, certifiedBinary);

    if (outcome.kind !== "ended") {
      await outcome.stop();
      fail(`it started although: ${says}`);
    }
    if (outcome.code === 0) fail(`it ended with 0 although: ${says}`);
    if (!outcome.complained.join("\n").includes(says)) {
      fail(`it did not say "${says}": ${outcome.complained.join(" | ")}`);
    }
  }, Promise.resolve());
}

say("going by a certificate: whoever the headers name is let in, and nobody else");
{
  const jane = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
  const service = await started(
    certifiedProject,
    certifiedBy({ CLIENT_CERT_ROLES: JSON.stringify({ [jane]: ["maintainer"] }) }),
    5,
    certifiedBinary,
  );

  if (service.kind !== "listening")
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);

  const asJane = { ...json, "x-client-subject": jane, "x-client-issuer": people };
  // Her name on a certificate from an authority the service was not told of,
  // and on one the proxy named no issuer for.
  const underAnother = await (
    await service.ask("/whoami", { headers: { ...asJane, "x-client-issuer": email } })
  ).json();
  const underNone = await (
    await service.ask("/whoami", { headers: { "x-client-subject": jane } })
  ).json();
  // Each header the service reads, sent twice: the caller's own beside the
  // proxy's, the proxy's said again, and a name cased another way.
  const written = ["X-Client-Subject", jane, "X-Client-Issuer", people];
  const once = await service.askInLines("/whoami", written);
  const twice = await [
    ["X-Client-Subject", "CN=SOMEBODY.ELSE,C=US", ...written],
    [...written, "X-Client-Subject", jane],
    [...written, "x-client-subject", jane],
    ["X-Client-Issuer", people, ...written],
    [...written, "X-CLIENT-ISSUER", people],
  ].reduce(
    async (earlier, lines) => [...(await earlier), await service.askInLines("/whoami", lines)],
    Promise.resolve([]),
  );
  const health = await service.ask("/health");
  const refused = await service.ask("/tasks", { method: "POST", headers: json, body: task });
  const refusedWith = await refused.json();
  const created = await service.ask("/tasks", { method: "POST", headers: asJane, body: task });
  const known = await service.ask("/whoami", { headers: asJane });
  const knownAs = await known.json();
  const unknownAs = await (await service.ask("/whoami")).json();

  // An entry is waited for before its request is answered, so both are printed.
  const entries = service.printed.flatMap((line) => {
    try {
      const entry = JSON.parse(line);

      return entry.log === "audit" ? [entry] : [];
    } catch {
      return [];
    }
  });

  await service.stop();

  // Whether the service is up is nobody's secret, and whatever asks it carries no certificate.
  if (health.status !== 200) fail(`/health answered ${health.status}`);
  if (refused.status !== 401) fail(`a create by nobody answered ${refused.status}`);
  if (refused.headers.get("www-authenticate") !== "ClientCertificate") {
    fail(`a 401 named "${refused.headers.get("www-authenticate")}" as what to come back with`);
  }
  if (refusedWith.error !== "unauthenticated") fail(`a 401 said ${JSON.stringify(refusedWith)}`);
  if (created.status !== 201)
    fail(`a create by someone the header names answered ${created.status}`);
  if (
    knownAs.kind !== "identified" ||
    knownAs.subject !== jane ||
    knownAs.issuer !== people ||
    knownAs.roles.join(",") !== "maintainer"
  ) {
    fail(`/whoami took her for ${JSON.stringify(knownAs)}`);
  }
  if (underAnother.kind !== "anonymous") {
    fail(`a certificate from another authority was taken for ${JSON.stringify(underAnother)}`);
  }
  if (underNone.kind !== "anonymous") {
    fail(`a certificate with no issuer named was taken for ${JSON.stringify(underNone)}`);
  }
  if (once.kind !== "identified" || once.subject !== jane) {
    fail(`headers that each arrived once were taken for ${JSON.stringify(once)}`);
  }
  if (twice.some((answer) => answer.kind !== "anonymous")) {
    fail(`a header that arrived twice was believed: ${JSON.stringify(twice)}`);
  }
  if (known.headers.get("cache-control") !== "no-store") fail("/whoami can be kept");
  if (unknownAs.kind !== "anonymous") fail(`/whoami took nobody for ${JSON.stringify(unknownAs)}`);
  if (
    entries.length !== 2 ||
    entries[0].status !== 401 ||
    entries[0].caller?.kind !== "anonymous" ||
    entries[1].status !== 201 ||
    entries[1].caller?.subject !== jane ||
    // Under which authority, too: it is part of who made the change.
    entries[1].caller?.issuer !== people
  ) {
    fail(`what was put on record of the two creates: ${JSON.stringify(entries)}`);
  }
}

say(
  "going by a certificate, with rules that name a role: it compiles, and its tests hold it to them",
);
{
  const copy = copied("roles", certifiedProject);
  const config = join(copy, "formation.config.json");
  const stated = JSON.parse(readFileSync(config, "utf8"));

  writeFileSync(
    config,
    `${JSON.stringify(
      {
        ...stated,
        resources: stated.resources.map((resource) => ({
          ...resource,
          access: { list: "anyone", read: "signed-in", write: ["maintainer", "lead"] },
        })),
      },
      null,
      2,
    )}\n`,
  );
  formation(copy, "sync");
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], { cwd: copy, stdio: "inherit", env: inCopy });
  rmSync(copy, { recursive: true, force: true });
}

// ---- The same template, checking tokens ----------------------------------------

const TOKENED_NAME = "golden-app-axum-oidc";

if (process.env.GOLDEN_APP_AS_IT_IS === undefined) {
  say(`formation create ${tokened} --template rust-service --auth oidc --graphql subgraph`);

  readdirSync(tokenedProject, { withFileTypes: true })
    .filter((entry) => !KEPT.includes(entry.name))
    .forEach((entry) => rmSync(join(tokenedProject, entry.name), { recursive: true, force: true }));

  formation(
    root,
    "create",
    tokened,
    "--template",
    "rust-service",
    "--auth",
    "oidc",
    "--graphql",
    "subgraph",
    "--name",
    TOKENED_NAME,
    "--force",
  );

  // It is also the one Rust app that puts every read on record. No template
  // starts a project that way, so there is no option to create it with: it is
  // created, its config is told ("audit": "reads-and-writes" under "server"),
  // and it is synced, which is what its README tells a person to do. So what
  // is committed, linted, tested, built and started here is the output with
  // reads on record, and the other two apps are the output with the setting
  // left out.
  const config = join(tokenedProject, "formation.config.json");
  const created = JSON.parse(readFileSync(config, "utf8"));

  writeFileSync(
    config,
    `${JSON.stringify({ ...created, server: { ...created.server, audit: "reads-and-writes" } }, null, 2)}\n`,
  );
  say(`formation sync, in ${tokened}, told to keep reads on record`);
  formation(tokenedProject, "sync");
}

// Built where the first project was. It has crates the other two do not (what
// checks a token, what fetches the keys), and those are compiled here once.
const inTokened = (args, environment = {}) =>
  execFileSync("cargo", args, {
    cwd: tokenedProject,
    stdio: "inherit",
    env: { ...inCopy, ...environment },
  });

say("checking tokens: cargo fmt --check, clippy, test, build");
inTokened(["fmt", "--check"]);
inTokened(["clippy", "--all-targets", "--", "-D", "warnings"]);
inTokened(["test"], databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl });
inTokened(["build"]);

const tokenedBinary = join(
  project,
  "target",
  "debug",
  `${TOKENED_NAME}${process.platform === "win32" ? ".exe" : ""}`,
);

// An identity provider, as far as a service checking tokens can tell: its
// keys, at an address, for the length of the check. Every request below that
// should be let in carries a token signed with that key, and each one that
// should not differs from it in one thing.
//
// The tokens are signed with node:crypto, and by nothing the project ships.
// What checks them is the project's own program, fetching the key over the
// network: the one part of identifying a caller that the project's tests,
// which mostly hand the checker its keys, leave to this.
const ISSUER = "https://sso.golden.test/realms/app";
const AUDIENCE = "golden";
const KEY_ID = "golden";

const newKeys = () => generateKeyPairSync("rsa", { modulusLength: 2048 });

const encoded = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as a provider signs one: what it says, and a signature over exactly that. */
const tokenFrom = (privateKey, claims = {}, header = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const said = `${encoded({ alg: "RS256", kid: KEY_ID, typ: "JWT", ...header })}.${encoded({
    iss: ISSUER,
    aud: AUDIENCE,
    sub: "golden",
    iat: now,
    exp: now + 300,
    // Where a service that is told nothing of the roles looks for them: the
    // ones held at this service, under its own name. OIDC_ROLES_CLAIM is
    // left empty below, so it is the default that is being checked.
    resource_access: { [AUDIENCE]: { roles: ["maintainer"] } },
    ...claims,
  })}`;

  return `${said}.${sign("sha256", Buffer.from(said), privateKey).toString("base64url")}`;
};

/**
 * A provider's keys, published on this machine: over HTTP, or over HTTPS
 * when it is handed a certificate to answer with.
 */
const startProvider = (certified) =>
  new Promise((resolve, reject) => {
    const { publicKey, privateKey } = newKeys();
    // Written to in place, against this repository's rule, and on purpose:
    // it is what a server's handler saw, which nothing returns. The checks
    // read how long it is to know how often the keys were asked for.
    const asked = [];
    const answer = (request, response) => {
      asked.push(request.url);
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          keys: [{ ...publicKey.export({ format: "jwk" }), kid: KEY_ID, alg: "RS256", use: "sig" }],
        }),
      );
    };
    const server =
      certified === undefined ? createHttpServer(answer) : createHttpsServer(certified, answer);

    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({
        keysAt: `${certified === undefined ? "http" : "https"}://127.0.0.1:${server.address().port}/certs`,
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

/** The settings a server that checks tokens is started with, for a provider's keys at an address. */
const toldOf = (keysAt, more = {}) => ({
  DATABASE_URL: undefined,
  OIDC_ISSUER: ISSUER,
  OIDC_AUDIENCE: AUDIENCE,
  OIDC_JWKS_URL: keysAt,
  OIDC_JWKS_UNENCRYPTED: "",
  OIDC_ROLES_CLAIM: "",
  OIDC_TOKEN_TYPE: "",
  OIDC_AUTHORIZED_PARTIES: "",
  OIDC_CA_FILE: "",
  ...more,
});

const bearing = (token) => ({ ...json, authorization: `Bearer ${token}` });

say("checking tokens: it does not start until it is told whose tokens to believe");
{
  const untold = await started(tokenedProject, toldOf("", { OIDC_ISSUER: "" }), 5, tokenedBinary);

  if (untold.kind !== "ended") {
    await untold.stop();
    fail("it started with no way of telling who is calling");
  }
  if (untold.code === 0) fail("it ended with 0, not told whose tokens to believe");
  if (!untold.complained.join("\n").includes("OIDC_ISSUER, OIDC_JWKS_URL are not set")) {
    fail(`it did not say which settings it lacks: ${untold.complained.join(" | ")}`);
  }
}

say("checking tokens: it does not start when the keys would come unencrypted from another machine");
{
  const exposed = await started(
    tokenedProject,
    toldOf("http://sso.golden.test/certs"),
    5,
    tokenedBinary,
  );

  if (exposed.kind !== "ended") {
    await exposed.stop();
    fail("it started with keys it would fetch over plain HTTP from another machine");
  }
  if (exposed.code === 0) fail("it ended with 0, told to fetch keys unencrypted");
  if (
    !exposed.complained
      .join("\n")
      .includes("OIDC_JWKS_URL is an http:// address on another machine")
  ) {
    fail(`it did not say why it would not start: ${exposed.complained.join(" | ")}`);
  }
}

// The two settings that narrow which tokens are taken, written wrongly: a
// service that started on either would be taking tokens its owner meant to
// refuse, and nothing would say so.
say(
  "checking tokens: it does not start on a kind of token it cannot ask for, or a list with a gap",
);
{
  const narrowed = await [
    [{ OIDC_TOKEN_TYPE: "JWT" }, "OIDC_TOKEN_TYPE can hold one thing, at+jwt"],
    [
      { OIDC_AUTHORIZED_PARTIES: "web-app,,cli" },
      "OIDC_AUTHORIZED_PARTIES is a list of client ids with commas between them, and it has an entry with nothing in it",
    ],
  ].reduce(async (earlier, [settings, says]) => {
    const before = await earlier;
    const mistold = await started(
      tokenedProject,
      toldOf("https://sso.golden.test/certs", settings),
      5,
      tokenedBinary,
    );

    if (mistold.kind !== "ended") {
      await mistold.stop();

      return [...before, `it started with ${JSON.stringify(settings)}`];
    }

    return mistold.code !== 0 && mistold.complained.join("\n").includes(says)
      ? before
      : [
          ...before,
          `with ${JSON.stringify(settings)} it ended with ${mistold.code} and said: ${mistold.complained.join(" | ")}`,
        ];
  }, Promise.resolve([]));

  if (narrowed.length > 0) fail(narrowed.join("; "));
}

// The one way round is the host said again, and a yes is not that.
say("checking tokens: it does not start when it is told yes where the keys' host has to be named");
{
  const waved = await started(
    tokenedProject,
    toldOf("http://sso.golden.test/certs", { OIDC_JWKS_UNENCRYPTED: "true" }),
    5,
    tokenedBinary,
  );

  if (waved.kind !== "ended") {
    await waved.stop();
    fail("it started with keys it would fetch over plain HTTP, told no more than yes");
  }
  if (waved.code === 0) fail("it ended with 0, told yes for the host its keys come from");
  if (
    !waved.complained
      .join("\n")
      .includes("OIDC_JWKS_UNENCRYPTED does not name the host of OIDC_JWKS_URL")
  ) {
    fail(`it did not say why it would not start: ${waved.complained.join(" | ")}`);
  }
}

say(
  "checking tokens: whoever the provider vouches for is let in, by keys it fetched, and nobody else",
);
{
  const provider = await startProvider();
  const service = await started(tokenedProject, toldOf(provider.keysAt), 5, tokenedBinary);

  if (service.kind !== "listening") {
    await provider.close();
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);
  }

  const now = Math.floor(Date.now() / 1000);
  const create = (headers) => service.ask("/tasks", { method: "POST", headers, body: task });
  const health = await service.ask("/health");
  const untouched = provider.asked.length;
  const refused = await create(json);
  const refusedWith = await refused.json();
  const turnedAway = {
    "a token signed with a key the provider does not publish": tokenFrom(newKeys().privateKey),
    "an expired token": provider.token({ exp: now - 60 }),
    "a token that does not say when it expires": provider.token({ exp: undefined }),
    "a token meant for another service": provider.token({ aud: "another-service" }),
    "a token from another provider": provider.token({ iss: "https://elsewhere.golden.test" }),
    "a token that names nobody": provider.token({ sub: undefined }),
    // What an application is handed when somebody signs in to it, signed by
    // the same provider with the same key and, by a mistake in somebody's
    // settings, for this service's own audience: every other check passes.
    "a token that says it is an ID token among its claims": provider.token({ typ: "ID" }),
    "a token that carries at_hash, as an ID token does": provider.token({
      at_hash: "LDktKdoQak3Pk0cnXxCltA",
    }),
    "a token whose header says it is something other than an access token": provider.token(
      {},
      { typ: "dpop+jwt" },
    ),
    // Amazon Cognito's ID token, which is marked in no other way.
    "a token that says it is for something other than access": provider.token({
      token_use: "id",
    }),
    // Good only with a proof that whoever sends it holds a key, which nothing
    // here checks.
    "a token bound to a key": provider.token({
      cnf: { jkt: "0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I" },
    }),
  };
  const answers = await Object.entries(turnedAway).reduce(
    async (earlier, [what, token]) => [
      ...(await earlier),
      [what, (await create(bearing(token))).status],
    ],
    Promise.resolve([]),
  );
  // What was only read is on record too, in this app: a list that was let
  // through, and one that was refused. Asked before the create, which the
  // check below takes to be the last entry.
  const listed = await service.ask("/tasks", { headers: bearing(provider.token()) });
  const unlisted = await service.ask("/tasks");
  const created = await create(bearing(provider.token()));
  const known = await service.ask("/whoami", { headers: bearing(provider.token()) });
  const knownAs = await known.json();
  const unknownAs = await (await service.ask("/whoami")).json();
  // A good token beside one of the caller's own, and said twice: what reads
  // the first of two would take either for the caller's.
  const good = ["Authorization", `Bearer ${provider.token()}`];
  const once = await service.askInLines("/whoami", good);
  const twice = await [
    ["Authorization", "Bearer theirs", ...good],
    [...good, ...good],
    [...good, "authorization", "Bearer theirs"],
  ].reduce(
    async (earlier, lines) => [...(await earlier), await service.askInLines("/whoami", lines)],
    Promise.resolve([]),
  );
  const fetches = provider.asked.length;

  const entries = entriesOf(service.printed);

  await service.stop();
  await provider.close();

  // Whether the service is up is nobody's secret, and whatever asks it carries no token.
  if (health.status !== 200) fail(`/health answered ${health.status}`);
  if (untouched !== 0) fail("the provider was asked for its keys before any token arrived");
  if (refused.status !== 401) fail(`a create by nobody answered ${refused.status}`);
  if (refused.headers.get("www-authenticate") !== "Bearer") {
    fail(`a 401 named "${refused.headers.get("www-authenticate")}" as what to come back with`);
  }
  if (refusedWith.error !== "unauthenticated") fail(`a 401 said ${JSON.stringify(refusedWith)}`);

  const admitted = answers.filter(([, status]) => status !== 401);

  if (admitted.length > 0) {
    fail(admitted.map(([what, status]) => `${what} was answered ${status}, not 401`).join("; "));
  }
  if (created.status !== 201) {
    fail(`a create by someone the provider vouches for answered ${created.status}`);
  }
  if (
    knownAs.kind !== "identified" ||
    knownAs.subject !== "golden" ||
    knownAs.roles.join(",") !== "maintainer"
  ) {
    fail(`/whoami took the caller for ${JSON.stringify(knownAs)}`);
  }
  if (known.headers.get("cache-control") !== "no-store") fail("/whoami can be kept");
  if (unknownAs.kind !== "anonymous") fail(`/whoami took nobody for ${JSON.stringify(unknownAs)}`);
  if (once.kind !== "identified" || once.subject !== "golden") {
    fail(`a token that arrived once was taken for ${JSON.stringify(once)}`);
  }
  if (twice.some((answer) => answer.kind !== "anonymous")) {
    fail(`a token that arrived twice was believed: ${JSON.stringify(twice)}`);
  }
  // Fifteen requests carried one token. The keys were fetched for the first, and kept.
  if (fetches !== 1) fail(`the provider's keys were asked for ${fetches} times, not once`);
  if (
    entries.at(0)?.status !== 401 ||
    entries.at(0)?.caller?.kind !== "anonymous" ||
    entries.at(-1)?.status !== 201 ||
    entries.at(-1)?.caller?.subject !== "golden"
  ) {
    fail(`what was put on record of the creates: ${JSON.stringify(entries)}`);
  }

  // By the built program, printing where a server prints: the list somebody
  // was handed, by whom, and the one nobody was, as refused. Neither names a
  // record. Asking who is calling and whether the service is up left nothing.
  const reads = entries.filter((entry) => entry.operation === "list");

  if (listed.status !== 200 || unlisted.status !== 401) {
    fail(`a list was answered ${listed.status} to a caller, and ${unlisted.status} to nobody`);
  }
  if (
    reads.length !== 2 ||
    reads[0].status !== 200 ||
    reads[0].caller?.subject !== "golden" ||
    reads[1].status !== 401 ||
    reads[1].caller?.kind !== "anonymous" ||
    reads.some((entry) => entry.resource !== "tasks" || "key" in entry)
  ) {
    fail(`what was put on record of the lists: ${JSON.stringify(entries)}`);
  }
  if (entries.some((entry) => !["list", "create"].includes(entry.operation))) {
    fail(`something was put on record that no resource was asked: ${JSON.stringify(entries)}`);
  }
}

say(
  "checking tokens: with the provider out of reach, a caller is told the service failed, not that they were refused",
);
{
  const provider = await startProvider();
  const token = provider.token();
  const { keysAt } = provider;

  // Its keys were never fetched, and now cannot be.
  await provider.close();

  const service = await started(tokenedProject, toldOf(keysAt), 5, tokenedBinary);

  if (service.kind !== "listening")
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);

  const unchecked = await service.ask("/tasks", { headers: bearing(token) });
  const nobody = await service.ask("/tasks");

  await service.stop();

  if (unchecked.status !== 500) {
    fail(`a token that could not be checked was answered ${unchecked.status}, not 500`);
  }
  // Nobody is still nobody: that takes no keys to know.
  if (nobody.status !== 401) fail(`a request with no token was answered ${nobody.status}`);
}

// A provider inside an organisation answers with a certificate the
// organisation's own authority signed, which no public list holds. This is
// that, with an authority made for the check: the keys are fetched over HTTPS
// only once the service is told which authority to believe (`OIDC_CA_FILE`).
// It takes `openssl` to make the certificates.
const withOpenssl =
  spawnSync("openssl", ["version"], { encoding: "utf8" }).status === 0 ? "openssl" : undefined;

if (withOpenssl === undefined) {
  if (process.env.CI !== undefined) fail("openssl is not on the path on CI");

  console.log(
    "\nSKIPPED: fetching the provider's keys over HTTPS from an authority of its own. It takes openssl on the path.",
  );
} else {
  say(
    "checking tokens: keys over HTTPS from a provider with an authority of its own, once that authority is named",
  );

  const made = mkdtempSync(join(tmpdir(), "formation-authority-"));
  const openssl = (...args) =>
    execFileSync(withOpenssl, args, {
      cwd: made,
      stdio: ["ignore", "ignore", "pipe"],
      env: {
        ...env,
        // An OpenSSL may be pointed at a configuration that is not there, and
        // then does nothing at all. This one is.
        OPENSSL_CONF: join(made, "openssl.cnf"),
        // A subject begins with a slash, which a Unix shell on Windows
        // rewrites as a path to a file.
        MSYS_NO_PATHCONV: "1",
        MSYS2_ARG_CONV_EXCL: "*",
      },
    });
  const newKey = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"];

  writeFileSync(join(made, "openssl.cnf"), "[ req ]\ndistinguished_name = named\n[ named ]\n");
  // What the server's certificate says it is a certificate for: this machine,
  // by number, and not an authority itself.
  writeFileSync(
    join(made, "server.ext"),
    "subjectAltName = IP:127.0.0.1\nbasicConstraints = CA:FALSE\n",
  );
  openssl(
    "req",
    "-x509",
    "-new",
    ...newKey,
    "-keyout",
    "authority.key",
    "-out",
    "authority.pem",
    "-days",
    "2",
    "-subj",
    "/CN=Golden Authority",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
  );
  openssl(
    "req",
    "-new",
    ...newKey,
    "-keyout",
    "server.key",
    "-out",
    "server.csr",
    "-subj",
    "/CN=golden provider",
  );
  openssl(
    "x509",
    "-req",
    "-in",
    "server.csr",
    "-CA",
    "authority.pem",
    "-CAkey",
    "authority.key",
    "-CAcreateserial",
    "-out",
    "server.pem",
    "-days",
    "2",
    "-extfile",
    "server.ext",
  );
  // And an authority that signed nothing here: what a file of authorities
  // holds when it is some other organisation's.
  openssl(
    "req",
    "-x509",
    "-new",
    ...newKey,
    "-keyout",
    "another.key",
    "-out",
    "another.pem",
    "-days",
    "2",
    "-subj",
    "/CN=Another Authority",
    "-addext",
    "basicConstraints=critical,CA:TRUE",
  );

  const provider = await startProvider({
    cert: readFileSync(join(made, "server.pem")),
    key: readFileSync(join(made, "server.key")),
  });
  const asked = async (settings) => {
    const service = await started(
      tokenedProject,
      toldOf(provider.keysAt, settings),
      5,
      tokenedBinary,
    );

    if (service.kind !== "listening") return { ended: service.complained.join(" ") };

    const answer = await service.ask("/tasks", { headers: bearing(provider.token()) });

    await service.stop();

    return { status: answer.status };
  };

  // Not told: the authority is nobody's the program has heard of.
  const untold = await asked({});
  const told = await asked({ OIDC_CA_FILE: join(made, "authority.pem") });
  // Told of another authority: one that did not sign the provider's
  // certificate is not believed about it.
  const another = await asked({ OIDC_CA_FILE: join(made, "another.pem") });
  // Told of a file with no authority in it: it does not start.
  const mistold = await asked({ OIDC_CA_FILE: join(made, "server.key") });

  await provider.close();
  rmSync(made, { recursive: true, force: true });

  if (untold.status !== 500) {
    fail(
      `keys from an authority nobody named were believed, or the failure was not one: ${JSON.stringify(untold)}`,
    );
  }
  if (told.status !== 200) {
    fail(`with the authority named, a good token was answered ${JSON.stringify(told)}`);
  }
  if (another.status !== 500) {
    fail(
      `keys from a provider one authority signed were believed with another named, or the failure was not one: ${JSON.stringify(another)}`,
    );
  }
  if (!String(mistold.ended).includes("OIDC_CA_FILE holds no certificate")) {
    fail(`told of a file that holds no authority, it said: ${JSON.stringify(mistold)}`);
  }
}

say(
  "checking tokens, with rules that name a role, for a read too: it compiles, and its tests hold it to them",
);
{
  const copy = copied("token-roles", tokenedProject);
  const config = join(copy, "formation.config.json");
  const rewritten = (change) =>
    writeFileSync(
      config,
      `${JSON.stringify(change(JSON.parse(readFileSync(config, "utf8"))), null, 2)}\n`,
    );
  const customers = (change) => (stated) => ({
    ...stated,
    resources: stated.resources.map((resource) =>
      resource.schema === "schemas/customer.json" ? change(resource) : resource,
    ),
  });

  rewritten((stated) => ({
    ...stated,
    resources: stated.resources.map((resource) => ({
      ...resource,
      access: { list: "anyone", read: "signed-in", write: ["maintainer", "lead"] },
    })),
  }));
  formation(copy, "sync");

  // And a second resource, read by whoever holds a role and by nobody else.
  // This is the app that keeps reads on record, and nothing else in any
  // golden app asks a role of a read: without it, the 403 a list and a read
  // are refused with, and the entry that says so, would be asserted by no
  // run at all. The project's tests count what they held against the config,
  // so a run in which none was asserted fails here and does not pass for
  // want of anything to do.
  writeFileSync(join(copy, "schemas", "customer.json"), customer);
  formation(copy, "add", "schemas/customer.json");
  rewritten(
    customers((resource) => ({
      ...resource,
      access: { read: ["auditor"], write: "signed-in" },
    })),
  );
  formation(copy, "sync");
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  execFileSync("cargo", ["test"], { cwd: copy, stdio: "inherit", env: inCopy });

  // And then that resource as one that can only be read. This is the app
  // that keeps reads on record, so its routes take somewhere to put entries
  // for no other reason than that: a resource that changes nothing takes
  // none anywhere else, and the app calls its routes differently on either
  // side of the setting.
  //
  // Compiled and linted, and no further. The project's own tests fail on a
  // resource they have no example to write, with this setting or without it
  // (`every_resource_has_an_example_to_be_tested_with`), so running them here
  // would say nothing about what is on record.
  say("checking tokens, keeping reads, with a resource that can only be read: it compiles");
  rewritten(customers((resource) => ({ ...resource, operations: ["list", "read"] })));
  formation(copy, "sync");
  execFileSync("cargo", ["clippy", "--all-targets", "--", "-D", "warnings"], {
    cwd: copy,
    stdio: "inherit",
    env: inCopy,
  });
  rmSync(copy, { recursive: true, force: true });
}

/** A build of the project that checks tokens, started, and everything of its GraphQL that is not so. */
const tokenedGraph = async (cwd, program) => {
  const provider = await startProvider();
  const service = await started(
    cwd,
    toldOf(provider.keysAt, { REQUEST_TIMEOUT_SECONDS: String(GRAPH_LIMIT) }),
    5,
    program,
  );

  if (service.kind !== "listening") {
    await provider.close();
    fail(`it ended with ${service.code}: ${service.complained.join(" ")}`);
  }

  const asking = {
    port: service.port,
    printed: service.printed,
    somebody: bearing(provider.token()),
  };
  const mounted = await graphWrongs({ ...asking, asks: true, reads: true });
  const wrongs = [...mounted, ...(await subgraphWrongs({ ...asking, cwd }))];

  await service.stop();
  await provider.close();

  return wrongs;
};

const inCopyOf = (copy, args, options = {}) =>
  spawnSync("cargo", args, { cwd: copy, encoding: "utf8", env: inCopy, ...options });

say(
  "checking tokens: GraphQL stores what the routes read, for who they let in, on the one record, and takes nothing for a page of another site. And it answers a gateway its schema and its records, for whoever may read them",
);
{
  // Built again: a copy above has the same program's name in the same folder.
  inTokened(["build"]);

  const wrongs = await tokenedGraph(tokenedProject, tokenedBinary);

  if (wrongs.length > 0) fail(wrongs.join("\n        "));
}

await TOKENED_FAULTS.reduce(async (earlier, fault, at) => {
  await earlier;
  say(`noticed: ${fault.what}`);

  const copy = graphPlanted(fault, at);
  const built = inCopyOf(copy, ["build"]);

  if (built.status !== 0) fail(`a copy with it in does not compile:\n${built.stderr}`);

  const wrongs = await tokenedGraph(copy, tokenedBinary);

  if (fault.said !== undefined && !wrongs.some((wrong) => wrong.includes(fault.said))) {
    fail(`nothing was found wrong with the program but: ${wrongs.join("; ") || "nothing"}`);
  }
  if (fault.noticed !== undefined) {
    const tested = inCopyOf(copy, ["test", "--test", "app", fault.noticed]);

    if (tested.status === 0 || !tested.stdout.includes(`test ${fault.noticed} ... FAILED`)) {
      fail(
        `the project's own test did not fail (${fault.noticed}):\n${tested.stdout}\n${tested.stderr}`,
      );
    }
  }
  console.log(
    [
      ...(fault.noticed === undefined ? [] : [`   by ${fault.noticed}`]),
      ...(fault.said === undefined
        ? []
        : [`   of the program: ${wrongs.find((wrong) => wrong.includes(fault.said))}`]),
    ].join("\n"),
  );
  rmSync(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}, Promise.resolve());

// ---- The same crate, with an app in front of it ------------------------------

/** A port nothing is listening at, as the system picked one a moment ago. */
const freePort = () =>
  new Promise((resolve) => {
    const probe = createHttpServer();

    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();

      probe.close(() => resolve(port));
    });
  });

/**
 * What serves the built app (`web/dist/web-server.js`), started as its image
 * starts it, in front of a service at `api`, and told what its container is
 * told. It says where it is with the port it was told and not the one it was
 * given, so it is told one.
 */
const frontStarted = (web, port, api, told = {}) =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ["dist/web-server.js"], {
      cwd: web,
      env: {
        ...env,
        NODE_ENV: "production",
        PORT: String(port),
        HOST: "127.0.0.1",
        API_URL: api,
        ...told,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const complained = [];

    createInterface({ input: child.stderr }).on("line", (line) => complained.push(line));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line.startsWith("The app is at ")) {
        resolve({
          kind: "listening",
          ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
          askInLines: (path, lines) => askedInLines(port, path, lines),
          stop: () =>
            new Promise((stopped) => {
              child.once("exit", () => stopped());
              child.kill();
            }),
        });
      }
    });
    child.once("error", (cause) =>
      resolve({ kind: "ended", code: null, complained: [`${cause}`] }),
    );
    child.once("exit", (code) => resolve({ kind: "ended", code, complained }));
  });

/** A resource whose name is two words, which is one name in the app and another in the crate. */
const purchaseOrder = `${JSON.stringify(
  {
    title: "PurchaseOrder",
    type: "object",
    required: ["supplier"],
    properties: {
      supplier: { type: "string", minLength: 1 },
      total: { type: "integer", minimum: 0 },
    },
  },
  null,
  2,
)}\n`;

// Who the two are run as deployed for, by how the project asks who is
// calling: what the service is started with, what the container that serves
// the app is told, what a request that should be let in carries, and what
// has to hold of the two together that neither's own checks can show. Each
// `held` is asked with both running, and answers with everything that was
// not so, in words.
//
// What a way of asking does at the service alone is held above, against the
// projects with no app. What is asked here is what an app in front adds:
// that what serves it hands on exactly what says who is calling, so that
// the service behind it takes a caller for whoever it would have, asked
// directly, and for nobody where it would have.
const DEPLOYED = {
  none: async () => ({
    service: { DATABASE_URL: undefined },
    front: {},
    somebody: json,
    held: async () => [],
    close: async () => undefined,
  }),
  oidc: async () => {
    // A stand-in for a provider: its keys, on this machine, where the
    // service fetches them unencrypted without being told it may.
    const provider = await startProvider();
    const somebody = bearing(provider.token());
    // What the app itself is handed when somebody signs in to it, signed by
    // the same provider with the same key. An app that sent this one on
    // would be let in by a service that only checked the signature.
    const theirId = bearing(provider.token({ typ: "ID" }));
    // The name the app goes by at the provider. Nothing here signs in at
    // one: it is what the page has to be told, and is read back off it.
    const client = "golden-web";

    return {
      service: toldOf(provider.keysAt),
      front: { OIDC_ISSUER: ISSUER, OIDC_CLIENT_ID: client },
      somebody,
      held: async (front, html, policy) => {
        const through = (headers) =>
          front.ask("/api/whoami", { headers }).then((response) => response.json());
        const known = await through(somebody);
        const byId = await through(theirId);
        const unknown = await through({});
        // The same good token, in two lines. What this catches is a front
        // that hands on one of the two: the service would be reading a
        // token that arrived once, and take it for somebody. It does not
        // tell a front that hands on both from one that joins them into
        // one line, since either is nobody to the service. The app's own
        // tests do, with two different tokens in both orders
        // (`web/test/sign-in.test.tsx`).
        const good = ["Authorization", somebody.authorization];
        const twice = await front.askInLines("/api/whoami", [...good, ...good]);
        const refused = await front.ask("/api/tasks", {
          method: "POST",
          headers: json,
          body: task,
        });
        const fetched = provider.asked.length;

        return [
          ...(known.kind === "identified" && known.subject === "golden"
            ? []
            : [
                `a token for calling the service was taken, through the app, for ${JSON.stringify(known)}`,
              ]),
          ...(byId.kind === "anonymous"
            ? []
            : [
                `the ID token signed beside it was taken, through the app, for ${JSON.stringify(byId)}`,
              ]),
          ...(unknown.kind === "anonymous"
            ? []
            : [`no token at all was taken, through the app, for ${JSON.stringify(unknown)}`]),
          ...(twice.kind === "anonymous"
            ? []
            : [`a token sent twice was taken, through the app, for ${JSON.stringify(twice)}`]),
          ...(refused.status === 401
            ? []
            : [`a create through the app by nobody answered ${refused.status}`]),
          // The keys were fetched, and from the address the service was
          // told: a service that let everybody in would have asked for none.
          ...(fetched > 0
            ? []
            : ["the service let a token in without fetching the provider's keys"]),
          // The page is told where somebody signs in, by the container's
          // settings and not by anything the app was built with, and its
          // policy lets it speak to that provider and no other.
          ...(html.includes(`<meta name="oidc-issuer" content="${ISSUER}"`)
            ? []
            : ["the page was not told the provider its container was told"]),
          ...(html.includes(`<meta name="oidc-client-id" content="${client}"`)
            ? []
            : ["the page was not told the name the app goes by at the provider"]),
          ...(policy.includes(new URL(ISSUER).origin)
            ? []
            : ["the page's policy does not let it speak to the provider"]),
        ];
      },
      close: provider.close,
    };
  },
  "client-certificate": async () => {
    const jane = "CN=DOE.JANE.Q.1234567890,OU=STAFF,OU=PKI,OU=Example,O=Example Agency,C=US";
    const written = ["X-Client-Subject", jane, "X-Client-Issuer", people];
    const told = certifiedBy();

    return {
      service: told,
      // What serves the app hands on a header only when it was told of it,
      // and is told of the proxy's by the settings the service is told them
      // by: one ConfigMap for both in a deployment, and the same two names
      // here. Told nothing it hands on neither, and everybody asked for
      // below would be nobody.
      front: {
        CLIENT_CERT_SUBJECT_HEADER: told.CLIENT_CERT_SUBJECT_HEADER,
        CLIENT_CERT_ISSUER_HEADER: told.CLIENT_CERT_ISSUER_HEADER,
      },
      somebody: { ...json, "x-client-subject": jane, "x-client-issuer": people },
      held: async (front) => {
        const through = (lines) => front.askInLines("/api/whoami", lines);
        // As a proxy sends them: one line of each.
        const once = await through(written);
        const none = await through([]);
        // And each of the two sent twice, the caller's own beside the
        // proxy's, in either order. What serves the app must hand on both
        // lines as two: joined into one, or with one dropped, the service
        // would be reading a header that arrived once.
        const twice = await [
          ["X-Client-Subject", "CN=SOMEBODY.ELSE,C=US", ...written],
          [...written, "x-client-subject", jane],
          ["X-Client-Issuer", people, ...written],
        ].reduce(
          async (earlier, lines) => [...(await earlier), await through(lines)],
          Promise.resolve([]),
        );
        const refused = await front.ask("/api/tasks", {
          method: "POST",
          headers: json,
          body: task,
        });

        return [
          ...(once.kind === "identified" && once.subject === jane && once.issuer === people
            ? []
            : [`one line of each header was taken, through the app, for ${JSON.stringify(once)}`]),
          ...(none.kind === "anonymous"
            ? []
            : [`no header at all was taken, through the app, for ${JSON.stringify(none)}`]),
          ...(twice.every((answer) => answer.kind === "anonymous")
            ? []
            : [
                `a header that arrived twice was believed, through the app: ${JSON.stringify(twice)}`,
              ]),
          ...(refused.status === 401
            ? []
            : [`a create through the app by nobody answered ${refused.status}`]),
        ];
      },
      close: async () => undefined,
    };
  },
};

// The rules the two resources added below are given where the project asks
// who is calling, by the schema each is of: a role asked of whoever reads
// the one, and of whoever changes the other. The two shapes are two things
// to an app. A role asked of a read keeps the resource's page from whoever
// lacks it. A role asked of a write keeps nobody from a page, and whether
// such a caller holds the role is then found out at the service alone.
const ROLE_RULES = {
  "schemas/customer.json": { read: ["auditor"], write: "signed-in" },
  "schemas/purchase-order.json": { read: "signed-in", write: ["maintainer", "lead"] },
};

// The cases of the app's tests that run only once a rule names a role, by
// how the name of each begins (`web/test/sign-in.test.tsx`,
// `web/test/certificate.test.tsx`): somebody who holds no role, whom the
// service has to say holds none, and who has to be told that a page which
// asks for one is not theirs. And, of a project that checks tokens, the case
// that waits for a sign-in to run out, which is skipped where there is no
// page to find that out on. Each has to have run and passed below, in the
// project with those rules.
const MUST_HAVE_RUN = {
  oidc: [
    "takes somebody who signed in with no role for somebody who holds none",
    "tells somebody who signed in with no role that a page which asks for one is not theirs to see",
    "says that the sign-in has run out when the service stops taking it",
  ],
  "client-certificate": [
    "takes somebody the service is told holds no role for somebody who holds none",
    "tells somebody the service is told holds no role that a page which asks for one is not theirs to see",
  ],
};

/** The template whose project is one program: the service serves the built app itself. */
const IN_ONE = "rust-fullstack-single";

/**
 * A project of one container, run as its image runs it: the program, told
 * where the built app is (`WEB_ROOT`), and nothing beside it. Asked beside
 * the same program told of no app, which is the API alone and what every
 * answer under `/api` has to be the answer of.
 *
 * What a path may and may not reach, and every header, is held by the
 * project's own tests (`tests/web.rs`), which `cargo test` ran above. This
 * holds what those cannot: that the program as it is built and started, with
 * the app `npm run build` left, is the site.
 *
 * `deployed` is how the project asks who is calling (`DEPLOYED`): what the
 * program is started with to know its callers, what it is told for the app,
 * and what a request that should be let in carries. Both are one process's
 * settings here, where a project of two containers gives each to its own.
 */
const servedWhole = async (project, web, program, deployed) => {
  const built = join(web, "dist", "web");
  // Somewhere the app may speak to beside its own origin, as a deploy says it.
  const elsewhere = "https://sso.example.com";
  // `undefined` for the app's two settings as for the database: whatever
  // this process inherited, the first program is told of no app.
  const alone = await started(
    project,
    { ...deployed.service, WEB_ROOT: undefined, WEB_CONNECT: undefined },
    5,
    program,
  );

  if (alone.kind !== "listening") {
    fail(`told of no app, the program ended with ${alone.code}: ${alone.complained.join(" ")}`);
  }

  const site = await started(
    project,
    { ...deployed.service, ...deployed.front, WEB_ROOT: built, WEB_CONNECT: elsewhere },
    5,
    program,
  );

  if (site.kind !== "listening") {
    await alone.stop();
    fail(`told where the built app is, it ended with ${site.code}: ${site.complained.join(" ")}`);
  }

  // The page, at an address only the app knows, as a browser asks for one.
  const page = await site.ask("/tasks", { headers: { accept: "text/html" } });
  const html = await page.text();
  const policy = page.headers.get("content-security-policy") ?? "";
  const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
  const nonce = /name="csp-nonce" content="([^"]+)"/.exec(html)?.[1];
  const again = await (await site.ask("/tasks", { headers: { accept: "text/html" } })).text();
  // The script the page names, as it is and as the build compressed it. A
  // caller here is handed the body opened either way, so the two have to be
  // one text: the file the build left.
  const onDisk = script === undefined ? "" : readFileSync(join(built, script), "utf8");
  const named = script ?? "/assets/none.js";
  const file = await site.ask(named, { headers: { "accept-encoding": "identity" } });
  const plain = await file.text();
  const zipped = await site.ask(named, { headers: { "accept-encoding": "gzip" } });
  const opened = await zipped.text();
  const copy = await site.ask(`${named}.gz`);
  // Asked for with HEAD, each is the answer a GET gets with nothing after
  // its headers: its length said, and the page still under its policy.
  const fileHead = await site.ask(named, {
    method: "HEAD",
    headers: { "accept-encoding": "identity" },
  });
  const pageHead = await site.ask("/tasks", { method: "HEAD", headers: { accept: "text/html" } });
  const headed = (await fileHead.text()) + (await pageHead.text());
  const missing = await site.ask("/assets/index-00000000.js");
  const written = await site.ask("/tasks", { method: "POST", headers: json, body: task });
  // The API, under its prefix, beside the same program with no app.
  const aloneHealth = await (await alone.ask("/health")).text();
  const health = await (await site.ask("/health")).text();
  const throughHealth = await (await site.ask("/api/health")).text();
  const described = await (await alone.ask("/openapi.json")).text();
  const throughDescribed = await (await site.ask("/api/openapi.json")).text();
  const atRoot = await site.ask("/openapi.json");
  // A record, written and read back by somebody the service lets in.
  const created = await site.ask("/api/tasks", {
    method: "POST",
    headers: deployed.somebody,
    body: task,
  });
  const record = await created.json();
  const listed = await (await site.ask("/api/tasks", { headers: deployed.somebody })).json();
  const held = await site.ask(`/api/tasks/${record.id}`, { headers: deployed.somebody });
  // The record's address with no prefix is the app's page for it.
  const itsPage = await site.ask(`/tasks/${record.id}`, { headers: { accept: "text/html" } });
  const nothing = await site.ask("/api/no-such-resource");
  // And the program told of no app is the service as it ever was: the API
  // at the root, nothing under the prefix, and none of the site's headers.
  const list = await alone.ask("/tasks", { headers: deployed.somebody });
  const prefixed = await alone.ask("/api/tasks", { headers: deployed.somebody });
  // And what this way of asking who is calling has to hold of the program
  // as the whole site: asked as what serves the app is asked where that is
  // a second program, since to a browser it is the same address.
  const faults = await deployed.held(site, html, policy);

  await site.stop();
  await alone.stop();

  // Told of a folder that holds no built app, it says so and does not start.
  const empty = await started(
    project,
    { ...deployed.service, WEB_ROOT: join(project, "migrations") },
    5,
    program,
  );

  if (empty.kind === "listening") {
    await empty.stop();
    fail("the program started told of a folder with no built app in it");
  }
  if (!empty.complained.some((line) => line.includes("WEB_ROOT"))) {
    fail(`told of a folder with no app, it ended without naming WEB_ROOT: ${empty.complained}`);
  }

  if (!site.printed.some((line) => line.includes("the web app from WEB_ROOT"))) {
    fail("the program did not say it serves the web app");
  }
  if (alone.printed.some((line) => line.includes("WEB_ROOT"))) {
    fail("told of no app, the program said it serves one");
  }
  if (page.status !== 200) fail(`the page at /tasks answered ${page.status}`);
  if (!html.includes('<div id="root"></div>')) fail("the page at /tasks is not the app's page");
  if (nonce === undefined) fail("the page was not told the number its styles must carry");
  if (!policy.includes(`'nonce-${nonce}'`)) {
    fail("the page's policy does not let in the number the page was told");
  }
  if (again.includes(`content="${nonce}"`)) fail("two answers with the page carry one number");
  if (policy.includes("unsafe-inline")) fail("the page's policy lets in inline scripts or styles");
  // Its own origin, the provider's where the app signs people in at one,
  // and what WEB_CONNECT names: those, in that order, and nowhere else.
  const reached = [
    "'self'",
    ...(deployed.front.OIDC_ISSUER === undefined
      ? []
      : [new URL(deployed.front.OIDC_ISSUER).origin]),
    elsewhere,
  ].join(" ");

  if (!policy.split("; ").includes(`connect-src ${reached}`)) {
    fail(`the page's policy does not let the app send requests to ${reached} alone: ${policy}`);
  }
  if (page.headers.get("cache-control") !== "no-store") fail("the page may be kept by a browser");
  if (script === undefined) fail("the page names no script under /assets/");
  if (file.status !== 200) fail(`the script the page loads (${script}) answered ${file.status}`);
  if (plain !== onDisk) fail("the script the page loads is not the file the build left");
  if (!(file.headers.get("cache-control") ?? "").includes("immutable")) {
    fail("a file the build named after its contents is not kept by a browser");
  }
  if (file.headers.get("content-encoding") !== null) {
    fail("a caller that reads no gzip was sent the compressed copy");
  }
  if (zipped.headers.get("content-encoding") !== "gzip") {
    fail("a caller that reads gzip was not sent the copy the build compressed");
  }
  if (opened !== onDisk) fail("the compressed copy of the script is not the script");
  if (copy.status !== 404) fail(`the compressed copy answered ${copy.status} under its own name`);
  if (fileHead.status !== 200 || pageHead.status !== 200 || headed !== "") {
    fail(`a HEAD answered ${fileHead.status} and ${pageHead.status}, with ${headed.length} bytes`);
  }
  if (fileHead.headers.get("content-length") !== String(Buffer.byteLength(onDisk))) {
    fail(`a HEAD of the script says it is ${fileHead.headers.get("content-length")} bytes long`);
  }
  if (!(pageHead.headers.get("content-security-policy") ?? "").includes("'nonce-")) {
    fail("a HEAD of the page is answered without the page's policy");
  }
  if (missing.status !== 404) fail(`a file that is not there answered ${missing.status}`);
  if (written.status !== 405) fail(`a POST outside /api answered ${written.status}`);
  if (health !== aloneHealth || throughHealth !== aloneHealth) {
    fail(`/health answered ${health} and /api/health ${throughHealth}, and alone ${aloneHealth}`);
  }
  if (throughDescribed !== described) {
    fail("/api/openapi.json is not the description the program serves with no app");
  }
  if (atRoot.status !== 404) fail(`/openapi.json answered ${atRoot.status} beside the app`);
  if (created.status !== 201) fail(`a create under /api answered ${created.status}`);
  if (created.headers.get("location") !== `/tasks/${record.id}`) {
    fail(`a create under /api named ${created.headers.get("location")} as the record's address`);
  }
  if (listed.total !== 1) fail(`a list under /api after one create holds ${listed.total}`);
  if (held.status !== 200) fail(`the record is not read back under /api: ${held.status}`);
  if (!(await itsPage.text()).includes('<div id="root"></div>')) {
    fail("a record's address with no prefix is not answered with the app's page");
  }
  if (nothing.status !== 404 || (await nothing.text()).includes("<div")) {
    fail("a path under /api that the API has nothing at was not the API's to refuse");
  }
  if (list.status !== 200 || !(list.headers.get("content-type") ?? "").includes("json")) {
    fail("told of no app, the program does not answer for its API at the root");
  }
  if (prefixed.status !== 404) fail(`told of no app, /api/tasks answered ${prefixed.status}`);
  if (list.headers.get("content-security-policy") !== null) {
    fail("told of no app, the program sends the headers of a site");
  }
  if (faults.length > 0) fail(faults.join("\n        "));
};

// The template, created each way it asks who is calling, and each held to
// the same: one project of two halves is three, by what both halves have to
// agree on. And the same two halves as one container, from the template of
// its own. `as` is how its lines here begin.
const FRONTED = [
  {
    template: "rust-fullstack",
    auth: "none",
    name: "golden-app-axum-fullstack",
    as: "with an app in front",
    browser: true,
    // One of its lists is followed, which its run in a browser looks at.
    follows: true,
    graph: true,
  },
  {
    template: "rust-fullstack",
    auth: "oidc",
    name: "golden-app-axum-fullstack-oidc",
    as: "with an app in front, checking tokens",
  },
  {
    template: "rust-fullstack",
    auth: "client-certificate",
    name: "golden-app-axum-fullstack-client-certificate",
    as: "with an app in front, going by a certificate",
  },
  {
    template: IN_ONE,
    auth: "none",
    name: "golden-app-axum-single",
    as: "serving its own app",
    graph: true,
  },
  {
    template: IN_ONE,
    auth: "oidc",
    name: "golden-app-axum-single-oidc",
    as: "serving its own app, checking tokens",
    browser: true,
  },
  {
    template: IN_ONE,
    auth: "client-certificate",
    name: "golden-app-axum-single-client-certificate",
    as: "serving its own app, going by a certificate",
    browser: true,
  },
];

const frontedChecked = async ({
  template,
  auth,
  name,
  as,
  browser = false,
  follows = false,
  graph = false,
}) => {
  const fronted = `examples/${name}`;
  const frontedProject = join(root, fronted);
  // The app's half: a package of its own beside the crate, and one of this
  // workspace's (pnpm-workspace.yaml), so that what it imports is installed
  // with everything else here and at the versions the lock file holds.
  const frontedWeb = join(frontedProject, "web");
  const webName = `${name}-web`;
  // The three with a browser's run (`scripts/golden-app-rust-browser.mjs` makes
  // it) cover, between them, both templates and each way of asking who is
  // calling. Two are of the template that has a program of its own to start
  // for it. They list formation, for that run, and here it is this workspace's.
  const choice = [
    ...(auth === "none" ? [] : ["--auth", auth]),
    ...(graph ? ["--graphql", "graph"] : []),
    ...(browser ? ["--tests", "playwright", "--cli", "workspace:*"] : []),
  ];

  if (process.env.GOLDEN_APP_AS_IT_IS === undefined) {
    say(
      `formation create ${fronted} --template ${template}${choice.map((word) => ` ${word}`).join("")}`,
    );

    // What create does not write stays, in each half: what cargo built and its
    // lock file, and what is installed for the app. What the app built goes,
    // with the copies a stopped run may have left (`.formation`, below).
    const cleared = (folder, kept) =>
      readdirSync(folder, { withFileTypes: true })
        .filter((entry) => !kept.includes(entry.name))
        .forEach((entry) => rmSync(join(folder, entry.name), { recursive: true, force: true }));

    cleared(frontedProject, [...KEPT, "web"]);
    if (existsSync(frontedWeb)) cleared(frontedWeb, ["node_modules"]);

    formation(
      root,
      "create",
      fronted,
      "--template",
      template,
      ...choice,
      "--name",
      name,
      "--force",
    );

    if (follows) {
      const config = join(frontedProject, "formation.config.json");
      const schema = join(frontedProject, "schemas", "notice.json");

      say(`${fronted}: a notice is added, and its list followed`);
      writeFileSync(schema, `${JSON.stringify(NOTICE, null, 2)}\n`);
      formation(frontedProject, "add", "schemas/notice.json");
      writeFileSync(
        config,
        `${JSON.stringify(withNoticesFollowed(JSON.parse(readFileSync(config, "utf8"))), null, 2)}\n`,
      );
      // Committed, so held to the repository's format check, and
      // `JSON.stringify` breaks a short list over lines where Prettier does not.
      execFileSync(process.execPath, [
        join(root, "node_modules", "prettier", "bin", "prettier.cjs"),
        "--write",
        schema,
        config,
      ]);
      formation(frontedProject, "sync");
    }
  }

  // Built where the first project was, as every project in this script is:
  // the crates each needs are the ones the project with no app compiled for
  // the same way of asking, and only its own is compiled here.
  const inFronted = (args, environment = {}) =>
    execFileSync("cargo", args, {
      cwd: frontedProject,
      stdio: "inherit",
      env: { ...inCopy, ...environment },
    });

  say(`${as}: cargo fmt --check, clippy, test, build`);
  inFronted(["fmt", "--check"]);
  inFronted(["clippy", "--all-targets", "--", "-D", "warnings"]);
  inFronted(["test"], databaseUrl === undefined ? {} : { TEST_DATABASE_URL: databaseUrl });
  inFronted(["build"]);

  const frontedBinary = join(
    inCopy.CARGO_TARGET_DIR,
    "debug",
    `${name}${process.platform === "win32" ? ".exe" : ""}`,
  );

  // The app's own scripts, run as its CI runs them. Its tests start the
  // program cargo built and ask it (`web/test/service.ts`), and look for it
  // where cargo is told to build: here that is the first project's `target`,
  // as for every other project in this script. Where the project asks who is
  // calling they start it told how to find out (`web/test/caller.ts`), and
  // sign somebody in at it.
  const inWeb = (script, environment = {}) =>
    execSync(`pnpm --filter ${webName} run ${script}`, {
      cwd: root,
      stdio: "inherit",
      env: { ...inCopy, ...environment },
    });

  say(`${as}: the app typechecks`);
  inWeb("typecheck");

  say(`${as}: the app's tests pass, against the program cargo built`);
  inWeb("test");

  // Asked of the first alone: the helper that says it is one file, the same
  // text in all three (packages/project holds it to that). And of the
  // project of one container, whose helper is that file with a line more.
  if (auth === "none") {
    say(`${as}: the app's tests say to build the service where there is none`);

    // Somewhere cargo has built nothing. The tests that need the service must
    // fail there, each with the sentence that says what to run, and must not
    // wait for a program that is not coming.
    const nowhere = mkdtempSync(join(tmpdir(), "formation-unbuilt-"));
    const unbuilt = spawnSync(`pnpm --filter ${webName} run test`, {
      cwd: root,
      shell: true,
      encoding: "utf8",
      env: { ...inCopy, CARGO_TARGET_DIR: nowhere },
    });
    const said = `${unbuilt.stdout}${unbuilt.stderr}`;

    rmSync(nowhere, { recursive: true, force: true });

    if (unbuilt.status === 0) fail("the app's tests passed with no service built to ask");
    if (!said.includes('run "cargo build" in ')) {
      fail(`the app's tests failed without saying to build the service:\n${said.slice(-2000)}`);
    }
    if (/Test timed out/.test(said)) {
      fail("a test of the app waited out its time for a service that was never built");
    }
  }

  // Where the service serves the app there is no second program to build:
  // the build is the app, and a compressed copy beside each of its files.
  say(`${as}: the app ${template === IN_ONE ? "builds" : "and what serves it build"}`);
  inWeb("build");

  // As it is deployed, which is one program where the template makes one, and
  // two everywhere else.
  const inOne = template === IN_ONE;

  say(
    inOne
      ? `${as}: told where the built app is, the program is the whole site, and what it answers under /api is what it answers alone`
      : `${as}: a record sent through what serves the app is one the service holds`,
  );
  if (inOne) {
    const deployed = await DEPLOYED[auth]();

    await servedWhole(frontedProject, frontedWeb, frontedBinary, deployed);
    await deployed.close();
  }
  if (!inOne) {
    const deployed = await DEPLOYED[auth]();
    const service = await started(frontedProject, deployed.service, 5, frontedBinary);

    if (service.kind !== "listening") {
      await deployed.close();
      fail(`the service ended with ${service.code}: ${service.complained.join(" ")}`);
    }

    const servicePort = service.printed
      .map((line) => /^Listening on http:\/\/localhost:(\d+)/.exec(line)?.[1])
      .find((port) => port !== undefined);
    const front = await frontStarted(
      frontedWeb,
      await freePort(),
      `http://127.0.0.1:${servicePort}`,
      deployed.front,
    );

    if (front.kind !== "listening") {
      await service.stop();
      await deployed.close();
      fail(`what serves the app ended with ${front.code}: ${front.complained.join(" ")}`);
    }

    // The page, at an address only the app knows, as a browser asks for one.
    const page = await front.ask("/tasks", { headers: { accept: "text/html" } });
    const html = await page.text();
    const policy = page.headers.get("content-security-policy") ?? "";
    const script = /<script[^>]+src="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
    const nonce = /name="csp-nonce" content="([^"]+)"/.exec(html)?.[1];
    const file = script === undefined ? undefined : await front.ask(script);
    // Each half's own account of itself, which are worded differently: the
    // service's, reached under /api with the prefix off, and the front's own.
    const serviceHealth = await (await service.ask("/health")).text();
    const throughHealth = await (await front.ask("/api/health")).text();
    const frontHealth = await (await front.ask("/health")).text();
    // A record, written and read back through the app's address by somebody
    // the service lets in, and then asked of the service directly.
    const created = await front.ask("/api/tasks", {
      method: "POST",
      headers: deployed.somebody,
      body: task,
    });
    const record = await created.json();
    const listed = await (await front.ask("/api/tasks", { headers: deployed.somebody })).json();
    const held = await service.ask(`/tasks/${record.id}`, { headers: deployed.somebody });
    // And what this way of asking who is calling has to hold of the two.
    const faults = await deployed.held(front, html, policy);

    // And with the service gone, the app still loads, and is told so.
    await service.stop();

    const without = await front.ask("/api/tasks", { headers: deployed.somebody });
    const still = await front.ask("/", { headers: { accept: "text/html" } });

    await front.stop();
    await deployed.close();

    if (page.status !== 200) fail(`the page at /tasks answered ${page.status}`);
    if (!html.includes('<div id="root"></div>')) fail("the page at /tasks is not the app's page");
    if (nonce === undefined) fail("the page was not told the number its styles must carry");
    if (!policy.includes(`'nonce-${nonce}'`)) {
      fail("the page's policy does not let in the number the page was told");
    }
    if (file?.status !== 200)
      fail(`the script the page loads (${script}) answered ${file?.status}`);
    if (throughHealth !== serviceHealth) {
      fail(`/api/health answered ${throughHealth}, and the service itself ${serviceHealth}`);
    }
    if (frontHealth === serviceHealth) fail("the front's own /health is the service's answer");
    if (created.status !== 201) fail(`a create through /api answered ${created.status}`);
    if (listed.total !== 1) fail(`a list through /api after one create holds ${listed.total}`);
    if (held.status !== 200) fail(`the service does not hold the record: ${held.status}`);
    if (faults.length > 0) fail(faults.join("\n        "));
    if (without.status !== 502) fail(`with the service gone /api answered ${without.status}`);
    if (still.status !== 200) fail(`with the service gone the page answered ${still.status}`);
  }

  // At the address a browser has for it, which is under /api in both: through
  // what serves the app where that is a program of its own, which refuses a
  // page elsewhere itself, and hands the rest on.
  if (graph) {
    say(`${as}: GraphQL is answered under /api, over what the routes there read`);

    const deployed = await DEPLOYED[auth]();
    const service = await started(
      frontedProject,
      {
        ...deployed.service,
        REQUEST_TIMEOUT_SECONDS: String(GRAPH_LIMIT),
        ...(inOne ? { ...deployed.front, WEB_ROOT: join(frontedWeb, "dist", "web") } : {}),
      },
      5,
      frontedBinary,
    );

    if (service.kind !== "listening") {
      fail(`the service ended with ${service.code}: ${service.complained.join(" ")}`);
    }

    const port = inOne ? service.port : await freePort();
    const front = inOne
      ? undefined
      : await frontStarted(frontedWeb, port, `http://127.0.0.1:${service.port}`, deployed.front);

    if (front !== undefined && front.kind !== "listening") {
      await service.stop();
      fail(`what serves the app ended with ${front.code}: ${front.complained.join(" ")}`);
    }

    const wrongs = await graphWrongs({
      port,
      under: "/api",
      printed: service.printed,
      somebody: deployed.somebody,
      asks: auth !== "none",
      reads: false,
      timed: inOne,
    });

    await front?.stop();
    await service.stop();
    await deployed.close();

    if (wrongs.length > 0) fail(wrongs.join("\n        "));
  }

  say(`${as}: a sync of the project as created changes nothing, in either half`);
  {
    const synced = JSON.parse(
      execFileSync(process.execPath, [cli, "sync", "--json"], {
        cwd: frontedProject,
        encoding: "utf8",
        env,
      }),
    );
    const changed = synced.files.filter((file) => file.status !== "unchanged");
    const halves = [/^src\//, /^web\/src\/resources\//, /^web\/src\/web\/pages\.tsx$/];

    if (!synced.ok || changed.length > 0) {
      fail(`a sync rewrote ${changed.map((file) => `${file.path} (${file.status})`).join(", ")}`);
    }
    // Both halves, and the module of pages: a sync that left the app out
    // would also have changed nothing.
    if (!halves.every((half) => synced.files.some((file) => half.test(file.path)))) {
      fail("a sync did not go over both the crate's half and the app's");
    }
  }

  say(
    `${as}, and two resources added, one of two words${auth === "none" ? "" : ", with rules that name a role, for a read of the one and a write of the other"}: both halves compile and pass their tests${auth === "none" ? ", and the app's tests fail when a resource's example is looked for under its page's name" : ", and the app's cases about somebody who holds no role ran"}`,
  );
  {
    // The copy goes inside the app's own folder, so that everything the copy's
    // app imports resolves to what is installed for the app, with nothing
    // linked and nothing installed twice. And inside `.formation/`, which git
    // ignores and neither the app's compiler nor its test run looks in.
    const scratch = join(frontedWeb, ".formation");
    const copy = join(scratch, "added");
    const copyWeb = join(copy, "web");
    const tool = (...path) => join(frontedWeb, "node_modules", ...path);
    const inCopyWeb = (...args) =>
      execFileSync(process.execPath, args, { cwd: copyWeb, stdio: "inherit", env: inCopy });

    // Entry by entry, since the copy is inside what is copied: each half
    // without what was built or installed in it, and the app's without this
    // folder.
    const copiedInto = (from, to, left) =>
      readdirSync(from)
        .filter((entry) => !left.includes(entry))
        .forEach((entry) => cpSync(join(from, entry), join(to, entry), { recursive: true }));

    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(copyWeb, { recursive: true });
    copiedInto(frontedProject, copy, ["target", "web"]);
    copiedInto(frontedWeb, copyWeb, ["node_modules", "dist", ".formation"]);

    try {
      writeFileSync(join(copy, "schemas", "customer.json"), customer);
      formation(copy, "add", "schemas/customer.json");
      // And one whose name is two words. Its page and its routes are at
      // `/purchase-orders`, and its folder in the crate is a Rust module, which
      // cannot be called that: `purchase_orders`. The app's tests find each
      // resource's example on the crate's side, and once looked for it under
      // the page's name: a folder that was not there was taken for a resource
      // with no example, and nothing of that resource was tried, in a run
      // that passed.
      writeFileSync(join(copy, "schemas", "purchase-order.json"), purchaseOrder);
      formation(copy, "add", "schemas/purchase-order.json");

      // By its name and not its number, which is one more where the notice is.
      if (
        !readdirSync(join(copy, "migrations")).some((file) =>
          file.endsWith("_create_customers.sql"),
        )
      ) {
        fail("adding a resource wrote no migration for its table");
      }
      if (
        !existsSync(join(copy, "src", "resources", "purchase_orders", "example.rs")) ||
        !existsSync(join(copyWeb, "src", "resources", "purchase-orders"))
      ) {
        fail(
          "a resource of two words was not written as this expects: `purchase_orders` in the crate, with an example, and `purchase-orders` in the app",
        );
      }
      if (
        !readFileSync(join(copyWeb, "src", "web", "pages.tsx"), "utf8").includes(
          '"/purchase-orders"',
        )
      ) {
        fail("a resource of two words has no page at /purchase-orders in the app");
      }
      if (!existsSync(join(copy, "src", "resources", "customers", "routes.rs"))) {
        fail("adding a resource wrote nothing of it in the crate");
      }
      if (!existsSync(join(copyWeb, "src", "resources", "customers", "CustomerListPage.tsx"))) {
        fail("adding a resource wrote nothing of it in the app");
      }
      if (!readFileSync(join(copyWeb, "src", "web", "pages.tsx"), "utf8").includes("/customers")) {
        fail("adding a resource gave it no page in the app");
      }

      // Where the project asks who is calling, the two are then given rules
      // that name a role, one of each shape. A project as created names no
      // role, and a resource is added with the rule a resource starts with,
      // so without this nothing here would hand the program a caller who
      // holds roles (a token that carries them, or `CLIENT_CERT_ROLES`), and
      // the cases of the app's tests about somebody who holds none, which
      // are skipped until a rule names one, would have run nowhere. The
      // tasks keep the rule they started with, so all three are in one
      // project, compiled and tested once.
      if (auth !== "none") {
        const config = join(copy, "formation.config.json");
        const stated = JSON.parse(readFileSync(config, "utf8"));

        writeFileSync(
          config,
          `${JSON.stringify(
            {
              ...stated,
              resources: stated.resources.map((resource) =>
                ROLE_RULES[resource.schema] === undefined
                  ? resource
                  : { ...resource, access: ROLE_RULES[resource.schema] },
              ),
            },
            null,
            2,
          )}\n`,
        );
        formation(copy, "sync");
      }

      const inAdded = (args) =>
        execFileSync("cargo", args, { cwd: copy, stdio: "inherit", env: inCopy });
      // What the app's tests came to, a case at a time, as the test runner
      // writes it down when asked to: beside what it prints, which is for
      // whoever reads this run.
      const report = join(scratch, "app-tests.json");

      inAdded(["clippy", "--all-targets", "--", "-D", "warnings"]);
      inAdded(["test"]);
      // Built again, with the new resources in it: the app's tests go through
      // every page there is, and ask this program for the customers' too.
      // Where the project asks who is calling, the tests are somebody who
      // holds every role the rules above name, signed in or certified as
      // that, and the program is what lets them in.
      inAdded(["build"]);
      inCopyWeb(tool("typescript", "bin", "tsc"), "--noEmit");
      inCopyWeb(
        tool("vitest", "vitest.mjs"),
        "run",
        "--reporter=default",
        "--reporter=json",
        `--outputFile.json=${report}`,
      );

      // That run passed. Whether the cases that were waiting for a rule to
      // name a role were among what ran is another question: one that is
      // skipped fails nothing. So each is looked for by how its name begins,
      // in what the runner wrote down, and has to be there as passed. One
      // that was skipped, or is no longer called that, fails here.
      if (auth !== "none") {
        const cases = JSON.parse(readFileSync(report, "utf8")).testResults.flatMap(
          (file) => file.assertionResults,
        );
        const missed = MUST_HAVE_RUN[auth].flatMap((begins) => {
          const found = cases.filter((one) => one.title.startsWith(begins));

          return found.length === 1 && found[0].status === "passed"
            ? []
            : [
                `"${begins}…" ${found.length === 0 ? "is not a case of the app's tests any more" : found.map((one) => `was ${one.status}`).join(", and ")}`,
              ];
        });

        if (missed.length > 0) {
          fail(
            `with rules that name a role, the cases of the app's tests that are about one did not all run and pass:\n        ${missed.join("\n        ")}`,
          );
        }
      }

      // The same tests with the helper's lookup put back as it was: the folder
      // named as the page is. They must fail, and name the page that was
      // handed no example. If they pass, the two-word resource above is not
      // being tried, whatever the run before this one said. Tried in the
      // projects nobody signs in to: the lookup is the one helper's, whoever
      // is calling.
      if (auth === "none") {
        const helper = join(copyWeb, "test", "service.ts");
        const sound = readFileSync(helper, "utf8");
        const found = "  const folder = LISTED.examples[resource];\n";

        if (!sound.includes(found)) {
          fail("web/test/service.ts no longer finds a resource's folder where this plants a fault");
        }

        writeFileSync(
          helper,
          sound.replace(
            found,
            '  const folder = existsSync(join(RESOURCES, resource, "example.rs")) ? resource : undefined;\n',
          ),
        );

        const misled = spawnSync(process.execPath, [tool("vitest", "vitest.mjs"), "run"], {
          cwd: copyWeb,
          env: inCopy,
          encoding: "utf8",
        });
        const told = `${misled.stdout}${misled.stderr}`;

        if (misled.status === 0) {
          fail(
            "the app's tests passed with each example looked for in a folder named as its page is, which finds none for a resource of two words: that resource is not being tried",
          );
        }
        if (!told.includes("The page at /purchase-orders was handed no example")) {
          fail(
            `the app's tests failed with the old lookup, and not by saying which page was handed no example:\n${told.slice(-2000)}`,
          );
        }
      }
    } finally {
      // Windows lets go of a stopped process's files a moment after it exits.
      rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }
};

// One after another: each builds into the same folder, and starts programs
// on ports of this machine.
await FRONTED.reduce(async (earlier, app) => {
  await earlier;
  await frontedChecked(app);
}, Promise.resolve());

console.log(
  `\nThe Rust golden apps: created, checked and run${databaseUrl === undefined ? " (in memory only)" : ", in memory and on Postgres"}.`,
);
