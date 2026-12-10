import { closeSync, copyFileSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, onTestFinished, vi } from "vitest";

import { BUILT, STOPS_WITHIN, environmentFor, startService } from "./service";

// What the other tests start the service with (`./service.ts`), held to what
// a test run depends on it for when something is not as it should be: a
// service that is not built, a program that will not start or will not stop,
// a shell that holds settings of its own. None of these needs the service.
// Where a program has to run, it is the one running this test (Node), handed
// a line of script: something that stands in for a service that misbehaves.

/** A folder of this test's own, gone when the test is. */
const scratch = (): string => {
  const folder = mkdtempSync(join(tmpdir(), "service-test-"));

  // Left where it is if the system will not let go of it yet: it is in the
  // system's own folder for such things, and a test does not fail on that.
  onTestFinished(() => {
    try {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Nothing to do about it here.
    }
  });

  return folder;
};

/** Says where it listens, as the service does, and really does listen there. */
const LISTENS = `const server = require("node:http").createServer((_, answer) => answer.end("here")); server.listen(0, "127.0.0.1", () => console.log("Listening on http://localhost:" + server.address().port));`;

/** The same, and does not end when it is asked to, where the system lets a program refuse. */
const WILL_NOT_STOP = `process.on("SIGTERM", () => {}); ${LISTENS}`;

/** Ends at once, having said on standard error what it was handed under five names. */
const SAYS_ITS_SETTINGS = `console.error(JSON.stringify([process.env.DATABASE_URL ?? null, process.env.PORT ?? null, process.env.DRAIN_SECONDS ?? null, process.env.REQUEST_TIMEOUT_SECONDS ?? null, process.env.LOG_FORMAT ?? null]));`;

/** The same, of two settings about who is calling: one of each way of asking. */
const SAYS_WHO_IT_WAS_TOLD = `console.error(JSON.stringify([process.env.OIDC_TOKEN_TYPE ?? null, process.env.CLIENT_CERT_SUBJECT_HEADER ?? null]));`;

/** Whether anything answers there, asked once. */
const answers = (url: string): Promise<boolean> =>
  fetch(url).then(
    () => true,
    () => false,
  );

