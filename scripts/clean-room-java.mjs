// A Java project, from what would be published, and then as it is deployed: as
// an image, and in compose beside a Postgres server.
//
//   pnpm clean-room:java                               the service
//   pnpm clean-room:java --auth client-certificate     the service, going by a certificate
//   pnpm clean-room:java --auth oidc                   the service, checking tokens
//   pnpm clean-room:java --keep                        leave the temp folder behind to look at
//
// After a build. It needs Docker, and no Java: the image builds the service
// with the Java it starts from.
//
// It is `clean-room-rust.mjs` for the Java template, and shorter. Every
// package is packed as it would be published, the CLI is installed from the
// tarballs with npm in a folder outside the repository, and the project is
// created by that installed CLI. What the project's own build says of it is
// asked elsewhere (`golden-app-java.mjs`), so here it goes straight to what
// only an image shows:
//
// - The image its Dockerfile builds: it serves on a file system it cannot
//   write to but for /tmp, as a user that is not root, holds no compiler and
//   no source, and reports itself healthy.
// - `docker compose up`: a Postgres server, the migrations as a step of their
//   own, every connection to the database encrypted, a record written through
//   the API, and still there after a `down` and an `up`.
// - With the database stopped it is up and not ready, and ready again once it
//   is back.
// - Told to stop in the middle of a request, it answers it and then ends. This
//   is a real SIGTERM, sent to Java as the first process of a container.
// - Its Kubernetes files make what they say they make (`kubectl kustomize`),
//   where there is a kubectl. On CI there has to be.
//
// Created to ask who is calling, it is held to what `sign-ins.mjs` holds a
// project in any language to: told nothing it does not start, and told who to
// believe it takes a caller for whoever that says and for nobody else. With
// `--auth oidc` the keys come from a stand-in for a provider in the next
// container, unencrypted first, and then over HTTPS under an authority of its
// own, whose certificate the container is given as `OIDC_CA_FILE`.
//
// NOT here, where the Rust journey has them: a cluster. Nothing applies these
// Kubernetes files to one, and a mistake only a cluster would refuse is one
// this does not find. There are no Terraform files for Java, so none are
// checked.
//
// The container steps need a Docker engine. On CI they are required. Where
// there is none they say they were skipped, loudly, and the rest stands.
//
// It needs the network: npm's registry, Docker Hub for the images, and
// Gradle's and Maven Central's for the build inside one.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { failureNoted, stepBegun, stepEnded } from "./job-summary.mjs";
import { overARegistry } from "./registry-faults.mjs";
import {
  SIGN_INS,
  answered,
  ask,
  asks,
  authorityInCompose,
  callerFault,
  elsewhereFault,
  keysBesideOf,
  parsed,
  readmeFault,
  serveKeysBeside,
} from "./sign-ins.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const packagesDir = join(root, "packages");
const WINDOWS = process.platform === "win32";
const PROJECT = "my-api";
const PACKAGE = "com.example.journey";
const PORT = 8080;
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const started = Date.now();

const USAGE = "usage: node scripts/clean-room-java.mjs [--auth <choice>] [--keep]";

const SOURCE = `src/main/java/${PACKAGE.replaceAll(".", "/")}`;
/** What the project is promised to hold, and by the way it asks who is calling. */
const PROMISED = [
  "build.gradle",
  "gradlew",
  "gradle/wrapper/gradle-wrapper.jar",
  `${SOURCE}/Application.java`,
  `${SOURCE}/kit/Health.java`,
  `${SOURCE}/tasks/TaskPostgresRepository.java`,
  "src/main/resources/db/changelog/migrations/0001_create_tasks.sql",
  "Dockerfile",
  ".dockerignore",
  "compose.yaml",
  ".github/workflows/ci.yml",
  "deploy/kubernetes/base/api.yaml",
  "deploy/kubernetes/local/postgres.yaml",
  "README.md",
  "formation.config.json",
];
const PROMISED_BY = {
  none: [],
  "client-certificate": [`${SOURCE}/ByCertificate.java`, `${SOURCE}/SignIn.java`],
  oidc: [`${SOURCE}/ByToken.java`, `${SOURCE}/SignIn.java`],
};

