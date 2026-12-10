import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import { describe, expect, it } from "vitest";

import { FOLDER, bringingIn, markOf, pointedAt } from "./local-packages.mjs";

// What `pnpm local-packages` writes into a project is decided by three
// functions that touch nothing, and they are held here. The rest of the script packs,
// copies and writes, and is tried by running it (its header says on what).
//
// The Dockerfile these read is the template's own, not a copy kept beside the
// test: what this holds is that the script still knows the Dockerfile a
// project is created with. Reword the template's install line and the script
// would leave a project's Dockerfile as it was and say so, which nobody would
// read until an image failed to build.

const template = (name: string): string =>
  readFileSync(
    fileURLToPath(
      new URL(`../packages/project/templates/${name}/base/Dockerfile`, import.meta.url),
    ),
    "utf8",
  );

const INSTALL = /^RUN if \[ -f package-lock\.json \]/;
const COPY = `COPY ${FOLDER} ./${FOLDER}`;

const packages = [
  { name: "@formationjs/cli", version: "0.3.0", file: "formation-cli-0.3.0.tgz" },
  { name: "@formationjs/project", version: "0.3.0", file: "formation-project-0.3.0.tgz" },
];

const manifest = {
  name: "my-app",
  scripts: { sync: "formation sync" },
  dependencies: { hono: "^4.0.0" },
  devDependencies: { "@formationjs/cli": "^0.3.0", vitest: "^3.0.0" },
};

/** One entry of a tar archive: a header with the name and the size, then the contents, in whole blocks. */
const entry = (name: string, contents: string): Buffer => {
  const body = Buffer.from(contents);
  const header = Buffer.alloc(512);

  header.write(name, 0, 100, "latin1");
  header.write(body.length.toString(8).padStart(11, "0"), 124, 12, "latin1");

  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
};

/** A packed package, as pnpm writes one: gzipped, ending in two empty blocks. */
const archive = (files: Readonly<Record<string, string>>): Buffer =>
  gzipSync(
    Buffer.concat([
      ...Object.entries(files).map(([name, contents]) => entry(name, contents)),
      Buffer.alloc(1024),
    ]),
  );

const kit = (manifest: object, code = "export const one = 1;\n") => [
  {
    file: "formation-kit-0.3.0.tgz",
    bytes: archive({
      "package/dist/index.js": code,
      "package/package.json": JSON.stringify(manifest, null, 2),
    }),
  },
];

describe("markOf", () => {
  const manifest = {
    name: "@formationjs/kit",
    version: "0.3.0",
    exports: { ".": { types: "./dist/index.d.ts", default: "./dist/index.js" } },
    dependencies: { "@formationjs/core": "0.3.0", "@formationjs/ui-kit": "0.3.0" },
  };

  it("is the same for a package packed with its dependencies in another order", () => {
    // What pnpm does from one packing to the next. A mark that changed with
    // it would move a project's files, and ask for an install, on every run.
    const other = {
      ...manifest,
      dependencies: { "@formationjs/ui-kit": "0.3.0", "@formationjs/core": "0.3.0" },
    };

    expect(JSON.stringify(other)).not.toBe(JSON.stringify(manifest));
    expect(markOf(kit(other))).toBe(markOf(kit(manifest)));
    expect(markOf(kit(manifest))).toMatch(/^[0-9a-f]{12}$/);
  });

  it("is another for other code, another version of a dependency, or another file", () => {
    const marks = [
      markOf(kit(manifest)),
      markOf(kit(manifest, "export const one = 2;\n")),
      markOf(
        kit({
          ...manifest,
          dependencies: { ...manifest.dependencies, "@formationjs/core": "0.3.1" },
        }),
      ),
      markOf(kit(manifest).map((packed) => ({ ...packed, file: "formation-kit-0.3.1.tgz" }))),
    ];

    expect(new Set(marks).size).toBe(marks.length);
  });

  it("is another where an order that means something has changed", () => {
    // Node takes the first condition of `exports` that applies, so the same
    // conditions in another order are another package.
    const other = {
      ...manifest,
      exports: { ".": { default: "./dist/index.js", types: "./dist/index.d.ts" } },
    };

    expect(markOf(kit(other))).not.toBe(markOf(kit(manifest)));
  });
});

