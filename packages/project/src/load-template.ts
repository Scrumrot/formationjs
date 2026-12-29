import { lstat, readFile, readdir, stat } from "node:fs/promises";
import { join } from "node:path";

import type { Diagnostic, Outcome } from "@formationjs/core";
import { failed, fileText, ok } from "@formationjs/core";

import { TEMPLATE_FILE, parseTemplate } from "./manifest.js";
import { nearestName } from "./nearest.js";
import type { Template, TemplateSource } from "./template.js";
import {
  BASE,
  invalidTemplate,
  isLayer,
  linkProblem,
  templateDirectory,
  templateOptionNames,
} from "./template.js";

/**
 * A template from a directory: one that is not this package's own.
 *
 * What is checked here is what can be checked before a project is asked for:
 * that the directory is a template at all, and that what its manifest says
 * agrees with what the directory holds. The files themselves are checked as
 * they are read (`readTemplate`), since which of them a project gets depends
 * on the choices made.
 */

type Kind = "absent" | "directory" | "file" | "link" | "other";

/** What a path is, without following it: a link is a link, wherever it leads. */
const kindOf = async (path: string): Promise<Kind> =>
  lstat(path).then(
    (stats) =>
      stats.isSymbolicLink()
        ? "link"
        : stats.isDirectory()
          ? "directory"
          : stats.isFile()
            ? "file"
            : "other",
    () => "absent" as const,
  );

