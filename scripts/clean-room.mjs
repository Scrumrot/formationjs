// What a user gets, checked the way a user gets it.
//
// Every other check here runs inside the pnpm workspace: the golden apps
// resolve their dependencies from it, `@formationjs/cli` is linked rather than
// installed, and the smoke check hands the server a data directory. None of
// them can see what only a stranger's machine shows: a file the tarball
// forgot, a dependency only the workspace supplied, a default nobody ran.
//
// This one packs what would be published, goes somewhere Node cannot find
// this repository from, gets the tool the way `npm create formation` would,
// installs with npm from the public registry, and then walks the journey that
// README.md, the created project's own README and the skill in skills/formation
// promise, with the settings a user has on the first day: no DATA_DIR, no
// DATABASE_URL, the documented scripts.
//
//   node scripts/clean-room.mjs                        every variant below
//   node scripts/clean-room.mjs --variant express      one of them
//   node scripts/clean-room.mjs --template fullstack   the ones made from one template
//   node scripts/clean-room.mjs --template fullstack --auth client-certificate
//                                                      the whole app, going by a certificate
//   node scripts/clean-room.mjs --template fullstack --auth oidc
//                                                      the whole app, checking tokens,
//                                                      its pages reading through a cache
//   node scripts/clean-room.mjs --template service --auth client-certificate
//   node scripts/clean-room.mjs --template service --auth oidc
//                                                      the service alone, each way
//   node scripts/clean-room.mjs --keep                 leave the temp folder behind to look at
//
// It needs the network, for the third-party packages a created project
// depends on, which is why it is not part of `pnpm golden`.
//
// With `--auth` the project asks who is calling, and the journey is the one
// `clean-room-rust.mjs` walks for the Rust whole app created that way, step
// for step where the step is the same in both languages. What a project
// created each way is told, says and answers is the same in both, and is
// held by the same code (`sign-ins.mjs`, which says what each is). What that
// changes here:
//
// - Told nothing, the server does not start, under `npm start` or as the
//   image, and says which setting it lacks.
// - Every start after that is told who to believe, in the words of the
//   project's README for trying it by hand (for a certificate) or of a
//   provider's three settings (for tokens), and every request that reads or
//   writes a record is somebody's. Under `npm start` and `npm run dev` the
//   stand-in's keys are served on this machine, which is where a created
//   project takes them from over `http://` with nothing more said, and with
//   `OIDC_ISSUER` said `npm run dev` starts no provider of its own.
// - At each place it runs (`npm start`, the image, compose, the cluster) it
//   is asked who it takes a caller for: somebody for a request that carries
//   what the proxy writes or a token the provider's key signed, and nobody
//   for one that carries less, or a token that will not do. In compose this
//   is asked through what serves the app as well, which is where a request
//   from outside arrives in this project.
// - For tokens: the stand-in for a provider in a container beside the
//   project's, which the image is told of and has to refuse until it is told
//   the keys come unencrypted; the page what serves the app sends, held to
//   naming the provider under a policy that lets the app reach it; and in
//   compose once more, behind an authority of the provider's own, told the
//   authority as the project's files say to.
// - On the cluster: what the project's files leave to whoever deploys it,
//   filled in as they say to (for tokens, after the apply that has to fail
//   while nothing says where the provider is); the app's pods asked for a
//   list as somebody, and their page held to naming the provider the servers
//   were told; every request of the deploys that follow somebody's; and the
//   app asked again after each.
// - On AWS: for a certificate the overlay with a way in, and for tokens the
//   project's own file for AWS filled in, as `clean-room-rust.mjs` says.
//
// The service alone (`--template service`) is walked the same way, step for
// step, less what is the app's: there is no page, so nothing is asked of what
// a page is told, and nothing serves an app to be asked through, in compose
// or on the cluster. A request from outside arrives at the service itself,
// and that is where it is asked who is calling. Nor does such a project have
// a provider of its own for `npm run dev` to start: that is told one in the
// shell, as every other start is.
//
// Two of the Rust journey's steps have no TypeScript counterpart, and are not
// here. There is no second image for the app (`web/Dockerfile`): this
// project is one image started two ways, and what serves the app is asked
// where it runs in compose and on the cluster. And `cargo run` is
// `npm start` here, after the build, with the steps the journey already
// walks under it (a restart, `npm run dev`, two migrations) each told who to
// believe and asked as somebody.
//
// It contains no workaround for anything the product gets wrong. A step that
// fails is the finding: fix the product, or the document that promised it.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { builtinModules } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
// `resolve` under another name: a promise's `resolve` is in scope wherever one is made.
import {
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve as resolvePath,
  sep,
} from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { awsOverlay, hasFront, terraformChecks } from "./aws-stand-in.mjs";
import { failureNoted, stepBegun, stepEnded } from "./job-summary.mjs";
import { overlayFaults } from "./overlay-rules.mjs";
import { keysOnThisMachine } from "./provider-stand-in.mjs";
import { overARegistryLater } from "./registry-faults.mjs";
import {
  FRONT_PORT,
  NODE_PORT,
  emptiedOneAtATime,
  firstVersionAgain,
  frontAnswers,
  frontAsked,
  secondVersion,
  shutIn,
} from "./rollout.mjs";
import {
  PROVIDER,
  SIGN_INS as WAYS,
  asks,
  authorityInCompose,
  besideCluster,
  callerFault,
  elsewhereFault,
  identityFilledIn,
  identityMistold,
  keysBesideOf,
  pageFault,
  pageShared,
  providerAt,
  readmeFault,
  serveKeysBeside,
  toldOnAws,
  untoldOf,
} from "./sign-ins.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const packagesDir = join(root, "packages");
const WINDOWS = process.platform === "win32";
const SECOND = 1000;
const MINUTE = 60 * SECOND;

const USAGE =
  "usage: node scripts/clean-room.mjs [--variant <name>] [--template <name>] [--auth <choice>] [--keep]";

/** The directory a user would type after `npm create formation`. */
const PROJECT = "my-api";

// One per choice the service template offers, for the reason
// scripts/golden-app.mjs has one golden app per choice: a layer no project is
// made from is a layer nothing checks. `typed` is what follows
// `npm create formation`; the first is what a user gets by asking for nothing
// more than a directory, so that is all it is given.
const variants = [
  { name: "hono", template: "service", api: "hono", typed: PROJECT },
  { name: "express", template: "service", api: "express", typed: `${PROJECT} --api express` },
  { name: "fastify", template: "service", api: "fastify", typed: `${PROJECT} --api fastify` },
  // The service with a web app in front of it. It is laid over the service
  // template, so everything the journey holds a service to, it is held to as
  // well, and then to what is its own: an image that also serves the app,
  // and a second thing on the cluster that is the only way to the first.
  // CI walks it in a job of its own (`--template fullstack`), beside the
  // service's three and not after them: each variant is minutes of image
  // builds and a cluster.
  {
    name: "fullstack",
    template: "fullstack",
    api: "hono",
    typed: `${PROJECT} --template fullstack`,
  },
];

// The ways of asking who is calling that this walks, each with the variants
// it is walked for and the files a project created that way holds beside the
// rest: `promised` in every project created that way, and `promisedIn` in
// the ones made from one template and not the other, by the template's name.
// What each is to somebody starting a project is `sign-ins.mjs`'s, which
// says what every field of it is. A way that is not here is refused by name,
// and so is a variant a way is not walked for: each pair is a job of its own
// on CI, and a flag that was taken and walked a path nobody had ever seen
// pass would say more than is known.
//
// Of the service's three variants, one: Hono, which is what somebody gets
// who asks for `--auth` and nothing else. Who a caller is is worked out in
// `src/auth.ts` and enforced in the generated handlers, and both are the same
// file under each of the three. What a sign-in journey walks beyond that is
// the program's settings and its deployment (the image, compose, a cluster,
// AWS), which are the same for all three as well. Express and Fastify
// differ in how a request reaches the handlers, and that is held by their
// own tests and by their journeys created open. All three each way would be
// six jobs on every pull request that touches the service where two do, for
// steps that would differ in no file they read.
const SIGN_INS = {
  none: { ...WAYS.none, variants: variants.map((variant) => variant.name), promised: [] },
  "client-certificate": {
    ...WAYS["client-certificate"],
    variants: ["hono", "fullstack"],
    promised: ["src/auth.ts", "test/auth.test.ts"],
    promisedIn: { fullstack: ["test/certificate.test.tsx"] },
  },
  oidc: {
    ...WAYS.oidc,
    variants: ["hono", "fullstack"],
    promised: ["src/auth.ts", "test/auth.test.ts"],
    // A provider of its own for `npm run dev`, and the page that signs
    // somebody in there. A service alone has no page, and its README has
    // `npm run dev` told a provider by the shell as every other start is.
    promisedIn: {
      fullstack: ["dev/identity.ts", "dev/serve-identity.ts", "test/sign-in.test.tsx"],
    },
  },
};

// What the pages of one journey's project read through: the whole app that
// checks tokens is created with `--data tanstack-query`, and every other as
// it was. One journey and not a job of its own: a project created with the
// cache differs in the pages and in one package, and every step a journey
// walks (the install, the tests, the build, the image, the cluster) is then
// walked with it. The one that signs somebody in is the one whose cache has
// somebody to be kept from the next, which is what the created tests hold.
// Named by the variant's name and the way of asking, as a walked variant is.
const CACHED = { "fullstack-oidc": "tanstack-query" };

const CREATE = "create-formation";
const CLI = "@formationjs/cli";
/** The port the created server listens on when it is told nothing, and the README's address. */
const DEFAULT_PORT = 3000;

// ---- Small things ---------------------------------------------------------------

const inside = (parent, path) => {
  const way = relative(parent, path);

  return way === "" || (way.split(sep)[0] !== ".." && !isAbsolute(way));
};

/** Every directory above one, nearest first. */
const ancestors = (directory) => {
  const parent = dirname(directory);

  return parent === directory ? [] : [parent, ...ancestors(parent)];
};

/** The value a text holds when it is exactly one JSON document, `undefined` when it is anything else. */
const parsed = (text) => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * The expectation that a command's stdout is exactly one JSON document. A
 * caller of `--json` parses all of stdout, so one stray line anywhere breaks
 * it, and in a document of a hundred lines the stray one is hard to find: the
 * failure quotes where stdout begins and where it ends.
 */
const oneDocument = (stdout) => {
  const lines = stdout.trim().split("\n");
  const quoted = (line) => JSON.stringify(line.trim().slice(0, 120));

  return [
    parsed(stdout) !== undefined,
    stdout.trim() === ""
      ? "nothing was written to stdout, where one JSON document was promised"
      : `stdout is not exactly one JSON document. It begins ${quoted(lines[0])} and ends ${quoted(lines.at(-1))}`,
  ];
};

/** A file's text, or nothing at all for a file that is not there: a check then fails on the content. */
const textOf = (path) => readFile(path, "utf8").catch(() => "");

const jsonOf = async (path) => parsed(await textOf(path));

const writeJson = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");

/** The migrations a project has, in the order they run. */
const migrationsOf = async (project) =>
  (await readdir(join(project, "migrations")).catch(() => []))
    .filter((name) => name.endsWith(".sql"))
    .sort();

// Color codes would sit in the middle of the phrases the checks look for, and
// picocolors writes them whenever it runs on Windows or under CI, pipe or not.
const plain = (text) => text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, "");

const seconds = (since) => `${((Date.now() - since) / SECOND).toFixed(1)}s`;

// ---- The environment a user has ---------------------------------------------------

// Started through `pnpm clean-room`, this process inherits what pnpm gives a
// script: the workspace's node_modules/.bin on PATH (so a tool the created
// project forgot to depend on would still be found), and npm_* variables that
// npm itself reads as configuration. A user has none of that. They also have
// no PORT, DATA_DIR or DATABASE_URL on their first day, and a NODE_ENV left in
// a developer's shell would have npm skip the project's devDependencies. Nor
// a DATABASE_PASSWORD_FILE: with no DATABASE_URL beside it the server does
// not start, so one left in a shell would fail the first step that runs it.
const NOT_A_USERS =
  /^(npm_|pnpm_config_|pnpm_package_|pnpm_script_|init_cwd$|node_path$|node_env$|port$|data_dir$|database_url$|database_password_file$)/i;

const userPath = (value) =>
  value
    .split(delimiter)
    // A relative entry is pnpm's `./node_modules/.bin`.
    .filter((entry) => entry !== "" && isAbsolute(entry) && !inside(root, entry))
    .join(delimiter);

const userEnv = Object.fromEntries(
  Object.entries(process.env)
    .filter(([key]) => !NOT_A_USERS.test(key))
    // `Path` on Windows.
    .map(([key, value]) => [key, key.toUpperCase() === "PATH" ? userPath(value ?? "") : value]),
);

// ---- Processes --------------------------------------------------------------------

// Aborted when this run is over, however it ends, and by Ctrl+C. Every process
// started here listens for it and takes its whole tree down, so nothing this
// script started can outlive it: not a server, not a watcher's child.
const closing = new AbortController();

["SIGINT", "SIGTERM", "SIGHUP"].forEach((signal) => process.once(signal, () => closing.abort()));

/** Signals a command's whole process group. False when there was nobody left to signal. */
const signalGroup = (child, signal) => {
  try {
    // Negative: the group the child leads (it is started detached), not the
    // child alone. `npm start` is a shell, then npm, then a shell, then node.
    process.kill(-child.pid, signal);
    return true;
  } catch {
    return false;
  }
};

/** Ends a command and everything it started, now. */
const killTree = (child) => {
  if (!WINDOWS) {
    signalGroup(child, "SIGKILL");
    return;
  }

  // Windows has no process groups to signal. taskkill /T walks the tree from
  // the shell down, which is the only way the node behind `npm run dev` goes.
  // Not after the shell has exited: its id may be somebody else's by then.
  if (child.pid !== undefined && child.exitCode === null) {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
      windowsHide: true,
    });
  }
};

/**
 * Starts a command the way a user types it: through a shell, in a directory,
 * with a user's environment. npm and npx are .cmd files on Windows, which only
 * a shell can run.
 */
const start = (command, cwd, env = {}) => {
  const child = spawn(command, {
    cwd,
    env: { ...userEnv, ...env },
    shell: true,
    stdio: ["ignore", "pipe", "pipe"],
    // A process group of its own, so the whole tree can be signalled at once.
    // On Windows this would open a console window and gain nothing.
    detached: !WINDOWS,
    windowsHide: true,
  });
  // What it printed, in the order it arrived. The one thing here that is
  // appended to: output arrives in pieces, while the command is still running,
  // and a failure report needs whatever had arrived by then.
  const record = [];
  const end = () => killTree(child);

  ["stdout", "stderr"].forEach((stream) => {
    child[stream].setEncoding("utf8");
    child[stream].on("data", (text) => record.push({ stream, text }));
  });

  const ended = new Promise((resolve) => {
    child.once("error", (cause) => resolve({ code: null, fault: String(cause) }));
    child.once("close", (code) => resolve({ code, fault: undefined }));
    // `close` waits for the pipes, and a process that outlived the command
    // could hold them open for ever. Once the command itself has exited, give
    // the rest of its output a moment and then stop waiting for it.
    child.once("exit", (code) => {
      void sleep(5 * SECOND, undefined, { ref: false }).then(() =>
        resolve({ code, fault: undefined }),
      );
    });
  });

  closing.signal.addEventListener("abort", end, { once: true });
  void ended.then(() => closing.signal.removeEventListener("abort", end));
  // Started after the run was called off: it would never hear the abort.
  if (closing.signal.aborted) end();

  const text = (stream) =>
    plain(
      record
        .filter((piece) => stream === undefined || piece.stream === stream)
        .map((piece) => piece.text)
        .join(""),
    );

  return { child, command, cwd, ended, text };
};

