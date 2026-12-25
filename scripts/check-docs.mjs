// Whether the documentation site (site/) still says what is so, as far as a
// program can tell without understanding a sentence.
//
// The site's pages were written from two places: the released formation,
// which describes itself (`formation describe`, and every `--help`), and this
// repository's own documents (README.md, the templates' READMEs, the skill).
// A page goes wrong when either moves and the page does not. Nothing that
// reads prose is asked here whether a page is still true. What is asked is
// what can be answered exactly:
//
// - **The commands page** is what `--help` prints, so it is written from it
//   (`--write`) and compared with it. A new command, a new flag or a reworded
//   one fails until the page is written again.
// - **The tables of values** on the reference pages (what `--state` takes,
//   which templates there are) are held to the registry the tool prints: a
//   value it has and a table does not is missing, one a table has and it
//   does not is to be removed, and a status that differs is out of date.
// - **Every command and flag a page mentions** has to be one the tool has,
//   with a value it takes. A guide that still shows a flag a release dropped
//   fails here.
// - **Every page names what it was written from** (site/sources.json): files
//   of this repository, or one section of one. Each is kept with a
//   fingerprint of its text as it was when the page was last read against
//   it. When a source changes, its pages fail until somebody has read them
//   and said so (`--accept`). This cannot say what is wrong with a page,
//   only that what it was written from is no longer what it was. A page with
//   no entry fails too, so a new page says where it is from.
// - **Every link** on the built site leads to a page and an anchor that are
//   there, and every link to a file of this repository to a file that is.
//
// What is left is whether a sentence is right, and that is a reader's.
//
// It needs the site installed (`npm ci` in site/), since the tool it asks is
// the one the site documents: the release npm has, not this checkout. So it
// is run by the site's workflow (.github/workflows/pages.yml) and not by
// CI's `check`, which installs nothing of the site's.
//
//   node scripts/check-docs.mjs                  check, and say what is wrong
//   node scripts/check-docs.mjs --links          the built site's links too
//   node scripts/check-docs.mjs --write          write the commands page again
//   node scripts/check-docs.mjs --accept <page>  that page was read against
//                                                its sources as they are now
//                                                (`all` for every page)

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @typedef {{ id: string, status: string }} Choice
 * @typedef {{ flag: string, choices?: readonly Choice[] }} Option
 * @typedef {{ name: string, options: readonly Option[] }} Command
 * @typedef {{ version: string, commands: readonly Command[] }} Described
 * @typedef {{ check: string, where: string, what: string }} Finding
 * @typedef {Readonly<Record<string, Readonly<Record<string, string>>>>} Ledger
 */

/** The page that is written by this file, as the site's content names it. */
export const COMMANDS_PAGE = "reference/commands.md";

const withoutReturns = (/** @type {string} */ text) => text.replaceAll("\r\n", "\n");

// ---------------------------------------------------------------------------
// The commands page
// ---------------------------------------------------------------------------

/**
 * The commands page: the tool's own help, command by command, in the order
 * the tool lists them. An order of this file's own would be one more list to
 * fall behind.
 *
 * @param {Described} described
 * @param {(command: string) => string} helpOf what `formation <command> --help` prints; `""` asks for the program's own
 */
export const commandsPage = (described, helpOf) =>
  [
    "---",
    "title: Commands",
    "description: Every command of the formation command-line tool, as the tool itself describes them.",
    "---",
    "",
    "What follows is what `npx formation --help` and each command's own `--help` print, for",
    `version ${described.version}. Nobody wrote this page: \`scripts/check-docs.mjs --write\` did, from the`,
    "tool, and the site's checks fail when the two differ.",
    "",
    ...["", ...described.commands.map(({ name }) => name)].flatMap((name) => [
      `## \`${name === "" ? "formation" : `formation ${name}`}\``,
      "",
      "```text",
      withoutReturns(helpOf(name)).trimEnd(),
      "```",
      "",
    ]),
  ].join("\n");

/**
 * @param {Described} described
 * @param {(command: string) => string} helpOf
 * @param {string | undefined} page the commands page as it is committed
 * @returns {readonly Finding[]}
 */
