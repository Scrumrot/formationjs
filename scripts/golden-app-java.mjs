// The Spring Boot service template, as a project someone has: created by the
// CLI as built, checked by its own build, and then run.
//
//   pnpm golden:app:java      (after a build; needs JDK 17 or newer)
//
// `examples/golden-app-spring` is what `formation create --template
// spring-service` writes, committed. This recreates it, so that a change to
// the template or to the emitter shows up there as a diff, and then asks of it
// what the golden app in Rust is asked (scripts/golden-app-rust.mjs):
//
// - It compiles, passes its own tests and reaches the coverage its build asks
//   for, with a database named and with none.
// - A sync of it changes nothing.
// - The jar serves in memory where no database is named, and says so.
// - On a Postgres server it refuses to start over tables that are not there,
//   makes them when told to, keeps what it is told across a restart, takes the
//   password from a file, and refuses to start over a migration it has not had.
// - It is still sound after a resource is added and a schema changed, with a
//   resource that has rules about who may use it, and with no resource left.
// - Its own tests fail where the service is wrong: a handful of faults, each
//   put into a copy, and each has to be noticed by the test it is for.
//
// What the Java service answers, request by request, is not asked here:
// `examples/golden-java` holds that to the TypeScript service.
//
// Gradle runs offline, from what `pnpm golden:java` left in its cache: this
// project's lock files are that one's, so everything it needs is there. A
// machine that has never built that example runs it first. No Gradle daemon is
// left running, and none that somebody else started is stopped.
//
// The Postgres half needs a server, named by GOLDEN_DATABASE_URL. CI names one.
// Without it those steps say they were skipped, and on CI that is a failure.
//
// With GOLDEN_FAULTS=plant in the environment, every fault is put into a copy
// and compiled, and nothing else is run: for a change to the emitter, before
// the whole of this. It notices nothing, so it holds nothing.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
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
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = fileURLToPath(new URL("../packages/cli/dist/bin.js", import.meta.url));
const directory = "examples/golden-app-spring";
const project = join(root, directory);
const NAME = "golden-app-spring";
const PACKAGE = "com.example.golden";
const databaseUrl = process.env.GOLDEN_DATABASE_URL;
const PLANTING = process.env.GOLDEN_FAULTS === "plant";
const windows = process.platform === "win32";

const MAIN = `src/main/java/${PACKAGE.replaceAll(".", "/")}`;
const TESTS = MAIN.replace("main", "test");
const MIGRATIONS = "src/main/resources/db/changelog/migrations";

// Without what a shell may hold of somebody's own service: each run below says
// which database it is for, and one named around it is most often the database
// a developer works on. Spring reads its settings from the environment too.
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      !/^(DATABASE_URL|DATABASE_PASSWORD_FILE|TEST_DATABASE_URL|SPRING_.*|SERVER_.*)$/i.test(name),
  ),
);

const say = (line) => console.log(`\n== ${line}`);

// The copies are under one folder, which goes with this process however it
// ends: each holds a built project.
const scratch = mkdtempSync(join(tmpdir(), "formation-golden-app-java-"));

