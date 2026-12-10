import { visibly } from "@formationjs/core";

/**
 * What this program says to a person, and the one way it says it.
 *
 * A terminal does not show text, it obeys it. An escape (U+001B) followed by
 * a few characters clears the screen, renames the window or hides what comes
 * next, a right-to-left override turns a line around, and a zero-width space
 * is nothing at all. And much of what is printed here is somebody else's
 * text: the path of a schema file, which on Linux may hold any byte but a
 * slash and a null; a name from a schema; what a parser said of a file it
 * could not read; what a model answered.
 *
 * So nothing is written to a terminal but through `say` and `complain`, and
 * both write every such character as its number (`visibly` in core). By rule
 * and not by a list of the places known to print somebody's text: a list is
 * what this was, and the schema's own path was not on it.
 *
 * One thing is let through, because this program writes it itself: the
 * colour codes (`ESC [ digits m`) that `picocolors` puts around its own
 * words. That leaves one gap. Text from outside that holds such a code would
 * be let through as well, and could colour what follows it, or hide it. So
 * text from outside is made visible before any colour is put around it
 * (`seen`), wherever it is known to be that; `say` is what holds for the
 * places nobody thought of, and there the worst that is left is a colour.
 *
 * Not for what commander writes, where there is no order to keep: its
 * refusals quote the command line inside a sentence of its own, and nothing
 * in them is this program's colour. There no escape is let through at all:
 * see `written`.
 *
 * The rule is held by a test that reads this package's source: no module
 * but this one, and `stdout.ts` for the one JSON document, names `console`
 * or a standard stream. Two things are printed by this process and not by
 * this program, and are left as they are:
 *
 * - what a Zod schema module prints when it is imported. That is the user's
 *   own code, run because they asked for it to be, and it can do anything a
 *   program can: what it writes to their terminal is the least of it.
 * - the MCP server's answer to a tool it does not have, in which the SDK
 *   quotes the name it was sent. That goes back, as JSON, to the client that
 *   sent it, and to no terminal of ours.
 */

/** A colour code as `picocolors` writes one. The escape is spelled by its number: this file is ASCII. */
const COLOUR = /(\x1b\[[0-9;]*m)/;

/**
 * A piece of somebody else's text, for a line that is about to be coloured:
 * every character that cannot be seen is its number, a line break and a tab
 * among them, since a path and a name are one line.
 */
export const seen = (text: string): string => visibly(text);

/**
 * What the lines of an echoed command are joined by: a backslash, which a
 * shell reads as "the command goes on", and the next line indented.
 */
export const CONTINUED = " \\\n  ";

/**
 * An echoed command, for a line that is about to be coloured: each of its
 * lines as `seen` gives it, and the joins this program made left as they
 * are.
 *
 * The command holds a schema's path as it was typed, so it is somebody
 * else's text; and it is several lines on purpose, to be read and pasted.
 * Made visible as one text, as it once was, every join came out as
 * `<U+000A>` on one long line nobody could paste.
 */
export const seenCommand = (command: string): string =>
  command.split(CONTINUED).map(seen).join(CONTINUED);

/** A whole line, or several, as a terminal is given it: see the top of this file. */
export const forTerminal = (text: string): string =>
  text
    .split(COLOUR)
    // A split on a pattern with one group puts what the group matched at
    // every odd place, and those are the colour codes.
    .map((piece, at) => (at % 2 === 1 ? piece : visibly(piece, ["\n"])))
    .join("");

/** To standard output: what a run did. */
export const say = (line = ""): void => console.log(forTerminal(line));

/** To standard error: what went wrong, and what a person should read whatever the output is piped into. */
export const complain = (line = ""): void => console.error(forTerminal(line));

/**
 * The two writers a library is given that would otherwise write to the
 * streams itself: text that already ends its own lines, held to the same
 * rule. They are what commander is given.
 *
 * Commander answers a command line it will not run by quoting it:
 * `error: unknown option '...'`, with whatever was typed between the
 * quotes. A command line is somebody else's text as much as a schema is (it
 * may have been pasted from a page, or built by a script from a file's
 * name), and that message went to the terminal as it stood.
 *
 * Not through `forTerminal`, which lets a colour code by. That is for this
 * program's own colours, and commander's text has none: it colours nothing
 * unless it is told how, and it is not told. What it has is the caller's
 * words, and `--x` followed by `ESC [ 8 m` is a colour code as far as its
 * spelling goes: "conceal", which hid the rest of the line and whatever
 * was printed after it. So every escape here is shown as its number, a
 * colour's among them. Should commander ever be given colours, they go
 * round the text after this has been done to it, as everywhere else.
 */
export const written: Readonly<{
  writeOut: (text: string) => void;
  writeErr: (text: string) => void;
}> = {
  writeOut: (text) => {
    process.stdout.write(visibly(text, ["\n"]));
  },
  writeErr: (text) => {
    process.stderr.write(visibly(text, ["\n"]));
  },
};
