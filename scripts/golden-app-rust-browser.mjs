// The browser's own run of the Rust projects that were created with one
// (`--tests playwright`), and what that run has to notice.
//
//   pnpm golden:app:rust                                (makes this last)
//   node scripts/golden-app-rust-browser.mjs [<example> ...]
//
// After `scripts/golden-app-rust.mjs`, which recreates every example and holds
// the rest of it. Apart from that one so that it can be asked of one example
// alone, in minutes: it needs the example as committed and a build of it, and
// makes the build itself, where that script makes its own.
//
// Of each of them:
//
// - The run passes in all three looks, started from a terminal that has a real
//   provider, a real database and a built app in its settings. The run starts
//   the program cargo built, which reads its own environment, so one of those
//   handed on is a program that asks somewhere else.
// - With no program built, it fails, and says to build one.
// - With a fault only somebody at a browser would notice, `npm test` passes and
//   the run fails for that fault (`scripts/in-browser.mjs` has them).
// - In one, a resource is added with rules that name a role, and the run goes
//   through it with no line changed.
import { execFileSync, execSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ELSEWHERE,
  LEFT_THERE,
  WHO_IN_DARK,
  certifiedFaults,
  checkBrowserFault,
  checkInBrowser,
  inBrowser,
  lookFaults,
} from "./in-browser.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "packages", "cli", "dist", "bin.js");

// As in `golden-app-rust.mjs`: the toolchain the Rust goldens are built with,
// and one folder that every project is built into.
const channel = /^channel = "(.*)"$/m.exec(
  readFileSync(join(root, "examples/golden-rust/rust-toolchain.toml"), "utf8"),
)?.[1];
const env = {
  ...process.env,
  ...(channel === undefined ? {} : { RUSTUP_TOOLCHAIN: channel }),
  CARGO_TARGET_DIR: join(root, "examples/golden-app-axum/target"),
};

const say = (line) => console.log(`\n== ${line}`);

/** What a terminal may hold that the program reads for itself, beside what is in `ELSEWHERE`. */
const TERMINAL = {
  ...ELSEWHERE,
  OIDC_ISSUER: "https://sso.elsewhere.test/",
  CLIENT_CERT_SUBJECT_HEADER: "x-elsewhere",
  DATABASE_URL: "postgres://nobody@127.0.0.1:1/elsewhere",
  WEB_ROOT: "nowhere",
  WEB_CONNECT: "https://elsewhere.test",
  HOST: "0.0.0.0",
  PORT: "1",
};

/** Added to one of them, with a rule that names a role: whoever goes through the app has to be somebody who holds it. */
const ORDER = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "PurchaseOrder",
  type: "object",
  required: ["supplier", "terms", "quantity"],
  properties: {
    supplier: { type: "string", minLength: 1, maxLength: 80 },
    terms: { type: "string", enum: ["prepaid", "on delivery", "30 days"] },
    quantity: { type: "integer", minimum: 1, maximum: 500 },
    neededBy: { type: "string", format: "date" },
    express: { type: "boolean" },
  },
};

const EXAMPLES = [
  { name: "golden-app-axum-fullstack", asks: [], faults: lookFaults, added: false },
  {
    name: "golden-app-axum-single-oidc",
    asks: ["is refused by the service, whatever the app shows"],
    faults: [LEFT_THERE, WHO_IN_DARK],
    added: true,
  },
  {
    name: "golden-app-axum-single-client-certificate",
    asks: ["is refused by the service, wherever it asks"],
    faults: certifiedFaults,
    added: false,
  },
];

const only = process.argv.slice(2);
const unknown = only.filter((name) => !EXAMPLES.some((example) => example.name === name));

if (unknown.length > 0) {
  console.error(
    `No Rust example with a browser's run is called ${unknown.join(", ")}. There are ${EXAMPLES.map(({ name }) => name).join(", ")}.`,
  );
  process.exit(1);
}

const cargoBuild = (cwd) => execFileSync("cargo", ["build"], { cwd, stdio: "inherit", env });

/**
 * Something done in a copy of an example, which is then removed. The copy is
 * the whole project, its app beside its crate, and is inside the example's own
 * app so that whatever it imports is found.
 */