/** How a command ended, in words. A command a signal ended has no exit code to give. */
const ending = ({ code, fault }) =>
  fault ?? (code === null ? "it was killed" : `it exited with code ${code}`);

/** Runs a command to its end and resolves what happened. It never rejects: a failure is a value. */
const runOnce = async (command, cwd, { timeout = 5 * MINUTE, env = {} } = {}) => {
  const running = start(command, cwd, env);
  const first = await Promise.race([
    running.ended,
    sleep(timeout, undefined, { ref: false }).then(() => "timeout"),
  ]);

  if (first === "timeout") killTree(running.child);

  const end = await running.ended;

  return {
    command,
    cwd,
    // Not the code of a command that had to be stopped: Windows gives a
    // killed process a code of 1, which reads as a failure of its own.
    code: first === "timeout" ? null : end.code,
    how:
      first === "timeout"
        ? `it was still running after ${timeout / SECOND} seconds and was stopped`
        : ending(end),
    stdout: running.text("stdout"),
    output: running.text(),
  };
};

/**
 * A command, run to its end. A docker command a registry failed is run again
 * (`scripts/registry-faults.mjs`): twice in a day one pull of a run failed at
 * Docker Hub while forty other jobs pulled the same images.
 */
const run = (command, cwd, options) =>
  overARegistryLater(command, () => runOnce(command, cwd, options), {
    pause: (wait) => sleep(wait),
  });

/** Resolves once nothing is left of a command's process group, or false when the deadline passed. */
const emptied = async (child, deadline) => {
  if (!signalGroup(child, 0)) return true;
  if (Date.now() > deadline) return false;
  await sleep(100);
  return emptied(child, deadline);
};

/** Stops a server and everything under it, and waits until it is gone. */
const stop = async (running) => {
  // What Ctrl+C in a terminal does: SIGINT to the whole foreground group. The
  // created server closes its database on it, so the restart that follows
  // meets what a user's restart meets. Windows cannot signal a console
  // process from outside, so there the tree is ended outright, which is what
  // closing the terminal window does.
  if (!WINDOWS && signalGroup(running.child, "SIGINT")) {
    await emptied(running.child, Date.now() + 10 * SECOND);
  }

  killTree(running.child);
  await Promise.race([running.ended, sleep(15 * SECOND, undefined, { ref: false })]);
};

// ---- HTTP -------------------------------------------------------------------------

/** Asks a server something. It never rejects: a refused connection is a reply with status 0. */
const ask = async (url, init = {}) => {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(30 * SECOND) });
    const text = await response.text();

    return { status: response.status, text, body: parsed(text) };
  } catch (cause) {
    return { status: 0, text: String(cause?.cause ?? cause), body: undefined };
  }
};

const sending = (method) => (body) => ({
  method,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const post = sending("POST");
const put = sending("PUT");

/**
 * A request as somebody: what `init` was, with the headers that make it
 * somebody's under what the project was told (`SIGN_INS`). Nothing is added
 * for a project that asks nobody.
 */
const as = (somebody, init = {}) => ({ ...init, headers: { ...init.headers, ...somebody } });

/** For a failed check: what was asked and what came back, short enough to read. */
const answered = (what, reply) => `${what} answered ${reply.status}: ${reply.text.slice(0, 400)}`;

/** Resolves true once nothing answers at a URL, or false when the deadline passed with something still there. */
const silent = async (url, deadline) => {
  if ((await ask(url)).status === 0) return true;
  if (Date.now() > deadline) return false;
  await sleep(250);
  return silent(url, deadline);
};

/**
 * The port a probe could listen on (0 asks the system for a free one), or
 * `undefined`. On this machine alone, which is where everything here is then
 * started and published: a probe at every address would be offering the port
 * to the network the run is on, and on Windows asks the firewall about it.
 */
const listens = (port) =>
  new Promise((resolve) => {
    const probe = createServer();

    probe.once("error", () => resolve(undefined));
    probe.listen(port, "127.0.0.1", () => {
      const bound = probe.address().port;

      probe.close(() => resolve(bound));
    });
  });

/**
 * Where a variant's server will be. With port 3000 free it is started with no
 * PORT at all and asked at the README's own address, so the default is what
 * is checked. A developer's machine often has something on 3000 already;
 * then, and only then, a free port is set, and the run says so.
 *
 * One setting is never the default here: HOST. Left unset the server listens
 * on every address the machine has, which is what a container needs and not
 * what a run at somebody's desk should do, so it is told this machine alone.
 * (`npm run dev` says the same for itself, in the project's `dev.env`.)
 */
const addressFor = async () => {
  const taken =
    (await ask(`http://localhost:${DEFAULT_PORT}/`)).status !== 0 ||
    (await listens(DEFAULT_PORT)) === undefined;
  const port = taken ? await listens(0) : DEFAULT_PORT;

  return {
    env: { HOST: "127.0.0.1", ...(taken ? { PORT: String(port) } : {}) },
    base: `http://localhost:${port}`,
    notes: taken
      ? [
          `port ${DEFAULT_PORT} is in use on this machine, so PORT=${port} was set: the default port was not checked`,
        ]
      : [],
  };
};

// ---- Outcomes ---------------------------------------------------------------------

// A step ends as a value, never as a throw: `passed`, with what later steps
// need from it, or `failed`, with why and the evidence. An exception here
// means this script is wrong, and is reported as that (see `walk`).

const passed = (carry = {}, notes = []) => ({ kind: "passed", carry, notes });

/**
 * A step's outcome from what it expected. Each expectation is a pair: whether
 * it held, and what to say if it did not. The first that did not hold is the
 * failure, so they are listed in the order a reader would check them.
 */
const verdict = (evidence, expectations, carry = {}, notes = []) => {
  const unmet = expectations.find(([held]) => !held);

  return unmet === undefined
    ? passed(carry, notes)
    : {
        kind: "failed",
        why: unmet[1],
        command: evidence.command,
        cwd: evidence.cwd,
        output: evidence.output,
      };
};

/** The expectation every command starts with. */
const succeeded = (result) => [result.code === 0, result.how];

/** For a command that is supposed to refuse: it ended by itself, and not well. */
const stoppedWithAnError = (result) => result.code !== null && result.code !== 0;

/** Each in turn, stopping at the first that failed. Later ones are handed what earlier ones carried. */
const inOrder = (thunks, carry = {}) =>
  thunks.reduce(
    async (previous, thunk) => {
      const before = await previous;

      if (before.kind === "failed") return before;

      const outcome = await thunk(before.carry);

      return outcome.kind === "failed"
        ? outcome
        : passed({ ...before.carry, ...outcome.carry }, [...before.notes, ...outcome.notes]);
    },
    Promise.resolve(passed(carry)),
  );

/** A command that only has to succeed. */
const succeeds =
  (command, options = {}) =>
  async ({ project }) => {
    const result = await run(command, project, options);

    return verdict(result, [succeeded(result)]);
  };

/**
 * Walks a list of named steps, printing each as it passes, and stops at the
 * first that fails: what comes after a failure would be run against a project
 * in a state no user was promised.
 */
const walk = (title, steps, carry) =>
  steps.reduce(
    async (previous, [name, body]) => {
      const before = await previous;

      if (before.kind === "failed") return before;
      if (closing.signal.aborted)
        return { kind: "failed", step: `${title}: ${name}`, why: "interrupted" };

      const since = Date.now();

      // On the job's summary page too, begun before it is walked: `job-summary.mjs` says why.
      stepBegun(`${title}: ${name}`);

      // The one catch: a step that threw is a fault in this script or this
      // machine, and must not be read as the product failing a check.
      const outcome = await Promise.resolve()
        .then(() => body(before.carry))
        .catch((cause) => ({
          kind: "failed",
          why: `scripts/clean-room.mjs itself threw, which is a fault in the harness and not a finding about the product:\n${cause?.stack ?? cause}`,
        }));

      // No `default`: a new kind of outcome has to say how it is reported.
      switch (outcome.kind) {
        case "passed":
          stepEnded(`ok (${seconds(since)})`);
          console.log(`  ok  ${name}  (${seconds(since)})`);
          outcome.notes.forEach((note) => console.log(`      ${note}`));
          return passed({ ...before.carry, ...outcome.carry });
        case "failed":
          stepEnded("FAILED");
          return { ...outcome, step: `${title}: ${name}` };
        // Not run, and said so in a line that does not begin with "ok": a
        // step that was skipped has shown nothing.
        case "skipped":
          stepEnded("skipped");
          console.log(`  --  SKIPPED  ${name}`);
          console.log(`      ${outcome.why}`);
          return passed(before.carry);
      }
    },
    Promise.resolve(passed(carry)),
  );

/**
 * Runs a server until `questions` has asked it everything, stops it, and
 * resolves the step's outcome with whatever the server printed as evidence.
 * `questions` is handed the base URL and resolves `{ expect, carry }`.
 */
const serving = async (command, { project, address }, questions) => {
  const health = `${address.base}/health`;
  // Asked before anything is started. Whatever answers now is not this
  // command, and its answers would be read as the project's: a server an
  // earlier step failed to stop would let "start again: the task is still
  // there" pass without anything having been started again.
  const already = await ask(health);

  if (already.status !== 0) {
    return verdict({ command, cwd: project }, [
      [
        false,
        `something already answers at ${health} (${already.status}), and \`${command}\` has not been started yet: another program took the port during this run, or a server this run started was not stopped. Nothing was started.`,
      ],
    ]);
  }

  const running = start(command, project, address.env);

  /** Answering, or over, or silent: asked until one of them is true. */
  const comingUp = async (deadline) => {
    const reply = await ask(health);

    // Any answer at all means it is up, and the answer is judged below.
    // Waiting for a 200 here would report a server that answers 500 as one
    // that never answered, and take two minutes to say so.
    if (reply.status !== 0) return { kind: "up", reply };
    if (Date.now() > deadline) return { kind: "silent" };

    const end = await Promise.race([running.ended, sleep(250).then(() => undefined)]);

    return end === undefined ? comingUp(deadline) : { kind: "ended", ...end };
  };

  const conversation = async () => {
    const came = await comingUp(Date.now() + 2 * MINUTE);

    // No `default`: each way of not coming up is its own sentence.
    switch (came.kind) {
      case "up":
        // The server listens only once its database is ready, so the first
        // answer it gives is the one it will go on giving.
        return came.reply.status === 200
          ? questions(address.base)
          : { expect: [[false, answered("GET /health", came.reply)]] };
      case "ended":
        return {
          expect: [[false, `${ending(came)} before anything answered at ${health}`]],
        };
      case "silent":
        return { expect: [[false, `nothing answered at ${health} within two minutes`]] };
    }
  };

  // Stopped whatever happened, and before the evidence is read: the output is
  // complete only once the server is gone.
  const asked = await conversation().finally(() => stop(running));
  // Checked rather than assumed. Ending a process tree can miss a process
  // that left the tree, and Windows gives no group to wait on; a server that
  // is still up would answer the next step's questions in place of the one
  // that step starts.
  const gone = await silent(health, Date.now() + 10 * SECOND);

  return verdict(
    { command, cwd: project, output: running.text() },
    [
      ...asked.expect,
      [
        gone,
        `something still answers at ${health} after \`${command}\` was stopped: the server outlived the process tree it was started in. The next step would be talking to it, so the run stops here.`,
      ],
    ],
    asked.carry,
  );
};

// ---- Getting what would be published -------------------------------------------------

const publishable = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(join(packagesDir, entry.name, "package.json"), "utf8")))
  .filter((manifest) => manifest.private !== true)
  .map((manifest) => manifest.name)
  .sort();

// npm reads a `file:` spec with forward slashes on every platform.
const fileSpec = (path) => `file:${path.split(sep).join("/")}`;

/** The packages of one scope that a directory has installed, as the real paths they live at. */
const installedUnder = async (directory, scope) => {
  const folder = join(directory, "node_modules", scope);
  const names = await readdir(folder).catch(() => []);

  return Promise.all(names.map((name) => realpath(join(folder, name))));
};

// What a published range can be checked against without a registry: a range
// that names the packed version (exactly, or as the floor of ^, ~ or >=)
// accepts it. Anything else is refused rather than guessed at.
const accepts = (range, version) => range.replace(/^(\^|~|>=)/, "") === version;

const DEPENDENCY_LISTS = ["dependencies", "devDependencies", "optionalDependencies"];

/**
 * The expectations that every formation package in an install came from a
 * tarball packed in this run, read from the lock file npm wrote.
 *
 * Looking at where the installed folders really are can only find a link: a
 * package fetched from a registry lands inside the folder like any other. And
 * that can happen while nothing is published. A package the overrides do not
 * cover is asked of the public registry by name, and whoever holds that name
 * there answers.
 */
const fromTarballs = async (directory, { overrides, tarballs }) => {
  const lock =
    (await jsonOf(join(directory, "package-lock.json"))) ??
    // npm keeps this one even where a user's settings turn package-lock.json off.
    (await jsonOf(join(directory, "node_modules", ".package-lock.json")));
  const ours = Object.entries(lock?.packages ?? {}).filter(([path]) =>
    Object.keys(overrides).some(
      (name) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`),
    ),
  );
  const strays = ours.filter(
    ([, entry]) =>
      entry.link === true ||
      typeof entry.resolved !== "string" ||
      !entry.resolved.startsWith("file:") ||
      !inside(tarballs, resolvePath(directory, entry.resolved.slice("file:".length))),
  );

  return [
    [
      ours.length > 0,
      `npm's lock file in ${directory} names no formation package, so where they came from cannot be checked`,
    ],
    [
      strays.length === 0,
      `not installed from a tarball packed in this run: ${strays.map(([path, entry]) => `${path} from ${entry.link === true ? "a link" : entry.resolved}`).join(", ")}`,
    ],
  ];
};

/** The commands a package installs: its `bin`, under the names npm links them by. */
const binsOf = (manifest) =>
  typeof manifest?.bin === "string"
    ? [String(manifest.name).split("/").at(-1)]
    : Object.keys(manifest?.bin ?? {});

/** What a script line runs: the first word of each command in it, past any `NAME=value` in front. */
const commandsIn = (script) =>
  script
    .split(/&&|\|\||;/)
    .map((part) =>
      part
        .trim()
        .split(/\s+/)
        .find((word) => !word.includes("=")),
    )
    .filter((word) => word !== undefined && word !== "");

// Not from a package: these are there wherever npm is.
const ALWAYS_THERE = ["node", "npm", "npx"];

/**
 * The expectation that each script in a project's package.json runs a command
 * of a package the project itself lists.
 *
 * Running the scripts cannot show this. npm runs a script with
 * node_modules/.bin in front of PATH and the machine's own PATH behind it, and
 * it links the commands of every package in the tree, listed or not. So a
 * script whose tool the project forgot to depend on still runs wherever
 * something else supplies the command: a dependency of a dependency today, a
 * global `tsc` on a CI image. This reads what the project asked for instead.
 */
const scriptsRunListedCommands = async (project) => {
  const manifest = await jsonOf(join(project, "package.json"));
  const listed = DEPENDENCY_LISTS.flatMap((list) => Object.keys(manifest?.[list] ?? {}));
  const provided = (
    await Promise.all(
      listed.map(async (name) =>
        binsOf(await jsonOf(join(project, "node_modules", name, "package.json"))),
      ),
    )
  ).flat();
  const unprovided = Object.entries(manifest?.scripts ?? {}).flatMap(([name, script]) =>
    commandsIn(script)
      .filter((command) => !ALWAYS_THERE.includes(command) && !provided.includes(command))
      .map((command) => `"${name}" runs ${command}`),
  );

  return [
    unprovided.length === 0,
    `in package.json's scripts, ${unprovided.join(" and ")}, which no package the project lists provides. Such a script runs only where something else supplies the command: a dependency of a dependency, or a global install.`,
  ];
};