const request = (argv) => {
  try {
    const { values } = parseArgs({
      // Some versions of pnpm hand the `--` before a flag on with it.
      args: argv[0] === "--" ? argv.slice(1) : argv,
      options: {
        auth: { type: "string", default: "none" },
        keep: { type: "boolean", default: false },
      },
    });

    return Object.hasOwn(PROMISED_BY, values.auth)
      ? { kind: "run", ...values }
      : {
          kind: "usage",
          message: `No project created with --auth "${values.auth}" is walked here. There are: ${Object.keys(PROMISED_BY).join(", ")}.`,
        };
  } catch (cause) {
    return { kind: "usage", message: cause instanceof Error ? cause.message : String(cause) };
  }
};

const asked = request(process.argv.slice(2));

// Refused before anything is made, as in `clean-room-rust.mjs`.
if (asked.kind === "usage") {
  console.error(`${asked.message}\n${USAGE}`);
  process.exit(2);
}

const AUTH = asked.auth;
const SIGN_IN = SIGN_INS[AUTH];
const ASKS = asks(SIGN_IN);

// ---- Commands, steps and what is tidied away ------------------------------------------

const clean = mkdtempSync(join(tmpdir(), "formation-clean-room-java-"));
const cleaned = [];

/**
 * A command, waited for, and stopped for running too long with a signal it
 * cannot catch (`sh` in clean-room-rust.mjs says why). npm and pnpm are
 * scripts on Windows, which only a shell can start.
 */
const shOnce = (command, args, { timeout = 15 * MINUTE, ...options } = {}) => {
  const ran = spawnSync(command, args, {
    encoding: "utf8",
    shell: WINDOWS && ["npm", "pnpm"].includes(command),
    maxBuffer: 64 * 1024 * 1024,
    timeout,
    killSignal: "SIGKILL",
    ...options,
  });

  return {
    status: ran.status,
    stdout: ran.stdout ?? "",
    said: `${ran.stdout ?? ""}${ran.stderr ?? ""}${ran.error === undefined ? "" : `\n${ran.error.message}`}`,
  };
};

// Through `overARegistry`: a docker command a registry failed is run again
// (`scripts/registry-faults.mjs`).
const sh = overARegistry(shOnce, ({ said }) => said);

const docker = (args, options) => sh("docker", args, options);

const tail = ({ said }) => said.trim().split("\n").slice(-15).join("\n        ");

const putAway = (args, options) =>
  cleaned.push(() => docker(args, { timeout: 2 * MINUTE, ...options }));

const tidy = () => {
  cleaned.splice(0).forEach((undo) => undo());
  if (asked.keep) return;
  try {
    rmSync(clean, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  } catch (cause) {
    console.error(`\n${clean} could not be removed, and is left there: ${cause?.message ?? cause}`);
  }
};

const fail = (step, message) => {
  console.error(`\nFAILED  ${step}\n        ${message}`);
  failureNoted(step, message);
  tidy();
  process.exit(1);
};

const steps = [];
/** A step answers nothing, or `true`, where it held, and otherwise what was wrong. */
const step = async (title, body) => {
  const since = Date.now();

  stepBegun(title);

  const outcome = await Promise.resolve()
    .then(body)
    .catch(
      (cause) =>
        `scripts/clean-room-java.mjs itself threw, which is a fault in the harness and not a finding about the product:\n${cause?.stack ?? cause}`,
    );

  if (outcome !== undefined && outcome !== true) fail(title, String(outcome));
  steps.push(title);
  stepEnded(`ok (${((Date.now() - since) / SECOND).toFixed(1)}s)`);
  console.log(`  ok  ${title}  (${((Date.now() - since) / SECOND).toFixed(1)}s)`);
};

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

/** Until a check holds, asked every half a second, for so long. Resolves whether it ever did. */
const within = async (check, milliseconds) => {
  const deadline = Date.now() + milliseconds;
  const attempt = async () => {
    if (await check()) return true;
    if (Date.now() > deadline) return false;
    await pause(500);
    return attempt();
  };

  return attempt();
};

console.log(
  `A Java project${ASKS ? ` created with --auth ${AUTH}` : ""} from what would be published, in ${clean}\n`,
);

// ---- What would be published, and the project -----------------------------------------

const tarballs = join(clean, "tarballs");
const install = join(clean, "install");
const project = join(clean, PROJECT);
const publishable = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(join(packagesDir, entry.name, "package.json"), "utf8")))
  .filter((manifest) => manifest.private !== true)
  .map((manifest) => manifest.name)
  .sort();