describe("bringingIn", () => {
  it("brings the folder in before each install of the Dockerfile a project is created with", () => {
    const { installs, text } = bringingIn(template("service"));
    const lines = text.split("\n");
    const before = lines.flatMap((line, index) => (INSTALL.test(line) ? [lines[index - 1]] : []));

    // Two: the stage that builds, and the one that keeps only what runs. Each
    // installs for itself, so a folder brought into one alone would leave the
    // other asking a registry.
    expect(installs).toBe(2);
    expect(before).toEqual([COPY, COPY]);
  });

  it("adds those lines and changes no other", () => {
    const dockerfile = template("service");
    const { text } = bringingIn(dockerfile);

    expect(text.split("\n").filter((line) => line !== COPY)).toEqual(dockerfile.split("\n"));
  });

  it("leaves a Dockerfile it has been through as it is", () => {
    const once = bringingIn(template("service"));
    const twice = bringingIn(once.text);

    expect(twice).toEqual(once);
  });

  it("leaves one line and not two in a Dockerfile checked out with Windows line endings", () => {
    // Git writes them on a Windows checkout unless told not to, and a project
    // is given the packages again every time formation changes.
    const windows = template("service").split("\n").join("\r\n");
    const once = bringingIn(windows);
    const copies = once.text.split("\r\n").filter((line) => line === COPY);

    expect(copies).toHaveLength(2);
    expect(bringingIn(once.text)).toEqual(once);
    expect(once.text.split("\r\n").filter((line) => line !== COPY)).toEqual(windows.split("\r\n"));
  });

  it("does not take an install that is commented out for one", () => {
    const dockerfile = [
      "FROM node:24",
      "# RUN if [ -f package-lock.json ]; then npm ci; fi",
      "RUN npm install",
    ].join("\n");

    // Counted, it would be given a COPY that is a comment and still be read
    // as one of the two installs the proving script insists on.
    expect(bringingIn(dockerfile)).toEqual({ installs: 0, text: dockerfile });
  });

  it("keeps a COPY of the folder somebody put before an install of their own", () => {
    const dockerfile = [
      "FROM node:24",
      COPY,
      "RUN npm install --workspaces",
      "RUN if [ -f package-lock.json ]; then npm ci; fi",
    ].join("\n");
    const { text } = bringingIn(dockerfile);

    expect(text.split("\n")).toEqual([
      "FROM node:24",
      COPY,
      "RUN npm install --workspaces",
      COPY,
      "RUN if [ -f package-lock.json ]; then npm ci; fi",
    ]);
  });

  it("says a Dockerfile has no install it knows, and leaves it alone", () => {
    // A Rust project's: it installs nothing from npm.
    const dockerfile = template("rust-service");

    expect(bringingIn(dockerfile)).toEqual({ installs: 0, text: dockerfile });
  });
});

describe("pointedAt", () => {
  it("names the file on the line that asked for a package, and overrides every package", () => {
    const pointed = pointedAt(manifest, packages);

    expect(pointed).toEqual({
      kind: "pointed",
      were: [{ list: "devDependencies", name: "@formationjs/cli", range: "^0.3.0" }],
      manifest: {
        ...manifest,
        devDependencies: {
          "@formationjs/cli": `file:./${FOLDER}/formation-cli-0.3.0.tgz`,
          vitest: "^3.0.0",
        },
        // `@formationjs/project` too, which the project never names: the CLI
        // depends on it, and without an override that is asked of a registry.
        overrides: {
          "@formationjs/cli": `file:./${FOLDER}/formation-cli-0.3.0.tgz`,
          "@formationjs/project": `file:./${FOLDER}/formation-project-0.3.0.tgz`,
        },
      },
    });
  });

  it("keeps the overrides a project already had", () => {
    const pointed = pointedAt({ ...manifest, overrides: { esbuild: "0.25.0" } }, packages);

    expect(pointed.kind === "pointed" && pointed.manifest.overrides).toMatchObject({
      esbuild: "0.25.0",
      "@formationjs/cli": `file:./${FOLDER}/formation-cli-0.3.0.tgz`,
    });
  });

  it("refuses a project that asks for a version the packed one is not", () => {
    const pointed = pointedAt(
      { ...manifest, devDependencies: { "@formationjs/cli": "^0.2.0" } },
      packages,
    );

    expect(pointed.kind).toBe("refused");
    expect(pointed.kind === "refused" && pointed.why).toContain("@formationjs/cli@^0.2.0");
  });

  it("replaces a line that names a file somewhere else, and says what it was", () => {
    // `formation create --cli file:...` writes such a line. It names no
    // version to refuse, and left alone it would disagree with the override.
    const pointed = pointedAt(
      { ...manifest, devDependencies: { "@formationjs/cli": "file:C:/work/cli" } },
      packages,
    );

    expect(pointed.kind === "pointed" && pointed.were).toEqual([
      { list: "devDependencies", name: "@formationjs/cli", range: "file:C:/work/cli" },
    ]);
    expect(pointed.kind === "pointed" && pointed.manifest.devDependencies).toEqual({
      "@formationjs/cli": `file:./${FOLDER}/formation-cli-0.3.0.tgz`,
    });
  });

  it("goes through a manifest it has already rewritten, naming the files packed now", () => {
    const first = pointedAt(manifest, packages);
    const later = packages.map((entry) => ({
      ...entry,
      version: "0.4.0",
      file: entry.file.replace("0.3.0", "0.4.0"),
    }));
    const second = pointedAt(first.kind === "pointed" ? first.manifest : manifest, later);

    // A `file:` line says nothing of a version, so there is none to refuse,
    // and nothing it "asked for" to report.
    expect(second.kind === "pointed" && second.were).toEqual([]);
    expect(second.kind === "pointed" && second.manifest.devDependencies["@formationjs/cli"]).toBe(
      `file:./${FOLDER}/formation-cli-0.4.0.tgz`,
    );
  });
});
