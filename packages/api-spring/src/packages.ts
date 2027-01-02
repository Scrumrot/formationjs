import type { Diagnostic } from "@formationjs/core";

import { isKeyword } from "./java.js";

/**
 * The package a project's classes are under, as text somebody typed.
 *
 * It is written into Java source, into a regular expression and into the
 * paths of every file, so what may be in one is said here and asked before
 * any of the three: small letters, digits and underscores. No dot can lead
 * out of the folder, nothing can end a string or a line, and there is nothing
 * to escape.
 */

const SOURCES = "src/main/java";
const TESTS = "src/test/java";

/**
 * A name Windows keeps for a device. A package's part is a folder, and one of
 * these is a folder Windows cannot open, so a project with it cannot be checked
 * out there. The small letters only: a part has no others.
 */
const DEVICE = /^(?:con|prn|aux|nul|(?:com|lpt)[0-9])$/;

/**
 * Whether text is a package's name: words with dots between, none of them one
 * Java keeps, and none a name Windows keeps for a device.
 */
export const isPackage = (name: string): boolean =>
  name
    .split(".")
    .every((part) => /^[a-z][a-z0-9_]*$/.test(part) && !isKeyword(part) && !DEVICE.test(part));

/** Whose packages are not a project's to put classes in: the JDK's, and what the service is built on. */
const TAKEN: readonly string[] = [
  "com.sun",
  "graphql",
  "jakarta",
  "java",
  "javax",
  "jdk",
  "liquibase",
  "org.dataloader",
  "org.reactivestreams",
  "org.springframework",
  "sun",
];

/**
 * Which of those are a library's. The one that answers GraphQL keeps its
 * classes under `graphql`, with no name of an organisation before it, and a
 * project of that name would have Spring look through all of them for its own.
 */
const LIBRARIES: ReadonlySet<string> = new Set([
  "graphql",
  "liquibase",
  "org.dataloader",
  "org.reactivestreams",
  "org.springframework",
]);

/** Longer than any path a disk takes with a class at the end of it. */
const LONGEST = 100;

/** Why a project's classes cannot be under a package of this name, or undefined where they can. */
export const packageProblem = (name: string): string | undefined => {
  const shown = JSON.stringify(name.length > LONGEST ? `${name.slice(0, LONGEST)}...` : name);

  if (!isPackage(name)) {
    return `${shown} cannot be a Java package: it is small letters, digits and underscores, in parts with a dot between, none of them a word Java keeps or a name Windows keeps for a device (aux, con, nul, com1).`;
  }
  if (name.length > LONGEST) {
    return `${shown} is too long for a Java package: ${LONGEST} characters at most, since every class's path has it.`;
  }

  // One word of theirs is as taken as the whole of it: Spring would look
  // through every class of its own for the project's.
  const taken = TAKEN.find(
    (other) => `${name}.`.startsWith(`${other}.`) || `${other}.`.startsWith(`${name}.`),
  );

  return taken === undefined
    ? undefined
    : `${shown} cannot be the project's Java package: "${taken}" is where the classes of ${LIBRARIES.has(taken) ? "a library" : "Java itself"} are. Use one of your own, such as com.example.shop.`;
};

/** Where the classes of a package are, from the project's root. */
export const folderOf = (basePackage: string): string =>
  `${SOURCES}/${basePackage.replaceAll(".", "/")}`;

/** Where its tests are. */
export const testFolderOf = (basePackage: string): string =>
  `${TESTS}/${basePackage.replaceAll(".", "/")}`;

export type PackageRead =
  Readonly<{ kind: "read"; basePackage: string }> | Readonly<{ kind: "refused"; problem: string }>;

/**
 * The package a folder of sources is: `src/main/java/com/example/shop` is
 * `com.example.shop`. Gradle finds a class nowhere but under `src/main/java`.
 */
export const packageIn = (folder: string): PackageRead => {
  const trimmed = folder.replace(/^\.\//, "").replace(/\/+$/, "");

  if (!trimmed.startsWith(`${SOURCES}/`)) {
    return {
      kind: "refused",
      problem: `It has to be a folder under ${SOURCES}, which is where Gradle looks for classes: ${SOURCES}/com/example/shop for the package com.example.shop.`,
    };
  }

  const basePackage = trimmed.slice(SOURCES.length + 1).replaceAll("/", ".");
  const problem = trimmed.includes(".")
    ? `${JSON.stringify(folder)} has a dot in it. A package's parts are folders: ${SOURCES}/com/example/shop is com.example.shop.`
    : packageProblem(basePackage);

  return problem === undefined ? { kind: "read", basePackage } : { kind: "refused", problem };
};

export const packageRefusal = (name: string): readonly Diagnostic[] => {
  const problem = packageProblem(name);

  return problem === undefined
    ? []
    : [{ severity: "error", code: "emit/capability-unsupported", message: problem }];
};
