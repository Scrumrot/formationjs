// Whether anything a created project is told to install, or anything this
// repository installs, is a version with a known vulnerability.
//
// A template names its packages by range (`"hono": "^4.10.0"`), and a range
// is a promise about its lowest version as much as its newest: an install
// from an old cache, a mirror that is behind, or a lock file somebody copied
// resolves to the floor, and a floor nobody has looked at since it was typed
// goes on admitting everything found wrong with it since. Tests cannot see
// that. They run against whatever is newest today.
//
// So three things are asked of OSV (https://osv.dev), which holds the GitHub
// advisories for npm and Maven, the RustSec ones for crates and the Go ones
// that cover Terraform's providers:
//
//   floors     the lowest version every range in a template lets in, every
//              range a run tells a project to install, every range a
//              package published from here asks its own installer for (that
//              is what arrives beside the CLI), and every range
//              examples/golden holds: the CLI names those to a project that
//              is there already (`adopt`, and a run that finds the pages'
//              cache library unlisted), and no template lists some of them;
//              and the versions the Java target writes into a build: Spring
//              Boot's, JaCoCo's and Gradle's own
//   resolved   every package pnpm-lock.yaml holds, every package the docs
//              site's own lock file holds, every crate in the lock files
//              of the Rust examples, and every Maven package in the lock
//              files of the Java one and of the Java template's choice that
//              has libraries of its own: what the tests ran against, what builds
//              the site, and what this repository's own tools are
//   providers  the Terraform providers the templates' lock files pin
//
// Any one of them with an advisory fails the run, whatever its severity and
// whether or not it ships: what a development tool can be made to do, it is
// made to do on the machine of whoever is developing. An advisory that has
// been read and does not apply goes in ACCEPTED below, with why.
//
// Only names and versions of public packages are sent. Nothing of this
// repository's own packages is: they are not in any registry to be asked
// about.
//
//   pnpm check:advisories
//
// It needs the network and no build. A new advisory fails it with no change
// here, which is the point, and is why CI runs it on a schedule and not only
// on a push.
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const OSV = "https://api.osv.dev/v1";
// OSV takes a thousand queries in one request.
const BATCH = 500;

/**
 * Advisories that have been read and do not apply here, by id, each with the
 * reason. Empty is the state to keep: an entry is a decision somebody made
 * and a later reader has to be able to check.
 */
const ACCEPTED = {};

const walk = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? entry.name === "node_modules" || entry.name === "target"
        ? []
        : walk(join(directory, entry.name))
      : [join(directory, entry.name)],
  );

const shown = (path) => relative(root, path).replaceAll("\\", "/");
const templates = walk(join(root, "packages", "project", "templates"));

/**
 * The lowest version a range lets in, or nothing for a range this does not
 * read (`*`, a tag, a URL): those are reported, since a range that cannot be
 * read is one whose floor nobody is checking.
 */
const floorOf = (range) => {
  const match = /^[\^~]?(\d+)(?:\.(\d+))?(?:\.(\d+))?([-+].*)?$/.exec(range.trim());

  return match === null
    ? undefined
    : `${match[1]}.${match[2] ?? "0"}.${match[3] ?? "0"}${match[4] ?? ""}`;
};

const rangesIn = (path, tables) => {
  const manifest = JSON.parse(readFileSync(path, "utf8"));

  return (
    Object.entries(Object.assign({}, ...tables.map((table) => manifest[table])))
      // This repository's own packages are in no registry to be asked about,
      // and are named by `workspace:` or by the `{{cli}}` a template fills in.
      .filter(([name]) => !name.startsWith("@formationjs/"))
      .map(([name, range]) => {
        // A package installed under another name ("mui7":
        // "npm:@mui/material@^7.3.11") is asked about as what it is.
        const aliased = /^npm:(.+)@([^@]+)$/.exec(range);

        return aliased === null
          ? { ecosystem: "npm", name, range, where: shown(path) }
          : { ecosystem: "npm", name: aliased[1], range: aliased[2], where: shown(path) };
      })
  );
};

