import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, onTestFinished, vi } from "vitest";

// `scripts/dev.mjs`, which the web app's part gives every project that has an
// app: `npm run dev`. It starts the project's scripts side by side and, when
// one of them ends by itself, stops the rest and ends with that one's code.
//
// What it stops is the thing to hold. A script is not one process: it is a
// shell, npm, a shell of npm's, whatever the script names, and the server
// that started under that (`cargo run` builds a program and runs it; `tsx
// watch` runs the server it watches). The script once ended the first of
// those and left the rest. On Windows the program left running holds its own
// file, and the next `cargo build` cannot write it.
//
// So the script itself is run here, as it is written, over scripts that
// stand in for a project's: one that starts a program under itself and waits,
// as a build tool does, and one that ends by itself once that program is up.
// Nothing of a real project is started, and nothing listens anywhere.

/** Where the part keeps its layers. */
const PART = fileURLToPath(new URL("../parts/web-app/", import.meta.url));

/** The script, in each layer that has one: a layer's file replaces the base's whole. */
const SCRIPTS = {
  none: join(PART, "base", "scripts", "dev.mjs"),
  oidc: join(PART, "auth", "oidc", "scripts", "dev.mjs"),
  "client-certificate": join(PART, "auth", "client-certificate", "scripts", "dev.mjs"),
} as const;

type Way = keyof typeof SCRIPTS;

const WAYS = Object.keys(SCRIPTS) as readonly Way[];

/** Stands in for a build tool: says which process it is, starts the program under itself, and waits for it. */
const BUILDS = `import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

appendFileSync(process.env.STARTED, \`builder \${process.pid}\\n\`);
spawn(process.execPath, ["stays.mjs"], { stdio: "inherit" }).on("exit", (code) =>
  process.exit(code ?? 0),
);
`;

/**
 * Stands in for a server: says which process it is, under the name it was
 * started with or as the program, and stays until it is ended.
 */
const STAYS = `import { appendFileSync } from "node:fs";

appendFileSync(process.env.STARTED, \`\${process.argv[2] ?? "program"} \${process.pid}\\n\`);
setInterval(() => undefined, 1000);
`;

/**
 * Stands in for a script that ends by itself: with 3, once the program under
 * the builder is up, and the provider too where a test waits for that one.
 */
const ENDS = `import { existsSync, readFileSync } from "node:fs";

setInterval(() => {
  const up = existsSync(process.env.STARTED) ? readFileSync(process.env.STARTED, "utf8") : "";

  if (["program", ...(process.env.ALSO ? [process.env.ALSO] : [])].every((name) => up.includes(name + " "))) {
    process.exit(3);
  }
}, 100);
`;

/** The scripts a project's manifest gives the dev script to start, each a stand-in. */
const MANIFEST = {
  name: "dev-script-test",
  private: true,
  type: "module",
  scripts: {
    // Through `cd` and `&&`, as the Rust whole app's is (`cd .. && cargo
    // run`): one more shell between npm and the program.
    "dev:api": "cd . && node builds.mjs",
    "dev:web": "node ends.mjs",
    // Only the script that checks tokens starts this one. Under a name of
    // its own: the script that ends waits for the program, and not for this.
    "dev:identity": "node stays.mjs provider",
  },
};

/** Whether a process is still there, asked of the system. */
const running = (pid: number): boolean => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

type Started = Readonly<{ what: string; pid: number }>;

/** What the stand-ins said they were: a name and a process, a line each. */
const started = (file: string): readonly Started[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => {
          const [what = "", pid = ""] = line.split(" ");

          return { what, pid: Number(pid) };
        })
    : [];

/**
 * A project with nothing in it but the dev script of one layer and the
 * stand-ins, in a folder of its own, gone when the test is. Answers with the
 * folder and the file the stand-ins write themselves down in.
 */
