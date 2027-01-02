import { readFileSync, readdirSync } from "node:fs";
import { posix } from "node:path";

import { describe, expect, it } from "vitest";

import { JAVA_RELEASES } from "../packages/api-spring/src/build.js";
import { LAID_OVER, templateIds } from "../packages/project/src/template.js";

import { JOBS, JOBS_OF, MADE_OF, NOT_CHOSEN, answered, jobsFor } from "./ci-jobs.mjs";

// Which of CI's jobs a pull request runs is decided by `ci-jobs.mjs`, from
// the paths it changes. A rule there that is wrong is a job that should
// have run and did not, and nothing about a green run says so. So what the
// rules lean on is held here, where it fails before a push:
//
// - that the jobs it names are the workflow's, each waiting to be named;
// - that what it takes a template to be made of is what `packages/project`
//   lays it over, which it cannot read for itself before a build;
// - that each journey listed under a template is the one that walks it;
// - and that a path it was never told about reaches everything.

const workflow = readFileSync(
  new URL("../.github/workflows/ci.yml", import.meta.url),
  "utf8",
).replaceAll("\r\n", "\n");

/**
 * The workflow's jobs, each with its own text: everything under `jobs:`,
 * cut where a line names a job, which is the only thing two spaces in.
 * (The comment above a job goes with the one before it, and no test below
 * reads a comment.)
 */
const blocks: Readonly<Record<string, string>> = Object.fromEntries(
  workflow
    .slice(workflow.indexOf("\njobs:\n"))
    .split(/\n(?= {2}[a-z][a-z-]*:\n)/)
    .slice(1)
    .map((block) => [block.slice(2, block.indexOf(":")), `\n${block}\n`]),
);

/** The jobs that go through the Rust examples: the golden project, and the projects from the templates. */
const RUST = ["rust", "rust-apps"];
/** The job of the Java golden project, and of the projects created in Java. */
const JAVA = ["java"];
/** The job that has a service in each language behind one gateway. */
const SUPERGRAPH = ["supergraph"];
const EXAMPLES = ["golden-apps", ...RUST, ...JAVA];
const journeys = (id: string): readonly string[] =>
  (JOBS_OF as Readonly<Record<string, readonly string[]>>)[id]?.filter(
    (job) => !EXAMPLES.includes(job),
  ) ?? [];
const made = MADE_OF as Readonly<Record<string, readonly string[]>>;

const TS_SERVICE = ["clean-room", "clean-room-certificate", "clean-room-oidc"];
const TS_JOURNEYS = [
  ...TS_SERVICE,
  "clean-room-fullstack",
  "clean-room-fullstack-certificate",
  "clean-room-fullstack-oidc",
];
const RUST_SERVICE = ["clean-room-rust", "clean-room-rust-certificate", "clean-room-rust-oidc"];
const RUST_WHOLE = [
  "clean-room-rust-fullstack",
  "clean-room-rust-fullstack-certificate",
  "clean-room-rust-fullstack-oidc",
];
const RUST_SINGLE = [
  "clean-room-rust-single",
  "clean-room-rust-single-certificate",
  "clean-room-rust-single-oidc",
];
const RUST_JOURNEYS = [...RUST_SERVICE, ...RUST_WHOLE, ...RUST_SINGLE];
const JAVA_JOURNEYS = ["clean-room-java", "clean-room-java-certificate", "clean-room-java-oidc"];
/** The journeys of a service alone, in any language: no app is made in any of them. */
const ALONE = [...TS_SERVICE, ...RUST_SERVICE, ...JAVA_JOURNEYS];

/** In any order: what is asked of an answer here is which jobs, and the order has its own test. */
const sorted = (jobs: readonly string[]): readonly string[] => [...jobs].sort();

describe("the jobs it names", () => {
  it("are the workflow's, with the ones that are never asked about", () => {
    expect(sorted(Object.keys(blocks))).toEqual(sorted([...NOT_CHOSEN, ...JOBS]));
  });

  it.each(JOBS)("%s waits to be named, by its own name", (job) => {
    expect(blocks[job]).toContain(
      `\n  ${job}:\n    needs: changes\n    if: contains(fromJSON(needs.changes.outputs.jobs), '${job}')\n`,
    );
  });

  it.each(NOT_CHOSEN)("%s does not", (job) => {
    expect(blocks[job]).not.toContain("needs.changes.outputs");
  });

  it("are asked for with the event, so that only a pull request is narrowed", () => {
    expect(blocks.changes).toContain("EVENT: ${{ github.event_name }}");
    expect(blocks.changes).toContain("jobs: ${{ steps.reached.outputs.jobs }}");
  });
});

