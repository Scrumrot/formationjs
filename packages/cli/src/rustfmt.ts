import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";

import { attempt, codeOf } from "./cause.js";
import { onPath } from "./on-path.js";

/**
 * Formatting generated Rust, the way the project it goes into formats its own.
 *
 * The Rust emitters do what the TypeScript ones do: they emit source that
 * parses and is not laid out, and rely on a formatter. For TypeScript that is
 * Prettier, which the CLI carries. For Rust it is `rustfmt`, which the
 * project's own toolchain carries, and that is the one to use: it is what
 * `cargo fmt` runs, so what it writes here is what `cargo fmt` leaves alone.
 * Any other layout would be rewritten on the project's next `cargo fmt`, no
 * longer match what formation recorded writing, and from then on block every
 * run as "edited".
 *
 * Three things are the project's and are taken from it rather than assumed:
 * its toolchain (`rustfmt` is started in the project, where `rustup` reads a
 * `rust-toolchain.toml`), its `rustfmt.toml` (found the same way), and its
 * edition, which `cargo fmt` passes along from `Cargo.toml` and a bare
 * `rustfmt` knows nothing about.
 */

export type RustFormatted =
  | Readonly<{ kind: "formatted"; content: string }>
  /** There is no `rustfmt` to run. */
  | Readonly<{ kind: "absent" }>
  /** `rustfmt` ran and refused: `ownFault` when it refuses the same text with nothing of the project's applied. */
  | Readonly<{ kind: "refused"; message: string; ownFault: boolean }>;

/**
 * The top of the system's disk: where a text is formatted that is in no
 * project. A formatter looks for its settings in every folder from the file's
 * up, and they can name a program to run: Prettier's a module, and a
 * `rust-toolchain.toml` the `rustfmt` itself. So there must be nothing
 * above such a text that anybody may write in. The folder for temporary files
 * will not do: on a machine with several users it is one they all write in.
 * Nor will the top of whichever disk this runs from. On Windows that may be a
 * second one, where they all write too, and `SystemRoot` names the first.
 */
export const TOP = parse(resolve(process.env["SystemRoot"] ?? "/")).root;

/** The edition a crate is written in when its manifest does not say, and when there is no manifest. */
const DEFAULT_EDITION = "2021";

/** The nearest directory at or above a path that exists, to start `rustfmt` in. */
const existing = async (directory: string): Promise<string> => {
  const found = await attempt(() => fs.stat(directory));
  const parent = dirname(directory);

  return found.kind === "returned" && found.value.isDirectory()
    ? directory
    : parent === directory
      ? directory
      : existing(parent);
};

/** The text of the nearest `Cargo.toml` at or above a directory, if there is one. */
const manifestAbove = async (directory: string): Promise<string | undefined> => {
  const read = await attempt(() => fs.readFile(join(directory, "Cargo.toml"), "utf8"));
  const parent = dirname(directory);

  return read.kind === "returned"
    ? read.value
    : parent === directory
      ? undefined
      : manifestAbove(parent);
};

/**
 * The edition a manifest states. Read with a pattern and not a TOML parser:
 * it is one key with one of four values, and a manifest that spells it some
 * way this misses (inherited from a workspace, say) is formatted as the
 * default edition, which lays these files out the same.
 */
const editionOf = (manifest: string | undefined): string =>
  manifest?.match(/^\s*edition\s*=\s*"(2015|2018|2021|2024)"/m)?.[1] ?? DEFAULT_EDITION;

type Ran =
  | Readonly<{ kind: "ran"; code: number | null; stdout: string; stderr: string }>
  | Readonly<{ kind: "absent" }>
  | Readonly<{ kind: "failed"; message: string }>;

/**
 * `rustfmt`, started in a folder of the project by its whole path
 * (`on-path.ts`): by name, a `rustfmt.exe` lying in that folder was the one
 * Windows started.
 */
const run = async (content: string, edition: string, cwd: string): Promise<Ran> => {
  const rustfmt = await onPath("rustfmt");

  return rustfmt.kind === "absent"
    ? { kind: "absent" }
    : started(rustfmt.path, content, edition, cwd);
};

const started = (rustfmt: string, content: string, edition: string, cwd: string): Promise<Ran> =>
  new Promise((resolve) => {
    const child = spawn(rustfmt, ["--edition", edition, "--emit", "stdout"], {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", (cause) =>
      resolve(
        codeOf(cause) === "ENOENT"
          ? { kind: "absent" }
          : { kind: "failed", message: cause.message },
      ),
    );
    child.on("close", (code) =>
      resolve({
        kind: "ran",
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }),
    );
    // A `rustfmt` that is not there has no stdin to write to, and says so as
    // an error on the stream as well as on the process.
    child.stdin.on("error", () => undefined);
    child.stdin.end(content);
  });

/**
 * The manifest a file will be under once a run has written everything it is
 * about to: the nearest `Cargo.toml` among the files of the run itself, where
 * there is one above the file.
 *
 * A project that is being created is not on disk yet. Its manifest is one of
 * the files being written, and is the only place its edition is stated. Read
 * from disk alone, a new project's Rust was laid out for the default edition
 * and then laid out again, differently, by the project's first `cargo fmt`.
 */
const manifestAmong = (
  destination: string,
  manifests: Readonly<Record<string, string>>,
): string | undefined => {
  const directory = dirname(destination);
  const found = manifests[join(directory, "Cargo.toml")];

  return found !== undefined
    ? found
    : dirname(directory) === directory
      ? undefined
      : manifestAmong(directory, manifests);
};

/**
 * One Rust file's text, formatted for the place it is going to. `manifests`
 * are the `Cargo.toml` files the same run is writing, by where each will be.
 */
export const formatRust = async (
  content: string,
  destination: string,
  manifests: Readonly<Record<string, string>> = {},
): Promise<RustFormatted> => {
  const directory = await existing(dirname(destination));
  const edition = editionOf(
    manifestAmong(destination, manifests) ?? (await manifestAbove(dirname(destination))),
  );
  const ran = await run(content, edition, directory);

  // No `default` arm: every way a run can end is one of these.
  switch (ran.kind) {
    case "absent":
      return { kind: "absent" };
    case "failed":
      return { kind: "refused", message: ran.message, ownFault: false };
    case "ran": {
      if (ran.code === 0) return { kind: "formatted", content: ran.stdout };

      // Whose fault? The same text, with the same edition and nothing else of
      // the project's: no `rustfmt.toml`, and whatever toolchain is the default.
      const plain = await run(content, edition, TOP);

      return {
        kind: "refused",
        message: ran.stderr.trim() === "" ? `rustfmt exited with ${ran.code}` : ran.stderr.trim(),
        ownFault: plain.kind === "ran" && plain.code !== 0,
      };
    }
  }
};
