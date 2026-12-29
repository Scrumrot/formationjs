import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";

import { onTestFinished } from "vitest";

import type { Viewer } from "../src/web/pages";

import { caller } from "./caller";

// The project's service, for the tests of the app that need one: the program
// `cargo build` leaves in the crate this package is in front of, started for
// as long as one test runs.
//
// The real one and not something that stands where it would be. The app and
// the service are written in two languages and meet at nothing but HTTP, so a
// stand-in written here would be a second account of what the service
// answers, kept by hand and wrong the day a schema changes. What is started
// is what `cargo run` starts, keeping its records in memory: no database, and
// every test begins with none.
//
// Who the tests call it as is not said here. A service that asks who is
// calling does not start until it is told how to find out, and what it is
// told, and what a request then carries to be somebody's, differ with the way
// the project asks. That is `./caller.ts`, which is the one file of these
// that is written for the project's `"auth"`. This file starts the service
// with whatever that one says, and with nothing else about who is calling.
//
// So the service has to have been built, and a test that finds it has not
// been says so and fails. It does not build it: a compiler started by a test
// run is minutes somebody did not ask for, inside a test's thirty seconds.
//
//   cargo build      # in the folder above this one, then `npm test` here

/**
 * The project's root: the crate, one folder up from this package. From where
 * this file is, as Node says it, and not from a URL: the tests that draw the
 * app run in a browser's document, where this module's own address is not
 * one of a file.
 */
const ROOT = resolve(import.meta.dirname, "..", "..");

/** The program's name, which is the crate's (`name`, in `Cargo.toml`). */
const PROGRAM = "golden-app-axum-single-client-certificate";

/**
 * Where cargo puts what it builds: `target` in the crate, unless
 * `CARGO_TARGET_DIR` says otherwise, which is cargo's own setting and is
 * read as cargo reads it, from the folder cargo is run in. One that is there
 * and empty is unset.
 *
 * It is the one thing read. Cargo can be told where to build in other ways
 * (`build.target-dir` in a cargo config, a workspace above this crate, a
 * `--target` that puts a folder of its own in between), and finding those
 * out is asking cargo, which this does not start. Whoever builds that way
 * says where with `CARGO_TARGET_DIR`, for the test run: the folder that
 * holds `debug/`. The sentence a test fails with says the same.
 */
const TARGET = resolve(ROOT, process.env["CARGO_TARGET_DIR"] || "target");

/** The built program, as `cargo build` names it on this machine. */
export const BUILT = join(
  TARGET,
  "debug",
  `${PROGRAM}${process.platform === "win32" ? ".exe" : ""}`,
);

/**
 * How long the program is given to say where it listens. It says so in well
 * under a second. This is short of a test's own time (`vitest.config.ts`),
 * so that a program that never says it fails a test with a sentence and not
 * with the test's time running out, which names nothing.
 */
const STARTS_WITHIN = 15_000;

/**
 * How long the program is given to end once it is asked to, before it is
 * ended without being asked. It ends at once; this is for one that does not,
 * which would otherwise hold a test until the test's own time ran out, and
 * be left running after it.
 */
export const STOPS_WITHIN = 3_000;

/** How many times the program is started before a test is told it cannot be. */
const TRIES = 5;

/** How long is waited between two of them. */
const BETWEEN_TRIES = 500;

/**
 * What the system says of a program that is there and that it will not run
 * just now. One that `cargo build` wrote a moment ago can be held, for that
 * moment, by whatever scans new programs on the machine, or by the linker
 * that has not let go of it: Windows then answers `EBUSY`, `EPERM`, `EACCES`
 * or with nothing it has a word for (`UNKNOWN`), and Linux `ETXTBSY`. None of
 * that is the service's doing, so the start is tried again, a few times and
 * briefly. A program that is not there is `ENOENT`, which waiting does not
 * change, and is said at once.
 *
 * Two of these are also what a file that is no program gets, for good
 * (`UNKNOWN` on Windows, `EACCES` elsewhere). That is told apart from being
 * held only by trying again, which is what the two seconds are.
 */
const HELD: readonly string[] = ["EBUSY", "EPERM", "EACCES", "UNKNOWN", "ETXTBSY"];