/** The directories directly inside one, by name. */
const directoriesIn = async (directory: string): Promise<readonly string[]> =>
  (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

/** The links directly inside one, by name: to a folder or to a file, and a junction among them. */
const linksIn = async (directory: string): Promise<readonly string[]> =>
  (await readdir(directory, { withFileTypes: true }))
    .filter((entry) => entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort();

/**
 * A directory for an option has to be one the manifest knows: a layer nothing
 * lists is a layer no project can get, and the usual way to have one is a
 * misspelling (`api/expres`), after which `--api express` would create the
 * base alone and say nothing.
 *
 * And it has to be a directory of the template's own, as each choice in it
 * has. A link here was passed over, since only directories were asked
 * about, and a link is where a layer is read from somewhere else: `auth`
 * linked to a folder of the machine's, and a choice named after the folder
 * in it that was wanted. The reading refuses it too (`readTemplate`). It is
 * said here so that it is said once, for the template, before any choice
 * is made. The `tests` or `ui` folder of a template that offers no such
 * option is still left alone, link or not: nothing reads it.
 */
const layerProblems = async (
  root: string,
  template: Template,
  source: string,
): Promise<readonly Diagnostic[]> =>
  (
    await Promise.all(
      templateOptionNames.map(async (option) => {
        const directory = join(root, option);
        const kind = await kindOf(directory);
        const offered = template.options[option];

        if (kind === "link" && (offered !== undefined || option === "api" || option === "auth")) {
          return [linkProblem(option, directory)];
        }
        if (kind !== "directory") return [];

        // A folder of tests, or of a user interface, is an ordinary thing to
        // keep beside a template, and templates had one before `tests` and
        // `ui` were options. A template that offers no such option is left
        // its folder.
        if (offered === undefined && (option === "tests" || option === "ui")) return [];

        if (offered === undefined) {
          return [
            invalidTemplate(
              `The template has a "${option}" directory and its manifest lists no ${option} option. List the choices under "options", or the layers in it are never used.`,
              source,
              ["options", option],
            ),
          ];
        }

        return [
          ...(await linksIn(directory)).map((choice) =>
            linkProblem(`${option}/${choice}`, join(directory, choice)),
          ),
          ...(await directoriesIn(directory))
            .filter((choice) => !isLayer(template.options, option, choice))
            .map((choice) =>
              invalidTemplate(
                `"${option}/${choice}" is a layer the manifest does not list. The ${option} option offers: ${offered.join(", ")}.`,
                source,
                ["options", option],
              ),
            ),
        ];
      }),
    )
  ).flat();

/**
 * A folder at the top of the template that is no layer's, held to the names
 * there are for the reason `api/expres` is: `auths` for `auth` left
 * `--auth oidc` creating the base alone, with nothing said, and a project that
 * knows none of its callers.
 *
 * Three kinds are left alone. `tests` and `ui` were ordinary folders to keep
 * beside a template before they were options. One that begins with a dot is
 * a tool's (`.git`, `.github`), and a template is often a repository of its
 * own. And `node_modules` up here is where an author's packages belong, since
 * no layer reads it.
 */
const folderProblems = async (
  root: string,
  template: Template,
  source: string,
): Promise<readonly Diagnostic[]> => {
  const known: readonly string[] = [BASE, ...templateOptionNames];
  const offered = templateOptionNames.filter((option) => template.options[option] !== undefined);

  return (await directoriesIn(root))
    .filter((name) => !known.includes(name) && !name.startsWith(".") && name !== "node_modules")
    .map((name) => {
      const nearest = nearestName(name, known);

      return invalidTemplate(
        `"${name}" is a folder no project would get anything from: it is not "${BASE}", and not an option the manifest lists (${offered.join(", ") || "it lists none"}). ${nearest === undefined ? `The options there are: ${templateOptionNames.join(", ")}.` : `Did you mean "${nearest}"?`} A folder that is no layer goes beside the template's own and not in it.`,
        join(root, name),
      );
    });
};

/**
 * A project being created reads its starter schemas from the template's base,
 * so each has to be a file there, and a file of the template's own.
 */
const schemaProblems = async (
  root: string,
  template: Template,
  source: string,
): Promise<readonly Diagnostic[]> =>
  (
    await Promise.all(
      template.config.resources.map(async (entry, index) => {
        const kind = await kindOf(join(templateDirectory(root), entry.schema));

        return kind === "file"
          ? []
          : [
              invalidTemplate(
                kind === "absent"
                  ? `There is no "${BASE}/${entry.schema}". Each schema the config lists is a file in the template's ${BASE} directory, where the project's copy comes from.`
                  : `"${BASE}/${entry.schema}" is not a file of the template's own. Each schema the config lists is one.`,
                source,
                ["config", "resources", String(index), "schema"],
              ),
            ];
      }),
    )
  ).flat();

/**
 * The template in `directory`, or what is wrong with it. `name` is what
 * messages call it: the directory as whoever asked for it spelt it.
 */
export const loadTemplate = async (
  directory: string,
  name: string,
): Promise<Outcome<TemplateSource>> => {
  // Followed, unlike everything inside it: where a template is kept is its
  // owner's business, and a package manager's `node_modules` is all links.
  const isDirectory = await stat(directory).then(
    (stats) => stats.isDirectory(),
    () => false,
  );

  if (!isDirectory) {
    return failed([
      invalidTemplate(
        `There is no directory at "${name}". A template of your own is a directory holding ${TEMPLATE_FILE} and a ${BASE} directory.`,
        directory,
      ),
    ]);
  }

  const source = join(directory, TEMPLATE_FILE);
  const manifest = await kindOf(source);

  if (manifest !== "file") {
    return failed([
      invalidTemplate(
        manifest === "absent"
          ? `"${name}" has no ${TEMPLATE_FILE}, so it is not a template. That file says what the template is called and what stack its projects start with.`
          : `"${name}/${TEMPLATE_FILE}" is not a file of the template's own.`,
        source,
      ),
    ]);
  }

  // Read as every other file somebody wrote is read (core's `fileText`):
  // UTF-8, strictly. Read with Node's own "utf8" this was the one file left
  // in which bytes of another encoding became U+FFFD without a word, and a
  // template's name or an option's is a name like any other.
  const read = fileText(await readFile(source));

  if (read.kind === "unreadable") {
    return failed([
      invalidTemplate(`"${name}/${TEMPLATE_FILE}" cannot be read: ${read.why}`, source),
    ]);
  }

  const parsed = parseTemplate(read.text, source);

  if (parsed.kind === "failed") return parsed;

  const base = await kindOf(templateDirectory(directory));
  const problems = [
    ...(base === "directory"
      ? []
      : [
          // A base that is a link was "no base directory", which sent its
          // author looking for a folder that was there.
          base === "link"
            ? linkProblem(BASE, templateDirectory(directory))
            : invalidTemplate(
                `"${name}" has no ${BASE} directory. A template's files are in one: the project every choice starts from.`,
                source,
              ),
        ]),
    ...(await folderProblems(directory, parsed.value, source)),
    ...(await layerProblems(directory, parsed.value, source)),
    ...(await schemaProblems(directory, parsed.value, source)),
  ];

  return problems.length > 0
    ? failed(problems)
    : ok({ name, root: directory, template: parsed.value });
};
