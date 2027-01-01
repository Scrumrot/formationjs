// Whether the images a created project is built on are still the images
// their tags name.
//
// A template's Dockerfile names each image it starts from by a tag and by a
// digest (`node:26-slim@sha256:...`). The digest is what is built on, so a
// project is built on the image that was looked at and not on whatever the
// tag has been pointed at since. That is the point of it, and it has a cost:
// the image that mends something arrives under the same tag, and a digest
// nobody moves goes on naming the one from before. Tests cannot see that.
// They pass on an old image as they did the day it was new.
//
// So every image the templates name is read here, and three things fail:
//
//   stale      a digest that is no longer the one its tag names. The digest
//              to put is said, and the tag and the digest are one thing to
//              change: Docker goes by the digest and never checks the tag
//              beside it
//   by tag     an image named by a tag and no digest, unless it is in BY_TAG
//              below with why. A second image that floats would otherwise
//              arrive in a template with nothing to say so
//   unread     a name this cannot read, or cannot ask a registry about: one
//              nobody is checking
//
// The digest asked for is the tag's own: for an image built for several
// platforms that is the digest of the list of them, which is what a build
// for `linux/amd64` and a build on a laptop both resolve their own from.
//
// Only the names and tags of public images are sent, to the registry each is
// from, as a `HEAD` that fetches no image. Nothing of this repository is.
//
//   pnpm check:images
//
// It needs the network and no build, and nothing is installed for it. A new
// image upstream fails it with no change here, which is the point, and is
// why CI asks once a week and not of every pull request: a tag moves every
// few days, and a pull request that changed something else would be held up
// by it.
//
// What it finds is mended in the templates, in every place it names, and the
// examples are then made again (`pnpm golden:app`, `pnpm golden:app:rust`, `pnpm golden:app:java`):
// they hold copies of the same lines.
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/**
 * Images the templates name by a tag alone, on purpose, each with the
 * reason. An entry is a decision somebody made and a later reader has to be
 * able to check. One that goes means its lines get digests.
 *
 * Typed as any tags at all, and not as the one it holds today: it is what
 * `questionsOf` and `faultsOf` take where they are told nothing, and their
 * test hands them other tags and none.
 *
 * @type {Readonly<Record<string, string>>}
 */
export const BY_TAG = {
  "postgres:18":
    "The database for a developer's machine and for CI, and no part of what is deployed. It is in a compose file, in the overlay for a cluster on that machine and in a workflow's service, which have to stay one Postgres, and a cluster on that machine is given it by its tag: pulled by digest, Docker keeps no `postgres:18` to hand over, and the clean-room journeys hand over exactly that.",
};

// ---- An image's name ----------------------------------------------------------------

const DOCKER_HUB = "registry-1.docker.io";
const HUB_NAMES = ["docker.io", "index.docker.io", DOCKER_HUB];

const NAME = /^[a-z0-9]+(?:[._-]+[a-z0-9]+)*(?::\d+)?(?:\/[a-z0-9]+(?:[._-]+[a-z0-9]+)*)*$/;
const TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;

/**
 * Where a name is asked about: the registry's host and the repository there.
 * A first part with a dot or a port in it is a host, as Docker reads it, and
 * anything else is Docker Hub's, where a name of one part is under `library`.
 */
const placeOf = (name) => {
  const [first, ...rest] = name.split("/");
  const hosted = rest.length > 0 && (/[.:]/.test(first) || first === "localhost");
  const path = hosted ? rest.join("/") : name;

  return !hosted || HUB_NAMES.includes(first)
    ? { registry: DOCKER_HUB, repository: path.includes("/") ? path : `library/${path}` }
    : { registry: first, repository: path };
};

/**
 * An image's name, taken apart: `name[:tag][@digest]`.
 *
 *   pinned     a tag and a digest: what a template's Dockerfile is to say
 *   floating   a tag alone
 *   untagged   a digest alone (or nothing, which is `latest` unsaid):
 *              nothing says what it should be moved to
 *   unread     not a name at all, or one with something still to be filled
 *              in
 *
 * The tag is what follows the last colon after the last slash, since a
 * registry's port has a colon too.
 *
 * The types below are for the tests, which are typechecked
 * (`pnpm typecheck:tests`): this file is not, so they are held to what the
 * code does by whoever changes either.
 *
 * @typedef {Readonly<{
 *   kind: "unread" | "untagged" | "floating" | "pinned",
 *   text: string,
 *   name?: string,
 *   tag?: string,
 *   digest?: string,
 *   registry?: string,
 *   repository?: string,
 * }>} Reference
 * @typedef {Reference & Readonly<{ where: string }>} Image an image, with the file that names it
 *
 * @param {string} text
 * @returns {Reference}
 */