// What `npm start` and `node dist/migrate.js` run.
const BUNDLES = ["dist/server.js", "dist/migrate.js"];

/** The package a bare import names: `@scope/name/deep` is `@scope/name`, `name/deep` is `name`. */
const packageOf = (specifier) =>
  specifier
    .split("/")
    .slice(0, specifier.startsWith("@") ? 2 : 1)
    .join("/");

/**
 * The packages a bundle still imports when it runs. The build leaves every
 * package outside the bundle (`--packages=external`), and esbuild writes each
 * import it kept as a statement that starts a line, so they can be read off
 * without parsing the file.
 */
const importedBy = (text) =>
  [
    ...text.matchAll(/^import\s*(?:[\w$*{][^;]*?\bfrom\s*)?["']([^"']+)["'];?[ \t]*$/gm),
    ...text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g),
  ]
    .map((match) => match[1])
    .filter(
      (specifier) =>
        !specifier.startsWith(".") &&
        !specifier.startsWith("/") &&
        !specifier.startsWith("node:") &&
        !builtinModules.includes(specifier),
    )
    .map(packageOf);

/**
 * `npm run build`, and what it built needs when it runs.
 *
 * Starting the bundle here cannot show a package it imports and the project
 * does not depend on. This install has the devDependencies, and npm puts the
 * dependencies of every package beside them, so the import resolves. On a
 * server installed with `npm install --omit=dev` it does not. So each import
 * is checked against what package.json lists for production.
 */
const builds = async ({ project }) => {
  const built = await run("npm run build", project);
  const manifest = await jsonOf(join(project, "package.json"));
  const production = ["dependencies", "optionalDependencies"].flatMap((list) =>
    Object.keys(manifest?.[list] ?? {}),
  );
  const unlisted = await Promise.all(
    BUNDLES.map(async (path) => ({
      path,
      // Each name once: a bundle imports the same package from many modules.
      names: importedBy(await textOf(join(project, path))).filter(
        (name, index, all) => !production.includes(name) && all.indexOf(name) === index,
      ),
    })),
  );

  return verdict(built, [
    succeeded(built),
    ...BUNDLES.map((path) => [existsSync(join(project, path)), `the build left no ${path}`]),
    ...unlisted.map(({ path, names }) => [
      names.length === 0,
      `${path} imports ${names.map((name) => `${name} (${manifest?.devDependencies?.[name] === undefined ? "not in package.json at all" : 'under "devDependencies"'})`).join(", ")}. The build leaves packages outside the bundle, so everything it imports has to be under "dependencies" in package.json. It runs here only because this install has the devDependencies and what they bring with them; after \`npm install --omit=dev\` the bundle stops at that import.`,
    ]),
  ]);
};

/**
 * `npm run sbom`, and that what it writes is the list the README says it is.
 *
 * The script is one line of npm's own, so what could be wrong is not npm but
 * the line: a flag npm does not take, or output that is not the document
 * alone (the workflow redirects it to a file as it is). Asked of the packages
 * the server runs on, which all come from the registry: each is in the list,
 * under a version, with where it was fetched from and a checksum.
 */
const lists = async ({ project }) => {
  const listed = await run("npm run --silent sbom", project);
  const manifest = await jsonOf(join(project, "package.json"));
  const components = parsed(listed.stdout)?.components ?? [];
  const entries = Object.keys(manifest?.dependencies ?? {}).map((name) => ({
    name,
    // A scoped package's scope is a field of its own in this format.
    entry: components.find((component) =>
      [component.name, `${component.group}/${component.name}`].includes(name),
    ),
  }));

  return verdict(listed, [
    succeeded(listed),
    oneDocument(listed.stdout),
    [
      parsed(listed.stdout)?.bomFormat === "CycloneDX",
      `the list says its format is ${JSON.stringify(parsed(listed.stdout)?.bomFormat)}, not CycloneDX`,
    ],
    [entries.length > 0, "package.json lists no dependencies to look for in the list"],
    ...entries.map(({ name, entry }) => [
      typeof entry?.version === "string" &&
        (entry.hashes ?? []).length > 0 &&
        (entry.externalReferences ?? []).some((reference) => reference.type === "distribution"),
      `${name}, which the server runs on, is ${entry === undefined ? "not in the list" : "in the list without a version, a checksum or where it was fetched from"}`,
    ]),
  ]);
};

const prepare = [
  [
    // Here rather than left to the caller: what gets packed is `dist`, and a
    // stale one would be packed without a word. `tsc --build` costs nothing
    // when there is nothing to do.
    "pnpm build",
    async () => {
      const built = await run("pnpm build", root, { timeout: 10 * MINUTE });

      return verdict(built, [succeeded(built)]);
    },
  ],
  [
    "a place Node cannot find this repository from",
    async ({ clean }) => {
      // Node resolves a package by looking in node_modules in every directory
      // above the file that asks. Inside the repository that reaches the
      // workspace; a node_modules anywhere above the temp folder would supply
      // whatever a created project failed to install, just as quietly.
      const above = ancestors(clean).filter((directory) =>
        existsSync(join(directory, "node_modules")),
      );

      return verdict(
        { cwd: clean },
        [
          [
            !inside(await realpath(root), clean),
            `the temp folder is inside this repository. Point TMPDIR (TEMP on Windows) outside it.`,
          ],
          [
            above.length === 0,
            `there is a node_modules above the temp folder (${above.join(", ")}), so a package a created project failed to install could be found there. Point TMPDIR (TEMP on Windows) somewhere else.`,
          ],
        ],
        {},
        [clean],
      );
    },
  ],
  [
    "pnpm pack, for every package that would be published",
    async ({ clean }) => {
      const tarballs = join(clean, "tarballs");

      await mkdir(tarballs);

      // pnpm, not npm: pnpm is what publishes (docs/releasing.md), and it is
      // what rewrites each `workspace:*` to the version being published.
      const packing = await run(
        `pnpm ${publishable.map((name) => `--filter ${name}`).join(" ")} pack --pack-destination "${tarballs}" --json`,
        root,
      );
      const packages = [parsed(packing.stdout)]
        .flat()
        .filter((entry) => typeof entry?.filename === "string")
        .map(({ name, version, filename }) => ({ name, version, tarball: filename }));
      const unpacked = publishable.filter((name) => !packages.some((entry) => entry.name === name));

      return verdict(
        packing,
        [
          succeeded(packing),
          [unpacked.length === 0, `pnpm did not report a tarball for: ${unpacked.join(", ")}`],
          [
            packages.every((entry) => existsSync(entry.tarball)),
            "pnpm reported a tarball that is not on disk",
          ],
        ],
        {
          packages,
          tarballs,
          // Every package, not only the ones a project names: a package is
          // overridden wherever it turns up in the tree.
          overrides: Object.fromEntries(
            packages.map((entry) => [entry.name, fileSpec(entry.tarball)]),
          ),
        },
        [`${packages.length} tarballs`],
      );
    },
  ],
  [
    `npm install ${CREATE}, which is what npm create formation runs`,
    async ({ clean, overrides, packages, tarballs }) => {
      // A folder of its own, beside the projects and not above them: installed
      // above, its node_modules would be found from inside every project.
      const tool = join(clean, "tool");
      const create = join(tool, "node_modules", ".bin", CREATE);

      await mkdir(tool);
      await writeJson(join(tool, "package.json"), {
        name: "clean-room-tool",
        private: true,
        dependencies: { [CREATE]: overrides[CREATE] },
        overrides,
      });

      const installed = await run("npm install", tool, { timeout: 15 * MINUTE });
      const strays = (await installedUnder(tool, "@formationjs")).filter(
        (path) => !inside(tool, path),
      );

      return verdict(
        installed,
        [
          succeeded(installed),
          [
            existsSync(WINDOWS ? `${create}.cmd` : create),
            `npm installed no ${CREATE} command: the package's bin is missing or wrong`,
          ],
          [
            strays.length === 0,
            `installed from outside the scratch folder, so not from a tarball: ${strays.join(", ")}`,
          ],
          ...(await fromTarballs(tool, { overrides, tarballs })),
        ],
        {
          create,
          cliVersion: packages.find((entry) => entry.name === CLI)?.version,
        },
        [
          `The one concession to nothing being published yet: an "overrides" block in package.json`,
          `maps each of the ${packages.length} packages to its tarball (file:), here and in every created`,
          `project. Everything else comes from the public registry, as it would for a user.`,
        ],
      );
    },
  ],
];

// ---- The journey ---------------------------------------------------------------------

// What the created project's README lists under "What is here", and what
// formation says it keeps beside it. `.gitignore` is the one a tarball is most
// likely to lose: npm will not pack a file of that name, so the template ships
// it under another and the CLI has to put the dot back.
const PROMISED_FILES = [
  "README.md",
  "package.json",
  ".gitignore",
  // The same goes for these two: a dot, and a folder that begins with one.
  ".dockerignore",
  ".github/workflows/ci.yml",
  "Dockerfile",
  "compose.yaml",
  "formation.config.json",
  ".formation/manifest.json",
  "schemas/task.json",
  "src/app.ts",
  "src/server.ts",
  "src/listen.ts",
  "src/database.ts",
  "test/app.test.ts",
  "src/resources/tasks/schema.ts",
  "src/resources/tasks/repository.ts",
  "src/resources/tasks/routes.ts",
  "src/resources/tasks/table.sql",
  "src/resources/tasks/client.ts",
];

/** The template files that carry a variable: one left unfilled reads `{{name}}`. */
const RENDERED_FILES = ["README.md", "package.json", "src/server.ts"];

// A second entity, as a user would write one before `formation add`.
const CUSTOMER_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "Customer",
  description: "Someone a task is done for.",
  type: "object",
  required: ["id", "name", "email"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    name: { type: "string", minLength: 1, maxLength: 120 },
    email: { type: "string", format: "email" },
  },
};

/** A schema with one field renamed in place, which is the change README.md shows a migration for. */
const withFieldRenamed = (schema, from, to) => ({
  ...schema,
  properties: Object.fromEntries(
    Object.entries(schema?.properties ?? {}).map(([name, field]) => [
      name === from ? to : name,
      field,
    ]),
  ),
});

/** The key exchange a created project's compose file has its database accept, and no other. */
const POST_QUANTUM = "X25519MLKEM768";

/**
 * A whole Kubernetes in one container, for the step that deploys to one. By
 * version, so that a check that passed is the check that runs next time.
 */
const K3S = "rancher/k3s:v1.34.1-k3s1";

/**
 * A Docker volume for the providers Terraform downloads, so that the second
 * and third variants do not download the AWS one again. This run's, and
 * removed with everything else it made.
 */
const PROVIDERS = `formation-clean-room-terraform-${process.pid}`;

/** What `aws-stand-in.mjs` or `rollout.mjs` found, as a step's outcome. */
const standIn = (command, cwd, outcome) =>
  outcome.kind === "held"
    ? passed()
    : { kind: "failed", why: outcome.why, command, cwd, output: outcome.output };

/**
 * Asked of the database: of the connections it holds that came over the
 * network, how many are encrypted, and how many there are. Its own account,
 * which no program connecting to it writes.
 *
 * Only connections somebody has signed in on. PostgreSQL 18 lists a connection
 * from the moment it is opened, in a state it calls "starting", with no user
 * yet and not yet marked as encrypted whether it is or not. A pool opening
 * one while this was asked made "2 of 3" out of three encrypted connections,
 * and failed a run in CI. One that signs in without TLS has a user, and is
 * still counted.
 */
const CARRIED_AS =
  "select count(*) filter (where s.ssl), count(*) from pg_stat_ssl s join pg_stat_activity a using (pid) where a.client_addr is not null and a.usename is not null";