/**
 * What a project is told to install by a run, and by no template: what a
 * project that answers GraphQL depends on, a package for a service in
 * TypeScript and two crates for one in Rust, which `sync` names with their
 * ranges in the line that says they are missing. (What one in Java depends on
 * has no range, and is asked about by version: `graphLocked` below.) They are in no manifest of a
 * template, so each is read where the generator says it, and a generator that
 * no longer says it there stops this check: a floor that is not found is one
 * nobody is checking.
 */
const SAID_BY_A_RUN = [
  {
    ecosystem: "npm",
    path: join(root, "packages", "server-kit", "src", "emit-graph.ts"),
    said: /GRAPH_DEPENDENCY = \{ name: "([^"]+)", range: "([^"]+)" \}/,
  },
  ...["apollo-compiler", "apollo-parser"].map((crate) => ({
    ecosystem: "crates.io",
    path: join(root, "packages", "api-axum", "src", "emit-graph.ts"),
    said: new RegExp(`\\{ name: "(${crate})", range: "([^"]+)" \\}`),
  })),
];

const toldFloors = SAID_BY_A_RUN.map(({ ecosystem, path, said }) => {
  const found = said.exec(readFileSync(path, "utf8"));

  if (found === null) {
    throw new Error(
      `${shown(path)} no longer says which dependency a run tells a project to install (${said.source}). Change this check to read it where it is now.`,
    );
  }

  return { ecosystem, name: found[1], range: found[2], where: shown(path) };
});

/**
 * What a created project is told to install, and what installing a package
 * published from here brings with it. A published package's development
 * dependencies are not asked for by its installer, and are in the lock file,
 * which is asked about whole.
 */
const npmFloors = [
  ...templates
    .filter((path) => path.endsWith("package.json"))
    .flatMap((path) => rangesIn(path, ["dependencies", "devDependencies"])),
  ...readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, "packages", entry.name, "package.json"))
    .flatMap((path) => rangesIn(path, ["dependencies", "peerDependencies"])),
  // What generated code is compiled and run against, and so the ranges the
  // CLI gives a project to install: tests hold the two the same
  // (adopt.test.ts, project-data.test.ts in packages/cli).
  ...rangesIn(join(root, "examples", "golden", "package.json"), ["dependencies"]),
];

/**
 * What a template's Cargo.toml names, from its dependency tables: `name =
 * "1.2"` and `name = { version = "1.2", ... }`. Read by line and not with a
 * TOML parser, which this repository would otherwise have no use for.
 */
const cargoFloors = templates
  .filter((path) => path.endsWith("Cargo.toml"))
  .flatMap((path) => {
    const sections = readFileSync(path, "utf8").split(/^\[/m);

    return sections
      .filter((section) => /^(dev-|build-)?dependencies\]/.test(section))
      .flatMap((section) =>
        [
          ...section.matchAll(
            /^([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]+)"|\{[^}]*?version\s*=\s*"([^"]+)")/gm,
          ),
        ].map(([, name, plain, tabled]) => ({
          ecosystem: "crates.io",
          name,
          range: plain ?? tabled,
          where: shown(path),
        })),
      );
  });

const floors = [...toldFloors, ...npmFloors, ...cargoFloors].map((entry) => ({
  ...entry,
  version: floorOf(entry.range),
}));
const unread = floors.filter((entry) => entry.version === undefined);

/**
 * Every package the lock file holds. Its `packages` section names each once,
 * as `name@version:`, so it is read as lines and needs no YAML parser.
 */
const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
const held = lock.slice(lock.indexOf("\npackages:\n"), lock.indexOf("\nsnapshots:\n"));
const npmResolved = [...held.matchAll(/^  '?((?:@[^/@'\s]+\/)?[^@'\s]+)@(\d[^:'\s]*)'?:$/gm)].map(
  ([, name, version]) => ({ ecosystem: "npm", name, version, where: "pnpm-lock.yaml" }),
);

