// A created project that installs from npm names `@formationjs/cli`, and what
// npm has is the last release. A checkout is ahead of it. So a change here
// that is not released cannot be tried in a project outside this repository
// by installing: `npm install` there brings the released packages, or, for a
// version nobody has published, is told there is no such thing. (Before the
// first release there was nothing on npm at all, and the first run of
// `pnpm prove:aws` on an app stopped there.)
//
// This puts the packages in the project itself:
//
//   node scripts/local-packages.mjs <project>
//
// - every package that would be published is packed, with pnpm, as it would be
//   to publish it, into <project>/vendor/formation/<a mark of what was packed>
// - the project's package.json names those files: the lines that asked for one
//   of them, and an `overrides` entry for every one, so that none is asked of
//   a registry wherever it turns up in what is installed
// - the project's Dockerfile gets one line before each install, to bring the
//   folder in
//
// The folder is under a megabyte and is meant to be committed with the
// project. After that the project installs, builds its image and passes its
// own CI wherever it is taken, with no registry asked for anything of
// formation's. Third-party packages are still asked of whatever registry the
// machine uses.
//
// The mark is of what is in the files. Run again with nothing changed here,
// it leaves the project as it was, down to the files themselves. Run again
// after a change here, the files are in a folder with another mark, the
// project's package.json names that one, and `npm install` has to be run
// again. The mark is why that then works. A lock file holds each file's
// checksum, and npm does not read a file again whose path it already knows:
// with the same path, `npm install` and `npm ci` on the machine that packed
// go on passing out of npm's cache, and the first build anywhere else fails
// on a checksum. (Seen, before there was a mark: both passed, and the image
// did not build.)
//
// It changes nothing in a Rust project, which installs nothing from npm.
//
// When the packages are published: delete vendor/formation, the `overrides`
// this wrote, and the Dockerfile's `COPY vendor/formation` lines, and give
// `@formationjs/cli` a range again (this prints what the line asked for before
// it changes it; `formation create` writes `^` and the CLI's own version).
//
// It needs `pnpm` on the path, and a build of this repository (`pnpm build`):
// a package is packed from its `dist`. It cannot tell a build that is behind
// the source from one that is not, so build first.
//
// `scripts/prove-aws.mjs` builds its images from a copy of the project that
// has been through the same (`copyToBuildFrom`). `scripts/clean-room.mjs` has
// its own, older, and is left as it is: it is the suite that says what a
// published package would do, and is not to be changed in passing.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Where the packed packages go in a project, as its package.json and Dockerfile name it. */
export const FOLDER = "vendor/formation";

/** The line of a project's Dockerfile that installs its dependencies. There is one per stage that does. */
const INSTALL_LINE = "RUN if [ -f package-lock.json ]";

const DEPENDENCY_LISTS = ["dependencies", "devDependencies", "optionalDependencies"];

/** What a folder of packed files is named: the start of a checksum of what is in them. */
const MARK = /^[0-9a-f]{12}$/;

/** What a tar archive is made of: headers and contents, each a whole number of these. */
const BLOCK = 512;

/**
 * The entries of a tar archive, each with the name its header gives and its
 * contents. As much of the format as tells two packings apart, and no more:
 * an entry whose size cannot be read ends the list with everything after it
 * as one entry, so that what was not understood still counts.
 */
const entriesOf = (tar, offset = 0, found = []) => {
  const header = tar.subarray(offset, offset + BLOCK);

  // An archive ends with empty blocks.
  if (header.length < BLOCK || header.every((byte) => byte === 0)) return found;

  const field = (from, to) => header.toString("latin1", from, to).split("\0")[0];
  const size = Number.parseInt(field(124, 136).trim(), 8);
  const name = [field(345, 500), field(0, 100)].filter((part) => part !== "").join("/");

  return Number.isNaN(size)
    ? found.concat([{ name: "", contents: tar.subarray(offset) }])
    : entriesOf(
        tar,
        offset + BLOCK + Math.ceil(size / BLOCK) * BLOCK,
        found.concat([{ name, contents: tar.subarray(offset + BLOCK, offset + BLOCK + size) }]),
      );
};

/** The lists of a package.json whose order says nothing, which is where pnpm's packing varies. */
const UNORDERED = ["dependencies", "peerDependencies", "optionalDependencies", "devDependencies"];

