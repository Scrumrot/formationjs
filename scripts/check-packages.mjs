// What would actually be published, checked before it is.
//
// Every package here builds and passes its tests from source. None of that
// says the *tarball* is right: a `files` list that forgets a folder, an
// `exports` entry pointing at a file that is not shipped, a binary without its
// shebang. Those ship silently and fail on a user's machine. This asks npm
// what each tarball would contain and checks it against what the package's own
// manifest promises.
//
//   pnpm check:packages      (after a build)
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const packagesDir = join(root, "packages");
const REPOSITORY = "git+https://github.com/Scrumrot/formationjs.git";

const manifestOf = (name) =>
  JSON.parse(readFileSync(join(packagesDir, name, "package.json"), "utf8"));

const folders = readdirSync(packagesDir, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name)
  .sort();
const manifests = new Map(folders.map((folder) => [folder, manifestOf(folder)]));
const published = new Set([...manifests.values()].map((manifest) => manifest.name));

/** The files npm would put in the tarball, as paths relative to the package. */
const tarball = (folder) => {
  // npm is run through the shell on Windows, where it is a .cmd file.
  const output = execFileSync("npm", ["pack", "--dry-run", "--json"], {
    cwd: join(packagesDir, folder),
    encoding: "utf8",
    shell: process.platform === "win32",
    stdio: ["ignore", "pipe", "ignore"],
  });

  return JSON.parse(output)[0].files.map((file) => file.path);
};

