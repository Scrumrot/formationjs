import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { staysInside } from "./contain.js";

// Real directories and real links: whether a path leaves a directory through a
// link is a question only the file system can answer.

type Place = Readonly<{ root: string; outside: string }>;

/** A directory to be confined to, and one beside it that is somewhere else. */
const inPlace = async (body: (place: Place) => Promise<void>): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), "formation-contain-"));
  const place = { root: join(directory, "root"), outside: join(directory, "outside") };

  try {
    await mkdir(place.root);
    await mkdir(place.outside);
    await body(place);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

describe("a path as it is spelt", () => {
  it("is inside when it is the directory, or anything beneath it, there yet or not", () =>
    inPlace(async ({ root }) => {
      await mkdir(join(root, "src"));

      expect(await staysInside(root, ".")).toBe(true);
      expect(await staysInside(root, "src")).toBe(true);
      // Nearly every path asked about is one a run is about to create.
      expect(await staysInside(root, "src/resources/tasks/model.ts")).toBe(true);
      expect(await staysInside(root, join(root, "migrations"))).toBe(true);
    }));

  it("is outside when it climbs, however it gets there", () =>
    inPlace(async ({ root, outside }) => {
      expect(await staysInside(root, "..")).toBe(false);
      expect(await staysInside(root, "../outside")).toBe(false);
      expect(await staysInside(root, "src/../../outside/res")).toBe(false);
      expect(await staysInside(root, outside)).toBe(false);
    }));

  it("does not take a name that begins with two dots for the parent directory", () =>
    inPlace(async ({ root }) => {
      // The test used to be `startsWith("..")`, which refused these.
      expect(await staysInside(root, "..drafts/order.json")).toBe(true);
      expect(await staysInside(root, "...")).toBe(true);
    }));
});

describe("a path as it leads", () => {
  // A junction on Windows, which needs no privilege to make. Elsewhere the
  // type is ignored and this is a symbolic link.
  const link = (target: string, path: string): Promise<void> => symlink(target, path, "junction");

  it("is outside when a link inside the directory takes it out", () =>
    inPlace(async ({ root, outside }) => {
      await link(outside, join(root, "link"));

      // Spelt like any other folder of the project, and a check of the
      // spelling alone let a run write through it.
      expect(await staysInside(root, "link")).toBe(false);
      expect(await staysInside(root, "link/res/tasks/model.ts")).toBe(false);
    }));

  it("is inside when a link stays within the directory", () =>
    inPlace(async ({ root }) => {
      await mkdir(join(root, "real"));
      await link(join(root, "real"), join(root, "alias"));

      expect(await staysInside(root, "alias/res")).toBe(true);
    }));

  it("follows the directory itself, so one reached through a link still holds its own files", () =>
    inPlace(async ({ root, outside }) => {
      await writeFile(join(root, "schema.json"), "{}", "utf8");
      await link(root, join(outside, "project"));

      expect(await staysInside(join(outside, "project"), "schema.json")).toBe(true);
      expect(await staysInside(join(outside, "project"), "src/new/file.ts")).toBe(true);
    }));

  it("is outside when it goes through a link that leads nowhere", () =>
    inPlace(async ({ root, outside }) => {
      const gone = join(outside, "gone");

      await mkdir(gone);
      await link(gone, join(root, "dangling"));
      await rm(gone, { recursive: true });

      // It cannot be followed, so it cannot be shown to stay.
      expect(await staysInside(root, "dangling/res")).toBe(false);
    }));
});
