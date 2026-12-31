import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { templateIds, templates } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, paths, run, statuses } from "./project.test-kit.js";
import { themeAs } from "./theme.js";
import { executeUpgrade } from "./upgrade.js";

// `formation create --tests playwright`: a browser's own run of a created app.
// Which templates take it and what every other is told, that a project without
// it is what it was, and that an upgrade knows a project has it. That the run
// itself passes, and notices what it is for, is the full-stack golden app's
// (`scripts/golden-app.mjs`, `browserFaults`), and for a Rust one
// `scripts/golden-app-rust-browser.mjs`'s.
//
// One of the files `project.ts` is tested in: see `project.test-kit.ts`.

const ASKED = { ...create, template: "fullstack", tests: "playwright" } as const;

const recordIn = async (root: string): Promise<Readonly<Record<string, unknown>>> =>
  (
    JSON.parse(await readFile(join(root, ".formation", "manifest.json"), "utf8")) as Readonly<{
      template: Readonly<Record<string, unknown>>;
    }>
  ).template;

describe("create --tests", () => {
  it("writes the browser's run, puts it on record, and leaves a sync nothing to do", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate("shop", ASKED, directory);
      const root = join(directory, "shop");

      expect(errors(created)).toEqual([]);
      expect(paths(created)).toEqual(
        expect.arrayContaining(["playwright.config.ts", "test/browser/app.spec.ts"]),
      );
      expect((await recordIn(root))["tests"]).toBe("playwright");
      // No key of the config: a sync writes none of these files, and a key
      // would say that it does.
      expect(await readFile(join(root, "formation.config.json"), "utf8")).not.toMatch(
        /tests|playwright/,
      );

      const synced = await executeSync(run, root);

      expect(errors(synced)).toEqual([]);
      expect(statuses(synced)).toEqual(["unchanged"]);
    }));

  it("makes the project it made before there was a flag, where none is asked for", () =>
    inDirectory(async (directory) => {
      const without = await executeCreate("shop", { ...create, template: "fullstack" }, directory);
      const none = await executeCreate(
        "other",
        { ...create, template: "fullstack", tests: "none", name: "shop" },
        directory,
      );

      expect(none.files).toEqual(without.files);
      // The record too: it is a file of the project, and one a person commits.
      expect(await recordIn(join(directory, "shop"))).not.toHaveProperty("tests");
      expect(await recordIn(join(directory, "other"))).not.toHaveProperty("tests");
    }));

  it("refuses it of every template that has no such run, and says which have", () =>
    inDirectory(async (directory) => {
      const others = templateIds.filter((id) => templates[id].options.tests === undefined);
      const refused = await Promise.all(
        others.map((template) =>
          executeCreate("shop", { ...ASKED, template, dryRun: true }, directory),
        ),
      );

      expect(others).toEqual(["service", "rust-service", "spring-service"]);
      expect(
        refused.map((result) => errors(result).map(({ code, message }) => `${code}: ${message}`)),
      ).toEqual(
        others.map((id) => [
          `stack/incompatible: --tests is what runs a project's app in a browser, and the ${id} template has no such run. Leave --tests out, or create from a template that has one: fullstack, rust-fullstack, rust-fullstack-single.`,
        ]),
      );
    }));

  it.each(["rust-fullstack", "rust-fullstack-single"])(
    "writes it into the app's own package of a crate, for %s, and a sync leaves it alone",
    (template) =>
      inDirectory(async (directory) => {
        const created = await executeCreate("shop", { ...ASKED, template }, directory);
        const root = join(directory, "shop");
        const inRun = paths(created).filter((path) => path.includes("test/browser/"));

        expect(errors(created)).toEqual([]);
        expect(inRun.length).toBeGreaterThan(10);
        expect(inRun.filter((path) => !path.startsWith("web/test/browser/"))).toEqual([]);
        expect(paths(created)).toContain("web/playwright.config.ts");
        expect(await recordIn(root)).toMatchObject({ tests: "playwright", cli: ASKED.cli });

        const synced = await executeSync(run, root);

        expect(errors(synced)).toEqual([]);
        expect(statuses(synced)).toEqual(["unchanged"]);
      }),
  );

  it("takes none for any template, as what leaving it out means", () =>
    inDirectory(async (directory) => {
      const created = await executeCreate(
        "shop",
        { ...create, tests: "none", dryRun: true },
        directory,
      );

      expect(errors(created)).toEqual([]);
    }));

  it("takes it however the project asks who is calling, with the run for that way", () =>
    inDirectory(async (directory) => {
      const created = await Promise.all(
        ["oidc", "client-certificate"].map((auth) =>
          executeCreate("shop", { ...ASKED, auth, dryRun: true }, directory),
        ),
      );

      expect(created.map((result) => errors(result))).toEqual([[], []]);
      expect(
        created.map((result) =>
          paths(result).filter((path) =>
            [
              "test/browser/signing-in.spec.ts",
              "test/browser/certificate.spec.ts",
              "test/browser/app.spec.ts",
            ].includes(path),
          ),
        ),
      ).toEqual([
        expect.arrayContaining(["test/browser/app.spec.ts", "test/browser/signing-in.spec.ts"]),
        expect.arrayContaining(["test/browser/app.spec.ts", "test/browser/certificate.spec.ts"]),
      ]);
    }));

  it("says what the template offers, asked for a runner it has no files for", () =>
    inDirectory(async (directory) => {
      const refused = await executeCreate(
        "shop",
        { ...ASKED, tests: "vitest", dryRun: true },
        directory,
      );

      expect(errors(refused)[0]?.message).toBe(
        'The fullstack template does not offer --tests "vitest". It offers: none, playwright.',
      );
    }));
});

