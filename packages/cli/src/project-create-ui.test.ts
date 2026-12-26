import { execFileSync } from "node:child_process";
import { readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { templateIds, templates } from "@formationjs/project";
import { describe, expect, it } from "vitest";

import { executeCreate, executeSync } from "./project.js";
import { create, errors, inDirectory, paths, run, statuses } from "./project.test-kit.js";
import { executeUpgrade } from "./upgrade.js";

// `formation create --ui`: what a created app is drawn with. Which templates
// take it and what each other is told, that a project without it is what it
// was, that nothing of the other kit is in one that asks for shadcn, and that
// `sync` and `upgrade` know which was chosen. What it looks like is the
// golden app's (`examples/golden-app-fullstack-shadcn`).
//
// One of the files `project.ts` is tested in: see `project.test-kit.ts`.

const ASKED = { ...create, template: "fullstack", ui: "shadcn" } as const;
const OFFERING = templateIds.filter((id) => templates[id].options.ui !== undefined);

/** Where a template's web app is: a Rust project has it in a folder of its own. */
const webOf = (template: string): string => (template.startsWith("rust-") ? "web/" : "");

const configIn = async (root: string): Promise<Readonly<{ web: Readonly<{ ui: string }> }>> =>
  JSON.parse(await readFile(join(root, "formation.config.json"), "utf8")) as Readonly<{
    web: Readonly<{ ui: string }>;
  }>;

const RECORD = ".formation/manifest.json";

/** What a project's record says of the template that made it. */
const recordIn = async (root: string): Promise<Readonly<Record<string, unknown>>> =>
  (
    JSON.parse(await readFile(join(root, RECORD), "utf8")) as Readonly<{
      template: Readonly<Record<string, unknown>>;
    }>
  ).template;

/** The config's kit changed by hand, which is all somebody does who takes the key for a switch. */
const nameKit = async (root: string, ui: string): Promise<void> => {
  const config = await configIn(root);

  await writeFile(
    join(root, "formation.config.json"),
    `${JSON.stringify({ ...config, web: { ...config.web, ui } }, null, 2)}\n`,
  );
};

/** A file of the project as it is, or nothing where there is none. */
const textIn = (root: string, path: string): Promise<string | undefined> =>
  readFile(join(root, path), "utf8").catch(() => undefined);

/** The app round the pages, its stylesheet and what they are drawn with: what no change of the key reaches. */
const FRAME = ["package.json", "vite.config.ts", "src/web/App.tsx", "src/web/main.tsx"];
const KITS_OWN = ["src/web/styles.css", "src/components/ui/button.tsx", "components.json"];

const messages = (result: Awaited<ReturnType<typeof executeUpgrade>>): readonly string[] =>
  result.diagnostics.map(({ message }) => message);

describe("create --ui", () => {
  it("is offered by every template that has a web app, and by no other", () => {
    expect(OFFERING).toEqual(templateIds.filter((id) => templates[id].config.web !== undefined));
    expect(OFFERING.map((id) => templates[id].options.ui)).toEqual(
      OFFERING.map(() => ["mui", "shadcn"]),
    );
  });

  it.each(OFFERING)(
    "gives a %s project an app of the kit's, with nothing of the other's in it, and leaves a sync nothing to do",
    (template) =>
      inDirectory(async (directory) => {
        const created = await executeCreate("shop", { ...ASKED, template }, directory);
        const root = join(directory, "shop");
        const web = webOf(template);

        expect(errors(created)).toEqual([]);
        expect(paths(created)).toEqual(
          expect.arrayContaining(
            ["components.json", "src/components/ui/button.tsx", "src/web/styles.css"].map(
              (path) => `${web}${path}`,
            ),
          ),
        );
        expect((await configIn(root)).web.ui).toBe("shadcn");

        // No package of the other kit's, no import of one and no word of it.
        const said = await Promise.all(
          paths(created)
            .filter((path) => !path.endsWith("README.md"))
            .map(async (path) => [path, await readFile(join(root, path), "utf8")] as const),
        );

        expect(said.filter(([, text]) => /@mui|@emotion/.test(text)).map(([path]) => path)).toEqual(
          [],
        );
        // Every component is there already, so there is none to be sent for.
        expect((created.next ?? []).filter((line) => line.includes("shadcn"))).toEqual([]);

        const synced = await executeSync(run, root);

        expect(errors(synced)).toEqual([]);
        expect(statuses(synced)).toEqual(["unchanged"]);
      }),
  );

  it("makes the project it made before there was a flag, where MUI is asked for by name", () =>
    inDirectory(async (directory) => {
      const without = await executeCreate("shop", { ...create, template: "fullstack" }, directory);
      const named = await executeCreate(
        "other",
        { ...create, template: "fullstack", ui: "mui", name: "shop" },
        directory,
      );

      expect(named.files).toEqual(without.files);
      // Nor is there a word of it on record, where one with none is MUI.
      expect(await recordIn(join(directory, "other"))).not.toHaveProperty("ui");
      expect(await textIn(join(directory, "other"), RECORD)).toBe(
        await textIn(join(directory, "shop"), RECORD),
      );
      expect((await configIn(join(directory, "shop"))).web.ui).toBe("mui");
    }));

  it("refuses it of a template with no web app, and says which have one", () =>
    inDirectory(async (directory) => {
      const others = templateIds.filter((id) => !OFFERING.includes(id));
      const refused = await Promise.all(
        others.map((template) =>
          executeCreate("shop", { ...ASKED, template, dryRun: true }, directory),
        ),
      );

      expect(others.length).toBeGreaterThan(0);
      expect(
        refused.map((result) => errors(result).map(({ code, message }) => `${code}: ${message}`)),
      ).toEqual(
        others.map((id) => [
          `stack/incompatible: --ui is what draws a project's app, and the ${id} template has no web app. Leave --ui out, or create from a template that leaves it open: ${OFFERING.join(", ")}.`,
        ]),
      );
    }));

  it("says what the template offers, asked for a kit it has no files for", () =>
    inDirectory(async (directory) => {
      const refused = await executeCreate(
        "shop",
        { ...ASKED, ui: "mantine", dryRun: true },
        directory,
      );

      expect(errors(refused)[0]?.message).toBe(
        'The fullstack template does not offer --ui "mantine". It offers: mui, shadcn.',
      );
    }));

  it("names only the component that is gone, to a project that has the others", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", ASKED, directory);

      const root = join(directory, "shop");

      await rm(join(root, "src/components/ui/table.tsx"));

      expect((await executeSync(run, root)).next).toEqual(["npx shadcn@latest add table"]);
    }));
});

