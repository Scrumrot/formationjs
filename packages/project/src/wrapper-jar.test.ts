import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { builtIn, readTemplate } from "./template.js";
import { WRAPPER_JAR, WRAPPER_PROPERTIES, encodingOf, isWrapperJar } from "./wrapper-jar.js";

// A jar in a template is a program that whoever creates a project runs with
// their first build, and nobody reads one. So it is let through by its hash.

const OURS = builtIn("spring-service").root;

const variables = {
  name: "shop",
  cli: "*",
  api: "Spring Boot (Java)",
  ui: "MUI",
  crate: "shop",
  package: "shop",
  slug: "shop",
};

/** What a copy of the Java template reads as, after something was done to it. */
const readAfter = async (change: (root: string) => Promise<void>) => {
  const directory = await mkdtemp(join(tmpdir(), "formation-wrapper-"));

  try {
    const root = join(directory, "template");

    await cp(OURS, root, { recursive: true });
    await change(root);
    return await readTemplate(root, variables, {});
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

const said = (read: Awaited<ReturnType<typeof readAfter>>): string =>
  read.diagnostics.map(({ message }) => message).join("\n");

describe("the Gradle Wrapper's jar", () => {
  it("is let through where it is the one Gradle published, as its own bytes", async () => {
    const read = await readAfter(() => Promise.resolve());
    const bytes = await readFile(join(OURS, "base", WRAPPER_JAR));

    if (read.kind === "failed") throw new Error(said(read));

    const jar = read.value.find(({ path }) => path === WRAPPER_JAR);

    expect(isWrapperJar(bytes)).toBe(true);
    expect(Buffer.from(jar?.content ?? "", "base64").equals(bytes)).toBe(true);
  });

  it("is refused where one byte of it is another", async () => {
    const read = await readAfter(async (root) => {
      const path = join(root, "base", WRAPPER_JAR);
      const bytes = await readFile(path);

      await writeFile(
        path,
        bytes.map((byte, at) => (at === bytes.length - 1 ? byte ^ 1 : byte)),
      );
    });

    expect(read.kind).toBe("failed");
    expect(said(read)).toContain(WRAPPER_JAR);
  });

  it("is refused where it is text, which every other file has to be", async () => {
    const read = await readAfter((root) =>
      writeFile(join(root, "base", WRAPPER_JAR), "not a jar\n"),
    );

    expect(read.kind).toBe("failed");
  });

  it("is refused anywhere but where Gradle has it", async () => {
    const read = await readAfter((root) =>
      cp(join(root, "base", WRAPPER_JAR), join(root, "base", "libs.jar")),
    );

    expect(read.kind).toBe("failed");
    expect(said(read)).toContain("libs.jar");
  });

  // What writes a project decodes a file at any path that ends as the wrapper's
  // does. So a layer may hold no file there but the one that was held to its hash:
  // text that is a jar in base64 would be written as that jar, unread by anybody.
  it.each(["tools", "a/b"])(
    "is refused under %s, where it would be written as bytes nobody held to a hash",
    async (folder) => {
      const read = await readAfter(async (root) => {
        const bytes = await readFile(join(root, "base", WRAPPER_JAR));
        const nested = join(root, "base", folder, WRAPPER_JAR);

        await mkdir(dirname(nested), { recursive: true });
        await writeFile(nested, bytes.toString("base64"));
      });

      expect(read.kind).toBe("failed");
      expect(said(read)).toContain(`${folder}/${WRAPPER_JAR}`);
    },
  );

  it("is the one path that is read as bytes, however the path is spelled", () => {
    [
      WRAPPER_JAR,
      `C:\\shop\\${WRAPPER_JAR.replaceAll("/", "\\")}`,
      `/srv/shop/${WRAPPER_JAR}`,
    ].forEach((path) => expect(encodingOf(path)).toBe("base64"));
    ["gradlew", "x/gradle-wrapper.jar", `not${WRAPPER_JAR}`, `${WRAPPER_JAR}.txt`].forEach((path) =>
      expect(encodingOf(path)).toBe("utf8"),
    );
  });
});

// The jar is a small program that downloads Gradle and runs it. Which Gradle,
// and the hash it is held to, is a file beside it.
describe("what the Gradle Wrapper is told to fetch", () => {
  const rewritten = (change: (text: string) => string) =>
    readAfter(async (root) => {
      const path = join(root, "base", WRAPPER_PROPERTIES);

      await writeFile(path, change(await readFile(path, "utf8")));
    });

  it("is let through as the template has it", async () => {
    const read = await rewritten((text) => text);

    expect(said(read)).toBe("");
    expect(read.kind).toBe("ok");
  });

  it.each([
    [
      "from another host",
      /^distributionUrl=.*$/m,
      "distributionUrl=https\\://example.com/gradle-9.9.4-bin.zip",
    ],
    [
      "from a host that only begins as Gradle's does",
      /^distributionUrl=.*$/m,
      "distributionUrl=https\\://services.gradle.org.example.com/distributions/gradle-9.9.4-bin.zip",
    ],
    ["over plain HTTP", /^distributionUrl=https/m, "distributionUrl=http"],
    ["with no hash to hold it to", /^distributionSha256Sum=.*\n/m, ""],
    ["with a hash that is empty", /^distributionSha256Sum=.*$/m, "distributionSha256Sum="],
    [
      "with a second address after the first",
      /^(distributionUrl=.*)$/m,
      "$1\ndistributionUrl=https\\://example.com/x.zip",
    ],
  ])("is refused %s", async (_said, from, to) => {
    const read = await rewritten((text) => {
      const changed = text.replace(from, to);

      expect(changed).not.toBe(text);
      return changed;
    });

    expect(read.kind).toBe("failed");
    expect(said(read)).toContain(WRAPPER_PROPERTIES);
  });
});