describe("upgrading a project that has a browser's run", () => {
  it("keeps its files, and says so again in the record", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", ASKED, directory);

      const root = join(directory, "shop");
      const upgraded = await executeUpgrade(run, root);

      // Read as a project with none, the run would find its browser tests
      // gone from the template and take them for files it had dropped.
      expect(errors(upgraded)).toEqual([]);
      expect(statuses(upgraded)).toEqual(["unchanged"]);
      expect(await readFile(join(root, "playwright.config.ts"), "utf8")).toContain("defineConfig");
      expect((await recordIn(root))["tests"]).toBe("playwright");
    }));

  it("gives a project created without it none", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", { ...create, template: "fullstack" }, directory);

      const root = join(directory, "shop");
      const upgraded = await executeUpgrade(run, root);

      expect(errors(upgraded)).toEqual([]);
      expect(statuses(upgraded)).toEqual(["unchanged"]);
      expect(await recordIn(root)).not.toHaveProperty("tests");
    }));
});

describe("the theme a browser's run is drawn with", () => {
  const { web } = templates.fullstack.config;

  it("is the module the project has, with the mode changed and nothing else", async () => {
    if (web === undefined) throw new Error("the full-stack template has no web");

    await inDirectory(async (directory) => {
      await executeCreate("shop", ASKED, directory);

      const written = themeAs(web, "light");
      const both = themeAs({ ...web, theme: { ...web.theme, primary: "#0b57d0" } }, "system");

      // Formatted on its way into the project, and otherwise the same text.
      expect(
        (await readFile(join(directory, "shop", written?.path ?? ""), "utf8")).replace(/\s+/g, ""),
      ).toContain((written?.content ?? "-").trim().replace(/\s+/g, ""));
      expect(both?.path).toBe(written?.path);
      expect(both?.content).not.toBe(written?.content);
      expect(both?.content).toContain("#0b57d0");
    });
  });

  it("is none where the config states no theme", () => {
    expect(themeAs({ ui: "mui", app: "src/web/pages.tsx" }, "system")).toBeUndefined();
  });
});