describe("upgrading a project drawn with shadcn", () => {
  it("keeps the kit, by its record, and brings back nothing of the other", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", ASKED, directory);

      const root = join(directory, "shop");
      const before = await readdir(join(root, "src/components/ui"));
      const upgraded = await executeUpgrade(run, root);

      expect(errors(upgraded)).toEqual([]);
      expect(statuses(upgraded)).toEqual(["unchanged"]);
      expect(await readdir(join(root, "src/components/ui"))).toEqual(before);
      expect(await readFile(join(root, "package.json"), "utf8")).not.toMatch(/@mui|@emotion/);
      expect((await recordIn(root))["ui"]).toBe("shadcn");
      expect(messages(upgraded).join("\n")).not.toContain("was created with");
    }));

  it("keeps it where the config names the other by now, and says that it did", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", ASKED, directory);

      const root = join(directory, "shop");
      const held = [...FRAME, ...KITS_OWN];
      const before = await Promise.all(held.map((path) => textIn(root, path)));

      await nameKit(root, "mui@9");

      const upgraded = await executeUpgrade(run, root);

      expect(errors(upgraded)).toEqual([]);
      expect(await Promise.all(held.map((path) => textIn(root, path)))).toEqual(before);
      expect((await recordIn(root))["ui"]).toBe("shadcn");
      expect(messages(upgraded)).toContain(
        "formation.config.json names MUI, and this project was created with shadcn/ui: the template's files stay shadcn/ui's, and what is written from the config (the resources' components, and the app's theme) is MUI's.",
      );
    }));
});