const journey = (variant) => {
  const { signIn } = variant;
  /** What a request carries to be somebody's, which is nothing where the project asks nobody. */
  const somebody = signIn.somebody;
  /** A request of the journey's, as somebody: every one that reads or writes a record is. */
  const askAs = (url, init) => ask(url, as(somebody, init));
  /**
   * Where a server is to be started, told who to believe besides: in the
   * settings of the shell it is started from, as the README says to. The
   * keys, where the project fetches them, are on this machine (`keysHere`).
   * Carried from step to step with the address, so that every start below is
   * told the same.
   */
  const toldAt = (address, keysHere) => ({
    ...address,
    env: { ...address.env, ...signIn.told({ url: keysHere }) },
  });

  return [
    [
      `${CREATE} ${variant.typed}`,
      async ({ clean, create }) => {
        // Where a user would be standing when they typed it.
        const home = join(clean, variant.name);
        const project = join(home, PROJECT);

        await mkdir(home);

        // The installed command itself, by its shim in node_modules/.bin: that is
        // what npm runs for `npm create formation`, and it is what proves the
        // package's bin entry and its shebang survived the tarball.
        const created = await run(`"${create}" ${variant.typed}`, home);
        const config = await jsonOf(join(project, "formation.config.json"));
        const manifest = await jsonOf(join(project, "package.json"));
        const missing = [
          ...PROMISED_FILES,
          ...signIn.promised,
          ...(signIn.promisedIn?.[variant.template] ?? []),
        ].filter((path) => !existsSync(join(project, path)));
        // The lines the journey runs as the README's own, where it runs some.
        const unoffered = readmeFault(signIn, await textOf(join(project, "README.md")));
        const unfilled = (
          await Promise.all(
            RENDERED_FILES.map(async (path) => [path, await textOf(join(project, path))]),
          )
        )
          .filter(([, text]) => text.includes("{{"))
          .map(([path]) => path);

        return verdict(
          created,
          [
            succeeded(created),
            [missing.length === 0, `the project is missing ${missing.join(", ")}`],
            [
              unfilled.length === 0,
              `a template variable was left unfilled in ${unfilled.join(", ")}`,
            ],
            [
              config?.server?.api === variant.api,
              `formation.config.json says the API is ${config?.server?.api}, not ${variant.api}`,
            ],
            // What every generated route goes by. A project that was asked for
            // one way and written another would still hold every file above.
            [
              config?.server?.auth === variant.auth,
              `created with --auth ${variant.auth}, formation.config.json says "auth": ${JSON.stringify(config?.server?.auth)}`,
            ],
            // And what the pages read through, where the journey asked: the
            // key, and the package what is generated for it imports.
            [
              config?.web?.data === variant.data,
              `created ${variant.data === undefined ? "without --data" : `with --data ${variant.data}`}, formation.config.json says "data": ${JSON.stringify(config?.web?.data)}`,
            ],
            [
              variant.data === undefined ||
                manifest?.devDependencies?.["@tanstack/react-query"] !== undefined,
              "created with --data tanstack-query, and package.json does not list @tanstack/react-query beside React",
            ],
            [unoffered === undefined, unoffered],
            [manifest?.name === PROJECT, `the package is named ${manifest?.name}, not ${PROJECT}`],
            [
              (await migrationsOf(project)).length === 1,
              "the project was not created with exactly one migration",
            ],
          ],
          { project },
        );
      },
    ],
    [
      "npm install",
      async ({ project, overrides, packages, tarballs }) => {
        const path = join(project, "package.json");
        const manifest = await jsonOf(path);
        // The dependencies the project has on packages that are not published:
        // `@formationjs/cli`, at the range the CLI wrote.
        const asked = DEPENDENCY_LISTS.flatMap((list) =>
          Object.entries(manifest?.[list] ?? {})
            .filter(([name]) => overrides[name] !== undefined)
            .map(([name, range]) => ({
              list,
              name,
              range,
              version: packages.find((entry) => entry.name === name)?.version,
            })),
        );
        const refused = asked.filter(({ range, version }) => !accepts(range, version));
        const sound = verdict({ cwd: project, output: await textOf(path) }, [
          [
            asked.some(({ name }) => name === CLI),
            `the project does not depend on ${CLI}, so it has no formation command`,
          ],
          [
            refused.length === 0,
            `the project asks for ${refused.map(({ name, range, version }) => `${name}@${range}, which is not known to accept the ${version} that would be published`).join("; ")}`,
          ],
        ]);

        if (sound.kind === "failed") return sound;

        // npm refuses an override that disagrees with what the project itself
        // asks for (EOVERRIDE), so the override alone cannot redirect a direct
        // dependency: its own line has to name the tarball too. The range that
        // line held was checked just above, which is all a registry would have
        // done with it.
        await writeJson(path, {
          ...manifest,
          ...Object.fromEntries(
            DEPENDENCY_LISTS.filter((list) => manifest[list] !== undefined).map((list) => [
              list,
              Object.fromEntries(
                Object.entries(manifest[list]).map(([name, range]) => [
                  name,
                  overrides[name] ?? range,
                ]),
              ),
            ]),
          ),
          overrides,
        });

        const installed = await run("npm install", project, { timeout: 15 * MINUTE });
        const strays = (await installedUnder(project, "@formationjs")).filter(
          (found) => !inside(project, found),
        );
        const formation = join(project, "node_modules", ".bin", "formation");
        // Not a check: advisories against third-party packages come and go, and
        // would fail this run for reasons no change here caused. But it is the
        // last line of a user's first install, so it is shown.
        const audit = /\d+ vulnerabilit(y|ies) \([^)]*\)/.exec(installed.output)?.[0];

        return verdict(
          installed,
          [
            succeeded(installed),
            [
              // Checked before anything runs `npx formation`: with no local
              // command of that name, npx would fetch an unrelated package
              // called `formation` from the registry and run that.
              existsSync(WINDOWS ? `${formation}.cmd` : formation),
              "npm installed no formation command into the project",
            ],
            [
              strays.length === 0,
              `installed from outside the project, so not from a tarball: ${strays.join(", ")}`,
            ],
            ...(await fromTarballs(project, { overrides, tarballs })),
            await scriptsRunListedCommands(project),
          ],
          {},
          [
            ...asked.map(
              ({ name, range, version }) =>
                `"${name}": "${range}" accepts the packed ${version}; npm refuses an override that disagrees with a direct dependency, so that line was pointed at the tarball too`,
            ),
            ...(audit === undefined ? [] : [`npm reported: ${audit}`]),
          ],
        );
      },
    ],
    [
      "npx formation --help and --version: the project's own CLI is the packed one",
      ({ project, cliVersion }) =>
        inOrder([
          () => succeeds("npx formation --help")({ project }),
          async () => {
            const version = await run("npx formation --version", project);

            return verdict(version, [
              succeeded(version),
              [
                version.stdout.trim() === cliVersion,
                `it says it is ${version.stdout.trim()}, and what was packed is ${cliVersion}`,
              ],
            ]);
          },
        ]),
    ],
    [
      // What TEMPLATES.md tells the author of a template to start from: the
      // CLI's own, copied out of the installed package. It holds only if the
      // tarball carries each template's manifest, and if a template in a
      // directory is read by the same code as one named by its id.
      "the installed template, copied out and named by its path: the same project, file for file",
      async ({ project }) => {
        const shipped = join(project, "node_modules", "@formationjs", "project", "templates");
        const copy = join(project, "..", "template-copy");

        await cp(join(shipped, "service"), copy, { recursive: true });

        const choice = variant.api === "hono" ? "" : ` --api ${variant.api}`;
        const asked = (target, template) =>
          run(
            `npx formation create ../${target} --name twin${choice}${template} --dry-run --json`,
            project,
          );
        const ours = await asked("from-the-id", "");
        const theirs = await asked("from-the-copy", " --template ../template-copy");
        const files = (result) =>
          (parsed(result.stdout)?.files ?? []).map((file) => [file.path, file.content]);

        return verdict(theirs, [
          [
            existsSync(join(shipped, "service", "formation.template.json")),
            "the packed template has no manifest",
          ],
          succeeded(ours),
          succeeded(theirs),
          oneDocument(theirs.stdout),
          [
            files(ours).length > 10,
            `the template named by its id listed ${files(ours).length} files, which is not a project`,
          ],
          [
            JSON.stringify(files(theirs)) === JSON.stringify(files(ours)),
            `the copy made a different project: ${files(theirs).length} files against ${files(ours).length}, first differing at ${
              files(ours).find(
                ([path, content], index) =>
                  files(theirs)[index]?.[0] !== path || files(theirs)[index]?.[1] !== content,
              )?.[0] ?? "the end"
            }`,
          ],
          [!existsSync(join(project, "..", "from-the-copy")), "a dry run left a directory behind"],
        ]);
      },
    ],
    ["npm run typecheck", succeeds("npm run typecheck")],
    ["npm test", succeeds("npm test", { timeout: 10 * MINUTE })],
    ["npm run build: two bundles, importing only what package.json lists as dependencies", builds],
    [
      "npm run sbom: one CycloneDX document, with every package the server runs on, its version, its checksum and where it came from",
      lists,
    ],
    [
      // The command the project's own CI runs, on the lock file npm has just
      // written. The ranges in a template are held to have no known
      // vulnerability at their floor (`pnpm check:advisories`); this is the
      // other half, that what npm chooses within them today has none either,
      // down to what the packages named bring with them.
      "npm audit --audit-level=high: nothing a new project is installed with has a known vulnerability rated high or critical",
      succeeds("npm audit --audit-level=high"),
    ],
    // A project that asks who is calling does not serve until it is told how
    // it will know, which its README says in its first screen. Held because
    // the other way to fail is the dangerous one: a server that started untold
    // would have to take every caller for somebody, or for nobody. With a
    // short leash: one that starts here never ends, and that is the failure.
    ...(asks(signIn)
      ? [
          [
            "npm start, told nothing: it does not start, and says which setting it lacks",
            async ({ project }) => {
              const address = await addressFor();
              const refused = await run("npm start", project, {
                timeout: MINUTE,
                env: { ...address.env, ...untoldOf(signIn) },
              });

              return verdict(refused, [
                [stoppedWithAnError(refused), `it did not stop with an error: ${refused.how}`],
                [refused.output.includes(signIn.untold), `it did not say "${signIn.untold}"`],
              ]);
            },
          ],
        ]
      : []),
    // Where the project checks tokens: the stand-in's keys, on this machine,
    // for as long as this run goes on. That is where a created project takes a
    // provider's keys from over http:// with nothing more said, and where every
    // start of the server below is told they are. Taken down with everything
    // else this run started.
    ...(signIn.keys
      ? [
          [
            "a provider's keys, served on this machine: the stand-in for a provider",
            async () => {
              const keys = await keysOnThisMachine(PROVIDER.jwks);

              closing.signal.addEventListener("abort", keys.close, { once: true });

              return passed({ keysHere: keys.url }, [`served at ${keys.url}`]);
            },
          ],
        ]
      : []),
    [
      // The READMEs start with `npm run dev`. The first start here is the built
      // server instead, on the same entry point and the same default data
      // folder, because of how each fails: a server that cannot start exits
      // under `npm start`, at once and with its error, while `tsx watch` stays
      // up waiting for an edit and would only ever be found silent.
      `npm start, for the first time, with the default settings${asks(signIn) ? " and who to believe" : ""}: health, list, create, a rejected body, replace, delete, /openapi.json${signIn.asWhom}`,
      async ({ project, keysHere }) => {
        const address = toldAt(await addressFor(), keysHere);
        const outcome = await serving("npm start", { project, address }, async (base) => {
          const health = await askAs(`${base}/health`);
          const empty = await askAs(`${base}/tasks`);
          // The body the created project's README has a user send.
          const created = await askAs(`${base}/tasks`, post({ title: "Write the docs" }));
          const listed = await askAs(`${base}/tasks`);
          const rejected = await askAs(`${base}/tasks`, post({ title: "" }));
          // The other two things a resource does, on a record of their own so
          // that the first is still there to be found after the restart. The
          // project's own tests only list, and nothing else here would send
          // these two statements to the database a user has.
          const spare = await askAs(`${base}/tasks`, post({ title: "Throw this away" }));
          const one = `${base}/tasks/${spare.body?.id}`;
          const replaced = await askAs(one, put({ title: "Thrown away", done: true }));
          const reread = await askAs(one);
          const removed = await askAs(one, { method: "DELETE" });
          const missing = await askAs(one);
          const remaining = await askAs(`${base}/tasks`);
          const described = await askAs(`${base}/openapi.json`);
          // Who it takes a caller for, where the project asks: nothing for one
          // that asks nobody. A create by nobody is among what is asked, and is
          // refused, so the count below is not changed by it.
          const caller = await callerFault(signIn, base, "");
          // And what it answers a write that a page of another site had a
          // browser send, as somebody it lets in: refused, three ways, and
          // nothing stored, so the count below is not changed by it either.
          const elsewhere = await elsewhereFault(signIn, base, "");

          return {
            expect: [
              [caller === undefined, caller],
              [elsewhere === undefined, elsewhere],
              [health.status === 200 && health.body?.ok === true, answered("GET /health", health)],
              [
                empty.status === 200 && empty.body?.total === 0,
                answered("GET /tasks on a new project", empty),
              ],
              [
                created.status === 201 && typeof created.body?.id === "string",
                answered("POST /tasks", created),
              ],
              [
                created.body?.done === false && created.body?.priority === "normal",
                `the schema's defaults were not applied: ${created.text}`,
              ],
              [
                typeof created.body?.createdAt === "string",
                `the server did not stamp createdAt: ${created.text}`,
              ],
              [
                listed.body?.total === 1 && listed.body?.items?.[0]?.id === created.body?.id,
                answered("GET /tasks after creating one", listed),
              ],
              [
                rejected.status === 422 && rejected.body?.issues?.[0]?.path === "title",
                answered("POST /tasks with an empty title", rejected),
              ],
              [
                spare.status === 201 && typeof spare.body?.id === "string",
                answered("POST /tasks, a second time", spare),
              ],
              [
                replaced.status === 200 &&
                  replaced.body?.title === "Thrown away" &&
                  replaced.body?.done === true,
                answered("PUT /tasks/:id", replaced),
              ],
              [
                reread.status === 200 && reread.body?.title === "Thrown away",
                answered("GET /tasks/:id after replacing it", reread),
              ],
              [removed.status === 204, answered("DELETE /tasks/:id", removed)],
              [missing.status === 404, answered("GET /tasks/:id after deleting it", missing)],
              [
                remaining.body?.total === 1 && remaining.body?.items?.[0]?.id === created.body?.id,
                answered("GET /tasks after deleting the second task", remaining),
              ],
              [
                described.status === 200 &&
                  described.body?.openapi === "3.1.0" &&
                  described.body?.paths?.["/tasks"] !== undefined,
                answered("GET /openapi.json", described),
              ],
              [
                existsSync(join(project, ".data")),
                "the server ran, but there is no .data/ in the project: the data is not where the README says",
              ],
            ],
            carry: { taskId: created.body?.id },
          };
        });

        return outcome.kind === "failed"
          ? outcome
          : passed({ ...outcome.carry, address }, address.notes);
      },
    ],
    [
      "stop it and npm start again: the task is still there",
      (state) =>
        serving("npm start", state, async (base) => {
          const found = await askAs(`${base}/tasks/${state.taskId}`);
          const listed = await askAs(`${base}/tasks`);

          return {
            expect: [
              [found.status === 200, answered("GET /tasks/:id after a restart", found)],
              [listed.body?.total === 1, answered("GET /tasks after a restart", listed)],
            ],
          };
        }),
    ],
    [
      "npm run dev comes up, on the same data",
      (state) =>
        serving("npm run dev", state, async (base) => {
          const listed = await askAs(`${base}/tasks`);

          return {
            expect: [[listed.body?.total === 1, answered("GET /tasks under npm run dev", listed)]],
          };
        }),
    ],
    [
      "npx formation add schemas/customer.json: saved, generated, mounted, and a migration written",
      async ({ project }) => {
        const before = await migrationsOf(project);

        await writeJson(join(project, "schemas", "customer.json"), CUSTOMER_SCHEMA);

        const added = await run("npx formation add schemas/customer.json", project);
        const config = await jsonOf(join(project, "formation.config.json"));
        const written = (await migrationsOf(project)).filter((name) => !before.includes(name));
        const migration = await textOf(join(project, "migrations", written[0] ?? ""));

        return verdict(added, [
          succeeded(added),
          [
            (config?.resources ?? []).some((entry) => entry.schema === "schemas/customer.json"),
            "the schema was not added to formation.config.json",
          ],
          [
            existsSync(join(project, "src", "resources", "customers", "index.ts")),
            "there is no src/resources/customers/",
          ],
          [
            (await textOf(join(project, "src", "app.ts"))).includes('"/customers"'),
            "src/app.ts does not mount /customers",
          ],
          [written.length === 1, `it wrote ${written.length} migrations, not one`],
          [
            migration.includes('create table "customers"'),
            `${written[0]} does not create the customers table`,
          ],
        ]);
      },
    ],
    [
      "npm start refuses: a migration is pending and the database holds data",
      ({ project, address }) =>
        inOrder([
          // The bundle is what `npm start` runs, and it was built before the
          // resource was added.
          () => builds({ project }),
          async () => {
            // To its end, with a short leash: a server that starts here never
            // ends, and that is the failure.
            const refused = await run("npm start", project, { timeout: MINUTE, env: address.env });

            return verdict(refused, [
              [stoppedWithAnError(refused), `it did not stop with an error: ${refused.how}`],
              [
                refused.output.includes("npm run migrate"),
                "it stopped without saying to run: npm run migrate",
              ],
            ]);
          },
        ]),
    ],
    ["npm run migrate", succeeds("npm run migrate")],
    [
      "npm run typecheck and npm test, with two resources",
      ({ project }) =>
        inOrder([
          () => succeeds("npm run typecheck")({ project }),
          () => succeeds("npm test", { timeout: 10 * MINUTE })({ project }),
        ]),
    ],
    [
      "npm start: both resources are served, and the task outlived the migration",
      (state) =>
        serving("npm start", state, async (base) => {
          const customers = await askAs(`${base}/customers`);
          const created = await askAs(
            `${base}/customers`,
            post({ name: "Ada Lovelace", email: "ada@example.com" }),
          );
          const tasks = await askAs(`${base}/tasks`);
          const described = await askAs(`${base}/openapi.json`);

          return {
            expect: [
              [
                customers.status === 200 && customers.body?.total === 0,
                answered("GET /customers", customers),
              ],
              [
                created.status === 201 && created.body?.name === "Ada Lovelace",
                answered("POST /customers", created),
              ],
              [tasks.body?.total === 1, answered("GET /tasks after the migration", tasks)],
              [
                described.body?.paths?.["/customers"] !== undefined,
                "/openapi.json does not describe /customers",
              ],
            ],
          };
        }),
    ],
    [
      "change a schema, then npx formation sync --dry-run --json: one JSON document, nothing written",
      async ({ project }) => {
        const path = join(project, "schemas", "task.json");
        const schema = await jsonOf(path);
        const before = await migrationsOf(project);

        // README.md's own example of a schema change: `notes` becomes `remarks`.
        await writeJson(path, withFieldRenamed(schema, "notes", "remarks"));

        const planned = await run("npx formation sync --dry-run --json", project);
        const document = parsed(planned.stdout);

        return verdict(planned, [
          [
            schema?.properties?.notes !== undefined,
            "the starter schema has no `notes` field to rename. This step follows README.md's example of a schema change and has to change with it.",
          ],
          succeeded(planned),
          oneDocument(planned.stdout),
          [
            document?.ok === true && document?.command === "sync",
            "the document does not describe a sync that succeeded",
          ],
          [
            (document?.files ?? []).some(
              (file) => file.status === "planned" && /^migrations\/\d{4}_.+\.sql$/.test(file.path),
            ),
            "the document plans no migration",
          ],
          [
            (document?.diagnostics ?? []).some((entry) => entry.code === "migration/destructive"),
            "dropping a column was not reported as migration/destructive",
          ],
          [(await migrationsOf(project)).length === before.length, "a dry run wrote a migration"],
        ]);
      },
    ],
    [
      "npm run sync refuses, writing nothing, while a generated file it would change has been edited",
      async ({ project }) => {
        // The validator: the one file a renamed field is certain to change.
        const path = join(project, "src", "resources", "tasks", "schema.ts");
        const original = await textOf(path);
        const before = await migrationsOf(project);

        await writeFile(path, `${original}\n// Edited by hand.\n`, "utf8");

        const refused = await run("npm run sync", project);
        const after = await migrationsOf(project);

        // Put back before the verdict, so the next step meets an untouched file.
        await writeFile(path, original, "utf8");

        return verdict(refused, [
          [stoppedWithAnError(refused), `it did not refuse: ${refused.how}`],
          [
            refused.output.includes("src/resources/tasks/schema.ts"),
            "it refused without naming the edited file",
          ],
          [after.length === before.length, "it refused, but wrote a migration all the same"],
        ]);
      },
    ],
    [
      "npm run sync writes the migration, says what it destroys, and does not write it twice",
      async ({ project }) => {
        const before = await migrationsOf(project);
        const synced = await run("npm run sync", project);
        const written = (await migrationsOf(project)).filter((name) => !before.includes(name));
        const migration = await textOf(join(project, "migrations", written[0] ?? ""));
        const first = verdict(synced, [
          succeeded(synced),
          [written.length === 1, `it wrote ${written.length} migrations, not one`],
          ...[
            "DESTROYS DATA",
            "tasks.notes",
            'add column "remarks"',
            'drop column "notes"',
            "rename column",
          ].map((phrase) => [
            migration.includes(phrase),
            `${written[0]} does not say: ${phrase}\n${migration}`,
          ]),
        ]);

        if (first.kind === "failed") return first;

        // Written once and never regenerated: a second sync has nothing to add.
        const again = await run("npm run sync", project);

        return verdict(again, [
          succeeded(again),
          [
            (await migrationsOf(project)).length === before.length + 1,
            "a second sync wrote another migration",
          ],
          [
            (await textOf(join(project, "migrations", written[0]))) === migration,
            `a second sync rewrote ${written[0]}`,
          ],
        ]);
      },
    ],
    [
      "npm run typecheck, npm run build, node dist/migrate.js",
      ({ project }) =>
        inOrder([
          () => succeeds("npm run typecheck")({ project }),
          () => builds({ project }),
          // The README's "Build and run", on the database a user has by default.
          () => succeeds("node dist/migrate.js")({ project }),
        ]),
    ],
    [
      "npm start: the changed schema is served, and the task outlived this migration too",
      (state) =>
        serving("npm start", state, async (base) => {
          const created = await askAs(
            `${base}/tasks`,
            post({ title: "Read the migration", remarks: "Before running it." }),
          );
          const tasks = await askAs(`${base}/tasks`);

          return {
            expect: [
              [
                created.status === 201 && created.body?.remarks === "Before running it.",
                answered("POST /tasks with the new field", created),
              ],
              [tasks.body?.total === 2, answered("GET /tasks after the second migration", tasks)],
            ],
          };
        }),
    ],
    [
      "npx formation describe, and --json on a run that fails: one JSON document each",
      ({ project, cliVersion }) =>
        inOrder([
          async () => {
            const described = await run("npx formation describe", project);
            const document = parsed(described.stdout);
            const commands = (document?.commands ?? []).map((command) => command.name);

            return verdict(described, [
              succeeded(described),
              oneDocument(described.stdout),
              [
                document?.version === cliVersion,
                `it describes version ${document?.version}, and what was packed is ${cliVersion}`,
              ],
              ...["create", "add", "sync", "generate", "resource"].map((name) => [
                commands.includes(name),
                `it does not describe the ${name} command`,
              ]),
            ]);
          },
          async () => {
            const failing = await run("npx formation add schemas/missing.json --json", project);
            const document = parsed(failing.stdout);

            return verdict(failing, [
              [stoppedWithAnError(failing), `it did not fail: ${failing.how}`],
              oneDocument(failing.stdout),
              [
                document?.ok === false && typeof document?.problem === "string",
                "the document does not say the run failed, and why",
              ],
            ]);
          },
        ]),
    ],
    [
      'remove "openapi" from formation.config.json and npm run sync: still a sound project, no longer described',
      async (state) => {
        const { project } = state;
        const path = join(project, "formation.config.json");
        const config = await jsonOf(path);
        const { openapi: removed, ...server } = config?.server ?? {};

        // What the created project's README says to do to stop serving the
        // description. It is the one change to the config, rather than to a
        // schema, that the journey makes.
        await writeJson(path, { ...config, server });

        return inOrder([
          () =>
            verdict({ cwd: project, output: JSON.stringify(config, null, 2) }, [
              [
                removed !== undefined,
                "the created project's config has no \"openapi\" to remove. This step follows the project's README and has to change with it.",
              ],
            ]),
          () => succeeds("npm run sync")({ project }),
          () => succeeds("npm run typecheck")({ project }),
          () => succeeds("npm test", { timeout: 10 * MINUTE })({ project }),
          () => builds({ project }),
          () =>
            serving("npm start", state, async (base) => {
              const described = await askAs(`${base}/openapi.json`);
              const tasks = await askAs(`${base}/tasks`);

              return {
                expect: [
                  [described.status === 404, answered("GET /openapi.json", described)],
                  [tasks.status === 200, answered("GET /tasks", tasks)],
                ],
              };
            }),
        ]);
      },
    ],
  ];
};