const inCopyOf = (project, body) => {
  const web = join(project, "web");
  const scratch = join(web, ".formation");
  const copy = join(scratch, "browser");
  const into = (from, to, left) =>
    readdirSync(from)
      .filter((entry) => !left.includes(entry))
      .forEach((entry) => cpSync(join(from, entry), join(to, entry), { recursive: true }));

  rmSync(scratch, { recursive: true, force: true });
  mkdirSync(join(copy, "web"), { recursive: true });
  into(project, copy, ["target", "web"]);
  into(web, join(copy, "web"), ["node_modules", "dist", ".formation"]);

  try {
    body(copy, {
      copy: join(copy, "web"),
      tool: (...path) => join(web, "node_modules", ...path),
      env,
    });
  } finally {
    // Windows lets go of a stopped process's files a moment after it exits.
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
};

EXAMPLES.filter(({ name }) => only.length === 0 || only.includes(name)).forEach(
  ({ name, asks, faults, added }) => {
    const directory = `examples/${name}`;
    const project = join(root, directory);
    const web = `${name}-web`;

    say(`${directory}: the app in a browser, in light, in dark and at a phone's width`);
    cargoBuild(project);
    // Nothing is fetched where the browser is there, and no other version of
    // one is tidied away: see `scripts/golden-app.mjs`.
    execSync(`pnpm --filter ${web} exec playwright install chromium`, {
      cwd: root,
      stdio: "inherit",
      env: { ...env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
    });
    checkInBrowser(directory, web, asks, { ...env, ...TERMINAL });

    say(`${directory}: with no program built, the run fails and says to build one`);
    {
      const nowhere = mkdtempSync(join(tmpdir(), "formation-unbuilt-"));
      const unbuilt = spawnSync(`pnpm --filter ${web} run test:e2e`, {
        cwd: root,
        shell: true,
        encoding: "utf8",
        env: { ...env, CARGO_TARGET_DIR: nowhere },
      });
      const told = `${unbuilt.stdout}${unbuilt.stderr}`;

      rmSync(nowhere, { recursive: true, force: true });

      if (unbuilt.status === 0 || !told.includes('run "cargo build" in ')) {
        throw new Error(
          `${directory}: with no program built the browser's run ended with ${unbuilt.status}, and has to fail and say to build one:\n${told.slice(-2000)}`,
        );
      }
    }

    faults.forEach((fault) =>
      inCopyOf(project, (_, app) => checkBrowserFault(directory, fault, app)),
    );

    if (added) {
      say(`${directory}, and a resource added that a role is needed for: the run goes through it`);
      inCopyOf(project, (copy, app) => {
        const formation = (...args) =>
          execFileSync(process.execPath, [cli, ...args], { cwd: copy, stdio: "inherit", env });
        const config = join(copy, "formation.config.json");

        writeFileSync(
          join(copy, "schemas", "purchase-order.json"),
          `${JSON.stringify(ORDER, null, 2)}\n`,
        );
        formation("add", "schemas/purchase-order.json");

        const stated = JSON.parse(readFileSync(config, "utf8"));

        writeFileSync(
          config,
          `${JSON.stringify(
            {
              ...stated,
              resources: stated.resources.map((resource) =>
                resource.schema === "schemas/purchase-order.json"
                  ? { ...resource, access: { read: "signed-in", write: ["buyer"] } }
                  : resource,
              ),
            },
            null,
            2,
          )}\n`,
        );
        formation("sync");
        cargoBuild(copy);

        const looked = inBrowser(app, "--project=light");

        console.log(looked.stdout);
        if (looked.status !== 0 || !/ Purchase orders .*makes a record/i.test(looked.stdout)) {
          throw new Error(
            `${directory}: with a resource added, the browser's run ended with ${looked.status}, and has to pass having made a purchase order:\n${looked.stderr}`,
          );
        }
      });
      // The program in the shared folder is the copy's now.
      cargoBuild(project);
    }
  },
);

console.log("\nThe Rust apps' runs in a browser: passed, and noticed what was planted.");
