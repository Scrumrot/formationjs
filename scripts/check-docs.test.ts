import { describe, expect, it } from "vitest";

import {
  accepted,
  codeOf,
  commandsFindings,
  commandsPage,
  fingerprint,
  invocationsIn,
  linkFindings,
  mentionFindings,
  sectionOf,
  sourceFindings,
  tableFindings,
  tablesOf,
} from "./check-docs.mjs";

// `check-docs.mjs` is what says a page of the site has fallen behind, and a
// check that finds nothing looks exactly like a check that works. The site's
// own pages pass it, so they cannot show that it would ever fail. Each thing
// it is meant to catch is planted here, in a page made for the purpose.

const described = {
  version: "9.9.9",
  commands: [
    {
      name: "generate",
      options: [
        {
          flag: "--state",
          choices: [
            { id: "zustand", status: "available" },
            { id: "formik", status: "planned" },
          ],
        },
        { flag: "--out" },
      ],
    },
    {
      name: "create",
      options: [
        {
          flag: "--template",
          choices: [
            { id: "service", status: "available" },
            { id: "fullstack", status: "available" },
          ],
        },
      ],
    },
  ],
};

const helpOf = (command: string): string => `Usage: formation ${command}\n`;

const whats = (findings: readonly { what: string }[]): readonly string[] =>
  findings.map(({ what }) => what);

describe("the commands page", () => {
  it("is the tool's help, command by command, in the tool's order", () => {
    const page = commandsPage(described, helpOf);

    expect(page).toContain("version 9.9.9");
    expect(page.indexOf("## `formation`")).toBeLessThan(page.indexOf("## `formation generate`"));
    expect(page.indexOf("## `formation generate`")).toBeLessThan(
      page.indexOf("## `formation create`"),
    );
    expect(page).toContain("```text\nUsage: formation create\n```");
  });

  it("is found out when the help has moved on, and when it was never written", () => {
    const page = commandsPage(described, helpOf);

    expect(commandsFindings(described, helpOf, page)).toEqual([]);
    // A checkout on Windows may hand the page over with carriage returns.
    expect(commandsFindings(described, helpOf, page.replaceAll("\n", "\r\n"))).toEqual([]);
    expect(
      commandsFindings(described, (command) => `${helpOf(command)}  --new\n`, page),
    ).toHaveLength(1);
    expect(commandsFindings(described, helpOf, undefined)).toHaveLength(1);
  });
});

describe("the tables of values", () => {
  const table = (rows: readonly string[]): string =>
    ["Some prose.", "", "| `--state` | Status |", "| --- | --- |", ...rows, "", "More prose."].join(
      "\n",
    );
  const templates =
    "| `--template` | What |\n| --- | --- |\n| `service` (default) | a |\n| `fullstack` | b |\n";

  it("reads a table as its heading row and its rows", () => {
    expect(tablesOf(table(["| `zustand` | available |"]))).toEqual([
      { header: ["`--state`", "Status"], rows: [["`zustand`", "available"]] },
    ]);
  });

  it("passes tables that say what the registry says", () => {
    expect(
      tableFindings(described, {
        "stacks.md": table(["| `zustand` | available |", "| `formik` | planned |"]),
        "templates.md": templates,
      }),
    ).toEqual([]);
  });

  it("finds a value that is missing, one to remove and one whose status is out of date", () => {
    const found = whats(
      tableFindings(described, {
        "stacks.md": table(["| `zustand` | planned |", "| `redux` | available |"]),
        "templates.md": templates,
      }),
    );

    expect(found).toHaveLength(3);
    expect(found.join("\n")).toMatch(/`redux`, which --state does not take/);
    expect(found.join("\n")).toMatch(/`zustand` is planned, and --state has it available/);
    expect(found.join("\n")).toMatch(/without `formik`/);
  });

  it("finds a flag with values and no table anywhere", () => {
    expect(
      whats(
        tableFindings(described, {
          "stacks.md": table(["| `zustand` | available |", "| `formik` | planned |"]),
        }),
      ),
    ).toEqual([expect.stringMatching(/no table is headed `--template`/)]);
  });

  it("leaves a table alone that is not headed by a flag", () => {
    expect(
      tableFindings(described, {
        "stacks.md": `${table(["| `zustand` | available |", "| `formik` | planned |"])}\n\n${templates}\n\n| Request | Answers |\n| --- | --- |\n| \`GET /\` | 200 |\n`,
      }),
    ).toEqual([]);
  });
});