// ---- In containers ---------------------------------------------------------------------
//
// A created project comes with a Dockerfile and a compose file, and the journey
// so far never ran either. Nor did it ever meet a Postgres server: everything
// above runs on the one embedded in the process. These steps build the image
// the project's own Dockerfile describes, run it alone, and then bring the
// project up the way compose.yaml says to, against a real Postgres, and write
// every resource's example through it.
//
// They need a Docker engine that runs Linux containers. On CI that is required,
// and its absence is a failure. On a developer's machine without one the steps
// are skipped, and say so: a check that silently did not run reads as a check
// that passed.

const dockerEngine = () => {
  const asked = spawnSync("docker", ["info", "--format", "{{.OSType}}"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 30 * SECOND,
    // Here and below, one it cannot refuse: see `sh` in clean-room-rust.mjs.
    killSignal: "SIGKILL",
  });

  return asked.status === 0 && asked.stdout.trim() === "linux";
};

/** What stands in for the registry inside a build: the packed packages, in the build's own context. */
const TARBALLS_IN_CONTEXT = ".tarballs";

/** The line of the project's Dockerfile that installs its dependencies. There is one per stage that does. */
const INSTALL_LINE = "RUN if [ -f package-lock.json ]";

/** What a copy of the project for an image leaves behind: what an image build makes for itself. */
const NOT_IN_CONTEXT = ["node_modules", "dist", ".data"];

/**
 * The script that takes every resource's generated example through the API of
 * a server that is already running. TypeScript, run with the project's own
 * tsx, because the examples are the project's own modules: what is written
 * here is whatever `src/app.ts` says the project holds by now.
 *
 *   written   create, read, replace, delete
 *   kept      create, read, replace, and leave the record there
 *   left      a record an earlier run kept is still there
 *
 * Every request carries the headers in `LIFE_HEADERS`, a JSON object, which
 * is what makes it somebody's in a project that asks who is calling. In its
 * environment and not on its command line: a token is a thousand characters
 * that a shell would be handed, and a failure would quote.
 */
const LIFE_SCRIPT = "clean-room-life.ts";

/** What the life script is started with, to send every request as somebody. */
const lifeAs = (somebody) => ({ LIFE_HEADERS: JSON.stringify(somebody) });

const lifeScript = `import assert from "node:assert/strict";

import { examples } from "./src/app";

const base = process.argv[2] ?? "";
const mode = process.argv[3] ?? "written";
const somebody = JSON.parse(process.env.LIFE_HEADERS ?? "{}") as Record<string, string>;

const send = async (method: string, path: string, body?: unknown) => {
  const response = await fetch(base + path, {
    method,
    ...(body === undefined
      ? { headers: somebody }
      : {
          headers: { ...somebody, "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });
  const text = await response.text();
  const read = (): unknown => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  };

  return { status: response.status, body: text === "" ? undefined : read() };
};

const onTheWire = (value: unknown): unknown => JSON.parse(JSON.stringify(value)) as unknown;

const holds = (record: unknown, sent: unknown): void =>
  Object.entries(sent as Record<string, unknown>).forEach(([name, value]) =>
    assert.deepEqual((record as Record<string, unknown>)[name], value, name),
  );

assert.ok(examples.length > 0, "the project publishes no examples to write with");

for (const example of examples) {
  const can = (operation: string): boolean =>
    (example.operations as readonly string[]).includes(operation);
  const at = "/" + example.resource;

  if (mode === "left") {
    const listed = await send("GET", at);

    assert.equal(listed.status, 200, JSON.stringify(listed));
    assert.ok((listed.body as { total: number }).total >= 1, example.resource + ": nothing was kept");
    console.log(example.resource + ": still there");
    continue;
  }

  const created = await send("POST", at, example.bodies.create);

  assert.equal(created.status, 201, JSON.stringify(created));
  holds(created.body, onTheWire(await example.accepted(example.bodies.create)));

  const key = (created.body as Record<string, unknown>)[example.key];
  const one = at + "/" + encodeURIComponent(String(key));

  if (can("read")) assert.deepEqual(await send("GET", one), { status: 200, body: created.body });
  if (can("update")) {
    const replaced = await send("PUT", one, example.bodies.replace);

    assert.equal(replaced.status, 200, JSON.stringify(replaced));
    holds(replaced.body, onTheWire(await example.accepted(example.bodies.replace)));
    if (can("read")) assert.deepEqual(await send("GET", one), { status: 200, body: replaced.body });
  }
  if (mode === "written" && can("delete")) {
    assert.deepEqual(await send("DELETE", one), { status: 204, body: undefined });
    if (can("read")) assert.equal((await send("GET", one)).status, 404);
  }
  console.log(example.resource + ": " + mode);
}
`;

/** Resolves the first answer a URL gives, or the silence it kept until the deadline. */
const answering = async (url, deadline) => {
  const reply = await ask(url);

  if (reply.status !== 0 || Date.now() > deadline) return reply;
  await sleep(500);
  return answering(url, deadline);
};

/** Resolves what a command printed once it prints `wanted`, or the last thing it printed before the deadline. */
const printing = async (command, cwd, wanted, deadline) => {
  const result = await run(command, cwd);

  if (result.stdout.trim() === wanted || Date.now() > deadline) return result;
  await sleep(2 * SECOND);
  return printing(command, cwd, wanted, deadline);
};

/** Each in turn like `inOrder`, and then `after`, whatever happened: what a step started, it removes. */
const inOrderThen = async (thunks, after) => {
  try {
    return await inOrder(thunks);
  } finally {
    await after();
  }
};