export const referenceOf = (text) => {
  const [named, digest, ...more] = text.split("@");
  const colon = named.indexOf(":", named.lastIndexOf("/") + 1);
  const name = colon === -1 ? named : named.slice(0, colon);
  const tag = colon === -1 ? undefined : named.slice(colon + 1);
  const read =
    more.length === 0 &&
    NAME.test(name) &&
    (tag === undefined || TAG.test(tag)) &&
    (digest === undefined || DIGEST.test(digest));

  if (!read) return { kind: "unread", text };
  if (tag === undefined) return { kind: "untagged", text, name };

  return digest === undefined
    ? { kind: "floating", text, name, tag, ...placeOf(name) }
    : { kind: "pinned", text, name, tag, digest, ...placeOf(name) };
};

// ---- Where the templates name images ------------------------------------------------

const unique = (list) => list.filter((entry, index) => list.indexOf(entry) === index);

/**
 * A Dockerfile's line with its build arguments written out, from their
 * defaults: `${NAME}`, `$NAME` and `${NAME:-otherwise}`. One with no default
 * is left as it is, and is then no name `referenceOf` can read, which is the
 * right answer: what it is built on is said somewhere this cannot see.
 */
const written = (text, defaults) =>
  text.replace(
    /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}|\$([A-Za-z_][A-Za-z0-9_]*)/g,
    (whole, braced, otherwise, bare) => defaults[braced ?? bare] ?? otherwise ?? whole,
  );

/**
 * Every image a Dockerfile fetches, as the build resolves it when nothing is
 * said on the command line: what each `FROM` starts from and what each
 * `--from=` copies out of, less the stages of the file's own and `scratch`,
 * which is no image.
 *
 * The arguments a `FROM` may use are the ones declared before the first
 * `FROM`, and those are the ones read: one declared inside a stage is that
 * stage's. A default is itself written out, so `node:${NODE_VERSION}-slim`
 * is read as the image it comes to.
 */
export const imagesInDockerfile = (dockerfile) => {
  const lines = dockerfile.split(/\r?\n/);
  const first = lines.findIndex((line) => /^FROM\s/i.test(line));
  const defaults = lines
    .slice(0, first === -1 ? 0 : first)
    .map((line) => /^ARG\s+([A-Za-z_][A-Za-z0-9_]*)=(\S+)\s*$/i.exec(line))
    .filter((match) => match !== null)
    .reduce((soFar, [, name, value]) => ({ ...soFar, [name]: written(value, soFar) }), {});
  const froms = lines
    .map((line) => /^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?\s*$/i.exec(line))
    .filter((match) => match !== null);
  const stages = froms.flatMap(([, , stage]) => (stage === undefined ? [] : [stage]));
  const copied = lines.flatMap((line) =>
    /^(?:COPY|RUN)\s/i.test(line)
      ? [...line.matchAll(/--from=(\S+)/g)].map(([, from]) => from)
      : [],
  );

  return unique(
    [...froms.map(([, image]) => image), ...copied]
      // A stage is named by what it was called or by its number.
      .filter((image) => image !== "scratch" && !stages.includes(image) && !/^\d+$/.test(image))
      .map((image) => written(image, defaults)),
  );
};

/**
 * Every image a YAML file names with an `image:` key, which is how a compose
 * file, a Kubernetes manifest and a workflow's service or container all say
 * it. Read by line and not with a YAML parser: the files are templates, and
 * not all of them are YAML until they are filled in.
 *
 * A name with `{{` in it is left out: it is the project's own image, which
 * its own Dockerfile builds. A compose file's `${NAME:-otherwise}` is read
 * as what it is when nothing is set, and one with nothing to fall back on is
 * kept as written, to be reported as a name nobody can check.
 */
