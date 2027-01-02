/**
 * Reading and adding to a Gradle build, as far as what a generated class uses
 * asks for it: `build.gradle`, and the `gradle.lockfile` beside it.
 *
 * By line, and with nothing that reads Groovy: what is asked is whether one
 * library is among the dependencies, and what is written is a few lines of two
 * files this package's own template holds. A build laid out in a way this does
 * not read (a version catalogue, a list of strings) lists nothing as far as
 * this goes, and its owner is told of a library that is there.
 */
import {
  GRAPHQL_DEPENDENCIES,
  GRAPHQL_LIBRARY,
  GRAPHQL_LOCKED,
  SPRING_BOOT_VERSION,
} from "@formationjs/api-spring";

/**
 * The library that answers GraphQL in a service in Java, with the version a
 * project created today is locked to. A build asks for it by name alone, and
 * Spring Boot's list says which version that is.
 */
export const GRAPH_LIBRARY = {
  name: GRAPHQL_LIBRARY,
  range: GRAPHQL_LOCKED[0]?.slice(GRAPHQL_LIBRARY.length + 1).split("=")[0] ?? "",
} as const;

/** What a Java project is built by, at its root. */
export const BUILD_SCRIPT = "build.gradle";

/** The versions Gradle holds that build to, beside it. */
export const GRADLE_LOCK = "gradle.lockfile";

/** What writes the lock files again, once what is asked for has changed. */
export const WRITE_LOCKS = "./gradlew dependencies --write-locks";

/**
 * A build script with its comments taken out, of both kinds and in the order
 * they are met, since each may hold the other's mark. A mark is one only at a
 * line's start or after a space. A pattern of file names holds the first of a
 * block's two characters in its middle and an address holds two slashes, and
 * read as comments they would hide every line down to the next such pattern.
 */
const withoutComments = (script: string): string =>
  script.replace(/(^|[ \t])\/\/[^\n]*|(^|\s)\/\*[\s\S]*?\*\//gm, "$1$2");

/**
 * Where the block that is open at `from` closes: at its own brace, with every
 * block inside it passed over, or at the end where it has none.
 */
const closes = (text: string, from: number): number => {
  const { at } = text
    .slice(from)
    .split("")
    .reduce<Readonly<{ depth: number; at: number }>>(
      (state, character, index) =>
        state.at !== -1 || (character !== "{" && character !== "}")
          ? state
          : character === "{"
            ? { depth: state.depth + 1, at: -1 }
            : state.depth === 0
              ? { depth: 0, at: index }
              : { depth: state.depth - 1, at: -1 },
      { depth: 0, at: -1 },
    );

  return at === -1 ? text.length : from + at;
};

/** Text with every block that opens in that way taken out, however deep it goes. */
const withoutBlocks = (text: string, opens: RegExp): string => {
  const found = opens.exec(text);

  return found === null
    ? text
    : `${text.slice(0, found.index)}${withoutBlocks(
        text.slice(closes(text, found.index + found[0].length) + 1),
        opens,
      )}`;
};

/**
 * What a build script says it is built with: no comment, and nothing under
 * `constraints`, which says which version and asks for nothing.
 */
const dependenciesOf = (script: string): string =>
  withoutBlocks(withoutComments(script), /\bconstraints\s*\{/);

/**
 * A library asked for by the service itself: `implementation`, or `api`. Not
 * `testImplementation`, which the service is not built with. `ends` is what
 * may follow its name: a quote alone for one asked for with no version.
 *
 * Spaces and tabs before it and not `\s`, which with a line's start is tried
 * from every line of a run of empty ones: forty thousand took two seconds.
 */
const asks = (library: string, ends: string): RegExp =>
  new RegExp(
    String.raw`^[ \t]*(?:implementation|api)\b[\s(]*["']${library.replace(/[.\-]/g, String.raw`\$&`)}(?=[${ends}])`,
    "m",
  );

/** Whether a build asks for the library that answers GraphQL. */
export const listsGraphLibrary = (script: string): boolean =>
  asks(GRAPHQL_LIBRARY, `:@"'`).test(dependenciesOf(script));

/**
 * Whether it asks with no version of its own, so that Spring Boot's list says
 * which. That is the version the lock lines here are of: beside a build that
 * names another they would lock what it did not ask for.
 */
export const leavesGraphVersionToTheList = (script: string): boolean =>
  asks(GRAPHQL_LIBRARY, `"'`).test(dependenciesOf(script));

/** What ends a file's lines: what a checkout on Windows may have made of a template's. */
const endOf = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");

/**
 * What the library goes below in the build a project is created with: what
 * checks a bearer token, where there is that, and Spring's own starter where
 * there is not. So it stands where `emitSpringBuild` has it.
 */
const ABOVE = [
  "org.springframework.security:spring-security-oauth2-jose",
  "org.springframework.boot:spring-boot-starter-webmvc",
];

/**
 * A build that asks for the library. Nothing for one that names neither line it
 * could go below, or not in the way the template has them: with no version,
 * which is what says that Spring Boot's list decides, and so that the library
 * has a version too.
 */
export const withGraphLibrary = (script: string): string | undefined => {
  if (listsGraphLibrary(script)) return script;

  const lines = script.split(/\r?\n/);
  const at = ABOVE.map((library) =>
    lines.findIndex((line) => line.trim() === `implementation '${library}'`),
  ).find((found) => found !== -1);

  // The lines begin and end with a line's end, which stand for the empty line
  // above them and for the end of their last.
  return at === undefined
    ? undefined
    : [
        ...lines.slice(0, at + 1),
        ...GRAPHQL_DEPENDENCIES.slice(0, -1).split("\n"),
        ...lines.slice(at + 1),
      ].join(endOf(script));
};

/** A locked library's name, with no version: what a lock file has one line for. */
const nameOf = (line: string): string => line.split(":").slice(0, 2).join(":");

/** Whether a lock file holds the library that answers GraphQL. */
export const locksGraphLibrary = (lock: string): boolean =>
  lock.split(/\r?\n/).some((line) => nameOf(line) === GRAPHQL_LIBRARY);

/**
 * A lock file with the library and what it brings, each at its place in
 * Gradle's order, so that it is the file Gradle would have written.
 *
 * Nothing for a lock file this cannot know that of: one of another Spring Boot,
 * whose list may have other versions; one whose service is built with other
 * configurations; and one that already holds a library of the three, for a
 * reason of its own. What is wrong in a lock file fails a build, or is obeyed
 * by it, so nothing is guessed into one.
 */
export const lockWithGraphLibrary = (lock: string): string | undefined => {
  if (locksGraphLibrary(lock)) return lock;

  const lines = lock.split(/\r?\n/);
  const configurations = GRAPHQL_LOCKED[0]?.split("=")[1];
  const ours = new Set(GRAPHQL_LOCKED.map(nameOf));
  const known =
    lines.includes(
      `org.springframework.boot:spring-boot:${SPRING_BOOT_VERSION}=${configurations}`,
    ) && !lines.some((line) => ours.has(nameOf(line)));
  // The lines of libraries are in order, below what the file says of itself
  // and above the one that names the configurations with nothing in them.
  const first = lines.findIndex((line) => /^[^#\s][^:]*:/.test(line));
  const last = lines.findIndex((line) => line.startsWith("empty="));

  return !known || first === -1 || last < first
    ? undefined
    : [
        ...lines.slice(0, first),
        ...[...lines.slice(first, last), ...GRAPHQL_LOCKED].sort((left, right) =>
          left < right ? -1 : 1,
        ),
        ...lines.slice(last),
      ].join(endOf(lock));
};
