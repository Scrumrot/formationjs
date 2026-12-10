import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { notText, readText } from "./read-text.js";
import { CONTINUED, forTerminal, seen, seenCommand } from "./terminal.js";

// Built from their numbers and never written: see `characters.ts`.
const ESCAPE = String.fromCodePoint(0x1b);
const OVERRIDE = String.fromCodePoint(0x202e);
const HIDDEN = String.fromCodePoint(0x200b);
const MARK = String.fromCodePoint(0xfeff);
const BELL = String.fromCodePoint(0x7);

describe("what is printed to a terminal", () => {
  it("shows a character nobody can see as its code point, in a path as in a message", () => {
    expect(seen(`schemas/in${HIDDEN}voice${OVERRIDE}.json`)).toBe(
      "schemas/in<U+200B>voice<U+202E>.json",
    );
    expect(forTerminal(`wrote schemas/in${HIDDEN}voice.json`)).toBe(
      "wrote schemas/in<U+200B>voice.json",
    );
  });

  it("keeps a line break, which a message of several lines is made with", () => {
    expect(forTerminal("one\ntwo")).toBe("one\ntwo");
  });

  it("lets a colour through, and no other escape sequence: not one that moves the cursor or clears the screen", () => {
    const red = `${ESCAPE}[31m`;
    const reset = `${ESCAPE}[0m`;

    expect(forTerminal(`${red}error${reset} it failed`)).toBe(`${red}error${reset} it failed`);
    // What a schema's text could do to a terminal with the rest of them:
    // clear what was printed, move up a line and write over it, set the
    // window's title.
    expect(forTerminal(`${ESCAPE}[2J${ESCAPE}[1A${ESCAPE}]0;title${BELL}`)).toBe(
      "<U+001B>[2J<U+001B>[1A<U+001B>]0;title<U+0007>",
    );
  });

  it("lets a colour through only where this program wrote it: text made visible first holds none", () => {
    // The order every caller keeps: `seen` on what came from outside, and
    // only then the colour around it.
    expect(forTerminal(`${ESCAPE}[31m${seen(`${ESCAPE}[32mgreen`)}${ESCAPE}[0m`)).toBe(
      `${ESCAPE}[31m<U+001B>[32mgreen${ESCAPE}[0m`,
    );
  });
});

describe("a command echoed to be run again", () => {
  it("keeps the lines this program broke it into, and shows what is in each", () => {
    const command = ["formation resource a.json", "--api hono", "--out src"].join(CONTINUED);

    // Made visible whole, every join was `<U+000A>` on one line that could
    // not be pasted.
    expect(seenCommand(command)).toBe(command);
    expect(seenCommand(command).split("\n")).toHaveLength(3);
    expect(
      seenCommand([`formation resource in${HIDDEN}voice\n.json`, "--api hono"].join(CONTINUED)),
    ).toBe(["formation resource in<U+200B>voice<U+000A>.json", "--api hono"].join(CONTINUED));
  });
});

describe("the program as it is run", () => {
  // The binary as it was last built, as the packages this one is made of
  // are read by these tests: a rule about what reaches a terminal is held
  // by what reaches one.
  const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));

  const run = (...args: readonly string[]): Readonly<{ out: string; err: string }> => {
    const ran = spawnSync(process.execPath, [BIN, ...args], {
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    });

    return { out: ran.stdout, err: ran.stderr };
  };

  /** What a terminal would obey and not show, in what a run printed. */
  const obeyed = (printed: string): readonly string[] =>
    [...printed]
      .filter((one) => one !== "\n" && /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(one))
      .map((one) => (one.codePointAt(0) ?? 0).toString(16));

  it("shows what was typed and never obeys it: a command, a flag and a path that hold escapes", () => {
    // Commander writes its own refusals, and wrote them to the terminal as
    // they stood: the command line, quoted, with whatever it held. Here it
    // clears the screen, turns the line round, and hides.
    const hostile = `${ESCAPE}[2J${OVERRIDE}${HIDDEN}`;
    const runs = [
      run(`nope${hostile}`),
      run("resource", "thing.json", `--nope${hostile}`),
      run("generate", "thing.json", "--state", `zu${hostile}`, "--ui", "mui"),
      run("resource", `no-such${hostile}.json`, "--api", "hono", "--out", "out"),
    ];

    expect(runs.flatMap(({ out, err }) => [...obeyed(out), ...obeyed(err)])).toEqual([]);
    expect(runs.map(({ err }) => err.includes("<U+001B>[2J<U+202E><U+200B>"))).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(runs[0]?.err).toBe("error: unknown command 'nope<U+001B>[2J<U+202E><U+200B>'\n");
    expect(runs[1]?.err).toBe("error: unknown option '--nope<U+001B>[2J<U+202E><U+200B>'\n");
  });

  it("shows a colour code that was typed, too: nothing of a command line reaches the terminal as an escape", () => {
    // "Conceal", and black on black: each is spelled as a colour is, which
    // this program lets through where it wrote the colour itself. In a
    // refusal commander wrote, the only escapes are the caller's.
    const typed = [`${ESCAPE}[8m`, `${ESCAPE}[30;40m`];
    const runs = typed.flatMap((code) => [
      run("resource", "thing.json", `--x${code}hidden`),
      run(`nope${code}hidden`),
    ]);

    expect(runs.flatMap(({ out, err }) => [...obeyed(out), ...obeyed(err)])).toEqual([]);
    expect(runs.map(({ err }) => err)).toEqual([
      "error: unknown option '--x<U+001B>[8mhidden'\n",
      "error: unknown command 'nope<U+001B>[8mhidden'\n",
      "error: unknown option '--x<U+001B>[30;40mhidden'\n",
      "error: unknown command 'nope<U+001B>[30;40mhidden'\n",
    ]);
  });

  it("still prints its help as commander lays it out", () => {
    const { out, err } = run("--help");

    expect(err).toBe("");
    expect(out).toMatch(/^Usage: formation \[options\] \[command\]\n/);
    expect(out).toContain("\nCommands:\n");
  });
});

