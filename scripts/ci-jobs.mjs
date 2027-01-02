// Which of CI's jobs a pull request needs, from the paths it changes.
//
// Every job ran on every pull request, and a run was 254 minutes of runner
// in a private repository that pays for each: fourteen jobs side by side,
// eleven of them a journey that creates a project and walks its README, one
// for each kind of project and way of signing in. A change to a page of
// docs/ paid for seven Rust journeys, and so did a change to a TypeScript
// template that no Rust project is made from.
//
// So a pull request runs what its paths can reach, and this file is where
// that is written down: `.github/workflows/ci.yml` asks it first (the job
// `changes`) and starts each other job only if it is named in the answer.
//
// What keeps that honest:
//
// - A path no rule here knows runs everything. A rule is a claim that a path
//   reaches only some jobs, and has to be made on purpose. Nothing is
//   narrowed by default, so a new package or script costs a full run until
//   somebody says what it is. The packages a created project is generated
//   by (core, the CLI, `project`'s own source, the server kit) have no rule
//   and are not meant to get one.
// - `check` and `goldens` are not here because they are never skipped:
//   formatting, the build and every unit test and law in the one, and in the
//   other the generated forms and server, and whether those are what their
//   generator writes today.
// - The weekly run and a run asked for by hand (`gh workflow run CI --ref
//   <branch>`) run everything, whatever changed. That is what finds a rule
//   here that was wrong, and what to ask for before merging a change whose
//   reach is in doubt.
// - `scripts/ci-jobs.test.ts` holds the names below to the workflow's own
//   and what each template is made of to what `packages/project` lays it
//   over: a job added there, or a template laid over something new, fails
//   a test until it is placed here.
//
// Run by the workflow as it is, by the Node a runner comes with and before
// anything is installed: nothing is imported that is not Node's own.

import { appendFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The folders of `packages/project` each template's files are read from: its
 * own, and everything it is laid over. Said again here from `LAID_OVER`
 * (packages/project/src/template.ts), which cannot be read before a build,
 * and held equal to it by a test.
 */
export const MADE_OF = {
  service: ["templates/service"],
  fullstack: [
    "templates/service",
    "parts/web-app",
    "parts/web-front",
    "parts/web-door",
    "templates/fullstack",
  ],
  "rust-service": ["templates/rust-service"],
  "spring-service": ["templates/spring-service"],
  "rust-fullstack": [
    "templates/rust-service",
    "parts/web-app",
    "parts/web-front",
    "parts/web-door",
    "templates/rust-fullstack",
  ],
  "rust-fullstack-single": [
    "templates/rust-service",
    "parts/web-app",
    "templates/rust-fullstack-single",
  ],
};

/**
 * The jobs that recreate a language's examples, compare them and break them on
 * purpose. Rust has two, for the time they take and for nothing else: the
 * golden project, and the projects made from its templates. So every rule that
 * reaches one reaches the other.
 */
const TS_EXAMPLES = ["golden-apps"];
const RUST_EXAMPLES = ["rust", "rust-apps"];

/** The job of the Java golden project and of the projects made from the Java template. */
const JAVA_EXAMPLES = ["java"];

/**
 * The job that puts a generated subgraph in each language behind one gateway. It is
 * apart from the three languages' own, since it needs what two of them install. So
 * what reaches it is said by itself: the emitters, what its three services are, and
 * the spec with what the spec reads.
 */
const SUPERGRAPH = ["supergraph"];

/**
 * The jobs a project made from each template is checked by: the examples of
 * its language, and its journeys, one for each way of signing in it is
 * walked with.
 */
export const JOBS_OF = {
  service: [...TS_EXAMPLES, "clean-room", "clean-room-certificate", "clean-room-oidc"],
  fullstack: [
    ...TS_EXAMPLES,
    "clean-room-fullstack",
    "clean-room-fullstack-certificate",
    "clean-room-fullstack-oidc",
  ],
  "rust-service": [
    ...RUST_EXAMPLES,
    "clean-room-rust",
    "clean-room-rust-certificate",
    "clean-room-rust-oidc",
  ],
  "spring-service": [
    ...JAVA_EXAMPLES,
    "clean-room-java",
    "clean-room-java-certificate",
    "clean-room-java-oidc",
  ],
  "rust-fullstack": [
    ...RUST_EXAMPLES,
    "clean-room-rust-fullstack",
    "clean-room-rust-fullstack-certificate",
    "clean-room-rust-fullstack-oidc",
  ],
  "rust-fullstack-single": [
    ...RUST_EXAMPLES,
    "clean-room-rust-single",
    "clean-room-rust-single-certificate",
    "clean-room-rust-single-oidc",
  ],
};

const TS_TEMPLATES = ["service", "fullstack"];
const RUST_TEMPLATES = ["rust-service", "rust-fullstack", "rust-fullstack-single"];

const JAVA_TEMPLATES = ["spring-service"];

const unique = (jobs) => [...new Set(jobs)];
const jobsOf = (templates) => unique(templates.flatMap((id) => JOBS_OF[id]));
const journeysOf = (templates) =>
  jobsOf(templates).filter(
    (job) => ![...TS_EXAMPLES, ...RUST_EXAMPLES, ...JAVA_EXAMPLES].includes(job),
  );

/** Every job a pull request may do without. */
export const JOBS = [
  ...jobsOf([...TS_TEMPLATES, ...RUST_TEMPLATES, ...JAVA_TEMPLATES]),
  ...SUPERGRAPH,
];

/** The jobs that are never asked about: the last runs only weekly, and the others always. */
export const NOT_CHOSEN = ["changes", "check", "goldens", "base-images"];

/**
 * What a path outside the templates reaches, first match first. `why` is
 * said beside the answer in the run's summary, so that a skipped job can be
 * traced to the rule that skipped it.
 *
 * `[]` is the two that are never skipped, and nothing beside them.
 */
const RULES = [
  {
    // The journeys follow the README of the project they create, which is a
    // template's file and not one of these. A package's own pages are
    // packed with it, and `check` holds what a package packs.
    why: "words: nothing is generated from them, and `check` holds their format",
    under: /^(docs\/|skills\/|[^/]+\.md$|packages\/[^/]+\/[^/]+\.md$|LICENSE$)/,
    jobs: [],
  },
  {
    // Above the rule for the laws, which would leave out every other job. The
    // stories are told to the TypeScript handlers by a law, which `check`
    // runs, and to the Rust handlers by the Rust golden project's spec, which
    // only the Rust examples' jobs run.
    why: "the stories of a followed list, which the Rust golden project is told too",
    under: /^laws\/(stories|kit)\.ts$/,
    jobs: RUST_EXAMPLES,
  },
  {
    // A `.test-kit.ts` is what several test files of a package share, and is
    // a test's file like them: the CLI's tests of a project were one file
    // that took most of `check`, and are nine with one of these. That holds
    // only while no kit is built, which a package's `tsconfig.json` says and
    // `check-packages.mjs` holds it to: a kit that is built, by a config
    // that forgot it or by something built that imports it, is a test file
    // in a tarball, and refused there.
    why: "a test of this repository's own, which `check` runs",
    under: /^(packages\/[^/]+\/src\/.*\.test(-kit)?\.ts$|scripts\/[^/]+\.test\.ts$|laws\/)/,
    jobs: [],
  },
  {
    // Not `api-hono`: the Rust golden project is held to writing what the
    // Hono output writes, entry for entry, so a change there reaches the
    // Rust examples too and is left to run everything. The journey is the
    // one that creates a service under each framework, and is here as well
    // for what only a journey sees of any package: whether what is packed
    // of it installs. The service's journeys that sign in are created with
    // Hono and with nothing of these.
    why: "a TypeScript web framework that only a service with no sign-in is walked with",
    under: /^packages\/api-(express|fastify)\//,
    jobs: [...TS_EXAMPLES, "clean-room"],
  },
  {
    why: "the Rust output, which no TypeScript project has",
    under: /^packages\/api-axum\//,
    jobs: [...jobsOf(RUST_TEMPLATES), ...SUPERGRAPH],
  },
  {
    why: "the Java output, which no project in another language has",
    under: /^packages\/api-spring\//,
    jobs: [...jobsOf(JAVA_TEMPLATES), ...SUPERGRAPH],
  },
  {
    // The project that is put behind the gateway, its build, and the harness that
    // starts its jar. The rest of the example is in the rule after this one.
    why: "the Java service behind the gateway of all three languages",
    under:
      /^examples\/golden-java\/(notes\/|gradle|spec\/service\.ts$|generate\.mjs$|callers\.mjs$|guarded\/schemas\/|src\/main\/java\/golden\/Services\.java$)/,
    jobs: [...JAVA_EXAMPLES, ...SUPERGRAPH],
  },
  {
    // Above the rule for the other golden apps, which would take the Java one
    // for a TypeScript project.
    why: "the Java examples and what goes through the one made from a template",
    under:
      /^(examples\/(golden-java|golden-app-spring(-client-certificate|-oidc)?)\/|scripts\/golden-app-java\.mjs$)/,
    jobs: JAVA_EXAMPLES,
  },
  {
    // The cases the Rust service is asked, and how each is sent, are asked of
    // the Java one too: its spec imports these files. They import the servers
    // in `typescript/` in turn, so a change that breaks one of those stops the
    // Java spec from loading. Two of its resources are made from schemas that are
    // kept there, and the rules it is asked under, with the tables the TypeScript
    // one keeps them in, are the guarded project's. The rest is Rust's alone.
    //
    // The spec of the supergraph starts the Rust service and fills it with some of
    // the same files, and those import the others.
    why: "what the Rust service is made from and asked, which the Java one is too",
    under:
      /^examples\/golden-rust\/(spec\/(agreement|descriptions|graphql-(asking|callers|requests|services|write-requests|writes)|journeys|serving|subgraph-requests)\.ts$|guarded\/(formation\.config\.json$|migrations\/)|typescript\/|(linked\/)?schemas\/)/,
    jobs: [...RUST_EXAMPLES, ...JAVA_EXAMPLES, ...SUPERGRAPH],
  },
  {
    why: "the Rust service behind the gateway of all three languages",
    under:
      /^examples\/golden-rust\/(joined\/|src\/|Cargo\.(toml|lock)$|rust-toolchain\.toml$|generate\.mjs$)/,
    jobs: [...RUST_EXAMPLES, ...SUPERGRAPH],
  },
  {
    why: "an example of the Rust output: it is the generator that wrote it that reaches further",
    under: /^examples\/(golden-rust|golden-app-axum[^/]*)\//,
    jobs: RUST_EXAMPLES,
  },
  {
    why: "an example of a TypeScript project: it is the generator that wrote it that reaches further",
    under: /^examples\/golden-app[^/]*\//,
    jobs: TS_EXAMPLES,
  },
  {
    // Made from the same template and by the same emitters as the examples
    // above, and held in the same job. Its hand-written half reaches nothing
    // else.
    why: "the showcase app: it is the generator that wrote half of it that reaches further",
    under: /^(showcase\/|scripts\/showcase(-kind|-check)?\.mjs$)/,
    jobs: TS_EXAMPLES,
  },
  {
    // Above the rule for the rest of that example. `goldens` runs its specs, and is
    // not told to run this one: it has neither of the programs the spec asks.
    why: "the spec of the gateway over all three languages, and the TypeScript service behind it",
    under:
      /^examples\/golden-api\/(joined\/|package\.json$|vitest\.config\.ts$|src\/(supergraph\.test|gateway|joined|serving)\.ts$)/,
    jobs: [...RUST_EXAMPLES, ...JAVA_EXAMPLES, ...SUPERGRAPH],
  },
  {
    why: "what builds and runs the supergraph",
    under: /^scripts\/golden-supergraph\.mjs$/,
    jobs: SUPERGRAPH,
  },
  {
    // `goldens` regenerates and tests these. The Rust golden project reads
    // them too: its spec holds the Rust output to the generated TypeScript
    // server, and its forms are written into the forms' example. So does the
    // Java one: it is made from the forms' order schema, held to the same
    // generated server, and measured against the server's product schema.
    why: "the generated forms and server, which the Rust and Java golden projects are held to",
    under: /^examples\/(golden|golden-api)\//,
    jobs: [...RUST_EXAMPLES, ...JAVA_EXAMPLES],
  },
  {
    why: "the TypeScript journeys' own script",
    under: /^scripts\/clean-room\.mjs$/,
    jobs: journeysOf(TS_TEMPLATES),
  },
  {
    why: "the Rust journeys' own script",
    under: /^scripts\/clean-room-rust\.mjs$/,
    jobs: journeysOf(RUST_TEMPLATES),
  },
  {
    why: "the Java journeys' own script",
    under: /^scripts\/clean-room-java\.mjs$/,
    jobs: journeysOf(JAVA_TEMPLATES),
  },
  {
    // The Java one goes on no cluster, and asks nothing of a deployment. But
    // `sign-ins.mjs`, which it does use, imports each of these.
    why: "what every journey shares",
    under:
      /^scripts\/(rollout|aws-stand-in|balancer-stand-in|overlay-rules|sign-ins|provider-stand-in)\.mjs$/,
    jobs: journeysOf([...TS_TEMPLATES, ...RUST_TEMPLATES, ...JAVA_TEMPLATES]),
  },
  {
    why: "what goes through the TypeScript examples",
    under: /^scripts\/golden-app\.mjs$/,
    jobs: TS_EXAMPLES,
  },
  {
    why: "what goes through the Rust examples",
    under: /^scripts\/golden-app-rust(-browser)?\.mjs$/,
    jobs: RUST_EXAMPLES,
  },
  {
    why: "what is asked of an app in a browser, in the examples of either language",
    under: /^scripts\/in-browser\.mjs$/,
    jobs: [...TS_EXAMPLES, ...RUST_EXAMPLES],
  },
  {
    why: "a script no job here runs, or one that `check` or another workflow does",
    under:
      /^(scripts\/(prove-aws|measure|verify|check-advisories|check-base-images|check-packages|ci-jobs|publish-waymark)\.mjs|\.github\/workflows\/(advisories|publish-to-waymark|roadmap-to-waymark)\.yml)$/,
    jobs: [],
  },
];

/** A file of a template or of a part, and the folder of `packages/project` it is in. */
const A_LAYER = /^packages\/project\/((?:templates|parts)\/[^/]+)\//;

/**
 * What a file of a template or a part reaches: the jobs of every template
 * made of it. Nothing where no template is, which is a folder nobody has
 * placed yet and so reaches everything.
 */
const ofLayer = (path) => {
  const folder = A_LAYER.exec(path)?.[1];
  const made = Object.keys(MADE_OF).filter((id) => MADE_OF[id].includes(folder));

  return made.length === 0
    ? undefined
    : {
        path,
        why: `\`${folder}\`, which ${made.join(", ")} ${made.length === 1 ? "is" : "are"} made of`,
        jobs: jobsOf(made),
      };
};

const ofRule = (path) => {
  const rule = RULES.find(({ under }) => under.test(path));

  return rule === undefined ? undefined : { path, why: rule.why, jobs: rule.jobs };
};

const unknown = (path) => ({
  path,
  why: "no rule knows this path, so it is taken to reach everything",
  jobs: JOBS,
});

/**
 * The jobs a set of changed paths needs, and for each path why: everything
 * any of them reaches, in the order of `JOBS`. No paths at all is every job,
 * since that is what not knowing what changed has to mean.
 */
export const chosenFor = (paths) => {
  const reached = paths.map((path) => ofLayer(path) ?? ofRule(path) ?? unknown(path));
  const wanted = paths.length === 0 ? JOBS : reached.flatMap(({ jobs }) => jobs);

  return { jobs: JOBS.filter((job) => wanted.includes(job)), reached };
};

/** Only the jobs: see `chosenFor`. */
export const jobsFor = (paths) => chosenFor(paths).jobs;

/**
 * What the workflow is told, and what a person reading the run is: the jobs
 * as one line for `$GITHUB_OUTPUT`, and the reasons as Markdown for the
 * run's summary, one line for each reason so that two hundred regenerated
 * files are a line and not two hundred.
 */
export const answered = (event, paths) => {
  // Anything but a pull request is the weekly run or one asked for by hand,
  // and both are for running everything.
  const all = event !== "pull_request" || paths.length === 0;
  const { jobs, reached } = all ? { jobs: JOBS, reached: [] } : chosenFor(paths);
  const skipped = JOBS.filter((job) => !jobs.includes(job));
  const reasons = unique(reached.map(({ why }) => why)).map((why) => {
    const of = reached.filter((each) => each.why === why);

    return `- ${of.length} ${of.length === 1 ? "path" : "paths"}: ${why} (\`${of[0].path}\`${of.length === 1 ? "" : ", and more"})`;
  });

  return {
    output: `jobs=${JSON.stringify(jobs)}`,
    summary: [
      `### ${jobs.length} of ${JOBS.length} jobs, beside \`check\` and \`goldens\``,
      "",
      all
        ? event === "pull_request"
          ? "Everything: what this pull request changes could not be read."
          : `Everything: this is a run on \`${event}\`, and not a pull request's.`
        : skipped.length === 0
          ? "Everything: something here reaches every job."
          : `Not run: ${skipped.map((job) => `\`${job}\``).join(", ")}. \`gh workflow run CI --ref <branch>\` runs them all.`,
      "",
      ...reasons,
      "",
    ].join("\n"),
  };
};

// Run, and not imported: the changed paths on standard input, one a line, as
// `git diff --name-only` writes them. The line for `$GITHUB_OUTPUT` goes to
// standard output. The reasons go to the run's summary where there is one,
// and to standard error either way, so that the job's log has them too.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const paths = readFileSync(0, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const { output, summary } = answered(process.env.EVENT ?? "", paths);

  console.log(output);
  console.error(summary);

  if (process.env.GITHUB_STEP_SUMMARY !== undefined) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  }
}