export type Service =
  | Readonly<{
      kind: "listening";
      /** Where it is, with no slash at the end. */
      url: string;
      /**
       * What it has said about itself so far, a line at a time: its standard
       * error, which is where it says why it took a caller for nobody.
       */
      said: () => readonly string[];
      /** Ends it, and resolves when it has ended. */
      stop: () => Promise<void>;
    }>
  /** It is not there to start, or it did not come up: `why` is the sentence a test fails with. */
  | Readonly<{ kind: "not-started"; why: string }>;

/** One start: a service, or a program the system would not run just now. */
type Attempt = Service | Readonly<{ kind: "held"; why: string }>;

/** The settings this hands the service, whatever the shell that runs the tests holds under their names. */
const SET = { PORT: "0", HOST: "127.0.0.1", DRAIN_SECONDS: "0" };

/**
 * The ones it takes away, so that the service has what unset is: no
 * database, thirty seconds for a request, and what it says of itself written
 * as text.
 */
const TAKEN_AWAY = [
  "DATABASE_URL",
  "DATABASE_PASSWORD_FILE",
  "REQUEST_TIMEOUT_SECONDS",
  "LOG_FORMAT",
];

/**
 * And every setting about who is calling, by how its name begins: the ones a
 * service that checks tokens reads, and the ones a service that goes by a
 * certificate does (`src/auth.rs` lists them). A test says each of those or
 * it is not said: one left in a shell from running the service by hand would
 * be a provider the tests do not sign tokens with, or a header they do not
 * send, and every test would fail for a reason that is in nobody's files.
 *
 * And the two about the built app (`src/web.rs`), for the same reason and a
 * worse outcome. Told where a built app is, the program is the whole site:
 * the API moves under /api, and a test that asks it for a resource at the
 * root is answered with a page. So `WEB_ROOT` left in a shell from running
 * the site by hand is not handed on. The one test that is about the site
 * says it (`./in-one.test.tsx`).
 */
const TAKEN_AWAY_BY_START = ["OIDC_", "CLIENT_CERT_", "WEB_"];

/**
 * Whether a name, in any case of letters, is one of this file's own: set
 * here or taken away here, and so not a shell's to say and not a test's.
 */
const settled = (name: string): boolean =>
  [...Object.keys(SET), ...TAKEN_AWAY].includes(name.toUpperCase());

/** Whether a name, in any case of letters, is one the shell's value of is not handed on. */
const takenAway = (name: string): boolean =>
  settled(name) || TAKEN_AWAY_BY_START.some((start) => name.toUpperCase().startsWith(start));

/**
 * What the service is started with: what this process has, but for every
 * setting the service reads, and then what a test says of who is calling
 * (`told`), which is nothing unless it says.
 *
 * Every setting it reads: the seven named above, the ones about who is
 * calling, and the ones about the built app (`src/main.rs` lists the first,
 * `src/auth.rs` the second, `src/web.rs` the last). So what a
 * test sees is the service as these files start it, and nothing of the shell
 * the tests happen to be run from. Each is something a shell is left holding
 * after the service was run by hand, and each would change what a test sees:
 *
 * - `PORT=0` asks the system for any free port, and `HOST` keeps it to this
 *   machine.
 * - `DATABASE_URL` is taken away: these are tests of the app, and must not
 *   write to somebody's database.
 * - `DATABASE_PASSWORD_FILE` is taken away with it. A password for a
 *   database the service is not told of is something it refuses to start
 *   over, so one left in a shell would stop every test before it began.
 * - `DRAIN_SECONDS` is 0, which is what unset is: a service told to stop
 *   goes on answering for that long first, where the system has a way of
 *   telling it (everywhere but Windows), so every test would wait that long
 *   at its end.
 * - `REQUEST_TIMEOUT_SECONDS` is taken away: a short one answers 408 to a
 *   request a test expected an answer to, and one that is no number stops
 *   the service before it starts.
 * - `LOG_FORMAT` is taken away: what the service says of itself is read here
 *   a line at a time (`said`), and as JSON a line is not the sentence a test
 *   looks for.
 *
 * Nothing else the shell holds is read by the service (`cargo test` reads
 * `TEST_DATABASE_URL`, and the program does not), so the rest is handed on
 * as it is: the system needs some of it to start a program at all.
 *
 * Each name is gone in any case of letters. Windows does not tell
 * `database_url` from `DATABASE_URL`, so a name taken out only as it is
 * spelled here is still handed on under another spelling, and the service
 * reads it.
 *
 * And the seven are not a test's to say either. They are taken out of `told`
 * as they are out of the shell, under any spelling, before the three that
 * are set are written: what a test says is who is calling, and never where
 * the service listens, how long it gives a request, or what it stores in.
 */