describe("what a template is made of", () => {
  it("is said of every template, and of nothing else", () => {
    expect(sorted(Object.keys(MADE_OF))).toEqual(sorted(templateIds));
    expect(sorted(Object.keys(JOBS_OF))).toEqual(sorted(templateIds));
  });

  it.each(templateIds)("%s: what it is laid over, and its own", (id) => {
    expect(made[id]).toEqual([
      ...LAID_OVER[id].map(
        (layer) => `${layer.kind === "template" ? "templates" : "parts"}/${layer.id}`,
      ),
      `templates/${id}`,
    ]);
  });

  // The Rust service's journey and the Java one's name no template: each is
  // what its script walks when told nothing.
  it.each(templateIds)("%s: each of its journeys is one that walks it", (id) => {
    expect(journeys(id).length).toBeGreaterThan(0);

    journeys(id).forEach((job) => {
      const asked = /pnpm clean-room[^\n]*/.exec(blocks[job] ?? "")?.[0] ?? "";

      expect(asked).toContain(
        id.startsWith("rust-")
          ? "pnpm clean-room:rust"
          : id === "spring-service"
            ? "pnpm clean-room:java"
            : "pnpm clean-room ",
      );
      expect(
        /--template ([a-z-]+)/.exec(asked)?.[1] ??
          (asked.includes(":java") ? "spring-service" : "rust-service"),
      ).toBe(id);
      // And with the way of signing in its name ends with: a template's
      // journeys differ by that alone, so a job that walked another's would
      // leave one way unwalked with every name still in place.
      expect(/--auth ([a-z-]+)/.exec(asked)?.[1] ?? "none", job).toBe(
        job.endsWith("-certificate")
          ? "client-certificate"
          : job.endsWith("-oidc")
            ? "oidc"
            : "none",
      );
    });
  });

  it("the examples of each language are gone through by the job named for them", () => {
    expect(blocks["golden-apps"]).toContain(
      "run: pnpm golden:app ${{ matrix.app }} ${{ matrix.part }}\n",
    );
    expect(blocks.rust).toContain("run: pnpm golden:rust\n");
    expect(blocks["rust-apps"]).toContain("run: pnpm golden:app:rust\n");
    // The project from the template second: it builds offline, from what the first fetched.
    expect(blocks.java).toMatch(/run: pnpm golden:java\n[^]*run: pnpm golden:app:java\n/);
  });

  // Each release the emitter compiles for is a JDK somebody will build on, and
  // one left out of the matrix is one nobody has tried. And what the run
  // writes is compared with the commit, or a stale example passes.
  it("the Java project is gone through on every release it can be compiled for, and compared", () => {
    expect(JAVA_RELEASES.length).toBeGreaterThan(1);
    expect(blocks.java).toContain(`\n        java: [${JAVA_RELEASES.join(", ")}]\n`);
    expect(blocks.java).toContain("java-version: ${{ matrix.java }}\n");
    expect(blocks.java).toContain("run: git diff --exit-code -- examples/golden-java\n");
    // Every project the script makes, and not the first alone.
    expect(blocks.java).toContain(
      "run: git diff --exit-code -- examples/golden-app-spring examples/golden-app-spring-client-certificate examples/golden-app-spring-oidc\n",
    );
  });

  // Its own tests go by one name and its spec by the other. Either left out is
  // half of what is asked of Postgres.
  it("the Java project has a Postgres server, under both names it looks for one by", () => {
    expect(blocks.java).toContain("\n        image: postgres:18\n");
    ["GOLDEN_DATABASE_URL", "TEST_DATABASE_URL"].forEach((name) =>
      expect(blocks.java).toContain(
        `\n          ${name}: postgres://postgres:golden@localhost:5432/postgres\n`,
      ),
    );
  });

  it("the Java project is gone through for the tables and statements it is written with", () => {
    expect(jobsFor(["packages/db-postgres/src/json-row.ts"])).toContain("java");
  });

  // `check` and `goldens` were one job, and so were the two for Rust. What went
  // to the second of each is run there and nowhere else.
  it("the generated forms and server are gone through by a job that is never skipped", () => {
    const run = "run: pnpm golden:forms && pnpm golden:server\n";

    expect(NOT_CHOSEN).toContain("goldens");
    expect(Object.keys(blocks).filter((job) => blocks[job]?.includes(run))).toEqual(["goldens"]);
  });

  // The TypeScript projects are gone through one to a runner, by name. A
  // project the script makes and this list leaves out would be gone through
  // by nobody, with every job green.
  it("every project the script makes has a runner of its own, and so has the showcase", () => {
    const script = readFileSync(new URL("./golden-app.mjs", import.meta.url), "utf8");
    const made = [...script.matchAll(/^ {2,4}(?:\{ )?directory: "examples\/([a-z-]+)"/gm)].map(
      ([, name]) => name,
    );
    const block = blocks["golden-apps"] ?? "";
    const matrix = block.slice(
      block.indexOf("\n        include:\n"),
      block.indexOf("\n    runs-on:"),
    );
    const runners = [
      ...matrix.matchAll(/^ {10}- (?:app: ([a-z-]+)|\{ app: ([a-z-]+), part: (\d+)\/(\d+) \})$/gm),
    ].map(([, whole, name, at, of]) => ({ name: whole ?? name, at: Number(at), of: Number(of) }));
    const inParts = runners.filter(({ of }) => !Number.isNaN(of));

    expect(made.length).toBeGreaterThan(6);
    expect([...new Set(runners.map(({ name }) => name))]).toEqual([...made, "showcase"]);
    // A line this does not read is a runner it would say nothing of.
    expect(runners).toHaveLength(matrix.split(/^ {10}- /m).length - 1);

    // One that is shared out has every part of itself there, once. With a part
    // left out, or 1/2 beside 2/3, some of its faults are made by nobody.
    expect(inParts.length).toBeGreaterThan(1);
    [...new Set(inParts.map(({ name }) => name))].forEach((name) => {
      const its = runners.filter((runner) => runner.name === name);

      expect(its, name).toEqual(
        Array.from({ length: its.length }, (_, index) => ({
          name,
          at: index + 1,
          of: its.length,
        })),
      );
    });
    // What a project's own runner checks is that project's files and no other's.
    expect(blocks["golden-apps"]).toContain(
      "run: git diff --exit-code -- examples/${{ matrix.app }}\n",
    );
  });

  // The journey fetches a browser that is not there, but not what one needs of
  // the system, so on a runner it would fail to start. And one installed for
  // a project with no run in a browser is minutes of every pull request.
  it("a browser is installed for the projects created with a run in one, and for no other", () => {
    const script = readFileSync(new URL("./golden-app.mjs", import.meta.url), "utf8");
    const asked = [
      ...script.matchAll(
        /directory: "examples\/([a-z-]+)",\s+name: "[^"]+",\s+options: \[(?:(?!directory:)[^])*?"--tests", "playwright"/g,
      ),
    ].map(([, name]) => name);
    const installs = Object.entries(blocks).flatMap(([job, block]) =>
      [
        ...block.matchAll(
          /if: matrix\.app == '([a-z-]+)'\n +run: pnpm --filter @formationjs\/example-([a-z-]+) exec playwright install --with-deps chromium\n/g,
        ),
      ].map(([, when, where]) => [job, when, where]),
    );

    expect(asked).toEqual([
      "golden-app-fullstack",
      "golden-app-fullstack-shadcn",
      "golden-app-fullstack-oidc",
      "golden-app-fullstack-client-certificate",
      "golden-app-fullstack-shadcn-oidc",
      "golden-app-fullstack-express",
      "golden-app-fullstack-fastify",
    ]);
    expect(installs).toEqual(asked.map((name) => ["golden-apps", name, name]));

    // The Rust ones are gone through by one job, which installs it once.
    const inRust = /playwright install --with-deps chromium\n[^]*run: pnpm golden:app:rust\n/.exec(
      blocks["rust-apps"] ?? "",
    );

    expect(inRust).not.toBeNull();
    expect(Object.values(blocks).join("\n").split("playwright install")).toHaveLength(
      asked.length + 2,
    );
  });

  // One script creates the Rust examples and another goes through those with
  // a run, by name. One created with a run and gone through by nobody would
  // be a run nobody makes, with every job green.
  it("every Rust example created with a run in a browser is gone through in one", () => {
    const text = (name: string): string =>
      readFileSync(new URL(`./${name}.mjs`, import.meta.url), "utf8");
    const created = [
      ...text("golden-app-rust").matchAll(
        /name: "(golden-app-axum-[a-z-]+)",\s+as: "[^"]*",\s+browser: true/g,
      ),
    ].map(([, name]) => name);
    const gone = [
      ...text("golden-app-rust-browser").matchAll(/name: "(golden-app-axum-[a-z-]+)"/g),
    ].map(([, name]) => name);

    expect(created.length).toBeGreaterThan(2);
    expect(gone).toEqual(created);
    // And each of the three ways of asking who is calling, and both templates.
    expect(created).toEqual([
      "golden-app-axum-fullstack",
      "golden-app-axum-single-oidc",
      "golden-app-axum-single-client-certificate",
    ]);
  });
});