describe("what writes to a terminal", () => {
  const sources = (folder: URL): readonly Readonly<{ name: string; code: string }>[] =>
    readdirSync(folder)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .map((name) => ({
        name,
        // Without its comments, which speak of these things and call none.
        code: readFileSync(new URL(name, folder), "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/^\s*\/\/.*$/gm, ""),
      }));

  it("is one module, and the one that writes the JSON document: no other names a console or a standard stream", () => {
    // The rule `terminal.ts` states, held the only way a rule about every
    // module can be: by reading them. A new `console.log` anywhere else is
    // a place that prints somebody's text as it stands.
    //
    // `stdout.ts` is the other that may: it holds the real stream for the
    // one JSON document a run promises, in which every such character is an
    // escape already, and points everything else at stderr.
    //
    // Two things are printed by this process and are neither, on purpose:
    // what a Zod schema module prints when it is imported, which is the
    // user's own code running; and the MCP server's answer to a tool it
    // does not have, which quotes the name back to the client that sent it.
    const WRITES = /\bconsole\s*\.|\bprocess\s*\.\s*std(?:out|err)\b/;
    const writing = [
      ...sources(new URL("./", import.meta.url)),
      ...sources(new URL("../../mcp/src/", import.meta.url)).map((file) => ({
        ...file,
        name: `mcp/${file.name}`,
      })),
    ]
      .filter((file) => WRITES.test(file.code))
      .map((file) => file.name);

    expect(writing).toEqual(["stdout.ts", "terminal.ts"]);
  });

  it("is told so by every prompt the wizard draws with text from outside", () => {
    // The prompt library draws its own boxes, so what it is handed is made
    // visible first: the one place `say` cannot hold the rule.
    const wizard = sources(new URL("./", import.meta.url)).find(
      (file) => file.name === "wizard.ts",
    );

    expect(wizard?.code).toContain("note(seenCommand(stackToCommand(");
    expect(wizard?.code).not.toMatch(/note\(stackToCommand\(/);
  });
});

describe("a file that is read as text", () => {
  const inDirectory = async (body: (directory: string) => Promise<void>): Promise<void> => {
    const directory = await mkdtemp(join(tmpdir(), "formation-read-"));

    try {
      await body(directory);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };

  it("is its text, without the mark an editor put at its start", () =>
    inDirectory(async (directory) => {
      const path = join(directory, "a.json");

      await writeFile(path, `${MARK}{"a": 1}`);

      const read = await readText(path);

      expect(read).toEqual({ kind: "text", text: '{"a": 1}' });
      expect(notText(read, "The schema file")).toBeUndefined();
    }));

  it("is refused in words when it is not UTF-8, when it is UTF-16 or UTF-32, and when it is marked twice", () =>
    inDirectory(async (directory) => {
      const files: readonly (readonly [string, Uint8Array])[] = [
        ["latin.json", Uint8Array.from([0x7b, 0x22, 0xe9, 0x22, 0x7d])],
        ["wide.json", Uint8Array.from([0xff, 0xfe, ...Buffer.from("{}", "utf16le")])],
        ["big.json", Uint8Array.from([0xfe, 0xff, 0x00, 0x7b, 0x00, 0x7d])],
        ["twice.json", Uint8Array.from(Buffer.from(`${MARK}${MARK}{}`, "utf8"))],
        // UTF-32 as Windows writes it, whose mark begins with UTF-16's.
        ["wider.json", Uint8Array.from([0xff, 0xfe, 0x00, 0x00, 0x7b, 0x00, 0x00, 0x00])],
        // And UTF-16 with no mark at all: valid UTF-8, with a null in it.
        ["bare.json", Uint8Array.from(Buffer.from("{}", "utf16le"))],
      ];

      await Promise.all(files.map(([name, bytes]) => writeFile(join(directory, name), bytes)));

      const said = await Promise.all(
        files.map(async ([name]) =>
          notText(await readText(join(directory, name)), "The schema file")?.slice(0, 61),
        ),
      );

      expect(said).toEqual([
        "The schema file cannot be read: it is not UTF-8: it holds byt",
        "The schema file cannot be read: it is UTF-16 and not UTF-8: i",
        "The schema file cannot be read: it is UTF-16 and not UTF-8: i",
        "The schema file cannot be read: it begins with two byte-order",
        "The schema file cannot be read: it is UTF-32 and not UTF-8: i",
        "The schema file cannot be read: it has a null byte among its ",
      ]);
    }));

  it("is missing when it is not there, which is said another way", () =>
    inDirectory(async (directory) => {
      const read = await readText(join(directory, "none.json"));

      expect(read).toEqual({ kind: "missing" });
      expect(notText(read, "The schema file")).toBe("The schema file could not be read.");
    }));
});