export const environmentFor = (
  inherited: Readonly<Record<string, string | undefined>>,
  told: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string | undefined>> => ({
  ...Object.fromEntries(Object.entries(inherited).filter(([name]) => !takenAway(name))),
  ...Object.fromEntries(Object.entries(told).filter(([name]) => !settled(name))),
  ...SET,
});

/** The system's word for why something could not be started (`EBUSY`), where it has one. */
const codeOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : "";

/** What a start that failed is: to be tried again, or said. */
const unstarted = (program: string, cause: unknown): Attempt => ({
  kind: HELD.includes(codeOf(cause)) ? "held" : "not-started",
  why: `${program} could not be started: ${String(cause)}`,
});

/** The program as a process of its own, with what it prints kept for this one to read. */
const begun = (program: string, args: readonly string[], told: Readonly<Record<string, string>>) =>
  spawn(program, [...args], {
    cwd: ROOT,
    env: environmentFor(process.env, told),
    stdio: ["ignore", "pipe", "pipe"],
  });

/**
 * The program, started once. The first line it prints says where it listens
 * (`Listening on http://localhost:<port> ...`, in `src/main.rs`): that line
 * is the one thing read here, and it is the line the program promises to
 * scripts.
 */
const startedOnce = (
  program: string,
  args: readonly string[],
  told: Readonly<Record<string, string>>,
): Promise<Attempt> =>
  new Promise((settle) => {
    // Starting it fails in two ways, and which is the system's choice: an
    // event later (a program that is not there, and everything on Linux), or
    // an exception here and now (on Windows, a program that is held). Both
    // are the same answer.
    const spawned = ((): ReturnType<typeof begun> | Readonly<{ failed: unknown }> => {
      try {
        return begun(program, args, told);
      } catch (cause) {
        return { failed: cause };
      }
    })();

    if ("failed" in spawned) return settle(unstarted(program, spawned.failed));

    const child = spawned;
    // What it said on standard error, which is where it says why it would
    // not start and, once it is up, whatever it says about itself. Gathered
    // in place: it is what a stream's listener saw, which nothing returns.
    const complained: string[] = [];
    // If this process ends while the program runs, the program ends with it:
    // a run that is stopped halfway (a failed assertion that ends the run, a
    // `process.exit`) never reaches the end of its test, where it would have
    // been stopped. Left running, it is a program nobody is watching, on a
    // port nobody will ask, and where a running program's file cannot be
    // written over, the file the next `cargo build` has to write. Without
    // asking: a process that is ending cannot wait for an answer.
    //
    // This runs when the process ends on its own, an error nothing caught
    // included. One that is killed outright (`kill -9`) runs nothing. On
    // Windows the program is ended with it all the same, by the system:
    // Node starts what it starts in a job that ends when Node does. Anywhere
    // else it is left behind, and is ended by hand, by its name.
    const withThisProcess = (): void => {
      child.kill("SIGKILL");
    };
    const ended = new Promise<void>((exited) =>
      child.once("exit", () => {
        process.removeListener("exit", withThisProcess);
        exited();
      }),
    );
    // Asked first, and not asked a second time: after `STOPS_WITHIN` it is
    // ended where it stands. The timer does not keep a process alive that
    // has nothing else to wait for, and is put away once the program ends.
    const stop = (): Promise<void> => {
      const patience = setTimeout(() => child.kill("SIGKILL"), STOPS_WITHIN);

      patience.unref();
      child.kill();

      return ended.then(() => clearTimeout(patience));
    };
    // Said before it is stopped: stopping it ends it, and its ending has a
    // sentence of its own below, which would otherwise be the one heard.
    const waited = setTimeout(() => {
      settle({
        kind: "not-started",
        why: `${program} did not say where it listens in ${STARTS_WITHIN / 1000} seconds, and was stopped. Its first line is "Listening on http://localhost:<port>", which this reads the port from (test/service.ts).`,
      });
      void stop();
    }, STARTS_WITHIN);

    process.once("exit", withThisProcess);
    createInterface({ input: child.stderr }).on("line", (line) => complained.push(line));
    // Every line is read for as long as it runs, and not only the first: the
    // program prints an entry for each record a test changes, and one that
    // nobody reads from fills its pipe and stops.
    createInterface({ input: child.stdout }).on("line", (line) => {
      const port = /^Listening on http:\/\/localhost:(\d+)/.exec(line)?.[1];

      if (port !== undefined) {
        clearTimeout(waited);
        settle({
          kind: "listening",
          url: `http://127.0.0.1:${port}`,
          // A copy, as it stands when asked: the list goes on growing.
          said: () => [...complained],
          stop,
        });
      }
    });
    child.once("error", (cause) => {
      clearTimeout(waited);
      process.removeListener("exit", withThisProcess);
      settle(unstarted(program, cause));
    });
    // Settling twice is settling once: after it has said where it listens,
    // its ending is the test's own doing and changes nothing here.
    child.once("exit", (code) => {
      clearTimeout(waited);
      settle({
        kind: "not-started",
        why: `${program} ended before it said where it listens (it exited with ${code ?? "a signal"}): ${complained.join(" ") || "it said nothing."}`,
      });
    });
  });

/**
 * The service, started, on a port of its own on this machine alone, with no
 * database (`environmentFor` says what it is handed).
 *
 * `program` is the one cargo built unless a test of this file says another,
 * and `args` are for such a test alone: the service takes none. `told` is
 * what it is told of who is calling, as settings by name: nothing, unless
 * the caller says (`servedWith`).
 */
export const startService = async (
  program: string = BUILT,
  args: readonly string[] = [],
  tries: number = TRIES,
  told: Readonly<Record<string, string>> = {},
): Promise<Service> => {
  if (!existsSync(program)) {
    return {
      kind: "not-started",
      // Which file, exactly, and the one setting that changes which: somebody
      // who has built the service, into a folder this does not look in, is
      // otherwise told to build it for ever.
      why: `There is no ${program}. The app's tests ask the project's real service, which is the program cargo builds: run "cargo build" in ${ROOT} first. That file is the only place this looks: \`debug/\` in ${TARGET}, which is the crate's \`target\` unless CARGO_TARGET_DIR names another folder. If cargo builds somewhere else here (a \`build.target-dir\` in a cargo config, a workspace above the crate, a \`--target\`), run the tests with CARGO_TARGET_DIR set to the folder that holds \`debug/\` (test/service.ts).`,
    };
  }

  const attempt = await startedOnce(program, args, told);

  if (attempt.kind !== "held") return attempt;

  if (tries <= 1) {
    return {
      kind: "not-started",
      why: `${attempt.why}. It is there, and the system would not run it, ${TRIES} times over ${((TRIES - 1) * BETWEEN_TRIES) / 1000} seconds. Something may be holding the file (a scanner of new programs, a build still writing it), or it is not a program this machine runs.`,
    };
  }

  await new Promise<void>((later) => setTimeout(later, BETWEEN_TRIES));

  return startService(program, args, tries - 1, told);
};

export type Running = Readonly<{
  /** Where the service is, with no slash at the end. */
  url: string;
  /**
   * What it has said about itself so far, a line at a time. It writes them
   * as it goes and not before it answers, so a line about a request may
   * come a moment after the request's answer.
   */
  said: () => readonly string[];
}>;

/**
 * The service, listening for as long as one test runs, told this of who is
 * calling and nothing else. Answers with where. A service that is not
 * there, or did not come up, fails the test with the sentence that says
 * which: for one that asks who is calling and was not told how to find out,
 * that sentence is the service's own, which names the setting it missed.
 *
 * For a test that is about who is calling, or about the program serving
 * the app as well (`WEB_ROOT`), and says so itself. Every other test asks
 * for `served`.
 */
export const servedWith = async (told: Readonly<Record<string, string>>): Promise<Running> => {
  const service = await startService(BUILT, [], TRIES, told);

  if (service.kind === "not-started") throw new Error(service.why);

  onTestFinished(() => service.stop());

  return { url: service.url, said: service.said };
};

/**
 * What formation.config.json says, as far as a test of the app reads it. Read
 * without the mark some editors begin a file with (U+FEFF): formation takes
 * it off the same file, and `JSON.parse` refuses it.
 */
const CONFIG = JSON.parse(
  readFileSync(join(ROOT, "formation.config.json"), "utf8").replace(/^\uFEFF/, ""),
) as Readonly<{
  server: Readonly<{ out: string; app?: string }>;
  resources?: readonly Readonly<{ access?: Readonly<Record<string, unknown>> }>[];
}>;

/**
 * Every role a rule in formation.config.json names, each once. It is what
 * the service goes by (`ROLES`, in the module formation generates for it,
 * is this list), read here from the file both halves are generated from.
 * None, in a project whose rules name no role, which is how one is created.
 */
export const ROLES: readonly string[] = [
  ...new Set(
    (CONFIG.resources ?? [])
      .flatMap((resource) => Object.values(resource.access ?? {}))
      .flatMap((rule) =>
        Array.isArray(rule) ? rule.filter((role): role is string => typeof role === "string") : [],
      ),
  ),
];

export type Served = Readonly<{
  /** Where the service is, with no slash at the end. */
  url: string;
  /**
   * Who the service takes the tests' caller for, as the app is told it:
   * somebody who holds every role the project's rules name, where the
   * project asks who is calling, and nobody in particular where it does not.
   */
  viewer: Viewer;
  /** Sends a request as that caller, with whatever says so (`./caller.ts`). */
  fetch: typeof fetch;
}>;

/**
 * The service, listening for as long as one test runs, and somebody to call
 * it as: started with what `./caller.ts` says it has to be told to know
 * them. So what these tests are about is the app, and not who was let in.
 */
export const served = async (): Promise<Served> => {
  const known = await caller(ROLES);

  return {
    url: (await servedWith(known.settings)).url,
    viewer: known.viewer,
    fetch: known.fetch,
  };
};

/** What formation.config.json says of the service's side: where each resource's half is, and the module that lists them. */
const SERVER = CONFIG.server;

/** Where the service's half of each resource is: `"out"` under `"server"`. */
const RESOURCES = join(ROOT, SERVER.out);

/** The generated module that lists every resource the service has: `"app"` under `"server"` (`src/app.rs`). */
const APP = join(ROOT, SERVER.app ?? "");

export type Example =
  /** A body that creates one record of the resource, as the service's own example has it. */
  | Readonly<{ kind: "found"; create: unknown }>
  /** The resource has no generated example: its schema did not say enough to make one. */
  | Readonly<{ kind: "none" }>
  /** There should be an example and this could not find or read it: `why` is the sentence a test fails with. */
  | Readonly<{ kind: "unread"; why: string }>;

/** What the service's own module says of its resources, as far as a test of the app needs it. */
type Listed =
  | Readonly<{
      kind: "listed";
      /** The path of every resource it serves, with no slash: `purchase-orders`. */
      served: readonly string[];
      /** The folder that holds the example of each that has one, by that path: `purchase_orders`. */
      examples: Readonly<Record<string, string>>;
    }>
  | Readonly<{ kind: "unread"; why: string }>;

/**
 * Which folder holds which resource, read from where the service says it.
 *
 * A resource has two names. The app's pages and the service's routes go by
 * its path (`/purchase-orders`). Its folder on the service's side is a Rust
 * module, which cannot be called that: it is `purchase_orders`, and the rule
 * that makes one of the other is formation's, with cases of its own (a name
 * that starts with a digit, a word Rust keeps). That rule is not written a
 * second time here. The module formation generates for the service's own
 * tests already pairs the two, for every resource: `RESOURCES` there is
 * every path served, and `examples()` names, for each resource that has an
 * example, the module that makes it and the path it is for. Both are read
 * from that file, as text.
 *
 * That leans on how the file is written, as reading an example does. So what
 * cannot be read is said, and never taken for a project with no examples:
 * the file names an example module once for each (`::example::`), and
 * anything but as many pairs read as there are of those is a failure.
 */
const listed = (): Listed => {
  if (SERVER.app === undefined || !existsSync(APP)) {
    return {
      kind: "unread",
      why: `There is no ${SERVER.app === undefined ? '"app" under "server" in formation.config.json' : APP}, which is the module formation lists the service's resources in, and where test/service.ts reads which folder holds the example of which.`,
    };
  }

  const text = readFileSync(APP, "utf8");
  const served = /pub const RESOURCES: \[&str; \d+\] = \[([^\]]*)\];/.exec(text)?.[1];
  const pairs = [
    ...text.matchAll(
      /let example\s*=\s*([\w:]+)::example::\w+\(\);\s*ResourceExample \{\s*resource: "([^"]*)"/g,
    ),
  ].map(([, module = "", path = ""]) => [path, module.split("::").at(-1) ?? ""] as const);

  return served === undefined || pairs.length !== text.split("::example::").length - 1
    ? {
        kind: "unread",
        why: `${APP} does not say which resources the service has in the way test/service.ts reads it: \`pub const RESOURCES: [&str; n] = [...]\`, and in \`examples()\` a \`let example = <module>::example::<function>();\` followed by \`ResourceExample { resource: "<path>"\` for each. Has the file been rewritten? Read the two some other way there.`,
      }
    : {
        kind: "listed",
        served: [...served.matchAll(/"([^"]*)"/g)].map(([, path = ""]) => path),
        examples: Object.fromEntries(pairs),
      };
};