const inContainers = (variant) => {
  // Names nobody else on this machine is using: this run's, and this variant's.
  const mark = `formation-clean-room-${variant.name}-${process.pid}`;
  const image = `${mark}:latest`;

  if (!dockerEngine()) {
    const why =
      "no Docker engine that runs Linux containers answered `docker info` on this machine";

    return [
      [
        "docker build, docker run and docker compose up",
        async () =>
          process.env.CI === undefined
            ? {
                kind: "skipped",
                why: `${why}. CI runs these steps; start Docker to run them here.`,
              }
            : {
                kind: "failed",
                why: `${why}, and on CI these steps are not optional: the image and the compose file would go unchecked.`,
              },
      ],
    ];
  }

  // Whatever way this run ends, the image goes with it: a step that fails
  // stops the walk, and the steps after it are the ones that would have
  // removed what it left.
  closing.signal.addEventListener(
    "abort",
    () => spawnSync("docker", ["rmi", "--force", image], { stdio: "ignore", windowsHide: true }),
    { once: true },
  );

  const { signIn } = variant;
  const somebody = signIn.somebody;
  // The stand-in for a provider, where the project checks tokens: a container
  // that serves the keys, on a network of this run's own that the project's
  // container is put on beside it (`serveKeysBeside`). Put on compose's
  // network and the cluster's in their turn, and taken away last, the
  // container before the network: a network with a container on it is one
  // that cannot be removed.
  const standInName = `${mark}-provider`;
  const network = `${mark}-beside`;
  /** Where the keys are, as a container beside the stand-in reaches them. */
  const keysBeside = keysBesideOf(standInName);
  /** The flags that put a container beside the stand-in, where there is one. */
  const BESIDE = signIn.keys ? `--network ${network} ` : "";
  /**
   * Settings, as `docker run` is given them: each by name alone, with its
   * value in the environment `docker` itself is started with. A value is
   * then never a word a shell reads, which a list in JSON is.
   */
  const envFlags = (settings) =>
    Object.keys(settings)
      .map((name) => `--env ${name} `)
      .join("");

  closing.signal.addEventListener(
    "abort",
    () =>
      [
        ["rm", "--force", standInName],
        ["rm", "--force", `${mark}-untold`],
        ["network", "rm", network],
      ].forEach((args) =>
        spawnSync("docker", args, {
          stdio: "ignore",
          windowsHide: true,
          timeout: MINUTE,
          killSignal: "SIGKILL",
        }),
      ),
    { once: true },
  );

  /**
   * The image started with these flags and these settings, which has to stop
   * and say `expected`. A minute, where it should be gone in a moment: one
   * that is still there has started, and is removed so that the next step
   * can have the name.
   */
  const stopsSaying = async ({ context }, flags, settings, expected, how) => {
    const ran = await run(
      `docker run --name ${mark}-untold ${flags}${envFlags(settings)}${image}`,
      context,
      {
        timeout: MINUTE,
        env: settings,
      },
    );

    await run(`docker rm --force ${mark}-untold`, context);

    return verdict(ran, [
      [stoppedWithAnError(ran), `it did not stop with an error, ${how}: ${ran.how}`],
      [ran.output.includes(expected), `it did not say "${expected}", ${how}`],
    ]);
  };

  return [
    [
      "docker build: the project's own Dockerfile makes an image",
      async ({ project, clean, tarballs }) => {
        const context = join(clean, `${variant.name}-image`);
        const dockerfile = await textOf(join(project, "Dockerfile"));
        const stages = dockerfile.split(INSTALL_LINE).length - 1;

        // The project as it stands, without what a build makes for itself,
        // and with the packed packages inside it. That last part is the second
        // concession to nothing being published: a build can only install
        // from what is in its context, and the project's package.json names
        // tarballs outside it. So the context gets a copy of them, the two
        // manifests name the copy, and one line is added to the Dockerfile,
        // before each install, to bring them in. Every other line of the
        // image is the project's.
        await cp(project, context, {
          recursive: true,
          filter: (source) => !NOT_IN_CONTEXT.some((name) => source === join(project, name)),
        });
        await cp(tarballs, join(context, TARBALLS_IN_CONTEXT), { recursive: true });
        await writeFile(
          join(context, "package.json"),
          (await textOf(join(project, "package.json")))
            .split(`${fileSpec(tarballs)}/`)
            .join(`file:./${TARBALLS_IN_CONTEXT}/`),
          "utf8",
        );
        await rm(join(context, "package-lock.json"), { force: true });
        await writeFile(
          join(context, "Dockerfile.clean-room"),
          dockerfile
            .split(INSTALL_LINE)
            .join(`COPY ${TARBALLS_IN_CONTEXT} ./${TARBALLS_IN_CONTEXT}\n${INSTALL_LINE}`),
          "utf8",
        );

        return inOrder([
          () =>
            verdict({ cwd: project, output: dockerfile }, [
              [
                stages === 2,
                `the project's Dockerfile installs dependencies in ${stages} places, where this step knows of two (the build stage and the one that keeps only what runs). Its first line of each is expected to begin \`${INSTALL_LINE}\`. This step follows the template's Dockerfile and has to change with it.`,
              ],
            ]),
          // A lock file like the one a user commits, written for the context's
          // own paths. Nothing is installed here: the build does that.
          () =>
            succeeds("npm install --package-lock-only --no-audit --no-fund")({ project: context }),
          async () => {
            const built = await run(
              `docker build --file Dockerfile.clean-room --tag ${image} .`,
              context,
              { timeout: 15 * MINUTE },
            );

            return verdict(built, [succeeded(built)], { context, image });
          },
        ]);
      },
    ],
    // The image is the program, and is held to what the program is under
    // `npm start`: told nothing of who to believe, it stops and says what it
    // lacks. That is also what somebody sees who runs the README's
    // `docker run` line as it stands.
    ...(asks(signIn)
      ? [
          [
            "docker run, told nothing: it does not start, and says which setting it lacks",
            (state) => stopsSaying(state, "", {}, signIn.untold, "told nothing of who to believe"),
          ],
        ]
      : []),
    ...(signIn.keys
      ? [
          [
            "a provider's keys, served from a container beside the project's: the stand-in for a provider, on a network of this run's own",
            async ({ project, context }) =>
              standIn(
                "the stand-in for a provider, beside the project (scripts/sign-ins.mjs)",
                context,
                await serveKeysBeside({
                  dockerfile: join(project, "Dockerfile"),
                  named: "Dockerfile",
                  name: standInName,
                  network,
                }),
              ),
          ],
          // The half of this that fails shut, and the reason the next step
          // says the host twice. Keys that come over http:// from another
          // machine are keys whoever is on the way can replace with their
          // own, and a program that took them because the address said so
          // would believe anybody.
          [
            "docker run, told of keys in the next container and not that they come unencrypted: it does not start, and says why",
            (state) =>
              stopsSaying(
                state,
                BESIDE,
                signIn.told({ url: keysBeside.url }),
                signIn.unsaid,
                "told to fetch keys over http:// from another machine and nothing more",
              ),
          ],
        ]
      : []),
    [
      `docker run, told ${asks(signIn) ? "who to believe and nothing else" : "nothing"}: it serves, keeps a record, runs as nobody special, ships no tools, is healthy, and stops when asked${signIn.asWhom}`,
      async ({ context }) => {
        const port = await listens(0);
        const base = `http://localhost:${port}`;
        const settings = signIn.told(keysBeside);
        const started = await run(
          `docker run --detach --name ${mark} --publish 127.0.0.1:${port}:${DEFAULT_PORT} ${BESIDE}${envFlags(settings)}${image}`,
          context,
          { env: settings },
        );

        return inOrderThen(
          [
            () => verdict(started, [succeeded(started)]),
            async () => {
              const health = await answering(`${base}/health`, Date.now() + 2 * MINUTE);
              const created = await ask(
                `${base}/tasks`,
                as(somebody, post({ title: "From a container" })),
              );
              const listed = await ask(`${base}/tasks`, as(somebody));
              // Who it takes a caller for, as the image runs.
              const caller = await callerFault(signIn, base, "");
              // And a write from another site, as the image runs: refused.
              const elsewhere = await elsewhereFault(signIn, base, "");
              const logs = await run(`docker logs ${mark}`, context);

              return verdict({ command: started.command, cwd: context, output: logs.output }, [
                [elsewhere === undefined, elsewhere],
                [health.status === 200, answered("GET /health", health)],
                [created.status === 201, answered("POST /tasks", created)],
                [listed.body?.total === 1, answered("GET /tasks", listed)],
                [caller === undefined, caller],
              ]);
            },
            async () => {
              const who = await run(`docker exec ${mark} id -un`, context);

              return verdict(who, [
                succeeded(who),
                [who.stdout.trim() === "node", `the server runs as "${who.stdout.trim()}"`],
              ]);
            },
            async () => {
              // What the Dockerfile says of its last stage: the bundle, what
              // it imports, the migrations, and nothing that only made them.
              const held = await run(`docker exec ${mark} ls -A . node_modules`, context);
              const names = held.stdout.split(/\s+/);
              const tools = ["typescript", "vitest", "esbuild", "tsx", "src", "test"].filter(
                (name) => names.includes(name),
              );

              return verdict(held, [
                succeeded(held),
                [tools.length === 0, `the image that runs still holds ${tools.join(", ")}`],
                [names.includes("migrations"), "the image has no migrations folder"],
              ]);
            },
            async () => {
              const health = await printing(
                `docker inspect --format "{{.State.Health.Status}}" ${mark}`,
                context,
                "healthy",
                Date.now() + 90 * SECOND,
              );

              return verdict(health, [
                [
                  health.stdout.trim() === "healthy",
                  `the image's own health check says "${health.stdout.trim()}"`,
                ],
              ]);
            },
            async () => {
              // SIGTERM, which is what an orchestrator sends. A server that
              // ignores it is killed when the grace period ends, and a killed
              // container has no exit code of 0 to show.
              const stopped = await run(`docker stop --time 20 ${mark}`, context);
              const code = await run(
                `docker inspect --format "{{.State.ExitCode}}" ${mark}`,
                context,
              );

              return verdict(stopped, [
                succeeded(stopped),
                [
                  code.stdout.trim() === "0",
                  `asked to stop, the server ended with exit code ${code.stdout.trim()}: it was killed, or it failed on its way out`,
                ],
              ]);
            },
          ],
          () => run(`docker rm --force --volumes ${mark}`, context),
        );
      },
    ],
    [
      `docker compose up${asks(signIn) ? ", with who to believe said in the shell" : ""}: a real Postgres reached only over a post-quantum key exchange, migrations as a step of their own, every example written through${variant.template === "fullstack" ? ", the page served under its policy and a list handed on through what serves the app" : ""}, and the data still there after down and up${signIn.asWhom}${variant.template === "fullstack" && asks(signIn) ? ", asked directly and through what serves the app" : ""}`,
      async ({ project, context }) => {
        const port = await listens(0);
        const base = `http://localhost:${port}`;
        // A project with a web app has a third thing in its compose file:
        // what serves the app, which is where a browser is pointed.
        const front = hasFront(project);
        const frontPort = front ? await listens(0) : undefined;
        const frontBase = `http://localhost:${frontPort}`;
        const compose = `docker compose --project-name ${mark} --file compose.yaml --file compose.clean-room.yaml`;
        const life = (mode) => async () => {
          const result = await run(`npx tsx ${LIFE_SCRIPT} ${base} ${mode}`, project, {
            env: lifeAs(somebody),
          });

          return verdict(result, [succeeded(result)]);
        };
        // Who to believe is said the way `compose.yaml` says it is handed on:
        // in the shell the command is given from. The file names each setting
        // and gives none a value, so a project that asks who is calling comes
        // up only where they are said. The page's own settings beside them.
        const said = { ...signIn.told(keysBeside), ...signIn.page.said };
        // A provider in the next container, which is what the README says
        // `OIDC_JWKS_UNENCRYPTED` is for: the stand-in is put on the network
        // compose made for the project (its default one, named for the
        // project), under the name it already has, once the project is up,
        // and taken off before the project is taken down, since compose
        // cannot remove a network with a container of somebody else's on
        // it. Nothing is fetched until the first token arrives, so being
        // there by then is being there in time.
        const beside = (verb) =>
          signIn.keys
            ? run(`docker network ${verb} ${mark}_default ${standInName}`, context)
            : Promise.resolve({ code: 0, how: "", output: "" });
        const up = async () => {
          const result = await run(`${compose} up --build --detach`, context, {
            timeout: 15 * MINUTE,
            env: said,
          });
          const joined = result.code === 0 ? await beside("connect") : result;
          const health = await answering(`${base}/health`, Date.now() + 2 * MINUTE);
          const logs = await run(`${compose} logs --no-color`, context);

          return verdict(
            { command: result.command, cwd: context, output: `${joined.output}\n${logs.output}` },
            [
              succeeded(result),
              [
                joined.code === 0,
                `the stand-in for a provider was not put beside the project: ${joined.how}`,
              ],
              [health.status === 200, answered("GET /health", health)],
            ],
          );
        };

        // The same concession as the build's, and one of this step's own: the
        // port, so that two runs on one machine do not meet on 3000.
        await writeFile(
          join(context, "compose.clean-room.yaml"),
          [
            "services:",
            ...["migrate", "api", ...(front ? ["web"] : [])].flatMap((service) => [
              `  ${service}:`,
              "    build:",
              "      context: .",
              "      dockerfile: Dockerfile.clean-room",
              ...(service === "api"
                ? ["    ports: !override", `      - "127.0.0.1:${port}:${DEFAULT_PORT}"`]
                : []),
              ...(service === "web"
                ? ["    ports: !override", `      - "127.0.0.1:${frontPort}:${FRONT_PORT}"`]
                : []),
            ]),
            "",
          ].join("\n"),
          "utf8",
        );
        await writeFile(join(project, LIFE_SCRIPT), lifeScript, "utf8");

        return inOrderThen(
          [
            up,
            async () => {
              const version = await run(
                `${compose} exec -T db psql --username app --tuples-only --no-align --command "show server_version"`,
                context,
              );
              const migrated = await run(`${compose} logs --no-color migrate`, context);
              const major = Number(version.stdout.trim().split(".")[0]);

              return verdict(
                { ...migrated, output: `${version.output}\n${migrated.output}` },
                [
                  succeeded(version),
                  [
                    Number.isInteger(major) && major >= 18,
                    `the database says it is version "${version.stdout.trim()}"`,
                  ],
                  [
                    migrated.output.includes("Applied 0001_"),
                    "the migrate service did not say it applied the first migration",
                  ],
                ],
                {},
                [`the database is PostgreSQL ${version.stdout.trim()}`],
              );
            },
            // What the API and its database send each other is encrypted, and
            // with a key exchange that is post-quantum. Three findings make that
            // more than the API's word. The database lists that exchange and no
            // other. That list is enforced, which is the control: a client
            // offering a classical exchange alone is turned away, so a
            // connection that was made used the other. And the database, asked
            // about the connections it holds from other machines, reports
            // every one as TLS. The API is asked something first, so that it
            // is holding one: its pool lets go of a connection idle for ten
            // seconds. What the two programs say of themselves is checked
            // last, as what a person would read.
            async () => {
              const inDb = (command) => run(`${compose} exec -T db ${command}`, context);
              const handshake = (group) =>
                inDb(
                  `sh -c "echo | openssl s_client -connect 127.0.0.1:5432 -starttls postgres -groups ${group} 2>&1"`,
                );
              const groups = await inDb(
                'psql --username app --tuples-only --no-align --command "show ssl_groups"',
              );
              const classical = await handshake("X25519");
              const hybrid = await handshake(POST_QUANTUM);
              const listed = await ask(`${base}/tasks`, as(somebody));
              const held = await inDb(
                `psql --username app --tuples-only --no-align --command "${CARRIED_AS}"`,
              );
              const [encrypted, connections] = held.stdout.trim().split("|").map(Number);
              const api = await run(`${compose} logs --no-color api`, context);
              const migrated = await run(`${compose} logs --no-color migrate`, context);
              const said = `encrypted in transit (TLSv1.3, ${POST_QUANTUM}: post-quantum)`;

              return verdict({ ...api, output: `${migrated.output}\n${api.output}` }, [
                succeeded(groups),
                [
                  groups.stdout.trim() === POST_QUANTUM,
                  `the database accepts the key exchanges "${groups.stdout.trim()}", and not the post-quantum one alone`,
                ],
                [
                  classical.output.includes("handshake failure"),
                  "the database let in a client that offered a classical key exchange alone, so a connection to it shows nothing",
                ],
                [
                  hybrid.output.includes(`Negotiated TLS1.3 group: ${POST_QUANTUM}`),
                  "the database turned away the post-quantum key exchange it is set to accept",
                ],
                [listed.status === 200, answered("GET /tasks", listed)],
                [
                  connections >= 1 && encrypted === connections,
                  `the database holds ${connections} connections from other machines, and ${encrypted} of them are encrypted: it answered "${held.stdout.trim()}"`,
                ],
                [api.output.includes(said), `the API did not say: ${said}`],
                [migrated.output.includes(said), `the migrate service did not say: ${said}`],
              ]);
            },
            life("written"),
            life("kept"),
            // The app's own way in: what serves it sends the page, under a
            // policy with nothing unsafe in it, and hands `/api` to the
            // server beside it, which answers with what was just written.
            ...(front
              ? [
                  async () => {
                    const health = await answering(`${frontBase}/health`, Date.now() + MINUTE);
                    const page = await fetch(`${frontBase}/`).then(
                      async (response) => ({
                        status: response.status,
                        policy: response.headers.get("content-security-policy") ?? "",
                        text: await response.text(),
                      }),
                      (cause) => ({ status: 0, policy: "", text: String(cause) }),
                    );
                    const listed = await ask(`${frontBase}/api/tasks`, as(somebody));
                    // Who the service takes a caller for, asked directly and
                    // through what serves the app, which hands on what a
                    // request carries: in this project a request from outside
                    // arrives there. And the page, which is what tells a
                    // browser where to sign in.
                    const caller = await callerFault(signIn, base, "");
                    const handedOn = await callerFault(signIn, frontBase, "/api");
                    // A write that a page of another site had a browser
                    // send, as somebody the service lets in. Through what
                    // serves the app, which is where a browser's request
                    // arrives in this project and what has to refuse it:
                    // the service behind is told nothing of where a request
                    // came from. And of the service directly, which refuses
                    // the same by itself.
                    const elsewhere = await elsewhereFault(signIn, frontBase, "/api");
                    const elsewhereDirect = await elsewhereFault(signIn, base, "");
                    const shown = await pageFault(signIn, frontBase);
                    const logs = await run(`${compose} logs --no-color web`, context);

                    return verdict(
                      logs,
                      [
                        [
                          health.status === 200,
                          answered("GET /health, of what serves the app,", health),
                        ],
                        [
                          page.status === 200 && page.text.toLowerCase().includes("<!doctype html"),
                          `what serves the app answered GET / with ${page.status}: ${page.text.slice(0, 200)}`,
                        ],
                        [
                          page.policy.includes("default-src") && !page.policy.includes("unsafe"),
                          `the page came under the policy "${page.policy}"`,
                        ],
                        [
                          listed.status === 200 && listed.body?.total >= 1,
                          answered("GET /api/tasks, through what serves the app,", listed),
                        ],
                        [caller === undefined, caller],
                        [handedOn === undefined, `through what serves the app: ${handedOn}`],
                        [elsewhere === undefined, `through what serves the app: ${elsewhere}`],
                        [elsewhereDirect === undefined, `of the server itself: ${elsewhereDirect}`],
                        [shown === undefined, shown],
                      ],
                      {},
                      // Said, because this runs only where a project has an
                      // app: a step that passed says nothing of what was in it.
                      [
                        `what serves the app sent the page under a policy with nothing unsafe in it, and handed /api/tasks to the server, which listed ${listed.body?.total}`,
                      ],
                    );
                  },
                ]
              : []),
            // Down, without `--volumes`: the containers go and the data
            // stays. The stand-in is taken off compose's network first, and
            // put back on by `up`.
            async () => {
              await beside("disconnect");

              return succeeds(`${compose} down`)({ project: context });
            },
            up,
            life("left"),
            async () => {
              const migrated = await run(`${compose} logs --no-color migrate`, context);

              return verdict(migrated, [
                [
                  migrated.output.includes("Nothing to migrate"),
                  "brought up a second time, the migrate service did not find the database already migrated",
                ],
              ]);
            },
            // A provider inside an organisation answers with a certificate
            // the organisation's own authority signed, and every step above
            // has the keys come unencrypted. Walked here as it is for Rust,
            // by the same code (`authorityInCompose`): the file compose.yaml
            // offers a mount for, in this run's copy of the project, which is
            // where compose is run from. Its ports are this run's already
            // (`compose.clean-room.yaml`), so nothing in the file is ported.
            ...(signIn.keys
              ? [
                  async () =>
                    standIn(
                      "docker compose up, beside a provider whose certificate an authority of its own signed (scripts/sign-ins.mjs)",
                      context,
                      await authorityInCompose({
                        signIn,
                        file: join(context, "compose.yaml"),
                        compose: async (args, env) => {
                          const ran = await run(`${compose} ${args.join(" ")}`, context, {
                            timeout: 10 * MINUTE,
                            env,
                          });

                          return { status: ran.code, said: ran.output };
                        },
                        address: () => base,
                        api: "",
                        standIn: standInName,
                      }),
                    ),
                ]
              : []),
          ],
          async () => {
            await beside("disconnect");
            await run(`${compose} down --volumes --rmi local`, context);
            await rm(join(project, LIFE_SCRIPT), { force: true });
          },
        );
      },
    ],
    [
      // The project on a cluster, deployed with the lines its own files give
      // (deploy/kubernetes/local/kustomization.yaml) and asked from outside.
      //
      // The cluster is real: k3s, a whole Kubernetes in one container, which
      // is what makes this a check and not a reading of YAML. A manifest that
      // is well formed and wrong is the usual kind. The first one tried was
      // that: the image ran as a user given by name, and a cluster told to
      // refuse root cannot tell that such a user is not root.
      `kubectl apply, on a cluster${signIn.keys ? ", once the project as created is refused" : ""}${asks(signIn) ? ", told who to believe as its files say" : ""}: migrated by a Job, two servers behind a Service, every example written through${asks(signIn) ? " as somebody" : ""}, kept while every pod is replaced, the database reached only over a post-quantum key exchange, a second version with a migration deployed over the first and the first again over the second with every request answered meanwhile, both servers evicted and the second held back until the first is replaced, and then the overlay for AWS with a stand-in for what Terraform makes${signIn.behindDoor ? ", with a way in that says certificates are checked, behind a stand-in for the load balancer (scripts/balancer-stand-in.mjs): somebody by their certificate and not by the names they write, nobody under an authority not listed, no answer without a certificate or with another organisation's, and the check turned off and on again by the overlay's three lines with nobody taken for the name they write" : ""}${signIn.keys ? ", told which provider in its own file for AWS, and the page held to naming it" : ""}`,
      async ({ project, context }) => {
        const cluster = `${mark}-k3s`;
        const slug = PROJECT;
        const front = hasFront(project);
        const local = `${slug}:local`;
        const second = `${mark}:second`;
        const archive = join(context, "cluster-images.tar");
        const docker = (command, options) => run(`docker ${command}`, context, options);
        const kubectl = (command, options) => docker(`exec ${cluster} kubectl ${command}`, options);
        // Asked of the project's own namespace, which is where everything
        // of the project's is (deploy/kubernetes/base/namespace.yaml) and is
        // named as the project is. The deploy's own lines are not run with
        // this: they name the namespace themselves, as the file words them,
        // so that a line that forgot to is a line that fails here.
        const ours = (command, options) => kubectl(`--namespace ${slug} ${command}`, options);
        const each = async (commands, runner) =>
          commands.reduce(async (previous, command) => {
            const before = await previous;

            return before !== undefined && before.code !== 0 ? before : runner(command);
          }, Promise.resolve(undefined));
        /**
         * What the cluster holds and what its pods last said, for a failure to
         * be read by, and then what the cluster itself last said.
         *
         * The last is for a cluster that has stopped answering, which has
         * happened on a runner: a wait was stopped at its limit, every line
         * here was then asked of the same cluster and was stopped at its own,
         * and the failure was reported with nothing under it. The cluster's
         * own log is Docker's to give and does not go through the cluster.
         * Each is asked briefly, so that a cluster in that state costs half a
         * minute here and not five for every line.
         */
        /**
         * The cluster's own log: the first errors in it, and then its last lines.
         *
         * Its last forty lines alone were what this gave, and twice on a runner
         * they were forty of the same line: a pod whose sandbox could not be
         * made because the name was held by an earlier attempt. What stopped
         * the first attempt was a thousand lines up and was never printed, so
         * the second failure said no more of its cause than the first had.
         */
        const clusterSaid = async () => {
          const logged = await docker(`logs ${cluster}`, { timeout: 30 * SECOND });
          const lines = logged.output.split("\n");
          const wrong = lines.filter((line) => /^[EF]\d{4} |level=(?:error|fatal)/.test(line));

          return {
            ...logged,
            output: [
              `the first of ${wrong.length} errors in the cluster's log:`,
              ...wrong.slice(0, 25),
              "and its last lines:",
              ...lines.slice(-40),
            ].join("\n"),
          };
        };
        const state = async () =>
          (
            await Promise.all([
              ...[
                "get pods,jobs --output wide",
                `logs job/${slug}-migrate --tail 20`,
                `logs deployment/${slug} --tail 20`,
                ...(front ? [`logs deployment/${slug}-web --tail 20`] : []),
              ].map((command) => ours(command, { timeout: 30 * SECOND })),
              clusterSaid(),
            ])
          )
            .map((result) => result.output)
            .join("\n");
        const held = async (result, expectations) =>
          verdict(
            expectations.every(([holds]) => holds)
              ? result
              : { ...result, output: `${result.output}\n${await state()}` },
            expectations,
          );
        /** The deploy, as the project's own file words it. */
        const deploy = () =>
          each(
            [
              `delete job ${slug}-migrate --namespace ${slug} --ignore-not-found`,
              "apply --kustomize /deploy/kubernetes/local",
              `wait --for=condition=complete job/${slug}-migrate --namespace ${slug} --timeout=240s`,
              `rollout status deployment/${slug} --namespace ${slug} --timeout=240s`,
            ],
            (command) => kubectl(command, { timeout: 6 * MINUTE }),
          );
        /**
         * Waits for a pod of this name to be there and Ready, for so long.
         *
         * For a pod that was deleted a moment ago. `rollout status` of the
         * StatefulSet that owns it can be asked before the StatefulSet has
         * noticed its pod is gone, and then says all is well of a database
         * that is not there yet; what follows is refused a connection.
         * `kubectl wait` asks about the pod itself, and ends at once with
         * NotFound for one that has not been made again yet: so it is asked
         * again for as long as that is its answer.
         */
        const podReady = async (pod, until = Date.now() + 4 * MINUTE) => {
          const waited = await ours(`wait --for=condition=Ready pod/${pod} --timeout=240s`, {
            timeout: 6 * MINUTE,
          });

          if (waited.code === 0 || !/NotFound/.test(waited.output) || Date.now() >= until) {
            return waited;
          }

          await sleep(2 * SECOND);

          return podReady(pod, until);
        };
        /** From this machine, through the Service, on one of the two ports the cluster publishes. */
        const through = async (port) => {
          await docker(
            `exec --detach ${cluster} kubectl port-forward --address 0.0.0.0 service/${slug} ${port}:80 --namespace ${slug}`,
          );

          const mapped = await docker(`port ${cluster} ${port}/tcp`);
          const base = `http://127.0.0.1:${mapped.stdout.trim().split(":").pop()}`;
          const health = await answering(`${base}/health`, Date.now() + MINUTE);

          return { base, health };
        };
        const life = async (base, mode) => {
          const result = await run(`npx tsx ${LIFE_SCRIPT} ${base} ${mode}`, project, {
            env: lifeAs(somebody),
          });

          return held(result, [succeeded(result)]);
        };
        /**
         * What was written, asked for once the database can be reached again.
         *
         * For the moment after the database's pod was replaced. A pod that is
         * Ready is not yet one its Service leads to: the Service's address
         * goes on refusing connections until the cluster has pointed it at
         * the new pod. Seen on CI on 15 December 2026, three seconds after
         * the pod came back: the server's pool was refused at the Service's
         * address (ECONNREFUSED) and the list answered 500, where a run
         * before and the run after it answered 200.
         *
         * That 500 is the server telling the truth about a moment, and is not
         * what this step asks. What it asks is whether the data was kept,
         * and data that was not kept answers 200 with nothing in it, which
         * is never asked again. So a 500 is, for a minute, and a server that
         * still answers one then has failed the step as it would have.
         */
        const lifeOnceReached = async (base, mode, until = Date.now() + MINUTE) => {
          const result = await run(`npx tsx ${LIFE_SCRIPT} ${base} ${mode}`, project, {
            env: lifeAs(somebody),
          });

          if (result.code === 0 || !result.output.includes('"status":500') || Date.now() >= until) {
            return held(result, [succeeded(result)]);
          }

          await sleep(2 * SECOND);

          return lifeOnceReached(base, mode, until);
        };
        /**
         * Where the stand-in for a provider is on the network the cluster's
         * container is on, for a project that checks tokens: asked of Docker
         * each time, once the step that puts it there has. Nothing, for a
         * project that fetches no keys.
         */
        const providerHere = () =>
          signIn.keys ? providerAt({ cluster, standIn: standInName }) : { kind: "at", at: "" };
        /**
         * A rollout's outcome, and then the app asked again where the
         * project has one, as somebody: what serves the app hands on what a
         * request carries, and after a deploy that is a thing to hold again
         * (`clean-room-rust.mjs` asks it after the same deploys).
         */
        const withApp = async (outcome, headers) =>
          outcome.kind === "held" && front ? frontAnswers({ cluster, slug, headers }) : outcome;

        await writeFile(join(project, LIFE_SCRIPT), lifeScript, "utf8");

        return inOrderThen(
          [
            async () => {
              const started = await docker(
                `run --detach --privileged --name ${cluster} --publish 127.0.0.1::30080 --publish 127.0.0.1::30081 --publish 127.0.0.1::${NODE_PORT} ${K3S} server --disable traefik --disable metrics-server`,
              );
              const ready = async (deadline) => {
                const nodes = await kubectl("get nodes");

                if (/ Ready /.test(nodes.stdout) || Date.now() > deadline) return nodes;
                await sleep(1000);
                return ready(deadline);
              };
              const nodes = started.code === 0 ? await ready(Date.now() + 2 * MINUTE) : started;

              return verdict(nodes, [
                succeeded(started),
                [/ Ready /.test(nodes.stdout), "the cluster's node never became ready"],
              ]);
            },
            // The one thing a project that asks who is calling leaves to
            // whoever puts it on a cluster of their own, filled in as its
            // files say to, in the copy the deploy is made from: and for one
            // that checks tokens, the stand-in put where a pod can reach it,
            // and the apply that has to fail while nothing says where the
            // provider is (`besideCluster`, `identityFilledIn`, in
            // `sign-ins.mjs`, which the Rust journey runs too).
            ...(asks(signIn)
              ? [
                  async () => {
                    const beside = signIn.keys
                      ? besideCluster({ cluster, standIn: standInName })
                      : { kind: "at", at: "" };

                    return standIn(
                      "who to believe, filled in for a cluster of one's own (scripts/sign-ins.mjs)",
                      context,
                      beside.kind === "at"
                        ? identityFilledIn({
                            signIn,
                            cluster,
                            deploy: join(context, "deploy"),
                            slug,
                            at: beside.at,
                          })
                        : beside,
                    );
                  },
                ]
              : []),
            // The image the project's Dockerfile built, under the name the
            // files ask for, and the database's, put where the cluster can
            // see them: a cluster does not look in the machine's own Docker.
            async () => {
              const failed = await each(
                [
                  `tag ${image} ${local}`,
                  `save --output "${archive}" ${local} postgres:18`,
                  `cp "${archive}" ${cluster}:/images.tar`,
                  `exec ${cluster} ctr images import /images.tar`,
                  `cp "${join(context, "deploy")}" ${cluster}:/deploy`,
                ],
                (command) => docker(command, { timeout: 10 * MINUTE }),
              );

              return verdict(failed, [succeeded(failed)]);
            },
            // What the overlay adds up to, before any of it is applied:
            // everything in the project's own namespace, that namespace
            // holding its pods to the `restricted` standard, every pod
            // saying what it may use, and no policy letting a pod out to
            // wherever it likes. The cluster below is the judge of the
            // standard itself, and refuses a pod that does not meet it.
            // This names the fault, and holds what a cluster does not
            // refuse: a pod with no limit, a namespace with no labels.
            // `overlay-rules.mjs` says why it reads what is built and not
            // the files.
            async () => {
              const built = await kubectl("kustomize /deploy/kubernetes/local");
              const faults = built.code === 0 ? overlayFaults(built.stdout, { slug }) : [];
              // Who the servers will believe, held to the names this
              // journey's requests are somebody's under (`identityMistold`).
              const where = providerHere();
              const mistold =
                built.code === 0 && where.kind === "at"
                  ? identityMistold(signIn, built.stdout, { slug, at: where.at })
                  : undefined;

              return verdict(built, [
                succeeded(built),
                [
                  faults.length === 0,
                  `the overlay for a cluster of your own builds to something that does not hold: ${faults.join("; ")}`,
                ],
                [where.kind === "at", where.why],
                [mistold === undefined, mistold],
              ]);
            },
            async () => {
              const deployed = await deploy();
              const replicas = await ours(
                `get deployment/${slug} --output "jsonpath={.status.readyReplicas}/{.spec.replicas}"`,
              );

              return held(deployed, [
                succeeded(deployed),
                [
                  replicas.stdout.trim() === "2/2",
                  `the deployment has ${replicas.stdout.trim()} servers ready`,
                ],
              ]);
            },
            async () => {
              const { base, health } = await through(30080);
              // Who the servers take a caller for, through the Service.
              const caller = async () => {
                const fault = await callerFault(signIn, base, "");
                // And a write from another site, as somebody they let in.
                const elsewhere = await elsewhereFault(signIn, base, "");

                return held({ command: `GET ${base}/whoami`, cwd: context, output: "" }, [
                  [fault === undefined, `through the Service: ${fault}`],
                  [elsewhere === undefined, `through the Service: ${elsewhere}`],
                ]);
              };

              return health.status === 200
                ? inOrder([caller, () => life(base, "written"), () => life(base, "kept")])
                : held({ command: `GET ${base}/health`, cwd: context, output: "" }, [
                    [false, answered("GET /health, through the Service,", health)],
                  ]);
            },
            // The app, where the project has one: a second Deployment of the
            // same image, and the only thing the files let reach the server.
            // Asked from inside one of its own pods, because nothing lets a
            // request in to it either, and a forward would arrive inside the
            // pod and so past every policy. What is asked goes the way a
            // browser's request does from there on: to what serves the app,
            // and under `/api` across to the server, over the one path the
            // policies in web.yaml open, on a cluster that enforces them. The
            // list holds what the step above kept. Asked until it answers:
            // the cluster's network takes a moment to learn that a new pod is
            // one the server's policy lets in.
            ...(front
              ? [
                  async () => {
                    const rolled = await ours(
                      `rollout status deployment/${slug}-web --timeout=240s`,
                      { timeout: 6 * MINUTE },
                    );
                    const replicas = await ours(
                      `get deployment/${slug}-web --output "jsonpath={.status.readyReplicas}/{.spec.replicas}"`,
                    );
                    const asked = await printing(
                      `docker exec ${cluster} kubectl --namespace ${slug} exec deployment/${slug}-web -- node -e "${frontAsked(somebody)}"`,
                      context,
                      "ok",
                      Date.now() + 90 * SECOND,
                    );

                    const outcome = await held(asked, [
                      succeeded(rolled),
                      [
                        replicas.stdout.trim() === "2/2",
                        `the app's deployment has ${replicas.stdout.trim()} pods ready`,
                      ],
                      [
                        asked.stdout.trim() === "ok",
                        `asked from one of its own pods, what serves the app said: ${asked.stdout.trim()}`,
                      ],
                    ]);

                    // Said, for the reason the same thing is said under
                    // compose: this runs only where a project has an app.
                    if (outcome.kind !== "passed") return outcome;

                    // The page those pods send, held to naming the provider
                    // the servers were told (`pageShared`).
                    const shared = await pageShared({ signIn, cluster, slug, front });

                    return shared.kind === "held"
                      ? passed({}, [
                          `the app's ${replicas.stdout.trim()} pods are up, and one of them, asked on its own port, sent the page and a list from the server across the cluster's network policy`,
                        ])
                      : standIn(
                          "the page, as a pod of the app's sends it (scripts/sign-ins.mjs)",
                          context,
                          shared,
                        );
                  },
                ]
              : []),
            // What the database says of itself: the one key exchange it
            // accepts, and that every connection it holds from another pod is
            // TLS. Then what the server said, as what a person reads.
            async () => {
              const inDb = (sql) =>
                ours(
                  `exec ${slug}-postgres-0 -- psql --username app --tuples-only --no-align --command "${sql}"`,
                );
              const groups = await inDb("show ssl_groups");
              const carried = await inDb(CARRIED_AS);
              const [encrypted, connections] = carried.stdout.trim().split("|").map(Number);
              const logs = await ours(`logs deployment/${slug}`);
              const said = `encrypted in transit (TLSv1.3, ${POST_QUANTUM}: post-quantum)`;

              return held(logs, [
                [
                  groups.stdout.trim() === POST_QUANTUM,
                  `the cluster's database accepts the key exchanges "${groups.stdout.trim()}", and not the post-quantum one alone`,
                ],
                [
                  connections >= 1 && encrypted === connections,
                  `the cluster's database holds ${connections} connections from other pods, and ${encrypted} of them are encrypted: it answered "${carried.stdout.trim()}"`,
                ],
                [logs.output.includes(said), `the server did not say: ${said}`],
              ]);
            },
            // Every pod replaced, the servers and then the database, and
            // what was written asked for again, through a second forward:
            // the first was to a pod that is now gone.
            async () => {
              const replaced = await each(
                [
                  "delete pod --selector app.kubernetes.io/component=api",
                  `rollout status deployment/${slug} --timeout=240s`,
                  `delete pod ${slug}-postgres-0`,
                  // The pod itself, back and Ready: see `podReady`.
                  () => podReady(`${slug}-postgres-0`),
                  `rollout status statefulset/${slug}-postgres --timeout=240s`,
                ],
                (step) =>
                  typeof step === "function" ? step() : ours(step, { timeout: 6 * MINUTE }),
              );

              if (replaced.code !== 0) return held(replaced, [succeeded(replaced)]);

              const { base, health } = await through(30081);

              return health.status === 200
                ? lifeOnceReached(base, "left")
                : held(replaced, [
                    [false, answered("with every pod replaced, GET /health", health)],
                  ]);
            },
            // And a deploy of what is already deployed changes nothing and says so.
            async () => {
              const again = await deploy();
              const migrated = await ours(`logs job/${slug}-migrate`);

              return held({ ...again, output: `${again.output}\n${migrated.output}` }, [
                succeeded(again),
                [
                  migrated.output.includes("Nothing to migrate"),
                  "deployed a second time, the migrate Job did not find the database already migrated",
                ],
              ]);
            },
            // Shut in: nothing reaches the project's pods that a policy does
            // not let, on a cluster that enforces what the files say.
            // `rollout.mjs` says what is claimed, and why a file that is
            // well formed is not enough.
            async () =>
              standIn(
                "the project's pods shut in: its servers answer from outside only while a policy lets that in, and its database answers its own migrations and not a stranger (scripts/rollout.mjs)",
                context,
                await shutIn({ cluster, slug, path: "/tasks", headers: somebody }),
              ),
            // A second version over the first: a field added to a schema,
            // the migration `sync` writes for it, the image built again, and
            // the deploy lines run with the overlay's tag changed, while the
            // servers are asked without a break from outside the cluster.
            // `rollout.mjs` says what is claimed and why it is its own check.
            async () => {
              const path = join(project, "schemas", "task.json");
              const schema = await jsonOf(path);
              const before = await migrationsOf(project);

              await writeJson(path, {
                ...schema,
                properties: { ...schema?.properties, reviewer: { type: "string", maxLength: 200 } },
              });

              const synced = await run("npm run sync", project);
              const written = (await migrationsOf(project)).filter(
                (name) => !before.includes(name),
              );
              const changed = verdict(synced, [
                succeeded(synced),
                [written.length === 1, `a new field wrote ${written.length} migrations, not one`],
              ]);

              if (changed.kind === "failed") return changed;

              // What a second build is made from: the build's context is a
              // copy of the project (see the step that builds the image).
              await Promise.all(
                ["schemas", "src", "migrations"].map((name) =>
                  cp(join(project, name), join(context, name), { recursive: true }),
                ),
              );

              const built = await run(
                `docker build --file Dockerfile.clean-room --tag ${second} .`,
                context,
                { timeout: 15 * MINUTE },
              );

              if (built.code !== 0) return verdict(built, [succeeded(built)]);

              return standIn(
                "a second version deployed over the first, while the servers are asked from outside (scripts/rollout.mjs)",
                context,
                await withApp(
                  await secondVersion({
                    project: context,
                    cluster,
                    slug,
                    image: second,
                    work: context,
                    path: "/tasks",
                    create: { title: "Review the rollout", reviewer: "Ada" },
                    field: "reviewer",
                    headers: somebody,
                  }),
                  somebody,
                ),
              );
            },
            // And back: the first version deployed again over the second,
            // with the lines and the overlay of the first deploy, on the
            // tables the second version migrated. Nothing undoes a
            // migration, so this is what going back a release is.
            async () =>
              standIn(
                "the first version deployed again over the second, while the servers are asked from outside (scripts/rollout.mjs)",
                context,
                await withApp(
                  await firstVersionAgain({
                    cluster,
                    slug,
                    path: "/tasks",
                    create: { title: "Go back a version", reviewer: "Grace" },
                    field: "reviewer",
                    table: "tasks",
                    column: "reviewer",
                    headers: somebody,
                  }),
                  somebody,
                ),
              ),
            // And the servers taken the way a machine being emptied takes
            // them, through the eviction API: the project's
            // PodDisruptionBudget has to refuse the second until the first
            // has been replaced.
            async () =>
              standIn(
                "both servers evicted, one at a time, while they are asked from outside (scripts/rollout.mjs)",
                context,
                await emptiedOneAtATime({ cluster, slug, path: "/tasks", headers: somebody }),
              ),
            // Last, while the cluster is still there: the project's overlay
            // for AWS, with a stand-in for each thing Terraform would have
            // made. `aws-stand-in.mjs` says what is stood in for and why.
            //
            // Where the project asks who is calling, told there as its files
            // for AWS say to, and asked as somebody by the names a request
            // carries there (`toldOnAws`, in `sign-ins.mjs`): for a
            // certificate, the load balancer's, with the README's made-up
            // ones held to be nobody's. Then the app asked again, and its page
            // held to naming the provider, as after every other deploy.
            async () => {
              const there = toldOnAws({
                signIn,
                cluster,
                standIn: standInName,
                project: context,
              });

              if (there.kind !== "told") {
                return standIn("the overlay for AWS (scripts/sign-ins.mjs)", context, there);
              }

              const walked = await withApp(
                await awsOverlay({
                  project: context,
                  cluster,
                  image,
                  slug,
                  work: context,
                  create: { path: "/tasks", body: { title: "Write the docs" } },
                  fronted: front,
                  ...there.given,
                }),
                there.given.headers,
              );

              return standIn(
                "the overlay for AWS, on that cluster (scripts/aws-stand-in.mjs)",
                context,
                walked.kind === "held"
                  ? await pageShared({ signIn, cluster, slug, front })
                  : walked,
              );
            },
          ],
          async () => {
            await docker(`rm --force --volumes ${cluster}`);
            await docker(`rmi --force ${local} ${second}`);
            await rm(archive, { force: true });
            await rm(join(project, LIFE_SCRIPT), { force: true });
          },
        );
      },
    ],
    [
      // As far as Terraform for a cloud goes with no account in that cloud.
      // The apply itself is done by hand (scripts/prove-aws.mjs).
      "terraform fmt, validate and test: the project's Terraform for AWS, against providers that make nothing",
      async ({ context }) =>
        standIn(
          "terraform fmt, validate and test, in a container (scripts/aws-stand-in.mjs)",
          context,
          terraformChecks({ project: context, cache: PROVIDERS }),
        ),
    ],
  ];
};

