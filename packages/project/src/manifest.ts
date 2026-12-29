import type { Diagnostic, Outcome } from "@formationjs/core";
import { failed, ok, withoutByteOrderMark } from "@formationjs/core";

import type { ProjectConfig, ResourceEntry } from "./config.js";
import { parseConfig } from "./config.js";
import type { Landing } from "./landing.js";
import { landing } from "./landing.js";
import type { Template, TemplateOption, TemplateOptions } from "./template.js";
import { invalidTemplate, isConfigured, sectionOf, templateOptionNames } from "./template.js";

/**
 * A template's manifest: the file that makes a directory a template.
 *
 * The templates this package ships are described in code (`templates`), which
 * is what lets a list of them be typed and read without touching the disk. A
 * template from anywhere else has only its directory to speak for it, so what
 * the code says about one of ours, this file says about one of anybody's:
 *
 *   {
 *     "formation": 1,
 *     "label": "Service",
 *     "summary": "An HTTP API on Hono and Postgres",
 *     "config": { "server": { ... }, "resources": [{ "schema": "schemas/task.json" }] },
 *     "options": { "api": ["hono", "express"] }
 *   }
 *
 * `config` is the `formation.config.json` a project created from the template
 * starts with, every option at its default. It is read by the config's own
 * parser, so there is one definition of what a config may hold.
 *
 * The file is JSON for the reason the config is: it is read with `JSON.parse`
 * and nothing is run to read it. A template can be somebody else's, and
 * creating a project from one must not be a way to run their code.
 */

/** The manifest's name, looked for at the root of a template's directory. */
export const TEMPLATE_FILE = "formation.template.json";

/**
 * The format this reader understands, which a manifest states as
 * `"formation": 1`. It is there so that a change to what a template may hold
 * can be told from a mistake: a manifest written for a later format is refused
 * as one this CLI is too old for, and not half read.
 */
export const TEMPLATE_FORMAT = 1;

type JsonRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is JsonRecord =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const KEYS = ["$schema", "formation", "label", "summary", "config", "options"] as const;

const formatProblems = (value: unknown, source: string): readonly Diagnostic[] =>
  value === TEMPLATE_FORMAT
    ? []
    : [
        invalidTemplate(
          typeof value === "number" && Number.isInteger(value) && value > TEMPLATE_FORMAT
            ? `This template is written in format ${value} and this CLI reads format ${TEMPLATE_FORMAT}. A newer @formationjs/cli is needed to create a project from it.`
            : `"formation" must be ${TEMPLATE_FORMAT}: the format the manifest is written in.`,
          source,
          ["formation"],
        ),
      ];

// ---- The config ----------------------------------------------------------------

/**
 * Whether a path leads somewhere other than under the directory it is read
 * from. A manifest's paths are taken from two places, the new project's root
 * and the template's base, and a template is somebody else's to write: one
 * with `"out": "../../elsewhere"` would write a project's files outside the
 * project, and one with `"schema": "/etc/passwd"` would read what it was never
 * given. So they are held to the plainest spelling: relative, forward slashes,
 * and never upwards.
 */
const wanders = (path: string): boolean =>
  path.includes("\\") ||
  /^([A-Za-z]:|\/|~)/.test(path) ||
  path.split("/").some((segment) => segment === "..");

/**
 * Where a path that does not wander lands, asked as it is asked of a file
 * in a layer (`landing`). These are the paths formation writes what it
 * generates at, so a template needs no file of its own to have one written:
 * `"app": ".GIT/hooks/pre-commit"` had the app module written among a
 * repository's hooks on a disk that ignores case, and `"out"` in
 * `node_modules` put the resources where an install puts packages.
 *
 * `./src` and `src/` are spellings of `src` that have always been taken,
 * so a name that is `.` or empty is left out before the rest is asked.
 */
const landingOf = (path: string): Landing => {
  const names = path.split("/").filter((name) => name !== "." && name !== "");

  // With no name left it is the directory it starts in, which is inside.
  return names.length === 0 ? { kind: "inside" } : landing(names.join("/"));
};

const landingProblem = (key: string, path: string, lands: Landing): string | undefined => {
  switch (lands.kind) {
    case "inside":
      return undefined;
    case "kept":
      return `"${key}" is ${JSON.stringify(path)}, which is in the folder "${lands.name}" of a project, however it is spelt. That is git's own record and "node_modules" is an install's: a template has nothing written in either.`;
    case "outside":
      return `"${key}" is ${JSON.stringify(path)}, and "${lands.segment}" ${lands.why}.`;
  }
};

const DOCUMENT_EXTENSIONS = [".json", ".yaml", ".yml"];

const isDocument = (path: string): boolean =>
  DOCUMENT_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension));