/**
 * A packed package.json with its dependencies in one order, as bytes. Only
 * those lists: the order of `exports` conditions, say, is part of what a
 * package means, and a change to it has to be a change to the mark.
 */
const settled = (contents) => {
  const manifest = JSON.parse(contents.toString("utf8"));

  return Buffer.from(
    JSON.stringify({
      ...manifest,
      ...Object.fromEntries(
        UNORDERED.filter((list) => manifest[list] !== undefined).map((list) => [
          list,
          Object.fromEntries(
            Object.entries(manifest[list]).toSorted(([one], [other]) => (one < other ? -1 : 1)),
          ),
        ]),
      ),
    }),
  );
};

/**
 * The mark of a set of packed files, each `{ file, bytes }` with the bytes
 * of a `.tgz`: the start of a checksum of every entry of every archive, in
 * the order given.
 *
 * Of what is in the archives and not of the archives. pnpm writes a packed
 * package's dependencies in whatever order it came to them, so the same
 * packages packed twice are not the same bytes (of 26, 7 differed between
 * two packings a minute apart), and a mark of the bytes would say every run
 * had changed something.
 */
export const markOf = (packed) =>
  packed
    .reduce(
      (hash, { file, bytes }) =>
        entriesOf(gunzipSync(bytes)).reduce(
          (within, { name, contents }) =>
            within
              .update(`\n${name}\n`)
              .update(name === "package/package.json" ? settled(contents) : contents),
          hash.update(`\n\n${file}\n`),
        ),
      createHash("sha256"),
    )
    .digest("hex")
    .slice(0, 12);

/** Long enough for a cold `pnpm pack` of everything, and short enough that a stall ends while somebody is still watching. */
const PATIENCE = 15 * 60_000;