describe("starting the service for a test", () => {
  it("says to build the service where cargo has built none, and starts nothing", async () => {
    const missing = join(tmpdir(), "no-such-folder-anywhere", "no-such-program");
    const service = await startService(missing);

    // Which program it looked for, and the line to run.
    expect(service).toEqual({
      kind: "not-started",
      why: expect.stringContaining(`There is no ${missing}.`),
    });
    expect(service).toEqual({
      kind: "not-started",
      why: expect.stringContaining('run "cargo build" in '),
    });
    // And the one setting that changes where it looks: somebody whose cargo
    // builds somewhere else has built it, and is not to be told to again.
    expect(service).toEqual({
      kind: "not-started",
      why: expect.stringContaining("CARGO_TARGET_DIR set to the folder that holds `debug/`"),
    });
  });

  it("says so at once when the program ends without saying where it listens", async () => {
    // A program that is there and is not the service: the one running this
    // test, which started with nothing to run ends straight away, in silence.
    const service = await startService(process.execPath);

    expect(service).toEqual({
      kind: "not-started",
      why: expect.stringContaining("ended before it said where it listens"),
    });
  });

  it("looks for the program where cargo builds it, under the crate's own name", () => {
    expect(BUILT).toMatch(/[\\/]debug[\\/]golden-app-axum-single-client-certificate(\.exe)?$/);
  });

  it("hands the service a port and a host of its own and no wait, and no database under any spelling", async () => {
    expect(
      environmentFor({
        PATH: "kept",
        DATABASE_URL: "postgres://somebody@real/db",
        database_url: "postgres://somebody@real/db",
        Database_Url: "postgres://somebody@real/db",
        // Nor the file its password is read from, which with no database is
        // something the service does not start over.
        DATABASE_PASSWORD_FILE: "/run/secrets/database-password",
        database_password_file: "/run/secrets/database-password",
        port: "3000",
        Host: "0.0.0.0",
        drain_seconds: "60",
      }),
    ).toEqual({ PATH: "kept", PORT: "0", HOST: "127.0.0.1", DRAIN_SECONDS: "0" });

    // And as a program started by it finds them, in a shell that holds a
    // database's address in small letters: on Windows that is the same name,
    // and a filter that took out the capitals alone handed it on.
    vi.stubEnv("database_url", "postgres://somebody@real/db");
    vi.stubEnv("DRAIN_SECONDS", "60");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    expect(await startService(process.execPath, ["-e", SAYS_ITS_SETTINGS])).toEqual({
      kind: "not-started",
      why: expect.stringContaining('[null,"0","0",null,null]'),
    });
  });

  it("hands the service nothing else a shell holds that the service reads: how long a request is given, how its lines are written", async () => {
    // Each would change what a test sees. A second given to a request is a
    // 408 where a test expected its answer, and a service that writes JSON
    // says nothing a test reads as the sentence it is looking for.
    expect(
      environmentFor({
        PATH: "kept",
        REQUEST_TIMEOUT_SECONDS: "1",
        request_timeout_seconds: "1",
        LOG_FORMAT: "json",
        Log_Format: "json",
        // Not the service's: `cargo test` reads it, and the program does not.
        TEST_DATABASE_URL: "kept",
      }),
    ).toEqual({
      PATH: "kept",
      TEST_DATABASE_URL: "kept",
      PORT: "0",
      HOST: "127.0.0.1",
      DRAIN_SECONDS: "0",
    });

    vi.stubEnv("request_timeout_seconds", "1");
    vi.stubEnv("LOG_FORMAT", "json");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    expect(await startService(process.execPath, ["-e", SAYS_ITS_SETTINGS])).toEqual({
      kind: "not-started",
      why: expect.stringContaining('[null,"0","0",null,null]'),
    });
  });

  it("hands the service nothing of who is calling but what a test says, whatever the shell holds", async () => {
    expect(
      environmentFor(
        {
          PATH: "kept",
          // A provider somebody's shell names, which no test signs a token with.
          OIDC_ISSUER: "https://sso.somewhere.example/realms/app",
          oidc_jwks_unencrypted: "keycloak:8080",
          // And a header a proxy would write, which no test sends.
          Client_Cert_Verified_Header: "x-verified",
          // Not one of them, for all that it starts alike.
          OIDCS: "kept",
        },
        // What a test says, and what it has no say in, under any spelling:
        // where the service listens, what it stores in, how long it gives a
        // request and how it writes what it says. Left in under another
        // spelling, a name is one the system may read as the name set here,
        // and which of the two a program is then handed is the system's
        // choice.
        {
          OIDC_ISSUER: "http://localhost:9090",
          PORT: "3000",
          port: "3000",
          Host: "0.0.0.0",
          DATABASE_URL: "postgres://somebody@real/db",
          database_url: "postgres://somebody@real/db",
          drain_seconds: "60",
          REQUEST_TIMEOUT_SECONDS: "1",
          log_format: "json",
        },
      ),
    ).toEqual({
      PATH: "kept",
      OIDCS: "kept",
      OIDC_ISSUER: "http://localhost:9090",
      PORT: "0",
      HOST: "127.0.0.1",
      DRAIN_SECONDS: "0",
    });

    // And as a program started by it finds them: the shell's setting gone,
    // and the test's in its place.
    vi.stubEnv("OIDC_TOKEN_TYPE", "at+jwt");
    vi.stubEnv("client_cert_subject_header", "x-somebody-elses");
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    expect(
      await startService(process.execPath, ["-e", SAYS_WHO_IT_WAS_TOLD], 1, {
        CLIENT_CERT_SUBJECT_HEADER: "x-the-tests",
      }),
    ).toEqual({
      kind: "not-started",
      why: expect.stringContaining('[null,"x-the-tests"]'),
    });
    // Nor a database, by a test that says one in either spelling: these are
    // tests of the app, whoever wrote them.
    expect(
      await startService(process.execPath, ["-e", SAYS_ITS_SETTINGS], 1, {
        DATABASE_URL: "postgres://somebody@real/db",
        database_url: "postgres://somebody@real/db",
        port: "3000",
      }),
    ).toEqual({
      kind: "not-started",
      why: expect.stringContaining('[null,"0","0",null,null]'),
    });
  });

  it("hands the service no built app a shell names, so that it is the API alone unless a test says otherwise", () => {
    // Told where a built app is, the program is the whole site, and the API
    // every other test asks at the root is under /api. A shell is left
    // holding that after the site was run by hand.
    expect(
      environmentFor({
        PATH: "kept",
        WEB_ROOT: "web/dist/web",
        web_connect: "https://sso.somewhere.example",
        // Not one of them, for all that it starts alike.
        WEBHOOK: "kept",
      }),
    ).toEqual({ PATH: "kept", WEBHOOK: "kept", PORT: "0", HOST: "127.0.0.1", DRAIN_SECONDS: "0" });
    // And a test that is about the site says where its app is.
    expect(environmentFor({ WEB_ROOT: "web/dist/web" }, { WEB_ROOT: "a-test's-own" })).toEqual({
      WEB_ROOT: "a-test's-own",
      PORT: "0",
      HOST: "127.0.0.1",
      DRAIN_SECONDS: "0",
    });
  });

  it("says that a file which is no program could not be started, having tried it no more than a few times", async () => {
    const file = join(scratch(), `not-a-program${process.platform === "win32" ? ".exe" : ""}`);

    // Not marked as something to run, where files are: marked, a file of
    // text is handed to a shell to make what it can of, and that is a
    // program that ended, which is another case's.
    writeFileSync(file, "This is not a program.\n", { mode: 0o644 });

    // Whichever way the system refuses it: with an event, or there and then.
    expect(await startService(file)).toEqual({
      kind: "not-started",
      why: expect.stringContaining(`${file} could not be started: `),
    });
  });

  it("starts a program the system would not run a moment ago", async () => {
    // A program that is still being written, as one cargo has just built can
    // be for whatever scans new programs: a copy of the one running this
    // test, held open for writing. No system starts that. Let go of half a
    // second later, it starts, and that is what trying again is for.
    const program = join(scratch(), `held${process.platform === "win32" ? ".exe" : ""}`);

    copyFileSync(process.execPath, program);

    const held = openSync(program, "r+");
    const released = setTimeout(() => closeSync(held), 700);

    onTestFinished(() => clearTimeout(released));

    const service = await startService(program, ["-e", LISTENS]);

    expect(service.kind).toBe("listening");

    if (service.kind === "listening") {
      expect(await answers(service.url)).toBe(true);
      await service.stop();
    }
  });
});