const project = async (way: Way): Promise<Readonly<{ folder: string; file: string }>> => {
  const folder = await mkdtemp(join(tmpdir(), "dev-script-"));
  const file = join(folder, "started.txt");

  onTestFinished(async () => {
    // Whatever is still running is ended first, by the number it wrote: on a
    // system where the script leaves it (see below), and after an assertion
    // that failed.
    started(file)
      .filter(({ pid }) => running(pid))
      .forEach(({ pid }) => {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // Ended in between.
        }
      });
    await rm(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  await mkdir(join(folder, "scripts"));
  await copyFile(SCRIPTS[way], join(folder, "scripts", "dev.mjs"));
  await writeFile(join(folder, "package.json"), JSON.stringify(MANIFEST));
  // Read by the script that goes by a certificate, for the roles to hand out.
  await writeFile(join(folder, "formation.config.json"), JSON.stringify({ resources: [] }));
  await writeFile(join(folder, "builds.mjs"), BUILDS);
  await writeFile(join(folder, "stays.mjs"), STAYS);
  await writeFile(join(folder, "ends.mjs"), ENDS);

  return { folder, file };
};

describe("npm run dev, as the web app's part writes it", () => {
  it.each(WAYS)(
    "ends with the code of a script that ended by itself, and on Windows leaves nothing it started running, created with --auth %s",
    async (way) => {
      const { folder, file } = await project(way);
      // A provider named in the shell is one the script starts none for.
      const { OIDC_ISSUER: _named, ...shell } = process.env;
      const script = spawn(process.execPath, [join("scripts", "dev.mjs")], {
        cwd: folder,
        env: { ...shell, STARTED: file },
        stdio: "ignore",
      });
      const code = await new Promise<number | null>((ended) => {
        script.once("exit", ended);
      });

      expect(code).toBe(3);

      // Both were up when the other script ended: it waited for the program.
      const all = started(file);

      expect(all.map(({ what }) => what)).toEqual(expect.arrayContaining(["builder", "program"]));

      // Everything under a script is ended with it where the system has a
      // command for that, which is Windows, and where a program left running
      // costs the next build. Elsewhere the script signals the first shell
      // and no more, and what is under it is not this test's to assert: it
      // is ended above, by hand, as the script's own comment says.
      if (process.platform === "win32") {
        await vi.waitFor(
          () => expect(all.filter(({ pid }) => running(pid)).map(({ what }) => what)).toEqual([]),
          { timeout: 15_000, interval: 200 },
        );
      }
    },
    90_000,
  );

  it("starts the provider that believes everybody where no other is named, and only there", async () => {
    const { OIDC_ISSUER: _named, ...shell } = process.env;
    const run = async (told: Readonly<Record<string, string>>): Promise<readonly string[]> => {
      const { folder, file } = await project("oidc");
      const script = spawn(process.execPath, [join("scripts", "dev.mjs")], {
        cwd: folder,
        env: { ...shell, ...told, STARTED: file },
        stdio: "ignore",
      });

      expect(
        await new Promise<number | null>((ended) => {
          script.once("exit", ended);
        }),
      ).toBe(3);

      return started(file).map(({ what }) => what);
    };

    expect(await run({ ALSO: "provider" })).toContain("provider");
    expect(await run({ OIDC_ISSUER: "https://login.example.com" })).not.toContain("provider");
  }, 120_000);

  it("gives whoever is developing every role a rule names, who may make a move among them", async () => {
    const { folder, file } = await project("client-certificate");
    const { CLIENT_CERT_ROLES: _roles, DEV_CLIENT_SUBJECT: _subject, ...shell } = process.env;

    await writeFile(
      join(folder, "formation.config.json"),
      JSON.stringify({
        resources: [
          { access: { read: "signed-in", write: ["editor"] }, moves: { approved: ["approver"] } },
          { schema: "schemas/open.json" },
        ],
      }),
    );
    // In place of the service: what it would have been told, written down.
    await writeFile(
      join(folder, "builds.mjs"),
      'import { writeFileSync } from "node:fs";\nwriteFileSync("told.json", process.env.CLIENT_CERT_ROLES);\n',
    );

    const script = spawn(process.execPath, [join("scripts", "dev.mjs")], {
      cwd: folder,
      env: { ...shell, STARTED: file },
      stdio: "ignore",
    });

    await new Promise((ended) => {
      script.once("exit", ended);
    });

    expect(
      Object.values(
        JSON.parse(await readFile(join(folder, "told.json"), "utf8")) as Readonly<
          Record<string, readonly string[]>
        >,
      ),
    ).toEqual([["editor", "approver"]]);
  }, 60_000);

  it("stops a script the same way in every layer", async () => {
    // From the comment that says what stopping is to the line that does it:
    // one text, in three files that replace each other whole.
    const stopping = async (way: Way): Promise<string> =>
      /\/\/ Stopping a script is stopping everything it started\.[^]*?\.forEach\(stopped\);\n/.exec(
        await readFile(SCRIPTS[way], "utf8"),
      )?.[0] ?? "";
    const [open, ...others] = await Promise.all(WAYS.map(stopping));

    expect(open).toContain('spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]');
    expect(others).toEqual([open, open]);
  });

  it("says of running the service alone what is so where it asks who is calling", async () => {
    // The service of a project that asks does not start by itself: it has
    // to be told how to find out, which is what this script does for it.
    const [open, tokens, certificate] = await Promise.all(
      WAYS.map((way) => readFile(SCRIPTS[way], "utf8")),
    );

    expect(open).toContain("(`dev:api`, `dev:web`) and can be run alone.");
    // Each still says which of its scripts can be: all but that one.
    expect(tokens).not.toContain("`dev:web`) and can be run alone.");
    expect(tokens).toContain("The provider and the app can be run alone.");
    expect(tokens).toContain("without them it does\n// not start, and says which it missed.");
    expect(certificate).not.toContain("`dev:web`) and can be\n// run alone.");
    expect(certificate).toContain("The app\n// can be run alone.");
    expect(certificate).toContain(
      "without `CLIENT_CERT_SUBJECT_HEADER` it does not\n// start, and says so.",
    );
  });
});