describe("what a change reaches", () => {
  it("is everything, for a path nobody has said anything about", () => {
    [
      "packages/core/src/ir.ts",
      "packages/cli/src/program.ts",
      "packages/server-kit/src/emit-arrival.ts",
      "packages/api-hono/src/emit-routes.ts",
      "packages/project/src/template.ts",
      "packages/project/templates/one-nobody-placed/base/README.md",
      "packages/project/parts/one-nobody-placed/base/src/front.ts",
      ".github/workflows/ci.yml",
      "pnpm-lock.yaml",
      "package.json",
      "scripts/local-packages.mjs",
      "a-file-at-the-root.json",
      // What git writes for a name with a character outside ASCII in it.
      '"docs/caf\\303\\251.md"',
    ].forEach((path) => expect(jobsFor([path]), path).toEqual(JOBS));
  });

  it("is everything, when what changed is not known", () => {
    expect(jobsFor([])).toEqual(JOBS);
  });

  it("is `check` alone for words, and for this repository's own tests", () => {
    expect(
      jobsFor([
        "README.md",
        "CLAUDE.md",
        "docs/product.md",
        "docs/deploy-role.md",
        "skills/formation/SKILL.md",
        "packages/project/TEMPLATES.md",
        "packages/project/src/project.test.ts",
        "packages/cli/src/check-template.test.ts",
        "laws/characters.test.ts",
        "scripts/rollout.test.ts",
        "scripts/ci-jobs.mjs",
        "scripts/prove-aws.mjs",
        "scripts/publish-waymark.mjs",
        "scripts/publish-waymark.test.ts",
        ".github/workflows/advisories.yml",
        ".github/workflows/publish-to-waymark.yml",
        ".github/workflows/roadmap-to-waymark.yml",
      ]),
    ).toEqual([]);
  });

  // The CLI's tests of a project were one file, and are nine with what they
  // share in a module beside them. That module is a test's file by its
  // ending and by nothing else, so a name that only looks like it is still
  // the CLI's source, which reaches everything.
  it("is `check` alone for what a package's tests share, and everything for a name that only looks like it", () => {
    expect(
      jobsFor([
        "packages/cli/src/project.test-kit.ts",
        "packages/cli/src/project-create.test.ts",
        "packages/cli/src/project-callers.test.ts",
      ]),
    ).toEqual([]);
    ["packages/cli/src/project-kit.ts", "packages/cli/src/test-kit.ts"].forEach((path) =>
      expect(jobsFor([path]), path).toEqual(JOBS),
    );
  });

  it("is a journey, for the README a journey follows", () => {
    expect(sorted(jobsFor(["packages/project/templates/service/base/README.md"]))).toEqual(
      sorted(["golden-apps", ...TS_JOURNEYS]),
    );
  });

  it("is no Rust job, for a file only a TypeScript project is made of", () => {
    expect(sorted(jobsFor(["packages/project/templates/service/base/src/database.ts"]))).toEqual(
      sorted(["golden-apps", ...TS_JOURNEYS]),
    );
    expect(sorted(jobsFor(["packages/project/templates/fullstack/auth/oidc/README.md"]))).toEqual(
      sorted(["golden-apps", ...TS_JOURNEYS.filter((job) => !TS_SERVICE.includes(job))]),
    );
  });

  it("is no TypeScript job, for a file only a Rust project is made of", () => {
    expect(sorted(jobsFor(["packages/project/templates/rust-service/base/src/main.rs"]))).toEqual(
      sorted([...RUST, ...RUST_JOURNEYS]),
    );
    expect(sorted(jobsFor(["packages/api-axum/src/emit-audit.ts"]))).toEqual(
      sorted([...RUST, ...RUST_JOURNEYS, ...SUPERGRAPH]),
    );
    expect(
      sorted(jobsFor(["packages/project/templates/rust-fullstack-single/base/Dockerfile"])),
    ).toEqual(sorted([...RUST, ...RUST_SINGLE]));
  });

  it("is the one journey that creates a service under it, for a framework that is not the first", () => {
    ["express", "fastify"].forEach((framework) =>
      expect(jobsFor([`packages/api-${framework}/src/emit-app.ts`]), framework).toEqual([
        "golden-apps",
        "clean-room",
      ]),
    );
  });

  it("is every whole app and no service alone, for the app they are all given", () => {
    expect(sorted(jobsFor(["packages/project/parts/web-app/base/src/main.tsx"]))).toEqual(
      sorted(JOBS.filter((job) => ![...ALONE, ...JAVA, ...SUPERGRAPH].includes(job))),
    );
  });

  it("is not the one container, for what serves the app from a container of its own", () => {
    expect(sorted(jobsFor(["packages/project/parts/web-front/base/src/front.ts"]))).toEqual(
      sorted(
        JOBS.filter((job) => ![...ALONE, ...RUST_SINGLE, ...JAVA, ...SUPERGRAPH].includes(job)),
      ),
    );
  });

  it("is the examples' job, for an example or what goes through it", () => {
    expect(jobsFor(["examples/golden-app-fullstack-oidc/src/app.ts"])).toEqual(["golden-apps"]);
    expect(jobsFor(["scripts/golden-app.mjs"])).toEqual(["golden-apps"]);
    expect(jobsFor(["showcase/bellpull/src/web/App.tsx"])).toEqual(["golden-apps"]);
    expect(jobsFor(["scripts/showcase-check.mjs"])).toEqual(["golden-apps"]);
    expect(jobsFor(["examples/golden-app-axum-oidc/src/main.rs"])).toEqual(RUST);
    expect(jobsFor(["examples/golden-rust/spec/recording.test.ts"])).toEqual(RUST);
    expect(jobsFor(["scripts/golden-app-rust.mjs"])).toEqual(RUST);
    expect(jobsFor(["scripts/golden-app-rust-browser.mjs"])).toEqual(RUST);
    expect(jobsFor(["scripts/in-browser.mjs"])).toEqual(["golden-apps", ...RUST]);
  });

  // The stories of a followed list are a law's, and the Rust golden project's
  // spec tells them to the Rust handlers. A change to them that only `check`
  // ran would never be told to Rust.
  it("is the Rust examples, for the stories a law and the Rust spec both tell", () => {
    expect(jobsFor(["laws/stories.ts"])).toEqual(RUST);
    expect(jobsFor(["laws/kit.ts"])).toEqual(RUST);
    // The law that tells them to TypeScript is still `check` alone.
    expect(jobsFor(["laws/following.test.ts"])).toEqual([]);
  });

  // The Rust golden project's spec imports the generated TypeScript server
  // and is held to it, and writes its forms into the forms' example. The Java
  // one's is held to the same server, and is made from a schema of the forms'.
  it("is the Rust and Java examples too, for the generated server they are held to", () => {
    [
      "examples/golden-api/src/generated/orders/routes.ts",
      "examples/golden-api/schemas/product.json",
      "examples/golden/schemas/order.json",
      "examples/golden/src/generated/zustand-mui9-axum/BookForm.tsx",
    ].forEach((path) => expect(jobsFor([path]), path).toEqual([...RUST, ...JAVA]));
  });

  it("is the Java examples and journeys, for the Java output and its template, and the examples alone for the projects themselves", () => {
    expect(jobsFor(["packages/project/templates/spring-service/base/build.gradle"])).toEqual([
      ...JAVA,
      ...JAVA_JOURNEYS,
    ]);
    expect(jobsFor(["packages/api-spring/src/kit/web.ts"])).toEqual([
      ...JAVA,
      ...JAVA_JOURNEYS,
      ...SUPERGRAPH,
    ]);
    ["", "-client-certificate", "-oidc"].forEach((which) =>
      expect(jobsFor([`examples/golden-app-spring${which}/README.md`]), which).toEqual(JAVA),
    );
    expect(jobsFor(["scripts/golden-app-java.mjs"])).toEqual(JAVA);
    expect(jobsFor(["examples/golden-java/gradle.lockfile"])).toEqual([...JAVA, ...SUPERGRAPH]);
    expect(jobsFor(["examples/golden-java/spec/linked.test.ts"])).toEqual(JAVA);
  });

  // Read from the Java spec and not listed here, so that one more import of
  // the Rust project's is one more path this asks about.
  it("is the Java golden project too, for each file of the Rust one its spec reads", () => {
    const importsOf = (path: string): readonly string[] =>
      [
        ...readFileSync(new URL(`../${path}`, import.meta.url), "utf8").matchAll(
          /from "(\.[^"]+)"/g,
        ),
      ].map(([, from]) => posix.join(posix.dirname(path), from ?? ""));
    const direct = readdirSync(new URL("../examples/golden-java/spec", import.meta.url))
      .flatMap((name) => importsOf(`examples/golden-java/spec/${name}`))
      .filter((path) => path.startsWith("examples/golden-rust/spec/"))
      .map((path) => `${path}.ts`);
    const further = direct
      .flatMap(importsOf)
      .filter((path) => path.startsWith("examples/golden-rust/typescript/"))
      .map((path) => `${path}/routes.ts`);

    expect(new Set(direct).size).toBe(10);
    expect(further.length).toBeGreaterThan(2);
    [...direct, ...further].forEach((path) =>
      expect(jobsFor([path]), path).toEqual([...RUST, ...JAVA, ...SUPERGRAPH]),
    );
  });

  // And each schema of the Rust project's that it is generated from, the rules it is asked
  // under, and the tables the TypeScript service it is held to keeps its records in.
  it("is the Java golden project too, for a schema, a rule and a table of the Rust one's", () => {
    const read = [
      ...readFileSync(
        new URL("../examples/golden-java/generate.mjs", import.meta.url),
        "utf8",
      ).matchAll(/"\.\.\/(golden-rust\/[^"]+\.json)"/g),
    ].map(([, path]) => `examples/${path}`);

    expect(read.length).toBe(4);
    [...read, "examples/golden-rust/guarded/migrations/0001_create_tables.sql"].forEach((path) =>
      expect(jobsFor([path]), path).toEqual([...RUST, ...JAVA, ...SUPERGRAPH]),
    );
    // What the emitter wrote from those rules is Rust's own.
    expect(jobsFor(["examples/golden-rust/guarded/src/main.rs"])).toEqual(RUST);
  });

  // The spec imports what starts each service, and reads the services themselves. Its
  // imports are read from it, so that one more is one more path this asks about.
  it("is the supergraph too, for the emitters, for each service behind it and for what its spec reads", () => {
    const spec = "examples/golden-api/src/supergraph.test.ts";
    const read = [
      ...readFileSync(new URL(`../${spec}`, import.meta.url), "utf8").matchAll(/from "(\.[^"]+)"/g),
    ].map(([, from]) => `${posix.join(posix.dirname(spec), from ?? "")}.ts`);

    expect(read.length).toBeGreaterThan(5);
    [
      spec,
      ...read,
      "packages/api-axum/src/emit-graph.ts",
      "packages/api-spring/src/graph.ts",
      "packages/server-kit/src/emit-graph.ts",
      "packages/api-hono/src/emit-graph-routes.ts",
      "examples/golden-api/joined/talks/src/graphql/graph.ts",
      "examples/golden-java/notes/src/main/java/golden/kit/GraphEntities.java",
      "examples/golden-rust/joined/src/joined/app/graphql/graph.rs",
      "examples/golden-rust/src/main.rs",
      "scripts/golden-supergraph.mjs",
    ].forEach((path) => expect(jobsFor([path]), path).toContain("supergraph"));
    ["docs/product.md", "examples/golden-app-spring/README.md", "scripts/golden-app.mjs"].forEach(
      (path) => expect(jobsFor([path]), path).not.toContain("supergraph"),
    );
  });

  // With the variable unset the spec is skipped and the job is green for nothing.
  it("the supergraph is run by the script that tells its spec it was asked for", () => {
    const script = readFileSync(new URL("./golden-supergraph.mjs", import.meta.url), "utf8");
    const spec = readFileSync(
      new URL("../examples/golden-api/src/supergraph.test.ts", import.meta.url),
      "utf8",
    );

    expect(blocks.supergraph).toContain("run: pnpm golden:supergraph\n");
    expect(script).toContain('GOLDEN_SUPERGRAPH: "1"');
    expect(spec).toContain('process.env["GOLDEN_SUPERGRAPH"]');
  });

  it("is every journey and no example, for what the journeys share", () => {
    [
      "rollout",
      "aws-stand-in",
      "balancer-stand-in",
      "overlay-rules",
      "sign-ins",
      "provider-stand-in",
    ].forEach((script) =>
      expect(sorted(jobsFor([`scripts/${script}.mjs`])), script).toEqual(
        sorted([...TS_JOURNEYS, ...RUST_JOURNEYS, ...JAVA_JOURNEYS]),
      ),
    );
    expect(sorted(jobsFor(["scripts/clean-room.mjs"]))).toEqual(sorted(TS_JOURNEYS));
    expect(sorted(jobsFor(["scripts/clean-room-rust.mjs"]))).toEqual(sorted(RUST_JOURNEYS));
    expect(jobsFor(["scripts/clean-room-java.mjs"])).toEqual(JAVA_JOURNEYS);
  });

  it("is what any one of its paths reaches, in the order the jobs are listed", () => {
    expect(
      jobsFor([
        "docs/product.md",
        "packages/project/templates/rust-fullstack-single/base/Dockerfile",
        "examples/golden-app/src/app.ts",
      ]),
    ).toEqual(JOBS.filter((job) => ["golden-apps", ...RUST, ...RUST_SINGLE].includes(job)));
    expect(jobsFor(["docs/product.md", "packages/core/src/ir.ts"])).toEqual(JOBS);
  });
});