const LISTED = listed();

/**
 * How many examples the service's side holds, counted as files and not as
 * `listed` reads them: every folder under the resources' that has an
 * `example.rs`. It is what a test holds the reading above to. A project with
 * examples on disk, and pages, and not one page matched to an example, is a
 * reading that has gone wrong and not a project with nothing to try.
 */
export const examplesHeld = (): readonly string[] =>
  existsSync(RESOURCES)
    ? readdirSync(RESOURCES, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => join(RESOURCES, entry.name, "example.rs"))
        .filter((file) => existsSync(file))
    : [];

/**
 * Every example the service's own module names, as the path of its resource
 * and the file it is in. What `exampleOf` answers from, said whole, so that
 * a test can hold each page to it: a page whose resource is here and that
 * was handed no example was looked for under the wrong name.
 */
export const examplesListed = (): readonly Readonly<{ path: string; file: string }>[] =>
  LISTED.kind === "unread"
    ? []
    : Object.entries(LISTED.examples).map(([path, folder]) => ({
        path,
        file: join(RESOURCES, folder, "example.rs"),
      }));

/**
 * The example of one resource, by its path with no slash (`purchase-orders`),
 * which is what its page is at.
 *
 * formation writes each resource an example of itself, made from its schema
 * and written again with it: a body the service accepts, as the schema
 * stands now. It is written on the service's side only, in Rust
 * (`src/resources/<module>/example.rs`), where the crate's own tests use it.
 * What a test of the app needs of it is the JSON, and the JSON is in that
 * file as text, under `CREATE`. So it is read from there, as text, and
 * nothing is kept here that a schema's next change would make wrong.
 *
 * `none` is a resource the service has and has no example for. Everything
 * else that is not an example read is `unread`, and a test fails on it: a
 * page for something the service does not serve, an example the service
 * names in a file that is not there, a file with no such text. A resource
 * passed over in silence is one no test tries, with every test passing.
 */