export const commandsFindings = (described, helpOf, page) =>
  page !== undefined && withoutReturns(page) === commandsPage(described, helpOf)
    ? []
    : [
        {
          check: "commands",
          where: COMMANDS_PAGE,
          what: "is not what the tool's --help prints today. Write it again: node scripts/check-docs.mjs --write",
        },
      ];

// ---------------------------------------------------------------------------
// The tables of values
// ---------------------------------------------------------------------------

/**
 * Every value each flag takes, whichever command takes it, with its status.
 * `--api` on `create` leaves out what it takes on `resource`, and a table of
 * what `--api` takes is of all of them.
 *
 * @param {Described} described
 * @returns {ReadonlyMap<string, ReadonlyMap<string, string>>}
 */
export const choicesByFlag = (described) =>
  described.commands
    .flatMap(({ options }) => options)
    .filter(({ choices }) => choices !== undefined && choices.length > 0)
    .reduce(
      (flags, { flag, choices = [] }) =>
        new Map([
          ...flags,
          [
            flag,
            new Map([...(flags.get(flag) ?? []), ...choices.map(({ id, status }) => [id, status])]),
          ],
        ]),
      /** @type {Map<string, Map<string, string>>} */ (new Map()),
    );

const cellsOf = (/** @type {string} */ line) =>
  line
    .trim()
    .split("|")
    .slice(1, -1)
    .map((cell) => cell.trim());

const spansOf = (/** @type {string} */ text) =>
  [...text.matchAll(/`([^`]+)`/g)].map(([, code]) => code);

/**
 * A page's tables, each as its heading row and the rows under it.
 *
 * @param {string} markdown
 * @returns {readonly { header: readonly string[], rows: readonly (readonly string[])[] }[]}
 */
export const tablesOf = (markdown) =>
  withoutReturns(markdown)
    .split(/\n(?!\|)/)
    .map((block) => block.split("\n").filter((line) => line.startsWith("|")))
    // A heading row, the row of dashes under it, and at least one row.
    .filter((lines) => lines.length >= 3 && /^\|[\s:|-]+\|$/.test(lines[1].trim()))
    .map(([header, , ...rows]) => ({ header: cellsOf(header), rows: rows.map(cellsOf) }));

const STATUS = "Status";

/**
 * What the tables say against what the registry says. A table is one of a
 * flag's when its first column is headed by that flag in code (`--state`);
 * any other table is prose and is left alone.
 *
 * @param {Described} described
 * @param {Readonly<Record<string, string>>} pages the reference pages, by name
 * @returns {readonly Finding[]}
 */
export const tableFindings = (described, pages) => {
  const flags = choicesByFlag(described);
  const tables = Object.entries(pages).flatMap(([page, markdown]) =>
    tablesOf(markdown)
      .map((table) => ({ page, table, flag: /^`(--[a-z-]+)`$/.exec(table.header[0] ?? "")?.[1] }))
      .filter(({ flag }) => flag !== undefined && flags.has(flag)),
  );

  const inTables = tables.flatMap(({ page, table, flag = "" }) => {
    const values = flags.get(flag) ?? new Map();
    const hasStatus = table.header.at(-1) === STATUS;
    const listed = table.rows.flatMap((row) =>
      spansOf(row[0] ?? "").map((id) => ({ id, status: row.at(-1) ?? "" })),
    );

    return [
      ...listed
        .filter(({ id }) => !values.has(id))
        .map(({ id }) => `lists \`${id}\`, which ${flag} does not take: remove it`),
      ...listed
        .filter(({ id, status }) => hasStatus && values.has(id) && values.get(id) !== status)
        .map(
          ({ id, status }) => `says \`${id}\` is ${status}, and ${flag} has it ${values.get(id)}`,
        ),
      ...[...values.keys()]
        .filter((id) => !listed.some((row) => row.id === id))
        .map((id) => `has a table of ${flag} without \`${id}\`: add it`),
    ].map((what) => ({ check: "tables", where: page, what }));
  });

  // A flag with a list of values and no table anywhere is a list nobody can
  // look up, and a new one arrives exactly that way.
  const untabled = [...flags.keys()]
    .filter((flag) => !tables.some((table) => table.flag === flag))
    .map((flag) => ({
      check: "tables",
      where: Object.keys(pages).join(", "),
      what: `no table is headed \`${flag}\`, and the tool lists what it takes: add one`,
    }));

  return [...inTables, ...untabled];
};