process.once("exit", () => rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

const fail = (message) => {
  console.error(`\nFAILED: ${message}`);
  process.exit(1);
};

const formation = (cwd, ...args) =>
  execFileSync(process.execPath, [cli, ...args], { cwd, stdio: "inherit", env });

/** The project's own Gradle, in a folder, with a database for the tests or with none. */
const gradle = (cwd, tasks, { database, quiet = false } = {}) =>
  spawnSync(
    windows ? "cmd.exe" : "./gradlew",
    [
      ...(windows ? ["/c", ".\\gradlew.bat"] : []),
      "--offline",
      "--no-daemon",
      "--console=plain",
      ...tasks,
    ],
    {
      cwd,
      // A build with no database is one at a desk. On CI the project refuses it.
      env:
        database === undefined
          ? Object.fromEntries(Object.entries(env).filter(([name]) => name !== "CI"))
          : { ...env, TEST_DATABASE_URL: database },
      stdio: quiet ? "pipe" : "inherit",
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );

const built = (cwd, tasks, options) => {
  const { status } = gradle(cwd, tasks, options);

  if (status !== 0) fail(`gradlew ${tasks.join(" ")} ended with ${status} in ${cwd}`);
};

/** A copy of the project to change. With what Gradle built, so that it builds only what differs. */
const copied = (name) => {
  const copy = join(scratch, name);

  cpSync(project, copy, { recursive: true, filter: (source) => !source.endsWith(".lock") });

  return copy;
};

const reading = (folder) => (path) => readFileSync(join(folder, path), "utf8");

/** Puts one text in the place of another, in one file, where it is exactly once. */
const swap = (folder, path, from, to) => {
  const text = reading(folder)(path);

  if (text.split(from).length !== 2) {
    fail(
      `${path} holds ${JSON.stringify(from)} ${text.split(from).length - 1} times, and not once`,
    );
  }
  writeFileSync(
    join(folder, path),
    text.replace(from, () => to),
  );
};

const configured = (folder, change) => {
  const path = join(folder, "formation.config.json");

  writeFileSync(
    path,
    `${JSON.stringify(change(JSON.parse(readFileSync(path, "utf8"))), null, 2)}\n`,
  );
};

// ---- Recreate ----------------------------------------------------------------

// Everything create writes is written again. What Gradle made stays.
const KEPT = ["build", ".gradle"];

if (process.env.GOLDEN_APP_AS_IT_IS === undefined) {
  say(`formation create ${directory} --template spring-service --java-package ${PACKAGE}`);

  mkdirSync(project, { recursive: true });
  readdirSync(project)
    .filter((name) => !KEPT.includes(name))
    .forEach((name) => rmSync(join(project, name), { recursive: true, force: true }));

  formation(
    root,
    "create",
    directory,
    "--template",
    "spring-service",
    "--name",
    NAME,
    "--java-package",
    PACKAGE,
    "--force",
  );
}

// ---- The faults --------------------------------------------------------------

/**
 * Each a mistake in what the project holds, and the test of its own that has to
 * notice. `inPostgres` is one only the tests that need a database can see.
 */
const FAULTS = [
  {
    what: "the service does not look for a resource's repository in memory",
    path: `${MAIN}/Application.java`,
    from: `@Profile("memory")`,
    to: `@Profile("nowhere")`,
    noticed: "ApplicationTest",
  },
  {
    what: "a title may be longer than its schema says",
    path: `${MAIN}/tasks/TaskResource.java`,
    from: ".max(200, ",
    to: ".max(20000, ",
    noticed: "TaskRoutesTest",
  },
  {
    what: "a changed record says it was made when it was changed",
    path: `${MAIN}/tasks/TaskMemoryRepository.java`,
    from: "before == null ? stamp.now() : before.createdAt()",
    to: "stamp.now()",
    noticed: "TaskRoutesTest",
  },
  {
    what: "a password's file is read with the line's end an editor put there",
    path: `${MAIN}/kit/DatabasePassword.java`,
    from: String.raw`.replaceAll("[\\r\\n]+\\z", "")`,
    to: "",
    noticed: "DatabasePasswordTest",
  },
  {
    what: "a caller nobody knows is given what is for somebody signed in",
    path: `${MAIN}/kit/Access.java`,
    from: "if (!caller.isKnown()) {",
    to: "if (caller == null) {",
    noticed: "IntakeTest",
  },
  {
    what: "the table has no column for a field",
    path: `${MIGRATIONS}/0001_create_tasks.sql`,
    from: `  "due_on" date,\n`,
    to: "",
    noticed: "TaskPostgresTest",
    inPostgres: true,
  },
];

const failuresIn = (folder) => {
  const results = join(folder, "build", "test-results", "test");

  return !existsSync(results)
    ? []
    : readdirSync(results)
        .filter((name) => name.endsWith(".xml"))
        .filter((name) => /<(?:failure|error)\b/.test(readFileSync(join(results, name), "utf8")));
};

const planted = (fault, at) => {
  const copy = copied(`fault-${at}`);

  swap(copy, fault.path, fault.from, fault.to);

  return copy;
};

if (PLANTING) {
  FAULTS.forEach((fault, at) => {
    say(`planted: ${fault.what}`);
    built(planted(fault, at), ["testClasses"]);
  });
  say(
    `${FAULTS.length} faults can be planted, and each compiles. None was noticed, or asked about.`,
  );
  process.exit(0);
}

// ---- As its own build checks it ----------------------------------------------

say("a sync of it changes nothing");
{
  const before = reading(project)("src/main/resources/openapi.json");
  const answered = execFileSync(process.execPath, [cli, "sync", "--dry-run"], {
    cwd: project,
    env: { ...env, NO_COLOR: "1" },
    encoding: "utf8",
  });

  if (!answered.includes("Up to date")) fail(`it would write something:\n${answered}`);
  if (reading(project)("src/main/resources/openapi.json") !== before) fail("a dry run wrote");
}

say("gradlew check bootJar, with no database named");
built(project, ["check", "bootJar"]);

if (databaseUrl === undefined) {
  if (process.env.CI !== undefined) fail("GOLDEN_DATABASE_URL is not set, and CI is.");
  say("SKIPPED: what needs a Postgres server. Name one in GOLDEN_DATABASE_URL.");
} else {
  say("gradlew check, with TEST_DATABASE_URL");
  built(project, ["check"], { database: databaseUrl });
}

// ---- Run it ------------------------------------------------------------------

const JAVA = env.JAVA_HOME === undefined ? "java" : join(env.JAVA_HOME, "bin", "java");
const jarOf = (folder) => join(folder, "build", "libs", `${NAME}-0.0.1.jar`);

/**
 * The jar, started on a port the system picks and on this machine alone.
 * Resolves once it says which, or with how it ended if it ended first.
 */
const started = (environment = {}, args = []) =>
  new Promise((resolve) => {
    const child = spawn(JAVA, ["-jar", jarOf(project), ...args], {
      env: { ...env, SERVER_PORT: "0", SERVER_ADDRESS: "127.0.0.1", ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const printed = [];
    const ended = () => child.kill();

    process.once("exit", ended);
    child.once("exit", () => process.off("exit", ended));

    const heard = (line) => {
      printed.push(line);

      const port = /Tomcat started on port (\d+)/.exec(line)?.[1];

      if (port !== undefined) {
        resolve({
          kind: "listening",
          printed,
          ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
          stop: () =>
            new Promise((stopped) => {
              child.once("exit", () => stopped());
              child.kill();
            }),
        });
      }
    };

    createInterface({ input: child.stderr }).on("line", heard);
    createInterface({ input: child.stdout }).on("line", heard);
    child.once("error", (cause) =>
      resolve({ kind: "ended", code: null, printed: [String(cause)] }),
    );
    // `close`, and not `exit`: what it said last may not have been read yet.
    child.once("close", (code) => resolve({ kind: "ended", code, printed }));
  });

const listening = async (environment, args) => {
  const service = await started(environment, args);

  if (service.kind !== "listening") {
    fail(`it ended with ${service.code}:\n${service.printed.join("\n")}`);
  }

  return service;
};

/** A start that has to end by itself, and what it said. */
const ending = async (environment, args) => {
  const service = await started(environment, args);

  if (service.kind === "listening") {
    await service.stop();
    fail(`it started, and should not have:\n${service.printed.join("\n")}`);
  }

  return { code: service.code, said: service.printed.join("\n") };
};

const json = { "content-type": "application/json" };
const task = { method: "POST", headers: json, body: JSON.stringify({ title: "Write the docs" }) };

say("the jar serves in memory, and says so");
{
  const service = await listening();
  const created = await service.ask("/tasks", task);
  const listed = await (await service.ask("/tasks")).json();
  const described = await (await service.ask("/openapi.json")).json();
  const lost = await service.ask("/nowhere");

  await service.stop();

  if (!service.printed.some((line) => /WARN.*in memory/.test(line))) {
    fail(`it did not say its records are in memory:\n${service.printed.join("\n")}`);
  }
  if (created.status !== 201) fail(`a record sent was answered ${created.status}`);
  if (listed.items?.length !== 1 || listed.items[0].title !== "Write the docs") {
    fail(`the list is ${JSON.stringify(listed)}`);
  }
  if (described.info?.title !== NAME) fail(`it describes ${JSON.stringify(described.info)}`);
  if (lost.status !== 404) fail(`a path nobody serves was answered ${lost.status}`);
}

say("a database that is set and empty, and a password for none, are refused");
{
  const empty = await ending({ DATABASE_URL: "" });
  const alone = await ending({ DATABASE_PASSWORD_FILE: join(scratch, "none") });

  if (empty.code === 0 || !empty.said.includes("DATABASE_URL")) fail(`empty: ${empty.said}`);
  if (alone.code === 0 || !alone.said.includes("DATABASE_PASSWORD_FILE"))
    fail(`alone: ${alone.said}`);
}

// ---- On Postgres -------------------------------------------------------------

const inPostgres = async (body) => {
  const { Client } = createRequire(join(root, "examples/golden-java/package.json"))("pg");
  const schema = `golden_spring_${randomUUID().slice(0, 8)}`;
  const client = new Client({ connectionString: databaseUrl });

  await client.connect();
  await client.query(`create schema "${schema}"`);

  // `fail` ends the process at once, and would leave the schema: so what a
  // body finds wrong is thrown, and said once the schema is gone.
  const found = await body(
    `${databaseUrl}${databaseUrl.includes("?") ? "&" : "?"}options=${encodeURIComponent(`-c search_path=${schema}`)}`,
    (sql) => client.query(sql.replaceAll("SCHEMA", schema)),
  ).then(
    () => undefined,
    (problem) => problem,
  );

  await client.query(`drop schema "${schema}" cascade`);
  await client.end();
  if (found !== undefined) fail(found.message);
};

const held = (right, message) => {
  if (!right) throw new Error(message);
};

const MIGRATE = ["--spring.profiles.active=migrate"];

if (databaseUrl !== undefined) {
  await inPostgres(async (url, query) => {
    say("on Postgres it does not start before its tables are made, and names what is pending");
    const early = await started({ DATABASE_URL: url });

    if (early.kind === "listening") await early.stop();
    held(early.kind === "ended" && early.code !== 0, "it started on an empty database");
    held(
      early.printed.join("\n").includes("0001_create_tasks"),
      `it did not name the migration:\n${early.printed.join("\n")}`,
    );

    say("the migrate profile makes them, and ends");
    const migrated = await started({ DATABASE_URL: url }, MIGRATE);

    if (migrated.kind === "listening") await migrated.stop();
    held(
      migrated.kind === "ended" && migrated.code === 0,
      `it ended with ${migrated.code}:\n${migrated.printed.join("\n")}`,
    );

    say("a record is there after a restart, with the password in a file");
    const first = await started({ DATABASE_URL: url });

    held(first.kind === "listening", first.printed.join("\n"));
    held(
      !first.printed.some((line) => line.includes("in memory")),
      "it said its records are in memory, and they are not",
    );

    const created = await (await first.ask("/tasks", task)).json();

    await first.stop();

    const address = new URL(url);
    const file = join(scratch, "password");

    // As an editor leaves it, with a line's end.
    writeFileSync(file, `${decodeURIComponent(address.password)}\n`);
    address.password = "";

    const second = await started({ DATABASE_URL: address.href, DATABASE_PASSWORD_FILE: file });

    held(second.kind === "listening", second.printed.join("\n"));

    const found = await second.ask(`/tasks/${created.id}`);

    await second.stop();
    held(found.status === 200, `the record was answered ${found.status} after a restart`);
    held((await query(`select 1 from "SCHEMA"."tasks"`)).rowCount === 1, "the row is not there");

    say("it does not start over a migration it has not had");
    await query(`delete from "SCHEMA"."databasechangelog"`);

    const behind = await started({ DATABASE_URL: url });

    if (behind.kind === "listening") await behind.stop();
    held(behind.kind === "ended" && behind.code !== 0, "it started on a database that is behind");
  });
}

// ---- Changed, as somebody would ----------------------------------------------

const CUSTOMER = {
  title: "Customer",
  type: "object",
  required: ["id", "name", "createdAt"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    name: { type: "string", minLength: 1, maxLength: 120 },
    tier: { type: "string", enum: ["free", "paid"], default: "free" },
    credit: { type: "number", minimum: 0 },
    createdAt: { type: "string", format: "date-time", readOnly: true },
  },
};
/** One whose records are each somebody's, which only a project that asks who is calling can have. */
const MEMO = {
  title: "Memo",
  type: "object",
  required: ["id", "text", "createdBy"],
  properties: {
    id: { type: "string", format: "uuid", readOnly: true },
    text: { type: "string", minLength: 1 },
    createdBy: { type: "string", readOnly: true, "x-formation-caller": "creator" },
  },
};
const RULED = {
  schema: "schemas/memo.json",
  access: { read: "signed-in", write: ["clerk"] },
  records: { read: "createdBy", write: "createdBy" },
};

{
  const copy = copied("changed");

  say("a resource is added, with its table");
  writeFileSync(join(copy, "schemas/customer.json"), JSON.stringify(CUSTOMER));
  formation(copy, "add", "schemas/customer.json");

  const migrations = () =>
    readdirSync(join(copy, MIGRATIONS)).filter((name) => name.endsWith(".sql"));

  if (migrations().length !== 2) fail(`the migrations are ${migrations().join(", ")}`);
  built(copy, ["check"], { database: databaseUrl });

  say("a schema is changed, and a migration is added beside the ones there were");
  const first = reading(copy)(`${MIGRATIONS}/0001_create_tasks.sql`);
  const schema = JSON.parse(reading(copy)("schemas/task.json"));

  writeFileSync(
    join(copy, "schemas/task.json"),
    JSON.stringify({
      ...schema,
      properties: { ...schema.properties, estimate: { type: "integer", minimum: 0 } },
    }),
  );
  formation(copy, "sync");

  if (migrations().length !== 3) fail(`the migrations are ${migrations().join(", ")}`);
  if (!reading(copy)(`${MIGRATIONS}/${migrations()[2]}`).includes(`add column "estimate"`)) {
    fail(`${migrations()[2]} does not add the column`);
  }
  if (reading(copy)(`${MIGRATIONS}/0001_create_tasks.sql`) !== first) {
    fail("the first migration was written again, and a database that has had it would refuse it");
  }
  built(copy, ["check"], { database: databaseUrl });

  say("with rules about who may use them, it is as sound");
  writeFileSync(join(copy, "schemas/memo.json"), JSON.stringify(MEMO));
  configured(copy, (config) => ({
    ...config,
    resources: [
      ...config.resources.map((entry) => ({
        ...entry,
        access: { read: "anyone", write: "signed-in" },
      })),
      RULED,
    ],
  }));
  formation(copy, "sync");
  built(copy, ["check"], { database: databaseUrl });

  if (!reading(copy)(`${TESTS}/ApplicationTest.java`).includes(`"401 /memos"`)) {
    fail("nothing asks whether a stranger is turned away");
  }

  say("with no resource left, it is as sound");
  configured(copy, (config) => ({ ...config, resources: [] }));
  formation(copy, "sync");

  if (existsSync(join(copy, MAIN, "tasks")) || existsSync(join(copy, MAIN, "customers"))) {
    fail("a resource's classes were left behind");
  }
  built(copy, ["check", "bootJar"], { database: databaseUrl });
}

// ---- What its own tests notice -----------------------------------------------

FAULTS.forEach((fault, at) => {
  if (fault.inPostgres === true && databaseUrl === undefined) {
    say(`SKIPPED, with no database: ${fault.what}`);
    return;
  }

  say(`noticed: ${fault.what}`);

  const copy = planted(fault, at);
  const ran = gradle(copy, ["check"], { database: databaseUrl, quiet: true });
  const failed = failuresIn(copy);

  if (ran.status === 0) fail("nobody noticed: the build passed");
  if (!failed.some((name) => name.includes(fault.noticed))) {
    fail(
      `the build failed, and not in ${fault.noticed}. Failing: ${failed.join(", ") || "no test"}.\n${ran.stdout}\n${ran.stderr}`,
    );
  }
  console.log(`   in ${failed.map((name) => name.replace(/^TEST-|\.xml$/g, "")).join(", ")}`);
});

say("noticed: code nobody tests");
{
  const copy = copied("untested");
  const lines = Array.from({ length: 1200 }, (_, at) => `        n += value + ${at};`);

  // Enough of it to go under the limit, in a file beside the generated ones.
  writeFileSync(
    join(copy, MAIN, "Untested.java"),
    [
      `package ${PACKAGE};`,
      "",
      "class Untested {",
      "    int sum(int value) {",
      "        int n = 0;",
      ...lines,
      "        return n;",
      "    }",
      "}",
      "",
    ].join("\n"),
  );

  const ran = gradle(copy, ["check"], { database: databaseUrl, quiet: true });

  if (ran.status === 0) fail("nobody noticed: the build passed");
  if (
    !/lines covered ratio is 0\.\d+, but expected minimum is 0\.80/.test(
      `${ran.stdout}${ran.stderr}`,
    )
  ) {
    fail(`the build failed for something else:\n${ran.stdout}\n${ran.stderr}`);
  }
}

say("the Java app is sound");