describe("a service a test has started", () => {
  it("is ended when it is stopped, even one that does not end when it is asked to", async () => {
    const service = await startService(process.execPath, ["-e", WILL_NOT_STOP]);

    expect(service.kind).toBe("listening");

    if (service.kind === "listening") {
      const began = Date.now();

      // Resolves when the program has ended, and not before. Asked first
      // and, `STOPS_WITHIN` later, not asked: a test is not held for its
      // whole thirty seconds by a program that will not go. (Windows has no
      // way to ask, and ends it at once.)
      await service.stop();

      expect(Date.now() - began).toBeLessThan(STOPS_WITHIN + 10_000);
      expect(await answers(service.url)).toBe(false);
    }
  });

  it("is ended with the process that runs the tests, when that ends first", async () => {
    const before = process.listeners("exit");
    const service = await startService(process.execPath, ["-e", WILL_NOT_STOP]);
    const [atExit, ...others] = process
      .listeners("exit")
      .filter((heard) => !before.includes(heard));

    expect(service.kind).toBe("listening");
    // One thing more is done when this process ends, for this one program.
    expect(atExit).toBeDefined();
    expect(others).toEqual([]);

    if (service.kind === "listening" && atExit !== undefined) {
      expect(await answers(service.url)).toBe(true);

      // What the process does as it ends, done here by hand: this process
      // has to go on, to see what became of the program. Nothing has asked
      // the program to stop.
      atExit(0);

      await vi.waitFor(async () => expect(await answers(service.url)).toBe(false), {
        timeout: 10_000,
        interval: 100,
      });
      await service.stop();
      // And nothing is left to do for it at the end, once it has ended.
      expect(process.listeners("exit")).toEqual(before);
    }
  });
});