describe("upgrading a project made with MUI whose config names shadcn by now", () => {
  it("leaves its frame, its stylesheet and its packages as they are, and says so in a line", () =>
    inDirectory(async (directory) => {
      await executeCreate("shop", { ...create, template: "fullstack" }, directory);

      const root = join(directory, "shop");
      const before = await Promise.all(FRAME.map((path) => textIn(root, path)));

      // A record with no kit in it, which is one made before there was a flag too.
      expect(await recordIn(root)).not.toHaveProperty("ui");
      await nameKit(root, "shadcn");

      const upgraded = await executeUpgrade(run, root);

      expect(errors(upgraded)).toEqual([]);
      // What is written from the config is the config's kit's, as a sync writes
      // it, and is all that changes.
      expect(
        upgraded.files
          .filter(({ status }) => status !== "unchanged")
          .filter(({ path }) => !path.startsWith("src/resources/") && path !== "src/web/theme.ts"),
      ).toEqual([]);
      expect(before.every((text) => text !== undefined)).toBe(true);
      expect(await Promise.all(FRAME.map((path) => textIn(root, path)))).toEqual(before);
      expect(await Promise.all(KITS_OWN.map((path) => textIn(root, path)))).toEqual(
        KITS_OWN.map(() => undefined),
      );
      expect(await recordIn(root)).not.toHaveProperty("ui");
      expect(messages(upgraded)).toEqual([
        "formation.config.json names shadcn/ui, and this project was created with MUI: the template's files stay MUI's, and what is written from the config (the resources' components, and the app's theme) is shadcn/ui's.",
      ]);
    }));

  it("prints a command with no --ui to make its first texts again, and one with it for a project that asked", () =>
    inDirectory(async (directory) => {
      const git = (root: string, ...args: readonly string[]): void => {
        execFileSync(
          "git",
          [
            ...["user.name=spec", "user.email=spec@example.test", "core.autocrlf=false"].flatMap(
              (held) => ["-c", held],
            ),
            ...args,
          ],
          { cwd: root, stdio: "pipe" },
        );
      };
      /**
       * A project whose first text of one file nobody has: its history starts
       * after it was edited, and its record says it was written otherwise, as
       * one of an older version does.
       */
      const printed = async (name: string, asked: object, named: string): Promise<string> => {
        await executeCreate(
          name,
          { ...create, template: "fullstack", version: "0.7.0", ...asked },
          directory,
        );

        const root = join(directory, name);
        const path = "src/web/App.tsx";
        const manifest = JSON.parse((await textIn(root, RECORD)) ?? "") as Readonly<{
          files: Readonly<Record<string, string>>;
        }>;

        await writeFile(
          join(root, RECORD),
          JSON.stringify({ ...manifest, files: { ...manifest.files, [path]: "0".repeat(64) } }),
        );
        await writeFile(join(root, path), `${await textIn(root, path)}// mine\n`);
        await nameKit(root, named);
        git(root, "init", "-q");
        git(root, "add", "-A");
        git(root, "commit", "-qm", "all of it");

        return messages(await executeUpgrade(run, root)).join("\n");
      };

      const plain = await printed("old", {}, "shadcn");
      const asked = await printed("new", { ui: "shadcn" }, "shadcn");

      expect(plain).toContain("create ../as-created --template fullstack");
      expect(plain).not.toContain("--ui");
      expect(asked).toMatch(/create \.\.\/as-created --template fullstack[^,]* --ui shadcn /);
    }));
});