/**
 * Every package the docs site's lock file holds. The site is installed by npm
 * and apart from the workspace (site/README.md says why), so pnpm-lock.yaml
 * says nothing of it. Its build asks `npm audit`, and only when a pull request
 * touches the site: six advisories on a package under its SVG optimiser were
 * met that way, by the first pull request to touch the site after they were
 * published, and would have waited for one. Asked here, they are met the day
 * after.
 *
 * A package is under `node_modules/` however deep, and named by what follows
 * the last of those. A link is this repository's own package and has no
 * version to ask about.
 */
const SITE_LOCK = "site/package-lock.json";
const siteResolved = Object.entries(
  JSON.parse(readFileSync(join(root, SITE_LOCK), "utf8")).packages ?? {},
).flatMap(([path, { version, link }]) =>
  path.includes("node_modules/") && link !== true && typeof version === "string"
    ? [
        {
          ecosystem: "npm",
          name: path.slice(path.lastIndexOf("node_modules/") + "node_modules/".length),
          version,
          where: SITE_LOCK,
        },
      ]
    : [],
);

const cargoResolved = walk(join(root, "examples"))
  .filter((path) => path.endsWith("Cargo.lock"))
  .flatMap((path) =>
    [
      ...readFileSync(path, "utf8").matchAll(
        /\[\[package\]\]\r?\nname = "([^"]+)"\r?\nversion = "([^"]+)"\r?\nsource = "registry/g,
      ),
    ].map(([, name, version]) => ({ ecosystem: "crates.io", name, version, where: shown(path) })),
  );

/**
 * What the Java target writes into every build it makes. They are versions and
 * no ranges, and are asked about as they are. Read where the emitter says
 * them, so that a default which gains an advisory fails here whether or not
 * the example was made again since, and one that is no longer said there stops
 * this check, as above.
 *
 * Spring Boot is asked about as three packages: the plugin a build names, the
 * list of versions it goes by, and Boot itself, which is where an advisory on
 * it is filed. commons-lang3 is a version the emitter raises over the one
 * Boot's plugin brings. Gradle is what the example's wrapper pins, and its own
 * advisories are filed under the two names its jars were published by.
 */
const JAVA_BUILD = join(root, "packages", "api-spring", "src", "build.ts");
const JAVA_EXAMPLE = join(root, "examples", "golden-java");

const mavenDefaults = [
  {
    path: JAVA_BUILD,
    said: /SPRING_BOOT_VERSION = "([^"]+)"/,
    names: [
      "org.springframework.boot:spring-boot-gradle-plugin",
      "org.springframework.boot:spring-boot-dependencies",
      "org.springframework.boot:spring-boot",
    ],
  },
  {
    path: JAVA_BUILD,
    said: /JACOCO_VERSION = "([^"]+)"/,
    names: [
      "org.jacoco:org.jacoco.agent",
      "org.jacoco:org.jacoco.ant",
      "org.jacoco:org.jacoco.core",
    ],
  },
  {
    path: JAVA_BUILD,
    said: /COMMONS_LANG_VERSION = "([^"]+)"/,
    names: ["org.apache.commons:commons-lang3"],
  },
  {
    path: join(JAVA_EXAMPLE, "gradle", "wrapper", "gradle-wrapper.properties"),
    said: /distributionUrl=.*\/gradle-(\d[\d.]*)-(?:bin|all)\.zip/,
    names: ["org.gradle:gradle-core", "org.gradle:gradle-tooling-api"],
  },
].flatMap(({ path, said, names }) => {
  const version = said.exec(readFileSync(path, "utf8"))?.[1];

  if (version === undefined) {
    throw new Error(
      `${shown(path)} no longer says a version this asks about (${said.source}). Change this check to read it where it is now.`,
    );
  }

  return names.map((name) => ({ ecosystem: "Maven", name, version, where: shown(path) }));
});

