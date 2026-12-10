import { execFile } from "node:child_process";
import { copyFile, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// A crate to compile generated Rust in, for the specs that ask a compiler
// whether what was generated is Rust: `subsets.test.ts` and `shapes.test.ts`.
//
// It is written under `target`, which cargo already owns and git ignores, and
// built into the golden project's own target directory, so that axum and the
// rest are compiled once for the project and for every crate made here. Its
// manifest and its lock are the golden project's, so that it is built against
// the very versions that was.
//
// With one difference, which is the point of it: the edition before the
// golden project's. That one is the 2024 edition, the generated code is
// written to compile from 2021 on, and a crate formation is pointed at may be
// either. Between them the two are both.

const here = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

const GOLDEN_EDITION = 'edition = "2024"';

export type SourceFile = Readonly<{
  /** From the crate's root, with forward slashes: `src/orders/model.rs`. */
  path: string;
  content: string;
}>;

export type Ran = Readonly<{ code: number | string | null; output: string }>;

export type ScratchCrate = Readonly<{
  /** The crate's own directory: what is generated goes under its `src`. */
  root: string;
  /** Writes files into it, making the folders they are in. */
  write: (files: readonly SourceFile[]) => Promise<void>;
  /** Runs cargo in it. Nothing is thrown for a build that fails: that is an answer, and is returned. */
  cargo: (args: readonly string[]) => Promise<Ran>;
}>;

/**
 * An empty crate called `golden-rust-<name>`, where any there was before is
 * gone: a module left over from the last run would be compiled with this one's.
 *
 * It refuses, by throwing, a golden manifest that is no longer the edition
 * this was written against. Nothing here would fail otherwise: the crate would
 * quietly be the golden project's edition too, and the older one would have
 * stopped being compiled without anybody deciding it should.
 */
export const scratchCrate = async (name: string): Promise<ScratchCrate> => {
  const root = here(`../target/${name}`);
  const manifest = await readFile(here("../Cargo.toml"), "utf8");

  if (!manifest.includes(GOLDEN_EDITION)) {
    throw new Error(`examples/golden-rust/Cargo.toml no longer says ${GOLDEN_EDITION}`);
  }

  await rm(root, { recursive: true, force: true });
  await mkdir(join(root, "src"), { recursive: true });
  await writeFile(
    join(root, "Cargo.toml"),
    // Its own workspace: cargo would otherwise look for one above it, and
    // find the golden project, which does not list it.
    `${manifest
      .replace('name = "golden-rust"', `name = "golden-rust-${name}"`)
      .replace(GOLDEN_EDITION, 'edition = "2021"')}\n[workspace]\n`,
  );
  await copyFile(here("../Cargo.lock"), join(root, "Cargo.lock"));
  await copyFile(here("../rust-toolchain.toml"), join(root, "rust-toolchain.toml"));

  return {
    root,
    write: async (files) => {
      await Promise.all(
        files.map(async (file) => {
          const path = join(root, file.path);

          await mkdir(dirname(path), { recursive: true });
          await writeFile(path, file.content);
        }),
      );
    },
    cargo: (args) =>
      new Promise((resolve) => {
        execFile(
          "cargo",
          [...args],
          {
            cwd: root,
            env: { ...process.env, CARGO_TARGET_DIR: here("../target") },
            maxBuffer: 64 * 1024 * 1024,
          },
          (error, stdout, stderr) =>
            resolve({ code: error === null ? 0 : (error.code ?? 1), output: `${stdout}${stderr}` }),
        );
      }),
  };
};

/** Clippy over every target, with a warning counted as an error, as CI should build a generated service. */
export const CLIPPY: readonly string[] = [
  "clippy",
  "--all-targets",
  "--offline",
  "--",
  "-D",
  "warnings",
];

/** `lib.rs` for a crate whose every module is one generated folder. */
export const declaring = (modules: readonly string[]): SourceFile => ({
  path: "src/lib.rs",
  content: modules.map((module) => `pub mod ${module};\n`).join(""),
});

/**
 * What the compiler said, a line per complaint, each with the file it is
 * about: the folder in that path is the module, which is how a failure among
 * a few hundred modules names the one.
 */
export const complaintsOf = (output: string): readonly string[] => [
  ...new Set(
    output
      .split(/\r?\n(?=(?:error|warning)(?:\[|:))/)
      .filter((block) => /^(?:error|warning)(?:\[|:)/.test(block))
      .filter((block) => !/^error: could not compile|^warning: build failed/.test(block))
      .map((block) => {
        const [first = ""] = block.split(/\r?\n/);
        const where = /-->\s*(\S+)/.exec(block)?.[1] ?? "";

        return `${where.replace(/\\/g, "/")}: ${first}`;
      }),
  ),
];

/** Generating is quick. The time goes to compiling a few hundred modules, once or twice. */
export const SLOW = 900_000;