/**
 * Whether a schema is read by running it: a Zod schema is a module. That is
 * the user's own code in a project of theirs, and a stranger's where a
 * template brings it, which is asked when a project is created and again when
 * an upgrade changes one.
 */
export const isModule = ({ library, schema }: Pick<ResourceEntry, "library" | "schema">): boolean =>
  library === "zod" || !isDocument(schema);

const configProblems = (config: ProjectConfig, source: string): readonly Diagnostic[] => {
  const paths: readonly Readonly<{ key: readonly string[]; path: string | undefined }>[] = [
    { key: ["server", "out"], path: config.server.out },
    { key: ["server", "app"], path: config.server.app },
    { key: ["server", "migrations"], path: config.server.migrations },
    { key: ["web", "out"], path: config.web?.out },
    { key: ["web", "app"], path: config.web?.app },
    ...config.resources.map((entry, index) => ({
      key: ["resources", String(index), "schema"],
      path: entry.schema,
    })),
  ];

  return [
    ...paths.flatMap((entry) => {
      if (entry.path === undefined) return [];

      const key = entry.key[entry.key.length - 1] ?? "";
      // One thing said of a path: where it wanders, that, and only of one
      // that stays where it lands.
      const problem = wanders(entry.path)
        ? `"${key}" is ${JSON.stringify(entry.path)}. A template's paths are relative and written with forward slashes, and none leads out of the directory it starts in: no "..", no drive and no leading slash.`
        : landingProblem(key, entry.path, landingOf(entry.path));

      return problem === undefined
        ? []
        : [invalidTemplate(problem, source, ["config", ...entry.key])];
    }),
    ...config.resources.flatMap((entry, index) =>
      isModule(entry)
        ? [
            invalidTemplate(
              `"${entry.schema}" is not a document. A template's starter schemas are JSON Schema or OpenAPI documents (${DOCUMENT_EXTENSIONS.join(", ")}): creating a project runs nothing from its template, and a Zod schema is a module that has to be run to be read.`,
              source,
              ["config", "resources", String(index), "schema"],
            ),
          ]
        : [],
    ),
  ];
};

type Checked<T> = Readonly<{ value: T | undefined; problems: readonly Diagnostic[] }>;

const configOf = (value: unknown, source: string): Checked<ProjectConfig> => {
  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalidTemplate(
          '"config" must be an object: the formation.config.json a project created from this template starts with.',
          source,
          ["config"],
        ),
      ],
    };
  }

  const parsed = parseConfig(JSON.stringify(value), source);

  if (parsed.kind === "failed") {
    return {
      value: undefined,
      // The config parser's findings, said of the manifest: its paths are
      // inside `config`, and what is wrong is the template.
      problems: parsed.diagnostics.map((diagnostic) =>
        invalidTemplate(diagnostic.message, source, ["config", ...(diagnostic.path ?? [])]),
      ),
    };
  }

  const problems = configProblems(parsed.value, source);

  return { value: problems.length > 0 ? undefined : parsed.value, problems };
};

// ---- The options -----------------------------------------------------------------

/**
 * A choice is the name of a directory (`api/express`), so it is held to what a
 * directory name can safely be everywhere: no separator, no dot to climb with.
 */
const CHOICE = /^[a-z0-9][a-z0-9-]*$/;

const choicesOf = (
  option: TemplateOption,
  value: unknown,
  source: string,
): Checked<readonly string[]> => {
  const path = ["options", option];
  const listed =
    Array.isArray(value) &&
    value.length > 0 &&
    value.every((entry) => typeof entry === "string" && CHOICE.test(entry));

  if (!listed) {
    return {
      value: undefined,
      problems: [
        invalidTemplate(
          `"${option}" must list the choices the template has a layer for, the default first: one or more names made of lower-case letters, digits and hyphens.`,
          source,
          path,
        ),
      ],
    };
  }

  const choices = value as readonly string[];
  const repeated = choices.filter((choice, index) => choices.indexOf(choice) !== index);

  return repeated.length > 0
    ? {
        value: undefined,
        problems: [
          invalidTemplate(
            `"${option}" lists ${[...new Set(repeated)].map((choice) => `"${choice}"`).join(", ")} more than once.`,
            source,
            path,
          ),
        ],
      }
    : { value: choices, problems: [] };
};

