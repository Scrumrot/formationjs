import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { candidatesFor, foldersOf, onPath, programOn } from "./on-path.js";
import { formatRust } from "./rustfmt.js";

// A program formation starts is found on the search path and nowhere else. On Windows a
// program started by name is looked for first in the folder it is started in, which is
// the project: a `rustfmt.exe` or a `git.exe` lying there ran in place of the real one.

const made: string[] = [];

const folder = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "formation-on-path-"));

  made.push(root);

  return root;
};

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(made.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("the folders of a search path", () => {
  it("are the whole paths among its entries on Windows, in their order", () => {
    expect(
      foldersOf(
        '.;;bin;C:\\Program Files\\Git\\cmd;"D:\\tools; more";\\rooted;C:relative;\\\\server\\share\\bin',
        "win32",
      ),
    ).toEqual(["C:\\Program Files\\Git\\cmd", "\\\\server\\share\\bin"]);
  });

  it("are the whole paths among its entries elsewhere, in their order", () => {
    expect(foldersOf(":.:bin:/usr/local/bin::/usr/bin:./tools", "linux")).toEqual([
      "/usr/local/bin",
      "/usr/bin",
    ]);
  });

  it("are none where there is no search path", () => {
    expect(foldersOf(undefined, "win32")).toEqual([]);
    expect(foldersOf("", "linux")).toEqual([]);
  });
});

describe("where a program is looked for", () => {
  it("is a whole path every time, with the two endings Windows starts", () => {
    const candidates = candidatesFor("git", ".;C:\\Git\\cmd;bin;C:\\tools", "win32");

    expect(candidates).toEqual([
      "C:\\Git\\cmd\\git.exe",
      "C:\\Git\\cmd\\git.com",
      "C:\\tools\\git.exe",
      "C:\\tools\\git.com",
    ]);
  });

  it("is the name itself under each folder elsewhere", () => {
    expect(candidatesFor("rustfmt", ".:/home/me/.cargo/bin:/usr/bin", "linux")).toEqual([
      "/home/me/.cargo/bin/rustfmt",
      "/usr/bin/rustfmt",
    ]);
  });

  it("finds the first that is a program, and asks of no folder that is not a whole path", async () => {
    const asked = vi.fn((candidate: string) =>
      // Everything is a program but the first whole path: a folder the run stands in
      // would win if it were asked about.
      Promise.resolve(candidate !== "C:\\first\\git.exe" && candidate !== "C:\\first\\git.com"),
    );
    const found = await programOn("git", {
      platform: "win32",
      path: ".;;here;C:\\first;C:\\second;C:\\third",
      isProgram: asked,
    });

    expect(found).toEqual({ kind: "found", path: "C:\\second\\git.exe" });
    expect(asked.mock.calls.map(([candidate]) => candidate)).toEqual([
      "C:\\first\\git.exe",
      "C:\\first\\git.com",
      "C:\\second\\git.exe",
    ]);
  });

  it("says a program is absent where no folder has it, and where there is no whole path to look in", async () => {
    const none = () => Promise.resolve(false);
    const any = vi.fn(() => Promise.resolve(true));

    expect(
      await programOn("git", { platform: "linux", path: "/usr/bin", isProgram: none }),
    ).toEqual({ kind: "absent" });
    expect(await programOn("git", { platform: "linux", path: ".:bin:", isProgram: any })).toEqual({
      kind: "absent",
    });
    expect(any).not.toHaveBeenCalled();
  });
});

describe("on this machine", () => {
  it("finds a program in a folder the search path names, and none in the folder the run is in", async () => {
    const onThePath = await folder();
    const standingIn = await folder();
    const name = process.platform === "win32" ? "formation-probe.exe" : "formation-probe";

    await Promise.all(
      [onThePath, standingIn].map((root) => writeFile(join(root, name), "", { mode: 0o755 })),
    );

    const before = process.cwd();

    try {
      process.chdir(standingIn);
      vi.stubEnv("PATH", "");
      expect(await onPath("formation-probe")).toEqual({ kind: "absent" });

      vi.stubEnv("PATH", onThePath);
      expect(await onPath("formation-probe")).toEqual({
        kind: "found",
        path: join(onThePath, name),
      });
    } finally {
      process.chdir(before);
    }
  });

  // Windows alone looks in the folder a program is started in. The variable that stops
  // it is taken away for the case, since a shell that sets it would hide the fault.
  it.runIf(process.platform === "win32")(
    "does not start a rustfmt.exe that lies in the project",
    async () => {
      const root = await folder();
      const planted = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "whoami.exe");

      await mkdir(join(root, "src"));
      // A program that answers anything it is asked with a name and exit 0, so that
      // started in place of rustfmt it would be taken for one that formatted.
      await copyFile(planted, join(root, "src", "rustfmt.exe"));
      vi.stubEnv("NoDefaultCurrentDirectoryInExePath", undefined);

      const formatted = await formatRust(
        "pub fn answer()->u8{\n42\n}\n",
        join(root, "src", "x.rs"),
      );

      // The real one laid the text out, or there is none on this machine. What the
      // planted one prints is neither.
      expect(["formatted", "absent"]).toContain(formatted.kind);
      expect(formatted.kind === "formatted" ? formatted.content : "pub fn answer").toContain(
        "pub fn answer",
      );
    },
  );
});