export const exampleOf = (resource: string): Example => {
  if (LISTED.kind === "unread") return LISTED;

  if (!LISTED.served.includes(resource)) {
    return {
      kind: "unread",
      why: `The app has a page at /${resource}, and the service has no resource there: \`RESOURCES\` in ${APP} is ${JSON.stringify(LISTED.served)}. Run \`formation sync\`, or say in test/service.ts which resource that page is of.`,
    };
  }

  const folder = LISTED.examples[resource];

  if (folder === undefined) return { kind: "none" };

  const file = join(RESOURCES, folder, "example.rs");

  if (!existsSync(file)) {
    return {
      kind: "unread",
      why: `${APP} makes the example of /${resource} in the module \`${folder}\`, and there is no ${file}.`,
    };
  }

  // A raw string, in as many `#` as it takes to hold what is in it.
  const body = /const CREATE: &str = r(#+)"([\s\S]*?)"\1;/.exec(readFileSync(file, "utf8"))?.[2];

  try {
    return body === undefined
      ? {
          kind: "unread",
          why: `${file} holds no \`const CREATE: &str = r#"..."#;\`, which is where test/service.ts reads the body that creates a record. Has the file been rewritten? Read the body some other way there.`,
        }
      : { kind: "found", create: JSON.parse(body) as unknown };
  } catch {
    return { kind: "unread", why: `CREATE in ${file} is not JSON.` };
  }
};
