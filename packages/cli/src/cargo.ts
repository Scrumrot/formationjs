/**
 * Reading and adding to a `Cargo.toml`, as far as what a generated module
 * uses asks for it.
 *
 * By line, and with no TOML parser: what is asked is whether a crate is named
 * in a table of dependencies, and what is written is a line of a file this
 * package's own templates hold. A file laid out in a way this does not read (a
 * table written inline, `dependencies = { ... }`) lists nothing as far as
 * this goes, and its owner is told of a crate that is there.
 */

/** Cargo's manifest, at the root of the crate. */
export const CARGO_MANIFEST = "Cargo.toml";

/** One crate, with the lowest version of it a module is written for. */
export type Crate = Readonly<{ name: string; range: string }>;

/** A table's header, with what is between its brackets. */
const HEADER = /^\s*\[+\s*([^\]]+?)\s*\]+/;

/**
 * Whether a table says what the crate itself is built with, and not its tests
 * or its build script: `dependencies`, and the same for one target
 * (`target.'cfg(unix)'.dependencies`). Not `workspace.dependencies`, which
 * says what a member may ask for and lists nothing for any of them.
 */
const isRuntime = (table: string): boolean =>
  /(^|\.)dependencies$/.test(table) && table !== "workspace.dependencies";

/** Whether a manifest lists a crate for the crate it is of to be built with. */
export const listsCrate = (manifest: string, name: string): boolean =>
  manifest.split(/\r?\n/).reduce<Readonly<{ table: string; found: boolean }>>(
    ({ table, found }, line) => {
      const header = HEADER.exec(line)?.[1];

      if (header !== undefined) {
        // `[dependencies.serde]` names its crate in the header itself.
        const own = /^(.*)\.\s*"?([A-Za-z0-9_-]+)"?$/.exec(header);

        return {
          table: header,
          found: found || (own !== null && own[2] === name && isRuntime(own[1] ?? "")),
        };
      }

      const key = /^\s*"?([A-Za-z0-9_-]+)"?\s*[=.]/.exec(line)?.[1];

      return { table, found: found || (key === name && isRuntime(table)) };
    },
    { table: "", found: false },
  ).found;

/**
 * A manifest with these crates listed, each once, first under
 * `[dependencies]` and below what is said of them. Nothing for one that has no
 * such table, which is then told apart from one that needed nothing.
 */
export const withCrates = (
  manifest: string,
  crates: readonly Crate[],
  said: readonly string[],
): string | undefined => {
  const missing = crates.filter(({ name }) => !listsCrate(manifest, name));

  if (missing.length === 0) return manifest;

  const lines = manifest.split("\n");
  const at = lines.findIndex((line) => HEADER.exec(line)?.[1] === "dependencies");

  return at === -1
    ? undefined
    : [
        ...lines.slice(0, at + 1),
        ...said.map((line) => `# ${line}`),
        ...missing.map(({ name, range }) => `${name} = "${range}"`),
        ...lines.slice(at + 1),
      ].join("\n");
};