// ---------------------------------------------------------------------------
// Commands and flags a page mentions
// ---------------------------------------------------------------------------

/**
 * Flags of other programs that the pages show in a line of their own or in
 * passing (`docker compose up --build`). Inside a `formation` command a flag
 * is held to that command and this list is not asked. It is only for a flag
 * standing by itself in code, where nothing says whose it is.
 */
export const OTHER_PROGRAMS_FLAGS = [
  "--build",
  "--volumes",
  "--kustomize",
  "--namespace",
  "--tag",
  "--for",
  "--ignore-not-found",
  "--ignore-scripts",
  "--help",
  "--version",
  // kubectl's and docker's, which the pages on deploying and on the audit
  // trail had to be worded around: `kubectl logs --tail=-1` could not be
  // shown as code.
  "--tail",
  "--selector",
  "--platform",
  "--timeout",
];

/** A value that is one of a list's, as opposed to a path or a placeholder (`<id>`, `./templates/api`). */
const looksLikeAnId = (/** @type {string} */ value) => /^[a-z0-9][a-z0-9@-]*$/.test(value);

/**
 * Every piece of code on a page that could hold a command: each line of a
 * fenced block (a line ending in `\` joined to the next), and each span of
 * code in the prose.
 *
 * @param {string} markdown
 * @returns {readonly string[]}
 */
export const codeOf = (markdown) => {
  const text = withoutReturns(markdown);
  const fenced = [...text.matchAll(/^```[^\n]*\n([\s\S]*?)^```/gm)].flatMap(([, body]) =>
    body.replaceAll(/\s*\\\n\s*/g, " ").split("\n"),
  );
  const prose = text.replaceAll(/^```[^\n]*\n[\s\S]*?^```/gm, "");

  return [...fenced, ...spansOf(prose)].map((code) => code.trim()).filter((code) => code !== "");
};

/**
 * The `formation` commands in a piece of code: `formation add …`,
 * `npx formation add …`, and `npx create-formation …` or
 * `npm create formation … -- …`, which are `formation create`. Each as the
 * command's name and what follows it.
 *
 * @param {string} code
 * @returns {readonly { command: string | undefined, rest: readonly string[] }[]}
 */