export const imagesInYaml = (yaml) =>
  unique(
    yaml
      .split(/\r?\n/)
      .map((line) => /^\s*(?:-\s+)?image:\s*(\S.*?)\s*$/.exec(line)?.[1])
      .filter((value) => value !== undefined && !value.startsWith("#"))
      .map((value) => value.replace(/\s+#.*$/, "").replace(/^(["'])(.*)\1$/, "$2"))
      .filter((value) => !value.includes("{{"))
      .map((value) => written(value, {})),
  );

/** What kind of file names images, by its name: a Dockerfile, or YAML. */
const readerOf = (file) =>
  /(^|[./])Dockerfile$|^Dockerfile\./.test(file)
    ? imagesInDockerfile
    : /\.ya?ml$/.test(file)
      ? imagesInYaml
      : undefined;

const walk = (directory) =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? entry.name === "node_modules" || entry.name === "target"
        ? []
        : walk(join(directory, entry.name))
      : [join(directory, entry.name)],
  );

/**
 * Every image named under the folders given, each with the file it is in:
 * `{ where, ...referenceOf(image) }`. The files are a created project's, so
 * this is what a created project fetches.
 */
export const imagesUnder = (folders, base = root) =>
  folders
    .flatMap(walk)
    .flatMap((path) => {
      const read = readerOf(path.split(/[\\/]/).at(-1));

      return read === undefined
        ? []
        : read(readFileSync(path, "utf8")).map((image) => ({
            where: relative(base, path).replaceAll("\\", "/"),
            ...referenceOf(image),
          }));
    })
    .toSorted((one, other) =>
      `${one.where} ${one.text}`.localeCompare(`${other.where} ${other.text}`),
    );

// ---- What is asked, and what is wrong -----------------------------------------------

const tagged = (image) => `${image.name}:${image.tag}`;
const allowed = (image, byTag) => image.kind === "floating" && tagged(image) in byTag;

/**
 * One question for each tag of each repository, however many places name
 * it. An image named by tag alone is asked about too, unless it is one that
 * is meant to be: what is wrong with it is then said with the digest to put.
 *
 * @param {readonly Image[]} images
 * @param {Readonly<Record<string, string>>} [byTag]
 */
export const questionsOf = (images, byTag = BY_TAG) =>
  images
    .filter(
      (image) => image.kind === "pinned" || (image.kind === "floating" && !allowed(image, byTag)),
    )
    .map(({ name, tag, registry, repository }) => ({ name, tag, registry, repository }))
    .filter(
      (question, index, all) =>
        all.findIndex((other) => tagged(other) === tagged(question)) === index,
    );

/**
 * What is wrong with what the templates name, as lines: none is the answer
 * wanted. `answers` is what a registry said of each question, by `name:tag`:
 * `{ kind: "current", digest }`, or `{ kind: "unanswered", why }`. Not being
 * able to ask is not the same answer as the tag not having moved, and is a
 * fault of its own.
 */
export const faultsOf = (images, answers, byTag = BY_TAG) =>
  images.flatMap((image) => {
    switch (image.kind) {
      case "unread":
        return [`  ${image.where}: "${image.text}" is not an image's name that this can read`];
      case "untagged":
        return [
          `  ${image.where}: ${image.text} has no tag, so nothing says which image it is meant to be or what to move it to`,
        ];
      case "floating":
      case "pinned": {
        if (allowed(image, byTag)) return [];

        const answer = answers[tagged(image)] ?? { kind: "unanswered", why: "it was not asked" };

        switch (answer.kind) {
          case "unanswered":
            return [
              `  ${image.where}: ${tagged(image)}: its registry did not say what the tag names (${answer.why})`,
            ];
          case "current":
            return image.kind === "floating"
              ? [
                  `  ${image.where}: ${image.text} is named by its tag alone. Put ${tagged(image)}@${answer.digest}`,
                ]
              : image.digest === answer.digest
                ? []
                : [
                    `  ${image.where}: ${tagged(image)} is pinned to ${image.digest}, and the tag now names another image. Put ${tagged(image)}@${answer.digest}`,
                  ];
        }
      }
    }
  });

// ---- Asking a registry --------------------------------------------------------------

// Every kind of answer a tag can have, the lists of platforms first. Asked
// for a single image only, a registry answers for one platform, with a
// digest that is not the tag's.
const ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
  "application/vnd.docker.distribution.manifest.v2+json",
].join(", ");

/**
 * What a registry says to ask first, from the `WWW-Authenticate` of its
 * `401`: where a token is had, and what it is for. A registry answers a
 * question nobody has signed in for with a token anybody may have, and that
 * header is the only place it says where.
 */
