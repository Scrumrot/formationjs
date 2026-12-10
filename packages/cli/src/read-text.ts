import { readFile } from "node:fs/promises";
import type { FileText } from "@formationjs/core";
import { fileText } from "@formationjs/core";

/**
 * A file somebody wrote, read as the text it is or refused for what it is
 * not.
 *
 * Every file this program is handed to read (a schema as JSON or YAML, a Zod
 * module, a project's config) comes through here, and so each gets the one
 * answer core gives (`fileText`): UTF-8, strictly; UTF-16 named for what it
 * is, since that is what Windows PowerShell 5.1 writes for `>`; one
 * byte-order mark taken and a second refused. Read with Node's own `"utf8"`
 * they got four answers. Bytes that were not UTF-8 became U+FFFD without a
 * word, a UTF-16 file was "not valid JSON" at character 1, and a second mark
 * was a syntax error to one parser, part of a key to another and nothing at
 * all to the TypeScript compiler.
 */
export type TextRead = FileText | Readonly<{ kind: "missing" }>;

export const readText = (path: string): Promise<TextRead> =>
  readFile(path).then(
    (bytes): TextRead => fileText(bytes),
    (): TextRead => ({ kind: "missing" }),
  );

/**
 * Why a file is not text to read, as the sentence a diagnostic says, or
 * `undefined` for one that is. `what` is the file in words: "The schema
 * file".
 */
export const notText = (read: TextRead, what: string): string | undefined => {
  // No `default` arm: a new way for a file not to be text has to be put into words.
  switch (read.kind) {
    case "missing":
      return `${what} could not be read.`;
    case "unreadable":
      return `${what} cannot be read: ${read.why}`;
    case "text":
      return undefined;
  }
};
