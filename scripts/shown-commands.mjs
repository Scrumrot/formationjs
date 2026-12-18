// Runs the formation commands the documentation site shows, and holds each to
// the output the page prints under it.
//
// scripts/check-docs.mjs asks whether a command a page mentions exists. This
// asks whether it works: a guide whose every flag is right can still show a
// run that is refused, or files a release no longer writes.
//
// One folder is made for each page, and the page's commands are run in it from
// the top down, as a reader would. What is run is the formation the site
// installed, which is the release the pages describe. Nothing is downloaded:
// `npx create-formation` is run as the `formation create` it stands for (and
// so is `npm create formation`, the same package by npm's name for it), and a
// command that is not formation's (npm, docker, terraform) is passed over,
// by name, so that a new one has to be thought about.
//
//   node scripts/shown-commands.mjs            every page
//   node scripts/shown-commands.mjs <page>...  these, such as guides/forms.md

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * @typedef {Readonly<{ language: string, title?: string, text: string, line: number, follows: boolean }>} Block
 * @typedef {| Readonly<{ kind: "formation", words: readonly string[] }>
 *   | Readonly<{ kind: "enter", folder: string }>
 *   | Readonly<{ kind: "copy", from: string, to: string }>
 *   | Readonly<{ kind: "passed-over" }>
 *   | Readonly<{ kind: "unknown" }>} Step
 */

/**
 * The fenced blocks of a page, each with whether it comes straight after the
 * one before: nothing but empty lines between them, which is how a page says
 * "and this is what it prints".
 *
 * @param {string} page
 * @returns {readonly Block[]}
 */
export const blocksOf = (page) =>
  [...page.replaceAll("\r\n", "\n").matchAll(/^```(\w*)([^\n]*)\n([\s\S]*?)^```$/gm)].map(
    (match, at, all) => {
      const before = all[at - 1];
      const title = /title="([^"]+)"/.exec(match[2] ?? "")?.[1];

      return {
        language: match[1] ?? "",
        ...(title === undefined ? {} : { title }),
        text: match[3] ?? "",
        line: match.input.slice(0, match.index).split("\n").length,
        follows:
          before !== undefined &&
          match.input.slice(before.index + before[0].length, match.index).trim() === "",
      };
    },
  );

/**
 * The commands of a block, one to a line: a line that ends in a backslash
 * goes on, and what is after a `#` is said to the reader.
 *
 * @param {string} text
 */
