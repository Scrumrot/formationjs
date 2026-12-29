import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { formatFiles } from "./format.js";
import { formatRust } from "./rustfmt.js";

// Generated Rust is laid out by the project's own `rustfmt`, which is the one
// `cargo fmt` runs. What is asserted here is that the project decides: its
// edition, its `rustfmt.toml`, and whether there is a formatter to run at all.
//
// The cases that format need a `rustfmt` on the machine, as the Rust target
// itself does. CI has one. Where there is none they say so and stop, and the
// case that is about there being none still runs.

const made: string[] = [];

const project = async (files: Readonly<Record<string, string>> = {}): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "formation-rustfmt-"));

  made.push(root);
  await Promise.all(
    Object.entries(files).map(async ([path, content]) => {
      await mkdir(join(root, path, ".."), { recursive: true });
      await writeFile(join(root, path), content);
    }),
  );

  return root;
};

afterEach(async () => {
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const UNFORMATTED = "pub fn answer()->u8{\n42\n}\n";

/** Whether this machine has a `rustfmt` at all, asked the way the code under test asks. */
const equipped = async (): Promise<boolean> =>
  (await formatRust(UNFORMATTED, join(await project(), "x.rs"))).kind !== "absent";

describe("formatting generated Rust", () => {
  it("lays a file out as rustfmt does, into a folder that does not exist yet", async (context) => {
    if (!(await equipped())) return context.skip();

    const root = await project({ "Cargo.toml": '[package]\nname = "x"\nedition = "2021"\n' });
    const formatted = await formatRust(UNFORMATTED, join(root, "src", "orders", "model.rs"));

    expect(formatted).toEqual({
      kind: "formatted",
      content: "pub fn answer() -> u8 {\n    42\n}\n",
    });
  });

  it("formats in the edition the project's manifest states", async (context) => {
    if (!(await equipped())) return context.skip();

    // `async fn` is a syntax error before the 2018 edition, which is what a
    // bare rustfmt assumes. `cargo fmt` passes the manifest's edition along,
    // and so does this.
    const source = "pub async fn answer()->u8{\n42\n}\n";
    const modern = await project({ "Cargo.toml": '[package]\nname = "x"\nedition = "2021"\n' });
    const ancient = await project({ "Cargo.toml": '[package]\nname = "x"\nedition = "2015"\n' });

    expect((await formatRust(source, join(modern, "src", "a.rs"))).kind).toBe("formatted");
    expect(await formatRust(source, join(ancient, "src", "a.rs"))).toMatchObject({
      kind: "refused",
      // Refused with nothing of the project's but its edition, too: this is
      // the text's fault for that edition, not a setting's.
      ownFault: true,
    });
  });

  it("assumes a recent edition where there is no manifest to say", async (context) => {
    if (!(await equipped())) return context.skip();

    const root = await project();
    const formatted = await formatRust(
      "pub async fn answer()->u8{\n42\n}\n",
      join(root, "orders", "a.rs"),
    );

    expect(formatted.kind).toBe("formatted");
  });

  it("takes the edition from a manifest the same run is writing, for a project not yet there", async (context) => {
    if (!(await equipped())) return context.skip();

    // A project being created has no manifest on disk. The edition it will
    // have is in the Cargo.toml among the files being written, and nowhere
    // else. `async fn` does not parse in the edition a bare rustfmt assumes.
    const root = await project();
    const source = "pub async fn answer()->u8{\n42\n}\n";
    const old = '[package]\nname = "x"\nedition = "2015"\n';
    const formatted = await formatFiles(
      [
        {
          file: { path: "Cargo.toml", content: old },
          destination: join(root, "new", "Cargo.toml"),
        },
        {
          file: { path: "src/a.rs", content: source },
          destination: join(root, "new", "src", "a.rs"),
        },
      ],
      root,
    );

    // Refused, which is the manifest being read: on disk there is none, and
    // with none the same text is formatted (see the case before last).
    expect(formatted.kind).toBe("unformattable");
  });

  it("applies the project's rustfmt.toml", async (context) => {
    if (!(await equipped())) return context.skip();

    const root = await project({
      "Cargo.toml": '[package]\nname = "x"\nedition = "2021"\n',
      "rustfmt.toml": "tab_spaces = 2\n",
    });
    const formatted = await formatRust(UNFORMATTED, join(root, "src", "a.rs"));

    expect(formatted).toEqual({ kind: "formatted", content: "pub fn answer() -> u8 {\n  42\n}\n" });
  });

  it("blames the project, not the output, for a rustfmt.toml it cannot use", async (context) => {
    if (!(await equipped())) return context.skip();

    const root = await project({
      "Cargo.toml": '[package]\nname = "x"\nedition = "2021"\n',
      "rustfmt.toml": "tab_spaces = \n",
    });
    const result = await formatFiles(
      [{ file: { path: "a.rs", content: UNFORMATTED }, destination: join(root, "src", "a.rs") }],
      root,
    );

    expect(result.kind).toBe("misconfigured");
    expect(
      result.kind === "misconfigured" ? result.diagnostics.map((entry) => entry.code) : [],
    ).toEqual(["run/formatter-config"]);
  });

  // Whose fault a refusal is, is asked by formatting the same text away from
  // the project. That was done in the folder for temporary files, which every
  // user of a machine may write in: a `rustfmt.toml` one of them left there
  // answered for formation, and a `rust-toolchain.toml` names the program run.
  it("asks whose fault it is where nobody has left a setting, which the folder for temporary files is not", async (context) => {
    if (!(await equipped())) return context.skip();

    const broken = { "rustfmt.toml": "tab_spaces = \n" };
    const [root, shared] = await Promise.all([project(broken), project(broken)]);

    ["TMPDIR", "TEMP", "TMP"].forEach((name) => vi.stubEnv(name, shared));

    try {
      expect(tmpdir()).toBe(shared);
      expect(await formatRust(UNFORMATTED, join(root, "src", "a.rs"))).toMatchObject({
        kind: "refused",
        ownFault: false,
      });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  // On Windows a second disk is one everybody may write at the top of, and
  // Node may be on it. The system's own is not.
  it("takes the top of the system's disk for that place, whichever disk Node is on", async () => {
    vi.stubEnv("SystemRoot", "Q:\\WINDOWS");
    vi.resetModules();

    try {
      const { TOP } = await import("./rustfmt.js");

      expect(TOP).toBe(process.platform === "win32" ? "Q:\\" : "/");
    } finally {
      vi.unstubAllEnvs();
      vi.resetModules();
    }
  });

  it("calls output that does not parse a bug of its own", async (context) => {
    if (!(await equipped())) return context.skip();

    const root = await project({ "Cargo.toml": '[package]\nname = "x"\nedition = "2021"\n' });
    const result = await formatFiles(
      [{ file: { path: "a.rs", content: "pub fn (" }, destination: join(root, "src", "a.rs") }],
      root,
    );

    expect(result.kind).toBe("unformattable");
    expect(
      result.kind === "unformattable" ? result.diagnostics.map((entry) => entry.code) : [],
    ).toEqual(["run/output-unparseable"]);
  });

  it("leaves every other kind of file to Prettier, as before", async () => {
    const root = await project();
    const result = await formatFiles(
      [
        {
          file: { path: "a.ts", content: "export const a=1" },
          destination: join(root, "a.ts"),
        },
      ],
      root,
    );

    expect(result.kind === "formatted" ? result.files.map((file) => file.content) : []).toEqual([
      "export const a = 1;\n",
    ]);
  });
});

describe("with no rustfmt to run", () => {
  it("stops the run and says how to get one, rather than write Rust nobody laid out", async () => {
    const root = await project();
    const path = process.env["PATH"];
    const pathKey = Object.keys(process.env).find((key) => key.toLowerCase() === "path") ?? "PATH";

    // An empty search path: whatever this machine has, the run finds nothing.
    process.env[pathKey] = root;

    const result = await formatFiles(
      [{ file: { path: "a.rs", content: UNFORMATTED }, destination: join(root, "a.rs") }],
      root,
    ).finally(() => {
      process.env[pathKey] = path;
    });

    expect(result.kind).toBe("misconfigured");
    expect(
      result.kind === "misconfigured"
        ? result.diagnostics.map((entry) => entry.message).join(" ")
        : "",
    ).toContain("rustup component add rustfmt");
  });
});