const optionsOf = (value: unknown, source: string): Checked<TemplateOptions> => {
  if (value === undefined) return { value: {}, problems: [] };

  if (!isRecord(value)) {
    return {
      value: undefined,
      problems: [
        invalidTemplate(
          '"options" must be an object: what the template leaves open, each with its choices.',
          source,
          ["options"],
        ),
      ],
    };
  }

  const unknown = Object.keys(value)
    .filter((key) => !templateOptionNames.some((option) => option === key))
    .map((key) =>
      invalidTemplate(
        `Unknown option "${key}". A template can leave open: ${templateOptionNames.join(", ")}.`,
        source,
        ["options", key],
      ),
    );
  const checked = templateOptionNames
    .filter((option) => value[option] !== undefined)
    .map((option) => [option, choicesOf(option, value[option], source)] as const);
  const problems = [...unknown, ...checked.flatMap(([, choices]) => choices.problems)];

  return {
    value:
      problems.length > 0
        ? undefined
        : (Object.fromEntries(
            checked.map(([option, choices]) => [option, choices.value]),
          ) as TemplateOptions),
    problems,
  };
};

/**
 * `config` is the stack with every option at its default, and an option's
 * default is its first choice. Where the two disagree there is no telling
 * which was meant, and `formation create` with no flag would write a config
 * for one stack over the files of another.
 */
const defaultProblems = (
  config: ProjectConfig,
  options: TemplateOptions,
  source: string,
): readonly Diagnostic[] =>
  templateOptionNames.filter(isConfigured).flatMap((option) => {
    const first = options[option]?.[0];
    const section = sectionOf(option);
    const held: Readonly<Partial<Record<TemplateOption, unknown>>> = config[section] ?? {};
    const configured = held[option];

    return first === undefined || configured === first
      ? []
      : [
          invalidTemplate(
            `The config's "${option}" is ${configured === undefined ? "not set" : `"${String(configured)}"`} and the first choice of the ${option} option is "${first}". The config is the template with every option at its default, and an option's default is its first choice.${configured === undefined ? ` Add "${option}": "${first}" under "${section}" in "config".` : ""}`,
            source,
            ["config", section, option],
          ),
        ];
  });

// ---- The manifest ------------------------------------------------------------------

const textAt = (
  record: JsonRecord,
  key: string,
  required: boolean,
  source: string,
): Checked<string> => {
  const value = record[key];

  return value === undefined && !required
    ? { value: undefined, problems: [] }
    : typeof value === "string" && value !== ""
      ? { value, problems: [] }
      : {
          value: undefined,
          problems: [invalidTemplate(`"${key}" must be a non-empty string.`, source, [key])],
        };
};

/**
 * A manifest's text as a template, or everything that is wrong with it at
 * once: a manifest is fixed by hand, and one problem a run is a slow way to
 * find five.
 */
export const parseTemplate = (text: string, source: string): Outcome<Template> => {
  const parsed = ((): Readonly<{ value: unknown }> | Readonly<{ message: string }> => {
    try {
      // Without the mark some editors begin a file with, as a project's config
      // is read: a manifest is written by hand, and as often on Windows.
      return { value: JSON.parse(withoutByteOrderMark(text)) as unknown };
    } catch (cause) {
      return { message: cause instanceof Error ? cause.message : String(cause) };
    }
  })();

  if ("message" in parsed) {
    return failed([invalidTemplate(`The manifest is not valid JSON: ${parsed.message}`, source)]);
  }
  if (!isRecord(parsed.value)) {
    return failed([invalidTemplate("The manifest must hold an object.", source)]);
  }

  const root = parsed.value;
  const label = textAt(root, "label", true, source);
  const summary = textAt(root, "summary", false, source);
  const config = configOf(root["config"], source);
  const options = optionsOf(root["options"], source);
  const problems = [
    ...Object.keys(root)
      .filter((key) => !KEYS.some((known) => known === key))
      .map((key) =>
        invalidTemplate(`Unknown key "${key}". Known here: ${KEYS.join(", ")}.`, source, [key]),
      ),
    ...formatProblems(root["formation"], source),
    ...label.problems,
    ...summary.problems,
    ...config.problems,
    ...options.problems,
    ...(config.value === undefined || options.value === undefined
      ? []
      : defaultProblems(config.value, options.value, source)),
  ];

  return problems.length > 0 ||
    label.value === undefined ||
    config.value === undefined ||
    options.value === undefined
    ? failed(problems)
    : ok({
        label: label.value,
        summary: summary.value ?? "",
        status: "available",
        config: config.value,
        options: options.value,
      });
};

/**
 * A template as the manifest that describes it, the inverse of
 * `parseTemplate`. The templates this package ships carry one each, written
 * from this, so that each is a template anybody could have written: copied out
 * of the package it creates the same project it creates from inside.
 */
export const serializeTemplate = (template: Template): string =>
  `${JSON.stringify(
    {
      formation: TEMPLATE_FORMAT,
      label: template.label,
      ...(template.summary === "" ? {} : { summary: template.summary }),
      config: template.config,
      ...(Object.keys(template.options).length === 0 ? {} : { options: template.options }),
    },
    null,
    2,
  )}\n`;