/**
 * Every package the Java example's two lock files hold: what it is built from
 * and tested with, and what Gradle's plugins bring to the build. A line is
 * `group:name:version=` and the configurations it is in. Spring Boot chooses
 * nearly all of them, so no file but these says which they are.
 *
 * The Java template carries the same two files to every project created from
 * it, and the wrapper with them. They are not read here: a test holds each to
 * the example's (packages/cli/src/project-java.test.ts), less the libraries of
 * the example's GraphQL, which a project that asks for it is given by the
 * command line (`graphLocked`). So what is asked of one is asked of both. A project
 * that checks bearer tokens has libraries more, and a lock file of its own that
 * no example of the emitter's has: that one is read where the template keeps it.
 *
 * The example's other two projects (`joined/` and `notes/`) have lock files of their
 * own, and those are not read either: its spec holds each to the same text
 * (examples/golden-java/spec/subgraph.test.ts).
 *
 * Both by name and not looked for: one that is not there is a build whose
 * versions nobody is checking, and has to fail.
 */
const mavenResolved = [
  join(JAVA_EXAMPLE, "gradle.lockfile"),
  join(JAVA_EXAMPLE, "buildscript-gradle.lockfile"),
  join(root, "packages/project/templates/spring-service/auth/oidc/gradle.lockfile"),
].flatMap((path) => {
  const held = [...readFileSync(path, "utf8").matchAll(/^([^\s:=#]+:[^\s:=]+):([^\s:=]+)=/gm)].map(
    ([, name, version]) => ({ ecosystem: "Maven", name, version, where: shown(path) }),
  );

  if (held.length === 0) {
    throw new Error(
      `${shown(path)} names no package. Write it again: ./gradlew dependencies --write-locks, in a project created with it (examples/golden-java has a script for its own: lock).`,
    );
  }

  return held;
});

/**
 * The three libraries a project in Java is locked to when it is created to
 * answer GraphQL. They are in no lock file of the template: the command line
 * adds these lines to it. The example's lock file has them too, and a test holds
 * the two to each other, but what a project is given is read where it is said.
 */
const graphLocked = (() => {
  const path = join(root, "packages/api-spring/src/build.ts");
  const text = readFileSync(path, "utf8");
  const library = /GRAPHQL_LIBRARY = "([^"]+)"/.exec(text)?.[1];
  const list = /GRAPHQL_LOCKED[^=]*= \[([^\]]*)\]/.exec(text)?.[1] ?? "";
  const held = [
    ...list
      .replace("${GRAPHQL_LIBRARY}", library ?? "")
      .matchAll(/["`]([^:"`]+:[^:"`]+):([^"`]+)["`]/g),
  ].map(([, name, version]) => ({ ecosystem: "Maven", name, version, where: shown(path) }));

  if (library === undefined || held.length !== 3) {
    throw new Error(
      `${shown(path)} no longer says the three libraries a Java project that answers GraphQL is locked to (GRAPHQL_LOCKED). Change this check to read them where they are now.`,
    );
  }

  return held;
})();

/** A provider's releases are a Go module's, and that is what the advisories are filed under. */
const providers = templates
  .filter((path) => path.endsWith("_terraform.lock.hcl"))
  .flatMap((path) =>
    [
      ...readFileSync(path, "utf8").matchAll(
        /provider "registry\.terraform\.io\/([^/"]+)\/([^/"]+)" \{\s*version\s*=\s*"([^"]+)"/g,
      ),
    ].map(([, owner, name, version]) => ({
      ecosystem: "Go",
      name: `github.com/${owner}/terraform-provider-${name}`,
      version,
      where: shown(path),
    })),
  );

/** One question for each name and version, however many places it was found in. */
const questions = [
  ...new Map(
    [
      ...floors.filter((entry) => entry.version !== undefined),
      ...npmResolved,
      ...siteResolved,
      ...cargoResolved,
      ...mavenDefaults,
      ...mavenResolved,
      ...graphLocked,
      ...providers,
    ].map((entry) => [`${entry.ecosystem} ${entry.name}@${entry.version}`, entry]),
  ).values(),
];

const chunked = (list, size) =>
  list.length === 0 ? [] : [list.slice(0, size), ...chunked(list.slice(size), size)];

const asking = async (path, body) => {
  const response = await fetch(`${OSV}${path}`, {
    ...(body === undefined
      ? {}
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
  });

  // Not being able to ask is not the same answer as there being nothing to
  // find, and must not read as it.
  if (!response.ok) throw new Error(`OSV answered ${response.status} for ${path}.`);

  return response.json();
};

const answers = (
  await Promise.all(
    chunked(questions, BATCH).map(async (batch) => {
      const { results } = await asking("/querybatch", {
        queries: batch.map(({ ecosystem, name, version }) => ({
          package: { ecosystem, name },
          version,
        })),
      });

      return batch.map((question, index) => ({
        ...question,
        ids: (results[index]?.vulns ?? []).map((vuln) => vuln.id).filter((id) => !(id in ACCEPTED)),
      }));
    }),
  )
).flat();

const found = answers.filter((answer) => answer.ids.length > 0);
const advisories = new Map(
  await Promise.all(
    [...new Set(found.flatMap((answer) => answer.ids))].map(async (id) => [
      id,
      await asking(`/vulns/${id}`),
    ]),
  ),
);

/** The versions an advisory says a package is fixed in, on every line of releases it names. */
const fixedIn = (advisory, name) =>
  [
    ...new Set(
      (advisory.affected ?? [])
        .filter((affected) => affected.package?.name === name)
        .flatMap((affected) => affected.ranges ?? [])
        .flatMap((range) => range.events ?? [])
        .flatMap((event) => (event.fixed === undefined ? [] : [event.fixed])),
    ),
  ].join(", ");

const key = (entry) => `${entry.ecosystem} ${entry.name}@${entry.version}`;
const foundBy = new Map(found.map((answer) => [key(answer), answer]));

const lines = (entries, describe) =>
  entries
    .filter((entry) => foundBy.has(key(entry)))
    .flatMap((entry) => [
      `  ${describe(entry)}`,
      ...foundBy.get(key(entry)).ids.map((id) => {
        const advisory = advisories.get(id);
        const severity = advisory.database_specific?.severity ?? "unrated";
        const fixed = fixedIn(advisory, entry.name);

        return `      ${id}  ${severity}  ${advisory.summary ?? ""}${fixed === "" ? "" : `  (fixed in ${fixed})`}`;
      }),
    ]);

const report = [
  ...unread.map(
    (entry) =>
      `  ${entry.where}: "${entry.name}": "${entry.range}" is not a range this can find the floor of`,
  ),
  ...lines(
    floors.filter((entry) => entry.version !== undefined),
    (entry) => `${entry.where}: "${entry.name}": "${entry.range}" lets in ${entry.version}`,
  ),
  ...lines(npmResolved, (entry) => `pnpm-lock.yaml holds ${entry.name}@${entry.version}`),
  ...lines(siteResolved, (entry) => `${entry.where} holds ${entry.name}@${entry.version}`),
  ...lines(cargoResolved, (entry) => `${entry.where} holds ${entry.name}@${entry.version}`),
  ...lines(mavenDefaults, (entry) => `${entry.where} pins ${entry.name}@${entry.version}`),
  ...lines(mavenResolved, (entry) => `${entry.where} holds ${entry.name}@${entry.version}`),
  ...lines(graphLocked, (entry) => `${entry.where} pins ${entry.name}@${entry.version}`),
  ...lines(providers, (entry) => `${entry.where} pins ${entry.name}@${entry.version}`),
];

console.log(
  `Asked about ${floors.length} ranges in the templates, the published packages and examples/golden, ${npmResolved.length} packages, ${siteResolved.length} of the docs site's, ${cargoResolved.length} crates and ${mavenResolved.length} Maven packages in the lock files, ${mavenDefaults.length + graphLocked.length} Maven packages the Java target pins, and ${providers.length} Terraform providers.`,
);

if (report.length > 0) {
  console.error(`\nKnown vulnerabilities:\n\n${report.join("\n")}\n`);
  console.error(
    "Raise the range past the fix, or update the lock file. One that has been read and does not apply goes in ACCEPTED in scripts/check-advisories.mjs, with why.",
  );
  process.exit(1);
}

console.log("None has a known vulnerability.");
