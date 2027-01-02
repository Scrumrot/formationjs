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
// - It answers its health check: up and ready in memory and on Postgres, and
//   up and not ready while the database is away, with nothing said of why to
//   whoever asks and no address or password in what it says of it. Told to stop, it
//   answers the request it is in the middle of, and then ends. That last is
//   walked where a process can be told to stop, which Windows has no way to
//   do: there it is the project's own test (LeavingTest) that holds it, and
//   the image's journey (scripts/clean-room-java.mjs).
// - It is still sound after a resource is added and a schema changed, with a
//   resource that has rules about who may use it, and with no resource left.
// - Its own tests fail where the service is wrong: a handful of faults, each
//   put into a copy, and each has to be noticed by the test it is for.
// - Created to authenticate its callers (`examples/golden-app-spring-oidc` by a
//   bearer token, `examples/golden-app-spring-client-certificate` by what a
//   proxy says of a certificate), it is as sound. Its jar is then asked as
//   nobody, as a caller without the role and as one with it, and what was
//   stored and what the audit record says is read. It does not start without
//   its settings, and migrates without them. And each way of believing a
//   caller it should not, put into a copy, is noticed by the project's own test.
// - A project created open starts asking: "auth" is set, and `formation sync`
//   and `formation upgrade` write what was not there.
// - Created to answer GraphQL as well (the one that checks tokens as a graph, the
//   one that reads a certificate as a subgraph, and the first with none), its jar
//   is asked over GraphQL for what it was asked by a route: by nobody, by a
//   caller without the role and by one with it, and what was stored and put on
//   record is read again. Its lock files are what Gradle itself writes.
// - The subgraph's jar is asked what a gateway asks as well: its schema, by
//   nobody, and a record by its key, by one who may read it and by one who may
//   not. What each is told is what the route tells them, and so is the record of it.
// - A project created without GraphQL is given it: "graphql" is set, `formation
//   sync` says what to add to the build and then to the lock files, and with
//   both done it has the files of one that was created with it.
//
// What the Java service answers, request by request, is not asked here:
// `examples/golden-java` holds that to the TypeScript service.
//
// Gradle runs offline, from what `pnpm golden:java` left in its cache: this
// project's lock files are that one's, so everything it needs is there. A
// machine that has never built that example runs it first. One build is not
// offline: the first of the project that checks tokens, which has the one
// library more that does it (`spring-security-oauth2-jose`, with what that
// brings). Its lock file names every version, so nothing is fetched that is in
// the cache already. No Gradle daemon is left running, and none that somebody
// else started is stopped.
//
// The Postgres half needs a server, named by GOLDEN_DATABASE_URL. CI names one.
// Without it those steps say they were skipped, and on CI that is a failure.
//
// With GOLDEN_FAULTS=plant in the environment, every fault is put into a copy
// and compiled, and nothing else is run: for a change to the emitter, before
// the whole of this. It notices nothing, so it holds nothing.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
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
import { createServer, request } from "node:http";
import { createRequire } from "node:module";
import { connect, createServer as createListener } from "node:net";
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
      !/^(DATABASE_URL|DATABASE_PASSWORD_FILE|TEST_DATABASE_URL|SPRING_.*|SERVER_.*|OIDC_.*|CLIENT_CERT_.*|DRAIN_SECONDS)$/i.test(
        name,
      ),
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
const gradle = (cwd, tasks, { database, quiet = false, online = false } = {}) =>
  spawnSync(
    windows ? "cmd.exe" : "./gradlew",
    [
      ...(windows ? ["/c", ".\\gradlew.bat"] : []),
      ...(online ? [] : ["--offline"]),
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
const copied = (name, from = project) => {
  const copy = join(scratch, name);

  cpSync(from, copy, { recursive: true, filter: (source) => !source.endsWith(".lock") });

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

const recreated = (at, name, options = []) => {
  if (process.env.GOLDEN_APP_AS_IT_IS !== undefined) return;

  say(
    [
      `formation create ${at} --template spring-service`,
      ...options,
      "--java-package",
      PACKAGE,
    ].join(" "),
  );

  const folder = join(root, at);

  mkdirSync(folder, { recursive: true });
  readdirSync(folder)
    .filter((each) => !KEPT.includes(each))
    .forEach((each) => rmSync(join(folder, each), { recursive: true, force: true }));

  formation(
    root,
    "create",
    at,
    "--template",
    "spring-service",
    ...options,
    "--name",
    name,
    "--java-package",
    PACKAGE,
    "--force",
  );
};

recreated(directory, NAME);

/** The two created to say who is calling. */
const CERTIFIED_NAME = "golden-app-spring-client-certificate";
const TOKENED_NAME = "golden-app-spring-oidc";

// As a subgraph, so that one created project is each of the three: a subgraph, a
// graph, and neither.
recreated(`examples/${CERTIFIED_NAME}`, CERTIFIED_NAME, [
  ...["--auth", "client-certificate"],
  ...["--graphql", "subgraph"],
]);
// With GraphQL beside its routes: the one with the most in its lock file, and with
// callers that a rule can tell apart.
recreated(`examples/${TOKENED_NAME}`, TOKENED_NAME, ["--auth", "oidc", "--graphql", "graph"]);

// ---- The faults --------------------------------------------------------------

/** Where a record a gateway asked for is read, and the same read by another hand. */
const ENTITY_READ = "Object record = one(named.type(), named.key(), spot.in(found.size()));";
const entityReadBy = (by) =>
  [
    "Answer answer =",
    "                    handlers.get(named.type()).read(new Intake.By(" + by + "), named.key());",
    "            Object record =",
    "                    answer.status() == 404 ? null : body(answer, spot.in(found.size()));",
  ].join("\n");

/**
 * Each a mistake in what the project holds, and the test of its own that has to
 * notice. `inPostgres` is one only the tests that need a database can see.
 * `app` is the project it is put in, where that is not the first. `ruled` is
 * one that only shows where a write asks for a role, which the project is given
 * before the fault is put into it, and `audited` one that shows where reads are
 * put on record besides.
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
  {
    what: "a write a browser sent for another site is let through",
    path: `${MAIN}/CrossSite.java`,
    from: "if (!refuses(request)) {",
    to: "if (request != null) {",
    noticed: "CrossSiteTest",
  },
  // ---- What a cluster or a load balancer goes by, and how the service stops.
  {
    what: "the service says it is ready and never asks the database",
    path: `${MAIN}/kit/DatabaseReady.java`,
    from: "String why = why();",
    to: "String why = null;",
    noticed: "DatabaseReadyTest",
  },
  {
    what: "a service with every connection at work says it has no database",
    path: `${MAIN}/kit/DatabaseConfiguration.java`,
    from: [
      "DatabaseReady databaseReady(ConfigurableEnvironment environment) {",
      "        HikariDataSource pool = pool(environment);",
      "",
      '        Binder.get(environment).bind("spring.datasource.hikari", Bindable.ofInstance(pool));',
      "        return DatabaseReady.over(pool);",
    ].join("\n"),
    to: [
      "DatabaseReady databaseReady(HikariDataSource shared) {",
      "        return new DatabaseReady(shared, System::nanoTime);",
    ].join("\n"),
    noticed: "DatabaseConfigurationTest",
    inPostgres: true,
  },
  {
    what: "whoever asks whether it is ready is told why it is not",
    path: `${MAIN}/kit/Health.java`,
    from: 'Map.of("ok", ok), ',
    to: 'ok ? Map.of("ok", true) : Map.of("ok", false, "why", "no database at db:5432"), ',
    noticed: "HealthTest",
  },
  {
    what: "a health check is put on record",
    path: `${MAIN}/kit/Health.java`,
    from: "    ResponseEntity<byte[]> live() {\n",
    to: [
      "    ResponseEntity<byte[]> live() {",
      "        if (audits == null || audits.getIfAvailable() == null) {",
      "            return alive();",
      "        }",
      "        try {",
      "            audits.getObject()",
      "                    .put(",
      "                            new AuditEntry(",
      '                                    "health",',
      "                                    Operation.READ,",
      "                                    null,",
      "                                    null,",
      "                                    200,",
      "                                    null,",
      "                                    Arrival.of(asked)));",
      "        } catch (Exception unkept) {",
      "            throw new IllegalStateException(unkept);",
      "        }",
      "        return alive();",
      "    }",
      "",
      "    @org.springframework.beans.factory.annotation.Autowired",
      "    private ObjectProvider<Audit> audits;",
      "",
      "    @org.springframework.beans.factory.annotation.Autowired",
      "    private jakarta.servlet.http.HttpServletRequest asked;",
      "",
      "    private ResponseEntity<byte[]> alive() {",
      "",
    ].join("\n"),
    noticed: "ServerTest",
  },
  {
    what: "a service that was told to stop says it is ready",
    path: `${MAIN}/kit/Leaving.java`,
    from: "return !begun;",
    to: "return true;",
    noticed: "LeavingTest",
  },
  {
    what: "a service that stops drops the request it is in the middle of",
    path: "src/main/resources/application.properties",
    from: "server.shutdown=graceful",
    to: "server.shutdown=immediate",
    noticed: "LeavingTest",
  },
  {
    app: TOKENED_NAME,
    what: "the health check is asked who it is",
    path: `${MAIN}/CrossSite.java`,
    from: "if (!refuses(request)) {",
    to: [
      "if (!refuses(request)",
      '                && (!request.getRequestURI().startsWith("/health")',
      '                        || request.getHeader("Authorization") != null)) {',
    ].join("\n"),
    noticed: "ApplicationTest",
  },
  // ---- Whom a service that asks believes. Each of these is somebody let in.
  {
    app: CERTIFIED_NAME,
    what: "a header sent twice is believed",
    path: `${MAIN}/kit/Headers.java`,
    from: "lines.size() == 1 && ",
    to: "!lines.isEmpty() && ",
    noticed: "ByCertificateTest",
  },
  {
    app: CERTIFIED_NAME,
    what: "a certificate counts whoever issued it",
    path: `${MAIN}/ByCertificate.java`,
    from: "issuer == null || !settings.issuers().listed().contains(issuer)",
    to: "issuer == null",
    noticed: "ByCertificateTest",
  },
  {
    app: CERTIFIED_NAME,
    what: "a certificate the proxy says did not hold is believed",
    path: `${MAIN}/ByCertificate.java`,
    from: "verified.value().equals(read(headers, verified.header()))",
    to: "verified.value() != null",
    noticed: "ByCertificateTest",
  },
  {
    app: CERTIFIED_NAME,
    what: "it starts with no header to find a certificate's subject in",
    path: `${MAIN}/ByCertificate.java`,
    from: "if (subjectHeader.isEmpty()) {",
    to: "if (subjectHeader == null) {",
    noticed: "SignInTest",
  },
  {
    app: TOKENED_NAME,
    what: "a bearer token sent beside another is believed",
    path: `${MAIN}/kit/Headers.java`,
    from: "lines.size() == 1 && ",
    to: "!lines.isEmpty() && ",
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "a token that has expired is let through",
    path: `${MAIN}/ByToken.java`,
    from: "                        time,\n",
    to: "",
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "a token for another service is let through",
    path: `${MAIN}/ByToken.java`,
    from: "new JwtAudienceValidator(settings.audience())",
    to: "new JwtIssuerValidator(settings.issuer())",
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "a token signed with a key that is not the provider's is let through",
    path: `${MAIN}/ByToken.java`,
    from: "!holds(token, usable(fitting.get(0)))",
    to: "usable(fitting.get(0)) == null",
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "a token signed with nothing (alg none) is let through",
    path: `${MAIN}/ByToken.java`,
    from: "        } catch (ParseException unread) {\n            return Caller.NOBODY;",
    to: [
      "        } catch (ParseException unread) {",
      "            try {",
      "                return Caller.of(",
      "                        com.nimbusds.jwt.PlainJWT.parse(bearer.group(1))",
      "                                .getJWTClaimsSet()",
      "                                .getSubject());",
      "            } catch (ParseException neither) {",
      "                return Caller.NOBODY;",
      "            }",
    ].join("\n"),
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "an ID token is let through",
    path: `${MAIN}/ByToken.java`,
    from: "if (why != null) {",
    to: "if (why != null && claims == null) {",
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "the roles somebody has everywhere are read as the ones they have here",
    path: `${MAIN}/ByToken.java`,
    from: 'List.of("resource_access", audience, "roles")',
    to: 'List.of("realm_access", "roles")',
    noticed: "ByTokenTest",
  },
  {
    app: TOKENED_NAME,
    what: "it starts with no audience to hold a token to",
    path: `${MAIN}/ByToken.java`,
    from: 'Stream.of("OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL")',
    to: 'Stream.of("OIDC_ISSUER", "OIDC_JWKS_URL")',
    noticed: "SignInTest",
  },
  // ---- GraphQL, mounted past something that every route goes through.
  {
    app: TOKENED_NAME,
    what: "what is asked over GraphQL is not put on record",
    path: `${MAIN}/kit/Graph.java`,
    from: "Arrival arrival = records ? Intake.arrived(request) : null;",
    to: "Arrival arrival = null;",
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    ruled: true,
    what: "GraphQL is mounted without the service's way to find out who is calling",
    path: `${MAIN}/kit/GraphRoutes.java`,
    from: "served(routes), intake));",
    to: "served(routes), new Intake(headers -> Caller.NOBODY, entry -> {})));",
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    what: "GraphQL is handed the handlers of every routes there are, a project's own with them",
    path: `${MAIN}/kit/GraphRoutes.java`,
    from: "                .filter(each -> GraphServed.ROUTES.stream().anyMatch(own -> own.isInstance(each)))\n",
    to: "",
    noticed: "GraphRoutesTest",
  },
  {
    app: TOKENED_NAME,
    what: "a second set of handlers for a resource takes the place of the first in GraphQL",
    path: `${MAIN}/kit/Graph.java`,
    from: "if (handlers.put(each.name(), each) != null) {",
    to: "if (handlers.put(each.name(), each) != null && each.name().isEmpty()) {",
    noticed: "GraphTest",
  },
  {
    app: TOKENED_NAME,
    ruled: true,
    what: "a resource's rule is not asked of what comes over GraphQL",
    path: `${MAIN}/kit/Intake.java`,
    from: [
      "        return made(",
      "                resource,",
      "                asked(resource, operation, key, by.arrival()),",
      "                known(resource, by),",
      "                made);",
    ].join("\n"),
    to: [
      "        Answer answer = made.apply(by.caller());",
      "",
      "        put(asked(resource, operation, key, by.arrival()), known(resource, by), answer);",
      "        return answer;",
    ].join("\n"),
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    what: "GraphQL is answered to a GET",
    path: `${MAIN}/kit/GraphRoutes.java`,
    from: [
      "    @PostMapping",
      "    ResponseEntity<byte[]> answer(HttpServletRequest request) {",
      "        return graph.answer(request);",
      "    }",
      "",
      "    /** Named one by one: an OPTIONS that no route names is answered by Spring, with the methods. */",
      "    @RequestMapping(",
      "            method = {",
      "                RequestMethod.GET,",
    ].join("\n"),
    to: [
      "    @RequestMapping(method = {RequestMethod.POST, RequestMethod.GET})",
      "    ResponseEntity<byte[]> answer(HttpServletRequest request) {",
      "        return graph.answer(request);",
      "    }",
      "",
      "    @RequestMapping(",
      "            method = {",
    ].join("\n"),
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    what: "GraphQL is mounted past what refuses a write from another site",
    path: `${MAIN}/CrossSite.java`,
    from: "if (!refuses(request)) {",
    to: 'if (!refuses(request) || request.getRequestURI().equals("/graphql")) {',
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    what: "GraphQL is found at an address that is not written as its own",
    path: `${MAIN}/kit/KitConfiguration.java`,
    from: "if (address.indexOf(';') >= 0 || !address.startsWith(app)) {",
    to: "if (!address.startsWith(app)) {",
    noticed: "GraphqlTest",
  },
  {
    app: TOKENED_NAME,
    what: "GraphQL reads a body of any length, called anything",
    path: `${MAIN}/kit/Graph.java`,
    from: "            return Bodies.read(request);\n",
    to: [
      "            return Json.parse(",
      "                    new String(",
      "                            request.getInputStream().readAllBytes(),",
      "                            java.nio.charset.StandardCharsets.UTF_8));",
      "        } catch (java.io.IOException unread) {",
      "            throw new Refused(Answer.MALFORMED);",
      "",
    ].join("\n"),
    noticed: "GraphqlTest",
  },
  // ---- What a gateway asks of a subgraph, answered past what a route goes through.
  {
    app: CERTIFIED_NAME,
    ruled: true,
    what: "a record a gateway asks for is read as the gateway, whoever is calling",
    path: `${MAIN}/kit/GraphRun.java`,
    from: ENTITY_READ,
    to: entityReadBy('Caller.of("gateway", "maintainer"), by.arrival()'),
    noticed: "GraphqlTest",
  },
  {
    app: CERTIFIED_NAME,
    ruled: true,
    audited: true,
    what: "a record a gateway reads is not put on record",
    path: `${MAIN}/kit/GraphRun.java`,
    from: ENTITY_READ,
    to: entityReadBy("by.caller(), null"),
    noticed: "GraphqlTest",
  },
  {
    app: CERTIFIED_NAME,
    what: "the records a gateway names are not counted as reads",
    path: `${MAIN}/kit/GraphWalk.java`,
    from: "        calls += at.each() * listed.many();\n",
    to: "",
    noticed: "GraphqlTest",
  },
  {
    app: CERTIFIED_NAME,
    what: "the schema is answered under as many names as a request gives it",
    path: `${MAIN}/kit/GraphWalk.java`,
    from: "case QUERY, MUTATION -> isRenamed && name.equals(GraphEntities.SERVICE);",
    to: "case QUERY, MUTATION -> isRenamed && name.isEmpty();",
    noticed: "GraphqlTest",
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

/**
 * A project whose every resource is for somebody signed in to read, and for a role
 * to write. With `audited`, every read of one is put on record too.
 */
const ruled = (folder, audited = false) => {
  configured(folder, (config) => ({
    ...config,
    server: { ...config.server, ...(audited ? { audit: "reads-and-writes" } : {}) },
    resources: config.resources.map((entry) => ({
      ...entry,
      access: { read: "signed-in", write: ["maintainer"] },
    })),
  }));
  formation(folder, "sync");
};

const planted = (fault, at) => {
  const copy = copied(`fault-${at}`, fault.app && join(root, "examples", fault.app));

  if (fault.ruled === true) ruled(copy, fault.audited);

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
const jarOf = (folder, name = NAME) => join(folder, "build", "libs", `${name}-0.0.1.jar`);

/**
 * The jar, started on a port the system picks and on this machine alone.
 * Resolves once it says which, or with how it ended if it ended first.
 */
const started = (environment = {}, args = [], jar = jarOf(project)) =>
  new Promise((resolve) => {
    const child = spawn(JAVA, ["-jar", jar, ...args], {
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
          port,
          ask: (path, init) => fetch(`http://127.0.0.1:${port}${path}`, init),
          // With what it ended with, which is null where a signal ended it.
          stop: () =>
            new Promise((stopped) => {
              child.once("exit", (code) => stopped(code));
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

const listening = async (environment, args, jar) => {
  const service = await started(environment, args, jar);

  if (service.kind !== "listening") {
    fail(`it ended with ${service.code}:\n${service.printed.join("\n")}`);
  }

  return service;
};

/** A start that has to end by itself, and what it said. */
const ending = async (environment, args, jar) => {
  const service = await started(environment, args, jar);

  if (service.kind === "listening") {
    await service.stop();
    fail(`it started, and should not have:\n${service.printed.join("\n")}`);
  }

  return { code: service.code, said: service.printed.join("\n") };
};

const json = { "content-type": "application/json" };
const task = { method: "POST", headers: json, body: JSON.stringify({ title: "Write the docs" }) };

/** What both halves of the health check answer, as "200 {...}" each. */
const healthOf = async (service) => {
  const said = async (path) => {
    const answer = await service.ask(path);

    return `${answer.status} ${await answer.text()}`;
  };

  return { live: await said("/health"), ready: await said("/health/ready") };
};
const YES = '200 {"ok":true}';
const NO = '503 {"ok":false}';

say("the jar serves in memory, and says so");
{
  const service = await listening();
  const health = await healthOf(service);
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
  if (health.live !== YES || health.ready !== YES) {
    fail(`its health check says ${JSON.stringify(health)}`);
  }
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
    schema,
  ).then(
    () => undefined,
    (problem) => problem,
  );

  // A body that failed inside a transaction left it open, and the drop would be
  // undone with it. Where there is none this only warns.
  await client.query("rollback");
  await client.query(`drop schema "${schema}" cascade`);
  await client.end();
  if (found !== undefined) fail(found.message);
};

const held = (right, message) => {
  if (!right) throw new Error(message);
};

/** Until a check holds, for twenty seconds at the most. */
const until = async (check, what, left = 80) => {
  if (await check()) return;
  held(left > 0, `it was waited for, and did not come about: ${what}`);
  await new Promise((resolve) => setTimeout(resolve, 250));
  await until(check, what, left - 1);
};

/**
 * A way to the database that can be shut and opened again: the service is told
 * of this address, and the server itself is somebody else's to stop.
 */
const gate = async (url) => {
  const address = new URL(url);
  // Read now: the address is changed below to be this listener's own.
  const server = { port: Number(address.port || 5432), host: address.hostname };
  const through = new Set();
  const listener = createListener((socket) => {
    const onward = connect(server);

    [socket, onward].forEach((end) => {
      through.add(end);
      end.on("error", () => undefined);
      end.once("close", () => {
        through.delete(end);
        socket.destroy();
        onward.destroy();
      });
    });
    socket.pipe(onward).pipe(socket);
  });
  const open = (port) =>
    new Promise((opened) => listener.listen(port, "127.0.0.1", () => opened()));

  await open(0);

  const { port } = listener.address();

  address.hostname = "127.0.0.1";
  address.port = String(port);

  return {
    url: address.href,
    port,
    open: () => open(port),
    shut: () =>
      new Promise((shut) => {
        listener.close(() => shut());
        through.forEach((end) => end.destroy());
      }),
  };
};

const MIGRATE = ["--spring.profiles.active=migrate"];

if (databaseUrl !== undefined) {
  await inPostgres(async (url, query, schema) => {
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

    say("with its database away it is up and not ready, says no more than that, and comes back");
    const way = await gate(url);
    const third = await started({ DATABASE_URL: way.url });

    held(third.kind === "listening", third.printed.join("\n"));

    const there = await healthOf(third);

    await way.shut();
    await until(async () => (await healthOf(third)).ready !== YES, "it is not ready");

    const away = await healthOf(third);

    await way.open();
    await until(async () => (await healthOf(third)).ready === YES, "it is ready again");
    await third.stop();
    // Left open, it is a listener nothing closes, and this run never ends.
    await way.shut();
    held(
      there.live === YES && there.ready === YES,
      `with its database there it says ${JSON.stringify(there)}`,
    );
    held(
      away.live === YES && away.ready === NO,
      `with its database away it says ${JSON.stringify(away)}`,
    );

    // Each change once, however often it was asked, and nothing of where.
    // What was said, after the time, the thread and the class: the project's
    // own name is in those, and a password may be a word of it.
    const saidOfIt = third.printed
      .filter((line) => line.includes("DatabaseReady"))
      .map((line) => line.split(" : ").slice(1).join(" : "));

    held(saidOfIt.length === 2, `the log says of it:\n${saidOfIt.join("\n")}`);
    [String(way.port), decodeURIComponent(address.password || "golden"), schema].forEach((told) =>
      held(
        !saidOfIt.some((line) => line.includes(told)),
        `the log says where the database is, or as whom:\n${saidOfIt.join("\n")}`,
      ),
    );

    if (windows) {
      say(
        "SKIPPED: a stop in the middle of a request. Windows ends a process and cannot ask it to.",
      );
    } else {
      say("told to stop in the middle of a request, it answers it and then ends");
      const fourth = await started({ DATABASE_URL: url });

      held(fourth.kind === "listening", fourth.printed.join("\n"));
      await query("begin");
      await query(`lock table "SCHEMA"."tasks" in access exclusive mode`);

      const slow = fourth.ask("/tasks", task).then(
        (answer) => `${answer.status}`,
        (lost) => `lost: ${lost.cause ?? lost}`,
      );

      await until(
        async () =>
          (
            await query(
              `select 1 from pg_locks where not granted and relation = '"SCHEMA"."tasks"'::regclass`,
            )
          ).rowCount === 1,
        "the request is waiting for the table",
      );

      const ended = fourth.stop();

      await until(
        async () => fourth.printed.some((line) => line.includes("Commencing graceful shutdown")),
        "it says it is stopping",
      );
      await query("commit");

      const answered = await slow;

      held(answered === "201", `the request in flight was answered ${answered}`);
      // 128 and the signal's number, which is how Java says it was asked to end.
      held((await ended) === 143, `it ended with ${await ended}`);
      held(
        (await query(`select 1 from "SCHEMA"."tasks"`)).rowCount === 2,
        "the record of the request in flight is not there",
      );
    }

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
    // Taken out, and the project is one with an Identify bean of its own.
    server: Object.fromEntries(Object.entries(config.server).filter(([name]) => name !== "auth")),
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

// ---- Asking who is calling ---------------------------------------------------

const ISSUER = "https://sso.golden.test/realms/app";
const AUDIENCE = "golden";
const KEY_ID = "golden";

const encoded = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A token as a provider signs one, by Node's own crypto and by nothing the project has. */
const tokenFrom = (privateKey, claims = {}) => {
  const now = Math.floor(Date.now() / 1000);
  const said = `${encoded({ alg: "RS256", kid: KEY_ID, typ: "JWT" })}.${encoded({
    iss: ISSUER,
    aud: AUDIENCE,
    iat: now,
    exp: now + 300,
    ...claims,
  })}`;

  return `${said}.${sign("sha256", Buffer.from(said), privateKey).toString("base64url")}`;
};

const newKeys = () => generateKeyPairSync("rsa", { modulusLength: 2048 });

const rolesHere = (...roles) => ({ resource_access: { [AUDIENCE]: { roles } } });

/** A provider, as far as a service that checks tokens can tell: its key, at an address. */
const withProvider = async (body) => {
  const { publicKey, privateKey } = newKeys();
  const server = createServer((_, response) => {
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: KEY_ID }] }),
    );
  });

  await new Promise((listened) => server.listen(0, "127.0.0.1", listened));

  const done = await body({
    keysAt: `http://127.0.0.1:${server.address().port}/certs`,
    bearing: (claims, key = privateKey) => ({
      authorization: `Bearer ${tokenFrom(key, claims)}`,
    }),
  });

  server.closeAllConnections();
  await new Promise((closed) => server.close(closed));

  return done;
};

const JANE = "CN=DOE.JANE,O=Golden,C=US";
const SAM = "CN=ROE.SAM,O=Golden,C=US";
const PEOPLE = "CN=GOLDEN PEOPLE,O=Golden,C=US";

const certified = (subject, issuer = PEOPLE, verdict = "SUCCESS") => ({
  "x-subject": subject,
  "x-issuer": issuer,
  "x-verified": verdict,
});

/**
 * The two ways of asking. Each is run with `withCallers`, which hands over the
 * settings the jar is started with, somebody with the role a write asks for and
 * somebody without, as the headers they send and the subject they are, and a
 * number of requests that say they are the first and are nobody's.
 */
const ASKING = [
  {
    auth: "client-certificate",
    name: CERTIFIED_NAME,
    graphql: "subgraph",
    challenge: "ClientCertificate",
    unset: ["CLIENT_CERT_SUBJECT_HEADER"],
    withCallers: (body) =>
      body({
        settings: {
          CLIENT_CERT_SUBJECT_HEADER: "x-subject",
          CLIENT_CERT_ISSUER_HEADER: "x-issuer",
          CLIENT_CERT_ISSUERS: JSON.stringify([PEOPLE]),
          CLIENT_CERT_VERIFIED_HEADER: "x-verified",
          CLIENT_CERT_ROLES: JSON.stringify({ [JANE]: ["maintainer"] }),
        },
        maintainer: { headers: certified(JANE), subject: JANE, issuer: PEOPLE },
        another: { headers: certified(SAM), subject: SAM, issuer: PEOPLE },
        impostors: {
          "a certificate from another authority": certified(JANE, "CN=ELSEWHERE"),
          "a certificate that did not hold": certified(JANE, PEOPLE, "FAILED:expired"),
          "a subject sent twice": { ...certified(JANE), "x-subject": [JANE, JANE] },
        },
        // What a log may not hold: a certificate is no secret, and a turned-away issuer is said.
        secrets: [],
      }),
  },
  {
    auth: "oidc",
    name: TOKENED_NAME,
    graphql: "graph",
    challenge: "Bearer",
    unset: ["OIDC_ISSUER", "OIDC_AUDIENCE", "OIDC_JWKS_URL"],
    withCallers: (body) =>
      withProvider(({ keysAt, bearing }) => {
        const jane = { sub: "jane", ...rolesHere("maintainer") };
        const past = Math.floor(Date.now() / 1000) - 600;
        const maintainer = bearing(jane);

        return body({
          settings: { OIDC_ISSUER: ISSUER, OIDC_AUDIENCE: AUDIENCE, OIDC_JWKS_URL: keysAt },
          maintainer: { headers: maintainer, subject: "jane" },
          another: {
            headers: bearing({
              sub: "sam",
              ...rolesHere("viewer"),
              realm_access: { roles: ["maintainer"] },
            }),
            subject: "sam",
          },
          impostors: {
            "a token that expired": bearing({ ...jane, iat: past, exp: past + 300 }),
            "a token for another service": bearing({ ...jane, aud: "another" }),
            "a token signed with another key": bearing(jane, newKeys().privateKey),
            "a token signed with nothing": {
              authorization: `Bearer ${encoded({ alg: "none", kid: KEY_ID })}.${maintainer.authorization.split(".")[1]}.`,
            },
            "an ID token": bearing({ ...jane, typ: "ID" }),
            "a token sent twice": {
              authorization: [maintainer.authorization, maintainer.authorization],
            },
          },
          secrets: [maintainer.authorization.split(".")[1]],
        });
      }),
  },
];

/**
 * A request as it is written: a header given as a list is sent as that many
 * lines, which `fetch` would put together into one.
 */
const sent = ({ port }, path, { method = "GET", headers = {}, body } = {}) =>
  new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, method, headers, agent: false }, (response) => {
      const parts = [];

      response.on("data", (part) => parts.push(part));
      response.once("error", reject);
      response.once("end", () =>
        resolve({
          status: response.statusCode,
          challenge: response.headers["www-authenticate"],
          json: JSON.parse(Buffer.concat(parts).toString("utf8")),
        }),
      );
    })
      .once("error", reject)
      .end(body);
  });

/** The entries of the audit record among the lines a service printed. */
const recordedIn = (printed) =>
  printed
    .filter((line) => line.startsWith("{") && line.includes('"log":"audit"'))
    .map((line) => JSON.parse(line));

/** The task of the routes' own requests, asked for over GraphQL, and what may be asked back of it. */
const MUTATION = JSON.stringify({
  query: "mutation ($input: TaskInput!) { made: createTask(input: $input) { id title } }",
  variables: { input: JSON.parse(task.body) },
});

/**
 * The service asked over GraphQL for what it was asked by a route, which is what
 * it is held to: the refusals are the ones the routes gave, word for word.
 */
const askedOverGraph = async (service, { maintainer, another, routes }) => {
  const over = (headers, body = MUTATION, method = "POST") =>
    sent(service, "/graphql", { method, headers: { ...json, ...headers }, body });
  const said = ({ json: answer }) => JSON.stringify(answer.errors?.[0]?.extensions);
  const stored = async () =>
    (await sent(service, "/tasks", { headers: maintainer.headers })).json.total;
  const before = await stored();
  const nobody = await over({});
  const without = await over(another.headers);
  const elsewhere = await over({ ...maintainer.headers, "sec-fetch-site": "cross-site" });
  const asked = await over(maintainer.headers, MUTATION, "PUT");

  held(nobody.status === 200, `over GraphQL nobody was answered ${nobody.status}`);
  held(said(nobody) === JSON.stringify(routes.nobody.json), `nobody was told ${said(nobody)}`);
  held(nobody.challenge === routes.nobody.challenge, `and to bring ${nobody.challenge}`);
  held(said(without) === JSON.stringify(routes.refused.json), `without the role: ${said(without)}`);
  held(
    elsewhere.status === 403 &&
      JSON.stringify(elsewhere.json) === JSON.stringify(routes.elsewhere.json),
    `from another site GraphQL answered ${elsewhere.status} ${JSON.stringify(elsewhere.json)}`,
  );
  held(asked.status === 404, `GraphQL answered a PUT ${asked.status}`);
  held((await stored()) === before, "a mutation that was refused was stored");

  const { made } = (await over(maintainer.headers)).json.data;

  held(made?.title === "Write the docs", `with the role it made ${JSON.stringify(made)}`);
  held((await stored()) === before + 1, "what the mutation made is not in the routes' list");

  const byRoute = (await sent(service, `/tasks/${made.id}`, { headers: another.headers })).json;
  const query = JSON.stringify({
    query: "query ($id: ID!) { task(id: $id) { id title } tasks { total } }",
    variables: { id: made.id },
  });
  const read = (await over(another.headers, query)).json;

  held(byRoute.title === made.title, `the route reads ${JSON.stringify(byRoute)}`);
  held(
    JSON.stringify(read.data) === JSON.stringify({ task: made, tasks: { total: before + 1 } }),
    `GraphQL reads ${JSON.stringify(read)}`,
  );
  held(
    ((await over({}, query)).json.data?.task ?? null) === null,
    "nobody read a record over GraphQL",
  );

  return made;
};

const NO_TASK = "00000000-0000-4000-8000-000000000000";

/**
 * The same service asked what a gateway asks: its schema, and a record by its key,
 * as somebody who may read it and as nobody. Each is held to the route's answer.
 */
const askedByAGateway = async (service, { maintainer, another, made, schema }) => {
  const over = (headers, body) =>
    sent(service, "/graphql", {
      method: "POST",
      headers: { ...json, ...headers },
      body: JSON.stringify(body),
    });
  const byRoute = (headers) => sent(service, `/tasks/${made.id}`, { headers });
  const entities = (headers, ids) =>
    over(headers, {
      query:
        "query ($r: [_Any!]!) { _entities(representations: $r) { __typename ... on Task { id title } } }",
      variables: { r: ids.map((id) => ({ __typename: "Task", id })) },
    });
  const described = await over({}, { query: "{ _service { sdl } }" });
  const renamed = await over({}, { query: "{ s: _service { sdl } }" });

  held(described.json.data?._service?.sdl === schema, "the schema is not the one it was built of");
  held(renamed.status === 422, `its schema under another name was answered ${renamed.status}`);

  const refused = await byRoute({});
  const nobody = await entities({}, [made.id, NO_TASK]);

  held(refused.status === 401, `nobody read the record by its route: ${refused.status}`);
  held(
    JSON.stringify(nobody.json.data) === JSON.stringify({ _entities: [null, null] }) &&
      nobody.challenge === refused.challenge &&
      JSON.stringify(nobody.json.errors.map((one) => one.extensions)) ===
        JSON.stringify([refused.json, refused.json]),
    `a gateway with nobody behind it was answered ${JSON.stringify(nobody)}`,
  );

  const read = await byRoute(another.headers);
  const somebody = await entities(another.headers, [made.id, NO_TASK, made.id]);
  const record = { __typename: "Task", id: read.json.id, title: read.json.title };

  held(read.status === 200, `the route answered ${read.status}`);
  held(
    JSON.stringify(somebody.json) ===
      JSON.stringify({ data: { _entities: [record, null, record] } }),
    `a gateway with somebody behind it was answered ${JSON.stringify(somebody)}`,
  );

  const many = await entities(
    maintainer.headers,
    Array.from({ length: 202 }, () => made.id),
  );

  held(many.status === 422, `202 records in one request were answered ${many.status}`);
};

/** Who read the one record, in `askedOverGraph` and then in `askedByAGateway`, and how it went. */
const readsDue = ({ maintainer, another }) => [
  { who: another.subject, status: 200 },
  { who: another.subject, status: 200 },
  { who: "anonymous", status: 401 },
  { who: "anonymous", status: 401 },
  { who: "anonymous", status: 401 },
  { who: another.subject, status: 200 },
  // Once, though the request names it twice.
  { who: another.subject, status: 200 },
  { who: maintainer.subject, status: 422 },
];

for (const { auth, name, challenge, unset, withCallers, graphql } of ASKING) {
  const created = join(root, "examples", name);

  say(`--auth ${auth}: a sync of it changes nothing`);
  {
    const answered = execFileSync(process.execPath, [cli, "sync", "--dry-run"], {
      cwd: created,
      env: { ...env, NO_COLOR: "1" },
      encoding: "utf8",
    });

    if (!answered.includes("Up to date")) fail(`it would write something:\n${answered}`);
  }

  say(`--auth ${auth}: gradlew check bootJar, with no database named`);
  // The build that may fetch: see the top of this file.
  built(created, ["check", "bootJar"], { online: auth === "oidc" });

  {
    say(`--auth ${auth} --graphql ${graphql}: its lock files are the ones Gradle writes`);
    const locked = copied(`locked-${auth}`, created);

    built(locked, ["dependencies", "--write-locks"]);
    ["gradle.lockfile", "buildscript-gradle.lockfile"].forEach((file) => {
      if (reading(locked)(file) !== reading(created)(file)) {
        fail(`Gradle writes another ${file} than the one the project is created with`);
      }
    });
  }

  say(`--auth ${auth}: it does not start untold, and says which setting is missing`);
  {
    const untold = await ending({}, [], jarOf(created, name));

    if (untold.code === 0) fail("it ended as if it had done what it was asked");
    unset
      .filter((setting) => !untold.said.includes(setting))
      .forEach((setting) => fail(`it did not name ${setting}:\n${untold.said}`));
  }

  say(`--auth ${auth}: with a role asked for by a write, it is as sound`);
  const copy = copied(auth, created);
  const isSubgraph = graphql === "subgraph";

  ruled(copy, isSubgraph);
  built(copy, ["check", "bootJar"], { database: databaseUrl });

  /** Asked as each of them, with the records in memory or in Postgres. */
  const walked = (environment, stored) =>
    withCallers(async ({ settings, maintainer, another, impostors, secrets }) => {
      const service = await started({ ...settings, ...environment }, [], jarOf(copy, name));

      held(service.kind === "listening", `it ended:\n${service.printed.join("\n")}`);

      const whoAmI = async (headers) => (await sent(service, "/whoami", { headers })).json;
      const write = (headers) =>
        sent(service, "/tasks", { ...task, headers: { ...json, ...headers } });
      const list = (headers) => sent(service, "/tasks", { headers });

      const asked = await (async () => {
        const nobody = await write({});

        held(nobody.status === 401, `nobody was answered ${nobody.status}`);
        held(
          nobody.challenge === challenge,
          `nobody was told to come back with ${nobody.challenge}`,
        );
        held((await list({})).status === 401, "nobody read the list");
        held((await whoAmI({})).kind === "anonymous", "nobody is somebody");

        for (const [what, headers] of Object.entries(impostors)) {
          const answered = await write(headers);

          held(answered.status === 401, `${what} was answered ${answered.status}`);
          held(
            (await whoAmI(headers)).kind === "anonymous",
            `${what} is ${JSON.stringify(await whoAmI(headers))}`,
          );
        }

        const refused = await write(another.headers);
        const read = await list(another.headers);

        held(refused.status === 403, `without the role it was answered ${refused.status}`);
        held(
          read.status === 200 && read.json.items.length === 0,
          "a write that was refused was stored, or the list was refused",
        );

        // With the role, and by a browser that says another site's page had it send this.
        const elsewhere = await write({
          ...maintainer.headers,
          "sec-fetch-site": "cross-site",
        });

        held(elsewhere.status === 403, `from another site it was answered ${elsewhere.status}`);
        held(elsewhere.json.error === "cross_site", "it was refused for something else");

        const made = await write(maintainer.headers);

        held(made.status === 201, `with the role it was answered ${made.status}`);

        const listed = (await list(maintainer.headers)).json;

        held(listed.items.length === 1, `the list is ${JSON.stringify(listed)}`);

        const madeOverGraph = await askedOverGraph(service, {
          maintainer,
          another,
          routes: { nobody, refused, elsewhere },
        });

        if (isSubgraph) {
          await askedByAGateway(service, {
            maintainer,
            another,
            made: madeOverGraph,
            schema: reading(copy)("src/main/resources/schema.graphqls"),
          });
        }
        held(
          JSON.stringify(await whoAmI(maintainer.headers)) ===
            JSON.stringify({
              kind: "identified",
              subject: maintainer.subject,
              roles: ["maintainer"],
              ...(maintainer.issuer === undefined ? {} : { issuer: maintainer.issuer }),
            }),
          `whoami says ${JSON.stringify(await whoAmI(maintainer.headers))}`,
        );
        await stored?.();

        return madeOverGraph;
      })().then(
        (madeOverGraph) => ({ madeOverGraph }),
        (problem) => ({ problem }),
      );

      await service.stop();
      if (asked.problem !== undefined) throw asked.problem;

      const entries = recordedIn(service.printed);
      const who = ({ caller, status }) => ({ who: caller?.subject ?? caller?.kind, status });
      const isRead = ({ operation }) => operation === "read" || operation === "list";
      const recorded = entries.filter((entry) => !isRead(entry)).map(who);
      const nobodys = 1 + Object.keys(impostors).length;
      const expected = [
        ...Array.from({ length: nobodys }, () => ({ who: "anonymous", status: 401 })),
        { who: another.subject, status: 403 },
        { who: maintainer.subject, status: 201 },
        // The same three over GraphQL. What was refused for where it came from, or
        // asked by another method, reached no handler, by either way in.
        { who: "anonymous", status: 401 },
        { who: another.subject, status: 403 },
        { who: maintainer.subject, status: 201 },
      ];

      held(
        JSON.stringify(recorded) === JSON.stringify(expected),
        `the audit record says ${JSON.stringify(recorded)}`,
      );
      // Of the one record both ways in were asked for. Where reads are not put on
      // record there is none of them, and so none to hold.
      const reads = entries.filter(isRead);
      const ofIt = reads.filter(({ key }) => key === asked.madeOverGraph.id).map(who);

      held(
        isSubgraph
          ? JSON.stringify(ofIt) === JSON.stringify(readsDue({ maintainer, another }))
          : reads.length === 0,
        `the audit record says of who read it ${JSON.stringify(isSubgraph ? ofIt : reads)}`,
      );
      secrets.forEach((secret) =>
        held(
          !service.printed.some((line) => line.includes(secret)),
          "it wrote a caller's token to its log",
        ),
      );
    });

  say(`--auth ${auth}: nobody, somebody without the role and somebody with it, in memory`);
  await walked({}).catch((problem) => fail(problem.message));

  if (databaseUrl !== undefined) {
    await inPostgres(async (url, query) => {
      say(
        `--auth ${auth}: it migrates with none of the settings, and is asked the same on Postgres`,
      );
      const migrated = await started({ DATABASE_URL: url }, MIGRATE, jarOf(copy, name));

      if (migrated.kind === "listening") await migrated.stop();
      held(
        migrated.kind === "ended" && migrated.code === 0,
        `it ended with ${migrated.code}:\n${migrated.printed.join("\n")}`,
      );
      await walked({ DATABASE_URL: url }, async () =>
        held(
          (await query(`select 1 from "SCHEMA"."tasks"`)).rowCount === 2,
          "the rows are not the ones that were made",
        ),
      );
    });
  }
  rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
}

say('a project created open starts asking: "auth" is set, then sync and upgrade');
{
  const copy = copied("asking");

  configured(copy, (config) => ({
    ...config,
    server: { ...config.server, auth: "oidc" },
    resources: config.resources.map((entry) => ({
      ...entry,
      access: { read: "signed-in", write: ["maintainer"] },
    })),
  }));
  formation(copy, "sync");
  formation(copy, "upgrade");

  if (!existsSync(join(copy, MAIN, "SignIn.java"))) fail("nothing wrote SignIn.java");
  built(copy, ["check"], { database: databaseUrl });
}

say('a project created without GraphQL is given it: "graphql" is set, and sync says what is next');
{
  const copy = copied("switched");
  const like = join(scratch, "created-with-it");
  const syncing = () =>
    spawnSync(process.execPath, [cli, "sync"], {
      cwd: copy,
      env: { ...env, NO_COLOR: "1" },
      encoding: "utf8",
    });
  const told = (what, words) => {
    const { status, stdout, stderr } = syncing();
    const said = `${stdout}${stderr}`.replace(/\s+/g, " ");

    if (status !== 0) fail(`${what}, the sync ended with ${status}:\n${said}`);
    words
      .filter((word) => !said.includes(word))
      .forEach((word) => fail(`${what}, it does not say ${word}:\n${said}`));

    return said;
  };
  const LIBRARY = "com.graphql-java:graphql-java";
  const LOCK = "./gradlew dependencies --write-locks";

  configured(copy, (config) => ({ ...config, server: { ...config.server, graphql: "graph" } }));
  told("with the library in no file", ["build.gradle", `implementation '${LIBRARY}'`, LOCK]);

  const starter = "    implementation 'org.springframework.boot:spring-boot-starter-webmvc'\n";

  swap(copy, "build.gradle", starter, `${starter}    implementation '${LIBRARY}'\n`);
  told("with the library in the build alone", ["gradle.lockfile", LOCK]);
  built(copy, ["dependencies", "--write-locks"]);
  if (told("with both", []).includes(LIBRARY)) fail("with both, it still names the library");

  formation(
    scratch,
    ...["create", like, "--template", "spring-service", "--graphql", "graph"],
    ...["--name", NAME, "--java-package", PACKAGE],
  );
  const sources = readdirSync(join(like, "src"), { recursive: true })
    .map((path) => join("src", String(path)))
    .filter((path) => /\.\w+$/.test(path));

  if (!sources.some((path) => path.endsWith("GraphqlTest.java"))) fail("there is no GraphqlTest");
  ["gradle.lockfile", "buildscript-gradle.lockfile", ...sources]
    .filter((path) => !existsSync(join(copy, path)) || reading(copy)(path) !== reading(like)(path))
    .forEach((path) => fail(`${path} is not what one created with GraphQL has`));
  built(copy, ["check"], { database: databaseUrl });
}

// ---- What its own tests notice -----------------------------------------------

FAULTS.forEach((fault, at) => {
  if (fault.inPostgres === true && databaseUrl === undefined) {
    say(`SKIPPED, with no database: ${fault.what}`);
    return;
  }

  say(`noticed: ${fault.what}`);

  const copy = planted(fault, at);
  // One in how callers are found out is asked of the one test it is for: that the
  // whole build fails with a test is seen with the faults of the first project.
  const ran = gradle(
    copy,
    fault.app === undefined ? ["check"] : ["test", "--tests", `*.${fault.noticed}`],
    { database: databaseUrl, quiet: true },
  );
  const failed = failuresIn(copy);

  if (ran.status === 0) fail("nobody noticed: the build passed");
  if (!failed.some((name) => name.includes(fault.noticed))) {
    fail(
      `the build failed, and not in ${fault.noticed}. Failing: ${failed.join(", ") || "no test"}.\n${ran.stdout}\n${ran.stderr}`,
    );
  }
  console.log(`   in ${failed.map((name) => name.replace(/^TEST-|\.xml$/g, "")).join(", ")}`);
  rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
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