await step("pnpm pack, for every package that would be published", () => {
  const packed = sh(
    "pnpm",
    [...publishable.flatMap((name) => ["--filter", name]), "pack", "--pack-destination", tarballs],
    { cwd: root },
  );

  if (packed.status !== 0) return tail(packed);

  const made = readdirSync(tarballs).filter((name) => name.endsWith(".tgz"));

  return (
    made.length === publishable.length || `${publishable.length} packages, ${made.length} tarballs`
  );
});

await step("npm install of the CLI, from the tarballs, outside the repository", () => {
  const made = readdirSync(tarballs);
  // `@formationjs/cli` is `formationjs-cli-<version>.tgz`.
  const tarballOf = (name) => {
    const stem = `${name.replace(/^@/, "").replace("/", "-")}-`;
    const found = made.find((file) => file.startsWith(stem) && /^\d/.test(file.slice(stem.length)));

    return found === undefined ? undefined : `file:${join(tarballs, found).split(sep).join("/")}`;
  };
  const overrides = Object.fromEntries(publishable.map((name) => [name, tarballOf(name)]));
  const missing = publishable.filter((name) => overrides[name] === undefined);

  if (missing.length > 0) return `no tarball for ${missing.join(", ")}`;

  mkdirSync(install);
  writeFileSync(
    join(install, "package.json"),
    JSON.stringify({
      name: "clean-room-java",
      private: true,
      dependencies: { "@formationjs/cli": overrides["@formationjs/cli"] },
      overrides,
    }),
  );

  const installed = sh("npm", ["install", "--no-audit", "--no-fund"], { cwd: install });

  return installed.status === 0 || tail(installed);
});

const CHOICES = [
  ...["--template", "spring-service", "--java-package", PACKAGE],
  ...(ASKS ? ["--auth", AUTH] : []),
];

await step(`formation create ${PROJECT} ${CHOICES.join(" ")}`, () => {
  const bin = join(install, "node_modules", "@formationjs", "cli", "dist", "bin.js");
  const created = sh(process.execPath, [bin, "create", PROJECT, ...CHOICES], { cwd: clean });

  if (created.status !== 0) return tail(created);

  const reading = (path) => readFileSync(join(project, path), "utf8");
  const promised = [...PROMISED, ...PROMISED_BY[AUTH]];
  const absent = promised.filter((path) => !existsSync(join(project, path)));

  if (absent.length > 0) return `not written: ${absent.join(", ")}`;

  const chosen = parsed(reading("formation.config.json"))?.server?.auth;

  if (chosen !== AUTH) {
    return `created with --auth ${AUTH}, formation.config.json says "auth": ${JSON.stringify(chosen)}`;
  }

  const unoffered = readmeFault(SIGN_IN, reading("README.md"));

  if (unoffered !== undefined) return unoffered;

  // The jar is no text, and holds whatever bytes it holds.
  const unrendered = promised
    .filter((path) => !path.endsWith(".jar"))
    .filter((path) => /\{\{[a-z]+\}\}/.test(reading(path)));

  return unrendered.length === 0 || `a template variable was left in ${unrendered.join(", ")}`;
});

// ---- Its Kubernetes files --------------------------------------------------------------

const kubectl = sh("kubectl", ["version", "--client"]);

if (kubectl.status !== 0 && process.env.CI === undefined) {
  console.log("\n  SKIPPED  what its Kubernetes files make: there is no kubectl here.\n");
} else {
  await step("kubectl kustomize: its files for a cluster of one's own make what they say", () => {
    const built = sh("kubectl", ["kustomize", "deploy/kubernetes/local"], { cwd: project });

    if (built.status !== 0) return tail(built);

    const kinds = [...built.stdout.matchAll(/^kind: (\w+)$/gm)].map(([, kind]) => kind);
    const absent = [
      "Namespace",
      "Deployment",
      "Service",
      "PodDisruptionBudget",
      "Job",
      "NetworkPolicy",
      "StatefulSet",
      "Secret",
    ].filter((kind) => !kinds.includes(kind));
    const said = [
      "path: /health/ready\n",
      "path: /health\n",
      "readOnlyRootFilesystem: true\n",
      "runAsNonRoot: true\n",
      "value: /etc/database-password/password\n",
      "- --spring.profiles.active=migrate\n",
      `image: ${PROJECT}:local\n`,
    ].filter((line) => !built.stdout.includes(line));

    return absent.length + said.length === 0
      ? true
      : `it makes no ${[...absent, ...said.map((line) => JSON.stringify(line))].join(", no ")}`;
  });
}

// ---- As an image, and in compose --------------------------------------------------------

const engine = docker(["info", "--format", "{{.ServerVersion}}"]);