describe("what the workflow is told", () => {
  const DOCS = ["docs/product.md"];

  it("is one line it can read as a list", () => {
    const { output } = answered("pull_request", [
      "packages/project/templates/rust-fullstack-single/base/Dockerfile",
    ]);

    expect(output).not.toContain("\n");
    expect(output.startsWith("jobs=")).toBe(true);
    expect(sorted(JSON.parse(output.slice("jobs=".length)) as string[])).toEqual(
      sorted([...RUST, ...RUST_SINGLE]),
    );
    expect(answered("pull_request", DOCS).output).toBe("jobs=[]");
  });

  it("is everything, on the weekly run and on one asked for by hand, whatever changed", () => {
    ["schedule", "workflow_dispatch", ""].forEach((event) =>
      expect(answered(event, DOCS).output, event).toBe(`jobs=${JSON.stringify(JOBS)}`),
    );
  });

  it("is everything, for a pull request whose changes could not be read", () => {
    expect(answered("pull_request", []).output).toBe(`jobs=${JSON.stringify(JOBS)}`);
  });

  it("says which jobs were left out, by which rule, and how to run them", () => {
    const { summary } = answered("pull_request", [
      "docs/product.md",
      "docs/deploy-role.md",
      "packages/project/templates/rust-fullstack-single/base/Dockerfile",
    ]);

    const left = summary.split("\n").find((line) => line.startsWith("Not run:")) ?? "";

    expect(summary).toContain("5 of 23 jobs");
    expect(left).toContain("`clean-room-fullstack-oidc`");
    expect(left).toContain("`golden-apps`");
    expect(left).not.toContain("`rust`");
    expect(left).not.toContain("`clean-room-rust-single-oidc`");
    expect(summary).toContain("- 2 paths: words");
    expect(summary).toContain("`templates/rust-fullstack-single`, which rust-fullstack-single is");
    expect(summary).toContain("gh workflow run CI --ref <branch>");
  });
});