describe("the commands and flags a page mentions", () => {
  const page = (body: string): readonly string[] =>
    whats(mentionFindings(described, "guide.md", body));

  it("reads code from fenced blocks and from spans, joining a line that is carried on", () => {
    expect(
      codeOf(
        "Run `formation generate` now.\n\n```bash\nformation create app \\\n  --template service\nls\n```\n",
      ),
    ).toEqual(["formation create app --template service", "ls", "formation generate"]);
  });

  it("knows a command however it is started", () => {
    expect(invocationsIn("$ npx formation generate a.json --state zustand # a form")).toEqual([
      { command: "generate", rest: ["a.json", "--state", "zustand"] },
    ]);
    expect(invocationsIn("npm create formation@latest my-app -- --template fullstack")).toEqual([
      { command: "create", rest: ["my-app", "--", "--template", "fullstack"] },
    ]);
    // The spelling the pages show. Unknown, it was no command at all, and a
    // flag of it that no release has would have been passed without a word.
    expect(invocationsIn("npx create-formation@latest my-app --template fullstack")).toEqual([
      { command: "create", rest: ["my-app", "--template", "fullstack"] },
    ]);
    expect(invocationsIn("npx create-formation my-api --dry-run")).toEqual([
      { command: "create", rest: ["my-api", "--dry-run"] },
    ]);
    expect(invocationsIn("cd app && formation generate a.json")).toEqual([
      { command: "generate", rest: ["a.json"] },
    ]);
    expect(invocationsIn("docker compose up --build")).toEqual([]);
  });

  it("passes what the tool has", () => {
    expect(
      page(
        "`formation generate a.json --state zustand --out src`, `formation --help`, `formation <command>`,\n" +
          "`--state formik`, `--out <dir>`, `--template ./templates/api` and `docker compose up --build`.\n\n" +
          "```bash\nnpm create formation@latest my-app -- --template fullstack\ndocker compose down --volumes\n```\n",
      ),
    ).toEqual([]);
  });

  it("finds a command the tool does not have", () => {
    expect(page("Run `formation deploy`.")).toEqual([expect.stringMatching(/no command `deploy`/)]);
  });

  it("finds a flag the command does not take, though another command does", () => {
    expect(page("```bash\nformation generate a.json --template service\n```\n")).toEqual([
      expect.stringMatching(/`formation generate` takes no `--template`/),
    ]);
  });

  it("finds a value the flag does not take", () => {
    expect(page("`formation create app --template monolith` and `--state=redux`")).toEqual([
      expect.stringMatching(/`--template` of `formation create` takes no `monolith`/),
      expect.stringMatching(/`--state` takes no `redux`/),
    ]);
  });

  it("finds a flag standing by itself that no command takes", () => {
    expect(page("Pass `--fast`.")).toEqual([expect.stringMatching(/takes `--fast`/)]);
  });
});