// ---- Running it ----------------------------------------------------------------------

/** What was asked for on the command line, or what was wrong with it. */
const request = (argv) => {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        variant: { type: "string" },
        template: { type: "string" },
        auth: { type: "string", default: "none" },
        keep: { type: "boolean", default: false },
      },
    });
    const chosen = variants.filter(
      (variant) =>
        (values.variant === undefined || variant.name === values.variant) &&
        (values.template === undefined || variant.template === values.template),
    );
    const asked = [
      ...(values.variant === undefined ? [] : [`variant "${values.variant}"`]),
      ...(values.template === undefined ? [] : [`template "${values.template}"`]),
    ].join(" of ");
    const signIn = Object.hasOwn(SIGN_INS, values.auth) ? SIGN_INS[values.auth] : undefined;
    const walked = chosen.filter((variant) => signIn?.variants.includes(variant.name));
    // A variant named is walked as asked or refused. A template named, or
    // none, stands for the variants of it the way is walked for, which for
    // the service with a sign-in is one of its three (`SIGN_INS`): so
    // `--template service --auth oidc` is the service as `--auth oidc` makes
    // it, and is refused only where none of its variants is walked that way.
    const unwalked =
      values.variant === undefined && walked.length > 0
        ? []
        : chosen.filter((variant) => !walked.includes(variant));

    if (chosen.length === 0) {
      return {
        kind: "usage",
        message: `There is no ${asked}. There are: ${variants.map((variant) => `${variant.name} (${variant.template})`).join(", ")}.`,
      };
    }
    if (signIn === undefined) {
      return {
        kind: "usage",
        message: `--auth ${values.auth} is not one this walks. It walks: ${Object.keys(SIGN_INS).join(", ")}.`,
      };
    }
    if (unwalked.length > 0) {
      return {
        kind: "usage",
        message: `--auth ${values.auth} is not walked for ${unwalked.map((variant) => variant.name).join(", ")}. It is walked for: ${signIn.variants.join(", ")}.`,
      };
    }

    // Each variant as created this way: under a name of its own where it
    // asks, so that what it leaves on the machine (images, containers, the
    // temp folder's directories) is never taken for the variant created
    // with no sign-in.
    return {
      kind: "run",
      variants: walked.map((variant) => {
        if (values.auth === "none") return { ...variant, auth: "none", signIn };

        const name = `${variant.name}-${values.auth}`;
        const data = Object.hasOwn(CACHED, name) ? CACHED[name] : undefined;

        return {
          ...variant,
          name,
          typed: `${variant.typed} --auth ${values.auth}${data === undefined ? "" : ` --data ${data}`}`,
          auth: values.auth,
          ...(data === undefined ? {} : { data }),
          signIn,
        };
      }),
      keep: values.keep,
    };
  } catch (cause) {
    return { kind: "usage", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

const indented = (text) =>
  text
    .trimEnd()
    .split("\n")
    .map((line) => `  | ${line}`)
    .join("\n");

/** Prints how the run ended and where what it made is now. Returns the exit code. */
const report = ({ outcome, interrupted }, names, where) => {
  // No `default`: a new kind of outcome has to say how it is reported.
  switch (outcome.kind) {
    case "passed":
      console.log(
        `\nclean room: ${names.join(" and ")} walked the documented journey from what would be published.`,
      );
      console.log(where);
      return 0;
    case "failed":
      // Ctrl+C ends whatever was running, which then looks like a failed step.
      console.error(`\n${interrupted ? "INTERRUPTED" : "FAILED"}  ${outcome.step}\n`);
      failureNoted(
        outcome.step,
        [outcome.why, outcome.command, outcome.output]
          .filter((part) => part !== undefined && String(part).trim() !== "")
          .join("\n\n"),
      );
      console.error(`  why      ${outcome.why}`);
      if (outcome.command !== undefined) console.error(`  command  ${outcome.command}`);
      if (outcome.cwd !== undefined) console.error(`  in       ${outcome.cwd}`);
      if (outcome.output !== undefined && outcome.output.trim() !== "") {
        console.error(`\n  what it printed:\n${indented(outcome.output)}`);
      }
      console.error(`\n${where}`);
      return 1;
  }
};

const main = async (asked) => {
  // `realpath`, because the temp folder is often reached through a link or a
  // short name, and it is compared with where the repository really is.
  const clean = await realpath(await mkdtemp(join(tmpdir(), "formation-clean-room-")));

  const everything = async () => {
    console.log("clean room: a created project, from what would be published\n");

    const prepared = await walk("getting ready", prepare, { clean });
    const outcome = await asked.variants.reduce(async (previous, variant) => {
      const before = await previous;

      if (before.kind === "failed") return before;

      console.log(`\n${variant.name}`);

      const walked = await walk(
        variant.name,
        [...journey(variant), ...inContainers(variant)],
        before.carry,
      );

      // Each variant starts from what was prepared, not from where the last one ended.
      return walked.kind === "failed" ? walked : before;
    }, Promise.resolve(prepared));

    // Read before the tidying below aborts on purpose.
    return { outcome, interrupted: closing.signal.aborted };
  };

  /** Stops whatever is still running and removes what was made. Resolves where that leaves it. */
  const tidied = async () => {
    // Processes first: Windows will not remove a folder one is standing in.
    closing.abort();
    // Not in the temp folder, so not removed with it. Where there is no
    // Docker there is no volume, and this says nothing either way.
    // Given a time to answer in: a Docker that is installed and does not
    // answer keeps its own command line waiting for good, and this is the
    // last thing a run does on every way out.
    spawnSync("docker", ["volume", "rm", "--force", PROVIDERS], {
      stdio: "ignore",
      windowsHide: true,
      timeout: 30 * SECOND,
      killSignal: "SIGKILL",
    });

    return asked.keep
      ? `Everything it made is kept in ${clean}`
      : rm(clean, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }).then(
          () => `Everything it made was in ${clean} and has been removed. Pass --keep to keep it.`,
          (cause) => `Everything it made is in ${clean}, which could not be removed: ${cause}`,
        );
  };

  // On success and on failure alike, and also when this script itself is at
  // fault: nothing it started or wrote is left behind by any way out.
  const result = await everything().catch(async (cause) => {
    await tidied();
    throw cause;
  });

  return report(
    result,
    asked.variants.map((variant) => variant.name),
    await tidied(),
  );
};

const asked = request(process.argv.slice(2));

// No `default`: a new kind of request has to say what it does.
switch (asked.kind) {
  case "usage":
    console.error(`${asked.message}\n${USAGE}`);
    process.exitCode = 2;
    break;
  case "run":
    process.exitCode = await main(asked);
    break;
}