export const invocationsIn = (code) =>
  code
    .replace(/^\$ /, "")
    // What follows a `#` is a comment, and `&&`, `|` and `;` end a command.
    .replace(/\s#\s.*$/, "")
    .split(/\s(?:&&|\||;)\s/)
    .map((command) => command.trim().split(/\s+/))
    .map((words) => (words[0] === "npx" ? words.slice(1) : words))
    .flatMap((words) =>
      words[0] === "formation"
        ? [{ command: words[1], rest: words.slice(2) }]
        : words[0] === "npm" && words[1] === "create" && /^formation(@.+)?$/.test(words[2] ?? "")
          ? [{ command: "create", rest: words.slice(3) }]
          : /^create-formation(@.+)?$/.test(words[0] ?? "")
            ? [{ command: "create", rest: words.slice(1) }]
            : [],
    );

/**
 * @param {Described} described
 * @param {string} page
 * @param {string} markdown
 * @returns {readonly Finding[]}
 */
export const mentionFindings = (described, page, markdown) => {
  const everyFlag = choicesByFlag(described);
  const known = new Set(
    described.commands.flatMap(({ options }) => options.map(({ flag }) => flag)),
  );

  /** The values given to the flag at `index`: `--ui mui`, `--ui=mui`, `--operations list,read`. */
  const valuesAt = (/** @type {readonly string[]} */ words, /** @type {number} */ index) =>
    (words[index].includes("=") ? words[index].split("=")[1] : (words[index + 1] ?? ""))
      .split(",")
      .filter(looksLikeAnId);

  const inCommands = codeOf(markdown).flatMap((code) =>
    invocationsIn(code).flatMap(({ command, rest }) => {
      // `formation`, `formation --help` and `formation <command>` name no
      // command to hold anything to.
      if (command === undefined || /^[-<[]/.test(command)) return [];

      const found = described.commands.find(({ name }) => name === command);

      if (found === undefined) return [`\`${code}\`: formation has no command \`${command}\``];

      return rest.flatMap((word, index) => {
        // `--` by itself is npm's: what follows it is handed on to the command.
        if (!word.startsWith("--") || word === "--") return [];

        const flag = word.split("=")[0];
        const option = found.options.find((candidate) => candidate.flag === flag);

        if (flag === "--help") return [];
        if (option === undefined)
          return [`\`${code}\`: \`formation ${command}\` takes no \`${flag}\``];

        const takes = option.choices?.map(({ id }) => id);

        return takes === undefined
          ? []
          : valuesAt(rest, index)
              .filter((value) => !takes.includes(value))
              .map(
                (value) =>
                  `\`${code}\`: \`${flag}\` of \`formation ${command}\` takes no \`${value}\``,
              );
      });
    }),
  );

  // A flag standing by itself in the prose (`--web-out`, `--ui shadcn`).
  const alone = spansOf(withoutReturns(markdown).replaceAll(/^```[^\n]*\n[\s\S]*?^```/gm, ""))
    .map((code) => code.trim().split(/\s+/))
    .filter((words) => /^--[a-z]/.test(words[0]))
    .flatMap((words) => {
      const flag = words[0].split("=")[0];

      if (OTHER_PROGRAMS_FLAGS.includes(flag)) return [];
      if (!known.has(flag))
        return [`\`${words.join(" ")}\`: no command of formation's takes \`${flag}\``];

      const takes = everyFlag.get(flag);

      return takes === undefined
        ? []
        : valuesAt(words, 0)
            .filter((value) => !takes.has(value))
            .map((value) => `\`${words.join(" ")}\`: \`${flag}\` takes no \`${value}\``);
    });

  return [...new Set([...inCommands, ...alone])].map((what) => ({
    check: "mentions",
    where: page,
    what,
  }));
};

// ---------------------------------------------------------------------------
// What each page was written from
// ---------------------------------------------------------------------------

/**
 * One section of a Markdown file: its heading, and everything down to the
 * next heading of its own depth or a shallower one. A `#` that opens a line
 * inside a fenced block is a comment in somebody's shell and not a heading.
 *
 * @param {string} markdown
 * @param {string} heading the heading's text, as written, without its `#`s
 * @returns {string | undefined} undefined when no heading has that text
 */
export const sectionOf = (markdown, heading) => {
  const lines = withoutReturns(markdown).split("\n");
  const { depths } = lines.reduce(
    ({ fenced, depths: seen }, line) => {
      const fence = line.startsWith("```");
      const depth = fenced || fence ? 0 : (/^(#{1,6}) /.exec(line)?.[1].length ?? 0);

      return { fenced: fence ? !fenced : fenced, depths: [...seen, depth] };
    },
    { fenced: false, depths: /** @type {number[]} */ ([]) },
  );
  const start = lines.findIndex(
    (line, index) => depths[index] > 0 && line.replace(/^#+ /, "").trim() === heading,
  );

  if (start === -1) return undefined;

  const length = depths.slice(start + 1).findIndex((depth) => depth > 0 && depth <= depths[start]);

  return lines.slice(start, length === -1 ? undefined : start + 1 + length).join("\n");
};

/** Short enough to read in a diff, long enough that two texts do not share one by chance. */
export const fingerprint = (/** @type {string} */ text) =>
  createHash("sha256").update(withoutReturns(text)).digest("hex").slice(0, 16);

/**
 * The text a source names: a whole file (`docs/deploy-role.md`), or one
 * section of one (`README.md#The server side`).
 *
 * @param {string} source
 * @param {(path: string) => string | undefined} read a file of the repository, or undefined where there is none
 * @returns {{ kind: "found", text: string } | { kind: "missing", what: string }}
 */
export const sourceText = (source, read) => {
  const [path, ...heading] = source.split("#");
  const file = read(path);

  if (file === undefined) return { kind: "missing", what: `${path} is not there` };
  if (heading.length === 0) return { kind: "found", text: file };

  const section = sectionOf(file, heading.join("#"));

  return section === undefined
    ? { kind: "missing", what: `${path} has no heading "${heading.join("#")}"` }
    : { kind: "found", text: section };
};

/**
 * @param {Ledger} ledger site/sources.json
 * @param {readonly string[]} pages every page the site has
 * @param {(path: string) => string | undefined} read
 * @returns {readonly Finding[]}
 */
export const sourceFindings = (ledger, pages, read) => [
  ...pages
    .filter((page) => ledger[page] === undefined)
    .map((page) => ({
      check: "sources",
      where: page,
      what:
        'is not in site/sources.json. Name what it was written from there (or {} for a page that is written or checked another way), then: node scripts/check-docs.mjs --accept "' +
        page +
        '"',
    })),
  ...Object.keys(ledger)
    .filter((page) => !pages.includes(page))
    .map((page) => ({
      check: "sources",
      where: page,
      what: "is in site/sources.json and is not a page any more: take it out",
    })),
  ...Object.entries(ledger)
    .filter(([page]) => pages.includes(page))
    .flatMap(([page, sources]) =>
      Object.entries(sources)
        .flatMap(([source, seen]) => {
          const now = sourceText(source, read);

          return now.kind === "missing"
            ? [`was written from ${source}, and ${now.what}`]
            : fingerprint(now.text) === seen
              ? []
              : [
                  `was written from ${source}, which has changed since. Read the page against it, then: node scripts/check-docs.mjs --accept "${page}"`,
                ];
        })
        .map((what) => ({ check: "sources", where: page, what })),
    ),
];

/**
 * The ledger with a page's sources taken as read: each fingerprint is of the
 * source as it is now. A source that is not there keeps what it had, so the
 * check goes on saying so.
 *
 * @param {Ledger} ledger
 * @param {readonly string[]} pages the pages accepted
 * @param {(path: string) => string | undefined} read
 * @returns {Ledger}
 */
export const accepted = (ledger, pages, read) =>
  Object.fromEntries(
    Object.entries(ledger).map(([page, sources]) => [
      page,
      pages.includes(page)
        ? Object.fromEntries(
            Object.entries(sources).map(([source, seen]) => {
              const now = sourceText(source, read);

              return [source, now.kind === "found" ? fingerprint(now.text) : seen];
            }),
          )
        : sources,
    ]),
  );

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/**
 * @param {Readonly<Record<string, string>>} built every file of the built site that is a page, by its path under dist/ (`guides/forms/index.html`)
 * @param {string} base the path the site is served under (`/formationjs`)
 * @param {(path: string) => boolean} served whether dist/ has a file at this path
 * @param {string} repository this repository's address, as links to its files begin
 * @param {(path: string) => boolean} kept whether the repository has this path
 * @returns {readonly Finding[]}
 */
export const linkFindings = (built, base, served, repository, kept) => {
  const idsOf = (/** @type {string} */ html) =>
    new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id));
  const ids = Object.fromEntries(Object.entries(built).map(([path, html]) => [path, idsOf(html)]));
  const pageAt = (/** @type {string} */ path) =>
    [path, `${path}index.html`, `${path}/index.html`]
      .map((candidate) => candidate.replace(/^\//, ""))
      .find((candidate) => built[candidate] !== undefined);

  return Object.entries(built).flatMap(([from, html]) =>
    [
      ...new Set(
        [...html.matchAll(/\shref="([^"]+)"/g)].map(([, href]) => href.replaceAll("&amp;", "&")),
      ),
    ]
      .flatMap((href) => {
        const [target, anchor] = href.split("#");

        if (
          href.startsWith(`${repository}/blob/main/`) ||
          href.startsWith(`${repository}/tree/main/`)
        ) {
          const path = target.slice(repository.length).replace(/^\/(blob|tree)\/main\//, "");

          return kept(decodeURIComponent(path))
            ? []
            : [`links to ${href}, and the repository has no ${path}`];
        }

        if (target !== "" && !target.startsWith(`${base}/`) && target !== base) return [];

        const inside = target === "" ? from : target.slice(base.length);
        const page = target === "" ? from : pageAt(inside);

        if (page === undefined) {
          // A stylesheet, a script or a picture: there or not, and no anchors.
          return served(inside.replace(/^\//, ""))
            ? []
            : [`links to ${href}, and the site has no such page`];
        }

        return anchor === undefined || anchor === "" || ids[page].has(decodeURIComponent(anchor))
          ? []
          : [`links to ${href}, and that page has nothing with the id "${anchor}"`];
      })
      .map((what) => ({ check: "links", where: from, what })),
  );
};

// ---------------------------------------------------------------------------
// Run, and not imported
// ---------------------------------------------------------------------------

const filesUnder = (
  /** @type {string} */ folder,
  /** @type {(name: string) => boolean} */ wanted,
) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter(wanted)
    .sort();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const site = join(root, "site");
  const docs = join(site, "src", "content", "docs");
  const cli = join(site, "node_modules", "@formationjs", "cli", "dist", "bin.js");
  const ledgerFile = join(site, "sources.json");
  const args = process.argv.slice(2);

  // Operator error, at the edge: without the site's own install there is no
  // released tool to ask, and a check that skipped quietly would pass.
  if (!existsSync(cli)) {
    throw new Error(
      "The site is not installed, so there is no released formation to ask. Run: npm ci --ignore-scripts (in site/)",
    );
  }

  const ask = (/** @type {readonly string[]} */ words) => {
    // Piped, so the help is wrapped at the 80 columns it is wrapped at for
    // anybody, and not at the width of whoever's terminal this is.
    const run = spawnSync(process.execPath, [cli, ...words], { encoding: "utf8" });

    if (run.status !== 0) throw new Error(`formation ${words.join(" ")} failed:\n${run.stderr}`);

    return run.stdout;
  };
  const read = (/** @type {string} */ path) =>
    existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : undefined;
  const page = (/** @type {string} */ name) => readFileSync(join(docs, name), "utf8");

  /** @type {Described} */
  const described = JSON.parse(ask(["describe"]));
  const helpOf = (/** @type {string} */ command) =>
    ask([...(command === "" ? [] : [command]), "--help"]);
  const pages = filesUnder(docs, (name) => /\.mdx?$/.test(name));
  /** @type {Ledger} */
  const ledger = JSON.parse(readFileSync(ledgerFile, "utf8"));

  if (args.includes("--write")) {
    writeFileSync(join(docs, COMMANDS_PAGE), commandsPage(described, helpOf));
    console.log(`Wrote ${COMMANDS_PAGE} from formation ${described.version}.`);
  }

  if (args.includes("--accept")) {
    const named = args.slice(args.indexOf("--accept") + 1).filter((word) => !word.startsWith("--"));
    const taken = named.includes("all") ? pages : named;

    writeFileSync(ledgerFile, `${JSON.stringify(accepted(ledger, taken, read), null, 2)}\n`);
    console.log(`Taken as read against their sources as they are now: ${taken.join(", ")}.`);
  }

  const now = /** @type {Ledger} */ (JSON.parse(readFileSync(ledgerFile, "utf8")));
  const reference = Object.fromEntries(
    pages.filter((name) => name.startsWith("reference/")).map((name) => [name, page(name)]),
  );
  const dist = join(site, "dist");
  const built = args.includes("--links")
    ? Object.fromEntries(
        filesUnder(dist, (name) => name.endsWith(".html")).map((name) => [
          name,
          readFileSync(join(dist, name), "utf8"),
        ]),
      )
    : {};
  const base =
    /base:\s*"([^"]+)"/.exec(readFileSync(join(site, "astro.config.mjs"), "utf8"))?.[1] ?? "";

  const findings = [
    ...commandsFindings(
      described,
      helpOf,
      existsSync(join(docs, COMMANDS_PAGE)) ? page(COMMANDS_PAGE) : undefined,
    ),
    ...tableFindings(described, reference),
    // The commands page is the tool's own words, checked above by being them.
    ...pages
      .filter((name) => name !== COMMANDS_PAGE)
      .flatMap((name) => mentionFindings(described, name, page(name))),
    ...sourceFindings(now, pages, read),
    ...linkFindings(
      built,
      base,
      (path) => existsSync(join(dist, path)),
      "https://github.com/Scrumrot/formationjs",
      (path) => existsSync(join(root, path)),
    ),
  ];

  findings.forEach(({ check, where, what }) => console.error(`[${check}] ${where} ${what}`));
  console.error(
    findings.length === 0
      ? `Nothing found: ${pages.length} pages against formation ${described.version}${args.includes("--links") ? `, and ${Object.keys(built).length} built pages' links` : ""}.`
      : `\n${findings.length} to look at.`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