export const challengeOf = (header) => {
  const bearer = /^Bearer\s+(.*)$/i.exec(header ?? "")?.[1];
  const said = Object.fromEntries(
    [...(bearer ?? "").matchAll(/([a-z_]+)="([^"]*)"/gi)].map(([, key, value]) => [key, value]),
  );

  return said.realm === undefined
    ? undefined
    : { realm: said.realm, service: said.service, scope: said.scope };
};

/**
 * The address a challenge says to ask for a token at, for reading and nothing more.
 *
 * @param {Readonly<{ realm: string, service?: string | undefined, scope?: string | undefined }>} challenge
 */
export const tokenAddress = ({ realm, service, scope }) => {
  const asked = [
    ["service", service],
    ["scope", scope],
  ]
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");

  return asked === "" ? realm : `${realm}${realm.includes("?") ? "&" : "?"}${asked}`;
};

const head = (address, token) =>
  fetch(address, {
    method: "HEAD",
    headers: {
      accept: ACCEPT,
      ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
    },
  });

/**
 * What a registry's answer about a tag comes to. The digest is in a header,
 * so nothing of the image, not even its list of platforms, is fetched.
 */
export const answerOf = (status, digest) =>
  status < 200 || status > 299
    ? { kind: "unanswered", why: `it answered ${status}` }
    : digest === null || !DIGEST.test(digest)
      ? { kind: "unanswered", why: "it answered with no digest" }
      : { kind: "current", digest };

/** The digest a tag names today, as its registry says it, or why that could not be asked. */
const currentOf = async ({ registry, repository, tag }) => {
  const address = `https://${registry}/v2/${repository}/manifests/${tag}`;
  const first = await head(address);

  // Answered at once by a registry that asks nobody who they are.
  if (first.status !== 401)
    return answerOf(first.status, first.headers.get("docker-content-digest"));

  const challenge = challengeOf(first.headers.get("www-authenticate"));

  // A token is asked for where the registry says, and so only over TLS: the
  // address is the registry's to choose, and what comes back is believed.
  if (challenge === undefined || !challenge.realm.startsWith("https://"))
    return { kind: "unanswered", why: "it answered 401 and named nowhere to ask for a token" };

  const granted = await fetch(tokenAddress(challenge));

  if (!granted.ok)
    return {
      kind: "unanswered",
      why: `${challenge.realm} answered ${granted.status} when asked for a token`,
    };

  // The one field under two names: registries write either, and Docker
  // Hub both.
  const { token, access_token: other } = await granted.json();
  const second = await head(address, token ?? other);

  return answerOf(second.status, second.headers.get("docker-content-digest"));
};

// ---- The command --------------------------------------------------------------------

const main = async () => {
  const images = imagesUnder(
    ["templates", "parts"].map((folder) => join(root, "packages", "project", folder)),
  );
  const questions = questionsOf(images);
  const answers = Object.fromEntries(
    await Promise.all(
      questions.map(async (question) => [
        tagged(question),
        // A registry that cannot be reached is an answer to report, for
        // every image asked about, and not the end of the run at the first.
        await currentOf(question).catch((error) => ({
          kind: "unanswered",
          why: error instanceof Error ? error.message : String(error),
        })),
      ]),
    ),
  );
  const faults = faultsOf(images, answers);
  const left = unique(images.filter((image) => allowed(image, BY_TAG)).map(tagged));

  console.log(
    `Asked about ${questions.length} images, named in ${images.filter((image) => image.kind === "pinned").length} places in the templates.`,
  );

  if (left.length > 0) {
    console.log(`Named by tag alone, on purpose (BY_TAG says why): ${left.join(", ")}.`);
  }

  if (faults.length > 0) {
    console.error(`\nImages that are not what their tags name today:\n\n${faults.join("\n")}\n`);
    console.error(
      "Put each digest where it is named, with its tag, then make the examples again (pnpm golden:app, pnpm golden:app:rust, pnpm golden:app:java) and commit both. An image that is meant to be named by tag alone goes in BY_TAG in scripts/check-base-images.mjs, with why.",
    );

    return 1;
  }

  console.log("Each is pinned to the image its tag names today.");

  return 0;
};

// Only where this file is what was run: its test imports it. Both sides as
// the paths really are, since Node names a module by where its file is and
// not by the link it was reached through.
if (
  process.argv[1] !== undefined &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
) {
  process.exit(await main());
}