if (engine.status !== 0) {
  if (process.env.CI !== undefined)
    fail("a Docker engine", "none answered, and on CI the container steps are required");

  console.log("\n  SKIPPED  the container steps: no Docker engine answered.");
} else {
  const image = `formation-clean-room-java-${process.pid}`;
  const container = `${image}-alone`;
  const standIn = `${image}-provider`;
  const network = `${image}-beside`;
  const keysBeside = keysBesideOf(standIn);
  const BESIDE = SIGN_IN.keys ? ["--network", network] : [];
  const compose = (args, options) =>
    docker(["compose", "--project-name", image, ...args], { cwd: project, ...options });
  const told = (outcome) =>
    outcome.kind === "held" ? true : `${outcome.why}\n${outcome.output}`.trim();
  const envOf = (settings) =>
    Object.entries(settings).flatMap(([name, value]) => ["--env", `${name}=${value}`]);

  // In the order they can be taken away in: the stand-in before the network
  // compose made, and this run's own network after every container on it.
  putAway(["rm", "--force", standIn]);
  putAway(["rm", "--force", container]);
  putAway(["compose", "--project-name", image, "down", "--volumes", "--rmi", "local"], {
    cwd: project,
  });
  putAway(["rmi", "--force", image]);
  putAway(["network", "rm", network]);

  const json = { "content-type": "application/json" };
  const writing = {
    method: "POST",
    headers: { ...json, ...SIGN_IN.somebody },
    body: JSON.stringify({ title: "Write the docs" }),
  };
  /** What is wrong with the two halves of the health check at an address, or nothing. */
  const healthFault = async (base, ready) => {
    const live = await ask(`${base}/health`);
    const sent = await ask(`${base}/health/ready`);
    const expected = `${ready ? 200 : 503} {"ok":${ready}}`;

    if (`${live.status} ${live.text}` !== '200 {"ok":true}') {
      return `/health answered ${answered(live)}: ${live.text.slice(0, 200)}`;
    }

    return `${sent.status} ${sent.text}` === expected
      ? undefined
      : `/health/ready answered ${answered(sent)}, and not ${expected}: ${sent.text.slice(0, 200)}`;
  };
  const exitOf = (name) =>
    docker(["inspect", "--format", "{{.State.ExitCode}}", name]).stdout.trim();

  await step("docker build: the project's own Dockerfile makes an image", () => {
    const built = docker(["build", "--tag", image, "."], { cwd: project });

    return built.status === 0 || tail(built);
  });

  /** The image started with these flags, which has to stop and say this. */
  const stopsSaying = (flags, expected) => {
    const ran = docker(["run", "--name", container, ...flags, image], { timeout: MINUTE });

    docker(["rm", "--force", container]);

    return ran.status !== 0 && ran.status !== null && ran.said.includes(expected)
      ? true
      : `it ended with ${ran.status}, and "${expected}" was wanted of it: ${tail(ran)}`;
  };

  if (ASKS) {
    await step("docker run, told nothing: it does not start, and says what it lacks", () =>
      stopsSaying([], SIGN_IN.untold),
    );
  }

  if (SIGN_IN.keys) {
    // A Java project has no Node, so the stand-in runs on the one the
    // TypeScript service is built on, read from the template as it was
    // installed: the image the other journeys run it on.
    await step("a provider's keys, served from a container beside the project's", async () =>
      told(
        await serveKeysBeside({
          dockerfile: join(
            ...[install, "node_modules", "@formationjs", "project", "templates", "service"],
            ...["base", "Dockerfile"],
          ),
          named: "installed template service's Dockerfile",
          name: standIn,
          network,
        }),
      ),
    );

    await step(
      "docker run, told of keys in the next container and not that they come unencrypted: it does not start, and says why",
      () =>
        stopsSaying([...BESIDE, ...envOf(SIGN_IN.told({ url: keysBeside.url }))], SIGN_IN.unsaid),
    );
  }

  await step(
    `docker run, on a file system it cannot write to but for /tmp: it serves, as nobody special, with no compiler, healthy, and stops when asked${SIGN_IN.asWhom}`,
    async () => {
      const ran = docker([
        ...["run", "--detach", "--name", container, "--read-only", "--tmpfs", "/tmp"],
        ...["--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "768m"],
        ...["--publish", `127.0.0.1::${PORT}`, ...BESIDE, ...envOf(SIGN_IN.told(keysBeside))],
        image,
      ]);

      if (ran.status !== 0) return tail(ran);

      const port = docker(["port", container, `${PORT}/tcp`])
        .stdout.trim()
        .split(":")
        .pop();
      const base = `http://127.0.0.1:${port}`;

      // A question lost while nothing listens yet is asked again soon: see `ask`.
      const up = async () => (await ask(`${base}/health`, {}, 3 * SECOND)).status === 200;

      if (!(await within(up, MINUTE))) {
        return `nothing answered from outside the container: ${tail(docker(["logs", container]))}`;
      }

      const created = await ask(`${base}/tasks`, writing);

      if (created.status !== 201) return `a create answered ${answered(created)}`;

      const fault =
        (await healthFault(base, true)) ??
        (await callerFault(SIGN_IN, base, "")) ??
        (await elsewhereFault(SIGN_IN, base, ""));

      if (fault !== undefined) return fault;

      const inside = (...command) => docker(["exec", container, ...command]);
      const user = `${inside("id", "-u").stdout.trim()}:${inside("id", "-g").stdout.trim()}`;

      if (user !== "10001:10001") return `it runs as "${user}"`;

      // As root, who can look everywhere: to the user it runs as, a folder it
      // may not open and a folder that is not there are the same.
      const looked = docker([
        ...["exec", "--user", "0", container, "sh", "-c"],
        "test -d /root && ! command -v javac && ! test -e /root/.gradle",
      ]);

      if (looked.status !== 0) {
        return "the image still holds a compiler, or what Gradle fetched";
      }

      const held = inside("ls", "-A", "/app").stdout.trim();

      if (held !== "service.jar") return `the image holds, where it runs from: ${held}`;

      const health = () =>
        docker(["inspect", "--format", "{{.State.Health.Status}}", container]).stdout.trim();

      if (!(await within(() => health() === "healthy", MINUTE))) {
        return `the image's own health check says "${health()}"`;
      }

      docker(["stop", "--time", "20", container]);

      // 128 and the number of SIGTERM: Java was asked to end, and did.
      return exitOf(container) === "143" || `asked to stop, it ended with ${exitOf(container)}`;
    },
  );

  await step(
    `docker compose up: migrations as a step of their own, its connections to Postgres encrypted, a record still there after down and up, not ready while the database is stopped, and a request answered that was in flight when it was told to stop${SIGN_IN.asWhom}`,
    async () => {
      const file = join(project, "compose.yaml");
      const original = readFileSync(file, "utf8");
      const published = `- "127.0.0.1:${PORT}:${PORT}"`;
      const ported = (text) => text.replace(published, `- "127.0.0.1::${PORT}"`);

      if (!original.includes(published)) return "compose.yaml does not publish the API as expected";
      // A port of this run's own, in place of the one the file publishes.
      writeFileSync(file, ported(original));

      const env = { ...process.env, ...SIGN_IN.told(keysBeside) };
      const up = () =>
        compose(["up", "--build", "--detach", "--wait", "--wait-timeout", "480"], { env });
      const notUp = (result) =>
        [
          tail(result),
          tail(compose(["ps", "--all"])),
          tail(compose(["logs", "--tail", "20"])),
        ].join("\n        ");
      const address = () =>
        `http://127.0.0.1:${compose(["port", "api", String(PORT)])
          .stdout.trim()
          .split(":")
          .pop()}`;
      const idOf = (service) =>
        compose(["ps", "--all", "--quiet", service]).stdout.trim().split("\n")[0];
      /** The stand-in on the network compose made, or off it. Nothing is fetched before a token. */
      const beside = (verb) => {
        const name = docker([
          "inspect",
          "--format",
          "{{range $name, $held := .NetworkSettings.Networks}}{{$name}} {{end}}",
          idOf("db"),
        ])
          .stdout.trim()
          .split(" ")[0];

        return SIGN_IN.keys ? docker(["network", verb, name, standIn]) : { status: 0, said: "" };
      };
      const sql = (statement) =>
        compose([
          ...["exec", "-T", "db", "psql", "--username", "app", "--tuples-only", "--no-align"],
          ...["--command", statement],
        ]).stdout.trim();

      const walk = async () => {
        const first = up();

        if (first.status !== 0) return notUp(first);

        const joined = beside("connect");

        if (joined.status !== 0) return tail(joined);
        if (exitOf(idOf("migrate")) !== "0") return "the migrations did not end with 0";

        const created = await ask(`${address()}/tasks`, writing);

        if (created.status !== 201) return `a create answered ${answered(created)}`;

        // The database's own account of the connections it holds.
        const connected = sql(
          "select count(*) || ' ' || count(*) filter (where ssl) from pg_stat_ssl join pg_stat_activity using (pid) where client_addr is not null",
        ).split(" ");

        if (connected[0] === "0" || connected[0] !== connected[1]) {
          return `of ${connected[0]} connections from the service, ${connected[1]} are encrypted`;
        }

        const fault =
          (await healthFault(address(), true)) ?? (await callerFault(SIGN_IN, address(), ""));

        if (fault !== undefined) return fault;

        // Its database taken away, and given back.
        const stopped = compose(["stop", "db"]);

        if (stopped.status !== 0) return tail(stopped);

        const notReady = async () => (await healthFault(address(), false)) === undefined;

        if (!(await within(notReady, 20 * SECOND))) {
          return `with its database stopped: ${await healthFault(address(), false)}`;
        }
        compose(["start", "db"]);

        const again = async () => (await healthFault(address(), true)) === undefined;

        if (!(await within(again, MINUTE))) {
          return `with its database back: ${await healthFault(address(), true)}`;
        }

        const taken = beside("disconnect");

        if (taken.status !== 0) return tail(taken);
        compose(["down"]);

        const second = up();

        if (second.status !== 0) return notUp(second);
        if (beside("connect").status !== 0) return "the stand-in could not be put beside it again";

        const found = await ask(`${address()}/tasks/${created.body.id}`, {
          headers: SIGN_IN.somebody,
        });

        if (found.status !== 200)
          return `after down and up, the record answered ${answered(found)}`;

        // A request kept waiting by a lock on its table, and the service told
        // to stop while it waits.
        const lock = spawn(
          "docker",
          [
            ...["compose", "--project-name", image, "exec", "-T", "db", "psql"],
            ...["--username", "app", "--command"],
            "begin; lock table tasks in access exclusive mode; select pg_sleep(20); commit",
          ],
          { cwd: project, stdio: "ignore" },
        );
        const waiting = (mode) =>
          sql(`select count(*) from pg_locks where relation = 'tasks'::regclass and ${mode}`) ===
          "1";

        if (!(await within(() => waiting("mode = 'AccessExclusiveLock' and granted"), 10 * SECOND)))
          return "the table could not be locked";

        const slow = ask(`${address()}/tasks`, writing);

        if (!(await within(() => waiting("not granted"), 10 * SECOND)))
          return "the request never came to wait for its table";

        const since = Date.now();
        const stopping = spawn("docker", ["compose", "--project-name", image, "stop", "api"], {
          cwd: project,
          stdio: "ignore",
        });
        const ended = new Promise((resolve) => stopping.once("exit", resolve));

        // Told to stop while the request still waits, and seen to be: answered
        // first, it would have been a stop with nothing in the middle of it,
        // which every service passes.
        const toldToStop = await within(
          () => compose(["logs", "api"]).stdout.includes("Commencing graceful shutdown"),
          10 * SECOND,
        );

        if (!toldToStop || !waiting("not granted")) {
          lock.kill();
          await ended;
          return toldToStop
            ? "the request was answered before the service was told to stop"
            : "the service did not say that it was told to stop";
        }

        const answer = await slow;

        await ended;
        lock.kill();
        if (answer.status !== 201) {
          return `told to stop in the middle of a request, it answered it ${answered(answer)}`;
        }
        if (Date.now() - since > 40 * SECOND) {
          return `it took ${(Date.now() - since) / SECOND} seconds to stop`;
        }
        if (exitOf(idOf("api")) !== "143") {
          return `asked to stop, it ended with ${exitOf(idOf("api"))}`;
        }

        const count = sql("select count(*) from tasks");

        if (count !== "2") return `there are ${count} records, and two were answered 201`;
        if (!SIGN_IN.keys) return true;

        return told(
          await authorityInCompose({
            signIn: SIGN_IN,
            file,
            ported,
            compose: (args, more) => compose(args, { env: { ...env, ...more } }),
            address,
            api: "",
            standIn,
          }),
        );
      };

      const outcome = await walk();

      beside("disconnect");
      // With the images compose made, here and not only at the end: once its
      // containers are gone, compose finds nothing to take down and leaves them.
      compose(["down", "--volumes", "--rmi", "local"]);

      return outcome;
    },
  );
}

tidy();
console.log(
  `\n${steps.length} steps held, in ${((Date.now() - started) / MINUTE).toFixed(1)} minutes.`,
);
