import { createHash } from "node:crypto";

/**
 * The one file of a template that is not text: the Gradle Wrapper's jar.
 *
 * A Gradle project carries the wrapper so that a machine with a JDK and no
 * Gradle can build it, and the wrapper is a script and a small jar. A layer
 * is otherwise text (`readLayer`), because a file that is not cannot be read
 * by whoever is asked to trust a template, so a jar is let through by its
 * hash and by nothing else: the bytes Gradle published, at the one path
 * Gradle has them. It runs on the machine of whoever builds the project.
 *
 * Everything that handles a project's files (the fingerprints, the plan, an
 * upgrade) handles them as strings. So the jar's `content` is its bytes in
 * base64, and only what reads or writes a disk has to know: it asks
 * `encodingOf` how the file at a path is read.
 */
export const WRAPPER_JAR = "gradle/wrapper/gradle-wrapper.jar";

/** The wrapper jar of Gradle 9.9.4, which `gradle wrapper` writes and `examples/golden-java` holds. */
const PUBLISHED: readonly string[] = [
  "621008afc4f5d59357fcf06ffa644dd5aade5e091bdc363742710445f73cdaf8",
];

/** What tells the wrapper which Gradle to download, and the hash to hold it to. */
export const WRAPPER_PROPERTIES = "gradle/wrapper/gradle-wrapper.properties";

/** Gradle's own releases, over HTTPS, as a properties file writes the colon. */
const FROM_GRADLE =
  /^https\\:\/\/services\.gradle\.org\/distributions\/gradle-[0-9][0-9A-Za-z.-]*-(?:bin|all)\.zip$/;

const SHA_256 = /^[0-9a-f]{64}$/;

/**
 * Why a layer's wrapper settings cannot be written into a project, or undefined
 * where they can.
 *
 * The jar is held to its hash, and what the jar does is download the Gradle this
 * file names and run it. So the file is held as well: one address, at Gradle's own
 * host, and one hash for what comes from it.
 *
 * A properties file has more than one way to write a line (a space or a colon
 * for the equals sign, a letter as its code, a line carried on with a
 * backslash), and the last line for a key wins. Each of those is a way to
 * say a second address that a check of the first would not see, so a line here is
 * a comment or a plain `key=value`, and nothing else is read as one.
 */
export const wrapperProblem = (text: string): string | undefined => {
  const lines = text.split(/\r?\n/).filter((line) => line !== "" && !line.startsWith("#"));
  const odd = lines.find(
    (line) => !/^[A-Za-z][A-Za-z0-9]*=[^\s\\]*$/.test(line) && !line.startsWith("distributionUrl="),
  );
  const said = (key: string): readonly string[] =>
    lines.filter((line) => line.startsWith(`${key}=`)).map((line) => line.slice(key.length + 1));
  const [from, ...otherAddresses] = said("distributionUrl");
  const [hash, ...otherHashes] = said("distributionSha256Sum");

  return odd !== undefined
    ? `has a line that is not a plain key=value: ${JSON.stringify(odd.slice(0, 60))}`
    : from === undefined || otherAddresses.length > 0 || !FROM_GRADLE.test(from)
      ? "has to name one distributionUrl, and that at https://services.gradle.org/distributions/"
      : hash === undefined || otherHashes.length > 0 || !SHA_256.test(hash)
        ? "has to hold one distributionSha256Sum, the SHA-256 of the Gradle it names"
        : undefined;
};

export type Encoding = "utf8" | "base64";

/** How the content of the file at a path is kept as a string. The path may be any spelling of one. */
export const encodingOf = (path: string): Encoding =>
  `/${path.replace(/\\/g, "/")}`.endsWith(`/${WRAPPER_JAR}`) ? "base64" : "utf8";

/** Whether these bytes are a wrapper jar Gradle published and we know. */
export const isWrapperJar = (bytes: Uint8Array): boolean =>
  PUBLISHED.includes(createHash("sha256").update(bytes).digest("hex"));