/** Every package of this repository that would be published, with where it is. */
const publishable = () =>
  readdirSync(join(root, "packages"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({
      folder: join(root, "packages", entry.name),
      manifest: JSON.parse(
        readFileSync(join(root, "packages", entry.name, "package.json"), "utf8"),
      ),
    }))
    .filter(({ manifest }) => manifest.private !== true)
    .map(({ folder, manifest }) => ({ name: manifest.name, version: manifest.version, folder }))
    .toSorted((one, other) => (one.name < other.name ? -1 : 1));

/** The package.json lines that ask for one of the packages, in the lists npm installs from. */
const asking = (manifest, packages) =>
  DEPENDENCY_LISTS.flatMap((list) =>
    Object.entries(manifest[list] ?? {})
      .filter(([name]) => packages.some((entry) => entry.name === name))
      .map(([name, range]) => ({ list, name, range })),
  );

/** Whether a line is one this wrote: a file in the project's own folder of them. */
const ours = (range, folder) => range.startsWith(`file:./${folder}/`);

/**
 * What the public registry would have been asked for, checked the only way it
 * can be without one: a range that names the packed version (exactly, or as
 * the floor of ^, ~ or >=) accepts it. Anything else is refused and not
 * guessed at.
 */
const accepts = (range, version) => range.replace(/^(\^|~|>=)/, "") === version;

/**
 * Why a project's package.json cannot be given these packages, or `undefined`
 * where it can: a line asks for a version the packed one is not.
 *
 * A line that names a file or a folder (`formation create --cli file:...`)
 * says nothing of a version, so there is none to disagree with. It is
 * replaced like any other, and reported as what the line asked for.
 */
const disagreement = (manifest, packages) => {
  const refused = asking(manifest, packages).filter(
    ({ name, range }) =>
      !range.startsWith("file:") &&
      !accepts(range, packages.find((entry) => entry.name === name)?.version),
  );

  return refused.length === 0
    ? undefined
    : refused
        .map(
          ({ name, range }) =>
            `${name}@${range}, which is not known to accept the ${packages.find((entry) => entry.name === name)?.version} this repository would publish`,
        )
        .join("; ");
};

/**
 * The packages, packed into a folder of their own under `destination`, which
 * is left holding that folder and nothing else.
 *
 * They are packed somewhere else first. Whatever `destination` held is what a
 * project's package.json and lock file name, and a run that fails halfway
 * must not leave a project that installed a minute ago unable to.
 *
 * Answers `{ kind: "packed", packages, fresh }`, each package with the file
 * it was packed as, from `destination`, and `fresh` false where the folder
 * already held exactly these and was left alone, or
 * `{ kind: "failed", why }`, with `destination` as it was.
 */
export const packedInto = (destination) => {
  // pnpm is run from the repository, and would read a relative path from there.
  const target = resolve(destination);
  const wanted = publishable();
  const unbuilt = wanted.filter(({ folder }) => !existsSync(join(folder, "dist")));
  // Only ever this script's: folders named for a checksum. Anything else in
  // there was put by somebody, and is not this script's to delete.
  const foreign = existsSync(target) ? readdirSync(target).filter((name) => !MARK.test(name)) : [];

  if (unbuilt.length > 0) {
    return {
      kind: "failed",
      why: `Not built, so there is nothing to pack: ${unbuilt.map(({ name }) => name).join(", ")}. Run pnpm build.`,
    };
  }

  if (foreign.length > 0) {
    return {
      kind: "failed",
      why: `${target} holds what this did not put there (${foreign.join(", ")}), and it empties that folder. Move it away first.`,
    };
  }

  const scratch = mkdtempSync(join(tmpdir(), "formation-packed-"));
  // pnpm, which is what publishes, and what writes each `workspace:*` as the
  // version being published. Through a shell, because on Windows `pnpm` is a
  // script and not a program, and is found by a shell alone.
  const packing = spawnSync(
    "pnpm",
    [
      ...wanted.flatMap(({ name }) => ["--filter", name]),
      "pack",
      "--pack-destination",
      `"${scratch}"`,
    ],
    {
      cwd: root,
      encoding: "utf8",
      shell: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: PATIENCE,
      killSignal: "SIGKILL",
    },
  );
  const said =
    `${packing.stdout ?? ""}${packing.stderr ?? ""}${packing.error === undefined ? "" : String(packing.error)}`.trim();
  const files = packing.status === 0 ? readdirSync(scratch) : [];
  // A package's file is named for it: `@formationjs/cli` at 0.1.0 is
  // `formation-cli-0.1.0.tgz`. The version is part of what is looked for, so
  // that `@formationjs/state` could not be answered with `state-kit`'s file.
  const named = wanted.map(({ name, version }) => ({
    name,
    version,
    file: files.find(
      (file) => file === `${name.replace("@", "").replace("/", "-")}-${version}.tgz`,
    ),
  }));
  const missing = named.filter((entry) => entry.file === undefined);
  const failed = (why) => {
    rmSync(scratch, { recursive: true, force: true });

    return { kind: "failed", why };
  };

  if (packing.status !== 0) return failed(`pnpm pack did not succeed.\n${said}`);

  if (missing.length > 0) {
    return failed(
      `pnpm pack left no file for: ${missing.map((entry) => entry.name).join(", ")}\n${said}`,
    );
  }

  const mark = markOf(
    named.map(({ file }) => ({ file, bytes: readFileSync(join(scratch, file)) })),
  );
  // The files a lock file holds the checksums of, if these are the same
  // packages: they stay, since the ones just packed are other bytes that say
  // the same, and a lock file would not know them.
  const fresh = !named.every(({ file }) => existsSync(join(target, mark, file)));

  if (fresh) {
    rmSync(target, { recursive: true, force: true });
    mkdirSync(join(target, mark), { recursive: true });
    named.forEach(({ file }) => cpSync(join(scratch, file), join(target, mark, file)));
  }

  rmSync(scratch, { recursive: true, force: true });

  return {
    kind: "packed",
    fresh,
    packages: named.map((entry) => ({ ...entry, file: `${mark}/${entry.file}` })),
  };
};

/**
 * A project's package.json, naming the packed files in `folder`.
 *
 * A line that asked for one of the packages names its file. npm refuses an
 * override that disagrees with what the project itself asks for, so the
 * override alone could not redirect it. And every package gets an override,
 * not only the ones the project names: a package is overridden wherever it
 * turns up, and one that is not is asked of the registry.
 *
 * Answers `{ kind: "pointed", manifest, were }`, where `were` is what each
 * line asked for before, unless this had written it, or
 * `{ kind: "refused", why }` where a line asks for a version the packed one
 * is not.
 */
export const pointedAt = (manifest, packages, folder = FOLDER) => {
  const specs = Object.fromEntries(
    packages.map((entry) => [entry.name, `file:./${folder}/${entry.file}`]),
  );
  const why = disagreement(manifest, packages);

  return why !== undefined
    ? { kind: "refused", why }
    : {
        kind: "pointed",
        were: asking(manifest, packages).filter(({ range }) => !ours(range, folder)),
        manifest: {
          ...manifest,
          ...Object.fromEntries(
            DEPENDENCY_LISTS.filter((list) => manifest[list] !== undefined).map((list) => [
              list,
              Object.fromEntries(
                Object.entries(manifest[list]).map(([name, range]) => [name, specs[name] ?? range]),
              ),
            ]),
          ),
          overrides: { ...manifest.overrides, ...specs },
        },
      };
};

/**
 * A project's Dockerfile, with the folder of packed files brought in before
 * each install. `installs` is how many there are: none means the Dockerfile
 * is not one this knows how to change, and its text is as it was.
 *
 * A build installs from what is in the stage, and the template's Dockerfile
 * copies the two manifests in and nothing else before it installs, so that
 * the slow layer is rebuilt only when a dependency changes. The line added
 * keeps that: the folder changes only when the packages are packed again.
 *
 * Read line by line, in whichever line ending the file has: a checkout on
 * Windows can have either. An install is a line that begins with the
 * template's, so one that is commented out is not counted and not given a
 * line. And a line is added only where the one before is not already it, so
 * a second run adds nothing, and nothing is ever taken out: a `COPY` somebody
 * put before an install of their own stays.
 *
 * @param {string} dockerfile its text
 * @param {string} [folder]
 */
export const bringingIn = (dockerfile, folder = FOLDER) => {
  const ending = dockerfile.includes("\r\n") ? "\r\n" : "\n";
  const copy = `COPY ${folder} ./${folder}`;
  const lines = dockerfile.split(ending);
  const installs = lines.filter((line) => line.startsWith(INSTALL_LINE));

  return {
    installs: installs.length,
    text: lines
      .flatMap((line, index) =>
        line.startsWith(INSTALL_LINE) && lines[index - 1] !== copy ? [copy, line] : [line],
      )
      .join(ending),
  };
};

// ---- Done to a project ---------------------------------------------------------------

/**
 * A project, given the packages: packed into it, named by its package.json,
 * and brought in by its Dockerfile.
 *
 * Answers `{ kind: "handed", packages, fresh, were, docker }`, where `fresh`
 * is whether the files are other than the ones already there, `docker` is
 * what became of the Dockerfile (`changed`, with how many installs it has;
 * `unknown`, left as it was because none of its lines is the template's
 * install; or `absent`), `{ kind: "nothing" }` for a project that installs
 * nothing from npm, or `{ kind: "failed", why }`, with the project as it was.
 */
export const handedOver = (project) => {
  const manifestFile = join(project, "package.json");
  const dockerFile = join(project, "Dockerfile");

  if (!existsSync(manifestFile)) return { kind: "nothing" };

  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  // Asked before anything is packed: it needs the versions and no files, and
  // a refusal after packing would leave a folder the project does not name.
  const why = disagreement(manifest, publishable());

  if (why !== undefined) return { kind: "failed", why: `${manifestFile} asks for ${why}.` };

  const packed = packedInto(join(project, FOLDER));

  if (packed.kind === "failed") return packed;

  const pointed = pointedAt(manifest, packed.packages);

  // Not reached, since the same was asked above. Said all the same, so that
  // the two cannot come apart without a word.
  if (pointed.kind === "refused") {
    return { kind: "failed", why: `${manifestFile} asks for ${pointed.why}.` };
  }

  const brought = existsSync(dockerFile) ? bringingIn(readFileSync(dockerFile, "utf8")) : undefined;
  const docker =
    brought === undefined
      ? { kind: "absent" }
      : brought.installs === 0
        ? { kind: "unknown" }
        : { kind: "changed", installs: brought.installs };

  writeFileSync(manifestFile, `${JSON.stringify(pointed.manifest, null, 2)}\n`);

  if (brought !== undefined && brought.installs > 0) writeFileSync(dockerFile, brought.text);

  return {
    kind: "handed",
    packages: packed.packages,
    fresh: packed.fresh,
    were: pointed.were,
    docker,
  };
};

/** What a copy to build an image from leaves behind: what a build makes for itself, and what it is never sent. */
const NOT_BUILT_FROM = ["node_modules", "dist", ".data", "deploy", ".git"];

/**
 * A copy of a project to build its image from, given the packages, with a
 * lock file of its own. The project itself is not touched: `pnpm prove:aws`
 * applies and deploys the project `formation create` wrote, and only what
 * its image is built from is a copy.
 *
 * `context` is emptied first. Answers as `handedOver` does.
 */
export const copyToBuildFrom = (project, context) => {
  const from = resolve(project);
  const to = resolve(context);

  // Asked before anything is copied: a Rust project's `target` is gigabytes,
  // and there is nothing to give it.
  if (!existsSync(join(from, "package.json"))) return { kind: "nothing" };

  const left = NOT_BUILT_FROM.map((name) => join(from, name));

  rmSync(to, { recursive: true, force: true });
  // Terraform's providers alone are hundreds of megabytes, under deploy/.
  cpSync(from, to, { recursive: true, filter: (source) => !left.includes(source) });

  const handed = handedOver(to);

  if (handed.kind !== "handed") return handed;

  // A lock file like the one a user commits, written for the copy's own
  // files: the project's, if it has one, holds no checksum of theirs. Nothing
  // is installed here. The build does that.
  rmSync(join(to, "package-lock.json"), { force: true });

  const locking = spawnSync("npm", ["install", "--package-lock-only", "--no-audit", "--no-fund"], {
    cwd: to,
    encoding: "utf8",
    shell: true,
    maxBuffer: 64 * 1024 * 1024,
    // With a stack up and billed while this waits.
    timeout: PATIENCE,
    killSignal: "SIGKILL",
  });

  return locking.status === 0
    ? handed
    : {
        kind: "failed",
        why: `npm install --package-lock-only did not succeed in ${to}.\n${locking.stdout ?? ""}${locking.stderr ?? ""}${locking.error === undefined ? "" : String(locking.error)}`.trim(),
      };
};

// ---- Run as a command ---------------------------------------------------------------

/** What a run says of the Dockerfile. One line for every kind, so a new kind cannot go unsaid. */
const OF_THE_DOCKERFILE = {
  changed: ({ installs }) =>
    `Dockerfile brings the folder in before ${installs === 1 ? "its install" : `each of its ${installs} installs`}.`,
  unknown: () =>
    `The Dockerfile was not changed: no line of it begins \`${INSTALL_LINE}\`. Before whatever installs, it needs: COPY ${FOLDER} ./${FOLDER}`,
  absent: () => "There is no Dockerfile to change.",
};

const main = (directory) => {
  const project = resolve(directory);

  if (!existsSync(join(project, "formation.config.json"))) {
    return {
      code: 2,
      said: [`${project} is not a formation project: it has no formation.config.json.`],
    };
  }

  const handed = handedOver(project);

  // Every kind, and no default: a new one has to be given something to say.
  switch (handed.kind) {
    case "nothing":
      return {
        code: 0,
        said: [`${project} has no package.json, so it installs nothing from npm. Nothing to do.`],
      };
    case "failed":
      return { code: 1, said: [handed.why, "Nothing in the project was changed."] };
    case "handed":
      return {
        code: 0,
        said: [
          `${handed.packages.length} packages packed into ${join(project, FOLDER, handed.packages[0].file.split("/")[0])}.`,
          `package.json names them${handed.were.length === 0 ? "" : ` (it asked for ${handed.were.map(({ name, range }) => `${name}@${range}`).join(", ")})`}.`,
          OF_THE_DOCKERFILE[handed.docker.kind](handed.docker),
          "",
          ...(handed.fresh
            ? [
                "Next, in the project: npm install, and commit vendor/formation with the lock file.",
                // Said every time the files change, because nothing on this
                // machine will: npm goes on installing the old ones out of
                // its cache, and `npm ci` passes.
                ...(existsSync(join(project, "package-lock.json"))
                  ? [
                      "Until then package-lock.json names files that are gone. npm ci still passes on this machine, out of npm's cache, and fails on any other.",
                    ]
                  : []),
              ]
            : ["They are the files that were already there: nothing here has changed since."]),
        ],
      };
  }
};

// Only where this file is what was run: `scripts/prove-aws.mjs` imports it.
// Both sides as the paths really are. Node names a module by where its file
// is and not by the link it was reached through, so the path as it was typed
// would never match from a checkout behind a link, and the command would say
// nothing, change nothing and exit 0.
if (
  process.argv[1] !== undefined &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  const [directory] = process.argv.slice(2);
  const ran =
    directory === undefined || directory.startsWith("-")
      ? { code: 2, said: ["usage: node scripts/local-packages.mjs <project>"] }
      : main(directory);

  console.log(ran.said.join("\n"));
  process.exit(ran.code);
}