describe("what a page was written from", () => {
  const readme = [
    "# Title",
    "",
    "## Use it",
    "",
    "```bash",
    "# not a heading: a comment in a shell",
    "formation generate",
    "```",
    "",
    "### A part of it",
    "",
    "Inside.",
    "",
    "## What you get",
    "",
    "Files.",
  ].join("\n");
  const read = (path: string): string | undefined => (path === "README.md" ? readme : undefined);

  it("takes a section down to the next heading no deeper than its own", () => {
    expect(sectionOf(readme, "Use it")).toBe(
      readme.slice(readme.indexOf("## Use it"), readme.indexOf("## What you get") - 1),
    );
    expect(sectionOf(readme, "A part of it")).toBe("### A part of it\n\nInside.\n");
    expect(sectionOf(readme, "What you get")).toBe("## What you get\n\nFiles.");
    expect(sectionOf(readme, "not a heading: a comment in a shell")).toBeUndefined();
    expect(sectionOf(readme, "Gone")).toBeUndefined();
  });

  it("passes a page whose sources are as they were", () => {
    const ledger = accepted(
      { "forms.md": { "README.md#Use it": "", "README.md": "" }, "index.mdx": {} },
      ["forms.md"],
      read,
    );

    expect(ledger["forms.md"]?.["README.md#Use it"]).toBe(
      fingerprint(sectionOf(readme, "Use it") ?? ""),
    );
    expect(sourceFindings(ledger, ["forms.md", "index.mdx"], read)).toEqual([]);
  });

  it("finds a page whose source has changed, and only that page", () => {
    const ledger = accepted(
      { "forms.md": { "README.md#Use it": "" }, "files.md": { "README.md#What you get": "" } },
      ["forms.md", "files.md"],
      read,
    );
    const later = (path: string): string | undefined =>
      read(path)?.replace("Inside.", "Inside, and more.");

    expect(sourceFindings(ledger, ["forms.md", "files.md"], later)).toEqual([
      {
        check: "sources",
        where: "forms.md",
        what: expect.stringMatching(/README.md#Use it, which has changed since/),
      },
    ]);
  });

  it("finds a source that is gone: the file, or the heading", () => {
    expect(
      whats(sourceFindings({ "a.md": { "GONE.md": "x", "README.md#Gone": "x" } }, ["a.md"], read)),
    ).toEqual([
      expect.stringMatching(/GONE.md is not there/),
      expect.stringMatching(/no heading "Gone"/),
    ]);
  });

  it("finds a page nobody named the sources of, and an entry for a page that is no more", () => {
    expect(whats(sourceFindings({ "old.md": {} }, ["new.md"], read))).toEqual([
      expect.stringMatching(/is not in site\/sources.json/),
      expect.stringMatching(/is not a page any more/),
    ]);
  });

  it("does not take a missing source as read", () => {
    expect(accepted({ "a.md": { "GONE.md": "kept" } }, ["a.md"], read)).toEqual({
      "a.md": { "GONE.md": "kept" },
    });
  });

  it("takes as read only the pages it is given", () => {
    expect(
      accepted({ "a.md": { "README.md": "old" }, "b.md": { "README.md": "old" } }, ["a.md"], read),
    ).toEqual({
      "a.md": { "README.md": fingerprint(readme) },
      "b.md": { "README.md": "old" },
    });
  });
});

describe("links", () => {
  const repository = "https://github.com/example/tool";
  const built = {
    "index.html":
      '<a href="/docs/guides/forms/#state">a</a> <a href="/docs/_astro/site.css">b</a> <a href="#top">c</a> <h1 id="top">t</h1>',
    "guides/forms/index.html":
      '<h2 id="state">State</h2> <a href="/docs/">home</a> <a href="https://example.com/x">out</a>',
  };
  const found = (pages: Readonly<Record<string, string>>): readonly string[] =>
    whats(
      linkFindings(
        pages,
        "/docs",
        (path) => path === "_astro/site.css",
        repository,
        (path) => path === "docs/plan.md",
      ),
    );

  it("passes links that lead somewhere", () => {
    expect(found(built)).toEqual([]);
    expect(
      found({ "index.html": `<a href="${repository}/blob/main/docs/plan.md">plan</a>` }),
    ).toEqual([]);
  });

  it("finds a page that is not there, an anchor that is not, and a file the repository does not have", () => {
    expect(
      found({
        ...built,
        "bad/index.html":
          `<a href="/docs/guides/tables/">a</a> <a href="/docs/guides/forms/#gone">b</a> <a href="#nowhere">c</a> ` +
          `<a href="/docs/_astro/gone.css">d</a> <a href="${repository}/blob/main/docs/gone.md#x">e</a>`,
      }),
    ).toEqual([
      expect.stringMatching(/guides\/tables\/, and the site has no such page/),
      expect.stringMatching(/#gone, and that page has nothing with the id "gone"/),
      expect.stringMatching(/#nowhere, and that page has nothing with the id "nowhere"/),
      expect.stringMatching(/gone.css, and the site has no such page/),
      expect.stringMatching(/the repository has no docs\/gone.md/),
    ]);
  });
});
