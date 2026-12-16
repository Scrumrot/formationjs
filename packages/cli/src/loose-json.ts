import { withoutByteOrderMark } from "@formationjs/core";

const strictly = (content: string): unknown => {
  try {
    return JSON.parse(content) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * A JSON document with what a tsconfig is allowed and JSON is not taken out:
 * comments, and a comma before a closing bracket. Each pattern matches a
 * whole string first and puts it back, so that `"@/*"`, which is what an
 * alias looks like, is not read as a comment's beginning.
 */
const relaxed = (content: string): string =>
  content
    .replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[^]*?\*\//g, (match) =>
      match.startsWith('"') ? match : "",
    )
    .replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (match) => (match === "," ? "" : match));

/**
 * A manifest's document, or undefined where it cannot be read.
 *
 * Read as JSON, and failing that as a tsconfig may be written: the one Vite
 * writes opens with a comment. Read strictly alone, that file had no aliases,
 * and a generated page that imported through one was reported as importing a
 * package nobody listed, as an error, in a project that builds. The mark some
 * editors begin a file with is not part of the document either.
 */
export const looseJson = (content: string): unknown => {
  const text = withoutByteOrderMark(content);

  return strictly(text) ?? strictly(relaxed(text));
};