const strip = (path) => path.replace(/^\.\//, "");

/** Every file path an `exports` value names, however deeply it nests conditions. */
const targetsOf = (value) =>
  typeof value === "string" ? [strip(value)] : Object.values(value ?? {}).flatMap(targetsOf);

const problemsOf = (folder, manifest) => {
  const files = tarball(folder);
  const has = (path) => files.includes(path);
  const bins = Object.values(manifest.bin ?? {}).map(strip);
  const internal = Object.entries(manifest.dependencies ?? {}).filter(([name]) =>
    name.startsWith("@formationjs/"),
  );

  return [
    ...targetsOf(manifest.exports)
      .filter((target) => !has(target))
      .map((target) => `exports names ${target}, which is not in the tarball`),
    ...bins
      .filter((target) => !has(target))
      .map((target) => `bin names ${target}, which is not in the tarball`),
    ...bins
      .filter(has)
      .filter(
        (target) =>
          !readFileSync(join(packagesDir, folder, target), "utf8").startsWith(
            "#!/usr/bin/env node",
          ),
      )
      .map((target) => `${target} is a binary without a node shebang`),
    // A package's own tests must not ship. A template's test is not one of
    // those: it is a file of the project the template creates. Neither is a
    // part's, for the same reason: a part is files templates are put
    // together from, and its tests are written into every project that
    // takes it.
    //
    // What a package's tests share (`*.test-kit.ts`) is a test file too. It
    // is built only by mistake: a `tsconfig.json` that does not leave it
    // out, or something built that imports it. Either puts it in `dist`,
    // and `ci-jobs.mjs` takes a change to one to reach nothing built.
    ...files
      .filter(
        (path) =>
          !path.startsWith("templates/") &&
          !path.startsWith("parts/") &&
          /\.test(-kit)?\.[cm]?[jt]sx?$/.test(path),
      )
      .map((path) => `ships a test file: ${path}`),
    ...(has("README.md") ? [] : ["has no README.md, so its npm page would be empty"]),
    ...(manifest.license === "MIT" ? [] : [`license is ${manifest.license}, expected MIT`]),
    ...(manifest.repository?.url === REPOSITORY &&
    manifest.repository?.directory === `packages/${folder}`
      ? []
      : ["repository does not point at this package's folder"]),
    ...(manifest.publishConfig?.access === "public"
      ? []
      : ["publishConfig.access is not public, so a scoped package would publish as private"]),
    // `workspace:*` is what pnpm rewrites to the real version at publish; a
    // hand-written range would pin a sibling to whatever was typed.
    ...internal
      .filter(([, range]) => range !== "workspace:*")
      .map(([name, range]) => `depends on ${name} as "${range}", not workspace:*`),
    ...internal
      .filter(([name]) => !published.has(name))
      .map(([name]) => `depends on ${name}, which no package here publishes`),
    // A folder `files` lists and the tarball lacks is not something npm
    // remarks on. Without `parts` a template that is laid over one creates
    // nothing: found here, and not by whoever installed the package.
    ...["templates", "parts"]
      .filter(
        (shipped) =>
          (manifest.files ?? []).includes(shipped) &&
          !files.some((path) => path.startsWith(`${shipped}/`)),
      )
      .map((shipped) => `lists ${shipped} in files, but ships none`),
  ];
};

const results = folders
  .filter((folder) => manifests.get(folder).private !== true)
  .map((folder) => ({
    folder,
    name: manifests.get(folder).name,
    problems: problemsOf(folder, manifests.get(folder)),
  }));
// ---- The release itself ---------------------------------------------------------
//
// A tarball can be right and the release still not run. The first rehearsal of
// one stopped on its first command: the Changesets config ignored a name that
// is not a package of this workspace, and `changeset version` refuses a config
// like that. Nothing before a release runs that command, so nothing had said.
// What can stop it is checked here instead, by reading what it reads.

const changesets = join(root, ".changeset");

/** Every name pnpm knows in this workspace: what is published, and the examples. */
const workspace = new Set([
  ...published,
  ...readdirSync(join(root, "examples"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(root, "examples", entry.name, "package.json"))
    .filter((path) => existsSync(path))
    .map((path) => JSON.parse(readFileSync(path, "utf8")).name),
]);

/** The packages a changeset names, from the block between its two `---` lines. */
const namedBy = (file) =>
  (readFileSync(join(changesets, file), "utf8").split("---")[1] ?? "")
    .split("\n")
    .map((line) => /^\s*["']?([^"':]+)["']?\s*:/.exec(line)?.[1])
    .filter((name) => name !== undefined);

const pending = readdirSync(changesets).filter(
  (file) => file.endsWith(".md") && file !== "README.md",
);
const named = new Set(pending.flatMap(namedBy));
const ignored = JSON.parse(readFileSync(join(changesets, "config.json"), "utf8")).ignore ?? [];
const releasable = folders
  .map((folder) => manifests.get(folder))
  .filter((manifest) => manifest.private !== true);
const release = {
  folder: ".changeset",
  name: "the release (.changeset)",
  problems: [
    ...ignored
      .filter((name) => !workspace.has(name) && !/[*?[\]{}!]/.test(name))
      .map(
        (name) =>
          `config.json ignores ${name}, which is not a package of this workspace: \`changeset version\` stops on that`,
      ),
    ...pending.flatMap((file) =>
      namedBy(file)
        .filter((name) => !published.has(name))
        .map((name) => `${file} names ${name}, which no package here publishes`),
    ),
    // A package that has never been released and that no changeset names is
    // left at 0.0.0 by the version step, and is then published as 0.0.0
    // beside everything else's first version.
    ...releasable
      .filter((manifest) => manifest.version === "0.0.0" && !named.has(manifest.name))
      .map(
        (manifest) =>
          `${manifest.name} has never been released and no changeset names it, so a release would publish it as 0.0.0`,
      ),
  ],
};
const failing = [...results, release].filter((result) => result.problems.length > 0);

failing.forEach((result) => {
  console.error(`${result.name}`);
  result.problems.forEach((problem) => console.error(`  ${problem}`));
});

if (failing.length > 0) {
  console.error(`\n${failing.length} of ${results.length} packages are not fit to publish.`);
  process.exit(1);
}

console.log(
  `${results.length} packages: every tarball holds what its manifest promises, and the release config names only what is here.`,
);