export const commandsOf = (text) =>
  text
    .replace(/\\\n\s*/g, "")
    .split("\n")
    .map((line) => line.replace(/(^|\s)#.*$/, "").trim())
    .filter((line) => line !== "");

// What a page may tell a reader to run that this does not: each needs the
// network, a database or a cluster. The clean-room journeys run them.
const NOT_OURS = [
  /^npm (install|test)\b/,
  /^npm run (dev|migrate)$/,
  /^(docker|kubectl|terraform|aws) /,
  // The dump a page then reads is the block the page shows under it.
  /^pg_dump /,
  /^cd deploy\//,
  /^cp terraform\.tfvars/,
  // `upgrade` wants a project under git, made by an older release than the
  // one that runs it. packages/cli/src/upgrade.test.ts makes both.
  /^npx @formationjs\/cli@latest upgrade\b/,
];

/**
 * What to do about one command.
 *
 * @param {string} command
 * @returns {Step}
 */
export const stepOf = (command) => {
  if (NOT_OURS.some((pattern) => pattern.test(command))) return { kind: "passed-over" };

  const words = command.split(/\s+/);
  // Two spellings of one package. The pages show the first, which every shell
  // hands on whole; the second needs a `--` that PowerShell takes for itself.
  const created =
    /^npx create-formation@latest (\S+) (.+)$/.exec(command) ??
    /^npm create formation@latest (\S+) -- (.+)$/.exec(command);

  if (created !== null) {
    return {
      kind: "formation",
      words: ["create", created[1] ?? "", ...(created[2] ?? "").split(/\s+/)],
    };
  }

  if (command === "npm run sync") return { kind: "formation", words: ["sync"] };
  if (words[0] === "formation") return { kind: "formation", words: words.slice(1) };
  if (words[0] === "npx" && words[1] === "formation") {
    return { kind: "formation", words: words.slice(2) };
  }
  if (words[0] === "cd" && words.length === 2) return { kind: "enter", folder: words[1] ?? "" };
  if (command.startsWith("cp -r ") && words.length === 4) {
    return { kind: "copy", from: words[2] ?? "", to: words[3] ?? "" };
  }

  return { kind: "unknown" };
};

const lines = (/** @type {string} */ text) =>
  text
    .replaceAll("\r\n", "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim()
    .split("\n");

/**
 * The first line a page shows that the command did not print there, or
 * `undefined` when all of it was printed. Every line has to be there in its
 * order with nothing between, except where the page says it left some out
 * (`...`). What is printed after the last line shown is not asked about: a
 * page may stop where its point is made.
 *
 * @param {string} shown
 * @param {string} printed
 * @returns {string | undefined}
 */
export const notPrinted = (shown, printed) => {
  const there = lines(printed);
  const walked = lines(shown).reduce(
    (/** @type {{ at: number, skipping: boolean, missing?: string }} */ state, line) => {
      if (state.missing !== undefined) return state;
      if (line.trim() === "...") return { ...state, skipping: true };

      const at = state.skipping ? there.indexOf(line, state.at) : state.at;

      return at !== -1 && there[at] === line
        ? { at: at + 1, skipping: false }
        : { ...state, missing: line };
    },
    { at: 0, skipping: false },
  );

  return walked.missing;
};

/**
 * Every file a page prints under its path: the schemas the commands read.
 *
 * @param {readonly Block[]} blocks
 */
export const filesOf = (blocks) =>
  Object.fromEntries(
    blocks.flatMap((block) => (block.title === undefined ? [] : [[block.title, block.text]])),
  );

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  const site = join(root, "site");
  const docs = join(site, "src", "content", "docs");
  const cli = join(site, "node_modules", "@formationjs", "cli", "dist", "bin.js");

  // Operator error, at the edge, as in check-docs.mjs: a check that skipped
  // for want of the tool would pass.
  if (!existsSync(cli)) {
    throw new Error(
      "The site is not installed, so there is no released formation to run. Run: npm ci --ignore-scripts (in site/)",
    );
  }

  const every = readdirSync(docs, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => /\.mdx?$/.test(name))
    .sort();
  const asked = process.argv.slice(2);
  const strangers = asked.filter((name) => !every.includes(name));

  if (strangers.length > 0) throw new Error(`No such page: ${strangers.join(", ")}.`);

  const blocks = Object.fromEntries(
    every.map((name) => [name, blocksOf(readFileSync(join(docs, name), "utf8"))]),
  );
  const printedAnywhere = Object.assign({}, ...every.map((name) => filesOf(blocks[name] ?? [])));

  const CONFIG_SCHEMA = "formation.config.schema.json";

  // Inside the site's install, so that a schema that is a module finds the
  // `zod` a reader's project would have.
  const work = mkdtempSync(join(site, "node_modules", ".shown-"));

  const write = (/** @type {string} */ folder, /** @type {Record<string, string>} */ files) =>
    Object.entries(files).forEach(([path, text]) => {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    });
  // A reader has the files a page talks about: the ones it prints, or another
  // page did, and for the rest the ones in site/shown.
  const furnish = (/** @type {string} */ folder, /** @type {string} */ page) => {
    cpSync(join(site, "shown"), folder, { recursive: true });
    cpSync(join(site, "schemas"), join(folder, "schemas"), { recursive: true });
    cpSync(join(site, "public", CONFIG_SCHEMA), join(folder, CONFIG_SCHEMA));
    // The template "of your own": one guide says how it is made, and two
    // speak of it as made already.
    cpSync(
      join(site, "node_modules", "@formationjs", "project", "templates", "service"),
      join(folder, "templates", "api"),
      { recursive: true },
    );
    write(folder, { ...printedAnywhere, ...filesOf(blocks[page] ?? []) });
  };
  // A page about an app that exists is read by somebody who has one. These
  // start in it (site/shown-app: a package.json and a tsconfig, as `adopt`
  // reads them), and no other page does, since `create` wants an empty folder
  // and a project's own package.json is not to be written over.
  const IN_AN_APP = ["guides/existing-app.md"];
  const run = (/** @type {string} */ cwd, /** @type {readonly string[]} */ words) =>
    spawnSync(process.execPath, [cli, ...words], {
      cwd,
      encoding: "utf8",
      env: { ...process.env, NO_COLOR: "1" },
    });

  /** @returns {Readonly<{ ran: number, findings: readonly string[] }>} */
  const tried = (/** @type {string} */ page, /** @type {number} */ index) => {
    const start = join(work, String(index));

    mkdirSync(start);
    furnish(start, page);
    if (IN_AN_APP.includes(page)) cpSync(join(site, "shown-app"), start, { recursive: true });

    const shown = blocks[page] ?? [];
    const end = shown.reduce(
      (
        /** @type {{ cwd: string, ran: number, findings: readonly string[] }} */ state,
        block,
        at,
      ) => {
        if (block.language !== "bash") return state;

        const after = shown[at + 1];
        const commands = commandsOf(block.text);

        return commands.reduce((held, command) => {
          const step = stepOf(command);
          const found = (/** @type {string} */ what) => ({
            ...held,
            findings: [...held.findings, `${page}:${block.line} \`${command}\` ${what}`],
          });

          switch (step.kind) {
            case "passed-over":
              return held;
            case "unknown":
              return found("is nothing this knows how to run, or to pass over");
            case "enter":
              // A folder the page did not make is one it only talks of.
              if (!existsSync(join(held.cwd, step.folder))) return found("goes nowhere");
              furnish(join(held.cwd, step.folder), page);

              return { ...held, cwd: join(held.cwd, step.folder) };
            case "copy":
              cpSync(
                step.from.startsWith("node_modules/")
                  ? join(site, step.from)
                  : join(held.cwd, step.from),
                join(held.cwd, step.to),
                { recursive: true },
              );

              return held;
            case "formation": {
              const result = run(held.cwd, step.words);

              if (result.status !== 0) {
                return found(`failed:\n${(result.stderr || result.stdout).trim()}`);
              }

              const missing =
                commands.length === 1 && after?.language === "text" && after.follows
                  ? notPrinted(after.text, result.stdout)
                  : undefined;

              return missing === undefined
                ? { ...held, ran: held.ran + 1 }
                : found(
                    `did not print, where the page shows it:\n${missing}\nIt printed:\n${result.stdout.trim()}`,
                  );
            }
          }
        }, state);
      },
      { cwd: start, ran: 0, findings: [] },
    );

    return { ran: end.ran, findings: end.findings };
  };

  const pages = asked.length > 0 ? asked : every;
  const results = (() => {
    try {
      return pages.map(tried);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  })();
  const findings = results.flatMap((result) => result.findings);
  const ran = results.reduce((sum, result) => sum + result.ran, 0);

  findings.forEach((finding) => console.error(`${finding}\n`));
  console.error(
    findings.length === 0
      ? `Every formation command shown works: ${ran} of them, on ${pages.length} pages.`
      : `${findings.length} to look at.`,
  );
  process.exit(findings.length === 0 ? 0 : 1);
}
